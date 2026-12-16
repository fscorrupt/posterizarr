"""
Database module for Media Server export data tracking
Handles media library export data (Plex, Jellyfin, Emby) with run history
"""

import sqlite3
from datetime import datetime
from pathlib import Path
from typing import List, Dict, Optional, Set, Tuple, Any
import logging
import csv
import hashlib
import io
import json
import os
import time
import threading

logger = logging.getLogger(__name__)

# Determine base directory based on environment
IS_DOCKER = os.getenv("POSTERIZARR_NON_ROOT") == "TRUE"
if IS_DOCKER:
    BASE_DIR = Path("/config")
else:
    # Local: webui/backend/media_export_database.py -> project root (2 levels up)
    BASE_DIR = Path(__file__).parent.parent.parent

# Database path in the database folder
DATABASE_DIR = BASE_DIR / "database"
DB_PATH = DATABASE_DIR / "media_export.db"
LOGS_DIR = BASE_DIR / "Logs"


class MediaExportDatabase:
    """Database handler for media server export data"""

    AUTO_PRUNE_MIN_LIBRARY_SIZE = 20
    AUTO_PRUNE_MAX_DROP_RATIO = 0.25
    _PRUNE_STATE_MAX_ENTRIES = 32

    def __init__(self, db_path: Path = DB_PATH):
        self.db_path = db_path
        self.lock = threading.RLock()  # Thread-safety lock
        self._prune_blocked_runs: List[Tuple[str, str]] = []
        self._prune_blocked_libraries: Dict[Tuple[str, str], Set[str]] = {}
        self.init_database()

    def _get_connection(self):
        """Helper to create a new connection"""
        conn = sqlite3.connect(self.db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    def init_database(self):
        """Initialize the database and create tables if they don't exist"""
        logger.info("=" * 60)
        logger.info("INITIALIZING MEDIA EXPORT DATABASE")
        logger.debug(f"Database path: {self.db_path}")

        try:
            # Ensure database directory exists
            self.db_path.parent.mkdir(parents=True, exist_ok=True)

            with self.lock:
                conn = self._get_connection()
                cursor = conn.cursor()

                # Create plex_library_export table
                logger.debug("Creating plex_library_export table if not exists...")
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plex_library_export (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        run_timestamp TEXT NOT NULL,
                        library_name TEXT,
                        library_type TEXT,
                        library_language TEXT,
                        title TEXT NOT NULL,
                        resolution TEXT,
                        original_title TEXT,
                        season_names TEXT,
                        season_numbers TEXT,
                        season_rating_keys TEXT,
                        year TEXT,
                        tvdbid TEXT,
                        imdbid TEXT,
                        tmdbid TEXT,
                        rating_key TEXT UNIQUE,
                        path TEXT,
                        root_foldername TEXT,
                        extra_folder TEXT,
                        multiple_versions TEXT,
                        plex_poster_url TEXT,
                        plex_background_url TEXT,
                        plex_season_urls TEXT,
                        labels TEXT,
                        created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime'))
                    )
                """
                )

                # Create plex_episode_export table
                logger.debug("Creating plex_episode_export table if not exists...")
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plex_episode_export (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        run_timestamp TEXT NOT NULL,
                        show_name TEXT NOT NULL,
                        type TEXT,
                        tvdbid TEXT,
                        tmdbid TEXT,
                        library_name TEXT,
                        season_number TEXT,
                        episodes TEXT,
                        title TEXT,
                        rating_keys TEXT,
                        plex_titlecard_urls TEXT,
                        resolutions TEXT,
                        created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        UNIQUE(show_name, season_number)
                    )
                """
                )

                # Create other_media_library_export table (Jellyfin/Emby)
                logger.debug("Creating other_media_library_export table if not exists...")
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS other_media_library_export (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        run_timestamp TEXT NOT NULL,
                        library_name TEXT,
                        library_type TEXT,
                        library_language TEXT,
                        media_id TEXT UNIQUE,
                        title TEXT NOT NULL,
                        original_title TEXT,
                        year TEXT,
                        resolution TEXT,
                        imdbid TEXT,
                        tmdbid TEXT,
                        tvdbid TEXT,
                        path TEXT,
                        root_foldername TEXT,
                        extra_folder TEXT,
                        other_media_poster_url TEXT,
                        other_media_background_url TEXT,
                        labels TEXT,
                        created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime'))
                    )
                """
                )

                # Create other_media_episode_export table (Jellyfin/Emby)
                logger.debug("Creating other_media_episode_export table if not exists...")
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS other_media_episode_export (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        run_timestamp TEXT NOT NULL,
                        show_name TEXT NOT NULL,
                        type TEXT,
                        tvdbid TEXT,
                        tmdbid TEXT,
                        imdbid TEXT,
                        library_name TEXT,
                        season_number TEXT,
                        episodes TEXT,
                        title TEXT,
                        rating_keys TEXT,
                        other_media_titlecard_urls TEXT,
                        resolutions TEXT,
                        created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        UNIQUE(show_name, season_number)
                    )
                """
                )

                # Create index for faster queries
                logger.debug("Creating indexes...")
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_library_run ON plex_library_export(run_timestamp)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_library_tmdbid ON plex_library_export(tmdbid)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_other_library_run ON other_media_library_export(run_timestamp)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_other_library_tmdbid ON other_media_library_export(tmdbid)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_episode_run ON plex_episode_export(run_timestamp)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_episode_tmdbid ON plex_episode_export(tmdbid)"
                )

                # New Index for library name lookup
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_library_name ON plex_library_export(library_name)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_other_library_name ON other_media_library_export(library_name)"
                )

                conn.commit()
                conn.close()

            logger.info("✓ Media export database initialized successfully")

            # Run migration to remove duplicates from old schema
            self._migrate_remove_duplicates()

            logger.info("=" * 60)

        except sqlite3.Error as e:
            logger.error(f"Error initializing database: {e}")
            raise

    def close(self):
        """Close connection - No longer needed as connections are per-function."""
        pass

    def _migrate_remove_duplicates(self):
        """
        Migration: Remove duplicate entries from old schema where UNIQUE was (run_timestamp, rating_key)
        Keep only the most recent entry for each rating_key/media_id
        Also recreate tables with new UNIQUE constraints
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                # Check if migration is needed by looking for a migration marker
                cursor.execute(
                    "CREATE TABLE IF NOT EXISTS migration_info (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)"
                )

                cursor.execute(
                    "SELECT value FROM migration_info WHERE key = 'schema_v2_unique_keys'"
                )
                result = cursor.fetchone()

                if result and result["value"] == "true":
                    logger.debug("Schema v2 migration (unique keys) already completed")
                    conn.close()
                    return

                logger.info(
                    "Running migration: Updating schema to enforce unique rating_keys/media_ids..."
                )

                # Check if old schema exists
                cursor.execute(
                    "SELECT sql FROM sqlite_master WHERE type='table' AND name='plex_library_export'"
                )
                current_schema_row = cursor.fetchone()
                current_schema = current_schema_row["sql"] if current_schema_row else ""

                if (
                    current_schema
                    and "UNIQUE(run_timestamp, rating_key)" in current_schema
                ):
                    logger.info(
                        "Old schema detected - recreating tables with new constraints..."
                    )

                    # Recreate plex_library_export table
                    logger.debug("Migrating plex_library_export...")
                    cursor.execute(
                        """
                        CREATE TABLE IF NOT EXISTS plex_library_export_new (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            run_timestamp TEXT NOT NULL,
                            library_name TEXT,
                            library_type TEXT,
                            library_language TEXT,
                            title TEXT NOT NULL,
                            resolution TEXT,
                            original_title TEXT,
                            season_names TEXT,
                            season_numbers TEXT,
                            season_rating_keys TEXT,
                            year TEXT,
                            tvdbid TEXT,
                            imdbid TEXT,
                            tmdbid TEXT,
                            rating_key TEXT UNIQUE,
                            path TEXT,
                            root_foldername TEXT,
                            extra_folder TEXT,
                            multiple_versions TEXT,
                            plex_poster_url TEXT,
                            plex_background_url TEXT,
                            plex_season_urls TEXT,
                            labels TEXT,
                            created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                            updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime'))
                        )
                    """
                    )

                    # Copy data, keeping only most recent entry for each rating_key
                    cursor.execute(
                        """
                        INSERT INTO plex_library_export_new
                        SELECT * FROM (
                            SELECT *, ROW_NUMBER() OVER (PARTITION BY rating_key ORDER BY id DESC) as rn
                            FROM plex_library_export
                        ) WHERE rn = 1
                    """
                    )
                    plex_lib_count = cursor.rowcount

                    cursor.execute("DROP TABLE plex_library_export")
                    cursor.execute(
                        "ALTER TABLE plex_library_export_new RENAME TO plex_library_export"
                    )

                    # Recreate plex_episode_export table
                    logger.debug("Migrating plex_episode_export...")
                    cursor.execute(
                        """
                        CREATE TABLE IF NOT EXISTS plex_episode_export_new (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            run_timestamp TEXT NOT NULL,
                            show_name TEXT NOT NULL,
                            type TEXT,
                            tvdbid TEXT,
                            tmdbid TEXT,
                            library_name TEXT,
                            season_number TEXT,
                            episodes TEXT,
                            title TEXT,
                            rating_keys TEXT,
                            plex_titlecard_urls TEXT,
                            resolutions TEXT,
                            created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                            updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                            UNIQUE(show_name, season_number)
                        )
                    """
                    )

                    cursor.execute(
                        """
                        INSERT INTO plex_episode_export_new
                        SELECT * FROM (
                            SELECT *, ROW_NUMBER() OVER (PARTITION BY show_name, season_number ORDER BY id DESC) as rn
                            FROM plex_episode_export
                        ) WHERE rn = 1
                    """
                    )
                    plex_ep_count = cursor.rowcount

                    cursor.execute("DROP TABLE plex_episode_export")
                    cursor.execute(
                        "ALTER TABLE plex_episode_export_new RENAME TO plex_episode_export"
                    )

                    # Recreate other_media_library_export table
                    logger.debug("Migrating other_media_library_export...")
                    cursor.execute(
                        """
                        CREATE TABLE IF NOT EXISTS other_media_library_export_new (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            run_timestamp TEXT NOT NULL,
                            library_name TEXT,
                            library_type TEXT,
                            library_language TEXT,
                            media_id TEXT UNIQUE,
                            title TEXT NOT NULL,
                            original_title TEXT,
                            year TEXT,
                            resolution TEXT,
                            imdbid TEXT,
                            tmdbid TEXT,
                            tvdbid TEXT,
                            path TEXT,
                            root_foldername TEXT,
                            extra_folder TEXT,
                            other_media_poster_url TEXT,
                            other_media_background_url TEXT,
                            labels TEXT,
                            created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                            updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime'))
                        )
                    """
                    )

                    cursor.execute(
                        """
                        INSERT INTO other_media_library_export_new
                        SELECT * FROM (
                            SELECT *, ROW_NUMBER() OVER (PARTITION BY media_id ORDER BY id DESC) as rn
                            FROM other_media_library_export
                        ) WHERE rn = 1
                    """
                    )
                    other_lib_count = cursor.rowcount

                    cursor.execute("DROP TABLE other_media_library_export")
                    cursor.execute(
                        "ALTER TABLE other_media_library_export_new RENAME TO other_media_library_export"
                    )

                    # Recreate other_media_episode_export table
                    logger.debug("Migrating other_media_episode_export...")
                    cursor.execute(
                        """
                        CREATE TABLE IF NOT EXISTS other_media_episode_export_new (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            run_timestamp TEXT NOT NULL,
                            show_name TEXT NOT NULL,
                            type TEXT,
                            tvdbid TEXT,
                            tmdbid TEXT,
                            imdbid TEXT,
                            library_name TEXT,
                            season_number TEXT,
                            episodes TEXT,
                            title TEXT,
                            rating_keys TEXT,
                            other_media_titlecard_urls TEXT,
                            resolutions TEXT,
                            created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                            updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                            UNIQUE(show_name, season_number)
                        )
                    """
                    )

                    cursor.execute(
                        """
                        INSERT INTO other_media_episode_export_new
                        SELECT * FROM (
                            SELECT *, ROW_NUMBER() OVER (PARTITION BY show_name, season_number ORDER BY id DESC) as rn
                            FROM other_media_episode_export
                        ) WHERE rn = 1
                    """
                    )
                    other_ep_count = cursor.rowcount

                    cursor.execute("DROP TABLE other_media_episode_export")
                    cursor.execute(
                        "ALTER TABLE other_media_episode_export_new RENAME TO other_media_episode_export"
                    )

                    # Recreate indexes
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_library_run ON plex_library_export(run_timestamp)"
                    )
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_library_tmdbid ON plex_library_export(tmdbid)"
                    )
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_other_library_run ON other_media_library_export(run_timestamp)"
                    )
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_other_library_tmdbid ON other_media_library_export(tmdbid)"
                    )
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_episode_run ON plex_episode_export(run_timestamp)"
                    )
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_episode_tmdbid ON plex_episode_export(tmdbid)"
                    )
                    # New Index for library name lookup
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_library_name ON plex_library_export(library_name)"
                    )
                    cursor.execute(
                        "CREATE INDEX IF NOT EXISTS idx_other_library_name ON other_media_library_export(library_name)"
                    )

                    logger.info(f"✓ Schema migration complete:")
                    logger.info(f"  - Plex Library: {plex_lib_count} records migrated")
                    logger.info(f"  - Plex Episodes: {plex_ep_count} records migrated")
                    logger.info(
                        f"  - Other Media Library: {other_lib_count} records migrated"
                    )
                    logger.info(
                        f"  - Other Media Episodes: {other_ep_count} records migrated"
                    )

                # Mark migration as complete
                cursor.execute(
                    "INSERT OR REPLACE INTO migration_info (key, value, updated_at) VALUES (?, ?, ?)",
                    ("schema_v2_unique_keys", "true", datetime.now().isoformat()),
                )

                conn.commit()
                conn.close()
                logger.debug("Schema v2 migration marked as complete")

            except Exception as e:
                logger.error(f"Error during schema migration: {e}")
                logger.exception("Full traceback:")
                if 'conn' in locals():
                    try:
                        conn.rollback()
                        conn.close()
                    except Exception as re:
                        logger.error(f"Rollback failed: {re}")
                # Don't raise - let the app continue with whatever schema exists

    def _is_within_logs_dir(self, csv_path: Path) -> bool:
        """Verify csv_path resolves inside LOGS_DIR to reject symlink/path-traversal escapes."""
        try:
            logs_root = LOGS_DIR.resolve()
            resolved_csv = csv_path.resolve()
            return resolved_csv.is_relative_to(logs_root)
        except (OSError, RuntimeError) as exc:
            logger.warning(f"Unable to verify CSV path containment for {csv_path}: {exc}")
            return False

    def _record_prune_block(
        self,
        table: str,
        run_timestamp: str,
        libraries: Optional[Set[str]] = None,
    ) -> None:
        """Record a run or specific libraries whose destructive pruning was blocked."""
        if not run_timestamp:
            return
        key = (table, run_timestamp)
        with self.lock:
            if libraries is None:
                if key not in self._prune_blocked_runs:
                    self._prune_blocked_runs.append(key)
                    if len(self._prune_blocked_runs) > self._PRUNE_STATE_MAX_ENTRIES:
                        self._prune_blocked_runs = self._prune_blocked_runs[-self._PRUNE_STATE_MAX_ENTRIES:]
            else:
                normalized_libs = {
                    str(lib).strip().lower()
                    for lib in libraries
                    if lib is not None and str(lib).strip()
                }
                if not normalized_libs:
                    return
                existing = self._prune_blocked_libraries.get(key, set())
                self._prune_blocked_libraries[key] = existing | normalized_libs
                while len(self._prune_blocked_libraries) > self._PRUNE_STATE_MAX_ENTRIES:
                    oldest_key = next(iter(self._prune_blocked_libraries))
                    del self._prune_blocked_libraries[oldest_key]

    def is_run_prune_blocked(self, server_type: str, run_timestamp: Optional[str]) -> bool:
        """Return True when destructive pruning was blocked for the entire import run."""
        if not run_timestamp:
            return False
        table, _ = self._table_and_id_col(server_type)
        with self.lock:
            return (table, run_timestamp) in self._prune_blocked_runs

    def get_blocked_prune_libraries(self, server_type: str, run_timestamp: Optional[str]) -> Set[str]:
        """Return normalized library names whose pruning was blocked for the given run."""
        if not run_timestamp:
            return set()
        table, _ = self._table_and_id_col(server_type)
        with self.lock:
            return set(self._prune_blocked_libraries.get((table, run_timestamp), set()))

    def _get_library_row_counts(
        self,
        cursor: sqlite3.Cursor,
        table: str,
        imported_libs: Set[str],
    ) -> Dict[str, int]:
        """Return existing row counts per normalized library name prior to upserting."""
        counts: Dict[str, int] = {}
        for lib_lower in imported_libs:
            cursor.execute(
                f"SELECT COUNT(*) FROM {table} WHERE LOWER(TRIM(library_name)) = ?",
                (lib_lower,),
            )
            counts[lib_lower] = int(cursor.fetchone()[0] or 0)
        return counts

    def _prune_stale_library_rows(
        self,
        cursor: sqlite3.Cursor,
        table: str,
        run_timestamp: str,
        imported_libs: Set[str],
        existing_counts: Dict[str, int],
        manifest_status: str,
    ) -> int:
        """Prune stale rows per imported library unless manifest mismatch or mass-drop guard blocks it."""
        if manifest_status == "mismatch":
            self._record_prune_block(table, run_timestamp)
            return 0

        pruned_stale = 0
        blocked_libs: Set[str] = set()
        for lib_lower in imported_libs:
            cursor.execute(
                f"""
                SELECT COUNT(*) FROM {table}
                WHERE LOWER(TRIM(library_name)) = ?
                  AND run_timestamp != ?
                """,
                (lib_lower, run_timestamp),
            )
            stale_count = int(cursor.fetchone()[0] or 0)
            existing_before = existing_counts.get(lib_lower, 0)
            if (
                existing_before >= self.AUTO_PRUNE_MIN_LIBRARY_SIZE
                and stale_count > 0
                and (stale_count / existing_before) > self.AUTO_PRUNE_MAX_DROP_RATIO
            ):
                logger.warning(
                    "Skipping stale export prune for library '%s' in %s: %d/%d rows (%.1f%%) would be removed, exceeding safety threshold (%.0f%%).",
                    lib_lower,
                    table,
                    stale_count,
                    existing_before,
                    (stale_count / existing_before) * 100.0,
                    self.AUTO_PRUNE_MAX_DROP_RATIO * 100.0,
                )
                blocked_libs.add(lib_lower)
                continue

            cursor.execute(
                f"""
                DELETE FROM {table}
                WHERE LOWER(TRIM(library_name)) = ?
                  AND run_timestamp != ?
                """,
                (lib_lower, run_timestamp),
            )
            pruned_stale += max(0, cursor.rowcount)

        if blocked_libs:
            self._record_prune_block(table, run_timestamp, blocked_libs)
        return pruned_stale

    def _verify_csv_manifest(
        self,
        csv_path: Path,
        raw_bytes: bytes,
        row_count: int,
    ) -> Tuple[str, Optional[Tuple[int, int, int]], str]:
        """Verify companion .<filename>.meta manifest against raw CSV bytes and parsed row count."""
        meta_path = csv_path.parent / f".{csv_path.name}.meta"
        if not meta_path.exists():
            return ("missing", None, "")

        try:
            if not meta_path.is_file() or meta_path.resolve().parent != csv_path.resolve().parent:
                return ("mismatch", None, "invalid manifest path")
            st_meta = meta_path.stat()
            meta_sig = (st_meta.st_size, st_meta.st_mtime_ns, getattr(st_meta, "st_ino", 0))
            meta = json.loads(meta_path.read_text(encoding="utf-8-sig"))
        except (OSError, RuntimeError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            return ("mismatch", None, f"unreadable manifest: {exc}")

        if not isinstance(meta, dict):
            return ("mismatch", meta_sig, "manifest root is not a JSON object")

        actual_size = len(raw_bytes)
        actual_sha256 = hashlib.sha256(raw_bytes).hexdigest()
        expected_file = meta.get("file")
        expected_size = meta.get("size")
        expected_rows = meta.get("rows")
        expected_sha256 = str(meta.get("sha256") or "").strip().lower()

        mismatches = []
        if expected_file is not None and str(expected_file) != csv_path.name:
            mismatches.append(f"file expected={expected_file!r} actual={csv_path.name!r}")
        if expected_size != actual_size:
            mismatches.append(f"size expected={expected_size!r} actual={actual_size}")
        if expected_rows != row_count:
            mismatches.append(f"rows expected={expected_rows!r} actual={row_count}")
        if not expected_sha256 or expected_sha256 != actual_sha256:
            mismatches.append(f"sha256 expected={expected_sha256!r} actual={actual_sha256!r}")

        if mismatches:
            return ("mismatch", meta_sig, "; ".join(mismatches))
        return ("verified", meta_sig, "")

    def _read_stable_csv_rows(
        self,
        csv_path: Path,
        stability_interval: float = 0.2,
        stability_timeout: float = 10.0,
    ) -> Optional[List[Dict[str, str]]]:
        """Wait until csv_path is stable on disk and structurally complete, then return parsed rows."""
        rows, _ = self._read_stable_csv_with_manifest(
            csv_path,
            stability_interval=stability_interval,
            stability_timeout=stability_timeout,
        )
        return rows

    def _read_stable_csv_with_manifest(
        self,
        csv_path: Path,
        stability_interval: float = 0.2,
        stability_timeout: float = 10.0,
    ) -> Tuple[Optional[List[Dict[str, str]]], str]:
        """Wait until csv_path is stable, structurally complete, and checked against its companion manifest.

        Returns (rows, manifest_status) where manifest_status is 'verified', 'missing', 'mismatch',
        or 'malformed' when rows is None.
        """
        deadline = time.monotonic() + stability_timeout
        last_malformed_sig: Optional[Tuple[int, int, int]] = None
        unchanged_malformed_attempts = 0
        last_manifest_sig: Optional[Tuple[Tuple[int, int, int], Optional[Tuple[int, int, int]]]] = None
        unchanged_manifest_attempts = 0

        while True:
            if not csv_path.exists() or not csv_path.is_file():
                logger.error(f"CSV file not found or not a regular file: {csv_path}")
                return (None, "malformed")

            try:
                st_before = csv_path.stat()
            except OSError as exc:
                logger.warning(f"Unable to stat {csv_path}: {exc}")
                return (None, "malformed")

            sig_before = (st_before.st_size, st_before.st_mtime_ns, getattr(st_before, "st_ino", 0))

            if st_before.st_size == 0:
                if time.time() - st_before.st_mtime >= 2.0 or time.monotonic() >= deadline:
                    logger.warning(f"Skipping empty CSV file: {csv_path}")
                    return (None, "malformed")
                time.sleep(stability_interval)
                continue

            if time.time() - st_before.st_mtime < 1.0:
                time.sleep(stability_interval)
                try:
                    st_check = csv_path.stat()
                except OSError:
                    if time.monotonic() >= deadline:
                        return (None, "malformed")
                    continue
                sig_check = (st_check.st_size, st_check.st_mtime_ns, getattr(st_check, "st_ino", 0))
                if sig_check != sig_before:
                    if time.monotonic() >= deadline:
                        logger.warning(f"CSV file kept changing past timeout, aborting import: {csv_path}")
                        return (None, "malformed")
                    continue

            try:
                raw_bytes = csv_path.read_bytes()
                st_after = csv_path.stat()
                text = raw_bytes.decode("utf-8-sig")
            except (OSError, UnicodeDecodeError) as exc:
                if time.monotonic() >= deadline:
                    logger.warning(f"Failed reading stable CSV {csv_path}: {exc}")
                    return (None, "malformed")
                time.sleep(stability_interval)
                continue

            sig_after = (st_after.st_size, st_after.st_mtime_ns, getattr(st_after, "st_ino", 0))
            if sig_after != sig_before:
                if time.monotonic() >= deadline:
                    logger.warning(f"CSV file changed during read, aborting import: {csv_path}")
                    return (None, "malformed")
                time.sleep(stability_interval)
                continue

            lines = text.splitlines()
            if not lines:
                if time.monotonic() >= deadline:
                    logger.warning(f"CSV file has no lines after stability wait: {csv_path}")
                    return (None, "malformed")
                time.sleep(stability_interval)
                continue

            delimiter = ";" if ";" in lines[0] else ","
            is_malformed = False
            parsed_rows: List[Dict[str, str]] = []
            try:
                reader = csv.DictReader(io.StringIO(text), delimiter=delimiter, strict=True)
                if not reader.fieldnames:
                    is_malformed = True
                else:
                    for row in reader:
                        if None in row or any(v is None for v in row.values()):
                            is_malformed = True
                            break
                        clean_row: Dict[str, str] = {}
                        for k, v in row.items():
                            if isinstance(v, str):
                                clean_row[k] = v.strip('"').strip()
                            else:
                                clean_row[k] = str(v).strip() if v is not None else ""
                        parsed_rows.append(clean_row)
            except csv.Error as exc:
                logger.debug(f"CSV parse validation failed for {csv_path}: {exc}")
                is_malformed = True

            if not is_malformed:
                manifest_status, meta_sig, manifest_details = self._verify_csv_manifest(
                    csv_path, raw_bytes, len(parsed_rows)
                )
                if manifest_status in ("verified", "missing"):
                    return (parsed_rows, manifest_status)

                combined_sig = (sig_after, meta_sig)
                if combined_sig == last_manifest_sig:
                    unchanged_manifest_attempts += 1
                else:
                    last_manifest_sig = combined_sig
                    unchanged_manifest_attempts = 0

                if unchanged_manifest_attempts >= 3 or time.monotonic() >= deadline:
                    logger.warning(
                        "CSV manifest mismatch for %s (%s); importing rows without destructive pruning to prevent data loss.",
                        csv_path,
                        manifest_details,
                    )
                    return (parsed_rows, "mismatch")

                time.sleep(stability_interval)
                continue

            if sig_after == last_malformed_sig:
                unchanged_malformed_attempts += 1
            else:
                last_malformed_sig = sig_after
                unchanged_malformed_attempts = 0

            if unchanged_malformed_attempts >= 2 or time.monotonic() >= deadline:
                logger.warning(
                    f"Incomplete or truncated CSV detected, skipping import to prevent data loss: {csv_path}"
                )
                return (None, "malformed")

            time.sleep(stability_interval)

    def import_library_csv(
        self, csv_path: Path, run_timestamp: Optional[str] = None
    ) -> int:
        """
        Import PlexLibexport.csv into the database

        Args:
            csv_path: Path to PlexLibexport.csv
            run_timestamp: Optional timestamp for this run (default: current time)

        Returns:
            Number of records imported
        """
        if not csv_path.exists():
            logger.error(f"CSV file not found: {csv_path}")
            return 0

        if run_timestamp is None:
            run_timestamp = datetime.now().isoformat()

        logger.info(f"Importing PlexLibexport.csv: {csv_path}")
        logger.debug(f"Run timestamp: {run_timestamp}")

        rows, manifest_status = self._read_stable_csv_with_manifest(csv_path)
        if rows is None:
            return 0

        records_to_insert = []
        try:
            for clean_row in rows:
                try:
                    # Skip empty rows (check critical fields)
                    if not clean_row.get("title") and not clean_row.get(
                        "ratingKey"
                    ):
                        logger.debug("Skipping empty row")
                        continue

                    records_to_insert.append((
                        run_timestamp,
                        clean_row.get("Library Name", ""),
                        clean_row.get("Library Type", ""),
                        clean_row.get("Library Language", ""),
                        clean_row.get("title", ""),
                        clean_row.get("Resolution", ""),
                        clean_row.get("originalTitle", ""),
                        clean_row.get("SeasonNames", ""),
                        clean_row.get("SeasonNumbers", ""),
                        clean_row.get("SeasonRatingKeys", ""),
                        clean_row.get("year", ""),
                        clean_row.get("tvdbid", ""),
                        clean_row.get("imdbid", ""),
                        clean_row.get("tmdbid", ""),
                        clean_row.get("ratingKey", ""),
                        clean_row.get("Path", ""),
                        clean_row.get("RootFoldername", ""),
                        clean_row.get("extraFolder", ""),
                        clean_row.get("MultipleVersions", ""),
                        clean_row.get("PlexPosterUrl", ""),
                        clean_row.get("PlexBackgroundUrl", ""),
                        clean_row.get("PlexSeasonUrls", ""),
                        clean_row.get("Labels", ""),
                    ))
                except Exception as e:
                    logger.warning(f"Error importing row: {e}")
                    continue

            # Batch insert all records in one transaction
            if records_to_insert:
                with self.lock:
                    conn = self._get_connection()
                    cursor = conn.cursor()
                    imported_libs = {rec[1].strip().lower() for rec in records_to_insert if rec[1] and rec[1].strip()}
                    existing_counts = self._get_library_row_counts(cursor, "plex_library_export", imported_libs)
                    cursor.executemany(
                        """
                        INSERT OR REPLACE INTO plex_library_export (
                            run_timestamp, library_name, library_type, library_language,
                            title, resolution, original_title, season_names, season_numbers,
                            season_rating_keys, year, tvdbid, imdbid, tmdbid, rating_key,
                            path, root_foldername, extra_folder, multiple_versions,
                            plex_poster_url, plex_background_url, plex_season_urls, labels,
                            updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (datetime('now', 'localtime')))
                        """,
                        records_to_insert
                    )
                    imported_count = cursor.rowcount
                    pruned_stale = self._prune_stale_library_rows(
                        cursor,
                        "plex_library_export",
                        run_timestamp,
                        imported_libs,
                        existing_counts,
                        manifest_status,
                    )
                    conn.commit()
                    conn.close()

                    skipped_count = len(records_to_insert) - imported_count

                    logger.info(
                        f"✓ Imported {imported_count} library records (skipped {skipped_count} duplicates, pruned {pruned_stale} stale)"
                    )
                    return imported_count
            else:
                logger.warning("No valid records found in Plex library CSV.")
                return 0

        except Exception as e:
            logger.error(f"Error importing library CSV: {e}", exc_info=True)
            if 'conn' in locals():
                try:
                    conn.rollback()
                    conn.close()
                except Exception as re:
                    logger.error(f"Rollback failed: {re}")
            return 0 # Return 0 on failure

    def import_episode_csv(
        self, csv_path: Path, run_timestamp: Optional[str] = None
    ) -> int:
        """
        Import PlexEpisodeExport.csv into the database

        Args:
            csv_path: Path to PlexEpisodeExport.csv
            run_timestamp: Optional timestamp for this run (default: current time)

        Returns:
            Number of records imported
        """
        if not csv_path.exists():
            logger.error(f"CSV file not found: {csv_path}")
            return 0

        if run_timestamp is None:
            run_timestamp = datetime.now().isoformat()

        logger.info(f"Importing PlexEpisodeExport.csv: {csv_path}")
        logger.debug(f"Run timestamp: {run_timestamp}")

        rows = self._read_stable_csv_rows(csv_path)
        if rows is None:
            return 0

        records_to_insert = []
        try:
            for clean_row in rows:
                try:
                    # Skip empty rows (check critical fields)
                    if not clean_row.get("Show Name") and not clean_row.get(
                        "Season Number"
                    ):
                        logger.debug("Skipping empty row")
                        continue

                    records_to_insert.append((
                        run_timestamp,
                        clean_row.get("Show Name", ""),
                        clean_row.get("Type", ""),
                        clean_row.get("tvdbid", ""),
                        clean_row.get("tmdbid", ""),
                        clean_row.get("Library Name", ""),
                        clean_row.get("Season Number", ""),
                        clean_row.get("Episodes", ""),
                        clean_row.get("Title", ""),
                        clean_row.get("RatingKeys", ""),
                        clean_row.get("PlexTitleCardUrls", ""),
                        clean_row.get("Resolutions", ""),
                    ))
                except Exception as e:
                    logger.warning(f"Error importing row: {e}")
                    continue

            # Batch insert all records in one transaction
            if records_to_insert:
                with self.lock:
                    conn = self._get_connection()
                    cursor = conn.cursor()
                    cursor.executemany(
                        """
                        INSERT OR REPLACE INTO plex_episode_export (
                            run_timestamp, show_name, type, tvdbid, tmdbid,
                            library_name, season_number, episodes, title,
                            rating_keys, plex_titlecard_urls, resolutions,
                            updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (datetime('now', 'localtime')))
                        """,
                        records_to_insert,
                    )
                    conn.commit()
                    conn.close()

                    imported_count = cursor.rowcount
                    skipped_count = len(records_to_insert) - imported_count

                    logger.info(
                        f"✓ Imported {imported_count} episode records (skipped {skipped_count} duplicates)"
                    )
                    return imported_count
            else:
                logger.warning("No valid records found in Plex episode CSV.")
                return 0

        except Exception as e:
            logger.error(f"Error importing episode CSV: {e}", exc_info=True)
            if 'conn' in locals():
                try:
                    conn.rollback()
                    conn.close()
                except Exception as re:
                    logger.error(f"Rollback failed: {re}")
            return 0 # Return 0 on failure

    def import_other_library_csv(
        self, csv_path: Path, run_timestamp: Optional[str] = None
    ) -> int:
        """
        Import OtherMediaServerLibExport.csv (Jellyfin/Emby) into the database

        Args:
            csv_path: Path to OtherMediaServerLibExport.csv
            run_timestamp: Optional timestamp for this run (default: current time)

        Returns:
            Number of records imported
        """
        if not csv_path.exists():
            logger.error(f"CSV file not found: {csv_path}")
            return 0

        if run_timestamp is None:
            run_timestamp = datetime.now().isoformat()

        logger.info(f"Importing OtherMediaServerLibExport.csv: {csv_path}")
        logger.debug(f"Run timestamp: {run_timestamp}")

        rows, manifest_status = self._read_stable_csv_with_manifest(csv_path)
        if rows is None:
            return 0

        records_to_insert = []
        try:
            for clean_row in rows:
                try:
                    # Skip empty rows (check critical fields)
                    if not clean_row.get("title") and not clean_row.get("Id"):
                        logger.debug("Skipping empty row")
                        continue

                    records_to_insert.append((
                        run_timestamp,
                        clean_row.get("Library Name", ""),
                        clean_row.get("Library Type", ""),
                        clean_row.get("Library Language", ""),
                        clean_row.get("Id", ""),
                        clean_row.get("title", ""),
                        clean_row.get("originalTitle", ""),
                        clean_row.get("year", ""),
                        clean_row.get("Resolution", ""),
                        clean_row.get("imdbid", ""),
                        clean_row.get("tmdbid", ""),
                        clean_row.get("tvdbid", ""),
                        clean_row.get("Path", ""),
                        clean_row.get("RootFoldername", ""),
                        clean_row.get("extraFolder", ""),
                        clean_row.get("OtherMediaServerPosterUrl", ""),
                        clean_row.get("OtherMediaServerBackgroundUrl", ""),
                        clean_row.get("Labels", ""),
                    ))
                except Exception as e:
                    logger.warning(f"Error importing row: {e}")
                    continue

            # Batch insert all records in one transaction
            if records_to_insert:
                with self.lock:
                    conn = self._get_connection()
                    cursor = conn.cursor()
                    imported_libs = {rec[1].strip().lower() for rec in records_to_insert if rec[1] and rec[1].strip()}
                    existing_counts = self._get_library_row_counts(cursor, "other_media_library_export", imported_libs)
                    cursor.executemany(
                        """
                        INSERT OR REPLACE INTO other_media_library_export (
                            run_timestamp, library_name, library_type, library_language,
                            media_id, title, original_title, year, resolution,
                            imdbid, tmdbid, tvdbid, path, root_foldername,
                            extra_folder, other_media_poster_url, other_media_background_url, labels,
                            updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (datetime('now', 'localtime')))
                        """,
                        records_to_insert,
                    )
                    imported_count = cursor.rowcount
                    pruned_stale = self._prune_stale_library_rows(
                        cursor,
                        "other_media_library_export",
                        run_timestamp,
                        imported_libs,
                        existing_counts,
                        manifest_status,
                    )
                    conn.commit()
                    conn.close()

                    skipped_count = len(records_to_insert) - imported_count

                    logger.info(
                        f"✓ Imported {imported_count} OtherMedia library records (skipped {skipped_count} duplicates, pruned {pruned_stale} stale)"
                    )
                    return imported_count
            else:
                logger.warning("No valid records found in OtherMedia library CSV.")
                return 0

        except Exception as e:
            logger.error(f"Error importing OtherMedia library CSV: {e}", exc_info=True)
            if 'conn' in locals():
                try:
                    conn.rollback()
                    conn.close()
                except Exception as re:
                    logger.error(f"Rollback failed: {re}")
            return 0 # Return 0 on failure

    def import_other_episode_csv(
        self, csv_path: Path, run_timestamp: Optional[str] = None
    ) -> int:
        """
        Import OtherMediaServerEpisodeExport.csv (Jellyfin/Emby) into the database

        Args:
            csv_path: Path to OtherMediaServerEpisodeExport.csv
            run_timestamp: Optional timestamp for this run (default: current time)

        Returns:
            Number of records imported
        """
        if not csv_path.exists():
            logger.error(f"CSV file not found: {csv_path}")
            return 0

        if run_timestamp is None:
            run_timestamp = datetime.now().isoformat()

        logger.info(f"Importing OtherMediaServerEpisodeExport.csv: {csv_path}")
        logger.debug(f"Run timestamp: {run_timestamp}")

        rows = self._read_stable_csv_rows(csv_path)
        if rows is None:
            return 0

        records_to_insert = []
        try:
            for clean_row in rows:
                try:
                    # Skip empty rows (check critical fields)
                    if not clean_row.get("Show Name") and not clean_row.get(
                        "Season Number"
                    ):
                        logger.debug("Skipping empty row")
                        continue

                    records_to_insert.append((
                        run_timestamp,
                        clean_row.get("Show Name", ""),
                        clean_row.get("Type", ""),
                        clean_row.get("tvdbid", ""),
                        clean_row.get("tmdbid", ""),
                        clean_row.get("imdbid", ""),
                        clean_row.get("Library Name", ""),
                        clean_row.get("Season Number", ""),
                        clean_row.get("Episodes", ""),
                        clean_row.get("Title", ""),
                        clean_row.get("RatingKeys", ""),
                        clean_row.get("OtherMediaServerTitleCardUrls", ""),
                        clean_row.get("Resolutions", ""),
                    ))
                except Exception as e:
                    logger.warning(f"Error importing row: {e}")
                    continue

            # Batch insert all records in one transaction
            if records_to_insert:
                with self.lock:
                    conn = self._get_connection()
                    cursor = conn.cursor()
                    cursor.executemany(
                        """
                        INSERT OR REPLACE INTO other_media_episode_export (
                            run_timestamp, show_name, type, tvdbid, tmdbid, imdbid,
                            library_name, season_number, episodes, title,
                            rating_keys, other_media_titlecard_urls, resolutions,
                            updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (datetime('now', 'localtime')))
                        """,
                        records_to_insert,
                    )
                    conn.commit()
                    conn.close()

                    imported_count = cursor.rowcount
                    skipped_count = len(records_to_insert) - imported_count

                    logger.info(
                        f"✓ Imported {imported_count} OtherMedia episode records (skipped {skipped_count} duplicates)"
                    )
                    return imported_count
            else:
                logger.warning("No valid records found in OtherMedia episode CSV.")
                return 0

        except Exception as e:
            logger.error(f"Error importing OtherMedia episode CSV: {e}", exc_info=True)
            if 'conn' in locals():
                try:
                    conn.rollback()
                    conn.close()
                except Exception as re:
                    logger.error(f"Rollback failed: {re}")
            return 0 # Return 0 on failure

    def import_latest_csvs(self) -> Dict[str, int]:
        """
        Import the latest Plex CSV files from the Logs directory
        Relies on UNIQUE constraints to handle duplicates.

        Returns:
            Dictionary with import counts
        """
        library_csv = LOGS_DIR / "PlexLibexport.csv"
        episode_csv = LOGS_DIR / "PlexEpisodeExport.csv"

        results = {
            "library_count": 0,
            "episode_count": 0,
            "run_timestamp": datetime.now().isoformat(), # Use a single timestamp for this import run
        }

        logger.info(f"Starting Plex CSV import, run_timestamp: {results['run_timestamp']}")

        if library_csv.exists():
            if not self._is_within_logs_dir(library_csv):
                logger.warning(f"Skipping PlexLibexport.csv outside Logs directory: {library_csv}")
            else:
                try:
                    results["library_count"] = self.import_library_csv(
                        library_csv, results["run_timestamp"]
                    )
                except Exception as e:
                    logger.error(f"Error importing PlexLibexport.csv: {e}", exc_info=True)
        else:
            logger.warning(f"PlexLibexport.csv not found at {library_csv}")

        if episode_csv.exists():
            if not self._is_within_logs_dir(episode_csv):
                logger.warning(f"Skipping PlexEpisodeExport.csv outside Logs directory: {episode_csv}")
            else:
                try:
                    results["episode_count"] = self.import_episode_csv(
                        episode_csv, results["run_timestamp"]
                    )
                except Exception as e:
                    logger.error(f"Error importing PlexEpisodeExport.csv: {e}", exc_info=True)
        else:
            logger.warning(f"PlexEpisodeExport.csv not found at {episode_csv}")

        return results

    def lookup_library_type_by_name(self, library_name: str) -> Optional[str]:
        """
        Lookup library type (movie/show) by library name

        Args:
            library_name: The library folder name (e.g., "TestMovies", "TestSerien")

        Returns:
            Library type string ("movie" or "show"), or None if not found
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                # Try Plex library export first (latest run)
                cursor.execute(
                    """
                    SELECT library_type
                    FROM plex_library_export
                    WHERE library_name = ?
                    ORDER BY run_timestamp DESC
                    LIMIT 1
                    """,
                    (library_name,),
                )

                result = cursor.fetchone()

                if result:
                    conn.close()
                    return result["library_type"].lower() if result["library_type"] else None

                # Try other media server export (Jellyfin/Emby) if Plex not found
                cursor.execute(
                    """
                    SELECT library_type
                    FROM other_media_library_export
                    WHERE library_name = ?
                    ORDER BY run_timestamp DESC
                    LIMIT 1
                    """,
                    (library_name,),
                )

                result = cursor.fetchone()
                conn.close()

                if result:
                    return result["library_type"].lower() if result["library_type"] else None

                return None

            except Exception as e:
                logger.error(f"Error looking up library type for {library_name}: {e}")
                if 'conn' in locals():
                    conn.close()
                return None

    def _table_and_id_col(self, server_type: str) -> Tuple[str, str]:
        if str(server_type or "").strip().lower() == "plex":
            return "plex_library_export", "rating_key"
        return "other_media_library_export", "media_id"

    def lookup_item_identity(self, server_type: str, item_id: str) -> Optional[Tuple[str, str]]:
        """Look up (library_name, root_foldername) for a media item ID."""
        table, id_col = self._table_and_id_col(server_type)
        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute(
                    f"SELECT library_name, root_foldername FROM {table} WHERE {id_col} = ? ORDER BY id DESC LIMIT 1",
                    (str(item_id),),
                )
                row = cursor.fetchone()
                if row:
                    lib = str(row["library_name"] or "").strip()
                    root = str(row["root_foldername"] or "").strip()
                    if lib and root:
                        return (lib, root)
                return None
            except Exception as e:
                logger.error("Error looking up item identity %s/%s: %s", server_type, item_id, e)
                return None
            finally:
                if conn is not None:
                    conn.close()

    def delete_item(self, server_type: str, item_id: str) -> int:
        """Delete a single media item from its library export table by server item ID."""
        table, id_col = self._table_and_id_col(server_type)
        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.execute(
                    f"DELETE FROM {table} WHERE {id_col} = ?",
                    (str(item_id),),
                )
                deleted = max(0, cursor.rowcount)
                conn.commit()
                return deleted
            except Exception as e:
                logger.error("Error deleting %s item %s from %s: %s", server_type, item_id, table, e)
                if conn is not None:
                    conn.rollback()
                return 0
            finally:
                if conn is not None:
                    conn.close()

    def get_active_rootfolders_by_library(
        self,
        server_type: str,
        run_timestamp: Optional[str] = None,
    ) -> Dict[str, Set[str]]:
        """Return active root_foldername sets grouped by library_name."""
        table, _ = self._table_and_id_col(server_type)
        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                if run_timestamp:
                    cursor.execute(
                        f"SELECT library_name, root_foldername FROM {table} WHERE run_timestamp = ?",
                        (run_timestamp,),
                    )
                else:
                    cursor.execute(f"SELECT library_name, root_foldername FROM {table}")
                active: Dict[str, Set[str]] = {}
                for row in cursor.fetchall():
                    lib = str(row["library_name"] or "").strip()
                    root = str(row["root_foldername"] or "").strip()
                    if lib and root:
                        active.setdefault(lib, set()).add(root)
                return active
            except Exception as e:
                logger.error("Error reading active rootfolders from %s: %s", table, e)
                return {}
            finally:
                if conn is not None:
                    conn.close()

    def prune_missing_from_libraries(
        self,
        server_type: str,
        active_by_library: Dict[str, Set[str]],
    ) -> int:
        """Remove export rows whose root_foldername is no longer present in the checked libraries."""
        table, _ = self._table_and_id_col(server_type)
        normalized: Dict[str, Set[str]] = {}
        for lib_name, roots in (active_by_library or {}).items():
            lib_norm = str(lib_name or "").strip().lower()
            root_set = {str(r).strip().lower() for r in (roots or ()) if r is not None and str(r).strip()}
            if lib_norm and root_set:
                normalized.setdefault(lib_norm, set()).update(root_set)

        if not normalized:
            return 0

        deleted_total = 0
        chunk_size = 500
        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                for lib_norm, active_roots in normalized.items():
                    cursor.execute(
                        f"""
                        SELECT id, root_foldername FROM {table}
                        WHERE LOWER(TRIM(library_name)) = ?
                          AND root_foldername IS NOT NULL
                          AND TRIM(root_foldername) != ''
                        """,
                        (lib_norm,),
                    )
                    stale_ids = [
                        row["id"]
                        for row in cursor.fetchall()
                        if str(row["root_foldername"]).strip().lower() not in active_roots
                    ]
                    for start in range(0, len(stale_ids), chunk_size):
                        batch = stale_ids[start:start + chunk_size]
                        placeholders = ",".join("?" for _ in batch)
                        cursor.execute(f"DELETE FROM {table} WHERE id IN ({placeholders})", batch)
                        deleted_total += max(0, cursor.rowcount)
                conn.commit()
                return deleted_total
            except Exception as e:
                logger.error("Error pruning missing items from %s: %s", table, e)
                if conn is not None:
                    conn.rollback()
                return 0
            finally:
                if conn is not None:
                    conn.close()

    def get_all_runs(self) -> List[str]:
        """Get list of all unique run timestamps from both library and episode tables"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                cursor.execute(
                    """
                    SELECT DISTINCT run_timestamp
                    FROM (
                        SELECT run_timestamp FROM plex_library_export
                        UNION
                        SELECT run_timestamp FROM plex_episode_export
                    )
                    ORDER BY run_timestamp DESC
                    """
                )

                runs = [row["run_timestamp"] for row in cursor.fetchall()]
                conn.close()

                return runs

            except Exception as e:
                logger.error(f"Error getting runs: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def get_library_data(
        self,
        run_timestamp: Optional[str] = None,
        limit: Optional[int] = None,
        root_foldername: Optional[str] = None,
    ) -> List[Dict]:
        """
        Get library export data

        Args:
            run_timestamp: Optional specific run to query (default: latest)
            limit: Optional limit on number of results
            root_foldername: Optional filter on root folder name

        Returns:
            List of library records
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                if run_timestamp:
                    query = "SELECT * FROM plex_library_export WHERE run_timestamp = ?"
                    params = [run_timestamp]
                else:
                    # Get latest run
                    query = """
                        SELECT * FROM plex_library_export
                        WHERE run_timestamp = (SELECT MAX(run_timestamp) FROM plex_library_export)
                    """
                    params = []

                if root_foldername:
                    query += " AND root_foldername = ?"
                    params.append(root_foldername)

                query += " ORDER BY title"

                if limit:
                    query += " LIMIT ?"
                    params.append(limit)

                cursor.execute(query, params)
                rows = cursor.fetchall()

                results = [dict(row) for row in rows]
                conn.close()

                return results

            except Exception as e:
                logger.error(f"Error getting library data: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def get_episode_data(
        self, run_timestamp: Optional[str] = None, limit: Optional[int] = None
    ) -> List[Dict]:
        """
        Get episode export data

        Args:
            run_timestamp: Optional specific run to query (default: latest)
            limit: Optional limit on number of results

        Returns:
            List of episode records
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                if run_timestamp:
                    query = "SELECT * FROM plex_episode_export WHERE run_timestamp = ? ORDER BY show_name, season_number"
                    params = [run_timestamp]
                else:
                    # Get latest run
                    query = """
                        SELECT * FROM plex_episode_export
                        WHERE run_timestamp = (SELECT MAX(run_timestamp) FROM plex_episode_export)
                        ORDER BY show_name, season_number
                    """
                    params = []

                if limit:
                    query += " LIMIT ?"
                    params.append(limit)

                cursor.execute(query, params)
                rows = cursor.fetchall()

                results = [dict(row) for row in rows]
                conn.close()

                return results

            except Exception as e:
                logger.error(f"Error getting episode data: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def import_other_latest_csvs(self) -> Dict[str, int]:
        """
        Import the latest OtherMedia CSV files from the Logs directory
        Relies on UNIQUE constraints to handle duplicates.

        Returns:
            Dictionary with import counts
        """
        library_csv = LOGS_DIR / "OtherMediaServerLibExport.csv"
        episode_csv = LOGS_DIR / "OtherMediaServerEpisodeExport.csv"

        results = {
            "library_count": 0,
            "episode_count": 0,
            "run_timestamp": datetime.now().isoformat(), # Use a single timestamp for this import run
        }

        logger.info(f"Starting OtherMedia CSV import, run_timestamp: {results['run_timestamp']}")

        if library_csv.exists():
            if not self._is_within_logs_dir(library_csv):
                logger.warning(f"Skipping OtherMediaServerLibExport.csv outside Logs directory: {library_csv}")
            else:
                try:
                    results["library_count"] = self.import_other_library_csv(
                        library_csv, results["run_timestamp"]
                    )
                except Exception as e:
                    logger.error(f"Error importing OtherMediaServerLibExport.csv: {e}", exc_info=True)
        else:
            logger.warning(f"OtherMediaServerLibExport.csv not found at {library_csv}")

        if episode_csv.exists():
            if not self._is_within_logs_dir(episode_csv):
                logger.warning(f"Skipping OtherMediaServerEpisodeExport.csv outside Logs directory: {episode_csv}")
            else:
                try:
                    results["episode_count"] = self.import_other_episode_csv(
                        episode_csv, results["run_timestamp"]
                    )
                except Exception as e:
                    logger.error(f"Error importing OtherMediaServerEpisodeExport.csv: {e}", exc_info=True)
        else:
            logger.warning(
                f"OtherMediaServerEpisodeExport.csv not found at {episode_csv}"
            )

        return results

    def get_other_all_runs(self) -> List[str]:
        """Get list of all unique run timestamps from OtherMedia tables"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                cursor.execute(
                    """
                    SELECT DISTINCT run_timestamp
                    FROM (
                        SELECT run_timestamp FROM other_media_library_export
                        UNION
                        SELECT run_timestamp FROM other_media_episode_export
                    )
                    ORDER BY run_timestamp DESC
                    """
                )

                runs = [row["run_timestamp"] for row in cursor.fetchall()]
                conn.close()

                return runs

            except Exception as e:
                logger.error(f"Error getting OtherMedia runs: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def get_other_library_data(
        self,
        run_timestamp: Optional[str] = None,
        limit: Optional[int] = None,
        root_foldername: Optional[str] = None,
    ) -> List[Dict]:
        """
        Get OtherMedia library data for a specific run or all runs

        Args:
            run_timestamp: Optional specific run to query (default: latest)
            limit: Optional limit on number of results
            root_foldername: Optional filter on root folder name

        Returns:
            List of library records
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                where = []
                params = []
                if run_timestamp:
                    where.append("run_timestamp = ?")
                    params.append(run_timestamp)
                if root_foldername:
                    where.append("root_foldername = ?")
                    params.append(root_foldername)

                query = "SELECT * FROM other_media_library_export"
                if where:
                    query += " WHERE " + " AND ".join(where)
                if run_timestamp:
                    query += " ORDER BY library_name, title"
                else:
                    query += " ORDER BY run_timestamp DESC, library_name, title"

                if limit:
                    query += " LIMIT ?"
                    params.append(limit)

                cursor.execute(query, params)
                results = [dict(row) for row in cursor.fetchall()]
                conn.close()
                return results

            except Exception as e:
                logger.error(f"Error getting OtherMedia library data: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def get_other_episode_data(
        self, run_timestamp: Optional[str] = None, limit: Optional[int] = None
    ) -> List[Dict]:
        """
        Get OtherMedia episode data for a specific run or all runs

        Args:
            run_timestamp: Optional specific run to query (default: latest)
            limit: Optional limit on number of results

        Returns:
            List of episode records
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                if run_timestamp:
                    query = """
                        SELECT * FROM other_media_episode_export
                        WHERE run_timestamp = ?
                        ORDER BY show_name, season_number
                    """
                    params = [run_timestamp]
                else:
                    query = "SELECT * FROM other_media_episode_export ORDER BY run_timestamp DESC, show_name, season_number"
                    params = []

                if limit:
                    query += " LIMIT ?"
                    params.append(limit)

                cursor.execute(query, params)
                results = [dict(row) for row in cursor.fetchall()]
                conn.close()
                return results

            except Exception as e:
                logger.error(f"Error getting OtherMedia episode data: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def get_other_statistics(self) -> Dict:
        """Get OtherMedia database statistics"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                stats = {}

                # Total runs (from both tables)
                cursor.execute(
                    """
                    SELECT COUNT(DISTINCT run_timestamp) FROM (
                        SELECT run_timestamp FROM other_media_library_export
                        UNION
                        SELECT run_timestamp FROM other_media_episode_export
                    )
                    """
                )
                stats["total_runs"] = cursor.fetchone()[0]

                # Total library items
                cursor.execute("SELECT COUNT(*) FROM other_media_library_export")
                stats["total_library_records"] = cursor.fetchone()[0]

                # Total episode records
                cursor.execute("SELECT COUNT(*) FROM other_media_episode_export")
                stats["total_episode_records"] = cursor.fetchone()[0]

                # Latest run timestamp (from both tables)
                cursor.execute(
                    """
                    SELECT MAX(run_timestamp) FROM (
                        SELECT run_timestamp FROM other_media_library_export
                        UNION
                        SELECT run_timestamp FROM other_media_episode_export
                    )
                    """
                )
                stats["latest_run"] = cursor.fetchone()[0]

                # Items in latest run
                if stats["latest_run"]:
                    cursor.execute(
                        "SELECT COUNT(*) FROM other_media_library_export WHERE run_timestamp = ?",
                        (stats["latest_run"],),
                    )
                    stats["latest_run_library_count"] = cursor.fetchone()[0]

                    cursor.execute(
                        "SELECT COUNT(*) FROM other_media_episode_export WHERE run_timestamp = ?",
                        (stats["latest_run"],),
                    )
                    stats["latest_run_episode_count"] = cursor.fetchone()[0]

                    # Count actual episodes (sum of episode numbers in latest run)
                    cursor.execute(
                        """
                        SELECT SUM(
                            CASE
                                WHEN episodes IS NOT NULL AND episodes != ''
                                THEN LENGTH(episodes) - LENGTH(REPLACE(episodes, ',', '')) + 1
                                ELSE 0
                            END
                        ) FROM other_media_episode_export WHERE run_timestamp = ?
                        """,
                        (stats["latest_run"],),
                    )
                    result = cursor.fetchone()[0]
                    stats["latest_run_total_episodes"] = result if result else 0

                conn.close()
                return stats

            except Exception as e:
                logger.error(f"Error getting OtherMedia statistics: {e}")
                if 'conn' in locals():
                    conn.close()
                return {}

    def get_statistics(self) -> Dict:
        """Get database statistics"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                stats = {}

                # Total runs (from both tables)
                cursor.execute(
                    """
                    SELECT COUNT(DISTINCT run_timestamp) FROM (
                        SELECT run_timestamp FROM plex_library_export
                        UNION
                        SELECT run_timestamp FROM plex_episode_export
                    )
                    """
                )
                stats["total_runs"] = cursor.fetchone()[0]

                # Total library items
                cursor.execute("SELECT COUNT(*) FROM plex_library_export")
                stats["total_library_records"] = cursor.fetchone()[0]

                # Total episode records
                cursor.execute("SELECT COUNT(*) FROM plex_episode_export")
                stats["total_episode_records"] = cursor.fetchone()[0]

                # Latest run timestamp (from both tables)
                cursor.execute(
                    """
                    SELECT MAX(run_timestamp) FROM (
                        SELECT run_timestamp FROM plex_library_export
                        UNION
                        SELECT run_timestamp FROM plex_episode_export
                    )
                    """
                )
                stats["latest_run"] = cursor.fetchone()[0]

                # Items in latest run
                if stats["latest_run"]:
                    cursor.execute(
                        "SELECT COUNT(*) FROM plex_library_export WHERE run_timestamp = ?",
                        (stats["latest_run"],),
                    )
                    stats["latest_run_library_count"] = cursor.fetchone()[0]

                    cursor.execute(
                        "SELECT COUNT(*) FROM plex_episode_export WHERE run_timestamp = ?",
                        (stats["latest_run"],),
                    )
                    stats["latest_run_episode_count"] = cursor.fetchone()[0]

                    # Count actual episodes (sum of episode numbers in latest run)
                    cursor.execute(
                        """
                        SELECT SUM(
                            CASE
                                WHEN episodes IS NOT NULL AND episodes != ''
                                THEN LENGTH(episodes) - LENGTH(REPLACE(episodes, ',', '')) + 1
                                ELSE 0
                            END
                        ) FROM plex_episode_export WHERE run_timestamp = ?
                        """,
                        (stats["latest_run"],),
                    )
                    result = cursor.fetchone()[0]
                    stats["latest_run_total_episodes"] = result if result else 0

                conn.close()
                return stats

            except Exception as e:
                logger.error(f"Error getting statistics: {e}")
                if 'conn' in locals():
                    conn.close()
                return {}


# Global database instance
# This is created by main.py in the lifespan event
# media_export_db = MediaExportDatabase()
# We remove this line - main.py will create the instance


if __name__ == "__main__":
    # Setup logging for standalone testing
    logging.basicConfig(
        level=logging.DEBUG,
        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    )

    # Test the database
    db = MediaExportDatabase()

    # Try to import latest CSVs
    results = db.import_latest_csvs()
    print(f"\nImport Results: {results}")

    # Get statistics
    stats = db.get_statistics()
    print(f"\nDatabase Statistics:")
    for key, value in stats.items():
        print(f"  {key}: {value}")

    # Close the connection when done
    # db.close() # No longer needed