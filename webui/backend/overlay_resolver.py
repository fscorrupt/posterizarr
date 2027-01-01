"""
Dynamic Overlays Configuration & Asset Resolver for Posterizarr.
Handles:
1. Secure path resolution (blocking path traversal, null bytes, disallowed extensions).
2. Parsing YAML configs from Overlayfiles/dynamic_overlays/configs/.
3. Extracting and validating asset dependencies (fonts, images, default templates).
4. Direct fetching of official default overlay templates from repository sources.
5. On-demand safe fetching of missing assets from official repositories.
"""

import os
import re
import copy
import yaml
import shutil
import logging
import asyncio
import socket
import ipaddress
import urllib.parse
from datetime import date, datetime, timedelta, timezone
from pathlib import Path, PurePosixPath
from typing import Optional, Dict, Any, List, Set, Union, Tuple, Iterable
import httpx

from overlay_external_lists import (
    _matches_library_type_value,
    _overlay_enabled_for_library,
    matches_external_builders,
    overlay_has_external_builders,
)

# ==============================================================================
# DYNAMIC OVERLAY RESOLUTION ENGINE:
# Handles template resolution, coordinate placement, asset fetching, and layout.
# ==============================================================================

logger = logging.getLogger("overlay_resolver")
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
BUNDLED_ASSETS_DIR = Path(__file__).resolve().parent / "bundled_assets"


def seed_bundled_overlay_assets(target_assets_dir: Path) -> int:
    """Copy missing bundled fallback assets (e.g. regional flags) without overwriting existing files."""
    if not BUNDLED_ASSETS_DIR.is_dir():
        return 0
    copied = 0
    for src in BUNDLED_ASSETS_DIR.rglob("*"):
        if not src.is_file():
            continue
        dest = target_assets_dir / src.relative_to(BUNDLED_ASSETS_DIR)
        if dest.exists():
            continue
        try:
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
            copied += 1
        except OSError as exc:
            logger.warning("[OverlayAssets] Could not seed bundled asset %s -> %s: %s", src, dest, exc)
    return copied

def matches_artwork_type(rule: Dict[str, Any], metadata: Dict[str, Any]) -> bool:
    variables = rule.get("template_variables") or rule.get("variables") or {}
    target = str(rule.get("artwork_type") or variables.get("artwork_type") or "both").strip().lower()
    return target == "both" or target == ("backdrop" if metadata.get("is_backdrop") else "poster")


