"""
Dynamic Overlays Sync Service for Posterizarr
==============================================
Executes separately from Posterizarr image creation mode:
1. Keeps clean original assets on disk (AssetPath, e.g. P:\\assetstest) 100% untouched.
2. Queries media servers (Plex, Jellyfin, Emby) for media items across included libraries.
3. Matches media items with clean local assets on disk.
4. Detects changes using OverlayCache (compares clean asset hash/mtime + applied overlay recipe hash).
5. If changed or new (or if full sync is requested):
   - Reads clean base image into RAM.
   - Resolves active overlay rules (resolution, rating, status, runtime, languages, network, anime).
   - Composites dynamic overlays onto the clean image in RAM via DynamicOverlayCompositor.
   - Pushes the resulting JPEG directly to the media server REST API (Plex / Jellyfin / Emby).
   - Updates overlay_cache.db with status 'synced'.
6. Prevents double-pushing: Posterizarr creates clean images with PlexUpload=false;
   Dynamic Overlay Sync then pushes the final overlaid artwork.
"""

import os
import io
import re
import json
import time
import base64
from collections import Counter
import functools
import socket
import ipaddress
import sqlite3
import hashlib
import logging
import asyncio
import threading
import traceback
import uuid
from pathlib import Path
from datetime import date, datetime, timezone
from typing import Optional, Dict, Any, List, Tuple, Union, Callable, Set
import urllib.parse
from xml.etree.ElementTree import ParseError, fromstring, tostring
from PIL import Image, ImageFont
import httpx

from overlay_cache import OverlayCache, compute_metadata_hash, snapshot_overlay_layers
from overlay_cache import compute_layers_recipe_hash as _compute_layers_recipe_hash
from overlay_engine import (
    DynamicOverlayCompositor,
    OverlayAssetMissingError,
    PORTRAIT_DIM,
    LANDSCAPE_DIM,
    get_candidate_font_dirs,
    load_overlay_font,
)
from overlay_resolver import (
    matches_artwork_type,
    matches_added_at,
    matches_episode_air_date,
    normalize_language_tag,
    language_base_code,
    get_item_language_tags,
    _language_target_matches,
    REGIONAL_LANGUAGE_FLAGS,
    LANGUAGE_DISPLAY_LABELS,
)
from ratings_service import resolve_media_ratings, resolve_season_ratings, build_multi_rating_layers, ratings_cache, RatingsProviderRunState
from overlay_external_lists import resolve_tmdb_keywords, resolve_external_lists_for_library
from dynamic_overlays_service import get_dynamic_overlays_settings, season_ratings_enabled_for_library
from plex_push_service import get_asset_path_from_config
from plex_guid_utils import extract_plex_guids
from silo_client import SiloClient, get_silo_credentials
from maintainerr_client import (
    fetch_maintainerr_overlay_index,
    format_maintainerr_badge_text,
    get_maintainerr_credentials,
    lookup_maintainerr_entries,
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent

DRY_RUN_PREVIEW_MAX_ITEMS = 24
_DRY_RUN_PREVIEW_LOCK = threading.Lock()
_DRY_RUN_PREVIEW_ID_RE = re.compile(r"^[0-9a-f]{8,32}$")


def get_dry_run_previews_dir(base_dir: Path) -> Path:
    """Return the cache directory used to store rendered Dry-Run preview JPEGs."""
    return Path(base_dir) / "Overlayfiles" / "dynamic_overlays" / "cache" / "dry_run_previews"


def _load_dry_run_manifest_unlocked(manifest_path: Path) -> List[Dict[str, Any]]:
    if not manifest_path.is_file():
        return []
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
        if isinstance(raw, list):
            return [entry for entry in raw if isinstance(entry, dict)]
    except Exception:
        pass
    return []


def _write_dry_run_manifest_unlocked(manifest_path: Path, entries: List[Dict[str, Any]]) -> None:
    tmp_path = manifest_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(entries, indent=2), encoding="utf-8")
    os.replace(tmp_path, manifest_path)


def _unlink_dry_run_image_unlocked(previews_dir: Path, preview_id: str) -> None:
    eid = str(preview_id or "").strip()
    if not _DRY_RUN_PREVIEW_ID_RE.fullmatch(eid):
        return
    try:
        (previews_dir / f"{eid}.jpg").unlink(missing_ok=True)
    except OSError:
        pass


def record_dry_run_preview(
    base_dir: Path,
    image_bytes: bytes,
    *,
    title: str,
    library_name: str,
    server_type: str,
    item_id: str,
    asset_type: str,
    media_type: str = "",
    layers_count: int = 0,
    sync_reason: str = "",
) -> Optional[Dict[str, Any]]:
    """Persist a bounded copy of a rendered Dry-Run JPEG for dashboard inspection."""
    if not image_bytes or not base_dir:
        return None
    try:
        previews_dir = get_dry_run_previews_dir(base_dir)
        manifest_path = previews_dir / "manifest.json"
        preview_id = uuid.uuid4().hex[:16]
        dedupe_key = (
            str(server_type or "").lower(),
            str(item_id or ""),
            str(asset_type or "poster").lower(),
        )
        entry = {
            "id": preview_id,
            "title": str(title or ""),
            "library_name": str(library_name or ""),
            "server_type": str(server_type or "").lower(),
            "item_id": str(item_id or ""),
            "asset_type": str(asset_type or "poster").lower(),
            "media_type": str(media_type or "").lower(),
            "layers_count": int(layers_count or 0),
            "sync_reason": str(sync_reason or ""),
            "rendered_at": datetime.now(timezone.utc).isoformat(),
            "size_bytes": len(image_bytes),
            "url": f"/api/dynamic-overlays/dry-run-preview/{preview_id}",
        }
        with _DRY_RUN_PREVIEW_LOCK:
            previews_dir.mkdir(parents=True, exist_ok=True)
            (previews_dir / f"{preview_id}.jpg").write_bytes(image_bytes)
            existing = _load_dry_run_manifest_unlocked(manifest_path)
            kept: List[Dict[str, Any]] = []
            removed_ids: List[str] = []
            for old in existing:
                old_key = (
                    str(old.get("server_type") or "").lower(),
                    str(old.get("item_id") or ""),
                    str(old.get("asset_type") or "poster").lower(),
                )
                if old_key == dedupe_key:
                    removed_ids.append(str(old.get("id") or ""))
                else:
                    kept.append(old)
            updated = [entry] + kept
            if len(updated) > DRY_RUN_PREVIEW_MAX_ITEMS:
                for pruned in updated[DRY_RUN_PREVIEW_MAX_ITEMS:]:
                    removed_ids.append(str(pruned.get("id") or ""))
                updated = updated[:DRY_RUN_PREVIEW_MAX_ITEMS]
            _write_dry_run_manifest_unlocked(manifest_path, updated)
            for old_id in removed_ids:
                _unlink_dry_run_image_unlocked(previews_dir, old_id)
        return entry
    except Exception as err:
        logger.warning("[OverlaySync] Could not store Dry-Run preview image: %s", err)
        return None


def list_dry_run_previews(base_dir: Path) -> List[Dict[str, Any]]:
    """Return currently stored Dry-Run preview metadata entries, newest first."""
    if not base_dir:
        return []
    previews_dir = get_dry_run_previews_dir(base_dir)
    manifest_path = previews_dir / "manifest.json"
    with _DRY_RUN_PREVIEW_LOCK:
        entries = _load_dry_run_manifest_unlocked(manifest_path)
        valid: List[Dict[str, Any]] = []
        for entry in entries:
            eid = str(entry.get("id") or "").strip()
            if _DRY_RUN_PREVIEW_ID_RE.fullmatch(eid) and (previews_dir / f"{eid}.jpg").is_file():
                valid.append(entry)
                if len(valid) >= DRY_RUN_PREVIEW_MAX_ITEMS:
                    break
        return valid


def clear_dry_run_previews(base_dir: Path) -> int:
    """Remove all stored Dry-Run preview JPEGs and their manifest."""
    if not base_dir:
        return 0
    previews_dir = get_dry_run_previews_dir(base_dir)
    if not previews_dir.is_dir():
        return 0
    removed = 0
    with _DRY_RUN_PREVIEW_LOCK:
        for jpg in previews_dir.glob("*.jpg"):
            try:
                jpg.unlink(missing_ok=True)
                removed += 1
            except OSError:
                pass
        for extra in ("manifest.json", "manifest.json.tmp"):
            try:
                (previews_dir / extra).unlink(missing_ok=True)
            except OSError:
                pass
    return removed

EDITION_PATTERNS = [
    (r"(?i)\b(?:director'?s|directors)\s*cut\b", "Director's Cut"),
    (r"(?i)\bextended\s*(?:cut|edition)?\b", "Extended Cut"),
    (r"(?i)\btheatrical\s*(?:cut|edition)?\b", "Theatrical Cut"),
    (r"(?i)\bunrated(?:\s*cut)?\b", "Unrated"),
    (r"(?i)\bremastered\b", "Remastered"),
    (r"(?i)\bspecial\s*edition\b", "Special Edition"),
    (r"(?i)\bfinal\s*cut\b", "Final Cut"),
    (r"(?i)\bultimate\s*(?:cut|edition)\b", "Ultimate Edition"),
    (r"(?i)\bimax(?:\s*enhanced)?\b", "IMAX"),
    (r"(?i)\buncensored\b", "Uncensored"),
]

def extract_edition(*candidates: Optional[str]) -> Optional[str]:
    """Extract canonical edition or cut title from media filenames, paths, or item titles."""
    for cand in candidates:
        if not cand:
            continue
        cand_str = str(cand).strip()
        for pat, canonical in EDITION_PATTERNS:
            if re.search(pat, cand_str):
                return canonical
    return None

async def resolve_episode_overlay_ratings(
    server_type, episode, parent_metadata, season_number, credentials, client,
    enabled_sources, mdblist_api_key=None, omdb_api_key=None, force_refresh=False, provider_run_state=None
):
    episode_id = str(episode["id"])
    xml_bytes = episode.get("rating_xml")
    imdb_id = (episode.get("provider_ids") or {}).get("Imdb")
    cached = None if force_refresh else ratings_cache.get_cached_ratings(server_type, episode_id)
    cached_identity = cached or ratings_cache.get_cached_ratings(server_type, episode_id, allow_stale=True) or {}
    imdb_id = imdb_id or cached_identity.get("imdb_id")
    if server_type == "plex" and not cached:
        try:
            response = await client.get(
                f"{credentials['url'].rstrip('/')}/library/metadata/{episode_id}",
                headers={"X-Plex-Token": credentials.get("token") or "", "Accept": "application/xml"},
                params={"includeGuids": "1"}
            )
            if response.status_code == 200:
                root = fromstring(response.content)
                video = root if root.tag == "Video" else root.find(".//Video")
                if video is not None and video.get("type") == "episode" and str(video.get("ratingKey")) == episode_id:
                    xml_bytes = tostring(video)
        except (httpx.HTTPError, ValueError, ParseError) as error:
            logger.debug("[OverlaySync] Episode metadata unavailable for %s (%s)", episode_id, type(error).__name__)
    if server_type == "plex" and xml_bytes:
        root = fromstring(xml_bytes)
        imdb_id = extract_plex_guids(root, recursive=True).get("imdb") or imdb_id
    return await resolve_media_ratings(
        server_type=server_type, item_id=episode_id, title=episode["title"], year=None,
        media_type="episode", imdb_id=imdb_id, tmdb_id=parent_metadata.get("tmdb_id"),
        plex_xml_bytes=xml_bytes, tmdb_api_key=credentials.get("tmdb_token"),
        mdblist_api_key=mdblist_api_key, omdb_api_key=omdb_api_key,
        enabled_sources=enabled_sources, client=client, force_refresh=force_refresh,
        season_number=season_number, episode_number=episode["episode_number"],
        provider_run_state=provider_run_state,
        rating_context={"series_title": parent_metadata.get("title"), "parent_imdb_id": parent_metadata.get("imdb_id"),
                        "series_year": parent_metadata.get("year"),
                        "episode_title": episode.get("title"), "original_title": episode.get("original_title"),
                        "file_path": episode.get("file_path") or episode.get("media_file_path")},
        reuse_partial_cache=True,
    )


def format_sync_error(err: Exception, phase: Optional[str] = None) -> str:
    """
    Format an exception into a clear, informative single-line error description for logs.
    Never returns an empty or unhelpful string after the colon.
    """
    err_type = type(err).__name__
    err_str = str(err).strip()

    # If str(err) is empty, or merely quotes/empty repr (like KeyError() or empty custom exceptions)
    if not err_str or err_str in ("''", '""', "None"):
        if getattr(err, "args", None):
            err_str = ", ".join(repr(a) for a in err.args if repr(a))
        if not err_str or err_str in ("''", '""', "None"):
            err_str = repr(err)

    # Clean whitespace or linebreaks in single-line log output
    err_str = " ".join(err_str.split())

    # Include innermost traceback file and line number
    tb_loc = ""
    tb = getattr(err, "__traceback__", None)
    if tb:
        tb_frames = traceback.extract_tb(tb)
        if tb_frames:
            last_frame = tb_frames[-1]
            fname = Path(last_frame.filename).name
            tb_loc = f" (at {fname}:{last_frame.lineno} in {last_frame.name})"

    phase_prefix = f"During {phase}: " if phase else ""
    return f"{phase_prefix}[{err_type}] {err_str}{tb_loc}"

def format_http_failure(resp: Any) -> str:
    """Format an HTTP response failure into status code + body snippet."""
    status = getattr(resp, "status_code", "error")
    body_snippet = ""
    try:
        text = getattr(resp, "text", None)
        if text:
            cleaned = " ".join(str(text).split())[:150]
            if cleaned:
                body_snippet = f" - {cleaned}"
    except Exception:
        pass
    return f"HTTP {status}{body_snippet}"

async def _post_artwork_with_retry(
    http_client: httpx.AsyncClient,
    url: str,
    *,
    headers: Dict[str, str],
    content: bytes,
    item_label: str,
    write_log: Callable[[str], None],
    dry_run: bool = False
) -> Optional[httpx.Response]:
    if _cancel_requested:
        write_log(f"  [!] {item_label}: Sync cancelled before media-server upload.")
        return None
    if dry_run:
        write_log(f"  [DRY RUN] {item_label}: artwork rendered; upload to media server skipped.")
        return None
    for attempt in range(1, 4):
        try:
            return await http_client.post(url, headers=headers, content=content)
        except (httpx.NetworkError, httpx.TimeoutException, httpx.RemoteProtocolError) as err:
            if attempt == 3:
                raise
            delay = attempt * 2
            write_log(
                f"  [!] {item_label}: Upload connection failed [{type(err).__name__}]. "
                f"Retrying in {delay}s (attempt {attempt + 1}/3)."
            )
            await asyncio.sleep(delay)

async def clear_emby_jellyfin_backdrops(
    http_client: httpx.AsyncClient,
    server_url: str,
    item_id: str,
    auth_headers: Dict[str, str],
    *,
    item_label: str = "",
    write_log: Optional[Callable[[str], None]] = None,
    dry_run: bool = False,
) -> int:
    """Delete all existing Emby/Jellyfin Backdrop images (highest index first) so a new upload becomes Backdrop 0."""
    if _cancel_requested or dry_run:
        return 0
    base_url = server_url.rstrip("/")
    safe_id = urllib.parse.quote(str(item_id), safe="")
    indices: List[int] = []
    get_ok = False
    try:
        info_resp = await http_client.get(f"{base_url}/Items/{safe_id}/Images", headers=auth_headers)
        if info_resp.status_code == 200:
            payload = info_resp.json()
            if isinstance(payload, list):
                get_ok = True
                backdrop_entries = [
                    img for img in payload
                    if isinstance(img, dict) and str(img.get("ImageType", "")).lower() == "backdrop"
                ]
                seen: Set[int] = set()
                for seq_idx, img in enumerate(backdrop_entries):
                    raw_idx = img.get("ImageIndex")
                    try:
                        idx = int(raw_idx) if raw_idx is not None else seq_idx
                    except (TypeError, ValueError):
                        idx = seq_idx
                    if idx not in seen:
                        seen.add(idx)
                        indices.append(idx)
                indices.sort(reverse=True)
    except Exception as exc:
        logger.debug(f"[OverlaySync] Failed listing existing backdrops for {item_label or item_id}: {exc}")

    if not get_ok:
        indices = [0]

    deleted = 0
    for idx in indices:
        try:
            del_resp = await http_client.delete(
                f"{base_url}/Items/{safe_id}/Images/Backdrop/{idx}",
                headers=auth_headers,
            )
            if del_resp.status_code in (200, 204):
                deleted += 1
            elif del_resp.status_code != 404:
                msg = f"Failed deleting existing backdrop #{idx} for {item_label or item_id}: HTTP {del_resp.status_code}"
                logger.warning(f"[OverlaySync] {msg}")
                if write_log:
                    write_log(f"  [!] {msg}")
        except Exception as exc:
            msg = f"Error deleting existing backdrop #{idx} for {item_label or item_id}: {exc}"
            logger.warning(f"[OverlaySync] {msg}")
            if write_log:
                write_log(f"  [!] {msg}")
    return deleted


async def _upload_silo_artwork(http_client, credentials, item_id, content, image_type, media_type, write_log, dry_run=False):
    if _cancel_requested:
        return False
    if dry_run:
        write_log(f"  [DRY RUN] SILO {media_type} {image_type}: artwork rendered; upload skipped.")
        return False
    silo = SiloClient(http_client, credentials["url"], credentials["api_key"], credentials.get("profile_id"))
    await silo.upload(item_id, content, image_type, media_type)
    return True

async def _plex_poster_thumbnail_status(http_client, server_url, item_id, token, expected_hash):
    headers = {"X-Plex-Token": token, "Accept": "application/xml"}
    response = await http_client.get(f"{server_url}/library/metadata/{item_id}", headers=headers)
    response.raise_for_status()
    metadata = fromstring(response.content)
    item = next((node for node in metadata if node.tag in ("Video", "Directory")), None)
    thumb = item.get("thumb") if item is not None else None
    if not thumb or not thumb.startswith(f"/library/metadata/{item_id}/thumb"):
        return False, None
    response = await http_client.get(f"{server_url}{thumb}", headers={"X-Plex-Token": token})
    response.raise_for_status()
    return hashlib.sha1(response.content).hexdigest() == expected_hash, thumb


async def _set_plex_field_lock(http_client, server_url, item_id, token, field_name="thumb.locked", lock_val="1"):
    """
    Lock or unlock an artwork or metadata field in Plex Media Server.
    Plex requires PUT /library/sections/{section_id}/all?type={type_id}&id={item_id}&{field_name}={lock_val}
    in order to persist locks in metadata_items.user_fields (preventing background tasks,
    loudness analysis, and metadata agents from overwriting user-assigned artwork).
    Also issues PUT /library/metadata/{item_id} as a fallback.
    """
    headers = {"X-Plex-Token": token, "Accept": "application/xml"}
    # 1. Direct metadata endpoint (legacy fallback)
    try:
        await http_client.put(
            f"{server_url}/library/metadata/{item_id}",
            headers=headers,
            params={field_name: str(lock_val)}
        )
    except Exception:
        pass

    # 2. Section endpoint (authoritative Plex endpoint for user_fields)
    try:
        meta_resp = await http_client.get(f"{server_url}/library/metadata/{item_id}", headers=headers)
        if meta_resp.status_code == 200:
            root = fromstring(meta_resp.content)
            item_node = next((node for node in root if node.tag in ("Video", "Directory")), None)
            section_id = (item_node.get("librarySectionID") if item_node is not None else None) or root.get("librarySectionID")
            item_type = (item_node.get("type") if item_node is not None else None) or root.get("viewGroup") or "movie"
            type_map = {"movie": 1, "show": 2, "season": 3, "episode": 4, "collection": 18}
            type_id = type_map.get(str(item_type).lower(), 1)
            if section_id:
                sec_put_url = f"{server_url}/library/sections/{section_id}/all"
                await http_client.put(
                    sec_put_url,
                    headers=headers,
                    params={
                        "type": type_id,
                        "id": str(item_id),
                        field_name: str(lock_val)
                    }
                )
    except Exception as e:
        logger.debug(f"Could not set {field_name}={lock_val} on Plex section for item {item_id}: {e}")


async def _confirm_plex_titlecard(http_client, server_url, item_id, token, content, artwork_type="titlecard"):
    headers = {"X-Plex-Token": token, "Accept": "application/xml"}
    posters_url = f"{server_url}/library/metadata/{item_id}/posters"
    response = await http_client.get(posters_url, headers=headers)
    response.raise_for_status()
    expected_hash = hashlib.sha1(content).hexdigest()
    uploaded = next((node for node in fromstring(response.content)
                     if str(node.get("ratingKey", "")).startswith("upload://")
                     and str(node.get("ratingKey", "")).endswith("/" + expected_hash)), None)
    if uploaded is None:
        raise RuntimeError(f"Plex accepted the {artwork_type} upload but did not expose the uploaded image")

    # Temporarily unlock thumb so Plex allows switching artwork
    await _set_plex_field_lock(http_client, server_url, item_id, token, field_name="thumb.locked", lock_val="0")

    response = await http_client.put(f"{server_url}/library/metadata/{item_id}/poster", headers=headers, params={"url": uploaded.get("ratingKey")})
    response.raise_for_status()
    response = await http_client.get(posters_url, headers=headers)
    response.raise_for_status()
    if not any(node.get("selected") == "1" and node.get("ratingKey") == uploaded.get("ratingKey")
               for node in fromstring(response.content)):
        raise RuntimeError(f"Plex did not select the uploaded {artwork_type}; cache was not marked synced")

    # Authoritatively lock thumb in Plex database (user_fields) to protect against loudness analysis / agent overwrites
    await _set_plex_field_lock(http_client, server_url, item_id, token, field_name="thumb.locked", lock_val="1")

    if artwork_type == "poster":
        matches = False
        thumb = None
        for attempt in range(3):
            matches, thumb = await _plex_poster_thumbnail_status(http_client, server_url, item_id, token, expected_hash)
            if matches:
                break
            if attempt < 2:
                await asyncio.sleep(1.0)
        if not matches:
            logger.warning(f"Plex thumbnail does not yet match uploaded poster for {item_id}; poster is selected and thumb locked")
        return json.dumps({"plex_thumb": thumb or f"/library/metadata/{item_id}/thumb", "plex_poster_key": uploaded.get("ratingKey")}, sort_keys=True)
    response = await http_client.get(f"{server_url}/library/metadata/{item_id}", headers=headers)
    response.raise_for_status()
    episode = fromstring(response.content).find(".//Video")
    if episode is None and artwork_type in ("poster", "season"):
        episode = fromstring(response.content).find(".//Directory")
    if episode is None or not episode.get("thumb"):
        raise RuntimeError(f"Plex did not return a thumbnail for the confirmed {artwork_type}")
    return json.dumps({"plex_thumb": episode.get("thumb"), "plex_poster_key": uploaded.get("ratingKey")}, sort_keys=True)


async def _confirm_plex_backdrop(http_client, server_url, item_id, token, content):
    headers = {"X-Plex-Token": token, "Accept": "application/xml"}
    arts_url = f"{server_url}/library/metadata/{item_id}/arts"
    response = await http_client.get(arts_url, headers=headers)
    response.raise_for_status()
    expected_hash = hashlib.sha1(content).hexdigest()
    uploaded = next((node for node in fromstring(response.content)
                     if str(node.get("ratingKey", "")).startswith("upload://")
                     and str(node.get("ratingKey", "")).endswith("/" + expected_hash)), None)
    if uploaded is None:
        raise RuntimeError("Plex accepted the backdrop upload but did not expose the uploaded image")

    # Temporarily unlock art so Plex allows switching backdrop
    await _set_plex_field_lock(http_client, server_url, item_id, token, field_name="art.locked", lock_val="0")

    response = await http_client.put(f"{server_url}/library/metadata/{item_id}/art", headers=headers, params={"url": uploaded.get("ratingKey")})
    response.raise_for_status()
    response = await http_client.get(arts_url, headers=headers)
    response.raise_for_status()
    if not any(node.get("selected") == "1" and node.get("ratingKey") == uploaded.get("ratingKey")
               for node in fromstring(response.content)):
        raise RuntimeError("Plex did not select the uploaded backdrop; cache was not marked synced")

    # Authoritatively lock art in Plex database (user_fields)
    await _set_plex_field_lock(http_client, server_url, item_id, token, field_name="art.locked", lock_val="1")

    return json.dumps({"plex_art_key": uploaded.get("ratingKey")}, sort_keys=True)


async def _plex_titlecard_cache_status(http_client, server_url, item_id, token, snapshot, current_thumb, verify_thumbnail=False):
    if not isinstance(snapshot, dict) or not snapshot.get("plex_poster_key"):
        return False, "Previous titlecard upload has no verified artwork identity", None
    if verify_thumbnail:
        expected_hash = snapshot["plex_poster_key"].rsplit("/", 1)[-1]
        matches, thumb = await _plex_poster_thumbnail_status(http_client, server_url, item_id, token, expected_hash)
        if not matches:
            return False, "Selected Plex poster thumbnail differs from the verified upload", None
        return True, "Plex poster thumbnail matches the verified upload", json.dumps({**snapshot, "plex_thumb": thumb}, sort_keys=True)
    if current_thumb and snapshot.get("plex_thumb") == current_thumb:
        return True, "Up-to-date", None
    response = await http_client.get(
        f"{server_url}/library/metadata/{item_id}/posters",
        headers={"X-Plex-Token": token, "Accept": "application/xml"}
    )
    response.raise_for_status()
    if any(node.get("selected") == "1" and node.get("ratingKey") == snapshot["plex_poster_key"]
           for node in fromstring(response.content)):
        refreshed = {**snapshot, "plex_thumb": current_thumb}
        return True, "Plex thumbnail URL changed; selected titlecard is unchanged", json.dumps(refreshed, sort_keys=True)
    return False, "Selected Plex titlecard differs from the verified upload", None


async def _plex_rendered_titlecard_status(http_client, server_url, item_id, token, snapshot, current_thumb, content, verify_thumbnail=False):
    expected_hash = hashlib.sha1(content).hexdigest()
    cached_key = snapshot.get("plex_poster_key") if isinstance(snapshot, dict) else None
    if cached_key and cached_key.endswith("/" + expected_hash):
        return await _plex_titlecard_cache_status(http_client, server_url, item_id, token, snapshot, current_thumb, verify_thumbnail=verify_thumbnail)
    response = await http_client.get(
        f"{server_url}/library/metadata/{item_id}/posters",
        headers={"X-Plex-Token": token, "Accept": "application/xml"}
    )
    response.raise_for_status()
    selected = next((node for node in fromstring(response.content)
                     if node.get("selected") == "1" and str(node.get("ratingKey", "")).startswith("upload://")
                     and str(node.get("ratingKey", "")).endswith("/" + expected_hash)), None)
    if selected is None:
        return False, "Rendered titlecard differs from selected Plex artwork", None
    if verify_thumbnail:
        matches, current_thumb = await _plex_poster_thumbnail_status(http_client, server_url, item_id, token, expected_hash)
        if not matches:
            return False, "Rendered poster differs from the actual Plex thumbnail", None
    refreshed = json.dumps({"plex_poster_key": selected.get("ratingKey"), "plex_thumb": current_thumb}, sort_keys=True)
    return True, "Rendered titlecard already selected; fingerprints refreshed without upload", refreshed


AUDIO_CODEC_PATTERNS = [
    ("truehd_atmos", re.compile(r'(?i)^(?=.*\btrue[ ._-]?hd(\b|\d))(?=.*\batmos(\b|\d))')),
    ("dtsx", re.compile(r'(?i)\b(dts[-_. ]?x7?)\b(?![-_. ]?(26[456]))')),
    ("plus_atmos", re.compile(r'(?i)^(?=.*\b((dd[p+])|(dolby[ ._-]digital[ ._-]plus)|(e[ ._-]?ac3)\b))(?=.*\batmos(\b|\d))')),
    ("dolby_atmos", re.compile(r'(?i)\batmos(\b|\d)')),
    ("truehd", re.compile(r'(?i)\btrue[ ._-]?hd(\b|\d)')),
    ("ma", re.compile(r'(?i)\b(?:dts|dca)[ ._-]?(hd[ ._-])?(ma|xll|hd)(\b|\d)(?![ ._-]hra)')),
    ("flac", re.compile(r'(?i)\bflac(\b|\d)')),
    ("pcm", re.compile(r'(?i)\bl?pcm(\b|\d)')),
    ("hra", re.compile(r'(?i)\bdts[ ._-]?(hd[ ._-])?(hr|hra|hi|ra)(\b|\d)')),
    ("plus", re.compile(r'(?i)\b(dd[p+])|(dolby[ ._-]digital[ ._-]plus)|(e[ ._-]?ac3)\b')),
    ("dtses", re.compile(r'(?i)\bdts[ ._-]?es(\b|\d)')),
    ("dts", re.compile(r'(?i)\bdts(\b|\d)')),
    ("digital", re.compile(r'(?i)\b(dd)|(ac3)|(dolby)(\b|\d)')),
    ("aac", re.compile(r'(?i)\b(aac|stereo|2\.0)\b')),
    ("mp3", re.compile(r'(?i)\bmp3(\b|\d)')),
    ("opus", re.compile(r'(?i)\b(?<!-)OPUS(\b|\d)')),
]

VIDEO_FORMAT_PATTERNS = [
    ("REMUX", re.compile(r'(?i)\bremux\b')),
    ("BLU-RAY", re.compile(r'(?i)\b(blu[ ._-]?ray|bd|br|hd[ ._-]?dvd)\b')),
    ("WEB", re.compile(r'(?i)web[ ._-]?(dl|rip)')),
    ("HDTV", re.compile(r'(?i)\bhd[ ._-]?tv\b')),
    ("DVD", re.compile(r'(?i)\bdvd\b')),
    ("SDTV", re.compile(r'(?i)\bsd[ ._-]?tv\b')),
    ("TELESYNC", re.compile(r'(?i)\b(TS|HDTS|TELESYNC)\b')),
    ("CAM", re.compile(r'(?i)\b(HQ|HD)?CAM\b')),
]

def detect_video_source(filepath):
    if not filepath:
        return None
    filename = re.split(r"[\\/]", str(filepath))[-1]
    return next((name for name, pattern in VIDEO_FORMAT_PATTERNS if pattern.search(filename)), None)

def cached_episode_streams(entry, server_updated_at, filepath):
    if not entry or not server_updated_at or str(entry.get("server_updated_at") or "") != str(server_updated_at):
        return None
    try:
        streams = json.loads(entry.get("attr_snapshot") or "{}").get("_episode_streams")
    except (AttributeError, TypeError, ValueError):
        return None
    required = {"audio_languages", "audio_codec", "subtitle_languages", "aspect_ratio", "has_hdr", "has_dolby_vision", "filepath"}
    if not isinstance(streams, dict) or streams.get("version") != 1 or not required.issubset(streams) or not streams.get("filepath"):
        return None
    if str(streams.get("audio_codec") or "").lower() in ("dts", "dca") and not {"audio_profile", "audio_track_title"}.issubset(streams):
        return None
    if filepath and str(filepath) != str(streams["filepath"]):
        return None
    return streams

_FILEPATH_TECH_TOKEN_RE = re.compile(
    r"(?<![a-z0-9])(?:"
    r"2160p|1080p|720p|576p|480p|4k|uhd|fhd|sd|"
    r"dolby[ ._-]?vision|dovi|dv|hdr10(?:\+|plus)?|hdr|hlg|sdr|"
    r"truehd|atmos|dts[ ._-]?hd(?:[ ._-]?(?:ma|hra))?|hra|dts[ .:_-]?x|dts[ ._-]?es|dts|"
    r"dd[p+][ ._-]?[2567]\.[01]|dolby[ ._-]?digital(?:[ ._-]?plus)?|"
    r"e[ ._-]?ac3|eac3|ac3|dd\+|ddp|dd|flac|lpcm|pcm|aac|mp3|opus|[2567]\.[01]|"
    r"remux|blu[ ._-]?ray|bdrip|brrip|web[ ._-]?(?:dl|rip)|webdl|hdtv|dvdrip|dvd|sdtv|"
    r"hevc|[hx]\.?26[45]|av1|vc-?1"
    r")(?![a-z0-9])",
    re.IGNORECASE,
)


def _filepath_tag_signature(filepath: Optional[str]) -> Tuple[str, ...]:
    """Build a canonical signature of technical tags present in an episode filename."""
    filename = re.split(r"[\\/]", str(filepath or "").strip())[-1]
    if not filename:
        return ()
    stem = re.sub(r"\.[^.]+$", "", filename)
    tokens = {
        re.sub(r"[ ._-]+", " ", match.lower()).strip()
        for match in _FILEPATH_TECH_TOKEN_RE.findall(stem)
    }
    return tuple(sorted(token for token in tokens if token))


def aggregate_episode_streams(episodes, language_order=None):
    language_counts = Counter()
    audio_tag_counts = Counter()
    video_counts = Counter()
    subtitle_counts = Counter()
    subtitle_tag_counts = Counter()
    codec_counts = Counter()
    language_first_seen = {}
    audio_tag_first_seen = {}
    subtitle_first_seen = {}
    subtitle_tag_first_seen = {}
    codec_first_seen = {}
    codec_details = {}
    episode_paths = []
    language_priority = {str(code).strip().lower(): index for index, code in enumerate(language_order or [])}

    for episode in episodes:
        if not isinstance(episode, dict):
            continue
        video_tuple = None
        if episode.get("resolution"):
            video_tuple = (episode["resolution"], bool(episode.get("has_hdr")), bool(episode.get("has_dolby_vision")))
            video_counts[video_tuple] += 1
        for field, fallback_field, counts, first_seen in (
            ("audio_languages", None, language_counts, language_first_seen),
            ("audio_language_tags", "audio_languages", audio_tag_counts, audio_tag_first_seen),
            ("subtitle_languages", None, subtitle_counts, subtitle_first_seen),
            ("subtitle_language_tags", "subtitle_languages", subtitle_tag_counts, subtitle_tag_first_seen),
        ):
            raw_vals = episode.get(field) or (episode.get(fallback_field) if fallback_field else None) or []
            episode_languages = dict.fromkeys(
                str(code).strip().lower()
                for code in raw_vals
                if str(code).strip()
            )
            for code in episode_languages:
                if code not in first_seen:
                    first_seen[code] = len(first_seen)
                counts[code] += 1

        codec = str(episode.get("audio_codec") or "").strip().lower()
        codec_key = None
        if codec:
            profile = str(episode.get("audio_profile") or "")
            track_title = str(episode.get("audio_track_title") or episode.get("audio_title") or "")
            signature = " ".join((codec, profile, track_title))
            provider_codec = next((name for name, pattern in AUDIO_CODEC_PATTERNS if pattern.search(signature)), codec)
            codec_key = (codec, provider_codec)
            if codec_key not in codec_first_seen:
                codec_first_seen[codec_key] = len(codec_first_seen)
                codec_details[codec_key] = {"audio_profile": profile or None, "audio_track_title": track_title or None, "audio_title": track_title or None}
            codec_counts[codec_key] += 1

        filepath_str = str(episode.get("filepath") or "").strip()
        if filepath_str:
            episode_paths.append((video_tuple, codec_key, filepath_str))

    def ranked(counts, first_seen, use_language_priority=False):
        def _lang_pri(val):
            v = str(val).strip().lower()
            if v in language_priority:
                return language_priority[v]
            base = v.split("-", 1)[0]
            return language_priority.get(base, len(language_priority))

        return sorted(
            counts,
            key=lambda value: (
                -counts[value],
                _lang_pri(value) if use_language_priority else 0,
                first_seen[value],
                value,
            ),
        )

    ranked_languages = ranked(language_counts, language_first_seen, use_language_priority=True)
    ranked_audio_tags = ranked(audio_tag_counts, audio_tag_first_seen, use_language_priority=True)
    selected_codec = ranked(codec_counts, codec_first_seen)[0] if codec_counts else None
    selected_video = max(video_counts, key=lambda value: (video_counts[value], _resolution_rank(value[0]), value[2], value[1])) if video_counts else None

    selected_filepath = None
    if episode_paths:
        candidate_tiers = []
        if selected_video is not None and selected_codec is not None:
            candidate_tiers.append([
                fp for vt, ck, fp in episode_paths if vt == selected_video and ck == selected_codec
            ])
        if selected_video is not None:
            candidate_tiers.append([fp for vt, _, fp in episode_paths if vt == selected_video])
        if selected_codec is not None:
            candidate_tiers.append([fp for _, ck, fp in episode_paths if ck == selected_codec])
        candidate_tiers.append([fp for _, _, fp in episode_paths])
        selected_tier = next((tier for tier in candidate_tiers if tier), [])
        if selected_tier:
            sig_counts = Counter()
            sig_first_seen = {}
            sig_sample_path = {}
            for fp in selected_tier:
                sig = _filepath_tag_signature(fp)
                if sig not in sig_first_seen:
                    sig_first_seen[sig] = len(sig_first_seen)
                    sig_sample_path[sig] = fp
                sig_counts[sig] += 1
            winning_sig = max(sig_counts, key=lambda sig: (sig_counts[sig], len(sig), -sig_first_seen[sig]))
            selected_filepath = sig_sample_path[winning_sig]

    return {
        **({"resolution": selected_video[0], "has_hdr": selected_video[1], "has_dolby_vision": selected_video[2]} if selected_video else {}),
        "audio_languages": ranked_languages,
        "audio_language_tags": ranked_audio_tags,
        "subtitle_languages": ranked(subtitle_counts, subtitle_first_seen, use_language_priority=True),
        "subtitle_language_tags": ranked(subtitle_tag_counts, subtitle_tag_first_seen, use_language_priority=True),
        "audio_codec": selected_codec[0] if selected_codec else None,
        **(codec_details[selected_codec] if selected_codec else {"audio_profile": None, "audio_track_title": None, "audio_title": None}),
        "filepath": selected_filepath,
    }

def _configured_language_order(rules):
    for rule in rules:
        if not isinstance(rule, dict) or str(rule.get("default", "")).lower() != "languages":
            continue
        variables = rule.get("template_variables") or {}
        languages = variables.get("languages")
        if isinstance(languages, list):
            return [str(code).strip().lower() for code in languages if str(code).strip()]
    return ["de", "en", "ja", "zh", "ko"]


def _builder_level_targets_parent(builder_level, default_to_parent: bool = False) -> bool:
    """Return True if builder_level applies to parent TV artwork (show/season/all)."""
    if builder_level is None:
        return default_to_parent
    levels = builder_level if isinstance(builder_level, list) else str(builder_level).split(",")
    return any(str(level).strip().lower() in ("all", "show", "season") for level in levels)


def _parent_stream_aggregation_requested(rules):
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        default = str(rule.get("default", "")).lower()
        if default not in ("languages", "audio_codec"):
            continue
        variables = rule.get("template_variables") or {}
        if _builder_level_targets_parent(variables.get("builder_level"), default_to_parent=False):
            return True
    return False


def _rules_need_parent_stream_aggregation(overlays_dir: Path, rules) -> bool:
    """Return True if any library rule targeting show/season posters needs aggregated episode streams or filepath."""
    if _parent_stream_aggregation_requested(rules):
        return True
    dict_rules = [rule for rule in rules if isinstance(rule, dict)]
    rules_str = json.dumps(dict_rules).lower()
    if "resolution" in rules_str or "overlays_tv" in rules_str or _rule_files_mention(overlays_dir, dict_rules, "resolution"):
        return True
    for rule in dict_rules:
        if str(rule.get("default", "")).lower() == "video_format":
            variables = rule.get("template_variables") or {}
            if _builder_level_targets_parent(variables.get("builder_level"), default_to_parent=True):
                return True
    parent_file_rules = [
        rule for rule in dict_rules
        if rule.get("file")
        and not str(rule["file"]).strip().lower().endswith("anime_overlays.yml")
        and _builder_level_targets_parent((rule.get("template_variables") or {}).get("builder_level"), default_to_parent=True)
    ]
    return bool(parent_file_rules) and any(
        _rule_files_mention(overlays_dir, parent_file_rules, keyword)
        for keyword in (
            "filepath.regex",
            "file.regex",
            "filename.regex",
            "has_dolby_vision",
            "has_hdr",
            "audio_codec",
            "audio_track_title.regex",
        )
    )

def _normalized_stream_language(value):
    return language_base_code(value)


def _extract_plex_stream_language(stream_node) -> Tuple[Optional[str], Optional[str]]:
    """Return (base_code, full_bcp47_tag) from a Plex Stream element, preferring languageTag."""
    tag = (
        normalize_language_tag(stream_node.get("languageTag"))
        or normalize_language_tag(stream_node.get("languageCode"))
        or normalize_language_tag(stream_node.get("language"))
    )
    if tag and "-" not in tag:
        lang_display = normalize_language_tag(stream_node.get("language"))
        if lang_display and lang_display.startswith(f"{tag}-"):
            tag = lang_display
    return language_base_code(tag), tag


def _extract_jellyfin_stream_language(stream_obj) -> Tuple[Optional[str], Optional[str]]:
    """Return (base_code, full_bcp47_tag) from a Jellyfin/Emby stream dict."""
    lang_tag = normalize_language_tag(stream_obj.get("Language"))
    disp_tag = normalize_language_tag(stream_obj.get("DisplayLanguage"))
    if lang_tag and "-" in lang_tag:
        tag = lang_tag
    elif disp_tag and "-" in disp_tag and (not lang_tag or language_base_code(disp_tag) == language_base_code(lang_tag)):
        tag = disp_tag
    else:
        tag = lang_tag or disp_tag
    return language_base_code(tag), tag


def _plex_video_stream_hdr_dv(stream) -> Tuple[bool, bool]:
    """Return (has_hdr, has_dolby_vision) from a Plex video Stream XML element."""
    dovi_raw = str(stream.get("DOVIPresent") or stream.get("doviPresent") or "").strip().lower()
    disp = str(stream.get("displayTitle") or "").lower()
    has_dv = dovi_raw in ("1", "true") or "dovi" in disp or "dolby vision" in disp
    cp = str(stream.get("colorPrimaries") or "").strip().lower()
    ctrc = str(stream.get("colorTrc") or "").strip().lower()
    has_hdr = cp == "bt2020" or ctrc in ("smpte2084", "arib-std-b67") or "hdr" in disp
    return has_hdr, has_dv


def _jellyfin_video_stream_hdr_dv(stream) -> Tuple[bool, bool]:
    """Return (has_hdr, has_dolby_vision) from a Jellyfin/Emby video MediaStream dict."""
    v_range = str(stream.get("VideoRange") or "").strip().lower()
    v_range_type = str(stream.get("VideoRangeType") or "").strip().lower()
    v_dovi_title = str(stream.get("VideoDoViTitle") or "").strip().lower()
    v_disp = str(stream.get("DisplayTitle") or "").strip().lower()
    has_dv = (
        bool(v_dovi_title)
        or "dovi" in v_range_type
        or "dolby vision" in v_range_type
        or "dovi" in v_disp
        or "dolby vision" in v_disp
    )
    has_hdr = (
        "hdr" in v_range
        or "hlg" in v_range
        or "hdr" in v_range_type
        or "hlg" in v_range_type
        or "hdr" in v_disp
        or "hdr" in v_dovi_title
    )
    return has_hdr, has_dv


def _plex_episode_stream_summary(item):
    languages = []
    language_tags = []
    audio_codec = None
    has_hdr = False
    has_dolby_vision = False
    for media in item.findall(".//Media"):
        if media.get("audioCodec"):
            audio_codec = str(media.get("audioCodec")).strip().lower()
    audio_streams = [stream for stream in item.findall(".//Stream") if stream.get("streamType") == "2"]
    primary_audio = next((stream for stream in audio_streams if stream.get("selected") == "1" or stream.get("default") == "1"), audio_streams[0] if audio_streams else None)
    audio_profile = primary_audio.get("profile") if primary_audio is not None else None
    audio_track_title = (primary_audio.get("title") or primary_audio.get("displayTitle")) if primary_audio is not None else None
    if primary_audio is not None and primary_audio.get("codec"):
        audio_codec = str(primary_audio.get("codec")).strip().lower()
    for stream in item.findall(".//Stream"):
        stream_type = stream.get("streamType")
        if stream_type == "2":
            base_lang, full_tag = _extract_plex_stream_language(stream)
            if base_lang and base_lang not in languages:
                languages.append(base_lang)
            if full_tag and full_tag not in language_tags:
                language_tags.append(full_tag)
        elif stream_type == "1":
            st_hdr, st_dv = _plex_video_stream_hdr_dv(stream)
            has_dolby_vision = has_dolby_vision or st_dv
            has_hdr = has_hdr or st_hdr
    part = item.find(".//Part")
    streams = _extract_stream_overlay_metadata(item)
    media = item.find(".//Media")
    return {
        "resolution": _plex_media_resolution(media) if media is not None else None,
        "audio_languages": languages,
        "audio_language_tags": language_tags,
        "audio_codec": audio_codec,
        "audio_profile": audio_profile,
        "audio_track_title": audio_track_title,
        "subtitle_languages": streams.get("subtitle_languages", []),
        "subtitle_language_tags": streams.get("subtitle_language_tags", []),
        "aspect_ratio": streams.get("aspect_ratio"),
        "has_hdr": has_hdr,
        "has_dolby_vision": has_dolby_vision,
        "filepath": part.get("file") if part is not None else None,
    }

def _emby_episode_stream_summary(item):
    languages = []
    language_tags = []
    audio_codec = None
    has_hdr = False
    has_dolby_vision = False
    audio_streams = [stream for stream in item.get("MediaStreams") or [] if stream.get("Type") == "Audio"]
    primary_audio = next((stream for stream in audio_streams if stream.get("IsDefault") is True), audio_streams[0] if audio_streams else {})
    for stream in item.get("MediaStreams") or []:
        stream_type = stream.get("Type")
        if stream_type == "Audio":
            base_lang, full_tag = _extract_jellyfin_stream_language(stream)
            if base_lang and base_lang not in languages:
                languages.append(base_lang)
            if full_tag and full_tag not in language_tags:
                language_tags.append(full_tag)
            if not audio_codec and stream.get("Codec"):
                audio_codec = str(stream["Codec"]).strip().lower()
        elif stream_type == "Video":
            st_hdr, st_dv = _jellyfin_video_stream_hdr_dv(stream)
            has_dolby_vision = has_dolby_vision or st_dv
            has_hdr = has_hdr or st_hdr
    sources = item.get("MediaSources") or []
    filepath = item.get("Path") or next((source.get("Path") for source in sources if source.get("Path")), None)
    streams = _extract_stream_overlay_metadata(item)
    video_stream = next((stream for stream in item.get("MediaStreams") or [] if stream.get("Type") == "Video"), {})
    return {
        "resolution": _plex_media_resolution({"width": video_stream.get("Width"), "height": video_stream.get("Height")}),
        "audio_languages": languages,
        "audio_language_tags": language_tags,
        "audio_codec": str(primary_audio.get("Codec") or audio_codec or "").strip().lower() or None,
        "audio_profile": primary_audio.get("Profile"),
        "audio_track_title": primary_audio.get("Title") or primary_audio.get("DisplayTitle"),
        "subtitle_languages": streams.get("subtitle_languages", []),
        "subtitle_language_tags": streams.get("subtitle_language_tags", []),
        "aspect_ratio": streams.get("aspect_ratio"),
        "has_hdr": has_hdr,
        "has_dolby_vision": has_dolby_vision,
        "filepath": filepath,
    }

async def _get_silo_episodes_cached(silo, library_id=None, episode_cache=None, cache_lock=None):
    """Fetch Silo episode catalog rows once per library_id across a sync/scan run."""
    cache_key = str(library_id) if library_id is not None else "__all__"
    if episode_cache is not None and cache_key in episode_cache:
        return episode_cache[cache_key]
    if episode_cache is not None and cache_lock is not None:
        async with cache_lock:
            if cache_key in episode_cache:
                return episode_cache[cache_key]
            rows = await silo.catalog(library_id=library_id, media_type="episode")
            episode_cache[cache_key] = rows
            return rows
    rows = await silo.catalog(library_id=library_id, media_type="episode")
    if episode_cache is not None:
        episode_cache[cache_key] = rows
    return rows


async def fetch_show_episode_stream_data(
    http_client,
    server_type,
    server_url,
    item_id,
    credentials,
    cache_map,
    language_order=None,
    library_id=None,
    silo_episode_cache=None,
    silo_episode_cache_lock=None,
):
    """Fetch episode stream data once for parent artwork and reuse it during child sync."""
    server_type = str(server_type or "").lower()
    seasons = []
    episodes_by_season = {}
    episode_streams = {}
    all_streams = []
    season_streams = {}

    if server_type == "plex":
        headers = {"X-Plex-Token": credentials.get("token"), "Accept": "application/xml"}
        response = await http_client.get(
            f"{server_url}/library/metadata/{urllib.parse.quote(str(item_id), safe='')}/children",
            headers=headers,
        )
        if response.status_code != 200:
            return None
        root = fromstring(response.content)
        season_nodes = [node for node in root.findall(".//Directory") if node.get("ratingKey") and (node.get("index") or "").isdigit()]
        for season_node in season_nodes:
            season_id = str(season_node.get("ratingKey"))
            season_number = int(season_node.get("index"))
            seasons.append({"id": season_id, "season_number": season_number})
            response = await http_client.get(
                f"{server_url}/library/metadata/{urllib.parse.quote(season_id, safe='')}/children",
                headers=headers,
            )
            if response.status_code != 200:
                return None
            episode_nodes = fromstring(response.content).findall(".//Video")
            episodes_by_season[season_id] = episode_nodes
            season_items = []
            for episode_node in episode_nodes:
                episode_id = str(episode_node.get("ratingKey") or "")
                if not episode_id:
                    continue
                part = episode_node.find(".//Part")
                filepath = part.get("file") if part is not None else None
                server_updated_at = episode_node.get("updatedAt")
                cached = cached_episode_streams(
                    cache_map.get((server_type, episode_id, "titlecard")), server_updated_at, filepath
                )
                if cached and "resolution" in cached:
                    summary = {key: cached.get(key) for key in (
                        "audio_languages", "audio_language_tags", "audio_codec", "subtitle_languages",
                        "subtitle_language_tags", "aspect_ratio", "has_hdr", "has_dolby_vision",
                        "filepath", "audio_profile", "audio_track_title", "resolution",
                    )}
                    summary["streams_verified"] = True
                else:
                    detail_response = await http_client.get(
                        f"{server_url}/library/metadata/{urllib.parse.quote(episode_id, safe='')}",
                        headers=headers,
                    )
                    if detail_response.status_code != 200:
                        return None
                    summary = _plex_episode_stream_summary(fromstring(detail_response.content))
                    summary["streams_verified"] = True
                    summary["version"] = 1
                episode_streams[episode_id] = summary
                season_items.append(summary)
                all_streams.append(summary)
            season_streams[season_number] = aggregate_episode_streams(season_items, language_order)
    elif server_type in ("jellyfin", "emby"):
        jf_key = credentials.get("api_key") or ""
        headers = {
            "X-Emby-Token": jf_key,
            "Authorization": f'MediaBrowser Token="{jf_key}"',
            "Accept": "application/json",
        }
        response = await http_client.get(f"{server_url}/Shows/{item_id}/Seasons?isMissing=false", headers=headers)
        if response.status_code != 200:
            return None
        for season in response.json().get("Items", []):
            season_id = season.get("Id")
            season_index = season.get("IndexNumber")
            if not season_id or season_index is None:
                continue
            try:
                season_number = int(season_index)
            except (TypeError, ValueError):
                continue
            season_id = str(season_id)
            seasons.append({"id": season_id, "season_number": season_number})
            response = await http_client.get(
                f"{server_url}/Shows/{item_id}/Episodes?SeasonId={urllib.parse.quote(season_id, safe='')}&isMissing=false&Fields=MediaStreams,MediaSources,OfficialRating,RunTimeTicks,Status,ProviderIds,Path",
                headers=headers,
            )
            if response.status_code != 200:
                return None
            episode_items = [
                ep for ep in response.json().get("Items", [])
                if ep.get("LocationType") != "Virtual" and ep.get("IsVirtualItem") is not True
            ]
            episodes_by_season[season_id] = episode_items
            season_items = []
            for episode in episode_items:
                episode_id = str(episode.get("Id") or "")
                if not episode_id:
                    continue
                summary = _emby_episode_stream_summary(episode)
                summary["streams_verified"] = True
                summary["version"] = 1
                episode_streams[episode_id] = summary
                season_items.append(summary)
                all_streams.append(summary)
            season_streams[season_number] = aggregate_episode_streams(season_items, language_order)
    elif server_type == "silo":
        silo = SiloClient(http_client, server_url, credentials["api_key"], credentials.get("profile_id"))
        all_episodes = await _get_silo_episodes_cached(
            silo,
            library_id=library_id,
            episode_cache=silo_episode_cache,
            cache_lock=silo_episode_cache_lock,
        )
        rows = [row for row in all_episodes if str(row.get("series_id")) == str(item_id)]
        for season in await silo.seasons(item_id):
            season_id = str(season["content_id"])
            season_number = int(season["season_number"])
            seasons.append({"id": season_id, "season_number": season_number})
            episode_rows = [row for row in rows if row.get("season_number") == season_number]
            episodes_by_season[season_id] = episode_rows
            summaries = []
            for row in episode_rows:
                summary = await silo.stream_metadata(row)
                episode_streams[str(row["content_id"])] = summary
                summaries.append(summary)
                all_streams.append(summary)
            season_streams[season_number] = aggregate_episode_streams(summaries, language_order)
    else:
        return None

    return {
        "seasons": seasons,
        "episodes_by_season": episodes_by_season,
        "episode_streams": episode_streams,
        "aggregate": aggregate_episode_streams(all_streams, language_order),
        "season_aggregates": season_streams,
    }

def titlecard_attr_snapshot(episode, snapshot):
    try:
        values = json.loads(snapshot or "{}")
    except (TypeError, ValueError):
        values = {}
    if not isinstance(values, dict):
        values = {}
    if episode.get("streams_verified"):
        values["_episode_streams"] = {
            key: episode.get(key) for key in (
                "audio_languages", "audio_language_tags", "audio_codec", "subtitle_languages",
                "subtitle_language_tags", "aspect_ratio", "has_hdr", "has_dolby_vision",
                "filepath", "audio_profile", "audio_track_title", "resolution"
            )
        }
        values["_episode_streams"]["version"] = 1
    else:
        values.pop("_episode_streams", None)
    return json.dumps(values, sort_keys=True)

def compute_layers_recipe_hash(layers: List[Dict[str, Any]]) -> str:
    """Compute the content-based font recipe shared with legacy cache migration."""
    return _compute_layers_recipe_hash(layers)


def _rating_scores(ratings: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    return {key: value for key, value in (ratings or {}).items() if not key.startswith("_") and value is not None}


def _merge_season_rating_scores(show_ratings, season_ratings):
    merged = dict(show_ratings or {})
    for source in ("simkl", "mal"):
        value = (season_ratings or {}).get(source)
        if isinstance(value, (int, float)) and 0 < value <= 10:
            merged[source] = value
    return merged


def _audience_rating_from_scores(ratings: Optional[Dict[str, Any]]) -> Optional[float]:
    """Plex-style 0-10 audience score from resolved ratings when the server attribute is absent."""
    scores = _rating_scores(ratings)
    for key, divisor in (("imdb", 1.0), ("tmdb", 1.0), ("rt_audience", 10.0)):
        try:
            value = float(scores[key]) / divisor
        except (KeyError, TypeError, ValueError):
            continue
        if 0 < value <= 10:
            return round(value, 1)
    return None


def _animetafill_targets_library(library_name: str, config: Dict[str, Any]) -> bool:
    if not config.get("enabled"):
        return False
    target_libraries = config.get("target_libraries")
    if target_libraries is None:
        target_libraries = config.get("plex_libraries", [])
    library_key = str(library_name or "").strip().casefold()
    return bool(library_key and isinstance(target_libraries, list) and any(
        str(target or "").strip().casefold() == library_key for target in target_libraries
    ))


def build_attr_snapshot(item: Dict[str, Any]) -> str:
    """
    Serialize hash-relevant attributes that are not stored in dedicated cache columns
    (HDR, Dolby Vision, content rating, network). Persisting them lets the fast incremental
    path rebuild the exact same metadata hash as the full Plex detail path.
    """
    return json.dumps({
        "has_hdr": True if item.get("has_hdr") else None,
        "has_dolby_vision": True if item.get("has_dolby_vision") else None,
        "content_rating": item.get("content_rating") or None,
        "network": item.get("network") or None,
        "networks": item.get("networks") or [],
        "studio": item.get("studio") or None,
        "audio_track_title": item.get("audio_track_title") or None,
        "subtitle_languages": item.get("subtitle_languages") or [],
        "audio_language_tags": item.get("audio_language_tags") or [],
        "subtitle_language_tags": item.get("subtitle_language_tags") or [],
        "aspect_ratio": item.get("aspect_ratio"),
        "season_resolutions": item.get("season_resolutions"),
        "leaf_count": item.get("leaf_count"),
        "last_episode_air_date": item.get("last_episode_air_date") or None,
        "added_at": item.get("added_at") or None,
    }, sort_keys=True)


def _extract_stream_overlay_metadata(item):
    subtitles = []
    subtitle_tags = []
    aspect = None
    width = height = 0
    audio_profile = None
    audio_track_title = None
    if isinstance(item, dict):
        streams = list(item.get("MediaStreams") or [])
        if not streams:
            for source in item.get("MediaSources") or []:
                streams.extend(source.get("MediaStreams") or [])
            audio_streams = [stream for stream in streams if stream.get("Type") == "Audio"]
            primary_audio = next((stream for stream in audio_streams if stream.get("IsDefault") is True), audio_streams[0] if audio_streams else {})
            audio_profile = primary_audio.get("Profile")
            audio_track_title = primary_audio.get("Title") or primary_audio.get("DisplayTitle")
        for stream in streams:
            if stream.get("Type") == "Subtitle":
                base_lang, full_tag = _extract_jellyfin_stream_language(stream)
                if base_lang and base_lang not in subtitles:
                    subtitles.append(base_lang)
                if full_tag and full_tag not in subtitle_tags:
                    subtitle_tags.append(full_tag)
            elif stream.get("Type") == "Video" and aspect is None:
                aspect = stream.get("AspectRatio")
                width, height = stream.get("Width") or 0, stream.get("Height") or 0
    else:
        audio_streams = [stream for stream in item.findall(".//Stream") if stream.get("streamType") == "2"]
        primary_audio = next((stream for stream in audio_streams if stream.get("selected") == "1" or stream.get("default") == "1"), audio_streams[0] if audio_streams else None)
        if primary_audio is not None:
            audio_profile = primary_audio.get("profile")
            audio_track_title = primary_audio.get("title") or primary_audio.get("displayTitle")
        media = item.find(".//Media")
        if media is not None:
            aspect = media.get("aspectRatio")
            width, height = media.get("width") or 0, media.get("height") or 0
        for stream in item.findall(".//Stream"):
            if stream.get("streamType") == "3":
                base_lang, full_tag = _extract_plex_stream_language(stream)
                if base_lang and base_lang not in subtitles:
                    subtitles.append(base_lang)
                if full_tag and full_tag not in subtitle_tags:
                    subtitle_tags.append(full_tag)
    try:
        if aspect:
            components = str(aspect).replace("/", ":").split(":")
            ratio = float(components[0]) / float(components[1]) if len(components) == 2 else float(aspect)
        else:
            ratio = float(width) / float(height)
        if not 0 < ratio < 10:
            ratio = None
    except (ValueError, TypeError, ZeroDivisionError):
        ratio = None
    return {
        "subtitle_languages": subtitles,
        "subtitle_language_tags": subtitle_tags,
        "aspect_ratio": ratio,
        "audio_profile": audio_profile,
        "audio_track_title": audio_track_title,
    }

# ==============================================================================
# DYNAMIC OVERLAY SYNC ENGINE:
# Renders in-memory dynamic badges and overlays onto media assets for Plex/Jellyfin/Emby.
# Original artwork remains untouched; overlaid artwork is synced non-destructively.
# ==============================================================================

logger = logging.getLogger("overlay_sync_service")


# ==============================================================================
# LANGUAGE, FLAG & RATING MAPPINGS
# ==============================================================================

LANGUAGE_MAP = {
    # 3-letter ISO-639-2 codes to 2-letter
    "deu": "de", "ger": "de",
    "eng": "en",
    "jpn": "ja",
    "zho": "zh", "chi": "zh",
    "kor": "ko",
    "fra": "fr", "fre": "fr",
    "spa": "es",
    "ita": "it",
    "rus": "ru",
    "por": "pt",
    "pol": "pl",
    "nld": "nl", "dut": "nl",
    "dan": "da",
    "swe": "sv",
    "nor": "no",
    "fin": "fi",
    "ukr": "uk",
    "tur": "tr",
    "ara": "ar",
    "hin": "hi",
    "ell": "el", "gre": "el",
    "ces": "cs", "cze": "cs",
    "hun": "hu",
    "ron": "ro", "rum": "ro",
    "vie": "vi",
    "tha": "th",
    "ind": "id",
    "heb": "he",
    "cat": "ca",
    "val": "ca-valencia",
    "eus": "eu", "baq": "eu",
    "glg": "gl",
    # Common full language names
    "german": "de", "deutsch": "de",
    "english": "en",
    "japanese": "ja",
    "chinese": "zh",
    "korean": "ko",
    "french": "fr", "français": "fr",
    "spanish": "es", "español": "es",
    "catalan": "ca", "català": "ca", "catala": "ca",
    "valencian": "ca-valencia", "valencià": "ca-valencia",
    "basque": "eu", "euskara": "eu", "euskera": "eu",
    "galician": "gl", "galego": "gl",
    "italian": "it", "italiano": "it",
    "russian": "ru",
    "portuguese": "pt",
    "polish": "pl",
    "dutch": "nl",
    "danish": "da",
    "swedish": "sv",
    "norwegian": "no",
    "finnish": "fi",
    "ukrainian": "uk",
    "turkish": "tr",
    "arabic": "ar",
    "hindi": "hi",
    "greek": "el",
    "czech": "cs",
    "hungarian": "hu",
    "romanian": "ro",
    "vietnamese": "vi",
    "thai": "th",
    "indonesian": "id",
    "hebrew": "he",
}

LANGUAGE_TO_FLAG_MAP = {
    "de": "de.png",
    "en": "us.png",
    "ja": "jp.png",
    "zh": "cn.png",
    "ko": "kr.png",
    "fr": "fr.png",
    "es": "es.png",
    "it": "it.png",
    "ru": "ru.png",
    "pt": "pt.png",
    "pl": "pl.png",
    "nl": "nl.png",
    "da": "dk.png",
    "sv": "se.png",
    "no": "no.png",
    "fi": "fi.png",
    "uk": "ua.png",
    "tr": "tr.png",
    "ar": "sa.png",
    "hi": "in.png",
    "el": "gr.png",
    "cs": "cz.png",
    "hu": "hu.png",
    "ro": "ro.png",
    "vi": "vn.png",
    "th": "th.png",
    "id": "id.png",
    "he": "il.png",
}

COMMONSENSE_RATING_MAP = {
    "0": "0+",
    "0+": "0+",
    "FSK-0": "0+",
    "FSK 0": "0+",
    "FSK0": "0+",
    "DE/0": "0+",
    "G": "1+",
    "TV-G": "1+",
    "TV-Y": "1+",
    "TV-Y7": "7+",
    "PG": "6+",
    "TV-PG": "7+",
    "6": "6+",
    "FSK-6": "6+",
    "FSK 6": "6+",
    "12": "12+",
    "12A": "12+",
    "FSK-12": "12+",
    "FSK 12": "12+",
    "PG-13": "13+",
    "TV-14": "14+",
    "14": "14+",
    "15": "15+",
    "16": "16+",
    "FSK-16": "16+",
    "FSK 16": "16+",
    "R": "17+",
    "NC-17": "17+",
    "TV-MA": "17+",
    "18": "18+",
    "FSK-18": "18+",
    "FSK 18": "18+",
    "M": "15+",
    "MA15+": "15+",
}


def normalize_commonsense_rating(raw_rating: Optional[str]) -> Optional[str]:
    """Map Plex / TMDb / IMDb contentRating into Common Sense age badge string."""
    if not raw_rating:
        return None
    cleaned = str(raw_rating).strip()
    if not cleaned or cleaned.lower() in ("none", "off", "false", "unknown", "null"):
        return None
    # Strip prefix like "gb/", "us/", "de/", etc.
    if "/" in cleaned:
        cleaned = cleaned.split("/")[-1].strip()
    cleaned_upper = cleaned.upper()
    if cleaned_upper in COMMONSENSE_RATING_MAP:
        return COMMONSENSE_RATING_MAP[cleaned_upper]
    # Check digits directly (e.g. "0", "15", "16", "18", "6", "12")
    digits = "".join(ch for ch in cleaned if ch.isdigit())
    if digits:
        return f"{digits}+"
    return None


def resolve_library_rules(
    library_name: str,
    media_type: str,
    library_rules_map: Dict[str, Any]
) -> Tuple[str, List[Dict[str, Any]]]:
    """
    Resolve active overlay rules from config.yml for a given media server library.
    Handles matching Plex/Jellyfin/Emby library names (e.g. PosterizarrTestMovies)
    against rules configured for 'Movies', 'TV Shows', '4K Movies', etc.
    """
    if not library_rules_map:
        return "none", []

    clean_lib = library_name.strip().lower()

    # 1. Exact match
    if clean_lib in library_rules_map:
        return clean_lib, library_rules_map[clean_lib]

    # 2. Check canonical category match based on media type & library name hints
    is_4k = "4k" in clean_lib or "uhd" in clean_lib or "2160" in clean_lib
    is_kids = "kid" in clean_lib or "children" in clean_lib or "family" in clean_lib
    is_anime = "anime" in clean_lib or "manga" in clean_lib

    if media_type == "movie" or "movie" in clean_lib or "film" in clean_lib:
        if is_4k and "4k movies" in library_rules_map:
            return "4k movies", library_rules_map["4k movies"]
        if is_kids and "kids movies" in library_rules_map:
            return "kids movies", library_rules_map["kids movies"]
        if is_anime and "anime" in library_rules_map:
            return "anime", library_rules_map["anime"]
        if not is_kids and not is_anime and not is_4k and "movies" in library_rules_map:
            return "movies", library_rules_map["movies"]

    if media_type == "show" or "show" in clean_lib or "series" in clean_lib or "tv" in clean_lib:
        if is_4k and "4k tv shows" in library_rules_map:
            return "4k tv shows", library_rules_map["4k tv shows"]
        if is_anime and "anime" in library_rules_map:
            return "anime", library_rules_map["anime"]
        if not is_anime and not is_4k and "tv shows" in library_rules_map:
            return "tv shows", library_rules_map["tv shows"]

    # 3. Substring matching (only if match key is specific enough)
    for k, v in library_rules_map.items():
        if k and (k == clean_lib or (len(k) >= 3 and (k in clean_lib or clean_lib in k))):
            return k, v

    # Fallback to default only if explicitly configured
    if "default" in library_rules_map:
        return "default", library_rules_map["default"]

    return "none", []


# ==============================================================================
# SECURITY UTILITIES
# ==============================================================================

def is_safe_url(url: str, allow_private: bool = True, allow_loopback: bool = True) -> bool:
    """Validate that URL is using http/https and blocks metadata/multicast."""
    if not url:
        return False
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ["http", "https"]:
            return False
        hostname = parsed.hostname
        if not hostname:
            return False
        if hostname.lower() in ["localhost", "127.0.0.1", "::1"]:
            return allow_loopback
        try:
            ip_addr = socket.gethostbyname(hostname)
            ip = ipaddress.ip_address(ip_addr)
            if ip.is_link_local or ip.is_multicast:
                return False
            if not allow_private and ip.is_private:
                return False
            return True
        except Exception:
            return False
    except Exception:
        return False


# ==============================================================================
# CONFIG & CREDENTIAL HELPERS
# ==============================================================================

def has_asset_files(dir_path: Path) -> bool:
    """Check if a directory contains image assets (posters, backgrounds) either directly or in subfolders."""
    if not dir_path or not dir_path.is_dir():
        return False
    try:
        for p in dir_path.iterdir():
            if p.is_file() and p.suffix.lower() in ('.jpg', '.png', '.webp', '.jpeg'):
                return True
            if p.is_dir():
                try:
                    for sub in p.iterdir():
                        if sub.is_file() and sub.suffix.lower() in ('.jpg', '.png', '.webp', '.jpeg'):
                            return True
                        if sub.is_dir():
                            for sub2 in sub.iterdir():
                                if sub2.is_file() and sub2.suffix.lower() in ('.jpg', '.png', '.webp', '.jpeg'):
                                    return True
                except (PermissionError, OSError):
                    pass
    except (PermissionError, OSError):
        pass
    return False


def resolve_configured_asset_path(raw_path: Optional[Union[str, Path]]) -> Path:
    """
    Intelligently resolve the configured AssetPath across platforms.
    On Windows host environments, configs often contain Linux/Docker style paths like '/assets',
    which Python resolves to 'C:\\assets'. If C:\\assets is empty or nonexistent while the actual
    assets reside on another drive (e.g. 'P:\\assets'), this automatically detects and resolves to
    the correct host directory with asset files.
    """
    if not raw_path:
        default_dir = Path(__file__).resolve().parent.parent.parent / "assets"
        return default_dir

    p = Path(raw_path)
    if p.exists() and has_asset_files(p):
        return p

    if os.name == "nt":
        raw_str = str(raw_path).replace("\\", "/").strip()
        parts = [part for part in raw_str.split("/") if part and not part.endswith(":")]
        rel_subpath = "/".join(parts) if parts else "assets"

        candidate_drives = ["P", "D", "E", "F", "G", "C", "M", "V"]
        for drive in candidate_drives:
            cand = Path(f"{drive}:/{rel_subpath}")
            if cand.exists() and has_asset_files(cand):
                return cand

        for drive in candidate_drives:
            cand = Path(f"{drive}:/{rel_subpath}")
            if cand.exists() and cand.is_dir():
                return cand

    return p


def get_server_credentials(config_path: Path) -> Dict[str, Any]:
    """Extract credentials and enabled statuses for Plex, Jellyfin, and Emby."""
    info = {
        "plex": {"enabled": False, "url": None, "token": None, "excluded_libs": []},
        "jellyfin": {"enabled": False, "url": None, "api_key": None, "excluded_libs": []},
        "emby": {"enabled": False, "url": None, "api_key": None, "excluded_libs": []},
        "silo": {"enabled": False, "url": None, "api_key": None, "excluded_libs": []},
        "asset_path": None,
    }
    if not config_path.exists():
        return info

    try:
        with open(config_path, "r", encoding="utf-8") as f:
            cfg = json.load(f)

        # Asset path
        ap = cfg.get("AssetPath") or cfg.get("PrerequisitePart", {}).get("AssetPath")
        if ap:
            info["asset_path"] = resolve_configured_asset_path(ap)

        # Plex
        p_url = cfg.get("PlexUrl") or cfg.get("PlexPart", {}).get("PlexUrl")
        p_tok = cfg.get("PlexToken") or cfg.get("PlexPart", {}).get("PlexToken") or cfg.get("ApiPart", {}).get("PlexToken")
        p_use = cfg.get("UsePlex") or cfg.get("PlexPart", {}).get("UsePlex")
        p_ex = cfg.get("PlexLibstoExclude") or cfg.get("PlexPart", {}).get("LibstoExclude", [])
        if p_url and is_safe_url(p_url):
            info["plex"] = {
                "enabled": str(p_use).lower() in ["true", "1", "yes"],
                "url": p_url.rstrip('/'),
                "token": p_tok,
                "excluded_libs": p_ex or []
            }

        # Jellyfin
        jf_url = cfg.get("JellyfinUrl") or cfg.get("JellyfinPart", {}).get("JellyfinUrl")
        jf_key = (
            cfg.get("JellyfinAPIKey")
            or cfg.get("JellyfinApiKey")
            or cfg.get("JellyfinPart", {}).get("JellyfinToken")
            or cfg.get("JellyfinPart", {}).get("JellyfinAPIKey")
            or cfg.get("ApiPart", {}).get("JellyfinAPIKey")
            or cfg.get("ApiPart", {}).get("JellyfinApiKey")
        )
        jf_use = cfg.get("UseJellyfin") or cfg.get("JellyfinPart", {}).get("UseJellyfin")
        jf_ex = cfg.get("JellyfinLibstoExclude") or cfg.get("JellyfinPart", {}).get("LibstoExclude", [])
        thumb_assets_raw = (
            cfg.get("ThumbAssets")
            if "ThumbAssets" in cfg
            else cfg.get("PrerequisitePart", {}).get("ThumbAssets", cfg.get("AssetPart", {}).get("ThumbAssets", False))
        )
        thumb_assets_enabled = str(thumb_assets_raw).lower() in ["true", "1", "yes"]

        # Jellyfin
        jf_replace_raw = cfg.get("JellyfinReplaceThumbwithBackdrop") if "JellyfinReplaceThumbwithBackdrop" in cfg else cfg.get("JellyfinPart", {}).get("ReplaceThumbwithBackdrop", False)
        jf_replace_excl_raw = cfg.get("JellyfinReplaceThumbwithBackdropExclusively") if "JellyfinReplaceThumbwithBackdropExclusively" in cfg else cfg.get("JellyfinPart", {}).get("ReplaceThumbwithBackdropExclusively", False)
        if jf_url and is_safe_url(jf_url):
            info["jellyfin"] = {
                "enabled": str(jf_use).lower() in ["true", "1", "yes"],
                "url": jf_url.rstrip('/'),
                "api_key": jf_key,
                "excluded_libs": jf_ex or [],
                "replace_thumb_with_backdrop": str(jf_replace_raw).lower() in ["true", "1", "yes"],
                "replace_thumb_with_backdrop_exclusively": str(jf_replace_excl_raw).lower() in ["true", "1", "yes"],
                "thumb_assets": thumb_assets_enabled,
            }

        # Emby
        em_url = cfg.get("EmbyUrl") or cfg.get("EmbyPart", {}).get("EmbyUrl")
        em_key = (
            cfg.get("EmbyAPIKey")
            or cfg.get("EmbyApiKey")
            or cfg.get("EmbyPart", {}).get("EmbyToken")
            or cfg.get("EmbyPart", {}).get("EmbyAPIKey")
            or cfg.get("ApiPart", {}).get("EmbyAPIKey")
            or cfg.get("ApiPart", {}).get("EmbyApiKey")
        )
        em_use = cfg.get("UseEmby") or cfg.get("EmbyPart", {}).get("UseEmby")
        em_ex = cfg.get("EmbyLibstoExclude") or cfg.get("EmbyPart", {}).get("LibstoExclude", [])
        em_replace_raw = cfg.get("EmbyReplaceThumbwithBackdrop") if "EmbyReplaceThumbwithBackdrop" in cfg else cfg.get("EmbyPart", {}).get("ReplaceThumbwithBackdrop", False)
        em_replace_excl_raw = cfg.get("EmbyReplaceThumbwithBackdropExclusively") if "EmbyReplaceThumbwithBackdropExclusively" in cfg else cfg.get("EmbyPart", {}).get("ReplaceThumbwithBackdropExclusively", False)
        if em_url and is_safe_url(em_url):
            info["emby"] = {
                "enabled": str(em_use).lower() in ["true", "1", "yes"],
                "url": em_url.rstrip('/'),
                "api_key": em_key,
                "excluded_libs": em_ex or [],
                "replace_thumb_with_backdrop": str(em_replace_raw).lower() in ["true", "1", "yes"],
                "replace_thumb_with_backdrop_exclusively": str(em_replace_excl_raw).lower() in ["true", "1", "yes"],
                "thumb_assets": thumb_assets_enabled,
            }
        silo = get_silo_credentials(cfg)
        if silo["url"] and is_safe_url(silo["url"]):
            info["silo"] = {**silo, "url": silo["url"].rstrip("/"), "excluded_libs": silo["excluded"] or []}
        # TMDb Token
        tmdb_tok = cfg.get("tmdbtoken") or cfg.get("ApiPart", {}).get("tmdbtoken")
        info["tmdb_token"] = tmdb_tok
        if "plex" in info and isinstance(info["plex"], dict):
            info["plex"]["tmdb_token"] = tmdb_tok
        if "jellyfin" in info and isinstance(info["jellyfin"], dict):
            info["jellyfin"]["tmdb_token"] = tmdb_tok
        if "emby" in info and isinstance(info["emby"], dict):
            info["emby"]["tmdb_token"] = tmdb_tok
        info["silo"]["tmdb_token"] = tmdb_tok
    except Exception as e:
        logger.error(f"[OverlaySync] Failed parsing credentials: {e}")

    return info


_TMDB_SHOW_CACHE_TTL_SECONDS = 600
_TMDB_SHOW_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_TMDB_MOVIE_CR_CACHE: Dict[str, Optional[str]] = {}


def invalidate_tmdb_show_cache(tmdb_id: Optional[str]) -> None:
    clean_id = str(tmdb_id).strip() if tmdb_id else ""
    if clean_id:
        _TMDB_SHOW_CACHE.pop(clean_id, None)


async def resolve_tmdb_show_info(
    tmdb_id: Optional[str],
    tmdb_token: Optional[str],
    http_client: httpx.AsyncClient,
    server_type: Optional[str] = None,
    item_id: Optional[str] = None,
    title: str = "",
    year: Optional[int] = None,
    force_refresh: bool = False,
) -> Dict[str, Any]:
    """
    Fetches show status, networks, and age/content rating from persistent cache or TMDb API.
    Maps status to lowercase canonical values: 'ended', 'returning', 'canceled', 'airing'.
    Results are cached in SQLite media_ratings_cache with tiered TTL so changes are picked up on schedule.
    """
    clean_id = str(tmdb_id).strip() if tmdb_id else ""

    if not force_refresh:
        # 1. Check persistent SQLite ratings/status cache first
        try:
            from ratings_service import ratings_cache
            if server_type and item_id:
                cached_status = ratings_cache.get_show_status(server_type, str(item_id), clean_id or None)
                if cached_status and cached_status.get("status") and (
                    not clean_id or cached_status.get("last_episode_air_date") is not None
                ):
                    return cached_status
        except Exception as cache_read_err:
            logger.debug(f"[OverlaySync] Persistent show cache read error: {cache_read_err}")

        # 2. Check short-lived in-memory session cache
        if clean_id and clean_id in _TMDB_SHOW_CACHE:
            expires_at_mono, cached_info = _TMDB_SHOW_CACHE[clean_id]
            if time.monotonic() < expires_at_mono:
                return cached_info
            _TMDB_SHOW_CACHE.pop(clean_id, None)

    if not clean_id:
        return {}

    # Try user token, fallback to Kometa public key
    token_to_use = tmdb_token or "9999d4f11f041b789816ccd53798b525"
    headers = {}
    params = {"append_to_response": "content_ratings"}
    if len(str(token_to_use)) > 40:
        headers["Authorization"] = f"Bearer {token_to_use}"
    else:
        params["api_key"] = token_to_use

    try:
        url = f"https://api.themoviedb.org/3/tv/{clean_id}"
        resp = await http_client.get(url, headers=headers, params=params, timeout=10.0)
        if resp.status_code == 200:
            data = resp.json()
            raw_st = str(data.get("status") or "").strip().lower()
            status_map = {
                "ended": "ended",
                "concluded": "ended",
                "returning series": "returning",
                "returning": "returning",
                "continuing": "returning",
                "canceled": "canceled",
                "cancelled": "canceled",
                "in production": "in production",
                "planned": "planned",
                "pilot": "pilot",
            }
            norm_st = status_map.get(raw_st, raw_st)
            nets = [n.get("name") for n in data.get("networks", []) if n.get("name")]
            last_ep = data.get("last_episode_to_air")
            last_ep_air_date = str(last_ep.get("air_date") or "").strip() if isinstance(last_ep, dict) else ""

            # Extract content rating
            content_rating = None
            cr_list = data.get("content_ratings", {}).get("results", [])
            for pref in ["DE", "US", "GB"]:
                for r_item in cr_list:
                    if r_item.get("iso_3166_1") == pref and r_item.get("rating"):
                        content_rating = r_item.get("rating")
                        break
                if content_rating:
                    break
            if not content_rating and cr_list:
                for r_item in cr_list:
                    if r_item.get("rating"):
                        content_rating = r_item.get("rating")
                        break

            info = {
                "status": norm_st,
                "networks": nets,
                "network": nets[0] if nets else None,
                "content_rating": content_rating,
                "last_episode_air_date": last_ep_air_date,
            }
            _TMDB_SHOW_CACHE[clean_id] = (time.monotonic() + _TMDB_SHOW_CACHE_TTL_SECONDS, info)

            # Save to persistent SQLite ratings & status cache
            try:
                from ratings_service import ratings_cache
                if server_type and item_id:
                    ratings_cache.save_show_status(
                        server_type=server_type,
                        item_id=str(item_id),
                        title=title,
                        year=year,
                        tmdb_id=clean_id,
                        status=norm_st,
                        network=info["network"],
                        content_rating=content_rating,
                        source="tmdb",
                        last_episode_air_date=last_ep_air_date,
                    )
            except Exception as cache_save_err:
                logger.debug(f"[OverlaySync] Persistent show cache save error: {cache_save_err}")

            return info
    except Exception as e:
        logger.debug(f"[OverlaySync] TMDb lookup error for TV show {clean_id}: {e}")
    return {}



async def resolve_streaming_providers(tmdb_id, media_type, tmdb_token, http_client):
    if not tmdb_id or not str(tmdb_id).isdigit():
        raise RuntimeError("Streaming availability requires a TMDb ID; artwork left untouched")
    endpoint_type = "tv" if media_type in ("show", "series", "season", "episode") else "movie"
    cached = ratings_cache.get_watch_providers(endpoint_type, str(tmdb_id))
    if cached is not None:
        return cached
    if not tmdb_token:
        raise RuntimeError("Streaming availability requires a configured TMDb API key or token; artwork left untouched")
    token = tmdb_token
    headers = {"Authorization": f"Bearer {token}"} if len(str(token)) > 40 else {}
    params = {} if headers else {"api_key": token}
    try:
        response = await http_client.get(
            f"https://api.themoviedb.org/3/{endpoint_type}/{tmdb_id}/watch/providers",
            headers=headers, params=params, timeout=10.0
        )
        if response.status_code == 404:
            logger.info("[OverlaySync] TMDb watch/providers returned 404 for %s %s; treating as no streaming providers", endpoint_type, tmdb_id)
            ratings_cache.save_watch_providers(endpoint_type, str(tmdb_id), {})
            return {}
        response.raise_for_status()
        results = response.json().get("results")
        if not isinstance(results, dict):
            raise ValueError("Missing provider results")
        ratings_cache.save_watch_providers(endpoint_type, str(tmdb_id), results)
        return results
    except (httpx.HTTPError, ValueError):
        stale = ratings_cache.get_watch_providers(endpoint_type, str(tmdb_id), allow_stale=True)
        if stale is not None:
            logger.warning("[OverlaySync] Using expired streaming availability for %s %s after lookup failure", endpoint_type, tmdb_id)
            return stale
        raise RuntimeError("Streaming availability lookup failed; artwork left untouched") from None


STREAMING_PROVIDER_BADGES = [
    ("netflix", "Netflix", {8, 175, 1796}),
    ("amazon", "Prime Video", {9, 119, 2100}),
    ("disney", "Disney", {337, 508}),
    ("hbomax", "HBO-Max", {1899, 384}),
    ("crunchyroll", "Crunchyroll", {283}),
    ("movistar", "Movistar Plus+", {149, 339, 2241}),
    ("atresplayer", "Atres Player", {62, 2162}),
    ("youtube", "YouTube", {188, 235}),
    ("hulu", "Hulu", {15}),
    ("paramount", "Paramount+", {531, 1770}),
    ("amc", "AMC+", {528, 1854}),
    ("appletv", "AppleTV", {350}),
    ("peacock", "Peacock", {386, 387}),
    ("discovery", "discovery+", {524, 584}),
    ("crave", "Crave", {230}),
    ("now", "NOW", {39}),
    ("channel4", "Channel 4", {103}),
    ("itvx", "ITVX", {41, 2300}),
    ("bet", "BET+", {1759}),
    ("hayu", "hayu", {223}),
    ("tubi", "tubi", {73}),
    ("filmin", "Filmin", {63}),
]


def build_streaming_layers(item_metadata, variables, overlays_dir):
    region = str(variables.get("region") or "US").strip().upper()
    if not re.fullmatch(r"[A-Z]{2}", region):
        raise ValueError("Streaming region must be a two-letter country code")
    availability_types = variables.get("availability_types", ["flatrate"])
    if availability_types is None:
        availability_types = ["flatrate"]
    if isinstance(availability_types, str):
        availability_types = [value.strip() for value in availability_types.split(",")]
    regional = (item_metadata.get("streaming_providers") or {}).get(region) or {}
    provider_ids = {
        provider.get("provider_id") for availability in availability_types
        if availability in ("flatrate", "free", "ads", "rent", "buy")
        for provider in regional.get(availability, []) if isinstance(provider, dict)
    }
    style = "white" if variables.get("style") == "white" else "color"
    horizontal = variables.get("horizontal_align") or variables.get("horizontal_position") or "left"
    vertical = variables.get("vertical_align") or variables.get("vertical_position") or "bottom"
    limit = max(0, int(variables.get("overlay_limit", 3)))
    spacing = max(0, int(variables.get("spacing", 115)))
    layers = []
    for key, image_name, identifiers in STREAMING_PROVIDER_BADGES:
        if not provider_ids.intersection(identifiers) or variables.get(f"use_{key}") is False:
            continue
        if len(layers) >= limit:
            break
        index = len(layers)
        selected_asset = variables.get(f"file_{key}")
        image_path = overlays_dir / "assets" / "streaming" / style / f"{image_name}.png"
        if selected_asset:
            asset_path = Path(str(selected_asset))
            image_path = asset_path if asset_path.is_absolute() else overlays_dir / "assets" / asset_path
        layers.append({
            "name": f"streaming_{key}", "type": "image",
            "image_path": str(image_path),
            "horizontal_align": horizontal, "vertical_align": vertical,
            "horizontal_offset": int(variables.get("horizontal_offset", 30)) + (index * spacing if variables.get("orientation") == "horizontal" else 0),
            "vertical_offset": int(variables.get("vertical_offset", 250)) + (index * spacing if variables.get("orientation") != "horizontal" else 0),
            "scale_height": int(variables.get("scale_height", 75)),
            "back_color": variables.get("back_color", "#00000099"),
            "back_radius": int(variables.get("back_radius", 8)),
        })
    return layers


async def resolve_tmdb_movie_content_rating(
    tmdb_id: str,
    tmdb_token: Optional[str],
    http_client: httpx.AsyncClient
) -> Optional[str]:
    """Fetches movie certification / age rating from TMDb API release_dates."""
    if not tmdb_id:
        return None
    clean_id = str(tmdb_id).strip()
    if clean_id in _TMDB_MOVIE_CR_CACHE:
        return _TMDB_MOVIE_CR_CACHE[clean_id]

    token_to_use = tmdb_token or "9999d4f11f041b789816ccd53798b525"
    headers = {}
    params = {}
    if len(str(token_to_use)) > 40:
        headers["Authorization"] = f"Bearer {token_to_use}"
    else:
        params["api_key"] = token_to_use

    try:
        url = f"https://api.themoviedb.org/3/movie/{clean_id}/release_dates"
        resp = await http_client.get(url, headers=headers, params=params, timeout=10.0)
        if resp.status_code == 200:
            results = resp.json().get("results", [])
            found_cert = None
            for pref in ["DE", "US", "GB"]:
                for r in results:
                    if r.get("iso_3166_1") == pref:
                        for rd in r.get("release_dates", []):
                            cert = str(rd.get("certification") or "").strip()
                            if cert:
                                found_cert = cert
                                break
                    if found_cert:
                        break
                if found_cert:
                    break
            if not found_cert and results:
                for r in results:
                    for rd in r.get("release_dates", []):
                        cert = str(rd.get("certification") or "").strip()
                        if cert:
                            found_cert = cert
                            break
                    if found_cert:
                        break
            _TMDB_MOVIE_CR_CACHE[clean_id] = found_cert
            return found_cert
    except Exception as e:
        logger.debug(f"[OverlaySync] TMDb release_dates lookup error for movie {clean_id}: {e}")
    return None


# ==============================================================================
# ASSET DISCOVERY & MATCHING HELPERS
# ==============================================================================

def compute_file_fingerprint(file_path: Path) -> Tuple[float, int, str]:
    """Compute (mtime, size, md5_hash) for change detection."""
    stat = file_path.stat()
    mtime = stat.st_mtime
    size = stat.st_size
    fast_str = f"{mtime}_{size}_{file_path.name}"
    md5_hash = hashlib.md5(fast_str.encode()).hexdigest()
    return mtime, size, md5_hash


_DIR_SUBDIRS_CACHE: Dict[str, Tuple[float, List[Path]]] = {}
_DIR_CACHE_TTL_SECS = 60.0

def get_cached_subdirs(parent_dir: Path, dir_cache: Optional[Dict[str, Any]] = None) -> List[Path]:
    """Retrieve subdirectories with in-memory caching to eliminate massive filesystem disk overhead."""
    if not parent_dir or not parent_dir.exists():
        return []
    p_key = str(parent_dir.resolve())
    if dir_cache is not None and "subdirs" in dir_cache and p_key in dir_cache["subdirs"]:
        return dir_cache["subdirs"][p_key]

    now = time.time()
    if p_key in _DIR_SUBDIRS_CACHE:
        cached_time, subdirs = _DIR_SUBDIRS_CACHE[p_key]
        if (now - cached_time) < _DIR_CACHE_TTL_SECS:
            if dir_cache is not None:
                dir_cache.setdefault("subdirs", {})[p_key] = subdirs
            return subdirs

    try:
        subdirs = [d for d in parent_dir.iterdir() if d.is_dir()]
        _DIR_SUBDIRS_CACHE[p_key] = (now, subdirs)
        if dir_cache is not None:
            dir_cache.setdefault("subdirs", {})[p_key] = subdirs
        return subdirs
    except Exception:
        return []


class DirectoryIndex:
    """High-speed in-memory directory index for O(1) asset directory matching."""
    __slots__ = (
        "parent_dir", "subdirs", "by_name", "by_clean", "by_imdb", "by_tmdb",
        "by_tvdb", "by_stripped", "by_stripped_noyear"
    )

    def __init__(self, parent_dir: Path):
        self.parent_dir = parent_dir
        try:
            self.subdirs = [d for d in parent_dir.iterdir() if d.is_dir()]
        except Exception:
            self.subdirs = []

        self.by_name: Dict[str, Path] = {}
        self.by_clean: Dict[str, Path] = {}
        self.by_imdb: Dict[str, Path] = {}
        self.by_tmdb: Dict[str, Path] = {}
        self.by_tvdb: Dict[str, Path] = {}
        self.by_stripped: Dict[str, Path] = {}
        self.by_stripped_noyear: Dict[Tuple[str, str], Path] = {}

        id_regex = re.compile(r'\s*[\[\{](?:imdb|tmdb|tvdb)-[^\]\}]+[\]\}]', flags=re.I)
        imdb_regex = re.compile(r'(?i)imdb-([a-z0-9]+)')
        tmdb_regex = re.compile(r'(?i)tmdb-([0-9]+)')
        tvdb_regex = re.compile(r'(?i)tvdb-([0-9]+)')
        year_regex = re.compile(r'\(?(\d{4})\)?')
        non_alnum = re.compile(r'[\W_]+')

        for d in self.subdirs:
            d_name = d.name
            d_lower = d_name.lower()
            self.by_name[d_lower] = d
            clean_d = non_alnum.sub('', d_lower)
            if clean_d:
                self.by_clean[clean_d] = d

            m_imdb = imdb_regex.search(d_name)
            if m_imdb:
                self.by_imdb[m_imdb.group(1).lower()] = d
            m_tmdb = tmdb_regex.search(d_name)
            if m_tmdb:
                self.by_tmdb[m_tmdb.group(1).lower()] = d
            m_tvdb = tvdb_regex.search(d_name)
            if m_tvdb:
                self.by_tvdb[m_tvdb.group(1).lower()] = d

            stripped = id_regex.sub('', d_name).strip()
            stripped_clean = non_alnum.sub('', stripped.lower())
            if stripped_clean:
                self.by_stripped[stripped_clean] = d

            y_match = year_regex.search(stripped)
            if y_match:
                y_val = y_match.group(1)
                s_noyear = non_alnum.sub('', stripped.replace(y_val, '').lower())
                if s_noyear:
                    self.by_stripped_noyear[(s_noyear, y_val)] = d


_ASSET_PROVIDER_ID_RE = re.compile(r'[\[\{](imdb|tmdb|tvdb)-([a-z0-9]+)[\]\}]', re.IGNORECASE)


def _cached_asset_matches_item(
    cached_path: Path,
    root_folder: str = "",
    imdb_id: Optional[str] = None,
    tmdb_id: Optional[str] = None,
    tvdb_id: Optional[str] = None,
) -> bool:
    """Return False if a cached asset folder embeds a provider ID that contradicts the item."""
    folder_name = cached_path.parent.name
    if root_folder and folder_name.lower() == str(root_folder).strip().lower():
        return True
    item_ids = {
        "imdb": str(imdb_id).lower().strip() if imdb_id else "",
        "tmdb": str(tmdb_id).lower().strip() if tmdb_id else "",
        "tvdb": str(tvdb_id).lower().strip() if tvdb_id else "",
    }
    for match in _ASSET_PROVIDER_ID_RE.finditer(folder_name):
        provider = match.group(1).lower()
        folder_val = match.group(2).lower()
        expected = item_ids.get(provider)
        if expected and folder_val != expected:
            return False
    return True


def find_clean_asset(
    assets_dir: Path,
    library_name: str,
    root_folder: str,
    title: str,
    asset_type: str = "poster",
    imdb_id: Optional[str] = None,
    tmdb_id: Optional[str] = None,
    tvdb_id: Optional[str] = None,
    year: Optional[Union[int, str]] = None,
    dir_cache: Optional[Dict[str, Any]] = None
) -> Optional[Path]:
    """Locate clean asset file on disk inside AssetPath/LibraryName/RootFolder/ or AssetPath/RootFolder/ with O(1) indexed directory matching."""
    target_dirs = []

    # 1. Look inside library folder if it exists
    lib_dir = assets_dir / library_name
    if not lib_dir.exists():
        for cand in get_cached_subdirs(assets_dir, dir_cache):
            if cand.name.lower() == library_name.lower():
                lib_dir = cand
                break

    # Build candidates
    folder_candidates = [root_folder, title]
    clean_no_year = re.sub(r'\s*\(\d{4}\)', '', root_folder).strip()
    if clean_no_year and clean_no_year not in folder_candidates:
        folder_candidates.append(clean_no_year)
    title_no_year = re.sub(r'\s*\(\d{4}\)', '', title).strip()
    if title_no_year and title_no_year not in folder_candidates:
        folder_candidates.append(title_no_year)

    def _search_in_directory(parent_dir: Path) -> List[Path]:
        if not parent_dir or not parent_dir.exists():
            return []

        idx_key = str(parent_dir.resolve())
        idx = None
        if dir_cache is not None:
            idx = dir_cache.setdefault("dir_indices", {}).get(idx_key)
        if idx is None:
            idx = DirectoryIndex(parent_dir)
            if dir_cache is not None:
                dir_cache.setdefault("dir_indices", {})[idx_key] = idx

        # Priority 1: Match by external ID tag in folder name (O(1))
        if imdb_id:
            m_d = idx.by_imdb.get(str(imdb_id).lower().strip())
            if m_d:
                return [m_d]
        if tmdb_id:
            m_d = idx.by_tmdb.get(str(tmdb_id).lower().strip())
            if m_d:
                return [m_d]
        if tvdb_id:
            m_d = idx.by_tvdb.get(str(tvdb_id).lower().strip())
            if m_d:
                return [m_d]

        # Priority 2: Direct folder candidate match (O(1))
        for cand in folder_candidates:
            if not cand:
                continue
            cand_l = cand.lower()
            if cand_l in idx.by_name:
                return [idx.by_name[cand_l]]

        # Priority 3: Match stripped folder name (removing [imdb-xxx], etc.) (O(1))
        non_alnum = re.compile(r'[\W_]+')
        for cand in folder_candidates:
            if not cand:
                continue
            cand_clean = non_alnum.sub('', cand.lower())
            if cand_clean in idx.by_stripped:
                return [idx.by_stripped[cand_clean]]
            if cand_clean in idx.by_clean:
                return [idx.by_clean[cand_clean]]

        # Priority 4: Match with year stripped if year is known (O(1))
        if year:
            y_str = str(year)
            for cand in folder_candidates:
                if not cand:
                    continue
                c_noyear = non_alnum.sub('', cand.replace(y_str, '').lower())
                if (c_noyear, y_str) in idx.by_stripped_noyear:
                    return [idx.by_stripped_noyear[(c_noyear, y_str)]]

        # Fallback linear scan if index had an unforeseen edge case (exact ID boundaries)
        subdirs = idx.subdirs
        imdb_norm = str(imdb_id).lower().strip() if imdb_id else ""
        tmdb_norm = str(tmdb_id).lower().strip() if tmdb_id else ""
        tvdb_norm = str(tvdb_id).lower().strip() if tvdb_id else ""
        for d in subdirs:
            dl = d.name.lower()
            if imdb_norm and re.search(rf"imdb-{re.escape(imdb_norm)}(?![a-z0-9])", dl):
                return [d]
            if tmdb_norm and re.search(rf"tmdb-{re.escape(tmdb_norm)}(?![0-9])", dl):
                return [d]
            if tvdb_norm and re.search(rf"tvdb-{re.escape(tvdb_norm)}(?![0-9])", dl):
                return [d]

        for cand in folder_candidates:
            if not cand:
                continue
            p = parent_dir / cand
            if p.exists() and p.is_dir():
                return [p]

        for d in subdirs:
            stripped = re.sub(r'\s*[\[\{](?:imdb|tmdb|tvdb)-[^\]\}]+[\]\}]', '', d.name, flags=re.I).strip()
            stripped_clean = non_alnum.sub('', stripped.lower())
            for cand in folder_candidates:
                if not cand:
                    continue
                cand_clean = non_alnum.sub('', cand.lower())
                if stripped == cand or stripped_clean == cand_clean:
                    return [d]

        if year:
            y_str = str(year)
            for d in subdirs:
                stripped = re.sub(r'\s*[\[\{](?:imdb|tmdb|tvdb)-[^\]\}]+[\]\}]', '', d.name, flags=re.I).strip()
                if y_str in stripped:
                    s_noyear = non_alnum.sub('', stripped.replace(y_str, '').lower())
                    for cand in folder_candidates:
                        if not cand:
                            continue
                        c_noyear = non_alnum.sub('', cand.replace(y_str, '').lower())
                        if s_noyear and s_noyear == c_noyear:
                            return [d]

        return []

    # Search inside library directory
    if lib_dir and lib_dir.exists():
        target_dirs = _search_in_directory(lib_dir)

    # Search directly in assets_dir (flat structure fallback)
    if not target_dirs:
        target_dirs = _search_in_directory(assets_dir)

    if not target_dirs:
        return None

    target_dir = target_dirs[0]
    if asset_type == "directory":
        return target_dir

    # Fast cached file scan within target_dir
    td_key = f"files_{target_dir.resolve()}"
    files_map = None
    if dir_cache is not None:
        files_map = dir_cache.get(td_key)
    if files_map is None:
        try:
            files_map = {f.name.lower(): f for f in target_dir.iterdir() if f.is_file()}
        except Exception:
            files_map = {}
        if dir_cache is not None:
            dir_cache[td_key] = files_map

    exts = [".jpg", ".png", ".webp", ".jpeg"]
    if asset_type == "poster":
        stems = ["poster", "cover", "folder", f"{target_dir.name}_poster", f"{target_dir.name}", "show", "default"]
    elif asset_type == "background":
        stems = ["background", "fanart", "backdrop", "art", f"{target_dir.name}_background"]
    else:
        stems = ["poster", "cover"]

    for ext in exts:
        for stem in stems:
            cand_fname = f"{stem}{ext}".lower()
            if cand_fname in files_map:
                cand_file = files_map[cand_fname]
                try:
                    if cand_file.resolve().is_relative_to(assets_dir.resolve()):
                        return cand_file
                except Exception:
                    return cand_file

    return None


def find_season_poster(
    show_dir: Path,
    s_num: int,
    r_folder: str = "",
    dir_cache: Optional[Dict[str, Any]] = None
) -> Optional[Path]:
    """Find matching season poster on disk for season number s_num with fast in-memory caching."""
    if not show_dir or not show_dir.exists():
        return None

    show_key = f"files_{show_dir.resolve()}"
    files_map = None
    if dir_cache is not None:
        files_map = dir_cache.get(show_key)

    if files_map is None:
        try:
            files_map = {f.name.lower(): f for f in show_dir.iterdir() if f.is_file()}
        except Exception:
            files_map = {}
        if dir_cache is not None:
            dir_cache[show_key] = files_map

    allowed_exts = [".jpg", ".png", ".webp", ".jpeg"]
    stems = [
        f"Season{s_num:02d}",
        f"Season{s_num}",
        f"Season {s_num:02d}",
        f"Season {s_num}",
        f"season{s_num:02d}",
        f"season{s_num}",
        f"season {s_num:02d}",
        f"season {s_num}",
    ]
    clean_r = re.sub(r'[\W_]+', '', str(r_folder))
    if clean_r:
        stems.extend([f"{clean_r}_Season{s_num:02d}", f"{clean_r}_Season{s_num}"])
    if s_num == 0:
        stems.extend(["Specials", "specials"])
        if clean_r:
            stems.extend([f"{clean_r}_Specials", f"{clean_r}_specials"])

    for stem in stems:
        for ext in allowed_exts:
            fname = f"{stem}{ext}".lower()
            if fname in files_map:
                return files_map[fname]
    return None


def find_titlecard(
    show_dir: Path,
    s_num: int,
    ep_num: int,
    dir_cache: Optional[Dict[str, Any]] = None
) -> Optional[Path]:
    """
    Locates clean episode titlecard image file on disk in show asset folder.
    Supports standard S01E01, padded, unpadded, and season subdirectory layouts.
    Uses cached titlecard index to prevent catastrophic recursive disk scans.
    """
    if not show_dir or not show_dir.exists():
        return None

    show_key = f"tc_{show_dir.resolve()}"
    tc_map = None
    if dir_cache is not None:
        tc_map = dir_cache.get(show_key)

    if tc_map is None:
        tc_map = {}
        tag_re = re.compile(r'(?i)\bs?(\d{1,4})[ex](\d{1,4})\b')
        img_exts = {".jpg", ".jpeg", ".png", ".webp"}

        try:
            # 1. Direct files in show_dir
            for f in show_dir.iterdir():
                if f.is_file() and f.suffix.lower() in img_exts:
                    m = tag_re.search(f.name)
                    if m:
                        s_idx = int(m.group(1))
                        e_idx = int(m.group(2))
                        k = f"s{s_idx:02d}e{e_idx:02d}"
                        if k not in tc_map:
                            tc_map[k] = f

            # 2. Season subfolders in show_dir (e.g. "Season 01", "Season 1")
            for d in show_dir.iterdir():
                if d.is_dir() and "season" in d.name.lower():
                    for f in d.iterdir():
                        if f.is_file() and f.suffix.lower() in img_exts:
                            m = tag_re.search(f.name)
                            if m:
                                s_idx = int(m.group(1))
                                e_idx = int(m.group(2))
                                k = f"s{s_idx:02d}e{e_idx:02d}"
                                if k not in tc_map:
                                    tc_map[k] = f
        except Exception:
            pass

        if dir_cache is not None:
            dir_cache[show_key] = tc_map

    target_tag = f"s{s_num:02d}e{ep_num:02d}"
    if target_tag in tc_map:
        return tc_map[target_tag]

    # Standard fallback patterns
    patterns = [
        f"S{s_num:02d}E{ep_num:02d}.jpg",
        f"S{s_num:02d}E{ep_num:02d}.png",
        f"s{s_num:02d}e{ep_num:02d}.jpg",
        f"s{s_num:02d}e{ep_num:02d}.png",
        f"S{s_num}E{ep_num}.jpg",
        f"S{s_num}E{ep_num}.png",
    ]
    for p in patterns:
        cand = show_dir / p
        if cand.exists() and cand.is_file():
            return cand

    season_subdirs = [
        f"Season {s_num:02d}",
        f"Season {s_num}",
        f"Season{s_num:02d}",
        f"Season{s_num}",
    ]
    for sub in season_subdirs:
        s_folder = show_dir / sub
        if s_folder.exists() and s_folder.is_dir():
            for p in patterns:
                cand = s_folder / p
                if cand.exists() and cand.is_file():
                    return cand

    return None


# ==============================================================================
# MULTI-RATING BADGE CLUSTER BUILDER
# ==============================================================================

def build_multi_rating_layers(
    ratings: Dict[str, Any],
    dyn_settings: Optional[Dict[str, Any]] = None,
    canvas_type: str = "landscape",
    assets_dir: Optional[Path] = None,
    fonts_dir: Optional[Path] = None,
    is_landscape: Optional[bool] = None,
    is_backdrop: Optional[bool] = None,
    sources: Optional[List[str]] = None,
    alignment: Optional[str] = None,
    position: Optional[str] = None,
    contrast_box: Optional[bool] = None
) -> List[Dict[str, Any]]:
    """
    Constructs overlay layers for multi-rating badges (IMDb, RT Critics, RT Audience, TMDb, Trakt, Letterboxd, Metacritic).
    Renders official provider logos, clean formatted scores, and optional translucent dark contrast pill boxes.
    """
    if is_backdrop:
        canvas_type = "landscape"
    elif is_landscape is not None:
        canvas_type = "landscape" if is_landscape else "portrait"

    if dyn_settings is None:
        from dynamic_overlays_service import get_dynamic_overlays_settings
        dyn_settings = get_dynamic_overlays_settings()
    else:
        dyn_settings = dict(dyn_settings)

    if sources is not None:
        dyn_settings["rating_sources"] = sources
    if alignment is not None:
        dyn_settings["rating_alignment"] = alignment
    if position is not None:
        dyn_settings["rating_position"] = position
    if contrast_box is not None:
        dyn_settings["rating_contrast_box"] = contrast_box

    if not ratings:
        return []

    if assets_dir is None:
        assets_dir = Path(__file__).resolve().parent.parent.parent / "Overlayfiles" / "dynamic_overlays" / "assets" / "rating"
    if fonts_dir is None:
        fonts_dir = Path(__file__).resolve().parent.parent.parent / "Overlayfiles" / "dynamic_overlays" / "fonts"

    candidate_font_dirs = [fonts_dir]
    try:
        for cand_dir in get_candidate_font_dirs():
            if cand_dir not in candidate_font_dirs:
                candidate_font_dirs.append(cand_dir)
    except Exception:
        pass

    inter_font = fonts_dir / "Inter-Bold.ttf"
    font_to_use = str(inter_font) if inter_font.exists() else None

    # Retrieve settings
    active_sources = dyn_settings.get("sources")
    if active_sources is None:
        active_sources = dyn_settings.get("rating_sources") or ["imdb", "tomatoes", "tmdb"]
    alignment = dyn_settings.get("orientation") or dyn_settings.get("rating_alignment", "horizontal")  # "horizontal" or "vertical"
    position = dyn_settings.get("position") or dyn_settings.get("rating_position", "top-right")
    horizontal = dyn_settings.get("horizontal_align") or dyn_settings.get("horizontal_position")
    vertical = dyn_settings.get("vertical_align") or dyn_settings.get("vertical_position")
    if horizontal or vertical:
        position = f"{vertical or position.split('-')[0]}-{horizontal or position.split('-')[-1]}"
    contrast_box = dyn_settings.get("contrast_box", dyn_settings.get("rating_contrast_box", True))
    theme = str(dyn_settings.get("theme") or dyn_settings.get("rating_theme") or "dark").lower()
    back_radius = int(dyn_settings.get("back_radius", 8))
    back_padding = int(dyn_settings.get("back_padding", 6))
    spacing = max(0, int(dyn_settings.get("spacing", 15)))
    badge_step_h = dyn_settings.get("badge_step_h")
    badge_step_v = dyn_settings.get("badge_step_v")
    score_options = {"score_size_mode", "score_width", "score_position", "score_alignment"}
    custom_score_layout = any(key in dyn_settings for key in score_options)
    score_size_mode = str(dyn_settings.get("score_size_mode") or "auto").lower()
    if score_size_mode not in ("auto", "fixed", "content"):
        score_size_mode = "auto"
    score_position = "left" if dyn_settings.get("score_position") == "left" else "right"
    score_alignment = str(dyn_settings.get("score_alignment") or "left").lower()
    if score_alignment not in ("left", "center", "right"):
        score_alignment = "left"
    try:
        requested_score_width = max(0, min(600, int(dyn_settings.get("score_width") or 0)))
    except (TypeError, ValueError):
        requested_score_width = 0

    is_land = canvas_type == "landscape"
    font_size = int(dyn_settings.get("font_size", 28 if is_land else 44))
    configured_logo_height = dyn_settings.get("scale_height")
    scale_h = int(configured_logo_height) if configured_logo_height is not None else max(
        1, round(font_size * (36 / 28 if is_land else 52 / 44))
    )
    has_badge_background = theme in ("brand", "score") or contrast_box
    effective_back_padding = back_padding if has_badge_background else 0
    bg_extra = 1 if has_badge_background else 0

    measure_font = None
    requested_font = dyn_settings.get("font") or dyn_settings.get("font_path")
    if requested_font:
        req_str = str(requested_font).strip()
        if req_str and req_str.lower() not in ("none", "off", "false", "null"):
            try:
                measure_font = load_overlay_font(req_str, font_size, candidate_font_dirs)
                req_path = Path(req_str)
                resolved_font_file = next(
                    (cand for cand in [req_path, *(d / req_path.name for d in candidate_font_dirs)] if cand.is_file()),
                    None,
                )
                font_to_use = str(resolved_font_file) if resolved_font_file else req_str
            except Exception:
                measure_font = None
    if measure_font is None and font_to_use:
        try:
            measure_font = ImageFont.truetype(font_to_use, font_size)
        except (OSError, ValueError):
            measure_font = None

    if measure_font:
        digit_width = max(measure_font.getbbox(str(digit))[2] - measure_font.getbbox(str(digit))[0] for digit in range(10))
        dot_width = measure_font.getbbox(".")[2] - measure_font.getbbox(".")[0]
        percent_width = measure_font.getbbox("%")[2] - measure_font.getbbox("%")[0]
        score_bounds = measure_font.getbbox("0123456789.%")
        score_height = score_bounds[3] - score_bounds[1]
    else:
        digit_width = (font_size * 3 + 3) // 4
        dot_width = percent_width = digit_width
        score_height = font_size

    # Determine corners
    if "left" in position:
        h_align = "left"
        default_h_offset = 40
    elif "center" in position:
        h_align = "center"
        default_h_offset = 0
    else:
        h_align = "right"
        default_h_offset = 40

    if "bottom" in position:
        v_align = "bottom"
        default_v_offset = 50
    elif "center" in position:
        v_align = "center"
        default_v_offset = 0
    else:
        v_align = "top"
        default_v_offset = 40

    base_h_offset = int(dyn_settings.get("offset_x", dyn_settings.get("horizontal_offset", default_h_offset)))
    base_v_offset = int(dyn_settings.get("offset_y", dyn_settings.get("vertical_offset", default_v_offset)))

    # Ordered list of ratings to display for all requested sources (no 3-slot limitation!)
    ordered_items = []
    seen_sources = set()

    for raw_src in active_sources:
        src = str(raw_src).strip().lower()
        val = None
        canon_src = src
        if src in ratings:
            val = ratings.get(src)
        elif src in ["tomatoes", "rt", "rotten_tomatoes", "rt_critic"]:
            val = ratings.get("rt_critic") or ratings.get("tomatoes")
            canon_src = "tomatoes"
        elif src in ["tomatoesaudience", "rt_audience", "audience", "popcorn"]:
            val = ratings.get("rt_audience") or ratings.get("tomatoesaudience")
            canon_src = "tomatoesaudience"

        if canon_src not in seen_sources and val is not None and str(val).strip() not in ("", "0", "None"):
            ordered_items.append((canon_src, str(val).strip()))
            seen_sources.add(canon_src)

    if not ordered_items:
        return []

    layers = []
    rel_xs = []
    rel_ys = []
    pill_ws = []
    pill_hs = []
    horizontal_distance = 0
    vertical_distance = 0
    for idx, (src, raw_val) in enumerate(ordered_items):
        # Format score and pick logo
        logo_file = None
        score_text = raw_val

        try:
            num = float(raw_val.replace("%", "").strip())
        except ValueError:
            num = None

        if src == "imdb":
            logo_file = assets_dir / "IMDb.png"
            if num is not None:
                if num > 10:
                    num /= 10.0
                score_text = f"{num:.1f}"
        elif src == "tomatoes":
            if num is not None:
                if num <= 1.0:
                    num *= 100.0
                score_text = f"{int(round(num))}%"
                logo_file = assets_dir / ("RT-Crit-Fresh.png" if num >= 60 else "RT-Crit-Rotten.png")
            else:
                logo_file = assets_dir / "Critic.png"
        elif src == "tomatoesaudience":
            if num is not None:
                if num <= 1.0:
                    num *= 100.0
                score_text = f"{int(round(num))}%"
                logo_file = assets_dir / ("RT-Aud-Fresh.png" if num >= 60 else "RT-Aud-Rotten.png")
            else:
                logo_file = assets_dir / "Audience.png"
        elif src == "tmdb":
            logo_file = assets_dir / "TMDb.png"
            if num is not None:
                if num > 10:
                    num /= 10.0
                score_text = f"{num:.1f}"
        elif src == "mdblist_episode":
            if num is not None:
                score_text = f"MDB {num:.1f}"
        elif src == "trakt":
            logo_file = assets_dir / "Trakt.png"
            if num is not None:
                if num <= 10.0:
                    score_text = f"{int(round(num * 10))}%"
                else:
                    score_text = f"{int(round(num))}%"
        elif src == "letterboxd":
            logo_file = assets_dir / "Letterboxd.png"
            if num is not None:
                score_text = f"{num:.1f}"
        elif src == "metacritic":
            logo_file = assets_dir / "Metacritic.png"
            if num is not None:
                score_text = f"{int(round(num))}"
        elif src in ("simkl", "mal"):
            logo_file = assets_dir / ("SIMKL.png" if src == "simkl" else "MAL.png")
            if src == "mal" and not logo_file.exists() and (assets_dir / "MyAnimeList.png").exists():
                logo_file = assets_dir / "MyAnimeList.png"
            if num is not None:
                score_text = f"{num:.1f}"
        else:
            cand = assets_dir / f"{src.capitalize()}.png"
            logo_file = cand if cand.exists() else None

        selected_asset = dyn_settings.get(f"file_{src}")
        if selected_asset:
            asset_path = Path(str(selected_asset))
            logo_file = asset_path if asset_path.is_absolute() else assets_dir.parent / asset_path

        if src in ("simkl", "mal") and not selected_asset and not logo_file.exists():
            score_text = f"{src.upper()} {score_text}"

        logo_width = 0
        logo_height = 0
        if logo_file and logo_file.exists():
            try:
                with Image.open(logo_file) as logo:
                    source_width, source_height = logo.size
                logo_height = scale_h
                logo_width = int(source_width * scale_h / source_height)
            except (OSError, ValueError, ZeroDivisionError):
                pass
        if measure_font:
            text_bbox = measure_font.getbbox(score_text)
            text_width = text_bbox[2] - text_bbox[0]
            text_height = text_bbox[3] - text_bbox[1]
        else:
            text_width = (len(score_text) * font_size * 3 + 3) // 4
            text_height = font_size
        if src in ("tomatoes", "tomatoesaudience", "trakt"):
            score_width = 3 * digit_width + percent_width + 4
        elif src == "metacritic":
            score_width = 3 * digit_width + 4
        else:
            score_width = 3 * digit_width + dot_width + 4
        if src in ("simkl", "mal") and (not logo_file or not logo_file.exists()):
            score_width = max(score_width, text_width)
        if score_size_mode == "fixed" and requested_score_width:
            score_width = max(16, requested_score_width)
        elif score_size_mode == "content":
            score_width = max(1, text_width)
        content_width = (score_width if custom_score_layout else max(text_width, score_width)) + logo_width + (8 if logo_width else 0)
        content_height = max(text_height, score_height, logo_height)
        pill_w = content_width + (2 * effective_back_padding) + bg_extra
        pill_h = content_height + (2 * effective_back_padding) + bg_extra

        # Calculate position for this badge
        if alignment == "vertical":
            rel_x = 0
            rel_y = idx * int(badge_step_v) if badge_step_v is not None else vertical_distance
            cur_h_offset = base_h_offset
            cur_v_offset = base_v_offset + rel_y
            if badge_step_v is None:
                vertical_distance += pill_h + spacing
        else:
            rel_x = idx * int(badge_step_h) if badge_step_h is not None else horizontal_distance
            rel_y = 0
            cur_h_offset = base_h_offset + rel_x
            cur_v_offset = base_v_offset
            if badge_step_h is None:
                horizontal_distance += pill_w + spacing

        rel_xs.append(rel_x)
        rel_ys.append(rel_y)
        pill_ws.append(pill_w)
        pill_hs.append(pill_h)

        layer_def = {
            "name": f"multi_rating_{src}",
            "type": "badge",
            "text": score_text,
            "image_path": str(logo_file) if logo_file and (logo_file.exists() or selected_asset) else None,
            "font_path": font_to_use,
            "font_size": font_size,
            "font_color": "#FFFFFF",
            "horizontal_align": h_align,
            "horizontal_offset": cur_h_offset,
            "vertical_align": v_align,
            "vertical_offset": cur_v_offset,
            "addon_position": "left",
            "addon_offset": 8,
            "scale_height": scale_h,
            "back_width": content_width,
            "back_height": content_height,
            "back_align": "left",
        }
        if custom_score_layout:
            layer_def.update({
                "score_size_mode": score_size_mode,
                "score_width": score_width,
                "score_position": score_position,
                "score_alignment": score_alignment,
            })

        if theme in ("brand", "score"):
            back_color, font_color = _rating_theme_colors(theme, src, num)
            layer_def["back_color"] = back_color
            layer_def["font_color"] = font_color
            layer_def["back_radius"] = back_radius
            layer_def["back_padding"] = back_padding
        elif contrast_box:
            layer_def["back_color"] = "#000000B3"
            layer_def["back_radius"] = back_radius
            layer_def["back_padding"] = back_padding

        layers.append(layer_def)

    if alignment == "vertical":
        row_width = max(layer["back_width"] for layer in layers)
        for layer in layers:
            layer["back_width"] = row_width
        if v_align == "center":
            total_col_h = max(ry + ph for ry, ph in zip(rel_ys, pill_hs))
            for layer, ry in zip(layers, rel_ys):
                layer["vertical_offset"] = (
                    base_v_offset - (total_col_h // 2) + ry + effective_back_padding + (layer["back_height"] // 2)
                )
    elif h_align == "center":
        total_row_w = max(rx + pw for rx, pw in zip(rel_xs, pill_ws))
        for layer, rx in zip(layers, rel_xs):
            layer["horizontal_offset"] = (
                base_h_offset - (total_row_w // 2) + rx + effective_back_padding + (layer["back_width"] // 2)
            )

    return layers


RATING_BRAND_COLORS = {
    "mdblist_episode": ("#28445AE6", "#FFFFFF"),
    "simkl": ("#161616E6", "#00C79F"),
    "mal": ("#2E51A2E6", "#FFFFFF"),
    "imdb": ("#F5C518E6", "#000000"),
    "tmdb": ("#0D253FE6", "#90CEA1"),
    "trakt": ("#ED1C24E6", "#FFFFFF"),
    "letterboxd": ("#14181CE6", "#00E054"),
}
LEGACY_AUDIENCE_RATING_LAYERS = {
    "rating_high", "rating_mid", "rating_low", "user_rating", "user_rating_black",
}


def _rating_theme_colors(theme: str, source: str, score: Optional[float]) -> Tuple[str, str]:
    """Return (back_color, font_color) for themed rating pills; score is the normalized display value."""
    percent = None
    if score is not None:
        percent = score * 10 if source in ("imdb", "tmdb", "simkl", "mal", "mdblist_episode") else (score * 20 if source == "letterboxd" else score)
    if theme == "brand" and source in RATING_BRAND_COLORS:
        return RATING_BRAND_COLORS[source]
    if theme == "brand" and source in ("tomatoes", "tomatoesaudience"):
        return ("#FA320AE6", "#FFFFFF") if percent is None or percent >= 60 else ("#0AC855E6", "#FFFFFF")
    if percent is None:
        return "#000000B3", "#FFFFFF"
    if percent >= 75:
        return "#27C24CE6", "#FFFFFF"
    if percent >= 60:
        return "#FFCC33E6", "#000000"
    return "#E53935E6", "#FFFFFF"


RESOLUTION_TIERS: Tuple[str, ...] = ("4k", "1080p", "720p", "576p", "480p")
RESOLUTION_VARIANT_CANDIDATES: Dict[Tuple[bool, bool], Tuple[str, ...]] = {
    (True, True): ("dvhdr", "dv", "hdr", ""),
    (True, False): ("dv", ""),
    (False, True): ("hdr", ""),
    (False, False): ("",),
}


def _parse_overlay_bool(value: Any) -> Optional[bool]:
    """Parse boolean-like template variables strictly, returning None when unset."""
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        if value == 1:
            return True
        if value == 0:
            return False
        return None
    if isinstance(value, str):
        norm = value.strip().lower()
        if norm in ("true", "1", "yes"):
            return True
        if norm in ("false", "0", "no"):
            return False
    return None


def is_resolution_tier_enabled(variables: Dict[str, Any], tier: str) -> bool:
    """Evaluate Kometa use_all / use_<tier> and Posterizarr tiers filtering for one resolution tier."""
    norm_tier = str(tier or "").strip().lower()
    if norm_tier not in RESOLUTION_TIERS:
        return False
    vars_lower = {str(k).strip().lower(): v for k, v in (variables or {}).items()}
    if _parse_overlay_bool(vars_lower.get("use_resolution")) is False:
        return False

    tier_flag = _parse_overlay_bool(vars_lower.get(f"use_{norm_tier}"))
    if tier_flag is not None:
        return tier_flag

    use_all_flag = _parse_overlay_bool(vars_lower.get("use_all"))
    if use_all_flag is not None:
        return use_all_flag

    raw_tiers = vars_lower.get("tiers")
    if isinstance(raw_tiers, list):
        normalized_tiers = {str(item).strip().lower() for item in raw_tiers if str(item).strip()}
        return norm_tier in normalized_tiers

    if str(vars_lower.get("mode") or "").strip().lower() == "banner" and _parse_overlay_bool(vars_lower.get(f"{norm_tier}_banner")) is False:
        return False

    return True


def extract_enabled_resolution_tiers(variables: Dict[str, Any]) -> List[str]:
    """Return canonical enabled resolution tiers for a resolution template_variables dict."""
    return [tier for tier in RESOLUTION_TIERS if is_resolution_tier_enabled(variables, tier)]


def _resolve_allowed_resolution_variant(
    variables: Dict[str, Any], tier: str, has_dv: bool, has_hdr: bool
) -> Optional[str]:
    """Return highest-priority allowed HDR/DV suffix ('dvhdr', 'dv', 'hdr', ''), or None if tier is disabled."""
    vars_lower = {str(k).strip().lower(): v for k, v in (variables or {}).items()}
    if _parse_overlay_bool(vars_lower.get("use_resolution")) is False:
        return None

    norm_tier = str(tier or "").strip().lower()
    base_enabled = is_resolution_tier_enabled(variables, norm_tier)
    for variant in RESOLUTION_VARIANT_CANDIDATES[(bool(has_dv), bool(has_hdr))]:
        if variant == "":
            if base_enabled:
                return ""
            continue
        explicit_combo = _parse_overlay_bool(vars_lower.get(f"use_{norm_tier}_{variant}"))
        explicit_alt = _parse_overlay_bool(vars_lower.get(f"use_{variant}"))
        if explicit_combo is False or explicit_alt is False:
            continue
        if explicit_combo is True or base_enabled:
            return variant
    return None


# ==============================================================================
# OVERLAY RECIPE BUILDER
# ==============================================================================

def _get_overlay_config_engine(overlays_dir):
    from overlay_resolver import OverlayConfigEngine
    global _CACHED_CONFIG_ENGINE, _CACHED_CONFIG_ENGINE_ROOT
    project_root = overlays_dir.parent.parent
    if not (project_root / "Overlayfiles" / "dynamic_overlays").exists() and not (project_root / "defaults").exists():
        project_root = PROJECT_ROOT
    if "_CACHED_CONFIG_ENGINE" not in globals() or _CACHED_CONFIG_ENGINE is None or _CACHED_CONFIG_ENGINE_ROOT != project_root:
        _CACHED_CONFIG_ENGINE = OverlayConfigEngine(project_root)
        _CACHED_CONFIG_ENGINE_ROOT = project_root
    return _CACHED_CONFIG_ENGINE


def select_item_genres(
    genres: Any,
    mode: str = "primary",
    priority: Any = None,
    max_genres: int = 1,
    fallback_to_primary: bool = True,
) -> List[str]:
    """Select genres to display on an overlay badge.

    - ``mode="primary"`` (default): returns the first ``max_genres`` unique genres in server order.
    - ``mode="priority"``: picks matching genres in ``priority`` order first, optionally filling
      remaining slots from the primary order when ``fallback_to_primary`` is True.
    """
    if isinstance(genres, str):
        raw_list = [g.strip() for g in genres.split(",")]
    elif isinstance(genres, (list, tuple)):
        raw_list = [str(g).strip() for g in genres if g is not None]
    else:
        raw_list = []

    unique_genres: List[str] = []
    seen = set()
    for g in raw_list:
        if not g:
            continue
        low = g.lower()
        if low not in seen:
            seen.add(low)
            unique_genres.append(g)

    if not unique_genres:
        return []

    try:
        limit = max(1, min(5, int(max_genres)))
    except (TypeError, ValueError):
        limit = 1

    eff_mode = str(mode or "primary").strip().lower()
    if eff_mode == "priority":
        if isinstance(priority, str):
            prio_list = [p.strip() for p in priority.split(",") if p.strip()]
        elif isinstance(priority, (list, tuple)):
            prio_list = [str(p).strip() for p in priority if p is not None and str(p).strip()]
        else:
            prio_list = []

        by_lower = {g.lower(): g for g in unique_genres}
        selected: List[str] = []
        selected_lower = set()
        for p in prio_list:
            low = p.lower()
            if low in by_lower and low not in selected_lower:
                selected.append(by_lower[low])
                selected_lower.add(low)
                if len(selected) >= limit:
                    return selected
        if fallback_to_primary:
            for g in unique_genres:
                if g.lower() not in selected_lower:
                    selected.append(g)
                    selected_lower.add(g.lower())
                    if len(selected) >= limit:
                        break
        return selected

    return unique_genres[:limit]


_EDGE_BAND_CFG_CACHE: Dict[str, Any] = {"mtime": None, "libs": {}}


_EDGE_BAND_TEMPLATE_ALIASES: Dict[str, str] = {
    "movie": "movie_poster",
    "movie_poster": "movie_poster",
    "show": "show_poster",
    "series": "show_poster",
    "show_poster": "show_poster",
    "season": "season_poster",
    "season_poster": "season_poster",
    "episode": "titlecard",
    "episode_card": "titlecard",
    "titlecard": "titlecard",
    "background": "backdrop",
    "backdrop": "backdrop",
}


def _normalize_edge_band_template_type(template_type: Optional[str]) -> Optional[str]:
    if not template_type:
        return None
    raw = str(template_type).strip().lower()
    return _EDGE_BAND_TEMPLATE_ALIASES.get(raw)


def _get_edge_band_config_for_library(lib_name: str, template_type: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Return the library's edge_band config from visual_config.json (cached by mtime).

    When ``template_type`` is given, prefers ``edge_band_by_type[template_type]`` and
    falls back to the library-wide ``edge_band``. An explicit ``enabled: False`` entry
    in ``edge_band_by_type`` disables Edge Band for that poster type.
    """
    try:
        from dynamic_overlays_service import get_visual_config_file
        cfg_path = get_visual_config_file(for_writing=False)
        if not cfg_path or not cfg_path.is_file():
            return None
        mtime = cfg_path.stat().st_mtime
        if _EDGE_BAND_CFG_CACHE["mtime"] != mtime:
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
            libs = data.get("libraries") if isinstance(data, dict) and isinstance(data.get("libraries"), dict) else {}
            _EDGE_BAND_CFG_CACHE["mtime"] = mtime
            _EDGE_BAND_CFG_CACHE["libs"] = {str(k).strip().lower(): v for k, v in libs.items() if isinstance(v, dict)}
        lib_cfg = _EDGE_BAND_CFG_CACHE["libs"].get(str(lib_name or "").strip().lower())
        if isinstance(lib_cfg, dict):
            norm_type = _normalize_edge_band_template_type(template_type)
            by_type = lib_cfg.get("edge_band_by_type")
            if norm_type and isinstance(by_type, dict) and norm_type in by_type:
                typed_eb = by_type.get(norm_type)
                if isinstance(typed_eb, dict):
                    return typed_eb if typed_eb.get("enabled") else None
            eb = lib_cfg.get("edge_band")
            if isinstance(eb, dict) and eb.get("enabled"):
                return eb
            if not norm_type and isinstance(by_type, dict):
                for typed_eb in by_type.values():
                    if isinstance(typed_eb, dict) and typed_eb.get("enabled"):
                        return typed_eb
    except Exception as eb_err:
        logger.debug(f"[EdgeBand] Could not load edge_band config for '{lib_name}': {eb_err}")
    return None


def _is_edge_band_explicitly_disabled_for_type(lib_name: str, template_type: Optional[str] = None) -> bool:
    """Return True when edge_band_by_type[template_type] explicitly sets enabled: False."""
    try:
        from dynamic_overlays_service import get_visual_config_file
        cfg_path = get_visual_config_file(for_writing=False)
        if not cfg_path or not cfg_path.is_file():
            return False
        mtime = cfg_path.stat().st_mtime
        if _EDGE_BAND_CFG_CACHE["mtime"] != mtime:
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
            libs = data.get("libraries") if isinstance(data, dict) and isinstance(data.get("libraries"), dict) else {}
            _EDGE_BAND_CFG_CACHE["mtime"] = mtime
            _EDGE_BAND_CFG_CACHE["libs"] = {str(k).strip().lower(): v for k, v in libs.items() if isinstance(v, dict)}
        lib_cfg = _EDGE_BAND_CFG_CACHE["libs"].get(str(lib_name or "").strip().lower())
        if isinstance(lib_cfg, dict):
            norm_type = _normalize_edge_band_template_type(template_type)
            by_type = lib_cfg.get("edge_band_by_type")
            if norm_type and isinstance(by_type, dict) and norm_type in by_type:
                typed_eb = by_type.get(norm_type)
                if isinstance(typed_eb, dict) and typed_eb.get("enabled") is False:
                    return True
    except Exception as eb_err:
        logger.debug(f"[EdgeBand] Could not check disabled state for '{lib_name}/{template_type}': {eb_err}")
    return False


_EDGE_BAND_FLAG_ALIASES: Dict[str, Tuple[str, ...]] = {
    "en": ("en", "us", "gb", "uk", "en-us", "en-gb"),
    "de": ("de", "at", "ch"),
    "ja": ("ja", "jp"),
    "zh": ("zh", "cn", "tw"),
    "ko": ("ko", "kr"),
    "sv": ("sv", "se"),
    "da": ("da", "dk"),
    "cs": ("cs", "cz"),
    "el": ("el", "gr"),
    "uk": ("uk", "ua"),
    "he": ("he", "il"),
    "hi": ("hi", "in"),
}


def _resolve_edge_band_flag_paths(overlays_dir: Optional[Path], lang_codes: List[str]) -> List[str]:
    if not overlays_dir or not lang_codes:
        return []
    exts = (".png", ".webp", ".jpg", ".jpeg")
    search_roots = [
        overlays_dir / "assets" / "flag" / "custom" / "square",
        overlays_dir / "assets" / "flag" / "custom" / "round",
        overlays_dir / "assets" / "flag" / "square",
        overlays_dir / "assets" / "flag" / "round",
        overlays_dir / "assets" / "flags" / "square",
        overlays_dir / "assets" / "flags" / "round",
        overlays_dir / "flag" / "square",
        overlays_dir / "flag" / "round",
        overlays_dir / "flags" / "square",
        overlays_dir / "flags" / "round",
    ]
    resolved: List[str] = []
    for lc in lang_codes:
        norm = str(lc or "").strip().lower().replace("_", "-")
        aliases = _EDGE_BAND_FLAG_ALIASES.get(norm[:2], (norm[:2],))
        found = None
        for root in search_roots:
            if not root.is_dir():
                continue
            for code in aliases:
                for ext in exts:
                    cand = root / f"{code}{ext}"
                    if cand.is_file():
                        found = str(cand)
                        break
                if found:
                    break
            if found:
                break
        if found:
            resolved.append(found)
    return resolved


def _resolve_edge_band_rating_icon(overlays_dir: Optional[Path], src: str, score_num: Optional[float] = None) -> Optional[str]:
    if not overlays_dir:
        return None
    if src == "tomatoes":
        names = ("RT-Crit-Fresh.png", "RT-Crit.png", "Critic.png") if (score_num is None or score_num >= 60) else ("RT-Crit-Rotten.png", "RT-Crit.png", "Critic.png")
    elif src == "tomatoesaudience":
        names = ("RT-Aud-Fresh.png", "RT-Aud.png", "Audience.png") if (score_num is None or score_num >= 60) else ("RT-Aud-Rotten.png", "RT-Aud.png", "Audience.png")
    else:
        name_map = {
            "imdb": ("IMDb.png", "imdb.png", "IMDb.webp"),
            "tmdb": ("TMDb.png", "tmdb.png", "TMDb.webp"),
            "trakt": ("Trakt.png", "trakt.png"),
            "letterboxd": ("Letterboxd.png", "letterboxd.png"),
            "metacritic": ("Metacritic.png", "metacritic.png"),
            "mdblist": ("MDBList.png", "mdblist.png"),
        }
        names = name_map.get(src, ())
    if not names:
        return None
    search_dirs = [
        overlays_dir / "assets",
        overlays_dir / "assets" / "rating",
        overlays_dir / "assets" / "ratings",
        overlays_dir / "defaults" / "overlays" / "images" / "rating",
        overlays_dir,
        Path(__file__).resolve().parent / "assets",
    ]
    for d in search_dirs:
        if not d.is_dir():
            continue
        for name in names:
            cand = d / name
            if cand.is_file():
                return str(cand)
    return None


def _resolve_edge_band_value_icon(
    overlays_dir: Optional[Path],
    category: str,
    value: str,
    icon_map: Optional[Dict[str, str]] = None,
    fsk_fallback: bool = False,
) -> Optional[str]:
    """Resolve an icon for an Edge Band item: custom value->icon map first, then existing Kometa assets."""
    if not overlays_dir:
        return None
    val_raw = str(value or "").strip()
    if not val_raw:
        return None
    val_l = val_raw.lower()
    cat_l = str(category or "").strip().lower()
    safe_root = overlays_dir.resolve()

    # 1. User-defined Silo-style value -> icon mapping (strictly contained in overlays_dir)
    if isinstance(icon_map, dict) and icon_map:
        alias_vals = [val_raw, val_l]
        if cat_l == "resolution":
            if "2160" in val_l or "4k" in val_l or "uhd" in val_l:
                alias_vals.extend(["2160p", "4k", "4K", "uhd", "UHD"])
            elif "1080" in val_l:
                alias_vals.extend(["1080p", "1080P"])
            elif "720" in val_l:
                alias_vals.extend(["720p", "720P"])
            elif "480" in val_l or "576" in val_l or "sd" in val_l:
                alias_vals.extend(["480p", "576p", "sd", "SD"])
        elif cat_l in ("content_rating", "age_rating"):
            compact = re.sub(r"[^a-z0-9]+", "", val_l)
            m_fsk = re.match(r"^(?:de[/\-_\s]*)?(?:fsk[/\-_\s]*)?(\d{1,2})\+?$", val_l)
            if m_fsk and ("fsk" in val_l or val_l.startswith("de/")):
                num = m_fsk.group(1)
                alias_vals.extend([f"de/{num}", f"FSK {num}", f"FSK-{num}", f"FSK{num}", f"fsk {num}", f"fsk-{num}", f"fsk{num}"])
            if compact:
                alias_vals.append(compact)
            if "/" in val_l:
                alias_vals.append(val_l.split("/")[-1].strip())
            if fsk_fallback:
                fsk_tier = None
                if m_fsk:
                    age_num = int(m_fsk.group(1))
                    fsk_tier = 0 if age_num == 0 else (6 if age_num <= 6 else (12 if age_num <= 12 else (16 if age_num <= 16 else 18)))
                else:
                    norm_cr = val_l.split("/")[-1].strip() if "/" in val_l else val_l
                    norm_cr_compact = re.sub(r"[\s_]+", "-", norm_cr)
                    us_tv_to_fsk = {
                        "tv-y": 0, "tv-g": 0, "g": 0, "approved": 0,
                        "tv-y7": 6, "tv-y7-fv": 6, "pg": 6,
                        "tv-pg": 12, "pg-13": 12, "pg13": 12,
                        "tv-14": 16, "tv14": 16, "r": 16, "ma15+": 16, "15+": 16,
                        "tv-ma": 18, "tvma": 18, "nc-17": 18, "nc17": 18, "x": 18, "r18+": 18, "18+": 18,
                    }
                    fsk_tier = us_tv_to_fsk.get(norm_cr_compact)
                if fsk_tier is not None:
                    for fa in (f"de/{fsk_tier}", f"FSK {fsk_tier}", f"FSK-{fsk_tier}", f"FSK{fsk_tier}"):
                        if fa not in alias_vals:
                            alias_vals.append(fa)
        elif cat_l == "audio_codec":
            if "atmos" in val_l:
                alias_vals.extend(["Atmos", "atmos", "truehd_atmos", "dolby_atmos", "eac3_atmos"])
            elif "dtsx" in val_l or "dts:x" in val_l or "dts-x" in val_l:
                alias_vals.extend(["DTS:X", "DTSX", "dtsx", "DTS-X"])
            elif "truehd" in val_l:
                alias_vals.extend(["TrueHD", "truehd", "TRUEHD"])
            elif "dts-hd" in val_l or "dts_hd" in val_l or re.search(r"\bma\b", val_l):
                alias_vals.extend(["DTS-HD", "DTS-HD MA", "dts-hd", "dts_hd_ma", "DTS"])
            elif "eac3" in val_l or "ec3" in val_l or "plus" in val_l or "dd+" in val_l or "joc" in val_l:
                alias_vals.extend(["EAC3", "eac3", "DD+", "dd+"])
            elif "ac3" in val_l or "digital" in val_l or re.search(r"\bdd\b", val_l):
                alias_vals.extend(["AC3", "ac3", "DD", "dd"])
            elif "flac" in val_l:
                alias_vals.extend(["FLAC", "flac"])
            elif "opus" in val_l:
                alias_vals.extend(["OPUS", "opus"])
            elif "aac" in val_l:
                alias_vals.extend(["AAC", "aac"])
            elif "pcm" in val_l or "lpcm" in val_l:
                alias_vals.extend(["PCM", "pcm", "LPCM"])
            elif "dts" in val_l:
                alias_vals.extend(["DTS", "dts"])
        lookup_keys: List[str] = []
        cat_aliases = ("content_rating", "age_rating") if cat_l in ("content_rating", "age_rating") else (cat_l,)
        for av in alias_vals:
            for ca in cat_aliases:
                lk = f"{ca}:{av}"
                if lk not in lookup_keys:
                    lookup_keys.append(lk)
            if av not in lookup_keys:
                lookup_keys.append(av)
        icon_map_lower = {str(k).strip().lower(): v for k, v in icon_map.items()}
        for lookup_key in lookup_keys:
            mapped = icon_map.get(lookup_key)
            if mapped is None:
                mapped = icon_map_lower.get(lookup_key.lower())
            if mapped and isinstance(mapped, str):
                mapped_raw = mapped.strip()
                mapped_clean = mapped_raw.replace("\\", "/").split("/")[-1] if mapped_raw.startswith("/") or (len(mapped_raw) > 2 and mapped_raw[1] == ":") else mapped_raw.lstrip("/\\")
                if not mapped_clean or ".." in mapped_clean:
                    continue
                for base in (overlays_dir / "assets", overlays_dir / "silo_overlay_images", overlays_dir):
                    cand = (base / mapped_clean).resolve()
                    try:
                        if cand.is_relative_to(safe_root) and cand.is_file():
                            return str(cand)
                    except ValueError:
                        continue

    # 2. Automatic reuse of existing Kometa downloaded icons
    exts = (".png", ".webp")
    slug = re.sub(r"[^a-z0-9]+", "_", val_l).strip("_")
    slug_dash = re.sub(r"[^a-z0-9]+", "-", val_l).strip("-")
    candidates: List[Path] = []
    roots = (
        overlays_dir / "assets",
        overlays_dir / "defaults" / "overlays" / "images",
        overlays_dir,
    )
    if cat_l == "resolution":
        tier = "4k" if ("2160" in val_l or "4k" in val_l or "uhd" in val_l) else ("1080p" if "1080" in val_l else ("720p" if "720" in val_l else ("480p" if ("480" in val_l or "576" in val_l or "sd" in val_l) else slug)))
        for r in roots:
            for ext in exts:
                candidates.append(r / "resolution" / f"{tier}{ext}")
                candidates.append(r / f"{tier}{ext}")
    elif cat_l == "audio_codec":
        codec_names = [slug]
        if "atmos" in val_l:
            codec_names = ["truehd_atmos", "dolby_atmos", "atmos", slug]
        elif "dtsx" in val_l or "dts:x" in val_l:
            codec_names = ["dtsx", slug]
        elif "truehd" in val_l:
            codec_names = ["truehd", slug]
        elif "dts-hd" in val_l or "ma" == val_l:
            codec_names = ["ma", "dts_hd_ma", slug]
        elif "eac3" in val_l or "dd+" in val_l or "plus" in val_l:
            codec_names = ["plus", "eac3", slug]
        elif "ac3" in val_l or "dd" in val_l or "digital" in val_l:
            codec_names = ["digital", "ac3", slug]
        for r in roots:
            for style in ("compact", "standard"):
                for cn in codec_names:
                    for ext in exts:
                        candidates.append(r / "audio_codec" / style / f"{cn}{ext}")
    elif cat_l in ("studio", "network", "streaming", "video_format"):
        folder = "video_format" if cat_l == "video_format" else cat_l
        for r in roots:
            for nm in (val_raw, val_l, slug, slug_dash):
                if not nm:
                    continue
                for ext in exts:
                    candidates.append(r / folder / f"{nm}{ext}")
    elif cat_l == "hdr":
        hdr_names = [val_raw, val_l, slug]
        if "dv" in val_l and "hdr" in val_l:
            hdr_names = ["DV_HDR10+", "DV_HDR10", "dv_hdr", "dvhdr", "hdr"]
        elif "dv" in val_l:
            hdr_names = ["DV", "dv", "dolby_vision"]
        elif "hdr10+" in val_l:
            hdr_names = ["HDR10+", "hdr10plus", "hdr"]
        elif "hdr" in val_l:
            hdr_names = ["HDR", "hdr", "hdr10"]
        for r in roots:
            for nm in hdr_names:
                for ext in exts:
                    candidates.append(r / "resolution" / f"{nm}{ext}")
                    candidates.append(r / f"{nm}{ext}")

    for cand in candidates:
        try:
            if cand.is_file() and cand.resolve().is_relative_to(safe_root):
                return str(cand)
        except ValueError:
            continue
    return None


def build_edge_band_layers_for_item(
    item: Dict[str, Any],
    lib_name: str,
    multi_ratings: Optional[Dict[str, Any]] = None,
    overlays_dir: Optional[Path] = None,
    edge_band_override: Optional[Dict[str, Any]] = None,
    template_type: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Build dynamic top/bottom edge_band compositor layers for a library with edge_band enabled.

    Design credit: Edge Band badge layout concept inspired by Silo.
    """
    eff_type = template_type or str(item.get("media_type") or "movie").lower()
    eb = edge_band_override if isinstance(edge_band_override, dict) else _get_edge_band_config_for_library(lib_name, template_type=eff_type)
    if not eb:
        return []

    separator = str(eb.get("separator") or "|")
    raw_text_color = str(eb.get("text_color") or "").strip()
    custom_text_color = raw_text_color if (raw_text_color.startswith("#") and len(raw_text_color) in (4, 7)) else ""
    sep_color = f"{custom_text_color}70" if (custom_text_color and len(custom_text_color) == 7) else "#FFFFFF70"

    def _tc(default_color: str) -> str:
        return custom_text_color if custom_text_color else default_color

    def _grad_alpha(field_name: str) -> int:
        raw = eb.get(field_name)
        if raw is None:
            return 215
        try:
            return max(0, min(int(round(float(raw))), 255))
        except (TypeError, ValueError):
            return 215

    top_gradient_opacity = _grad_alpha("top_gradient_opacity")
    bottom_gradient_opacity = _grad_alpha("bottom_gradient_opacity")
    raw_item_scales = eb.get("item_scales") if isinstance(eb.get("item_scales"), dict) else {}
    item_scales: Dict[str, float] = {}
    for sk, sv in raw_item_scales.items():
        try:
            pct = max(50, min(int(round(float(sv))), 150))
            if pct != 100:
                item_scales[str(sk).strip().lower()] = pct / 100.0
        except (TypeError, ValueError):
            continue

    flag_direction = str(eb.get("flag_direction") or "horizontal").strip().lower()
    if flag_direction not in ("horizontal", "vertical"):
        flag_direction = "horizontal"
    try:
        flag_overlap = max(0.0, min(float(eb.get("flag_overlap") or 0.0), 0.75))
    except (TypeError, ValueError):
        flag_overlap = 0.0
    use_kometa_icons = bool(eb.get("use_kometa_icons", True))
    fsk_fallback = bool(eb.get("fsk_fallback", False))
    icon_map = eb.get("icon_map") if isinstance(eb.get("icon_map"), dict) else {}

    def _maybe_icon(cat: str, val: str, fallback_text: str, color: str = "#FFFFFF") -> List[Dict[str, Any]]:
        if use_kometa_icons or icon_map:
            ic_path = _resolve_edge_band_value_icon(
                overlays_dir,
                cat,
                val,
                icon_map=icon_map,
                fsk_fallback=fsk_fallback,
            )
            if ic_path and (use_kometa_icons or any(k in icon_map for k in (f"{cat}:{val}", f"{cat}:{val.lower()}", val, val.lower()))):
                return [{"kind": "image", "path": ic_path}]
        return [{"kind": "text", "text": fallback_text, "color": _tc(color)}]
    rating_sources = [str(s).strip().lower() for s in (eb.get("rating_sources") or ["imdb", "tmdb"])]
    is_movie = str(item.get("media_type") or "movie").lower() == "movie"

    def _fmt_runtime(mins_val: Any) -> str:
        try:
            m = int(round(float(mins_val)))
        except (TypeError, ValueError):
            return ""
        if m <= 0:
            return ""
        h, rem = divmod(m, 60)
        if h > 0 and rem > 0:
            return f"{h}h {rem}m"
        if h > 0:
            return f"{h}h"
        return f"{rem}m"

    def _fmt_audio(codec_val: Any) -> str:
        raw = str(codec_val or "").strip().lower()
        if not raw:
            return ""
        mapping = [
            ("truehd_atmos", "ATMOS"),
            ("dolby_atmos", "ATMOS"),
            ("plus_atmos", "ATMOS"),
            ("atmos", "ATMOS"),
            ("dtsx", "DTS:X"),
            ("dts:x", "DTS:X"),
            ("truehd", "TRUEHD"),
            ("dts-hd", "DTS-HD"),
            ("ma", "DTS-HD"),
            ("eac3", "DD+"),
            ("plus", "DD+"),
            ("ac3", "DD 5.1"),
            ("digital", "DD"),
            ("flac", "FLAC"),
            ("pcm", "PCM"),
            ("opus", "OPUS"),
            ("aac", "AAC"),
            ("dts", "DTS"),
        ]
        for token, label in mapping:
            if token in raw:
                return label
        return raw.upper()[:10]

    def _resolve_key(key: str) -> List[Dict[str, Any]]:
        k = str(key).strip().lower()
        if k == "resolution":
            res = str(item.get("resolution") or "").strip().upper()
            if not res:
                return []
            if "2160" in res or "4K" in res or "UHD" in res:
                return _maybe_icon("resolution", "4K", "4K", "#FFFFFF")
            if "1080" in res:
                return _maybe_icon("resolution", "1080p", "1080P", "#FFFFFF")
            if "720" in res:
                return _maybe_icon("resolution", "720p", "720P", "#FFFFFF")
            if "480" in res or "576" in res or "SD" in res:
                return _maybe_icon("resolution", "480p", "SD", "#FFFFFF")
            return _maybe_icon("resolution", res, res, "#FFFFFF")
        if k == "hdr":
            if item.get("has_dolby_vision") and item.get("has_hdr"):
                return _maybe_icon("hdr", "DV HDR", "DV HDR", "#93C5FD")
            if item.get("has_dolby_vision"):
                return _maybe_icon("hdr", "DV", "DV", "#93C5FD")
            if item.get("has_hdr"):
                return _maybe_icon("hdr", "HDR", "HDR", "#FCD34D")
            return []
        if k in ("resolution_hdr", "resolution_hdr_audio"):
            res_raw = str(item.get("resolution") or "").strip().upper()
            if not res_raw:
                return []
            if "2160" in res_raw or "4K" in res_raw or "UHD" in res_raw:
                tier_silo, tier_disp = "2160p", "4K"
            elif "1080" in res_raw:
                tier_silo, tier_disp = "1080p", "1080P"
            elif "720" in res_raw:
                tier_silo, tier_disp = "720p", "720P"
            elif "480" in res_raw or "576" in res_raw or "SD" in res_raw:
                tier_silo, tier_disp = "480p", "SD"
            else:
                tier_silo, tier_disp = res_raw.lower(), res_raw
            has_dv = bool(item.get("has_dolby_vision"))
            has_hdr = bool(item.get("has_hdr"))
            hdr_tag = "DV HDR" if (has_dv and has_hdr) else ("DV" if has_dv else ("HDR" if has_hdr else ""))
            audio_disp = _fmt_audio(item.get("audio_codec")) if k == "resolution_hdr_audio" else ""
            # Try exact combined keys in imported Silo icon_map (most specific first)
            cand_vals: List[str] = []
            if k == "resolution_hdr_audio" and audio_disp:
                for base_t in (tier_silo, tier_disp):
                    if has_dv and has_hdr:
                        cand_vals.extend([f"{base_t} DV HDR10+ {audio_disp}", f"{base_t} DV HDR10 {audio_disp}", f"{base_t} DV HDR {audio_disp}"])
                    elif has_dv:
                        cand_vals.append(f"{base_t} DV {audio_disp}")
                    elif has_hdr:
                        cand_vals.extend([f"{base_t} HDR10+ {audio_disp}", f"{base_t} HDR10 {audio_disp}", f"{base_t} HDR {audio_disp}"])
                    cand_vals.append(f"{base_t} {audio_disp}")
            for base_t in (tier_silo, tier_disp):
                if has_dv and has_hdr:
                    cand_vals.extend([f"{base_t} DV HDR10+", f"{base_t} DV HDR10", f"{base_t} DV HDR", f"{base_t} DV", f"{base_t} HDR10+", f"{base_t} HDR10", f"{base_t} HDR"])
                elif has_dv:
                    cand_vals.append(f"{base_t} DV")
                elif has_hdr:
                    cand_vals.extend([f"{base_t} HDR10+", f"{base_t} HDR10", f"{base_t} HDR", f"{base_t} HLG"])
                cand_vals.append(base_t)
            if icon_map:
                icon_map_lower = {str(mk).strip().lower(): mv for mk, mv in icon_map.items()}
                safe_root = overlays_dir.resolve() if overlays_dir else None
                for cv in cand_vals:
                    for lk in (f"resolution:{cv}", f"{k}:{cv}", cv):
                        mapped = icon_map.get(lk)
                        if mapped is None:
                            mapped = icon_map_lower.get(lk.lower())
                        if mapped and isinstance(mapped, str) and overlays_dir and safe_root:
                            mapped_raw = mapped.strip()
                            mapped_clean = (
                                mapped_raw.replace("\\", "/").split("/")[-1]
                                if mapped_raw.startswith("/") or (len(mapped_raw) > 2 and mapped_raw[1] == ":")
                                else mapped_raw.lstrip("/\\")
                            )
                            if not mapped_clean or ".." in mapped_clean:
                                continue
                            for base_d in (overlays_dir / "assets", overlays_dir / "silo_overlay_images", overlays_dir):
                                cand_p = (base_d / mapped_clean).resolve()
                                try:
                                    if cand_p.is_relative_to(safe_root) and cand_p.is_file():
                                        # If audio was requested in combined key but icon didn't include audio, append audio badge (using icon_map!)
                                        if k == "resolution_hdr_audio" and audio_disp and audio_disp.lower() not in lk.lower():
                                            return [{"kind": "image", "path": str(cand_p)}] + _maybe_icon("audio_codec", str(item.get("audio_codec") or audio_disp), audio_disp, "#E2E8F0")
                                        return [{"kind": "image", "path": str(cand_p)}]
                                except ValueError:
                                    continue
            combined_txt = " ".join(p for p in (tier_disp, hdr_tag, audio_disp) if p)
            return [{"kind": "text", "text": combined_txt, "color": _tc("#FFFFFF")}]
        if k == "audio_codec":
            txt = _fmt_audio(item.get("audio_codec"))
            return _maybe_icon("audio_codec", str(item.get("audio_codec") or txt), txt, "#E2E8F0") if txt else []
        if k == "video_format":
            vf = str(item.get("video_source") or item.get("video_format") or "").strip().upper()
            if not vf or vf == "UNKNOWN":
                return []
            return _maybe_icon("video_format", vf, vf, "#CBD5E1")
        if k == "edition":
            ed = str(item.get("edition") or "").strip().upper()
            return [{"kind": "text", "text": ed, "color": _tc("#FDE68A")}] if ed else []
        if k == "aspect_ratio":
            ar = str(item.get("aspect_ratio") or "").strip()
            if not ar:
                return []
            try:
                num = float(ar)
                ar_txt = f"{num:.2f}:1"
            except (TypeError, ValueError):
                ar_txt = ar
            return [{"kind": "text", "text": ar_txt, "color": _tc("#CBD5E1")}]
        if k == "year":
            yr = str(item.get("year") or "").strip()
            return [{"kind": "text", "text": yr, "color": _tc("#E2E8F0")}] if yr else []
        if k == "language_count":
            langs = item.get("audio_languages") or []
            if isinstance(langs, str):
                langs = [x.strip() for x in langs.split(",") if x.strip()]
            cnt = len([l for l in langs if str(l).strip()])
            return [{"kind": "text", "text": f"{cnt} AUDIO", "color": _tc("#BAE6FD")}] if cnt >= 2 else []
        if k == "subtitle_languages":
            subs = item.get("subtitle_languages") or []
            if isinstance(subs, str):
                subs = [x.strip() for x in subs.split(",") if x.strip()]
            sub_codes = [str(l).strip().lower()[:2] for l in subs if str(l).strip()][:4]
            if not sub_codes:
                return []
            sub_flag_paths = _resolve_edge_band_flag_paths(overlays_dir, sub_codes)
            if sub_flag_paths:
                return [{"kind": "flags", "paths": sub_flag_paths, "gap": 8, "direction": flag_direction, "overlap": flag_overlap}]
            return [{"kind": "text", "text": "SUB " + " ".join(c.upper() for c in sub_codes), "color": _tc("#CBD5E1")}]
        if k == "studio":
            st_val = str(item.get("studio") or "").strip()
            return _maybe_icon("studio", st_val, st_val.upper()[:18], "#E2E8F0") if st_val else []
        if k == "network":
            net_val = item.get("network")
            if not net_val and isinstance(item.get("networks"), list) and item["networks"]:
                net_val = item["networks"][0]
            net_txt = str(net_val or "").strip()
            return _maybe_icon("network", net_txt, net_txt.upper()[:18], "#E2E8F0") if net_txt else []
        if k == "streaming":
            sp = item.get("streaming_providers") or []
            if isinstance(sp, list) and sp:
                first = sp[0]
                sp_name = first.get("name") or first.get("provider_name") if isinstance(first, dict) else first
                sp_txt = str(sp_name or "").strip()
                return _maybe_icon("streaming", sp_txt, sp_txt.upper()[:18], "#93C5FD") if sp_txt else []
            return []
        if k == "audio_languages":
            langs = item.get("audio_languages") or []
            if isinstance(langs, str):
                langs = [x.strip() for x in langs.split(",") if x.strip()]
            norm_codes = [str(l).strip().lower()[:2] for l in langs if str(l).strip()][:4]
            if not norm_codes:
                return []
            flag_paths = _resolve_edge_band_flag_paths(overlays_dir, norm_codes)
            if flag_paths:
                return [{
                    "kind": "flags",
                    "paths": flag_paths,
                    "gap": 8,
                    "direction": flag_direction,
                    "overlap": flag_overlap,
                }]
            return [{"kind": "text", "text": " ".join(c.upper() for c in norm_codes), "color": _tc("#E2E8F0")}]
        if k == "age_rating":
            cr_raw = str(item.get("content_rating") or "").strip()
            if not cr_raw:
                return []
            cr_upper = cr_raw.upper()
            cr_disp = "NR" if cr_upper in ("DE/NOT RATED", "NOT RATED", "UNRATED", "DE/UNRATED", "DE/NR") else cr_upper
            return _maybe_icon("content_rating", cr_raw, cr_disp, "#E2E8F0")
        if k == "runtime":
            rt = _fmt_runtime(item.get("runtime_mins"))
            return [{"kind": "text", "text": rt, "color": _tc("#FFFFFF")}] if rt else []
        if k == "status":
            if is_movie:
                return []
            st = str(item.get("status") or "").strip().upper()
            if not st:
                return []
            st_color = "#4ADE80" if "RETURN" in st or "AIR" in st or "CONTINU" in st else ("#F87171" if "CANCEL" in st else "#FBBF24")
            return [{"kind": "text", "text": st, "color": _tc(st_color)}]
        if k == "ratings":
            ratings_map = multi_ratings if isinstance(multi_ratings, dict) else (item.get("ratings") if isinstance(item.get("ratings"), dict) else {})
            out: List[Dict[str, Any]] = []
            meta = {
                "imdb": ("IMDb", "#F5C518", ("imdb_rating", "imdb")),
                "tmdb": ("TMDb", "#38BDF8", ("tmdb_rating", "tmdb")),
                "tomatoes": ("RT", "#EF4444", ("rt_critic_rating", "tomatoes", "rt")),
                "tomatoesaudience": ("RT%", "#FB923C", ("rt_audience_rating", "tomatoesaudience", "rt_audience")),
                "metacritic": ("MC", "#FACC15", ("metacritic_rating", "metacritic")),
                "trakt": ("Trakt", "#EC4899", ("trakt_rating", "trakt")),
                "letterboxd": ("LB", "#22C55E", ("letterboxd_rating", "letterboxd")),
                "mdblist": ("MDB", "#A78BFA", ("mdblist_rating", "mdblist")),
            }
            for src in rating_sources:
                info = meta.get(src)
                if not info:
                    continue
                lbl, lbl_col, keys = info
                val = None
                for rk in keys:
                    if ratings_map.get(rk) not in (None, "", 0, "0"):
                        val = ratings_map.get(rk)
                        break
                    if item.get(rk) not in (None, "", 0, "0"):
                        val = item.get(rk)
                        break
                if val is None:
                    continue
                score_num = None
                try:
                    num = float(val)
                    score_num = num * 100.0 if (src in ("tomatoes", "tomatoesaudience") and num <= 1.0) else num
                    score_txt = f"{int(round(score_num))}%" if src in ("tomatoes", "tomatoesaudience", "metacritic") and score_num > 10 else f"{num:.1f}"
                except (TypeError, ValueError):
                    score_txt = str(val).strip()
                if score_txt:
                    icon_path = _resolve_edge_band_value_icon(
                        overlays_dir, "ratings", src, icon_map=icon_map
                    ) if icon_map else None
                    if not icon_path:
                        icon_path = _resolve_edge_band_rating_icon(overlays_dir, src, score_num)
                    out.append({
                        "kind": "rating",
                        "label": lbl,
                        "label_color": lbl_col,
                        "score": score_txt,
                        "score_color": _tc("#FFFFFF"),
                        **({"icon_path": icon_path} if icon_path else {}),
                    })
            return out
        return []

    layers: List[Dict[str, Any]] = []
    top_align = str(eb.get("top_align") or "left").strip().lower()
    if top_align not in ("left", "center", "right"):
        top_align = "left"
    bottom_align = str(eb.get("bottom_align") or "center").strip().lower()
    if bottom_align not in ("left", "center", "right"):
        bottom_align = "center"
    bottom_rows = 2 if str(eb.get("bottom_rows") or 1) == "2" else 1
    try:
        top_scale = max(50, min(int(round(float(eb.get("top_scale") or 100))), 180))
    except (TypeError, ValueError):
        top_scale = 100
    try:
        bottom_scale = max(50, min(int(round(float(eb.get("bottom_scale") or 100))), 180))
    except (TypeError, ValueError):
        bottom_scale = 100
    def _normalize_row_specs(raw_rows: Any, fallback_items: Any, fallback_align: str, fallback_scale: int, legacy_max_rows: int = 1) -> List[Dict[str, Any]]:
        if isinstance(raw_rows, list) and raw_rows:
            out_rows: List[Dict[str, Any]] = []
            for r in raw_rows:
                if not isinstance(r, dict):
                    continue
                r_items = [str(k).strip().lower() for k in (r.get("items") or []) if str(k).strip()]
                if not r_items:
                    continue
                r_align = str(r.get("align") or fallback_align).strip().lower()
                if r_align not in ("left", "center", "right"):
                    r_align = fallback_align
                try:
                    r_scale = max(50, min(int(round(float(r.get("scale") or fallback_scale))), 180))
                except (TypeError, ValueError):
                    r_scale = fallback_scale
                try:
                    r_offset_x = max(-500, min(int(round(float(r.get("offset_x") or 0))), 500))
                except (TypeError, ValueError):
                    r_offset_x = 0
                try:
                    r_offset_y = max(-500, min(int(round(float(r.get("offset_y") or 0))), 500))
                except (TypeError, ValueError):
                    r_offset_y = 0
                out_rows.append({"items": r_items, "align": r_align, "scale": r_scale, "offset_x": r_offset_x, "offset_y": r_offset_y, "max_rows": 1})
            if out_rows:
                return out_rows
        f_items = [str(k).strip().lower() for k in (fallback_items or []) if str(k).strip()]
        if f_items:
            return [{"items": f_items, "align": fallback_align, "scale": fallback_scale, "offset_x": 0, "offset_y": 0, "max_rows": legacy_max_rows}]
        return []

    edge_row_defs = [
        ("top", _normalize_row_specs(eb.get("top_rows"), eb.get("top_items"), top_align, top_scale, 1)),
        ("bottom", _normalize_row_specs(eb.get("bottom_rows_cfg"), eb.get("bottom_items"), bottom_align, bottom_scale, bottom_rows)),
    ]
    row_gap_px = 14
    for edge_name, row_specs in edge_row_defs:
        resolved_rows: List[Tuple[Dict[str, Any], List[Dict[str, Any]], int]] = []
        for spec in row_specs:
            resolved_items: List[Dict[str, Any]] = []
            for key in spec["items"]:
                k_items = _resolve_key(key)
                k_scale = item_scales.get(str(key).strip().lower(), 1.0)
                if abs(k_scale - 1.0) > 0.01:
                    k_items = [{**it, "scale": round(k_scale, 3)} for it in k_items]
                resolved_items.extend(k_items)
            if resolved_items:
                sf = spec["scale"] / 100.0
                est_item_h = max(20, int(round(42 * sf)))
                resolved_rows.append((spec, resolved_items, est_item_h))
        if not resolved_rows:
            continue

        base_pad_y = 26
        total_stack_h = sum(h for _, _, h in resolved_rows) + row_gap_px * (len(resolved_rows) - 1)
        full_band_h = max(135, total_stack_h + base_pad_y + 44)

        if edge_name == "top":
            cur_pad_y = base_pad_y
            for idx, (spec, resolved_items, est_item_h) in enumerate(resolved_rows):
                sf = spec["scale"] / 100.0
                layers.append({
                    "type": "edge_band",
                    "name": f"edge_band_top_r{idx + 1}" if len(resolved_rows) > 1 else "edge_band_top",
                    "edge": "top",
                    "align": spec["align"],
                    "max_rows": spec["max_rows"],
                    "band_height": full_band_h if idx == 0 else max(60, est_item_h + cur_pad_y),
                    "gradient_opacity": top_gradient_opacity if idx == 0 else 0,
                    "padding_x": 36,
                    "padding_y": cur_pad_y,
                    "offset_x": spec["offset_x"],
                    "offset_y": spec["offset_y"],
                    "gap": max(8, int(round(20 * sf))),
                    "item_height": est_item_h,
                    "font_size": max(18, int(round(36 * sf))),
                    "separator": separator,
                    "separator_color": sep_color,
                    "shadow": True,
                    "items": resolved_items,
                })
                cur_pad_y += est_item_h + row_gap_px
        else:
            offsets_from_bottom: List[int] = [0] * len(resolved_rows)
            acc = base_pad_y
            for idx in range(len(resolved_rows) - 1, -1, -1):
                offsets_from_bottom[idx] = acc
                acc += resolved_rows[idx][2] + row_gap_px
            for idx, (spec, resolved_items, est_item_h) in enumerate(resolved_rows):
                sf = spec["scale"] / 100.0
                pad_y = offsets_from_bottom[idx]
                layers.append({
                    "type": "edge_band",
                    "name": f"edge_band_bottom_r{idx + 1}" if len(resolved_rows) > 1 else "edge_band_bottom",
                    "edge": "bottom",
                    "align": spec["align"],
                    "max_rows": spec["max_rows"],
                    "band_height": full_band_h if idx == 0 else max(60, est_item_h + pad_y),
                    "gradient_opacity": bottom_gradient_opacity if idx == 0 else 0,
                    "padding_x": 36,
                    "padding_y": pad_y,
                    "offset_x": spec["offset_x"],
                    "offset_y": spec["offset_y"],
                    "gap": max(8, int(round(20 * sf))),
                    "item_height": est_item_h,
                    "font_size": max(18, int(round(36 * sf))),
                    "separator": separator,
                    "separator_color": sep_color,
                    "shadow": True,
                    "items": resolved_items,
                })
    return layers


def _get_silo_icon_map_for_overlays() -> Dict[str, str]:
    """Return merged Silo value->icon mapping from visual_config.json (cached by mtime)."""
    try:
        from dynamic_overlays_service import get_visual_config_file
        cfg_path = get_visual_config_file(for_writing=False)
        if not cfg_path or not cfg_path.is_file():
            return {}
        mtime = cfg_path.stat().st_mtime
        if _EDGE_BAND_CFG_CACHE["mtime"] != mtime:
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
            libs = data.get("libraries") if isinstance(data, dict) and isinstance(data.get("libraries"), dict) else {}
            _EDGE_BAND_CFG_CACHE["mtime"] = mtime
            _EDGE_BAND_CFG_CACHE["libs"] = {str(k).strip().lower(): v for k, v in libs.items() if isinstance(v, dict)}
        merged: Dict[str, str] = {}
        for lib_cfg in _EDGE_BAND_CFG_CACHE["libs"].values():
            if not isinstance(lib_cfg, dict):
                continue
            sm = lib_cfg.get("silo_icon_map")
            if isinstance(sm, dict):
                merged.update(sm)
            eb = lib_cfg.get("edge_band")
            if isinstance(eb, dict) and isinstance(eb.get("icon_map"), dict):
                merged.update(eb["icon_map"])
            by_t = lib_cfg.get("edge_band_by_type")
            if isinstance(by_t, dict):
                for tv in by_t.values():
                    if isinstance(tv, dict) and isinstance(tv.get("icon_map"), dict):
                        merged.update(tv["icon_map"])
        return merged
    except Exception:
        return {}


def _build_combined_resolution_keys(item_metadata: Dict[str, Any]) -> List[str]:
    """Build exact Silo-style combined resolution+HDR lookup keys (most specific first)."""
    res_raw = str(item_metadata.get("resolution") or "").strip().lower()
    if "4k" in res_raw or "2160" in res_raw or "uhd" in res_raw:
        tier = "2160p"
    elif "1080" in res_raw:
        tier = "1080p"
    elif "720" in res_raw:
        tier = "720p"
    elif "576" in res_raw:
        tier = "576p"
    elif "480" in res_raw or "sd" in res_raw:
        tier = "480p"
    else:
        return []
    has_dv = bool(item_metadata.get("has_dolby_vision")) or "dv" in res_raw
    has_hdr10p = "hdr10+" in res_raw or "hdr10plus" in res_raw or bool(item_metadata.get("has_hdr10_plus"))
    has_hlg = "hlg" in res_raw or bool(item_metadata.get("has_hlg"))
    has_hdr = bool(item_metadata.get("has_hdr")) or "hdr" in res_raw
    keys: List[str] = []
    if has_dv and has_hdr10p:
        keys.append(f"{tier} DV HDR10+")
    if has_dv and has_hdr:
        keys.append(f"{tier} DV HDR10")
    if has_dv:
        keys.append(f"{tier} DV")
    if has_hdr10p:
        keys.append(f"{tier} HDR10+")
    if has_hlg:
        keys.append(f"{tier} HLG")
    if has_hdr:
        keys.append(f"{tier} HDR10")
        keys.append(f"{tier} HDR")
    keys.append(tier)
    return keys


def build_overlay_layers_for_item(
    item_metadata: Dict[str, Any],
    library_rules: List[Dict[str, Any]],
    overlays_dir: Path,
    is_landscape: bool = False
) -> List[Dict[str, Any]]:
    """
    Constructs in-memory overlay layers for an individual media item based on active
    overlay configuration rules and item attributes (languages, commonsense, runtime, status, etc.).
    Uses the OverlayConfigEngine to resolve templates, queues, groups,
    and conditionals with high precision.
    """
    codec_titles = {
        "truehd_atmos": "TrueHD Atmos", "plus_atmos": "EAC3 Atmos", "dolby_atmos": "Dolby Atmos",
        "dtsx": "DTS:X", "ma": "DTS-HD MA", "hra": "DTS-HD HRA", "plus": "EAC3", "digital": "AC3"
    }

    library_rules = [rule for rule in library_rules if isinstance(rule, dict) and matches_artwork_type(rule, item_metadata)]
    codec_key = str(item_metadata.get("audio_codec") or "").strip().lower()
    if codec_key in codec_titles and not item_metadata.get("audio_track_title"):
        item_metadata = {**item_metadata, "audio_track_title": codec_titles[codec_key]}
    item_level = "backdrop" if item_metadata.get("is_backdrop") else (
        "season" if item_metadata.get("is_season") else (
            "episode" if item_metadata.get("is_episode") or item_metadata.get("media_type") == "episode" else (
                "show" if item_metadata.get("media_type") == "show" else "movie"
            )
        )
    )
    rating_rules = [rule for rule in library_rules if isinstance(rule, dict) and str(rule.get("default", "")).lower() in ("ratings", "rating")]
    single_rules = [rule for rule in library_rules if isinstance(rule, dict) and rule.get("default") == "single_rating"]
    resolution_rules = [rule for rule in library_rules if isinstance(rule, dict) and rule.get("default") == "resolution"]
    streaming_rules = [rule for rule in library_rules if isinstance(rule, dict) and str(rule.get("default", "")).lower() == "streaming"]
    native_rating_layers = []
    for rule in single_rules:
        variables = rule.get("template_variables") or {}
        target = str(variables.get("builder_level", "all")).lower()
        if target not in ("all", item_level):
            continue
        score = item_metadata.get("audience_rating") or item_metadata.get("rating")
        single_layers = build_multi_rating_layers(
            {"imdb": score} if score is not None else {},
            {**variables, "sources": ["imdb"], "theme": variables.get("theme", "score")},
            canvas_type="landscape" if is_landscape else "portrait",
            assets_dir=overlays_dir / "assets" / "rating", fonts_dir=overlays_dir / "fonts"
        )
        for layer in single_layers:
            layer.update({"name": "single_rating", "type": "text", "image_path": None})
            for key in ("back_width", "back_height", "back_align", "score_size_mode", "score_width", "score_position", "score_alignment"):
                layer.pop(key, None)
        native_rating_layers.extend(single_layers)
    for rule in resolution_rules:
        variables = rule.get("template_variables") or {}
        target = str(variables.get("builder_level", "all")).lower()
        if target not in ("all", item_level) and not (item_level == "backdrop" and target in ("movie", "show")):
            continue
        resolution = str(item_metadata.get("resolution") or "").strip().lower()
        if resolution in ("", "none", "off", "unknown"):
            continue
        tier = next((name for name, terms in (
            ("4k", ("4k", "2160", "3840", "uhd")), ("1080p", ("1080", "fhd")),
            ("720p", ("720",)), ("576p", ("576", "pal")), ("480p", ("480", "sd", "ntsc"))
        ) if any(term in resolution for term in terms)), None)
        if tier is None:
            continue
        has_dv = bool(item_metadata.get("has_dolby_vision"))
        has_hdr = bool(item_metadata.get("has_hdr"))
        allowed_variant = _resolve_allowed_resolution_variant(variables, tier, has_dv, has_hdr)
        if allowed_variant is None:
            continue
        if variables.get("mode") == "banner" and not is_landscape:
            banner_assets = {
                "4k": ("4K_banner.png", "4K ULTRA HD"),
                "1080p": ("1080p_banner.png", "1080P FULL HD"),
                "720p": ("720p_banner.png", "720P HD"),
                "576p": ("576p_banner.png", "576P SD"),
                "480p": ("480p_banner.png", "480P SD"),
            }
            banner_filename, banner_text = banner_assets[tier]
            selected_asset = variables.get(f"file_{tier}")
            if selected_asset:
                asset_path = Path(str(selected_asset))
                artwork = asset_path if asset_path.is_absolute() else overlays_dir / "assets" / asset_path
            else:
                artwork = next((path for path in (overlays_dir / "assets" / banner_filename, overlays_dir.parent / banner_filename) if path.exists()), None)
            banner = {"name": "resolution_banner", "horizontal_align": "center", "horizontal_offset": 0, "vertical_align": "top", "vertical_offset": 0}
            if artwork:
                banner.update({"type": "image", "image_path": str(artwork), "scale_width": PORTRAIT_DIM[0]})
            else:
                banner.update({"type": "text", "text": banner_text, "font_size": 54, "font_color": "#FFFFFF",
                               "back_color": "#111111EE", "back_width": PORTRAIT_DIM[0], "back_height": 100})
                font_path = overlays_dir / "fonts" / "Inter-Bold.ttf"
                if font_path.exists():
                    banner["font_path"] = str(font_path)
            native_rating_layers.append(banner)
        else:
            variant = allowed_variant
            badge_dir = overlays_dir / "assets" / "resolution"
            selected_asset = variables.get(f"file_{tier}")
            fallback_artwork = None
            engine = _get_overlay_config_engine(overlays_dir)
            if selected_asset:
                asset_path = Path(str(selected_asset))
                artwork = engine.resolve_image_path(str(selected_asset)) or (asset_path if asset_path.is_absolute() else overlays_dir / "assets" / asset_path)
            else:
                base_artwork = engine.resolve_image_path(f"resolution/{tier}.png") or badge_dir / f"{tier}.png"
                if variant:
                    artwork = engine.resolve_image_path(f"resolution/{tier}{variant}.png")
                    if artwork is None:
                        artwork = base_artwork
                    else:
                        fallback_artwork = base_artwork
                else:
                    artwork = base_artwork
            res_layer = {
                "name": "resolution", "type": "image", "image_path": str(artwork),
                "horizontal_align": variables.get("horizontal_align") or variables.get("horizontal_position") or "left",
                "vertical_align": variables.get("vertical_align") or variables.get("vertical_position") or "top",
                "horizontal_offset": int(variables.get("horizontal_offset", 15)), "vertical_offset": int(variables.get("vertical_offset", 15)),
                "back_color": variables.get("back_color", "#00000099"), "back_radius": int(variables.get("back_radius", 15)),
                "back_width": int(variables.get("back_width") or (260 if is_landscape else 245)),
                "back_height": int(variables.get("back_height") or (85 if is_landscape else 95)),
                "back_align": variables.get("back_align") or "center",
                "back_padding": int(variables.get("back_padding", 0)),
                "fit_to_box": True,
            }
            explicit_scale_height = variables.get("scale_height")
            if explicit_scale_height is not None:
                res_layer["scale_height"] = int(explicit_scale_height)
            elif not selected_asset:
                res_layer["scale_height"] = 55
            if fallback_artwork and str(fallback_artwork) != str(artwork):
                res_layer["fallback_image_path"] = str(fallback_artwork)
            native_rating_layers.append(res_layer)
    for rule in rating_rules:
        variables = rule.get("template_variables") or {}
        target = str(variables.get("builder_level", "all")).lower()
        if target not in ("all", item_level) and not (item_level == "backdrop" and target in ("movie", "show")):
            continue
        native_rating_layers.extend(build_multi_rating_layers(
            ratings=item_metadata.get("multi_ratings") or {},
            dyn_settings={**get_dynamic_overlays_settings(), **variables},
            canvas_type="landscape" if is_landscape else "portrait",
            assets_dir=overlays_dir / "assets" / "rating",
            fonts_dir=overlays_dir / "fonts"
        ))
    for rule in streaming_rules:
        variables = rule.get("template_variables") or {}
        target = str(variables.get("builder_level", "show" if item_level == "show" else "movie")).lower()
        if target in ("all", item_level) or (item_level == "backdrop" and target in ("movie", "show")):
            native_rating_layers.extend(build_streaming_layers(item_metadata, variables, overlays_dir))
    aggregated_parent = bool(item_metadata.get("_aggregated_episode_streams")) and item_level in ("show", "season", "backdrop")
    native_language_layers = []
    native_parent_stream_layers = []
    flag_assets_dir = overlays_dir / "assets"

    def _parse_overlay_limit(value: Any, default: int = 5) -> int:
        try:
            return max(0, int(value))
        except (TypeError, ValueError):
            return default

    def resolve_parent_flag(code, variables):
        norm_code = normalize_language_tag(code) or str(code).strip().lower()
        style = "round" if str(variables.get("style", "round")).lower() == "round" else "square"
        engine = _get_overlay_config_engine(overlays_dir)

        explicit_asset = variables.get(f"file_{norm_code}") or variables.get(f"file_{code}")
        if explicit_asset:
            return engine.resolve_image_path(explicit_asset) or (flag_assets_dir / str(explicit_asset))

        custom_flag = engine.resolve_custom_flag_path(norm_code, style)
        if custom_flag:
            return custom_flag

        regional_stem = REGIONAL_LANGUAGE_FLAGS.get(norm_code)
        if regional_stem:
            filename = f"{regional_stem}.png"
        else:
            filename = LANGUAGE_TO_FLAG_MAP.get(norm_code)
            if not filename:
                if "-" in norm_code:
                    region = norm_code.split("-", 1)[1]
                    filename = f"{region}.png" if len(region) == 2 and region.isalpha() else f"{norm_code}.png"
                else:
                    filename = f"{norm_code}.png"
        return engine.resolve_image_path(f"flag/{style}/{filename}") or flag_assets_dir / "flag" / style / filename

    engine_rules = []
    for rule in library_rules:
        if rule in rating_rules or rule in single_rules or rule in resolution_rules or rule in streaming_rules:
            continue
        if aggregated_parent and isinstance(rule, dict) and str(rule.get("default", "")).lower() in ("languages", "audio_codec"):
            continue
        if aggregated_parent and isinstance(rule, dict) and str(rule.get("default", "")).lower() == "languages":
            continue
        engine_rules.append(rule)

    if aggregated_parent:
        claimed_audio_by_engine: set = set()
        claimed_sub_by_engine: set = set()
        if engine_rules:
            try:
                claimed_audio_by_engine, claimed_sub_by_engine = _get_overlay_config_engine(overlays_dir).get_claimed_language_tags(
                    item_metadata, engine_rules
                )
            except Exception:
                claimed_audio_by_engine, claimed_sub_by_engine = set(), set()

        for rule in library_rules:
            if not isinstance(rule, dict) or str(rule.get("default", "")).lower() != "languages":
                continue
            variables = rule.get("template_variables") or {}
            target = str(variables.get("builder_level", "episode")).lower()
            target_level = item_metadata.get("media_type") if item_level == "backdrop" else item_level
            if target not in ("all", target_level):
                continue
            subtitle_rule = str(variables.get("use_subtitles", False)).lower() in ("true", "1")
            item_tags = get_item_language_tags(item_metadata, is_subtitle=subtitle_rule)
            allowed = [t for t in (normalize_language_tag(code) for code in variables.get("languages", ["de", "en", "ja", "zh", "ko"])) if t]
            external_claimed = claimed_sub_by_engine if subtitle_rule else claimed_audio_by_engine
            claimed_in_rule = {
                tag for a in allowed if "-" in a
                for tag in item_tags if tag == a or tag.startswith(f"{a}-")
            } | external_claimed
            selected = []
            for tag in item_tags:
                matched_code = next((c for c in allowed if "-" in c and (tag == c or tag.startswith(f"{c}-"))), None)
                if matched_code is None and tag not in claimed_in_rule:
                    matched_code = next((c for c in allowed if "-" not in c and _language_target_matches(c, [tag])), None)
                if matched_code and matched_code not in selected:
                    selected.append(matched_code)
            if not item_metadata.get("_language_order_precomputed"):
                priority = {code: index for index, code in enumerate(allowed)}
                selected.sort(key=priority.__getitem__)
            if item_level in ("show", "season") and variables.get("parent_language_mode", "preferred_then_frequency") == "preferred_then_frequency" and allowed and allowed[0] in selected:
                selected.remove(allowed[0])
                selected.insert(0, allowed[0])
            selected = selected[:_parse_overlay_limit(variables.get("overlay_limit", 5), 5)]
            display_priority = {code: index for index, code in enumerate(allowed)}
            selected.sort(key=display_priority.__getitem__)
            horizontal_align = variables.get("horizontal_align") or variables.get("horizontal_position", "left")
            vertical_align = variables.get("vertical_align") or variables.get("vertical_position", "bottom")
            horizontal_offset = int(variables.get("horizontal_offset", 48))
            vertical_offset = int(variables.get("vertical_offset", 37))
            hide_text = str(variables.get("hide_text", True)).lower() in ("true", "1")
            font_file = None
            if not hide_text:
                if variables.get("font"):
                    f_cand = Path(variables["font"])
                    if f_cand.exists():
                        font_file = str(f_cand)
                    else:
                        for fd in (overlays_dir / "fonts", PROJECT_ROOT / "Overlayfiles" / "dynamic_overlays" / "fonts"):
                            if (fd / f_cand.name).exists():
                                font_file = str(fd / f_cand.name)
                                break
                if not font_file:
                    try:
                        from overlay_engine import get_candidate_font_dirs
                        for cand_dir in get_candidate_font_dirs():
                            cand_f = cand_dir / "Inter-Bold.ttf"
                            if cand_f.exists():
                                font_file = str(cand_f)
                                break
                    except Exception:
                        pass
                if not font_file:
                    for cand_f in [overlays_dir / "fonts" / "Inter-Bold.ttf", PROJECT_ROOT / "Overlayfiles" / "dynamic_overlays" / "fonts" / "Inter-Bold.ttf"]:
                        if cand_f.exists():
                            font_file = str(cand_f)
                            break
                    if not font_file:
                        font_file = "Inter-Bold.ttf"

            for index, code in enumerate(selected):
                position_index = len(selected) - index - 1 if vertical_align == "bottom" else index
                if hide_text:
                    native_language_layers.append({
                        "name": f"language_flag_{code}",
                        "type": "image",
                        "image_path": str(resolve_parent_flag(code, variables)),
                        "horizontal_align": horizontal_align,
                        "horizontal_offset": horizontal_offset,
                        "vertical_align": vertical_align,
                        "vertical_offset": vertical_offset + position_index * 61,
                    })
                else:
                    raw_label = str(variables.get(f"text_{code}") or LANGUAGE_DISPLAY_LABELS.get(code) or code)
                    lang_text = raw_label.lower() if str(variables.get("use_lowercase", False)).lower() in ("true", "1") else raw_label.upper()
                    is_three_char = bool(variables.get("three_characters")) or len(lang_text) >= 3
                    style = str(variables.get("style", "round")).lower()
                    flag_align = variables.get("flag_alignment") or ("right" if subtitle_rule else "left")
                    back_radius = 26 if style in ("round", "half") else 0
                    if variables.get("back_radius") is not None:
                        try:
                            back_radius = int(variables["back_radius"])
                        except (ValueError, TypeError):
                            pass

                    native_language_layers.append({
                        "name": f"language_flag_{code}",
                        "type": "text",
                        "text": lang_text,
                        "image_path": str(resolve_parent_flag(code, variables)),
                        "addon_position": flag_align,
                        "addon_offset": int(variables.get("offset", 10)),
                        "font_path": font_file,
                        "font_size": int(variables.get("font_size") or (70 if variables.get("size") == "big" else 50)),
                        "font_color": variables.get("font_color", "#FFFFFF"),
                        "back_color": variables.get("back_color", "#00000000"),
                        "back_width": int(variables["back_width"]) if variables.get("back_width") else (290 if is_three_char and variables.get("size") == "big" else (230 if is_three_char else (216 if variables.get("size") == "big" else 190))),
                        "back_height": int(variables["back_height"]) if variables.get("back_height") else (60 if variables.get("size") == "big" else None),
                        "back_radius": back_radius,
                        "back_padding": int(variables.get("back_padding", 0)),
                        "back_align": flag_align,
                        "horizontal_align": horizontal_align,
                        "horizontal_offset": horizontal_offset,
                        "vertical_align": vertical_align,
                        "vertical_offset": vertical_offset + position_index * 61,
                    })

        for rule in library_rules:
            if not isinstance(rule, dict) or str(rule.get("default", "")).lower() != "audio_codec":
                continue
            variables = rule.get("template_variables") or {}
            raw_target = variables.get("builder_level", "all")
            targets = [str(value).strip().lower() for value in (raw_target if isinstance(raw_target, list) else str(raw_target).split(","))]
            target_level = item_metadata.get("media_type") if item_level == "backdrop" else item_level
            if not any(target in ("all", target_level) for target in targets):
                continue
            candidates = [
                str(item_metadata.get(key) or "")
                for key in ("audio_track_title", "audio_title", "audio_codec", "audio_profile", "filepath", "clean_tc", "title")
            ]
            matched_codec = next((name for name, pattern in AUDIO_CODEC_PATTERNS if pattern.search(" ".join(candidates))), None)
            if not matched_codec:
                continue
            style = str(variables.get("style", "compact")).lower()
            engine = _get_overlay_config_engine(overlays_dir)
            selected_asset = variables.get(f"file_{matched_codec}")
            fallback_codec_image = None
            if selected_asset:
                codec_image = engine.resolve_image_path(str(selected_asset))
            else:
                # Prefer user-imported Silo icon_map PNG/WebP when available
                codec_image = None
                try:
                    _silo_map = _get_silo_icon_map_for_overlays()
                    if _silo_map:
                        _codec_aliases = {
                            "truehd_atmos": ("Atmos", "truehd_atmos", "TrueHD Atmos"),
                            "plus_atmos": ("Atmos", "plus_atmos"),
                            "dolby_atmos": ("Atmos", "dolby_atmos"),
                            "truehd": ("TrueHD", "truehd"),
                            "dtsx": ("DTS:X", "DTSX", "dtsx"),
                            "ma": ("DTS-HD", "DTS-HD MA", "ma"),
                            "dtses": ("DTS-ES", "DTS", "dtses"),
                            "dts": ("DTS", "dts"),
                            "plus": ("EAC3", "DD+", "plus"),
                            "digital": ("AC3", "DD", "digital"),
                            "aac": ("AAC", "aac"),
                            "flac": ("FLAC", "flac"),
                            "opus": ("OPUS", "opus"),
                            "mp3": ("MP3", "mp3"),
                            "pcm": ("PCM", "pcm"),
                        }.get(matched_codec, (matched_codec,))
                        for _alias in _codec_aliases:
                            _hit = _resolve_edge_band_value_icon(overlays_dir, "audio_codec", _alias, icon_map=_silo_map)
                            if _hit:
                                codec_image = Path(_hit)
                                break
                except Exception:
                    codec_image = None
                if codec_image is None:
                    codec_image = engine.resolve_image_path(f"audio_codec/{style}/{matched_codec}.png")
                    if style != "standard":
                        fallback_codec_image = engine.resolve_image_path(f"audio_codec/standard/{matched_codec}.png")
                    if codec_image is None:
                        codec_image = fallback_codec_image
                        fallback_codec_image = None
            if codec_image is not None:
                codec_layer = {
                    "name": f"audio_codec_{matched_codec}",
                    "type": "image",
                    "image_path": str(codec_image),
                    "back_color": variables.get("back_color", "#00000099"),
                    "back_width": int(variables.get("back_width", 305)),
                    "back_height": int(variables.get("back_height", 105)),
                    "back_radius": int(variables.get("back_radius", 15)),
                    "back_align": variables.get("back_align", "center"),
                    "horizontal_align": variables.get("horizontal_align") or variables.get("horizontal_position", "center"),
                    "horizontal_offset": int(variables.get("horizontal_offset", 0)),
                    "vertical_align": variables.get("vertical_align") or variables.get("vertical_position", "top"),
                    "vertical_offset": int(variables.get("vertical_offset", 15)),
                }
                if fallback_codec_image is not None and str(fallback_codec_image) != str(codec_image):
                    codec_layer["fallback_image_path"] = str(fallback_codec_image)
                native_parent_stream_layers.append(codec_layer)

    try:
        engine = _get_overlay_config_engine(overlays_dir)
        layers = engine.evaluate_item(item_metadata, engine_rules)
        if rating_rules and item_metadata.get("multi_ratings"):
            layers = [
                layer for layer in layers
                if str(layer.get("name") or "").lower() not in LEGACY_AUDIENCE_RATING_LAYERS
            ]
        # Swap standard resolution layer image when user has a combined Silo resolution+HDR PNG mapped
        _silo_res_map = _get_silo_icon_map_for_overlays()
        if _silo_res_map:
            _res_keys = _build_combined_resolution_keys(item_metadata)
            if _res_keys:
                _silo_res_img = None
                for _rk in _res_keys:
                    _hit = _resolve_edge_band_value_icon(overlays_dir, "resolution", _rk, icon_map=_silo_res_map)
                    if _hit:
                        _silo_res_img = _hit
                        break
                if _silo_res_img:
                    for layer in layers:
                        _lname = str(layer.get("name") or "").lower()
                        if layer.get("type") == "image" and (
                            _lname.startswith("resolution")
                            or any(t in _lname for t in ("4k", "2160", "1080p", "720p", "480p", "576p"))
                        ):
                            layer["image_path"] = _silo_res_img
                            layer.pop("fallback_image_path", None)
                            break
        elif any(str(layer.get("name") or "").lower() in ("user_rating", "user_rating_black") for layer in layers):
            native_rating_layers = [layer for layer in native_rating_layers if layer.get("name") != "single_rating"]
        if any(layer.get("name") in ("resolution_banner", "resolution") for layer in native_rating_layers):
            layers = [layer for layer in layers if str(layer.get("name") or "").lower() not in ("4k_banner", "resolution_banner", "resolution", "4k", "1080p", "720p", "576p", "480p")]

        if layers or native_rating_layers or native_language_layers or native_parent_stream_layers or not engine_rules:
            if is_landscape:
                layers = [l for l in layers if l.get("name") not in ("4K_banner", "resolution_banner")]
            else:
                has_banner = any(l.get("name") in ("4K_banner", "resolution_banner") for l in layers)
                if has_banner:
                    layers = [
                        l for l in layers
                        if str(l.get("name") or "").lower() not in (
                            "4k", "1080p", "720p", "576p", "480p", "dv", "hdr", "plus", "hlg", "force-filter", "resolution"
                        )
                    ]
            layers = [l for l in layers if str(l.get("name") or "").lower() != "force-filter"]
            return layers + native_rating_layers + native_language_layers + native_parent_stream_layers
    except Exception as e:
        logger.warning(f"[OverlaySync] OverlayConfigEngine evaluation error: {e}. Falling back to standard rules.")

    # 2. Safety Fallback: Direct rule construction
    layers = []
    assets_dir = overlays_dir / "assets"

    def resolve_flag_path(c_code: str) -> Path:
        return resolve_parent_flag(c_code, lang_vars)

    fonts_dir = overlays_dir / "fonts"

    # Select font
    inter_font = fonts_dir / "Inter-Bold.ttf"
    colus_font = fonts_dir / "Colus-Regular.ttf"
    if not colus_font.exists():
        colus_font = overlays_dir.parent / "Colus-Regular.ttf"
    circ_font = fonts_dir / "CircularStd-Bold.otf"
    font_to_use = str(inter_font) if inter_font.exists() else (str(circ_font) if circ_font.exists() else str(colus_font))

    # Flatten rule names and variables
    rule_names: Dict[str, Dict[str, Any]] = {}
    for r in library_rules:
        if not isinstance(r, dict):
            continue
        r_name = str(r.get("default") or r.get("file") or r.get("name") or "").lower()
        base_name = Path(r_name).stem.lower()
        vars_dict = r.get("template_variables") or r.get("variables") or {}
        if base_name in ("languages", "audio_codec"):
            raw_target = vars_dict.get("builder_level", "episode" if base_name == "languages" else "all")
            targets = [str(value).strip().lower() for value in (raw_target if isinstance(raw_target, list) else str(raw_target).split(","))]
            target_level = item_metadata.get("media_type") if item_level == "backdrop" else item_level
            if not any(target in ("all", target_level) for target in targets):
                continue
        if r_name:
            rule_names[r_name] = vars_dict
        if base_name:
            rule_names[base_name] = vars_dict
        for vk, vv in vars_dict.items():
            if vv is True or str(vv).lower() == "true":
                rule_names[vk.lower()] = vars_dict

    media_type = item_metadata.get("media_type", "movie")
    is_season = (item_metadata.get("season_number") is not None)

    # 1. 4K / Resolution Ribbon / Banner / Corner Badges
    resolution = str(item_metadata.get("resolution") or "").strip().lower()
    has_4k_banner = "4k_banner" in rule_names
    has_res_rule = "resolution" in rule_names or "4k" in rule_names or has_4k_banner

    if resolution and resolution not in ("none", "off", "false", "", "unknown"):
        if has_res_rule or "4k" in resolution:
            is_4k = ("4k" in resolution or "3840" in resolution or "2160" in resolution or "uhd" in resolution)
            tier = "1080p"
            if is_4k:
                tier = "4k"
            elif "1080" in resolution or "fhd" in resolution:
                tier = "1080p"
            elif "720" in resolution or "hd" in resolution:
                tier = "720p"
            elif "576" in resolution or "pal" in resolution:
                tier = "576p"
            elif "480" in resolution or "sd" in resolution or "ntsc" in resolution:
                tier = "480p"

            res_vars = rule_names.get("resolution") or rule_names.get("4k_banner") or rule_names.get("4k") or {}
            has_dv = bool(item_metadata.get("has_dolby_vision"))
            has_hdr = bool(item_metadata.get("has_hdr"))
            allowed_variant = _resolve_allowed_resolution_variant(res_vars, tier, has_dv, has_hdr)

            if allowed_variant is None:
                pass
            elif has_4k_banner and is_4k and (assets_dir / "4K_banner.png").exists() and not is_landscape:
                layers.append({
                    "name": "resolution_banner",
                    "type": "image",
                    "image_path": str(assets_dir / "4K_banner.png"),
                    "horizontal_align": "center",
                    "horizontal_offset": 0,
                    "vertical_align": "top",
                    "vertical_offset": 0
                })
            elif "resolution" in rule_names or has_res_rule:
                h_pos = res_vars.get("horizontal_align") or res_vars.get("horizontal_position", "left")
                v_pos = res_vars.get("vertical_align") or res_vars.get("vertical_position", "top")
                h_off = int(res_vars.get("horizontal_offset", 15))
                v_off = int(res_vars.get("vertical_offset", 15))

                badge_cands = []
                if allowed_variant == "dvhdr":
                    badge_cands.extend([f"{tier}dvhdr.png", f"{tier}dvhdrplus.png"])
                elif allowed_variant == "dv":
                    badge_cands.append(f"{tier}dv.png")
                elif allowed_variant == "hdr":
                    badge_cands.append(f"{tier}hdr.png")
                badge_cands.extend([f"{tier}.png", f"{tier.upper()}.png"])

                selected_asset = res_vars.get(f"file_{tier}")
                fallback_badge = None
                if selected_asset:
                    asset_path = Path(str(selected_asset))
                    badge_file = asset_path if asset_path.is_absolute() else assets_dir / asset_path
                else:
                    badge_file = None
                    for cand in badge_cands:
                        p1 = assets_dir / "resolution" / cand
                        p2 = assets_dir / cand
                        if p1.exists():
                            badge_file = p1
                            break
                        elif p2.exists():
                            badge_file = p2
                            break
                    if badge_file is None and badge_cands:
                        engine = _get_overlay_config_engine(overlays_dir)
                        badge_file = engine.resolve_image_path(f"resolution/{badge_cands[0]}")
                        base_cand = engine.resolve_image_path(f"resolution/{tier}.png")
                        if base_cand and badge_file and str(base_cand) != str(badge_file):
                            fallback_badge = base_cand

                if badge_file:
                    res_layer = {
                        "name": "resolution",
                        "type": "image",
                        "image_path": str(badge_file),
                        "horizontal_align": h_pos,
                        "horizontal_offset": h_off,
                        "vertical_align": v_pos,
                        "vertical_offset": v_off
                    }
                    if fallback_badge:
                        res_layer["fallback_image_path"] = str(fallback_badge)
                    layers.append(res_layer)

    # 2. Audio Languages (Country Flags)
    if "languages" in rule_names:
        lang_vars = rule_names["languages"]
        builder_level = str(lang_vars.get("builder_level", "")).lower()
        if not (
            builder_level == "episode"
            and media_type in ["show", "season"]
        ):
            allowed_langs = [t for t in (normalize_language_tag(l) for l in lang_vars.get("languages", ["de", "en", "ja", "zh", "ko"])) if t]
            subtitle_rule = str(lang_vars.get("use_subtitles", False)).lower() in ("true", "1")
            item_tags = get_item_language_tags(item_metadata, is_subtitle=subtitle_rule)
            claimed_in_rule = {
                tag for a in allowed_langs if "-" in a
                for tag in item_tags if tag == a or tag.startswith(f"{a}-")
            }
            clean_detected = []
            for tag in item_tags:
                matched_code = next((c for c in allowed_langs if "-" in c and (tag == c or tag.startswith(f"{c}-"))), None)
                if matched_code is None and tag not in claimed_in_rule:
                    matched_code = next((c for c in allowed_langs if "-" not in c and _language_target_matches(c, [tag])), None)
                if matched_code and matched_code not in clean_detected:
                    clean_detected.append(matched_code)

            if not item_metadata.get("_language_order_precomputed"):
                language_priority = {language: index for index, language in enumerate(allowed_langs)}
                clean_detected.sort(key=language_priority.__getitem__)
            limit = _parse_overlay_limit(lang_vars.get("overlay_limit", 5), 5)
            clean_detected = clean_detected[:limit]
            display_priority = {code: index for index, code in enumerate(allowed_langs)}
            clean_detected.sort(key=display_priority.__getitem__)

            if clean_detected:
                flag_w = 46
                flag_h = 28
                v_offset = int(lang_vars.get("vertical_offset", 37))
                h_offset = int(lang_vars.get("horizontal_offset", 48))

                hide_text = str(lang_vars.get("hide_text", True)).lower() in ("true", "1")
                if hide_text:
                    for index, code in enumerate(clean_detected):
                        position_index = len(clean_detected) - index - 1
                        flag_path = resolve_flag_path(code)
                        layers.append({
                            "name": f"language_flag_{code}",
                            "type": "image",
                            "image_path": str(flag_path),
                            "scale_width": flag_w,
                            "scale_height": flag_h,
                            "horizontal_align": "left",
                            "horizontal_offset": h_offset,
                            "vertical_align": "bottom",
                            "vertical_offset": v_offset + position_index * (flag_h + 4),
                        })
                else:
                    for index, code in enumerate(clean_detected):
                        flag_path = resolve_flag_path(code)
                        raw_label = str(lang_vars.get(f"text_{code}") or LANGUAGE_DISPLAY_LABELS.get(code) or code)
                        lang_text = raw_label.lower() if str(lang_vars.get("use_lowercase", False)).lower() in ("true", "1") else raw_label.upper()
                        style = str(lang_vars.get("style", "round")).lower()
                        flag_align = lang_vars.get("flag_alignment") or "left"
                        back_radius = 26 if style in ("round", "half") else 0
                        default_bw = 230 if (lang_vars.get("three_characters") or len(lang_text) >= 3) else 190
                        layers.append({
                            "name": f"language_flag_{code}",
                            "type": "text",
                            "text": lang_text,
                            "image_path": str(flag_path),
                            "addon_position": flag_align,
                            "addon_offset": int(lang_vars.get("offset", 10)),
                            "font_path": font_to_use,
                            "font_size": int(lang_vars.get("font_size", 50)),
                            "font_color": lang_vars.get("font_color", "#FFFFFF"),
                            "back_color": lang_vars.get("back_color", "#00000000"),
                            "back_width": int(lang_vars["back_width"]) if lang_vars.get("back_width") else default_bw,
                            "back_radius": back_radius,
                            "back_align": flag_align,
                            "horizontal_align": "left",
                            "horizontal_offset": h_offset,
                            "vertical_align": "bottom",
                            "vertical_offset": v_offset + (len(clean_detected) - index - 1) * 61,
                        })

    # 3. Common Sense Media Rating Badge
    if "commonsense" in rule_names:
        cs_vars = rule_names["commonsense"]
        raw_cr = item_metadata.get("content_rating") or item_metadata.get("rating")
        cs_rating = normalize_commonsense_rating(raw_cr)
        cs_icon_path = assets_dir / "Commonsense.png"

        if cs_rating and cs_icon_path.exists():
            cs_v_offset = int(cs_vars.get("vertical_offset", 37))
            cs_h_offset = int(cs_vars.get("horizontal_offset", 255))
            cs_h_align = str(cs_vars.get("horizontal_align", "left")).lower()
            cs_v_align = str(cs_vars.get("vertical_align", "bottom")).lower()
            cs_h = 44 if not is_landscape else 36

            # Unified compound badge layer: icon + text placed side-by-side with exact math (cannot overlap)
            layers.append({
                "name": "commonsense",
                "type": "badge",
                "text": cs_rating,
                "image_path": str(cs_icon_path),
                "scale_height": cs_h,
                "addon_position": "left",
                "addon_offset": 12,
                "font_path": font_to_use,
                "font_size": cs_h,
                "font_color": "#FFFFFF",
                "stroke_width": 2,
                "stroke_color": "#000000D0",
                "horizontal_align": cs_h_align,
                "horizontal_offset": cs_h_offset,
                "vertical_align": cs_v_align,
                "vertical_offset": cs_v_offset,
                "back_width": int(cs_vars["back_width"]) if cs_vars.get("back_width") else None,
                "back_height": int(cs_vars["back_height"]) if cs_vars.get("back_height") else None,
                "back_color": cs_vars.get("back_color", "#00000000"),
                "drop_shadow": True
            })

    # 4. Runtime Badge
    runtime_mins = item_metadata.get("runtime_mins")
    if runtime_mins and "runtimes" in rule_names:
        rt_vars = rule_names["runtimes"]
        builder_level = str(rt_vars.get("builder_level", "")).lower()
        level_match = True
        if builder_level == "episode" and media_type in ["show", "season", "movie"]:
            level_match = False
        elif builder_level == "movie" and media_type in ["show", "season", "episode"]:
            level_match = False
        elif builder_level in ["show", "season"] and media_type in ["episode", "movie"]:
            level_match = False
        if level_match:
            hours = runtime_mins // 60
            mins = runtime_mins % 60
            rt_str = f"{hours}h {mins}m" if hours > 0 else f"{mins}m"
            rt_v_offset = int(rt_vars.get("vertical_offset", 37))
            rt_h_offset = int(rt_vars.get("horizontal_offset", 140))
            rt_h_align = str(rt_vars.get("horizontal_align", "center")).lower()

            rt_back_col = rt_vars.get("back_color", "#00000000")
            is_rt_trans = (rt_back_col in ("#00000000", "transparent", None)) or (isinstance(rt_back_col, str) and rt_back_col.endswith("00") and len(rt_back_col) == 9)

            layers.append({
                "name": "runtimes",
                "type": "text",
                "text": rt_str,
                "font_path": font_to_use,
                "font_size": 50 if not is_landscape else 36,
                "font_color": "#FFFFFF",
                "stroke_width": 2,
                "stroke_color": "#000000D0",
                "horizontal_align": rt_h_align,
                "horizontal_offset": rt_h_offset,
                "vertical_align": "bottom",
                "vertical_offset": rt_v_offset,
                "back_color": rt_back_col,
                "back_width": None if is_rt_trans else (int(rt_vars["back_width"]) if rt_vars.get("back_width") else (180 if is_landscape else 205)),
                "back_height": None if is_rt_trans else (int(rt_vars["back_height"]) if rt_vars.get("back_height") else (65 if is_landscape else 80)),
                "back_align": str(rt_vars.get("back_align", "center")).lower()
            })

    # 4b. Genre Badge (primary genre by default, or optional priority list + max_genres)
    genre_rule_key = "genres" if "genres" in rule_names else ("genre" if "genre" in rule_names else None)
    raw_genres = item_metadata.get("genres")
    if genre_rule_key and raw_genres:
        g_vars = rule_names[genre_rule_key]
        g_builder_level = str(g_vars.get("builder_level", "")).lower()
        g_level_match = True
        if g_builder_level == "episode" and media_type in ["show", "season", "movie"]:
            g_level_match = False
        elif g_builder_level == "movie" and media_type in ["show", "season", "episode"]:
            g_level_match = False
        elif g_builder_level in ["show", "season"] and media_type in ["episode", "movie"]:
            g_level_match = False
        if g_level_match:
            g_mode = str(g_vars.get("genre_mode") or g_vars.get("mode") or "primary").strip().lower()
            g_priority = g_vars.get("genre_priority") or g_vars.get("priority")
            g_max = g_vars.get("max_genres", 1)
            g_fallback = _parse_overlay_bool(g_vars.get("fallback_to_primary"))
            if g_fallback is None:
                g_fallback = True
            chosen_genres = select_item_genres(
                raw_genres,
                mode=g_mode,
                priority=g_priority,
                max_genres=g_max,
                fallback_to_primary=g_fallback,
            )
            if chosen_genres:
                g_sep = str(g_vars.get("genre_separator", " · "))
                g_text = g_sep.join(chosen_genres)
                include_rating = _parse_overlay_bool(g_vars.get("include_rating")) is True
                if include_rating:
                    r_src = str(g_vars.get("rating_source") or "imdb").strip().lower()
                    multi_ratings = item_metadata.get("multi_ratings") or {}
                    rating_val = multi_ratings.get(r_src) if isinstance(multi_ratings, dict) else None
                    if rating_val is None:
                        rating_val = item_metadata.get("rating") or item_metadata.get("audience_rating")
                    r_str = ""
                    if rating_val is not None:
                        try:
                            rv = float(rating_val)
                            r_str = f"{rv:.1f}" if rv <= 10.0 else f"{rv:.0f}%"
                        except (TypeError, ValueError):
                            r_str = str(rating_val).strip()
                    layers.append({
                        "name": "genres",
                        "type": "genre_rating",
                        "genre_text": g_text,
                        "rating_text": r_str,
                        "bullet_separator": str(g_vars.get("bullet_separator", " • ")),
                        "font_path": font_to_use,
                        "font_size": int(g_vars.get("font_size") or (42 if not is_landscape else 30)),
                        "font_color": str(g_vars.get("font_color") or "#E5E5E5"),
                        "star_color": str(g_vars.get("star_color") or g_vars.get("font_color") or "#E5E5E5"),
                        "stroke_width": int(g_vars.get("stroke_width", 2)),
                        "stroke_color": str(g_vars.get("stroke_color") or "#000000B0"),
                        "horizontal_align": str(g_vars.get("horizontal_align", "center")).lower(),
                        "horizontal_offset": int(g_vars.get("horizontal_offset", 0)),
                        "vertical_align": str(g_vars.get("vertical_align", "bottom")).lower(),
                        "vertical_offset": int(g_vars.get("vertical_offset", 40)),
                        "back_color": g_vars.get("back_color", "#00000000"),
                    })
                else:
                    g_back_col = g_vars.get("back_color", "#000000B3")
                    is_g_trans = (g_back_col in ("#00000000", "transparent", None)) or (
                        isinstance(g_back_col, str) and g_back_col.endswith("00") and len(g_back_col) == 9
                    )
                    layers.append({
                        "name": "genres",
                        "type": "text",
                        "text": g_text,
                        "font_path": font_to_use,
                        "font_size": int(g_vars.get("font_size") or (40 if not is_landscape else 30)),
                        "font_color": str(g_vars.get("font_color") or "#FFFFFF"),
                        "stroke_width": 2,
                        "stroke_color": "#000000D0",
                        "horizontal_align": str(g_vars.get("horizontal_align", "left")).lower(),
                        "horizontal_offset": int(g_vars.get("horizontal_offset", 40)),
                        "vertical_align": str(g_vars.get("vertical_align", "top")).lower(),
                        "vertical_offset": int(g_vars.get("vertical_offset", 40)),
                        "back_color": g_back_col,
                        "back_width": None if is_g_trans else (int(g_vars["back_width"]) if g_vars.get("back_width") else None),
                        "back_height": None if is_g_trans else (int(g_vars["back_height"]) if g_vars.get("back_height") else (54 if is_landscape else 68)),
                        "back_align": str(g_vars.get("back_align", "center")).lower(),
                    })

    # 5. Series Status Banner (TV Shows)
    series_status = str(item_metadata.get("status") or "").strip()
    if (series_status or item_metadata.get("last_episode_air_date")) and "status" in rule_names and media_type == "show" and not is_season:
        status_vars = rule_names["status"]
        norm_series_status = {
            "returning series": "returning",
            "continuing": "returning",
            "cancelled": "canceled",
        }.get(series_status.lower(), series_status.lower())
        is_recently_aired = matches_episode_air_date(status_vars.get("last", 14), item_metadata)
        eff_status = "airing" if is_recently_aired else norm_series_status
        if eff_status in ["airing", "returning", "ended", "canceled"]:
            use_all_status = _parse_overlay_bool(status_vars.get("use_all"))
            explicit_state_enabled = _parse_overlay_bool(status_vars.get(f"use_{eff_status}"))
            state_enabled = explicit_state_enabled if explicit_state_enabled is not None else (use_all_status if use_all_status is not None else True)
            if state_enabled:
                fallback_fc = status_vars.get("font_color")
                status_colors = {
                    "airing": status_vars.get("font_color_airing") or fallback_fc or "#27C24C",
                    "returning": status_vars.get("font_color_returning") or fallback_fc or "#FFA500",
                    "ended": status_vars.get("font_color_ended") or fallback_fc or "#FF0000",
                    "canceled": status_vars.get("font_color_canceled") or fallback_fc or "#ED1F1F",
                }
                color = status_colors.get(eff_status, "#FF0000")
                status_text = str(status_vars.get(f"text_{eff_status}") or eff_status.upper())
                layers.append({
                    "name": "status",
                    "type": "text",
                    "text": status_text,
                    "font_path": str(colus_font) if colus_font.exists() else font_to_use,
                    "font_size": int(status_vars.get("font_size", 80 if not is_landscape else 50)),
                    "font_color": color,
                    "back_color": status_vars.get("back_color", "#00000000"),
                    "back_radius": int(status_vars.get("back_radius", 15)),
                    "back_width": int(status_vars.get("back_width", 965)),
                    "back_height": int(status_vars.get("back_height", 149)),
                    "horizontal_align": status_vars.get("horizontal_align", "center"),
                    "horizontal_offset": int(status_vars.get("horizontal_offset", 0)),
                    "vertical_align": status_vars.get("vertical_align") or status_vars.get("vertical_position") or "bottom",
                    "vertical_offset": int(status_vars.get("vertical_offset", 23))
                })

    # 5b. Recently Added Pill Badge (Movies & TV Shows)
    if "recently_added" in rule_names and not is_season:
        ra_vars = rule_names["recently_added"]
        if isinstance(ra_vars, dict):
            ra_days = ra_vars.get("days", 14)
            if matches_added_at(ra_days, item_metadata):
                ra_text = str(ra_vars.get("text") or ra_vars.get("label") or "Recently Added")
                ra_font_size = int(ra_vars.get("font_size", 46 if not is_landscape else 34))
                ra_back_height = int(ra_vars["back_height"]) if ra_vars.get("back_height") else (76 if not is_landscape else 56)
                ra_back_width = int(ra_vars["back_width"]) if ra_vars.get("back_width") else None
                layers.append({
                    "name": "recently_added",
                    "type": "text",
                    "text": ra_text,
                    "font_path": str(colus_font) if colus_font.exists() else font_to_use,
                    "font_size": ra_font_size,
                    "font_color": str(ra_vars.get("font_color") or "#FFFFFF"),
                    "back_color": str(ra_vars.get("back_color") or "#E50914"),
                    "back_radius": int(ra_vars.get("back_radius", 16)),
                    "back_width": ra_back_width,
                    "back_height": ra_back_height,
                    "back_padding": int(ra_vars.get("back_padding", 28)),
                    "back_align": str(ra_vars.get("back_align") or "center"),
                    "horizontal_align": str(ra_vars.get("horizontal_align") or "right"),
                    "horizontal_offset": int(ra_vars.get("horizontal_offset", 24)),
                    "vertical_align": str(ra_vars.get("vertical_align") or ra_vars.get("vertical_position") or "top"),
                    "vertical_offset": int(ra_vars.get("vertical_offset", 24)),
                })

    # 5c. Maintainerr / Leaving Soon Pill Badge (Movies & TV Shows)
    if ("maintainerr" in rule_names or "leaving_soon" in rule_names) and not is_season:
        m_vars = rule_names.get("maintainerr") if isinstance(rule_names.get("maintainerr"), dict) else (
            rule_names.get("leaving_soon") if isinstance(rule_names.get("leaving_soon"), dict) else {}
        )
        m_info = item_metadata.get("maintainerr") or {}
        m_cols = m_info.get("collections") or []
        col_filter = m_vars.get("collection") or m_vars.get("collections")
        if col_filter:
            wanted = {col_filter.strip().casefold()} if isinstance(col_filter, str) else {str(x).strip().casefold() for x in col_filter if str(x).strip()}
            m_cols = [
                c for c in m_cols
                if str(c.get("collection_title") or "").casefold() in wanted
                or str(c.get("collection_id") or "").casefold() in wanted
            ]
        if m_cols:
            primary_m = m_cols[0]
            max_days = m_vars.get("max_days") or m_vars.get("days")
            days_ok = True
            if max_days is not None and primary_m.get("days_left") is not None:
                try:
                    days_ok = int(primary_m["days_left"]) <= int(str(max_days).strip().rstrip("d"))
                except (ValueError, TypeError):
                    days_ok = True
            if days_ok:
                m_text = format_maintainerr_badge_text(
                    primary_m,
                    template=m_vars.get("text") or m_vars.get("label") or m_vars.get("template"),
                    today_text=m_vars.get("today_text"),
                )
                layers.append({
                    "name": "maintainerr",
                    "type": "text",
                    "text": m_text,
                    "font_path": str(colus_font) if colus_font.exists() else font_to_use,
                    "font_size": int(m_vars.get("font_size", 46 if not is_landscape else 34)),
                    "font_color": str(m_vars.get("font_color") or "#FFFFFF"),
                    "back_color": str(m_vars.get("back_color") or "#E50914"),
                    "back_radius": int(m_vars.get("back_radius", 16)),
                    "back_width": int(m_vars["back_width"]) if m_vars.get("back_width") else None,
                    "back_height": int(m_vars["back_height"]) if m_vars.get("back_height") else (76 if not is_landscape else 56),
                    "back_padding": int(m_vars.get("back_padding", 28)),
                    "back_align": str(m_vars.get("back_align") or "center"),
                    "horizontal_align": str(m_vars.get("horizontal_align") or "right"),
                    "horizontal_offset": int(m_vars.get("horizontal_offset", 24)),
                    "vertical_align": str(m_vars.get("vertical_align") or m_vars.get("vertical_position") or "top"),
                    "vertical_offset": int(m_vars.get("vertical_offset", 24)),
                })

    # 5d. Release Year Pill Badge (Movies & TV Shows)
    if ("release_year" in rule_names or "year" in rule_names) and not is_season:
        y_vars = rule_names.get("release_year") if isinstance(rule_names.get("release_year"), dict) else (
            rule_names.get("year") if isinstance(rule_names.get("year"), dict) else {}
        )
        raw_year = item_metadata.get("year")
        year_str = str(raw_year).strip() if raw_year not in (None, "", 0, "0") else ""
        if year_str:
            y_text = str(y_vars.get("text") or year_str).replace("<<year>>", year_str).replace("{year}", year_str)
            layers.append({
                "name": "release_year",
                "type": "text",
                "text": y_text,
                "font_path": str(colus_font) if colus_font.exists() else font_to_use,
                "font_size": int(y_vars.get("font_size", 46 if not is_landscape else 34)),
                "font_color": str(y_vars.get("font_color") or "#FFFFFF"),
                "back_color": str(y_vars.get("back_color") or "#000000AA"),
                "back_radius": int(y_vars.get("back_radius", 12)),
                "back_width": int(y_vars["back_width"]) if y_vars.get("back_width") else None,
                "back_height": int(y_vars["back_height"]) if y_vars.get("back_height") else (76 if not is_landscape else 56),
                "back_padding": int(y_vars.get("back_padding", 24)),
                "back_align": str(y_vars.get("back_align") or "center"),
                "horizontal_align": str(y_vars.get("horizontal_align") or "right"),
                "horizontal_offset": int(y_vars.get("horizontal_offset", 24)),
                "vertical_align": str(y_vars.get("vertical_align") or y_vars.get("vertical_position") or "bottom"),
                "vertical_offset": int(y_vars.get("vertical_offset", 24)),
            })

    # 6. Ratings Badge (Audience/Critic Score - ONLY if explicitly configured in rules!)
    if "ratings" in rule_names or "rating" in rule_names:
        raw_rating = item_metadata.get("rating")
        if raw_rating and str(raw_rating).strip().lower() not in ("none", "off", "false", "", "0"):
            try:
                score = float(raw_rating)
            except ValueError:
                score = None

            if score is not None:
                if score >= 6.5:
                    badge_file = assets_dir / "Rating_High.png"
                elif score >= 4.5:
                    badge_file = assets_dir / "Rating_Mid.png"
                else:
                    badge_file = assets_dir / "Rating_Low.png"

                score_str = f"{score:.1f}" if score < 10 else "10"
                rating_vars = rule_names.get("ratings") or rule_names.get("rating") or {}
                layers.append({
                    "name": "rating",
                    "type": "badge",
                    "text": score_str,
                    "image_path": str(badge_file) if badge_file.exists() else None,
                    "font_path": font_to_use,
                    "font_size": 42 if is_landscape else 70,
                    "font_color": "#282a2d" if (4.5 <= score < 6.5) else "#FFFFFF",
                    "horizontal_align": rating_vars.get("horizontal_align", "right"),
                    "horizontal_offset": int(rating_vars.get("horizontal_offset", 30)),
                    "vertical_align": rating_vars.get("vertical_align", "top"),
                    "vertical_offset": int(rating_vars.get("vertical_offset", 30))
                })

    # 7. Multi-Rating Badges Cluster (IMDb, RT, TMDb, Trakt, Metacritic, Letterboxd)
    ratings_rule = rule_names.get("ratings") or rule_names.get("rating")
    if ratings_rule is not None and item_metadata.get("multi_ratings"):
        item_level = "backdrop" if item_metadata.get("is_backdrop") else (
            "season" if item_metadata.get("is_season") else (
                "episode" if (item_metadata.get("is_episode") or (is_landscape and not item_metadata.get("is_backdrop"))) else (
                    "show" if item_metadata.get("media_type") == "show" else "movie"
                )
            )
        )
        target_lvl = str(ratings_rule.get("builder_level", "all")).lower()
        lvl_match = (
            target_lvl in ("all", item_level)
            or (target_lvl == "movie" and item_level in ("movie", "backdrop"))
            or (target_lvl == "show" and item_level in ("show", "backdrop"))
        )
        if lvl_match and not any(l.get("name", "").startswith("multi_rating_") for l in layers):
            dyn_settings = {**get_dynamic_overlays_settings(), **ratings_rule}
            r_layers = build_multi_rating_layers(
                ratings=item_metadata["multi_ratings"],
                dyn_settings=dyn_settings,
                canvas_type="landscape" if is_landscape else "portrait",
                assets_dir=assets_dir / "rating",
                fonts_dir=fonts_dir
            )
            layers.extend(r_layers)

    # 8. Audio Codec Badges (Dolby Atmos, TrueHD, DTS:X, DTS-HD MA, EAC3, AAC, FLAC, etc.)
    if "audio_codec" in rule_names:
        ac_vars = rule_names["audio_codec"]
        ac_style = str(ac_vars.get("style", "compact")).lower()
        ac_dir = assets_dir / "audio_codec" / ac_style
        if not ac_dir.exists():
            ac_dir = assets_dir / "audio_codec" / "compact"

        matched_codec = None
        cands = [
            str(item_metadata.get("audio_track_title") or ""),
            str(item_metadata.get("audio_title") or ""),
            str(item_metadata.get("audio_codec") or ""),
            str(item_metadata.get("audio_profile") or ""),
            str(item_metadata.get("filepath") or ""),
            str(item_metadata.get("clean_tc") or ""),
            str(item_metadata.get("title") or "")
        ]
        test_str = " ".join(c for c in cands if c)
        for key, pat in AUDIO_CODEC_PATTERNS:
            if pat.search(test_str):
                matched_codec = key
                break

        if matched_codec:
            codec_img = ac_dir / f"{matched_codec}.png"
            if not codec_img.exists() and (assets_dir / "audio_codec" / "standard" / f"{matched_codec}.png").exists():
                codec_img = assets_dir / "audio_codec" / "standard" / f"{matched_codec}.png"

            if codec_img.exists():
                h_pos = ac_vars.get("horizontal_align") or ac_vars.get("horizontal_position", "center")
                v_pos = ac_vars.get("vertical_align") or ac_vars.get("vertical_position", "top")
                layers.append({
                    "name": f"audio_codec_{matched_codec}",
                    "type": "image",
                    "image_path": str(codec_img),
                    "back_color": ac_vars.get("back_color", "#00000099"),
                    "back_width": int(ac_vars.get("back_width", 305)),
                    "back_height": int(ac_vars.get("back_height", 105)),
                    "back_radius": int(ac_vars.get("back_radius", 15)),
                    "back_align": ac_vars.get("back_align", "center"),
                    "horizontal_align": h_pos,
                    "horizontal_offset": int(ac_vars.get("horizontal_offset", 0)),
                    "vertical_align": v_pos,
                    "vertical_offset": int(ac_vars.get("vertical_offset", 15))
                })

    # 9. Video Format Badges (Telesync, CAM, Remux, Blu-ray, Web-DL, HDTV, DVD)
    if "video_format" in rule_names:
        vf_vars = rule_names["video_format"]
        vf_cands = [
            str(item_metadata.get("filepath") or ""),
            str(item_metadata.get("file") or ""),
            str(item_metadata.get("edition") or ""),
            str(item_metadata.get("clean_tc") or ""),
            str(item_metadata.get("title") or "")
        ]
        vf_test_str = " ".join(c for c in vf_cands if c)
        matched_vf = None
        for name, pat in VIDEO_FORMAT_PATTERNS:
            if pat.search(vf_test_str):
                matched_vf = name
                break

        if matched_vf:
            h_pos = vf_vars.get("horizontal_align") or vf_vars.get("horizontal_position", "left")
            v_pos = vf_vars.get("vertical_align") or vf_vars.get("vertical_position", "bottom")
            layers.append({
                "name": f"video_format_{matched_vf}",
                "type": "text",
                "text": matched_vf,
                "font_path": font_to_use,
                "font_size": 38 if not is_landscape else 32,
                "font_color": "#FFFFFF",
                "back_color": "#00000099",
                "back_width": 305,
                "back_height": 105,
                "back_radius": 12,
                "horizontal_align": h_pos,
                "horizontal_offset": int(vf_vars.get("horizontal_offset", 15)),
                "vertical_align": v_pos,
                "vertical_offset": int(vf_vars.get("vertical_offset", 15))
            })

    return layers


# ==============================================================================
# MAIN SYNC WORKER
# ==============================================================================# Global execution state
_is_sync_running = False
_active_sync_server: Optional[str] = None
_cancel_requested = False
_last_sync_result = None
_sync_condition = threading.Condition()
_pending_sync_requests = []
_sync_queue_worker_active = False
_fast_lane_condition = threading.Condition()
_fast_lane_requests: List[Dict[str, Any]] = []
_fast_lane_worker_active = False


def is_overlay_sync_running() -> bool:
    with _sync_condition:
        from plex_image_cleanup import is_cleanup_running
        return _is_sync_running or (_sync_queue_worker_active and not is_cleanup_running())


def stop_overlay_sync() -> bool:
    global _cancel_requested
    with _sync_condition:
        _cancel_requested = True
        _pending_sync_requests.clear()
        _sync_condition.notify_all()
    with _fast_lane_condition:
        _fast_lane_requests.clear()
        _fast_lane_condition.notify_all()
    return True


def reset_overlay_sync_state() -> bool:
    global _is_sync_running, _cancel_requested
    with _sync_condition:
        _is_sync_running = False
        _cancel_requested = False
        _sync_condition.notify_all()
    return True


def get_last_sync_result() -> Optional[Dict[str, Any]]:
    return _last_sync_result


def _enqueue_fast_lane(request: Dict[str, Any]) -> bool:
    """Queue a targeted instant sync for a server that is NOT currently busy in the main worker."""
    global _fast_lane_worker_active
    fast_req = dict(request)
    if fast_req.get("target_items"):
        fast_req["target_items"] = [dict(t) for t in fast_req["target_items"]]
    execution_keys = ("target_server", "scope", "library", "base_dir", "assets_dir", "config_path", "log_file_path", "asset_type", "force_reapply")
    req_key = tuple(str(fast_req.get(k) or "") for k in execution_keys)
    with _fast_lane_condition:
        pending = next(
            (
                item for item in _fast_lane_requests
                if item.get("target_items")
                and tuple(str(item.get(k) or "") for k in execution_keys) == req_key
            ),
            None,
        )
        if pending is not None:
            seen = {json.dumps(t, sort_keys=True, default=str) for t in pending["target_items"]}
            for target in fast_req["target_items"]:
                identity = json.dumps(target, sort_keys=True, default=str)
                if identity not in seen:
                    pending["target_items"].append(target)
                    seen.add(identity)
        else:
            _fast_lane_requests.append(fast_req)
        if not _fast_lane_worker_active:
            _fast_lane_worker_active = True
            try:
                threading.Thread(target=_run_fast_lane_queue, daemon=True).start()
            except Exception:
                _fast_lane_worker_active = False
                if fast_req in _fast_lane_requests:
                    _fast_lane_requests.remove(fast_req)
                raise
        _fast_lane_condition.notify_all()
    return True


def _run_fast_lane_queue():
    global _fast_lane_worker_active
    while True:
        with _fast_lane_condition:
            if not _fast_lane_requests:
                _fast_lane_worker_active = False
                _fast_lane_condition.notify_all()
                return
            request = _fast_lane_requests.pop(0)
        try:
            # Skip only if the main sync is actively working on this exact same server
            req_srv = str(request.get("target_server") or "").strip().lower()
            with _sync_condition:
                from plex_image_cleanup import is_cleanup_running
                same_server_busy = (_is_sync_running and (_active_sync_server is None or _active_sync_server == req_srv)) or is_cleanup_running()
            if same_server_busy:
                with _sync_condition:
                    _pending_sync_requests.append(request)
                continue
            asyncio.run(_run_overlay_sync_task(**request, _fast_lane=True))
        except Exception:
            logger.exception("[OverlaySync] Fast-lane targeted overlay sync failed.")


def submit_overlay_sync_task(**options):
    global _sync_queue_worker_active
    targets = options.get("target_items")
    if targets == []:
        return {"success": True, "queued": False, "message": "No target items supplied. Overlay sync skipped."}
    request = dict(options)
    if targets is not None:
        request["target_items"] = [dict(target) for target in targets]
    execution_keys = ("target_server", "scope", "library", "base_dir", "assets_dir", "config_path", "log_file_path", "asset_type", "force_reapply")
    request_key = tuple(str(request.get(key) or "") for key in execution_keys)
    dispatched_fast_lane_server: Optional[str] = None
    with _sync_condition:
        from plex_image_cleanup import is_cleanup_running
        busy = _is_sync_running or _sync_queue_worker_active or is_cleanup_running()
        if busy and not targets:
            return {"success": False, "is_running": True, "error": "A dynamic overlay sync task is already running."}
        # If the main worker is busy on a DIFFERENT server (e.g. a long SILO full scan),
        # dispatch targeted instant syncs for the idle server immediately via the fast-lane
        # so new Plex/primary titlecards and posters are never blocked for hours.
        if busy and targets and _is_sync_running and not is_cleanup_running() and _active_sync_server:
            req_srv = str(request.get("target_server") or "all").strip().lower()
            target_srvs = {
                str(t.get("server_type") or "").strip().lower()
                for t in targets
                if str(t.get("server_type") or "").strip()
            }
            candidate_srv = None
            if req_srv not in ("", "all") and req_srv != _active_sync_server:
                candidate_srv = req_srv
            elif req_srv in ("", "all") and len(target_srvs) == 1:
                only_srv = next(iter(target_srvs))
                if only_srv != _active_sync_server:
                    candidate_srv = only_srv
            elif req_srv in ("", "all") and not target_srvs and _active_sync_server != "plex":
                candidate_srv = "plex"
            if candidate_srv:
                dispatched_fast_lane_server = candidate_srv
        pending = next((item for item in _pending_sync_requests
                        if item.get("target_items") and
                        tuple(str(item.get(key) or "") for key in execution_keys) == request_key), None)
        if pending is not None:
            seen = {json.dumps(target, sort_keys=True, default=str) for target in pending["target_items"]}
            for target in request["target_items"]:
                identity = json.dumps(target, sort_keys=True, default=str)
                if identity not in seen:
                    pending["target_items"].append(target)
                    seen.add(identity)
        else:
            _pending_sync_requests.append(request)
        if not _sync_queue_worker_active:
            _sync_queue_worker_active = True
            try:
                threading.Thread(target=_run_overlay_sync_queue, daemon=True).start()
            except Exception:
                _sync_queue_worker_active = False
                _pending_sync_requests.remove(request)
                raise
        _sync_condition.notify_all()
    if dispatched_fast_lane_server:
        try:
            fast_opts = dict(request)
            fast_opts["target_server"] = dispatched_fast_lane_server
            _enqueue_fast_lane(fast_opts)
            logger.info(
                "[OverlaySync] Fast-lane dispatched %d target item(s) directly to %s while %s sync is running.",
                len(targets), dispatched_fast_lane_server.upper(), _active_sync_server.upper() if _active_sync_server else "OTHER",
            )
        except Exception as fl_err:
            logger.warning("[OverlaySync] Could not dispatch fast-lane sync for %s: %s", dispatched_fast_lane_server, fl_err)
    logger.info("[OverlaySync] %s sync request for %s target item(s).", "Queued" if busy else "Accepted", len(targets) if targets else "all")
    return {"success": True, "queued": busy, "message": "Dynamic overlay sync queued." if busy else "Dynamic overlay sync started."}


def _run_overlay_sync_queue():
    global _sync_queue_worker_active
    while True:
        with _sync_condition:
            from plex_image_cleanup import is_cleanup_running
            _sync_condition.wait_for(lambda: not _is_sync_running and not is_cleanup_running())
            if not _pending_sync_requests:
                _sync_queue_worker_active = False
                _sync_condition.notify_all()
                return
            request = _pending_sync_requests.pop(0)
        try:
            result = asyncio.run(run_overlay_sync_task(**request))
            if result.get("is_running"):
                with _sync_condition:
                    _pending_sync_requests.insert(0, request)
        except Exception:
            logger.exception("[OverlaySync] Queued overlay sync failed.")


def _resolution_rank(res: Optional[str]) -> int:
    if not res:
        return -1
    if res == "4K":
        return 2160
    digits = re.sub(r"\D", "", str(res))
    # Non-numeric Plex values like "sd" ("sdp") still beat "no resolution found"
    return int(digits) if digits else 1


def _silo_item_quality_rank(item: Dict[str, Any]) -> tuple:
    """Rank duplicate Silo library entries sharing one content_id so 4K/DV/HDR always wins."""
    res_rank = _resolution_rank(item.get("resolution"))
    lib_name = str(item.get("library_name") or "").lower()
    is_4k_lib = 1 if any(k in lib_name for k in ("4k", "uhd", "2160")) else 0
    has_dv = 1 if item.get("has_dolby_vision") else 0
    has_hdr = 1 if item.get("has_hdr") else 0
    return (res_rank, is_4k_lib, has_dv, has_hdr)


def _dedupe_silo_items_prefer_best(items: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], int]:
    """
    Deduplicate Silo items that share the same content_id across libraries
    (e.g. '4K Movies' and 'Movies'). Keeps the highest-quality version so
    dynamic_overlay_cache and Silo's single artwork slot never ping-pong
    between 4K and 1080p on every sync run.
    """
    best_by_id: Dict[str, Dict[str, Any]] = {}
    order: List[str] = []
    dropped = 0
    for item in items:
        cid = str(item.get("id") or "").strip()
        if not cid:
            continue
        if cid not in best_by_id:
            best_by_id[cid] = item
            order.append(cid)
        else:
            dropped += 1
            if _silo_item_quality_rank(item) > _silo_item_quality_rank(best_by_id[cid]):
                best_by_id[cid] = item
    return [best_by_id[cid] for cid in order], dropped


def _plex_media_resolution(media) -> Optional[str]:
    width = int(media.get("width") or 0)
    height = int(media.get("height") or 0)
    vr = str(media.get("videoResolution") or "").strip().lower()
    if width >= 3840 or height >= 2160 or vr in ("4k", "2160", "2160p", "uhd"):
        return "4K"
    if vr in ("1080", "1080p", "720", "720p", "576", "576p", "480", "480p", "sd"):
        return vr if vr.endswith("p") else f"{vr}p"
    for tier, min_width, min_height in (("1080p", 1920, 1080), ("720p", 1280, 720), ("576p", 720, 576), ("480p", 640, 480)):
        if width >= min_width or height >= min_height:
            return tier
    return None


def _plex_season_resolutions(videos) -> Dict[str, str]:
    """Highest resolution per season (keyed by season index string) across all episode media versions."""
    best: Dict[str, str] = {}
    for video in videos:
        season = video.get("parentIndex")
        if season is None:
            continue
        for media in video.findall("Media"):
            res = _plex_media_resolution(media)
            if res and _resolution_rank(res) > _resolution_rank(best.get(season)):
                best[season] = res
    return best


def _plex_latest_episode_air_date(videos) -> Optional[str]:
    """Latest aired episode date (YYYY-MM-DD) from Plex Video nodes' originallyAvailableAt."""
    today_iso = date.today().isoformat()
    latest: Optional[str] = None
    for video in videos:
        raw = str(video.get("originallyAvailableAt") or "").strip()[:10]
        if len(raw) == 10:
            try:
                date.fromisoformat(raw)
            except ValueError:
                continue
            if raw <= today_iso and (latest is None or raw > latest):
                latest = raw
    return latest


@functools.lru_cache(maxsize=64)
def _overlay_file_text(path_str: str, mtime: float) -> str:
    try:
        return Path(path_str).read_text(encoding="utf-8", errors="ignore").lower()
    except OSError:
        return ""


def _rule_files_mention(overlays_dir: Path, rules, keyword: str) -> bool:
    """True if any external overlay file referenced by the rules (e.g. Kometa media_info.yml) contains keyword."""
    for rule in rules:
        if not isinstance(rule, dict) or not rule.get("file"):
            continue
        name = str(rule["file"]).strip()
        name = name[7:] if name.startswith("config/") else name
        candidates = [overlays_dir / "configs" / name, Path(name)]
        if "/" in name or "\\" in name:
            candidates.append(overlays_dir / "configs" / re.split(r"[\\/]", name)[-1])
        for candidate in candidates:
            try:
                if candidate.is_file():
                    if keyword in _overlay_file_text(str(candidate), candidate.stat().st_mtime):
                        return True
                    break
            except OSError:
                continue
    return False


_REGIONAL_LANG_BLOCK_RE = re.compile(
    r"(?i)(?:audio|subtitle)_languages?\s*:(?:[ \t]*[^\n]*|(?:\r?\n[ \t]*-[ \t]*[^\n]+)+)"
)
_REGIONAL_LANG_TOKEN_RE = re.compile(r"(?i)\b[a-z]{2,3}[-_](?:[a-z]{2,4}|\d{3})\b|\([^)]+\)")


def _rules_use_regional_languages(overlays_dir: Path, rules) -> bool:
    """True if library rules or referenced overlay YAMLs match regional language tags (e.g. fr-CA)."""
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        vars_dict = rule.get("template_variables") or rule.get("variables") or {}
        if any("-" in str(c) or "_" in str(c) for c in (vars_dict.get("languages") or [])):
            return True
        if rule.get("file"):
            name = str(rule["file"]).strip()
            name = name[7:] if name.startswith("config/") else name
            for candidate in (overlays_dir / "configs" / name, Path(name)):
                try:
                    if candidate.is_file():
                        txt = _overlay_file_text(str(candidate), candidate.stat().st_mtime)
                        for m in _REGIONAL_LANG_BLOCK_RE.finditer(txt):
                            if _REGIONAL_LANG_TOKEN_RE.search(m.group(0)):
                                return True
                        break
                except OSError:
                    continue
    return False


def _parse_plex_item(it, sec_title: str, sec_type: str) -> Optional[Dict[str, Any]]:
    rk = it.get("ratingKey")
    if not rk:
        return None
    t = it.get("title", "")
    rf = None
    part = it.find(".//Part")
    part_file = part.get("file") if part is not None else None
    if part_file:
        rf = Path(part_file).parent.name
    loc = it.find(".//Location")
    if not rf and loc is not None and loc.get("path"):
        rf = re.split(r"[\\/]+", loc.get("path").rstrip("\\/"))[-1]
    if not rf:
        rf = t

    res_val = "1080p"
    audio_c = None
    video_f = None
    med_elem = it.find(".//Media")
    if med_elem is not None:
        w = int(med_elem.get("width") or 0)
        vr = med_elem.get("videoResolution")
        if w >= 3840 or vr in ["4k", "2160"]:
            res_val = "4K"
        elif vr:
            res_val = f"{vr}p"
        audio_c = med_elem.get("audioCodec")
        video_f = med_elem.get("videoProfile")
    elif any(k in (sec_title or "").lower() or k in (rf or "").lower() or (part_file and k in part_file.lower()) for k in ["4k", "uhd", "2160"]):
        res_val = "4K"

    if any(k in (sec_title or "").lower() for k in ["4k", "uhd", "2160"]):
        res_val = "4K"

    dur = int(it.get("duration") or 0)
    aud_rating = it.get("audienceRating") or it.get("rating")

    year_val = None
    if it.get("year"):
        try:
            year_val = int(it.get("year"))
        except Exception:
            pass

    ed_val = it.get("editionTitle") or it.get("edition") or extract_edition(part_file, rf, t)
    s_up_at = it.get("updatedAt") or it.get("addedAt")
    added_at_raw = it.get("addedAt")

    guids = extract_plex_guids(it, recursive=True, fallback_paths=[rf, part_file])
    p_imdb = guids.get("imdb")
    p_tmdb = guids.get("tmdb")
    p_tvdb = guids.get("tvdb")

    labels: List[str] = []
    for lbl_elem in it.findall("Label"):
        lbl_tag = (lbl_elem.get("tag") or "").strip()
        if lbl_tag and lbl_tag not in labels:
            labels.append(lbl_tag)

    return {
        "id": rk,
        "title": t,
        "year": year_val,
        "library_name": sec_title,
        "media_type": sec_type,
        "root_folder": rf,
        "filepath": part_file,
        "media_file_path": part_file,
        "video_source": detect_video_source(part_file),
        "edition": ed_val,
        "server_updated_at": s_up_at,
        "added_at": added_at_raw,
        "server_thumb": it.get("thumb"),
        "leaf_count": it.get("leafCount"),
        "resolution": res_val,
        "rating": aud_rating,
        "audience_rating": aud_rating,
        "content_rating": it.get("contentRating"),
        "runtime_mins": dur // 60000 if dur > 0 else None,
        "studio": it.get("studio"),
        "audio_codec": audio_c,
        "video_format": video_f,
        **_extract_stream_overlay_metadata(it),
        "imdb_id": p_imdb,
        "tmdb_id": p_tmdb,
        "tvdb_id": p_tvdb,
        "labels": labels,
        "genres": [
            str(g.get("tag")).strip()
            for g in (it.get("Genre") or [])
            if isinstance(g, dict) and g.get("tag") and str(g.get("tag")).strip()
        ],
    }


_JELLYFIN_OVERLAY_ITEM_FIELDS = (
    "MediaStreams,MediaSources,Width,Height,OfficialRating,CustomRating,"
    "RunTimeTicks,Status,ProviderIds,ProductionYear,Studios,CommunityRating,"
    "CriticRating,DateModified,DateCreated,Path,Tags,Genres"
)


def _load_spoiler_blur_config(config_path: Optional[Path]) -> Dict[str, Any]:
    """Load TitleCard Spoiler Blur settings from config.json (supports grouped and flat layouts)."""
    default_cfg: Dict[str, Any] = {
        "enabled": False,
        "skip_dynamic_overlays": True,
        "tags": set(),
    }
    if not config_path or not config_path.exists():
        return default_cfg
    try:
        with open(config_path, "r", encoding="utf-8") as f:
            cfg = json.load(f) or {}
    except Exception:
        return default_cfg

    tc_part = cfg.get("TitleCardOverlayPart")
    if not isinstance(tc_part, dict):
        tc_part = {}

    raw_enabled = tc_part.get("EnableSpoilerBlur")
    if raw_enabled is None:
        raw_enabled = cfg.get("TitleCardEnableSpoilerBlur")
    enabled = str(raw_enabled or "").strip().lower() in ("true", "1", "yes")

    raw_skip = tc_part.get("SpoilerBlurSkipDynamicOverlays")
    if raw_skip is None:
        raw_skip = cfg.get("TitleCardSpoilerBlurSkipDynamicOverlays")
    if raw_skip is None or str(raw_skip).strip() == "":
        skip_dyn = True
    else:
        skip_dyn = str(raw_skip).strip().lower() in ("true", "1", "yes")

    raw_tags = tc_part.get("SpoilerBlurTags")
    if raw_tags is None:
        raw_tags = cfg.get("TitleCardSpoilerBlurTags")
    if raw_tags is None:
        raw_tags = ["blur_titlecards", "spoilable"]
    elif isinstance(raw_tags, str):
        raw_tags = [part for part in raw_tags.split(",")]
    elif not isinstance(raw_tags, (list, tuple, set)):
        raw_tags = []

    tags: Set[str] = {
        str(t).strip().lower()
        for t in raw_tags
        if t is not None and str(t).strip()
    }
    return {
        "enabled": enabled,
        "skip_dynamic_overlays": skip_dyn,
        "tags": tags,
    }


def _matches_spoiler_blur_tags(item_labels: Any, configured_tags: Set[str]) -> bool:
    """Case-insensitive exact match of show labels/tags against configured spoiler blur tags."""
    if not configured_tags or not item_labels:
        return False
    if isinstance(item_labels, str):
        candidates = item_labels.split(",")
    elif isinstance(item_labels, (list, tuple, set)):
        candidates = item_labels
    else:
        return False
    for lbl in candidates:
        if lbl is None:
            continue
        norm = str(lbl).strip().lower()
        if norm and norm in configured_tags:
            return True
    return False
_JELLYFIN_LIBRARY_PAGE_SIZE = 500


async def _fetch_jellyfin_library_items(
    http_client: httpx.AsyncClient,
    server_url: str,
    headers: Dict[str, str],
    base_params: Dict[str, Any],
    page_size: int = _JELLYFIN_LIBRARY_PAGE_SIZE,
) -> Tuple[List[Dict[str, Any]], int, Optional[str]]:
    """Fetch all items for a Jellyfin/Emby library using StartIndex/Limit pagination."""
    effective_page_size = page_size if page_size > 0 else _JELLYFIN_LIBRARY_PAGE_SIZE
    all_items: List[Dict[str, Any]] = []
    seen_ids = set()
    start_index = 0
    pages_fetched = 0

    while True:
        page_params = {
            **base_params,
            "StartIndex": start_index,
            "Limit": effective_page_size,
            "SortBy": "SortName",
            "SortOrder": "Ascending",
        }
        resp = await http_client.get(
            f"{server_url}/Items",
            params=page_params,
            headers=headers,
        )
        if resp.status_code != 200:
            snippet = (getattr(resp, "text", None) or "")[:120]
            return all_items, pages_fetched, f"HTTP {resp.status_code}: {snippet}"

        payload = resp.json() or {}
        pages_fetched += 1
        batch = payload.get("Items") or []
        raw_total = payload.get("TotalRecordCount")
        total_records = raw_total if isinstance(raw_total, int) and raw_total >= 0 else None

        added_this_page = 0
        for item_obj in batch:
            raw_id = item_obj.get("Id")
            item_key = str(raw_id) if raw_id is not None else None
            if item_key is not None:
                if item_key in seen_ids:
                    continue
                seen_ids.add(item_key)
            all_items.append(item_obj)
            added_this_page += 1

        if not batch or added_this_page == 0:
            break

        start_index += len(batch)
        if total_records is not None:
            if start_index >= total_records:
                break
        elif len(batch) < effective_page_size:
            break

    return all_items, pages_fetched, None


def _parse_jellyfin_item(item_obj: dict, lib_name: str) -> Optional[Dict[str, Any]]:
    it_id = item_obj.get("Id")
    if not it_id:
        return None
    it_name = item_obj.get("Name", "")
    it_type = "movie" if item_obj.get("Type") == "Movie" else "show"
    it_path = item_obj.get("Path") or next((source.get("Path") for source in item_obj.get("MediaSources") or [] if source.get("Path")), "")
    it_p = Path(it_path.replace("\\", "/")) if it_path else None
    if it_p:
        rf = it_p.name if (it_type == "show" or not it_p.suffix) else it_p.parent.name
    else:
        rf = it_name
    streams = item_obj.get("MediaStreams", [])
    if not streams and item_obj.get("MediaSources"):
        for ms in item_obj.get("MediaSources", []):
            streams.extend(ms.get("MediaStreams", []))

    audio_langs = []
    audio_lang_tags = []
    item_audio_c = None
    item_audio_t = None
    item_has_dv = False
    item_has_hdr = False
    vid_w = item_obj.get("Width") or 0
    vid_h = item_obj.get("Height") or 0
    for s in streams:
        stype = s.get("Type")
        if stype == "Audio":
            base_lang, full_tag = _extract_jellyfin_stream_language(s)
            if base_lang and base_lang not in audio_langs:
                audio_langs.append(base_lang)
            if full_tag and full_tag not in audio_lang_tags:
                audio_lang_tags.append(full_tag)
            if not item_audio_c and s.get("Codec"):
                item_audio_c = s.get("Codec")
            if not item_audio_t:
                item_audio_t = s.get("Title") or s.get("DisplayTitle")
        elif stype == "Video":
            sw = s.get("Width") or 0
            sh = s.get("Height") or 0
            if sw > vid_w:
                vid_w = sw
            if sh > vid_h:
                vid_h = sh
            st_hdr, st_dv = _jellyfin_video_stream_hdr_dv(s)
            if st_dv:
                item_has_dv = True
            if st_hdr:
                item_has_hdr = True

    res_val = "1080p"
    if any(k in (lib_name or "").lower() for k in ["4k", "uhd", "2160"]):
        res_val = "4K"
    elif vid_w >= 3800 or vid_h >= 2000:
        res_val = "4K"
    elif any(k in (it_path or "").lower() or k in (rf or "").lower() for k in ["4k", "uhd", "2160"]):
        res_val = "4K"
    elif vid_w >= 1900 or vid_h >= 1000:
        res_val = "1080p"
    elif vid_w >= 1200 or vid_h >= 700:
        res_val = "720p"
    elif vid_w > 0:
        res_val = f"{vid_h}p" if vid_h else f"{vid_w}p"
    else:
        res_val = "1080p"

    p_ids = item_obj.get("ProviderIds") or {}
    studios_list = [st.get("Name") for st in item_obj.get("Studios", []) if st.get("Name")]
    primary_network = studios_list[0] if studios_list else None
    ed_val = item_obj.get("Edition") or item_obj.get("Version") or extract_edition(it_path, it_name)
    s_up_at = item_obj.get("DateModified") or item_obj.get("DateCreated")
    added_at_raw = item_obj.get("DateCreated")

    return {
        "id": it_id,
        "title": it_name,
        "year": item_obj.get("ProductionYear"),
        "imdb_id": p_ids.get("Imdb"),
        "tmdb_id": p_ids.get("Tmdb"),
        "tvdb_id": p_ids.get("Tvdb"),
        "library_name": lib_name,
        "media_type": it_type,
        "root_folder": rf,
        "filepath": it_path,
        "media_file_path": it_path if it_type == "movie" else None,
        "video_source": detect_video_source(it_path) if it_type == "movie" else None,
        "edition": ed_val,
        "server_updated_at": s_up_at,
        "added_at": added_at_raw,
        "resolution": res_val,
        "rating": item_obj.get("CommunityRating"),
        "critic_rating": item_obj.get("CriticRating"),
        "content_rating": item_obj.get("OfficialRating") or item_obj.get("CustomRating"),
        "runtime_mins": (item_obj.get("RunTimeTicks", 0) // 600000000) or None,
        "status": item_obj.get("Status"),
        "audio_languages": audio_langs,
        "audio_language_tags": audio_lang_tags,
        **_extract_stream_overlay_metadata(item_obj),
        "audio_codec": item_audio_c,
        "audio_track_title": item_audio_t,
        "has_dolby_vision": item_has_dv,
        "has_hdr": item_has_hdr,
        "network": primary_network,
        "networks": studios_list,
        "studio": primary_network,
        "labels": [str(t).strip() for t in (item_obj.get("Tags") or []) if t is not None and str(t).strip()],
        "genres": [str(g).strip() for g in (item_obj.get("Genres") or []) if g is not None and str(g).strip()],
    }


async def search_overlay_sync_items(
    http_client, credentials, library_rules_map, query, target_server="all", library="all", limit=30,
):
    query = str(query or "").strip()
    if len(query) < 2:
        return {"items": [], "errors": []}
    limit = max(1, min(int(limit), 50))
    items = []
    errors = []
    seen = set()
    for server_type in ("plex", "jellyfin", "emby", "silo"):
        config = credentials.get(server_type) or {}
        if target_server not in ("all", server_type) or not config.get("enabled") or not config.get("url"):
            continue
        server_url = config["url"]
        excluded = {str(name).casefold() for name in config.get("excluded_libs", [])}
        headers = {"X-Plex-Token": config.get("token") or "", "Accept": "application/xml"} if server_type == "plex" else {
            "X-Emby-Token": config.get("api_key") or "",
            "Authorization": f'MediaBrowser Token="{config.get("api_key") or ""}"',
            "Accept": "application/json",
        }
        try:
            if server_type == "silo":
                silo = SiloClient(http_client, server_url, config["api_key"], config.get("profile_id"))
                for folder in await silo.libraries():
                    name = folder["name"]
                    if name.casefold() in excluded or (library != "all" and name.casefold() != library.casefold()):
                        continue
                    if not resolve_library_rules(name, folder["type"], library_rules_map)[1]:
                        continue
                    for row in await silo.catalog(folder["id"], folder["type"]):
                        identity = (server_type, row["content_id"])
                        if query.casefold() not in row.get("title", "").casefold() or identity in seen or len(items) >= limit:
                            continue
                        seen.add(identity)
                        items.append({"id": row["content_id"], "server_type": "silo", "library_name": name,
                                      "media_type": folder["type"], "title": row.get("title"), "year": row.get("year")})
                continue
            response = await http_client.get(server_url + ("/library/sections" if server_type == "plex" else "/Library/VirtualFolders"), headers=headers)
            if response.status_code != 200:
                errors.append(f"{server_type.upper()}: library search HTTP {response.status_code}")
                continue
            folders = list(fromstring(response.content)) if server_type == "plex" else response.json()
            for folder in folders:
                if len(items) >= limit:
                    break
                name = folder.get("title", "") if server_type == "plex" else folder.get("Name", "")
                media_type = folder.get("type", "") if server_type == "plex" else ("movie" if folder.get("CollectionType") == "movies" else "show")
                if server_type == "plex" and media_type not in ("movie", "show"):
                    continue
                if name.casefold() in excluded or (library != "all" and name.casefold() != library.casefold()):
                    continue
                if not resolve_library_rules(name, media_type, library_rules_map)[1]:
                    continue
                folder_id = folder.get("key", "") if server_type == "plex" else folder.get("ItemId") or folder.get("Id", "")
                if not folder_id:
                    continue
                if server_type == "plex":
                    response = await http_client.get(
                        f"{server_url}/library/sections/{urllib.parse.quote(str(folder_id), safe='')}/all",
                        params={"title": query, "type": "1" if media_type == "movie" else "2", "X-Plex-Container-Start": 0, "X-Plex-Container-Size": limit - len(items)},
                        headers=headers,
                    )
                else:
                    response = await http_client.get(
                        f"{server_url}/Items", headers=headers,
                        params={"ParentId": folder_id, "Recursive": "true", "IncludeItemTypes": "Movie,Series", "SearchTerm": query,
                            "CollapseBoxSetItems": "false", "Limit": limit - len(items), "Fields": "ProductionYear"},
                    )
                if response.status_code != 200:
                    errors.append(f"{server_type.upper()} / {name}: search HTTP {response.status_code}")
                    continue
                nodes = list(fromstring(response.content)) if server_type == "plex" else response.json().get("Items", [])
                for node in nodes:
                    item_id = str(node.get("ratingKey") or "") if server_type == "plex" else str(node.get("Id") or "")
                    kind = node.get("type") if server_type == "plex" else {"Movie": "movie", "Series": "show"}.get(node.get("Type"))
                    identity = (server_type, item_id)
                    if not item_id or kind not in ("movie", "show") or identity in seen:
                        continue
                    if not resolve_library_rules(name, kind, library_rules_map)[1]:
                        continue
                    seen.add(identity)
                    items.append({"id": item_id, "server_type": server_type, "library_name": name, "media_type": kind,
                                  "title": node.get("title") if server_type == "plex" else node.get("Name"),
                                  "year": node.get("year") if server_type == "plex" else node.get("ProductionYear")})
                    if len(items) >= limit:
                        break
        except Exception as error:
            errors.append(f"{server_type.upper()}: search failed ({type(error).__name__})")
    return {"items": items, "errors": errors}


def _overlay_target_provider_ids(item):
    identifiers = {}
    for provider in ("tmdb", "tvdb", "imdb"):
        value = item.get(f"{provider}_id") or item.get(f"{provider}id")
        normalized = str(value or "").strip().lower()
        if normalized not in ("", "false", "none", "null", "0"):
            identifiers[provider] = normalized.removeprefix(f"{provider}://")
    root = str(item.get("Rootfolder") or item.get("root_folder") or "")
    for provider, value in re.findall(r"[\[{](tmdb|tvdb|imdb)[-=:]([^\]}]+)[\]}]", root, re.IGNORECASE):
        identifiers.setdefault(provider.lower(), value.strip().lower())
    return identifiers


def _overlay_target_parent_title(item):
    title = str(item.get("Title") or item.get("title") or "").strip()
    asset_type = str(item.get("Type") or "").lower()
    if asset_type == "season":
        return re.sub(r"\s*\|\s*season\s+\d+\s*$", "", title, flags=re.IGNORECASE).strip()
    if asset_type == "episode" or not title:
        root = str(item.get("Rootfolder") or item.get("root_folder") or "").replace("\\", "/").rstrip("/").split("/")[-1]
        root = re.sub(r"\s*\[[^\]]+\]", "", root).strip()
        previous = None
        while root != previous:
            previous = root
            root = re.sub(r"\s*\((?:\d{4}|[a-z]{2,3})\)\s*$", "", root, flags=re.IGNORECASE).strip()
        return root
    return title


def _matches_overlay_target(item, target):
    library_name = str(target.get("LibraryName") or target.get("library_name") or "").strip().casefold()
    if library_name and library_name != "all" and library_name != str(item.get("library_name") or "").strip().casefold():
        return False
    target_id = str(target.get("id") or target.get("ratingKey") or "").strip()
    if target_id:
        return target_id == str(item.get("id") or "")
    expected_ids = _overlay_target_provider_ids(target)
    actual_ids = _overlay_target_provider_ids(item)
    common_providers = expected_ids.keys() & actual_ids.keys()
    if common_providers:
        return any(expected_ids[provider] == actual_ids[provider] for provider in common_providers)
    expected_root = str(target.get("Rootfolder") or target.get("root_folder") or "").strip().casefold()
    actual_root = str(item.get("root_folder") or "").strip().casefold()
    if expected_root and expected_root == actual_root:
        return True
    expected_title = _overlay_target_parent_title(target).casefold()
    return bool(expected_title and expected_title == str(item.get("title") or "").strip().casefold())


def _overlay_target_includes(item, targets, asset_type, season_number=None, episode_number=None):
    if not targets:
        return True
    for target in targets:
        if not _matches_overlay_target(item, target):
            continue
        target_type = str(target.get("asset_type") or target.get("Type") or "").strip().lower()
        target_season = target.get("season_number")
        target_episode = target.get("episode_number")
        title = str(target.get("Title") or target.get("title") or "")
        if target_type in ("episode", "titlecard"):
            coordinates = re.search(r"\bS(\d+)E(\d+)\b", title, re.IGNORECASE)
            if coordinates:
                target_season = int(coordinates.group(1))
                target_episode = int(coordinates.group(2))
            try:
                if asset_type == "titlecard" and int(target_season) == season_number and (
                    episode_number is None or int(target_episode) == episode_number
                ):
                    return True
            except (TypeError, ValueError):
                pass
        elif target_type == "season":
            coordinates = re.search(r"\bSeason\s*(\d+)\b", title, re.IGNORECASE)
            if coordinates:
                target_season = int(coordinates.group(1))
            try:
                if asset_type == "season" and int(target_season) == season_number:
                    return True
            except (TypeError, ValueError):
                pass
        elif target_type in ("background", "backdrop"):
            if asset_type == "background":
                return True
        elif target_type in ("movie", "show", "poster"):
            if asset_type == "poster":
                return True
        elif not target_type:
            return True
    return False


def _asset_type_includes(selected_asset_type, asset_type):
    return not selected_asset_type or selected_asset_type == asset_type


async def _fetch_overlay_target_items(
    http_client, server_type, server_url, credentials, targets, library,
    excluded_libraries, library_rules_map, write_log,
):
    items = []
    seen = set()
    excluded = {str(name).lower() for name in excluded_libraries}
    for target in targets:
        target_server = str(target.get("server_type") or server_type).lower()
        if target_server != server_type:
            continue
        item_id = str(target.get("id") or target.get("ratingKey") or "").strip()
        library_name = str(target.get("library_name") or target.get("LibraryName") or "").strip()
        if not item_id or not library_name or library_name.lower() == "all" or item_id in seen:
            continue
        if library_name.lower() in excluded or (library != "all" and library.lower() != library_name.lower()):
            continue
        media_type = str(target.get("media_type") or "show").lower()
        if not resolve_library_rules(library_name, media_type, library_rules_map)[1]:
            continue
        seen.add(item_id)
        try:
            if server_type == "silo":
                silo = SiloClient(http_client, server_url, credentials["api_key"], credentials.get("profile_id"))
                for folder in await silo.libraries():
                    if folder["name"].casefold() == library_name.casefold():
                        items.extend(await silo.library_items(folder, item_id))
            elif server_type == "plex":
                response = await http_client.get(
                    f"{server_url}/library/metadata/{urllib.parse.quote(item_id, safe='')}",
                    headers={"X-Plex-Token": credentials.get("token"), "Accept": "application/xml"},
                )
                if response.status_code != 200:
                    write_log(f"  [-] Target '{item_id}' ({library_name}): HTTP {response.status_code}. Skipping.")
                    continue
                root = fromstring(response.content)
                for node in list(root):
                    if node.tag in ("Directory", "Video") and str(node.get("ratingKey")) == item_id and node.get("type") in ("movie", "show"):
                        item = _parse_plex_item(node, root.get("librarySectionTitle") or library_name, node.get("type"))
                        if item:
                            items.append(item)
            else:
                response = await http_client.get(
                    f"{server_url}/Items",
                    params={"Ids": item_id, "CollapseBoxSetItems": "false", "Fields": "Path,ProviderIds,ProductionYear,MediaStreams,MediaSources,Width,Height,OfficialRating,CustomRating,RunTimeTicks,Status,Studios,CommunityRating,CriticRating,DateModified,DateCreated"},
                    headers={
                        "X-Emby-Token": credentials.get("api_key") or "",
                        "Authorization": f'MediaBrowser Token="{credentials.get("api_key") or ""}"',
                        "Accept": "application/json",
                    },
                )
                if response.status_code != 200:
                    write_log(f"  [-] Target '{item_id}' ({library_name}): HTTP {response.status_code}. Skipping.")
                    continue
                for node in response.json().get("Items", []):
                    if str(node.get("Id")) == item_id and node.get("Type") in ("Movie", "Series"):
                        item = _parse_jellyfin_item(node, library_name)
                        if item:
                            items.append(item)
        except Exception as error:
            write_log(f"  [-] Target '{item_id}' ({library_name}): {format_sync_error(error, phase='fetching targeted metadata')}")
    return items


def _open_overlay_sync_log(log_file_path: Path, *, rotate: bool = True):
    from log_rotation import rotate_run_log
    log_file_path.parent.mkdir(parents=True, exist_ok=True)
    if rotate:
        rotate_run_log(log_file_path)
    return log_file_path.open("a", encoding="utf-8", buffering=1)


async def run_overlay_sync_task(
    target_server: str = "all",
    scope: str = "incremental",
    library: str = "all",
    base_dir: Optional[Path] = None,
    assets_dir: Optional[Path] = None,
    config_path: Optional[Path] = None,
    log_file_path: Optional[Path] = None,
    target_items: Optional[List[Dict[str, Any]]] = None,
    asset_type: Optional[str] = None,
    force_reapply: bool = False
) -> Dict[str, Any]:
    global _is_sync_running, _active_sync_server
    try:
        from dynamic_overlays_service import get_dynamic_overlays_settings
        if not get_dynamic_overlays_settings().get("enabled", False):
            return {"success": False, "error": "Dynamic Overlays is disabled in settings.", "is_enabled": False}
    except Exception as check_err:
        logger.error("Could not verify Dynamic Overlays master switch; refusing to start sync: %s", check_err)
        return {"success": False, "error": "Could not verify Dynamic Overlays master switch.", "is_enabled": False}
    with _sync_condition:
        from plex_image_cleanup import is_cleanup_running
        if _is_sync_running or is_cleanup_running():
            return {"success": False, "is_running": True, "error": "A dynamic overlay sync task is already running."}
        _is_sync_running = True
    try:
        return await _run_overlay_sync_task(
            target_server=target_server, scope=scope, library=library, base_dir=base_dir,
            assets_dir=assets_dir, config_path=config_path, log_file_path=log_file_path,
            target_items=target_items, asset_type=asset_type, force_reapply=force_reapply,
        )
    finally:
        with _sync_condition:
            _is_sync_running = False
            _active_sync_server = None
            _sync_condition.notify_all()


async def _run_overlay_sync_task(
    target_server: str = "all",
    scope: str = "incremental",
    library: str = "all",
    base_dir: Optional[Path] = None,
    assets_dir: Optional[Path] = None,
    config_path: Optional[Path] = None,
    log_file_path: Optional[Path] = None,
    target_items: Optional[List[Dict[str, Any]]] = None,
    asset_type: Optional[str] = None,
    force_reapply: bool = False,
    _fast_lane: bool = False,
) -> Dict[str, Any]:
    """
    Main execution worker for Dynamic Overlay Sync.
    Executes in-memory compositing of clean assets and uploads overlaid artwork to media servers.
    Supports instant target mode when newly generated assets are passed via target_items.
    """
    global _last_sync_result, _cancel_requested
    try:
        from dynamic_overlays_service import get_dynamic_overlays_settings
        sync_settings = get_dynamic_overlays_settings()
        if not sync_settings.get("enabled", False):
            return {"success": False, "error": "Dynamic Overlays is disabled in settings.", "is_enabled": False}
    except Exception as check_err:
        logger.error("Could not verify Dynamic Overlays master switch; refusing to run sync: %s", check_err)
        return {"success": False, "error": "Could not verify Dynamic Overlays master switch.", "is_enabled": False}

    dry_run = bool(sync_settings.get("change_detection_dry_run", True))
    _cancel_requested = False
    sync_started_at = time.monotonic()

    if not base_dir:
        base_dir = Path(".")
    if not config_path:
        config_path = base_dir / "config.json"
    if not assets_dir:
        assets_dir = base_dir / "assets"
    if not log_file_path:
        log_file_path = base_dir / "UILogs" / "DynamicOverlaysSync.log"

    log_file_handle = None
    try:
        # Never rotate away the active log file while another sync (main or fast-lane) holds it open
        should_rotate_log = (not _fast_lane)
        log_file_handle = _open_overlay_sync_log(log_file_path, rotate=should_rotate_log)
    except OSError as error:
        logger.error("[OverlaySync] Could not open active sync log (%s)", type(error).__name__)

    def write_log(msg: str):
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        line = f"[{now_str}] {msg}\n"
        if log_file_handle and not log_file_handle.closed:
            try:
                log_file_handle.write(line)
            except Exception:
                pass
        else:
            try:
                with open(log_file_path, "a", encoding="utf-8") as lf:
                    lf.write(line)
            except Exception:
                pass

    if dry_run:
        write_log("DRY RUN is active: overlays will be evaluated and rendered into Dry-Run Previews, but no artwork will be uploaded or marked synced.")

    # Fast targeted item handling
    is_target_mode = bool(target_items)
    asset_type_filter = str(asset_type or "").strip().lower() or None
    force_target_sync = bool(force_reapply) or (is_target_mode and any(item.get("force_reapply", True) for item in target_items))
    direct_id_targets = [item for item in (target_items or []) if item.get("id") or item.get("ratingKey")]
    target_libs = set()
    target_roots = set()
    target_titles = set()
    if is_target_mode:
        for t_item in target_items:
            lib_v = str(t_item.get("LibraryName") or t_item.get("library_name") or "").strip().lower()
            if lib_v and lib_v != "all":
                target_libs.add(lib_v)
            root_v = str(t_item.get("Rootfolder") or t_item.get("root_folder") or "").strip().lower()
            if root_v:
                target_roots.add(root_v)
            title_v = _overlay_target_parent_title(t_item).lower()
            if title_v:
                target_titles.add(title_v)

        target_roots = {r for r in target_roots if r}
        target_titles = {t for t in target_titles if t}

    # Pre-sync: if AniMetaFill is enabled, trigger quick anime classification first (skip on fast single-item targeted runs)
    if not is_target_mode:
        try:
            from animetafill_service import is_animetafill_enabled, run_animetafill_sync
            if is_animetafill_enabled():
                with open(log_file_path, "a", encoding="utf-8") as f:
                    f.write(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Notice: Running AniMetaFill anime classification prior to overlay compositing...\n")
                run_animetafill_sync(force=False)
        except Exception as a_err:
            logger.debug(f"[OverlaySync] AniMetaFill pre-run skipped: {a_err}")

    overlays_dir = base_dir / "Overlayfiles" / "dynamic_overlays"
    if not overlays_dir.exists():
        legacy = base_dir / "Overlayfiles" / "kometa"
        if legacy.exists():
            overlays_dir = legacy
        elif (PROJECT_ROOT / "Overlayfiles" / "dynamic_overlays").exists():
            overlays_dir = PROJECT_ROOT / "Overlayfiles" / "dynamic_overlays"
        elif Path("/app/Overlayfiles/dynamic_overlays").exists():
            overlays_dir = Path("/app/Overlayfiles/dynamic_overlays")
    cache = await asyncio.to_thread(OverlayCache, base_dir / "database" / "overlay_cache.db")

    try:
        write_log("=" * 70)
        write_log("STARTING DYNAMIC OVERLAYS SYNC TASK")
        write_log(f"Target Server: {target_server.upper()} | Scope: {('TARGETED' if is_target_mode else scope).upper()} | Target Library: {library}")
        if asset_type_filter:
            write_log(f"Asset Type Filter: {asset_type_filter}")
        if force_reapply:
            write_log("Force Reapply: enabled for the selected asset type")
        if is_target_mode:
            write_log(f"Instant Target Mode Active: Processing {len(target_items)} target item(s).")
            if target_libs:
                write_log(f"Target Library Filter: {', '.join(target_libs)}")
        write_log("Clean originals in AssetPath remain untouched. Overlays composited in RAM.")
        write_log("=" * 70)

        # 1. Parse credentials
        server_creds = get_server_credentials(config_path)
        spoiler_blur_cfg = _load_spoiler_blur_config(config_path)
        real_asset_path = server_creds.get("asset_path") or resolve_configured_asset_path(assets_dir)
        write_log(f"Asset Path: '{real_asset_path}' (clean originals)")
        if not real_asset_path.exists():
            err = f"Asset directory '{real_asset_path}' does not exist. Aborting sync."
            write_log(f"ERROR: {err}")
            write_log("=" * 70)
            res = {"success": False, "error": err}
            _last_sync_result = res
            return res

        # 2. Parse active rules from config.yml
        library_rules_map = {}
        config_yml = overlays_dir / "configs" / "config.yml"
        if config_yml.exists():
            try:
                import yaml
                with open(config_yml, "r", encoding="utf-8") as yf:
                    raw_cfg = yaml.safe_load(yf) or {}
                    raw_libs = raw_cfg.get("libraries", {})
                    for l_name, l_data in raw_libs.items():
                        if isinstance(l_data, dict):
                            rules = l_data.get("overlay_files") or l_data.get("overlays") or []
                            if rules:
                                library_rules_map[l_name.lower()] = rules
                write_log(f"Loaded dynamic overlay rules for {len(library_rules_map)} library(ies) from config.yml.")
            except Exception as ye:
                write_log(f"Warning loading config.yml: {ye}")

        if library_rules_map:
            native_only_defaults = {"resolution", "ratings", "rating", "single_rating", "streaming", "genre", "genres"}
            referenced_non_native = sorted({
                f"{str(rule['default']).strip()}.yml"
                for lib_rules in library_rules_map.values()
                for rule in lib_rules
                if isinstance(rule, dict)
                and rule.get("default")
                and str(rule["default"]).strip().lower() not in native_only_defaults
            })
            if referenced_non_native:
                candidate_default_dirs = _get_overlay_config_engine(overlays_dir).candidate_default_dirs
                missing_defaults = [
                    fname for fname in referenced_non_native + ["templates.yml"]
                    if not any((d / fname).is_file() for d in candidate_default_dirs)
                ]
                if missing_defaults:
                    try:
                        from overlay_resolver import OverlayResolver
                        resolver_root = overlays_dir.parent.parent if overlays_dir.parent.name.lower() == "overlayfiles" else base_dir
                        ensure_resolver = OverlayResolver(resolver_root, overlays_dir=overlays_dir)
                        ensure_res = await ensure_resolver.ensure_default_templates(missing_defaults)
                        downloaded = ensure_res.get("downloaded") or []
                        if downloaded:
                            write_log(f"Auto-imported {len(downloaded)} missing overlay default template(s): {', '.join(downloaded)}")
                        if ensure_res.get("errors"):
                            write_log(f"Warning: Could not auto-download missing default template(s): {'; '.join(ensure_res['errors'])}")
                    except Exception as ensure_err:
                        write_log(f"Warning: Auto-import of missing default templates skipped: {ensure_err}")
                    missing_defaults = [
                        fname for fname in referenced_non_native + ["templates.yml"]
                        if not any((d / fname).is_file() for d in candidate_default_dirs)
                    ]
                if missing_defaults:
                    write_log(
                        f"Warning: Missing default overlay template file(s): {', '.join(missing_defaults)}. "
                        "Non-native overlays may not render as expected until you run 'Import Default Templates' "
                        "or 'Fetch All Missing' in Dynamic Overlays -> Assets & Defaults."
                    )

        if not library_rules_map:
            msg = "No libraries configured with dynamic overlay rules in config.yml. Sync skipped."
            write_log(f"Notice: {msg}")
            write_log("=" * 70)
            res = {"success": True, "message": msg, "stats": {"synced": 0, "skipped": 0, "failed": 0}}
            _last_sync_result = res
            return res

        if library != "all":
            matched_k, matched_rules = resolve_library_rules(library, "movie", library_rules_map)
            if matched_k == "none" or not matched_rules:
                msg = f"Target library '{library}' has no dynamic overlay rules configured. Sync skipped."
                write_log(f"Notice: {msg}")
                write_log("=" * 70)
                res = {"success": True, "message": msg, "stats": {"synced": 0, "skipped": 0, "failed": 0}}
                _last_sync_result = res
                return res

        # 3. Determine active servers (primary enabled server + optional additional_servers for multi-server overlay sync)
        additional_servers = {
            str(s).strip().lower()
            for s in (sync_settings.get("additional_servers") or [])
            if str(s).strip().lower() in ("plex", "jellyfin", "emby", "silo")
        }
        servers_to_run = []
        extra_active = []
        for s_name in ("plex", "jellyfin", "emby", "silo"):
            s_cfg = server_creds.get(s_name) or {}
            has_auth = bool(s_cfg.get("token") if s_name == "plex" else s_cfg.get("api_key"))
            is_enabled = bool(s_cfg.get("enabled"))
            is_extra = s_name in additional_servers and not is_enabled
            if target_server in ["all", s_name] and s_cfg.get("url") and has_auth and (is_enabled or is_extra):
                servers_to_run.append(s_name)
                if is_extra:
                    extra_active.append(s_name)
        if extra_active:
            write_log(f"Additional overlay target(s) enabled: {', '.join(s.upper() for s in extra_active)}")

        if not servers_to_run:
            msg = f"No media servers are enabled or configured matching target '{target_server}'."
            write_log(f"Notice: {msg}")
            write_log("=" * 70)
            res = {"success": True, "message": msg, "stats": {"synced": 0, "skipped": 0, "failed": 0}}
            _last_sync_result = res
            return res

        total_synced = 0
        total_skipped = 0
        total_failed = 0

        provider_run_state = RatingsProviderRunState()
        from language_upgrade_service import LanguageUpgradeCollector
        language_upgrade_collector = LanguageUpgradeCollector(
            base_dir=base_dir,
            config_path=config_path,
            settings=sync_settings,
            write_log=write_log,
        )
        async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=15.0)) as http_client:
            maintainerr_index = None
            raw_cfg = {}
            if config_path and config_path.exists():
                try:
                    with open(config_path, "r", encoding="utf-8") as cfg_f:
                        parsed_cfg = json.load(cfg_f)
                    if isinstance(parsed_cfg, dict):
                        raw_cfg = parsed_cfg
                except Exception as cfg_err:
                    logger.debug(f"[Maintainerr] Could not read config.json: {cfg_err}")
            maintainerr_creds = get_maintainerr_credentials(raw_cfg)
            if maintainerr_creds["enabled"]:
                write_log(f"[Maintainerr] Fetching collection overlay data from {maintainerr_creds['url']}...")
                maintainerr_index = await fetch_maintainerr_overlay_index(
                    http_client,
                    maintainerr_creds["url"],
                    maintainerr_creds["api_key"],
                )
                total_m = len((maintainerr_index or {}).get("by_server_id") or {})
                write_log(f"[Maintainerr] Loaded {total_m} indexed item(s) from active collections.")
            for s_type in servers_to_run:
                global _active_sync_server
                if not _fast_lane:
                    with _sync_condition:
                        _active_sync_server = s_type
                write_log(f"\n>>> Processing Server: {s_type.upper()} <<<")
                creds = server_creds[s_type]
                s_url = creds["url"]
                language_upgrade_collector.register_server_creds(s_type, s_url, creds)
                excluded = creds.get("excluded_libs", [])

                # Discover items
                media_items = []
                if direct_id_targets:
                    media_items = await _fetch_overlay_target_items(
                        http_client, s_type, s_url, creds, direct_id_targets, library,
                        excluded, library_rules_map, write_log,
                    )
                    write_log(f"Instant Target Mode: Fetched {len(media_items)} item(s) directly by ID on {s_type.upper()}.")
                elif s_type == "silo":
                    silo = SiloClient(http_client, s_url, creds["api_key"], creds.get("profile_id"))
                    write_log("  [*] SILO: Querying libraries...")
                    for folder in await silo.libraries():
                        if _cancel_requested:
                            write_log("  [!] SILO: Scan cancelled by user.")
                            break
                        name = folder["name"]
                        if name.casefold() in {str(entry).casefold() for entry in excluded}:
                            continue
                        if library != "all" and library.casefold() != name.casefold():
                            continue
                        if is_target_mode and target_libs and name.lower() not in target_libs and not any(tl in name.lower() for tl in target_libs):
                            continue
                        if not resolve_library_rules(name, folder["type"], library_rules_map)[1]:
                            continue
                        if is_target_mode:
                            write_log(f"  [*] SILO: Targeted lookup in library '{name}' ({folder['type']})...")
                            bulk_rows = await silo.catalog(
                                library_id=folder["id"],
                                media_type=folder["type"],
                                include_file_paths=True,
                            )
                            matched_cids = []
                            seen_cids = set()
                            for row in bulk_rows:
                                candidate = silo._normalized_item_from_catalog_row(row, name, folder["id"])
                                if any(_matches_overlay_target(candidate, target) for target in target_items):
                                    cid = str(candidate["id"])
                                    if cid not in seen_cids:
                                        seen_cids.add(cid)
                                        matched_cids.append(cid)
                            if not matched_cids:
                                write_log(f"  [>] SILO: Target not present in '{name}' yet — skipping without waiting.")
                                continue
                            for cid in matched_cids:
                                if _cancel_requested:
                                    break
                                media_items.extend(await silo.library_items(
                                    folder,
                                    item_id=cid,
                                    require_stream_details=(folder["type"] == "movie"),
                                    progress_callback=write_log,
                                ))
                        else:
                            write_log(f"  [*] SILO: Scanning library '{name}' ({folder['type']})...")
                            media_items.extend(await silo.library_items(
                                folder,
                                require_stream_details=(folder["type"] == "movie"),
                                progress_callback=write_log,
                            ))
                    if len(media_items) > 1:
                        media_items, deduped_count = _dedupe_silo_items_prefer_best(media_items)
                        if deduped_count > 0:
                            write_log(f"  [i] SILO: Deduplicated {deduped_count} multi-library item(s) sharing the same content_id (keeping highest quality).")
                    write_log(f"  [+] SILO: Discovered {len(media_items)} movie/show items.")
                elif s_type == "plex":
                    token = creds.get("token")
                    try:
                        # Query Plex library sections
                        sec_resp = await http_client.get(
                            f"{s_url}/library/sections",
                            headers={"X-Plex-Token": token, "Accept": "application/xml"}
                        )
                        if sec_resp.status_code == 200:
                            sec_root = fromstring(sec_resp.content)
                            for d_sec in sec_root.findall(".//Directory"):
                                sec_title = d_sec.get("title", "")
                                sec_type = d_sec.get("type", "")
                                sec_key = d_sec.get("key", "")
                                if sec_type not in ["movie", "show"]:
                                    continue
                                if library != "all" and sec_title.lower() != library.lower():
                                    continue
                                if library == "all" and sec_title in excluded:
                                    continue
                                if is_target_mode and target_libs and sec_title.lower() not in target_libs and not any(tl in sec_title.lower() for tl in target_libs):
                                    continue
                                matched_k, matched_rules = resolve_library_rules(sec_title, sec_type, library_rules_map)
                                if matched_k == "none" or not matched_rules:
                                    write_log(f"  [>] Library '{sec_title}' is not configured for dynamic overlays. Skipping.")
                                    continue

                                sec_media_items = []
                                if is_target_mode and (target_titles or target_roots):
                                    searched_terms = target_titles | target_roots
                                    for s_term in searched_terms:
                                        clean_term = re.sub(r"\s*\(\d{4}\)$", "", s_term).strip()
                                        terms_to_try = [s_term]
                                        if clean_term and clean_term != s_term:
                                            terms_to_try.append(clean_term)
                                        for term in terms_to_try:
                                            try:
                                                search_url = f"{s_url}/library/sections/{sec_key}/all?title={urllib.parse.quote(term)}&includeGuids=1"
                                                search_resp = await http_client.get(search_url, headers={"X-Plex-Token": token, "Accept": "application/xml"})
                                                if search_resp.status_code == 200:
                                                    sr_root = fromstring(search_resp.content)
                                                    tag = ".//Directory" if sec_type == "show" else ".//Video"
                                                    for it in sr_root.findall(tag):
                                                        parsed_it = _parse_plex_item(it, sec_title, sec_type)
                                                        if parsed_it:
                                                            sec_media_items.append(parsed_it)
                                            except Exception as se_err:
                                                logger.debug(f"[OverlaySync] Targeted Plex search error for '{term}': {se_err}")

                                if not sec_media_items and not is_target_mode:
                                    # Query section items with bulk GUIDs (IMDb, TMDb, TVDb)
                                    items_resp = await http_client.get(
                                        f"{s_url}/library/sections/{sec_key}/all?includeGuids=1",
                                        headers={"X-Plex-Token": token, "Accept": "application/xml"}
                                    )
                                    if items_resp.status_code == 200:
                                        i_root = fromstring(items_resp.content)
                                        tag = ".//Directory" if sec_type == "show" else ".//Video"
                                        for it in i_root.findall(tag):
                                            parsed_it = _parse_plex_item(it, sec_title, sec_type)
                                            if parsed_it:
                                                sec_media_items.append(parsed_it)
                                elif is_target_mode and not any(_matches_overlay_target(item, target) for item in sec_media_items for target in target_items):
                                    # Fallback if targeted title search missed: fetch section XML and filter
                                    items_resp = await http_client.get(
                                        f"{s_url}/library/sections/{sec_key}/all?includeGuids=1",
                                        headers={"X-Plex-Token": token, "Accept": "application/xml"}
                                    )
                                    if items_resp.status_code == 200:
                                        i_root = fromstring(items_resp.content)
                                        tag = ".//Directory" if sec_type == "show" else ".//Video"
                                        for it in i_root.findall(tag):
                                            parsed_it = _parse_plex_item(it, sec_title, sec_type)
                                            if parsed_it:
                                                sec_media_items.append(parsed_it)

                                media_items.extend(sec_media_items)
                    except Exception as pe:
                        write_log(f"Error querying Plex API: {format_sync_error(pe, phase='querying plex API')}")

                elif s_type in ["jellyfin", "emby"]:
                    api_key = creds.get("api_key")
                    headers = {
                        "X-Emby-Token": api_key,
                        "Authorization": f'MediaBrowser Token="{api_key}"',
                        "Accept": "application/json"
                    }
                    try:
                        vf_resp = await http_client.get(f"{s_url}/Library/VirtualFolders", headers=headers)
                        if vf_resp.status_code == 200:
                            vfolders = vf_resp.json()
                            write_log(f"Connected to {s_type.upper()}. Found {len(vfolders)} library folder(s).")
                            for lib_obj in vfolders:
                                lib_name = lib_obj.get("Name", "")
                                lib_id = lib_obj.get("ItemId") or lib_obj.get("Id", "")
                                if library != "all" and lib_name.lower() != library.lower():
                                    continue
                                if library == "all" and any(lib_name.lower() == str(ex).lower() for ex in excluded):
                                    write_log(f"  [>] Library '{lib_name}' is in exclude list. Skipping.")
                                    continue
                                if is_target_mode and target_libs and lib_name.lower() not in target_libs and not any(tl in lib_name.lower() for tl in target_libs):
                                    continue
                                matched_k, matched_rules = resolve_library_rules(lib_name, "movie", library_rules_map)
                                if matched_k == "none" or not matched_rules:
                                    write_log(f"  [>] Library '{lib_name}' is not configured for dynamic overlays. Skipping.")
                                    continue

                                items_params = {
                                    "ParentId": lib_id,
                                    "Recursive": "true",
                                    "IncludeItemTypes": "Movie,Series",
                                    "CollapseBoxSetItems": "false",
                                    "Fields": _JELLYFIN_OVERLAY_ITEM_FIELDS,
                                }
                                try:
                                    sec_media_items = []
                                    if is_target_mode and (target_titles or target_roots):
                                        searched_terms = target_titles | target_roots
                                        for s_term in searched_terms:
                                            clean_term = re.sub(r"\s*\(\d{4}\)$", "", s_term).strip()
                                            terms_to_try = [s_term]
                                            if clean_term and clean_term != s_term:
                                                terms_to_try.append(clean_term)
                                            for term in terms_to_try:
                                                try:
                                                    it_resp = await http_client.get(f"{s_url}/Items", params={**items_params, "SearchTerm": term}, headers=headers)
                                                    if it_resp.status_code == 200:
                                                        lib_items = it_resp.json().get("Items", [])
                                                        for item_obj in lib_items:
                                                            parsed_it = _parse_jellyfin_item(item_obj, lib_name)
                                                            if parsed_it:
                                                                sec_media_items.append(parsed_it)
                                                except Exception as je:
                                                    pass

                                    if not sec_media_items and not is_target_mode:
                                        lib_items, pages_fetched, fetch_err = await _fetch_jellyfin_library_items(
                                            http_client, s_url, headers, items_params
                                        )
                                        if fetch_err:
                                            write_log(f"  [-] Failed to fetch items for library '{lib_name}' ({fetch_err})")
                                        else:
                                            page_note = f" ({pages_fetched} pages)" if pages_fetched > 1 else ""
                                            write_log(f"  [+] Library '{lib_name}': Discovered {len(lib_items)} items{page_note}.")
                                            for item_obj in lib_items:
                                                parsed_it = _parse_jellyfin_item(item_obj, lib_name)
                                                if parsed_it:
                                                    sec_media_items.append(parsed_it)
                                    elif is_target_mode and not any(_matches_overlay_target(item, target) for item in sec_media_items for target in target_items):
                                        lib_items, _, fetch_err = await _fetch_jellyfin_library_items(
                                            http_client, s_url, headers, items_params
                                        )
                                        if fetch_err:
                                            write_log(f"  [-] Failed to fetch items for library '{lib_name}' during targeted fallback ({fetch_err})")
                                        else:
                                            for item_obj in lib_items:
                                                parsed_it = _parse_jellyfin_item(item_obj, lib_name)
                                                if parsed_it:
                                                    sec_media_items.append(parsed_it)

                                    media_items.extend(sec_media_items)
                                except Exception as lib_err:
                                    write_log(f"  [-] Error querying {s_type.upper()} library '{lib_name}': {format_sync_error(lib_err, phase=f'fetching {s_type} items')}")
                        else:
                            write_log(f"  [-] Failed to fetch virtual folders on {s_type.upper()} ({vf_resp.status_code}): {vf_resp.text[:120]}")
                    except Exception as je:
                        write_log(f"Error querying {s_type} API: {format_sync_error(je, phase=f'querying {s_type} API')}")

                if is_target_mode and not direct_id_targets:
                    matched_items = []
                    seen_ids = set()
                    for it in media_items:
                        it_id = str(it.get("id"))
                        if it_id in seen_ids:
                            continue
                        if any(_matches_overlay_target(it, target) for target in target_items):
                            seen_ids.add(it_id)
                            matched_items.append(it)
                    media_items = matched_items
                    write_log(f"Instant Target Mode: Filtered to {len(media_items)} item(s) on {s_type.upper()}.")
                    if not media_items:
                        write_log("Warning: No server metadata matched the generated asset targets. No artwork will be uploaded for this batch.")

                write_log(f"Discovered {len(media_items)} items on {s_type.upper()}. Evaluating clean assets and cache...")

                if scope == "changed":
                    write_log(f"Fast change detection active. Checking for media attribute modifications on {s_type.upper()}...")
                    change_report = await detect_media_changes(
                        target_server=s_type,
                        library=library,
                        base_dir=base_dir,
                        config_path=config_path,
                        progress_callback=write_log,
                        preloaded_items={s_type: media_items} if s_type == "silo" else None,
                        should_cancel=lambda: _cancel_requested,
                    )
                    changed_ids = {str(c["id"]) for c in change_report.get("changes", [])}
                    media_items = [it for it in media_items if str(it["id"]) in changed_ids]
                    write_log(f"Fast Change Detection: {len(media_items)} items identified with changes (Languages, Cuts, Status, or Assets).")
                    if not media_items:
                        write_log(f"All dynamic overlays on {s_type.upper()} are 100% current. Nothing to update.")

                # Master Dynamic Overlay Settings & Concurrency
                dyn_settings = get_dynamic_overlays_settings()
                backdrop_enabled = dyn_settings.get("backdrop_overlays_enabled", True)
                rating_sources = dyn_settings.get("rating_sources", ["imdb", "tmdb", "tomatoes", "tomatoesaudience"])
                mdblist_key = dyn_settings.get("mdblist_api_key") or ""
                omdb_key = dyn_settings.get("omdb_api_key") or ""
                debug_log_enabled = bool(dyn_settings.get("debug_logging", False))
                concurrency = max(1, min(32, int(dyn_settings.get("concurrency", 4))))

                # Pre-load in-memory cache map for high-performance instant O(1) lookups
                cache_map = cache.load_cache_map(server_type=s_type)
                write_log(f"Loaded {len(cache_map)} cached overlay fingerprints for {s_type.upper()} into memory.")

                # Check if AniMetaFill integration is active once for the library
                try:
                    from animetafill_service import get_animetafill_config
                    anim_config = get_animetafill_config()
                except Exception:
                    anim_config = {}

                write_log(f"Processing {len(media_items)} items on {s_type.upper()} (Concurrency: {concurrency}, Debug Logging: {debug_log_enabled})...")

                dir_cache: Dict[str, Any] = {}
                external_lists_run_state: Dict[str, Any] = {}
                external_lists_lock = asyncio.Lock()
                silo_episode_cache: Dict[str, List[Dict[str, Any]]] = {}
                silo_episode_cache_lock = asyncio.Lock()
                server_stats = {"synced": 0, "skipped": 0, "failed": 0}
                stats_lock = asyncio.Lock()
                skip_timing_samples = {"count": 0}

                async def _inc_stats(synced=0, skipped=0, failed=0):
                    async with stats_lock:
                        server_stats["synced"] += synced
                        server_stats["skipped"] += skipped
                        server_stats["failed"] += failed

                async def _process_sync_item(item, worker_id: int = 1):
                    if _cancel_requested:
                        return
                    item_started_at = time.perf_counter() if debug_log_enabled else 0.0
                    item_id = item["id"]
                    title = item["title"]
                    lib_name = item["library_name"]
                    m_type = item["media_type"]
                    root_f = item.get("root_folder") or title

                    w_tag = f"[Worker {worker_id}] " if concurrency > 1 else ""
                    item_label = f"Worker {worker_id} | '{title}'" if concurrency > 1 else f"'{title}'"

                    emby_auth_headers = {
                        "X-Emby-Token": creds.get("api_key"),
                        "Authorization": f'MediaBrowser Token="{creds.get("api_key")}"',
                        "Accept": "application/json",
                    } if s_type in ["jellyfin", "emby"] else None
                    emby_image_headers = {
                        "X-Emby-Token": creds.get("api_key"),
                        "Authorization": f'MediaBrowser Token="{creds.get("api_key")}"',
                        "Content-Type": "image/jpeg",
                    } if s_type in ["jellyfin", "emby"] else None

                    # 1. Resolve library rules immediately. If neither YAML rules nor edge_band are configured, skip right away
                    # When edge_band IS enabled (Option B), it replaces normal overlay_layers exclusively (no double-overlays).
                    matched_rule_key, lib_rules = resolve_library_rules(lib_name, m_type, library_rules_map)
                    has_edge_band = _get_edge_band_config_for_library(lib_name) is not None
                    if (matched_rule_key == "none" or not lib_rules) and not has_edge_band:
                        await _inc_stats(skipped=1)
                        write_log(f"  [-] {w_tag}Skipped: '{title}' ({lib_name}) -> No library overlay rules configured")
                        return
                    if not lib_rules:
                        lib_rules = []
                    if not lib_rules:
                        lib_rules = []

                    if maintainerr_index:
                        m_entries = lookup_maintainerr_entries(maintainerr_index, item)
                        if m_entries:
                            item["maintainerr"] = {
                                "collections": m_entries,
                                "collection_title": m_entries[0].get("collection_title"),
                                "days_left": m_entries[0].get("days_left"),
                                "delete_date": m_entries[0].get("delete_date"),
                            }

                    item_targets = [
                        target for target in target_items
                        if str(target.get("server_type") or s_type).lower() == s_type
                        and _matches_overlay_target(item, target)
                    ] if is_target_mode else None
                    if is_target_mode and not item_targets:
                        return
                    process_poster = _asset_type_includes(asset_type_filter, "poster") and _overlay_target_includes(item, item_targets, "poster")
                    process_background = _asset_type_includes(asset_type_filter, "background") and _overlay_target_includes(item, item_targets, "background")
                    episode_only_targets = bool(item_targets) and all(
                        str(target.get("asset_type") or target.get("Type") or "").lower() in ("episode", "titlecard")
                        for target in item_targets
                    )

                    # Inspect active rules to identify what metadata domains are actually required
                    rules_str = json.dumps([r for r in lib_rules if isinstance(r, dict)]).lower()
                    needs_languages = (
                        any(k in rules_str for k in ["language", "flag", "lang_"])
                        or _rule_files_mention(overlays_dir, lib_rules, "audio_language")
                        or _rule_files_mention(overlays_dir, lib_rules, "subtitle_language")
                    )
                    needs_regional_languages = needs_languages and _rules_use_regional_languages(overlays_dir, lib_rules)
                    needs_audio = any(k in rules_str for k in ["audio", "atmos", "truehd", "dts", "codec", "surround"])
                    needs_ratings = any(
                        (isinstance(r, dict) and str(r.get("default", "")).lower() in ("ratings", "rating"))
                        or "rating" in str(r).lower()
                        for r in lib_rules
                    ) or _rule_files_mention(overlays_dir, lib_rules, "rating")
                    needs_status = any(k in rules_str for k in ["status", "ended", "airing", "returning", "canceled"])
                    needs_streaming = any(isinstance(rule, dict) and str(rule.get("default", "")).lower() == "streaming" for rule in lib_rules)
                    has_mediastinger_default = any(isinstance(rule, dict) and str(rule.get("default", "")).lower() == "mediastinger" for rule in lib_rules)
                    has_custom_keyword_rule = _rule_files_mention(overlays_dir, lib_rules, "tmdb_keyword")
                    needs_keywords = (has_mediastinger_default and m_type == "movie") or has_custom_keyword_rule
                    needs_external_lists = (
                        any(isinstance(rule, dict) and str(rule.get("default", "")).lower() == "ribbon" for rule in lib_rules)
                        or any(_rule_files_mention(overlays_dir, lib_rules, kw) for kw in ("imdb_chart", "imdb_award", "mdblist_list"))
                    )
                    needs_resolution = "resolution" in rules_str or "overlays_tv" in rules_str or _rule_files_mention(overlays_dir, lib_rules, "resolution")
                    needs_hdr_dv = needs_resolution or any(k in rules_str for k in ["hdr", "dovi", "dolby_vision", "dv"])
                    needs_parent_stream_aggregation = _rules_need_parent_stream_aggregation(overlays_dir, lib_rules) and not episode_only_targets
                    provider_rules = [rule for rule in lib_rules if isinstance(rule, dict) and str(rule.get("default", "")).lower() in ("rating", "ratings")]
                    library_rating_sources = list(dict.fromkeys(
                        source for rule in provider_rules for source in (
                            (rule.get("template_variables") or {}).get("sources")
                            if (rule.get("template_variables") or {}).get("sources") is not None else rating_sources
                        )
                    )) if provider_rules else rating_sources

                    # Fast in-memory cache lookup for poster & backdrop paths
                    cached_entry = cache_map.get((s_type.lower(), str(item_id), "poster")) if scope in ("incremental", "changed") else None
                    cached_backdrop_entry = cache_map.get((s_type.lower(), str(item_id), "background")) if (backdrop_enabled and scope in ("incremental", "changed")) else None
                    legacy_skipped_entry = bool(cached_entry and cached_entry.get("status") == "skipped" and not cached_entry.get("clean_asset_path"))

                    # Locate clean assets on disk (reuse known cached path or search disk with indexed dir_cache)
                    clean_asset = None
                    asset_directory = None
                    if _asset_type_includes(asset_type_filter, "poster"):
                        if cached_entry and cached_entry.get("clean_asset_path"):
                            c_p = Path(cached_entry["clean_asset_path"])
                            if c_p.is_file() and _cached_asset_matches_item(
                                c_p,
                                root_folder=root_f,
                                imdb_id=item.get("imdb_id"),
                                tmdb_id=item.get("tmdb_id"),
                                tvdb_id=item.get("tvdb_id"),
                            ):
                                clean_asset = c_p

                        if not clean_asset:
                            clean_asset = find_clean_asset(
                                assets_dir=real_asset_path,
                                library_name=lib_name,
                                root_folder=root_f,
                                title=title,
                                asset_type="poster",
                                imdb_id=item.get("imdb_id"),
                                tmdb_id=item.get("tmdb_id"),
                                tvdb_id=item.get("tvdb_id"),
                                year=item.get("year"),
                                dir_cache=dir_cache
                            )
                    if m_type == "show" and asset_type_filter in ("season", "titlecard"):
                        asset_directory = find_clean_asset(
                            assets_dir=real_asset_path,
                            library_name=lib_name,
                            root_folder=root_f,
                            title=title,
                            asset_type="directory",
                            imdb_id=item.get("imdb_id"),
                            tmdb_id=item.get("tmdb_id"),
                            tvdb_id=item.get("tvdb_id"),
                            year=item.get("year"),
                            dir_cache=dir_cache
                        )

                    clean_backdrop = None
                    if backdrop_enabled and _asset_type_includes(asset_type_filter, "background"):
                        if cached_backdrop_entry and cached_backdrop_entry.get("clean_asset_path"):
                            cb_p = Path(cached_backdrop_entry["clean_asset_path"])
                            if cb_p.is_file() and _cached_asset_matches_item(
                                cb_p,
                                root_folder=root_f,
                                imdb_id=item.get("imdb_id"),
                                tmdb_id=item.get("tmdb_id"),
                                tvdb_id=item.get("tvdb_id"),
                            ):
                                clean_backdrop = cb_p
                        if not clean_backdrop:
                            clean_backdrop = find_clean_asset(
                                assets_dir=real_asset_path,
                                library_name=lib_name,
                                root_folder=root_f,
                                title=title,
                                asset_type="background",
                                imdb_id=item.get("imdb_id"),
                                tmdb_id=item.get("tmdb_id"),
                                tvdb_id=item.get("tvdb_id"),
                                year=item.get("year"),
                                dir_cache=dir_cache
                            )

                    if not clean_asset and not clean_backdrop and asset_type_filter not in ("season", "titlecard") and s_type in ("plex", "jellyfin", "emby") and m_type == "show":
                        try:
                            located_item = None
                            if s_type == "plex":
                                location_resp = await http_client.get(
                                    f"{s_url}/library/metadata/{item_id}",
                                    headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"}
                                )
                                if location_resp.status_code == 200:
                                    location_root = fromstring(location_resp.content)
                                    show_node = location_root.find(".//Directory")
                                    if show_node is not None:
                                        located_item = _parse_plex_item(show_node, lib_name, "show")
                            else:
                                location_resp = await http_client.get(
                                    f"{s_url}/Items",
                                    params={"Ids": str(item_id), "CollapseBoxSetItems": "false", "Fields": "Path,ProviderIds,ProductionYear"},
                                    headers={
                                        "X-Emby-Token": creds.get("api_key") or "",
                                        "Authorization": f'MediaBrowser Token="{creds.get("api_key") or ""}"',
                                        "Accept": "application/json",
                                    }
                                )
                                if location_resp.status_code == 200:
                                    for show_data in location_resp.json().get("Items", []):
                                        if str(show_data.get("Id")) == str(item_id):
                                            located_item = _parse_jellyfin_item(show_data, lib_name)
                                            break
                            if located_item:
                                root_f = located_item["root_folder"]
                                item["root_folder"] = root_f
                                if located_item.get("labels"):
                                    item["labels"] = located_item.get("labels", [])
                                if s_type == "plex":
                                    item["_labels_loaded"] = True
                                asset_search = {
                                    "assets_dir": real_asset_path,
                                    "library_name": lib_name,
                                    "root_folder": root_f,
                                    "title": title,
                                    "imdb_id": item.get("imdb_id") or located_item.get("imdb_id"),
                                    "tmdb_id": item.get("tmdb_id") or located_item.get("tmdb_id"),
                                    "tvdb_id": item.get("tvdb_id") or located_item.get("tvdb_id"),
                                    "year": item.get("year") or located_item.get("year"),
                                    "dir_cache": dir_cache,
                                }
                                clean_asset = find_clean_asset(**asset_search, asset_type="poster")
                                if backdrop_enabled:
                                    clean_backdrop = find_clean_asset(**asset_search, asset_type="background")
                        except Exception as location_err:
                            logger.debug(f"[OverlaySync] Show location lookup failed for {title}: {location_err}")

                    if not clean_asset and not clean_backdrop and not (m_type == "show" and asset_type_filter in ("season", "titlecard") and asset_directory):
                        write_log(f"  [>] {w_tag}'{title}' ({lib_name}): No clean original asset found in '{real_asset_path}'. Skipping.")
                        await _inc_stats(skipped=1)
                        return  # No clean asset created yet by Posterizarr, skip

                    assets_resolved_at = time.perf_counter() if debug_log_enabled else 0.0
                    # Query Plex detailed metadata for audio streams, guids, and native ratings only if required
                    plex_xml_bytes = None
                    needs_snapshot_refresh = False
                    if s_type == "plex":
                        needs_media_path = m_type == "movie" and not item.get("media_file_path")
                        # Fast incremental check: if server_updated_at matches cache, reuse cached detected_languages & attributes
                        need_plex_detail = (scope not in ("incremental", "changed"))
                        if not need_plex_detail:
                            if not cached_entry or cached_entry.get("status") not in ("synced", "skipped"):
                                need_plex_detail = True
                            elif legacy_skipped_entry:
                                need_plex_detail = True
                            elif str(cached_entry.get("server_updated_at") or "") != str(item.get("server_updated_at") or ""):
                                need_plex_detail = True
                            elif not cached_entry.get("attr_snapshot"):
                                # Legacy cache row without HDR/DV snapshot: fetch details once so the hash is consistent
                                need_plex_detail = True
                            else:
                                if needs_media_path and cached_entry.get("media_file_path"):
                                    item["filepath"] = cached_entry["media_file_path"]
                                    item["media_file_path"] = cached_entry["media_file_path"]
                                    item["video_source"] = detect_video_source(item["media_file_path"])
                                    needs_media_path = False
                                c_langs = [l.strip().lower() for l in (cached_entry.get("detected_languages") or "").split(",") if l.strip()]
                                if c_langs:
                                    item["audio_languages"] = c_langs
                                if cached_entry.get("edition") and not item.get("edition"):
                                    item["edition"] = cached_entry["edition"]
                                if cached_entry.get("show_status") and not item.get("status"):
                                    item["status"] = cached_entry["show_status"]
                                if cached_entry.get("runtime_mins") and not item.get("runtime_mins"):
                                    item["runtime_mins"] = cached_entry["runtime_mins"]
                                if cached_entry.get("detected_audio_codec") and not item.get("audio_codec"):
                                    item["audio_codec"] = cached_entry["detected_audio_codec"]
                                if cached_entry.get("detected_video_format") and not item.get("video_format"):
                                    item["video_format"] = cached_entry["detected_video_format"]
                                if cached_entry.get("detected_resolution") and not item.get("resolution"):
                                    item["resolution"] = cached_entry["detected_resolution"]
                                try:
                                    snap = json.loads(cached_entry["attr_snapshot"])
                                    needs_snapshot_refresh = not all(key in snap for key in ("networks", "studio", "audio_track_title", "subtitle_languages", "aspect_ratio"))
                                    if needs_snapshot_refresh:
                                        need_plex_detail = True
                                    if snap.get("has_hdr"):
                                        item["has_hdr"] = True
                                    if snap.get("has_dolby_vision"):
                                        item["has_dolby_vision"] = True
                                    if snap.get("content_rating") and not item.get("content_rating"):
                                        item["content_rating"] = snap["content_rating"]
                                    if snap.get("network") and not item.get("network"):
                                        item["network"] = snap["network"]
                                    for key in ("networks", "studio", "audio_track_title"):
                                        if snap.get(key) and not item.get(key):
                                            item[key] = snap[key]
                                    for key in ("subtitle_languages", "audio_language_tags", "subtitle_language_tags", "aspect_ratio"):
                                        if key in snap:
                                            item[key] = snap[key]
                                    if needs_regional_languages and "audio_language_tags" not in snap:
                                        need_plex_detail = True
                                    if snap.get("last_episode_air_date") and not item.get("last_episode_air_date"):
                                        item["last_episode_air_date"] = snap["last_episode_air_date"]
                                    if item.get("audio_track_title"):
                                        item["audio_title"] = item["audio_track_title"]
                                except Exception:
                                    need_plex_detail = True

                        # Skip detailed XML fetch if rules do NOT require audio streams, languages, HDR, or ratings
                        if needs_streaming and not item.get("tmdb_id"):
                            need_plex_detail = True
                        if needs_keywords and not item.get("tmdb_id"):
                            need_plex_detail = True
                        if needs_external_lists and not (item.get("imdb_id") or item.get("tmdb_id")):
                            need_plex_detail = True
                        if needs_media_path:
                            need_plex_detail = True
                        if need_plex_detail and not (needs_languages or needs_audio or needs_hdr_dv or needs_ratings or needs_snapshot_refresh or needs_streaming or needs_keywords or needs_external_lists or needs_media_path):
                            need_plex_detail = False

                        if need_plex_detail:
                            try:
                                meta_resp = await http_client.get(
                                    f"{s_url}/library/metadata/{item_id}",
                                    headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"}
                                )
                                if meta_resp.status_code == 200:
                                    plex_xml_bytes = meta_resp.content
                                    m_root = fromstring(meta_resp.content)
                                    media_part = m_root.find(".//Part")
                                    if m_type == "movie" and media_part is not None and media_part.get("file"):
                                        item["filepath"] = media_part.get("file")
                                        item["media_file_path"] = item["filepath"]
                                        item["video_source"] = detect_video_source(item["media_file_path"])
                                    item.update(_extract_stream_overlay_metadata(m_root))
                                    audio_langs = []
                                    audio_lang_tags = []
                                    for s in m_root.findall(".//Stream"):
                                        if s.get("streamType") == "2":
                                            base_lang, full_tag = _extract_plex_stream_language(s)
                                            if base_lang and base_lang not in audio_langs:
                                                audio_langs.append(base_lang)
                                            if full_tag and full_tag not in audio_lang_tags:
                                                audio_lang_tags.append(full_tag)
                                            if not item.get("audio_codec") and s.get("codec"):
                                                item["audio_codec"] = s.get("codec")
                                            a_title = s.get("title") or s.get("displayTitle") or ""
                                            if a_title and not item.get("audio_track_title"):
                                                item["audio_track_title"] = a_title
                                                item["audio_title"] = a_title
                                        elif s.get("streamType") == "1":
                                            st_hdr, st_dv = _plex_video_stream_hdr_dv(s)
                                            if st_dv:
                                                item["has_dolby_vision"] = True
                                            if st_hdr:
                                                item["has_hdr"] = True
                                    if audio_langs:
                                        item["audio_languages"] = audio_langs
                                    if audio_lang_tags:
                                        item["audio_language_tags"] = audio_lang_tags

                                    for v_node in m_root.findall(".//Video"):
                                        if v_node.get("editionTitle"):
                                            item["edition"] = v_node.get("editionTitle")
                                        dur_node = int(v_node.get("duration") or 0)
                                        if dur_node > 0:
                                            item["runtime_mins"] = dur_node // 60000

                                    if not item.get("content_rating"):
                                        for v_node in m_root.findall(".//Video"):
                                            if v_node.get("contentRating"):
                                                item["content_rating"] = v_node.get("contentRating")
                                                break
                                    if not item.get("studio"):
                                        for d_node in m_root.findall(".//Directory"):
                                            if d_node.get("studio"):
                                                item["studio"] = d_node.get("studio")
                                                break

                                    # Extract TMDb, IMDb, and TVDB IDs from Guids if not already resolved
                                    if not item.get("tmdb_id") or not item.get("imdb_id") or not item.get("tvdb_id"):
                                        resolved_guids = extract_plex_guids(m_root, recursive=True)
                                        if resolved_guids.get("tmdb") and not item.get("tmdb_id"):
                                            item["tmdb_id"] = resolved_guids["tmdb"]
                                        if resolved_guids.get("imdb") and not item.get("imdb_id"):
                                            item["imdb_id"] = resolved_guids["imdb"]
                                        if resolved_guids.get("tvdb") and not item.get("tvdb_id"):
                                            item["tvdb_id"] = resolved_guids["tvdb"]

                                    if not item.get("status"):
                                        for d_node in m_root.findall(".//Directory"):
                                            if d_node.get("status"):
                                                item["status"] = d_node.get("status")
                                                break
                            except Exception as m_err:
                                logger.debug(f"Metadata stream query error for {title}: {m_err}")

                    # Plex show/season nodes carry no <Media>; derive resolution from the episodes instead
                    season_res_changed = False
                    plex_leaves_air_date_checked = False
                    if s_type == "plex" and m_type == "show" and needs_resolution:
                        try:
                            res_snap = json.loads((cached_entry or {}).get("attr_snapshot") or "{}")
                        except (TypeError, ValueError):
                            res_snap = {}
                        cached_seasons = res_snap.get("season_resolutions") if isinstance(res_snap, dict) else None
                        season_res = None
                        if (
                            scope in ("incremental", "changed")
                            and isinstance(cached_seasons, dict)
                            and str(res_snap.get("leaf_count")) == str(item.get("leaf_count"))
                            and str(cached_entry.get("server_updated_at") or "") == str(item.get("server_updated_at") or "")
                        ):
                            season_res = cached_seasons
                        else:
                            try:
                                leaves_resp = await http_client.get(
                                    f"{s_url}/library/metadata/{item_id}/allLeaves",
                                    headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"}
                                )
                                if leaves_resp.status_code == 200:
                                    leaves_videos = fromstring(leaves_resp.content).findall(".//Video")
                                    season_res = _plex_season_resolutions(leaves_videos)
                                    plex_leaves_air_date_checked = True
                                    plex_air_date = _plex_latest_episode_air_date(leaves_videos)
                                    if plex_air_date:
                                        item["last_episode_air_date"] = plex_air_date
                                else:
                                    write_log(f"  [!] {w_tag}'{title}': episode resolution lookup returned HTTP {leaves_resp.status_code}; keeping '{item.get('resolution')}'.")
                            except Exception as leaves_err:
                                write_log(f"  [!] {w_tag}'{title}': episode resolution lookup failed ({type(leaves_err).__name__}); keeping '{item.get('resolution')}'.")
                        if season_res:
                            season_res_changed = season_res != cached_seasons
                            item["season_resolutions"] = season_res
                            item["resolution"] = max(season_res.values(), key=_resolution_rank)
                            if debug_log_enabled:
                                write_log(f"  [Debug] {w_tag}'{title}': resolution from episodes -> show={item['resolution']}, seasons={season_res}")

                    # For TV Shows across all server types: resolve canonical status, networks, and content rating from TMDb API
                    # Fast-path: if status is already cached and unexpired and server_updated_at matches, skip remote TMDb HTTP call!
                    server_changed = bool(cached_entry and str(cached_entry.get("server_updated_at") or "") != str(item.get("server_updated_at") or ""))
                    needs_tmdb = (scope not in ("incremental", "changed")) or needs_snapshot_refresh or not cached_entry or not cached_entry.get("attr_snapshot") or server_changed
                    cached_show_status = ratings_cache.get_show_status(s_type, str(item_id), item.get("tmdb_id")) if (m_type == "show" and needs_status and not needs_tmdb and s_type and item_id) else None
                    if cached_show_status and cached_show_status.get("last_episode_air_date") and not item.get("last_episode_air_date"):
                        item["last_episode_air_date"] = cached_show_status["last_episode_air_date"]
                    status_cache_expired = bool(not needs_tmdb and item.get("tmdb_id") and cached_show_status is None)
                    status_cache_differs = bool(cached_show_status and cached_show_status.get("status") and cached_show_status["status"].strip().lower() != str(item.get("status") or "").strip().lower())
                    air_date_missing = bool(not needs_tmdb and item.get("tmdb_id") and cached_show_status is not None and cached_show_status.get("last_episode_air_date") is None)
                    if m_type == "show" and needs_status and (needs_tmdb or status_cache_expired or status_cache_differs or air_date_missing or not item.get("status")):
                        show_info_checked_tmdb = False
                        if item.get("tmdb_id"):
                            tmdb_token = creds.get("tmdb_token")
                            show_info = await resolve_tmdb_show_info(
                                tmdb_id=item["tmdb_id"],
                                tmdb_token=tmdb_token,
                                http_client=http_client,
                                server_type=s_type,
                                item_id=str(item_id),
                                title=title,
                                year=item.get("year"),
                                force_refresh=(scope not in ("incremental", "changed") or server_changed or air_date_missing),
                            )
                            if show_info:
                                show_info_checked_tmdb = True
                            if show_info.get("status"):
                                item["status"] = show_info["status"]
                            if show_info.get("last_episode_air_date"):
                                item["last_episode_air_date"] = show_info["last_episode_air_date"]
                            if show_info.get("networks"):
                                item["networks"] = show_info["networks"]
                                if not item.get("network"):
                                    item["network"] = show_info.get("network")
                            if show_info.get("content_rating") and not item.get("content_rating"):
                                item["content_rating"] = show_info["content_rating"]
                        if s_type == "plex" and not item.get("tmdb_id") and not plex_leaves_air_date_checked and (server_changed or not item.get("last_episode_air_date")):
                            try:
                                leaves_resp = await http_client.get(
                                    f"{s_url}/library/metadata/{item_id}/allLeaves",
                                    headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"}
                                )
                                if leaves_resp.status_code == 200:
                                    plex_air_date = _plex_latest_episode_air_date(fromstring(leaves_resp.content).findall(".//Video"))
                                    if plex_air_date:
                                        item["last_episode_air_date"] = plex_air_date
                            except Exception as leaves_err:
                                logger.debug(f"[OverlaySync] Episode air date lookup failed for {title}: {leaves_err}")
                        # Normalize status string if raw (e.g. from Emby / Jellyfin)
                        raw_st = str(item.get("status") or "").strip().lower()
                        if "continu" in raw_st or "return" in raw_st:
                            item["status"] = "returning"
                        elif "end" in raw_st:
                            item["status"] = "ended"
                        elif "cancel" in raw_st:
                            item["status"] = "canceled"
                        elif "air" in raw_st:
                            item["status"] = "airing"

                        # Ensure show status is persistently saved to SQLite cache for scheduled updates
                        if item.get("status") and s_type and item_id:
                            try:
                                ratings_cache.save_show_status(
                                    server_type=s_type,
                                    item_id=str(item_id),
                                    title=title,
                                    year=item.get("year"),
                                    tmdb_id=item.get("tmdb_id"),
                                    status=item["status"],
                                    network=item.get("network"),
                                    content_rating=item.get("content_rating"),
                                    source="server" if not item.get("tmdb_id") else "tmdb",
                                    last_episode_air_date=(item.get("last_episode_air_date") or ("" if show_info_checked_tmdb else None)),
                                )
                            except Exception as st_save_err:
                                logger.debug(f"[OverlaySync] Failed to persist show status for {title}: {st_save_err}")
                    elif m_type == "movie" and needs_status:
                        if not item.get("content_rating") and item.get("tmdb_id") and needs_tmdb:
                            tmdb_token = creds.get("tmdb_token")
                            m_cr = await resolve_tmdb_movie_content_rating(item["tmdb_id"], tmdb_token, http_client)
                            if m_cr:
                                item["content_rating"] = m_cr

                    metadata_resolved_at = time.perf_counter() if debug_log_enabled else 0.0
                    if needs_streaming:
                        try:
                            item["streaming_providers"] = await resolve_streaming_providers(item.get("tmdb_id"), m_type, creds.get("tmdb_token"), http_client)
                        except RuntimeError as provider_error:
                            await _inc_stats(failed=1)
                            write_log(f"  [!] {w_tag}'{title}' ({lib_name}): {provider_error}")
                            return
                    if needs_keywords:
                        try:
                            item["tmdb_keywords"] = await resolve_tmdb_keywords(
                                item.get("tmdb_id"), m_type, creds.get("tmdb_token"), http_client, ratings_cache
                            )
                        except RuntimeError as kw_error:
                            await _inc_stats(failed=1)
                            write_log(f"  [!] {w_tag}'{title}' ({lib_name}): {kw_error}")
                            return
                    if needs_external_lists:
                        item["_external_lists"] = await resolve_external_lists_for_library(
                            _get_overlay_config_engine(overlays_dir),
                            lib_rules,
                            m_type,
                            http_client,
                            ratings_cache,
                            mdblist_api_key=mdblist_key,
                            run_state=external_lists_run_state,
                            run_lock=external_lists_lock,
                            write_log=write_log,
                        )
                    # Resolve multi-source ratings only if ratings overlays are configured for this library
                    multi_ratings = {}
                    server_rating_missing = not (item.get("audience_rating") or item.get("rating"))
                    is_new_item = cache_map.get((s_type.lower(), str(item_id), "poster")) is None
                    uses_rating_files = needs_ratings or any(isinstance(rule, dict) and rule.get("file") for rule in lib_rules)
                    if needs_ratings or (uses_rating_files and (server_rating_missing or is_new_item)):
                        multi_ratings = await resolve_media_ratings(
                            server_type=s_type,
                            item_id=str(item_id),
                            title=title,
                            year=item.get("year"),
                            media_type=m_type,
                            imdb_id=item.get("imdb_id"),
                            tmdb_id=item.get("tmdb_id"),
                            plex_xml_bytes=plex_xml_bytes,
                            tmdb_api_key=creds.get("tmdb_token"),
                            mdblist_api_key=mdblist_key,
                            omdb_api_key=omdb_key,
                            provider_run_state=provider_run_state,
                            simkl_client_id=dyn_settings.get("simkl_client_id"),
                            tvdb_id=item.get("tvdb_id"),
                            enabled_sources=library_rating_sources,
                            client=http_client,
                            force_refresh=(scope == "full" and needs_ratings),
                            server_community_rating=item.get("rating"),
                            server_critic_rating=item.get("critic_rating")
                        )
                        if not _rating_scores(multi_ratings) and ratings_cache.get_cached_ratings(s_type, str(item_id), allow_stale=True) is None:
                            # Empty placeholder keeps the item visible in the Ratings Cache and lets auto-refresh retry it.
                            ratings_cache.save_ratings(s_type, str(item_id), m_type, title, item.get("year"), item.get("imdb_id"),
                                                       item.get("tmdb_id"), {}, source=s_type, ttl_days=1)
                        if server_rating_missing:
                            fallback_rating = _audience_rating_from_scores(multi_ratings)
                            if fallback_rating is not None:
                                item["audience_rating"] = item["rating"] = fallback_rating
                        if not needs_ratings:
                            multi_ratings = {}
                    item["multi_ratings"] = multi_ratings
                    ratings_resolved_at = time.perf_counter() if debug_log_enabled else 0.0

                    show_stream_data = None
                    if m_type == "show" and needs_parent_stream_aggregation and (clean_asset or clean_backdrop or (asset_type_filter == "season" and asset_directory)):
                        try:
                            show_stream_data = await fetch_show_episode_stream_data(
                                http_client, s_type, s_url, item_id, creds, cache_map,
                                language_order=_configured_language_order(lib_rules),
                                library_id=item.get("library_id"),
                                silo_episode_cache=silo_episode_cache,
                                silo_episode_cache_lock=silo_episode_cache_lock,
                            )
                            if show_stream_data:
                                aggregate = show_stream_data["aggregate"]
                                if aggregate["audio_languages"]:
                                    item["audio_languages"] = aggregate["audio_languages"]
                                if aggregate.get("audio_language_tags"):
                                    item["audio_language_tags"] = aggregate["audio_language_tags"]
                                if aggregate["subtitle_languages"]:
                                    item["subtitle_languages"] = aggregate["subtitle_languages"]
                                if aggregate.get("subtitle_language_tags"):
                                    item["subtitle_language_tags"] = aggregate["subtitle_language_tags"]
                                if aggregate["audio_codec"]:
                                    for key in ("audio_codec", "audio_profile", "audio_track_title", "audio_title"):
                                        item[key] = aggregate.get(key)
                                for key in ("resolution", "has_hdr", "has_dolby_vision"):
                                    if key in aggregate:
                                        item[key] = aggregate[key]
                                if aggregate.get("filepath"):
                                    item["filepath"] = aggregate["filepath"]
                                item["_aggregated_episode_streams"] = True
                                item["_language_order_precomputed"] = True
                                stream_count = sum(len(items) for items in show_stream_data["episodes_by_season"].values())
                                write_log(f"  [i] {w_tag}Aggregated audio metadata from {stream_count} episodes for show artwork")
                            else:
                                write_log(f"  [!] {w_tag}Could not aggregate episode audio metadata for '{title}'; using item-level metadata")
                        except Exception as stream_error:
                            write_log(f"  [!] {w_tag}Could not aggregate episode audio metadata for '{title}': {format_sync_error(stream_error, phase='aggregating episode streams')}")

                    # Check per-library target language upgrades (works for movies & shows across all scopes)
                    if language_upgrade_collector.enabled:
                        _lu_cached = cached_entry or (cache_map.get((s_type.lower(), str(item_id), "poster")) if cache_map is not None else None)
                        if _lu_cached is not None:
                            _cached_lang_str = _lu_cached.get("detected_languages") or ""
                            _old_langs = [l.strip() for l in _cached_lang_str.split(",") if l.strip()]
                            _new_langs = item.get("audio_languages") or []
                            if _old_langs and _new_langs:
                                language_upgrade_collector.check_item(
                                    server_type=s_type,
                                    server_url=s_url,
                                    creds=creds,
                                    item_id=str(item_id),
                                    title=title,
                                    library_name=lib_name,
                                    media_type=m_type,
                                    old_langs=_old_langs,
                                    new_langs=_new_langs,
                                )

                    # -------------------------------------------------------------
                    # 2A. PROCESS POSTER OVERLAYS
                    # -------------------------------------------------------------
                    is_current = False
                    meta_hash = None
                    if clean_asset and process_poster:
                        mtime, size, clean_asset_hash = compute_file_fingerprint(clean_asset)
                        _poster_tpl_type = f"{m_type}_poster" if m_type in ("movie", "show", "season") else m_type
                        if _is_edge_band_explicitly_disabled_for_type(lib_name, template_type=_poster_tpl_type):
                            overlay_layers = []
                        else:
                            eb_layers = build_edge_band_layers_for_item(
                                item,
                                lib_name,
                                multi_ratings=multi_ratings,
                                overlays_dir=overlays_dir,
                                template_type=_poster_tpl_type,
                            )
                            if eb_layers:
                                # Option B (mutually exclusive): Silo Band replaces standard badges — zero double-overlays.
                                overlay_layers = eb_layers
                            else:
                                # Option A (default): standard Visual Badges / Kometa YAML rules.
                                overlay_layers = build_overlay_layers_for_item(item, lib_rules, overlays_dir, is_landscape=False)
                        recipe_hash = compute_layers_recipe_hash(overlay_layers)
                        meta_hash = compute_metadata_hash(
                            languages=item.get("audio_languages"),
                            runtime_mins=item.get("runtime_mins"),
                            edition=item.get("edition"),
                            status=item.get("status"),
                            resolution=item.get("resolution"),
                            content_rating=item.get("content_rating"),
                            network=item.get("network"),
                            multi_ratings=multi_ratings,
                            audio_codec=item.get("audio_codec"),
                            video_format=item.get("video_format"),
                            has_hdr=item.get("has_hdr"),
                            has_dolby_vision=item.get("has_dolby_vision")
                        )

                        is_current, cache_reason = cache.check_cache_status(
                            server_type=s_type,
                            item_id=str(item_id),
                            asset_type="poster",
                            clean_asset_hash=clean_asset_hash,
                            overlay_recipe_hash=recipe_hash,
                            metadata_hash=meta_hash,
                            server_updated_at=item.get("server_updated_at"),
                            cached_entry=cached_entry,
                            item_meta=item,
                            resolved_layers=overlay_layers
                        )

                        if is_current:
                            cache.update_media_file_metadata(s_type, str(item_id), "poster", item.get("media_file_path"), item.get("video_source"), cache_map=cache_map)
                            cache.seed_recipe_snapshot(s_type, str(item_id), "poster", recipe_hash, overlay_layers, cached_entry, cache_map=cache_map)

                        if s_type == "plex" and is_current and cached_entry and cached_entry.get("status") == "synced":
                            try:
                                poster_identity = json.loads(cached_entry.get("attr_snapshot") or "{}")
                                is_current, identity_reason, refreshed_identity = await _plex_titlecard_cache_status(
                                    http_client, s_url, item_id, creds.get("token"), poster_identity,
                                    None if is_target_mode else item.get("server_thumb"),
                                    verify_thumbnail=True,
                                )
                                if not is_current:
                                    cache_reason = identity_reason.replace("titlecard", "poster")
                                elif refreshed_identity:
                                    refreshed_poster = json.loads(refreshed_identity)
                                    cache.update_attr_snapshot(s_type, str(item_id), "poster", json.dumps(refreshed_poster), cache_map=cache_map)
                            except Exception as identity_error:
                                await _inc_stats(failed=1)
                                write_log(f"  [!] {w_tag}Could not verify selected Plex poster for '{title}': {format_sync_error(identity_error, phase='verifying poster selection')}. Artwork left untouched.")
                                return

                        if scope not in ("incremental", "changed") or not is_current or force_target_sync or legacy_skipped_entry:
                            sync_reason = (
                                f"Forced sync (scope={scope})" if scope not in ("incremental", "changed")
                                else ("Targeted sync" if is_target_mode and is_current else cache_reason)
                            )
                            comp_phase = "reading clean asset"
                            try:
                                with open(clean_asset, "rb") as cf:
                                    base_bytes = cf.read()

                                if overlay_layers:
                                    comp_phase = "compositing overlays in RAM"
                                    composited_jpeg = await asyncio.to_thread(
                                        DynamicOverlayCompositor.composite_overlays,
                                        base_image_bytes=base_bytes,
                                        layers=overlay_layers,
                                        canvas_type="portrait",
                                        abort_on_missing_asset=True,
                                        debug_logging=debug_log_enabled,
                                        debug_callback=write_log,
                                        item_label=f"{item_label} (Poster)"
                                    )
                                else:
                                    # Check if this item previously had an overlay applied by us
                                    cached_entry = cached_entry or (cache_map.get((s_type.lower(), str(item_id), "poster")) if cache_map is not None else cache.get_entry(s_type, str(item_id), "poster"))
                                    was_previously_overlaid = (
                                        cached_entry
                                        and cached_entry.get("status") == "synced"
                                        and cached_entry.get("overlay_recipe_hash") not in (None, "", "none", "d751713988987e9331980363e24189ce")
                                    )
                                    if not was_previously_overlaid:
                                        # Never overlaid and no overlays apply -> leave server completely untouched!
                                        await _inc_stats(skipped=1)
                                        write_log(f"  [-] {w_tag}Skipped: '{title}' ({lib_name}) -> No overlay rules apply")
                                        cache.record_push(
                                            server_type=s_type,
                                            item_id=str(item_id),
                                            asset_type="poster",
                                            clean_asset_path=str(clean_asset),
                                            clean_asset_hash=clean_asset_hash,
                                            clean_asset_mtime=mtime,
                                            clean_asset_size=size,
                                            overlay_recipe_hash="none",
                                            metadata_hash=meta_hash,
                                            status="skipped",
                                            server_updated_at=item.get("server_updated_at"),
                                            detected_languages=",".join(sorted(item.get("audio_languages", []))) if item.get("audio_languages") else None,
                                            runtime_mins=item.get("runtime_mins"),
                                            edition=item.get("edition"),
                                            show_status=item.get("status"),
                                            detected_audio_codec=item.get("audio_codec"),
                                            detected_video_format=item.get("video_format"),
                                            detected_resolution=item.get("resolution"),
                                            attr_snapshot=build_attr_snapshot(item),
                                            cache_map=cache_map,
                                            resolved_layers=overlay_layers,
                                            media_file_path=item.get("media_file_path"),
                                            detected_video_source=item.get("video_source")
                                        )
                                        composited_jpeg = None
                                    else:
                                        composited_jpeg = base_bytes

                                upload_success = False
                                if s_type == "plex" and scope in ("incremental", "changed") and cached_entry and composited_jpeg is not None:
                                    comp_phase = "comparing rendered poster with selected Plex artwork"
                                    identical, identity_reason, verified_snapshot = await _plex_rendered_titlecard_status(
                                        http_client, s_url, item_id, creds.get("token"), {}, None, composited_jpeg, verify_thumbnail=True
                                    )
                                    if identical:
                                        poster_snapshot = {**json.loads(build_attr_snapshot(item)), **json.loads(verified_snapshot or "{}")}
                                        saved = cache.update_verified_fingerprints(
                                            s_type, str(item_id), "poster", clean_asset_hash, recipe_hash, meta_hash,
                                            snapshot_overlay_layers(json.dumps(poster_snapshot), overlay_layers), mtime, size,
                                            cache_map=cache_map, media_file_path=item.get("media_file_path"), detected_video_source=item.get("video_source"),
                                            detected_languages=",".join(sorted(item["audio_languages"])) if item.get("audio_languages") else None,
                                            detected_resolution=item.get("resolution"), detected_audio_codec=item.get("audio_codec"),
                                            detected_video_format=item.get("video_format")
                                        )
                                        if saved:
                                            await _inc_stats(skipped=1)
                                            write_log(f"  [-] {w_tag}Skipped: '{title}' ({lib_name}) -> Selected Plex poster already matches rendered output; cache fingerprints refreshed (no upload)")
                                        else:
                                            await _inc_stats(failed=1)
                                            write_log(f"  [!] {w_tag}Poster '{title}' already matches Plex, but cache fingerprints could not be saved. No upload performed.")
                                        composited_jpeg = None
                                comp_phase = f"uploading to {s_type.upper()}"
                                if composited_jpeg is not None:
                                    if s_type == "plex":
                                        upload_url = f"{s_url}/library/metadata/{item_id}/posters"
                                        poster_headers = {
                                            "X-Plex-Token": creds.get("token"),
                                            "Content-Type": "image/jpeg"
                                        }
                                        resp = await _post_artwork_with_retry(
                                            http_client, upload_url, headers=poster_headers, content=composited_jpeg,
                                            item_label=f"{w_tag}Poster '{title}' ({lib_name})", write_log=write_log,
                                            dry_run=dry_run
                                        )
                                        upload_success = resp is not None and resp.status_code in [200, 201]
                                    elif s_type == "silo":
                                        upload_success = await _upload_silo_artwork(
                                            http_client, creds, item_id, composited_jpeg, "poster", m_type, write_log, dry_run
                                        )
                                    elif s_type in ["jellyfin", "emby"]:
                                        upload_url = f"{s_url}/Items/{item_id}/Images/Primary"
                                        b64_img = base64.b64encode(composited_jpeg)
                                        resp = await _post_artwork_with_retry(
                                            http_client, upload_url, headers=emby_image_headers, content=b64_img,
                                            item_label=f"{w_tag}Poster '{title}' ({lib_name})", write_log=write_log,
                                            dry_run=dry_run
                                        )
                                        upload_success = resp is not None and resp.status_code in [200, 201, 204]

                                if _cancel_requested:
                                    return
                                if upload_success:
                                    poster_snapshot = build_attr_snapshot(item)
                                    if s_type == "plex":
                                        comp_phase = "confirming selected Plex poster"
                                        verified_poster = await _confirm_plex_titlecard(
                                            http_client, s_url, item_id, creds.get("token"), composited_jpeg, artwork_type="poster"
                                        )
                                        poster_snapshot = json.dumps({**json.loads(poster_snapshot), **json.loads(verified_poster)}, sort_keys=True)
                                    cache.record_push(
                                        server_type=s_type,
                                        server_url=s_url,
                                        item_id=str(item_id),
                                        asset_type="poster",
                                        clean_asset_path=str(clean_asset),
                                        clean_asset_mtime=mtime,
                                        clean_asset_size=size,
                                        clean_asset_hash=clean_asset_hash,
                                        overlay_recipe_hash=recipe_hash,
                                        item_title=title,
                                        library_name=lib_name,
                                        media_type=m_type,
                                        status="synced",
                                        server_updated_at=item.get("server_updated_at"),
                                        detected_languages=",".join(sorted(item.get("audio_languages", []))) if item.get("audio_languages") else None,
                                        runtime_mins=item.get("runtime_mins"),
                                        edition=item.get("edition"),
                                        show_status=item.get("status"),
                                        metadata_hash=meta_hash,
                                        detected_audio_codec=item.get("audio_codec"),
                                        detected_video_format=item.get("video_format"),
                                        detected_resolution=item.get("resolution"),
                                        attr_snapshot=poster_snapshot,
                                        cache_map=cache_map,
                                        resolved_layers=overlay_layers,
                                        media_file_path=item.get("media_file_path"),
                                        detected_video_source=item.get("video_source")
                                    )
                                    await _inc_stats(synced=1)
                                    if overlay_layers:
                                        write_log(f"  [+] {w_tag}Overlaid & Synced: '{title}' ({lib_name}) -> {s_type.upper()} [Reason: {sync_reason}]")
                                    else:
                                        write_log(f"  [+] {w_tag}Overlays Removed & Clean Poster Restored: '{title}' ({lib_name}) -> {s_type.upper()} [Reason: {sync_reason}]")
                                elif dry_run and composited_jpeg is not None:
                                    record_dry_run_preview(
                                        base_dir,
                                        composited_jpeg,
                                        title=title,
                                        library_name=lib_name,
                                        server_type=s_type,
                                        item_id=str(item_id),
                                        asset_type="poster",
                                        media_type=m_type,
                                        layers_count=len(overlay_layers or []),
                                        sync_reason=sync_reason,
                                    )
                                    await _inc_stats(skipped=1)
                                elif composited_jpeg is not None:
                                    await _inc_stats(failed=1)
                                    http_detail = format_http_failure(resp)
                                    write_log(f"  [-] {w_tag}Failed uploading '{title}' ({lib_name}) to {s_type.upper()}: {http_detail}")
                                    logger.error(f"[OverlaySync] {w_tag}Failed uploading '{title}' ({lib_name}) to {s_type.upper()}: {http_detail}")

                            except OverlayAssetMissingError as ame:
                                await _inc_stats(failed=1)
                                write_log(f"  [!] {w_tag}Aborted overlay for '{title}' ({lib_name}) [Poster]: {ame.message}. Server artwork left untouched.")
                                logger.warning(f"[OverlaySync] {w_tag}Aborted overlay for '{title}' ({lib_name}) [Poster]: {ame.message}")
                            except Exception as comp_err:
                                await _inc_stats(failed=1)
                                err_details = format_sync_error(comp_err, phase=comp_phase)
                                write_log(f"  [-] {w_tag}Error compositing/uploading '{title}' ({lib_name}): {err_details}")
                                logger.error(f"[OverlaySync] {w_tag}Error compositing/uploading '{title}' ({lib_name}) during {comp_phase}: {err_details}", exc_info=True)
                        else:
                            poster_evaluated_at = time.perf_counter() if debug_log_enabled else 0.0
                            await _inc_stats(skipped=1)
                            write_log(f"  [-] {w_tag}Skipped: '{title}' ({lib_name}) -> Up-to-date")
                            if item.get("server_updated_at"):
                                cache.update_server_updated_at(s_type, str(item_id), "poster", item.get("server_updated_at"), cache_map=cache_map)
                            cache.update_attr_snapshot(s_type, str(item_id), "poster", build_attr_snapshot(item), cache_map=cache_map)
                            if debug_log_enabled:
                                skip_finished_at = time.perf_counter()
                                if skip_finished_at - item_started_at >= 0.25 and skip_timing_samples["count"] < 8:
                                    skip_timing_samples["count"] += 1
                                    write_log(
                                        f"  [Timing] {w_tag}'{title}' -> "
                                        f"assets={(assets_resolved_at - item_started_at) * 1000:.0f}ms, "
                                        f"metadata={(metadata_resolved_at - assets_resolved_at) * 1000:.0f}ms, "
                                        f"ratings={(ratings_resolved_at - metadata_resolved_at) * 1000:.0f}ms, "
                                        f"poster evaluation={(poster_evaluated_at - ratings_resolved_at) * 1000:.0f}ms, "
                                        f"cache/logging={(skip_finished_at - poster_evaluated_at) * 1000:.0f}ms, "
                                        f"total={(skip_finished_at - item_started_at) * 1000:.0f}ms"
                                    )

                        if _cancel_requested:
                            return

                    # -------------------------------------------------------------
                    # 2B. PROCESS BACKDROP OVERLAYS (16:9 Landscape)
                    # -------------------------------------------------------------
                    if clean_backdrop and process_background:
                        bmtime, bsize, bclean_hash = compute_file_fingerprint(clean_backdrop)
                        b_item_meta = {**item, "is_backdrop": True, "canvas_type": "landscape"}
                        if _is_edge_band_explicitly_disabled_for_type(lib_name, template_type="backdrop"):
                            b_layers = []
                        else:
                            b_eb_layers = build_edge_band_layers_for_item(
                                b_item_meta,
                                lib_name,
                                multi_ratings=multi_ratings,
                                overlays_dir=overlays_dir,
                                template_type="backdrop",
                            )
                            if b_eb_layers:
                                b_layers = b_eb_layers
                            else:
                                b_layers = build_overlay_layers_for_item(b_item_meta, lib_rules, overlays_dir, is_landscape=True)
                        b_recipe_hash = compute_layers_recipe_hash(b_layers)

                        b_cached_entry = cached_backdrop_entry or (cache_map.get((s_type.lower(), str(item_id), "background")) if cache_map is not None else cache.get_entry(s_type, str(item_id), "background"))
                        b_is_current, b_cache_reason = cache.check_cache_status(
                            server_type=s_type,
                            item_id=str(item_id),
                            asset_type="background",
                            clean_asset_hash=bclean_hash,
                            overlay_recipe_hash=b_recipe_hash,
                            metadata_hash=meta_hash if meta_hash is not None else compute_metadata_hash(
                                languages=item.get("audio_languages"),
                                runtime_mins=item.get("runtime_mins"),
                                edition=item.get("edition"),
                                status=item.get("status"),
                                resolution=item.get("resolution"),
                                content_rating=item.get("content_rating"),
                                network=item.get("network"),
                                multi_ratings=multi_ratings,
                                audio_codec=item.get("audio_codec"),
                                video_format=item.get("video_format"),
                                has_hdr=item.get("has_hdr"),
                                has_dolby_vision=item.get("has_dolby_vision")
                            ),
                            server_updated_at=item.get("server_updated_at"),
                            cached_entry=b_cached_entry,
                            item_meta=b_item_meta,
                            resolved_layers=b_layers
                        )

                        if scope not in ("incremental", "changed") or not b_is_current or force_target_sync:
                            b_sync_reason = (
                                f"Forced sync (scope={scope})" if scope not in ("incremental", "changed")
                                else ("Targeted sync" if is_target_mode and b_is_current else b_cache_reason)
                            )
                            b_phase = "reading clean backdrop"
                            try:
                                with open(clean_backdrop, "rb") as bf:
                                    b_base_bytes = bf.read()

                                if b_layers:
                                    b_phase = "compositing backdrop overlays in RAM"
                                    b_comp = await asyncio.to_thread(
                                        DynamicOverlayCompositor.composite_overlays,
                                        base_image_bytes=b_base_bytes,
                                        layers=b_layers,
                                        canvas_type="landscape",
                                        abort_on_missing_asset=True,
                                        debug_logging=debug_log_enabled,
                                        debug_callback=write_log,
                                        item_label=f"{item_label} (Backdrop)"
                                    )
                                else:
                                    b_was_previously_overlaid = (
                                        b_cached_entry
                                        and b_cached_entry.get("status") == "synced"
                                        and b_cached_entry.get("overlay_recipe_hash") not in (None, "", "none", "d751713988987e9331980363e24189ce")
                                    )
                                    if not b_was_previously_overlaid:
                                        await _inc_stats(skipped=1)
                                        write_log(f"  [-] {w_tag}Skipped Backdrop: '{title}' ({lib_name}) -> No overlay rules apply")
                                        cache.record_push(
                                            server_type=s_type,
                                            item_id=str(item_id),
                                            asset_type="background",
                                            clean_asset_hash=bclean_hash,
                                            clean_asset_mtime=bmtime,
                                            clean_asset_size=bsize,
                                            overlay_recipe_hash="none",
                                            metadata_hash=b_recipe_hash,
                                            status="skipped",
                                            server_updated_at=item.get("server_updated_at"),
                                            attr_snapshot=build_attr_snapshot(item),
                                            cache_map=cache_map
                                        )
                                        b_comp = None
                                    else:
                                        b_comp = b_base_bytes

                                b_upload_success = False
                                b_phase = f"uploading backdrop to {s_type.upper()}"
                                if b_comp is not None:
                                    if s_type == "plex":
                                        b_url = f"{s_url}/library/metadata/{item_id}/arts"
                                        b_headers = {
                                            "X-Plex-Token": creds.get("token"),
                                            "Content-Type": "image/jpeg"
                                        }
                                        b_resp = await _post_artwork_with_retry(
                                            http_client, b_url, headers=b_headers, content=b_comp,
                                            item_label=f"{w_tag}Background '{title}' ({lib_name})", write_log=write_log,
                                            dry_run=dry_run
                                        )
                                        b_upload_success = b_resp is not None and b_resp.status_code in [200, 201]
                                    elif s_type == "silo":
                                        b_upload_success = await _upload_silo_artwork(
                                            http_client, creds, item_id, b_comp, "backdrop", m_type, write_log, dry_run
                                        )
                                    elif s_type in ["jellyfin", "emby"]:
                                        replace_thumb = bool(creds.get("replace_thumb_with_backdrop")) and not bool(creds.get("thumb_assets"))
                                        replace_thumb_excl = replace_thumb and bool(creds.get("replace_thumb_with_backdrop_exclusively"))
                                        b64_b_comp = base64.b64encode(b_comp)
                                        if replace_thumb_excl:
                                            t_url = f"{s_url}/Items/{item_id}/Images/Thumb"
                                            t_resp = await _post_artwork_with_retry(
                                                http_client, t_url, headers=emby_image_headers, content=b64_b_comp,
                                                item_label=f"{w_tag}Thumb (from Backdrop) '{title}' ({lib_name})", write_log=write_log,
                                                dry_run=dry_run
                                            )
                                            b_upload_success = t_resp is not None and t_resp.status_code in [200, 201, 204]
                                        else:
                                            await clear_emby_jellyfin_backdrops(
                                                http_client,
                                                s_url,
                                                str(item_id),
                                                emby_auth_headers,
                                                item_label=f"{w_tag}Background '{title}' ({lib_name})",
                                                write_log=write_log,
                                                dry_run=dry_run,
                                            )
                                            b_url = f"{s_url}/Items/{item_id}/Images/Backdrop"
                                            b_resp = await _post_artwork_with_retry(
                                                http_client, b_url, headers=emby_image_headers, content=b64_b_comp,
                                                item_label=f"{w_tag}Background '{title}' ({lib_name})", write_log=write_log,
                                                dry_run=dry_run
                                            )
                                            b_upload_success = b_resp is not None and b_resp.status_code in [200, 201, 204]
                                            if b_upload_success and replace_thumb:
                                                t_url = f"{s_url}/Items/{item_id}/Images/Thumb"
                                                await _post_artwork_with_retry(
                                                    http_client, t_url, headers=emby_image_headers, content=b64_b_comp,
                                                    item_label=f"{w_tag}Thumb (from Backdrop) '{title}' ({lib_name})", write_log=write_log,
                                                    dry_run=dry_run
                                                )

                                if _cancel_requested:
                                    return
                                if b_upload_success:
                                    backdrop_snapshot = build_attr_snapshot(item)
                                    if s_type == "plex":
                                        b_phase = "confirming selected Plex backdrop"
                                        verified_art = await _confirm_plex_backdrop(
                                            http_client, s_url, item_id, creds.get("token"), b_comp
                                        )
                                        backdrop_snapshot = json.dumps({**json.loads(backdrop_snapshot), **json.loads(verified_art)}, sort_keys=True)
                                    cache.record_push(
                                        server_type=s_type,
                                        server_url=s_url,
                                        item_id=str(item_id),
                                        asset_type="background",
                                        clean_asset_path=str(clean_backdrop),
                                        clean_asset_mtime=bmtime,
                                        clean_asset_size=bsize,
                                        clean_asset_hash=bclean_hash,
                                        overlay_recipe_hash=b_recipe_hash,
                                        item_title=f"{title} (Backdrop)",
                                        library_name=lib_name,
                                        media_type=m_type,
                                        status="synced",
                                        server_updated_at=item.get("server_updated_at"),
                                        detected_languages=",".join(sorted(item.get("audio_languages", []))) if item.get("audio_languages") else None,
                                        runtime_mins=item.get("runtime_mins"),
                                        edition=item.get("edition"),
                                        show_status=item.get("status"),
                                        metadata_hash=meta_hash,
                                        detected_audio_codec=item.get("audio_codec"),
                                        detected_video_format=item.get("video_format"),
                                        detected_resolution=item.get("resolution"),
                                        attr_snapshot=backdrop_snapshot,
                                        cache_map=cache_map,
                                        media_file_path=item.get("media_file_path"),
                                        detected_video_source=item.get("video_source")
                                    )
                                    await _inc_stats(synced=1)
                                    if b_layers:
                                        write_log(f"  [+] {w_tag}Overlaid & Synced Backdrop: '{title}' ({lib_name}) -> {s_type.upper()} [Reason: {b_sync_reason}]")
                                    else:
                                        write_log(f"  [+] {w_tag}Overlays Removed & Clean Backdrop Restored: '{title}' ({lib_name}) -> {s_type.upper()} [Reason: {b_sync_reason}]")
                                elif dry_run and b_comp is not None:
                                    record_dry_run_preview(
                                        base_dir,
                                        b_comp,
                                        title=f"{title} (Backdrop)",
                                        library_name=lib_name,
                                        server_type=s_type,
                                        item_id=str(item_id),
                                        asset_type="background",
                                        media_type=m_type,
                                        layers_count=len(b_layers or []),
                                        sync_reason=b_sync_reason,
                                    )
                                    await _inc_stats(skipped=1)
                                elif b_comp is not None:
                                    await _inc_stats(failed=1)
                                    http_detail = format_http_failure(b_resp)
                                    write_log(f"  [-] {w_tag}Failed uploading backdrop for '{title}' ({lib_name}) to {s_type.upper()}: {http_detail}")
                                    logger.error(f"[OverlaySync] {w_tag}Failed uploading backdrop for '{title}' ({lib_name}) to {s_type.upper()}: {http_detail}")
                            except OverlayAssetMissingError as ame:
                                await _inc_stats(failed=1)
                                write_log(f"  [!] {w_tag}Aborted overlay for '{title}' ({lib_name}) [Backdrop]: {ame.message}. Server artwork left untouched.")
                                logger.warning(f"[OverlaySync] {w_tag}Aborted overlay for '{title}' ({lib_name}) [Backdrop]: {ame.message}")
                            except Exception as b_err:
                                await _inc_stats(failed=1)
                                err_details = format_sync_error(b_err, phase=b_phase)
                                write_log(f"  [-] {w_tag}Error compositing/uploading backdrop for '{title}' ({lib_name}): {err_details}")
                                logger.error(f"[OverlaySync] {w_tag}Error compositing/uploading backdrop for '{title}' ({lib_name}) during {b_phase}: {err_details}", exc_info=True)
                        else:
                            await _inc_stats(skipped=1)
                            write_log(f"  [-] {w_tag}Skipped Backdrop: '{title}' ({lib_name}) -> Up-to-date")
                            cache.update_media_file_metadata(s_type, str(item_id), "background", item.get("media_file_path"), item.get("video_source"), cache_map=cache_map)
                            if item.get("server_updated_at"):
                                cache.update_server_updated_at(s_type, str(item_id), "background", item.get("server_updated_at"), cache_map=cache_map)
                            cache.update_attr_snapshot(s_type, str(item_id), "background", build_attr_snapshot(item), cache_map=cache_map)

                    if _cancel_requested:
                        return

                    # 7. If Show, also evaluate and sync Seasons & Titlecards if clean assets present on disk
                    show_parent = (clean_asset.parent if clean_asset else (clean_backdrop.parent if clean_backdrop else asset_directory))
                    if m_type == "show" and show_parent and show_parent.exists() and (asset_type_filter is None or asset_type_filter in ("season", "titlecard")):
                        try:
                            # Fast disk scan: check if this show has any season posters or titlecards on disk
                            show_key = f"files_{show_parent.resolve()}"
                            files_map = dir_cache.get(show_key)
                            if files_map is None:
                                try:
                                    files_map = {f.name.lower(): f for f in show_parent.iterdir() if f.is_file()}
                                except Exception:
                                    files_map = {}
                                dir_cache[show_key] = files_map

                            tc_key = f"tc_{show_parent.resolve()}"
                            tc_map = dir_cache.get(tc_key)
                            if tc_map is None:
                                find_titlecard(show_parent, 1, 1, dir_cache=dir_cache)
                                tc_map = dir_cache.get(tc_key, {})

                            has_season_posters = any("season" in fn or "specials" in fn for fn in files_map)
                            has_titlecards = bool(tc_map)
                            skip_titlecard_overlays_for_spoiler_blur = False

                            if (
                                has_titlecards
                                and spoiler_blur_cfg["enabled"]
                                and spoiler_blur_cfg["skip_dynamic_overlays"]
                                and spoiler_blur_cfg["tags"]
                            ):
                                show_labels = list(item.get("labels") or [])
                                if s_type == "plex" and not item.get("_labels_loaded"):
                                    try:
                                        lbl_resp = await http_client.get(
                                            f"{s_url}/library/metadata/{item_id}",
                                            headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"},
                                        )
                                        if lbl_resp.status_code == 200:
                                            dir_node = fromstring(lbl_resp.content).find(".//Directory")
                                            if dir_node is not None:
                                                show_labels = [
                                                    el.get("tag").strip()
                                                    for el in dir_node.findall("Label")
                                                    if el.get("tag") and el.get("tag").strip()
                                                ]
                                                item["labels"] = show_labels
                                            item["_labels_loaded"] = True
                                    except Exception as lbl_err:
                                        logger.debug(f"[OverlaySync] Plex label lookup failed for '{title}': {lbl_err}")
                                if _matches_spoiler_blur_tags(show_labels, spoiler_blur_cfg["tags"]):
                                    skip_titlecard_overlays_for_spoiler_blur = True
                                    write_log(
                                        f"  [-] {w_tag}Spoiler blur active for '{title}': Skipping Dynamic Overlay badges on Titlecards (clean blurred artwork will still sync)."
                                    )

                            # If no season posters and no titlecards exist on disk for this show, skip all season/episode calls!
                            if not has_season_posters and not has_titlecards:
                                return

                            # FAST-PATH: If show itself is up-to-date, server timestamp unchanged, and no clean artwork in show directory was modified since last sync:
                            if scope in ("incremental", "changed") and not is_target_mode and not force_target_sync and is_current and cached_entry and not season_res_changed and not (s_type == "plex" and has_titlecards) and not (needs_ratings and season_ratings_enabled_for_library(dyn_settings, lib_name)):
                                c_up = cached_entry.get("server_updated_at")
                                s_up = item.get("server_updated_at")
                                if c_up and s_up and str(c_up) == str(s_up):
                                    last_p = cached_entry.get("last_pushed_at")
                                    last_p_ts = 0.0
                                    if last_p:
                                        try:
                                            last_p_ts = datetime.fromisoformat(last_p).timestamp()
                                        except Exception:
                                            last_p_ts = 0.0
                                    def _safe_m(f_obj):
                                        try:
                                            return f_obj.stat().st_mtime
                                        except Exception:
                                            return 0.0

                                    max_art_mtime = max((_safe_m(f) for f in files_map.values()), default=0.0)
                                    if tc_map:
                                        max_art_mtime = max(max_art_mtime, max((_safe_m(f) for f in tc_map.values()), default=0.0))
                                    if last_p_ts > 0 and (max_art_mtime - last_p_ts) <= 2.0:
                                        write_log(f"  [-] {w_tag}Skipped Show Children: '{title}' -> Seasons & Episodes Up-to-date (No media or artwork changes)")
                                        return

                            seasons_to_process = list(show_stream_data["seasons"]) if show_stream_data is not None else []
                            if show_stream_data is None and s_type == "plex":
                                ch_resp = await http_client.get(
                                    f"{s_url}/library/metadata/{item_id}/children",
                                    headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"}
                                )
                                if ch_resp.status_code == 200:
                                    ch_root = fromstring(ch_resp.content)
                                    for s_dir in ch_root.findall(".//Directory"):
                                        s_rk = s_dir.get("ratingKey")
                                        s_idx = s_dir.get("index")
                                        if s_rk and s_idx and s_idx.isdigit():
                                            seasons_to_process.append({"id": str(s_rk), "season_number": int(s_idx)})
                            elif show_stream_data is None and s_type == "silo":
                                silo = SiloClient(http_client, s_url, creds["api_key"], creds.get("profile_id"))
                                seasons_to_process = [{"id": str(season["content_id"]), "season_number": int(season["season_number"])}
                                                      for season in await silo.seasons(item_id)]
                            elif show_stream_data is None and s_type in ["jellyfin", "emby"]:
                                em_s_resp = await http_client.get(
                                    f"{s_url}/Shows/{item_id}/Seasons?isMissing=false",
                                    headers=emby_auth_headers
                                )
                                if em_s_resp.status_code == 200:
                                    for s_obj in em_s_resp.json().get("Items", []):
                                        s_rk = s_obj.get("Id")
                                        s_idx = s_obj.get("IndexNumber")
                                        if s_rk and s_idx is not None:
                                            try:
                                                seasons_to_process.append({"id": str(s_rk), "season_number": int(s_idx)})
                                            except (ValueError, TypeError):
                                                pass

                            season_catalog_cache = {}
                            for s_info in seasons_to_process:
                                if _cancel_requested:
                                    return
                                s_rk = s_info["id"]
                                s_num = s_info["season_number"]
                                process_season = _asset_type_includes(asset_type_filter, "season") and _overlay_target_includes(item, item_targets, "season", s_num)
                                process_titlecards = _asset_type_includes(asset_type_filter, "titlecard") and _overlay_target_includes(item, item_targets, "titlecard", s_num)
                                if not process_season and not process_titlecards:
                                    continue
                                clean_season = find_season_poster(show_parent, s_num, root_f, dir_cache=dir_cache) if has_season_posters and process_season else None
                                season_episode_nodes = None
                                season_episode_items = None
                                season_episode_rows = None
                                if clean_season:
                                    smtime, ssize, sclean_hash = compute_file_fingerprint(clean_season)
                                    s_resolution = (item.get("season_resolutions") or {}).get(str(s_num)) or item.get("resolution")
                                    s_item_meta = {
                                        **item,
                                        "resolution": s_resolution,
                                        "filepath": None,
                                        "media_type": "season",
                                        "is_season": True,
                                        "season_number": s_num,
                                        "studio": item.get("studio"),
                                        "network": item.get("network"),
                                        "networks": item.get("networks", []),
                                        "status": item.get("status")
                                    }
                                    season_aggregate = (show_stream_data or {}).get("season_aggregates", {}).get(s_num)
                                    if season_aggregate is not None:
                                        s_item_meta.update(season_aggregate)
                                        s_resolution = s_item_meta.get("resolution")
                                        s_item_meta["_language_order_precomputed"] = True
                                    season_rating_rules = [rule for rule in lib_rules if isinstance(rule, dict)
                                        and str(rule.get("default", "")).lower() in ("rating", "ratings")
                                        and str((rule.get("template_variables") or {}).get("builder_level", "all")).lower() in ("all", "season")]
                                    if season_ratings_enabled_for_library(dyn_settings, lib_name) and (season_rating_rules or (needs_ratings and any(isinstance(rule, dict) and rule.get("file") for rule in lib_rules))):
                                        if s_type == "plex":
                                            season_episode_nodes = (show_stream_data or {}).get("episodes_by_season", {}).get(str(s_rk))
                                            if season_episode_nodes is None:
                                                episode_response = await http_client.get(f"{s_url}/library/metadata/{s_rk}/children",
                                                    headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"})
                                                season_episode_nodes = fromstring(episode_response.content).findall(".//Video") if episode_response.status_code == 200 else []
                                            season_episode_numbers = [int(node.get("index")) for node in season_episode_nodes if str(node.get("index") or "").isdigit()]
                                        elif s_type == "silo":
                                            season_episode_rows = (show_stream_data or {}).get("episodes_by_season", {}).get(str(s_rk))
                                            if season_episode_rows is None:
                                                silo = SiloClient(http_client, s_url, creds["api_key"], creds.get("profile_id"))
                                                episode_rows = await _get_silo_episodes_cached(
                                                    silo,
                                                    library_id=item.get("library_id"),
                                                    episode_cache=silo_episode_cache,
                                                    cache_lock=silo_episode_cache_lock,
                                                )
                                                season_episode_rows = [
                                                    row for row in episode_rows
                                                    if str(row.get("series_id")) == str(item_id) and row.get("season_number") == s_num
                                                ]
                                            season_episode_numbers = [
                                                int(row["episode_number"]) for row in season_episode_rows
                                                if str(row.get("episode_number") or "").isdigit()
                                            ]
                                        else:
                                            season_episode_items = (show_stream_data or {}).get("episodes_by_season", {}).get(str(s_rk))
                                            if season_episode_items is None:
                                                episode_response = await http_client.get(f"{s_url}/Shows/{item_id}/Episodes",
                                                    params={"SeasonId": str(s_rk), "isMissing": "false", "Fields": "MediaStreams,MediaSources,OfficialRating,RunTimeTicks,Status,ProviderIds,Path"}, headers=emby_auth_headers)
                                                season_episode_items = [
                                                    ep for ep in episode_response.json().get("Items", [])
                                                    if ep.get("LocationType") != "Virtual" and ep.get("IsVirtualItem") is not True
                                                ] if episode_response.status_code == 200 else []
                                            season_episode_numbers = [int(node["IndexNumber"]) for node in season_episode_items if node.get("IndexNumber") is not None]
                                        season_ratings = await resolve_season_ratings(s_type, str(s_rk), f"{title} S{s_num:02d}",
                                            item, s_num, season_episode_numbers, dyn_settings["simkl_client_id"], http_client,
                                            force_refresh=scope == "full", catalog_cache=season_catalog_cache)
                                        s_item_meta["multi_ratings"] = _merge_season_rating_scores(item.get("multi_ratings"), season_ratings)
                                    if _is_edge_band_explicitly_disabled_for_type(lib_name, template_type="season_poster"):
                                        s_layers = []
                                    else:
                                        s_eb_layers = build_edge_band_layers_for_item(
                                            s_item_meta,
                                            lib_name,
                                            multi_ratings=s_item_meta.get("multi_ratings") or multi_ratings,
                                            overlays_dir=overlays_dir,
                                            template_type="season_poster",
                                        )
                                        if s_eb_layers:
                                            s_layers = s_eb_layers
                                        else:
                                            s_layers = build_overlay_layers_for_item(s_item_meta, lib_rules, overlays_dir, is_landscape=False)
                                    s_recipe_hash = compute_layers_recipe_hash(s_layers)
                                    s_meta_hash = compute_metadata_hash(
                                        languages=s_item_meta.get("audio_languages"),
                                        runtime_mins=None,
                                        edition=None,
                                        status=item.get("status"),
                                        resolution=s_resolution,
                                        content_rating=item.get("content_rating"),
                                        network=item.get("network"),
                                        multi_ratings=None,
                                        audio_codec=s_item_meta.get("audio_codec"),
                                        video_format=item.get("video_format")
                                    )
                                    s_cached_entry = cache_map.get((s_type.lower(), str(s_rk), "season"))
                                    s_current, s_cache_reason = cache.check_cache_status(
                                        server_type=s_type,
                                        item_id=str(s_rk),
                                        asset_type="season",
                                        clean_asset_hash=sclean_hash,
                                        overlay_recipe_hash=s_recipe_hash,
                                        metadata_hash=s_meta_hash,
                                        server_updated_at=item.get("server_updated_at"),
                                        cached_entry=s_cached_entry,
                                        item_meta=s_item_meta,
                                        resolved_layers=s_layers
                                    )

                                    if scope not in ("incremental", "changed") or not s_current or force_target_sync:
                                        s_sync_reason = f"Forced sync (scope={scope})" if scope not in ("incremental", "changed") else s_cache_reason
                                        s_phase = "reading clean season poster"
                                        try:
                                            with open(clean_season, "rb") as csf:
                                                s_base_bytes = csf.read()

                                            if s_layers:
                                                s_phase = "compositing season overlays in RAM"
                                                s_comp = await asyncio.to_thread(
                                                    DynamicOverlayCompositor.composite_overlays,
                                                    base_image_bytes=s_base_bytes,
                                                    layers=s_layers,
                                                    canvas_type="portrait",
                                                    abort_on_missing_asset=True,
                                                    debug_logging=debug_log_enabled,
                                                    debug_callback=write_log,
                                                    item_label=f"Worker {worker_id} | '{title}' S{s_num:02d} (Season)" if concurrency > 1 else f"'{title}' S{s_num:02d} (Season)"
                                                )
                                            else:
                                                s_comp = s_base_bytes

                                            s_success = False
                                            season_snapshot = None
                                            s_phase = f"uploading season poster to {s_type.upper()}"
                                            if s_type == "plex":
                                                s_resp = await _post_artwork_with_retry(
                                                    http_client,
                                                    f"{s_url}/library/metadata/{s_rk}/posters",
                                                    headers={"X-Plex-Token": creds.get("token"), "Content-Type": "image/jpeg"},
                                                    content=s_comp,
                                                    item_label=f"{w_tag}Season '{title} S{s_num:02d}' ({lib_name})",
                                                    write_log=write_log,
                                                    dry_run=dry_run
                                                )
                                                s_success = s_resp is not None and s_resp.status_code in [200, 201]
                                            elif s_type == "silo":
                                                s_success = await _upload_silo_artwork(
                                                    http_client, creds, s_rk, s_comp, "poster", "season", write_log, dry_run
                                                )
                                            elif s_type in ["jellyfin", "emby"]:
                                                b64_s = base64.b64encode(s_comp)
                                                s_resp = await _post_artwork_with_retry(
                                                    http_client,
                                                    f"{s_url}/Items/{s_rk}/Images/Primary",
                                                    headers=emby_image_headers,
                                                    content=b64_s,
                                                    item_label=f"{w_tag}Season '{title} S{s_num:02d}' ({lib_name})",
                                                    write_log=write_log,
                                                    dry_run=dry_run
                                                )
                                                s_success = s_resp is not None and s_resp.status_code in [200, 201, 204]

                                            if _cancel_requested:
                                                return
                                            if s_success:
                                                if s_type == "plex":
                                                    s_phase = "confirming Plex season poster selection"
                                                    season_snapshot = await _confirm_plex_titlecard(
                                                        http_client, s_url, s_rk, creds.get("token"), s_comp,
                                                        artwork_type="season"
                                                    )
                                                cache.record_push(
                                                    server_type=s_type,
                                                    server_url=s_url,
                                                    item_id=str(s_rk),
                                                    asset_type="season",
                                                    clean_asset_path=str(clean_season),
                                                    clean_asset_mtime=smtime,
                                                    clean_asset_size=ssize,
                                                    clean_asset_hash=sclean_hash,
                                                    overlay_recipe_hash=s_recipe_hash,
                                                    item_title=f"{title} - Season {s_num}",
                                                    library_name=lib_name,
                                                    media_type="season",
                                                    status="synced",
                                                    server_updated_at=item.get("server_updated_at"),
                                                    detected_languages=",".join(sorted(s_item_meta.get("audio_languages", []))) if s_item_meta.get("audio_languages") else None,
                                                    runtime_mins=None,
                                                    edition=None,
                                                    show_status=item.get("status"),
                                                    metadata_hash=s_meta_hash,
                                                    attr_snapshot=season_snapshot,
                                                    detected_audio_codec=s_item_meta.get("audio_codec"),
                                                    detected_video_format=item.get("video_format"),
                                                    detected_resolution=s_resolution,
                                                    cache_map=cache_map
                                                )
                                                await _inc_stats(synced=1)
                                                write_log(f"  [+] {w_tag}Overlaid & Synced Season: '{title} S{s_num:02d}' ({lib_name}) -> {s_type.upper()} [Reason: {s_sync_reason}]")
                                            elif dry_run:
                                                if s_comp is not None:
                                                    record_dry_run_preview(
                                                        base_dir,
                                                        s_comp,
                                                        title=f"{title} - Season {s_num:02d}",
                                                        library_name=lib_name,
                                                        server_type=s_type,
                                                        item_id=str(s_rk),
                                                        asset_type="season",
                                                        media_type="season",
                                                        layers_count=len(s_layers or []),
                                                        sync_reason=s_sync_reason,
                                                    )
                                                await _inc_stats(skipped=1)
                                            else:
                                                await _inc_stats(failed=1)
                                                http_detail = format_http_failure(s_resp)
                                                write_log(f"  [-] {w_tag}Failed uploading season '{title} S{s_num:02d}' ({lib_name}) to {s_type.upper()}: {http_detail}")
                                                logger.error(f"[OverlaySync] {w_tag}Failed uploading season '{title} S{s_num:02d}' ({lib_name}) to {s_type.upper()}: {http_detail}")
                                        except OverlayAssetMissingError as ame:
                                            await _inc_stats(failed=1)
                                            write_log(f"  [!] {w_tag}Aborted overlay for '{title} S{s_num:02d}' ({lib_name}) [Season]: {ame.message}. Server artwork left untouched.")
                                            logger.warning(f"[OverlaySync] {w_tag}Aborted overlay for '{title} S{s_num:02d}' ({lib_name}) [Season]: {ame.message}")
                                        except Exception as s_comp_err:
                                            await _inc_stats(failed=1)
                                            err_details = format_sync_error(s_comp_err, phase=s_phase)
                                            write_log(f"  [-] {w_tag}Error compositing/uploading season '{title} S{s_num:02d}' ({lib_name}): {err_details}")
                                            logger.error(f"[OverlaySync] {w_tag}Error compositing/uploading season '{title} S{s_num:02d}' ({lib_name}) during {s_phase}: {err_details}", exc_info=True)
                                    else:
                                        await _inc_stats(skipped=1)
                                        write_log(f"  [-] {w_tag}Skipped Season: '{title} S{s_num:02d}' -> Up-to-date")
                                        if item.get("server_updated_at"):
                                            cache.update_server_updated_at(s_type, f"{item_id}_s{s_num}", "season", item.get("server_updated_at"), cache_map=cache_map)

                                # 8. Discover and sync Titlecards (Episodes) for this Season
                                if has_titlecards and process_titlecards:
                                    try:
                                        episodes_to_process = []
                                        if s_type == "plex":
                                            ep_nodes = season_episode_nodes if season_episode_nodes is not None else (show_stream_data or {}).get("episodes_by_season", {}).get(str(s_rk))
                                            if ep_nodes is None:
                                                ep_resp = await http_client.get(
                                                    f"{s_url}/library/metadata/{s_rk}/children",
                                                    headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"}
                                                )
                                                ep_nodes = fromstring(ep_resp.content).findall(".//Video") if ep_resp.status_code == 200 else []
                                            if ep_nodes is not None:
                                                for ep_elem in ep_nodes:
                                                    ep_rk = ep_elem.get("ratingKey")
                                                    ep_idx = ep_elem.get("index")
                                                    if not ep_rk or not ep_idx or not ep_idx.isdigit():
                                                        continue
                                                    ep_num = int(ep_idx)
                                                    if not _overlay_target_includes(item, item_targets, "titlecard", s_num, ep_num):
                                                        continue
                                                    clean_tc = find_titlecard(show_parent, s_num, ep_num, dir_cache=dir_cache)
                                                    if not clean_tc:
                                                        continue

                                                    ep_title = ep_elem.get("title", f"Episode {ep_num}")
                                                    ep_stream_metadata = _extract_stream_overlay_metadata(ep_elem)

                                                    dur_ms = int(ep_elem.get("duration") or 0)
                                                    ep_dur_mins = dur_ms // 60000 if dur_ms > 0 else None
                                                    ep_res = None
                                                    ep_audio_c = None
                                                    ep_has_dv = False
                                                    ep_has_hdr = False
                                                    for med in ep_elem.findall(".//Media"):
                                                        med_res = _plex_media_resolution(med)
                                                        if med_res and _resolution_rank(med_res) > _resolution_rank(ep_res):
                                                            ep_res = med_res
                                                        if med.get("audioCodec"):
                                                            ep_audio_c = med.get("audioCodec")
                                                    ep_res = ep_res or "1080p"

                                                    ep_langs = []
                                                    ep_lang_tags = []
                                                    for st_node in ep_elem.findall(".//Stream"):
                                                        if st_node.get("streamType") == "2":
                                                            base_lang, full_tag = _extract_plex_stream_language(st_node)
                                                            if base_lang and base_lang not in ep_langs:
                                                                ep_langs.append(base_lang)
                                                            if full_tag and full_tag not in ep_lang_tags:
                                                                ep_lang_tags.append(full_tag)
                                                        elif st_node.get("streamType") == "1":
                                                            st_hdr, st_dv = _plex_video_stream_hdr_dv(st_node)
                                                            if st_dv:
                                                                ep_has_dv = True
                                                            if st_hdr:
                                                                ep_has_hdr = True

                                                    part_elem = ep_elem.find(".//Part")
                                                    ep_filepath = part_elem.get("file") if part_elem is not None else None
                                                    episode_cache_entry = cache_map.get((s_type.lower(), str(ep_rk), "titlecard"))
                                                    previous_streams = cached_episode_streams(
                                                        episode_cache_entry, ep_elem.get("updatedAt"), ep_filepath
                                                    )
                                                    if previous_streams is None:
                                                        previous_streams = (show_stream_data or {}).get("episode_streams", {}).get(str(ep_rk))
                                                    streams_verified = bool(previous_streams)
                                                    if previous_streams:
                                                        ep_res = previous_streams.get("resolution") or ep_res
                                                        ep_langs = previous_streams["audio_languages"] or []
                                                        ep_lang_tags = previous_streams.get("audio_language_tags") or []
                                                        ep_audio_c = previous_streams["audio_codec"]
                                                        ep_has_hdr = previous_streams["has_hdr"]
                                                        ep_has_dv = previous_streams["has_dolby_vision"]
                                                        ep_filepath = previous_streams["filepath"]
                                                        ep_stream_metadata = {key: previous_streams.get(key) for key in ("subtitle_languages", "subtitle_language_tags", "aspect_ratio", "audio_profile", "audio_track_title")}
                                                    elif needs_languages or needs_audio or needs_hdr_dv or not ep_filepath:
                                                        try:
                                                            ep_det_resp = await http_client.get(
                                                                f"{s_url}/library/metadata/{ep_rk}",
                                                                headers={"X-Plex-Token": creds.get("token"), "Accept": "application/xml"}
                                                            )
                                                            if ep_det_resp.status_code == 200:
                                                                ep_det_root = fromstring(ep_det_resp.content)
                                                                detail_media = ep_det_root.find(".//Media")
                                                                if detail_media is not None:
                                                                    ep_res = _plex_media_resolution(detail_media) or ep_res
                                                                detail_part = ep_det_root.find(".//Part")
                                                                if detail_part is not None and detail_part.get("file"):
                                                                    ep_filepath = detail_part.get("file")
                                                                ep_stream_metadata = _extract_stream_overlay_metadata(ep_det_root)
                                                                streams_verified = True
                                                                for st_node in ep_det_root.findall(".//Stream"):
                                                                    if st_node.get("streamType") == "2":
                                                                        base_lang, full_tag = _extract_plex_stream_language(st_node)
                                                                        if base_lang and base_lang not in ep_langs:
                                                                            ep_langs.append(base_lang)
                                                                        if full_tag and full_tag not in ep_lang_tags:
                                                                            ep_lang_tags.append(full_tag)
                                                                    elif st_node.get("streamType") == "1":
                                                                        st_hdr, st_dv = _plex_video_stream_hdr_dv(st_node)
                                                                        if st_dv:
                                                                            ep_has_dv = True
                                                                        if st_hdr:
                                                                            ep_has_hdr = True
                                                        except Exception:
                                                            pass

                                                    ep_aud = ep_elem.get("audienceRating") or ep_elem.get("rating")
                                                    ep_multi = {}

                                                    # 1. Parse structured <Rating> tags under episode element
                                                    for r_node in ep_elem.findall(".//Rating"):
                                                        img = str(r_node.get("image") or "").lower()
                                                        val = r_node.get("value")
                                                        rtype = str(r_node.get("type") or "").lower()
                                                        if not val:
                                                            continue
                                                        try:
                                                            clean_v = str(val).replace("%", "").strip()
                                                            val_f = float(clean_v)
                                                            if "imdb" in img:
                                                                ep_multi["imdb"] = round(val_f, 1)
                                                            elif "themoviedb" in img or "tmdb" in img:
                                                                ep_multi["tmdb"] = round(val_f, 1)
                                                            elif "rottentomatoes" in img or "tomato" in img:
                                                                pct = int(round(val_f * 10)) if val_f <= 10.0 else int(round(val_f))
                                                                is_critic = (
                                                                    rtype == "critic"
                                                                    or "critic" in img
                                                                    or "ripe" in img
                                                                    or "certified" in img
                                                                    or ".rotten" in img
                                                                    or "/rotten" in img
                                                                    or img.endswith("rotten")
                                                                    or "fresh" in img
                                                                )
                                                                is_audience = (
                                                                    rtype == "audience"
                                                                    or "audience" in img
                                                                    or "upright" in img
                                                                    or "spilled" in img
                                                                    or "popcorn" in img
                                                                )
                                                                if is_critic and not is_audience:
                                                                    ep_multi["rt_critic"] = pct
                                                                elif is_audience:
                                                                    ep_multi["rt_audience"] = pct
                                                                elif "rt_critic" not in ep_multi:
                                                                    ep_multi["rt_critic"] = pct
                                                                else:
                                                                    ep_multi["rt_audience"] = pct
                                                        except (ValueError, TypeError):
                                                            pass

                                                    # 2. Check attribute-level ratings (rating, audienceRating) with corresponding image attributes
                                                    for attr_k, img_k in (("audienceRating", "audienceRatingImage"), ("rating", "ratingImage")):
                                                        attr_val = ep_elem.get(attr_k)
                                                        img_val = str(ep_elem.get(img_k) or "").lower()
                                                        if attr_val:
                                                            try:
                                                                val_f = float(str(attr_val).replace("%", "").strip())
                                                                if "imdb" in img_val:
                                                                    ep_multi.setdefault("imdb", round(val_f, 1))
                                                                elif "themoviedb" in img_val or "tmdb" in img_val:
                                                                    ep_multi.setdefault("tmdb", round(val_f, 1))
                                                                elif "rottentomatoes" in img_val:
                                                                    pct = int(round(val_f * 10)) if val_f <= 10.0 else int(round(val_f))
                                                                    key = "rt_audience" if attr_k == "audienceRating" else "rt_critic"
                                                                    ep_multi.setdefault(key, pct)
                                                            except (ValueError, TypeError):
                                                                pass

                                                    episodes_to_process.append({
                                                        "id": ep_rk,
                                                        "episode_number": ep_num,
                                                        "title": ep_title,
                                                        "runtime_mins": ep_dur_mins,
                                                        "resolution": ep_res,
                                                        "audience_rating": ep_aud,
                                                        "multi_ratings": ep_multi,
                                                        "rating_xml": tostring(ep_elem),
                                                        "audio_codec": ep_audio_c,
                                                        "audio_languages": ep_langs,
                                                        "audio_language_tags": ep_lang_tags,
                                                        **ep_stream_metadata,
                                                        "has_hdr": ep_has_hdr,
                                                        "has_dolby_vision": ep_has_dv,
                                                        "filepath": ep_filepath,
                                                        "streams_verified": streams_verified,
                                                        "server_thumb": ep_elem.get("thumb"),
                                                        "server_updated_at": ep_elem.get("updatedAt"),
                                                        "clean_tc": clean_tc
                                                    })
                                        elif s_type in ["jellyfin", "emby"]:
                                            em_episode_items = season_episode_items if season_episode_items is not None else (show_stream_data or {}).get("episodes_by_season", {}).get(str(s_rk))
                                            if em_episode_items is None:
                                                em_ep_resp = await http_client.get(
                                                    f"{s_url}/Shows/{item_id}/Episodes?SeasonId={s_rk}&isMissing=false&Fields=MediaStreams,MediaSources,OfficialRating,RunTimeTicks,Status,ProviderIds,Path",
                                                    headers=emby_auth_headers
                                                )
                                                em_episode_items = [
                                                    ep for ep in em_ep_resp.json().get("Items", [])
                                                    if ep.get("LocationType") != "Virtual" and ep.get("IsVirtualItem") is not True
                                                ] if em_ep_resp.status_code == 200 else []
                                            if em_episode_items is not None:
                                                for ep_obj in em_episode_items:
                                                    ep_rk = ep_obj.get("Id")
                                                    ep_idx = ep_obj.get("IndexNumber")
                                                    if not ep_rk or ep_idx is None:
                                                        continue
                                                    try:
                                                        ep_num = int(ep_idx)
                                                    except (ValueError, TypeError):
                                                        continue
                                                    if not _overlay_target_includes(item, item_targets, "titlecard", s_num, ep_num):
                                                        continue
                                                    clean_tc = find_titlecard(show_parent, s_num, ep_num, dir_cache=dir_cache)
                                                    if not clean_tc:
                                                        continue

                                                    ep_title = ep_obj.get("Name", f"Episode {ep_num}")
                                                    dur_ticks = ep_obj.get("RunTimeTicks") or 0
                                                    ep_dur_mins = (dur_ticks // 600000000) if dur_ticks > 0 else None

                                                    ep_res = "1080p"
                                                    ep_audio_c = None
                                                    ep_has_dv = False
                                                    ep_has_hdr = False
                                                    ep_langs = []
                                                    ep_lang_tags = []

                                                    for s in ep_obj.get("MediaStreams", []):
                                                        stype = s.get("Type")
                                                        if stype == "Audio":
                                                            base_lang, full_tag = _extract_jellyfin_stream_language(s)
                                                            if base_lang and base_lang not in ep_langs:
                                                                ep_langs.append(base_lang)
                                                            if full_tag and full_tag not in ep_lang_tags:
                                                                ep_lang_tags.append(full_tag)
                                                            if not ep_audio_c and s.get("Codec"):
                                                                ep_audio_c = s.get("Codec")
                                                        elif stype == "Video":
                                                            w_val = s.get("Width") or 0
                                                            if w_val >= 3840:
                                                                ep_res = "4K"
                                                            st_hdr, st_dv = _jellyfin_video_stream_hdr_dv(s)
                                                            if st_dv:
                                                                ep_has_dv = True
                                                            if st_hdr:
                                                                ep_has_hdr = True

                                                    ep_aud = ep_obj.get("CommunityRating")
                                                    ep_multi = {}

                                                    episodes_to_process.append({
                                                        "id": str(ep_rk),
                                                        "episode_number": ep_num,
                                                        "title": ep_title,
                                                        "runtime_mins": ep_dur_mins,
                                                        "resolution": ep_res,
                                                        "audience_rating": ep_aud,
                                                        "multi_ratings": ep_multi,
                                                        "provider_ids": ep_obj.get("ProviderIds") or {},
                                                        "audio_codec": ep_audio_c,
                                                        "audio_languages": ep_langs,
                                                        "audio_language_tags": ep_lang_tags,
                                                        **_extract_stream_overlay_metadata(ep_obj),
                                                        "has_hdr": ep_has_hdr,
                                                        "has_dolby_vision": ep_has_dv,
                                                        "filepath": ep_obj.get("Path") or next((source.get("Path") for source in ep_obj.get("MediaSources") or [] if source.get("Path")), None),
                                                        "clean_tc": clean_tc
                                                    })
                                        elif s_type == "silo":
                                            silo_episode_rows = season_episode_rows if season_episode_rows is not None else (show_stream_data or {}).get("episodes_by_season", {}).get(str(s_rk))
                                            silo = SiloClient(http_client, s_url, creds["api_key"], creds.get("profile_id"))
                                            if silo_episode_rows is None:
                                                all_ep_rows = await _get_silo_episodes_cached(
                                                    silo,
                                                    library_id=item.get("library_id"),
                                                    episode_cache=silo_episode_cache,
                                                    cache_lock=silo_episode_cache_lock,
                                                )
                                                silo_episode_rows = [
                                                    row for row in all_ep_rows
                                                    if str(row.get("series_id")) == str(item_id) and row.get("season_number") == s_num
                                                ]
                                            for ep_row in silo_episode_rows:
                                                ep_rk = str(ep_row.get("content_id") or "")
                                                ep_idx = ep_row.get("episode_number")
                                                if not ep_rk or ep_idx is None:
                                                    continue
                                                try:
                                                    ep_num = int(ep_idx)
                                                except (ValueError, TypeError):
                                                    continue
                                                if not _overlay_target_includes(item, item_targets, "titlecard", s_num, ep_num):
                                                    continue
                                                clean_tc = find_titlecard(show_parent, s_num, ep_num, dir_cache=dir_cache)
                                                if not clean_tc:
                                                    continue
                                                ep_streams = (show_stream_data or {}).get("episode_streams", {}).get(ep_rk)
                                                if ep_streams is None:
                                                    ep_streams = await silo.stream_metadata(ep_row, item.get("library_id"))
                                                provider_ids = {
                                                    k: v for k, v in (
                                                        ("Imdb", ep_row.get("imdb_id")),
                                                        ("Tmdb", ep_row.get("tmdb_id")),
                                                        ("Tvdb", ep_row.get("tvdb_id")),
                                                    ) if v
                                                }
                                                episodes_to_process.append({
                                                    "id": ep_rk,
                                                    "episode_number": ep_num,
                                                    "title": ep_row.get("title") or f"Episode {ep_num}",
                                                    "runtime_mins": ep_streams.get("runtime_mins"),
                                                    "resolution": ep_streams.get("resolution") or "1080p",
                                                    "audience_rating": None,
                                                    "multi_ratings": {},
                                                    "provider_ids": provider_ids,
                                                    "audio_codec": ep_streams.get("audio_codec"),
                                                    "audio_profile": ep_streams.get("audio_profile"),
                                                    "audio_track_title": ep_streams.get("audio_track_title"),
                                                    "audio_languages": ep_streams.get("audio_languages") or [],
                                                    "audio_language_tags": [],
                                                    "subtitle_languages": ep_streams.get("subtitle_languages") or [],
                                                    "subtitle_language_tags": [],
                                                    "aspect_ratio": ep_streams.get("aspect_ratio"),
                                                    "has_hdr": bool(ep_streams.get("has_hdr")),
                                                    "has_dolby_vision": bool(ep_streams.get("has_dolby_vision")),
                                                    "filepath": ep_streams.get("filepath"),
                                                    "streams_verified": bool(ep_streams.get("streams_verified")),
                                                    "server_updated_at": None,
                                                    "clean_tc": clean_tc,
                                                })

                                        for ep_data in episodes_to_process:
                                            if _cancel_requested:
                                                return
                                            ep_data["media_file_path"] = ep_data.get("filepath")
                                            ep_data["video_source"] = detect_video_source(ep_data["media_file_path"])
                                            ep_rk = ep_data["id"]
                                            ep_num = ep_data["episode_number"]
                                            ep_title = ep_data["title"]
                                            clean_tc = ep_data.get("clean_tc") or find_titlecard(show_parent, s_num, ep_num, dir_cache=dir_cache)
                                            if not clean_tc:
                                                continue

                                            episode_rating_rules = [
                                                rule for rule in lib_rules if isinstance(rule, dict)
                                                and str(rule.get("default", "")).lower() in ("ratings", "rating", "single_rating")
                                                and str((rule.get("template_variables") or {}).get("builder_level", "all")).lower() in ("all", "episode")
                                                and str((rule.get("template_variables") or {}).get("artwork_type", "both")).lower() != "backdrop"
                                            ]
                                            if not skip_titlecard_overlays_for_spoiler_blur and (episode_rating_rules or (needs_ratings and any(isinstance(rule, dict) and rule.get("file") for rule in lib_rules))):
                                                episode_sources = list(dict.fromkeys(
                                                    source for rule in episode_rating_rules
                                                    for source in (rule.get("template_variables") or {}).get("sources", rating_sources)
                                                )) if episode_rating_rules else rating_sources
                                                ep_data["multi_ratings"] = await resolve_episode_overlay_ratings(
                                                    s_type, ep_data, item, s_num, {**creds, "url": s_url}, http_client,
                                                    episode_sources, mdblist_key, omdb_key, force_refresh=scope == "full", provider_run_state=provider_run_state
                                                )
                                                ep_data["audience_rating"] = ep_data.get("audience_rating") or _audience_rating_from_scores(ep_data["multi_ratings"])

                                            tc_mtime, tc_size, tc_clean_hash = compute_file_fingerprint(clean_tc)
                                            ep_meta = {
                                                "media_type": "episode",
                                                "is_episode": True,
                                                "season_number": s_num,
                                                "episode_number": ep_num,
                                                "title": ep_title,
                                                "show_title": title,
                                                "runtime_mins": ep_data["runtime_mins"],
                                                "resolution": ep_data["resolution"],
                                                "audience_rating": ep_data.get("audience_rating"),
                                                "rating": ep_data.get("audience_rating"),
                                                "multi_ratings": ep_data.get("multi_ratings") or {},
                                                "audio_codec": ep_data["audio_codec"],
                                                "audio_profile": ep_data.get("audio_profile"),
                                                "audio_track_title": ep_data.get("audio_track_title"),
                                                "audio_languages": ep_data["audio_languages"],
                                                "audio_language_tags": ep_data.get("audio_language_tags", []),
                                                "subtitle_languages": ep_data.get("subtitle_languages", []),
                                                "subtitle_language_tags": ep_data.get("subtitle_language_tags", []),
                                                "streaming_providers": item.get("streaming_providers", {}),
                                                "aspect_ratio": ep_data.get("aspect_ratio"),
                                                "has_hdr": ep_data["has_hdr"],
                                                "has_dolby_vision": ep_data["has_dolby_vision"],
                                                "studio": item.get("studio"),
                                                "network": item.get("network"),
                                                "networks": item.get("networks", []),
                                                "status": item.get("status"),
                                                "content_rating": item.get("content_rating"),
                                                "filepath": ep_data["filepath"] or str(clean_tc),
                                                "media_file_path": ep_data["media_file_path"],
                                                "video_source": ep_data["video_source"],
                                                "clean_tc": str(clean_tc),
                                            }

                                            effective_ep_rules = list(lib_rules)
                                            anime_cfg = overlays_dir / "configs" / "anime_overlays.yml"
                                            if anime_cfg.exists():
                                                has_anime_rule = any(
                                                    str(r.get("file", "")).endswith("anime_overlays.yml")
                                                    for r in effective_ep_rules if isinstance(r, dict)
                                                )
                                                if _animetafill_targets_library(lib_name, anim_config) and not has_anime_rule:
                                                    effective_ep_rules.append({"file": "config/anime_overlays.yml"})

                                            anime_only_rules = [
                                                r for r in effective_ep_rules
                                                if isinstance(r, dict) and str(r.get("file", "")).strip().lower().endswith("anime_overlays.yml")
                                            ]
                                            if skip_titlecard_overlays_for_spoiler_blur:
                                                ep_layers = []
                                            elif _is_edge_band_explicitly_disabled_for_type(lib_name, template_type="titlecard"):
                                                ep_layers = build_overlay_layers_for_item(
                                                    ep_meta, anime_only_rules, overlays_dir, is_landscape=True
                                                ) if anime_only_rules else []
                                            else:
                                                ep_eb_layers = build_edge_band_layers_for_item(
                                                    ep_meta,
                                                    lib_name,
                                                    multi_ratings=ep_meta.get("multi_ratings") or multi_ratings,
                                                    overlays_dir=overlays_dir,
                                                    template_type="titlecard",
                                                )
                                                if ep_eb_layers:
                                                    ep_layers = list(ep_eb_layers)
                                                    if anime_only_rules:
                                                        anime_layers = build_overlay_layers_for_item(
                                                            ep_meta, anime_only_rules, overlays_dir, is_landscape=True
                                                        )
                                                        folded_anime_items = []
                                                        leftover_anime_layers = []
                                                        for al in anime_layers:
                                                            if not isinstance(al, dict):
                                                                continue
                                                            al_txt = str(al.get("text") or "").strip()
                                                            if al_txt:
                                                                al_up = al_txt.upper()
                                                                if "FILLER" in al_up and "MIX" not in al_up:
                                                                    al_col = "#F87171"
                                                                elif "MIX" in al_up:
                                                                    al_col = "#FBBF24"
                                                                elif "CANON" in al_up:
                                                                    al_col = "#4ADE80"
                                                                else:
                                                                    al_col = str(al.get("font_color") or "#4ADE80")
                                                                folded_anime_items.append({"kind": "text", "text": al_up, "color": al_col, "underline": True})
                                                            else:
                                                                leftover_anime_layers.append(al)
                                                        if folded_anime_items and ep_layers:
                                                            top_idx = next((i for i, l in enumerate(ep_layers) if l.get("edge") == "top"), 0)
                                                            ep_layers[top_idx] = {
                                                                **ep_layers[top_idx],
                                                                "items": list(ep_layers[top_idx].get("items") or []) + folded_anime_items,
                                                            }
                                                        if leftover_anime_layers:
                                                            ep_layers.extend(leftover_anime_layers)
                                                else:
                                                    ep_layers = build_overlay_layers_for_item(
                                                        ep_meta, effective_ep_rules, overlays_dir, is_landscape=True
                                                    )
                                            ep_recipe_hash = compute_layers_recipe_hash(ep_layers)
                                            ep_meta_hash = compute_metadata_hash(
                                                languages=ep_data.get("audio_languages"),
                                                runtime_mins=ep_data.get("runtime_mins"),
                                                edition=None,
                                                status=item.get("status"),
                                                resolution=ep_data.get("resolution"),
                                                content_rating=item.get("content_rating"),
                                                network=item.get("network"),
                                                multi_ratings=ep_meta.get("multi_ratings") or None,
                                                audio_codec=ep_data.get("audio_codec"),
                                                video_format=ep_data.get("video_format"),
                                                has_hdr=ep_data.get("has_hdr"),
                                                has_dolby_vision=ep_data.get("has_dolby_vision")
                                            )
                                            ep_cached_entry = cache_map.get((s_type.lower(), str(ep_rk), "titlecard"))
                                            ep_current, ep_cache_reason = cache.check_cache_status(
                                                server_type=s_type,
                                                item_id=str(ep_rk),
                                                asset_type="titlecard",
                                                clean_asset_hash=tc_clean_hash,
                                                overlay_recipe_hash=ep_recipe_hash,
                                                metadata_hash=ep_meta_hash,
                                                server_updated_at=ep_data.get("server_updated_at"),
                                                cached_entry=ep_cached_entry,
                                                item_meta=ep_data,
                                                resolved_layers=ep_layers
                                            )

                                            if s_type == "plex" and ep_current:
                                                try:
                                                    ep_snapshot = json.loads((ep_cached_entry or {}).get("attr_snapshot") or "{}")
                                                except (TypeError, ValueError):
                                                    ep_snapshot = {}
                                                try:
                                                    ep_current, ep_cache_reason, refreshed_snapshot = await _plex_titlecard_cache_status(
                                                        http_client, s_url, ep_rk, creds.get("token"), ep_snapshot, ep_data.get("server_thumb")
                                                    )
                                                except Exception as verification_error:
                                                    await _inc_stats(failed=1)
                                                    write_log(f"  [!] {w_tag}Could not verify Titlecard '{title} S{s_num:02d}E{ep_num:02d}': {type(verification_error).__name__}. Artwork and cache left untouched.")
                                                    continue
                                                if refreshed_snapshot:
                                                    cache.update_attr_snapshot(s_type, str(ep_rk), "titlecard", refreshed_snapshot, cache_map=cache_map)

                                            if scope in ("incremental", "changed") and ep_current and not force_target_sync:
                                                cache.update_attr_snapshot(s_type, str(ep_rk), "titlecard", titlecard_attr_snapshot(ep_data, ep_cached_entry.get("attr_snapshot")), cache_map=cache_map)
                                                cache.update_media_file_metadata(s_type, str(ep_rk), "titlecard", ep_data["media_file_path"], ep_data["video_source"], cache_map=cache_map)
                                                cache.seed_recipe_snapshot(s_type, str(ep_rk), "titlecard", ep_recipe_hash, ep_layers, ep_cached_entry, cache_map=cache_map)
                                                await _inc_stats(skipped=1)
                                                write_log(f"  [-] {w_tag}Skipped Titlecard: '{title} S{s_num:02d}E{ep_num:02d}' -> Up-to-date")
                                                if item.get("server_updated_at"):
                                                    cache.update_server_updated_at(s_type, str(ep_rk), "titlecard", ep_data.get("server_updated_at"), cache_map=cache_map)
                                                continue

                                            ep_sync_reason = f"Forced sync (scope={scope})" if scope not in ("incremental", "changed") else ep_cache_reason
                                            tc_phase = "reading clean titlecard"
                                            try:
                                                with open(clean_tc, "rb") as tcf:
                                                    tc_base_bytes = tcf.read()

                                                if ep_layers:
                                                    tc_phase = "compositing titlecard overlays in RAM"
                                                    tc_comp = await asyncio.to_thread(
                                                        DynamicOverlayCompositor.composite_overlays,
                                                        base_image_bytes=tc_base_bytes,
                                                        layers=ep_layers,
                                                        canvas_type="landscape",
                                                        abort_on_missing_asset=True,
                                                        debug_logging=debug_log_enabled,
                                                        debug_callback=write_log,
                                                        item_label=f"Worker {worker_id} | '{title}' S{s_num:02d}E{ep_num:02d} (Titlecard)" if concurrency > 1 else f"'{title}' S{s_num:02d}E{ep_num:02d} (Titlecard)"
                                                    )
                                                else:
                                                    tc_comp = tc_base_bytes

                                                if s_type == "plex" and scope in ("incremental", "changed") and ep_cached_entry:
                                                    tc_phase = "comparing rendered titlecard with selected Plex artwork"
                                                    try:
                                                        previous_snapshot = json.loads(ep_cached_entry.get("attr_snapshot") or "{}")
                                                    except (TypeError, ValueError):
                                                        previous_snapshot = {}
                                                    identical, identity_reason, verified_snapshot = await _plex_rendered_titlecard_status(
                                                        http_client, s_url, ep_rk, creds.get("token"), previous_snapshot, ep_data.get("server_thumb"), tc_comp
                                                    )
                                                    if identical:
                                                        snapshot_value = snapshot_overlay_layers(titlecard_attr_snapshot(ep_data, verified_snapshot or json.dumps(previous_snapshot, sort_keys=True)), ep_layers)
                                                        fingerprints_saved = cache.update_verified_fingerprints(
                                                            s_type, str(ep_rk), "titlecard", tc_clean_hash, ep_recipe_hash, ep_meta_hash,
                                                            snapshot_value, tc_mtime, tc_size, cache_map=cache_map,
                                                            media_file_path=ep_data["media_file_path"], detected_video_source=ep_data["video_source"],
                                                            server_updated_at=ep_data.get("server_updated_at"),
                                                            detected_languages=",".join(sorted(ep_data["audio_languages"])) if ep_data.get("audio_languages") else None,
                                                            detected_resolution=ep_data.get("resolution"), detected_audio_codec=ep_data.get("audio_codec"),
                                                            detected_video_format=ep_data.get("video_format")
                                                        )
                                                        if not fingerprints_saved:
                                                            await _inc_stats(failed=1)
                                                            write_log(f"  [!] {w_tag}Titlecard '{title} S{s_num:02d}E{ep_num:02d}' already matches Plex, but cache fingerprints could not be saved. No upload performed.")
                                                            continue
                                                        await _inc_stats(skipped=1)
                                                        write_log(f"  [-] {w_tag}Skipped Titlecard: '{title} S{s_num:02d}E{ep_num:02d}' -> Selected artwork already matches rendered output; cache fingerprints refreshed (no upload) [Reason: {ep_sync_reason}]")
                                                        continue

                                                tc_success = False
                                                tc_snapshot = None
                                                tc_phase = f"uploading titlecard to {s_type.upper()}"
                                                if s_type == "plex":
                                                    tc_resp = await _post_artwork_with_retry(
                                                        http_client,
                                                        f"{s_url}/library/metadata/{ep_rk}/posters",
                                                        headers={"X-Plex-Token": creds.get("token"), "Content-Type": "image/jpeg"},
                                                        content=tc_comp,
                                                        item_label=f"{w_tag}Titlecard '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name})",
                                                        write_log=write_log,
                                                        dry_run=dry_run
                                                    )
                                                    tc_success = tc_resp is not None and tc_resp.status_code in [200, 201]
                                                    if tc_success:
                                                        tc_phase = "confirming Plex titlecard selection"
                                                        tc_snapshot = await _confirm_plex_titlecard(http_client, s_url, ep_rk, creds.get("token"), tc_comp)
                                                elif s_type in ["jellyfin", "emby"]:
                                                    b64_tc = base64.b64encode(tc_comp)
                                                    tc_resp = await _post_artwork_with_retry(
                                                        http_client,
                                                        f"{s_url}/Items/{ep_rk}/Images/Primary",
                                                        headers=emby_image_headers,
                                                        content=b64_tc,
                                                        item_label=f"{w_tag}Titlecard '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name})",
                                                        write_log=write_log,
                                                        dry_run=dry_run
                                                    )
                                                    tc_success = tc_resp is not None and tc_resp.status_code in [200, 201, 204]
                                                elif s_type == "silo":
                                                    tc_success = await _upload_silo_artwork(
                                                        http_client,
                                                        {**creds, "url": s_url},
                                                        ep_rk,
                                                        tc_comp,
                                                        "still",
                                                        "episode",
                                                        write_log,
                                                        dry_run=dry_run,
                                                    )

                                                if _cancel_requested:
                                                    return
                                                if tc_success:
                                                    cache.record_push(
                                                        server_type=s_type,
                                                        server_url=s_url,
                                                        item_id=str(ep_rk),
                                                        asset_type="titlecard",
                                                        clean_asset_path=str(clean_tc),
                                                        clean_asset_mtime=tc_mtime,
                                                        clean_asset_size=tc_size,
                                                        clean_asset_hash=tc_clean_hash,
                                                        overlay_recipe_hash=ep_recipe_hash,
                                                        item_title=f"{title} S{s_num:02d}E{ep_num:02d} - {ep_title}",
                                                        library_name=lib_name,
                                                        media_type="episode",
                                                        status="synced",
                                                        server_updated_at=ep_data.get("server_updated_at"),
                                                        attr_snapshot=titlecard_attr_snapshot(ep_data, tc_snapshot),
                                                        detected_languages=",".join(sorted(ep_data.get("audio_languages", []))) if ep_data.get("audio_languages") else None,
                                                        runtime_mins=ep_data.get("runtime_mins"),
                                                        edition=None,
                                                        show_status=item.get("status"),
                                                        metadata_hash=ep_meta_hash,
                                                        detected_audio_codec=ep_data.get("audio_codec"),
                                                        detected_video_format=ep_data.get("video_format"),
                                                        detected_resolution=ep_data.get("resolution"),
                                                        cache_map=cache_map,
                                                        resolved_layers=ep_layers,
                                                        media_file_path=ep_data["media_file_path"],
                                                        detected_video_source=ep_data["video_source"]
                                                    )
                                                    await _inc_stats(synced=1)
                                                    write_log(f"  [+] {w_tag}Overlaid & Synced Titlecard: '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name}) -> {s_type.upper()} [Reason: {ep_sync_reason}]")
                                                elif dry_run:
                                                    if tc_comp is not None:
                                                        record_dry_run_preview(
                                                            base_dir,
                                                            tc_comp,
                                                            title=f"{title} S{s_num:02d}E{ep_num:02d} - {ep_title}",
                                                            library_name=lib_name,
                                                            server_type=s_type,
                                                            item_id=str(ep_rk),
                                                            asset_type="titlecard",
                                                            media_type="episode",
                                                            layers_count=len(ep_layers or []),
                                                            sync_reason=ep_sync_reason,
                                                        )
                                                    await _inc_stats(skipped=1)
                                                else:
                                                    await _inc_stats(failed=1)
                                                    http_detail = format_http_failure(tc_resp)
                                                    write_log(f"  [-] {w_tag}Failed uploading Titlecard '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name}) to {s_type.upper()}: {http_detail}")
                                                    logger.error(f"[OverlaySync] {w_tag}Failed uploading Titlecard '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name}) to {s_type.upper()}: {http_detail}")
                                            except OverlayAssetMissingError as ame:
                                                await _inc_stats(failed=1)
                                                write_log(f"  [!] {w_tag}Aborted overlay for '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name}) [Titlecard]: {ame.message}. Server artwork left untouched.")
                                                logger.warning(f"[OverlaySync] {w_tag}Aborted overlay for '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name}) [Titlecard]: {ame.message}")
                                            except Exception as ep_err:
                                                await _inc_stats(failed=1)
                                                err_details = format_sync_error(ep_err, phase=tc_phase)
                                                write_log(f"  [-] {w_tag}Error compositing/uploading titlecard '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name}): {err_details}")
                                                logger.error(f"[OverlaySync] {w_tag}Error compositing/uploading titlecard '{title} S{s_num:02d}E{ep_num:02d}' ({lib_name}) during {tc_phase}: {err_details}", exc_info=True)
                                    except Exception as ep_discovery_err:
                                        err_details = format_sync_error(ep_discovery_err, phase="querying season episodes")
                                        logger.error(f"[OverlaySync] {w_tag}Episode discovery error for '{title} S{s_num:02d}' ({lib_name}): {err_details}", exc_info=True)
                                        write_log(f"  [-] {w_tag}Error querying episodes for '{title} S{s_num:02d}' ({lib_name}): {err_details}")
                        except Exception as season_err:
                            err_details = format_sync_error(season_err, phase="evaluating seasons and titlecards")
                            logger.error(f"[OverlaySync] {w_tag}Season/Titlecard scan error for '{title}' ({lib_name}): {err_details}", exc_info=True)
                            write_log(f"  [-] {w_tag}Error evaluating seasons/titlecards for '{title}' ({lib_name}): {err_details}")

                worker_pool = asyncio.Queue()
                for wid in range(1, concurrency + 1):
                    worker_pool.put_nowait(wid)

                async def _worker(it):
                    if _cancel_requested:
                        return
                    wid = await worker_pool.get()
                    try:
                        if _cancel_requested:
                            return
                        await _process_sync_item(it, worker_id=wid)
                    except Exception as it_err:
                        err_details = format_sync_error(it_err)
                        logger.error(f"[OverlaySync] [Worker {wid}] Unhandled error processing '{it.get('title')}': {err_details}", exc_info=True)
                        write_log(f"  [-] [Worker {wid}] Unhandled error processing '{it.get('title')}': {err_details}")
                        await _inc_stats(failed=1)
                    finally:
                        worker_pool.put_nowait(wid)

                await asyncio.gather(*[_worker(it) for it in media_items], return_exceptions=True)

                total_synced += server_stats["synced"]
                total_skipped += server_stats["skipped"]
                total_failed += server_stats["failed"]

                if _cancel_requested:
                    write_log("Dynamic overlay sync was stopped by user. Halting.")
                    break

            if not _cancel_requested and language_upgrade_collector.enabled:
                try:
                    lu_stats = await language_upgrade_collector.finalize(http_client)
                    if any(lu_stats.values()):
                        write_log(
                            f"[LangUpgrade] Summary: {lu_stats['detected']} upgraded | "
                            f"{lu_stats['notified']} notified | {lu_stats['labeled']} labeled | "
                            f"{lu_stats['date_bumped']} date-bumped | {lu_stats['expired_removed']} expired label(s) removed"
                        )
                except Exception as lu_err:
                    logger.warning("[OverlaySync] Language upgrade actions failed: %s", lu_err)

        try:
            cache.prune_recipe_snapshots()
        except Exception as cleanup_error:
            logger.warning("[OverlaySync] Could not prune unused recipe diagnostics: %s", cleanup_error)

        runtime_seconds = max(0, time.monotonic() - sync_started_at)
        runtime_hours, runtime_remainder = divmod(int(runtime_seconds), 3600)
        runtime_minutes, runtime_secs = divmod(runtime_remainder, 60)
        runtime_text = f"{runtime_hours}h {runtime_minutes}m {runtime_secs}s"
        if _cancel_requested:
            write_log("=" * 70)
            write_log("DYNAMIC OVERLAYS SYNC STOPPED BY USER")
            write_log(f"Summary: {total_synced} Synced | {total_skipped} Skipped (Unmodified) | {total_failed} Failed | Runtime: {runtime_text}")
            write_log("=" * 70)
            res = {
                "success": True,
                "stopped": True,
                "total_synced": total_synced,
                "total_skipped": total_skipped,
                "total_failed": total_failed,
                "runtime_seconds": runtime_seconds,
                "message": "Dynamic overlay sync was stopped by user.",
                "log_file": "DynamicOverlaysSync.log"
            }
            _last_sync_result = res
            return res

        if scope == "changed":
            try:
                # The saved report predates this sync; re-detect so resolved items drop out of "View Changes"
                refreshed = await detect_media_changes(
                    target_server=target_server, library=library, base_dir=base_dir, config_path=config_path
                )
                write_log(f"Change report refreshed: {refreshed.get('changed_count', 0)} item(s) still pending.")
                from dynamic_overlays_service import save_dynamic_overlays_settings
                save_dynamic_overlays_settings({"last_change_detection_summary": refreshed.get("summary")})
            except Exception as refresh_err:
                logger.warning("[OverlaySync] Could not refresh change detection report: %s", refresh_err)

        write_log("=" * 70)
        write_log(f"DYNAMIC OVERLAYS SYNC COMPLETE")
        provider_summary = provider_run_state.snapshot()
        write_log(f"OMDb run summary: {json.dumps({key: value for key, value in provider_summary.items() if key != 'mdblist'}, sort_keys=True)}")
        write_log(f"MDBList run summary: {json.dumps(provider_summary['mdblist'], sort_keys=True)}")
        write_log(f"Summary: {total_synced} Synced | {total_skipped} Skipped (Unmodified) | {total_failed} Failed | Runtime: {runtime_text}")
        write_log("=" * 70)

        res = {
            "success": True,
            "total_synced": total_synced,
            "total_skipped": total_skipped,
            "total_failed": total_failed,
            "runtime_seconds": runtime_seconds,
            "log_file": "DynamicOverlaysSync.log"
        }
        _last_sync_result = res
        return res

    except Exception as e:
        write_log(f"FATAL ERROR in overlay sync task: {e}")
        res = {"success": False, "error": str(e)}
        _last_sync_result = res
        return res
    finally:
        if log_file_handle and not log_file_handle.closed:
            try:
                log_file_handle.close()
            except Exception:
                pass

# ==============================================================================
# FAST BULK CHANGE AUTODETECTION
# ==============================================================================

async def detect_media_changes(
    target_server: str = "all",
    library: str = "all",
    base_dir: Optional[Path] = None,
    config_path: Optional[Path] = None,
    progress_callback: Optional[Callable[[str], None]] = None,
    preloaded_items: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    should_cancel: Optional[Callable[[], bool]] = None,
) -> Dict[str, Any]:
    """
    High-speed bulk change autodetection for media items across Plex, Jellyfin, and Emby.
    Fast-scans in bulk:
    - Audio language updates (e.g. ['en'] -> ['de', 'en'])
    - Edition / Cut upgrades (e.g. Theatrical -> Director's Cut)
    - Runtime / Duration modifications (e.g. 105m -> 135m)
    - TV Show status transitions (e.g. returning -> ended / canceled / airing)
    - Clean artwork file modifications on disk
    - Uncached / newly added media items
    Returns summary counters and list of items with changes.
    """
    if not base_dir:
        base_dir = Path(".")
    if not config_path:
        config_path = base_dir / "config.json"

    server_info = get_server_credentials(config_path)
    real_asset_path = server_info.get("asset_path") or resolve_configured_asset_path(base_dir / "assets")
    cache = await asyncio.to_thread(OverlayCache, base_dir / "database" / "overlay_cache.db")

    summary = {
        "languages": 0,
        "editions": 0,
        "runtimes": 0,
        "status": 0,
        "new": 0,
        "asset_modified": 0
    }

    try:
        from dynamic_overlays_service import is_dynamic_overlays_enabled
        if not is_dynamic_overlays_enabled():
            return {
                "success": False,
                "error": "Dynamic Overlays is disabled in Master Switch.",
                "total_scanned": 0,
                "changed_count": 0,
                "changes": [],
                "summary": summary
            }
    except Exception:
        pass

    additional_servers = set()
    try:
        from dynamic_overlays_service import get_dynamic_overlays_settings
        additional_servers = {
            str(s).strip().lower()
            for s in (get_dynamic_overlays_settings().get("additional_servers") or [])
            if str(s).strip().lower() in ("plex", "jellyfin", "emby", "silo")
        }
    except Exception:
        pass

    creds_map = {}
    for s_name in ["plex", "jellyfin", "emby", "silo"]:
        s_data = server_info.get(s_name)
        has_auth = bool(s_data and (s_data.get("token") if s_name == "plex" else s_data.get("api_key")))
        if s_data and s_data.get("url") and has_auth and (s_data.get("enabled") or s_name in additional_servers):
            creds_map[s_name] = {
                "url": s_data.get("url"),
                "token": s_data.get("token"),
                "api_key": s_data.get("api_key"),
                "profile_id": s_data.get("profile_id"),
                "excluded": s_data.get("excluded_libs", [])
            }

    # Load dynamic overlay rules from config.yml
    library_rules_map = {}
    overlays_dir = base_dir / "Overlayfiles" / "dynamic_overlays"
    if not overlays_dir.exists():
        legacy = base_dir / "Overlayfiles" / "kometa"
        if legacy.exists():
            overlays_dir = legacy
    config_yml = overlays_dir / "configs" / "config.yml"
    if config_yml.exists():
        try:
            import yaml
            with open(config_yml, "r", encoding="utf-8") as yf:
                raw_cfg = yaml.safe_load(yf) or {}
                raw_libs = raw_cfg.get("libraries", {})
                for l_name, l_data in raw_libs.items():
                    if isinstance(l_data, dict):
                        rules = l_data.get("overlay_files") or l_data.get("overlays") or []
                        if rules:
                            library_rules_map[l_name.lower()] = rules
        except Exception as ye:
            logger.debug(f"[DetectChanges] Error loading config.yml: {ye}")

    if not library_rules_map:
        return {
            "success": True,
            "timestamp": datetime.now().isoformat(),
            "target_server": target_server,
            "library": library,
            "total_scanned": 0,
            "changed_count": 0,
            "unchanged_count": 0,
            "changes": [],
            "summary": summary
        }

    total_scanned = 0
    changed_items = []
    dir_cache: Dict[str, Any] = {}

    servers_to_scan = []
    if target_server == "all":
        servers_to_scan = [s for s in ["plex", "jellyfin", "emby", "silo"] if s in creds_map]
    elif target_server.lower() in creds_map:
        servers_to_scan = [target_server.lower()]

    async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=15.0), verify=False) as http_client:
        for s_type in servers_to_scan:
            creds = creds_map[s_type]
            s_url = creds["url"]
            excluded = [str(x).lower() for x in creds.get("excluded", [])]
            cache_map = cache.load_cache_map(s_type)

            if s_type == "silo":
                excluded_cf = {str(x).casefold() for x in excluded}
                if preloaded_items is not None and "silo" in preloaded_items:
                    silo_items = list(preloaded_items["silo"])
                    if progress_callback:
                        progress_callback(f"  [*] SILO: Reusing {len(silo_items)} already-loaded item(s) for change detection.")
                else:
                    silo = SiloClient(http_client, s_url, creds["api_key"], creds.get("profile_id"))
                    silo_items = []
                    for folder in await silo.libraries():
                        if should_cancel and should_cancel():
                            if progress_callback:
                                progress_callback("  [!] SILO: Change detection cancelled by user.")
                            break
                        name = folder["name"]
                        if name.casefold() in excluded_cf or (library != "all" and name.casefold() != library.casefold()):
                            continue
                        if not resolve_library_rules(name, folder["type"], library_rules_map)[1]:
                            continue
                        if progress_callback:
                            progress_callback(f"  [*] SILO: Checking library '{name}' ({folder['type']}) for changes...")
                        silo_items.extend(await silo.library_items(
                            folder,
                            require_stream_details=(folder["type"] == "movie"),
                            progress_callback=progress_callback,
                        ))

                silo_total = len(silo_items)
                for idx, item in enumerate(silo_items, 1):
                    if should_cancel and should_cancel():
                        if progress_callback:
                            progress_callback("  [!] SILO: Change detection cancelled by user.")
                        break
                    if progress_callback and (idx == 1 or idx % 250 == 0 or idx == silo_total):
                        progress_callback(f"  [*] SILO: Evaluated {idx}/{silo_total} item(s) against cache...")
                    name = item.get("library_name") or ""
                    if name.casefold() in excluded_cf or (library != "all" and name.casefold() != library.casefold()):
                        continue
                    if not resolve_library_rules(name, item.get("media_type") or "", library_rules_map)[1]:
                        continue
                    clean_asset = find_clean_asset(real_asset_path, name, item["root_folder"], item["title"], "poster", year=item.get("year"), dir_cache=dir_cache)
                    if not clean_asset:
                        continue
                    total_scanned += 1
                    cached = cache_map.get(("silo", item["id"], "poster"))
                    differences = []
                    if not cached or cached.get("status") not in ("synced", "skipped"):
                        differences.append("new")
                    else:
                        if abs(clean_asset.stat().st_mtime - float(cached.get("clean_asset_mtime") or 0)) > 1:
                            differences.append("asset_modified")
                        # Movies already carry per-version stream metadata from require_stream_details=True.
                        # Shows are NOT expanded per-episode during bulk change detection to avoid
                        # thousands of sequential /versions requests under SILO rate-limit pacing.
                        if item.get("media_type") == "movie":
                            if sorted(item.get("audio_languages") or []) != sorted(filter(None, (cached.get("detected_languages") or "").split(","))):
                                differences.append("languages")
                            if item.get("resolution") != cached.get("detected_resolution") or item.get("audio_codec") != cached.get("detected_audio_codec"):
                                differences.append("metadata")
                            snapshot = json.loads(cached.get("attr_snapshot") or "{}")
                            if any(bool(item.get(key)) != bool(snapshot.get(key)) for key in ("has_hdr", "has_dolby_vision")) and "metadata" not in differences:
                                differences.append("metadata")
                        for category, current_key, cached_key in (("editions", "edition", "edition"), ("runtimes", "runtime_mins", "runtime_mins"), ("status", "status", "show_status")):
                            if item.get(current_key) != cached.get(cached_key):
                                differences.append(category)
                    if differences:
                        for category in differences:
                            summary[category] = summary.get(category, 0) + 1
                        changed_items.append({"id": item["id"], "title": item["title"], "library": name, "server_type": "silo",
                            "media_type": item["media_type"], "change_types": differences, "details": ", ".join(differences),
                            "cached": None, "current": {"edition": item.get("edition"), "runtime_mins": item.get("runtime_mins"), "status": item.get("status")}})
            elif s_type == "plex":
                token = creds.get("token")
                try:
                    sec_resp = await http_client.get(
                        f"{s_url}/library/sections",
                        headers={"X-Plex-Token": token, "Accept": "application/xml"}
                    )
                    if sec_resp.status_code == 200:
                        sec_root = fromstring(sec_resp.content)
                        for d in sec_root.findall(".//Directory"):
                            sec_title = d.get("title", "")
                            sec_type = d.get("type", "")
                            sec_key = d.get("key", "")
                            if sec_type not in ["movie", "show"]:
                                continue
                            if library != "all" and sec_title.lower() != library.lower():
                                continue
                            if library == "all" and sec_title.lower() in excluded:
                                continue
                            matched_k, matched_rules = resolve_library_rules(sec_title, sec_type, library_rules_map)
                            if matched_k == "none" or not matched_rules:
                                continue

                            items_resp = await http_client.get(
                                f"{s_url}/library/sections/{sec_key}/all",
                                headers={"X-Plex-Token": token, "Accept": "application/xml"}
                            )
                            if items_resp.status_code == 200:
                                i_root = fromstring(items_resp.content)
                                tag = ".//Directory" if sec_type == "show" else ".//Video"
                                for it in i_root.findall(tag):
                                    if total_scanned % 5 == 0:
                                        await asyncio.sleep(0)
                                    rk = it.get("ratingKey")
                                    t = it.get("title", "")
                                    part = it.find(".//Part")
                                    part_file = part.get("file") if part is not None else None
                                    rf = Path(part_file).parent.name if part_file else t
                                    dur = int(it.get("duration") or 0)
                                    rt_mins = dur // 60000 if dur > 0 else None
                                    ed_val = it.get("editionTitle") or it.get("edition") or extract_edition(part_file, rf, t)
                                    s_up_at = it.get("updatedAt") or it.get("addedAt")
                                    added_at_raw = it.get("addedAt")
                                    status_val = it.get("status")

                                    clean_asset = find_clean_asset(
                                        assets_dir=real_asset_path,
                                        library_name=sec_title,
                                        root_folder=rf,
                                        title=t,
                                        asset_type="poster",
                                        year=it.get("year"),
                                        dir_cache=dir_cache
                                    )
                                    if not clean_asset:
                                        continue

                                    total_scanned += 1
                                    cached = cache_map.get((s_type.lower(), str(rk), "poster"))
                                    item_changes = []
                                    detail_notes = []

                                    if not cached or cached.get("status") not in ("synced", "skipped"):
                                        summary["new"] += 1
                                        changed_items.append({
                                            "id": str(rk),
                                            "title": t,
                                            "library": sec_title,
                                            "server_type": s_type,
                                            "media_type": sec_type,
                                            "change_types": ["new"],
                                            "details": "New item (overlay not yet cached)",
                                            "cached": None,
                                            "current": {
                                                "edition": ed_val,
                                                "runtime_mins": rt_mins,
                                                "server_updated_at": s_up_at,
                                                "status": status_val
                                            }
                                        })
                                        continue

                                    # Check base artwork modification on disk
                                    try:
                                        disk_mtime = clean_asset.stat().st_mtime
                                        cached_mtime = float(cached.get("clean_asset_mtime") or 0.0)
                                        if abs(disk_mtime - cached_mtime) > 1.0:
                                            item_changes.append("asset_modified")
                                            detail_notes.append("Clean base artwork modified on disk")
                                            summary["asset_modified"] += 1
                                    except Exception:
                                        pass

                                    # Check server updated timestamp
                                    cached_up = cached.get("server_updated_at")
                                    if s_up_at and cached_up and str(s_up_at) != str(cached_up):
                                        # Query metadata XML to detect exact changes (languages, cut, runtime)
                                        try:
                                            m_resp = await http_client.get(
                                                f"{s_url}/library/metadata/{rk}",
                                                headers={"X-Plex-Token": token, "Accept": "application/xml"}
                                            )
                                            if m_resp.status_code == 200:
                                                m_root = fromstring(m_resp.content)
                                                cur_langs = []
                                                for s in m_root.findall(".//Stream"):
                                                    if s.get("streamType") == "2":
                                                        lc = s.get("languageCode") or s.get("language")
                                                        if lc:
                                                            nl = LANGUAGE_MAP.get(lc.lower(), lc.lower())
                                                            if nl not in cur_langs:
                                                                cur_langs.append(nl)
                                                cur_res = None
                                                cur_audio_codec = None
                                                for v_node in m_root.findall(".//Video"):
                                                    if v_node.get("editionTitle"):
                                                        ed_val = v_node.get("editionTitle")
                                                    dur_node = int(v_node.get("duration") or 0)
                                                    if dur_node > 0:
                                                        rt_mins = dur_node // 60000
                                                    if not status_val and v_node.get("status"):
                                                        status_val = v_node.get("status")
                                                    for med_node in v_node.findall("Media"):
                                                        cand_res = _plex_media_resolution(med_node)
                                                        if cand_res and _resolution_rank(cand_res) > _resolution_rank(cur_res):
                                                            cur_res = cand_res
                                                        if not cur_audio_codec and med_node.get("audioCodec"):
                                                            cur_audio_codec = str(med_node.get("audioCodec")).strip().lower()

                                                if sec_type == "movie":
                                                    cached_langs = sorted([l.strip().lower() for l in (cached.get("detected_languages") or "").split(",") if l.strip()])
                                                    cur_langs = sorted(cur_langs)
                                                    if cur_langs != cached_langs:
                                                        item_changes.append("languages")
                                                        detail_notes.append(f"Audio languages: {cached_langs or '[]'} -> {cur_langs or '[]'}")
                                                        summary["languages"] += 1

                                                    cached_rt = cached.get("runtime_mins")
                                                    if rt_mins and cached_rt and abs(rt_mins - cached_rt) > 1:
                                                        item_changes.append("runtime")
                                                        detail_notes.append(f"Runtime: {cached_rt}m -> {rt_mins}m")
                                                        summary["runtimes"] += 1

                                                    cached_ed = cached.get("edition")
                                                    if ed_val and str(ed_val).strip().lower() != str(cached_ed or "").strip().lower():
                                                        item_changes.append("edition")
                                                        detail_notes.append(f"Edition: '{cached_ed or 'Standard'}' -> '{ed_val}'")
                                                        summary["editions"] += 1

                                                    cached_res = str(cached.get("detected_resolution") or "").strip()
                                                    if cur_res and cached_res and cur_res.lower() != cached_res.lower():
                                                        if "metadata" not in item_changes:
                                                            item_changes.append("metadata")
                                                        detail_notes.append(f"Resolution: '{cached_res}' -> '{cur_res}'")

                                                    cached_ac = str(cached.get("detected_audio_codec") or "").strip().lower()
                                                    if cur_audio_codec and cached_ac and cur_audio_codec != cached_ac:
                                                        if "metadata" not in item_changes:
                                                            item_changes.append("metadata")
                                                        detail_notes.append(f"Audio codec: '{cached_ac}' -> '{cur_audio_codec}'")

                                                elif sec_type == "show":
                                                    # Show-level Plex XML omits episode streams; aggregate episodes when updatedAt changed
                                                    has_cached_streams = bool(
                                                        cached.get("detected_languages")
                                                        or cached.get("detected_resolution")
                                                        or cached.get("detected_audio_codec")
                                                    )
                                                    if has_cached_streams:
                                                        show_streams = await fetch_show_episode_stream_data(
                                                            http_client, s_type, s_url, str(rk), creds, cache_map,
                                                            language_order=_configured_language_order(library_rules_map.get(str(sec_title or "").lower()) or [])
                                                        )
                                                        if show_streams:
                                                            agg = show_streams.get("aggregate") or {}
                                                            agg_langs = sorted([str(l).strip().lower() for l in (agg.get("audio_languages") or []) if str(l).strip()])
                                                            cached_langs = sorted([l.strip().lower() for l in (cached.get("detected_languages") or "").split(",") if l.strip()])
                                                            if agg_langs and cached_langs and agg_langs != cached_langs:
                                                                item_changes.append("languages")
                                                                detail_notes.append(f"Audio languages: {cached_langs} -> {agg_langs}")
                                                                summary["languages"] += 1

                                                            agg_res = str(agg.get("resolution") or "").strip()
                                                            cached_res = str(cached.get("detected_resolution") or "").strip()
                                                            if agg_res and cached_res and agg_res.lower() != cached_res.lower():
                                                                if "metadata" not in item_changes:
                                                                    item_changes.append("metadata")
                                                                detail_notes.append(f"Resolution: '{cached_res}' -> '{agg_res}'")

                                                            agg_ac = str(agg.get("audio_codec") or "").strip().lower()
                                                            cached_ac = str(cached.get("detected_audio_codec") or "").strip().lower()
                                                            if agg_ac and cached_ac and agg_ac != cached_ac:
                                                                if "metadata" not in item_changes:
                                                                    item_changes.append("metadata")
                                                                detail_notes.append(f"Audio codec: '{cached_ac}' -> '{agg_ac}'")

                                                cached_st = cached.get("show_status")
                                                if status_val and cached_st and status_val.strip().lower() != cached_st.strip().lower():
                                                    item_changes.append("status")
                                                    detail_notes.append(f"Status: '{cached_st}' -> '{status_val}'")
                                                    summary["status"] += 1
                                        except Exception as m_e:
                                            logger.debug(f"[DetectChanges] Plex item {rk} detail query error: {m_e}")

                                    # Check TV show status cached in ratings_cache
                                    if sec_type == "show" and "status" not in item_changes:
                                        try:
                                            st_cached = ratings_cache.get_show_status(s_type, str(rk))
                                            cached_st = str(cached.get("show_status") or "").strip().lower()
                                            if st_cached and st_cached.get("status"):
                                                cur_status = st_cached["status"].strip().lower()
                                                if cached_st and cur_status and cur_status != cached_st:
                                                    item_changes.append("status")
                                                    detail_notes.append(f"Show status changed: '{cached_st}' -> '{cur_status}'")
                                                    summary["status"] += 1
                                            elif st_cached is None and cached_st and cached_st not in ("ended", "canceled", "cancelled", "concluded", "finished"):
                                                item_changes.append("status")
                                                detail_notes.append(f"Show status cache expired ('{cached_st}'); refreshing from TMDB")
                                                summary["status"] += 1
                                        except Exception:
                                            pass

                                    if item_changes:
                                        changed_items.append({
                                            "id": str(rk),
                                            "title": t,
                                            "library": sec_title,
                                            "server_type": s_type,
                                            "media_type": sec_type,
                                            "change_types": item_changes,
                                            "details": "; ".join(detail_notes) if detail_notes else "Media attributes updated",
                                            "cached": {
                                                "edition": cached.get("edition"),
                                                "runtime_mins": cached.get("runtime_mins"),
                                                "detected_languages": cached.get("detected_languages"),
                                                "show_status": cached.get("show_status"),
                                                "server_updated_at": cached.get("server_updated_at")
                                            },
                                            "current": {
                                                "edition": ed_val,
                                                "runtime_mins": rt_mins,
                                                "status": status_val,
                                                "server_updated_at": s_up_at
                                            }
                                        })
                except Exception as pe:
                    logger.warning(f"[DetectChanges] Plex detection error: {format_sync_error(pe, phase='detecting plex changes')}")

            elif s_type in ["jellyfin", "emby"]:
                api_key = creds.get("api_key")
                headers = {
                    "X-Emby-Token": api_key,
                    "Authorization": f'MediaBrowser Token="{api_key}"',
                    "Accept": "application/json"
                }
                try:
                    vf_resp = await http_client.get(f"{s_url}/Library/VirtualFolders", headers=headers)
                    if vf_resp.status_code == 200:
                        vfolders = vf_resp.json()
                        for lib_obj in vfolders:
                            lib_name = lib_obj.get("Name", "")
                            lib_id = lib_obj.get("ItemId") or lib_obj.get("Id", "")
                            if library != "all" and lib_name.lower() != library.lower():
                                continue
                            if library == "all" and any(lib_name.lower() == str(ex).lower() for ex in excluded):
                                continue
                            matched_k, matched_rules = resolve_library_rules(lib_name, "movie", library_rules_map)
                            if matched_k == "none" or not matched_rules:
                                continue

                            items_params = {
                                "ParentId": lib_id,
                                "Recursive": "true",
                                "IncludeItemTypes": "Movie,Series",
                                "CollapseBoxSetItems": "false",
                                "Fields": _JELLYFIN_OVERLAY_ITEM_FIELDS,
                            }
                            try:
                                lib_items, _, fetch_err = await _fetch_jellyfin_library_items(
                                    http_client, s_url, headers, items_params
                                )
                                if fetch_err:
                                    logger.warning(
                                        f"[DetectChanges] Failed to fetch {s_type} items for library '{lib_name}': {fetch_err}"
                                    )
                                    continue
                                for item_obj in lib_items:
                                    it_id = item_obj.get("Id")
                                    it_name = item_obj.get("Name", "")
                                    it_type = "movie" if item_obj.get("Type") == "Movie" else "show"
                                    it_path = item_obj.get("Path", "")
                                    it_p = Path(it_path) if it_path else None
                                    if it_p:
                                        rf = it_p.name if (it_type == "show" or not it_p.suffix) else it_p.parent.name
                                    else:
                                        rf = it_name
                                    streams = item_obj.get("MediaStreams", [])
                                    if not streams and item_obj.get("MediaSources"):
                                        for ms in item_obj.get("MediaSources", []):
                                            streams.extend(ms.get("MediaStreams", []))

                                    cur_langs = []
                                    vid_w = item_obj.get("Width") or 0
                                    vid_h = item_obj.get("Height") or 0
                                    for s in streams:
                                        stype = s.get("Type")
                                        if stype == "Audio":
                                            lc = s.get("Language") or s.get("DisplayLanguage")
                                            if lc:
                                                norm_l = LANGUAGE_MAP.get(lc.lower(), lc.lower())
                                                if norm_l not in cur_langs:
                                                    cur_langs.append(norm_l)
                                        elif stype == "Video":
                                            sw = s.get("Width") or 0
                                            sh = s.get("Height") or 0
                                            if sw > vid_w:
                                                vid_w = sw
                                            if sh > vid_h:
                                                vid_h = sh

                                    cur_langs = sorted(cur_langs)
                                    res_val = "1080p"
                                    if any(k in (lib_name or "").lower() for k in ["4k", "uhd", "2160"]):
                                        res_val = "4K"
                                    elif vid_w >= 3800 or vid_h >= 2000:
                                        res_val = "4K"
                                    elif any(k in (it_path or "").lower() or k in (rf or "").lower() for k in ["4k", "uhd", "2160"]):
                                        res_val = "4K"
                                    elif vid_w >= 1900 or vid_h >= 1000:
                                        res_val = "1080p"
                                    elif vid_w >= 1200 or vid_h >= 700:
                                        res_val = "720p"
                                    elif vid_w > 0:
                                        res_val = f"{vid_h}p" if vid_h else f"{vid_w}p"
                                    else:
                                        res_val = "1080p"

                                    ed_val = item_obj.get("Edition") or item_obj.get("Version") or extract_edition(it_path, it_name)
                                    s_up_at = item_obj.get("DateModified") or item_obj.get("DateCreated")
                                    added_at_raw = item_obj.get("DateCreated")
                                    rt_mins = (item_obj.get("RunTimeTicks", 0) // 600000000) or None
                                    status_val = item_obj.get("Status")

                                    if total_scanned % 5 == 0:
                                        await asyncio.sleep(0)

                                    p_ids = item_obj.get("ProviderIds") or {}
                                    clean_asset = find_clean_asset(
                                        assets_dir=real_asset_path,
                                        library_name=lib_name,
                                        root_folder=rf,
                                        title=it_name,
                                        asset_type="poster",
                                        year=item_obj.get("ProductionYear"),
                                        imdb_id=p_ids.get("Imdb"),
                                        tmdb_id=p_ids.get("Tmdb"),
                                        tvdb_id=p_ids.get("Tvdb"),
                                        dir_cache=dir_cache
                                    )
                                    if not clean_asset:
                                        continue

                                    total_scanned += 1
                                    cached = cache_map.get((s_type.lower(), str(it_id), "poster"))
                                    item_changes = []
                                    detail_notes = []

                                    if not cached or cached.get("status") not in ("synced", "skipped"):
                                        summary["new"] += 1
                                        changed_items.append({
                                            "id": str(it_id),
                                            "title": it_name,
                                            "library": lib_name,
                                            "server_type": s_type,
                                            "media_type": it_type,
                                            "change_types": ["new"],
                                            "details": "New item (overlay not yet cached)",
                                            "cached": None,
                                            "current": {
                                                "edition": ed_val,
                                                "runtime_mins": rt_mins,
                                                "detected_languages": cur_langs,
                                                "status": status_val,
                                                "resolution": res_val,
                                                "server_updated_at": s_up_at
                                            }
                                        })
                                        continue

                                    try:
                                        disk_mtime = clean_asset.stat().st_mtime
                                        cached_mtime = float(cached.get("clean_asset_mtime") or 0.0)
                                        if abs(disk_mtime - cached_mtime) > 1.0:
                                            item_changes.append("asset_modified")
                                            detail_notes.append("Clean base artwork modified on disk")
                                            summary["asset_modified"] += 1
                                    except Exception:
                                        pass

                                    if str(it_type or "").lower() == "movie":
                                        cached_langs = sorted([l.strip().lower() for l in (cached.get("detected_languages") or "").split(",") if l.strip()])
                                        if cur_langs != cached_langs:
                                            item_changes.append("languages")
                                            detail_notes.append(f"Audio languages: {cached_langs or '[]'} -> {cur_langs or '[]'}")
                                            summary["languages"] += 1

                                        cached_rt = cached.get("runtime_mins")
                                        if rt_mins and cached_rt and abs(rt_mins - cached_rt) > 1:
                                            item_changes.append("runtime")
                                            detail_notes.append(f"Runtime: {cached_rt}m -> {rt_mins}m")
                                            summary["runtimes"] += 1

                                        cached_ed = cached.get("edition")
                                        if ed_val and str(ed_val).strip().lower() != str(cached_ed or "").strip().lower():
                                            item_changes.append("edition")
                                            detail_notes.append(f"Edition: '{cached_ed or 'Standard'}' -> '{ed_val}'")
                                            summary["editions"] += 1

                                    elif str(it_type or "").lower() == "show":
                                        cached_up = cached.get("server_updated_at")
                                        has_cached_streams = bool(
                                            cached.get("detected_languages")
                                            or cached.get("detected_resolution")
                                            or cached.get("detected_audio_codec")
                                        )
                                        if has_cached_streams and s_up_at and cached_up and str(s_up_at) != str(cached_up):
                                            try:
                                                show_streams = await fetch_show_episode_stream_data(
                                                    http_client, s_type, s_url, str(it_id), creds, cache_map,
                                                    language_order=_configured_language_order(library_rules_map.get(str(lib_name or "").lower()) or [])
                                                )
                                                if show_streams:
                                                    agg = show_streams.get("aggregate") or {}
                                                    agg_langs = sorted([str(l).strip().lower() for l in (agg.get("audio_languages") or []) if str(l).strip()])
                                                    cached_langs = sorted([l.strip().lower() for l in (cached.get("detected_languages") or "").split(",") if l.strip()])
                                                    if agg_langs and cached_langs and agg_langs != cached_langs:
                                                        item_changes.append("languages")
                                                        detail_notes.append(f"Audio languages: {cached_langs} -> {agg_langs}")
                                                        summary["languages"] += 1

                                                    agg_res = str(agg.get("resolution") or "").strip()
                                                    cached_res = str(cached.get("detected_resolution") or "").strip()
                                                    if agg_res and cached_res and agg_res.lower() != cached_res.lower():
                                                        if "metadata" not in item_changes:
                                                            item_changes.append("metadata")
                                                        detail_notes.append(f"Resolution: '{cached_res}' -> '{agg_res}'")

                                                    agg_ac = str(agg.get("audio_codec") or "").strip().lower()
                                                    cached_ac = str(cached.get("detected_audio_codec") or "").strip().lower()
                                                    if agg_ac and cached_ac and agg_ac != cached_ac:
                                                        if "metadata" not in item_changes:
                                                            item_changes.append("metadata")
                                                        detail_notes.append(f"Audio codec: '{cached_ac}' -> '{agg_ac}'")
                                            except Exception as show_stream_err:
                                                logger.debug(f"[DetectChanges] {s_type} show {it_id} episode stream check error: {show_stream_err}")

                                    cached_st = cached.get("show_status")
                                    if status_val and cached_st and str(status_val).strip().lower() != str(cached_st).strip().lower():
                                        item_changes.append("status")
                                        detail_notes.append(f"Status: '{cached_st}' -> '{status_val}'")
                                        summary["status"] += 1

                                    if str(it_type or "").lower() == "show" and "status" not in item_changes:
                                        try:
                                            st_cached = ratings_cache.get_show_status(s_type, str(it_id))
                                            cached_st_val = str(cached.get("show_status") or "").strip().lower()
                                            if st_cached and st_cached.get("status"):
                                                cur_status = st_cached["status"].strip().lower()
                                                if cached_st_val and cur_status and cur_status != cached_st_val:
                                                    item_changes.append("status")
                                                    detail_notes.append(f"Show status changed: '{cached_st_val}' -> '{cur_status}'")
                                                    summary["status"] += 1
                                            elif st_cached is None and cached_st_val and cached_st_val not in ("ended", "canceled", "cancelled", "concluded", "finished"):
                                                item_changes.append("status")
                                                detail_notes.append(f"Show status cache expired ('{cached_st_val}'); refreshing from TMDB")
                                                summary["status"] += 1
                                        except Exception:
                                            pass

                                    if item_changes:
                                        changed_items.append({
                                            "id": str(it_id),
                                            "title": it_name,
                                            "library": lib_name,
                                            "server_type": s_type,
                                            "media_type": it_type,
                                            "change_types": item_changes,
                                            "details": "; ".join(detail_notes) if detail_notes else "Media attributes updated",
                                            "cached": {
                                                "edition": cached.get("edition"),
                                                "runtime_mins": cached.get("runtime_mins"),
                                                "detected_languages": cached.get("detected_languages"),
                                                "show_status": cached.get("show_status"),
                                                "server_updated_at": cached.get("server_updated_at")
                                            },
                                            "current": {
                                                "edition": ed_val,
                                                "runtime_mins": rt_mins,
                                                "detected_languages": cur_langs,
                                                "status": status_val,
                                                "server_updated_at": s_up_at
                                            }
                                        })
                            except Exception as lib_err:
                                logger.warning(
                                    f"[DetectChanges] {s_type} library '{lib_name}' error: {format_sync_error(lib_err, phase=f'detecting {s_type} changes')}"
                                )
                except Exception as je:
                    logger.warning(f"[DetectChanges] {s_type} detection error: {format_sync_error(je, phase=f'detecting {s_type} changes')}")

    result_report = {
        "success": True,
        "timestamp": datetime.now().isoformat(),
        "target_server": target_server,
        "library": library,
        "total_scanned": total_scanned,
        "changed_count": len(changed_items),
        "unchanged_count": max(0, total_scanned - len(changed_items)),
        "changes": changed_items,
        "summary": summary
    }

    try:
        db_dir = base_dir / "database"
        db_dir.mkdir(parents=True, exist_ok=True)
        report_file = db_dir / "last_change_detection_report.json"
        with open(report_file, "w", encoding="utf-8") as f:
            json.dump(result_report, f, indent=2)
    except Exception as save_err:
        logger.warning(f"[DetectChanges] Could not persist last change detection report: {save_err}")

    return result_report


def get_last_detection_report(base_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Retrieve the most recent saved change detection report from disk."""
    if not base_dir:
        base_dir = Path(".")
    report_file = base_dir / "database" / "last_change_detection_report.json"
    if report_file.exists():
        try:
            with open(report_file, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            logger.warning(f"[DetectChanges] Error reading last report from {report_file}: {e}")
    return {
        "success": True,
        "timestamp": None,
        "target_server": "all",
        "library": "all",
        "total_scanned": 0,
        "changed_count": 0,
        "unchanged_count": 0,
        "changes": [],
        "summary": {
            "languages": 0,
            "editions": 0,
            "runtimes": 0,
            "status": 0,
            "new": 0,
            "asset_modified": 0
        }
    }


# ==============================================================================
# BACKGROUND CHANGE DETECTOR DAEMON
# ==============================================================================

_change_detector_running = False
_change_detector_thread = None
_title_change_check_running = False
_overlay_change_check_running = False
_background_runtime_recorder = None


def set_background_runtime_recorder(recorder):
    """Register callback (task_key, duration_seconds, status, category, started_at, finished_at) for background monitors."""
    global _background_runtime_recorder
    _background_runtime_recorder = recorder


def get_background_monitor_runtime_state() -> Dict[str, bool]:
    """Return live execution flags for background monitor checks."""
    return {
        "asset_title_review": bool(_title_change_check_running),
        "overlay_change_detection": bool(_overlay_change_check_running),
    }


def _record_background_monitor_runtime(task_key: str, duration_seconds: float, status: str, started_iso: str):
    if _background_runtime_recorder is None:
        return
    try:
        _background_runtime_recorder(
            task_key,
            duration_seconds,
            status=status,
            category="monitor",
            started_at=started_iso,
            finished_at=datetime.now().isoformat(),
        )
    except Exception:
        pass

def should_auto_resync_changed_items(settings: Dict[str, Any], changed_count: int) -> bool:
    return bool(
        settings.get("enabled", False)
        and settings.get("change_detection_enabled", True)
        and changed_count > 0
        and settings.get("auto_resync_on_change", True)
    )


def _background_change_detector_loop(
    base_dir: Optional[Path] = None,
    config_path: Optional[Path] = None,
    logs_dir: Optional[Path] = None
):
    """Background daemon loop that periodically autodetects media language, cut, runtime, and status changes."""
    global _title_change_check_running, _overlay_change_check_running
    logger.info("[OverlayChangeDetector] Background media change monitor loop started.")
    if not base_dir:
        base_dir = Path(".")
    if not config_path:
        config_path = base_dir / "config.json"
    if not logs_dir:
        logs_dir = base_dir / "UILogs"

    from dynamic_overlays_service import save_dynamic_overlays_settings

    while _change_detector_running:
        try:
            settings = get_dynamic_overlays_settings()
            overlay_monitoring_active = bool(settings.get("enabled", False) and settings.get("change_detection_enabled", True))
            title_monitoring_active = bool(settings.get("regenerate_assets_on_title_change", False))
            if not overlay_monitoring_active and not title_monitoring_active:
                for _ in range(30):
                    if not _change_detector_running:
                        break
                    time.sleep(1)
                continue

            if title_monitoring_active:
                title_interval_mins = max(5, int(settings.get("title_change_interval_minutes", 60)))
                last_title_str = settings.get("last_title_change_check_at")
                should_run_title = False
                if not last_title_str:
                    save_dynamic_overlays_settings({
                        "last_title_change_check_at": datetime.now().isoformat()
                    })
                else:
                    try:
                        elapsed_title_secs = (datetime.now() - datetime.fromisoformat(last_title_str)).total_seconds()
                        if elapsed_title_secs >= (title_interval_mins * 60):
                            should_run_title = True
                    except Exception:
                        should_run_title = True

                if should_run_title and not is_overlay_sync_running():
                    logger.info("[TitleChanges] Running scheduled title change check...")
                    title_loop = asyncio.new_event_loop()
                    asyncio.set_event_loop(title_loop)
                    title_report = {"detected": 0, "regenerated": 0}
                    title_started_iso = datetime.now().isoformat()
                    title_t0 = time.monotonic()
                    title_status = "success"
                    _title_change_check_running = True
                    try:
                        from asset_title_changes import regenerate_changed_asset_titles
                        title_report = title_loop.run_until_complete(regenerate_changed_asset_titles(base_dir, config_path))
                    except Exception:
                        title_status = "failed"
                        raise
                    finally:
                        _title_change_check_running = False
                        title_loop.close()
                        _record_background_monitor_runtime(
                            "monitor:asset_title_review",
                            time.monotonic() - title_t0,
                            title_status,
                            title_started_iso,
                        )

                    latest_title_settings = get_dynamic_overlays_settings()
                    if latest_title_settings.get("regenerate_assets_on_title_change", False):
                        save_dynamic_overlays_settings({
                            "last_title_change_check_at": datetime.now().isoformat(),
                            "last_title_change_summary": {
                                "detected": int(title_report.get("detected", 0)),
                                "regenerated": int(title_report.get("regenerated", 0)),
                            },
                        })

            if not overlay_monitoring_active:
                for _ in range(30):
                    if not _change_detector_running:
                        break
                    time.sleep(1)
                continue

            # Verify that libraries are actually configured in config.yml
            overlays_dir = base_dir / "Overlayfiles" / "dynamic_overlays"
            if not overlays_dir.exists():
                legacy = base_dir / "Overlayfiles" / "kometa"
                if legacy.exists():
                    overlays_dir = legacy
            config_yml = overlays_dir / "configs" / "config.yml"
            has_configured_libs = False
            if config_yml.exists():
                try:
                    import yaml
                    with open(config_yml, "r", encoding="utf-8") as yf:
                        raw_cfg = yaml.safe_load(yf) or {}
                        raw_libs = raw_cfg.get("libraries", {})
                        if isinstance(raw_libs, dict):
                            for _, l_data in raw_libs.items():
                                if isinstance(l_data, dict) and (l_data.get("overlay_files") or l_data.get("overlays")):
                                    has_configured_libs = True
                                    break
                except Exception:
                    pass

            if not has_configured_libs:
                for _ in range(30):
                    if not _change_detector_running:
                        break
                    time.sleep(1)
                continue

            interval_mins = max(5, int(settings.get("change_detection_interval_minutes", 60)))
            last_run_str = settings.get("last_change_detection_at")
            should_run = False

            if not last_run_str:
                # First run after enabling: record timestamp so we do not trigger an immediate sync
                save_dynamic_overlays_settings({
                    "last_change_detection_at": datetime.now().isoformat()
                })
                should_run = False
            else:
                try:
                    last_run_dt = datetime.fromisoformat(last_run_str)
                    elapsed_secs = (datetime.now() - last_run_dt).total_seconds()
                    if elapsed_secs >= (interval_mins * 60):
                        should_run = True
                except Exception:
                    should_run = True

            if should_run:
                if is_overlay_sync_running():
                    logger.debug("[OverlayChangeDetector] Sync task already active; skipping iteration.")
                    for _ in range(30):
                        if not _change_detector_running:
                            break
                        time.sleep(1)
                    continue

                logger.info("[OverlayChangeDetector] Running scheduled bulk change detection...")
                overlay_started_iso = datetime.now().isoformat()
                overlay_t0 = time.monotonic()
                overlay_run_status = "success"
                _overlay_change_check_running = True
                try:
                    loop = asyncio.new_event_loop()
                    asyncio.set_event_loop(loop)
                    report = {}
                    try:
                        report = loop.run_until_complete(
                            detect_media_changes(
                                target_server="all",
                                library="all",
                                base_dir=base_dir,
                                config_path=config_path
                            )
                        )
                    finally:
                        loop.close()

                    latest_settings = get_dynamic_overlays_settings()
                    if not latest_settings.get("enabled", False) or not latest_settings.get("change_detection_enabled", True):
                        logger.info("[OverlayChangeDetector] Master switch or background checking was disabled during scan; discarding the result.")
                        for _ in range(30):
                            if not _change_detector_running:
                                break
                            time.sleep(1)
                        continue

                    save_dynamic_overlays_settings({
                        "last_change_detection_at": datetime.now().isoformat(),
                        "last_change_detection_summary": report.get("summary")
                    })

                    changed_count = report.get("changed_count", 0)
                    if should_auto_resync_changed_items(latest_settings, changed_count):
                        logger.info(f"[OverlayChangeDetector] Detected {changed_count} updated media item(s). Auto-triggering resync...")
                        resync_loop = asyncio.new_event_loop()
                        asyncio.set_event_loop(resync_loop)
                        try:
                            resync_loop.run_until_complete(
                                run_overlay_sync_task(
                                    target_server="all",
                                    scope="changed",
                                    library="all",
                                    base_dir=base_dir,
                                    config_path=config_path,
                                    log_file_path=logs_dir / "DynamicOverlaysSync.log"
                                )
                            )
                            logger.info(f"[OverlayChangeDetector] Auto-resync completed for {changed_count} item(s).")
                        finally:
                            resync_loop.close()
                    else:
                        logger.debug(f"[OverlayChangeDetector] Scan complete. {changed_count} changed item(s) found.")
                except Exception:
                    overlay_run_status = "failed"
                    raise
                finally:
                    _overlay_change_check_running = False
                    _record_background_monitor_runtime(
                        "monitor:overlay_change_detection",
                        time.monotonic() - overlay_t0,
                        overlay_run_status,
                        overlay_started_iso,
                    )

        except Exception as e:
            logger.error(f"[OverlayChangeDetector] Error in background monitor loop: {e}", exc_info=True)

        for _ in range(30):
            if not _change_detector_running:
                break
            time.sleep(1)

    logger.info("[OverlayChangeDetector] Background media change monitor loop stopped.")


def start_overlay_change_detector_background(
    base_dir: Optional[Path] = None,
    config_path: Optional[Path] = None,
    logs_dir: Optional[Path] = None
):
    """Start background change detection daemon thread."""
    global _change_detector_running, _change_detector_thread
    if _change_detector_thread is not None and _change_detector_thread.is_alive():
        return
    _change_detector_running = True
    _change_detector_thread = threading.Thread(
        target=_background_change_detector_loop,
        args=(base_dir, config_path, logs_dir),
        daemon=True,
        name="DynamicOverlaysChangeDetector"
    )
    _change_detector_thread.start()
    logger.info("Dynamic overlays background change detector daemon started.")


def stop_overlay_change_detector_background(wait=False, timeout=30):
    """Stop background change detection daemon thread."""
    global _change_detector_running
    _change_detector_running = False
    thread = _change_detector_thread
    if wait and thread is not None:
        if thread is threading.current_thread():
            return False
        thread.join(timeout=timeout)
        return not thread.is_alive()
    return True


# ==============================================================================
# BACKWARD COMPATIBILITY ALIASES
# ==============================================================================
run_kometa_overlay_sync_task = run_overlay_sync_task
is_kometa_sync_running = is_overlay_sync_running