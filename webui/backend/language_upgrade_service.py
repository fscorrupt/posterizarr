"""Per-library target language upgrade detection, notifications, labels/tags, and DateCreated bump."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import sqlite3
import threading
import xml.etree.ElementTree as ET
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple

import httpx

logger = logging.getLogger("PosterizarrUI")

# Canonical ISO 639-1 mapping for common ISO 639-2/B, 639-2/T, and English/native names.
_LANG_ALIASES: Dict[str, str] = {
    "de": "de", "deu": "de", "ger": "de", "german": "de", "deutsch": "de",
    "en": "en", "eng": "en", "english": "en", "englisch": "en",
    "fr": "fr", "fra": "fr", "fre": "fr", "french": "fr", "franzoesisch": "fr", "français": "fr",
    "es": "es", "spa": "es", "spanish": "es", "espanol": "es", "español": "es", "spanisch": "es",
    "it": "it", "ita": "it", "italian": "it", "italiano": "it", "italienisch": "it",
    "pt": "pt", "por": "pt", "portuguese": "pt", "portugues": "pt", "português": "pt",
    "nl": "nl", "nld": "nl", "dut": "nl", "dutch": "nl", "nederlands": "nl",
    "ja": "ja", "jpn": "ja", "japanese": "ja", "japanisch": "ja",
    "ko": "ko", "kor": "ko", "korean": "ko", "koreanisch": "ko",
    "zh": "zh", "zho": "zh", "chi": "zh", "chinese": "zh", "mandarin": "zh", "cantonese": "zh",
    "ru": "ru", "rus": "ru", "russian": "ru", "russisch": "ru",
    "pl": "pl", "pol": "pl", "polish": "pl", "polnisch": "pl",
    "tr": "tr", "tur": "tr", "turkish": "tr", "tuerkisch": "tr", "türkisch": "tr",
    "sv": "sv", "swe": "sv", "swedish": "sv", "svenska": "sv",
    "da": "da", "dan": "da", "danish": "da", "dansk": "da",
    "no": "no", "nor": "no", "nob": "no", "nno": "no", "norwegian": "no", "norsk": "no",
    "fi": "fi", "fin": "fi", "finnish": "fi", "suomi": "fi",
    "cs": "cs", "ces": "cs", "cze": "cs", "czech": "cs",
    "sk": "sk", "slk": "sk", "slo": "sk", "slovak": "sk",
    "hu": "hu", "hun": "hu", "hungarian": "hu",
    "ro": "ro", "ron": "ro", "rum": "ro", "romanian": "ro",
    "el": "el", "ell": "el", "gre": "el", "greek": "el",
    "ar": "ar", "ara": "ar", "arabic": "ar",
    "he": "he", "heb": "he", "hebrew": "he",
    "hi": "hi", "hin": "hi", "hindi": "hi",
    "th": "th", "tha": "th", "thai": "th",
    "vi": "vi", "vie": "vi", "vietnamese": "vi",
    "uk": "uk", "ukr": "uk", "ukrainian": "uk",
    "bg": "bg", "bul": "bg", "bulgarian": "bg",
    "hr": "hr", "hrv": "hr", "croatian": "hr",
    "sr": "sr", "srp": "sr", "serbian": "sr",
    "sl": "sl", "slv": "sl", "slovenian": "sl",
    "id": "id", "ind": "id", "indonesian": "id",
    "ca": "ca", "cat": "ca", "catalan": "ca",
}

DEFAULT_LABEL_TEMPLATE = "Updated-{LANG}"
DEFAULT_LABEL_EXPIRY_DAYS = 14


def normalize_language_code(raw: Any) -> str:
    """Normalize a language code or name (e.g. 'ger', 'de-DE', 'Deutsch') to a canonical code."""
    text = str(raw or "").strip().lower()
    if not text:
        return ""
    if text in _LANG_ALIASES:
        return _LANG_ALIASES[text]
    # Strip region/script suffix (e.g. 'de-de', 'pt_br')
    base = re.split(r"[-_\s]+", text, maxsplit=1)[0]
    if base in _LANG_ALIASES:
        return _LANG_ALIASES[base]
    return base


def normalize_language_list(values: Any) -> List[str]:
    """Parse list or comma-separated string of languages into deduplicated canonical codes."""
    if values is None:
        return []
    if isinstance(values, str):
        raw_items = re.split(r"[,;\s]+", values)
    elif isinstance(values, Iterable):
        raw_items = list(values)
    else:
        return []
    result: List[str] = []
    seen: Set[str] = set()
    for item in raw_items:
        code = normalize_language_code(item)
        if code and code not in seen:
            seen.add(code)
            result.append(code)
    return result


def sanitize_language_upgrade_libraries(raw: Any) -> Dict[str, Dict[str, Any]]:
    """Validate and normalize per-library language upgrade settings."""
    if not isinstance(raw, dict):
        return {}
    cleaned: Dict[str, Dict[str, Any]] = {}
    for lib_name, entry in raw.items():
        name = str(lib_name or "").strip()
        if not name or not isinstance(entry, dict):
            continue
        target_langs = normalize_language_list(entry.get("target_languages"))
        try:
            expiry_days = int(entry.get("label_expiry_days", DEFAULT_LABEL_EXPIRY_DAYS))
        except (TypeError, ValueError):
            expiry_days = DEFAULT_LABEL_EXPIRY_DAYS
        expiry_days = max(0, min(365, expiry_days))
        label_text = str(entry.get("label_text") or DEFAULT_LABEL_TEMPLATE).strip() or DEFAULT_LABEL_TEMPLATE
        label_text = label_text[:64]
        cleaned[name] = {
            "enabled": bool(entry.get("enabled", False)),
            "target_languages": target_langs,
            "notify_enabled": bool(entry.get("notify_enabled", False)),
            "label_enabled": bool(entry.get("label_enabled", False)),
            "label_text": label_text,
            "label_expiry_days": expiry_days,
            "date_created_bump_enabled": bool(entry.get("date_created_bump_enabled", False)),
        }
    return cleaned


def get_library_language_upgrade_config(
    settings: Dict[str, Any], library_name: str
) -> Optional[Dict[str, Any]]:
    """Return active per-library language upgrade config, or None if disabled/not configured."""
    if not settings or not bool(settings.get("language_upgrade_enabled", False)):
        return None
    libs = settings.get("language_upgrade_libraries") or {}
    if not isinstance(libs, dict) or not str(library_name or "").strip():
        return None
    needle = str(library_name).strip().casefold()
    matched = None
    for key, val in libs.items():
        if str(key).strip().casefold() == needle and isinstance(val, dict):
            matched = val
            break
    if not matched or not bool(matched.get("enabled", False)):
        return None
    targets = normalize_language_list(matched.get("target_languages"))
    if not targets:
        return None
    if not (
        bool(matched.get("notify_enabled", False))
        or bool(matched.get("label_enabled", False))
        or bool(matched.get("date_created_bump_enabled", False))
    ):
        return None
    return {
        "enabled": True,
        "target_languages": targets,
        "notify_enabled": bool(matched.get("notify_enabled", False)),
        "label_enabled": bool(matched.get("label_enabled", False)),
        "label_text": str(matched.get("label_text") or DEFAULT_LABEL_TEMPLATE).strip() or DEFAULT_LABEL_TEMPLATE,
        "label_expiry_days": max(0, min(365, int(matched.get("label_expiry_days", DEFAULT_LABEL_EXPIRY_DAYS) or 0))),
        "date_created_bump_enabled": bool(matched.get("date_created_bump_enabled", False)),
    }


def find_newly_reached_target_languages(
    old_languages: Iterable[str],
    new_languages: Iterable[str],
    target_languages: Iterable[str],
) -> List[str]:
    """Return sorted target language codes newly added between old and new audio tracks.

    If old_languages is empty (e.g. first-ever scan), returns [] to avoid false positives.
    """
    old_norm = set(normalize_language_list(old_languages))
    if not old_norm:
        return []
    new_norm = set(normalize_language_list(new_languages))
    targets_norm = normalize_language_list(target_languages)
    return sorted(code for code in targets_norm if code in new_norm and code not in old_norm)


def format_label_text(template: str, lang_code: str) -> str:
    """Render label template with {LANG} (uppercase) and {lang} (lowercase)."""
    tmpl = str(template or DEFAULT_LABEL_TEMPLATE).strip() or DEFAULT_LABEL_TEMPLATE
    code = str(lang_code or "").strip()
    return tmpl.replace("{LANG}", code.upper()).replace("{lang}", code.lower())


class LanguageUpgradeStore:
    """SQLite persistence for language upgrade events and expiring media server labels."""

    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self.lock = threading.RLock()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _get_connection(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=30)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA busy_timeout=30000;")
        except Exception:
            pass
        return conn

    def _init_db(self) -> None:
        with self.lock:
            with closing(self._get_connection()) as conn:
                with conn:
                    conn.execute("""
                        CREATE TABLE IF NOT EXISTS language_upgrade_labels (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            server_type TEXT NOT NULL,
                            item_id TEXT NOT NULL,
                            library_name TEXT,
                            title TEXT,
                            media_type TEXT,
                            label_text TEXT NOT NULL,
                            language_code TEXT NOT NULL,
                            applied_at TEXT NOT NULL,
                            expires_at TEXT,
                            UNIQUE(server_type, item_id, label_text)
                        )
                    """)
                    conn.execute("""
                        CREATE TABLE IF NOT EXISTS language_upgrade_events (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            server_type TEXT NOT NULL,
                            item_id TEXT NOT NULL,
                            library_name TEXT,
                            title TEXT,
                            media_type TEXT,
                            old_languages TEXT,
                            new_languages TEXT,
                            reached_languages TEXT NOT NULL,
                            notified_at TEXT,
                            labeled_at TEXT,
                            date_bumped_at TEXT,
                            created_at TEXT NOT NULL
                        )
                    """)
                    conn.execute(
                        "CREATE INDEX IF NOT EXISTS idx_lang_upgrade_events_item "
                        "ON language_upgrade_events(server_type, item_id, reached_languages)"
                    )
                    conn.execute(
                        "CREATE INDEX IF NOT EXISTS idx_lang_upgrade_labels_expires "
                        "ON language_upgrade_labels(expires_at)"
                    )

    def was_recently_recorded(self, server_type: str, item_id: str, reached_langs: Sequence[str]) -> bool:
        key = ",".join(sorted(reached_langs))
        with self.lock:
            with closing(self._get_connection()) as conn:
                row = conn.execute(
                    "SELECT id FROM language_upgrade_events "
                    "WHERE server_type = ? AND item_id = ? AND reached_languages = ? LIMIT 1",
                    (server_type.lower(), str(item_id), key),
                ).fetchone()
                return row is not None

    def record_event(
        self,
        *,
        server_type: str,
        item_id: str,
        library_name: str,
        title: str,
        media_type: str,
        old_languages: Sequence[str],
        new_languages: Sequence[str],
        reached_languages: Sequence[str],
        notified: bool = False,
        labeled: bool = False,
        date_bumped: bool = False,
    ) -> int:
        now_iso = datetime.now(timezone.utc).isoformat()
        with self.lock:
            with closing(self._get_connection()) as conn:
                with conn:
                    cur = conn.execute(
                        """
                        INSERT INTO language_upgrade_events (
                            server_type, item_id, library_name, title, media_type,
                            old_languages, new_languages, reached_languages,
                            notified_at, labeled_at, date_bumped_at, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            server_type.lower(),
                            str(item_id),
                            library_name,
                            title,
                            media_type,
                            ",".join(sorted(old_languages)),
                            ",".join(sorted(new_languages)),
                            ",".join(sorted(reached_languages)),
                            now_iso if notified else None,
                            now_iso if labeled else None,
                            now_iso if date_bumped else None,
                            now_iso,
                        ),
                    )
                    return int(cur.lastrowid or 0)

    def upsert_label(
        self,
        *,
        server_type: str,
        item_id: str,
        library_name: str,
        title: str,
        media_type: str,
        label_text: str,
        language_code: str,
        expiry_days: int,
    ) -> None:
        now_utc = datetime.now(timezone.utc)
        expires_at = (now_utc + timedelta(days=expiry_days)).isoformat() if expiry_days > 0 else None
        with self.lock:
            with closing(self._get_connection()) as conn:
                with conn:
                    conn.execute(
                        """
                        INSERT INTO language_upgrade_labels (
                            server_type, item_id, library_name, title, media_type,
                            label_text, language_code, applied_at, expires_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(server_type, item_id, label_text) DO UPDATE SET
                            library_name = excluded.library_name,
                            title = excluded.title,
                            media_type = excluded.media_type,
                            language_code = excluded.language_code,
                            applied_at = excluded.applied_at,
                            expires_at = excluded.expires_at
                        """,
                        (
                            server_type.lower(),
                            str(item_id),
                            library_name,
                            title,
                            media_type,
                            label_text,
                            language_code,
                            now_utc.isoformat(),
                            expires_at,
                        ),
                    )

    def get_expired_labels(self) -> List[Dict[str, Any]]:
        now_iso = datetime.now(timezone.utc).isoformat()
        with self.lock:
            with closing(self._get_connection()) as conn:
                rows = conn.execute(
                    "SELECT * FROM language_upgrade_labels "
                    "WHERE expires_at IS NOT NULL AND expires_at <= ? "
                    "ORDER BY expires_at ASC",
                    (now_iso,),
                ).fetchall()
                return [dict(r) for r in rows]

    def delete_label_record(self, record_id: int) -> None:
        with self.lock:
            with closing(self._get_connection()) as conn:
                with conn:
                    conn.execute("DELETE FROM language_upgrade_labels WHERE id = ?", (int(record_id),))

    def get_active_labels(self, limit: int = 100) -> List[Dict[str, Any]]:
        with self.lock:
            with closing(self._get_connection()) as conn:
                rows = conn.execute(
                    "SELECT * FROM language_upgrade_labels ORDER BY applied_at DESC LIMIT ?",
                    (max(1, min(500, int(limit))),),
                ).fetchall()
                return [dict(r) for r in rows]

    def get_recent_events(self, limit: int = 50) -> List[Dict[str, Any]]:
        with self.lock:
            with closing(self._get_connection()) as conn:
                rows = conn.execute(
                    "SELECT * FROM language_upgrade_events ORDER BY id DESC LIMIT ?",
                    (max(1, min(500, int(limit))),),
                ).fetchall()
                return [dict(r) for r in rows]


