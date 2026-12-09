"""ToS-compliant local ZIP set importer for ThePosterDB and custom artwork archives."""

from __future__ import annotations

import io
import re
import shutil
import tempfile
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image, UnidentifiedImageError

MAX_ZIP_UPLOAD_BYTES = 150 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 250 * 1024 * 1024
MAX_IMAGES_PER_ZIP = 250
MAX_SINGLE_IMAGE_BYTES = 25 * 1024 * 1024
STAGED_TTL_SECONDS = 30 * 60

SUPPORTED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
ZIP_ITEM_URL_RE = re.compile(r"^zip://([0-9a-f]{32})/([0-9a-f]{16})$")
_IMPORT_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_ITEM_ID_RE = re.compile(r"^[0-9a-f]{16}$")

_STAGING_ROOT = Path(tempfile.gettempdir()) / "posterizarr_zip_imports"

_TITLECARD_RE = re.compile(
    r"(?:^|[\s._-])(?:S(?P<s1>\d{1,3})E(?P<e1>\d{1,3})|(?<!\d)(?P<s2>\d{1,2})x(?P<e2>\d{1,3})(?!\d))(?P<tail>[\s._-].*)?$",
    re.IGNORECASE,
)
_SPECIALS_RE = re.compile(
    r"^(?P<prefix>.*?)(?:^|[\s._-]+)(?:specials?|season[\s._-]*0+)(?:\s*poster)?$",
    re.IGNORECASE,
)
_SEASON_RE = re.compile(
    r"^(?P<prefix>.*?)(?:^|[\s._-]+)(?:season|staffel|saison|stagione|temporada)[\s._-]*(?P<num>\d{1,3})(?:\s*poster)?$",
    re.IGNORECASE,
)
_BACKDROP_RE = re.compile(
    r"^(?P<prefix>.*?)(?:^|[\s._-]+)(?:backdrop|background|fanart)(?:[\s._-]*\d+)?$",
    re.IGNORECASE,
)
_SQUARE_RE = re.compile(
    r"^(?P<prefix>.*?)(?:^|[\s._-]+)(?:square[\s._-]*art|square|backgroundsquare)$",
    re.IGNORECASE,
)
_GENERIC_POSTER_STEMS = {"poster", "folder", "cover", "show", "movie", "front"}

_TPDB_SET_BY_RE = re.compile(
    r"^(?P<title>.+?)\s+set\s+by\s+(?P<creator>.+?)(?:\s*-\s*\d{4}-\d{2}-\d{2})?$",
    re.IGNORECASE,
)
_BY_CREATOR_RE = re.compile(
    r"^(?P<title>.+?)\s+by\s+(?P<creator>.+?)(?:\s*-\s*\d{4}-\d{2}-\d{2})?$",
    re.IGNORECASE,
)

_FORMAT_TO_EXT_AND_MIME = {
    "JPEG": (".jpg", "image/jpeg"),
    "PNG": (".png", "image/png"),
    "WEBP": (".webp", "image/webp"),
}
_EXT_TO_MIME = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def _resolve_staging_root(staging_root: Optional[Path] = None) -> Path:
    root = Path(staging_root) if staging_root is not None else _STAGING_ROOT
    root.mkdir(parents=True, exist_ok=True)
    return root


def prune_expired_imports(staging_root: Optional[Path] = None) -> None:
    """Remove staged ZIP import directories older than STAGED_TTL_SECONDS."""
    root = _resolve_staging_root(staging_root)
    cutoff = time.time() - STAGED_TTL_SECONDS
    for child in root.iterdir():
        if not child.is_dir():
            continue
        try:
            if child.stat().st_mtime < cutoff:
                shutil.rmtree(child, ignore_errors=True)
        except OSError:
            continue


def parse_zip_filename_meta(filename: str) -> Tuple[str, str]:
    """Extract (title, creator) from a TPDb or custom set ZIP filename."""
    clean_name = Path(filename or "upload.zip").name
    stem = clean_name[:-4] if clean_name.lower().endswith(".zip") else Path(clean_name).stem
    stem = stem.strip()
    if not stem:
        return "Uploaded ZIP Set", "Local ZIP"

    match = _TPDB_SET_BY_RE.match(stem) or _BY_CREATOR_RE.match(stem)
    if match:
        title = match.group("title").strip(" -_") or "Uploaded ZIP Set"
        creator = match.group("creator").strip(" -_") or "Local ZIP"
        return title, creator

    return stem, "Local ZIP"


def _clean_base_title(raw: str) -> str:
    return raw.strip(" -_")


