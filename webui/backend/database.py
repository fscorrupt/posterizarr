"""
Database module for ImageChoices tracking
"""

import sqlite3
from pathlib import Path
from typing import List, Dict, Optional, Tuple, Set
import logging
import csv
import re
import threading
from datetime import datetime, timedelta
from urllib.parse import urlparse

logger = logging.getLogger(__name__)


def _is_themoviedb_url(value: str) -> bool:
    candidate = (value or "").strip().lower()
    if "://" not in candidate:
        return False
    host = urlparse(candidate).hostname or ""
    return host == "themoviedb.org" or host.endswith(".themoviedb.org")

_SEASON_SPECIALS_RE = re.compile(
    r"\b(?:specials?|sonderfolgen|sp[eé]ciaux|especiales)\b",
    re.IGNORECASE,
)
_SEASON_LABEL_RE = re.compile(
    r"(?:season|staffel|saison|temporada|stagione|sezon|seizoen|s[äa]song|sesong|s[æa]son|kausi|сезон|シーズン|季)[\s#:.-]*0*(\d+)",
    re.IGNORECASE,
)
_SEASON_WORD_ORDINALS: Dict[str, int] = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eins": 1,
    "zwei": 2,
    "drei": 3,
    "vier": 4,
    "fünf": 5,
    "fuenf": 5,
    "sechs": 6,
    "sieben": 7,
    "acht": 8,
    "neun": 9,
    "zehn": 10,
}
_SEASON_WORD_RE = re.compile(
    r"\b(?:season|staffel|saison)\s+(" + "|".join(_SEASON_WORD_ORDINALS.keys()) + r")\b",
    re.IGNORECASE,
)
_SEASON_URL_RE = re.compile(
    r"/seasons?/(?:(?:official|aired|dvd|absolute)/)?0*(\d{1,4})(?:/|$|\?)",
    re.IGNORECASE,
)
# Exclude single-letter Roman numerals (I, V, X) to avoid false positives on titles like "Gen V".
_SEASON_ROMAN_NUMERALS: Dict[str, int] = {
    "II": 2,
    "III": 3,
    "IV": 4,
    "VI": 6,
    "VII": 7,
    "VIII": 8,
    "IX": 9,
}
_SEASON_TRAILING_ROMAN_RE = re.compile(r"(?:^|\s)(II|III|IV|VI|VII|VIII|IX)\s*$")


def extract_season_number(title: str, fav_provider_link: str = "") -> Optional[int]:
    """Extract an integer season number from a localized title or provider URL."""
    raw = str(title or "").strip()
    tail = raw.split("|")[-1].strip() if "|" in raw else raw

    if raw:
        match = _SEASON_LABEL_RE.search(tail) or _SEASON_LABEL_RE.search(raw)
        if match:
            return int(match.group(1))
        word_match = _SEASON_WORD_RE.search(tail)
        if word_match:
            return _SEASON_WORD_ORDINALS[word_match.group(1).lower()]
        if _SEASON_SPECIALS_RE.search(tail):
            return 0

    url_match = _SEASON_URL_RE.search(str(fav_provider_link or ""))
    if url_match:
        return int(url_match.group(1))

    if "|" in raw and tail:
        num_match = re.search(r"\b0*(\d{1,4})\s*$", tail)
        if num_match:
            return int(num_match.group(1))
        roman_match = _SEASON_TRAILING_ROMAN_RE.search(tail)
        if roman_match:
            return _SEASON_ROMAN_NUMERALS[roman_match.group(1)]

    return None


def extract_season_stem(title: str, fav_provider_link: str = "") -> Optional[str]:
    """Resolve localized season/special titles or provider URLs to canonical SeasonXX stem."""
    num = extract_season_number(title, fav_provider_link)
    if num is None:
        return None
    return f"Season{str(num).zfill(2)}"


