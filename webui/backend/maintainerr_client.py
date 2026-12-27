"""
Lightweight client for Maintainerr's `/api/collections/overlay-data` endpoint.

Fetches collection membership and `deleteAfterDays` grace-period metadata in a
single HTTP call per sync run and indexes matches by `mediaServerId`, `tmdbId`,
and `tvdbId` so Dynamic Overlays can render customizable countdown or collection
badges (e.g. "Leaving in 5d" / "Leaving Today") without touching media-server
collections directly.
"""

from datetime import date, datetime, timedelta
import logging
from typing import Any, Dict, List, Optional
import httpx

logger = logging.getLogger("posterizarr.maintainerr")


def _parse_add_date(value: Any) -> Optional[date]:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if len(raw) < 10:
        return None
    try:
        return date.fromisoformat(raw[:10])
    except ValueError:
        return None


def get_maintainerr_credentials(config: Dict[str, Any]) -> Dict[str, Any]:
    """Read optional Maintainerr connection settings from Posterizarr config.json."""
    section = config.get("MaintainerrPart") or {}
    api = config.get("ApiPart") or {}
    url = str(config.get("MaintainerrUrl") or section.get("MaintainerrUrl") or "").strip().rstrip("/")
    api_key = str(config.get("MaintainerrAPIKey") or api.get("MaintainerrAPIKey") or "").strip()
    enabled_raw = config.get("UseMaintainerr", section.get("UseMaintainerr", bool(url)))
    enabled = str(enabled_raw).lower() == "true" and bool(url)
    return {"url": url, "api_key": api_key, "enabled": enabled}


def build_maintainerr_index(
    collections: List[Dict[str, Any]],
    today: Optional[date] = None,
) -> Dict[str, Dict[str, List[Dict[str, Any]]]]:
    """
    Build lookup dicts from Maintainerr `/api/collections/overlay-data` payload.
    Returns `{"by_server_id": {...}, "by_tmdb_id": {...}, "by_tvdb_id": {...}}`.
    """
    ref_today = today or date.today()
    by_server_id: Dict[str, List[Dict[str, Any]]] = {}
    by_tmdb_id: Dict[str, List[Dict[str, Any]]] = {}
    by_tvdb_id: Dict[str, List[Dict[str, Any]]] = {}

    if not isinstance(collections, list):
        return {"by_server_id": by_server_id, "by_tmdb_id": by_tmdb_id, "by_tvdb_id": by_tvdb_id}

    for col in collections:
        if not isinstance(col, dict):
            continue
        if col.get("isActive") is False:
            continue
        col_title = str(col.get("title") or "").strip()
        col_id = str(col.get("id") or "").strip()
        raw_delete_days = col.get("deleteAfterDays")
        delete_after_days: Optional[int] = None
        if raw_delete_days is not None and str(raw_delete_days).strip() != "":
            try:
                delete_after_days = int(raw_delete_days)
            except (ValueError, TypeError):
                delete_after_days = None

        media_list = col.get("media") or []
        if not isinstance(media_list, list):
            continue

        for entry in media_list:
            if not isinstance(entry, dict):
                continue
            added_dt = _parse_add_date(entry.get("addDate"))
            days_left: Optional[int] = None
            delete_date_str: Optional[str] = None
            if added_dt is not None and delete_after_days is not None:
                delete_date = added_dt + timedelta(days=delete_after_days)
                days_left = max(0, (delete_date - ref_today).days)
                delete_date_str = delete_date.isoformat()

            record = {
                "collection_id": col_id,
                "collection_title": col_title,
                "library_id": str(col.get("libraryId") or "").strip(),
                "media_server_type": str(col.get("mediaServerType") or "").strip().lower(),
                "delete_after_days": delete_after_days,
                "add_date": added_dt.isoformat() if added_dt else None,
                "delete_date": delete_date_str,
                "days_left": days_left,
            }

            ms_id = str(entry.get("mediaServerId") or "").strip()
            if ms_id:
                by_server_id.setdefault(ms_id, []).append(record)
            tmdb_id = str(entry.get("tmdbId") or "").strip()
            if tmdb_id and tmdb_id != "0":
                by_tmdb_id.setdefault(tmdb_id, []).append(record)
            tvdb_id = str(entry.get("tvdbId") or "").strip()
            if tvdb_id and tvdb_id != "0":
                by_tvdb_id.setdefault(tvdb_id, []).append(record)

    return {
        "by_server_id": by_server_id,
        "by_tmdb_id": by_tmdb_id,
        "by_tvdb_id": by_tvdb_id,
    }


