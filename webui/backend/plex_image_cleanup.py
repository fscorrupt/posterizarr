"""Scheduled Plex image cleanup inspired by Kometa-Team/ImageMaid.

Selected-artwork protection adapts ImageMaid's MIT-licensed cleanup helpers.
Attribution and the upstream license are in docs/plex_image_cleanup.md.
"""

import os
import re
import json
import logging
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path
from urllib.parse import unquote, urlparse
from xml.etree.ElementTree import fromstring

import httpx
from PIL import Image


ARTWORK_COLUMNS = (
    "user_thumb_url", "user_art_url", "user_banner_url",
    "user_clear_logo_url", "user_square_art_url",
)
logger = logging.getLogger(__name__)
_cleanup_running = False
MAX_DATABASE_BYTES = 20 * 1024 * 1024 * 1024
QUARANTINE_RUN_ID = re.compile(r"^[0-9]{8}-[0-9]{6}-[a-f0-9]{8}$")
_quarantine_delete_lock = threading.Lock()


def is_cleanup_running():
    return _cleanup_running


def _is_link(path):
    return path.is_symlink() or getattr(os.path, "isjunction", lambda value: False)(path)


def _quarantine_root(base_dir):
    base = Path(base_dir).resolve(strict=True)
    database = base / "database"
    root = database / "plex-image-quarantine"
    if _is_link(database) or _is_link(root) or not root.resolve().is_relative_to(base):
        raise ValueError("Quarantine storage must be a real directory inside Posterizarr's data directory")
    if root.exists() and not root.is_dir():
        raise ValueError("Quarantine storage is not a directory")
    return root


