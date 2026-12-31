"""
Logs Directory Watcher for Background Processes

Monitors the Logs directory for changes to files created by background watcher processes
(Tautulli, Sonarr, Radarr, Plex) and automatically imports them to databases.

Features:
- Watches for ImageChoices.csv modifications
- Watches for runtime JSON files (tautulli.json, arr.json, etc.)
- Watches for Plex export CSVs (PlexLibexport.csv, PlexEpisodeExport.csv)
- Debounces file changes to avoid duplicate imports
- Thread-safe background monitoring
- Hybrid event-based + polling approach for reliability
"""

import logging
import time
import threading
import asyncio
import csv
import hashlib
import json
import re
from pathlib import Path
from typing import Optional, Dict, Any
from datetime import datetime
from watchdog.observers import Observer
from watchdog.events import FileSystemEventHandler, FileModifiedEvent
from runtime_parser import parse_runtime_from_json

try:
    from .database import extract_season_number
except ImportError:
    from database import extract_season_number

logger = logging.getLogger(__name__)


class LogsWatcher:
    """
    File system watcher for the Logs directory
    Monitors for changes and triggers database imports
    """

    def __init__(
        self,
        logs_dir: Path,
        db_instance=None,
        runtime_db_instance=None,
        media_export_db_instance=None,
        broadcast_callback=None,
        loop=None,
        assets_dir: Optional[Path] = None,
        on_run_complete_callback=None,
    ):
        """
        Initialize the logs watcher

        Args:
            logs_dir: Path to the Logs directory to watch
            db_instance: ImageChoices database instance
            runtime_db_instance: Runtime database instance
            media_export_db_instance: Plex export database instance
            broadcast_callback: Async callback to broadcast asset events to WebSocket clients
            loop: Running asyncio event loop for threadsafe dispatch
            assets_dir: Path to the assets directory
            on_run_complete_callback: Callback triggered when a run completes (e.g. dynamic overlays sync)
        """
        self.logs_dir = Path(logs_dir)
        self.db = db_instance
        self.runtime_db = runtime_db_instance
        self.media_export_db = media_export_db_instance
        self.broadcast_callback = broadcast_callback
        self.loop = loop
        self.assets_dir = Path(assets_dir) if assets_dir else None
        self.on_run_complete_callback = on_run_complete_callback
        self.csv_broadcast_lock = threading.Lock()
        self.last_csv_row_count = 0
        self.last_first_row_sig = ""
        self.last_csv_inode: Optional[int] = None
        self.pending_overlay_rows: List[Dict[str, Any]] = []
        self.overlay_sync_timer: Optional[threading.Timer] = None

        self.observer: Any = None  # watchdog.observers.Observer instance
        self.handler: Any = None  # LogsFileHandler instance
        self.is_running = False

        # Debouncing: Track last import times
        self.lock = threading.RLock()
        self.last_csv_import: float = 0
        self._csv_debounce_timer: Optional[threading.Timer] = None
        self.last_csv_sig: Optional[tuple] = None
        self.last_json_imports: Dict[str, float] = {}
        self.last_plex_import: float = 0
        self._plex_debounce_timer: Optional[threading.Timer] = None
        self._plex_import_lock = threading.Lock()
        self.last_plex_csv_sig: Optional[tuple] = None
        self.last_other_media_import: float = 0
        self._other_media_debounce_timer: Optional[threading.Timer] = None
        self._other_media_import_lock = threading.Lock()
        self.last_other_media_csv_sig: Optional[tuple] = None
        self.debounce_seconds = 2  # Wait 2 seconds before re-importing same file

        # Polling fallback for Windows/Docker reliability
        self.poll_thread: Any = None  # Background polling thread
        self.poll_interval = 5  # Check every 5 seconds
        self.last_file_mtimes: Dict[str, float] = {}  # Track file modification times

        # Track files that existed at startup (to prevent restart duplicates)
        self.files_at_startup: set = (
            set()
        )  # Set of filenames that existed when watcher started

        logger.info(f"LogsWatcher initialized for directory: {self.logs_dir}")

    def start(self):
        """Start watching the logs directory"""
        logger.info("=" * 80)
        logger.info("LOGS WATCHER START INITIATED")
        logger.info("=" * 80)
        logger.debug(f"start() called - current running state: {self.is_running}")
        logger.debug(f"Logs directory: {self.logs_dir}")
        logger.debug(f"Logs directory (absolute): {self.logs_dir.absolute()}")
        logger.debug(f"DB instance: {self.db}")
        logger.debug(f"Runtime DB instance: {self.runtime_db}")

        if self.is_running:
            logger.warning("LogsWatcher is already running")
            return

        if not self.logs_dir.exists():
            logger.error(f"Logs directory does not exist: {self.logs_dir}")
            logger.debug(f"Attempted path: {self.logs_dir.absolute()}")
            logger.debug(f"Current working directory: {Path.cwd()}")
            logger.debug(f"Checking if parent exists: {self.logs_dir.parent.exists()}")
            return
        else:
            logger.debug(f"[OK] Logs directory exists: {self.logs_dir}")
            logger.debug(f"[OK] Directory is readable: {self.logs_dir.is_dir()}")
            # List current files in directory
            try:
                files = list(self.logs_dir.iterdir())
                logger.debug(
                    f"[OK] Current files in Logs directory: {len(files)} files"
                )
                for f in files[:10]:  # Show first 10
                    logger.debug(f"  - {f.name} ({'file' if f.is_file() else 'dir'})")
                if len(files) > 10:
                    logger.debug(f"  ... and {len(files) - 10} more")
            except Exception as e:
                logger.warning(f"Could not list directory contents: {e}")

        logger.debug("Creating LogsFileHandler instance...")
        self.handler = LogsFileHandler(self)
        logger.debug(f"[OK] Handler created: {self.handler}")

        # Attempt to start inotify Observer; fall back gracefully if inotify limit reached
        try:
            logger.debug("Creating Observer instance...")
            self.observer = Observer()
            logger.debug(f"[OK] Observer created: {type(self.observer).__name__}")

            logger.debug(f"Scheduling observer for: {self.logs_dir}")
            self.observer.schedule(self.handler, str(self.logs_dir), recursive=False)
            logger.debug("[OK] Observer scheduled")

            logger.debug("Starting observer thread...")
            self.observer.start()
            logger.debug(
                f"[OK] Observer thread started (alive: {self.observer.is_alive()})"
            )
        except OSError as os_err:
            logger.warning(
                f"[WARN] Inotify observer failed ({os_err}). Attempting fallback to PollingObserver..."
            )
            try:
                from watchdog.observers.polling import PollingObserver

                self.observer = PollingObserver()
                self.observer.schedule(self.handler, str(self.logs_dir), recursive=False)
                self.observer.start()
                logger.info("[OK] Fallback PollingObserver started successfully.")
            except Exception as fallback_err:
                logger.warning(
                    f"[WARN] PollingObserver unavailable ({fallback_err}). Monitoring will continue via internal polling thread."
                )
                self.observer = None
        except Exception as e:
            logger.warning(
                f"[WARN] Could not initialize filesystem event observer ({e}). Monitoring will continue via internal polling thread."
            )
            self.observer = None

        self.is_running = True

        try:

            # Record baseline ImageChoices.csv row count (only rows appended after startup will be broadcast)
            csv_path = self.logs_dir / "ImageChoices.csv"
            if csv_path.exists():
                try:
                    stat = csv_path.stat()
                    self.last_csv_inode = stat.st_ino if hasattr(stat, "st_ino") and stat.st_ino != 0 else None
                    with open(csv_path, "r", encoding="utf-8-sig", errors="ignore") as f:
                        reader = csv.DictReader(f, delimiter=";")
                        rows = [
                            {
                                str(k).strip('"').strip(): (
                                    v.strip('"').strip() if isinstance(v, str) else ""
                                )
                                for k, v in row.items()
                                if k is not None
                            }
                            for row in reader
                        ]
                        rows = [r for r in rows if r.get("Title") or r.get("Rootfolder")]
                        self.last_csv_row_count = len(rows)
                        if rows:
                            self.last_first_row_sig = self._row_signature(rows[0])
                    logger.info(f"[WS-Events] Baseline ImageChoices.csv row count initialized to {self.last_csv_row_count}")
                except Exception as e:
                    logger.warning(f"[WS-Events] Could not read baseline ImageChoices.csv: {e}")
                    self.last_csv_row_count = 0
                    self.last_first_row_sig = ""
                    self.last_csv_inode = None
            else:
                self.last_csv_row_count = 0
                self.last_first_row_sig = ""
                self.last_csv_inode = None

            # Record which files exist at startup (to prevent restart duplicates)
            logger.debug("Recording existing files at startup...")
            try:
                for file in self.logs_dir.iterdir():
                    if file.is_file():
                        self.files_at_startup.add(file.name.lower())
                logger.debug(
                    f"[OK] Found {len(self.files_at_startup)} existing files at startup"
                )
                if self.files_at_startup:
                    logger.debug(
                        f"  Existing files: {', '.join(sorted(self.files_at_startup))}"
                    )
            except Exception as e:
                logger.warning(f"Could not scan for existing files: {e}")

            # Start polling thread as fallback for Windows/Docker
            logger.debug("Starting polling thread for reliability...")
            self.poll_thread = threading.Thread(
                target=self._poll_files, daemon=True, name="LogsWatcherPoll"
            )
            self.poll_thread.start()
            logger.debug(
                f"[OK] Polling thread started (alive: {self.poll_thread.is_alive()})"
            )
            logger.debug(f"  - Poll interval: {self.poll_interval}s")
            logger.debug(f"  - Thread ID: {self.poll_thread.ident}")

            logger.info("=" * 80)
            logger.info(f"[OK] LOGS WATCHER STARTED SUCCESSFULLY")
            logger.info(f"  Monitoring: {self.logs_dir}")
            logger.info(f"  - Debounce: {self.debounce_seconds}s")
            logger.info(f"  - CSV File: {self.handler.CSV_FILE}")
            logger.info(
                f"  - JSON Files: {len(self.handler.RUNTIME_JSON_FILES)} monitored"
            )
            for json_file in sorted(self.handler.RUNTIME_JSON_FILES):
                logger.info(f"    • {json_file}")
            logger.info("=" * 80)

        except Exception as e:
            logger.error("=" * 80)
            logger.error(f"FAILED TO START LOGS WATCHER")
            logger.error(f"Error: {e}", exc_info=True)
            logger.error("=" * 80)
            self.is_running = False

    def stop(self):
        """Stop watching the logs directory"""
        logger.debug(f"stop() called - current running state: {self.is_running}")

        with self.lock:
            for timer_attr in (
                "_csv_debounce_timer",
                "_plex_debounce_timer",
                "_other_media_debounce_timer",
            ):
                timer = getattr(self, timer_attr, None)
                if timer:
                    try:
                        timer.cancel()
                    except Exception:
                        pass
                    setattr(self, timer_attr, None)

        if not self.is_running:
            logger.debug("LogsWatcher is not running, nothing to stop")
            return

        try:
            if self.observer:
                logger.debug("Stopping observer thread...")
                self.observer.stop()
                logger.debug("Waiting for observer to join (timeout: 5s)...")
                self.observer.join(timeout=5)
                logger.debug("Observer thread stopped")

            self.is_running = False
            logger.info("LogsWatcher stopped")

        except Exception as e:
            logger.error(f"Error stopping LogsWatcher: {e}", exc_info=True)

    def _poll_files(self):
        """
        Polling thread that checks file modification times.
        This is a fallback for Windows/Docker where watchdog events can be missed.
        """
        logger.info("=" * 80)
        logger.info("POLLING THREAD STARTED")
        logger.info(f"  Interval: {self.poll_interval}s")
        logger.info(f"  Thread: {threading.current_thread().name}")
        logger.info(f"  Thread ID: {threading.current_thread().ident}")
        logger.info("=" * 80)

        # Files to monitor
        json_files = [
            "tautulli.json",
            "arr.json",
            "normal.json",
            "manual.json",
            "testing.json",
            "backup.json",
            "syncjelly.json",
            "syncemby.json",
            "scheduled.json",
            "replace.json",
        ]

        logger.debug(
            f"Monitoring {len(json_files)} JSON files: {', '.join(json_files)}"
        )

        poll_count = 0

        while self.is_running:
            try:
                if not self.logs_dir.exists():
                    if poll_count % 12 == 1:
                        logger.warning(f"Logs directory {self.logs_dir} is temporarily missing (possibly rotating). Waiting...")
                    time.sleep(self.poll_interval)
                    continue

                poll_count += 1

                # Log every 12 polls (1 minute if poll_interval is 5s)
                if poll_count % 12 == 1:
                    logger.debug(f"Poll cycle #{poll_count} - checking files...")

                # Check CSV file (case-insensitive by scanning directory)
                csv_found = False
                try:
                    for file in self.logs_dir.iterdir():
                        if file.is_file() and file.name.lower() == "imagechoices.csv":
                            csv_found = True
                            try:
                                st = file.stat()
                                mtime = st.st_mtime
                                csv_sig = (st.st_mtime_ns, st.st_size, getattr(st, "st_ino", 0))
                                last_mtime = self.last_file_mtimes.get("csv", 0)

                                if poll_count % 12 == 1:
                                    logger.debug(
                                        f"  CSV: {file.name} (mtime: {mtime}, last: {last_mtime})"
                                    )

                                # Only trigger import on MODIFICATION (csv_sig != self.last_csv_sig)
                                # OR if this is a NEW file (didn't exist at startup)
                                if self.last_csv_sig is None:
                                    # First detection - check if file existed at startup
                                    if file.name.lower() in self.files_at_startup:
                                        # File existed at startup - skip to prevent restart duplicates
                                        if poll_count % 12 == 1:
                                            logger.debug(
                                                f"  [SKIP] {file.name} existed at startup, recording signature only"
                                            )
                                    else:
                                        # NEW file created after startup (or after log rotation) - import it!
                                        logger.info(
                                            f"POLLING DETECTED: NEW CSV FILE {file.name} created after startup!"
                                        )
                                        logger.debug(f"  File mtime: {mtime}")
                                        self.on_csv_modified()
                                elif csv_sig != self.last_csv_sig:
                                    logger.info("POLLING DETECTED: CSV modification!")
                                    logger.debug(f"  File: {file.name}")
                                    logger.debug(f"  Current mtime: {mtime}")
                                    logger.debug(f"  Last mtime: {last_mtime}")
                                    self.on_csv_modified()

                                self.last_csv_sig = csv_sig
                                self.last_file_mtimes["csv"] = mtime
                                break  # Found the file, stop checking
                            except Exception as e:
                                logger.error(
                                    f"Error checking CSV mtime: {e}", exc_info=True
                                )

                    if not csv_found:
                        self.last_csv_sig = None
                        self.last_file_mtimes.pop("csv", None)
                        self.files_at_startup.discard("imagechoices.csv")
                        if poll_count % 12 == 1:
                            logger.debug("  CSV: ImageChoices.csv not found")

                except Exception as e:
                    logger.error(
                        f"Error scanning directory for CSV: {e}", exc_info=True
                    )

                # Check Plex CSV files
                plex_csv_found = False
                try:
                    plex_library_csv = self.logs_dir / "PlexLibexport.csv"
                    plex_episode_csv = self.logs_dir / "PlexEpisodeExport.csv"

                    plex_files = [
                        f for f in (plex_library_csv, plex_episode_csv) if f.exists()
                    ]

                    # Check if at least one Plex CSV exists
                    if plex_files:
                        plex_csv_found = True
                        sig_parts = []
                        max_mtime = 0
                        for f in plex_files:
                            st = f.stat()
                            max_mtime = max(max_mtime, st.st_mtime)
                            sig_parts.append(
                                (f.name, st.st_mtime_ns, st.st_size, getattr(st, "st_ino", 0))
                            )
                        plex_sig = tuple(sig_parts)

                        last_mtime = self.last_file_mtimes.get("plex_csv", 0)

                        if poll_count % 12 == 1:
                            logger.debug(
                                f"  Plex CSVs: (mtime: {max_mtime}, last: {last_mtime})"
                            )

                        # Only trigger import on MODIFICATION
                        if self.last_plex_csv_sig is None:
                            # First detection - check if files existed at startup
                            if (
                                "plexlibexport.csv" in self.files_at_startup
                                or "plexepisodeexport.csv" in self.files_at_startup
                            ):
                                if poll_count % 12 == 1:
                                    logger.debug(
                                        f"  [SKIP] Plex CSVs existed at startup, recording signature only"
                                    )
                            else:
                                # NEW files created after startup
                                logger.info(
                                    f"POLLING DETECTED: NEW Plex CSV files created after startup!"
                                )
                                logger.debug(f"  File mtime: {max_mtime}")
                                self.on_plex_csv_modified()
                        elif plex_sig != self.last_plex_csv_sig:
                            logger.info(f"POLLING DETECTED: Plex CSV modification!")
                            logger.debug(f"  Current mtime: {max_mtime}")
                            logger.debug(f"  Last mtime: {last_mtime}")
                            logger.debug(f"  Delta: {max_mtime - last_mtime}s")
                            self.on_plex_csv_modified()

                        self.last_plex_csv_sig = plex_sig
                        self.last_file_mtimes["plex_csv"] = max_mtime
                    else:
                        self.last_plex_csv_sig = None
                        self.last_file_mtimes.pop("plex_csv", None)

                    if not plex_csv_found and poll_count % 12 == 1:
                        logger.debug("  Plex CSVs: Not found")

                except Exception as e:
                    logger.error(f"Error checking Plex CSVs: {e}", exc_info=True)

                # Check OtherMediaServer CSV files
                other_media_csv_found = False
                try:
                    other_media_library_csv = (
                        self.logs_dir / "OtherMediaServerLibExport.csv"
                    )
                    other_media_episode_csv = (
                        self.logs_dir / "OtherMediaServerEpisodeExport.csv"
                    )

                    other_media_files = [
                        f
                        for f in (other_media_library_csv, other_media_episode_csv)
                        if f.exists()
                    ]

                    # Check if at least one OtherMedia CSV exists
                    if other_media_files:
                        other_media_csv_found = True
                        sig_parts = []
                        max_mtime = 0
                        for f in other_media_files:
                            st = f.stat()
                            max_mtime = max(max_mtime, st.st_mtime)
                            sig_parts.append(
                                (f.name, st.st_mtime_ns, st.st_size, getattr(st, "st_ino", 0))
                            )
                        other_media_sig = tuple(sig_parts)

                        last_mtime = self.last_file_mtimes.get("other_media_csv", 0)

                        if poll_count % 12 == 1:
                            logger.debug(
                                f"  OtherMedia CSVs: (mtime: {max_mtime}, last: {last_mtime})"
                            )

                        # Only trigger import on MODIFICATION
                        if self.last_other_media_csv_sig is None:
                            # First detection - check if files existed at startup
                            if (
                                "othermediaserverlibexport.csv" in self.files_at_startup
                                or "othermediaserverepisodeexport.csv"
                                in self.files_at_startup
                            ):
                                if poll_count % 12 == 1:
                                    logger.debug(
                                        f"  [SKIP] OtherMedia CSVs existed at startup, recording signature only"
                                    )
                            else:
                                # NEW OtherMedia CSV created after startup - import it!
                                logger.info(
                                    f"POLLING DETECTED: NEW OtherMedia CSV created after startup!"
                                )
                                logger.debug(f"  File mtime: {max_mtime}")
                                self.on_other_media_csv_modified()
                        elif other_media_sig != self.last_other_media_csv_sig:
                            logger.info(
                                f"POLLING DETECTED: OtherMedia CSV modification!"
                            )
                            logger.debug(f"  Current mtime: {max_mtime}")
                            logger.debug(f"  Last mtime: {last_mtime}")
                            logger.debug(f"  Delta: {max_mtime - last_mtime}s")
                            self.on_other_media_csv_modified()

                        self.last_other_media_csv_sig = other_media_sig
                        self.last_file_mtimes["other_media_csv"] = max_mtime
                    else:
                        self.last_other_media_csv_sig = None
                        self.last_file_mtimes.pop("other_media_csv", None)

                    if not other_media_csv_found and poll_count % 12 == 1:
                        logger.debug("  OtherMedia CSVs: Not found")

                except Exception as e:
                    logger.error(f"Error checking OtherMedia CSVs: {e}", exc_info=True)

                # Check JSON files (case-insensitive by scanning directory)
                json_found_count = 0
                try:
                    for file in self.logs_dir.iterdir():
                        if file.is_file() and file.suffix.lower() == ".json":
                            filename_lower = file.name.lower()
                            # Check if this file matches one of our monitored JSON files
                            if filename_lower in json_files:
                                json_found_count += 1
                                try:
                                    mtime = file.stat().st_mtime
                                    last_mtime = self.last_file_mtimes.get(
                                        filename_lower, 0
                                    )

                                    if poll_count % 12 == 1:
                                        logger.debug(
                                            f"  JSON: {file.name} (mtime: {mtime}, last: {last_mtime})"
                                        )

                                    # Only trigger import on MODIFICATION (mtime > last_mtime)
                                    # OR if this is a NEW file (didn't exist at startup)
                                    if last_mtime == 0:
                                        # First detection - check if file existed at startup
                                        if filename_lower in self.files_at_startup:
                                            # File existed at startup - skip to prevent restart duplicates
                                            if poll_count % 12 == 1:
                                                logger.debug(
                                                    f"  [SKIP] {file.name} existed at startup, recording mtime only"
                                                )
                                        else:
                                            # NEW file created after startup - import it!
                                            logger.info(
                                                f"POLLING DETECTED: NEW JSON FILE {file.name} created after startup!"
                                            )
                                            logger.debug(f"  File mtime: {mtime}")
                                            logger.debug(
                                                "  First detection of new file - triggering import"
                                            )
                                            self.on_runtime_json_modified(file.name)
                                    elif mtime > last_mtime:
                                        logger.info(
                                            f"POLLING DETECTED: {file.name} modification!"
                                        )
                                        logger.debug(f"  Current mtime: {mtime}")
                                        logger.debug(f"  Last mtime: {last_mtime}")
                                        logger.debug(f"  Delta: {mtime - last_mtime}s")
                                        self.on_runtime_json_modified(file.name)

                                    self.last_file_mtimes[filename_lower] = mtime
                                except Exception as e:
                                    logger.error(
                                        f"Error checking {file.name} mtime: {e}",
                                        exc_info=True,
                                    )

                    if poll_count % 12 == 1:
                        logger.debug(
                            f"  Found {json_found_count}/{len(json_files)} monitored JSON files"
                        )

                except Exception as e:
                    logger.error(
                        f"Error scanning directory for JSON files: {e}", exc_info=True
                    )

                # Sleep until next check
                time.sleep(self.poll_interval)

            except Exception as e:
                logger.error(f"Error in polling thread: {e}", exc_info=True)
                time.sleep(self.poll_interval)

        logger.info("Polling thread stopped")

    def reset_csv_baseline(self):
        """Reset ImageChoices baseline tracking (called when file is created, rotated, or deleted)."""
        with self.csv_broadcast_lock:
            logger.info("[WS-Events] Resetting ImageChoices baseline row count to 0")
            self.last_csv_row_count = 0
            self.last_first_row_sig = ""
            self.last_csv_inode = None

    def _run_trailing_csv_import(self):
        """Execute a deferred trailing-edge CSV import after consecutive modifications."""
        with self.lock:
            self._csv_debounce_timer = None
            self.last_csv_import = time.time()
        self._safe_import_csv()

    def on_csv_modified(self):
        """Handle ImageChoices.csv modification with trailing debounce so rapid writes are never dropped."""
        with self.lock:
            current_time = time.time()
            logger.info("=" * 80)
            logger.info("CSV MODIFICATION DETECTED")
            logger.info("  File: ImageChoices.csv")
            logger.info(f"  Timestamp: {datetime.fromtimestamp(current_time)}")
            logger.debug(f"  on_csv_modified() triggered at {current_time}")

            # Schedule trailing import instead of dropping rapid updates inside debounce window
            time_since_last = current_time - self.last_csv_import
            logger.debug(f"  Last CSV import: {self.last_csv_import}")
            logger.debug(f"  Time since last import: {time_since_last:.2f}s")
            logger.debug(f"  Debounce threshold: {self.debounce_seconds}s")

            if time_since_last < self.debounce_seconds:
                delay = max(0.25, self.debounce_seconds - time_since_last + 0.1)
                if getattr(self, "_csv_debounce_timer", None):
                    try:
                        self._csv_debounce_timer.cancel()
                    except Exception:
                        pass
                timer = threading.Timer(delay, self._run_trailing_csv_import)
                timer.daemon = True
                self._csv_debounce_timer = timer
                timer.start()
                logger.info(f"DEBOUNCED: Scheduled trailing CSV import in {delay:.2f}s")
                logger.info("=" * 80)
                return

            if getattr(self, "_csv_debounce_timer", None):
                try:
                    self._csv_debounce_timer.cancel()
                except Exception:
                    pass
                self._csv_debounce_timer = None

            self.last_csv_import = current_time
            logger.info(
                f"[OK] Debounce check passed (time since last: {time_since_last:.2f}s)"
            )

            try:
                logger.info("Triggering CSV import in background thread...")
                logger.debug("  Creating thread...")
                thread = threading.Thread(
                    target=self._safe_import_csv, daemon=True, name="CSVImport"
                )
                thread.start()
                logger.info(
                    f"CSV import thread started: {thread.name} (ID: {thread.ident})"
                )
                logger.info("=" * 80)

            except Exception as e:
                logger.error("=" * 80)
                logger.error("ERROR handling CSV modification")
                logger.error(f"  Error: {e}", exc_info=True)
                logger.error("=" * 80)

    def on_runtime_json_modified(self, json_filename: str):
        """Handle runtime JSON file modification"""
        with self.lock:
            current_time = time.time()
            logger.info("=" * 80)
            logger.info("JSON MODIFICATION DETECTED")
            logger.info(f"  File: {json_filename}")
            logger.info(f"  Timestamp: {datetime.fromtimestamp(current_time)}")
            logger.debug(f"  on_runtime_json_modified() triggered at {current_time}")

            # Debounce: Skip if we imported this file recently
            last_import = self.last_json_imports.get(json_filename, 0)
            time_since_last = current_time - last_import

            logger.debug(f"  Last import of {json_filename}: {last_import}")
            logger.debug(f"  Time since last import: {time_since_last:.2f}s")
            logger.debug(f"  Debounce threshold: {self.debounce_seconds}s")

            if time_since_last < self.debounce_seconds:
                logger.warning(f"DEBOUNCED: Skipping {json_filename} import")
                logger.debug(
                    f"  Reason: Last import was {time_since_last:.2f}s ago (need {self.debounce_seconds}s)"
                )
                logger.info("=" * 80)
                return

            self.last_json_imports[json_filename] = current_time
            logger.info(
                f"[OK] Debounce check passed (time since last: {time_since_last:.2f}s)"
            )

            try:
                logger.info(
                    f"Triggering runtime import for {json_filename} in background thread..."
                )
                logger.debug(f"  JSON path: {self.logs_dir / json_filename}")
                logger.debug("  Creating thread...")
                thread = threading.Thread(
                    target=self._safe_import_runtime,
                    args=(json_filename,),
                    daemon=True,
                    name=f"RuntimeImport-{json_filename}",
                )
                thread.start()
                logger.info(
                    f"[OK] Runtime import thread started: {thread.name} (ID: {thread.ident})"
                )
                logger.info("=" * 80)

            except Exception as e:
                logger.error("=" * 80)
                logger.error(
                    f"[ERROR] ERROR handling runtime JSON modification for {json_filename}"
                )
                logger.error(f"  Error: {e}", exc_info=True)
                logger.error("=" * 80)
    def _safe_import_csv(self):
        """Thread-safe CSV import wrapper"""
        thread_id = threading.get_ident()
        thread_name = threading.current_thread().name
        logger.info("=" * 80)
        logger.info(f"CSV IMPORT THREAD STARTED")
        logger.info(f"  Thread: {thread_name}")
        logger.info(f"  Thread ID: {thread_id}")
        logger.info("=" * 80)

        try:
            csv_path = self.logs_dir / "ImageChoices.csv"
            if not csv_path.exists():
                logger.warning(f"{csv_path.name} not found, skipping import.")
                return

            if self.db:
                logger.debug(f"[Thread {thread_id}] Calling db.import_from_csv()...")
                start_time = time.time()
                stats = self.db.import_from_csv(csv_path)
                elapsed = time.time() - start_time

                logger.info("=" * 80)
                logger.info(f"[SUCCESS] CSV IMPORT COMPLETED SUCCESSFULLY")
                logger.info(f"  Thread: {thread_name}")
                logger.info(f"  Duration: {elapsed:.2f}s")
                logger.info(f"  Stats: {stats['added']} added, {stats['skipped']} skipped, {stats['errors']} errors")
                logger.info("=" * 80)
            else:
                logger.warning(
                    f"[Thread {thread_id}] CSV DB import skipped: db_instance is None"
                )

            # Broadcast newly appended rows over WebSocket to connected media servers
            self._process_new_imagechoices_and_broadcast()

        except Exception as e:
            logger.error("=" * 80)
            logger.error(f"[ERROR] CSV IMPORT FAILED")
            logger.error(f"  Thread: {thread_name} (ID: {thread_id})")
            logger.error(f"  Error: {e}", exc_info=True)
            logger.error("=" * 80)
        finally:
            logger.debug(f"[Thread {thread_id}] CSV import thread finishing")

    def _run_trailing_plex_import(self):
        """Execute a deferred trailing-edge Plex CSV import after writes settle."""
        with self.lock:
            self._plex_debounce_timer = None
            self.last_plex_import = time.time()
        self._safe_import_plex()

    def _run_trailing_other_media_import(self):
        """Execute a deferred trailing-edge OtherMedia CSV import after writes settle."""
        with self.lock:
            self._other_media_debounce_timer = None
            self.last_other_media_import = time.time()
        self._safe_import_other_media()

    def on_plex_csv_modified(self):
        """Handle Plex CSV modification with trailing debounce so writes settle before import."""
        with self.lock:
            current_time = time.time()
            logger.info("=" * 80)
            logger.info("PLEX CSV MODIFICATION DETECTED")
            logger.info(f"  Files: PlexLibexport.csv / PlexEpisodeExport.csv")
            logger.info(f"  Timestamp: {datetime.fromtimestamp(current_time)}")
            logger.debug(f"  on_plex_csv_modified() triggered at {current_time}")

            if getattr(self, "_plex_debounce_timer", None):
                try:
                    self._plex_debounce_timer.cancel()
                except Exception:
                    pass
                self._plex_debounce_timer = None

            try:
                delay = max(0.05, float(self.debounce_seconds))
                timer = threading.Timer(delay, self._run_trailing_plex_import)
                timer.daemon = True
                timer.name = "PlexCSVImport"
                self._plex_debounce_timer = timer
                timer.start()
                logger.info(
                    f"Scheduled trailing Plex CSV import in {delay:.2f}s"
                )
                logger.info("=" * 80)

            except Exception as e:
                logger.error("=" * 80)
                logger.error("ERROR handling Plex CSV modification")
                logger.error(f"  Error: {e}", exc_info=True)
                logger.error("=" * 80)

    def on_other_media_csv_modified(self):
        """Handle OtherMediaServer CSV modification with trailing debounce so writes settle before import."""
        with self.lock:
            current_time = time.time()
            logger.info("=" * 80)
            logger.info("OTHERMEDIA CSV MODIFICATION DETECTED")
            logger.info(
                f"  Files: OtherMediaServerLibExport.csv / OtherMediaServerEpisodeExport.csv"
            )
            logger.info(f"  Timestamp: {datetime.fromtimestamp(current_time)}")
            logger.debug(f"  on_other_media_csv_modified() triggered at {current_time}")

            if getattr(self, "_other_media_debounce_timer", None):
                try:
                    self._other_media_debounce_timer.cancel()
                except Exception:
                    pass
                self._other_media_debounce_timer = None

            try:
                delay = max(0.05, float(self.debounce_seconds))
                timer = threading.Timer(delay, self._run_trailing_other_media_import)
                timer.daemon = True
                timer.name = "OtherMediaCSVImport"
                self._other_media_debounce_timer = timer
                timer.start()
                logger.info(
                    f"Scheduled trailing OtherMedia CSV import in {delay:.2f}s"
                )
                logger.info("=" * 80)

            except Exception as e:
                logger.error("=" * 80)
                logger.error("ERROR handling OtherMedia CSV modification")
                logger.error(f"  Error: {e}", exc_info=True)
                logger.error("=" * 80)

    def _safe_import_plex(self):
        """Thread-safe Plex CSV import wrapper"""
        thread_id = threading.get_ident()
        thread_name = threading.current_thread().name
        logger.info("=" * 80)
        logger.info(f"PLEX CSV IMPORT THREAD STARTED")
        logger.info(f"  Thread: {thread_name}")
        logger.info(f"  Thread ID: {thread_id}")
        logger.info("=" * 80)

        with self._plex_import_lock:
            try:
                if self.media_export_db:
                    logger.debug(f"[Thread {thread_id}] Calling media_export_db.import_latest_csvs()...")
                    start_time = time.time()
                    results = self.media_export_db.import_latest_csvs()
                    if results.get("library_count", 0) > 0 and self.db is not None:
                        from action_center_cleanup import prune_action_center_from_export
                        prune_stats = prune_action_center_from_export(
                            self.db, self.media_export_db, "plex", results.get("run_timestamp")
                        )
                        logger.info(
                            f"  Pruned stale Action Center records: {prune_stats.get('imagechoices_deleted', 0)} imagechoices, "
                            f"{prune_stats.get('skipped_deleted', 0)} skipped_items across {prune_stats.get('libraries_checked', 0)} libraries"
                        )
                    elapsed = time.time() - start_time

                    logger.info("=" * 80)
                    logger.info(f"[SUCCESS] PLEX CSV IMPORT COMPLETED SUCCESSFULLY")
                    logger.info(f"  Thread: {thread_name}")
                    logger.info(f"  Duration: {elapsed:.2f}s")
                    logger.info(f"  Stats: {results['library_count']} libraries, {results['episode_count']} episodes")
                    logger.info("=" * 80)
                else:
                    logger.error(
                        f"[Thread {thread_id}] [ERROR] Plex CSV import failed: media_export_db_instance is None"
                    )

            except Exception as e:
                logger.error("=" * 80)
                logger.error(f"[ERROR] PLEX CSV IMPORT FAILED")
                logger.error(f"  Thread: {thread_name} (ID: {thread_id})")
                logger.error(f"  Error: {e}", exc_info=True)
                logger.error("=" * 80)

    def _safe_import_other_media(self):
        """Thread-safe OtherMedia CSV import wrapper"""
        thread_id = threading.get_ident()
        thread_name = threading.current_thread().name
        logger.info("=" * 80)
        logger.info(f"OTHERMEDIA CSV IMPORT THREAD STARTED")
        logger.info(f"  Thread: {thread_name}")
        logger.info(f"  Thread ID: {thread_id}")
        logger.info("=" * 80)

        with self._other_media_import_lock:
            try:
                if self.media_export_db:
                    logger.debug(f"[Thread {thread_id}] Calling media_export_db.import_other_latest_csvs()...")
                    start_time = time.time()
                    results = self.media_export_db.import_other_latest_csvs()
                    if results.get("library_count", 0) > 0 and self.db is not None:
                        from action_center_cleanup import prune_action_center_from_export
                        prune_stats = prune_action_center_from_export(
                            self.db, self.media_export_db, "jellyfin", results.get("run_timestamp")
                        )
                        logger.info(
                            f"  Pruned stale Action Center records: {prune_stats.get('imagechoices_deleted', 0)} imagechoices, "
                            f"{prune_stats.get('skipped_deleted', 0)} skipped_items across {prune_stats.get('libraries_checked', 0)} libraries"
                        )
                    elapsed = time.time() - start_time

                    logger.info("=" * 80)
                    logger.info(f"[SUCCESS] OTHERMEDIA CSV IMPORT COMPLETED SUCCESSFULLY")
                    logger.info(f"  Thread: {thread_name}")
                    logger.info(f"  Duration: {elapsed:.2f}s")
                    logger.info(f"  Stats: {results['library_count']} libraries, {results['episode_count']} episodes")
                    logger.info("=" * 80)
                else:
                    logger.error(
                        f"[Thread {thread_id}] [ERROR] OtherMedia CSV import failed: media_export_db_instance is None"
                    )

            except Exception as e:
                logger.error("=" * 80)
                logger.error(f"[ERROR] OTHERMEDIA CSV IMPORT FAILED")
                logger.error(f"  Thread: {thread_name} (ID: {thread_id})")
                logger.error(f"  Error: {e}", exc_info=True)
                logger.error("=" * 80)
            finally:
                logger.debug(f"[Thread {thread_id}] OtherMedia CSV import thread finishing")

    def _safe_import_runtime(self, json_filename: str):
        """Thread-safe runtime import wrapper"""
        thread_id = threading.get_ident()
        thread_name = threading.current_thread().name
        logger.info("=" * 80)
        logger.info(f"RUNTIME IMPORT THREAD STARTED")
        logger.info(f"  File: {json_filename}")
        logger.info(f"  Thread: {thread_name}")
        logger.info(f"  Thread ID: {thread_id}")
        logger.info("=" * 80)

        try:
            if self.runtime_db:
                json_path = self.logs_dir / json_filename
                logger.debug(f"[Thread {thread_id}] JSON path: {json_path}")

                if not json_path.exists():
                    logger.error(f"[Thread {thread_id}] [ERROR] File does not exist!")
                    return

                logger.debug(f"[Thread {thread_id}] Parsing JSON file...")
                start_time = time.time()

                # Determine mode from filename
                mode = json_path.stem.lower()  # e.g., "tautulli", "arr", "normal"
                logger.debug(f"Detected mode from filename: {mode}")

                # Parse the JSON file
                runtime_data = parse_runtime_from_json(json_path, mode)

                if runtime_data:
                    logger.info(
                        f"[OK] Runtime data parsed successfully: {len(runtime_data)} fields"
                    )

                    logger.debug("Adding runtime entry to database...")
                    self.runtime_db.add_runtime_entry(**runtime_data)
                    elapsed = time.time() - start_time

                    logger.info("=" * 80)
                    logger.info(f"[SUCCESS] RUNTIME IMPORT COMPLETED SUCCESSFULLY")
                    logger.info(f"  File: {json_filename}")
                    logger.info(f"  Thread: {thread_name}")
                    logger.info(f"  Duration: {elapsed:.2f}s")
                    logger.info("=" * 80)

                    # Also check for any new image choices appended during this run
                    self._process_new_imagechoices_and_broadcast()

                    # Auto-trigger Dynamic Overlays Sync if callback configured
                    if getattr(self, "overlay_sync_timer", None):
                        try:
                            self.overlay_sync_timer.cancel()
                        except Exception:
                            pass
                        self.overlay_sync_timer = None

                    managed_title_run = mode == "manual" and self._title_regeneration_metadata().get("Title regeneration") is True
                    if managed_title_run:
                        logger.info("[LogsWatcher] Episode title recreation owns its overlay sync; automatic completion sync skipped.")
                    elif getattr(self, "on_run_complete_callback", None):
                        try:
                            logger.info(f"[LogsWatcher] Auto-triggering Dynamic Overlays sync after {mode} completion...")
                            with self.csv_broadcast_lock:
                                rows_to_sync = list(getattr(self, "pending_overlay_rows", []))
                                self.pending_overlay_rows = []
                            self.on_run_complete_callback(source=f"watcher {mode} completion", target_items=rows_to_sync)
                        except Exception as sync_err:
                            logger.error(f"[LogsWatcher] Error triggering overlay sync: {sync_err}")
                else:
                    logger.warning(f"[WARN]  No runtime data parsed from {json_path.name}")

            else:
                logger.error(
                    f"[Thread {thread_id}] [ERROR] Runtime import failed: runtime_db_instance is None"
                )

        except Exception as e:
            logger.error("=" * 80)
            logger.error(f"[ERROR] RUNTIME IMPORT FAILED")
            logger.error(f"  File: {json_filename}")
            logger.error(f"  Thread: {thread_name} (ID: {thread_id})")
            logger.error(f"  Error: {e}", exc_info=True)
            logger.error("=" * 80)
        finally:
            logger.debug(f"[Thread {thread_id}] Runtime import thread finishing")

    def _row_signature(self, row: dict) -> str:
        """Create a compact fingerprint string for an ImageChoices row."""
        return f"{row.get('Title', '')}|{row.get('Rootfolder', '')}|{row.get('LibraryName', '')}|{row.get('Type', '')}|{row.get('Download Source', '')}"

    def _title_regeneration_metadata(self):
        try:
            with open(self.logs_dir / "manual.json", encoding="utf-8-sig") as metadata_file:
                metadata = json.load(metadata_file)
            return metadata if isinstance(metadata, dict) else {}
        except (OSError, ValueError):
            return {}

    def _title_regeneration_owns_csv(self, csv_path):
        callback = getattr(self, "title_regeneration_active_callback", None)
        if callback and callback():
            return True
        metadata = self._title_regeneration_metadata()
        digest = metadata.get("Managed ImageChoices SHA256")
        if metadata.get("Title regeneration") is not True or not digest:
            return False
        return hashlib.sha256(csv_path.read_bytes()).hexdigest().casefold() == str(digest).casefold()

    def _process_new_imagechoices_and_broadcast(self):
        """Check ImageChoices.csv for new rows and broadcast real-time update events."""
        if not self.broadcast_callback or not self.loop:
            return

        csv_path = self.logs_dir / "ImageChoices.csv"
        if not csv_path.exists():
            return

        with self.csv_broadcast_lock:
            try:
                stat = csv_path.stat()
                current_inode = stat.st_ino if hasattr(stat, "st_ino") and stat.st_ino != 0 else None

                with open(csv_path, "r", encoding="utf-8-sig", errors="ignore") as f:
                    reader = csv.DictReader(f, delimiter=";")
                    all_rows = [
                        {
                            str(k).strip('"').strip(): (
                                v.strip('"').strip() if isinstance(v, str) else ""
                            )
                            for k, v in row.items()
                            if k is not None
                        }
                        for row in reader
                    ]
                    all_rows = [r for r in all_rows if r.get("Title") or r.get("Rootfolder")]

                total_rows = len(all_rows)
                if total_rows == 0:
                    self.last_csv_row_count = 0
                    self.last_first_row_sig = ""
                    self.last_csv_inode = current_inode
                    return

                first_sig = self._row_signature(all_rows[0])

                # Reset baseline if:
                # 1. The file was rotated/shortened (fewer rows than before)
                # 2. Inode changed and was previously known (different physical file created)
                # 3. The first row's signature changed (file rewritten/replaced with new content)
                inode_changed = bool(self.last_csv_inode is not None and current_inode is not None and self.last_csv_inode != current_inode)
                first_row_changed = bool(self.last_first_row_sig and first_sig != self.last_first_row_sig)
                shortened = total_rows < self.last_csv_row_count

                if shortened or inode_changed or first_row_changed:
                    logger.info(
                        f"[WS-Events] ImageChoices.csv replaced or rotated (total: {total_rows}, prev: {self.last_csv_row_count}, "
                        f"inode_changed: {inode_changed}, content_changed: {first_row_changed}). Resetting baseline."
                    )
                    self.last_csv_row_count = 0

                self.last_csv_inode = current_inode

                if total_rows <= self.last_csv_row_count:
                    return

                new_rows = all_rows[self.last_csv_row_count:]
                self.last_csv_row_count = total_rows
                self.last_first_row_sig = first_sig
                logger.info(f"[WS-Events] Detected {len(new_rows)} new entries in ImageChoices.csv to broadcast")

                if not hasattr(self, "pending_overlay_rows") or self.pending_overlay_rows is None:
                    self.pending_overlay_rows = []
                managed_title_run = self._title_regeneration_owns_csv(csv_path)
                if not managed_title_run:
                    self.pending_overlay_rows.extend(new_rows)

                # Schedule debounced instant overlay sync for newly created media assets
                if not managed_title_run and getattr(self, "on_run_complete_callback", None):
                    def _trigger_instant_overlay():
                        with self.csv_broadcast_lock:
                            if not self.pending_overlay_rows:
                                return
                            rows_to_sync = list(self.pending_overlay_rows)
                            self.pending_overlay_rows = []
                        try:
                            logger.info(f"[LogsWatcher] Auto-triggering instant Dynamic Overlays sync for {len(rows_to_sync)} newly generated asset(s)...")
                            self.on_run_complete_callback(source="instant asset creation", target_items=rows_to_sync)
                        except Exception as e:
                            logger.error(f"[LogsWatcher] Error triggering instant overlay sync: {e}")

                    if getattr(self, "overlay_sync_timer", None):
                        try:
                            self.overlay_sync_timer.cancel()
                        except Exception:
                            pass
                    self.overlay_sync_timer = threading.Timer(3.0, _trigger_instant_overlay)
                    self.overlay_sync_timer.daemon = True
                    self.overlay_sync_timer.start()

                for row in new_rows:
                    self._broadcast_single_row(row)

            except Exception as e:
                logger.error(f"[WS-Events] Error processing new ImageChoices rows: {e}", exc_info=True)

    def _broadcast_single_row(self, row: dict):
        """Extract metadata and broadcast a single ImageChoices row."""
        try:
            raw_title = row.get("Title", "")
            raw_type = row.get("Type", "")
            root_folder = row.get("Rootfolder", "")
            library_name = row.get("LibraryName", "")

            if not root_folder:
                return

            type_lower = raw_type.lower()
            season_number = None
            episode_number = None
            clean_title = raw_title

            if "episode" in type_lower:
                asset_type = "titlecard"
                ep_match = re.search(r"S(\d+)E(\d+)", raw_title, re.IGNORECASE)
                if ep_match:
                    season_number = int(ep_match.group(1))
                    episode_number = int(ep_match.group(2))
                if "|" in raw_title:
                    clean_title = raw_title.split("|", 1)[1].strip()
                base_name = (
                    f"S{season_number:02d}E{episode_number:02d}"
                    if season_number is not None and episode_number is not None
                    else "poster"
                )

            elif "season" in type_lower:
                asset_type = "season"
                fav_link = row.get("Fav Provider Link") or row.get("FavProviderLink") or ""
                parsed_season = extract_season_number(raw_title, fav_link)
                season_number = parsed_season if parsed_season is not None else 1
                if "|" in raw_title:
                    clean_title = raw_title.split("|")[0].strip()
                base_name = f"Season{season_number:02d}"

            elif "background" in type_lower or "backdrop" in type_lower:
                asset_type = "background"
                base_name = "background"

            elif type_lower.endswith(" logo"):
                asset_type = "logo"
                base_name = "logo"

            elif type_lower.endswith(" thumb"):
                asset_type = "thumb"
                base_name = "thumb"

            else:
                # Movie, Show, Poster
                asset_type = "poster"
                base_name = "poster"

            # Resolve relative path
            relative_path = None
            if self.assets_dir and self.assets_dir.exists():
                for ext in [".jpg", ".png", ".jpeg", ".webp"]:
                    if library_name:
                        check_path = self.assets_dir / library_name / root_folder / f"{base_name}{ext}"
                        if check_path.exists():
                            relative_path = f"{library_name}/{root_folder}/{base_name}{ext}"
                            break
                    check_path = self.assets_dir / root_folder / f"{base_name}{ext}"
                    if check_path.exists():
                        relative_path = f"{root_folder}/{base_name}{ext}"
                        break

            if not relative_path:
                if library_name:
                    relative_path = f"{library_name}/{root_folder}/{base_name}.jpg"
                else:
                    relative_path = f"{root_folder}/{base_name}.jpg"

            logger.info(
                f"[WS-Events] Broadcasting real-time asset: '{clean_title}' "
                f"(Type: {asset_type}, Folder: '{root_folder}', Path: '{relative_path}')"
            )

            if self.loop and self.loop.is_running():
                asyncio.run_coroutine_threadsafe(
                    self.broadcast_callback(
                        library_name=library_name,
                        folder_name=root_folder,
                        asset_type=asset_type,
                        relative_path=relative_path,
                        season_number=season_number,
                        episode_number=episode_number,
                        title=clean_title,
                    ),
                    self.loop,
                )
        except Exception as ex:
            logger.error(f"[WS-Events] Error broadcasting single row: {ex}", exc_info=True)

