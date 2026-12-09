"""Utilities for extracting external IDs from Plex GUIDs (including custom 1.43+ agents)."""

from __future__ import annotations

import re
from typing import Dict, Iterable, Optional, Tuple

import httpx

_IMDB_GUID_RE = re.compile(r"^imdb://(tt\d+)$", re.IGNORECASE)
_TMDB_GUID_RE = re.compile(r"^(?:tmdb|themoviedb)://(\d+)$", re.IGNORECASE)
_TVDB_GUID_RE = re.compile(r"^(?:tvdb|thetvdb)://(\d+)$", re.IGNORECASE)

_LEGACY_IMDB_RE = re.compile(r"^com\.plexapp\.agents\.imdb://(tt\d+)$", re.IGNORECASE)
_LEGACY_TMDB_RE = re.compile(r"^com\.plexapp\.agents\.themoviedb://(\d+)$", re.IGNORECASE)
_LEGACY_TVDB_RE = re.compile(r"^com\.plexapp\.agents\.thetvdb://(\d+)$", re.IGNORECASE)

# Plex 1.43+ custom metadata providers (e.g. tv.plex.agents.custom.tvdbcustomagent://show/series-12345).
# Only match show/movie primary GUIDs here; season-/episode-level keys contain the series ID, not the item ID.
_CUSTOM_TVDB_SHOW_RE = re.compile(
    r"^tv\.plex\.agents\.custom\.[^:/]*tvdb[^:/]*://show/(?:series-)?(\d+)$",
    re.IGNORECASE,
)
_CUSTOM_TMDB_ITEM_RE = re.compile(
    r"^tv\.plex\.agents\.custom\.[^:/]*tmdb[^:/]*://(?:movie|show)/(?:movie-|series-|show-|tv-)?(\d+)$",
    re.IGNORECASE,
)

_FOLDER_TAG_RE = re.compile(
    r"[\[\{\(]\s*(tvdb|tmdb|imdb)(?:id)?[-=:\s]+(tt\d+|\d+)\s*[\]\}\)]",
    re.IGNORECASE,
)


def _strip_guid_query(value: object) -> str:
    return str(value or "").strip().split("?", 1)[0].strip()


def _parse_guid_token(raw_guid: object) -> Tuple[Optional[str], Optional[str]]:
    cleaned = _strip_guid_query(raw_guid)
    if not cleaned:
        return None, None
    for pattern, key, lowercase in (
        (_IMDB_GUID_RE, "imdb", True),
        (_TMDB_GUID_RE, "tmdb", False),
        (_TVDB_GUID_RE, "tvdb", False),
        (_LEGACY_IMDB_RE, "imdb", True),
        (_LEGACY_TMDB_RE, "tmdb", False),
        (_LEGACY_TVDB_RE, "tvdb", False),
        (_CUSTOM_TVDB_SHOW_RE, "tvdb", False),
        (_CUSTOM_TMDB_ITEM_RE, "tmdb", False),
    ):
        match = pattern.match(cleaned)
        if match:
            val = match.group(1)
            return key, val.lower() if lowercase else val
    return None, None


def _primary_guid_value(node, *, recursive: bool) -> str:
    if node is None:
        return ""
    direct = node.get("guid") if hasattr(node, "get") else None
    if direct:
        return str(direct)
    if recursive and getattr(node, "tag", None) == "MediaContainer":
        for child in node:
            if getattr(child, "tag", None) in ("Video", "Directory"):
                child_guid = child.get("guid") if hasattr(child, "get") else None
                if child_guid:
                    return str(child_guid)
                break
    return ""


def extract_plex_guids(
    node,
    *,
    recursive: bool = False,
    fallback_paths: Optional[Iterable[Optional[str]]] = None,
) -> Dict[str, str]:
    """Extract imdb/tmdb/tvdb IDs from a Plex XML node.

    Priority:
    1. Child ``<Guid id="..."/>`` tags (standard Plex + custom agents with external Guids)
    2. Primary ``guid="..."`` attribute (legacy agents + Plex 1.43+ custom agent show/movie GUIDs)
    3. Folder/file name tags like ``{tvdb-12345}`` in ``fallback_paths``
    """
    result: Dict[str, str] = {}
    if node is not None:
        guid_nodes = node.findall(".//Guid") if recursive else node.findall("Guid")
        for guid_node in guid_nodes:
            cleaned = _strip_guid_query(guid_node.get("id"))
            if not cleaned:
                continue
            for pattern, key, lowercase in (
                (_IMDB_GUID_RE, "imdb", True),
                (_TMDB_GUID_RE, "tmdb", False),
                (_TVDB_GUID_RE, "tvdb", False),
            ):
                match = pattern.match(cleaned)
                if match and key not in result:
                    result[key] = match.group(1).lower() if lowercase else match.group(1)
                    break

        if len(result) < 3:
            primary_guid = _primary_guid_value(node, recursive=recursive)
            key, value = _parse_guid_token(primary_guid)
            if key and value and key not in result:
                result[key] = value

    if fallback_paths and len(result) < 3:
        for path in fallback_paths:
            if not path:
                continue
            for match in _FOLDER_TAG_RE.finditer(str(path)):
                key = match.group(1).lower()
                val = match.group(2)
                if key == "imdb":
                    if val.lower().startswith("tt") and key not in result:
                        result[key] = val.lower()
                elif val.isdigit() and key not in result:
                    result[key] = val

    return result


def _tmdb_auth(token: str) -> Tuple[Dict[str, str], Dict[str, str]]:
    cleaned = str(token or "").strip()
    headers = {"Authorization": f"Bearer {cleaned}"} if cleaned.startswith("ey") or len(cleaned) > 40 else {}
    params = {} if headers or not cleaned else {"api_key": cleaned}
    return headers, params


async def resolve_tmdb_id_from_tvdb(
    tvdb_id: str,
    media_type: str,
    tmdb_api_key: str,
    client: httpx.AsyncClient,
    *,
    fetch_external_ids: bool = False,
    timeout: float = 6.0,
) -> Tuple[Optional[str], Optional[str]]:
    """Resolve TMDb ID (and optionally IMDb ID) from a TVDB ID using TMDb's /find endpoint."""
    cleaned_tvdb = str(tvdb_id or "").strip()
    cleaned_token = str(tmdb_api_key or "").strip()
    if not cleaned_tvdb.isdigit() or not cleaned_token:
        return None, None

    headers, params = _tmdb_auth(cleaned_token)
    is_movie = str(media_type or "").strip().lower() == "movie"
    results_key = "movie_results" if is_movie else "tv_results"
    kind = "movie" if is_movie else "tv"

    try:
        response = await client.get(
            f"https://api.themoviedb.org/3/find/{cleaned_tvdb}",
            headers=headers,
            params={**params, "external_source": "tvdb_id"},
            timeout=timeout,
        )
        if response.status_code != 200:
            return None, None
        hits = (response.json() or {}).get(results_key) or []
        if not hits or not isinstance(hits[0], dict) or hits[0].get("id") is None:
            return None, None
        tmdb_id = str(hits[0]["id"])
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return None, None

    imdb_id: Optional[str] = None
    if fetch_external_ids:
        try:
            ext_response = await client.get(
                f"https://api.themoviedb.org/3/{kind}/{tmdb_id}/external_ids",
                headers=headers,
                params=params,
                timeout=timeout,
            )
            if ext_response.status_code == 200:
                raw_imdb = (ext_response.json() or {}).get("imdb_id")
                if isinstance(raw_imdb, str) and raw_imdb.strip():
                    imdb_id = raw_imdb.strip()
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            pass

    return tmdb_id, imdb_id