def quarantine_availability(base_dir, config_path=None):
    base = Path(base_dir)
    config_file = Path(config_path) if config_path is not None else base / "config.json"
    try:
        config = json.loads(config_file.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        config = {}
    if not isinstance(config, dict):
        config = {}
    plex = config if config.get("using_flat_structure") or "UsePlex" in config else (config.get("PlexPart") or {})
    enabled = str(plex.get("UsePlex", False)).strip().lower() in ("true", "1", "yes") and bool(str(plex.get("PlexUrl") or "").strip())
    result = {"visible": False, "plex_enabled": enabled, "cleanup_configured": False, "has_history": False}
    if not enabled:
        return result
    try:
        scheduler_config = json.loads((base / "scheduler.json").read_text(encoding="utf-8-sig"))
        if not isinstance(scheduler_config, dict):
            scheduler_config = {}
        result["cleanup_configured"] = any(isinstance(schedule, dict) and str(schedule.get("mode", "")).lower() == "pleximagecleanup" for schedule in scheduler_config.get("schedules", []))
    except (OSError, ValueError, TypeError):
        pass
    try:
        root = _quarantine_root(base)
        if root.exists():
            result["has_history"] = any(QUARANTINE_RUN_ID.fullmatch(path.name) and not _is_link(path) and path.is_dir() for path in root.iterdir())
        reports = (base / "UILogs" / "last_image_cleanup_report.json", base / "UILogs" / "PlexImageCleanup.log")
        result["has_history"] = result["has_history"] or any(path.is_file() and not _is_link(path) and path.stat().st_size > 0 for path in reports)
    except (OSError, ValueError):
        pass
    result["visible"] = bool(result["cleanup_configured"] or result["has_history"])
    return result


def _quarantine_run_summary(path):
    files = 0
    size = 0
    unsafe_entries = False

    def unreadable(error):
        nonlocal unsafe_entries
        unsafe_entries = True

    for parent, directories, filenames in os.walk(path, followlinks=False, onerror=unreadable):
        safe_directories = []
        for name in directories:
            directory = Path(parent, name)
            if _is_link(directory):
                unsafe_entries = True
            else:
                safe_directories.append(name)
        directories[:] = safe_directories
        for name in filenames:
            image = Path(parent, name)
            if _is_link(image) or not image.is_file():
                unsafe_entries = True
                continue
            stat = image.stat()
            files += 1
            size += stat.st_size
    created_at = datetime.strptime(path.name[:15], "%Y%m%d-%H%M%S").isoformat()
    return {"id": path.name, "created_at": created_at, "files": files, "bytes": size,
            "deletable": not unsafe_entries, "warning": "Contains linked, unreadable or non-regular entries" if unsafe_entries else None}


def list_quarantine_runs(base_dir):
    root = _quarantine_root(base_dir)
    runs = []
    if root.exists():
        for path in sorted(root.iterdir(), key=lambda entry: entry.name, reverse=True):
            if not QUARANTINE_RUN_ID.fullmatch(path.name) or _is_link(path) or not path.is_dir():
                continue
            try:
                runs.append(_quarantine_run_summary(path))
            except (OSError, ValueError):
                continue
    return {"runs": runs, "total_bytes": sum(run["bytes"] for run in runs),
            "total_files": sum(run["files"] for run in runs), "cleanup_running": is_cleanup_running(),
            "deletion_running": _quarantine_delete_lock.locked()}


def delete_quarantine_run(base_dir, run_id, confirmation):
    if not isinstance(run_id, str) or not QUARANTINE_RUN_ID.fullmatch(run_id):
        raise ValueError("Invalid quarantine run ID")
    if confirmation != run_id:
        raise ValueError("Quarantine deletion requires confirmation of the selected run ID")
    from overlay_sync_service import _sync_condition
    if not _quarantine_delete_lock.acquire(blocking=False):
        raise RuntimeError("Another quarantine deletion is already active")
    try:
        with _sync_condition:
            if _cleanup_running:
                raise RuntimeError("Image cleanup is active; quarantine deletion is temporarily unavailable")
        root = _quarantine_root(base_dir)
        path = root / run_id
        if _is_link(path) or path.resolve().parent != root.resolve():
            raise ValueError("Quarantine run must be a real directory inside quarantine storage")
        if not path.is_dir():
            raise FileNotFoundError("Quarantine run was not found")
        summary = _quarantine_run_summary(path)
        if not summary["deletable"]:
            raise ValueError("Quarantine run contains linked or non-regular entries; deletion refused")
        shutil.rmtree(path)
        logger.info("[PlexImageCleanup] Manually deleted quarantine run %s: %s files, %s bytes", run_id, summary["files"], summary["bytes"])
        return {"success": True, "deleted_run": run_id, "deleted_files": summary["files"], "deleted_bytes": summary["bytes"]}
    finally:
        _quarantine_delete_lock.release()


def cleanup_schedule_options(data):
    path = str(data.get("plex_data_path") or "").strip()
    if not path or not Path(path).is_absolute():
        raise ValueError("Plex image cleanup requires an absolute Plex data-directory path")
    action = data.get("cleanup_action", "report")
    source = data.get("database_source", "plex")
    if action not in ("report", "quarantine", "remove"):
        raise ValueError("Image cleanup action must be report, quarantine, or remove")
    read_only = data.get("cleanup_read_only", True)
    if not isinstance(read_only, bool):
        raise ValueError("Image cleanup Read Only must be true or false")
    if read_only:
        action = "report"
    if source not in ("plex", "local"):
        raise ValueError("Image cleanup database source must be plex or local")
    age = data.get("minimum_age_days", 7)
    if isinstance(age, bool) or not str(age).isdigit() or not 1 <= int(age) <= 3650:
        raise ValueError("Image cleanup grace period must be between 1 and 3650 whole days")
    confirmed = not read_only and data.get("confirm_image_removal") is True
    if action == "remove" and not confirmed:
        raise ValueError("Permanent image removal requires explicit confirmation")
    return {"plex_data_path": path, "cleanup_action": action, "database_source": source,
            "minimum_age_days": int(age), "confirm_image_removal": confirmed, "cleanup_read_only": read_only}


def selected_artwork(connection):
    columns = {row[1] for row in connection.execute("PRAGMA table_info(metadata_items)")}
    if not {"user_thumb_url", "user_art_url"}.issubset(columns):
        raise ValueError("Unsupported Plex metadata schema; image cleanup aborted")
    if not connection.execute("SELECT 1 FROM metadata_items LIMIT 1").fetchone():
        raise ValueError("Plex metadata database is empty; image cleanup aborted")
    selected = set()
    for column in ARTWORK_COLUMNS:
        if column not in columns:
            continue
        for row in connection.execute(f"SELECT {column} FROM metadata_items WHERE {column} IS NOT NULL"):
            address = urlparse(str(row[0]))
            if address.scheme in ("upload", "metadata"):
                filename = Path(unquote(address.path)).name.lower()
                selected.update((filename, Path(filename).stem))
    return selected


def image_cleanup_candidates(metadata_dir, selected, minimum_age_days=7, now=None, progress=None):
    root = Path(metadata_dir).resolve(strict=True)
    if root.name != "Metadata" or not root.is_dir():
        raise ValueError("Cleanup must be confined to the Plex Metadata directory")
    minimum_age_days = int(minimum_age_days)
    if minimum_age_days < 1:
        raise ValueError("Image cleanup requires an age grace period of at least one day")
    cutoff = (time.time() if now is None else now) - minimum_age_days * 86400
    candidates = []
    scanned_directories = 0
    candidate_bytes = 0
    last_progress = time.monotonic()
    for parent, directories, filenames in os.walk(root, followlinks=False):
        scanned_directories += 1
        if progress and time.monotonic() - last_progress >= 5:
            progress(f"Scanning Metadata: {scanned_directories} directories; {len(candidates)} eligible images ({candidate_bytes / 1024**3:.2f} GiB)")
            last_progress = time.monotonic()
        directories[:] = [
            name for name in directories
            if name != "Contents" and not (Path(parent).name == "Uploads" and name == "themes")
            and not Path(parent, name).is_symlink()
            and not getattr(os.path, "isjunction", lambda path: False)(Path(parent, name))
        ]
        relative_parent = Path(parent).relative_to(root)
        if "Uploads" not in relative_parent.parts:
            continue
        for filename in filenames:
            if not re.fullmatch(r"[a-fA-F0-9]{40}", filename) or filename.lower() in selected:
                continue
            path = Path(parent, filename)
            if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
                continue
            stat = path.stat()
            if stat.st_mtime > cutoff:
                continue
            try:
                with Image.open(path) as image:
                    if image.format not in ("JPEG", "PNG", "WEBP"):
                        continue
                    image.verify()
            except (OSError, ValueError, Image.DecompressionBombError):
                continue
            candidates.append({"path": path, "size": stat.st_size, "mtime_ns": stat.st_mtime_ns})
            candidate_bytes += stat.st_size
    return candidates


def _read_current_selection(plex_root, options, credentials, work_dir, client, progress=None):
    snapshot = Path(work_dir) / "selected-artwork.db"
    for suffix in ("-wal", "-shm", "-journal"):
        Path(str(snapshot) + suffix).unlink(missing_ok=True)
    source = options.get("database_source", "plex")
    if source == "local":
        if progress:
            progress("Copying the local Plex database file for read-only inspection")
        database = plex_root / "Plug-in Support" / "Databases" / "com.plexapp.plugins.library.db"
        if not database.is_file() or not database.resolve().is_relative_to(plex_root):
            raise ValueError("Plex library database was not found inside the configured data directory")
        if any(Path(str(database) + suffix).exists() for suffix in ("-wal", "-shm")):
            raise ValueError("Local database mode requires Plex to be stopped: WAL/SHM files are present")
        before_stat = database.stat()
        free_bytes = shutil.disk_usage(work_dir).free
        required_bytes = before_stat.st_size + 100 * 1024 * 1024
        if free_bytes < required_bytes:
            raise ValueError(
                f"Not enough free space in temporary directory to copy local Plex database "
                f"({free_bytes / 1024**3:.2f} GiB free, {required_bytes / 1024**3:.2f} GiB required)"
            )
        shutil.copyfile(database, snapshot)
        after_stat = database.stat()
        if (after_stat.st_size, after_stat.st_mtime_ns) != (before_stat.st_size, before_stat.st_mtime_ns):
            raise ValueError("Plex library database changed while copying; cleanup aborted")
        if any(Path(str(database) + suffix).exists() for suffix in ("-wal", "-shm")):
            raise ValueError("Plex started while copying the local database; cleanup aborted")
    elif source == "plex":
        if progress:
            progress("Verifying Plex server identity and checking active playback sessions")
        url = str(credentials.get("url") or "").rstrip("/")
        token = credentials.get("token")
        if not url or not token:
            raise ValueError("Plex API database export requires configured Plex URL and token")
        headers = {"X-Plex-Token": token, "Accept": "application/xml"}
        preferences = plex_root / "Preferences.xml"
        if not preferences.is_file():
            raise ValueError("API mode requires mounted Plex Preferences.xml to verify the data directory belongs to this server")
        preferences_root = fromstring(preferences.read_bytes())
        expected_servers = {
            value.strip() for value in (
                preferences_root.get("MachineIdentifier"),
                preferences_root.get("ProcessedMachineIdentifier"),
            ) if value and value.strip()
        }
        if not expected_servers:
            raise ValueError("Mounted Plex Preferences.xml has no server identifiers; cleanup aborted")
        identity = client.get(url + "/identity", headers=headers)
        identity.raise_for_status()
        connected_server = str(fromstring(identity.content).get("machineIdentifier") or "").strip()
        if not connected_server or connected_server not in expected_servers:
            raise ValueError("Configured Plex data directory does not match the connected server: neither mounted MachineIdentifier nor ProcessedMachineIdentifier matches Plex /identity; verify the Plex URL and mounted Preferences.xml. Cleanup aborted")
        sessions = client.get(url + "/status/sessions", headers=headers)
        sessions.raise_for_status()
        if int(fromstring(sessions.content).get("size") or 0):
            raise ValueError("Plex has active playback sessions; cleanup skipped")
        download = Path(work_dir) / "database-export"
        total = 0
        last_progress = time.monotonic()
        if progress:
            progress("Requesting a fresh Plex database export; waiting for Plex to prepare the backup")
        with client.stream("GET", url + "/diagnostics/databases", headers=headers) as response:
            response.raise_for_status()
            with download.open("wb") as output:
                for chunk in response.iter_bytes(1024 * 1024):
                    total += len(chunk)
                    if total > MAX_DATABASE_BYTES:
                        raise ValueError("Plex database export exceeds the 20 GiB safety limit")
                    output.write(chunk)
                    if progress and time.monotonic() - last_progress >= 5:
                        progress(f"Downloading Plex database export: {total / 1024**2:.1f} MiB received")
                        last_progress = time.monotonic()
        if zipfile.is_zipfile(download):
            with zipfile.ZipFile(download) as archive:
                databases = [entry for entry in archive.infolist() if not entry.is_dir()
                             and (Path(entry.filename).name == "com.plexapp.plugins.library.db" or Path(entry.filename).name.startswith("databaseBackup"))
                             and "blobs" not in Path(entry.filename).name.lower()]
                if len(databases) != 1 or databases[0].file_size > MAX_DATABASE_BYTES:
                    raise ValueError("Plex export does not contain one supported library database")
                with archive.open(databases[0]) as original, snapshot.open("wb") as output:
                    shutil.copyfileobj(original, output)
        else:
            shutil.copyfile(download, snapshot)
    else:
        raise ValueError("Database source must be plex or local")
    with closing(sqlite3.connect(snapshot.as_uri() + "?mode=ro", uri=True)) as connection:
        selected = selected_artwork(connection)
    if progress:
        progress(f"Database snapshot ready: {len(selected)} selected artwork identifiers protected")
    return selected


def apply_image_cleanup(metadata_dir, candidates, selected, action, quarantine_dir=None, progress=None):
    root = Path(metadata_dir).resolve(strict=True)
    if action not in ("report", "quarantine", "remove"):
        raise ValueError("Unsupported image cleanup action")
    quarantine = Path(quarantine_dir).resolve() if quarantine_dir else None
    if action == "quarantine" and (quarantine is None or quarantine.is_relative_to(root)):
        raise ValueError("Quarantine must be outside Plex Metadata")
    result = {"candidates": len(candidates), "candidate_bytes": sum(entry["size"] for entry in candidates), "changed": 0, "changed_bytes": 0, "skipped": 0}
    last_progress = time.monotonic()
    for index, entry in enumerate(candidates, start=1):
        if progress and (index % 1000 == 0 or time.monotonic() - last_progress >= 5):
            progress(f"{action.capitalize()} progress: checking {index}/{len(candidates)} candidates; {result['changed']} changed, {result['skipped']} skipped")
            last_progress = time.monotonic()
        path = entry["path"]
        if path.name.lower() in selected or path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
            result["skipped"] += 1
            continue
        stat = path.stat()
        if (stat.st_size, stat.st_mtime_ns) != (entry["size"], entry["mtime_ns"]):
            result["skipped"] += 1
            continue
        if action == "report":
            continue
        if action == "quarantine":
            destination = quarantine / path.relative_to(root)
            if destination.exists():
                raise ValueError("Quarantine destination already exists; cleanup stopped without overwriting it")
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(path), str(destination))
        else:
            path.unlink()
        result["changed"] += 1
        result["changed_bytes"] += entry["size"]
    return result