class LogsFileHandler(FileSystemEventHandler):
    """File system event handler for logs directory"""

    # Files to watch
    CSV_FILE = "ImageChoices.csv"
    PLEX_LIBRARY_CSV = "PlexLibexport.csv"
    PLEX_EPISODE_CSV = "PlexEpisodeExport.csv"
    OTHER_MEDIA_LIBRARY_CSV = "OtherMediaServerLibExport.csv"
    OTHER_MEDIA_EPISODE_CSV = "OtherMediaServerEpisodeExport.csv"
    RUNTIME_JSON_FILES = {
        "tautulli.json",
        "arr.json",
        "normal.json",
        "manual.json",
        "testing.json",
        "backup.json",
        "syncjelly.json",
        "syncemby.json",
        "scheduled.json",
        "replace.json",
    }

    def __init__(self, watcher: LogsWatcher):
        super().__init__()
        self.watcher = watcher
        logger.info("=" * 80)
        logger.info("LogsFileHandler initialized")
        logger.info(f"  Monitoring CSV: {self.CSV_FILE}")
        logger.info(
            f"  Monitoring Plex CSVs: {self.PLEX_LIBRARY_CSV}, {self.PLEX_EPISODE_CSV}"
        )
        logger.info(f"  Monitoring JSON files: {len(self.RUNTIME_JSON_FILES)}")
        for json_file in sorted(self.RUNTIME_JSON_FILES):
            logger.info(f"    • {json_file}")
        logger.info("=" * 80)

    def on_modified(self, event):
        """Handle file modification events"""
        if event.is_directory:
            return

        try:
            file_path = Path(event.src_path)
            filename = file_path.name
            filename_lower = filename.lower()

            # Check if it's a file we're interested in FIRST to avoid log hammering
            if filename == self.CSV_FILE:
                logger.info(f"[EVENT] File MODIFIED: {filename}")
                self.watcher.on_csv_modified()

            elif filename in (self.PLEX_LIBRARY_CSV, self.PLEX_EPISODE_CSV):
                logger.info(f"[EVENT] File MODIFIED: {filename}")
                self.watcher.on_plex_csv_modified()

            elif filename in (self.OTHER_MEDIA_LIBRARY_CSV, self.OTHER_MEDIA_EPISODE_CSV):
                logger.info(f"[EVENT] File MODIFIED: {filename}")
                self.watcher.on_other_media_csv_modified()

            elif filename_lower in self.RUNTIME_JSON_FILES:
                logger.info(f"[EVENT] File MODIFIED: {filename}")
                self.watcher.on_runtime_json_modified(filename)

            else:
                # Log non-monitored files (like .log files) only in DEBUG mode
                logger.debug(f"[SKIP] File not monitored, ignoring: {filename}")

        except Exception as e:
            logger.error(f"[ERROR] Error processing modification event for {event.src_path}: {e}", exc_info=True)

    def on_deleted(self, event):
        """Handle file deletion events (e.g. log rotation)"""
        if event.is_directory:
            return
        try:
            filename = Path(event.src_path).name
            if filename == self.CSV_FILE:
                logger.info(f"[EVENT] File DELETED: {filename} - resetting CSV baseline")
                self.watcher.reset_csv_baseline()
        except Exception as e:
            logger.error(f"[ERROR] Error processing deletion event for {event.src_path}: {e}", exc_info=True)

    def on_created(self, event):
        """Handle file creation events (treat as modification)"""
        if event.is_directory:
            logger.debug(f"EVENT: Directory creation (ignored): {event.src_path}")
            return

        try:
            file_path = Path(event.src_path)
            filename = file_path.name
            logger.info("=" * 80)
            logger.info(f"[EVENT] FILESYSTEM EVENT: File CREATED")
            logger.info(f"  File: {filename}")
            logger.info(f"  Path: {file_path}")
            logger.info(f"  Event type: {event.event_type}")
            logger.info("=" * 80)

            # Check if it's a file we're interested in
            if filename == self.CSV_FILE:
                logger.info(f"[OK] File matches monitored CSV: {filename}")
                self.watcher.reset_csv_baseline()
                self.watcher.on_csv_modified()

            elif filename in (self.PLEX_LIBRARY_CSV, self.PLEX_EPISODE_CSV):
                logger.info(f"[OK] File matches monitored Plex CSV: {filename}")
                self.watcher.on_plex_csv_modified()

            elif filename in (
                self.OTHER_MEDIA_LIBRARY_CSV,
                self.OTHER_MEDIA_EPISODE_CSV,
            ):
                logger.info(f"[OK] File matches monitored OtherMedia CSV: {filename}")
                self.watcher.on_other_media_csv_modified()

            elif filename.lower() in self.RUNTIME_JSON_FILES:
                logger.info(f"[OK] File matches monitored JSON: {filename}")
                self.watcher.on_runtime_json_modified(filename)

            else:
                logger.debug(f"[SKIP]  File not monitored, ignoring: {filename}")

        except Exception as e:
            logger.error("=" * 80)
            logger.error(f"[ERROR] ERROR processing file creation event")
            logger.error(f"  Error: {e}", exc_info=True)
            logger.error("=" * 80)

    def on_moved(self, event):
        """Handle atomic file rename/move events (e.g. .tmp -> .csv)."""
        if event.is_directory:
            return

        try:
            dest_path = Path(event.dest_path)
            logs_root = self.watcher.logs_dir.resolve()
            dest_resolved = dest_path.resolve()
            if dest_resolved.parent != logs_root or not dest_resolved.is_relative_to(logs_root):
                logger.debug(f"[SKIP] Moved file outside monitored logs dir, ignoring: {dest_path}")
                return

            filename = dest_resolved.name
            filename_lower = filename.lower()

            if filename == self.CSV_FILE:
                logger.info(f"[EVENT] File MOVED: {filename}")
                self.watcher.on_csv_modified()

            elif filename in (self.PLEX_LIBRARY_CSV, self.PLEX_EPISODE_CSV):
                logger.info(f"[EVENT] File MOVED: {filename}")
                self.watcher.on_plex_csv_modified()

            elif filename in (
                self.OTHER_MEDIA_LIBRARY_CSV,
                self.OTHER_MEDIA_EPISODE_CSV,
            ):
                logger.info(f"[EVENT] File MOVED: {filename}")
                self.watcher.on_other_media_csv_modified()

            elif filename_lower in self.RUNTIME_JSON_FILES:
                logger.info(f"[EVENT] File MOVED: {filename}")
                self.watcher.on_runtime_json_modified(filename)

            else:
                logger.debug(f"[SKIP] Moved file not monitored, ignoring: {filename}")

        except Exception as e:
            logger.error(
                f"[ERROR] Error processing move event for {getattr(event, 'dest_path', event.src_path)}: {e}",
                exc_info=True,
            )