# ==============================================================================
# MEDIA SERVER HELPERS (Plex / Jellyfin / Emby)
# ==============================================================================

async def _plex_get_labels(
    client: httpx.AsyncClient, server_url: str, token: str, item_id: str
) -> List[str]:
    url = f"{server_url.rstrip('/')}/library/metadata/{item_id}"
    headers = {"X-Plex-Token": token, "Accept": "application/xml"}
    resp = await client.get(url, headers=headers, timeout=20.0)
    resp.raise_for_status()
    root = ET.fromstring(resp.text)
    labels: List[str] = []
    for node in root.findall(".//Label"):
        tag = str(node.get("tag") or "").strip()
        if tag and tag not in labels:
            labels.append(tag)
    return labels


async def _plex_set_labels(
    client: httpx.AsyncClient, server_url: str, token: str, item_id: str, labels: Sequence[str]
) -> None:
    url = f"{server_url.rstrip('/')}/library/metadata/{item_id}"
    headers = {"X-Plex-Token": token}
    params: Dict[str, Any] = {"label.locked": "1"}
    cleaned = [str(l).strip() for l in labels if str(l).strip()]
    if cleaned:
        for idx, tag in enumerate(cleaned):
            params[f"label[{idx}].tag.tag"] = tag
    else:
        params["label[0].tag.tag"] = ""
    resp = await client.put(url, headers=headers, params=params, timeout=20.0)
    resp.raise_for_status()


