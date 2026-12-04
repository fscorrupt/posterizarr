"""
Background Tasks & Monitors Registry
Collects read-only status, intervals, estimated next runs, and runtime metrics
for all internal backend monitors and system background loops.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone as dt_timezone
from typing import Any, Dict, List, Optional, Union
import pytz

logger = logging.getLogger(__name__)


def _get_tz(timezone_str: str):
    try:
        return pytz.timezone(timezone_str or "Europe/Berlin")
    except Exception:
        return pytz.timezone("Europe/Berlin")


def _parse_datetime(
    value: Union[None, str, int, float, datetime],
    tz_name: str = "Europe/Berlin",
    assume_utc_if_naive: bool = False,
) -> Optional[datetime]:
    """Parse epoch seconds, naive ISO strings, or aware ISO strings into a timezone-aware datetime."""
    if value is None or value == "":
        return None
    target_tz = _get_tz(tz_name)
    try:
        if isinstance(value, (int, float)):
            if value <= 0:
                return None
            return datetime.fromtimestamp(float(value), tz=dt_timezone.utc).astimezone(target_tz)

        if isinstance(value, datetime):
            dt = value
        else:
            raw = str(value).strip()
            if not raw:
                return None
            if raw.endswith("Z"):
                raw = raw[:-1] + "+00:00"
            dt = datetime.fromisoformat(raw)

        if dt.tzinfo is None:
            if assume_utc_if_naive:
                dt = dt.replace(tzinfo=dt_timezone.utc).astimezone(target_tz)
            else:
                # Naive local timestamp: localize using target/local timezone safely
                dt = target_tz.localize(dt)
        else:
            dt = dt.astimezone(target_tz)
        return dt
    except Exception:
        return None


def _to_aware_iso(
    value: Union[None, str, int, float, datetime],
    tz_name: str = "Europe/Berlin",
    assume_utc_if_naive: bool = False,
) -> Optional[str]:
    dt = _parse_datetime(value, tz_name=tz_name, assume_utc_if_naive=assume_utc_if_naive)
    return dt.isoformat() if dt else None


def _compute_next_run_iso(
    last_run_value: Union[None, str, int, float, datetime],
    interval_minutes: Optional[int],
    enabled: bool,
    tz_name: str = "Europe/Berlin",
    assume_utc_if_naive: bool = False,
) -> Optional[str]:
    if not enabled or not interval_minutes or interval_minutes <= 0:
        return None
    dt = _parse_datetime(last_run_value, tz_name=tz_name, assume_utc_if_naive=assume_utc_if_naive)
    if dt is None:
        return None
    return (dt + timedelta(minutes=int(interval_minutes))).isoformat()


def _metric_fields(metrics: Dict[str, Dict], monitor_id: str, fallback_duration: Optional[float] = None) -> Dict[str, Any]:
    entry = metrics.get(f"monitor:{monitor_id}") or {}
    last_dur = entry.get("last_duration_seconds")
    if last_dur is None and fallback_duration is not None:
        last_dur = round(float(fallback_duration), 2)
    avg_dur = entry.get("avg_duration_seconds")
    if avg_dur is None and last_dur is not None:
        avg_dur = last_dur
    return {
        "last_duration_seconds": last_dur,
        "avg_duration_seconds": avg_dur,
        "run_count": int(entry.get("run_count", 0) or 0),
    }


def collect_background_monitors(
    timezone_str: str = "Europe/Berlin",
    runtime_db: Any = None,
    asset_cache_state: Optional[Dict[str, Any]] = None,
    logs_watcher_state: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """
    Collect read-only status entries for all internal backend monitors and system loops.
    Never performs network calls or heavy disk scans.
    """
    tz_name = timezone_str or "Europe/Berlin"
    metrics: Dict[str, Dict] = {}
    if runtime_db is not None:
        try:
            metrics = runtime_db.get_task_runtime_metrics(days=30) or {}
        except Exception as e:
            logger.debug(f"Could not read task runtime metrics: {e}")

    settings: Dict[str, Any] = {}
    try:
        from dynamic_overlays_service import get_dynamic_overlays_settings
        settings = get_dynamic_overlays_settings() or {}
    except Exception as e:
        logger.debug(f"Could not load dynamic overlays settings: {e}")

    live_overlay_flags: Dict[str, bool] = {}
    try:
        from overlay_sync_service import get_background_monitor_runtime_state
        live_overlay_flags = get_background_monitor_runtime_state() or {}
    except Exception:
        live_overlay_flags = {}

    monitors: List[Dict[str, Any]] = []

    # 1. Asset Title Review (Title Change Monitor)
    title_enabled = bool(settings.get("regenerate_assets_on_title_change", False))
    try:
        title_interval_mins = max(5, int(settings.get("title_change_interval_minutes", 60)))
    except (TypeError, ValueError):
        title_interval_mins = 60
    title_review_running = bool(live_overlay_flags.get("asset_title_review", False))
    try:
        from asset_title_changes import episode_title_review
        review_state = episode_title_review.status() or {}
        if review_state.get("running"):
            title_review_running = True
    except Exception:
        pass
    title_last_raw = settings.get("last_title_change_check_at")
    title_summary = settings.get("last_title_change_summary")
    monitors.append({
        "id": "asset_title_review",
        "category": "monitor",
        "enabled": title_enabled,
        "running": title_review_running,
        "schedule_type": "interval",
        "interval_minutes": title_interval_mins,
        "last_run": _to_aware_iso(title_last_raw, tz_name, assume_utc_if_naive=False),
        "next_run": _compute_next_run_iso(title_last_raw, title_interval_mins, title_enabled, tz_name, assume_utc_if_naive=False),
        **_metric_fields(metrics, "asset_title_review"),
        "status": "running" if title_review_running else ("active" if title_enabled else "disabled"),
        "config_path": "/asset-title-review",
        "configurable": True,
        "summary": title_summary if isinstance(title_summary, dict) else None,
    })

    # 2. Overlay Change Detection
    overlay_enabled = bool(settings.get("enabled", False) and settings.get("change_detection_enabled", True))
    try:
        overlay_interval_mins = max(5, int(settings.get("change_detection_interval_minutes", 60)))
    except (TypeError, ValueError):
        overlay_interval_mins = 60
    overlay_running = bool(live_overlay_flags.get("overlay_change_detection", False))
    overlay_last_raw = settings.get("last_change_detection_at")
    overlay_summary = settings.get("last_change_detection_summary")
    monitors.append({
        "id": "overlay_change_detection",
        "category": "monitor",
        "enabled": overlay_enabled,
        "running": overlay_running,
        "schedule_type": "interval",
        "interval_minutes": overlay_interval_mins,
        "last_run": _to_aware_iso(overlay_last_raw, tz_name, assume_utc_if_naive=False),
        "next_run": _compute_next_run_iso(overlay_last_raw, overlay_interval_mins, overlay_enabled, tz_name, assume_utc_if_naive=False),
        **_metric_fields(metrics, "overlay_change_detection"),
        "status": "running" if overlay_running else ("active" if overlay_enabled else "disabled"),
        "config_path": "/dynamic-overlays?tab=media-changes",
        "configurable": True,
        "summary": {
            "auto_resync": bool(settings.get("auto_resync_on_change", True)),
            **(overlay_summary if isinstance(overlay_summary, dict) else {}),
        } if (overlay_summary or overlay_enabled) else None,
    })

    # 3. Ratings Auto Refresh
    ratings_enabled = bool(settings.get("enabled", False) and settings.get("ratings_auto_refresh_enabled", True))
    try:
        ratings_interval_hours = min(max(int(settings.get("ratings_auto_refresh_interval_hours", 1)), 1), 8760)
    except (TypeError, ValueError):
        ratings_interval_hours = 1
    ratings_interval_mins = ratings_interval_hours * 60
    ratings_running = False
    ratings_last_raw: Any = None
    ratings_summary: Optional[Dict[str, Any]] = None
    ratings_error = False
    try:
        from ratings_refresh import ratings_refresh_service
        r_status = ratings_refresh_service.status() or {}
        r_task = getattr(ratings_refresh_service, "task", None)
        ratings_running = bool(r_status.get("running") or (r_task is not None and not r_task.done()))
        last_attempt = ratings_refresh_service._get_automatic_refresh_last_attempt()
        ratings_last_raw = last_attempt if last_attempt is not None else r_status.get("finished_at")
        if r_status.get("status") == "failed":
            ratings_error = True
        if r_status.get("total") is not None:
            ratings_summary = {
                "total": r_status.get("total", 0),
                "success": r_status.get("success", 0),
                "failed": r_status.get("failed", 0),
            }
    except Exception as e:
        logger.debug(f"Could not read ratings refresh status: {e}")

    ratings_last_is_utc = isinstance(ratings_last_raw, str)
    monitors.append({
        "id": "ratings_auto_refresh",
        "category": "monitor",
        "enabled": ratings_enabled,
        "running": ratings_running,
        "schedule_type": "interval",
        "interval_minutes": ratings_interval_mins,
        "last_run": _to_aware_iso(ratings_last_raw, tz_name, assume_utc_if_naive=ratings_last_is_utc),
        "next_run": _compute_next_run_iso(ratings_last_raw, ratings_interval_mins, ratings_enabled, tz_name, assume_utc_if_naive=ratings_last_is_utc),
        **_metric_fields(metrics, "ratings_auto_refresh"),
        "status": "running" if ratings_running else ("error" if (ratings_error and ratings_enabled) else ("active" if ratings_enabled else "disabled")),
        "config_path": "/dynamic-overlays?tab=ratings-cache",
        "configurable": True,
        "summary": ratings_summary,
    })

    # 4. IMDb Dataset Auto-Update (24h check inside ratings loop when overlays & dataset enabled)
    imdb_enabled = False
    imdb_running = False
    imdb_last_raw: Optional[str] = None
    imdb_next_raw: Optional[str] = None
    imdb_error = False
    imdb_summary: Optional[Dict[str, Any]] = None
    try:
        from ratings_service import imdb_dataset
        imdb_stat = imdb_dataset.status() or {}
        imdb_enabled = bool(settings.get("enabled", False) and imdb_stat.get("enabled", False))
        job = imdb_stat.get("job") or {}
        imdb_running = bool(job.get("running", False))
        imdb_error = bool(job.get("error"))
        updated_at = imdb_stat.get("updated_at")
        last_attempt = imdb_stat.get("last_attempt")
        imdb_last_raw = updated_at or last_attempt
        # maybe_update compares max(updated_at, last_attempt) + 1 day when updated_at is present
        if imdb_enabled and updated_at:
            dt_updated = _parse_datetime(updated_at, tz_name, assume_utc_if_naive=True)
            dt_attempt = _parse_datetime(last_attempt, tz_name, assume_utc_if_naive=True) if last_attempt else None
            latest_dt = max(d for d in (dt_updated, dt_attempt) if d is not None) if (dt_updated or dt_attempt) else None
            if latest_dt is not None:
                imdb_next_raw = (latest_dt + timedelta(days=1)).isoformat()
        if imdb_stat.get("ratings") or imdb_stat.get("episodes"):
            imdb_summary = {
                "ratings": imdb_stat.get("ratings", 0),
                "episodes": imdb_stat.get("episodes", 0),
            }
    except Exception as e:
        logger.debug(f"Could not read IMDb dataset status: {e}")

    monitors.append({
        "id": "imdb_dataset_update",
        "category": "monitor",
        "enabled": imdb_enabled,
        "running": imdb_running,
        "schedule_type": "interval",
        "interval_minutes": 1440,
        "last_run": _to_aware_iso(imdb_last_raw, tz_name, assume_utc_if_naive=True),
        "next_run": imdb_next_raw,
        **_metric_fields(metrics, "imdb_dataset_update"),
        "status": "running" if imdb_running else ("error" if (imdb_error and imdb_enabled) else ("active" if imdb_enabled else "disabled")),
        "config_path": "/dynamic-overlays?tab=ratings-cache",
        "configurable": True,
        "summary": imdb_summary,
    })

    # 5. Asset Cache Refresh (System Background Thread)
    cache_state = asset_cache_state or {}
    cache_enabled = bool(cache_state.get("enabled", False))
    cache_running = bool(cache_state.get("running", False))
    cache_interval_secs = int(cache_state.get("interval_seconds", 600) or 600)
    cache_interval_mins = max(1, cache_interval_secs // 60)
    cache_last_scanned = cache_state.get("last_scanned")
    monitors.append({
        "id": "asset_cache_refresh",
        "category": "system",
        "enabled": cache_enabled,
        "running": cache_running,
        "schedule_type": "interval",
        "interval_minutes": cache_interval_mins,
        "last_run": _to_aware_iso(cache_last_scanned, tz_name),
        "next_run": _compute_next_run_iso(cache_last_scanned, cache_interval_mins, cache_enabled, tz_name),
        **_metric_fields(metrics, "asset_cache_refresh", fallback_duration=cache_state.get("last_duration_seconds")),
        "status": "running" if cache_running else ("active" if cache_enabled else "disabled"),
        "config_path": "/asset-overview",
        "configurable": False,
        "summary": cache_state.get("summary"),
    })

    # 6. Episode Coordinate Backfill (System Task)
    backfill_enabled = False
    backfill_running = False
    backfill_completed = False
    backfill_last_raw: Optional[str] = None
    backfill_summary: Optional[Dict[str, Any]] = None
    try:
        from ratings_refresh import ratings_refresh_service
        bf_task = getattr(ratings_refresh_service, "episode_coordinate_backfill_task", None)
        backfill_running = bool(getattr(ratings_refresh_service, "backfill_running", False))
        backfill_completed = bool(getattr(ratings_refresh_service, "backfill_completed", False))
        backfill_last_raw = getattr(ratings_refresh_service, "last_backfill_at", None)
        bf_result = getattr(ratings_refresh_service, "last_backfill_result", None)
        if isinstance(bf_result, dict):
            backfill_summary = bf_result
            if bf_result.get("remaining") == 0:
                backfill_completed = True
        if bf_task is not None and not bf_task.done():
            backfill_enabled = True
        elif bf_task is not None and bf_task.done() and not backfill_running:
            backfill_completed = True
            backfill_enabled = False
    except Exception as e:
        logger.debug(f"Could not read episode coordinate backfill status: {e}")

    backfill_status = (
        "running" if backfill_running
        else "active" if backfill_enabled
        else "completed" if backfill_completed
        else "disabled"
    )
    monitors.append({
        "id": "episode_coordinate_backfill",
        "category": "system",
        "enabled": backfill_enabled,
        "running": backfill_running,
        "schedule_type": "interval",
        "interval_minutes": 60,
        "last_run": _to_aware_iso(backfill_last_raw, tz_name, assume_utc_if_naive=True),
        "next_run": _compute_next_run_iso(backfill_last_raw, 60, backfill_enabled and not backfill_completed, tz_name, assume_utc_if_naive=True),
        **_metric_fields(metrics, "episode_coordinate_backfill"),
        "status": backfill_status,
        "config_path": "/dynamic-overlays?tab=ratings-cache",
        "configurable": False,
        "summary": backfill_summary,
    })

    # 7. Logs Directory Watcher (Continuous System Daemon)
    lw_state = logs_watcher_state or {}
    lw_enabled = bool(lw_state.get("running", False))
    monitors.append({
        "id": "logs_watcher",
        "category": "system",
        "enabled": lw_enabled,
        "running": False,
        "schedule_type": "continuous",
        "interval_minutes": None,
        "last_run": None,
        "next_run": None,
        "last_duration_seconds": None,
        "avg_duration_seconds": None,
        "run_count": 0,
        "status": "active" if lw_enabled else "disabled",
        "config_path": "/logs",
        "configurable": False,
        "summary": {"poll_seconds": lw_state.get("poll_interval", 5)} if lw_enabled else None,
    })

    return monitors


def enrich_scheduler_status(
    status: Dict[str, Any],
    runtime_db: Any = None,
    asset_cache_state: Optional[Dict[str, Any]] = None,
    logs_watcher_state: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Attach read-only background_monitors and per-mode runtime metrics to scheduler status."""
    enriched = dict(status or {})
    tz_name = enriched.get("timezone") or "Europe/Berlin"

    enriched["background_monitors"] = collect_background_monitors(
        timezone_str=tz_name,
        runtime_db=runtime_db,
        asset_cache_state=asset_cache_state,
        logs_watcher_state=logs_watcher_state,
    )

    mode_metrics: Dict[str, Dict[str, Any]] = {}
    if runtime_db is not None:
        try:
            all_metrics = runtime_db.get_task_runtime_metrics(days=30) or {}
            for key, value in all_metrics.items():
                if key.startswith("schedule:"):
                    mode_name = key.split("schedule:", 1)[1]
                    mode_metrics[mode_name] = {
                        "last_duration_seconds": value.get("last_duration_seconds"),
                        "avg_duration_seconds": value.get("avg_duration_seconds"),
                        "min_duration_seconds": value.get("min_duration_seconds"),
                        "max_duration_seconds": value.get("max_duration_seconds"),
                        "run_count": value.get("run_count", 0),
                        "last_run_at": value.get("last_run_at"),
                        "last_status": value.get("last_status"),
                    }
        except Exception as e:
            logger.debug(f"Could not read scheduler mode metrics: {e}")

    enriched["mode_metrics"] = mode_metrics
    return enriched