def create_logs_watcher(
    logs_dir: Path,
    db_instance=None,
    runtime_db_instance=None,
    media_export_db_instance=None,
    broadcast_callback=None,
    loop=None,
    assets_dir: Optional[Path] = None,
    on_run_complete_callback=None,
) -> LogsWatcher:
    """
    Factory function to create and configure a LogsWatcher

    Args:
        logs_dir: Path to the Logs directory
        db_instance: ImageChoices database instance
        runtime_db_instance: Runtime database instance
        media_export_db_instance: Plex export database instance
        broadcast_callback: Async callback to broadcast asset events to WebSocket clients
        loop: Running asyncio event loop for threadsafe dispatch
        assets_dir: Path to the assets directory
        on_run_complete_callback: Callback invoked when a background run finishes

    Returns:
        Configured LogsWatcher instance
    """
    logger.info("=" * 80)
    logger.info("CREATE LOGS WATCHER - FACTORY FUNCTION")
    logger.info("=" * 80)
    logger.info(f"  logs_dir: {logs_dir}")
    logger.info(
        f"  db_instance (type): {type(db_instance).__name__ if db_instance else 'None'}"
    )
    logger.info(
        f"  runtime_db_instance (type): {type(runtime_db_instance).__name__ if runtime_db_instance else 'None'}"
    )
    logger.info(
        f"  media_export_db_instance (type): {type(media_export_db_instance).__name__ if media_export_db_instance else 'None'}"
    )

    logger.info("Creating LogsWatcher instance...")

    watcher = LogsWatcher(
        logs_dir=logs_dir,
        db_instance=db_instance,
        runtime_db_instance=runtime_db_instance,
        media_export_db_instance=media_export_db_instance,
        broadcast_callback=broadcast_callback,
        loop=loop,
        assets_dir=assets_dir,
        on_run_complete_callback=on_run_complete_callback,
    )

    logger.info("[OK] LogsWatcher instance created successfully")
    logger.info("=" * 80)

    return watcher