"""Silo live overlay/badge inspection, collision detection, image proxy validation, and bundle export/import."""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

import httpx

logger = logging.getLogger("PosterizarrUI")

# Strict allowlist for Silo overlay image refs (SHA-256 hex + safe image extension)
_SILO_IMAGE_REF_RE = re.compile(r"^[a-fA-F0-9]{16,128}\.(?:webp|png|jpg|jpeg)$")

# Map Posterizarr overlay rule/badge types -> Silo badge keys
_POSTERIZARR_TO_SILO_KEYS: Dict[str, Tuple[str, ...]] = {
    "resolution": ("resolution", "resolution_hdr", "resolution_hdr_audio"),
    "hdr": ("hdr", "resolution_hdr", "resolution_hdr_audio"),
    "audio_codec": ("audio", "resolution_hdr_audio"),
    "audio_channels": ("audio_channels",),
    "video_codec": ("video_codec",),
    "container": ("container",),
    "aspect_ratio": ("aspect_ratio",),
    "edition": ("edition",),
    "runtime": ("runtime",),
    "content_rating": ("content_rating",),
    "status": ("show_status",),
    "show_status": ("show_status",),
    "studio": ("studio",),
    "network": ("network",),
    "audio_languages": ("multi_audio", "original_language"),
    "subtitle_languages": ("multi_sub",),
    "ratings": ("rating_imdb", "rating_tmdb", "rating_rt", "rating_rt_audience"),
    "rating": ("rating_imdb", "rating_tmdb", "rating_rt", "rating_rt_audience"),
}

_RATING_SOURCE_TO_SILO: Dict[str, str] = {
    "imdb": "rating_imdb",
    "tmdb": "rating_tmdb",
    "tomatoes": "rating_rt",
    "rt": "rating_rt",
    "tomatoesaudience": "rating_rt_audience",
    "rt_audience": "rating_rt_audience",
}

# Map Posterizarr unified positions -> Silo overlay zone names
_POS_TO_SILO_ZONE: Dict[str, str] = {
    "top-left": "top-left",
    "top-center": "top-left",
    "left-top": "top-left",
    "bottom-left": "bottom-left",
    "bottom-center": "bottom-left",
    "left-bottom": "bottom-left",
    "bottom-right": "bottom-right",
    "right-bottom": "bottom-right",
    "center-left": "left-edge",
    "middle-left": "left-edge",
    "left-edge": "left-edge",
    "center-right": "right-edge",
    "middle-right": "right-edge",
    "right-edge": "right-edge",
    "top-right": "right-edge",
    "right-top": "right-edge",
}

SILO_BADGE_LABELS: Dict[str, str] = {
    "resolution": "Resolution",
    "hdr": "HDR / DV",
    "resolution_hdr": "Resolution + HDR",
    "resolution_hdr_audio": "Resolution + HDR + Audio",
    "audio": "Audio",
    "audio_channels": "Audio Channels",
    "video_codec": "Video Codec",
    "container": "Container",
    "aspect_ratio": "Aspect Ratio",
    "release_type": "Release Type",
    "edition": "Edition",
    "multi_audio": "Multi Audio",
    "multi_sub": "Multi Sub",
    "rating_imdb": "IMDb",
    "rating_tmdb": "TMDb",
    "rating_rt": "Rotten Tomatoes",
    "rating_rt_audience": "RT Audience",
    "content_rating": "Content Rating",
    "advisory_age": "Age Advisory",
    "year": "Year",
    "runtime": "Runtime",
    "original_language": "Original Language",
    "studio": "Studio",
    "network": "Network",
    "show_status": "Show Status",
    "request_status": "Request Status",
    "availability": "Availability",
}


def is_valid_silo_image_ref(ref: Any) -> bool:
    """Validate a Silo overlay image filename strictly to prevent path traversal/SSRF."""
    return bool(isinstance(ref, str) and _SILO_IMAGE_REF_RE.match(ref.strip()))