async def plex_modify_label(
    client: httpx.AsyncClient, server_url: str, token: str, item_id: str, label_text: str, *, remove: bool = False
) -> bool:
    """Add or remove a Plex label on an item while preserving all other labels."""
    existing = await _plex_get_labels(client, server_url, token, item_id)
    target_lower = label_text.strip().casefold()
    if remove:
        updated = [tag for tag in existing if tag.casefold() != target_lower]
        if len(updated) == len(existing):
            return False
    else:
        if any(tag.casefold() == target_lower for tag in existing):
            return False
        updated = [*existing, label_text.strip()]
    await _plex_set_labels(client, server_url, token, item_id, updated)
    return True


async def _jellyfin_get_item(
    client: httpx.AsyncClient, server_url: str, api_key: str, item_id: str, user_id: Optional[str] = None
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    headers = {"X-Emby-Token": api_key, "Accept": "application/json"}
    uid = user_id
    if not uid:
        users_resp = await client.get(f"{server_url.rstrip('/')}/Users", headers=headers, timeout=20.0)
        users_resp.raise_for_status()
        users = users_resp.json() or []
        admin = next((u for u in users if isinstance(u, dict) and u.get("Policy", {}).get("IsAdministrator")), None)
        chosen = admin or (users[0] if users else None)
        uid = str(chosen.get("Id")) if isinstance(chosen, dict) and chosen.get("Id") else None
    if not uid:
        return None, None
    item_resp = await client.get(
        f"{server_url.rstrip('/')}/Users/{uid}/Items/{item_id}",
        headers=headers,
        timeout=20.0,
    )
    item_resp.raise_for_status()
    return item_resp.json(), uid


async def _jellyfin_post_item(
    client: httpx.AsyncClient, server_url: str, api_key: str, item_id: str, item_data: Dict[str, Any]
) -> None:
    headers = {
        "X-Emby-Token": api_key,
        "Content-Type": "application/json",
    }
    resp = await client.post(
        f"{server_url.rstrip('/')}/Items/{item_id}",
        headers=headers,
        json=item_data,
        timeout=20.0,
    )
    resp.raise_for_status()


async def jellyfin_modify_tag(
    client: httpx.AsyncClient,
    server_url: str,
    api_key: str,
    item_id: str,
    tag_text: str,
    *,
    remove: bool = False,
    user_id_cache: Optional[Dict[str, str]] = None,
) -> bool:
    """Add or remove a Jellyfin/Emby tag on an item while preserving existing tags."""
    cache_key = server_url.rstrip("/").lower()
    cached_uid = user_id_cache.get(cache_key) if user_id_cache is not None else None
    item_data, resolved_uid = await _jellyfin_get_item(client, server_url, api_key, item_id, cached_uid)
    if resolved_uid and user_id_cache is not None:
        user_id_cache[cache_key] = resolved_uid
    if not item_data:
        return False
    existing_tags = [str(t).strip() for t in (item_data.get("Tags") or []) if str(t).strip()]
    target_lower = tag_text.strip().casefold()
    if remove:
        updated_tags = [t for t in existing_tags if t.casefold() != target_lower]
        if len(updated_tags) == len(existing_tags):
            return False
    else:
        if any(t.casefold() == target_lower for t in existing_tags):
            return False
        updated_tags = [*existing_tags, tag_text.strip()]
    item_data["Tags"] = updated_tags
    await _jellyfin_post_item(client, server_url, api_key, item_id, item_data)
    return True


async def jellyfin_bump_date_created(
    client: httpx.AsyncClient,
    server_url: str,
    api_key: str,
    item_id: str,
    user_id_cache: Optional[Dict[str, str]] = None,
) -> bool:
    """Set DateCreated on a Jellyfin/Emby item to current UTC time so it reappears as Recently Added."""
    cache_key = server_url.rstrip("/").lower()
    cached_uid = user_id_cache.get(cache_key) if user_id_cache is not None else None
    item_data, resolved_uid = await _jellyfin_get_item(client, server_url, api_key, item_id, cached_uid)
    if resolved_uid and user_id_cache is not None:
        user_id_cache[cache_key] = resolved_uid
    if not item_data:
        return False
    item_data["DateCreated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.0000000Z")
    await _jellyfin_post_item(client, server_url, api_key, item_id, item_data)
    return True


# ==============================================================================
# NOTIFICATION SENDER (reuses notification_service.py Discord & Apprise)
# ==============================================================================

async def send_language_upgrade_notification(
    config_path: Path, events: Sequence[Dict[str, Any]]
) -> bool:
    """Send a grouped Discord or Apprise notification for newly reached target languages."""
    if not events:
        return False
    try:
        from notification_service import (
            _BRANCH_LOGO_URL,
            load_notification_settings,
            send_apprise_async,
        )
    except Exception as exc:
        logger.warning("[LanguageUpgrade] Could not import notification_service: %s", exc)
        return False

    settings = load_notification_settings(config_path)
    if not settings:
        return False

    # Group by (library_name, reached_langs_label)
    groups: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    for ev in events:
        lib = str(ev.get("library_name") or "Unknown")
        lang_label = ", ".join(str(c).upper() for c in ev.get("reached_languages", []))
        groups.setdefault((lib, lang_label), []).append(ev)

    total = len(events)
    title = f"Target Language Reached ({total} item{'s' if total != 1 else ''})"
    summary_lines: List[str] = []
    fields: List[Dict[str, Any]] = []

    for (lib_name, lang_label), group_items in groups.items():
        shown = group_items[:10]
        item_lines = []
        for it in shown:
            old_str = ", ".join(str(c).upper() for c in (it.get("old_languages") or [])) or "-"
            new_str = ", ".join(str(c).upper() for c in (it.get("new_languages") or [])) or "-"
            srv = str(it.get("server_type") or "").upper()
            item_lines.append(f"- {it.get('title')} [{srv}] ({old_str} -> {new_str})")
        remaining = len(group_items) - len(shown)
        if remaining > 0:
            item_lines.append(f"... and {remaining} more")
        value = "\n".join(item_lines)
        if len(value) > 1000:
            value = value[:997].rstrip() + "..."
        fields.append({
            "name": f"{lib_name} (+{lang_label})",
            "value": value,
            "inline": False,
        })
        summary_lines.append(f"**{lib_name} (+{lang_label})**\n{value}")

    try:
        if settings["is_discord"]:
            embed = {
                "title": title,
                "description": "Posterizarr detected new target audio language(s) during Dynamic Overlays sync.",
                "color": 0x10B981,
                "fields": fields[:25],
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "footer": {"text": "Posterizarr Dynamic Overlays"},
            }
            payload = {
                "username": settings.get("discord_username") or "Posterizarr",
                "avatar_url": _BRANCH_LOGO_URL,
                "embeds": [embed],
            }
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(settings["url"], json=payload)
                resp.raise_for_status()
            return True

        import apprise

        apobj = apprise.Apprise()
        apobj.add(settings["url"])
        notif_type = apprise.NotifyType.SUCCESS
        body_format = getattr(apprise.NotifyFormat, "MARKDOWN", None)
        body = "\n\n".join(summary_lines)
        await send_apprise_async(
            apobj,
            title=title,
            body=body,
            notify_type=notif_type,
            body_format=body_format,
        )
        return True
    except Exception as exc:
        logger.warning("[LanguageUpgrade] Failed to send notification: %s", exc)
        return False


# ==============================================================================
# EXPIRED LABEL CLEANUP & SYNC COLLECTOR
# ==============================================================================

async def cleanup_expired_labels(
    *,
    base_dir: Path,
    server_creds_map: Dict[str, Dict[str, Any]],
    http_client: httpx.AsyncClient,
    write_log: Optional[Callable[[str], None]] = None,
) -> int:
    """Remove expired language-upgrade labels/tags from Plex, Jellyfin, and Emby."""
    store = LanguageUpgradeStore(base_dir / "database" / "overlay_cache.db")
    expired = await asyncio.to_thread(store.get_expired_labels)
    if not expired:
        return 0

    removed_count = 0
    uid_cache: Dict[str, str] = {}
    for row in expired:
        s_type = str(row.get("server_type") or "").lower()
        creds = server_creds_map.get(s_type)
        if not creds or not creds.get("url"):
            continue
        item_id = str(row.get("item_id") or "")
        label_text = str(row.get("label_text") or "")
        try:
            if s_type == "plex" and creds.get("token"):
                await plex_modify_label(
                    http_client, creds["url"], creds["token"], item_id, label_text, remove=True
                )
            elif s_type in ("jellyfin", "emby") and creds.get("api_key"):
                await jellyfin_modify_tag(
                    http_client,
                    creds["url"],
                    creds["api_key"],
                    item_id,
                    label_text,
                    remove=True,
                    user_id_cache=uid_cache,
                )
            else:
                continue
            await asyncio.to_thread(store.delete_label_record, int(row["id"]))
            removed_count += 1
            if write_log:
                write_log(
                    f"  [i] [LangUpgrade] Removed expired label '{label_text}' from "
                    f"'{row.get('title') or item_id}' ({s_type.upper()})"
                )
        except Exception as exc:
            logger.warning(
                "[LanguageUpgrade] Failed to remove expired label '%s' from %s/%s: %s",
                label_text,
                s_type,
                item_id,
                exc,
            )
    return removed_count


class LanguageUpgradeCollector:
    """Collects target language upgrades during a Dynamic Overlays sync run and executes opt-in actions."""

    def __init__(
        self,
        *,
        base_dir: Path,
        config_path: Path,
        settings: Dict[str, Any],
        write_log: Optional[Callable[[str], None]] = None,
    ):
        self.base_dir = Path(base_dir)
        self.config_path = Path(config_path)
        self.settings = settings or {}
        self.write_log = write_log
        self.enabled = bool(self.settings.get("language_upgrade_enabled", False))
        self.store = LanguageUpgradeStore(self.base_dir / "database" / "overlay_cache.db") if self.enabled else None
        self._pending: List[Dict[str, Any]] = []
        self._seen_keys: Set[Tuple[str, str, str]] = set()
        self._lock = threading.Lock()
        self._server_creds: Dict[str, Dict[str, Any]] = {}

    def register_server_creds(self, server_type: str, server_url: str, creds: Dict[str, Any]) -> None:
        s_key = str(server_type or "").lower()
        if s_key and server_url:
            self._server_creds[s_key] = {
                "url": server_url,
                "token": creds.get("token"),
                "api_key": creds.get("api_key"),
            }

    def check_item(
        self,
        *,
        server_type: str,
        server_url: str,
        creds: Dict[str, Any],
        item_id: str,
        title: str,
        library_name: str,
        media_type: str,
        old_langs: Sequence[str],
        new_langs: Sequence[str],
    ) -> None:
        if not self.enabled or not self.store:
            return
        lib_cfg = get_library_language_upgrade_config(self.settings, library_name)
        if not lib_cfg:
            return
        reached = find_newly_reached_target_languages(old_langs, new_langs, lib_cfg["target_languages"])
        if not reached:
            return
        s_key = str(server_type or "").lower()
        dedupe_key = (s_key, str(item_id), ",".join(reached))
        with self._lock:
            if dedupe_key in self._seen_keys:
                return
            self._seen_keys.add(dedupe_key)
        self.register_server_creds(s_key, server_url, creds)
        with self._lock:
            self._pending.append({
                "server_type": s_key,
                "server_url": server_url,
                "creds": {
                    "token": creds.get("token"),
                    "api_key": creds.get("api_key"),
                },
                "item_id": str(item_id),
                "title": str(title or item_id),
                "library_name": str(library_name or ""),
                "media_type": str(media_type or "movie"),
                "old_languages": normalize_language_list(old_langs),
                "new_languages": normalize_language_list(new_langs),
                "reached_languages": reached,
                "lib_cfg": lib_cfg,
            })

    async def finalize(self, http_client: httpx.AsyncClient) -> Dict[str, int]:
        stats = {"detected": 0, "notified": 0, "labeled": 0, "date_bumped": 0, "expired_removed": 0}
        if not self.enabled or not self.store:
            return stats

        with self._lock:
            pending = list(self._pending)
            self._pending.clear()

        to_notify: List[Dict[str, Any]] = []
        uid_cache: Dict[str, str] = {}

        for ev in pending:
            s_type = ev["server_type"]
            item_id = ev["item_id"]
            reached = ev["reached_languages"]
            lib_cfg = ev["lib_cfg"]
            creds = ev["creds"]
            s_url = ev["server_url"]

            already = await asyncio.to_thread(self.store.was_recently_recorded, s_type, item_id, reached)
            if already:
                continue

            stats["detected"] += 1
            labeled_ok = False
            bumped_ok = False

            # 1. Optional Label / Tag
            if lib_cfg["label_enabled"]:
                for lang_code in reached:
                    label_text = format_label_text(lib_cfg["label_text"], lang_code)
                    try:
                        if s_type == "plex" and creds.get("token"):
                            await plex_modify_label(
                                http_client, s_url, creds["token"], item_id, label_text, remove=False
                            )
                            labeled_ok = True
                        elif s_type in ("jellyfin", "emby") and creds.get("api_key"):
                            await jellyfin_modify_tag(
                                http_client,
                                s_url,
                                creds["api_key"],
                                item_id,
                                label_text,
                                remove=False,
                                user_id_cache=uid_cache,
                            )
                            labeled_ok = True
                        if labeled_ok:
                            await asyncio.to_thread(
                                self.store.upsert_label,
                                server_type=s_type,
                                item_id=item_id,
                                library_name=ev["library_name"],
                                title=ev["title"],
                                media_type=ev["media_type"],
                                label_text=label_text,
                                language_code=lang_code,
                                expiry_days=int(lib_cfg["label_expiry_days"]),
                            )
                            stats["labeled"] += 1
                            if self.write_log:
                                self.write_log(
                                    f"  [+] [LangUpgrade] Applied label '{label_text}' to '{ev['title']}' ({s_type.upper()})"
                                )
                    except Exception as exc:
                        logger.warning(
                            "[LanguageUpgrade] Failed to apply label '%s' to %s/%s: %s",
                            label_text,
                            s_type,
                            item_id,
                            exc,
                        )

            # 2. Optional DateCreated Bump (Jellyfin / Emby only)
            if lib_cfg["date_created_bump_enabled"]:
                if s_type in ("jellyfin", "emby") and creds.get("api_key"):
                    try:
                        bumped_ok = await jellyfin_bump_date_created(
                            http_client, s_url, creds["api_key"], item_id, user_id_cache=uid_cache
                        )
                        if bumped_ok:
                            stats["date_bumped"] += 1
                            if self.write_log:
                                self.write_log(
                                    f"  [+] [LangUpgrade] Bumped DateCreated for '{ev['title']}' ({s_type.upper()})"
                                )
                    except Exception as exc:
                        logger.warning(
                            "[LanguageUpgrade] Failed to bump DateCreated for %s/%s: %s",
                            s_type,
                            item_id,
                            exc,
                        )
                elif s_type == "plex" and self.write_log:
                    self.write_log(
                        f"  [i] [LangUpgrade] DateCreated bump skipped for '{ev['title']}' (not supported by Plex API)"
                    )

            # 3. Queue for grouped Notification
            if lib_cfg["notify_enabled"]:
                to_notify.append(ev)

            await asyncio.to_thread(
                self.store.record_event,
                server_type=s_type,
                item_id=item_id,
                library_name=ev["library_name"],
                title=ev["title"],
                media_type=ev["media_type"],
                old_languages=ev["old_languages"],
                new_languages=ev["new_languages"],
                reached_languages=reached,
                notified=bool(lib_cfg["notify_enabled"]),
                labeled=labeled_ok,
                date_bumped=bumped_ok,
            )

        if to_notify:
            sent = await send_language_upgrade_notification(self.config_path, to_notify)
            if sent:
                stats["notified"] = len(to_notify)
                if self.write_log:
                    self.write_log(
                        f"  [+] [LangUpgrade] Sent target-language notification for {len(to_notify)} item(s)."
                    )

        # 4. Cleanup expired labels on any servers we talked to
        if self._server_creds:
            stats["expired_removed"] = await cleanup_expired_labels(
                base_dir=self.base_dir,
                server_creds_map=self._server_creds,
                http_client=http_client,
                write_log=self.write_log,
            )

        return stats
