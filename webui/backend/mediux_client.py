"""MediUX REST Set Browser client, 24h SQLite cache, and Kometa/MediUX YAML importer."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import re
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

import requests
import yaml
from PIL import Image, UnidentifiedImageError

logger = logging.getLogger("mediux_client")
POSTERIZARR_COMMENT = "created with posterizarr"
MEDIUX_USER_AGENT = "Posterizarr/1.0 (+https://github.com/fscorrupt/posterizarr)"

MEDIUX_API_BASE_URL = "https://api.mediux.io"
MEDIUX_CONFIG_URL = f"{MEDIUX_API_BASE_URL}/config"
MEDIUX_ACCOUNT_URL = f"{MEDIUX_API_BASE_URL}/account"
MEDIUX_API_HOST = "api.mediux.io"
MEDIUX_IMAGE_HOST = "img.mediux.io"
LEGACY_MEDIUX_HOSTS = {"images.mediux.io", "api.mediux.pro"}
ALLOWED_MEDIUX_HOSTS = {MEDIUX_IMAGE_HOST, *LEGACY_MEDIUX_HOSTS}

MAX_SETS_TO_FETCH = 40
MAX_CONCURRENT_SET_FETCHES = 5

CACHE_TTL_SECONDS = 24 * 60 * 60
RETRY_DELAYS = (2, 5)
MAX_RETRY_AFTER_SECONDS = 15

_session = requests.Session()

_NEW_IMAGE_PATH_RE = re.compile(
    r"^/assets/(?:"
    r"jpg/[A-Za-z0-9][A-Za-z0-9_-]{1,127}\.jpg"
    r"|original/[A-Za-z0-9][A-Za-z0-9_-]{1,127}\.(?:jpg|jpeg|png|webp|avif|svg)"
    r"|ico/[A-Za-z0-9][A-Za-z0-9_-]{1,127}\.ico"
    r"|(?:placeholder|w\d+)/[A-Za-z0-9][A-Za-z0-9_-]{1,127}\.avif"
    r")$",
    re.IGNORECASE,
)
_LEGACY_IMAGE_PATH_RE = re.compile(
    r"^/assets/([A-Za-z0-9][A-Za-z0-9_-]{1,127})(?:\.[A-Za-z0-9]+)?$",
    re.IGNORECASE,
)
_MEDIUX_YAML_PATH_RE = re.compile(
    r"^/(?:show-set|movie-set|collection-set|boxsets)/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.ya?ml$",
    re.IGNORECASE,
)
_ORIGINAL_RASTER_EXTS = {"jpg", "jpeg", "png", "webp"}
MAX_MEDIUX_YAML_BYTES = 2 * 1024 * 1024  # 2 MB cap


def _is_https_host(url: str, allowed_hosts: set[str]) -> Optional[Tuple[str, str, str]]:
    if not url or not isinstance(url, str):
        return None
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return None
    if parsed.scheme.lower() != "https":
        return None
    if parsed.username or parsed.password:
        return None
    if parsed.fragment:
        return None
    host = (parsed.hostname or "").lower()
    if host not in allowed_hosts:
        return None
    if parsed.port not in (None, 443):
        return None
    return host, parsed.path or "", parsed.query or ""


def is_mediux_image_url(url: str) -> bool:
    """Allow strictly HTTPS MediUX asset URLs on img.mediux.io or legacy MediUX hosts."""
    info = _is_https_host(url, ALLOWED_MEDIUX_HOSTS)
    if info is None:
        return False
    host, path, _ = info
    if host == MEDIUX_IMAGE_HOST:
        return bool(_NEW_IMAGE_PATH_RE.match(path))
    return bool(_LEGACY_IMAGE_PATH_RE.match(path))


def extract_mediux_asset_id(url: str) -> Optional[str]:
    """Extract the MediUX asset UUID/stem from a v2 or legacy asset URL."""
    info = _is_https_host(url, ALLOWED_MEDIUX_HOSTS)
    if info is None:
        return None
    host, path, _ = info
    if host == MEDIUX_IMAGE_HOST:
        if not _NEW_IMAGE_PATH_RE.match(path):
            return None
        filename = path.rsplit("/", 1)[-1]
        return filename.rsplit(".", 1)[0]
    match = _LEGACY_IMAGE_PATH_RE.match(path)
    return match.group(1) if match else None


def normalize_mediux_image_url(url: str) -> str:
    """Rewrite legacy api.mediux.pro / images.mediux.io URLs to img.mediux.io."""
    clean_url = str(url or "").strip()
    info = _is_https_host(clean_url, ALLOWED_MEDIUX_HOSTS)
    if info is None:
        return clean_url
    host, path, query = info
    if host == MEDIUX_IMAGE_HOST:
        return clean_url
    match = _LEGACY_IMAGE_PATH_RE.match(path)
    if not match:
        return clean_url
    asset_id = match.group(1)
    qs = parse_qs(query)
    is_thumb = any(str(v).strip().lower() == "thumb" for v in qs.get("key", []))
    return asset_url(asset_id, thumb=is_thumb, public=not is_thumb)


def auth_headers_for(url: str, api_key: str) -> Dict[str, str]:
    """Attach Bearer token strictly for HTTPS requests targeting api.mediux.io."""
    key = (api_key or "").strip()
    if not key:
        return {}
    if _is_https_host(url, {MEDIUX_API_HOST}) is None:
        return {}
    return {"Authorization": f"Bearer {key}"}


def is_mediux_yaml_url(url: str) -> bool:
    """Allow strictly HTTPS MediUX live YAML links on api.mediux.io."""
    if not url or not isinstance(url, str) or "\n" in url or "\r" in url:
        return False
    info = _is_https_host(url, {MEDIUX_API_HOST})
    if info is None:
        return False
    _, path, _ = info
    return bool(_MEDIUX_YAML_PATH_RE.match(path))


async def fetch_mediux_yaml_url(url: str, api_key: str = "") -> str:
    """Safely fetch a live MediUX YAML document from api.mediux.io."""
    clean_url = str(url or "").strip()
    if not is_mediux_yaml_url(clean_url):
        raise ValueError(
            "Only official MediUX YAML links (https://api.mediux.io/{show-set,movie-set,collection-set,boxsets}/<id>.yaml) are supported."
        )
    headers = {
        "Accept": "application/yaml, text/yaml, text/plain;q=0.9, */*;q=0.5",
        **auth_headers_for(clean_url, api_key),
    }
    response = await _request_with_retry("GET", clean_url, headers=headers, timeout=20.0)
    if response.status_code != 200:
        raise RuntimeError(f"Failed to fetch MediUX YAML (HTTP {response.status_code})")
    if len(response.content) > MAX_MEDIUX_YAML_BYTES:
        raise ValueError("MediUX YAML exceeds maximum size of 2 MB")
    text = response.text
    if not text.strip():
        raise ValueError("Fetched MediUX YAML is empty")
    return text


async def resolve_mediux_yaml_input(
    yaml_input: str, api_key: str = ""
) -> Tuple[str, Optional[str]]:
    """Resolve either pasted YAML text or a single-line live api.mediux.io/*.yaml URL."""
    raw = str(yaml_input or "")
    stripped = raw.strip()
    if stripped and "\n" not in stripped and "\r" not in stripped and re.match(
        r"^https?://", stripped, re.IGNORECASE
    ):
        if is_mediux_yaml_url(stripped):
            return await fetch_mediux_yaml_url(stripped, api_key=api_key), stripped
        raise ValueError(
            "Only official MediUX YAML links (https://api.mediux.io/{show-set,movie-set,collection-set,boxsets}/<id>.yaml) are supported."
        )
    return raw, None


def asset_url(
    asset_id: str,
    modified_on: Optional[str] = None,
    thumb: bool = False,
    public: bool = False,
    extension: Optional[str] = None,
) -> str:
    """Build a MediUX img.mediux.io asset URL (thumbnail, JPEG, or original)."""
    clean_id = str(asset_id or "").strip()
    if not clean_id:
        return ""
    if thumb:
        return f"https://{MEDIUX_IMAGE_HOST}/assets/w300/{clean_id}.avif"
    if public:
        return f"https://{MEDIUX_IMAGE_HOST}/assets/jpg/{clean_id}.jpg"
    ext = str(extension or "").strip().lower().lstrip(".")
    if ext in _ORIGINAL_RASTER_EXTS:
        return f"https://{MEDIUX_IMAGE_HOST}/assets/original/{clean_id}.{ext}"
    return f"https://{MEDIUX_IMAGE_HOST}/assets/jpg/{clean_id}.jpg"


def detect_image_media_type(url: str, content: bytes = b"") -> str:
    """Detect image MIME type from content magic bytes with URL extension fallback."""
    if content:
        if content.startswith(b"\xff\xd8\xff"):
            return "image/jpeg"
        if content.startswith(b"\x89PNG\r\n\x1a\n"):
            return "image/png"
        if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
            return "image/webp"
        if len(content) >= 12 and content[4:8] == b"ftyp" and content[8:12] in (b"avif", b"avis", b"mif1"):
            return "image/avif"
    lower_path = urlparse(str(url or "").strip()).path.lower()
    if lower_path.endswith(".avif"):
        return "image/avif"
    if lower_path.endswith(".png"):
        return "image/png"
    if lower_path.endswith(".webp"):
        return "image/webp"
    return "image/jpeg"


class MediuxCache:
    """SQLite-backed 24-hour cache for MediUX REST responses and ETag HTTP validators."""

    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(str(self.db_path), timeout=10.0)

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS mediux_cache (
                    cache_key TEXT PRIMARY KEY,
                    payload TEXT NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS mediux_http_cache (
                    url TEXT PRIMARY KEY,
                    etag TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.commit()

    def get(self, cache_key: str, ttl: int = CACHE_TTL_SECONDS) -> Optional[Any]:
        now = time.time()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT payload, updated_at FROM mediux_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if not row:
                return None
            payload_str, updated_at = row
            if ttl > 0 and (now - float(updated_at)) > ttl:
                conn.execute(
                    "DELETE FROM mediux_cache WHERE cache_key = ?", (cache_key,)
                )
                conn.commit()
                return None
            return json.loads(payload_str)

    def set(self, cache_key: str, payload: Any) -> None:
        serialized = json.dumps(payload)
        now = time.time()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO mediux_cache (cache_key, payload, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    payload = excluded.payload,
                    updated_at = excluded.updated_at
                """,
                (cache_key, serialized, now),
            )
            conn.commit()

    def get_http(self, url: str) -> Optional[Tuple[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT etag, payload FROM mediux_http_cache WHERE url = ?",
                (url,),
            ).fetchone()
            if not row:
                return None
            etag, payload_str = row
            clean_etag = str(etag or "").strip()
            if not clean_etag:
                return None
            try:
                parsed = json.loads(payload_str)
            except Exception:
                conn.execute("DELETE FROM mediux_http_cache WHERE url = ?", (url,))
                conn.commit()
                return None
            return clean_etag, parsed

    def set_http(self, url: str, etag: str, payload: Any) -> None:
        clean_etag = str(etag or "").strip()
        if not clean_etag:
            return
        serialized = json.dumps(payload)
        now = time.time()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO mediux_http_cache (url, etag, payload, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(url) DO UPDATE SET
                    etag = excluded.etag,
                    payload = excluded.payload,
                    updated_at = excluded.updated_at
                """,
                (url, clean_etag, serialized, now),
            )
            conn.commit()

    def invalidate(self, cache_key: Optional[str] = None) -> None:
        with self._lock, self._connect() as conn:
            if cache_key is None:
                conn.execute("DELETE FROM mediux_cache")
                conn.execute("DELETE FROM mediux_http_cache")
            else:
                conn.execute(
                    "DELETE FROM mediux_cache WHERE cache_key = ?", (cache_key,)
                )
            conn.commit()


def _parse_retry_after(response: requests.Response, default_delay: int) -> float:
    raw = response.headers.get("Retry-After")
    if raw:
        try:
            val = float(raw.strip())
            if val > 0:
                return min(val, float(MAX_RETRY_AFTER_SECONDS))
        except ValueError:
            pass
    return float(default_delay)


async def _request_with_retry(
    method: str,
    url: str,
    *,
    headers: Optional[Dict[str, str]] = None,
    json_body: Optional[Dict[str, Any]] = None,
    timeout: float = 20.0,
) -> requests.Response:
    merged_headers = {"User-Agent": MEDIUX_USER_AGENT}
    if headers:
        merged_headers.update(headers)

    attempts = len(RETRY_DELAYS) + 1
    last_response: Optional[requests.Response] = None
    for idx in range(attempts):
        response = await asyncio.to_thread(
            _session.request,
            method,
            url,
            headers=merged_headers,
            json=json_body,
            timeout=timeout,
            allow_redirects=False,
        )
        last_response = response
        if response.status_code not in (429, 503) or idx >= len(RETRY_DELAYS):
            return response
        delay = _parse_retry_after(response, RETRY_DELAYS[idx])
        await asyncio.sleep(delay)
    assert last_response is not None
    return last_response


async def _fetch_json_with_etag(
    url: str,
    *,
    headers: Optional[Dict[str, str]] = None,
    cache: Optional[MediuxCache] = None,
    timeout: float = 20.0,
) -> Tuple[int, Optional[Any]]:
    """Fetch JSON over GET using cached ETag / If-None-Match when available."""
    req_headers = dict(headers or {})
    cached_http = cache.get_http(url) if cache is not None else None
    if cached_http is not None:
        req_headers["If-None-Match"] = cached_http[0]

    resp = await _request_with_retry("GET", url, headers=req_headers, timeout=timeout)
    if resp.status_code == 304 and cached_http is not None:
        new_etag = str(resp.headers.get("ETag") or "").strip()
        if new_etag and new_etag != cached_http[0] and cache is not None:
            cache.set_http(url, new_etag, cached_http[1])
        return 200, cached_http[1]

    if resp.status_code == 200:
        try:
            data = resp.json()
        except Exception:
            return 200, None
        resp_etag = str(resp.headers.get("ETag") or "").strip()
        if cache is not None and resp_etag and data is not None:
            cache.set_http(url, resp_etag, data)
        return 200, data

    return resp.status_code, None


async def check_key(api_key: str = "") -> Dict[str, Any]:
    """Check MediUX Public API reachability or validate an optional OAuth token."""
    key = (api_key or "").strip()
    target_url = MEDIUX_ACCOUNT_URL if key else MEDIUX_CONFIG_URL
    headers = {
        "Accept": "application/json",
        **(auth_headers_for(target_url, key) if key else {}),
    }
    try:
        response = await _request_with_retry(
            "GET",
            target_url,
            headers=headers,
            timeout=15.0,
        )
    except Exception as exc:
        return {
            "valid": False,
            "message": f"Failed to reach MediUX API: {exc}",
            "details": {},
        }

    if response.status_code == 200:
        if not key:
            return {
                "valid": True,
                "message": "MediUX Public API (api.mediux.io) is reachable — no API key is required for browsing sets!",
                "details": {"status_code": 200, "public": True},
            }
        username = None
        try:
            payload = response.json()
            data = payload.get("data") if isinstance(payload, dict) else None
            if isinstance(data, dict):
                username = data.get("username") or data.get("handle") or data.get("first_name")
        except Exception:
            pass
        msg = (
            f"MediUX OAuth token is valid (user: {username})!"
            if username
            else "MediUX OAuth token is valid!"
        )
        return {
            "valid": True,
            "message": msg,
            "details": {"status_code": 200, "username": username},
        }

    if response.status_code in (401, 403):
        ctype = (response.headers.get("content-type") or "").lower()
        if response.status_code == 403 and "text/html" in ctype:
            return {
                "valid": False,
                "message": "MediUX request blocked by upstream WAF (HTTP 403).",
                "details": {"status_code": response.status_code},
            }
        return {
            "valid": False,
            "message": "Invalid MediUX OAuth token (MediUX v2 uses OAuth 2.0 for /account; public set browsing works without a key).",
            "details": {"status_code": response.status_code},
        }

    return {
        "valid": False,
        "message": f"MediUX validation failed (Status: {response.status_code})",
        "details": {"status_code": response.status_code},
    }


def _as_list(value: Any) -> List[Dict[str, Any]]:
    if isinstance(value, list):
        return [v for v in value if isinstance(v, dict)]
    if isinstance(value, dict):
        return [value]
    return []


def _extract_language(obj: Dict[str, Any]) -> Optional[str]:
    lang = obj.get("language")
    if isinstance(lang, str):
        return lang.strip() or None
    if isinstance(lang, dict):
        return lang.get("iso_639_1") or lang.get("code")
    return None


def _normalize_media_type(media_type: str) -> str:
    mt = (media_type or "").strip().lower()
    if mt in ("movie", "movies"):
        return "movie"
    return "show"


def _normalize_movie_set(raw_set: Dict[str, Any]) -> Dict[str, Any]:
    set_id = str(raw_set.get("id") or "")
    title = str(raw_set.get("title") or raw_set.get("set_title") or f"Set {set_id}").strip()
    creator_obj = raw_set.get("creator") or raw_set.get("user_created") or {}
    creator = str(creator_obj.get("username") or "Unknown")
    movie_obj = raw_set.get("movie") if isinstance(raw_set.get("movie"), dict) else {}
    items: List[Dict[str, Any]] = []

    poster_source = movie_obj.get("poster") if movie_obj else raw_set.get("movie_poster")
    poster_count = 0
    for idx, poster in enumerate(_as_list(poster_source)):
        aid = str(poster.get("id") or "").strip()
        if not aid:
            continue
        poster_count += 1
        ext = poster.get("extension")
        mod = poster.get("updatedAt") or poster.get("modified_on")
        items.append(
            {
                "key": f"poster_{idx}" if idx else "poster",
                "type": "poster",
                "label": "Poster" if idx == 0 else f"Poster {idx + 1}",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": _extract_language(poster) or _extract_language(raw_set),
                "asset_id": aid,
                "url": asset_url(aid, mod, thumb=False, extension=ext),
                "thumb_url": asset_url(aid, mod, thumb=True),
                "suggested_filename": "poster.jpg",
            }
        )

    backdrop_source = movie_obj.get("backdrop") if movie_obj else raw_set.get("movie_backdrop")
    backdrop_count = 0
    for idx, backdrop in enumerate(_as_list(backdrop_source)):
        aid = str(backdrop.get("id") or "").strip()
        if not aid:
            continue
        backdrop_count += 1
        ext = backdrop.get("extension")
        mod = backdrop.get("updatedAt") or backdrop.get("modified_on")
        items.append(
            {
                "key": f"backdrop_{idx}" if idx else "backdrop",
                "type": "backdrop",
                "label": "Backdrop" if idx == 0 else f"Backdrop {idx + 1}",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": _extract_language(backdrop) or _extract_language(raw_set),
                "asset_id": aid,
                "url": asset_url(aid, mod, thumb=False, extension=ext),
                "thumb_url": asset_url(aid, mod, thumb=True),
                "suggested_filename": "background.jpg",
            }
        )

    square_source = movie_obj.get("squareArt") if movie_obj else raw_set.get("square_art")
    square_count = 0
    for idx, sq in enumerate(_as_list(square_source)):
        aid = str(sq.get("id") or "").strip()
        if not aid:
            continue
        square_count += 1
        ext = sq.get("extension")
        mod = sq.get("updatedAt") or sq.get("modified_on")
        items.append(
            {
                "key": f"square_art_{idx}" if idx else "square_art",
                "type": "square_art",
                "label": "Square Art" if idx == 0 else f"Square Art {idx + 1}",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": _extract_language(sq) or _extract_language(raw_set),
                "asset_id": aid,
                "url": asset_url(aid, mod, thumb=False, extension=ext),
                "thumb_url": asset_url(aid, mod, thumb=True),
                "suggested_filename": "square.jpg",
            }
        )

    return {
        "id": set_id,
        "title": title,
        "creator": creator,
        "date_updated": raw_set.get("updatedAt") or raw_set.get("date_updated") or "",
        "popularity": raw_set.get("downloadCount") if raw_set.get("downloadCount") is not None else (raw_set.get("popularity") or 0),
        "media_type": "movie",
        "source": "mediux_api",
        "counts": {
            "posters": poster_count,
            "backdrops": backdrop_count,
            "seasons": 0,
            "titlecards": 0,
            "square_arts": square_count,
        },
        "items": items,
    }


def _normalize_show_set(raw_set: Dict[str, Any]) -> Dict[str, Any]:
    set_id = str(raw_set.get("id") or "")
    title = str(raw_set.get("title") or raw_set.get("set_title") or f"Set {set_id}").strip()
    creator_obj = raw_set.get("creator") or raw_set.get("user_created") or {}
    creator = str(creator_obj.get("username") or "Unknown")
    show_obj = raw_set.get("show") if isinstance(raw_set.get("show"), dict) else {}
    items: List[Dict[str, Any]] = []

    poster_source = show_obj.get("poster") if show_obj else raw_set.get("show_poster")
    poster_count = 0
    for idx, poster in enumerate(_as_list(poster_source)):
        aid = str(poster.get("id") or "").strip()
        if not aid:
            continue
        poster_count += 1
        ext = poster.get("extension")
        mod = poster.get("updatedAt") or poster.get("modified_on")
        items.append(
            {
                "key": f"poster_{idx}" if idx else "poster",
                "type": "poster",
                "label": "Show Poster" if idx == 0 else f"Show Poster {idx + 1}",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": _extract_language(poster) or _extract_language(raw_set),
                "asset_id": aid,
                "url": asset_url(aid, mod, thumb=False, extension=ext),
                "thumb_url": asset_url(aid, mod, thumb=True),
                "suggested_filename": "poster.jpg",
            }
        )

    backdrop_source = show_obj.get("backdrop") if show_obj else raw_set.get("show_backdrop")
    backdrop_count = 0
    for idx, backdrop in enumerate(_as_list(backdrop_source)):
        aid = str(backdrop.get("id") or "").strip()
        if not aid:
            continue
        backdrop_count += 1
        ext = backdrop.get("extension")
        mod = backdrop.get("updatedAt") or backdrop.get("modified_on")
        items.append(
            {
                "key": f"backdrop_{idx}" if idx else "backdrop",
                "type": "backdrop",
                "label": "Backdrop" if idx == 0 else f"Backdrop {idx + 1}",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": _extract_language(backdrop) or _extract_language(raw_set),
                "asset_id": aid,
                "url": asset_url(aid, mod, thumb=False, extension=ext),
                "thumb_url": asset_url(aid, mod, thumb=True),
                "suggested_filename": "background.jpg",
            }
        )

    square_source = show_obj.get("squareArt") if show_obj else raw_set.get("square_art")
    square_count = 0
    for idx, sq in enumerate(_as_list(square_source)):
        aid = str(sq.get("id") or "").strip()
        if not aid:
            continue
        square_count += 1
        ext = sq.get("extension")
        mod = sq.get("updatedAt") or sq.get("modified_on")
        items.append(
            {
                "key": f"square_art_{idx}" if idx else "square_art",
                "type": "square_art",
                "label": "Square Art" if idx == 0 else f"Square Art {idx + 1}",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": _extract_language(sq) or _extract_language(raw_set),
                "asset_id": aid,
                "url": asset_url(aid, mod, thumb=False, extension=ext),
                "thumb_url": asset_url(aid, mod, thumb=True),
                "suggested_filename": "square.jpg",
            }
        )

    seasons_list: List[Tuple[int, Dict[str, Any]]] = []
    titlecards_list: List[Tuple[int, int, Dict[str, Any]]] = []

    if show_obj and isinstance(show_obj.get("seasons"), list):
        for se in show_obj.get("seasons") or []:
            if not isinstance(se, dict):
                continue
            s_num_raw = se.get("seasonNumber")
            try:
                s_num = int(s_num_raw) if s_num_raw is not None else 0
            except (TypeError, ValueError):
                s_num = 0
            sp = se.get("poster")
            if isinstance(sp, dict):
                aid = str(sp.get("id") or "").strip()
                if aid:
                    ext = sp.get("extension")
                    mod = sp.get("updatedAt") or sp.get("modified_on")
                    seasons_list.append(
                        (
                            s_num,
                            {
                                "key": f"season_{s_num:02d}_{aid[:8]}",
                                "type": "season",
                                "label": "Specials (Season 0)" if s_num == 0 else f"Season {s_num}",
                                "season_number": s_num,
                                "episode_number": None,
                                "episode_title": None,
                                "language": _extract_language(sp) or _extract_language(raw_set),
                                "asset_id": aid,
                                "url": asset_url(aid, mod, thumb=False, extension=ext),
                                "thumb_url": asset_url(aid, mod, thumb=True),
                                "suggested_filename": f"Season{s_num:02d}.jpg",
                            },
                        )
                    )
            for ep in se.get("episodes") or []:
                if not isinstance(ep, dict):
                    continue
                tc = ep.get("titlecard")
                if not isinstance(tc, dict):
                    continue
                aid = str(tc.get("id") or "").strip()
                if not aid:
                    continue
                try:
                    e_num = int(ep.get("episodeNumber") or 0)
                except (TypeError, ValueError):
                    e_num = 0
                ep_title = ep.get("title")
                ext = tc.get("extension")
                mod = tc.get("updatedAt") or tc.get("modified_on")
                code = f"S{s_num:02d}E{e_num:02d}"
                label = f"{code} - {ep_title}" if ep_title else code
                titlecards_list.append(
                    (
                        s_num,
                        e_num,
                        {
                            "key": f"{code.lower()}_{aid[:8]}",
                            "type": "titlecard",
                            "label": label,
                            "season_number": s_num,
                            "episode_number": e_num,
                            "episode_title": ep_title,
                            "language": _extract_language(tc) or _extract_language(raw_set),
                            "asset_id": aid,
                            "url": asset_url(aid, mod, thumb=False, extension=ext),
                            "thumb_url": asset_url(aid, mod, thumb=True),
                            "suggested_filename": f"{code}.jpg",
                        },
                    )
                )
    else:
        for sp in _as_list(raw_set.get("season_posters")):
            aid = str(sp.get("id") or "").strip()
            if not aid:
                continue
            season_obj = sp.get("season") or {}
            s_num_raw = season_obj.get("season_number")
            try:
                s_num = int(s_num_raw) if s_num_raw is not None else 0
            except (TypeError, ValueError):
                s_num = 0
            seasons_list.append(
                (
                    s_num,
                    {
                        "key": f"season_{s_num:02d}_{aid[:8]}",
                        "type": "season",
                        "label": "Specials (Season 0)" if s_num == 0 else f"Season {s_num}",
                        "season_number": s_num,
                        "episode_number": None,
                        "episode_title": None,
                        "language": _extract_language(sp),
                        "asset_id": aid,
                        "url": asset_url(aid, sp.get("modified_on"), thumb=False),
                        "thumb_url": asset_url(aid, sp.get("modified_on"), thumb=True),
                        "suggested_filename": f"Season{s_num:02d}.jpg",
                    },
                )
            )

        for tc in _as_list(raw_set.get("titlecards")):
            aid = str(tc.get("id") or "").strip()
            if not aid:
                continue
            ep_obj = tc.get("episode") or {}
            ep_title = ep_obj.get("episode_title")
            season_id_obj = ep_obj.get("season_id") or {}
            try:
                s_num = int(season_id_obj.get("season_number") or 0)
            except (TypeError, ValueError):
                s_num = 0
            try:
                e_num = int(ep_obj.get("episode_number") or 0)
            except (TypeError, ValueError):
                e_num = 0
            code = f"S{s_num:02d}E{e_num:02d}"
            label = f"{code} - {ep_title}" if ep_title else code
            titlecards_list.append(
                (
                    s_num,
                    e_num,
                    {
                        "key": f"{code.lower()}_{aid[:8]}",
                        "type": "titlecard",
                        "label": label,
                        "season_number": s_num,
                        "episode_number": e_num,
                        "episode_title": ep_title,
                        "language": _extract_language(tc),
                        "asset_id": aid,
                        "url": asset_url(aid, tc.get("modified_on"), thumb=False),
                        "thumb_url": asset_url(aid, tc.get("modified_on"), thumb=True),
                        "suggested_filename": f"{code}.jpg",
                    },
                )
            )

    seasons_list.sort(key=lambda pair: pair[0])
    items.extend(entry for _, entry in seasons_list)
    titlecards_list.sort(key=lambda trio: (trio[0], trio[1]))
    items.extend(entry for _, _, entry in titlecards_list)

    return {
        "id": set_id,
        "title": title,
        "creator": creator,
        "date_updated": raw_set.get("updatedAt") or raw_set.get("date_updated") or "",
        "popularity": raw_set.get("downloadCount") if raw_set.get("downloadCount") is not None else (raw_set.get("popularity") or 0),
        "media_type": "show",
        "source": "mediux_api",
        "counts": {
            "posters": poster_count,
            "backdrops": backdrop_count,
            "seasons": len(seasons_list),
            "titlecards": len(titlecards_list),
            "square_arts": square_count,
        },
        "items": items,
    }


def normalize_preferred_creators(creators: Any) -> List[str]:
    """Normalize an ordered list (or comma/newline string) of MediUX creator usernames."""
    if creators is None:
        return []
    if isinstance(creators, str):
        raw_items = re.split(r"[,\r\n]+", creators)
    elif isinstance(creators, (list, tuple)):
        raw_items = list(creators)
    else:
        return []

    normalized: List[str] = []
    seen: set[str] = set()
    for item in raw_items:
        clean = str(item or "").strip().lstrip("@").strip()
        if not clean:
            continue
        lowered = clean.lower()
        if lowered in seen:
            continue
        seen.add(lowered)
        normalized.append(clean)
    return normalized


def _summary_creator_username(summary: Dict[str, Any]) -> str:
    if not isinstance(summary, dict):
        return ""
    creator_obj = summary.get("creator") if summary.get("creator") is not None else summary.get("user_created")
    if isinstance(creator_obj, dict):
        return str(creator_obj.get("username") or "").strip()
    if isinstance(creator_obj, str):
        return creator_obj.strip()
    return ""


def _creator_rank(creator: str, preferred_lookup: Dict[str, int]) -> int:
    clean = str(creator or "").strip().lstrip("@").strip().lower()
    if not clean or not preferred_lookup:
        return len(preferred_lookup)
    return preferred_lookup.get(clean, len(preferred_lookup))


def _sort_sets(
    sets: List[Dict[str, Any]],
    preferred_creators: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    pref_list = normalize_preferred_creators(preferred_creators)
    preferred_lookup = {c.lower(): i for i, c in enumerate(pref_list)}

    def sort_key(s: Dict[str, Any]) -> Tuple[int, float, str]:
        rank = _creator_rank(str(s.get("creator") or ""), preferred_lookup)
        try:
            pop = float(s.get("popularity") or 0)
        except (TypeError, ValueError):
            pop = 0.0
        return (rank, -pop, str(s.get("date_updated") or ""))

    annotated: List[Dict[str, Any]] = []
    for s in sorted(sets, key=sort_key):
        rank = _creator_rank(str(s.get("creator") or ""), preferred_lookup)
        is_pref = rank < len(preferred_lookup)
        annotated.append(
            {
                **s,
                "is_preferred_creator": is_pref,
                "preferred_creator_rank": (rank + 1) if is_pref else None,
            }
        )
    return annotated


async def get_sets(
    tmdb_id: str | int,
    media_type: str,
    api_key: str = "",
    cache: Optional[MediuxCache] = None,
    force_refresh: bool = False,
    preferred_creators: Optional[List[str]] = None,
    only_preferred_creators: bool = False,
) -> Dict[str, Any]:
    """Fetch MediUX sets for a TMDB movie or show via the anonymous v2 REST API."""
    norm_type = _normalize_media_type(media_type)
    clean_tmdb = str(tmdb_id or "").strip()
    if not clean_tmdb:
        raise ValueError("tmdb_id is required")

    pref_list = normalize_preferred_creators(preferred_creators)
    preferred_lookup = {c.lower(): i for i, c in enumerate(pref_list)}
    strict_pref = bool(only_preferred_creators and pref_list)
    cache_key = (
        f"v2:{norm_type}:{clean_tmdb}:creators:{','.join(c.lower() for c in pref_list)}"
        + (":only" if strict_pref else "")
        if pref_list
        else f"v2:{norm_type}:{clean_tmdb}"
    )
    if cache is not None and not force_refresh:
        cached = cache.get(cache_key)
        if cached is not None:
            return {
                "enabled": True,
                "cached": True,
                "sets": _sort_sets(cached, preferred_creators=pref_list),
                "preferred_creators": pref_list,
                "only_preferred_creators": strict_pref,
            }

    entity_resource = "movies" if norm_type == "movie" else "shows"
    set_resource = "movie-set" if norm_type == "movie" else "show-set"
    headers = {"Accept": "application/json"}

    # Step 1: Resolve TMDB ID -> MediUX canonical entity ID
    lookup_url = f"{MEDIUX_API_BASE_URL}/{entity_resource}/tmdb/{clean_tmdb}"
    lookup_resp = await _request_with_retry("GET", lookup_url, headers=headers, timeout=20.0)
    canonical_id: Optional[str] = None
    if lookup_resp.status_code == 404:
        if cache is not None:
            cache.set(cache_key, [])
        return {
            "enabled": True,
            "cached": False,
            "sets": [],
            "preferred_creators": pref_list,
            "only_preferred_creators": strict_pref,
        }
    elif lookup_resp.status_code in (301, 302, 303, 307, 308):
        loc = str(lookup_resp.headers.get("Location") or "").strip()
        loc_path = urlparse(loc).path.rstrip("/")
        prefix = f"/{entity_resource}/"
        if prefix in loc_path:
            canonical_id = loc_path.split(prefix, 1)[-1].split("/", 1)[0].strip()
    elif lookup_resp.status_code == 200:
        try:
            body = lookup_resp.json()
            entity_data = body.get("data") if isinstance(body, dict) else None
            if isinstance(entity_data, dict) and entity_data.get("id") is not None:
                canonical_id = str(entity_data["id"]).strip()
        except Exception:
            canonical_id = None
    else:
        raise RuntimeError(
            f"MediUX entity lookup failed with HTTP {lookup_resp.status_code}"
        )

    if not canonical_id:
        canonical_id = clean_tmdb

    # Step 2: Fetch set summary list
    sets_list_url = f"{MEDIUX_API_BASE_URL}/{entity_resource}/{canonical_id}/sets"
    list_status, list_body = await _fetch_json_with_etag(
        sets_list_url, headers=headers, cache=cache, timeout=20.0
    )
    if list_status == 404:
        if cache is not None:
            cache.set(cache_key, [])
        return {
            "enabled": True,
            "cached": False,
            "sets": [],
            "preferred_creators": pref_list,
            "only_preferred_creators": strict_pref,
        }
    if list_status != 200 or list_body is None:
        raise RuntimeError(
            f"MediUX sets list request failed with HTTP {list_status}"
        )

    raw_summaries = (list_body.get("data") if isinstance(list_body, dict) else None) or []
    summaries = [s for s in raw_summaries if isinstance(s, dict) and s.get("id") is not None]
    if strict_pref:
        summaries = [
            s
            for s in summaries
            if _creator_rank(_summary_creator_username(s), preferred_lookup) < len(preferred_lookup)
        ]
        if not summaries:
            if cache is not None:
                cache.set(cache_key, [])
            return {
                "enabled": True,
                "cached": False,
                "sets": [],
                "preferred_creators": pref_list,
                "only_preferred_creators": strict_pref,
            }
    summaries.sort(
        key=lambda s: (
            _creator_rank(_summary_creator_username(s), preferred_lookup),
            -float(s.get("downloadCount") or 0),
            str(s.get("updatedAt") or ""),
        )
    )
    summaries = summaries[:MAX_SETS_TO_FETCH]

    # Step 3: Fetch full set trees concurrently
    sem = asyncio.Semaphore(MAX_CONCURRENT_SET_FETCHES)

    async def _fetch_set_detail(set_id: str) -> Optional[Dict[str, Any]]:
        detail_url = f"{MEDIUX_API_BASE_URL}/{set_resource}/{set_id}"
        async with sem:
            try:
                detail_status, detail_body = await _fetch_json_with_etag(
                    detail_url, headers=headers, cache=cache, timeout=25.0
                )
            except Exception as exc:
                logger.warning(f"Failed fetching MediUX set {set_id}: {exc}")
                return None
        if detail_status != 200:
            logger.warning(f"MediUX set {set_id} returned HTTP {detail_status}; skipping")
            return None
        detail_data = detail_body.get("data") if isinstance(detail_body, dict) else None
        if not isinstance(detail_data, dict):
            return None
        normalized = (
            _normalize_movie_set(detail_data)
            if norm_type == "movie"
            else _normalize_show_set(detail_data)
        )
        return normalized if normalized["items"] else None

    detail_results = await asyncio.gather(
        *(_fetch_set_detail(str(summary["id"])) for summary in summaries)
    )
    sets = _sort_sets(
        [s for s in detail_results if s is not None],
        preferred_creators=pref_list,
    )
    if strict_pref:
        sets = [s for s in sets if s.get("is_preferred_creator")]

    if cache is not None:
        cache.set(cache_key, sets)

    return {
        "enabled": True,
        "cached": False,
        "sets": sets,
        "preferred_creators": pref_list,
        "only_preferred_creators": strict_pref,
    }


async def download_mediux_image(url: str, api_key: str = "") -> bytes:
    """Download a MediUX image safely, rewriting legacy URLs to img.mediux.io."""
    clean_url = (url or "").strip()
    if not is_mediux_image_url(clean_url):
        raise ValueError(f"Blocked non-MediUX image URL: {clean_url}")

    fetch_url = normalize_mediux_image_url(clean_url)
    headers = auth_headers_for(fetch_url, api_key)
    response = await _request_with_retry(
        "GET",
        fetch_url,
        headers=headers,
        timeout=30.0,
    )
    if response.status_code != 200 or not response.content:
        raise RuntimeError(
            f"Failed to download MediUX asset (HTTP {response.status_code})"
        )
    return response.content


def _coerce_int(value: Any) -> Optional[int]:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return None


def _extract_comment_creator(yaml_text: str) -> str:
    for line in yaml_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            m = re.search(r"by\s+([A-Za-z0-9_.-]+)", stripped, re.IGNORECASE)
            if m:
                return m.group(1)
    return "MediUX YAML"


def _extract_comment_title(yaml_text: str) -> Optional[str]:
    for line in yaml_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            body = stripped.lstrip("#").strip()
            if "·" in body and "Set #" in body:
                return body
    return None


def parse_mediux_yaml(yaml_text: str) -> Dict[str, Any]:
    """Parse a Kometa/MediUX YAML snippet (Copy Links) into normalized preview sets."""
    if not (yaml_text or "").strip():
        raise ValueError("YAML content is empty")

    loaded = yaml.safe_load(yaml_text)
    if not isinstance(loaded, dict):
        raise ValueError("YAML root must be a mapping")

    metadata_map = loaded.get("metadata") if isinstance(loaded.get("metadata"), dict) else loaded
    if not isinstance(metadata_map, dict) or not metadata_map:
        raise ValueError("No metadata entries found in YAML")

    creator = _extract_comment_creator(yaml_text)
    comment_title = _extract_comment_title(yaml_text)
    sets: List[Dict[str, Any]] = []
    warnings: List[str] = []

    for entry_id, entry_data in metadata_map.items():
        if not isinstance(entry_data, dict):
            continue

        raw_key = str(entry_id).strip()
        key_prefix = ""
        clean_entry_id = raw_key
        parsed_set_id = ""

        lower_key = raw_key.lower()
        for prefix in ("movie", "show", "collection"):
            token = f"{prefix}-"
            if lower_key.startswith(token) and len(raw_key) > len(token):
                key_prefix = prefix
                rest = raw_key[len(token):]
                set_idx = rest.lower().rfind("-set-")
                if set_idx > 0:
                    candidate_set_id = rest[set_idx + 5:]
                    if candidate_set_id and re.fullmatch(r"[A-Za-z0-9_-]+", candidate_set_id):
                        clean_entry_id = rest[:set_idx].strip()
                        parsed_set_id = candidate_set_id.strip()
                    else:
                        clean_entry_id = rest.strip()
                else:
                    clean_entry_id = rest.strip()
                break

        match_block = (
            entry_data.get("match") if isinstance(entry_data.get("match"), dict) else {}
        )
        run_def = str(entry_data.get("run_definition") or "").strip().lower()
        match_title = str(match_block.get("title") or "").strip()
        match_year = match_block.get("year")
        mapping_id = match_block.get("mapping_id")
        if (
            (not clean_entry_id or not clean_entry_id.isdigit())
            and mapping_id is not None
            and str(mapping_id).strip()
        ):
            clean_entry_id = str(mapping_id).strip()

        items: List[Dict[str, Any]] = []
        poster_count = 0
        backdrop_count = 0
        season_count = 0
        titlecard_count = 0
        square_count = 0

        def _add_if_valid(item_dict: Dict[str, Any], raw_url: Any) -> bool:
            if not raw_url:
                return False
            url_str = str(raw_url).strip()
            if not is_mediux_image_url(url_str):
                warnings.append(f"Skipped unsupported URL in entry {entry_id}: {url_str}")
                return False
            normalized_url = normalize_mediux_image_url(url_str)
            aid = extract_mediux_asset_id(normalized_url)
            item_dict["asset_id"] = aid
            item_dict["url"] = normalized_url
            item_dict["thumb_url"] = asset_url(aid, thumb=True) if aid else normalized_url
            items.append(item_dict)
            return True

        poster_url = entry_data.get("url_poster")
        if _add_if_valid(
            {
                "key": "poster",
                "type": "poster",
                "label": "Poster",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": None,
                "asset_id": None,
                "suggested_filename": "poster.jpg",
            },
            poster_url,
        ):
            poster_count += 1

        backdrop_url = entry_data.get("url_background")
        if _add_if_valid(
            {
                "key": "backdrop",
                "type": "backdrop",
                "label": "Backdrop",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": None,
                "asset_id": None,
                "suggested_filename": "background.jpg",
            },
            backdrop_url,
        ):
            backdrop_count += 1

        square_url = entry_data.get("url_square_art") or entry_data.get("url_square")
        if _add_if_valid(
            {
                "key": "square_art",
                "type": "square_art",
                "label": "Square Art",
                "season_number": None,
                "episode_number": None,
                "episode_title": None,
                "language": None,
                "asset_id": None,
                "suggested_filename": "square.jpg",
            },
            square_url,
        ):
            square_count += 1

        seasons_raw = entry_data.get("seasons")
        has_seasons = isinstance(seasons_raw, dict) and bool(seasons_raw)
        if isinstance(seasons_raw, dict):
            parsed_seasons: List[Tuple[int, Dict[str, Any]]] = []
            for skey, sdata in seasons_raw.items():
                s_num = _coerce_int(skey)
                if s_num is None or not isinstance(sdata, dict):
                    continue
                parsed_seasons.append((s_num, sdata))
            parsed_seasons.sort(key=lambda pair: pair[0])

            for s_num, sdata in parsed_seasons:
                s_poster_url = sdata.get("url_poster")
                if _add_if_valid(
                    {
                        "key": f"season_{s_num:02d}",
                        "type": "season",
                        "label": "Specials (Season 0)" if s_num == 0 else f"Season {s_num}",
                        "season_number": s_num,
                        "episode_number": None,
                        "episode_title": None,
                        "language": None,
                        "asset_id": None,
                        "suggested_filename": f"Season{s_num:02d}.jpg",
                    },
                    s_poster_url,
                ):
                    season_count += 1

                episodes_raw = sdata.get("episodes")
                if isinstance(episodes_raw, dict):
                    parsed_eps: List[Tuple[int, Dict[str, Any]]] = []
                    for ekey, edata in episodes_raw.items():
                        e_num = _coerce_int(ekey)
                        if e_num is None or not isinstance(edata, dict):
                            continue
                        parsed_eps.append((e_num, edata))
                    parsed_eps.sort(key=lambda pair: pair[0])

                    for e_num, edata in parsed_eps:
                        ep_url = edata.get("url_poster")
                        code = f"S{s_num:02d}E{e_num:02d}"
                        if _add_if_valid(
                            {
                                "key": code.lower(),
                                "type": "titlecard",
                                "label": code,
                                "season_number": s_num,
                                "episode_number": e_num,
                                "episode_title": None,
                                "language": None,
                                "asset_id": None,
                                "suggested_filename": f"{code}.jpg",
                            },
                            ep_url,
                        ):
                            titlecard_count += 1

        if items:
            media_type = (
                "show"
                if (
                    has_seasons
                    or season_count
                    or titlecard_count
                    or key_prefix == "show"
                    or run_def == "show"
                )
                else "movie"
            )
            if len(metadata_map) == 1 and comment_title:
                entry_title = comment_title
            elif match_title:
                base_title = (
                    f"{match_title} ({match_year})" if match_year else match_title
                )
                entry_title = (
                    f"{base_title} · Set #{parsed_set_id}"
                    if parsed_set_id
                    else base_title
                )
            else:
                entry_title = (
                    f"YAML Set #{parsed_set_id} (ID {clean_entry_id})"
                    if parsed_set_id
                    else f"YAML Set (ID {clean_entry_id})"
                )
            set_record_id = (
                f"yaml_{clean_entry_id}_set_{parsed_set_id}"
                if parsed_set_id
                else f"yaml_{clean_entry_id}"
            )
            sets.append(
                {
                    "id": set_record_id,
                    "set_id": parsed_set_id,
                    "title": entry_title,
                    "creator": creator,
                    "date_updated": "",
                    "popularity": 0,
                    "media_type": media_type,
                    "source": "mediux_yaml",
                    "tmdb_id": clean_entry_id,
                    "counts": {
                        "posters": poster_count,
                        "backdrops": backdrop_count,
                        "seasons": season_count,
                        "titlecards": titlecard_count,
                        "square_arts": square_count,
                    },
                    "items": items,
                }
            )

    if not sets:
        raise ValueError("No valid MediUX asset URLs found in YAML")

    return {"sets": sets, "warnings": warnings}


def tag_posterizarr_jpeg(image_bytes: bytes) -> bytes:
    """Re-encode an image as JPEG with Posterizarr's EXIF/comment marker."""
    if not image_bytes:
        return image_bytes
    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            exif = img.getexif()
            exif[0x010E] = POSTERIZARR_COMMENT
            if img.mode != "RGB":
                img = img.convert("RGB")
            out = io.BytesIO()
            img.save(
                out,
                format="JPEG",
                quality=95,
                subsampling=0,
                comment=POSTERIZARR_COMMENT.encode("utf-8"),
                exif=exif,
            )
            return out.getvalue()
    except (UnidentifiedImageError, OSError) as exc:
        logger.warning(f"Could not tag MediUX image with Posterizarr EXIF/comment: {exc}")
        return image_bytes


def generate_kometa_yaml(
    tmdb_id: str,
    items: List[Dict[str, Any]],
    creator: str = "",
) -> str:
    """Serialize a list of normalized MediUX artwork items into Kometa-compatible YAML."""
    entry_key: Any
    clean_id = str(tmdb_id or "").strip()
    if clean_id.isdigit():
        entry_key = int(clean_id)
    else:
        entry_key = clean_id or "unknown"

    entry_data: Dict[str, Any] = {}
    seasons_map: Dict[int, Dict[str, Any]] = {}

    for item in items or []:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url:
            continue
        itype = str(item.get("type") or "").strip().lower()
        if itype == "poster" and "url_poster" not in entry_data:
            entry_data["url_poster"] = url
        elif itype == "backdrop" and "url_background" not in entry_data:
            entry_data["url_background"] = url
        elif itype == "square_art" and "url_square_art" not in entry_data:
            entry_data["url_square_art"] = url
        elif itype == "season":
            try:
                s_num = int(item.get("season_number") or 0)
            except (TypeError, ValueError):
                s_num = 0
            s_entry = seasons_map.setdefault(s_num, {})
            if "url_poster" not in s_entry:
                s_entry["url_poster"] = url
        elif itype == "titlecard":
            try:
                s_num = int(item.get("season_number") or 0)
            except (TypeError, ValueError):
                s_num = 0
            try:
                e_num = int(item.get("episode_number") or 0)
            except (TypeError, ValueError):
                e_num = 0
            s_entry = seasons_map.setdefault(s_num, {})
            eps_entry = s_entry.setdefault("episodes", {})
            eps_entry[e_num] = {"url_poster": url}

    if seasons_map:
        ordered_seasons: Dict[int, Any] = {}
        for s_num in sorted(seasons_map.keys()):
            s_val = dict(seasons_map[s_num])
            if "episodes" in s_val:
                eps = s_val["episodes"]
                s_val["episodes"] = {e_num: eps[e_num] for e_num in sorted(eps.keys())}
            ordered_seasons[s_num] = s_val
        entry_data["seasons"] = ordered_seasons

    dumped = yaml.safe_dump({entry_key: entry_data}, sort_keys=False, allow_unicode=True)
    header = f"# MediUX Set by {creator.strip()}\n" if (creator or "").strip() else ""
    return f"{header}{dumped}"


def _compute_item_counts(items: List[Dict[str, Any]]) -> Dict[str, int]:
    counts = {
        "posters": 0,
        "backdrops": 0,
        "seasons": 0,
        "titlecards": 0,
        "square_arts": 0,
    }
    for item in items or []:
        if not isinstance(item, dict):
            continue
        t = str(item.get("type") or "").strip().lower()
        if t == "poster":
            counts["posters"] += 1
        elif t == "backdrop":
            counts["backdrops"] += 1
        elif t == "season":
            counts["seasons"] += 1
        elif t == "titlecard":
            counts["titlecards"] += 1
        elif t == "square_art":
            counts["square_arts"] += 1
    return counts


class MediuxStore:
    """Persistent SQLite storage for saved MediUX YAMLs and active per-item MediUX sets."""

    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS mediux_saved_sets (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'mediux_yaml',
                    set_id TEXT DEFAULT '',
                    creator TEXT DEFAULT '',
                    tmdb_id TEXT DEFAULT '',
                    media_type TEXT DEFAULT 'movie',
                    library_name TEXT DEFAULT '',
                    folder_name TEXT DEFAULT '',
                    target TEXT DEFAULT 'manual',
                    yaml_text TEXT DEFAULT '',
                    items_json TEXT DEFAULT '[]',
                    saved_files_json TEXT DEFAULT '[]',
                    status TEXT DEFAULT 'saved',
                    applied_at REAL,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.commit()

    def _row_to_dict(self, row: sqlite3.Row) -> Dict[str, Any]:
        try:
            items = json.loads(row["items_json"] or "[]")
            if not isinstance(items, list):
                items = []
        except Exception:
            items = []
        try:
            saved_files = json.loads(row["saved_files_json"] or "[]")
            if not isinstance(saved_files, list):
                saved_files = []
        except Exception:
            saved_files = []

        return {
            "id": row["id"],
            "title": row["title"] or "",
            "source": row["source"] or "mediux_yaml",
            "set_id": row["set_id"] or "",
            "creator": row["creator"] or "",
            "tmdb_id": row["tmdb_id"] or "",
            "media_type": row["media_type"] or "movie",
            "library_name": row["library_name"] or "",
            "folder_name": row["folder_name"] or "",
            "target": row["target"] or "manual",
            "yaml_text": row["yaml_text"] or "",
            "items": items,
            "saved_files": saved_files,
            "counts": _compute_item_counts(items),
            "status": row["status"] or "saved",
            "applied_at": row["applied_at"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_sets(
        self,
        search: str = "",
        library: str = "",
        source: str = "",
        status: str = "",
        exclude_source: str = "",
    ) -> List[Dict[str, Any]]:
        clauses: List[str] = []
        params: List[Any] = []

        if (library or "").strip():
            clauses.append("LOWER(library_name) = LOWER(?)")
            params.append(library.strip())
        if (source or "").strip():
            clauses.append("LOWER(source) = LOWER(?)")
            params.append(source.strip())
        if (exclude_source or "").strip():
            clauses.append("LOWER(source) != LOWER(?)")
            params.append(exclude_source.strip())
        if (status or "").strip():
            clauses.append("LOWER(status) = LOWER(?)")
            params.append(status.strip())
        if (search or "").strip():
            like = f"%{search.strip()}%"
            clauses.append(
                "(LOWER(title) LIKE LOWER(?) OR LOWER(folder_name) LIKE LOWER(?) "
                "OR LOWER(creator) LIKE LOWER(?) OR LOWER(tmdb_id) LIKE LOWER(?) "
                "OR LOWER(library_name) LIKE LOWER(?))"
            )
            params.extend([like, like, like, like, like])

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT * FROM mediux_saved_sets {where} ORDER BY updated_at DESC, id DESC"
        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [self._row_to_dict(row) for row in rows]

    def get_set(self, record_id: int) -> Optional[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM mediux_saved_sets WHERE id = ?", (int(record_id),)
            ).fetchone()
        return self._row_to_dict(row) if row else None

    def save_or_update_set(
        self,
        *,
        title: str,
        source: str = "mediux_yaml",
        set_id: str = "",
        creator: str = "",
        tmdb_id: str = "",
        media_type: str = "movie",
        library_name: str = "",
        folder_name: str = "",
        target: str = "manual",
        yaml_text: str = "",
        items: Optional[List[Dict[str, Any]]] = None,
        saved_files: Optional[List[str]] = None,
        status: str = "saved",
        applied_at: Optional[float] = None,
        record_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        now = time.time()
        clean_title = (title or "").strip() or (folder_name or "").strip() or (f"MediUX Set ({tmdb_id})" if tmdb_id else "Saved MediUX Set")
        clean_source = (source or "mediux_yaml").strip()
        clean_set_id = str(set_id or "").strip()
        clean_creator = str(creator or "").strip()
        clean_tmdb = str(tmdb_id or "").strip()
        clean_media_type = _normalize_media_type(media_type)
        clean_lib = str(library_name or "").strip().strip("/\\")
        clean_folder = str(folder_name or "").strip().strip("/\\")
        clean_target = "assets" if str(target or "").strip().lower() == "assets" else "manual"
        clean_status = "applied" if str(status or "").strip().lower() == "applied" else "saved"
        clean_items_json = json.dumps(items or [])
        clean_files_json = json.dumps(saved_files or [])
        final_applied_at = applied_at if applied_at is not None else (now if clean_status == "applied" else None)

        with self._lock, self._connect() as conn:
            target_row_id: Optional[int] = None
            if record_id is not None:
                existing = conn.execute(
                    "SELECT id FROM mediux_saved_sets WHERE id = ?", (int(record_id),)
                ).fetchone()
                if existing:
                    target_row_id = int(existing["id"])

            if target_row_id is None and clean_folder and clean_status == "applied":
                existing = conn.execute(
                    "SELECT id FROM mediux_saved_sets "
                    "WHERE LOWER(library_name) = LOWER(?) AND LOWER(folder_name) = LOWER(?) "
                    "ORDER BY CASE WHEN status = 'applied' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1",
                    (clean_lib, clean_folder),
                ).fetchone()
                if existing:
                    target_row_id = int(existing["id"])

            if target_row_id is not None:
                conn.execute(
                    """
                    UPDATE mediux_saved_sets SET
                        title = ?,
                        source = ?,
                        set_id = ?,
                        creator = ?,
                        tmdb_id = ?,
                        media_type = ?,
                        library_name = ?,
                        folder_name = ?,
                        target = ?,
                        yaml_text = ?,
                        items_json = ?,
                        saved_files_json = ?,
                        status = ?,
                        applied_at = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        clean_title,
                        clean_source,
                        clean_set_id,
                        clean_creator,
                        clean_tmdb,
                        clean_media_type,
                        clean_lib,
                        clean_folder,
                        clean_target,
                        yaml_text or "",
                        clean_items_json,
                        clean_files_json,
                        clean_status,
                        final_applied_at,
                        now,
                        target_row_id,
                    ),
                )
                row_id = target_row_id
            else:
                cur = conn.execute(
                    """
                    INSERT INTO mediux_saved_sets (
                        title, source, set_id, creator, tmdb_id, media_type,
                        library_name, folder_name, target, yaml_text,
                        items_json, saved_files_json, status, applied_at,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        clean_title,
                        clean_source,
                        clean_set_id,
                        clean_creator,
                        clean_tmdb,
                        clean_media_type,
                        clean_lib,
                        clean_folder,
                        clean_target,
                        yaml_text or "",
                        clean_items_json,
                        clean_files_json,
                        clean_status,
                        final_applied_at,
                        now,
                        now,
                    ),
                )
                row_id = int(cur.lastrowid)
            conn.commit()
            row = conn.execute(
                "SELECT * FROM mediux_saved_sets WHERE id = ?", (row_id,)
            ).fetchone()
        return self._row_to_dict(row)

    def delete_set(self, record_id: int) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM mediux_saved_sets WHERE id = ?", (int(record_id),)
            )
            conn.commit()
            return cur.rowcount > 0
