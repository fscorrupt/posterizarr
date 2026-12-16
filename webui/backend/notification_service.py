"""Shared notification helpers for Posterizarr WebUI (Discord & Apprise v1/v2)."""

from __future__ import annotations

import asyncio
import importlib.util
import json
import logging
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx

logger = logging.getLogger("PosterizarrUI")

_DEFAULT_APPRISE_PLACEHOLDER = "discord://{WebhookID}/{WebhookToken}/"
_DEFAULT_DISCORD_PLACEHOLDER = "https://discordapp.com/api/webhooks/{WebhookID}/{WebhookToken}"
_DISCORD_NOTIFY_RE = re.compile(
    r"^(?:https?://(?:canary\.|ptb\.)?(?:discord|discordapp)\.com/api/webhooks/|discord://)",
    re.IGNORECASE,
)
_DISCORD_SCHEME_RE = re.compile(r"^discord://(?:[^@/]+@)?(.+)$", re.IGNORECASE)
_BRANCH_LOGO_URL = "https://raw.githubusercontent.com/fscorrupt/posterizarr/main/docs/images/webhook.png"

_APPRISE_STATUS_INFO = {
    0: (True, "SUCCESS", "Notification sent successfully."),
    1: (False, "FAILURE", "Notification delivery failed. Check your credentials or target URL."),
    3: (False, "NOMATCH", "No configured Apprise services matched the notification request."),
    4: (False, "PARTIAL", "Notification succeeded for some services, but failed for others."),
    5: (False, "TIMEOUT", "Notification timed out while contacting one or more services."),
}


def _is_truthy(value: Any) -> bool:
    return str(value or "").strip().lower() in {"true", "1", "yes", "on"}


def interpret_apprise_result(result: Any) -> Tuple[bool, str, str]:
    """Normalize Apprise v1 bool/None and v2 AppriseResult into (ok, status_name, message)."""
    if result is None:
        return False, "NOMATCH", _APPRISE_STATUS_INFO[3][2]
    if isinstance(result, bool):
        if result:
            return True, "SUCCESS", _APPRISE_STATUS_INFO[0][2]
        return False, "FAILURE", _APPRISE_STATUS_INFO[1][2]

    status_code: Optional[int] = None
    raw_status = getattr(result, "status", result)
    raw_val = getattr(raw_status, "value", raw_status)
    if isinstance(raw_val, int) and not isinstance(raw_val, bool):
        status_code = raw_val
    else:
        try:
            status_code = int(raw_val)
        except (TypeError, ValueError):
            status_code = None

    if status_code in _APPRISE_STATUS_INFO:
        return _APPRISE_STATUS_INFO[status_code]

    status_name = str(getattr(raw_status, "name", "") or "").strip().upper()
    for code, (ok, name, msg) in _APPRISE_STATUS_INFO.items():
        if status_name == name:
            return ok, name, msg

    if bool(result):
        return True, "SUCCESS", _APPRISE_STATUS_INFO[0][2]
    return False, "FAILURE", _APPRISE_STATUS_INFO[1][2]


async def send_apprise_async(
    apobj: Any,
    *,
    title: str,
    body: str,
    notify_type: Any = None,
    body_format: Any = None,
) -> Any:
    """Send an Apprise notification using v2 async_notify when available, else threaded notify."""
    kwargs: Dict[str, Any] = {"title": title, "body": body}
    if notify_type is not None:
        kwargs["notify_type"] = notify_type
    if body_format is not None:
        kwargs["body_format"] = body_format

    async_notify = getattr(apobj, "async_notify", None)
    if callable(async_notify):
        return await async_notify(**kwargs)
    return await asyncio.to_thread(apobj.notify, **kwargs)


def format_title_review_item(job: Optional[Dict[str, Any]], fallback_path: str = "") -> str:
    """Build a concise human-readable label for a rebuilt/failed Title Review entry."""
    if not isinstance(job, dict):
        return Path(fallback_path).stem if fallback_path else "Unknown item"

    parent = str(job.get("parent_title") or "").strip()
    old_title = str(job.get("old_title") or "").strip()
    new_title = str(job.get("title") or "").strip()
    media_type = str(job.get("media_type") or "").strip().lower()
    season = job.get("season")
    episode = job.get("episode")

    if media_type == "episode" and season is not None and episode is not None:
        try:
            ep_code = f"S{int(season):02d}E{int(episode):02d}"
        except (TypeError, ValueError):
            ep_code = ""
        prefix = f"{parent} {ep_code}".strip() if parent else ep_code
    elif media_type == "season" and season is not None:
        prefix = f"{parent} Season {season}".strip() if parent else f"Season {season}"
    else:
        prefix = parent

    if old_title and new_title and old_title != new_title:
        title_part = f"{old_title} -> {new_title}"
    else:
        title_part = new_title or old_title or (Path(str(job.get("asset_path") or fallback_path)).stem)

    if prefix and title_part:
        return f"{prefix}: {title_part}"
    return prefix or title_part or "Unknown item"