class ImageChoicesDB:
    """Database handler for ImageChoices.csv data"""

    def __init__(self, db_path: Path):
        self.db_path = db_path
        self.lock = threading.RLock()  # Thread-safety lock
        self.init_database()

    def _get_connection(self):
        """Helper to create a new, thread-safe connection"""
        conn = sqlite3.connect(self.db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    def init_database(self):
        """Initialize the database and create table if it doesn't exist"""
        logger.info("=" * 60)
        logger.info("INITIALIZING IMAGECHOICES DATABASE")
        logger.debug(f"Database path: {self.db_path}")

        try:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)

            with self.lock:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS imagechoices (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        Title TEXT NOT NULL,
                        Type TEXT,
                        Rootfolder TEXT,
                        LibraryName TEXT,
                        Language TEXT,
                        Fallback TEXT,
                        TextTruncated TEXT,
                        DownloadSource TEXT,
                        FavProviderLink TEXT,
                        Manual TEXT,
                        tmdbid TEXT,
                        tvdbid TEXT,
                        imdbid TEXT,
                        LogoSource TEXT,
                        LogoLanguage TEXT,
                        LogoTextFallback TEXT,
                        created_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        updated_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        UNIQUE(Title, Rootfolder, Type, LibraryName)
                    )
                """
                )

                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS skipped_items (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        Title TEXT NOT NULL,
                        Type TEXT,
                        Rootfolder TEXT,
                        LibraryName TEXT,
                        server_type TEXT,
                        item_id TEXT,
                        poster_path TEXT,
                        year TEXT,
                        overview TEXT,
                        media_url TEXT,
                        skipped_at TIMESTAMP DEFAULT (datetime('now', 'localtime')),
                        UNIQUE(Title, Rootfolder, Type, LibraryName)
                    )
                """
                )

                # Add index for faster lookups
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_rootfolder ON imagechoices(Rootfolder)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_title ON imagechoices(Title)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_created_at ON imagechoices(created_at)"
                )

                conn.commit()
                conn.close()

            # Run schema migration check to add columns to existing DBs
            self.check_schema_updates()

            logger.info("✓ ImageChoices database initialized successfully")
            logger.info("=" * 60)
        except sqlite3.Error as e:
            logger.error(f"Error initializing ImageChoices database: {e}")
            if 'conn' in locals():
                conn.rollback()
                conn.close()
            raise

    def check_schema_updates(self):
        """
        Automatic Schema Migration:
        Checks for missing columns and adds them dynamically.
        This allows updates without deleting the database.
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                # Get list of existing columns in the table
                cursor.execute("PRAGMA table_info(imagechoices)")
                existing_columns = {row['name'] for row in cursor.fetchall()}

                # Define columns that MUST exist and their types
                required_columns = {
                    "LogoSource": "TEXT",
                    "LogoLanguage": "TEXT",
                    "LogoTextFallback": "TEXT"
                }

                # Check and Add
                changes_made = False
                for col_name, col_type in required_columns.items():
                    if col_name not in existing_columns:
                        logger.info(f"MIGRATION: Adding missing column '{col_name}' to database...")
                        cursor.execute(f"ALTER TABLE imagechoices ADD COLUMN {col_name} {col_type}")
                        changes_made = True

                if changes_made:
                    conn.commit()
                    logger.info("✓ Schema migration for imagechoices completed successfully")
                else:
                    logger.debug("ImageChoices schema is up to date")

                # ==========================================
                # Migrate skipped_items table
                # ==========================================
                cursor.execute("PRAGMA table_info(skipped_items)")
                existing_skipped_columns = {row['name'] for row in cursor.fetchall()}

                required_skipped_columns = {
                    "poster_path": "TEXT",
                    "year": "TEXT",
                    "overview": "TEXT",
                    "media_url": "TEXT"
                }

                skipped_changes_made = False
                for col_name, col_type in required_skipped_columns.items():
                    if col_name not in existing_skipped_columns:
                        logger.info(f"MIGRATION: Adding missing column '{col_name}' to skipped_items database...")
                        cursor.execute(f"ALTER TABLE skipped_items ADD COLUMN {col_name} {col_type}")
                        skipped_changes_made = True

                if skipped_changes_made:
                    conn.commit()
                    logger.info("✓ Schema migration for skipped_items completed successfully")
                else:
                    logger.debug("skipped_items schema is up to date")

                conn.close()
            except sqlite3.Error as e:
                logger.error(f"Error during schema migration: {e}")
                if 'conn' in locals():
                    conn.close()

    def close(self):
        """Close connection - No longer needed as connections are per-function."""
        pass

    def insert_choice(self, **kwargs) -> int:
        """Insert a new choice into the database"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                columns = ", ".join(kwargs.keys())
                placeholders = ", ".join("?" * len(kwargs))
                values = list(kwargs.values())

                query = f"INSERT OR IGNORE INTO imagechoices ({columns}) VALUES ({placeholders})"
                cursor.execute(query, values)

                inserted_id = cursor.lastrowid
                conn.commit()
                conn.close()
                return inserted_id
            except sqlite3.Error as e:
                logger.error(f"Error inserting choice: {e}")
                if 'conn' in locals():
                    conn.rollback()
                    conn.close()
                raise

    def get_all_choices(self) -> List[sqlite3.Row]:
        """Get all choices from the database"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM imagechoices ORDER BY id DESC")
                rows = cursor.fetchall()
                conn.close()
                return rows
            except sqlite3.Error as e:
                logger.error(f"Error getting all choices: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    # NEW METHODS FOR RUNTIME HISTORY & ANALYTICS

    def get_assets_created_between(
        self,
        start_date: str,
        end_date: str,
        s_eu: Optional[str] = None,
        e_eu: Optional[str] = None,
        run_id: Optional[int] = None,
        additional_ranges: Optional[List[Tuple[str, str]]] = None,
    ) -> List[sqlite3.Row]:
        """Get assets created or updated within a specific time range or linked by run_id"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                # 1. If run_id is supplied and column exists, attempt direct run_id lookup
                try:
                    cursor.execute("PRAGMA table_info(imagechoices)")
                    cols = [row["name"] for row in cursor.fetchall()]
                    if "run_id" in cols and run_id:
                        cursor.execute(
                            "SELECT * FROM imagechoices WHERE run_id = ? ORDER BY id DESC",
                            (run_id,),
                        )
                        run_rows = cursor.fetchall()
                        if run_rows:
                            conn.close()
                            return run_rows
                except Exception as e_col:
                    logger.debug(f"run_id column check: {e_col}")

                # 2. Match by created_at or updated_at using replace(..., 'T', ' ')
                # This ensures ISO strings like '2026-10-21T06:53:20' match '2026-10-21 06:53:20' correctly.
                where_clauses = [
                    "(replace(created_at, 'T', ' ') >= ? AND replace(created_at, 'T', ' ') <= ?)",
                    "(replace(updated_at, 'T', ' ') >= ? AND replace(updated_at, 'T', ' ') <= ?)",
                ]
                params = [start_date, end_date, start_date, end_date]

                if s_eu and e_eu:
                    where_clauses.append("(created_at >= ? AND created_at <= ?)")
                    params.extend([s_eu, e_eu])
                    where_clauses.append("(updated_at >= ? AND updated_at <= ?)")
                    params.extend([s_eu, e_eu])

                if additional_ranges:
                    for r_start, r_end in additional_ranges:
                        where_clauses.append("(replace(created_at, 'T', ' ') >= ? AND replace(created_at, 'T', ' ') <= ?)")
                        where_clauses.append("(replace(updated_at, 'T', ' ') >= ? AND replace(updated_at, 'T', ' ') <= ?)")
                        params.extend([r_start, r_end, r_start, r_end])

                sql = f"SELECT * FROM imagechoices WHERE ({' OR '.join(where_clauses)}) ORDER BY COALESCE(updated_at, created_at) DESC"
                cursor.execute(sql, params)
                rows = cursor.fetchall()

                # Deduplicate by id if ranges overlap
                seen_ids = set()
                unique_rows = []
                for row in rows:
                    row_id = row["id"] if "id" in row.keys() else id(row)
                    if row_id not in seen_ids:
                        seen_ids.add(row_id)
                        unique_rows.append(row)

                conn.close()
                return unique_rows
            except sqlite3.Error as e:
                logger.error(f"Error getting assets by date range: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def get_provider_stats_by_date(self, days: int = 30) -> List[Dict]:
        """
        Get daily statistics of asset providers (TMDB, TVDB, Fanart)
        Returns list of {date: 'YYYY-MM-DD', TMDB: 5, TVDB: 2, ...}
        """
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                # Calculate cutoff date
                cutoff_date = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")

                # Use substr for reliable YYYY-MM-DD extraction across all SQLite versions
                query = """
                    SELECT
                        substr(created_at, 1, 10) as day,
                        CASE
                            WHEN LOWER(DownloadSource) LIKE '%tmdb%' OR LOWER(DownloadSource) LIKE '%themoviedb%' THEN 'TMDB'
                            WHEN LOWER(DownloadSource) LIKE '%tvdb%' OR LOWER(DownloadSource) LIKE '%thetvdb%' THEN 'TVDB'
                            WHEN LOWER(DownloadSource) LIKE '%fanart%' THEN 'Fanart'
                            ELSE 'Other'
                        END as provider,
                        COUNT(*) as count
                    FROM imagechoices
                    WHERE created_at >= ?
                    GROUP BY day, provider
                    ORDER BY day ASC
                """

                cursor.execute(query, (cutoff_date,))
                rows = cursor.fetchall()
                conn.close()

                # Pivot data
                stats_by_day = {}

                for row in rows:
                    day = row['day']
                    if not day or len(day) != 10: continue

                    provider = row['provider']
                    count = row['count']

                    if day not in stats_by_day:
                        stats_by_day[day] = {"date": day, "TMDB": 0, "TVDB": 0, "Fanart": 0, "Other": 0}

                    stats_by_day[day][provider] = count

                # Sort by date
                return sorted(list(stats_by_day.values()), key=lambda x: x['date'])

            except sqlite3.Error as e:
                logger.error(f"Error getting provider stats: {e}")
                if 'conn' in locals():
                    conn.close()
                return []
    #-------------------------------------------------

    def get_choice_by_id(self, record_id: int) -> Optional[sqlite3.Row]:
        """Get a specific choice by its ID"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM imagechoices WHERE id = ?", (record_id,))
                row = cursor.fetchone()
                conn.close()
                return row
            except sqlite3.Error as e:
                logger.error(f"Error getting choice by ID: {e}")
                if 'conn' in locals():
                    conn.close()
                return None

    def get_choice_by_title(self, title: str) -> Optional[sqlite3.Row]:
        """Get a specific choice by its Title"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM imagechoices WHERE Title = ?", (title,))
                row = cursor.fetchone()
                conn.close()
                return row
            except sqlite3.Error as e:
                logger.error(f"Error getting choice by Title: {e}")
                if 'conn' in locals():
                    conn.close()
                return None

    def get_choice_by_rootfolder(self, rootfolder: str) -> Optional[sqlite3.Row]:
        """Get a specific choice by its Rootfolder"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM imagechoices WHERE Rootfolder = ?", (rootfolder,))
                row = cursor.fetchone()
                conn.close()
                return row
            except sqlite3.Error as e:
                logger.error(f"Error getting choice by Rootfolder: {e}")
                if 'conn' in locals():
                    conn.close()
                return None

    def get_choices_by_rootfolder(self, rootfolder: str) -> List[sqlite3.Row]:
        """Get all choices for a Rootfolder"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute(
                    "SELECT * FROM imagechoices WHERE Rootfolder = ? ORDER BY id DESC",
                    (rootfolder,),
                )
                rows = cursor.fetchall()
                conn.close()
                return rows
            except sqlite3.Error as e:
                logger.error(f"Error getting choices by Rootfolder: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def update_choice(self, record_id: int, **kwargs):
        """Update an existing choice and auto-update 'updated_at'"""
        allowed_columns = {
            "Title", "Type", "Rootfolder", "LibraryName", "Language",
            "Fallback", "TextTruncated", "DownloadSource", "FavProviderLink",
            "Manual", "tmdbid", "tvdbid", "imdbid", "LogoSource",
            "LogoLanguage", "LogoTextFallback"
        }
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                set_clause_parts = ["updated_at = (datetime('now', 'localtime'))"]
                values = []

                for k, v in kwargs.items():
                    if k in allowed_columns:
                        set_clause_parts.append(f'"{k}" = ?')
                        values.append(v)
                    else:
                        logger.warning(f"Ignored unauthorized column update attempt: {k}")

                if len(set_clause_parts) == 1:
                    return

                set_clause = ", ".join(set_clause_parts)
                values.append(record_id)

                query = f"UPDATE imagechoices SET {set_clause} WHERE id = ?"
                cursor.execute(query, values) # nosec B608
                conn.commit()
                conn.close()
            except sqlite3.Error as e:
                logger.error(f"Error updating choice: {e}")
                if 'conn' in locals():
                    conn.rollback()
                    conn.close()
                raise

    def delete_choice(self, record_id: int):
        """Delete a choice by its ID"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute("DELETE FROM imagechoices WHERE id = ?", (record_id,))
                conn.commit()
                conn.close()
            except sqlite3.Error as e:
                logger.error(f"Error deleting choice: {e}")
                if 'conn' in locals():
                    conn.rollback()
                    conn.close()
                raise

    def delete_choices_by_library_rootfolder(self, library_name: str, rootfolder: str) -> int:
        """Delete non-collection imagechoices rows for a deleted media item's library + rootfolder."""
        lib_norm = str(library_name or "").strip().lower()
        root_norm = str(rootfolder or "").strip().lower()
        if not lib_norm or not root_norm:
            return 0
        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.execute(
                    """
                    DELETE FROM imagechoices
                    WHERE LOWER(TRIM(LibraryName)) = ?
                      AND LOWER(TRIM(Rootfolder)) = ?
                      AND LOWER(COALESCE(Type, '')) NOT LIKE '%collection%'
                    """,
                    (lib_norm, root_norm),
                )
                deleted = cursor.rowcount
                conn.commit()
                return deleted
            except sqlite3.Error as e:
                logger.error(
                    "Error deleting imagechoices for %s / %s: %s",
                    library_name,
                    rootfolder,
                    e,
                )
                if conn is not None:
                    conn.rollback()
                return 0
            finally:
                if conn is not None:
                    conn.close()

    def delete_skipped_items_by_library_rootfolder(self, library_name: str, rootfolder: str) -> int:
        """Delete skipped_items rows matching a deleted media item's library + rootfolder."""
        lib_norm = str(library_name or "").strip().lower()
        root_norm = str(rootfolder or "").strip().lower()
        if not lib_norm or not root_norm:
            return 0
        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.execute(
                    """
                    DELETE FROM skipped_items
                    WHERE LOWER(TRIM(LibraryName)) = ?
                      AND LOWER(TRIM(Rootfolder)) = ?
                    """,
                    (lib_norm, root_norm),
                )
                deleted = cursor.rowcount
                conn.commit()
                return deleted
            except sqlite3.Error as e:
                logger.error(
                    "Error deleting skipped_items for %s / %s: %s",
                    library_name,
                    rootfolder,
                    e,
                )
                if conn is not None:
                    conn.rollback()
                return 0
            finally:
                if conn is not None:
                    conn.close()

    def prune_missing_from_libraries(
        self,
        active_by_library: Dict[str, Set[str]],
        prune_skipped: bool = False,
        max_prune_ratio: Optional[float] = None,
        min_library_items: int = 20,
    ) -> Dict[str, int]:
        """Remove stale Action Center rows whose rootfolder no longer exists in the inspected libraries."""
        normalized: Dict[str, Set[str]] = {}
        for lib_name, roots in (active_by_library or {}).items():
            lib_norm = str(lib_name or "").strip().lower()
            if not lib_norm:
                continue
            root_set = {str(r).strip().lower() for r in (roots or ()) if r is not None and str(r).strip()}
            if root_set:
                normalized.setdefault(lib_norm, set()).update(root_set)

        if not normalized:
            return {"imagechoices_deleted": 0, "skipped_deleted": 0, "libraries_checked": 0}

        imagechoices_deleted = 0
        skipped_deleted = 0
        libraries_checked = 0
        chunk_size = 500

        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                for lib_norm, active_roots in normalized.items():
                    cursor.execute(
                        """
                        SELECT id, Rootfolder FROM imagechoices
                        WHERE LOWER(TRIM(LibraryName)) = ?
                          AND Rootfolder IS NOT NULL
                          AND TRIM(Rootfolder) != ''
                          AND LOWER(COALESCE(Type, '')) NOT LIKE '%collection%'
                        """,
                        (lib_norm,),
                    )
                    rows = cursor.fetchall()
                    if max_prune_ratio is not None:
                        total_roots = {str(row["Rootfolder"]).strip().lower() for row in rows}
                        stale_roots = {r for r in total_roots if r not in active_roots}
                        if (
                            len(total_roots) >= min_library_items
                            and stale_roots
                            and (len(stale_roots) / len(total_roots)) > max_prune_ratio
                        ):
                            logger.warning(
                                "Skipping automatic Action Center prune for library '%s': %d/%d rootfolders (%.1f%%) missing exceeds safety threshold (%.0f%%).",
                                lib_norm,
                                len(stale_roots),
                                len(total_roots),
                                (len(stale_roots) / len(total_roots)) * 100.0,
                                max_prune_ratio * 100.0,
                            )
                            continue

                    libraries_checked += 1
                    stale_ids = [
                        row["id"]
                        for row in rows
                        if str(row["Rootfolder"]).strip().lower() not in active_roots
                    ]
                    for start in range(0, len(stale_ids), chunk_size):
                        batch = stale_ids[start:start + chunk_size]
                        placeholders = ",".join("?" for _ in batch)
                        cursor.execute(f"DELETE FROM imagechoices WHERE id IN ({placeholders})", batch)
                        imagechoices_deleted += cursor.rowcount

                    if prune_skipped:
                        cursor.execute(
                            """
                            SELECT id, Rootfolder FROM skipped_items
                            WHERE LOWER(TRIM(LibraryName)) = ?
                              AND Rootfolder IS NOT NULL
                              AND TRIM(Rootfolder) != ''
                            """,
                            (lib_norm,),
                        )
                        stale_skipped_ids = [
                            row["id"]
                            for row in cursor.fetchall()
                            if str(row["Rootfolder"]).strip().lower() not in active_roots
                        ]
                        for start in range(0, len(stale_skipped_ids), chunk_size):
                            batch = stale_skipped_ids[start:start + chunk_size]
                            placeholders = ",".join("?" for _ in batch)
                            cursor.execute(f"DELETE FROM skipped_items WHERE id IN ({placeholders})", batch)
                            skipped_deleted += cursor.rowcount

                conn.commit()
                return {
                    "imagechoices_deleted": imagechoices_deleted,
                    "skipped_deleted": skipped_deleted,
                    "libraries_checked": libraries_checked,
                }
            except sqlite3.Error as e:
                logger.error("Error pruning stale Action Center entries: %s", e)
                if conn is not None:
                    conn.rollback()
                return {"imagechoices_deleted": 0, "skipped_deleted": 0, "libraries_checked": 0}
            finally:
                if conn is not None:
                    conn.close()

    def import_from_csv(self, csv_path: Path) -> dict:
        """
        Import data from ImageChoices.csv, inserting new records
        and updating existing ones based on the unique key.
        """
        if not csv_path.exists():
            return {"added": 0, "updated": 0, "skipped": 0, "errors": 0, "error_details": []}

        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.cursor()

                records_to_upsert = []
                errors = 0
                error_details = []

                with open(csv_path, "r", encoding="utf-8-sig", errors="ignore") as f:
                    raw_reader = csv.reader(f, delimiter=";")
                    header = next(raw_reader, None)
                    if not header:
                        return {"added": 0, "updated": 0, "skipped": 0, "errors": 0, "error_details": []}
                    clean_header = [str(h).strip('"').strip() for h in header]
                    expected_min_cols = 4
                    # Track minimum index required for core columns when present in header
                    core_indices = [
                        idx for idx, name in enumerate(clean_header)
                        if name in ("Title", "Type", "Rootfolder", "LibraryName")
                    ]
                    if core_indices:
                        expected_min_cols = max(core_indices) + 1

                    for i, raw_values in enumerate(raw_reader):
                        try:
                            if not raw_values or all(not str(v).strip('"').strip() for v in raw_values):
                                continue
                            # Skip incomplete/mid-write CSV lines missing required core columns
                            if len(raw_values) < expected_min_cols:
                                logger.debug(f"Skipping incomplete CSV row {i+1} ({len(raw_values)}/{expected_min_cols} columns)")
                                continue

                            clean_row = {
                                clean_header[idx]: str(raw_values[idx]).strip('"').strip()
                                for idx in range(min(len(clean_header), len(raw_values)))
                                if clean_header[idx]
                            }

                            row_title = clean_row.get("Title", "")
                            row_type = clean_row.get("Type", "")
                            row_root = clean_row.get("Rootfolder", "")
                            row_lib = clean_row.get("LibraryName", "")
                            if not row_title and not row_root:
                                continue
                            if (
                                not row_type
                                or not row_lib
                                or "://" in row_type
                                or "://" in row_lib
                                or "/" in row_type
                                or _is_themoviedb_url(row_title)
                                or row_title.lower().startswith(("org/", "emoviedb.org/", "ages/"))
                            ):
                                logger.debug(f"Skipping malformed CSV row {i+1} (Title={row_title!r}, Type={row_type!r}, LibraryName={row_lib!r})")
                                continue

                            records_to_upsert.append((
                                row_title,
                                row_type,
                                row_root,
                                row_lib,
                                clean_row.get("Language", ""),
                                clean_row.get("Fallback", ""),
                                clean_row.get("TextTruncated", ""),
                                clean_row.get("Download Source", ""),
                                clean_row.get("Fav Provider Link", ""),
                                clean_row.get("Manual", ""),
                                clean_row.get("Logo Source", ""),
                                clean_row.get("Logo Language", ""),
                                clean_row.get("Logo TextFallback", ""),
                            ))
                        except Exception as e_row:
                            logger.warning(f"Error processing CSV row {i+1}: {e_row}")
                            errors += 1
                            error_details.append(f"Row {i+1}: {str(e_row)}")

                if records_to_upsert:
                    cursor.execute("SELECT COUNT(*) FROM imagechoices")
                    rows_before = cursor.fetchone()[0]

                    cursor.execute("SELECT total_changes()")
                    changes_before = cursor.fetchone()[0]

                    # UPSERT Logic
                    sql_upsert = """
                        INSERT INTO imagechoices (
                            Title, Type, Rootfolder, LibraryName, Language,
                            Fallback, TextTruncated, DownloadSource, FavProviderLink, Manual,
                            LogoSource, LogoLanguage, LogoTextFallback
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(Title, Rootfolder, Type, LibraryName) DO UPDATE SET
                            Language = excluded.Language,
                            Fallback = excluded.Fallback,
                            TextTruncated = excluded.TextTruncated,
                            DownloadSource = excluded.DownloadSource,
                            FavProviderLink = excluded.FavProviderLink,
                            Manual = excluded.Manual,
                            LogoSource = excluded.LogoSource,
                            LogoLanguage = excluded.LogoLanguage,
                            LogoTextFallback = excluded.LogoTextFallback,
                            updated_at = (datetime('now', 'localtime'))
                        WHERE
                            imagechoices.Language IS NOT excluded.Language OR
                            imagechoices.Fallback IS NOT excluded.Fallback OR
                            imagechoices.TextTruncated IS NOT excluded.TextTruncated OR
                            imagechoices.DownloadSource IS NOT excluded.DownloadSource OR
                            imagechoices.FavProviderLink IS NOT excluded.FavProviderLink OR
                            imagechoices.Manual IS NOT excluded.Manual OR
                            imagechoices.LogoSource IS NOT excluded.LogoSource OR
                            imagechoices.LogoLanguage IS NOT excluded.LogoLanguage OR
                            imagechoices.LogoTextFallback IS NOT excluded.LogoTextFallback
                    """

                    cursor.executemany(sql_upsert, records_to_upsert)
                    conn.commit()

                    cursor.execute("SELECT total_changes()")
                    changes_after = cursor.fetchone()[0]

                    cursor.execute("SELECT COUNT(*) FROM imagechoices")
                    rows_after = cursor.fetchone()[0]

                    conn.close()

                    total_changes = changes_after - changes_before
                    added_count = rows_after - rows_before
                    updated_count = total_changes - added_count
                    skipped_count = len(records_to_upsert) - total_changes

                    return {
                        "added": added_count,
                        "updated": updated_count,
                        "skipped": skipped_count,
                        "errors": errors,
                        "error_details": error_details,
                    }

                conn.close()
                return {"added": 0, "updated": 0, "skipped": 0, "errors": errors, "error_details": error_details}

            except Exception as e:
                logger.error(f"Error importing CSV: {e}")
                if conn:
                    conn.rollback()
                    conn.close()
                return {"added": 0, "updated": 0, "skipped": 0, "errors": errors + 1, "error_details": [str(e)]}

    def bulk_update_manual_status(self, record_ids: List[int], manual_status: str) -> int:
        """Update the 'Manual' status for a list of record IDs"""
        if not record_ids:
            return 0

        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                placeholders = ",".join("?" * len(record_ids))
                query = f"UPDATE imagechoices SET Manual = ?, updated_at = (datetime('now', 'localtime')) WHERE id IN ({placeholders})"
                values = [manual_status] + record_ids
                cursor.execute(query, values)
                updated_count = cursor.rowcount
                conn.commit()
                conn.close()
                return updated_count
            except sqlite3.Error as e:
                logger.error(f"Error bulk updating manual status: {e}")
                if 'conn' in locals():
                    conn.rollback()
                    conn.close()
                raise

    def search_assets(self, query: str, limit: int = 5) -> List[Dict]:
        """Search for assets by title"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                sql = "SELECT * FROM imagechoices WHERE Title LIKE ? OR Rootfolder LIKE ? ORDER BY id DESC LIMIT ?"
                cursor.execute(sql, (f"%{query}%", f"%{query}%", limit))
                rows = cursor.fetchall()
                conn.close()

                results = []
                for row in rows:
                    r = dict(row)
                    results.append({
                        "id": r["id"],
                        "title": r["Title"],
                        "type": r["Type"],
                        "year": "",
                        "library": r["LibraryName"]
                    })
                return results
            except sqlite3.Error as e:
                logger.error(f"Error searching assets: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    # ==========================================
    # SKIPPED ITEMS METHODS
    # ==========================================

    def add_skipped_item(self, title: str, asset_type: str, rootfolder: str, library_name: str, server_type: str, item_id: str, poster_path: str = "", year: str = "", overview: str = "", media_url: str = "") -> int:
        """Add an item to the skipped_items table"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                query = """
                    INSERT OR IGNORE INTO skipped_items 
                    (Title, Type, Rootfolder, LibraryName, server_type, item_id, poster_path, year, overview, media_url) 
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """
                cursor.execute(query, (title, asset_type, rootfolder, library_name, server_type, item_id, poster_path, year, overview, media_url))
                inserted_id = cursor.lastrowid
                conn.commit()
                conn.close()
                return inserted_id
            except sqlite3.Error as e:
                logger.error(f"Error adding skipped item: {e}")
                if 'conn' in locals():
                    conn.rollback()
                    conn.close()
                raise

    def get_skipped_items(self) -> List[sqlite3.Row]:
        """Get all skipped items"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM skipped_items ORDER BY skipped_at DESC")
                rows = cursor.fetchall()
                conn.close()
                return rows
            except sqlite3.Error as e:
                logger.error(f"Error getting skipped items: {e}")
                if 'conn' in locals():
                    conn.close()
                return []

    def delete_skipped_item(self, item_id: int) -> bool:
        """Delete an item from the skipped_items table by its DB ID"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                cursor.execute("DELETE FROM skipped_items WHERE id = ?", (item_id,))
                deleted = cursor.rowcount > 0
                conn.commit()
                conn.close()
                return deleted
            except sqlite3.Error as e:
                logger.error(f"Error deleting skipped item: {e}")
                if 'conn' in locals():
                    conn.rollback()
                    conn.close()
                return False

    def delete_skipped_items_for_media(self, server_type: str, media_item_id: str) -> int:
        """Delete skipped-item records for a media item removed from its server."""
        with self.lock:
            conn = None
            try:
                conn = self._get_connection()
                cursor = conn.execute(
                    "DELETE FROM skipped_items WHERE LOWER(server_type) = ? AND item_id = ?",
                    (server_type.lower(), str(media_item_id)),
                )
                deleted = cursor.rowcount
                conn.commit()
                return deleted
            except sqlite3.Error as e:
                logger.error("Error deleting skipped records for %s item %s: %s", server_type, media_item_id, e)
                if conn is not None:
                    conn.rollback()
                return 0
            finally:
                if conn is not None:
                    conn.close()

    def update_skipped_item_metadata(self, item_id: int, poster_path: str, year: str, overview: str, media_url: str, asset_type: str) -> bool:
        """Update metadata for a skipped item"""
        with self.lock:
            try:
                conn = self._get_connection()
                cursor = conn.cursor()
                query = """
                    UPDATE skipped_items
                    SET poster_path = ?, year = ?, overview = ?, media_url = ?, Type = ?
                    WHERE id = ?
                """
                cursor.execute(query, (poster_path, year, overview, media_url, asset_type, item_id))
                updated = cursor.rowcount > 0
                conn.commit()
                conn.close()
                return updated
            except sqlite3.Error as e:
                logger.error(f"Error updating skipped item metadata: {e}")
                if 'conn' in locals():
                    conn.rollback()
                    conn.close()
                return False

def init_database(db_path: Path) -> ImageChoicesDB:
    """Initialize the database"""
    return ImageChoicesDB(db_path)