def lookup_maintainerr_entries(
    index: Optional[Dict[str, Dict[str, List[Dict[str, Any]]]]],
    item_metadata: Dict[str, Any],
    collection_filter: Optional[Any] = None,
) -> List[Dict[str, Any]]:
    """Find matching Maintainerr collection entries for a media item."""
    if not index:
        return []
    matches: List[Dict[str, Any]] = []
    seen = set()

    def _collect(bucket: Dict[str, List[Dict[str, Any]]], key: Any) -> None:
        k = str(key or "").strip()
        if not k or k == "0":
            return
        for rec in bucket.get(k, []):
            sig = (rec.get("collection_id"), rec.get("collection_title"), rec.get("delete_date"))
            if sig not in seen:
                seen.add(sig)
                matches.append(rec)

    _collect(index.get("by_server_id") or {}, item_metadata.get("id"))
    _collect(index.get("by_tmdb_id") or {}, item_metadata.get("tmdb_id"))
    _collect(index.get("by_tvdb_id") or {}, item_metadata.get("tvdb_id"))

    if collection_filter:
        if isinstance(collection_filter, str):
            wanted = {collection_filter.strip().casefold()}
        else:
            wanted = {str(x).strip().casefold() for x in collection_filter if str(x).strip()}
        if wanted:
            matches = [
                rec for rec in matches
                if rec.get("collection_title", "").casefold() in wanted
                or rec.get("collection_id", "").casefold() in wanted
            ]

    # Sort so the soonest-expiring collection comes first
    matches.sort(key=lambda r: (r["days_left"] is None, r["days_left"] if r["days_left"] is not None else 10**9))
    return matches


def format_maintainerr_badge_text(
    entry: Dict[str, Any],
    template: Optional[str] = None,
    today_text: Optional[str] = None,
) -> str:
    """Format badge text from a Maintainerr entry with zero hardcoded non-English text."""
    days_left = entry.get("days_left")
    col_title = str(entry.get("collection_title") or "Leaving Soon").strip()
    del_date = str(entry.get("delete_date") or "").strip()

    if template:
        if days_left == 0 and today_text:
            return str(today_text).replace("{collection}", col_title).replace("{date}", del_date).replace("{days}", "0")
        rendered = str(template)
        rendered = rendered.replace("{days}", str(days_left) if days_left is not None else "")
        rendered = rendered.replace("{collection}", col_title)
        rendered = rendered.replace("{date}", del_date)
        return rendered.strip() or col_title

    if days_left is None:
        return col_title
    if days_left == 0:
        return str(today_text or "Leaving Today")
    return f"Leaving in {days_left}d"


async def fetch_maintainerr_overlay_index(
    http_client: httpx.AsyncClient,
    url: str,
    api_key: str = "",
    today: Optional[date] = None,
) -> Dict[str, Dict[str, List[Dict[str, Any]]]]:
    """Fetch `/api/collections/overlay-data` once and return the normalized lookup index."""
    base = str(url or "").strip().rstrip("/")
    if not base:
        return build_maintainerr_index([], today=today)
    headers: Dict[str, str] = {"Accept": "application/json"}
    if api_key:
        headers["X-Api-Key"] = api_key
    try:
        response = await http_client.get(
            f"{base}/api/collections/overlay-data",
            headers=headers,
            timeout=15.0,
        )
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, list):
            logger.warning("[Maintainerr] Unexpected overlay-data response type: %s", type(payload).__name__)
            return build_maintainerr_index([], today=today)
        return build_maintainerr_index(payload, today=today)
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("[Maintainerr] Could not fetch /api/collections/overlay-data: %s", exc)
        return build_maintainerr_index([], today=today)