def classify_zip_image_entry(
    member_path: str, fallback_title: str = ""
) -> Optional[Dict[str, Any]]:
    """Classify a single ZIP member path into Posterizarr set artwork metadata."""
    normalized = (member_path or "").replace("\\", "/").strip("/")
    if not normalized:
        return None

    parts = [p for p in normalized.split("/") if p]
    if not parts:
        return None
    if any(p == "__MACOSX" or p.startswith(".") for p in parts):
        return None

    filename = parts[-1]
    if filename.lower() == "thumbs.db":
        return None

    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED_IMAGE_EXTS:
        return None

    stem = Path(filename).stem.strip()
    parent_folder = ""
    if len(parts) >= 2:
        for candidate in reversed(parts[:-1]):
            if candidate not in (".", ".."):
                parent_folder = candidate.strip()
                break

    fallback = (fallback_title or "").strip()

    # 1. Titlecard (SxxExx or NxM)
    tc_match = _TITLECARD_RE.search(stem)
    if tc_match:
        s_num = int(tc_match.group("s1") or tc_match.group("s2"))
        e_num = int(tc_match.group("e1") or tc_match.group("e2"))
        prefix = _clean_base_title(stem[: tc_match.start()])
        tail = (tc_match.group("tail") or "").lstrip(" -_")
        base_title = prefix or parent_folder or fallback
        code = f"S{s_num:02d}E{e_num:02d}"
        label = f"{code} - {tail}" if tail else code
        return {
            "type": "titlecard",
            "label": label,
            "season_number": s_num,
            "episode_number": e_num,
            "episode_title": tail or None,
            "suggested_filename": f"{code}.jpg",
            "base_title": base_title,
            "is_generic_base": not bool(prefix or parent_folder),
            "original_filename": filename,
        }

    # 2. Specials (Season 0)
    sp_match = _SPECIALS_RE.match(stem)
    if sp_match:
        prefix = _clean_base_title(sp_match.group("prefix"))
        base_title = prefix or parent_folder or fallback
        return {
            "type": "season",
            "label": "Specials (Season 0)",
            "season_number": 0,
            "episode_number": None,
            "episode_title": None,
            "suggested_filename": "Season00.jpg",
            "base_title": base_title,
            "is_generic_base": not bool(prefix or parent_folder),
            "original_filename": filename,
        }

    # 3. Season N
    se_match = _SEASON_RE.match(stem)
    if se_match:
        s_num = int(se_match.group("num"))
        prefix = _clean_base_title(se_match.group("prefix"))
        base_title = prefix or parent_folder or fallback
        return {
            "type": "season",
            "label": "Specials (Season 0)" if s_num == 0 else f"Season {s_num}",
            "season_number": s_num,
            "episode_number": None,
            "episode_title": None,
            "suggested_filename": f"Season{s_num:02d}.jpg",
            "base_title": base_title,
            "is_generic_base": not bool(prefix or parent_folder),
            "original_filename": filename,
        }

    # 4. Backdrop / Background / Fanart
    bg_match = _BACKDROP_RE.match(stem)
    if bg_match:
        prefix = _clean_base_title(bg_match.group("prefix"))
        base_title = prefix or parent_folder or fallback
        return {
            "type": "backdrop",
            "label": "Backdrop",
            "season_number": None,
            "episode_number": None,
            "episode_title": None,
            "suggested_filename": "background.jpg",
            "base_title": base_title,
            "is_generic_base": not bool(prefix or parent_folder),
            "original_filename": filename,
        }

    # 5. Square Art
    sq_match = _SQUARE_RE.match(stem)
    if sq_match:
        prefix = _clean_base_title(sq_match.group("prefix"))
        base_title = prefix or parent_folder or fallback
        return {
            "type": "square_art",
            "label": "Square Art",
            "season_number": None,
            "episode_number": None,
            "episode_title": None,
            "suggested_filename": "square.jpg",
            "base_title": base_title,
            "is_generic_base": not bool(prefix or parent_folder),
            "original_filename": filename,
        }

    # 6. Poster (default)
    is_generic_stem = stem.lower() in _GENERIC_POSTER_STEMS
    if is_generic_stem:
        base_title = parent_folder or fallback
        is_generic_base = not bool(parent_folder)
    else:
        base_title = stem
        is_generic_base = False

    return {
        "type": "poster",
        "label": "Poster",
        "season_number": None,
        "episode_number": None,
        "episode_title": None,
        "suggested_filename": "poster.jpg",
        "base_title": base_title,
        "is_generic_base": is_generic_base,
        "original_filename": filename,
    }