def _parse_iso_date(value: Any) -> Optional[date]:
    """Parse an ISO date or datetime string (YYYY-MM-DD...) into a date object."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if not isinstance(value, str):
        return None
    s = value.strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}(?:$|[T\s])", s):
        return None
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


def _parse_timestamp_date(value: Any) -> Optional[date]:
    """Parse an ISO date/datetime or Unix epoch timestamp (seconds/ms) into a date object."""
    iso = _parse_iso_date(value)
    if iso is not None:
        return iso
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(str(value).strip())
    except (ValueError, TypeError):
        return None
    if num <= 0:
        return None
    # Treat millisecond epochs (> ~year 2286 in seconds) as milliseconds
    if num > 1e11:
        num /= 1000.0
    try:
        return datetime.fromtimestamp(num, tz=timezone.utc).date()
    except (OverflowError, OSError, ValueError):
        return None


def matches_added_at(
    window_value: Any,
    meta: Dict[str, Any],
    today: Optional[date] = None,
) -> bool:
    """
    Evaluate Kometa's `added` / `recently_added` filter against item `added_at` metadata.
    Supports integer day counts (e.g. `14`, `"14"`, `"14d"`), `"today"`, or an explicit
    `YYYY-MM-DD` start date, matching items added up through `today`.
    """
    if window_value is None or isinstance(window_value, bool):
        return False

    added_date: Optional[date] = None
    for key in ("added_at", "addedAt", "date_created", "DateCreated"):
        parsed = _parse_timestamp_date(meta.get(key))
        if parsed is not None:
            added_date = parsed
            break
    if added_date is None:
        return False

    ref_today = today or date.today()
    if isinstance(window_value, int):
        days = window_value
    elif isinstance(window_value, float):
        days = int(window_value)
    else:
        raw = str(window_value).strip().lower()
        if not raw or "<<" in raw or ">>" in raw:
            return False
        if raw == "today":
            days = 0
        else:
            target_date = _parse_iso_date(raw)
            if target_date is not None:
                return target_date <= added_date <= ref_today
            if raw.endswith("d"):
                raw = raw[:-1].strip()
            try:
                days = int(raw)
            except (ValueError, TypeError):
                return False

    if days < 0:
        return False
    return (ref_today - timedelta(days=days)) <= added_date <= ref_today


def matches_episode_air_date(
    window_value: Any,
    meta: Dict[str, Any],
    today: Optional[date] = None,
) -> bool:
    """
    Evaluate Kometa's `episode_air_date` search criterion against show metadata.
    Supports integer day counts (e.g. `14`, `"14"`, `"14d"`), `"today"`, or an
    explicit `YYYY-MM-DD` start date, matching episodes aired up through `today`.
    """
    if window_value is None or isinstance(window_value, bool):
        return False

    air_date: Optional[date] = None
    for key in ("last_episode_air_date", "episode_air_date", "latest_episode_air_date"):
        parsed = _parse_iso_date(meta.get(key))
        if parsed is not None:
            air_date = parsed
            break
    if air_date is None:
        return False

    ref_today = today or date.today()
    if isinstance(window_value, int):
        days = window_value
    elif isinstance(window_value, float):
        days = int(window_value)
    else:
        raw = str(window_value).strip().lower()
        if not raw or "<<" in raw or ">>" in raw:
            return False
        if raw == "today":
            days = 0
        else:
            target_date = _parse_iso_date(raw)
            if target_date is not None:
                return target_date <= air_date <= ref_today
            if raw.endswith("d"):
                raw = raw[:-1].strip()
            try:
                days = int(raw)
            except (ValueError, TypeError):
                return False

    if days < 0:
        return False
    return (ref_today - timedelta(days=days)) <= air_date <= ref_today


def _clean_filter_condition(k: Any, v: Any) -> Tuple[bool, Any]:
    """Return (is_active, cleaned_value), dropping unresolved Kometa <<...>> placeholders."""
    if isinstance(k, str) and ("<<" in k or ">>" in k):
        return False, v
    if isinstance(v, str) and ("<<" in v or ">>" in v):
        return False, v
    if isinstance(v, list):
        filtered = [item for item in v if not (isinstance(item, str) and ("<<" in item or ">>" in item))]
        if v and not filtered:
            return False, []
        return True, filtered
    return True, v


LANGUAGE_CODE_MAP = {
    "deu": "de", "ger": "de", "german": "de", "deutsch": "de",
    "eng": "en", "english": "en",
    "jpn": "ja", "japanese": "ja",
    "zho": "zh", "chi": "zh", "chinese": "zh",
    "kor": "ko", "korean": "ko",
    "fra": "fr", "fre": "fr", "french": "fr", "français": "fr", "francais": "fr",
    "spa": "es", "spanish": "es", "español": "es", "espanol": "es",
    "ita": "it", "italian": "it", "italiano": "it",
    "rus": "ru", "russian": "ru",
    "por": "pt", "portuguese": "pt", "português": "pt", "portugues": "pt",
    "pol": "pl", "polish": "pl",
    "nld": "nl", "dut": "nl", "dutch": "nl",
    "dan": "da", "danish": "da",
    "swe": "sv", "swedish": "sv",
    "nor": "no", "norwegian": "no",
    "fin": "fi", "finnish": "fi",
    "ukr": "uk", "ukrainian": "uk",
    "tur": "tr", "turkish": "tr",
    "ara": "ar", "arabic": "ar",
    "hin": "hi", "hindi": "hi",
    "ell": "el", "gre": "el", "greek": "el",
    "ces": "cs", "cze": "cs", "czech": "cs",
    "hun": "hu", "hungarian": "hu",
    "ron": "ro", "rum": "ro", "romanian": "ro",
    "vie": "vi", "vietnamese": "vi",
    "tha": "th", "thai": "th",
    "ind": "id", "indonesian": "id",
    "heb": "he", "hebrew": "he",
    "cat": "ca", "catalan": "ca", "català": "ca", "catala": "ca",
    "val": "ca-valencia", "valencian": "ca-valencia", "valencià": "ca-valencia", "valencia": "ca-valencia",
    "eus": "eu", "baq": "eu", "basque": "eu", "euskara": "eu", "euskera": "eu",
    "glg": "gl", "galician": "gl", "galego": "gl",
}

LANGUAGE_REGION_NAME_MAP = {
    "canada": "ca", "québec": "ca", "quebec": "ca",
    "france": "fr",
    "united states": "us", "us": "us", "usa": "us",
    "united kingdom": "gb", "uk": "gb", "great britain": "gb",
    "brazil": "br", "brésil": "br", "bresil": "br", "brasil": "br",
    "mexico": "mx", "mexique": "mx", "méxico": "mx",
    "latin america": "419", "amérique latine": "419", "amerique latine": "419", "latinoamérica": "419",
    "spain": "es", "espagne": "es", "españa": "es",
    "portugal": "pt",
    "australia": "au", "australie": "au",
    "belgium": "be", "belgique": "be",
    "switzerland": "ch", "suisse": "ch",
    "austria": "at", "autriche": "at", "österreich": "at",
    "germany": "de", "allemagne": "de", "deutschland": "de",
    "taiwan": "tw", "taïwan": "tw",
    "hong kong": "hk",
    "simplified": "hans", "simplifié": "hans",
    "traditional": "hant", "traditionnel": "hant",
    "valencia": "valencia", "valencian": "valencia", "valencià": "valencia",
    "catalonia": "ct", "catalunya": "ct",
    "basque country": "pv", "euskadi": "pv",
    "galicia": "ga", "galiza": "ga",
}

REGIONAL_LANGUAGE_FLAGS: Dict[str, str] = {
    "ca": "es-ct",
    "ca-valencia": "es-vc",
    "eu": "es-pv",
    "gl": "es-ga",
}
BUNDLED_REGIONAL_FLAG_STEMS: Set[str] = set(REGIONAL_LANGUAGE_FLAGS.values())
LANGUAGE_DISPLAY_LABELS: Dict[str, str] = {
    "ca-valencia": "VAL",
}


def _canonicalize_language_subtags(tag: str) -> str:
    """Collapse regional language variant synonyms (e.g. ca-ES-valencia -> ca-valencia)."""
    parts = [p for p in tag.split("-") if p]
    if not parts:
        return tag
    if parts[0] == "ca-valencia" or (parts[0] == "ca" and "valencia" in parts[1:]):
        return "ca-valencia"
    return "-".join(parts)


def normalize_language_tag(value: Any) -> Optional[str]:
    """Normalize ISO-639 codes, BCP-47 tags (fr-CA, fra-CA), and display names (Français (Canada))."""
    s = str(value or "").strip().lower()
    if not s:
        return None

    if s.endswith(")") and s.count("(") == 1 and s.count(")") == 1:
        open_idx = s.index("(")
        if open_idx > 0 and open_idx + 1 < len(s) - 1:
            base_raw = s[:open_idx].strip()
            region_raw = s[open_idx + 1:-1].strip()
            base = LANGUAGE_CODE_MAP.get(base_raw, base_raw)
            if base in ("und", "unknown", ""):
                return None
            region = LANGUAGE_REGION_NAME_MAP.get(region_raw)
            if not region and re.fullmatch(r"[a-z]{2}|\d{3}|[a-z]{4}", region_raw):
                region = region_raw
            return _canonicalize_language_subtags(f"{base}-{region}" if region else base)

    parts = [p.strip() for p in s.replace("_", "-").split("-") if p.strip()]
    if not parts:
        return None
    base = LANGUAGE_CODE_MAP.get(parts[0], parts[0])
    if base in ("und", "unknown", ""):
        return None
    if len(parts) > 1:
        return _canonicalize_language_subtags("-".join([base, *parts[1:]]))
    return _canonicalize_language_subtags(base)


def language_base_code(value: Any) -> Optional[str]:
    """Return the normalized base ISO language subtag (e.g. 'fr' from 'fr-CA')."""
    tag = normalize_language_tag(value)
    return tag.split("-", 1)[0] if tag else None


def get_item_language_tags(meta: Dict[str, Any], is_subtitle: bool = False) -> List[str]:
    """Collect normalized BCP-47 tags from item metadata, falling back to base codes."""
    raw_tags = meta.get("subtitle_language_tags" if is_subtitle else "audio_language_tags") or []
    raw_base = meta.get("subtitle_languages" if is_subtitle else "audio_languages") or []
    source = raw_tags if raw_tags else raw_base
    tags: List[str] = []
    seen: Set[str] = set()
    for raw in source:
        norm = normalize_language_tag(raw)
        if norm and norm not in seen:
            seen.add(norm)
            tags.append(norm)
    if raw_tags and raw_base:
        present_bases = {t.split("-", 1)[0] for t in tags}
        for raw in raw_base:
            norm = normalize_language_tag(raw)
            if norm and norm.split("-", 1)[0] not in present_bases and norm not in seen:
                seen.add(norm)
                tags.append(norm)
    return tags


def _language_target_matches(target: str, item_tags: List[str]) -> bool:
    """Match an exact tag (fr-ca matches fr-ca/fr-ca-*) or base code (fr matches fr/fr-*)."""
    return any(tag == target or tag.startswith(f"{target}-") for tag in item_tags)


def _collect_language_targets(block: Any) -> Tuple[List[str], List[str]]:
    """Extract normalized (audio_targets, subtitle_targets) from a plex_search or filters block."""
    audio_targets: List[str] = []
    subtitle_targets: List[str] = []

    def _walk(node: Any) -> None:
        if isinstance(node, list):
            for entry in node:
                _walk(entry)
            return
        if not isinstance(node, dict):
            return
        for fk, fv in node.items():
            if fk in ("validate", "type"):
                continue
            if fk in ("all", "any") and isinstance(fv, (dict, list)):
                _walk(fv)
                continue
            active, cleaned = _clean_filter_condition(fk, fv)
            if not active:
                continue
            fk_str = str(fk).strip().lower()
            if fk_str in ("audio_language", "audio_languages"):
                vals = cleaned if isinstance(cleaned, list) else [cleaned]
                for val in vals:
                    norm = normalize_language_tag(val)
                    if norm and norm not in audio_targets:
                        audio_targets.append(norm)
            elif fk_str in ("subtitle_language", "subtitle_languages"):
                vals = cleaned if isinstance(cleaned, list) else [cleaned]
                for val in vals:
                    norm = normalize_language_tag(val)
                    if norm and norm not in subtitle_targets:
                        subtitle_targets.append(norm)

    _walk(block)
    return audio_targets, subtitle_targets


ALLOWED_CONFIG_EXTS = {".yml", ".yaml"}
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
ALLOWED_FONT_EXTS = {".ttf", ".otf"}
ALLOWED_ALL_EXTS = ALLOWED_CONFIG_EXTS | ALLOWED_IMAGE_EXTS | ALLOWED_FONT_EXTS

OVERLAY_TEMPLATES_RAW = "https://raw.githubusercontent.com/Kometa-Team/Kometa/master"
KOMETA_GITHUB_RAW = OVERLAY_TEMPLATES_RAW
KOMETA_IMAGES_RAW = f"{KOMETA_GITHUB_RAW}/defaults/overlays/images"

# Official fonts shipped in the Kometa repository (https://github.com/Kometa-Team/Kometa/tree/master/fonts)
OFFICIAL_KOMETA_FONTS = {
    "Arimo-Bold.ttf", "Arimo-BoldItalic.ttf", "Arimo-Italic.ttf", "Arimo-Medium.ttf",
    "Arimo-MediumItalic.ttf", "Arimo-Regular.ttf", "Arimo-SemiBold.ttf", "Arimo-SemiBoldItalic.ttf",
    "Comfortaa-Bold.ttf", "Comfortaa-Light.ttf", "Comfortaa-Medium.ttf", "Comfortaa-Regular.ttf",
    "Comfortaa-SemiBold.ttf", "Consensus-Bold.otf", "Consensus-ExtraLight.otf", "Consensus-Light.otf",
    "Consensus-Medium.otf", "Consensus-Regular.otf", "Consensus-SemiBold.otf", "Consensus-Thin.otf",
    "Figtree-Black.ttf", "Figtree-BlackItalic.ttf", "Figtree-Bold.ttf", "Figtree-BoldItalic.ttf",
    "Figtree-ExtraBold.ttf", "Figtree-ExtraBoldItalic.ttf", "Figtree-Italic.ttf", "Figtree-Light.ttf",
    "Figtree-LightItalic.ttf", "Figtree-Medium.ttf", "Figtree-MediumItalic.ttf", "Figtree-Regular.ttf",
    "Figtree-SemiBold.ttf", "Figtree-SemiBoldItalic.ttf", "Inter-Black.ttf", "Inter-Bold.ttf",
    "Inter-ExtraBold.ttf", "Inter-ExtraLight.ttf", "Inter-Light.ttf", "Inter-Medium.ttf",
    "Inter-Regular.ttf", "Inter-SemiBold.ttf", "Inter-Thin.ttf", "Lato-Black.ttf",
    "Lato-BlackItalic.ttf", "Lato-Bold.ttf", "Lato-BoldItalic.ttf", "Lato-Italic.ttf",
    "Lato-Light.ttf", "Lato-LightItalic.ttf", "Lato-Regular.ttf", "Lato-Thin.ttf",
    "Lato-ThinItalic.ttf", "LibreFranklin-Black.ttf", "LibreFranklin-BlackItalic.ttf",
    "LibreFranklin-Bold.ttf", "LibreFranklin-BoldItalic.ttf", "LibreFranklin-ExtraBold.ttf",
    "LibreFranklin-ExtraBoldItalic.ttf", "LibreFranklin-ExtraLight.ttf", "LibreFranklin-ExtraLightItalic.ttf",
    "LibreFranklin-Italic.ttf", "LibreFranklin-Light.ttf", "LibreFranklin-LightItalic.ttf",
    "LibreFranklin-Medium.ttf", "LibreFranklin-MediumItalic.ttf", "LibreFranklin-Regular.ttf",
    "LibreFranklin-SemiBold.ttf", "LibreFranklin-SemiBoldItalic.ttf", "LibreFranklin-Thin.ttf",
    "LibreFranklin-ThinItalic.ttf", "Montserrat-Black.ttf", "Montserrat-BlackItalic.ttf",
    "Montserrat-Bold.ttf", "Montserrat-BoldItalic.ttf", "Montserrat-ExtraBold.ttf",
    "Montserrat-ExtraBoldItalic.ttf", "Montserrat-ExtraLight.ttf", "Montserrat-ExtraLightItalic.ttf",
    "Montserrat-Italic.ttf", "Montserrat-Light.ttf", "Montserrat-LightItalic.ttf",
    "Montserrat-Medium.ttf", "Montserrat-MediumItalic.ttf", "Montserrat-Regular.ttf",
    "Montserrat-SemiBold.ttf", "Montserrat-SemiBoldItalic.ttf", "Montserrat-Thin.ttf",
    "Montserrat-ThinItalic.ttf", "Roboto-Black.ttf", "Roboto-BlackItalic.ttf",
    "Roboto-Bold.ttf", "Roboto-BoldItalic.ttf", "Roboto-Italic.ttf", "Roboto-Light.ttf",
    "Roboto-LightItalic.ttf", "Roboto-Medium.ttf", "Roboto-MediumItalic.ttf",
    "Roboto-Regular.ttf", "Roboto-Thin.ttf", "Roboto-ThinItalic.ttf", "SourceSans3-Black.ttf",
    "SourceSans3-BlackItalic.ttf", "SourceSans3-Bold.ttf", "SourceSans3-BoldItalic.ttf",
    "SourceSans3-ExtraBold.ttf", "SourceSans3-ExtraBoldItalic.ttf", "SourceSans3-ExtraLight.ttf",
    "SourceSans3-ExtraLightItalic.ttf", "SourceSans3-Italic.ttf", "SourceSans3-Light.ttf",
    "SourceSans3-LightItalic.ttf", "SourceSans3-Medium.ttf", "SourceSans3-MediumItalic.ttf",
    "SourceSans3-Regular.ttf", "SourceSans3-SemiBold.ttf", "SourceSans3-SemiBoldItalic.ttf"
}

OFFICIAL_KOMETA_IMAGE_SUBDIRS = {
    "audio_codec", "audio_codec/compact", "audio_codec/standard",
    "cr", "edition", "flag", "flag/round", "flag/square",
    "logo", "logo/round", "logo/square",
    "network", "network/color", "network/white",
    "rating", "resolution",
    "ribbon", "ribbon/black", "ribbon/gray", "ribbon/red", "ribbon/yellow",
    "streaming", "streaming/color", "streaming/white",
    "studio", "studio/bigger", "studio/standard"
}

OFFICIAL_KOMETA_ROOT_IMAGES = {
    "commonsense.png", "direct-play.png", "mediastinger.png",
    "dual_audio.png", "dual_subs.png", "edition.png", "fire.png",
    "flame.png", "flame2.png", "multi_audio.png", "multi_subs.png",
    "versions.png"
}
OFFICIAL_KOMETA_ROOT_IMAGE_CASING = {
    "commonsense.png": "Commonsense.png",
    "direct-play.png": "Direct-Play.png",
    "mediastinger.png": "Mediastinger.png",
}

RATING_SOURCE_IMAGE_FILES = {
    "imdb": ("IMDb.png",),
    "tmdb": ("TMDb.png",),
    "tomatoes": ("RT-Crit-Fresh.png", "RT-Crit-Rotten.png", "Critic.png"),
    "rt_critic": ("RT-Crit-Fresh.png", "RT-Crit-Rotten.png", "Critic.png"),
    "critic": ("Critic.png",),
    "tomatoesaudience": ("RT-Aud-Fresh.png", "RT-Aud-Rotten.png", "Audience.png"),
    "rt_audience": ("RT-Aud-Fresh.png", "RT-Aud-Rotten.png", "Audience.png"),
    "audience": ("Audience.png",),
    "trakt": ("Trakt.png",),
    "letterboxd": ("Letterboxd.png",),
    "metacritic": ("Metacritic.png",),
    "omdb": ("OMDb.png",),
    "anidb": ("AniDB.png",),
    "mal": ("MAL.png",),
    "serializd": ("Serializd.png",),
    "star": ("Star.png",),
    "floppy": ("Floppy.png",),
}

FLAG_CODE_ALIASES = {
    "en": "us", "ja": "jp", "zh": "cn", "ko": "kr", "da": "dk",
    "hi": "in", "el": "gr", "cs": "cz", "he": "il"
}

OFFICIAL_OVERLAY_DEFAULTS = [
    "aspect.yml",
    "audio_codec.yml",
    "commonsense.yml",
    "content_rating_au.yml",
    "content_rating_de.yml",
    "content_rating_nz.yml",
    "content_rating_uk.yml",
    "content_rating_us_movie.yml",
    "content_rating_us_show.yml",
    "direct_play.yml",
    "episode_info.yml",
    "language_count.yml",
    "languages.yml",
    "mediastinger.yml",
    "network.yml",
    "ratings.yml",
    "resolution.yml",
    "ribbon.yml",
    "runtimes.yml",
    "status.yml",
    "streaming.yml",
    "studio.yml",
    "templates.yml",
    "versions.yml",
    "video_format.yml",
]
OFFICIAL_KOMETA_OVERLAY_DEFAULTS = OFFICIAL_OVERLAY_DEFAULTS

# Built-in fallback mirror of Kometa's standard template (defaults/templates.yml) so
# default overlay YAMLs keep expanding even before defaults/templates.yml is downloaded.
BUILTIN_STANDARD_TEMPLATE = {
    "default": {
        "font": "fonts/Inter-Medium.ttf",
        "font_size": 55,
        "font_color": "#FFFFFF",
        "back_radius": 30,
        "weight_<<key>>": "<<weight>>",
        "file_<<key>>": "<<file>>",
        "url_<<key>>": "<<url>>",
        "git_<<key>>": "<<git>>",
        "repo_<<key>>": "<<repo>>",
        "default": "<<pmm>>",
        "pmm_<<key>>": "<<default>>",
        "default_<<key>>": "<<pmm_<<key>>>>",
        "font_<<key>>": "<<font>>",
        "font_size_<<key>>": "<<font_size>>",
        "font_color_<<key>>": "<<font_color>>",
        "font_style_<<key>>": "<<font_style>>",
        "final_horizontal_offset": "<<horizontal_offset>>",
        "horizontal_offset_<<key>>": "<<final_horizontal_offset>>",
        "horizontal_align_<<key>>": "<<horizontal_align>>",
        "final_vertical_offset": "<<vertical_offset>>",
        "vertical_offset_<<key>>": "<<final_vertical_offset>>",
        "vertical_align_<<key>>": "<<vertical_align>>",
        "stroke_width_<<key>>": "<<stroke_width>>",
        "stroke_color_<<key>>": "<<stroke_color>>",
        "back_color_<<key>>": "<<back_color>>",
        "back_width_<<key>>": "<<back_width>>",
        "back_height_<<key>>": "<<back_height>>",
        "back_align_<<key>>": "<<back_align>>",
        "back_radius_<<key>>": "<<back_radius>>",
        "back_padding_<<key>>": "<<back_padding>>",
        "back_line_color_<<key>>": "<<back_line_color>>",
        "back_line_width_<<key>>": "<<back_line_width>>",
        "scale_width_<<key>>": "<<scale_width>>",
        "scale_height_<<key>>": "<<scale_height>>",
        "final_name": "<<overlay_name>>",
        "builder_level": "<<overlay_level>>",
    },
    "optional": [
        "overlay_level",
        "use_<<key>>",
        "use_<<alt>>",
        "allowed_libraries",
        "suppress_overlays",
        "file",
        "url",
        "git",
        "repo",
        "pmm",
        "group",
        "queue",
        "weight",
        "font_style",
        "horizontal_offset",
        "horizontal_align",
        "vertical_offset",
        "vertical_align",
        "stroke_width",
        "stroke_color",
        "back_color",
        "back_width",
        "back_height",
        "back_align",
        "back_padding",
        "back_line_color",
        "back_line_width",
        "addon_offset",
        "addon_position",
        "scale_width",
        "scale_height",
    ],
    "conditionals": {
        "final_use": {
            "conditions": [
                {"use_<<key>>.exists": True, "value": "<<use_<<key>>>>"},
                {"use_all": False, "value": False},
            ]
        }
    },
    "builder_level": "<<builder_level>>",
    "run_definition": [
        "<<final_use>>",
        "<<use_<<alt>>>>",
        "<<allowed_libraries>>",
    ],
    "suppress_overlays": "<<suppress_overlays>>",
    "overlay": {
        "name": "<<final_name>>",
        "file": "<<file_<<key>>>>",
        "url": "<<url_<<key>>>>",
        "git": "<<git_<<key>>>>",
        "repo": "<<repo_<<key>>>>",
        "default": "<<default_<<key>>>>",
        "group": "<<group>>",
        "queue": "<<queue>>",
        "weight": "<<weight_<<key>>>>",
        "horizontal_offset": "<<horizontal_offset_<<key>>>>",
        "horizontal_align": "<<horizontal_align_<<key>>>>",
        "vertical_offset": "<<vertical_offset_<<key>>>>",
        "vertical_align": "<<vertical_align_<<key>>>>",
        "font": "<<font_<<key>>>>",
        "font_style": "<<font_style_<<key>>>>",
        "font_size": "<<font_size_<<key>>>>",
        "font_color": "<<font_color_<<key>>>>",
        "stroke_width": "<<stroke_width_<<key>>>>",
        "stroke_color": "<<stroke_color_<<key>>>>",
        "back_color": "<<back_color_<<key>>>>",
        "back_width": "<<back_width_<<key>>>>",
        "back_height": "<<back_height_<<key>>>>",
        "back_align": "<<back_align_<<key>>>>",
        "back_padding": "<<back_padding_<<key>>>>",
        "back_radius": "<<back_radius_<<key>>>>",
        "back_line_color": "<<back_line_color_<<key>>>>",
        "back_line_width": "<<back_line_width_<<key>>>>",
        "addon_offset": "<<addon_offset>>",
        "addon_position": "<<addon_position>>",
        "scale_width": "<<scale_width_<<key>>>>",
        "scale_height": "<<scale_height_<<key>>>>",
    },
}


def resolve_official_kometa_image_url(image_name: str) -> Optional[str]:
    """
    Resolve any official Kometa image asset name directly to its official raw GitHub URL:
    https://raw.githubusercontent.com/Kometa-Team/Kometa/master/defaults/overlays/images/...
    Allows fetching only the exact images referenced in configs without downloading full archives.
    """
    if not image_name or is_template_placeholder(image_name):
        return None

    clean = image_name.replace("\\", "/").strip().lstrip("/")
    if (
        not clean
        or re.search(r"[\x00-\x1f\x7f?#@:]", clean)
        or ".." in PurePosixPath(clean).parts
    ):
        return None
    parts = PurePosixPath(clean).parts
    asset_indices = [index for index, part in enumerate(parts) if part.lower() == "assets"]
    if asset_indices:
        clean = str(PurePosixPath(*parts[asset_indices[-1] + 1:]))
    if clean.lower().startswith(("flag/custom/", "flags/custom/")):
        return None
    if clean.lower().startswith(("flag/", "flags/")):
        flag_parts = list(PurePosixPath(clean).parts)
        flag_parts[0] = "flag"
        flag_name = PurePosixPath(flag_parts[-1])
        if flag_name.stem.lower() in BUNDLED_REGIONAL_FLAG_STEMS:
            return None
        flag_parts[-1] = FLAG_CODE_ALIASES.get(flag_name.stem.lower(), flag_name.stem) + (flag_name.suffix or ".png")
        clean = str(PurePosixPath(*flag_parts))
    elif len(PurePosixPath(clean).parts) == 1:
        flag_name = PurePosixPath(clean)
        country_code = FLAG_CODE_ALIASES.get(flag_name.stem.lower())
        if country_code:
            clean = country_code + (flag_name.suffix or ".png")
    codec_path = PurePosixPath(clean)
    if re.sub(r"[\s_-]+", "-", codec_path.stem.lower()) == "dolby-truehd-atmos":
        clean = str(codec_path.with_name("truehd_atmos.png"))
    clean_lower = clean.lower()

    # 1. Direct path with official subfolder (e.g. flag/square/ad.png, resolution/4k.png, rating/imdb.png)
    for sub in OFFICIAL_KOMETA_IMAGE_SUBDIRS:
        if clean_lower.startswith(f"{sub}/"):
            fn = clean if clean.lower().endswith(tuple(ALLOWED_IMAGE_EXTS)) else f"{clean}.png"
            return f"{KOMETA_IMAGES_RAW}/{fn}"

    # 2. Plural "flags/" -> normalize to "flag/"
    if clean_lower.startswith("flags/"):
        normalized = "flag/" + clean[6:]
        fn = normalized if normalized.lower().endswith(tuple(ALLOWED_IMAGE_EXTS)) else f"{normalized}.png"
        return f"{KOMETA_IMAGES_RAW}/{fn}"

    # 3. Known root images (e.g. Mediastinger.png, etc.)
    root_lookup = clean_lower if clean_lower.endswith(tuple(ALLOWED_IMAGE_EXTS)) else f"{clean_lower}.png"
    if clean_lower in OFFICIAL_KOMETA_ROOT_IMAGES or f"{clean_lower}.png" in OFFICIAL_KOMETA_ROOT_IMAGES:
        fn = clean if clean.lower().endswith(tuple(ALLOWED_IMAGE_EXTS)) else f"{clean}.png"
        fn = OFFICIAL_KOMETA_ROOT_IMAGE_CASING.get(root_lookup, fn)
        return f"{KOMETA_IMAGES_RAW}/{fn}"

    # 4. Standalone resolution keywords (e.g. 4k, 1080p, 720p, hdr, dv, dolby_vision, imax)
    stem = Path(clean_lower).stem
    if any(res in stem for res in ["4k", "1080p", "720p", "480p", "hdr", "dv", "dolby_vision", "hdr10", "imax"]):
        return f"{KOMETA_IMAGES_RAW}/resolution/{stem}.png"

    # 5. Standalone audio codecs (e.g. truehd, atmos, dts, flac, aac, opus, eac3, ac3)
    if any(codec in stem for codec in ["truehd", "atmos", "dts", "flac", "aac", "opus", "eac3", "ac3", "pcm"]):
        return f"{KOMETA_IMAGES_RAW}/audio_codec/standard/{stem}.png"

    # 6. Standalone 2-3 letter country or language codes (e.g. ad, de, en, fr, ja, es, it, nl, etc.)
    # In Kometa, language flag overlays point to flag/square/{lang}.png
    if len(stem) in [2, 3] and stem.isalpha():
        return f"{KOMETA_IMAGES_RAW}/flag/square/{stem}.png"

    # 7. Common streaming services or networks
    common_services = {"netflix", "apple", "disney", "amazon", "hbo", "paramount", "hulu", "peacock"}
    if stem in common_services:
        return f"{KOMETA_IMAGES_RAW}/streaming/color/{stem}.png"

    return None


# ==============================================================================
# SECURITY UTILITIES (PATH TRAVERSAL & SSRF MITIGATION)
# ==============================================================================

def is_safe_remote_url(url: str) -> bool:
    """
    Validate that an outbound URL uses HTTPS, resolves only to public global IPs,
    and does not target link-local, private, loopback, or reserved IPs (SSRF mitigation).
    """
    if not url:
        return False
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme.lower() != "https":
            return False

        if parsed.username or parsed.password:
            return False

        hostname = parsed.hostname
        if not hostname or hostname.lower() in ("localhost", "127.0.0.1", "::1"):
            return False

        try:
            addr_infos = socket.getaddrinfo(hostname, parsed.port or 443, type=socket.SOCK_STREAM)
        except Exception:
            return False

        if not addr_infos:
            return False

        for _, _, _, _, sockaddr in addr_infos:
            ip_str = str(sockaddr[0]).split("%", 1)[0]
            try:
                ip = ipaddress.ip_address(ip_str)
            except Exception:
                return False

            target_ip = ip.ipv4_mapped if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped else ip
            # Strictly block link-local cloud metadata (169.254.x.x), loopback, private, unspecified, and non-global IPs
            if (
                not target_ip.is_global
                or target_ip.is_private
                or target_ip.is_loopback
                or target_ip.is_link_local
                or target_ip.is_multicast
                or target_ip.is_reserved
                or target_ip.is_unspecified
            ):
                logger.warning(f"[Security] Blocked unsafe IP target: {ip_str} for URL: {url}")
                return False

        return True
    except Exception as e:
        logger.warning(f"[Security] URL validation error for {url}: {e}")
        return False


def safe_sync_get(client: httpx.Client, url: str, max_redirects: int = 5) -> httpx.Response:
    """Perform a synchronous GET validating every redirect target against SSRF."""
    current_url = url
    for _ in range(max_redirects + 1):
        if not is_safe_remote_url(current_url):
            raise ValueError(f"Blocked unsafe URL: {current_url}")
        response = client.get(current_url)
        if response.status_code in (301, 302, 303, 307, 308):
            location = response.headers.get("location")
            if location:
                current_url = urllib.parse.urljoin(current_url, location)
                continue
        return response
    raise ValueError(f"Too many redirects fetching: {url}")


async def safe_async_get(client: httpx.AsyncClient, url: str, max_redirects: int = 5) -> httpx.Response:
    """Perform an asynchronous GET validating every redirect target against SSRF."""
    current_url = url
    for _ in range(max_redirects + 1):
        if not is_safe_remote_url(current_url):
            raise ValueError(f"Blocked unsafe URL: {current_url}")
        response = await client.get(current_url)
        if response.status_code in (301, 302, 303, 307, 308):
            location = response.headers.get("location")
            if location:
                current_url = urllib.parse.urljoin(current_url, location)
                continue
        return response
    raise ValueError(f"Too many redirects fetching: {url}")


def is_template_placeholder(val: Any) -> bool:
    """
    Check if a string represents an uninstantiated Kometa template variable expression,
    e.g. <<rating<<rating_num>>_font>>, <<builder_level>>, <var>, {param}, $env, text(...).
    These are dynamic template blueprints and should not be treated as real asset filenames or URLs.
    """
    if not val or not isinstance(val, str):
        return True
    s = val.strip()
    if not s:
        return True
    if "<<" in s or ">>" in s or "<" in s or ">" in s or "{" in s or "}" in s:
        return True
    if "$" in s or s.startswith("@") or s.startswith("text(") or s.startswith("^") or s.startswith("!"):
        return True
    return False


WINDOWS_RESERVED_NAMES = {
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"
}


def safe_resolve_overlay_path(
    base_dir: Path,
    user_path: Union[str, Path],
    allowed_extensions: Optional[Set[str]] = None
) -> Optional[Path]:
    """
    Safely resolves a path relative to base_dir, strictly preventing path traversal.
    Blocks null bytes, control characters, double/triple-encoded traversal (%252e%252e),
    parent tokens ('..', '~'), UNC paths (\\\\), Windows Alternate Data Streams (::$DATA),
    Windows DOS reserved device names (CON, NUL, AUX, COM1..9), and enforces allowed file extensions.
    """
    if not user_path:
        return None
    try:
        base_resolved = Path(base_dir).resolve(strict=False)
        raw_input = str(user_path)

        # Block null bytes and control characters immediately (even before strip)
        if re.search(r'[\x00-\x1f\x7f]', raw_input):
            logger.warning(f"[Security] Null byte or control char detected in path: {user_path}")
            return None

        raw_str = raw_input.strip()

        # Reject UNC paths immediately
        if raw_str.startswith("\\\\") or raw_str.startswith("//"):
            logger.warning(f"[Security] UNC path rejected: {user_path}")
            return None

        # Multi-pass URL decode to defend against double/triple/quad-encoded traversal
        for _ in range(5):
            decoded = urllib.parse.unquote(raw_str)
            if decoded == raw_str:
                break
            raw_str = decoded

        user_str = raw_str.replace("\\", "/")

        # Block null bytes and control characters after decode as well
        if re.search(r'[\x00-\x1f\x7f]', user_str):
            logger.warning(f"[Security] Null byte or control char detected after decode: {user_path}")
            return None

        # Clean parts and reject any parent traversal tokens
        parts = [p for p in user_str.split("/") if p]
        if any(p in ("..", "~") or ".." in p for p in parts):
            logger.warning(f"[Security] Directory traversal detected: {user_path}")
            return None

        # Strip Windows drive letters if present in relative path strings
        stripped_str = re.sub(r'^[a-zA-Z]:', '', user_str)
        # Block Windows Alternate Data Streams (e.g. file.yml::$DATA)
        if ":" in stripped_str:
            logger.warning(f"[Security] Alternate data stream token ':' detected in path: {user_path}")
            return None

        clean_parts = [p for p in stripped_str.split("/") if p and p not in ("..", "~", ".")]
        if not clean_parts:
            return None

        # Block Windows DOS reserved device names (CON, PRN, AUX, NUL, COM1..9, LPT1..9)
        for part in clean_parts:
            stem_part = Path(part).stem.upper()
            if stem_part in WINDOWS_RESERVED_NAMES:
                logger.warning(f"[Security] Windows reserved device name detected: {part} in {user_path}")
                return None

        candidate = (base_resolved / Path(*clean_parts)).resolve(strict=False)

        # Ensure the candidate is strictly within base_resolved
        try:
            candidate.relative_to(base_resolved)
        except ValueError:
            logger.warning(f"[Security] Path escaped base directory: {user_path} outside {base_dir}")
            return None

        if allowed_extensions and candidate.suffix.lower() not in allowed_extensions:
            logger.warning(f"[Security] Disallowed file extension: {candidate.suffix} in {user_path}")
            return None

        return candidate
    except Exception as e:
        logger.warning(f"[Security] Path resolution exception for {user_path}: {e}")
        return None



# ==============================================================================
# RESOLVER DIRECTORY MANAGER & CACHING
# ==============================================================================

_YAML_MTIME_CACHE: Dict[str, Tuple[float, Any]] = {}

def load_cached_yaml_file(file_path: Path) -> Dict[str, Any]:
    """Load and parse YAML file with mtime caching to avoid repetitive disk I/O."""
    try:
        if not file_path.exists():
            return {}
        mtime = file_path.stat().st_mtime
        key = str(file_path.resolve())
        cached = _YAML_MTIME_CACHE.get(key)
        if cached and cached[0] == mtime:
            return cached[1]
        with open(file_path, "r", encoding="utf-8-sig") as fp:
            data = yaml.safe_load(fp) or {}
        _YAML_MTIME_CACHE[key] = (mtime, data)
        return data
    except Exception:
        return {}


def clear_yaml_cache() -> None:
    """Invalidate cached YAML documents after external writes."""
    _YAML_MTIME_CACHE.clear()


_images_import_progress: Dict[str, Any] = {
    "is_running": False,
    "phase": "idle",
    "download_bytes": 0,
    "total_bytes": 0,
    "download_percent": 0.0,
    "extracted_count": 0,
    "total_images": 0,
    "extract_percent": 0.0,
    "overall_percent": 0.0,
    "message": "Idle",
    "error": None
}

def get_images_import_progress() -> Dict[str, Any]:
    global _images_import_progress
    return dict(_images_import_progress)

def is_images_import_running() -> bool:
    global _images_import_progress
    return bool(_images_import_progress.get("is_running", False))


class OverlayResolver:
    """Manages Kometa configuration files, dependencies, and asset resolution."""

    def __init__(self, project_root: Union[Path, str], overlays_dir: Optional[Union[Path, str]] = None):
        self.project_root = Path(project_root)
        self.overlayfiles_dir = self.project_root / "Overlayfiles"
        if overlays_dir is not None:
            self.overlays_dir = Path(overlays_dir)
        else:
            self.overlays_dir = self.overlayfiles_dir / "dynamic_overlays"
            if not self.overlays_dir.exists():
                legacy = self.overlayfiles_dir / "kometa"
                if legacy.exists():
                    self.overlays_dir = legacy
        self.kometa_dir = self.overlays_dir
        self.configs_dir = self.overlays_dir / "configs"
        self.defaults_dir = self.overlays_dir / "defaults"
        self.assets_dir = self.overlays_dir / "assets"
        self.fonts_dir = self.overlays_dir / "fonts"

        self._ensure_directories()

    def _ensure_directories(self):
        """Create the Overlayfiles/kometa folder hierarchy."""
        for d in [self.configs_dir, self.defaults_dir, self.assets_dir, self.fonts_dir]:
            d.mkdir(parents=True, exist_ok=True)

        # Clean up any errant "c:" or "C:" directories erroneously created by legacy Windows-path joins on Linux
        import sys
        if sys.platform != "win32":
            for base_check in [self.project_root, PROJECT_ROOT, Path("/config"), Path("/app")]:
                for rogue in ["c:", "C:"]:
                    rogue_dir = base_check / rogue
                    if rogue_dir.exists() and rogue_dir.is_dir():
                        try:
                            shutil.rmtree(rogue_dir, ignore_errors=True)
                            logger.info(f"[OverlayResolver] Cleaned up legacy errant directory: {rogue_dir}")
                        except Exception:
                            pass

    def get_available_defaults(self) -> List[Dict[str, Any]]:
        """List all default template YAML files currently downloaded in Overlayfiles/kometa/defaults/."""
        files = []
        if not self.defaults_dir.exists():
            return files
        for f in self.defaults_dir.iterdir():
            if f.is_file() and f.suffix.lower() in ALLOWED_CONFIG_EXTS:
                files.append({
                    "name": f.name,
                    "size_bytes": f.stat().st_size,
                    "modified_at": f.stat().st_mtime,
                    "path": str(f)
                })
        return sorted(files, key=lambda x: x["name"])

    def get_storage_inventory(self) -> Dict[str, Any]:
        """Return local file counts, sizes, and paths for the importer status view."""
        def file_stats(directory: Path, extensions: Optional[set] = None) -> Dict[str, int]:
            count = 0
            size_bytes = 0
            if not directory.is_dir() or directory.is_symlink():
                return {"files": count, "size_bytes": size_bytes}
            for candidate in directory.rglob("*"):
                if candidate.is_symlink() or not candidate.is_file():
                    continue
                if extensions and candidate.suffix.lower() not in extensions:
                    continue
                try:
                    count += 1
                    size_bytes += candidate.stat().st_size
                except OSError:
                    continue
            return {"files": count, "size_bytes": size_bytes}

        config_files = self.get_configured_yaml_files()
        default_files = self.get_available_defaults()
        official_default_names = {Path(name).name.lower() for name in OFFICIAL_OVERLAY_DEFAULTS}
        installed_official_defaults = sum(
            Path(item["name"]).name.lower() in official_default_names for item in default_files
        )
        return {
            "configs": {
                **file_stats(self.configs_dir, ALLOWED_CONFIG_EXTS),
                "path": str(self.configs_dir),
            },
            "defaults": {
                **file_stats(self.defaults_dir, ALLOWED_CONFIG_EXTS),
                "official_installed": installed_official_defaults,
                "official_known": len(OFFICIAL_OVERLAY_DEFAULTS),
                "path": str(self.defaults_dir),
            },
            "images": {
                "assets": {
                    **file_stats(self.assets_dir, ALLOWED_IMAGE_EXTS),
                    "path": str(self.assets_dir),
                },
                "default_cache": {
                    **file_stats(self.defaults_dir / "images", ALLOWED_IMAGE_EXTS),
                    "path": str(self.defaults_dir / "images"),
                },
            },
            "fonts": {
                **file_stats(self.fonts_dir, ALLOWED_FONT_EXTS),
                "path": str(self.fonts_dir),
            },
        }

    async def import_defaults_from_github(self, overwrite: bool = False) -> Dict[str, Any]:
        """
        Directly download official Kometa default overlay templates from GitHub
        into Overlayfiles/kometa/defaults/.
        """
        files_to_download = list(OFFICIAL_KOMETA_OVERLAY_DEFAULTS)

        # Attempt to discover any newer default files added upstream via GitHub API
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
                api_res = await client.get(
                    "https://api.github.com/repos/Kometa-Team/Kometa/contents/defaults/overlays",
                    headers={"User-Agent": "Posterizarr-Resolver"}
                )
                if api_res.status_code == 200:
                    items = api_res.json()
                    if isinstance(items, list):
                        api_files = [
                            item["name"] for item in items
                            if isinstance(item, dict) and item.get("type") == "file"
                            and item.get("name", "").endswith((".yml", ".yaml"))
                        ]
                        if api_files:
                            files_to_download = sorted(list(set(files_to_download + api_files)))
        except Exception as e:
            logger.debug(f"[OverlayResolver] GitHub API discovery skipped ({e}), falling back to official list.")

        imported_files = []
        new_files = []
        updated_files = []
        unchanged_files = []
        skipped_files = []
        errors = []

        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            for fname in files_to_download:
                safe_path = safe_resolve_overlay_path(self.defaults_dir, fname, ALLOWED_CONFIG_EXTS)
                if not safe_path:
                    continue
                if safe_path.exists() and not overwrite:
                    skipped_files.append(fname)
                    continue

                raw_url = f"{KOMETA_GITHUB_RAW}/defaults/overlays/{fname}"
                try:
                    resp = await client.get(raw_url)
                    if resp.status_code == 200:
                        content_str = resp.text
                        # Validate YAML syntax before saving
                        yaml.safe_load(content_str)

                        is_existing = safe_path.exists()
                        if is_existing:
                            try:
                                with open(safe_path, "r", encoding="utf-8", errors="ignore") as f:
                                    old_content = f.read()
                                if old_content == content_str:
                                    unchanged_files.append(fname)
                                    continue
                            except Exception:
                                pass

                        with open(safe_path, "w", encoding="utf-8") as f:
                            f.write(content_str)

                        if is_existing:
                            updated_files.append(fname)
                        else:
                            new_files.append(fname)
                        imported_files.append(fname)
                    else:
                        errors.append(f"{fname}: HTTP {resp.status_code}")
                except Exception as err:
                    logger.warning(f"[OverlayResolver] Failed downloading {fname}: {err}")
                    errors.append(f"{fname}: {err}")

        total_installed = len(list(self.defaults_dir.glob("*.yml")) + list(self.defaults_dir.glob("*.yaml")))
        return {
            "success": True,
            "imported": imported_files,
            "new": new_files,
            "updated": updated_files,
            "unchanged": unchanged_files,
            "skipped": skipped_files,
            "errors": errors,
            "count": len(imported_files),
            "total_available": len(files_to_download),
            "total_installed": total_installed,
        }

    async def ensure_default_templates(self, default_names: Iterable[str]) -> Dict[str, Any]:
        """Download only missing official default overlay templates (plus templates.yml) into self.defaults_dir."""
        official_map = {Path(name).name.lower(): Path(name).name for name in OFFICIAL_KOMETA_OVERLAY_DEFAULTS}
        requested_files: List[str] = []
        seen_requested: Set[str] = set()
        for raw_name in default_names or ():
            clean = str(raw_name or "").strip()
            if not clean:
                continue
            fname = clean if clean.lower().endswith((".yml", ".yaml")) else f"{clean}.yml"
            canonical = official_map.get(Path(fname).name.lower())
            if canonical and canonical not in seen_requested:
                seen_requested.add(canonical)
                requested_files.append(canonical)

        if not requested_files:
            return {"success": True, "downloaded": [], "already_present": [], "errors": []}

        if "templates.yml" not in seen_requested and "templates.yml" in official_map:
            seen_requested.add("templates.yml")
            requested_files.append("templates.yml")

        self.defaults_dir.mkdir(parents=True, exist_ok=True)
        already_present: List[str] = []
        missing_files: List[str] = []
        for fname in requested_files:
            safe_path = safe_resolve_overlay_path(self.defaults_dir, fname, ALLOWED_CONFIG_EXTS)
            if safe_path and safe_path.is_file():
                already_present.append(fname)
            elif safe_path:
                missing_files.append(fname)

        if not missing_files:
            return {"success": True, "downloaded": [], "already_present": already_present, "errors": []}

        downloaded: List[str] = []
        errors: List[str] = []
        try:
            async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                for fname in missing_files:
                    safe_path = safe_resolve_overlay_path(self.defaults_dir, fname, ALLOWED_CONFIG_EXTS)
                    if not safe_path:
                        continue
                    raw_url = f"{KOMETA_GITHUB_RAW}/defaults/overlays/{fname}"
                    try:
                        resp = await client.get(raw_url)
                        if resp.status_code == 200:
                            content_str = resp.text
                            yaml.safe_load(content_str)
                            with open(safe_path, "w", encoding="utf-8") as fp:
                                fp.write(content_str)
                            _YAML_MTIME_CACHE.pop(str(safe_path.resolve()), None)
                            downloaded.append(fname)
                        else:
                            errors.append(f"{fname}: HTTP {resp.status_code}")
                    except Exception as err:
                        logger.warning(f"[OverlayResolver] Failed auto-downloading {fname}: {err}")
                        errors.append(f"{fname}: {err}")
        except Exception as client_err:
            logger.warning(f"[OverlayResolver] Error initializing HTTP client for defaults auto-download: {client_err}")
            errors.append(str(client_err))

        return {
            "success": len(errors) == 0,
            "downloaded": downloaded,
            "already_present": already_present,
            "errors": errors,
        }

    def list_available_image_assets(self, category: Optional[str] = None) -> List[str]:
        """List local overlay images as safe relative paths for per-variant asset selection."""
        aliases = {
            "languages": {"flag", "flags"},
            "age_rating": {"cr", "content_rating"},
            "ratings": {"rating"},
        }
        category_key = str(category or "all").strip().lower()
        if not re.fullmatch(r"[a-z0-9_-]+", category_key):
            raise ValueError("Invalid asset category")
        accepted = aliases.get(category_key, {category_key})
        roots = (self.assets_dir, self.defaults_dir / "images")
        assets = set()

        for root in roots:
            if not root.is_dir() or root.is_symlink():
                continue
            try:
                root_resolved = root.resolve()
                for candidate in root.rglob("*"):
                    if candidate.is_symlink() or not candidate.is_file() or candidate.suffix.lower() not in ALLOWED_IMAGE_EXTS:
                        continue
                    try:
                        relative = candidate.resolve().relative_to(root_resolved).as_posix()
                    except (OSError, ValueError):
                        continue
                    first_part = relative.split("/", 1)[0].lower() if "/" in relative else ""
                    if category_key != "all" and first_part and first_part not in accepted:
                        continue
                    assets.add(relative)
            except OSError:
                continue

        return sorted(assets, key=str.casefold)

    def get_configured_yaml_files(self) -> List[Dict[str, Any]]:
        """List all YAML configuration files currently in Overlayfiles/kometa/configs/."""
        files = []
        if not self.configs_dir.exists():
            return files

        for f in self.configs_dir.iterdir():
            if f.is_file() and f.suffix.lower() in ALLOWED_CONFIG_EXTS:
                files.append({
                    "name": f.name,
                    "size_bytes": f.stat().st_size,
                    "modified_at": f.stat().st_mtime,
                    "path": str(f)
                })
        return sorted(files, key=lambda x: x["name"])

    def _resolve_config_path(self, filename: str = "config.yml") -> Optional[Path]:
        """
        Safely resolve a config file path within Overlayfiles/kometa/configs/.
        Gracefully resolves between .yml and .yaml if the requested file exists
        with the sibling extension.
        """
        safe_path = safe_resolve_overlay_path(self.configs_dir, filename, ALLOWED_CONFIG_EXTS)
        if safe_path and safe_path.exists():
            return safe_path

        # If not found, check the alternate .yml/.yaml extension
        if filename in ("config.yml", "config.yaml"):
            alt = "config.yaml" if filename == "config.yml" else "config.yml"
            alt_path = self.configs_dir / alt
            if alt_path.exists():
                return alt_path

        return safe_path

    def get_template_variable_defaults(self, entry: Dict[str, Any]) -> Dict[str, Any]:
        visited = set()

        def collect(reference):
            if reference.get("default"):
                path = self.defaults_dir / f"{reference['default']}.yml"
            else:
                path = self._resolve_config_path(str(reference.get("file") or ""))
            if not path or not path.is_file() or path in visited:
                return {}
            visited.add(path)
            try:
                data = load_cached_yaml_file(path) or {}
            except Exception:
                return {}
            if not isinstance(data, dict):
                return {}
            defaults = {}
            external = data.get("external_templates") or []
            for template in external if isinstance(external, list) else [external]:
                if isinstance(template, dict):
                    defaults.update(collect(template))

            def visit(block):
                if isinstance(block, list):
                    for child in block:
                        visit(child)
                elif isinstance(block, dict):
                    declared = block.get("default")
                    if isinstance(declared, dict):
                        defaults.update({key: value for key, value in declared.items()
                                         if isinstance(key, str) and "<<" not in key})
                    optional = block.get("optional") or []
                    for key in optional if isinstance(optional, list) else [optional]:
                        if isinstance(key, str) and "<<" not in key:
                            defaults.setdefault(key, None)
                    for key, child in block.items():
                        if key not in ("default", "optional"):
                            visit(child)

            visit(data.get("templates"))
            visit(data.get("external_templates"))
            visit(data.get("queues"))
            return defaults

        return collect(entry)

    def scan_and_analyze_rules(self) -> Dict[str, Any]:
        """
        Scans all YAML files in Overlayfiles/kometa/configs/ and extracts:
        - Libraries configured
        - Active overlay definitions (Runtime, Rating, Status, Languages, Network, 4K, Anime, etc.)
        - Asset dependencies needed (Fonts, Images, Default Templates)
        """
        config_path = self._resolve_config_path("config.yml")
        if not config_path or not config_path.exists():
            # Check if any .yml or .yaml exists
            ymls = sorted(list(self.configs_dir.glob("*.yml")) + list(self.configs_dir.glob("*.yaml")))
            if not ymls:
                rating_assets: Dict[str, Dict[str, Any]] = {}
                self._add_configured_rating_assets(rating_assets)
                return {
                    "has_configs": False,
                    "message": f"No configuration files found in {self.configs_dir}.",
                    "libraries": {},
                    "required_assets": list(rating_assets.values()),
                    "readiness": self._check_assets_readiness(list(rating_assets.values()))
                }
            config_path = ymls[0]

        try:
            main_config = load_cached_yaml_file(config_path)
        except Exception as e:
            logger.error(f"[OverlayResolver] Failed reading main config {config_path}: {e}", exc_info=True)
            return {"has_configs": False, "error": f"Invalid YAML in {config_path.name}. Check backend logs for details."}

        # Extract API keys if present in main config
        if isinstance(main_config, dict):
            try:
                from dynamic_overlays_service import extract_kometa_api_keys, get_dynamic_overlays_settings, save_dynamic_overlays_settings
                extracted = extract_kometa_api_keys(main_config)
                if extracted:
                    cur_settings = get_dynamic_overlays_settings()
                    to_update = {k: v for k, v in extracted.items() if v and cur_settings.get(k) != v}
                    if to_update:
                        save_dynamic_overlays_settings(to_update)
            except Exception as ex:
                logger.debug(f"[OverlayResolver] API key extraction on scan skipped: {ex}")

        libraries = main_config.get("libraries") or {}
        parsed_libraries = {}
        all_referenced_assets: Dict[str, Dict[str, Any]] = {}
        parsed_def_assets = set()

        for lib_name, lib_data in libraries.items():
            if not isinstance(lib_data, dict):
                continue

            overlay_files = lib_data.get("overlay_files") or []
            active_overlays = []

            for entry in overlay_files:
                if not isinstance(entry, dict):
                    continue

                # 1. Default template references (e.g. - default: network)
                if "default" in entry:
                    def_name = str(entry["default"]).strip()
                    active_overlays.append({
                        "type": "default",
                        "name": def_name,
                        "template_defaults": self.get_template_variable_defaults(entry),
                        "variables": entry.get("template_variables") or {}
                    })
                    # Add default template asset and shared templates.yml dependency
                    all_referenced_assets[f"default:{def_name}"] = {
                        "category": "template",
                        "name": f"{def_name}.yml",
                        "type": "default_template",
                        "ref": def_name
                    }
                    all_referenced_assets.setdefault("default:templates", {
                        "category": "template",
                        "name": "templates.yml",
                        "type": "default_template",
                        "ref": "templates",
                    })
                    if "templates" not in parsed_def_assets:
                        parsed_def_assets.add("templates")
                        self._parse_overlay_file_assets("templates.yml", all_referenced_assets, search_defaults=True)
                    # Also parse the default template if present in defaults_dir for sub-assets (fonts, images)
                    if def_name not in parsed_def_assets:
                        parsed_def_assets.add(def_name)
                        self._parse_overlay_file_assets(f"{def_name}.yml", all_referenced_assets, search_defaults=True)

                    # Inspect variables for custom fonts or colors
                    tv = entry.get("template_variables") or {}
                    if "font" in tv and tv["font"]:
                        raw_font = str(tv["font"]).strip()
                        if not is_template_placeholder(raw_font):
                            font_file = Path(raw_font).name
                            if font_file.lower().endswith((".ttf", ".otf", ".woff", ".woff2")):
                                all_referenced_assets[f"font:{font_file}"] = {
                                    "category": "font",
                                    "name": font_file,
                                    "type": "font",
                                    "path_in_config": tv["font"]
                                }

                # 2. File references (e.g. - file: config/overlays_movies.yml)
                elif "file" in entry:
                    rel_file = str(entry["file"]).strip()
                    file_name = Path(rel_file).name
                    active_overlays.append({
                        "type": "file",
                        "name": file_name,
                        "template_defaults": self.get_template_variable_defaults(entry),
                        "variables": entry.get("template_variables") or {}
                    })
                    self._parse_overlay_file_assets(file_name, all_referenced_assets)

            # Determine media_type ('movie' or 'show')
            lib_media_type = None
            raw_t = str(lib_data.get("media_type") or lib_data.get("type") or "").strip().lower()
            if raw_t in ("movie", "movies"):
                lib_media_type = "movie"
            elif raw_t in ("show", "shows", "tv", "tvshows"):
                lib_media_type = "show"

            if not lib_media_type:
                try:
                    from dynamic_overlays_service import get_media_server_library_type
                    db_type = get_media_server_library_type(lib_name)
                    if db_type in ("movie", "show"):
                        lib_media_type = db_type
                except Exception:
                    pass

            if not lib_media_type:
                has_mov = any(
                    "overlays_movies" in str(e.get("file", "")).lower() or
                    str((e.get("template_variables") or {}).get("builder_level", "")).lower() == "movie"
                    for e in overlay_files if isinstance(e, dict)
                )
                has_tv = any(
                    "overlays_tv" in str(e.get("file", "")).lower() or
                    str((e.get("template_variables") or {}).get("builder_level", "")).lower() in ("show", "episode", "season")
                    for e in overlay_files if isinstance(e, dict)
                )
                if has_mov and not has_tv:
                    lib_media_type = "movie"
                elif has_tv and not has_mov:
                    lib_media_type = "show"

            if not lib_media_type:
                is_tv = any(w in lib_name.lower() for w in ["tv", "show", "series", "serie", "season", "episode"])
                lib_media_type = "show" if is_tv else "movie"

            parsed_libraries[lib_name] = {
                "name": lib_name,
                "media_type": lib_media_type,
                "overlays_count": len(active_overlays),
                "overlays": active_overlays
            }

        # Check for any custom overlay files in configs_dir (like overlays_movies.yml, overlays_tv.yml, anime_overlays.yml)
        for cf in sorted(list(self.configs_dir.glob("*.yml")) + list(self.configs_dir.glob("*.yaml"))):
            if cf.name not in ("config.yml", "config.yaml"):
                self._parse_overlay_file_assets(cf.name, all_referenced_assets)

        self._add_configured_rating_assets(all_referenced_assets, libraries)

        # Run readiness check on all discovered assets
        readiness_report = self._check_assets_readiness(list(all_referenced_assets.values()))

        # Discover all available custom YAML config files in configs directory
        available_config_files = sorted([
            f.name for f in self.configs_dir.iterdir()
            if f.is_file() and f.suffix.lower() in ALLOWED_CONFIG_EXTS and f.name not in ("config.yml", "config.yaml")
        ])

        return {
            "has_configs": True,
            "main_config": config_path.name,
            "libraries": parsed_libraries,
            "readiness": readiness_report,
            "available_config_files": available_config_files
        }

    def _add_configured_rating_assets(
        self,
        asset_collector: Dict[str, Dict[str, Any]],
        yaml_libraries: Optional[Dict[str, Any]] = None,
    ) -> None:
        """Include provider logos used by active saved score badges in readiness checks."""
        try:
            from dynamic_overlays_service import get_dynamic_overlays_settings, load_visual_config
            visual_config = load_visual_config() or {}
            settings = get_dynamic_overlays_settings() or {}
        except Exception:
            visual_config = {}
            settings = {}

        configured_sources = []
        visual_libraries = visual_config.get("libraries", {}) if isinstance(visual_config, dict) else {}
        if isinstance(visual_libraries, dict):
            for library in visual_libraries.values():
                if not isinstance(library, dict):
                    continue
                badges = library.get("badges", {})
                if not isinstance(badges, dict):
                    continue
                score_badge = badges.get("critic_rating")
                if not isinstance(score_badge, dict) or not score_badge.get("enabled", True):
                    single_rating = badges.get("rating")
                    score_badge = single_rating if (
                        isinstance(single_rating, dict)
                        and single_rating.get("enabled")
                        and single_rating.get("source") in ("ratings", "rating")
                    ) else None
                if isinstance(score_badge, dict) and score_badge.get("enabled", True):
                    configured_sources.extend(
                        score_badge.get("sources")
                        or settings.get("rating_sources")
                        or ["imdb", "tmdb", "tomatoes", "tomatoesaudience"]
                    )

        if isinstance(yaml_libraries, dict):
            for library in yaml_libraries.values():
                if not isinstance(library, dict):
                    continue
                for entry in library.get("overlay_files") or []:
                    if not isinstance(entry, dict):
                        continue
                    rule_name = str(entry.get("default") or entry.get("file") or "").lower()
                    if rule_name == "ratings" or "ratings.yml" in rule_name or rule_name == "rating":
                        variables = entry.get("template_variables", {})
                        if isinstance(variables, dict):
                            configured_sources.extend(variables.get("sources") or variables.get("rating_sources") or [])
                        if not isinstance(variables, dict) or not (variables.get("sources") or variables.get("rating_sources")):
                            configured_sources.extend(settings.get("rating_sources") or ["imdb", "tmdb", "tomatoes", "tomatoesaudience"])

        if not configured_sources:
            return

        for source in configured_sources:
            for filename in RATING_SOURCE_IMAGE_FILES.get(str(source).strip().lower(), ()):
                name = f"rating/{filename}"
                asset_collector.setdefault(f"image:{name}", {
                    "category": "image",
                    "name": name,
                    "type": "provider_rating_image",
                })

    def _parse_overlay_file_assets(self, filename: str, asset_collector: Dict[str, Dict[str, Any]], search_defaults: bool = False):
        """Parse sub-overlay files (like overlays_movies.yml, anime_overlays.yml, or defaults) for fonts and images."""
        file_path = self.defaults_dir / filename if search_defaults else (self.configs_dir / filename)
        if not file_path.exists():
            if search_defaults and (self.configs_dir / filename).exists():
                file_path = self.configs_dir / filename
            elif not search_defaults and (self.defaults_dir / filename).exists():
                file_path = self.defaults_dir / filename
            else:
                return

        try:
            data = load_cached_yaml_file(file_path)
            if not isinstance(data, dict) or not data:
                return
        except Exception:
            return

        ext_tpl = data.get("external_templates")
        for ext_entry in (ext_tpl if isinstance(ext_tpl, list) else [ext_tpl]):
            if not isinstance(ext_entry, dict):
                continue
            ext_default = str(ext_entry.get("default") or "").strip()
            if ext_default and not is_template_placeholder(ext_default):
                ext_fname = ext_default if ext_default.lower().endswith((".yml", ".yaml")) else f"{ext_default}.yml"
                ext_stem = Path(ext_fname).stem
                asset_collector[f"default:{ext_stem}"] = {
                    "category": "template",
                    "name": ext_fname,
                    "type": "default_template",
                    "ref": ext_stem,
                }
            ext_vars = ext_entry.get("template_variables")
            if isinstance(ext_vars, dict) and ext_vars.get("font"):
                raw_font = str(ext_vars["font"]).strip()
                if not is_template_placeholder(raw_font):
                    font_name = Path(raw_font).name
                    if font_name.lower().endswith((".ttf", ".otf", ".woff", ".woff2")):
                        asset_collector[f"font:{font_name}"] = {
                            "category": "font",
                            "name": font_name,
                            "type": "font",
                            "path_in_config": ext_vars["font"],
                        }

        # Check templates and overlays
        templates = data.get("templates", {})
        overlays = data.get("overlays", {})

        for group in [templates, overlays]:
            if not isinstance(group, dict):
                continue
            for item_name, item_def in group.items():
                if not isinstance(item_def, dict):
                    continue
                ov = item_def.get("overlay", {})
                if not isinstance(ov, dict):
                    continue

                # Font check
                if "font" in ov and ov["font"]:
                    raw_font = str(ov["font"]).strip()
                    if not is_template_placeholder(raw_font):
                        font_name = Path(raw_font).name
                        if font_name.lower().endswith((".ttf", ".otf", ".woff", ".woff2")):
                            asset_collector[f"font:{font_name}"] = {
                                "category": "font",
                                "name": font_name,
                                "type": "font",
                                "path_in_config": ov["font"]
                            }

                # Image / URL check
                if "url" in ov and ov["url"]:
                    url_str = str(ov["url"]).strip()
                    if not is_template_placeholder(url_str) and url_str.startswith(("http://", "https://")):
                        img_name = Path(urllib.parse.urlparse(url_str).path).name or f"{item_name}.png"
                        if not is_template_placeholder(img_name):
                            asset_collector[f"image:{img_name}"] = {
                                "category": "image",
                                "name": img_name,
                                "type": "remote_image",
                                "url": url_str
                            }
                elif "file" in ov and ov["file"]:
                    raw_file = str(ov["file"]).strip().replace("\\", "/")
                    if (
                        raw_file
                        and not is_template_placeholder(raw_file)
                        and not raw_file.startswith(("text(", "blur("))
                    ):
                        rel_name = raw_file[7:] if raw_file.lower().startswith("assets/") else raw_file
                        if rel_name and not Path(rel_name).suffix:
                            rel_name = f"{rel_name}.png"
                        if rel_name and Path(rel_name).suffix.lower() in ALLOWED_IMAGE_EXTS:
                            asset_collector[f"image:{rel_name}"] = {
                                "category": "image",
                                "name": rel_name,
                                "type": "local_image",
                            }
                elif "name" in ov and ov["name"]:
                    raw_name = str(ov["name"]).strip()
                    if not is_template_placeholder(raw_name) and not raw_name.startswith("text("):
                        img_name = f"{raw_name}.png" if not raw_name.lower().endswith((".png", ".jpg", ".jpeg", ".webp")) else raw_name
                        if not is_template_placeholder(img_name):
                            asset_collector[f"image:{img_name}"] = {
                                "category": "image",
                                "name": img_name,
                                "type": "local_image"
                            }

    def _check_assets_readiness(self, assets: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Verify which assets are already present locally vs. fetchable or missing."""
        ready = 0
        fetchable = 0
        missing = 0
        items_report = []

        for asset in assets:
            cat = asset.get("category")
            name = str(asset.get("name", "")).strip()
            if not name or is_template_placeholder(name):
                continue
            if cat == "font" and not name.lower().endswith((".ttf", ".otf", ".woff", ".woff2")):
                continue
            if cat == "template" and not name.lower().endswith((".yml", ".yaml")):
                continue
            if cat == "image" and any(bad in name for bad in ["<", ">", "{", "}", "$"]):
                continue

            status = "missing"
            source_type = "unknown"
            resolved_path = None
            download_url = None

            # 1. Fonts
            if cat == "font":
                p1 = self.fonts_dir / name
                p2 = self.overlayfiles_dir / name

                if p1.exists():
                    status = "ready"
                    source_type = "local"
                    resolved_path = str(p1)
                elif p2.exists():
                    status = "ready"
                    source_type = "local"
                    resolved_path = str(p2)
                elif name in OFFICIAL_KOMETA_FONTS:
                    status = "fetchable"
                    source_type = "github"
                    download_url = f"{KOMETA_GITHUB_RAW}/fonts/{name}"
                else:
                    status = "upload_needed"
                    source_type = "upload_needed"
                    download_url = None

            # 2. Default Templates
            elif cat == "template":
                p1 = self.defaults_dir / name

                if name.lower() in ("single_rating.yml", "single_rating.yaml", "single_rating"):
                    status = "ready"
                    source_type = "builtin"
                    resolved_path = "built-in"
                elif p1.exists():
                    status = "ready"
                    source_type = "local"
                    resolved_path = str(p1)
                elif (
                    name in OFFICIAL_OVERLAY_DEFAULTS or
                    f"{name}.yml" in OFFICIAL_OVERLAY_DEFAULTS or
                    name.replace(".yml", "").replace(".yaml", "") in [Path(d).stem for d in OFFICIAL_OVERLAY_DEFAULTS]
                ):
                    status = "fetchable"
                    source_type = "github"
                    download_url = f"{KOMETA_GITHUB_RAW}/defaults/overlays/{name}"
                else:
                    status = "upload_needed"
                    source_type = "upload_needed"
                    download_url = None

            # 3. Images
            elif cat == "image":
                name_posix = name.replace("\\", "/")
                name_lower = name_posix.lower()
                target_stem = Path(name_lower).stem
                found_local = None
                search_roots = [self.assets_dir, self.defaults_dir / "images", self.overlayfiles_dir]
                scoped_flag_match = re.match(r"^(?:assets/)?(flags?)/(round|square|custom)/([^/]+)$", name_posix, re.IGNORECASE)
                scoped_variant_match = re.match(
                    r"^(?:assets/)?("
                    r"streaming/(?:color|white)|"
                    r"ribbon/(?:red|black|yellow|gray)|"
                    r"logo/(?:round|square)|"
                    r"network/(?:color|white)|"
                    r"studio/(?:standard|bigger)|"
                    r"audio_codec/(?:compact|standard)"
                    r")/([^/]+)$",
                    name_posix,
                    re.IGNORECASE,
                )

                if scoped_flag_match:
                    flag_style = scoped_flag_match.group(2).lower()
                    raw_leaf = scoped_flag_match.group(3)
                    leaf_lower = raw_leaf.lower()
                    leaf_stem = Path(leaf_lower).stem
                    candidate_names = {leaf_lower, f"{leaf_stem}.png"}
                    if leaf_stem in FLAG_CODE_ALIASES:
                        candidate_names.add(f"{FLAG_CODE_ALIASES[leaf_stem]}.png")
                    flag_search_roots = list(search_roots)
                    if BUNDLED_ASSETS_DIR.is_dir() and BUNDLED_ASSETS_DIR not in flag_search_roots:
                        flag_search_roots.append(BUNDLED_ASSETS_DIR)
                    for root in flag_search_roots:
                        for family in ("flag", "flags"):
                            style_dir = root / family / flag_style
                            if style_dir.exists() and style_dir.is_dir():
                                try:
                                    for f in style_dir.iterdir():
                                        if f.is_file() and not f.is_symlink() and f.name.lower() in candidate_names:
                                            found_local = f
                                            break
                                except Exception:
                                    pass
                            if found_local:
                                break
                        if found_local:
                            break
                elif scoped_variant_match:
                    rel_variant = f"{scoped_variant_match.group(1)}/{scoped_variant_match.group(2)}"
                    for root in search_roots:
                        direct_match = safe_resolve_overlay_path(root, rel_variant, ALLOWED_IMAGE_EXTS)
                        if direct_match and direct_match.is_file() and not direct_match.is_symlink():
                            found_local = direct_match
                            break
                else:
                    for root in search_roots:
                        direct_match = safe_resolve_overlay_path(root, name, ALLOWED_IMAGE_EXTS)
                        if direct_match and direct_match.is_file() and not direct_match.is_symlink():
                            found_local = direct_match
                            break
                    if not found_local:
                        sub_folders = [
                            "", "network", "network/color", "network/white",
                            "streaming", "streaming/color", "streaming/white",
                            "studio", "studio/standard", "studio/bigger",
                            "resolution", "rating", "flags/square", "flag/square",
                            "flags/round", "flag/round",
                            "ribbon/red", "ribbon/black", "ribbon", "ribbon/yellow", "ribbon/gray",
                            "audio_codec", "audio_codec/compact", "audio_codec/standard",
                            "cr", "edition", "logo", "logo/round", "logo/square"
                        ]
                        for root in search_roots:
                            for sub in sub_folders:
                                check_dir = root / sub if sub else root
                                if check_dir.exists() and check_dir.is_dir():
                                    try:
                                        for f in check_dir.iterdir():
                                            if f.is_file() and (f.name.lower() == name_lower or f.stem.lower() == target_stem):
                                                found_local = f
                                                break
                                    except Exception:
                                        pass
                                if found_local:
                                    break
                            if found_local:
                                break

                found_url = resolve_official_kometa_image_url(name)
                if found_local:
                    status = "ready"
                    source_type = "local"
                    resolved_path = str(found_local)
                elif "url" in asset and asset["url"] and is_safe_remote_url(asset["url"]):
                    status = "fetchable"
                    source_type = "remote_url"
                    download_url = asset["url"]
                elif found_url:
                    status = "fetchable"
                    source_type = "github"
                    download_url = found_url
                else:
                    status = "upload_needed"
                    source_type = "upload_needed"
                    download_url = None

            if status == "ready":
                ready += 1
            elif status == "fetchable":
                fetchable += 1
            elif status == "upload_needed":
                upload_needed = locals().get("upload_needed", 0) + 1
            else:
                missing += 1

            items_report.append({
                "name": name,
                "category": cat,
                "status": status,
                "source_type": source_type,
                "download_url": download_url,
                "resolved_path": resolved_path
            })

        up_needed = locals().get("upload_needed", 0)
        return {
            "total": len(items_report),
            "ready": ready,
            "fetchable": fetchable,
            "upload_needed": up_needed,
            "missing": missing,
            "all_satisfied": (missing == 0 and fetchable == 0 and up_needed == 0),
            "assets": items_report
        }

    def _lookup_configured_asset_url(self, asset_name: str, category: str) -> Optional[str]:
        """Look up a safe remote download_url from server-configured overlay YAML rules."""
        target_name = str(asset_name or "").strip()
        target_cat = str(category or "")
        if not target_name:
            return None
        try:
            analysis = self.scan_and_analyze_rules()
        except Exception:
            return None
        assets = analysis.get("readiness", {}).get("assets", [])
        for entry in assets:
            if (
                str(entry.get("category") or "") == target_cat
                and str(entry.get("name") or "").strip() == target_name
            ):
                candidate = entry.get("download_url")
                if isinstance(candidate, str) and candidate and is_safe_remote_url(candidate):
                    return candidate
        return None

    async def fetch_asset(self, asset_name: str, category: str, custom_url: Optional[str] = None) -> Dict[str, Any]:
        """
        Download a missing asset directly into Overlayfiles/dynamic_overlays/.
        Strictly validates extensions, safety of URLs, and prevents file traversal.
        """
        if not asset_name or is_template_placeholder(asset_name):
            return {"success": False, "error": f"Invalid asset name or template placeholder: {asset_name}"}

        default_url = None
        if category == "font":
            target_dir = self.fonts_dir
            allowed_exts = ALLOWED_FONT_EXTS
            official_font = next((f for f in OFFICIAL_KOMETA_FONTS if f == asset_name), None)
            if custom_url and is_safe_remote_url(custom_url):
                default_url = custom_url
            elif official_font:
                default_url = f"{KOMETA_GITHUB_RAW}/fonts/{official_font}"
            else:
                return {
                    "success": False,
                    "error": f"'{asset_name}' is a custom font not present in the official Kometa repository. Please upload it via the UI."
                }
        elif category == "template":
            target_dir = self.defaults_dir
            allowed_exts = ALLOWED_CONFIG_EXTS
            stem = Path(asset_name).stem
            official_tpl = next(
                (d for d in OFFICIAL_OVERLAY_DEFAULTS if d == asset_name or d == f"{stem}.yml"),
                None,
            )
            if not official_tpl:
                return {
                    "success": False,
                    "error": f"'{asset_name}' is not an official Kometa overlay template and cannot be downloaded from the remote repository."
                }
            default_url = f"{KOMETA_GITHUB_RAW}/defaults/overlays/{official_tpl}"
        else:
            target_dir = self.assets_dir
            allowed_exts = ALLOWED_IMAGE_EXTS
            if custom_url and is_safe_remote_url(custom_url):
                default_url = custom_url
            else:
                default_url = (
                    self._lookup_configured_asset_url(asset_name, category)
                    or resolve_official_kometa_image_url(asset_name)
                )

            if not default_url:
                return {
                    "success": False,
                    "error": f"'{asset_name}' is a custom image not present in the official Kometa repository. Please upload it via the UI."
                }

        # If official image URL points to a subpath (e.g. flag/square/ad.png), preserve that subpath
        rel_sub = None
        if default_url and default_url.startswith(f"{KOMETA_IMAGES_RAW}/"):
            rel_sub = default_url[len(KOMETA_IMAGES_RAW) + 1:]

        if rel_sub and category not in ["font", "template"]:
            safe_dest = safe_resolve_overlay_path(target_dir, rel_sub, allowed_exts)
        else:
            safe_dest = safe_resolve_overlay_path(target_dir, asset_name, allowed_exts)

        if not safe_dest:
            safe_dest = safe_resolve_overlay_path(target_dir, asset_name, allowed_exts)

        if not safe_dest:
            return {"success": False, "error": f"Invalid or disallowed asset filename: {asset_name}"}

        safe_dest.parent.mkdir(parents=True, exist_ok=True)

        # Remote Download via HTTPS
        download_url = default_url
        if not download_url or not is_safe_remote_url(download_url):
            return {"success": False, "error": f"Invalid or unsafe download URL for {asset_name}: {download_url}"}

        try:
            async with httpx.AsyncClient(timeout=20.0, follow_redirects=False) as client:
                res = await safe_async_get(client, download_url)
                if res.status_code != 200:
                    return {"success": False, "error": f"Download failed with status {res.status_code} from {download_url}"}

                content = res.content
                # Guard against oversized files (max 15MB)
                if len(content) > 15 * 1024 * 1024:
                    return {"success": False, "error": "Downloaded file exceeds 15MB limit"}

                with open(safe_dest, "wb") as fp:
                    fp.write(content)

                # Also save copy in root of assets_dir only for unscoped assets (never duplicate flag/round vs flag/square)
                _style_scoped_prefixes = (
                    "flag/", "flags/", "streaming/", "ribbon/", "logo/", "network/", "studio/", "audio_codec/",
                )
                is_style_scoped = (
                    (rel_sub or "").lower().startswith(_style_scoped_prefixes)
                    or asset_name.replace("\\", "/").lower().startswith(_style_scoped_prefixes)
                )
                assets_base = os.path.normpath(os.path.abspath(str(self.assets_dir)))
                base_dest_str = os.path.normpath(os.path.join(assets_base, Path(asset_name).name))
                if (
                    not is_style_scoped
                    and base_dest_str.startswith(assets_base + os.sep)
                    and os.path.normpath(os.path.abspath(str(safe_dest))) != base_dest_str
                    and not os.path.exists(base_dest_str)
                ):
                    try:
                        with open(base_dest_str, "wb") as fp_base:
                            fp_base.write(content)
                    except Exception:
                        pass

                return {"success": True, "method": "downloaded", "path": str(safe_dest)}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error downloading {asset_name}: {e}")
            return {"success": False, "error": str(e)}

    async def import_default_images_from_github(self, overwrite: bool = False) -> Dict[str, Any]:
        """
        Download and extract official Kometa default images from upstream GitHub archive
        directly into Overlayfiles/dynamic_overlays/assets/ and defaults/images/.
        Provides real-time progress for UI display.
        """
        global _images_import_progress
        if _images_import_progress.get("is_running"):
            return {
                "success": False,
                "error": "Image import is already in progress.",
                "progress": dict(_images_import_progress)
            }

        import tarfile
        import urllib.request
        import shutil

        tar_url = "https://github.com/Kometa-Team/Kometa/archive/refs/heads/master.tar.gz"
        imported_count = 0
        updated_count = 0
        unchanged_count = 0
        outdated_count = 0
        dest_dirs = [self.assets_dir, self.defaults_dir / "images"]
        for d in dest_dirs:
            d.mkdir(parents=True, exist_ok=True)

        temp_tar_path = self.overlays_dir / "kometa_images_temp.tar.gz"

        _images_import_progress.update({
            "is_running": True,
            "phase": "downloading",
            "download_bytes": 0,
            "total_bytes": 0,
            "download_percent": 0.0,
            "extracted_count": 0,
            "processed_count": 0,
            "total_images": 0,
            "imported_count": 0,
            "updated_count": 0,
            "unchanged_count": 0,
            "outdated_count": 0,
            "extract_percent": 0.0,
            "overall_percent": 0.0,
            "message": "Connecting to GitHub archive...",
            "error": None
        })

        try:
            def _download_and_extract():
                nonlocal imported_count, updated_count, unchanged_count, outdated_count
                req = urllib.request.Request(tar_url, headers={"User-Agent": "Posterizarr"})
                with urllib.request.urlopen(req, timeout=180) as resp:
                    cl = resp.headers.get("Content-Length")
                    total_bytes = int(cl) if cl and cl.isdigit() else 0
                    _images_import_progress["total_bytes"] = total_bytes
                    _images_import_progress["message"] = "Downloading archive from GitHub..."

                    downloaded = 0
                    chunk_size = 1024 * 512  # 512 KB
                    with open(temp_tar_path, "wb") as out_tar:
                        while True:
                            chunk = resp.read(chunk_size)
                            if not chunk:
                                break
                            out_tar.write(chunk)
                            downloaded += len(chunk)
                            if total_bytes > 0:
                                pct = min(100.0, (downloaded / total_bytes) * 100.0)
                                overall = round(pct * 0.5, 1)
                                msg = f"Downloading archive: {downloaded // (1024*1024)} MB / {total_bytes // (1024*1024)} MB ({round(pct, 1)}%)"
                            else:
                                # Estimate ~230 MB for percentage calculation when GitHub omits Content-Length
                                est_bytes = 230 * 1024 * 1024
                                pct = min(99.0, (downloaded / est_bytes) * 100.0)
                                overall = round(pct * 0.5, 1)
                                msg = f"Downloading archive: {downloaded // (1024*1024)} MB (~{round(pct, 1)}%)..."

                            _images_import_progress.update({
                                "download_bytes": downloaded,
                                "download_percent": round(pct, 1),
                                "overall_percent": overall,
                                "message": msg
                            })

                _images_import_progress.update({
                    "phase": "extracting",
                    "download_percent": 100.0,
                    "overall_percent": 50.0,
                    "message": "Inspecting archive members..."
                })

                prefix = "defaults/overlays/images/"
                with tarfile.open(temp_tar_path, mode="r:gz") as tf:
                    members = [m for m in tf.getmembers() if m.isfile() and prefix in m.name]
                    total_members = len(members)
                    _images_import_progress["total_images"] = total_members

                    for idx, member in enumerate(members, 1):
                        rel_subpath = member.name.split(prefix, 1)[1].lstrip("/")
                        if not rel_subpath:
                            continue
                        extracted_f = tf.extractfile(member)
                        if extracted_f:
                            data = extracted_f.read()
                            wrote_file = False
                            changed_existing = False
                            for dest_root in dest_dirs:
                                dest_file = dest_root / rel_subpath
                                if dest_file.exists():
                                    try:
                                        if dest_file.read_bytes() == data:
                                            continue
                                    except OSError:
                                        pass
                                    changed_existing = True
                                    if not overwrite:
                                        continue
                                dest_file.parent.mkdir(parents=True, exist_ok=True)
                                with open(dest_file, "wb") as out_f:
                                    out_f.write(data)
                                wrote_file = True

                            if changed_existing:
                                if overwrite:
                                    updated_count += 1
                                else:
                                    outdated_count += 1
                            elif wrote_file:
                                imported_count += 1
                            else:
                                unchanged_count += 1

                        if idx % 20 == 0 or idx == total_members:
                            ext_pct = round((idx / total_members) * 100.0, 1) if total_members > 0 else 100.0
                            overall = round(50.0 + (ext_pct * 0.5), 1)
                            _images_import_progress.update({
                                "extracted_count": imported_count + updated_count,
                                "processed_count": idx,
                                "extract_percent": ext_pct,
                                "overall_percent": overall,
                                "imported_count": imported_count,
                                "updated_count": updated_count,
                                "unchanged_count": unchanged_count,
                                "outdated_count": outdated_count,
                                "message": f"Checked images: {idx} / {total_members} ({ext_pct}%)"
                            })

            await asyncio.to_thread(_download_and_extract)

            _images_import_progress.update({
                "is_running": False,
                "phase": "completed",
                "extracted_count": imported_count + updated_count,
                "processed_count": _images_import_progress.get("total_images", 0),
                "imported_count": imported_count,
                "updated_count": updated_count,
                "unchanged_count": unchanged_count,
                "outdated_count": outdated_count,
                "overall_percent": 100.0,
                "message": (
                    f"Checked {_images_import_progress.get('total_images', 0)} official images: "
                    f"{imported_count} added, {updated_count} updated, {unchanged_count} unchanged, "
                    f"{outdated_count} outdated."
                )
            })
            return {
                "success": True,
                "count": imported_count + updated_count,
                "imported_count": imported_count,
                "updated_count": updated_count,
                "unchanged_count": unchanged_count,
                "outdated_count": outdated_count,
                "total_images": _images_import_progress.get("total_images", 0),
                "message": _images_import_progress["message"]
            }
        except Exception as e:
            logger.error(f"[OverlayResolver] Error importing default images: {e}", exc_info=True)
            _images_import_progress.update({
                "is_running": False,
                "phase": "error",
                "error": str(e),
                "message": f"Error: {e}"
            })
            return {"success": False, "error": str(e), "count": 0, "extracted_count": 0}
        finally:
            if temp_tar_path.exists():
                try:
                    temp_tar_path.unlink()
                except Exception:
                    pass

    async def fetch_all_missing(self) -> Dict[str, Any]:
        """Fetch all fetchable missing assets in batch (with a second pass for newly uncovered dependencies)."""
        results = []
        attempted: Set[Tuple[str, str]] = set()

        for _ in range(2):
            analysis = self.scan_and_analyze_rules()
            readiness = analysis.get("readiness", {})
            assets = readiness.get("assets", [])

            pass_results = []
            for a in assets:
                if a.get("status") != "fetchable":
                    continue
                item_key = (str(a.get("category") or ""), str(a.get("name") or ""))
                if item_key in attempted:
                    continue
                attempted.add(item_key)
                res = await self.fetch_asset(
                    asset_name=a["name"],
                    category=a["category"],
                    custom_url=a.get("download_url")
                )
                entry = {"name": a["name"], "result": res}
                results.append(entry)
                pass_results.append(entry)

            if not pass_results or not any(r["result"].get("success") for r in pass_results):
                break

        # Re-run readiness check after downloads
        fresh_analysis = self.scan_and_analyze_rules()
        return {
            "downloaded_count": len([r for r in results if r["result"].get("success")]),
            "details": results,
            "readiness": fresh_analysis.get("readiness", {})
        }

    def get_config_content(self, filename: str = "config.yml") -> Dict[str, Any]:
        """Read raw text content of a config YAML file in Overlayfiles/kometa/configs/."""
        safe_path = self._resolve_config_path(filename)
        if not safe_path or not safe_path.exists():
            return {"success": False, "error": f"Config file not found: {filename}"}
        try:
            with open(safe_path, "r", encoding="utf-8-sig") as f:
                content = f.read()
            return {"success": True, "filename": safe_path.name, "content": content}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error reading {filename}: {e}")
            return {"success": False, "error": str(e)}

    def save_config_content(self, filename: str, content: str) -> Dict[str, Any]:
        """Validate YAML syntax, create a backup, and save text content."""
        safe_path = self._resolve_config_path(filename)
        if not safe_path:
            return {"success": False, "error": f"Invalid filename: {filename}"}
        try:
            parsed = yaml.safe_load(content)
        except Exception as ye:
            return {"success": False, "error": f"Invalid YAML syntax: {ye}"}

        # Extract and persist API keys if saving main config
        if isinstance(parsed, dict) and filename.lower() in ("config.yml", "config.yaml"):
            try:
                from dynamic_overlays_service import extract_kometa_api_keys, save_dynamic_overlays_settings
                extracted = extract_kometa_api_keys(parsed)
                if extracted:
                    save_dynamic_overlays_settings(extracted)
                    logger.info("[OverlayResolver] Extracted %d API key(s) on saving %s", len(extracted), filename)
            except Exception as ex:
                logger.warning(f"[OverlayResolver] Failed extracting API keys on save: {ex}")

        try:
            if safe_path.exists():
                backup_path = safe_path.with_suffix(f"{safe_path.suffix}.bak")
                shutil.copy2(safe_path, backup_path)

            with open(safe_path, "w", encoding="utf-8") as f:
                f.write(content)

            return {"success": True, "filename": safe_path.name, "message": "Saved successfully with backup created."}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error saving {filename}: {e}")
            return {"success": False, "error": str(e)}

    def delete_config_file(self, filename: str) -> Dict[str, Any]:
        """Safely delete a configuration or overlay YAML file from Overlayfiles/kometa/configs/."""
        safe_path = safe_resolve_overlay_path(self.configs_dir, filename, ALLOWED_CONFIG_EXTS)
        if not safe_path or not safe_path.exists():
            return {"success": False, "error": f"File not found: {filename}"}
        try:
            bak = safe_path.with_suffix(f"{safe_path.suffix}.deleted.bak")
            shutil.copy2(safe_path, bak)
            safe_path.unlink()
            return {"success": True, "filename": filename, "message": f"{filename} deleted (backup saved)."}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error deleting {filename}: {e}")
            return {"success": False, "error": str(e)}

    def remove_library_overlay(self, library_name: str, overlay_index: int, filename: str = "config.yml") -> Dict[str, Any]:
        """Remove an overlay rule at overlay_index from a library in config.yml."""
        safe_path = self._resolve_config_path(filename)
        if not safe_path or not safe_path.exists():
            return {"success": False, "error": f"Config file not found: {filename}"}
        try:
            with open(safe_path, "r", encoding="utf-8-sig") as f:
                data = yaml.safe_load(f) or {}

            libraries = data.get("libraries", {})
            if library_name not in libraries:
                return {"success": False, "error": f"Library '{library_name}' not found in {safe_path.name}"}

            overlay_files = libraries[library_name].get("overlay_files", [])
            if overlay_index < 0 or overlay_index >= len(overlay_files):
                return {"success": False, "error": f"Invalid overlay index {overlay_index}"}

            removed = overlay_files.pop(overlay_index)

            backup_path = safe_path.with_suffix(f"{safe_path.suffix}.bak")
            shutil.copy2(safe_path, backup_path)

            with open(safe_path, "w", encoding="utf-8") as f:
                yaml.dump(data, f, sort_keys=False, default_flow_style=False, allow_unicode=True)

            return {"success": True, "removed": removed, "remaining_count": len(overlay_files)}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error removing overlay from {library_name}: {e}")
            return {"success": False, "error": str(e)}

    def add_library_overlay(
        self,
        library_name: str,
        overlay_type: str,
        overlay_name: str,
        template_variables: Optional[Dict[str, Any]] = None,
        filename: str = "config.yml"
    ) -> Dict[str, Any]:
        """Add a new overlay rule (default or file) to a library in config.yml."""
        safe_path = self._resolve_config_path(filename)
        if not safe_path:
            return {"success": False, "error": f"Invalid config file path: {filename}"}
        try:
            data = {}
            if safe_path.exists():
                with open(safe_path, "r", encoding="utf-8-sig") as f:
                    data = yaml.safe_load(f) or {}

            if "libraries" not in data or not isinstance(data["libraries"], dict):
                data["libraries"] = {}
            if library_name not in data["libraries"] or not isinstance(data["libraries"][library_name], dict):
                data["libraries"][library_name] = {"overlay_files": []}

            if "overlay_files" not in data["libraries"][library_name] or not isinstance(data["libraries"][library_name]["overlay_files"], list):
                data["libraries"][library_name]["overlay_files"] = []

            new_rule = {}
            if overlay_type == "file":
                new_rule["file"] = overlay_name
            else:
                new_rule["default"] = overlay_name

            if template_variables:
                new_rule["template_variables"] = template_variables

            data["libraries"][library_name]["overlay_files"].append(new_rule)

            if safe_path.exists():
                backup_path = safe_path.with_suffix(f"{safe_path.suffix}.bak")
                shutil.copy2(safe_path, backup_path)

            with open(safe_path, "w", encoding="utf-8") as f:
                yaml.dump(data, f, sort_keys=False, default_flow_style=False, allow_unicode=True)

            return {"success": True, "added": new_rule}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error adding overlay to {library_name}: {e}")
            return {"success": False, "error": str(e)}

    def create_custom_png_overlay(
        self,
        library_name: str,
        image_filename: str,
        rule_name: Optional[str] = None,
        builder_level: str = "movie",
        artwork_type: str = "poster",
        horizontal_align: str = "left",
        vertical_align: str = "top",
        horizontal_offset: int = 30,
        vertical_offset: int = 30,
        scale_width: Optional[int] = None,
        scale_height: Optional[int] = None,
        fit_full_canvas: bool = False,
        config_filename: str = "config.yml",
    ) -> Dict[str, Any]:
        """Create a standalone YAML rule referencing a local custom image and attach it to a library."""
        clean_lib = str(library_name or "").strip()
        if not clean_lib:
            return {"success": False, "error": "Library name is required."}

        resolved_img = safe_resolve_overlay_path(self.assets_dir, image_filename, ALLOWED_IMAGE_EXTS)
        if not resolved_img or resolved_img.is_symlink() or not resolved_img.is_file():
            return {"success": False, "error": "Custom image file was not found in dynamic_overlays/assets/."}
        assets_root = self.assets_dir.resolve()
        resolved_real = resolved_img.resolve()
        if not resolved_real.is_relative_to(assets_root):
            return {"success": False, "error": "Invalid custom image path."}
        rel_image = resolved_real.relative_to(assets_root).as_posix()

        b_level = str(builder_level or "").strip().lower()
        if b_level not in ("", "movie", "show", "season", "episode", "all"):
            return {"success": False, "error": f"Invalid builder_level: {builder_level}"}

        art_type = str(artwork_type or "poster").strip().lower()
        if art_type not in ("poster", "backdrop", "both"):
            return {"success": False, "error": f"Invalid artwork_type: {artwork_type}"}

        h_align = str(horizontal_align or "left").strip().lower()
        v_align = str(vertical_align or "top").strip().lower()
        if h_align not in ("left", "center", "right") or v_align not in ("top", "center", "bottom"):
            return {"success": False, "error": "Invalid alignment value."}

        try:
            h_off = int(horizontal_offset)
            v_off = int(vertical_offset)
        except (TypeError, ValueError):
            return {"success": False, "error": "Offsets must be integers."}
        if not (-4000 <= h_off <= 4000 and -4000 <= v_off <= 4000):
            return {"success": False, "error": "Offsets must be between -4000 and 4000."}

        def _parse_scale(val: Any) -> Optional[int]:
            if val is None or val == "":
                return None
            iv = int(val)
            if not (1 <= iv <= 4000):
                raise ValueError("Scale out of range")
            return iv

        try:
            sw = _parse_scale(scale_width)
            sh = _parse_scale(scale_height)
        except (TypeError, ValueError):
            return {"success": False, "error": "Scale dimensions must be integers between 1 and 4000."}

        if fit_full_canvas:
            is_landscape = (b_level == "episode" or art_type == "backdrop")
            h_align, v_align = "left", "top"
            h_off, v_off = 0, 0
            sw = 1920 if is_landscape else 1000
            sh = 1080 if is_landscape else 1500

        raw_slug = str(rule_name or "").strip() or Path(rel_image).stem
        slug = re.sub(r"[^a-z0-9_-]+", "_", raw_slug.lower())
        slug = re.sub(r"_+", "_", slug).strip("_-")[:48] or "custom_overlay"

        self.configs_dir.mkdir(parents=True, exist_ok=True)
        yaml_path = None
        yaml_filename = ""
        for suffix_idx in range(1, 100):
            cand_name = f"custom_{slug}.yml" if suffix_idx == 1 else f"custom_{slug}_{suffix_idx}.yml"
            cand_path = safe_resolve_overlay_path(self.configs_dir, cand_name, ALLOWED_CONFIG_EXTS)
            if not cand_path:
                return {"success": False, "error": "Could not resolve safe YAML config filename."}
            if not cand_path.exists():
                yaml_path, yaml_filename = cand_path, cand_name
                break
            try:
                with open(cand_path, "r", encoding="utf-8-sig") as existing_fp:
                    existing_yaml = yaml.safe_load(existing_fp) or {}
                existing_overlays = existing_yaml.get("overlays") if isinstance(existing_yaml, dict) else {}
                same_file = False
                if isinstance(existing_overlays, dict):
                    for ov_block in existing_overlays.values():
                        ov_inner = ov_block.get("overlay") if isinstance(ov_block, dict) else None
                        if isinstance(ov_inner, dict) and str(ov_inner.get("file") or "").strip() == rel_image:
                            same_file = True
                            break
                if same_file:
                    yaml_path, yaml_filename = cand_path, cand_name
                    break
            except Exception:
                continue

        if not yaml_path:
            return {"success": False, "error": "Too many conflicting custom overlay rules with this name."}

        overlay_key = Path(yaml_filename).stem[len("custom_"):]
        yaml_payload = {
            "overlays": {
                overlay_key: {
                    "plex_all": True,
                    "overlay": {
                        "name": overlay_key,
                        "file": rel_image,
                        "horizontal_align": f"<<horizontal_align:{h_align}>>",
                        "vertical_align": f"<<vertical_align:{v_align}>>",
                        "horizontal_offset": f"<<horizontal_offset:{h_off}>>",
                        "vertical_offset": f"<<vertical_offset:{v_off}>>",
                        "scale_width": "<<scale_width:>>",
                        "scale_height": "<<scale_height:>>",
                    },
                }
            }
        }
        try:
            with open(yaml_path, "w", encoding="utf-8") as yf:
                yaml.dump(yaml_payload, yf, sort_keys=False, default_flow_style=False, allow_unicode=True)
            _YAML_MTIME_CACHE.pop(str(yaml_path.resolve()), None)
        except Exception as exc:
            logger.error(f"[OverlayResolver] Error writing custom overlay YAML {yaml_path}: {exc}")
            return {"success": False, "error": "Failed saving custom overlay YAML file."}

        template_vars: Dict[str, Any] = {
            "horizontal_align": h_align,
            "vertical_align": v_align,
            "horizontal_offset": h_off,
            "vertical_offset": v_off,
            "artwork_type": art_type,
        }
        if b_level:
            template_vars["builder_level"] = b_level
        if sw is not None:
            template_vars["scale_width"] = sw
        if sh is not None:
            template_vars["scale_height"] = sh

        add_res = self.add_library_overlay(
            clean_lib, "file", f"config/{yaml_filename}", template_vars, config_filename
        )
        cfg_resolved = self._resolve_config_path(config_filename)
        if cfg_resolved:
            _YAML_MTIME_CACHE.pop(str(cfg_resolved.resolve()), None)
        if add_res.get("success"):
            return {
                **add_res,
                "yaml_file": f"config/{yaml_filename}",
                "image_file": rel_image,
                "overlay_key": overlay_key,
            }
        return add_res

    def update_library_overlay(
        self,
        library_name: str,
        overlay_index: int,
        template_variables: Dict[str, Any],
        filename: str = "config.yml"
    ) -> Dict[str, Any]:
        """Update template variables for an existing overlay rule in a library."""
        safe_path = self._resolve_config_path(filename)
        if not safe_path or not safe_path.exists():
            return {"success": False, "error": f"Config file not found: {filename}"}
        try:
            with open(safe_path, "r", encoding="utf-8-sig") as f:
                data = yaml.safe_load(f) or {}

            libraries = data.get("libraries", {})
            if library_name not in libraries:
                return {"success": False, "error": f"Library '{library_name}' not found"}

            overlay_files = libraries[library_name].get("overlay_files", [])
            if overlay_index < 0 or overlay_index >= len(overlay_files):
                return {"success": False, "error": f"Invalid overlay index {overlay_index}"}

            target = overlay_files[overlay_index]
            target["template_variables"] = template_variables

            backup_path = safe_path.with_suffix(f"{safe_path.suffix}.bak")
            shutil.copy2(safe_path, backup_path)

            with open(safe_path, "w", encoding="utf-8") as f:
                yaml.dump(data, f, sort_keys=False, default_flow_style=False, allow_unicode=True)

            return {"success": True, "updated": target}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error updating overlay in {library_name}: {e}")
            return {"success": False, "error": str(e)}

    def add_library(self, library_name: str, filename: str = "config.yml") -> Dict[str, Any]:
        """Add a new library entry to config.yml (creates config if not exists)."""
        clean_name = library_name.strip()
        if not clean_name:
            return {"success": False, "error": "Library name cannot be empty."}

        safe_path = self._resolve_config_path(filename)
        if not safe_path:
            return {"success": False, "error": f"Invalid config file path: {filename}"}

        try:
            data = {}
            if safe_path.exists():
                with open(safe_path, "r", encoding="utf-8-sig") as f:
                    data = yaml.safe_load(f) or {}

            if "libraries" not in data or not isinstance(data["libraries"], dict):
                data["libraries"] = {}

            if clean_name in data["libraries"]:
                return {"success": False, "error": f"Library '{clean_name}' already exists."}

            data["libraries"][clean_name] = {"overlay_files": []}

            if safe_path.exists():
                backup_path = safe_path.with_suffix(f"{safe_path.suffix}.bak")
                shutil.copy2(safe_path, backup_path)

            with open(safe_path, "w", encoding="utf-8") as f:
                yaml.dump(data, f, sort_keys=False, default_flow_style=False, allow_unicode=True)

            return {"success": True, "library_name": clean_name}
        except Exception as e:
            logger.error(f"[OverlayResolver] Error adding library {clean_name}: {e}")
            return {"success": False, "error": str(e)}

    def remove_libraries(self, library_names: Union[str, List[str]], filename: str = "config.yml") -> Dict[str, Any]:
        """Remove one or more library entries from config.yml and sync visual config."""
        if isinstance(library_names, str):
            target_list = [library_names.strip()]
        else:
            target_list = [str(n).strip() for n in library_names if str(n).strip()]

        if not target_list:
            return {"success": False, "error": "No library specified for removal."}

        safe_path = self._resolve_config_path(filename)
        if not safe_path or not safe_path.exists():
            return {"success": False, "error": f"Config file not found: {filename}"}

        try:
            with open(safe_path, "r", encoding="utf-8-sig") as f:
                data = yaml.safe_load(f) or {}

            libraries = data.get("libraries", {})
            removed = []
            for name in target_list:
                # Exact or case-insensitive match
                matched_key = None
                if name in libraries:
                    matched_key = name
                else:
                    for k in libraries:
                        if k.lower() == name.lower():
                            matched_key = k
                            break
                if matched_key:
                    del data["libraries"][matched_key]
                    removed.append(matched_key)

            if not removed:
                return {"success": False, "error": f"None of the specified libraries {target_list} were found in {filename}."}

            backup_path = safe_path.with_suffix(f"{safe_path.suffix}.bak")
            shutil.copy2(safe_path, backup_path)

            with open(safe_path, "w", encoding="utf-8") as f:
                yaml.dump(data, f, sort_keys=False, default_flow_style=False, allow_unicode=True)

            # Also remove from dynamic_overlays_visual_config.json if present
            try:
                from dynamic_overlays_service import load_visual_config, save_visual_config
                vis_cfg = load_visual_config()
                if vis_cfg and "libraries" in vis_cfg:
                    vis_libs = vis_cfg["libraries"]
                    vis_changed = False
                    for rem_name in removed:
                        for vk in list(vis_libs.keys()):
                            if vk.lower() == rem_name.lower():
                                del vis_libs[vk]
                                vis_changed = True
                    if vis_changed:
                        save_visual_config(vis_cfg)
            except Exception as vis_err:
                logger.debug(f"[OverlayResolver] Error removing library from visual config: {vis_err}")

            return {
                "success": True,
                "removed_libraries": removed,
                "removed_count": len(removed),
                "removed_library": removed[0] if removed else None
            }
        except Exception as e:
            logger.error(f"[OverlayResolver] Error removing libraries {target_list}: {e}")
            return {"success": False, "error": str(e)}

    def remove_library(self, library_name: str, filename: str = "config.yml") -> Dict[str, Any]:
        """Remove a single library entry from config.yml."""
        return self.remove_libraries([library_name], filename)

    _STATUS_STATE_COLORS: Dict[str, str] = {
        "airing": "#27C24C",
        "returning": "#FFA500",
        "canceled": "#ED1F1F",
        "ended": "#FF0000",
    }

    @staticmethod
    def _normalize_status_state_key(raw: Any) -> Optional[str]:
        s = str(raw or "").strip().lower()
        if s == "airing":
            return "airing"
        if s in ("returning", "returning series", "continuing"):
            return "returning"
        if s == "ended":
            return "ended"
        if s in ("canceled", "cancelled"):
            return "canceled"
        return None

    @classmethod
    def _apply_status_layout_vars(cls, target_vars: Dict[str, Any], coords: Dict[str, Any]) -> None:
        """Apply positional and per-state Series Status variables without leaking generic text/font_color."""
        skip_keys = {"text", "font_color", "status_state"}
        for coord_k, coord_v in coords.items():
            if coord_v is None or coord_k in skip_keys:
                continue
            if coord_k.startswith("text_") and isinstance(coord_v, str) and not coord_v.strip():
                target_vars.pop(coord_k, None)
                continue
            target_vars[coord_k] = coord_v

        has_per_state_colors = any(
            str(coords.get(f"font_color_{st}") or "").strip() for st in cls._STATUS_STATE_COLORS
        )
        if has_per_state_colors:
            for st in cls._STATUS_STATE_COLORS:
                val = str(coords.get(f"font_color_{st}") or "").strip()
                if val:
                    target_vars[f"font_color_{st}"] = val
            target_vars.pop("font_color", None)
        elif str(coords.get("font_color") or "").strip():
            raw_fc = str(coords["font_color"]).strip()
            mapped_state = cls._normalize_status_state_key(
                coords.get("status_state") or coords.get("text")
            )
            if mapped_state:
                target_vars[f"font_color_{mapped_state}"] = raw_fc
                target_vars.pop("font_color", None)
            elif any(f"font_color_{st}" in target_vars for st in cls._STATUS_STATE_COLORS):
                for st in cls._STATUS_STATE_COLORS:
                    target_vars[f"font_color_{st}"] = raw_fc
                target_vars.pop("font_color", None)
            else:
                target_vars["font_color"] = raw_fc

        target_vars.pop("text", None)

    @staticmethod
    def _sync_alignment_vars(target_vars: Dict[str, Any], rule_name: str, coords: Dict[str, Any]) -> None:
        """Keep Kometa alignment keys in lockstep with the template type (languages use *_position; others use *_align)."""
        h_val = coords.get("horizontal_align") or coords.get("horizontal_position")
        v_val = coords.get("vertical_align") or coords.get("vertical_position")
        if rule_name in ("languages", "subtitle_languages"):
            if h_val:
                target_vars["horizontal_position"] = h_val
                target_vars["horizontal_align"] = h_val
            if v_val:
                target_vars["vertical_position"] = v_val
                target_vars["vertical_align"] = v_val
        else:
            if h_val:
                target_vars["horizontal_align"] = h_val
                target_vars.pop("horizontal_position", None)
            if v_val:
                target_vars["vertical_align"] = v_val
                target_vars.pop("vertical_position", None)

    def save_library_layout(
        self,
        library_name: str,
        layout_updates: Dict[str, Dict[str, Any]],
        filename: str = "config.yml",
        target_format: Optional[str] = None,
        media_type: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Updates positional variables (offsets, alignments) for overlay rules
        matching the keys in layout_updates (e.g. 'ratings', 'runtimes', 'status', 'resolution', 'network', 'languages').
        If config.yml or the library does not exist yet, initializes them safely.
        """
        safe_path = self._resolve_config_path(filename)
        if not safe_path:
            return {"success": False, "error": f"Invalid config file path: {filename}"}
        try:
            clean_lib_name = str(library_name).strip()
            if not clean_lib_name:
                return {"success": False, "error": "Library name cannot be empty."}

            data = {}
            if safe_path.exists():
                with open(safe_path, "r", encoding="utf-8-sig") as f:
                    data = yaml.safe_load(f) or {}

            libraries = data.setdefault("libraries", {})
            if clean_lib_name not in libraries or not isinstance(libraries[clean_lib_name], dict):
                libraries[clean_lib_name] = {"overlay_files": []}

            # Ensure media_type is kept accurate and updated
            eff_media_type = media_type
            if not eff_media_type:
                try:
                    from dynamic_overlays_service import get_media_server_library_type
                    eff_media_type = get_media_server_library_type(clean_lib_name)
                except Exception:
                    pass
            if not eff_media_type:
                if target_format in ("show_poster", "season_poster", "episode_card"):
                    eff_media_type = "show"
                elif target_format in ("movie_poster",):
                    eff_media_type = "movie"

            if eff_media_type in ("movie", "show"):
                libraries[clean_lib_name]["media_type"] = eff_media_type

            overlay_files = libraries[clean_lib_name].setdefault("overlay_files", [])
            if not isinstance(overlay_files, list):
                overlay_files = []
                libraries[clean_lib_name]["overlay_files"] = overlay_files
            asset_override_updates = layout_updates.get("asset_overrides")
            previous_asset_overrides = {}
            if isinstance(asset_override_updates, dict):
                try:
                    from dynamic_overlays_service import apply_asset_overrides_to_rules, load_visual_config
                    previous_asset_overrides = load_visual_config().get("libraries", {}).get(clean_lib_name, {}).get("asset_overrides", {})
                    apply_asset_overrides_to_rules(overlay_files, asset_override_updates, previous_asset_overrides)
                except Exception as asset_error:
                    logger.warning("[OverlayResolver] Could not apply selected asset overrides: %s", asset_error)
            if "rating" in layout_updates:
                single_update = layout_updates.get("rating")
                if not single_update or single_update.get("enabled") is False:
                    overlay_files[:] = [rule for rule in overlay_files if not (isinstance(rule, dict) and rule.get("default") == "single_rating")]
                for rule in overlay_files:
                    if isinstance(rule, dict) and any(name in str(rule.get("file") or "") for name in ("overlays_movies.yml", "overlays_tv.yml")):
                        rule.setdefault("template_variables", {})["audience_rating"] = False

            updated_count = 0
            matched_keys = set()
            age_rating_aliases = {
                "age_rating", "commonsense", "content_rating", "content_rating_de",
                "content_rating_us_movie", "content_rating_uk", "content_rating_au",
                "content_rating_nz", "content_rating_us_show"
            }

            # 1. Update existing matching overlay rules
            for rule in overlay_files:
                if not isinstance(rule, dict):
                    continue
                rule_default = str(rule.get("default") or "").strip()
                rule_file = str(rule.get("file") or "").strip()
                if not rule_default and not rule_file:
                    continue
                rule_name = (rule_default or rule_file).lower()
                if rule_name == "resolution" and target_format in ("movie_poster", "show_poster", "season_poster", "episode_card", "titlecard"):
                    target_resolution_level = {"movie_poster": "movie", "show_poster": "show", "season_poster": "season", "episode_card": "episode", "titlecard": "episode"}[target_format]
                    if (rule.get("template_variables") or {}).get("builder_level", "all") not in ("all", target_resolution_level):
                        continue
                if rule_name == "single_rating":
                    rule_name = "rating"
                if rule_name == "languages" and str((rule.get("template_variables") or {}).get("use_subtitles", False)).lower() in ("true", "1"):
                    rule_name = "subtitle_languages"
                is_res_rule = (
                    "overlays_movies.yml" in rule_name or
                    "overlays_tv.yml" in rule_name or
                    rule_name == "resolution"
                )
                matched_entries = []
                for key, coords in layout_updates.items():
                    if coords is None or coords.get("enabled") is False:
                        continue
                    key_lower = key.lower()
                    # Match e.g. "rating" <-> "ratings", "runtime" <-> "runtimes", "status", "resolution", "languages", age ratings
                    is_match = (
                        (key_lower == "resolution" and is_res_rule) or
                        key_lower == rule_name or
                        key_lower in rule_name or
                        rule_name in key_lower or
                        rule_name.startswith(key_lower) or
                        key_lower.startswith(rule_name) or
                        (key_lower in age_rating_aliases and any(cr in rule_name for cr in age_rating_aliases)) or
                        (key_lower in ("rating", "ratings") and "rating" in rule_name and not any(cr in rule_name for cr in age_rating_aliases)) or
                        (key_lower in ("runtime", "runtimes") and "runtime" in rule_name)
                    )
                    if key_lower in ("languages", "subtitle_languages") and rule_name in ("languages", "subtitle_languages"):
                        is_match = key_lower == rule_name
                    if key_lower in ("ribbon", "mediastinger") or rule_name in ("ribbon", "mediastinger"):
                        is_match = key_lower == rule_name
                    if is_match:
                        matched_entries.append((key, coords))
                        matched_keys.add(key)
                        if any(cr in rule_name for cr in age_rating_aliases):
                            for k in layout_updates:
                                if k.lower() in age_rating_aliases:
                                    matched_keys.add(k)
                        if "rating" in rule_name and not any(cr in rule_name for cr in age_rating_aliases):
                            for k in layout_updates:
                                if k.lower() in ("rating", "ratings"):
                                    matched_keys.add(k)
                        if "runtime" in rule_name:
                            for k in layout_updates:
                                if k.lower() in ("runtime", "runtimes"):
                                    matched_keys.add(k)
                        if is_res_rule:
                            matched_keys.add("resolution")

                if matched_entries:
                    vars_dict = rule.setdefault("template_variables", {})
                    if not isinstance(vars_dict, dict):
                        vars_dict = {}
                        rule["template_variables"] = vars_dict
                    best_key, best_coords = matched_entries[0]
                    for k, c in matched_entries:
                        if k.lower() == rule_name or (k.lower() == "resolution" and is_res_rule):
                            best_key, best_coords = k, c
                            break

                    # Check if layout_updates has rating and apply to overlays_movies.yml / overlays_tv.yml
                    if ("overlays_movies.yml" in rule_name or "overlays_tv.yml" in rule_name):
                        if "rating" in layout_updates:
                            r_coords = layout_updates.get("rating")
                            if r_coords and isinstance(r_coords, dict) and r_coords.get("enabled") is not False:
                                vars_dict["audience_rating"] = False
                                vars_dict["rating_horizontal_align"] = r_coords.get("horizontal_align", "center")
                                vars_dict["rating_horizontal_offset"] = int(r_coords.get("horizontal_offset", 375))
                                vars_dict["rating_vertical_align"] = r_coords.get("vertical_align", "bottom")
                                vars_dict["rating_vertical_offset"] = int(r_coords.get("vertical_offset", 0))
                                vars_dict["rating_text_vertical_offset"] = int(r_coords.get("vertical_offset", 0)) + 70
                                if r_coords.get("font_size"):
                                    vars_dict["rating_font_size"] = int(r_coords["font_size"])
                                if r_coords.get("font"):
                                    vars_dict["rating_font"] = str(r_coords["font"])
                            else:
                                vars_dict["audience_rating"] = False

                    # Check if layout_updates has ratings (Critic scores) and apply if critic ratings rule
                    if rule_name == "ratings" or "ratings.yml" in rule_name:
                        r_coords = layout_updates.get("ratings")
                        if r_coords and isinstance(r_coords, dict) and r_coords.get("enabled") is not False:
                            for coord_k, coord_v in r_coords.items():
                                if coord_v is not None:
                                    vars_dict[coord_k] = coord_v
                            self._sync_alignment_vars(vars_dict, rule_name, r_coords)
                            matched_keys.add("ratings")

                    if any(k.lower() == "resolution" for k, _ in matched_entries) and ("overlays_movies.yml" in rule_name or "overlays_tv.yml" in rule_name):
                        res_coords = next(c for k, c in matched_entries if k.lower() == "resolution")
                        if res_coords.get("mode") in ("banner", "badge", "corner_badge"):
                            if "overlays_tv.yml" in rule_name and target_format in ("episode_card", "titlecard"):
                                for flag in ("4K", "1080p", "720p"):
                                    vars_dict[flag] = False
                            elif "overlays_tv.yml" in rule_name and target_format in ("show_poster", "season_poster"):
                                vars_dict["4K_banner"] = False
                            else:
                                for flag in ("4K_banner", "1080p_banner", "720p_banner", "4K", "1080p", "720p"):
                                    vars_dict[flag] = False
                            updated_count += 1
                            continue
                        is_landscape_target = (target_format in ("episode_card", "titlecard", "backdrop", "background"))
                        is_banner = (not is_landscape_target) and bool(res_coords.get("mode") == "banner" or res_coords.get("banner_4k"))

                        if is_landscape_target and "overlays_tv.yml" in rule_name:
                            # For TV episode titlecards, update episode corner badge, preserving show poster 4K_banner!
                            vars_dict["4K"] = True
                            if "4K_banner" not in vars_dict:
                                vars_dict["4K_banner"] = True
                        else:
                            vars_dict["4K_banner"] = bool(is_banner)
                            vars_dict["4K"] = not is_banner

                        vars_dict["1080p"] = False
                        vars_dict["720p"] = False

                        if is_banner and not is_landscape_target:
                            vars_dict["horizontal_offset"] = 0
                            vars_dict["vertical_offset"] = 0
                            vars_dict["horizontal_align"] = "center"
                            vars_dict["vertical_align"] = "top"
                            vars_dict["back_color"] = "#00000000"
                        else:
                            h_al = res_coords.get("horizontal_align", "left")
                            v_al = res_coords.get("vertical_align", "top")
                            if is_landscape_target and h_al == "center" and not res_coords.get("horizontal_offset"):
                                h_al = "left"
                            vars_dict["horizontal_align"] = h_al
                            vars_dict["vertical_align"] = v_al
                            vars_dict["horizontal_offset"] = res_coords.get("horizontal_offset", 15)
                            vars_dict["vertical_offset"] = res_coords.get("vertical_offset", 15)
                            vars_dict["back_color"] = res_coords.get("back_color", "#00000099")
                            vars_dict["back_radius"] = int(res_coords.get("back_radius", 15))
                            vars_dict["back_width"] = int(res_coords.get("back_width", 260 if "tv" in rule_name else 245))
                            vars_dict["back_height"] = int(res_coords.get("back_height", 85 if "tv" in rule_name else 95))
                    elif best_key.lower() in ("runtime", "runtimes"):
                        for coord_k, coord_v in best_coords.items():
                            if coord_v is not None:
                                vars_dict[coord_k] = coord_v
                        if best_coords.get("font_size"):
                            vars_dict["font_size"] = int(best_coords["font_size"])
                        # In Kometa, back_width defines the container box width even when back_color is transparent.
                        # Preserve back_width if provided or present
                        if best_coords.get("back_width"):
                            vars_dict["back_width"] = int(best_coords["back_width"])
                        elif "back_width" not in vars_dict:
                            vars_dict["back_width"] = 205
                        self._sync_alignment_vars(vars_dict, rule_name, best_coords)
                    elif best_key.lower() == "status":
                        self._apply_status_layout_vars(vars_dict, best_coords)
                        self._sync_alignment_vars(vars_dict, rule_name, best_coords)
                    else:
                        for coord_k, coord_v in best_coords.items():
                            if coord_v is not None:
                                vars_dict[coord_k] = coord_v
                        self._sync_alignment_vars(vars_dict, rule_name, best_coords)
                    updated_count += 1

            # 2. For active dragged items that did not match an existing rule, append them safely
            has_res_file = any("overlays_movies.yml" in str(r.get("file") or "").lower() or "overlays_tv.yml" in str(r.get("file") or "").lower() for r in overlay_files if isinstance(r, dict))
            for key, coords in layout_updates.items():
                if key.lower() == "asset_overrides" or key in matched_keys or not coords:
                    continue
                key_lower = key.lower()
                # If resolution is already handled by custom overlay files, never append default: resolution
                if key_lower == "resolution" and has_res_file:
                    continue
                # Internal UI keys should NEVER be appended as overlay rules in config.yml
                if key_lower == "age_rating":
                    continue
                # If key is an age rating alias but an age rating rule is already configured, skip
                if key_lower in age_rating_aliases and any(any(cr in str(r.get("default") or r.get("file") or "").lower() for cr in age_rating_aliases) for r in overlay_files if isinstance(r, dict)):
                    continue
                if key_lower == "status":
                    clean_vars = {}
                    self._apply_status_layout_vars(clean_vars, {k: v for k, v in coords.items() if v is not None})
                else:
                    clean_vars = {k: v for k, v in coords.items() if v is not None}
                if clean_vars:
                    target_level = {
                        "movie_poster": "movie", "show_poster": "show", "season_poster": "season",
                        "episode_card": "episode", "titlecard": "episode", "backdrop": "all", "background": "all"
                    }.get(target_format)
                    if target_level:
                        clean_vars.setdefault("builder_level", target_level)
                    def_key = "languages" if key_lower == "subtitle_languages" else ("single_rating" if key_lower == "rating" else ("runtimes" if key_lower == "runtime" else key))
                    if key_lower == "subtitle_languages":
                        clean_vars["use_subtitles"] = True
                    if def_key == "languages":
                        clean_vars.setdefault("final_name", "text(<<final_text>>)")
                        clean_vars.setdefault("font_color", "#FFFFFF")
                    elif def_key == "runtimes":
                        clean_vars.setdefault("back_width", 205)
                        clean_vars.setdefault("back_color", "#00000000")
                    self._sync_alignment_vars(clean_vars, "subtitle_languages" if key_lower == "subtitle_languages" else def_key, clean_vars)
                    overlay_files.append({
                        "default": def_key,
                        "template_variables": clean_vars
                    })
                    matched_keys.add(key)
                    updated_count += 1

            # Remove any orphan/duplicate default: resolution rules if custom files are used
            if has_res_file:
                cleaned_files = [r for r in overlay_files if not (isinstance(r, dict) and r.get("default") == "resolution" and (r.get("template_variables") or {}).get("mode") not in ("banner", "badge", "corner_badge"))]
                overlay_files.clear()
                overlay_files.extend(cleaned_files)

            resolution_update = layout_updates.get("resolution")
            if isinstance(resolution_update, dict) and resolution_update.get("mode") in ("banner", "badge", "corner_badge"):
                target_level = {"movie_poster": "movie", "show_poster": "show", "season_poster": "season", "episode_card": "episode", "titlecard": "episode"}.get(target_format, "all")
                native_rule = next((rule for rule in overlay_files if isinstance(rule, dict) and rule.get("default") == "resolution" and (rule.get("template_variables") or {}).get("builder_level", "all") in (target_level, "all")), None)
                if native_rule is None:
                    native_rule = {"default": "resolution", "template_variables": {"builder_level": target_level}}
                    overlay_files.append(native_rule)
                    updated_count += 1
                native_variables = native_rule.setdefault("template_variables", {})
                native_variables.update({key: value for key, value in resolution_update.items() if value is not None})
                native_variables["mode"] = "corner_badge" if resolution_update["mode"] == "badge" else resolution_update["mode"]
                self._sync_alignment_vars(native_variables, "resolution", resolution_update)

            # Check if Critic & Audience ratings are enabled for this library.
            # If ratings is explicitly null/disabled in layout_updates, OR not enabled in visual badges, purge orphan default: ratings rules!
            has_critic_enabled = False
            try:
                from dynamic_overlays_service import load_visual_config
                vis_cfg = load_visual_config() or {}
                vis_libs_map = vis_cfg.get("libraries") if isinstance(vis_cfg, dict) else {}
                if isinstance(vis_libs_map, dict) and clean_lib_name in vis_libs_map:
                    lib_badges = vis_libs_map[clean_lib_name].get("badges", {})
                    has_critic_enabled = bool(
                        lib_badges.get("critic_rating", {}).get("enabled") or
                        (lib_badges.get("rating", {}).get("source") == "ratings" and lib_badges.get("rating", {}).get("enabled"))
                    )
                else:
                    # Fallback to config.yml state when visual_config.json is stale or missing this library
                    has_critic_enabled = any(
                        isinstance(r, dict) and (r.get("default") == "ratings" or "ratings.yml" in str(r.get("file") or "").lower())
                        for r in overlay_files
                    )
            except Exception:
                has_critic_enabled = any(
                    isinstance(r, dict) and (r.get("default") == "ratings" or "ratings.yml" in str(r.get("file") or "").lower())
                    for r in overlay_files
                )

            ratings_update_val = layout_updates.get("ratings")
            if isinstance(ratings_update_val, dict) and ratings_update_val.get("enabled") is not False:
                has_critic_enabled = True
            ratings_explicitly_disabled = (
                "ratings" in layout_updates and (
                    ratings_update_val is None or
                    (isinstance(ratings_update_val, dict) and ratings_update_val.get("enabled") is False)
                )
            )
            if ratings_explicitly_disabled or not has_critic_enabled:
                cleaned_ratings = [
                    r for r in overlay_files
                    if not (isinstance(r, dict) and (r.get("default") == "ratings" or "ratings.yml" in str(r.get("file") or "").lower()))
                ]
                overlay_files.clear()
                overlay_files.extend(cleaned_ratings)

            if isinstance(asset_override_updates, dict):
                try:
                    from dynamic_overlays_service import apply_asset_overrides_to_rules
                    apply_asset_overrides_to_rules(overlay_files, asset_override_updates, previous_asset_overrides)
                except Exception as asset_error:
                    logger.warning("[OverlayResolver] Could not apply selected asset overrides to generated rules: %s", asset_error)

            if safe_path.exists():
                backup_path = safe_path.with_suffix(f"{safe_path.suffix}.bak")
                shutil.copy2(safe_path, backup_path)

            # Persist modified configuration data to config.yml across all active project locations
            target_configs = [safe_path]
            candidate_dirs = [
                self.project_root / "Overlayfiles" / "dynamic_overlays" / "configs",
                PROJECT_ROOT / "Overlayfiles" / "dynamic_overlays" / "configs",
                Path("/config/Overlayfiles/dynamic_overlays/configs"),
                Path("/app/Overlayfiles/dynamic_overlays/configs"),
            ]
            for candidate_dir in candidate_dirs:
                if candidate_dir.exists():
                    cand_file = candidate_dir / filename
                    resolved_cand = cand_file.resolve()
                    if resolved_cand not in [t.resolve() for t in target_configs if t.exists()]:
                        target_configs.append(cand_file)

            for cfg_path in target_configs:
                try:
                    cfg_path.parent.mkdir(parents=True, exist_ok=True)
                    with open(cfg_path, "w", encoding="utf-8") as f:
                        yaml.dump(data, f, default_flow_style=False, sort_keys=False, allow_unicode=True)
                except Exception as save_err:
                    logger.debug(f"[OverlayResolver] Config sync notice for {cfg_path}: {save_err}")

            # Synchronize layout updates back to visual configuration JSON from authoritative config.yml so both stay in lockstep
            vis_data = {}
            try:
                from dynamic_overlays_service import parse_config_yml_to_visual, load_visual_config
                vis_data = parse_config_yml_to_visual(safe_path, auto_seed=False)
                if not isinstance(vis_data, dict) or not vis_data.get("libraries"):
                    vis_data = load_visual_config()
            except Exception:
                try:
                    from dynamic_overlays_service import load_visual_config
                    vis_data = load_visual_config()
                except Exception:
                    vis_data = {}

            try:
                vis_libs = vis_data.setdefault("libraries", {})
                if isinstance(asset_override_updates, dict):
                    from dynamic_overlays_service import _normalize_asset_overrides
                    vis_library = vis_libs.setdefault(clean_lib_name, {"media_type": eff_media_type or "movie", "badges": {}})
                    vis_library["asset_overrides"] = _normalize_asset_overrides(asset_override_updates)
                if clean_lib_name in vis_libs:
                    if eff_media_type in ("movie", "show"):
                        vis_libs[clean_lib_name]["media_type"] = eff_media_type
                if clean_lib_name in vis_libs and "badges" in vis_libs[clean_lib_name]:
                    b = vis_libs[clean_lib_name]["badges"]
                    badge_map = {
                        "languages": "audio_languages",
                        "audio_languages": "audio_languages",
                        "subtitle_languages": "subtitle_languages",
                        "aspect": "aspect",
                        "studio": "studio",
                        "streaming": "streaming",
                        "ribbon": "ribbon",
                        "mediastinger": "mediastinger",
                        "runtimes": "runtime",
                        "runtime": "runtime",
                        "status": "status",
                        "resolution": "resolution",
                        "network": "network",
                        "anime": "anime",
                        "commonsense": "age_rating",
                        "content_rating_de": "age_rating",
                        "content_rating_us_movie": "age_rating",
                        "content_rating_uk": "age_rating",
                        "content_rating_au": "age_rating",
                        "content_rating_nz": "age_rating",
                        "content_rating_us_show": "age_rating",
                        "age_rating": "age_rating"
                    }
                    for l_key, l_coords in layout_updates.items():
                        target_badge = badge_map.get(l_key.lower())
                        if target_badge and target_badge not in b and target_badge in (
                            "ribbon", "mediastinger", "streaming", "aspect", "studio", "subtitle_languages"
                        ):
                            b[target_badge] = {"enabled": True}
                        if target_badge and target_badge in b and isinstance(l_coords, dict):
                            if "horizontal_offset" in l_coords:
                                b[target_badge]["offset_x"] = int(l_coords["horizontal_offset"])
                            if "vertical_offset" in l_coords:
                                b[target_badge]["offset_y"] = int(l_coords["vertical_offset"])
                            if "horizontal_align" in l_coords and "vertical_align" in l_coords:
                                b[target_badge]["position"] = f"{l_coords['vertical_align']}-{l_coords['horizontal_align']}"
                            if "font_size" in l_coords and l_coords["font_size"]:
                                b[target_badge]["font_size"] = int(l_coords["font_size"])
                            if "font" in l_coords:
                                b[target_badge]["font"] = str(l_coords["font"])
                            if l_key.lower() == "status":
                                colors = b[target_badge].setdefault("colors", dict(self._STATUS_STATE_COLORS))
                                states = b[target_badge].setdefault("states", {st: True for st in self._STATUS_STATE_COLORS})
                                texts = b[target_badge].setdefault("texts", {st: "" for st in self._STATUS_STATE_COLORS})
                                has_state_colors = any(
                                    str(l_coords.get(f"font_color_{st}") or "").strip()
                                    for st in self._STATUS_STATE_COLORS
                                )
                                if has_state_colors:
                                    for st in self._STATUS_STATE_COLORS:
                                        fc = str(l_coords.get(f"font_color_{st}") or "").strip()
                                        if fc:
                                            colors[st] = fc
                                elif str(l_coords.get("font_color") or "").strip():
                                    raw_fc = str(l_coords["font_color"]).strip()
                                    mapped = self._normalize_status_state_key(
                                        l_coords.get("status_state") or l_coords.get("text")
                                    )
                                    if mapped:
                                        colors[mapped] = raw_fc
                                    else:
                                        for st in self._STATUS_STATE_COLORS:
                                            colors[st] = raw_fc
                                for st in self._STATUS_STATE_COLORS:
                                    if isinstance(l_coords.get(f"use_{st}"), bool):
                                        states[st] = l_coords[f"use_{st}"]
                                    if f"text_{st}" in l_coords:
                                        texts[st] = str(l_coords.get(f"text_{st}") or "").strip()
                            if l_key.lower() == "ribbon":
                                r_style = str(l_coords.get("style") or "").strip().lower()
                                if r_style in ("yellow", "red", "black", "gray"):
                                    b[target_badge]["style"] = r_style
                            if l_key.lower() == "mediastinger":
                                if l_coords.get("back_color") is not None:
                                    b[target_badge]["back_color"] = str(l_coords["back_color"])
                                if l_coords.get("back_width") is not None:
                                    b[target_badge]["back_width"] = int(l_coords["back_width"])
                                if l_coords.get("back_height") is not None:
                                    b[target_badge]["back_height"] = int(l_coords["back_height"])
                            if l_key.lower() == "resolution":
                                if l_coords.get("mode") == "banner" or l_coords.get("banner_4k"):
                                    b[target_badge]["banner_4k"] = True
                                    b[target_badge]["mode"] = "banner"
                                elif l_coords.get("mode") == "corner_badge":
                                    b[target_badge]["banner_4k"] = False
                                    b[target_badge]["mode"] = "corner_badge"
                                    if "back_color" in l_coords:
                                        b[target_badge]["back_color"] = l_coords["back_color"]
                                    if "back_radius" in l_coords:
                                        b[target_badge]["back_radius"] = int(l_coords["back_radius"])
                                    if "back_width" in l_coords:
                                        b[target_badge]["back_width"] = int(l_coords["back_width"])
                                    if "back_height" in l_coords:
                                        b[target_badge]["back_height"] = int(l_coords["back_height"])

                    try:
                        from dynamic_overlays_service import save_visual_config
                        save_visual_config(vis_data)
                    except Exception as s_err:
                        logger.warning(f"[OverlayResolver] Error saving visual config: {s_err}")
            except Exception as vis_err:
                logger.warning(f"[OverlayResolver] Could not sync layout updates to visual config: {vis_err}")

            return {
                "success": True,
                "library_name": clean_lib_name,
                "updated_rules_count": updated_count,
                "total_rules": len(overlay_files)
            }
        except Exception as e:
            logger.error(f"[OverlayResolver] Error saving layout to {library_name}: {e}")
            return {"success": False, "error": str(e)}




# ==============================================================================
# CONFIG-DRIVEN DYNAMIC OVERLAY ENGINE (KOMETA COMPATIBLE)
# ==============================================================================
# HONOR & ATTRIBUTION:
# The OverlayConfigEngine implements configuration parsing, template substitution,
# dynamic queue slots, and rule matching designed by the Kometa Project (formerly PMM)
# created by meisnate12 and the Kometa team (licensed under the MIT License).
# ==============================================================================

def _kometa_replace_var(input_item: Any, search_dicts: List[Dict[str, Any]]) -> Any:
    if not isinstance(search_dicts, list):
        search_dicts = [search_dicts]
    return_item = input_item
    for _ in range(6):
        pass_start = return_item
        for search_dict in search_dicts:
            if not isinstance(search_dict, dict):
                continue
            for rk, rv in search_dict.items():
                if rv is None:
                    continue
                rk_str = str(rk)
                if "<<" in rk_str or ">>" in rk_str:
                    continue
                token = f"<<{rk_str}>>"
                if token == str(return_item):
                    return_item = rv
                elif token in str(return_item):
                    return_item = str(return_item).replace(token, str(rv))
        if return_item == pass_start or not isinstance(return_item, str) or "<<" not in return_item:
            break
    return return_item


def _kometa_substitute_vars_deep(data: Any, search_dicts: List[Dict[str, Any]]) -> Any:
    cur = data
    for _ in range(6):
        prev = cur
        if isinstance(cur, dict):
            res = {}
            for k, v in cur.items():
                new_k = _kometa_replace_var(k, search_dicts)
                new_v = _kometa_substitute_vars_deep(v, search_dicts)
                res[new_k] = new_v
            cur = res
        elif isinstance(cur, list):
            cur = [_kometa_substitute_vars_deep(item, search_dicts) for item in cur]
        elif isinstance(cur, str):
            cur = _kometa_replace_var(cur, search_dicts)
        if cur == prev or not str(cur).count("<<"):
            break
    return cur


def _kometa_evaluate_conditionals(
    conditionals: Dict[str, Any],
    variables: Dict[str, Any],
    defaults: Dict[str, Any]
) -> Dict[str, Any]:
    resolved = {}
    for con_key, con_def in conditionals.items():
        if not isinstance(con_def, dict):
            continue
        # Kometa modules/meta.py line 378: If variable was explicitly supplied by user, retain it
        if con_key in variables and variables[con_key] is not None and str(variables[con_key]) != "":
            resolved[con_key] = variables[con_key]
            continue
        cond_list = con_def.get("conditions", [])
        if isinstance(cond_list, dict):
            cond_list = [cond_list]
        found = False
        for condition in cond_list:
            if not isinstance(condition, dict) or "value" not in condition:
                continue
            passed = True
            for var_key, expected_val in condition.items():
                if var_key == "value":
                    continue
                clean_k = _kometa_replace_var(var_key, [variables, defaults, resolved])
                clean_exp = _kometa_replace_var(expected_val, [variables, defaults, resolved])

                if clean_k.endswith(".exists"):
                    target_k = clean_k[:-7]
                    should_exist = str(clean_exp).lower() in ("true", "1", "yes")
                    if target_k.startswith("use_"):
                        exists = target_k in variables and variables[target_k] not in (None, "")
                    else:
                        exists = target_k in variables and variables[target_k] not in (None, "", False)
                    if should_exist != exists:
                        passed = False
                        break
                elif clean_k.endswith(".not"):
                    target_k = clean_k[:-4]
                    val = variables.get(target_k, defaults.get(target_k, resolved.get(target_k)))
                    if isinstance(clean_exp, list):
                        if val in clean_exp:
                            passed = False
                            break
                    elif str(val) == str(clean_exp):
                        passed = False
                        break
                else:
                    target_k = clean_k
                    val = variables.get(target_k, defaults.get(target_k, resolved.get(target_k)))
                    if isinstance(clean_exp, list):
                        if isinstance(val, list):
                            if not any(x in clean_exp for x in val):
                                passed = False
                                break
                        elif val not in clean_exp and str(val) not in [str(x) for x in clean_exp]:
                            passed = False
                            break
                    else:
                        if isinstance(val, list):
                            if clean_exp not in val and str(clean_exp) not in [str(x) for x in val]:
                                passed = False
                                break
                        elif str(val) != str(clean_exp):
                            passed = False
                            break
            if passed:
                val = condition["value"]
                resolved[con_key] = _kometa_replace_var(val, [variables, defaults, resolved])
                found = True
                break
        if not found and "default" in con_def:
            def_val = con_def["default"]
            resolved[con_key] = _kometa_replace_var(def_val, [variables, defaults, resolved])
    return resolved


class OverlayConfigEngine:
    """
    Config-driven overlay resolution engine.
    Parses Kometa default YAMLs, custom overlay files, and user template_variables.
    Evaluates item metadata against rules, resolves groups/weights/suppress/queues,
    and produces ready-to-render layer dictionaries for DynamicOverlayCompositor.
    """
    def __init__(self, project_root: Path):
        self.project_root = Path(project_root)
        if (
            self.project_root.name.lower() in ("dynamic_overlays", "kometa")
            or (self.project_root / "defaults").exists()
            or (self.project_root / "configs").exists()
        ):
            self.overlays_dir = self.project_root
        else:
            self.overlays_dir = self.project_root / "Overlayfiles" / "dynamic_overlays"
            if not self.overlays_dir.exists():
                legacy = self.project_root / "Overlayfiles" / "kometa"
                if legacy.exists():
                    self.overlays_dir = legacy
        self.kometa_dir = self.overlays_dir
        self.defaults_dir = self.overlays_dir / "defaults"
        self.configs_dir = self.overlays_dir / "configs"
        self.assets_dir = self.overlays_dir / "assets"
        self.fonts_dir = self.overlays_dir / "fonts"
        self._missing_templates_warned = False

        # Multi-root resolution: Collect all viable base candidate directories across Docker, project, and config
        self.candidate_roots: List[Path] = []
        raw_roots = [self.project_root, PROJECT_ROOT, Path("/app"), Path("/config")]
        app_data = os.environ.get("APP_DATA")
        if app_data:
            raw_roots.append(Path(app_data))
        for r in raw_roots:
            if r and Path(r).exists() and Path(r) not in self.candidate_roots:
                self.candidate_roots.append(Path(r))

        self.candidate_font_dirs: List[Path] = [self.fonts_dir]
        for cr in self.candidate_roots:
            for sub in [
                cr / "Overlayfiles" / "dynamic_overlays" / "fonts",
                cr / "Overlayfiles" / "kometa" / "fonts",
                cr / "Overlayfiles" / "dynamic_overlays" / "configs" / "fonts",
                cr / "Overlayfiles" / "kometa" / "configs" / "fonts",
                cr / "Overlayfiles" / "fonts",
                cr / "Overlayfiles",
                cr / "fonts",
            ]:
                if sub not in self.candidate_font_dirs:
                    self.candidate_font_dirs.append(sub)
        if Path("/usr/share/fonts/custom") not in self.candidate_font_dirs:
            self.candidate_font_dirs.append(Path("/usr/share/fonts/custom"))

        # Bare <root>/assets is deliberately excluded: in Docker PROJECT_ROOT is "/" and /assets is the media asset mount.
        # Keep self.assets_dir first even if it has not been created yet so on-demand assets never target configs/.
        self.candidate_asset_dirs: List[Path] = [self.assets_dir]
        for cr in self.candidate_roots:
            for sub in [
                cr / "Overlayfiles" / "dynamic_overlays" / "assets",
                cr / "Overlayfiles" / "kometa" / "assets",
                cr / "Overlayfiles" / "dynamic_overlays" / "defaults" / "images",
                cr / "Overlayfiles" / "kometa" / "defaults" / "images",
                cr / "defaults" / "images",
                cr / "Overlayfiles" / "dynamic_overlays" / "configs",
                cr / "Overlayfiles" / "kometa" / "configs",
            ]:
                if sub.exists() and sub not in self.candidate_asset_dirs:
                    self.candidate_asset_dirs.append(sub)
        if self.defaults_dir.exists() and (self.defaults_dir / "images").exists():
            defaults_images_dir = self.defaults_dir / "images"
            if defaults_images_dir not in self.candidate_asset_dirs:
                self.candidate_asset_dirs.append(defaults_images_dir)
        if BUNDLED_ASSETS_DIR.exists() and BUNDLED_ASSETS_DIR not in self.candidate_asset_dirs:
            self.candidate_asset_dirs.append(BUNDLED_ASSETS_DIR)

        # Keep self.defaults_dir first even if it does not exist yet so later imports are picked up without restart.
        self.candidate_default_dirs: List[Path] = [self.defaults_dir]
        for cr in self.candidate_roots:
            for sub in [
                cr / "Overlayfiles" / "dynamic_overlays" / "defaults",
                cr / "Overlayfiles" / "kometa" / "defaults",
                cr / "defaults"
            ]:
                if sub.exists() and sub not in self.candidate_default_dirs:
                    self.candidate_default_dirs.append(sub)

    @property
    def templates(self) -> Dict[str, Any]:
        # Read on demand: the engine is cached per process and templates.yml can be imported later.
        for default_dir in self.candidate_default_dirs:
            data = load_cached_yaml_file(default_dir / "templates.yml")
            templates = data.get("templates") if isinstance(data, dict) else None
            if isinstance(templates, dict) and templates:
                self._missing_templates_warned = False
                return templates
        if not self._missing_templates_warned:
            self._missing_templates_warned = True
            logger.warning(
                "[OverlayConfigEngine] defaults/templates.yml was not found in %s; falling back to built-in 'standard' template. "
                "Run 'Import Default Templates' or 'Fetch All Missing' in Dynamic Overlays -> Assets & Defaults.",
                self.defaults_dir,
            )
        return {"standard": copy.deepcopy(BUILTIN_STANDARD_TEMPLATE)}

    def resolve_custom_flag_path(self, language_tag: Optional[str], style: str = "round") -> Optional[Path]:
        """Resolve an optional user-provided custom flag override in assets/flag/custom/."""
        raw_tag = str(language_tag or "").strip().lower().replace("_", "-")
        if not raw_tag or any(ch in raw_tag for ch in ("/", "\\", "..", "\x00")):
            return None
        tag = normalize_language_tag(raw_tag) or raw_tag
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", tag):
            return None

        flag_style = "round" if str(style or "round").strip().lower() == "round" else "square"
        exts = (".png", ".webp", ".jpg", ".jpeg")
        target_names = {f"{tag}{ext}" for ext in exts}
        for base_asset_dir in self.candidate_asset_dirs:
            for family in ("flag", "flags"):
                custom_root = base_asset_dir / family / "custom"
                if not custom_root.exists() or not custom_root.is_dir():
                    continue
                for search_dir in (custom_root / flag_style, custom_root):
                    if not search_dir.exists() or not search_dir.is_dir():
                        continue
                    for ext in exts:
                        candidate = search_dir / f"{tag}{ext}"
                        if candidate.is_file():
                            return candidate
                    try:
                        for entry in search_dir.iterdir():
                            if entry.is_file() and entry.name.lower() in target_names:
                                return entry
                    except Exception:
                        pass
        return None

    def resolve_image_path(self, raw_path: Optional[str]) -> Optional[Path]:
        if not raw_path or str(raw_path).startswith("text(") or str(raw_path).startswith("blur("):
            return None
        p_str = str(raw_path).strip()
        if p_str.startswith(("http://", "https://")):
            remote_path = urllib.parse.urlparse(p_str).path
            flag_path = re.search(r"(?:^|/)(flags?/(?:round|square)/[^/]+)$", remote_path, re.I)
            p_str = flag_path[1] if flag_path else Path(remote_path).name
        # Clean extension
        if not p_str.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
            p_str = f"{p_str}.png"

        if os.path.isabs(p_str):
            req_norm = os.path.normpath(os.path.abspath(p_str))
            for allowed_dir in [*self.candidate_asset_dirs, self.assets_dir]:
                base_norm = os.path.normpath(os.path.abspath(str(allowed_dir)))
                if req_norm.startswith(base_norm + os.sep) and os.path.isfile(req_norm):
                    return Path(req_norm)

        stem = Path(p_str).stem.lower()
        flag_aliases = FLAG_CODE_ALIASES
        target_name = Path(p_str).name.lower()
        target_name_with_ext = target_name if target_name.endswith((".png", ".jpg", ".jpeg", ".webp")) else f"{target_name}.png"

        scoped_flag = re.search(r"(?:^|/)(flags?)/(round|square)/([^/]+)$", p_str.replace("\\", "/"), re.I)
        if scoped_flag:
            if os.path.isabs(p_str):
                req_norm = os.path.normpath(os.path.abspath(p_str))
                for allowed_dir in [*self.candidate_asset_dirs, self.assets_dir]:
                    base_norm = os.path.normpath(os.path.abspath(str(allowed_dir)))
                    if req_norm.startswith(base_norm + os.sep) and os.path.isfile(req_norm):
                        return Path(req_norm)
            flag_style = scoped_flag[2].lower()
            filenames = [scoped_flag[3]]
            if stem in flag_aliases:
                filenames.append(f"{flag_aliases[stem]}.png")
            for base_asset_dir in self.candidate_asset_dirs:
                for family in ("flag", "flags"):
                    for filename in filenames:
                        candidate = base_asset_dir / family / flag_style / filename
                        if candidate.is_file():
                            return candidate
            official_url = resolve_official_kometa_image_url(f"flag/{flag_style}/{filenames[-1]}")
            if official_url:
                return self.assets_dir / "flag" / flag_style / Path(official_url).name
            return None

        is_ribbon_subpath = p_str.replace("\\", "/").lower().startswith("ribbon/")
        if ("/" in p_str or "\\" in p_str) and not os.path.isabs(p_str):
            rel_posix = p_str.replace("\\", "/").lstrip("/")
            if rel_posix.lower().startswith("overlayfiles/"):
                for cr in self.candidate_roots:
                    overlayfiles_root = (cr / "Overlayfiles").resolve()
                    cand_root = (cr / rel_posix).resolve()
                    if cand_root.is_relative_to(overlayfiles_root) and cand_root.is_file():
                        return cand_root
                dyn_prefix = "overlayfiles/dynamic_overlays/"
                if rel_posix.lower().startswith(dyn_prefix):
                    overlays_root = self.overlays_dir.resolve()
                    cand_dyn = (self.overlays_dir / rel_posix[len(dyn_prefix):]).resolve()
                    if cand_dyn.is_relative_to(overlays_root) and cand_dyn.is_file():
                        return cand_dyn
            rel_parent = str(PurePosixPath(rel_posix).parent)
            rel_name = PurePosixPath(rel_posix).name.lower()
            for base_asset_dir in self.candidate_asset_dirs:
                cand1 = base_asset_dir / rel_posix
                if cand1.exists():
                    return cand1
                parent_dir = base_asset_dir if rel_parent in ("", ".") else (base_asset_dir / rel_parent)
                if parent_dir.exists() and parent_dir.is_dir():
                    try:
                        for f in parent_dir.iterdir():
                            if f.is_file() and f.name.lower() in (rel_name, target_name_with_ext):
                                return f
                    except Exception:
                        pass
            if is_ribbon_subpath:
                official_url = resolve_official_kometa_image_url(p_str)
                if official_url:
                    target_sub = official_url[len(KOMETA_IMAGES_RAW) + 1:] if official_url.startswith(f"{KOMETA_IMAGES_RAW}/") else Path(p_str).name
                    return self.assets_dir / target_sub
                return None

        sub_dirs = [
            "",
            "flag/square", "flags/square", "flag/round", "flags/round",
            "resolution", "rating", "cr", "audio_codec",
            "audio_codec/compact", "audio_codec/standard",
            "network", "network/color", "network/white",
            "studio", "studio/standard", "studio/bigger",
            "streaming", "streaming/color", "streaming/white",
            "ribbon", "ribbon/red", "ribbon/black", "ribbon/yellow", "ribbon/gray",
            "logo/square", "logo/round"
        ]

        for base_asset_dir in self.candidate_asset_dirs:
            # 1. Direct path
            cand1 = base_asset_dir / p_str
            if cand1.exists():
                return cand1

            # 2. Flag vs flags
            if p_str.startswith("flag/"):
                c = base_asset_dir / ("flags" + p_str[4:])
                if c.exists():
                    return c
            elif p_str.startswith("flags/"):
                c = base_asset_dir / ("flag" + p_str[5:])
                if c.exists():
                    return c

            # 3. Subdirectories inside base_asset_dir
            for sub in sub_dirs:
                cand = base_asset_dir / sub / Path(p_str).name
                if cand.exists():
                    return cand
                if stem in flag_aliases:
                    cand_alias = base_asset_dir / sub / f"{flag_aliases[stem]}.png"
                    if cand_alias.exists():
                        return cand_alias
                sub_folder = base_asset_dir / sub
                if sub_folder.exists() and sub_folder.is_dir():
                    try:
                        for f in sub_folder.iterdir():
                            if f.is_file() and f.name.lower() in (target_name, target_name_with_ext):
                                return f
                    except Exception:
                        pass
        # 4. If not found locally, check if it resolves to an official Kometa raw image URL
        # Return expected local path so layer is NOT dropped, and compositor will auto-fetch it on-demand!
        official_url = resolve_official_kometa_image_url(p_str)
        if official_url:
            target_sub = official_url[len(KOMETA_IMAGES_RAW) + 1:] if official_url.startswith(f"{KOMETA_IMAGES_RAW}/") else Path(p_str).name
            return self.assets_dir / target_sub

        return None

    def resolve_font_path(self, font_name: Optional[str]) -> Optional[str]:
        clean_name = Path(font_name).name if font_name else None

        # 1. Search clean_name in candidate font dirs
        if clean_name:
            for fd in self.candidate_font_dirs:
                cand = fd / clean_name
                if cand.exists():
                    return str(cand)
            # Check direct project relative
            for cr in self.candidate_roots:
                cand = cr / font_name
                if cand.exists():
                    return str(cand)

            requested_path = Path(font_name)
            return str(requested_path if requested_path.is_absolute() else self.fonts_dir / clean_name)

        # 2. Check standard fallbacks
        for fallback in ["Inter-Bold.ttf", "Inter-Medium.ttf", "CircularStd-Bold.otf", "Roboto-Bold.ttf", "Roboto-Medium.ttf"]:
            for fd in self.candidate_font_dirs:
                cand = fd / fallback
                if cand.exists():
                    return str(cand)

        return None

    def load_overlay_file(self, file_entry: Dict[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any], Dict[str, Any]]:
        """Loads YAML, returns (overlays_dict, queues_dict, templates_dict, merged_vars)."""
        file_path = None
        temp_vars = dict(file_entry.get("template_variables") or file_entry.get("variables") or {})
        default_name = str(file_entry.get("default") or "").lower()
        if default_name in ("runtimes", "runtime"):
            temp_vars.setdefault("text", "")
            temp_vars.setdefault("format", "<<runtimeH>>h <<runtimeM>>m")
        if default_name == "languages":
            temp_vars.setdefault("hide_text", True)

        # Normalize position / align aliases so both keys are populated
        if "horizontal_position" in temp_vars and "horizontal_align" not in temp_vars:
            temp_vars["horizontal_align"] = temp_vars["horizontal_position"]
        elif "horizontal_align" in temp_vars and "horizontal_position" not in temp_vars:
            temp_vars["horizontal_position"] = temp_vars["horizontal_align"]

        if "vertical_position" in temp_vars and "vertical_align" not in temp_vars:
            temp_vars["vertical_align"] = temp_vars["vertical_position"]
        elif "vertical_align" in temp_vars and "vertical_position" not in temp_vars:
            temp_vars["vertical_position"] = temp_vars["vertical_align"]

        if "default" in file_entry:
            name = str(file_entry["default"]).strip()
            for dd in self.candidate_default_dirs:
                cand_f = dd / f"{name}.yml"
                if cand_f.exists():
                    file_path = cand_f
                    break
        elif "file" in file_entry:
            f_str = str(file_entry["file"]).strip()
            if f_str.startswith("config/"):
                f_str = f_str[7:]
            for cr in self.candidate_roots:
                for sub in [cr / "Overlayfiles" / "dynamic_overlays" / "configs" / f_str, cr / "Overlayfiles" / "kometa" / "configs" / f_str, cr / file_entry["file"]]:
                    if sub.exists():
                        file_path = sub
                        break
                if file_path:
                    break

        if not file_path or not file_path.exists():
            return {}, {}, {}, {}

        try:
            data = load_cached_yaml_file(file_path)
        except Exception as e:
            logger.warning(f"[OverlayConfigEngine] Error parsing overlay file {file_path}: {e}")
            return {}, {}, {}, {}

        file_templates = {**self.templates, **data.get("templates", {})}
        file_queues = data.get("queues", {})
        file_overlays = data.get("overlays", {})

        ext_tpl = data.get("external_templates", {})
        ext_vars = ext_tpl.get("template_variables", {}) if isinstance(ext_tpl, dict) else {}

        merged_vars = {}
        for k, v in ext_vars.items():
            if k not in ("default", "conditionals"):
                merged_vars[k] = v
        if "default" in ext_vars:
            merged_vars.update(ext_vars["default"])
        merged_vars.update(temp_vars)

        if "conditionals" in ext_vars:
            cond_res = _kometa_evaluate_conditionals(ext_vars["conditionals"], merged_vars, ext_vars.get("default", {}))
            for ck, cv in cond_res.items():
                if ck not in temp_vars:
                    merged_vars[ck] = cv

        for k in ["back_color", "back_width", "back_height", "addon_position", "addon_offset", "final_name", "queue", "font", "font_size"]:
            if k in ext_vars and k not in merged_vars:
                merged_vars[k] = ext_vars[k]

        if default_name == "languages":
            file_overlays = self._prepare_language_overlays(file_overlays, merged_vars, temp_vars)

        return file_overlays, file_queues, file_templates, merged_vars

    def _prepare_language_overlays(
        self,
        raw_overlays: Any,
        merged_vars: Dict[str, Any],
        temp_vars: Dict[str, Any],
    ) -> Dict[str, Any]:
        """Apply bundled regional Spanish flag mappings and synthesize missing requested tags."""
        file_overlays = copy.deepcopy(raw_overlays) if isinstance(raw_overlays, dict) else {}

        raw_langs = merged_vars.get("languages")
        if isinstance(raw_langs, str):
            raw_lang_list = [x.strip() for x in raw_langs.split(",") if x.strip()]
        elif isinstance(raw_langs, (list, tuple, set)):
            raw_lang_list = list(raw_langs)
        else:
            raw_lang_list = []

        normalized_langs: List[str] = []
        seen_norm: Set[str] = set()
        for entry_lang in raw_lang_list:
            norm_l = normalize_language_tag(entry_lang) or str(entry_lang).strip().lower()
            if norm_l and norm_l not in seen_norm:
                seen_norm.add(norm_l)
                normalized_langs.append(norm_l)
        if raw_langs is not None:
            merged_vars["languages"] = normalized_langs

        for ov_def in file_overlays.values():
            if not isinstance(ov_def, dict):
                continue
            ov_vars = ov_def.get("variables")
            if not isinstance(ov_vars, dict):
                continue
            lang_key = normalize_language_tag(ov_vars.get("key")) or str(ov_vars.get("key") or "").strip().lower()
            if lang_key in REGIONAL_LANGUAGE_FLAGS:
                user_overrode = any(
                    k in temp_vars and temp_vars[k] not in (None, "")
                    for k in (
                        f"country_{lang_key}",
                        f"file_{lang_key}",
                        f"url_{lang_key}",
                        f"git_{lang_key}",
                        f"repo_{lang_key}",
                    )
                )
                if not user_overrode:
                    ov_vars["country"] = REGIONAL_LANGUAGE_FLAGS[lang_key]

        existing_keys = {
            str((ov_def.get("variables") or {}).get("key") or "").strip().lower()
            for ov_def in file_overlays.values()
            if isinstance(ov_def, dict)
        }
        requested_tags = list(normalized_langs)
        for tk, tv in temp_vars.items():
            tk_str = str(tk)
            if tk_str.startswith("use_") and str(tv).lower() in ("true", "1", "yes"):
                cand_tag = normalize_language_tag(tk_str[4:]) or tk_str[4:].strip().lower()
                if cand_tag and cand_tag not in requested_tags:
                    requested_tags.append(cand_tag)

        flag_style = "round" if str(merged_vars.get("style", "round")).strip().lower() == "round" else "square"
        hide_text_val = str(merged_vars.get("hide_text", True)).strip().lower() in ("true", "1")
        is_big_size = str(merged_vars.get("size", "")).strip().lower() == "big"

        for req_tag in requested_tags:
            if not req_tag or req_tag in existing_keys:
                continue
            custom_path = self.resolve_custom_flag_path(req_tag, flag_style)
            if req_tag not in REGIONAL_LANGUAGE_FLAGS and not custom_path and "-" not in req_tag:
                continue
            if req_tag in REGIONAL_LANGUAGE_FLAGS:
                country_code = REGIONAL_LANGUAGE_FLAGS[req_tag]
            elif "-" in req_tag:
                region_part = req_tag.split("-", 1)[1]
                country_code = region_part if (len(region_part) == 2 and region_part.isalpha()) else req_tag
            else:
                country_code = req_tag

            display_text = str(
                temp_vars.get(f"text_{req_tag}")
                or LANGUAGE_DISPLAY_LABELS.get(req_tag)
                or req_tag.upper()
            )
            synth_vars: Dict[str, Any] = {
                "key": req_tag,
                "text": display_text,
                "weight": 575,
                "country": country_code,
            }
            if len(display_text) >= 3:
                synth_vars["three_characters"] = True
                if not hide_text_val and "back_width" not in temp_vars and "width" not in temp_vars:
                    w = 290 if is_big_size else 230
                    synth_vars["width"] = w
                    synth_vars["back_width"] = w

            synth_key = f"lang_{req_tag.replace('-', '_')}"
            while synth_key in file_overlays:
                synth_key = f"{synth_key}_custom"
            file_overlays[synth_key] = {
                "variables": synth_vars,
                "template": [{"name": "flags"}, {"name": "standard"}],
            }
            existing_keys.add(req_tag)

        return file_overlays

    def _candidate_overlays_for_title(self, definitions, expanded_definitions, templates, variables, definitions_key, metadata):
        from copy import deepcopy

        title = str(metadata.get("show_title") or metadata.get("title") or "").strip().lower()
        cache_key = (definitions_key, title)
        if not hasattr(self, "_title_rule_candidates_cache"):
            self._title_rule_candidates_cache = {}
        if cache_key in self._title_rule_candidates_cache:
            return self._title_rule_candidates_cache[cache_key]
        candidates = []
        for overlay_key, definition in definitions.items():
            if not isinstance(definition, dict):
                continue
            definition_key = str(overlay_key)
            if definition_key not in expanded_definitions:
                expanded_definitions[definition_key] = self._expand_overlay_definition(
                    definition_key, deepcopy(definition), templates, variables
                )
            expanded = expanded_definitions[definition_key]
            if not expanded:
                continue
            search = expanded.get("plex_search") if "plex_search" in expanded else definition.get("plex_search")
            conditions = {}
            if isinstance(search, dict):
                conditions = search.get("all", {}) if "all" in search else ({} if "any" in search else search)
            plex_all = str(expanded.get("plex_all") or definition.get("plex_all") or "").lower()
            if plex_all not in ("true", "1") and isinstance(conditions, dict):
                if any(key in conditions and not self._check_condition(key, conditions[key], metadata)
                       for key in ("title.is", "title", "show_title.is", "show_title")):
                    continue
            candidates.append((overlay_key, definition))
        if len(self._title_rule_candidates_cache) >= 256:
            self._title_rule_candidates_cache.pop(next(iter(self._title_rule_candidates_cache)))
        self._title_rule_candidates_cache[cache_key] = candidates
        return candidates

    def evaluate_item(self, item_metadata: Dict[str, Any], library_rules: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Evaluates an individual item against all library rules.
        Resolves active overlays, queues, groups, weights, suppressions, and returns
        canonical layer dictionaries for DynamicOverlayCompositor.
        """
        from copy import deepcopy
        from pickle import dumps

        applied_overlays: List[Dict[str, Any]] = []
        queue_overlays: Dict[str, List[Dict[str, Any]]] = {}
        all_queues: Dict[str, List[Dict[str, Any]]] = {}
        queue_limits: Dict[str, Optional[int]] = {}
        queue_lang_order: Dict[str, List[str]] = {}

        media_type = str(item_metadata.get("media_type", "movie")).lower()
        library_type = "show" if media_type in ("show", "series", "season", "episode") else "movie"
        is_season = (item_metadata.get("season_number") is not None and media_type != "episode") or (media_type == "season")
        is_episode = (media_type == "episode") or bool(item_metadata.get("is_episode"))

        # Detect if custom ribbon banner is configured for resolution
        has_custom_banner = any(
            isinstance(r, dict) and (
                ("overlays_movies.yml" in str(r.get("file") or "").lower() or "overlays_tv.yml" in str(r.get("file") or "").lower())
                and bool((r.get("template_variables") or r.get("variables") or {}).get("4K_banner"))
            )
            for r in library_rules
        )

        for rule_entry in library_rules:
            if not isinstance(rule_entry, dict) or not matches_artwork_type(rule_entry, item_metadata):
                continue
            # When custom ribbon banner is active, ignore any orphan default: resolution rules
            if has_custom_banner and rule_entry.get("default") == "resolution":
                continue
            res = self.load_overlay_file(rule_entry)
            if not res or len(res) < 4:
                continue
            file_overlays, file_queues, file_templates, file_vars = res
            file_vars = {**file_vars, "library_type": library_type}
            subtitle_rule = str(file_vars.get("use_subtitles", False)).lower() in ("true", "1")
            queue_prefix = "subtitle_" if subtitle_rule else ""
            definitions_key = dumps([file_overlays, file_templates, file_vars])
            if not hasattr(self, "_expanded_rules_cache"):
                self._expanded_rules_cache = {}
            if definitions_key not in self._expanded_rules_cache:
                if len(self._expanded_rules_cache) >= 64:
                    self._expanded_rules_cache.pop(next(iter(self._expanded_rules_cache)))
                self._expanded_rules_cache[definitions_key] = {}
            expanded_definitions = self._expanded_rules_cache[definitions_key]

            # Determine rule-level overlay_limit if configured
            rule_limit = None
            if file_vars.get("overlay_limit") is not None:
                try:
                    rule_limit = int(file_vars["overlay_limit"])
                except (ValueError, TypeError):
                    pass
            elif rule_entry.get("template_variables", {}).get("overlay_limit") is not None:
                try:
                    rule_limit = int(rule_entry["template_variables"]["overlay_limit"])
                except (ValueError, TypeError):
                    pass

            # Resolve queues for this file
            for q_name, q_def in file_queues.items():
                if isinstance(q_def, dict) and "settings" in q_def:
                    full_q = queue_prefix + q_name
                    q_limit = rule_limit
                    if q_limit is None and q_def["settings"].get("overlay_limit") is not None:
                        try:
                            q_limit = int(q_def["settings"]["overlay_limit"])
                        except (ValueError, TypeError):
                            pass
                    slots = self._resolve_queue_slots(
                        q_def["settings"],
                        file_vars,
                        min_slots=max(21, q_limit or 21),
                    )
                    all_queues[full_q] = slots
                    queue_limits[full_q] = q_limit
                    if file_vars.get("languages"):
                        raw_l = file_vars["languages"]
                        if isinstance(raw_l, str):
                            raw_l = [x.strip() for x in raw_l.split(",") if x.strip()]
                        queue_lang_order[full_q] = [
                            normalize_language_tag(x) or str(x).strip().lower()
                            for x in raw_l
                            if str(x).strip()
                        ]

            # Process each overlay in file
            for ov_key, ov_def in self._candidate_overlays_for_title(
                file_overlays, expanded_definitions, file_templates, file_vars, definitions_key, item_metadata
            ):
                if not isinstance(ov_def, dict):
                    continue

                b_level = ov_def.get("collection_level") or ov_def.get("builder_level") or file_vars.get("builder_level")
                if b_level:
                    if isinstance(b_level, list):
                        b_levels = [str(x).strip().lower() for x in b_level]
                    else:
                        b_levels = [str(x).strip().lower() for x in str(b_level).split(",") if str(x).strip()]

                    if "all" in b_levels:
                        pass
                    elif "backdrop" in b_levels and item_metadata.get("is_backdrop"):
                        pass
                    elif is_episode and "episode" not in b_levels:
                        continue
                    elif is_season and "season" not in b_levels:
                        continue
                    elif not is_season and not is_episode and media_type in ("show", "series") and not any(x in b_levels for x in ("show", "series")):
                        continue
                    elif media_type == "movie" and "movie" not in b_levels:
                        continue
                else:
                    # In Kometa, default builder_level is show (for TV) or movie (for Movies).
                    # Seasons and episodes only receive overlays that explicitly set builder_level: season, episode, or all.
                    if is_episode or is_season:
                        continue
                    elif media_type not in ("show", "series", "movie"):
                        continue

                definition_key = str(ov_key)
                if definition_key not in expanded_definitions:
                    expanded_definitions[definition_key] = self._expand_overlay_definition(
                        definition_key, deepcopy(ov_def), file_templates, file_vars
                    )
                expanded_ov = expanded_definitions[definition_key]
                if not expanded_ov:
                    continue
                if not matches_artwork_type(expanded_ov, item_metadata):
                    continue

                # Check allowed_libraries and run_definition (Kometa default: run_this / allowed_libraries)
                if not _overlay_enabled_for_library(expanded_ov, library_type):
                    continue

                # Check plex_search, plex_all, external builders, and secondary filters
                matches = False
                p_all = str(expanded_ov.get("plex_all") or ov_def.get("plex_all") or "").lower()
                search_block = None
                if p_all in ("true", "1"):
                    matches = True
                elif "plex_search" in expanded_ov:
                    search_block = expanded_ov["plex_search"]
                    matches = self._match_filters(search_block, item_metadata, empty_match=False)
                elif "plex_search" in ov_def:
                    search_block = ov_def["plex_search"]
                    matches = self._match_filters(search_block, item_metadata, empty_match=False)
                elif overlay_has_external_builders(expanded_ov):
                    matches = matches_external_builders(expanded_ov, item_metadata)

                sec_filters = expanded_ov.get("filters") or ov_def.get("filters")
                if matches and sec_filters:
                    if not self._match_filters(sec_filters, item_metadata, empty_match=True):
                        matches = False

                if not matches:
                    continue

                audio_targets: List[str] = []
                subtitle_targets: List[str] = []
                for block in (search_block, sec_filters):
                    if not block:
                        continue
                    a_t, s_t = _collect_language_targets(block)
                    for t in a_t:
                        if t not in audio_targets:
                            audio_targets.append(t)
                    for t in s_t:
                        if t not in subtitle_targets:
                            subtitle_targets.append(t)

                expanded_ov = deepcopy(expanded_ov)
                ov_data = expanded_ov.get("overlay", {})
                if not isinstance(ov_data, dict):
                    continue

                def _clean_val(v, default=None):
                    if v is None:
                        return default
                    if isinstance(v, str):
                        if v.startswith("text("):
                            return v
                        s = v.strip()
                        if s.startswith("<<") and s.endswith(">>"):
                            inner = s[2:-2].strip()
                            if ":" in inner:
                                var_name, def_val = inner.split(":", 1)
                                var_name = var_name.strip()
                                def_val = def_val.strip()
                                if var_name in file_vars and file_vars[var_name] is not None:
                                    return str(file_vars[var_name])
                                return def_val if def_val else default
                            elif inner in file_vars and file_vars[inner] is not None:
                                return str(file_vars[inner])
                            return default
                        if "<<" in v or ">>" in v:
                            return default
                    return v

                def _clean_int(v, default=None):
                    cleaned = _clean_val(v, default)
                    if cleaned is None:
                        return None
                    try:
                        return int(cleaned)
                    except (ValueError, TypeError):
                        return default

                is_commonsense_rule = (
                    str(rule_entry.get("default", "")).lower() == "commonsense"
                    or "commonsense" in str(rule_entry.get("file", "")).lower()
                    or "commonsense" in str(file_vars.get("default", "")).lower()
                )
                is_custom_file_rule = bool(rule_entry.get("file")) and not any(
                    managed in str(rule_entry.get("file") or "").lower()
                    for managed in ("overlays_movies.yml", "overlays_tv.yml")
                )

                raw_suppress = ov_data.get("suppress")
                if raw_suppress is None:
                    raw_suppress = []
                suppress_list = [raw_suppress] if isinstance(raw_suppress, str) else list(raw_suppress) if isinstance(raw_suppress, list) else []
                for extra_supp in (expanded_ov.get("suppress_overlays"), ov_def.get("suppress_overlays")):
                    cleaned_supp = _clean_val(extra_supp)
                    if isinstance(cleaned_supp, str):
                        if cleaned_supp not in suppress_list:
                            suppress_list.append(cleaned_supp)
                    elif isinstance(cleaned_supp, list):
                        for item_supp in cleaned_supp:
                            item_clean = _clean_val(item_supp)
                            if item_clean and item_clean not in suppress_list:
                                suppress_list.append(item_clean)

                mapping_name = f"{ov_key}"
                resolved_ov = {
                    "mapping_name": mapping_name,
                    "language_code": str((ov_def.get("variables") or {}).get("key") or "").strip().lower(),
                    "name": _clean_val(ov_data.get("name"), ov_key),
                    "default": _clean_val(ov_data.get("default")),
                    "file": _clean_val(ov_data.get("file")),
                    "url": _clean_val(ov_data.get("url")),
                    "group": _clean_val(ov_data.get("group")) or ("commonsense" if is_commonsense_rule else None),
                    "queue": _clean_val(ov_data.get("queue") or file_vars.get("queue")),
                    "weight": _clean_int(ov_data.get("weight")),
                    "suppress": suppress_list,
                    "horizontal_align": _clean_val(ov_data.get("horizontal_align") or ov_data.get("horizontal_position") or file_vars.get("horizontal_align") or file_vars.get("horizontal_position"), "left"),
                    "horizontal_offset": _clean_int(ov_data.get("horizontal_offset") if ov_data.get("horizontal_offset") is not None else (file_vars.get("horizontal_offset") if file_vars.get("horizontal_offset") is not None else 0), 0),
                    "vertical_align": _clean_val(ov_data.get("vertical_align") or ov_data.get("vertical_position") or file_vars.get("vertical_align") or file_vars.get("vertical_position"), "top"),
                    "vertical_offset": _clean_int(ov_data.get("vertical_offset") if ov_data.get("vertical_offset") is not None else (file_vars.get("vertical_offset") if file_vars.get("vertical_offset") is not None else 0), 0),
                    "font": _clean_val(ov_data.get("font") or file_vars.get("font")),
                    "font_size": _clean_int(ov_data.get("font_size") or file_vars.get("font_size"), 40),
                    "font_color": _clean_val(ov_data.get("font_color") or file_vars.get("font_color"), "#FFFFFF"),
                    "stroke_color": _clean_val(ov_data.get("stroke_color")),
                    "stroke_width": _clean_int(ov_data.get("stroke_width"), 0),
                    # Do not blindly leak file_vars back_color to overlays (e.g. rating_high) that never requested it
                    "back_color": _clean_val(ov_data.get("back_color") if ov_data.get("back_color") is not None else file_vars.get("back_color")),
                    "back_width": _clean_int(ov_data.get("back_width") if ov_data.get("back_width") is not None else file_vars.get("back_width")),
                    "back_height": _clean_int(ov_data.get("back_height") if ov_data.get("back_height") is not None else file_vars.get("back_height")),
                    "back_radius": _clean_int(ov_data.get("back_radius") if ov_data.get("back_radius") is not None else file_vars.get("back_radius"), 0),
                    "back_padding": _clean_int(ov_data.get("back_padding") if ov_data.get("back_padding") is not None else file_vars.get("back_padding"), 0),
                    "back_align": _clean_val(ov_data.get("back_align") or file_vars.get("back_align"), "center"),
                    "addon_position": _clean_val(ov_data.get("addon_position") or file_vars.get("addon_position")),
                    "addon_offset": _clean_int(ov_data.get("addon_offset") or file_vars.get("addon_offset"), 0),
                    "scale_width": _clean_int(ov_data.get("scale_width")),
                    "scale_height": _clean_int(ov_data.get("scale_height")),
                    "_audio_lang_targets": audio_targets,
                    "_subtitle_lang_targets": subtitle_targets,
                    "_custom_file_rule": is_custom_file_rule,
                }

                if (
                    str(rule_entry.get("default", "")).lower() == "languages"
                    and resolved_ov.get("language_code")
                    and not resolved_ov.get("file")
                    and not resolved_ov.get("url")
                ):
                    flag_style = "round" if str(file_vars.get("style", "round")).strip().lower() == "round" else "square"
                    custom_flag = self.resolve_custom_flag_path(resolved_ov["language_code"], flag_style)
                    if custom_flag:
                        resolved_ov["file"] = str(custom_flag)

                if subtitle_rule:
                    resolved_ov["mapping_name"] = "subtitle_languages_" + mapping_name
                    if resolved_ov.get("queue"):
                        resolved_ov["queue"] = queue_prefix + resolved_ov["queue"]
                elif str(rule_entry.get("default", "")).lower() == "aspect":
                    resolved_ov["mapping_name"] = "aspect_" + mapping_name

                q_name = resolved_ov["queue"]
                if q_name:
                    if q_name not in queue_overlays:
                        queue_overlays[q_name] = []
                    queue_overlays[q_name].append(resolved_ov)
                else:
                    applied_overlays.append(resolved_ov)

        self._apply_regional_language_precedence(applied_overlays, queue_overlays, item_metadata)
        final_overlays = self._resolve_groups_and_suppress(applied_overlays)

        for q_name, q_items in queue_overlays.items():
            slots = all_queues.get(q_name, [])
            preferred_langs = queue_lang_order.get(q_name, [])
            if preferred_langs:
                def _q_sort_key(item):
                    language_code = item.get("language_code")
                    if language_code in preferred_langs:
                        return (0, preferred_langs.index(language_code), -(item.get("weight") or 0))
                    m_name = str(item.get("mapping_name") or item.get("name") or "").lower()
                    for idx, lang in enumerate(preferred_langs):
                        if lang == m_name or f"_{lang}" in m_name or f"{lang}_" in m_name or lang in m_name:
                            return (0, idx, -(item.get("weight") or 0))
                    return (1, 0, -(item.get("weight") or 0))
                sorted_q = sorted(q_items, key=_q_sort_key)
            else:
                sorted_q = sorted(q_items, key=lambda x: x.get("weight") or 0, reverse=True)

            q_limit = queue_limits.get(q_name)
            if q_limit is not None and q_limit > 0:
                sorted_q = sorted_q[:q_limit]

            active_slots = slots[:len(sorted_q)]
            if preferred_langs and active_slots:
                anchors = {(slot["horizontal_align"], slot["horizontal_offset"], slot["vertical_align"]) for slot in active_slots}
                if len(anchors) == 1:
                    active_slots = sorted(active_slots, key=lambda slot: slot["vertical_offset"] * (-1 if slot["vertical_align"] == "bottom" else 1))
            for idx, item in enumerate(sorted_q):
                if idx < len(active_slots):
                    slot = active_slots[idx]
                    item["horizontal_align"] = slot["horizontal_align"]
                    item["horizontal_offset"] = slot["horizontal_offset"]
                    item["vertical_align"] = slot["vertical_align"]
                    item["vertical_offset"] = slot["vertical_offset"]
                    final_overlays.append(item)

        layers = []
        for ov in final_overlays:
            layer = self._convert_to_layer(ov, item_metadata)
            if layer:
                layers.append(layer)

        # When a resolution banner (e.g. 4K_banner) is present, remove any overlapping resolution/codec badges
        has_banner = any(l.get("name") in ("4K_banner", "resolution_banner") for l in layers)
        if has_banner:
            layers = [
                l for l in layers
                if str(l.get("name") or "").lower() not in (
                    "4k", "1080p", "720p", "576p", "480p", "dv", "hdr", "plus", "hlg", "force-filter", "resolution"
                )
            ]
        # Always remove invisible dummy triggers like Force-Filter
        layers = [l for l in layers if str(l.get("name") or "").lower() != "force-filter"]

        # Deduplicate commonsense / age rating layers to guarantee no double-printing on any poster
        seen_cs = False
        deduped_layers = []
        for l in layers:
            is_cs = (str(l.get("name") or "").lower() in ("commonsense", "age_rating") or
                     (l.get("image_path") and "commonsense" in str(l.get("image_path")).lower()))
            if is_cs:
                if seen_cs:
                    continue
                seen_cs = True
            deduped_layers.append(l)
        layers = deduped_layers

        return layers

    def _apply_regional_language_precedence(
        self,
        applied_overlays: List[Dict[str, Any]],
        queue_overlays: Dict[str, List[Dict[str, Any]]],
        item_metadata: Dict[str, Any],
    ) -> None:
        """Let matching regional language rules (e.g. fr-CA) claim their tags before generic rules (fr)."""
        all_matched = list(applied_overlays)
        for q_items in queue_overlays.values():
            all_matched.extend(q_items)

        item_audio_tags = get_item_language_tags(item_metadata, is_subtitle=False)
        item_sub_tags = get_item_language_tags(item_metadata, is_subtitle=True)

        claimed_audio = {
            tag
            for ov in all_matched
            for t in (ov.get("_audio_lang_targets") or [])
            if "-" in t
            for tag in item_audio_tags
            if tag == t or tag.startswith(f"{t}-")
        }
        claimed_sub = {
            tag
            for ov in all_matched
            for t in (ov.get("_subtitle_lang_targets") or [])
            if "-" in t
            for tag in item_sub_tags
            if tag == t or tag.startswith(f"{t}-")
        }

        if claimed_audio or claimed_sub:
            unclaimed_audio = [tag for tag in item_audio_tags if tag not in claimed_audio]
            unclaimed_sub = [tag for tag in item_sub_tags if tag not in claimed_sub]

            def _keep(ov: Dict[str, Any]) -> bool:
                a_targets = ov.get("_audio_lang_targets") or []
                if claimed_audio and a_targets and all("-" not in t for t in a_targets):
                    if not any(_language_target_matches(t, unclaimed_audio) for t in a_targets):
                        return False
                s_targets = ov.get("_subtitle_lang_targets") or []
                if claimed_sub and s_targets and all("-" not in t for t in s_targets):
                    if not any(_language_target_matches(t, unclaimed_sub) for t in s_targets):
                        return False
                return True

            applied_overlays[:] = [ov for ov in applied_overlays if _keep(ov)]
            for q_name in list(queue_overlays.keys()):
                queue_overlays[q_name] = [ov for ov in queue_overlays[q_name] if _keep(ov)]

        for ov in applied_overlays:
            ov.pop("_audio_lang_targets", None)
            ov.pop("_subtitle_lang_targets", None)
        for q_items in queue_overlays.values():
            for ov in q_items:
                ov.pop("_audio_lang_targets", None)
                ov.pop("_subtitle_lang_targets", None)

    def get_claimed_language_tags(
        self,
        item_metadata: Dict[str, Any],
        library_rules: List[Dict[str, Any]],
    ) -> Tuple[Set[str], Set[str]]:
        """Stateless helper returning (claimed_audio_tags, claimed_subtitle_tags) for regional rules."""
        from copy import deepcopy
        from pickle import dumps

        media_type = str(item_metadata.get("media_type", "movie")).lower()
        library_type = "show" if media_type in ("show", "series", "season", "episode") else "movie"
        is_season = (item_metadata.get("season_number") is not None and media_type != "episode") or (media_type == "season")
        is_episode = (media_type == "episode") or bool(item_metadata.get("is_episode"))
        item_audio_tags = get_item_language_tags(item_metadata, is_subtitle=False)
        item_sub_tags = get_item_language_tags(item_metadata, is_subtitle=True)
        claimed_audio: Set[str] = set()
        claimed_sub: Set[str] = set()

        for rule_entry in library_rules:
            if not isinstance(rule_entry, dict) or not matches_artwork_type(rule_entry, item_metadata):
                continue
            res = self.load_overlay_file(rule_entry)
            if not res or len(res) < 4:
                continue
            file_overlays, _, file_templates, file_vars = res
            file_vars = {**file_vars, "library_type": library_type}
            definitions_key = dumps([file_overlays, file_templates, file_vars])
            if not hasattr(self, "_expanded_rules_cache"):
                self._expanded_rules_cache = {}
            if definitions_key not in self._expanded_rules_cache:
                if len(self._expanded_rules_cache) >= 64:
                    self._expanded_rules_cache.pop(next(iter(self._expanded_rules_cache)))
                self._expanded_rules_cache[definitions_key] = {}
            expanded_definitions = self._expanded_rules_cache[definitions_key]

            for ov_key, ov_def in self._candidate_overlays_for_title(
                file_overlays, expanded_definitions, file_templates, file_vars, definitions_key, item_metadata
            ):
                if not isinstance(ov_def, dict):
                    continue
                b_level = ov_def.get("collection_level") or ov_def.get("builder_level") or file_vars.get("builder_level")
                if b_level:
                    b_levels = [str(x).strip().lower() for x in (b_level if isinstance(b_level, list) else str(b_level).split(",")) if str(x).strip()]
                    if "all" in b_levels or ("backdrop" in b_levels and item_metadata.get("is_backdrop")):
                        pass
                    elif is_episode and "episode" not in b_levels:
                        continue
                    elif is_season and "season" not in b_levels:
                        continue
                    elif not is_season and not is_episode and media_type in ("show", "series") and not any(x in b_levels for x in ("show", "series")):
                        continue
                    elif media_type == "movie" and "movie" not in b_levels:
                        continue
                elif is_episode or is_season or media_type not in ("show", "series", "movie"):
                    continue

                definition_key = str(ov_key)
                if definition_key not in expanded_definitions:
                    expanded_definitions[definition_key] = self._expand_overlay_definition(
                        definition_key, deepcopy(ov_def), file_templates, file_vars
                    )
                expanded_ov = expanded_definitions[definition_key]
                if not expanded_ov or not matches_artwork_type(expanded_ov, item_metadata):
                    continue
                if not _overlay_enabled_for_library(expanded_ov, library_type):
                    continue

                matches = False
                p_all = str(expanded_ov.get("plex_all") or ov_def.get("plex_all") or "").lower()
                search_block = None
                if p_all in ("true", "1"):
                    matches = True
                elif "plex_search" in expanded_ov:
                    search_block = expanded_ov["plex_search"]
                    matches = self._match_filters(search_block, item_metadata, empty_match=False)
                elif "plex_search" in ov_def:
                    search_block = ov_def["plex_search"]
                    matches = self._match_filters(search_block, item_metadata, empty_match=False)
                elif overlay_has_external_builders(expanded_ov):
                    matches = matches_external_builders(expanded_ov, item_metadata)

                sec_filters = expanded_ov.get("filters") or ov_def.get("filters")
                if matches and sec_filters:
                    if not self._match_filters(sec_filters, item_metadata, empty_match=True):
                        matches = False
                if not matches:
                    continue

                for block in (search_block, sec_filters):
                    if not block:
                        continue
                    a_t, s_t = _collect_language_targets(block)
                    for t in a_t:
                        if "-" in t:
                            claimed_audio.update(tag for tag in item_audio_tags if tag == t or tag.startswith(f"{t}-"))
                    for t in s_t:
                        if "-" in t:
                            claimed_sub.update(tag for tag in item_sub_tags if tag == t or tag.startswith(f"{t}-"))

        return claimed_audio, claimed_sub

    def _resolve_groups_and_suppress(self, overlays: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        groups: Dict[str, List[Dict[str, Any]]] = {}
        non_group = []
        for ov in overlays:
            grp = ov.get("group")
            if grp:
                if grp not in groups:
                    groups[grp] = []
                groups[grp].append(ov)
            else:
                non_group.append(ov)

        survivors = list(non_group)
        for grp, items in groups.items():
            best = max(items, key=lambda x: x.get("weight") or 0)
            survivors.append(best)

        suppressed_names = set()
        for ov in survivors:
            supp_list = ov.get("suppress", [])
            if isinstance(supp_list, str):
                supp_list = [supp_list]
            for s in supp_list:
                suppressed_names.add(s)

        return [ov for ov in survivors if ov.get("mapping_name") not in suppressed_names and ov.get("name") not in suppressed_names]

    def _resolve_queue_slots(
        self,
        queue_settings: Dict[str, Any],
        variables: Dict[str, Any],
        min_slots: int = 21,
    ) -> List[Dict[str, Any]]:
        defaults = queue_settings.get("default", {})
        conditionals = queue_settings.get("conditionals", {})
        con_resolved = _kometa_evaluate_conditionals(conditionals, variables, defaults)
        merged = {**defaults, **con_resolved, **variables}
        dyn = queue_settings.get("dynamic_position", {})

        init_v_align = _kometa_replace_var(dyn.get("initial_vertical_align", merged.get("initial_vertical_align", "top")), [merged])
        init_h_align = _kometa_replace_var(dyn.get("initial_horizontal_align", merged.get("initial_horizontal_align", "left")), [merged])
        init_v_off = int(_kometa_replace_var(dyn.get("initial_vertical_offset", merged.get("initial_vertical_offset", 0)), [merged]))
        init_h_off = int(_kometa_replace_var(dyn.get("initial_horizontal_offset", merged.get("initial_horizontal_offset", 0)), [merged]))

        # Explicit user variables override queue defaults
        if variables.get("initial_horizontal_offset") is not None:
            init_h_off = int(variables["initial_horizontal_offset"])
        elif variables.get("horizontal_offset") is not None:
            init_h_off = int(variables["horizontal_offset"])

        if variables.get("initial_vertical_offset") is not None:
            init_v_off = int(variables["initial_vertical_offset"])
        elif variables.get("vertical_offset") is not None:
            init_v_off = int(variables["vertical_offset"])

        if variables.get("initial_horizontal_align"):
            init_h_align = str(variables["initial_horizontal_align"])
        elif variables.get("horizontal_align"):
            init_h_align = str(variables["horizontal_align"])
        elif variables.get("horizontal_position") in ("left", "center", "right"):
            init_h_align = str(variables["horizontal_position"])

        if variables.get("initial_vertical_align"):
            init_v_align = str(variables["initial_vertical_align"])
        elif variables.get("vertical_align"):
            init_v_align = str(variables["vertical_align"])
        elif variables.get("vertical_position") in ("top", "center", "bottom"):
            init_v_align = str(variables["vertical_position"])

        v_spacing = int(_kometa_replace_var(dyn.get("vertical_spacing", merged.get("vertical_spacing", 0)), [merged]))
        h_spacing = int(_kometa_replace_var(dyn.get("horizontal_spacing", merged.get("horizontal_spacing", 0)), [merged]))
        surround = str(_kometa_replace_var(dyn.get("surround", merged.get("surround", False)), [merged])).lower() in ("true", "1")

        slots = [{
            "vertical_align": init_v_align,
            "horizontal_align": init_h_align,
            "vertical_offset": init_v_off,
            "horizontal_offset": init_h_off
        }]
        for x in range(max(20, int(min_slots) - 1)):
            factor = ((int(x / 2) + 1) * (-1 if x % 2 == 1 else 1)) if surround else (x + 1)
            slots.append({
                "vertical_align": init_v_align,
                "horizontal_align": init_h_align,
                "vertical_offset": init_v_off + (factor * v_spacing),
                "horizontal_offset": init_h_off + (factor * h_spacing)
            })
        return slots

    def _expand_overlay_definition(
        self,
        key: str,
        ov_def: Dict[str, Any],
        templates: Dict[str, Any],
        file_vars: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        merged_def = dict(ov_def)
        ov_vars = {**file_vars, "overlay_name": str(key), "key": str(key)}
        if "variables" in ov_def:
            ov_vars.update(ov_def["variables"])
        merged_def["_overlay_key"] = str(ov_vars.get("key") or key)
        allowed_ov = ov_vars.get("allowed_libraries")
        if allowed_ov not in (None, "") and not (isinstance(allowed_ov, str) and "<<" in allowed_ov and ">>" in allowed_ov):
            merged_def.setdefault("allowed_libraries", allowed_ov)

        # Dynamically evaluate nested token definitions in ov_vars (e.g. text_<<key>>: <<text>>)
        for _ in range(3):
            updated = {}
            for vk, vv in list(ov_vars.items()):
                new_k = _kometa_replace_var(vk, [ov_vars])
                new_v = _kometa_replace_var(vv, [ov_vars])
                if new_k != vk:
                    existing = ov_vars.get(new_k)
                    if existing is None or (isinstance(existing, str) and "<<" in existing):
                        updated[new_k] = new_v
                elif new_v != vv:
                    updated[new_k] = new_v
            if not updated:
                break
            ov_vars.update(updated)

        tpl_calls = ov_def.get("template")
        if tpl_calls:
            if not isinstance(tpl_calls, list):
                tpl_calls = [tpl_calls]
            for call in tpl_calls:
                call_dict = call if isinstance(call, dict) else {"name": str(call)}
                tpl_name = call_dict.get("name")
                if tpl_name in templates:
                    tpl_body = templates[tpl_name]
                    curr_vars = {**ov_vars, **call_dict}
                    tpl_defaults = tpl_body.get("default", {})

                    resolved_defaults = {}
                    for dk, dv in tpl_defaults.items():
                        clean_dk = _kometa_replace_var(dk, [curr_vars])
                        if clean_dk not in curr_vars or curr_vars[clean_dk] is None:
                            clean_dv = _kometa_replace_var(dv, [curr_vars, tpl_defaults])
                            resolved_defaults[clean_dk] = clean_dv

                    if "conditionals" in tpl_body:
                        conds = _kometa_evaluate_conditionals(tpl_body["conditionals"], curr_vars, resolved_defaults)
                        curr_vars.update(conds)
                        for dk, dv in resolved_defaults.items():
                            resolved_defaults[dk] = _kometa_replace_var(dv, [curr_vars, resolved_defaults])

                    allowed_call = curr_vars.get("allowed_libraries")
                    if allowed_call not in (None, "") and not (isinstance(allowed_call, str) and "<<" in allowed_call and ">>" in allowed_call):
                        merged_def.setdefault("allowed_libraries", allowed_call)

                    expanded = _kometa_substitute_vars_deep(tpl_body, [curr_vars, resolved_defaults])
                    for mk, mv in expanded.items():
                        if mk not in ("default", "conditionals", "optional"):
                            if mk == "overlay" and isinstance(mv, dict):
                                if "overlay" not in merged_def:
                                    merged_def["overlay"] = {}
                                merged_def["overlay"].update(mv)
                            elif mk not in merged_def:
                                if isinstance(mv, str) and "<<" in mv and ">>" in mv:
                                    continue
                                merged_def[mk] = mv

        final_def = _kometa_substitute_vars_deep(merged_def, [ov_vars, file_vars])
        return final_def

    def _eval_filter_dict(self, mapping: Dict[str, Any], meta: Dict[str, Any], combinator) -> Optional[bool]:
        outcomes: List[bool] = []
        for k, v in mapping.items():
            if k in ("validate", "type"):
                continue
            if k in ("all", "any") and isinstance(v, (dict, list)):
                nested = self._eval_filter_block({k: v}, meta)
                if nested is not None:
                    outcomes.append(nested)
                continue
            active, cleaned = _clean_filter_condition(k, v)
            if active:
                outcomes.append(bool(self._check_condition(k, cleaned, meta)))
        return combinator(outcomes) if outcomes else None

    def _eval_filter_block(self, filters: Union[Dict[str, Any], List[Dict[str, Any]]], meta: Dict[str, Any]) -> Optional[bool]:
        if not filters:
            return None
        if isinstance(filters, list):
            # In Kometa, list of filter dicts passes if ANY of the filter dicts matches
            results = [
                res
                for f_item in filters
                if isinstance(f_item, dict)
                for res in (self._eval_filter_block(f_item, meta),)
                if res is not None
            ]
            if not results:
                return None
            return any(results)
        if not isinstance(filters, dict):
            return None
        if "all" in filters and isinstance(filters["all"], dict):
            return self._eval_filter_dict(filters["all"], meta, all)
        if "any" in filters and isinstance(filters["any"], dict):
            return self._eval_filter_dict(filters["any"], meta, any)
        return self._eval_filter_dict(filters, meta, all)

    def _match_filters(self, filters: Union[Dict[str, Any], List[Dict[str, Any]]], meta: Dict[str, Any], empty_match: bool = True) -> bool:
        if not filters:
            return empty_match
        result = self._eval_filter_block(filters, meta)
        return empty_match if result is None else result

    def _check_condition(self, k: str, v: Any, meta: Dict[str, Any]) -> bool:
        if k in ("title.is", "title", "show_title.is", "show_title"):
            st = str(meta.get("show_title") or meta.get("title") or "").strip().lower()
            targets = [str(x).strip().lower() for x in (v if isinstance(v, list) else [v])]
            return any(t == st for t in targets)
        if k in ("audio_track_title.regex", "audio_title.regex", "audio_track.regex", "audio.regex"):
            audio_cands = [
                str(meta.get("audio_track_title") or ""),
                str(meta.get("audio_title") or ""),
                str(meta.get("audio_codec") or ""),
                str(meta.get("audio_profile") or ""),
                str(meta.get("filepath") or ""),
                str(meta.get("clean_tc") or ""),
                str(meta.get("file") or ""),
                str(meta.get("title") or "")
            ]
            cand_str = " ".join(c for c in audio_cands if c)
            try:
                return bool(re.search(str(v), cand_str))
            except Exception:
                return False
        if k in ("filepath.regex", "file.regex", "filename.regex"):
            cand_str = str(meta.get("filepath") or meta.get("file") or meta.get("clean_tc") or "")
            if not cand_str and meta.get("title"):
                cand_str = str(meta.get("title"))
            s_num = meta.get("season_number")
            e_num = meta.get("episode_number")
            tag = f"S{s_num:02d}E{e_num:02d}" if (s_num is not None and e_num is not None) else ""
            pat = str(v)
            try:
                return bool(re.search(pat, tag)) or bool(re.search(pat, cand_str))
            except Exception:
                return False
        if k == "content_rating":
            raw_cr = meta.get("content_rating") or meta.get("rating")
            if not raw_cr:
                return False
            cr_str = str(raw_cr).strip().lower()
            if not cr_str or cr_str in ("none", "off", "false", "unknown", "null"):
                return False

            targets = [t.strip().lower() for t in str(v).split(",") if t.strip()]

            # Build comprehensive candidates for the item's content rating
            candidates = {cr_str}
            if "/" in cr_str:
                after_slash = cr_str.split("/")[-1].strip()
                candidates.add(after_slash)
            else:
                after_slash = cr_str

            # Clean common prefixes e.g. "fsk-16" -> "16", "rated r" -> "r", "pegi-18" -> "18"
            cleaned = re.sub(r'^(rated\s+|fsk[-\s]*|pegi[-\s]*|de[-\s]*)', '', after_slash).strip()
            if cleaned:
                candidates.add(cleaned)
                candidates.add(f"de/{cleaned}")
                candidates.add(f"gb/{cleaned}")
                candidates.add(f"us/{cleaned}")
                candidates.add(f"fsk-{cleaned}")
                candidates.add(f"fsk {cleaned}")
                candidates.add(f"fsk{cleaned}")

            # Extract pure digits if present (e.g. 16, 12, 6, 0, 18, 14, 13, 7)
            digits = "".join(ch for ch in cleaned if ch.isdigit())
            if digits:
                candidates.add(digits)
                candidates.add(digits.zfill(2))
                candidates.add(f"{digits}+")
                candidates.add(f"de/{digits}")
                candidates.add(f"gb/{digits}")
                candidates.add(f"no/{digits}")
                candidates.add(f"fsk-{digits}")
                candidates.add(f"fsk {digits}")
                if digits == "0":
                    candidates.update(["0", "00", "0+", "gb/0+", "de/0", "1", "01", "g", "all ages", "g - all ages", "u", "gb/u", "e", "gb/e"])

            # Strictly map standard equivalents per tier without cross-tier pollution
            if "pg-13" in candidates or "13" in candidates:
                candidates.update(["pg-13", "13", "13+", "pg-13 - teens 13 or older"])
            elif "tv-14" in candidates or "14" in candidates:
                candidates.update(["tv-14", "14", "14+"])
            elif "r" in candidates or "17" in candidates:
                candidates.update(["r", "17", "17+", "tvma", "tv-ma", "ma-17", "r - 17+ (violence & profanity)"])
            elif "nc-17" in candidates or "18" in candidates:
                candidates.update(["nc-17", "18", "18+", "r18", "gb/18", "de/18", "no/18"])
            elif "16" in candidates:
                candidates.update(["16", "16+", "de/16", "no/16"])
            elif "15" in candidates:
                candidates.update(["15", "15+", "gb/15", "no/15", "ma15+"])
            elif "12" in candidates:
                candidates.update(["12", "12+", "12a", "gb/12", "gb/12a", "de/12", "no/12"])
            elif "7" in candidates:
                candidates.update(["7", "07", "7+", "tv-y7", "no/7", "no/07"])
            elif "6" in candidates:
                candidates.update(["6", "06", "6+", "pg", "tv-pg", "de/6", "no/6"])
            elif "0" in candidates or "1" in candidates or "g" in candidates:
                candidates.update(["0", "00", "0+", "1", "01", "1+", "g", "tv-g", "tv-y", "de/0", "gb/0+", "gb/u", "u"])

            return any(c in targets for c in candidates)
        if k == "resolution":
            res = str(meta.get("resolution") or "").strip().lower()
            targets = [str(x).strip().lower() for x in (v if isinstance(v, list) else [v])]
            for t in targets:
                if t == "4k" and ("4k" in res or "2160" in res or "3840" in res or "uhd" in res):
                    return True
                if t == "1080p" and ("1080" in res or "fhd" in res):
                    return True
                if t == "720p" and ("720" in res or "hd" in res):
                    return True
                if t in ("576p", "576", "pal") and ("576" in res or "pal" in res):
                    return True
                if t in ("480p", "480", "sd", "ntsc") and ("480" in res or "sd" in res or "ntsc" in res):
                    return True
                if t == res:
                    return True
            return False
        if k in ("audio_language", "audio_languages", "subtitle_language", "subtitle_languages"):
            is_sub = k.startswith("subtitle_")
            item_tags = get_item_language_tags(meta, is_subtitle=is_sub)
            targets = [t for t in (normalize_language_tag(x) for x in (v if isinstance(v, list) else [v])) if t]
            return any(_language_target_matches(t, item_tags) for t in targets)
        if k.split(".")[0] in ("aspect", "aspect_ratio"):
            try:
                aspect = float(meta.get("aspect_ratio"))
                target = float(v)
            except (ValueError, TypeError):
                return False
            operator = k.partition(".")[2]
            if operator == "gt":
                return aspect > target
            if operator == "gte":
                return aspect >= target
            if operator == "lt":
                return aspect < target
            if operator == "lte":
                return aspect <= target
            return abs(aspect - target) < 0.01
        if k.startswith("audience_rating") or k.startswith("rating"):
            raw_score = meta.get("audience_rating") or meta.get("rating")
            try:
                score = float(raw_score or 0.0)
            except (ValueError, TypeError):
                score = 0.0
            if k.endswith(".gte"):
                return score >= float(v)
            elif k.endswith(".lte"):
                return score <= float(v)
            elif k.endswith(".gt"):
                return score > float(v)
            elif k.endswith(".lt"):
                return score < float(v)
            try:
                return abs(score - float(v)) < 0.05
            except (ValueError, TypeError):
                return False
        if k in ("status", "tmdb_status"):
            raw_st = str(meta.get("status") or "").strip().lower()
            STATUS_CANONICAL = {
                "ended": "ended",
                "concluded": "ended",
                "finished": "ended",
                "returning series": "returning",
                "returning": "returning",
                "continuing": "returning",
                "renewed": "returning",
                "canceled": "canceled",
                "cancelled": "canceled",
                "airing": "airing",
                "in production": "in production",
                "planned": "planned",
                "pilot": "pilot",
            }
            norm_st = STATUS_CANONICAL.get(raw_st, raw_st)
            targets = [str(x).strip().lower() for x in (v if isinstance(v, list) else [v])]
            norm_targets = [STATUS_CANONICAL.get(t, t) for t in targets]
            return norm_st in norm_targets or raw_st in targets or norm_st in targets
        if k == "episode_air_date":
            return matches_episode_air_date(v, meta)
        if k in ("leaving_soon", "maintainerr"):
            m_info = meta.get("maintainerr") or {}
            cols = m_info.get("collections") or []
            if isinstance(v, bool):
                return bool(cols) == v
            if isinstance(v, (int, float)) or (isinstance(v, str) and v.strip().rstrip("d").isdigit()):
                days_left = m_info.get("days_left")
                if days_left is None:
                    return False
                return int(days_left) <= int(str(v).strip().rstrip("d"))
            return bool(cols)
        if k in ("maintainerr_collection", "maintainerr.collection"):
            m_info = meta.get("maintainerr") or {}
            cols = m_info.get("collections") or []
            targets = {str(x).strip().casefold() for x in (v if isinstance(v, list) else [v]) if str(x).strip()}
            return any(
                str(c.get("collection_title") or "").casefold() in targets
                or str(c.get("collection_id") or "").casefold() in targets
                for c in cols
            )
        if k.startswith("maintainerr_days_left"):
            m_info = meta.get("maintainerr") or {}
            days_left = m_info.get("days_left")
            if days_left is None:
                return False
            try:
                target_days = int(str(v).strip().rstrip("d"))
            except (ValueError, TypeError):
                return False
            if k.endswith(".gte"):
                return int(days_left) >= target_days
            if k.endswith(".lte"):
                return int(days_left) <= target_days
            if k.endswith(".gt"):
                return int(days_left) > target_days
            if k.endswith(".lt"):
                return int(days_left) < target_days
            return int(days_left) == target_days
        if k in ("added", "added_at", "recently_added"):
            return matches_added_at(v, meta)
        if k in ("added.not", "added_at.not", "recently_added.not"):
            return not matches_added_at(v, meta)
        if k in ("added.gt", "added.gte", "added.lt", "added.lte", "added_at.gt", "added_at.gte", "added_at.lt", "added_at.lte"):
            added_dt = None
            for key in ("added_at", "addedAt", "date_created", "DateCreated"):
                parsed = _parse_timestamp_date(meta.get(key))
                if parsed is not None:
                    added_dt = parsed
                    break
            if added_dt is None:
                return False
            days_ago = (date.today() - added_dt).days
            try:
                raw_v = str(v).strip().lower()
                if raw_v.endswith("d"):
                    raw_v = raw_v[:-1].strip()
                target_days = int(raw_v)
            except (ValueError, TypeError):
                return False
            if k.endswith(".gte"):
                return days_ago >= target_days
            if k.endswith(".lte"):
                return days_ago <= target_days
            if k.endswith(".gt"):
                return days_ago > target_days
            if k.endswith(".lt"):
                return days_ago < target_days
        if k == "has_dolby_vision":
            has_dv = meta.get("has_dolby_vision") or ("dolby vision" in str(meta.get("video_format", "")).lower()) or ("dv" in str(meta.get("video_format", "")).lower())
            return bool(v) == bool(has_dv)
        if k == "has_hdr":
            has_hdr = meta.get("has_hdr") or ("hdr" in str(meta.get("video_format", "")).lower())
            return bool(v) == bool(has_hdr)
        if k in ("studio.is", "network.is", "network"):
            raw_values = meta.get("studio") if k == "studio.is" else (meta.get("networks") or meta.get("network"))
            values = raw_values if isinstance(raw_values, list) else [raw_values]
            candidates = {str(value).strip().casefold() for value in values if value}
            targets = {str(value).strip().casefold() for value in (v if isinstance(v, list) else [v]) if value}
            return bool(candidates.intersection(targets))
        if k == "studio":
            raw_values = meta.get("studio")
            raw_vals = raw_values if isinstance(raw_values, list) else [raw_values]
            val_strs = [r.strip().lower() for r in raw_vals if r]
            targets = [str(x).strip().lower() for x in (v if isinstance(v, list) else [v])]
            return any(t in s or s in t for t in targets for s in val_strs)
        if k == "audio_codec":
            ac = str(meta.get("audio_codec") or "").strip().lower()
            targets = [str(x).strip().lower() for x in (v if isinstance(v, list) else [v])]
            return any(t in ac for t in targets)
        if k in ("edition", "edition.is", "cut", "version"):
            item_ed = str(meta.get("edition") or meta.get("editionTitle") or meta.get("cut") or "").strip().lower()
            targets = [str(x).strip().lower() for x in (v if isinstance(v, list) else [v])]
            return any(t == item_ed or t in item_ed for t in targets)
        if k in ("edition.regex", "cut.regex"):
            cand = str(meta.get("edition") or meta.get("editionTitle") or meta.get("cut") or meta.get("filepath") or meta.get("title") or "")
            try:
                return bool(re.search(str(v), cand, re.IGNORECASE))
            except Exception:
                return False
        if k.startswith("runtime") or k.startswith("duration"):
            rt = int(meta.get("runtime_mins") or meta.get("runtime") or meta.get("duration") or 0)
            try:
                v_num = int(v)
            except (ValueError, TypeError):
                v_num = 0
            if k.endswith(".gte"):
                return rt >= v_num
            elif k.endswith(".lte"):
                return rt <= v_num
            elif k.endswith(".gt"):
                return rt > v_num
            elif k.endswith(".lt"):
                return rt < v_num
            return rt == v_num
        if k.startswith("languages_count") or k.startswith("language_count"):
            raw_langs = meta.get("audio_languages") or meta.get("languages") or meta.get("detected_languages") or []
            if isinstance(raw_langs, str):
                raw_langs = [l.strip() for l in raw_langs.split(",") if l.strip()]
            cnt = len(raw_langs) if isinstance(raw_langs, (list, tuple, set)) else 0
            try:
                v_num = int(v)
            except (ValueError, TypeError):
                v_num = 0
            if k.endswith(".gte"):
                return cnt >= v_num
            elif k.endswith(".lte"):
                return cnt <= v_num
            elif k.endswith(".gt"):
                return cnt > v_num
            elif k.endswith(".lt"):
                return cnt < v_num
            return cnt == v_num
        if k in ("tmdb_keyword", "tmdb_keywords", "tmdb_keyword.any", "tmdb_keyword.all", "tmdb_keywords.all", "tmdb_keyword.not", "tmdb_keywords.not"):
            raw_targets = v if isinstance(v, (list, tuple, set)) else str(v or "").split(",")
            targets = [str(x).strip().lower() for x in raw_targets if x is not None and str(x).strip()]
            item_kws = {str(x).strip().lower() for x in (meta.get("tmdb_keywords") or []) if str(x).strip()}
            if k.endswith(".not"):
                return not any(t in item_kws for t in targets)
            if k.endswith(".all"):
                return bool(targets) and all(t in item_kws for t in targets)
            return bool(targets) and any(t in item_kws for t in targets)
        return True

    def _convert_to_layer(self, ov: Dict[str, Any], meta: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        name_str = str(ov.get("name", "")).strip()
        is_text = name_str.startswith("text(")

        image_path = None
        if ov.get("file"):
            image_path = self.resolve_image_path(ov["file"])
        elif ov.get("overlay") and isinstance(ov.get("overlay"), str):
            image_path = self.resolve_image_path(ov["overlay"])
        elif ov.get("url"):
            image_path = self.resolve_image_path(ov["url"])
        elif ov.get("default"):
            image_path = self.resolve_image_path(ov["default"])
        elif not is_text:
            image_path = self.resolve_image_path(name_str)
        if not image_path and ov.get("url"):
            image_path = self.resolve_image_path(ov["url"])

        font_path = self.resolve_font_path(ov.get("font"))

        if is_text:
            match = re.search(r"text\((.+)\)", name_str)
            raw_text = match.group(1) if match else name_str
            if not raw_text or "_style" in raw_text or "_extra" in raw_text:
                return None
            rendered_text = self._render_text_tokens(raw_text, meta)

            if not rendered_text or "<<" in rendered_text or ">>" in rendered_text or "_style" in rendered_text or "_extra" in rendered_text:
                return None

            b_col = ov.get("back_color")
            is_trans = (b_col in ("#00000000", "transparent", None)) or (isinstance(b_col, str) and b_col.endswith("00") and len(b_col) == 9)
            bw = (int(ov["back_width"]) if ov.get("back_width") and int(ov["back_width"]) > 0 else None)
            bh = (int(ov["back_height"]) if ov.get("back_height") and int(ov["back_height"]) > 0 else None)
            is_runtime = ("runtime" in name_str.lower() or "runtime" in str(ov.get("mapping_name", "")).lower())
            is_landscape = bool(meta.get("is_landscape") or meta.get("is_backdrop") or meta.get("is_episode"))
            if is_runtime:
                if bh is None:
                    bh = 65 if is_landscape else 80
                if bw is None:
                    bw = 180 if is_landscape else 205

            font_sz = int(ov.get("font_size") or 40)
            strk_col = ov.get("stroke_color")
            strk_w = int(ov.get("stroke_width") or 0)
            if is_runtime:
                if not ov.get("font") or "inter-medium" in str(font_path).lower():
                    bold_font = self.resolve_font_path("fonts/Inter-Bold.ttf")
                    if bold_font:
                        font_path = bold_font
                if font_sz in (40, 55):
                    font_sz = 52 if is_landscape else 50
                if strk_w == 0:
                    strk_w = 2
                    strk_col = strk_col or "#000000D0"

            text_layer = {
                "name": ov.get("mapping_name", name_str),
                "type": "text",
                "text": rendered_text,
                "font_path": font_path,
                "font_size": font_sz,
                "font_color": ov.get("font_color") or "#FFFFFF",
                "stroke_color": strk_col,
                "stroke_width": strk_w,
                "image_path": str(image_path) if image_path else None,
                "horizontal_align": ov.get("horizontal_align") or ov.get("horizontal_position", "left"),
                "horizontal_offset": ov.get("horizontal_offset", 0),
                "vertical_align": ov.get("vertical_align") or ov.get("vertical_position", "top"),
                "vertical_offset": ov.get("vertical_offset", 0),
                "back_color": ov.get("back_color"),
                "back_width": bw,
                "back_height": bh,
                "back_radius": int(ov.get("back_radius") or 0),
                "back_padding": int(ov.get("back_padding") or 0),
                "back_align": ov.get("back_align", "center"),
                "addon_position": ov.get("addon_position"),
                "addon_offset": int(ov.get("addon_offset") or 0),
            }
            if ov.get("_custom_file_rule"):
                text_layer["_custom_file_rule"] = True
            return text_layer
        else:
            if not image_path:
                return None
            b_col = ov.get("back_color")
            is_trans = (b_col in ("#00000000", "transparent", None)) or (isinstance(b_col, str) and b_col.endswith("00") and len(b_col) == 9)
            image_layer = {
                "name": ov.get("mapping_name", name_str),
                "type": "image",
                "image_path": str(image_path),
                "scale_width": ov.get("scale_width"),
                "scale_height": ov.get("scale_height"),
                "horizontal_align": ov.get("horizontal_align") or ov.get("horizontal_position", "left"),
                "horizontal_offset": ov.get("horizontal_offset", 0),
                "vertical_align": ov.get("vertical_align") or ov.get("vertical_position", "top"),
                "vertical_offset": ov.get("vertical_offset", 0),
                "back_color": b_col,
                "back_width": (int(ov["back_width"]) if ov.get("back_width") and int(ov["back_width"]) > 0 else None) if not is_trans else None,
                "back_height": (int(ov["back_height"]) if ov.get("back_height") and int(ov["back_height"]) > 0 else None) if not is_trans else None,
                "back_radius": int(ov.get("back_radius") or 0),
                "back_padding": int(ov.get("back_padding") or 0),
                "back_align": ov.get("back_align", "center"),
            }
            if ov.get("_custom_file_rule"):
                image_layer["_custom_file_rule"] = True
            if name_str.strip().lower() in ("4k", "1080p", "720p", "576p", "480p", "resolution"):
                image_layer["fit_to_box"] = True
            return image_layer

    def _render_text_tokens(self, text_tpl: str, meta: Dict[str, Any]) -> str:
        res = text_tpl
        if "_style" in res or "_extra" in res:
            return ""
        rt_mins = int(meta.get("runtime_mins") or meta.get("runtime") or meta.get("duration") or 0)
        if rt_mins <= 0 and ("<<runtime" in res):
            return ""
        hours = rt_mins // 60
        mins = rt_mins % 60
        res = res.replace("<<runtimeH>>", str(hours))
        res = res.replace("<<runtimeM>>", str(mins))
        res = res.replace("<<runtime>>", str(rt_mins))
        if hours == 0 and res.startswith("0h "):
            res = res[3:]

        score = float(meta.get("rating") or meta.get("audience_rating") or 0.0)
        score_str = f"{score:.1f}" if score > 0 else ""
        for special in ["audience_rating", "user_rating", "critic_rating", "rating"]:
            if res.strip() == special:
                res = f"<<{special}>>"
            res = res.replace(f"<<{special}>>", score_str)

        st = str(meta.get("status") or "")
        res = res.replace("<<status>>", st.upper())

        ed = str(meta.get("edition") or meta.get("editionTitle") or meta.get("cut") or "")
        res = res.replace("<<edition>>", ed)
        res = res.replace("<<cut>>", ed)
        res = res.replace("<<version>>", ed)

        year_val = meta.get("year")
        year_str = str(year_val).strip() if year_val not in (None, "", 0, "0") else ""
        if not year_str and "<<year>>" in res:
            return ""
        res = res.replace("<<year>>", year_str)
        return res


# ==============================================================================
# BACKWARD COMPATIBILITY ALIASES
# ==============================================================================
KometaResolver = OverlayResolver
safe_resolve_kometa_path = safe_resolve_overlay_path