def run_scheduled_image_cleanup(base_dir, options, *, scheduled=False):
    global _cleanup_running
    from overlay_sync_service import _sync_condition, is_overlay_sync_running, get_server_credentials
    with _sync_condition:
        plex_push = sys.modules.get("plex_push_service")
        plex_push_running = bool(plex_push and getattr(plex_push, "is_plex_sync_running", lambda: False)())
        if _cleanup_running or is_overlay_sync_running() or plex_push_running or _quarantine_delete_lock.locked():
            return {"success": True, "skipped": True, "reason": "Artwork sync is active/queued or quarantine deletion is active"}
        _cleanup_running = True
    base_dir = Path(base_dir)
    log_file = base_dir / "UILogs" / "PlexImageCleanup.log"
    report = {"success": False, "started_at": datetime.now().isoformat()}

    def write_log(message, level="INFO"):
        log_file.parent.mkdir(parents=True, exist_ok=True)
        with log_file.open("a", encoding="utf-8") as output:
            output.write(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] [{level}] {message}\n")

    try:
        from log_rotation import rotate_run_log
        rotate_run_log(log_file)
        write_log(f"STARTING {'SCHEDULED' if scheduled else 'MANUAL'} PLEX IMAGE CLEANUP")
        options = cleanup_schedule_options(options)
        action = options.get("cleanup_action", "report")
        write_log(f"Action: {action} | Read Only: {options['cleanup_read_only']} | Snapshot: {options['database_source']} | Minimum image age: {options['minimum_age_days']} days")
        if action not in ("report", "quarantine", "remove"):
            raise ValueError("Cleanup action must be report, quarantine, or remove")
        if action == "remove" and options.get("confirm_image_removal") is not True:
            raise ValueError("Permanent image removal requires explicit confirmation in the schedule")
        configured_root = str(options.get("plex_data_path") or "").strip()
        if not configured_root:
            raise ValueError("Configure the Plex data-directory path before scheduling image cleanup")
        plex_root = Path(configured_root).resolve(strict=True)
        metadata = plex_root / "Metadata"
        if not metadata.is_dir():
            raise ValueError("The configured Plex data directory must contain Metadata")
        quarantine = base_dir / "database" / "plex-image-quarantine" / (datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:8])
        credentials = get_server_credentials(base_dir / "config.json").get("plex", {}) if options.get("database_source", "plex") == "plex" else {}
        with tempfile.TemporaryDirectory(prefix="posterizarr-image-cleanup-") as work_dir, httpx.Client(timeout=600.0, follow_redirects=False) as client:
            selected = _read_current_selection(plex_root, options, credentials, work_dir, client, progress=write_log)
            write_log("Scanning Plex Metadata for old, unselected uploaded images")
            candidates = image_cleanup_candidates(metadata, selected, options.get("minimum_age_days", 7), progress=write_log)
            write_log(f"Scan complete: {len(candidates)} eligible images; {sum(entry['size'] for entry in candidates) / 1024**3:.2f} GiB candidate data")
            if action != "report" and candidates:
                write_log("Refreshing selected artwork before applying image changes")
                selected = _read_current_selection(plex_root, options, credentials, work_dir, client, progress=write_log)
            elif action == "report":
                write_log("Report Only: no image files will be moved or removed")
            else:
                write_log("No eligible images found; no image changes are needed")
            report.update(apply_image_cleanup(metadata, candidates, selected, action, quarantine, progress=write_log))
        report.update({"success": True, "action": action, "read_only": options["cleanup_read_only"], "plex_data_path": str(plex_root), "quarantine_path": str(quarantine) if action == "quarantine" and report["changed"] else None})
        write_log(f"IMAGE CLEANUP COMPLETE: {report['candidates']} candidates | {report['changed']} changed | {report['skipped']} skipped | {report['changed_bytes'] / 1024**3:.2f} GiB changed")
    except Exception as error:
        report["error"] = str(error)
        write_log(f"IMAGE CLEANUP FAILED: {error}", level="ERROR")
    finally:
        report["finished_at"] = datetime.now().isoformat()
        try:
            log_file.parent.mkdir(parents=True, exist_ok=True)
            with log_file.open("a", encoding="utf-8") as output:
                output.write(json.dumps(report, sort_keys=True) + "\n")
            (log_file.parent / "last_image_cleanup_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        finally:
            with _sync_condition:
                _cleanup_running = False
                _sync_condition.notify_all()
    return report