def parse_silo_overlay_config(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Parse response from GET /api/v2/settings/overlay-config into a normalized structure."""
    if not isinstance(raw, dict):
        return {
            "enabled": False,
            "preset": "band",
            "order": [],
            "active_badges": [],
            "all_badges": {},
            "custom_overlays": [],
            "images": [],
        }

    enabled = bool(raw.get("enabled", False))
    defaults_raw = raw.get("defaults")
    if isinstance(defaults_raw, str):
        try:
            defaults_obj = json.loads(defaults_raw) if defaults_raw.strip() else {}
        except Exception:
            defaults_obj = {}
    elif isinstance(defaults_raw, dict):
        defaults_obj = defaults_raw
    else:
        defaults_obj = {}

    items = defaults_obj.get("items") if isinstance(defaults_obj.get("items"), dict) else {}
    images_list = raw.get("images") if isinstance(raw.get("images"), list) else []
    images_by_ref = {
        str(img.get("ref")): img
        for img in images_list
        if isinstance(img, dict) and img.get("ref")
    }

    active_badges: List[Dict[str, Any]] = []
    for key, cfg in items.items():
        if not isinstance(cfg, dict) or not bool(cfg.get("enabled", False)):
            continue
        position = str(cfg.get("position") or "top-left").strip().lower()
        img_ref = cfg.get("image")
        if not img_ref and isinstance(cfg.get("valueImages"), dict):
            # Pick first valid value image as a representative preview icon
            for v_ref in cfg["valueImages"].values():
                if is_valid_silo_image_ref(v_ref):
                    img_ref = v_ref
                    break
        preview_url = (
            f"/api/dynamic-overlays/silo-overlay-image/{img_ref}"
            if is_valid_silo_image_ref(img_ref)
            else None
        )
        img_meta = images_by_ref.get(str(img_ref)) if img_ref else None
        active_badges.append({
            "key": str(key),
            "label": SILO_BADGE_LABELS.get(str(key), str(key).replace("_", " ").title()),
            "position": position,
            "image_ref": img_ref if is_valid_silo_image_ref(img_ref) else None,
            "preview_url": preview_url,
            "image_name": img_meta.get("name") if isinstance(img_meta, dict) else None,
        })

    custom_overlays = raw.get("custom_overlays") if isinstance(raw.get("custom_overlays"), list) else []
    return {
        "enabled": enabled,
        "preset": str(defaults_obj.get("preset") or "band"),
        "order": defaults_obj.get("order") if isinstance(defaults_obj.get("order"), list) else [],
        "raw_defaults": defaults_obj,
        "active_badges": active_badges,
        "all_badges": items,
        "custom_overlays": custom_overlays,
        "images": images_list,
    }


def _normalize_posterizarr_position(entry: Dict[str, Any]) -> Optional[str]:
    pos = str(entry.get("position") or "").strip().lower()
    if pos in _POS_TO_SILO_ZONE:
        return _POS_TO_SILO_ZONE[pos]
    h = str(entry.get("horizontal_align") or "").strip().lower()
    v = str(entry.get("vertical_align") or "").strip().lower()
    if v and h:
        combo = f"{v}-{h}"
        if combo in _POS_TO_SILO_ZONE:
            return _POS_TO_SILO_ZONE[combo]
    return None


def detect_silo_overlay_collisions(
    silo_parsed: Dict[str, Any],
    visual_config: Dict[str, Any],
    feature_settings: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Compare Posterizarr visual overlay rules against Silo's globally enabled live badges."""
    duplicate_badges: List[Dict[str, Any]] = []
    position_conflicts: List[Dict[str, Any]] = []

    if not silo_parsed or not silo_parsed.get("enabled"):
        return {
            "has_collisions": False,
            "duplicate_badges": [],
            "position_conflicts": [],
        }

    silo_badges = silo_parsed.get("active_badges") or []
    silo_by_key = {b["key"]: b for b in silo_badges}
    silo_by_pos: Dict[str, List[Dict[str, Any]]] = {}
    for b in silo_badges:
        silo_by_pos.setdefault(b["position"], []).append(b)

    libraries = visual_config.get("libraries") if isinstance(visual_config, dict) else {}
    if not isinstance(libraries, dict):
        return {
            "has_collisions": False,
            "duplicate_badges": [],
            "position_conflicts": [],
        }

    seen_dupes = set()
    seen_pos = set()

    for lib_name, lib_cfg in libraries.items():
        if not isinstance(lib_cfg, dict):
            continue
        overlays = lib_cfg.get("overlays") or lib_cfg.get("badges") or []
        if not isinstance(overlays, list):
            continue
        for ov in overlays:
            if not isinstance(ov, dict) or ov.get("enabled") is False:
                continue
            ov_type = str(ov.get("type") or ov.get("default") or ov.get("id") or "").strip().lower()
            ov_label = str(ov.get("label") or ov.get("name") or ov_type).strip()
            ov_zone = _normalize_posterizarr_position(ov)

            # 1. Duplicate badge type check
            candidate_keys = list(_POSTERIZARR_TO_SILO_KEYS.get(ov_type, ()))
            if ov_type in ("rating", "ratings") and isinstance(feature_settings, dict):
                slots = feature_settings.get("rating_slots") or {}
                slot_keys = [
                    _RATING_SOURCE_TO_SILO.get(str(src).strip().lower())
                    for src in slots.values()
                    if src
                ]
                slot_keys = [k for k in slot_keys if k]
                if slot_keys:
                    candidate_keys = slot_keys
            for s_key in candidate_keys:
                if s_key in silo_by_key:
                    d_id = (lib_name, ov_type, s_key)
                    if d_id not in seen_dupes:
                        seen_dupes.add(d_id)
                        duplicate_badges.append({
                            "library": lib_name,
                            "posterizarr_overlay": ov_label,
                            "silo_badge": silo_by_key[s_key]["label"],
                            "silo_key": s_key,
                            "silo_position": silo_by_key[s_key]["position"],
                        })

            # 2. Position zone overlap check
            if ov_zone and ov_zone in silo_by_pos:
                p_id = (lib_name, ov_label, ov_zone)
                if p_id not in seen_pos:
                    seen_pos.add(p_id)
                    position_conflicts.append({
                        "library": lib_name,
                        "posterizarr_overlay": ov_label,
                        "zone": ov_zone,
                        "silo_badges": [b["label"] for b in silo_by_pos[ov_zone]],
                    })

    return {
        "has_collisions": bool(duplicate_badges or position_conflicts),
        "duplicate_badges": duplicate_badges,
        "position_conflicts": position_conflicts,
    }


def is_silo_active_for_overlays(server_creds: Dict[str, Any], feature_settings: Dict[str, Any]) -> bool:
    """Return True if Silo is primary server OR enabled in Dynamic Overlays additional_servers."""
    silo_info = server_creds.get("silo") or {}
    has_creds = bool(silo_info.get("url") and silo_info.get("api_key"))
    if not has_creds:
        return False
    if bool(silo_info.get("enabled")):
        return True
    extra = [str(s).strip().lower() for s in (feature_settings.get("additional_servers") or [])]
    return "silo" in extra


async def fetch_silo_overlay_config(
    client: httpx.AsyncClient, server_url: str, api_key: str
) -> Dict[str, Any]:
    headers = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
    resp = await client.get(
        f"{server_url.rstrip('/')}/api/v2/settings/overlay-config",
        headers=headers,
        follow_redirects=False,
        timeout=15.0,
    )
    resp.raise_for_status()
    return resp.json()


async def fetch_silo_overlay_image(
    client: httpx.AsyncClient, server_url: str, api_key: str, image_ref: str
) -> Tuple[bytes, str]:
    ref = image_ref.strip()
    if not is_valid_silo_image_ref(ref):
        raise ValueError("Invalid Silo overlay image reference")
    headers = {"Authorization": f"Bearer {api_key}"}
    resp = await client.get(
        f"{server_url.rstrip('/')}/api/v2/overlay-images/{ref}",
        headers=headers,
        follow_redirects=False,
        timeout=15.0,
    )
    resp.raise_for_status()
    content_type = resp.headers.get("content-type", "image/webp")
    return resp.content, content_type


async def export_silo_overlays_bundle_section(
    client: httpx.AsyncClient, server_url: str, api_key: str
) -> Tuple[Dict[str, Any], Dict[str, bytes]]:
    """Export Silo global overlay config and referenced images for Blueprint/Bundle transfer."""
    raw = await fetch_silo_overlay_config(client, server_url, api_key)
    parsed = parse_silo_overlay_config(raw)
    image_files: Dict[str, bytes] = {}
    exported_images: List[Dict[str, Any]] = []
    for img in parsed.get("images") or []:
        ref = img.get("ref")
        if not is_valid_silo_image_ref(ref):
            continue
        try:
            data, ctype = await fetch_silo_overlay_image(client, server_url, api_key, ref)
            bundle_rel = f"silo_overlay_images/{ref}"
            image_files[bundle_rel] = data
            exported_images.append({
                "ref": ref,
                "name": img.get("name") or ref,
                "content_type": ctype,
                "bundle_path": bundle_rel,
            })
        except Exception as exc:
            logger.warning("[SiloOverlays] Could not export image %s: %s", ref, exc)
    section = {
        "enabled": bool(parsed.get("enabled", False)),
        "defaults": parsed.get("raw_defaults") or {},
        "custom_overlays": parsed.get("custom_overlays") or [],
        "images": exported_images,
        "active_badge_count": len(parsed.get("active_badges") or []),
    }
    return section, image_files


async def apply_silo_overlays_bundle_section(
    client: httpx.AsyncClient,
    server_url: str,
    api_key: str,
    section: Dict[str, Any],
    image_files: Optional[Dict[str, bytes]] = None,
) -> Dict[str, Any]:
    """Import Silo global overlay settings and missing custom images via Silo API v2."""
    headers = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
    base = server_url.rstrip("/")
    uploaded_images = 0
    failed_images = 0

    # 1. Check existing images on target Silo so we only upload missing ones
    existing_refs = set()
    try:
        cur_cfg = await fetch_silo_overlay_config(client, base, api_key)
        for img in (cur_cfg.get("images") or []):
            if img.get("ref"):
                existing_refs.add(str(img["ref"]))
    except Exception:
        pass

    if isinstance(image_files, dict):
        for img_meta in (section.get("images") or []):
            ref = str(img_meta.get("ref") or "")
            if not is_valid_silo_image_ref(ref) or ref in existing_refs:
                continue
            b_path = str(img_meta.get("bundle_path") or f"silo_overlay_images/{ref}")
            raw_bytes = image_files.get(b_path)
            if not raw_bytes:
                continue
            try:
                ctype = str(img_meta.get("content_type") or "image/webp")
                name = str(img_meta.get("name") or ref)
                resp = await client.post(
                    f"{base}/api/v2/admin/overlay-images",
                    headers={"Authorization": f"Bearer {api_key}"},
                    data={"name": name},
                    files={"image": (ref, raw_bytes, ctype)},
                    follow_redirects=False,
                    timeout=30.0,
                )
                if resp.status_code in (401, 403):
                    return {
                        "applied": False,
                        "error_code": "admin_required",
                        "status_code": resp.status_code,
                        "uploaded_images": uploaded_images,
                        "failed_images": failed_images,
                        "error": "Silo API key lacks admin permissions to update overlay images or settings.",
                    }
                if resp.is_success:
                    uploaded_images += 1
                else:
                    failed_images += 1
                    logger.warning("[SiloOverlays] Upload image %s returned HTTP %s", ref, resp.status_code)
            except Exception as exc:
                failed_images += 1
                logger.warning("[SiloOverlays] Could not upload image %s: %s", ref, exc)

    # 2. Write overlays.enabled and defaults.card_overlays via PUT /api/v2/admin/settings/{key}
    enabled_val = "true" if bool(section.get("enabled", False)) else "false"
    r1 = await client.put(
        f"{base}/api/v2/admin/settings/overlays.enabled",
        headers={**headers, "Content-Type": "application/json"},
        json={"value": enabled_val},
        follow_redirects=False,
        timeout=15.0,
    )
    if r1.status_code in (401, 403):
        return {
            "applied": False,
            "error_code": "admin_required",
            "status_code": r1.status_code,
            "uploaded_images": uploaded_images,
            "failed_images": failed_images,
            "error": "Silo API key lacks admin permissions to update overlay settings.",
        }
    r1.raise_for_status()

    defaults_obj = section.get("defaults")
    if isinstance(defaults_obj, dict) and defaults_obj:
        r2 = await client.put(
            f"{base}/api/v2/admin/settings/defaults.card_overlays",
            headers={**headers, "Content-Type": "application/json"},
            json={"value": json.dumps(defaults_obj, separators=(",", ":"))},
            follow_redirects=False,
            timeout=15.0,
        )
        if r2.status_code in (401, 403):
            return {
                "applied": False,
                "error_code": "admin_required",
                "status_code": r2.status_code,
                "uploaded_images": uploaded_images,
                "failed_images": failed_images,
                "error": "Silo API key lacks admin permissions to update overlay defaults.",
            }
        r2.raise_for_status()

    return {
        "applied": True,
        "enabled": bool(section.get("enabled", False)),
        "uploaded_images": uploaded_images,
        "failed_images": failed_images,
    }


def sanitize_silo_badge_filename(name: Any, ref: str) -> str:
    """Create a safe, human-readable filename from a Silo badge name and ref extension."""
    ext = "." + ref.rsplit(".", 1)[-1].lower() if "." in ref else ".webp"
    if ext not in (".webp", ".png", ".jpg", ".jpeg"):
        ext = ".webp"
    stem = re.sub(r"[^a-zA-Z0-9._-]+", "_", str(name or "").strip()).strip("._-")
    if not stem:
        stem = ref.rsplit(".", 1)[0][:16]
    stem = stem[:64]
    return f"{stem}{ext}"


async def import_silo_badge_images(
    client: httpx.AsyncClient,
    server_url: str,
    api_key: str,
    target_dir: Any,
    refs: Optional[List[str]] = None,
    overwrite: bool = False,
) -> Dict[str, Any]:
    """Download selected (or all) Silo overlay badge images into Overlayfiles/dynamic_overlays/images/silo/."""
    from pathlib import Path
    dest_root = Path(target_dir).resolve()
    dest_root.mkdir(parents=True, exist_ok=True)
    raw = await fetch_silo_overlay_config(client, server_url, api_key)
    images = raw.get("images") if isinstance(raw.get("images"), list) else []
    allowed_refs = {str(r).strip() for r in refs if r} if refs else None

    imported: List[str] = []
    skipped: List[str] = []
    failed: List[str] = []

    for img in images:
        if not isinstance(img, dict):
            continue
        ref = str(img.get("ref") or "").strip()
        if not is_valid_silo_image_ref(ref):
            continue
        if allowed_refs is not None and ref not in allowed_refs:
            continue
        filename = sanitize_silo_badge_filename(img.get("name"), ref)
        dest_path = (dest_root / filename).resolve()
        if not dest_path.is_relative_to(dest_root):
            failed.append(filename)
            continue
        if dest_path.exists() and not overwrite:
            skipped.append(filename)
            continue
        try:
            content, _ = await fetch_silo_overlay_image(client, server_url, api_key, ref)
            dest_path.write_bytes(content)
            imported.append(filename)
        except Exception as exc:
            logger.warning("[SiloOverlays] Failed to import badge image %s: %s", ref, exc)
            failed.append(filename)

    return {
        "imported": imported,
        "skipped": skipped,
        "failed": failed,
        "imported_count": len(imported),
        "skipped_count": len(skipped),
        "failed_count": len(failed),
        "target_dir": str(dest_root),
    }