def _format_duration(duration_seconds: Optional[float]) -> str:
    if duration_seconds is None or duration_seconds < 0:
        return "N/A"
    total_secs = int(round(duration_seconds))
    hours, rem = divmod(total_secs, 3600)
    minutes, secs = divmod(rem, 60)
    if hours > 0:
        return f"{hours}h {minutes}m {secs}s"
    if minutes > 0:
        return f"{minutes}m {secs}s"
    return f"{secs}s"


def _normalize_discord_webhook_url(raw_url: str) -> str:
    trimmed = raw_url.strip()
    match = _DISCORD_SCHEME_RE.match(trimmed)
    if match:
        return f"https://discord.com/api/webhooks/{match.group(1)}"
    return trimmed


def load_notification_settings(config_path: Path) -> Optional[Dict[str, Any]]:
    """Read notification settings from config.json matching Variables.ps1 precedence."""
    try:
        raw_cfg = json.loads(Path(config_path).read_text(encoding="utf-8-sig"))
    except Exception:
        return None

    notif = raw_cfg.get("Notification") if isinstance(raw_cfg, dict) else None
    if not isinstance(notif, dict) or not _is_truthy(notif.get("SendNotification")):
        return None

    apprise_val = str(notif.get("AppriseUrl") or "").strip()
    discord_val = str(notif.get("Discord") or "").strip()
    if apprise_val == _DEFAULT_APPRISE_PLACEHOLDER:
        apprise_val = ""
    if discord_val == _DEFAULT_DISCORD_PLACEHOLDER:
        discord_val = ""

    apprise_installed = importlib.util.find_spec("apprise") is not None
    target_url = apprise_val if (apprise_installed and apprise_val) else discord_val
    if not target_url:
        return None

    has_whitespace = bool(re.search(r"\s", target_url))
    is_discord = (not has_whitespace) and bool(_DISCORD_NOTIFY_RE.match(target_url))
    resolved_url = _normalize_discord_webhook_url(target_url) if is_discord else target_url

    if is_discord:
        raw_style = str(notif.get("DiscordNotificationStyle") or "").strip().lower()
        style = "compact" if raw_style == "compact" else "detailed"
    else:
        raw_style = str(notif.get("NotificationStyle") or "").strip().lower()
        style = "detailed" if raw_style == "detailed" else "compact"
    discord_username = str(notif.get("DiscordUserName") or "").strip() or "Posterizarr"

    return {
        "url": resolved_url,
        "is_discord": is_discord,
        "discord_username": discord_username,
        "style": style,
    }


def _build_item_preview_lines(items: Optional[List[str]], limit: int) -> str:
    cleaned = [str(item).strip() for item in (items or []) if str(item or "").strip()]
    if not cleaned:
        return ""
    shown = cleaned[:limit]
    lines = [f"- {entry}" for entry in shown]
    remaining = len(cleaned) - len(shown)
    if remaining > 0:
        lines.append(f"... and {remaining} more")
    text = "\n".join(lines)
    if len(text) > 1000:
        text = text[:997].rstrip() + "..."
    return text