def _item_sort_key(item: Dict[str, Any]) -> Tuple[int, int, int, str]:
    type_order = {
        "poster": 0,
        "backdrop": 1,
        "square_art": 2,
        "season": 3,
        "titlecard": 4,
    }.get(item.get("type", ""), 9)
    s_num = int(item.get("season_number") or 0)
    e_num = int(item.get("episode_number") or 0)
    return (type_order, s_num, e_num, str(item.get("original_filename") or ""))


def _build_counts(items: List[Dict[str, Any]]) -> Dict[str, int]:
    counts = {
        "posters": 0,
        "backdrops": 0,
        "seasons": 0,
        "titlecards": 0,
        "square_arts": 0,
    }
    for item in items:
        t = item.get("type")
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


def stage_and_parse_zip(
    zip_bytes: bytes,
    filename: str = "upload.zip",
    staging_root: Optional[Path] = None,
) -> Dict[str, Any]:
    """Validate, extract, classify, and group images from a TPDb / artwork ZIP."""
    if not zip_bytes:
        raise ValueError("Uploaded ZIP file is empty.")
    if len(zip_bytes) > MAX_ZIP_UPLOAD_BYTES:
        raise ValueError(
            f"ZIP archive exceeds maximum upload limit of {MAX_ZIP_UPLOAD_BYTES // (1024 * 1024)} MB."
        )

    root = _resolve_staging_root(staging_root)
    prune_expired_imports(root)

    try:
        zf_ctx = zipfile.ZipFile(io.BytesIO(zip_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise ValueError("Invalid ZIP archive.") from exc

    zip_title, creator = parse_zip_filename_meta(filename)
    import_id = uuid.uuid4().hex
    stage_dir = root / import_id
    stage_dir.mkdir(parents=True, exist_ok=True)

    warnings: List[str] = []
    staged_entries: List[Dict[str, Any]] = []
    total_uncompressed = 0

    try:
        with zf_ctx as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue

                classified = classify_zip_image_entry(
                    info.filename, fallback_title=zip_title
                )
                if classified is None:
                    normalized_name = (info.filename or "").replace("\\", "/")
                    base = normalized_name.rsplit("/", 1)[-1]
                    if (
                        base
                        and "__MACOSX" not in normalized_name
                        and not base.startswith(".")
                        and base.lower() != "thumbs.db"
                    ):
                        warnings.append(f"Skipped non-image file: {base}")
                    continue

                if len(staged_entries) >= MAX_IMAGES_PER_ZIP:
                    warnings.append(
                        f"Reached maximum of {MAX_IMAGES_PER_ZIP} images per ZIP; remaining files were skipped."
                    )
                    break

                if info.file_size > MAX_SINGLE_IMAGE_BYTES:
                    warnings.append(
                        f"Skipped oversized image (>25 MB): {classified['original_filename']}"
                    )
                    continue

                with zf.open(info, "r") as member_fp:
                    raw = member_fp.read(MAX_SINGLE_IMAGE_BYTES + 1)

                if len(raw) > MAX_SINGLE_IMAGE_BYTES:
                    warnings.append(
                        f"Skipped oversized image (>25 MB): {classified['original_filename']}"
                    )
                    continue

                total_uncompressed += len(raw)
                if total_uncompressed > MAX_UNCOMPRESSED_BYTES:
                    warnings.append(
                        f"Reached maximum uncompressed archive limit of {MAX_UNCOMPRESSED_BYTES // (1024 * 1024)} MB."
                    )
                    break

                try:
                    with Image.open(io.BytesIO(raw)) as img:
                        img_format = (img.format or "").upper()
                        img.verify()
                except (UnidentifiedImageError, Exception):
                    warnings.append(
                        f"Skipped corrupt or unsupported image: {classified['original_filename']}"
                    )
                    continue

                ext_mime = _FORMAT_TO_EXT_AND_MIME.get(img_format)
                if ext_mime is None:
                    orig_ext = Path(classified["original_filename"]).suffix.lower()
                    if orig_ext not in SUPPORTED_IMAGE_EXTS:
                        warnings.append(
                            f"Skipped unsupported image format '{img_format or orig_ext}': {classified['original_filename']}"
                        )
                        continue
                    safe_ext = ".jpg" if orig_ext == ".jpeg" else orig_ext
                else:
                    safe_ext = ext_mime[0]

                item_id = uuid.uuid4().hex[:16]
                dest_file = stage_dir / f"{item_id}{safe_ext}"
                dest_file.write_bytes(raw)

                classified["item_id"] = item_id
                staged_entries.append(classified)
    except Exception:
        shutil.rmtree(stage_dir, ignore_errors=True)
        raise

    if not staged_entries:
        shutil.rmtree(stage_dir, ignore_errors=True)
        raise ValueError("No valid poster or artwork images found in ZIP archive.")

    # Group items by normalized base_title
    named_groups: Dict[str, List[Dict[str, Any]]] = {}
    generic_items: List[Dict[str, Any]] = []
    for entry in staged_entries:
        base = (entry.get("base_title") or "").strip()
        if entry.get("is_generic_base") or not base:
            generic_items.append(entry)
        else:
            named_groups.setdefault(base.lower(), []).append(entry)

    if len(named_groups) == 1 and generic_items:
        only_key = next(iter(named_groups))
        named_groups[only_key].extend(generic_items)
        generic_items = []
    elif generic_items:
        fallback_group = (zip_title or "Uploaded ZIP Set").strip()
        named_groups.setdefault(fallback_group.lower(), []).extend(generic_items)

    sets: List[Dict[str, Any]] = []
    for idx, (_norm_key, group_entries) in enumerate(named_groups.items()):
        group_entries.sort(key=_item_sort_key)
        display_title = ""
        for entry in group_entries:
            candidate = (entry.get("base_title") or "").strip()
            if candidate:
                display_title = candidate
                break
        if not display_title:
            display_title = zip_title or "Uploaded ZIP Set"

        items: List[Dict[str, Any]] = []
        for item_idx, entry in enumerate(group_entries):
            item_id = entry["item_id"]
            etype = entry["type"]
            if etype == "season":
                key = f"season_{int(entry['season_number']):02d}_{item_id[:8]}"
            elif etype == "titlecard":
                key = f"s{int(entry['season_number']):02d}e{int(entry['episode_number']):02d}_{item_id[:8]}"
            else:
                key = f"{etype}_{item_idx}_{item_id[:8]}"

            items.append(
                {
                    "key": key,
                    "type": etype,
                    "label": entry["label"],
                    "season_number": entry["season_number"],
                    "episode_number": entry["episode_number"],
                    "episode_title": entry["episode_title"],
                    "language": None,
                    "asset_id": item_id,
                    "url": f"zip://{import_id}/{item_id}",
                    "thumb_url": f"/api/tpdb/zip-image/{import_id}/{item_id}",
                    "suggested_filename": entry["suggested_filename"],
                    "original_filename": entry["original_filename"],
                }
            )

        counts = _build_counts(items)
        inferred_type = (
            "show" if (counts["seasons"] > 0 or counts["titlecards"] > 0) else "movie"
        )
        sets.append(
            {
                "id": f"zip:{import_id}:{idx}",
                "title": display_title,
                "folder_hint": display_title,
                "creator": creator,
                "date_updated": "",
                "popularity": 0,
                "media_type": inferred_type,
                "source": "tpdb_zip",
                "counts": counts,
                "items": items,
            }
        )

    return {
        "success": True,
        "import_id": import_id,
        "sets": sets,
        "warnings": warnings,
    }


def is_zip_item_url(url: str) -> bool:
    return bool(ZIP_ITEM_URL_RE.match(str(url or "").strip()))


def read_staged_image_by_ids(
    import_id: str,
    item_id: str,
    staging_root: Optional[Path] = None,
) -> Tuple[bytes, str]:
    clean_import = str(import_id or "").strip()
    clean_item = str(item_id or "").strip()
    if not _IMPORT_ID_RE.match(clean_import) or not _ITEM_ID_RE.match(clean_item):
        raise ValueError("Invalid staged ZIP image identifier")

    root = _resolve_staging_root(staging_root)
    stage_dir = (root / clean_import).resolve()
    if not stage_dir.is_dir():
        raise FileNotFoundError("Staged ZIP import has expired or does not exist")

    for ext in (".jpg", ".jpeg", ".png", ".webp"):
        candidate = stage_dir / f"{clean_item}{ext}"
        if candidate.is_file():
            return candidate.read_bytes(), _EXT_TO_MIME.get(ext, "image/jpeg")

    raise FileNotFoundError("Staged ZIP image not found")


def read_staged_image(
    url: str,
    staging_root: Optional[Path] = None,
) -> Tuple[bytes, str]:
    match = ZIP_ITEM_URL_RE.match(str(url or "").strip())
    if not match:
        raise ValueError("Invalid staged ZIP image URL")
    return read_staged_image_by_ids(
        match.group(1), match.group(2), staging_root=staging_root
    )
