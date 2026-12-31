"""Native Silo API v2 transport. Artwork writes are never retried automatically."""

import asyncio
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import logging
from pathlib import PurePosixPath
import time
from urllib.parse import quote, urljoin, urlsplit

import httpx

logger = logging.getLogger(__name__)


def _parse_retry_after(header_value, attempt, max_delay=60.0) -> float:
    """Parse a Retry-After header (seconds or HTTP-date), falling back to linear backoff."""
    if isinstance(header_value, str):
        raw = header_value.strip()
        if raw:
            try:
                seconds = float(raw)
                if seconds > 0:
                    return min(seconds, max_delay)
            except ValueError:
                try:
                    dt = parsedate_to_datetime(raw)
                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=timezone.utc)
                    delta = (dt - datetime.now(timezone.utc)).total_seconds()
                    if delta > 0:
                        return min(delta, max_delay)
                except (TypeError, ValueError):
                    pass
    return min(2.0 * attempt, max_delay)


class SiloError(RuntimeError):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


class SiloClient:
    MAX_RATE_LIMIT_RETRIES = 5
    MAX_RETRY_AFTER_SECONDS = 60.0
    ADAPTIVE_MIN_INTERVAL_START = 0.25
    ADAPTIVE_MIN_INTERVAL_MAX = 1.0
    _SHARED_RATE_STATE: dict = {}
    _PROFILE_ID_CACHE: dict = {}

    def __init__(self, client, url, api_key, profile_id=None):
        parsed = urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise SiloError("Silo requires an HTTP(S) server URL without credentials, query or fragment")
        self.client = client
        self.url = url.rstrip("/")
        self._api_key = api_key
        self.headers = {"Authorization": f"Bearer {api_key}"}
        self.profile_id = profile_id or self._PROFILE_ID_CACHE.get((self.url, api_key))

    def _get_rate_state(self):
        # Key by (url, running_loop_id) so asyncio.Lock always belongs to the active event loop
        try:
            loop_id = id(asyncio.get_running_loop())
        except RuntimeError:
            loop_id = 0
        key = (self.url, loop_id)
        state = self._SHARED_RATE_STATE.get(key)
        if state is None:
            state = {
                "lock": asyncio.Lock(),
                "cooldown_until": 0.0,
                "next_request_at": 0.0,
                "min_interval": 0.0,
            }
            self._SHARED_RATE_STATE[key] = state
        return state

    async def _wait_for_rate_limit(self):
        state = self._get_rate_state()
        wait_for = 0.0
        async with state["lock"]:
            now = time.monotonic()
            target = max(state["cooldown_until"], state["next_request_at"])
            if target > now:
                wait_for = target - now
            else:
                target = now
            if state["min_interval"] > 0:
                state["next_request_at"] = target + state["min_interval"]
        if wait_for > 0:
            await asyncio.sleep(wait_for)

    async def _record_rate_limit(self, delay: float):
        state = self._get_rate_state()
        async with state["lock"]:
            now = time.monotonic()
            state["cooldown_until"] = max(state["cooldown_until"], now + delay)
            if state["min_interval"] <= 0:
                state["min_interval"] = self.ADAPTIVE_MIN_INTERVAL_START
                logger.info(
                    "Silo adaptive rate-limit pacing enabled for %s (%.2fs between requests).",
                    self.url,
                    state["min_interval"],
                )
            else:
                state["min_interval"] = min(state["min_interval"] + 0.1, self.ADAPTIVE_MIN_INTERVAL_MAX)

    async def request(self, method, path, retry_safe=False, **kwargs):
        headers = dict(self.headers)
        headers.update(kwargs.pop("headers", {}))
        is_read = str(method).upper() == "GET" or bool(retry_safe)
        attempt = 0
        is_retry = False
        while True:
            if is_read and not is_retry:
                await self._wait_for_rate_limit()
            try:
                response = await self.client.request(
                    method, self.url + "/api/v2" + path, headers=headers,
                    follow_redirects=False, **kwargs
                )
            except httpx.HTTPError as exc:
                err_detail = f"{type(exc).__name__}: {exc}".strip()
                if is_read and attempt < 2:
                    attempt += 1
                    is_retry = True
                    delay = 0.5 * attempt
                    logger.warning(
                        "Silo %s %s failed (%s). Retrying in %.1fs... (Attempt %d/2)",
                        method, path, err_detail, delay, attempt,
                    )
                    await asyncio.sleep(delay)
                    continue
                if is_read:
                    raise SiloError(f"Silo GET {path} failed ({err_detail})") from None
                raise SiloError(
                    f"Silo {method} {path} failed ({err_detail}); writes with an uncertain outcome must not be replayed automatically"
                ) from None
            if response.status_code == 429 and is_read and attempt < self.MAX_RATE_LIMIT_RETRIES:
                attempt += 1
                is_retry = True
                delay = _parse_retry_after(
                    response.headers.get("Retry-After"), attempt, self.MAX_RETRY_AFTER_SECONDS
                )
                await self._record_rate_limit(delay)
                logger.warning(
                    "Silo rate limit hit on GET %s. Retrying in %.1fs... (Attempt %d/%d)",
                    path, delay, attempt, self.MAX_RATE_LIMIT_RETRIES,
                )
                await asyncio.sleep(delay)
                continue
            break
        if not response.is_success:
            body_preview = ""
            try:
                body_preview = (response.text or "")[:300].replace("\r", " ").replace("\n", " ").strip()
            except Exception:
                body_preview = ""
            if body_preview:
                logger.warning("Silo API %s %s returned HTTP %s: %s", method, path, response.status_code, body_preview)
            raise SiloError(f"Silo API returned HTTP {response.status_code}", status=response.status_code)
        try:
            return response.json()
        except ValueError:
            raise SiloError("Silo returned an invalid JSON response") from None

    async def collection(self, path, params=None, headers=None):
        query = dict(params or {})
        result = []
        cursors = set()
        while True:
            body = await self.request("GET", path, params=query, headers=headers or {})
            if not isinstance(body, dict) or not isinstance(body.get("items"), list):
                raise SiloError("Silo returned an invalid collection")
            result.extend(body["items"])
            page = body.get("page") or {}
            if not page.get("has_more"):
                return result
            cursor = page.get("next_cursor")
            if not isinstance(cursor, str) or not cursor or cursor in cursors:
                raise SiloError("Silo returned an invalid continuation cursor")
            cursors.add(cursor)
            query["cursor"] = cursor

    async def info(self):
        info = await self.request("GET", "/system/info")
        if info.get("api_major") != 2:
            raise SiloError("Silo API v2 is required")
        return info

    async def libraries(self):
        rows = await self.collection("/user/libraries")
        return [
            {"id": str(row["id"]), "key": str(row["id"]), "name": row["name"],
             "type": "movie" if row["type"] == "movies" else "show"}
            for row in rows if row.get("type") in ("movies", "series")
        ]

    async def verify_catalog_access(self):
        """Probe admin catalog access with a single-item page instead of full pagination."""
        body = await self.request("GET", "/admin/catalog/items", params={"limit": 1})
        if not isinstance(body, dict) or not isinstance(body.get("items"), list):
            raise SiloError("Silo returned an invalid collection")
        return body

    async def catalog(self, library_id=None, media_type=None, item_id=None, include_file_paths=False):
        params = {"limit": 200}
        if library_id is not None:
            params["library_id"] = str(library_id)
        if media_type:
            params["type"] = "series" if media_type == "show" else media_type
        if item_id:
            params["content_ids"] = str(item_id)
        if include_file_paths:
            params["include_file_paths"] = "true"
        try:
            return await self.collection("/admin/catalog/items", params)
        except SiloError as exc:
            if include_file_paths and exc.status in (400, 422):
                params.pop("include_file_paths", None)
                return await self.collection("/admin/catalog/items", params)
            raise

    async def profile_headers(self):
        if not self.profile_id:
            profiles = await self.collection("/profiles")
            primary = [profile for profile in profiles if profile.get("is_primary")]
            candidates = primary or (profiles if len(profiles) == 1 else [])
            if len(candidates) != 1:
                raise SiloError("Set SiloProfileId to the account's primary profile ID")
            self.profile_id = str(candidates[0]["id"])
            self._PROFILE_ID_CACHE[(self.url, self._api_key)] = self.profile_id
        return {"X-Profile-Id": str(self.profile_id)}

    async def item(self, item_id):
        return await self.request(
            "GET", f"/catalog/items/{quote(str(item_id), safe='')}",
            params={"image_size": "original"}, headers=await self.profile_headers()
        )

    async def lookup_items(self, items, library_id=None):
        """Resolve up to 200 catalog items by content_id/imdb_id/tvdb_id/tmdb_id.

        Returns ``None`` on HTTP 404/405 so callers can fall back to ``catalog()``
        on older Silo servers that do not expose ``/admin/catalog/items/lookup``.
        """
        payload = {"items": list(items)[:200]}
        if library_id is not None:
            payload["library_id"] = str(library_id)
        try:
            body = await self.request("POST", "/admin/catalog/items/lookup", json=payload)
        except SiloError as exc:
            if exc.status in (404, 405):
                return None
            raise
        if not isinstance(body, dict) or not isinstance(body.get("items"), list):
            raise SiloError("Silo returned an invalid lookup result")
        return body["items"]

    async def seasons(self, series_id):
        return await self.collection(
            f"/catalog/series/{quote(str(series_id), safe='')}/seasons",
            {"image_size": "original"}, headers=await self.profile_headers()
        )

    async def season_episodes(self, series_id, season_number):
        """List episodes for a single season.

        Returns ``None`` on HTTP 404/405 so callers can fall back to
        ``catalog(media_type="episode")`` on older Silo servers.
        """
        try:
            return await self.collection(
                f"/catalog/series/{quote(str(series_id), safe='')}/seasons/{int(season_number)}/episodes",
                {"image_size": "original"}, headers=await self.profile_headers()
            )
        except SiloError as exc:
            if exc.status in (404, 405):
                return None
            raise

    async def files(self, item_id):
        return await self.collection(f"/admin/items/{quote(str(item_id), safe='')}/files", {"limit": 200})

    async def versions(self, item_id):
        return await self.collection(
            f"/catalog/items/{quote(str(item_id), safe='')}/versions", headers=await self.profile_headers()
        )

    async def poster(self, item_id):
        detail = await self.item(item_id)
        reference = detail.get("poster_url") or detail.get("still_url")
        if not reference:
            raise SiloError("Silo item has no poster")
        image_url = self.url + reference if reference.startswith("/api/v2/") else urljoin(self.url + "/", reference)
        origin = urlsplit(self.url)
        target = urlsplit(image_url)
        if (target.scheme, target.netloc) != (origin.scheme, origin.netloc) or target.username or target.password:
            raise SiloError("Silo artwork must be served by the configured server")
        attempt = 0
        while True:
            try:
                response = await self.client.get(image_url, follow_redirects=False)
            except httpx.HTTPError:
                raise SiloError("Silo poster request failed") from None
            if response.status_code == 429 and attempt < self.MAX_RATE_LIMIT_RETRIES:
                attempt += 1
                delay = _parse_retry_after(
                    response.headers.get("Retry-After"), attempt, self.MAX_RETRY_AFTER_SECONDS
                )
                logger.warning(
                    "Silo rate limit hit on GET %s. Retrying in %.1fs... (Attempt %d/%d)",
                    target.path, delay, attempt, self.MAX_RATE_LIMIT_RETRIES,
                )
                await asyncio.sleep(delay)
                continue
            break
        if not response.is_success:
            raise SiloError(f"Silo artwork returned HTTP {response.status_code}", status=response.status_code)
        return response.content, response.headers.get("content-type", "image/jpeg")

    async def stream_metadata(self, row, library_id=None):
        catalog_versions = [entry for entry in row.get("versions", []) if library_id is None or str(entry.get("library_id")) == str(library_id)]
        catalog_version = catalog_versions[0] if catalog_versions else {}
        versions = await self.versions(row["content_id"])
        selected = next((entry for entry in versions if entry.get("file_id") == catalog_version.get("file_id")), {})
        tracks = selected.get("video_tracks") or []
        video = tracks[0] if tracks else {}
        audios = selected.get("audio_tracks") or []
        audio = next((track for track in audios if track.get("default")), audios[0] if audios else {})
        resolution = catalog_version.get("resolution") or selected.get("resolution")
        dynamic_range = catalog_version.get("dynamic_range")
        return {
            "resolution": "4K" if resolution in ("2160p", "4k", "4K") else resolution,
            "audio_languages": sorted({track["language"].lower() for track in audios if track.get("language")}),
            "subtitle_languages": sorted({track["language"].lower() for track in selected.get("subtitle_tracks", []) if track.get("language")}),
            "audio_codec": audio.get("codec") or catalog_version.get("codec_audio"),
            "audio_profile": audio.get("profile"), "audio_track_title": "Dolby Atmos" if catalog_version.get("atmos") else audio.get("title"),
            "has_hdr": bool(selected.get("hdr")) or dynamic_range in ("hdr10", "hdr10_plus", "hlg", "hdr_unknown"),
            "has_dolby_vision": bool(video.get("dv_config_present")) or dynamic_range == "dolby_vision",
            "aspect_ratio": video["width"] / video["height"] if video.get("width") and video.get("height") else None,
            "filepath": selected.get("file_path"), "runtime_mins": selected.get("duration", 0) // 60 or None,
            "streams_verified": bool(selected),
        }

    async def items_batch(self, content_ids, library_id=None):
        """Batch-fetch up to 100 catalog item details per POST /catalog/items/batch request."""
        ids = list(dict.fromkeys(str(cid) for cid in (content_ids or []) if cid))
        if not ids:
            return {}
        result = {}
        headers = await self.profile_headers()
        for offset in range(0, len(ids), 100):
            chunk = ids[offset:offset + 100]
            payload = {"ids": chunk}
            if library_id is not None:
                payload["library_id"] = str(library_id)
            body = await self.request(
                "POST",
                "/catalog/items/batch",
                retry_safe=True,
                params={"image_size": "original"},
                json=payload,
                headers=headers,
            )
            for entry in (body or {}).get("items") or []:
                cid = entry.get("content_id")
                if cid:
                    result[str(cid)] = entry
        return result

    async def normalized_item(self, row, library_name, library_id=None, detail_override=None):
        detail = detail_override if isinstance(detail_override, dict) else await self.item(row["content_id"])
        files = await self.files(row["content_id"])
        files = [entry for entry in files if library_id is None or str(entry.get("library_id")) == str(library_id)]
        versions = [entry for entry in row.get("versions", []) if library_id is None or str(entry.get("library_id")) == str(library_id)]
        version = versions[0] if versions else {}
        media_type = "show" if row["type"] == "series" else row["type"]
        filepath = (files[-1].get("file_path") if files else "") or ""
        roots = detail.get("folder_paths") or []
        root = (files[-1].get("observed_root_path") if files else "") or (roots[0] if media_type == "show" and roots else "")
        if media_type == "show" and not root and isinstance(detail_override, dict):
            # Batch payloads omit folder_paths; fetch single detail only when files lacks observed_root_path
            detail = await self.item(row["content_id"])
            roots = detail.get("folder_paths") or []
            root = roots[0] if roots else ""
        if not root and filepath:
            root = str(PurePosixPath(filepath.replace("\\", "/")).parent)
        dynamic_range = version.get("dynamic_range")
        networks = detail.get("networks") or []
        studios = detail.get("studios") or []
        item = {
            "id": str(row["content_id"]), "title": row.get("title") or detail.get("title") or "",
            "year": row.get("year"), "media_type": media_type, "library_name": library_name,
            "library_id": str(library_id) if library_id is not None else None,
            "imdb_id": row.get("imdb_id"), "tmdb_id": row.get("tmdb_id"), "tvdb_id": row.get("tvdb_id"),
            "root_folder": PurePosixPath(str(root or "").replace("\\", "/")).name or row.get("title", ""),
            "filepath": str(root) if media_type == "show" else filepath,
            "media_file_path": filepath if media_type != "show" else None,
            "resolution": "4K" if version.get("resolution") in ("2160p", "4k", "4K") else version.get("resolution"),
            "audio_codec": version.get("codec_audio"), "audio_track_title": "Dolby Atmos" if version.get("atmos") else None,
            "has_hdr": dynamic_range in ("hdr10", "hdr10_plus", "hlg", "hdr_unknown"),
            "has_dolby_vision": dynamic_range == "dolby_vision",
            "audio_languages": [], "subtitle_languages": sorted({entry["language"] for entry in detail.get("subtitles", []) if entry.get("language")}),
            "content_rating": detail.get("content_rating"), "status": detail.get("status") or None,
            "runtime_mins": detail.get("runtime") or None, "edition": version.get("edition"), "server_updated_at": None,
            "rating": None, "critic_rating": detail.get("rating_rt_critic"),
            "studio": studios[0] if studios else None, "network": networks[0] if networks else None,
            "networks": networks,
            "genres": [str(g).strip() for g in (detail.get("genres") or row.get("genres") or []) if g and str(g).strip()],
            "poster_url": detail.get("poster_url"), "backdrop_url": detail.get("backdrop_url"),
        }
        if media_type == "movie":
            metadata = await self.stream_metadata(row, library_id)
            item.update({key: value for key, value in metadata.items() if value is not None})
            if metadata.get("filepath"):
                item["media_file_path"] = metadata["filepath"]
                item["root_folder"] = PurePosixPath(metadata["filepath"].replace("\\", "/")).parent.name
        return item

    def _normalized_item_from_catalog_row(self, row, library_name, library_id=None):
        """Build a normalized item purely from a bulk AdminCatalogItem row (zero extra API calls)."""
        versions = [
            entry for entry in (row.get("versions") or [])
            if library_id is None or str(entry.get("library_id")) == str(library_id)
        ]
        version = versions[0] if versions else {}
        media_type = "show" if row.get("type") == "series" else row.get("type")
        filepath = version.get("file_path") or ""
        norm_path = str(filepath).replace("\\", "/")
        parent = PurePosixPath(norm_path).parent if norm_path else None
        if media_type == "show" and parent is not None:
            if parent.name.lower().startswith("season ") or parent.name.lower() == "specials":
                root = str(parent.parent)
            else:
                root = str(parent)
        else:
            root = str(parent) if parent is not None else ""
        dynamic_range = version.get("dynamic_range")
        networks = row.get("networks") or []
        studios = row.get("studios") or []
        resolution = version.get("resolution")
        return {
            "id": str(row["content_id"]),
            "title": row.get("title") or "",
            "year": row.get("year"),
            "media_type": media_type,
            "library_name": library_name,
            "library_id": str(library_id) if library_id is not None else None,
            "imdb_id": row.get("imdb_id"),
            "tmdb_id": row.get("tmdb_id"),
            "tvdb_id": row.get("tvdb_id"),
            "root_folder": PurePosixPath(root).name if root else row.get("title", ""),
            "filepath": root if media_type == "show" else filepath,
            "media_file_path": filepath if media_type != "show" else None,
            "resolution": "4K" if resolution in ("2160p", "4k", "4K") else resolution,
            "audio_codec": version.get("codec_audio"),
            "audio_track_title": "Dolby Atmos" if version.get("atmos") else None,
            "has_hdr": dynamic_range in ("hdr10", "hdr10_plus", "hlg", "hdr_unknown"),
            "has_dolby_vision": dynamic_range == "dolby_vision",
            "audio_languages": [],
            "subtitle_languages": [],
            "content_rating": row.get("content_rating"),
            "status": row.get("status") or None,
            "runtime_mins": None,
            "edition": version.get("edition"),
            "server_updated_at": None,
            "rating": row.get("rating_imdb") or row.get("rating_tmdb"),
            "critic_rating": row.get("rating_rt_critic"),
            "studio": studios[0] if studios else None,
            "network": networks[0] if networks else None,
            "networks": networks,
            "genres": [str(g).strip() for g in (row.get("genres") or []) if g and str(g).strip()],
            "poster_url": row.get("poster_url"),
            "backdrop_url": None,
            "streams_verified": False,
        }

    async def library_items(self, library, item_id=None, require_stream_details=False, progress_callback=None):
        rows = await self.catalog(
            library["id"], library["type"], item_id, include_file_paths=True
        )
        total = len(rows)
        items = []
        bulk_count = 0
        versions_only_count = 0
        fallback_count = 0
        # Pre-fetch missing details in batches (100 per POST) to avoid per-item GET storms
        fallback_ids = []
        for row in rows:
            versions = [
                entry for entry in (row.get("versions") or [])
                if library.get("id") is None or str(entry.get("library_id")) == str(library["id"])
            ]
            has_bulk_path = bool(versions and versions[0].get("file_path"))
            if not has_bulk_path:
                fallback_ids.append(str(row["content_id"]))
        batch_details = {}
        if len(fallback_ids) > 1:
            try:
                batch_details = await self.items_batch(fallback_ids, library_id=library.get("id"))
            except SiloError as batch_err:
                logger.warning("Silo batch detail fetch unavailable (%s); falling back to per-item GETs.", batch_err)
                batch_details = {}
        for idx, row in enumerate(rows, 1):
            versions = [
                entry for entry in (row.get("versions") or [])
                if library.get("id") is None or str(entry.get("library_id")) == str(library["id"])
            ]
            has_bulk_path = bool(versions and versions[0].get("file_path"))
            media_type = "show" if row.get("type") == "series" else row.get("type")
            if has_bulk_path and (not require_stream_details or media_type == "show"):
                items.append(self._normalized_item_from_catalog_row(row, library["name"], library["id"]))
                bulk_count += 1
            elif has_bulk_path and require_stream_details and media_type == "movie":
                # Fast 1-call enrichment: bulk row already has file_path/root_folder/ratings,
                # so only fetch /versions for audio/subtitle languages and runtime_mins.
                item = self._normalized_item_from_catalog_row(row, library["name"], library["id"])
                metadata = await self.stream_metadata(row, library["id"])
                item.update({key: value for key, value in metadata.items() if value is not None})
                if metadata.get("filepath"):
                    item["media_file_path"] = metadata["filepath"]
                    item["root_folder"] = PurePosixPath(str(metadata["filepath"]).replace("\\", "/")).parent.name
                items.append(item)
                versions_only_count += 1
                if progress_callback and (versions_only_count == 1 or versions_only_count % 25 == 0 or idx == total):
                    progress_callback(f"  [*] SILO: '{library['name']}' — {idx}/{total} items enriched (languages/runtime)...")
            else:
                items.append(await self.normalized_item(
                    row, library["name"], library["id"],
                    detail_override=batch_details.get(str(row["content_id"])),
                ))
                fallback_count += 1
                if progress_callback and (fallback_count == 1 or fallback_count % 25 == 0 or idx == total):
                    progress_callback(f"  [*] SILO: '{library['name']}' — {idx}/{total} items loaded (detailed mode)...")
        if progress_callback:
            parts = []
            if bulk_count:
                parts.append(f"bulk: {bulk_count}")
            if versions_only_count:
                parts.append(f"bulk+streams: {versions_only_count}")
            if fallback_count:
                parts.append(f"detailed: {fallback_count}")
            mode_label = ", ".join(parts) if parts else "bulk fast-path"
            progress_callback(f"  [+] SILO: '{library['name']}' — loaded {len(items)} item(s) ({mode_label}).")
        return items

    async def collections(self, library_id=None):
        rows = None
        last_error = None
        for params in ({"limit": 200}, {"limit": 100}, {}):
            try:
                rows = await self.collection("/admin/collections", params)
                break
            except SiloError as exc:
                if exc.status in (400, 422):
                    last_error = exc
                    continue
                raise
        if rows is None:
            raise last_error or SiloError("Silo collections request failed")
        return [row for row in rows if library_id in (None, "all") or str(library_id) in
                {str(identifier) for identifier in [row.get("library_id"), *(row.get("library_ids") or [])]}]

    async def upload_collection(self, collection_id, content, image_type="poster"):
        if image_type not in ("poster", "backdrop") or not content or len(content) > 10 * 1024 * 1024:
            raise SiloError("Silo collection artwork requires a poster/backdrop of at most 10 MiB")
        return await self.request("PUT", f"/admin/collections/{quote(str(collection_id), safe='')}/{image_type}",
                                  files={"image": ("artwork.jpg", content, "image/jpeg")})

    async def upload(self, item_id, content, image_type="poster", media_type="movie"):
        allowed_slots = {
            "movie": ("poster", "backdrop", "logo"),
            "show": ("poster", "backdrop", "logo"),
            "series": ("poster", "backdrop", "logo"),
            "season": ("poster", "backdrop"),
            "episode": ("still",),
        }
        if media_type not in allowed_slots:
            raise SiloError("Unsupported Silo media type")
        if image_type not in allowed_slots[media_type]:
            raise SiloError("Unsupported Silo artwork slot")
        if not content or len(content) > 10 * 1024 * 1024:
            raise SiloError("Silo artwork must contain between 1 byte and 10 MiB")
        return await self.request(
            "POST", f"/admin/items/{quote(str(item_id), safe='')}/images/upload",
            data={"type": image_type}, files={"image": ("artwork.jpg", content, "image/jpeg")}
        )


def get_silo_credentials(config):
    section = config.get("SiloPart") or {}
    api = config.get("ApiPart") or {}
    return {
        "url": config.get("SiloUrl") or section.get("SiloUrl") or "",
        "api_key": config.get("SiloAPIKey") or api.get("SiloAPIKey") or "",
        "profile_id": config.get("SiloProfileId") or section.get("SiloProfileId") or None,
        "enabled": str(config.get("UseSilo", section.get("UseSilo", False))).lower() == "true",
        "excluded": config.get("SiloLibstoExclude", section.get("LibstoExclude", [])),
    }