async def notify_title_review_rebuild(
    config_path: Path,
    *,
    trigger: str,
    rebuilt: int,
    failed: int = 0,
    skipped: int = 0,
    duration_seconds: Optional[float] = None,
    rebuilt_items: Optional[List[str]] = None,
    failed_items: Optional[List[str]] = None,
    require_opt_in: bool = True,
) -> bool:
    """Send a Discord or Apprise notification when Title Review actually rebuilt or failed items."""
    if rebuilt <= 0 and failed <= 0:
        return False

    if require_opt_in:
        try:
            from dynamic_overlays_service import get_dynamic_overlays_settings

            if not bool(get_dynamic_overlays_settings().get("title_change_notify", False)):
                return False
        except Exception:
            return False

    settings = load_notification_settings(config_path)
    if not settings:
        return False

    style = settings["style"]
    duration_text = _format_duration(duration_seconds)
    trigger_label = {
        "auto": "Automatic Title Review",
        "manual": "Manual Title Review Rebuild",
        "queue": "Title Review Queue Rebuild",
    }.get(trigger, "Title Review Rebuild")
    item_limit = 10 if style == "detailed" else 5
    rebuilt_preview = _build_item_preview_lines(rebuilt_items, item_limit)
    failed_preview = _build_item_preview_lines(failed_items, item_limit)

    try:
        if settings["is_discord"]:
            fields: List[Dict[str, Any]] = []
            if style == "detailed":
                fields.append({"name": "Trigger", "value": trigger_label, "inline": False})
                fields.append({"name": "Rebuilt", "value": rebuilt, "inline": True})
                fields.append({"name": "Failed", "value": failed, "inline": True})
                fields.append({"name": "Skipped", "value": skipped, "inline": True})
            else:
                if rebuilt > 0:
                    fields.append({"name": "Rebuilt", "value": rebuilt, "inline": True})
                if failed > 0:
                    fields.append({"name": "Failed", "value": failed, "inline": True})
                if skipped > 0:
                    fields.append({"name": "Skipped", "value": skipped, "inline": True})

            if rebuilt_preview:
                fields.append({"name": "Updated Assets", "value": rebuilt_preview, "inline": False})
            if failed_preview:
                fields.append({"name": "Failed Assets", "value": failed_preview, "inline": False})

            color = 16711680 if failed > 0 else 5763719
            desc = f"{trigger_label} took: {duration_text}"
            if failed > 0:
                desc += f"\n{failed} asset(s) failed to rebuild — please check log."

            payload = {
                "username": settings["discord_username"],
                "avatar_url": _BRANCH_LOGO_URL,
                "content": "",
                "embeds": [
                    {
                        "author": {
                            "name": "Posterizarr @Github",
                            "url": "https://github.com/fscorrupt/posterizarr",
                        },
                        "title": "Asset Title Review",
                        "description": desc,
                        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                        "color": color,
                        "fields": fields,
                        "thumbnail": {"url": _BRANCH_LOGO_URL},
                    }
                ],
            }
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(settings["url"], json=payload)
            if 200 <= resp.status_code < 300:
                logger.info("[Notifications] Sent Title Review Discord notification (rebuilt=%s, failed=%s)", rebuilt, failed)
                return True
            logger.warning("[Notifications] Title Review Discord webhook returned HTTP %s", resp.status_code)
            return False

        import apprise

        apobj = apprise.Apprise()
        urls = [u for u in settings["url"].split() if u.strip()]
        for u in urls:
            apobj.add(u)
        if not len(apobj):
            logger.warning("[Notifications] No valid Apprise URLs loaded for Title Review notification")
            return False

        body_lines = [f"**Trigger:** {trigger_label}", f"**Runtime:** {duration_text}"]
        if style == "detailed":
            body_lines.append(f"**Stats:** Rebuilt: {rebuilt} | Failed: {failed} | Skipped: {skipped}")
        else:
            stat_parts = []
            if rebuilt > 0:
                stat_parts.append(f"Rebuilt: {rebuilt}")
            if failed > 0:
                stat_parts.append(f"Failed: {failed}")
            if skipped > 0:
                stat_parts.append(f"Skipped: {skipped}")
            if stat_parts:
                body_lines.append(f"**Stats:** {' | '.join(stat_parts)}")

        if rebuilt_preview:
            body_lines.append(f"**Updated Assets:**\n{rebuilt_preview}")
        if failed_preview:
            body_lines.append(f"**Failed Assets:**\n{failed_preview}")

        notif_type = apprise.NotifyType.FAILURE if failed > 0 else apprise.NotifyType.SUCCESS
        body_format = getattr(apprise.NotifyFormat, "MARKDOWN", None)
        res = await send_apprise_async(
            apobj,
            title="Posterizarr — Asset Title Review",
            body="\n".join(body_lines),
            notify_type=notif_type,
            body_format=body_format,
        )
        ok, status_name, msg = interpret_apprise_result(res)
        if ok:
            logger.info("[Notifications] Sent Title Review Apprise notification (rebuilt=%s, failed=%s)", rebuilt, failed)
            return True
        logger.warning("[Notifications] Title Review Apprise notification status %s: %s", status_name, msg)
        return False
    except Exception as exc:
        logger.warning("[Notifications] Failed to send Title Review notification (%s)", type(exc).__name__)
        return False
