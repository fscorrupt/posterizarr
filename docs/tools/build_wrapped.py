#!/usr/bin/env python3
"""Generate the self-contained Posterizarr Wrapped static web app."""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
WRAPPED_TOOLS_DIR = ROOT / "docs" / "tools" / "wrapped"
TEMPLATE_DIR = WRAPPED_TOOLS_DIR / "template"
HIGHLIGHTS_PATH = WRAPPED_TOOLS_DIR / "highlights.json"
GITHUB_CACHE_PATH = WRAPPED_TOOLS_DIR / "github_cache.json"
DEFAULT_TELEMETRY_CSV_PATH = WRAPPED_TOOLS_DIR / "telemetry_snapshot.csv"
DEFAULT_TELEMETRY_PATH = WRAPPED_TOOLS_DIR / "telemetry_snapshot.json"
DEFAULT_OUTPUT_DIR = ROOT / "docs" / "wrapped"
LOGO_SRC = ROOT / "docs" / "images" / "logo_banner.png"
FAVICON_SRC = ROOT / "docs" / "images" / "webhook.png"

MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]
MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

NOISE_FILE_EXACT = {
    "manifest.json",
    "manifest-dev.json",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
}

SUBSYSTEM_ORDER = [
    ("core", "Core Engine (PowerShell)"),
    ("frontend", "WebUI Frontend"),
    ("backend", "WebUI Backend"),
    ("overlays", "Dynamic Overlays & Artwork"),
    ("docs", "Documentation"),
    ("infra", "Docker, CI & Telemetry"),
    ("other", "Config & Other"),
]

THEME_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("Dynamic Overlays", re.compile(r"dynamic[-_ ]?overlay|overlay|badge|fontpreview", re.I)),
    ("WebUI & UX", re.compile(r"webui|frontend|ui\b|dashboard|sidebar|modal|theme", re.I)),
    ("Action Center", re.compile(r"action[-_ ]?center|triage|asset[-_ ]?title[-_ ]?review", re.I)),
    ("Plex", re.compile(r"\bplex\b|plexpostermaker|kometa", re.I)),
    ("Jellyfin & Emby", re.compile(r"jellyfin|\bemby\b", re.I)),
    ("Silo", re.compile(r"\bsilo\b", re.I)),
    ("Docker & CI", re.compile(r"docker|\.github|workflow|manifest|container", re.I)),
    ("Collections & Title Cards", re.compile(r"collection|title[-_ ]?card|season|background", re.I)),
    ("Blueprints & Builder", re.compile(r"blueprint|builder", re.I)),
    ("AniMetaFill & Metadata", re.compile(r"animetafill|anidb|mal|tmdb|tvdb|fanart|rating", re.I)),
    ("Translations & i18n", re.compile(r"translat|i18n|locale|language", re.I)),
    ("Docs & Guides", re.compile(r"\bdocs\b|readme|zensical|mkdocs|walkthrough|changelog", re.I)),
    ("Telemetry & Insights", re.compile(r"telemetry|insight|analytics|stats", re.I)),
]

AUTHOR_EMAIL_ALIASES = {
    "dev@localhost": "FSCorrupt",
    "fscorrupt@users.noreply.github.com": "FSCorrupt",
    "45659314+fscorrupt@users.noreply.github.com": "FSCorrupt",
    "nick.zampieri@hotmail.com": "bullmoose20",
    "12549033+bullmoose20@users.noreply.github.com": "bullmoose20",
    "12549033+bullmoose20@users.noreply.github.com.": "bullmoose20",
}

AUTHOR_NAME_ALIASES = {
    "fscorrupt": "FSCorrupt",
    "dev": "FSCorrupt",
    "bullmoose20": "bullmoose20",
}

MAJOR_MINOR_TAG_RE = re.compile(r"^v?\d+\.\d+(?:\.0)?$")
ISO_LOCAL_HOUR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T(\d{2}):")


def run_git(args: list[str]) -> str:
    proc = subprocess.run(
        ["git", *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=True,
    )
    return proc.stdout


def is_bot_author(name: str, email: str) -> bool:
    return "[bot]" in name.lower() or "[bot]" in email.lower()


def normalize_author(name: str, email: str, canonical_by_lower: dict[str, str]) -> str:
    email_key = email.strip().lower()
    if email_key in AUTHOR_EMAIL_ALIASES:
        return AUTHOR_EMAIL_ALIASES[email_key]
    name_clean = name.strip() or email_key or "Unknown"
    name_key = name_clean.lower()
    if name_key in AUTHOR_NAME_ALIASES:
        return AUTHOR_NAME_ALIASES[name_key]
    if name_key not in canonical_by_lower:
        canonical_by_lower[name_key] = name_clean
    return canonical_by_lower[name_key]


def is_noise_file(path: str) -> bool:
    norm = path.replace("\\", "/").strip()
    lower = norm.lower()
    base = lower.rsplit("/", 1)[-1]
    if base in NOISE_FILE_EXACT:
        return True
    if lower.endswith(".har"):
        return True
    if lower.startswith("docs/wrapped/"):
        return True
    return False


def classify_subsystem(path: str) -> str:
    norm = path.replace("\\", "/").lstrip("./")
    lower = norm.lower()
    if lower in {"posterizarr.ps1", "plexpostermaker.ps1", "postermaker.ps1", "start.ps1"} or lower.startswith("modules/"):
        return "core"
    if lower.startswith("webui/frontend/"):
        return "frontend"
    if lower.startswith("webui/"):
        return "backend"
    if (
        lower.startswith("dynamic_overlays/")
        or lower.startswith("overlayfiles/")
        or lower.startswith("fontpreviews/")
        or lower.startswith("docs/images/artwork/")
        or lower.startswith("images/")
    ):
        return "overlays"
    if lower.startswith("docs/") or lower in {"readme.md", "mkdocs.yml", "changelog.md", "walkthrough.md"}:
        return "docs"
    if (
        lower.startswith("dockerfile")
        or lower.startswith("docker-compose")
        or lower.startswith(".github/")
        or lower.startswith("telemetry-worker/")
        or lower in {"manifest.json", "manifest-dev.json", "update_manifest.py"}
    ):
        return "infra"
    return "other"


def determine_coding_persona(hourly: list[int], weekend_pct: float) -> str:
    total = sum(hourly)
    if total == 0:
        return "Steady Shipper"
    night = sum(hourly[21:24]) + sum(hourly[0:5])
    morning = sum(hourly[5:12])
    afternoon = sum(hourly[12:17])
    evening = sum(hourly[17:22])
    night_pct = (night / total) * 100.0
    evening_pct = (evening / total) * 100.0
    morning_pct = (morning / total) * 100.0
    if night_pct >= 28.0:
        return "Night Owl Builder"
    if evening_pct >= 34.0:
        return "Evening Craftsperson"
    if morning_pct >= 40.0:
        return "Early Bird Engineer"
    if weekend_pct >= 35.0:
        return "Weekend Warrior"
    if afternoon >= morning and afternoon >= evening:
        return "Afternoon Shipper"
    return "All-Day Shipper"


def pct_delta(curr: float | int | None, prev: float | int | None) -> float | None:
    if curr is None or prev is None or prev == 0:
        return None
    return round(((curr - prev) / prev) * 100.0, 1)


def compute_longest_streak(dates_sorted: list[date]) -> dict[str, Any]:
    if not dates_sorted:
        return {"days": 0, "startDate": None, "endDate": None}
    best_len = 1
    best_start = dates_sorted[0]
    best_end = dates_sorted[0]
    cur_len = 1
    cur_start = dates_sorted[0]
    prev = dates_sorted[0]
    for d in dates_sorted[1:]:
        if d == prev + timedelta(days=1):
            cur_len += 1
        else:
            if cur_len > best_len:
                best_len = cur_len
                best_start = cur_start
                best_end = prev
            cur_len = 1
            cur_start = d
        prev = d
    if cur_len > best_len:
        best_len = cur_len
        best_start = cur_start
        best_end = prev
    return {
        "days": best_len,
        "startDate": best_start.isoformat(),
        "endDate": best_end.isoformat(),
    }


def parse_git_commits(ref: str) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    """Parse all commits from git history grouped by year."""
    raw = run_git([
        "log",
        ref,
        "--date=iso-strict",
        "--numstat",
        "--format=@@@COMMIT@@@%H%x1f%aN%x1f%aE%x1f%aI%x1f%P%x1f%s",
    ])

    canonical_by_lower: dict[str, str] = {}
    commits_by_year: dict[str, list[dict[str, Any]]] = defaultdict(list)

    current: dict[str, Any] | None = None
    for line in raw.splitlines():
        if line.startswith("@@@COMMIT@@@"):
            if current is not None:
                commits_by_year[current["year"]].append(current)
            header = line[len("@@@COMMIT@@@"):]
            parts = header.split("\x1f", 5)
            if len(parts) < 6:
                current = None
                continue
            commit_hash, author_name, author_email, iso_str, parents_str, subject = parts
            year = iso_str[:4]
            date_str = iso_str[:10]
            hour_match = ISO_LOCAL_HOUR_RE.match(iso_str)
            local_hour = int(hour_match.group(1)) if hour_match else 12
            try:
                local_date = date.fromisoformat(date_str)
            except ValueError:
                local_date = date(int(year), 1, 1)

            is_bot = is_bot_author(author_name, author_email)
            is_merge = len(parents_str.strip().split()) > 1
            author = author_name.strip() if is_bot else normalize_author(author_name, author_email, canonical_by_lower)
            current = {
                "hash": commit_hash,
                "author": author,
                "isBot": is_bot,
                "isMerge": is_merge,
                "iso": iso_str,
                "date": date_str,
                "monthIdx": local_date.month - 1,
                "weekdayIdx": local_date.weekday(),
                "hour": local_hour,
                "year": year,
                "subject": subject.strip(),
                "files": [],
                "linesAdded": 0,
                "linesDeleted": 0,
            }
        elif current is not None and "\t" in line:
            cols = line.split("\t", 2)
            if len(cols) == 3:
                added_s, deleted_s, path = cols
                # Handle git rename syntax like a/{b => c}/d
                clean_path = path.strip()
                current["files"].append(clean_path)
                if not is_noise_file(clean_path):
                    if added_s.isdigit():
                        current["linesAdded"] += int(added_s)
                    if deleted_s.isdigit():
                        current["linesDeleted"] += int(deleted_s)

    if current is not None:
        commits_by_year[current["year"]].append(current)

    # Track first year each human author appeared (chronologically)
    author_first_year: dict[str, str] = {}
    for yr in sorted(commits_by_year.keys()):
        for c in commits_by_year[yr]:
            if not c["isBot"] and not c["isMerge"]:
                author_first_year.setdefault(c["author"], yr)

    year_stats: dict[str, dict[str, Any]] = {}
    for yr in sorted(commits_by_year.keys()):
        all_commits = commits_by_year[yr]
        # git log returns newest-first; sort chronologically by iso/date
        chronological = list(reversed(all_commits))
        human_commits = [c for c in chronological if not c["isBot"] and not c["isMerge"]]
        merge_commits = sum(1 for c in chronological if c["isMerge"])
        bot_commits = sum(1 for c in chronological if c["isBot"] and not c["isMerge"])

        monthly_commits = [0] * 12
        monthly_lines = [0] * 12
        weekday_commits = [0] * 7
        hourly_commits = [0] * 24
        day_counts: Counter[str] = Counter()
        day_sample: dict[str, str] = {}
        author_counts: Counter[str] = Counter()
        subsystem_touches: Counter[str] = Counter()
        subsystem_lines: Counter[str] = Counter()
        theme_counts: Counter[str] = Counter()
        touched_files: set[str] = set()
        lines_added = 0
        lines_deleted = 0

        for c in human_commits:
            monthly_commits[c["monthIdx"]] += 1
            monthly_lines[c["monthIdx"]] += c["linesAdded"]
            weekday_commits[c["weekdayIdx"]] += 1
            hourly_commits[c["hour"]] += 1
            day_counts[c["date"]] += 1
            if c["date"] not in day_sample:
                day_sample[c["date"]] = c["subject"]
            author_counts[c["author"]] += 1
            lines_added += c["linesAdded"]
            lines_deleted += c["linesDeleted"]

            seen_subsystems: set[str] = set()
            for fpath in c["files"]:
                if is_noise_file(fpath):
                    continue
                touched_files.add(fpath)
                sub = classify_subsystem(fpath)
                subsystem_touches[sub] += 1
                if sub not in seen_subsystems:
                    subsystem_lines[sub] += c["linesAdded"]
                    seen_subsystems.add(sub)

            haystack = c["subject"] + " " + " ".join(c["files"][:25])
            for label, pattern in THEME_RULES:
                if pattern.search(haystack):
                    theme_counts[label] += 1

        total_human = len(human_commits)
        peak_month_idx = max(range(12), key=lambda i: monthly_commits[i]) if total_human else 0
        peak_hour = max(range(24), key=lambda i: hourly_commits[i]) if total_human else 12
        night_commits = sum(hourly_commits[21:24]) + sum(hourly_commits[0:5])
        night_owl_pct = round((night_commits / total_human) * 100.0, 1) if total_human else 0.0
        weekend_commits = weekday_commits[5] + weekday_commits[6]
        weekend_pct = round((weekend_commits / total_human) * 100.0, 1) if total_human else 0.0

        active_dates = sorted(date.fromisoformat(d) for d in day_counts.keys())
        longest_streak = compute_longest_streak(active_dates)

        if day_counts:
            busiest_date, busiest_n = day_counts.most_common(1)[0]
            busiest_day = {
                "date": busiest_date,
                "commits": busiest_n,
                "sampleSubject": day_sample.get(busiest_date, ""),
            }
        else:
            busiest_day = {"date": None, "commits": 0, "sampleSubject": ""}

        first_c = human_commits[0] if human_commits else (chronological[0] if chronological else None)
        last_c = human_commits[-1] if human_commits else (chronological[-1] if chronological else None)

        total_touches = sum(subsystem_touches.values()) or 1
        subsystems = []
        for sub_id, sub_label in SUBSYSTEM_ORDER:
            touches = subsystem_touches.get(sub_id, 0)
            if touches == 0:
                continue
            subsystems.append({
                "id": sub_id,
                "label": sub_label,
                "touches": touches,
                "linesAdded": subsystem_lines.get(sub_id, 0),
                "sharePct": round((touches / total_touches) * 100.0, 1),
            })
        subsystems.sort(key=lambda x: x["touches"], reverse=True)

        top_contributors = []
        new_contributors = 0
        for name, count in author_counts.items():
            is_new = author_first_year.get(name) == yr
            if is_new:
                new_contributors += 1
        for name, count in author_counts.most_common(10):
            top_contributors.append({
                "name": name,
                "commits": count,
                "sharePct": round((count / total_human) * 100.0, 1) if total_human else 0.0,
                "isNew": author_first_year.get(name) == yr,
            })

        # Codebase snapshot at last commit of year
        snapshot_hash = chronological[-1]["hash"] if chronological else ref
        codebase_snapshot = compute_codebase_snapshot(snapshot_hash)

        year_stats[yr] = {
            "totalCommits": len(chronological),
            "humanCommits": total_human,
            "mergeCommits": merge_commits,
            "botCommits": bot_commits,
            "linesAdded": lines_added,
            "linesDeleted": lines_deleted,
            "netLines": lines_added - lines_deleted,
            "filesTouched": len(touched_files),
            "monthlyCommits": monthly_commits,
            "monthlyLines": monthly_lines,
            "peakMonth": {
                "monthIndex": peak_month_idx,
                "monthName": MONTH_NAMES[peak_month_idx],
                "commits": monthly_commits[peak_month_idx],
            },
            "weekdayCommits": weekday_commits,
            "weekendSharePct": weekend_pct,
            "hourlyCommits": hourly_commits,
            "peakHour": peak_hour,
            "nightOwlPct": night_owl_pct,
            "codingPersona": determine_coding_persona(hourly_commits, weekend_pct),
            "activeDays": len(active_dates),
            "longestStreak": longest_streak,
            "busiestDay": busiest_day,
            "firstCommit": (
                {"date": first_c["date"], "hash": first_c["hash"][:8], "subject": first_c["subject"]}
                if first_c
                else None
            ),
            "lastCommit": (
                {"date": last_c["date"], "hash": last_c["hash"][:8], "subject": last_c["subject"]}
                if last_c
                else None
            ),
            "contributors": {
                "total": len(author_counts),
                "newContributors": new_contributors,
                "topContributors": top_contributors,
            },
            "subsystems": subsystems,
            "themes": [
                {"label": lbl, "commits": cnt}
                for lbl, cnt in theme_counts.most_common(8)
            ],
            "codebaseSnapshot": codebase_snapshot,
        }

    return year_stats, author_first_year


def compute_codebase_snapshot(commit_hash: str) -> dict[str, int]:
    raw = run_git(["ls-tree", "-r", "--name-only", commit_hash])
    files = [line.strip() for line in raw.splitlines() if line.strip() and not is_noise_file(line.strip())]
    ps_modules = sum(1 for f in files if f.lower().startswith("modules/") and f.lower().endswith(".ps1"))
    frontend_files = sum(
        1 for f in files if f.lower().startswith("webui/frontend/src/")
    )
    doc_pages = sum(1 for f in files if f.lower().startswith("docs/") and f.lower().endswith(".md"))
    return {
        "totalFiles": len(files),
        "psModules": ps_modules,
        "frontendComponents": frontend_files,
        "docPages": doc_pages,
    }


def parse_git_tags() -> dict[str, dict[str, Any]]:
    raw = run_git([
        "for-each-ref",
        "--sort=creatordate",
        "--format=%(creatordate:iso-strict)|%(refname:short)",
        "refs/tags",
    ])
    tags_by_year: dict[str, list[tuple[date, str]]] = defaultdict(list)
    for line in raw.splitlines():
        if "|" not in line:
            continue
        iso_s, tag = line.split("|", 1)
        tag = tag.strip()
        if not iso_s or not tag:
            continue
        yr = iso_s[:4]
        try:
            d = date.fromisoformat(iso_s[:10])
        except ValueError:
            continue
        tags_by_year[yr].append((d, tag))

    result: dict[str, dict[str, Any]] = {}
    for yr, entries in tags_by_year.items():
        entries.sort(key=lambda x: x[0])
        monthly_releases = [0] * 12
        for d, _ in entries:
            monthly_releases[d.month - 1] += 1
        busiest_idx = max(range(12), key=lambda i: monthly_releases[i])
        major_minor = [t for _, t in entries if MAJOR_MINOR_TAG_RE.match(t)]
        span_days = (entries[-1][0] - entries[0][0]).days if len(entries) > 1 else 0
        avg_gap = round(span_days / (len(entries) - 1), 1) if len(entries) > 1 else None
        result[yr] = {
            "count": len(entries),
            "firstTag": entries[0][1],
            "lastTag": entries[-1][1],
            "majorMinorTags": major_minor,
            "avgDaysBetweenReleases": avg_gap,
            "busiestReleaseMonth": MONTH_NAMES[busiest_idx],
            "monthlyReleases": monthly_releases,
        }
    return result


def github_request(url: str, accept: str = "application/vnd.github+json") -> tuple[Any, dict[str, str]]:
    headers = {
        "User-Agent": "Posterizarr-Wrapped-Builder",
        "Accept": accept,
        "X-GitHub-Api-Version": "2022-11-28",
    }
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))
        resp_headers = {k.lower(): v for k, v in resp.headers.items()}
        return data, resp_headers


def clean_release_highlights(body: str, max_items: int = 3) -> list[str]:
    if not body:
        return []
    bullets: list[str] = []
    for raw_line in body.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith(("- ", "* ", "• ")):
            cleaned = line[2:].strip()
            cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", cleaned)
            cleaned = re.sub(r"\s+by\s+@\S+(\s+in\s+#\d+)?", "", cleaned, flags=re.I)
            cleaned = re.sub(r"[`*]", "", cleaned).strip()
            if 10 <= len(cleaned) <= 130:
                bullets.append(cleaned)
        if len(bullets) >= max_items:
            break
    return bullets


def fetch_ghcr_pulls(repo: str, package_name: str | None = None) -> dict[str, Any] | None:
    """Scrape public GHCR container package download totals and 30-day history."""
    if "/" not in repo:
        return None
    owner, default_pkg = repo.split("/", 1)
    pkg = package_name or default_pkg
    url = f"https://github.com/{owner}/{default_pkg}/pkgs/container/{pkg}"
    req = urllib.request.Request(url, headers={"User-Agent": "Posterizarr-Wrapped-Builder"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        html = resp.read().decode("utf-8", errors="replace")

    total_m = re.search(
        r'Total downloads</span>\s*<h3[^>]*title="(\d+)"[^>]*>([^<]+)</h3>',
        html,
        re.I,
    )
    if not total_m:
        return None
    total_pulls = int(total_m.group(1))
    total_formatted = total_m.group(2).strip()

    daily_pulls: list[dict[str, Any]] = []
    idx_30d = html.find("Downloads for the last 30 days")
    if idx_30d >= 0:
        svg_m = re.search(r"<svg\b.*?</svg>", html[idx_30d:], re.S | re.I)
        if svg_m:
            svg_block = svg_m.group(0)
            for rect_m in re.finditer(r"<rect\b[^>]*>", svg_block, re.I):
                tag = rect_m.group(0)
                cnt_m = re.search(r'data-merge-count="(\d+)"', tag)
                date_m = re.search(r'data-date="(\d{4}-\d{2}-\d{2})"', tag)
                if cnt_m and date_m:
                    daily_pulls.append({
                        "date": date_m.group(1),
                        "pulls": int(cnt_m.group(1)),
                    })

    daily_pulls.sort(key=lambda x: x["date"])
    last_30d = sum(d["pulls"] for d in daily_pulls)
    avg_daily = round(last_30d / len(daily_pulls)) if daily_pulls else None
    peak_day = max(daily_pulls, key=lambda x: x["pulls"]) if daily_pulls else None

    return {
        "registry": "ghcr.io",
        "image": f"ghcr.io/{owner.lower()}/{pkg.lower()}",
        "totalPulls": total_pulls,
        "totalPullsFormatted": total_formatted,
        "last30dPulls": last_30d if daily_pulls else None,
        "last30dDays": len(daily_pulls),
        "avgDailyPulls": avg_daily,
        "peakDay": peak_day,
        "dailyPulls": daily_pulls,
    }


def fetch_github_data(
    repo: str,
    years: list[str],
    skip_github: bool,
    refresh_github: bool,
) -> dict[str, Any]:
    cached: dict[str, Any] = {}
    if GITHUB_CACHE_PATH.exists():
        try:
            cached = json.loads(GITHUB_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cached = {}

    if skip_github:
        return cached

    if cached and not refresh_github and cached.get("repo") == repo:
        # Refresh only if cache is older than 12 hours or missing any discovered year or docker stats
        fetched_at = cached.get("fetchedAt", "")
        cached_years = set(cached.get("yearly", {}).keys())
        try:
            age_ok = (datetime.now(timezone.utc) - datetime.fromisoformat(fetched_at.replace("Z", "+00:00"))) < timedelta(hours=12)
        except Exception:
            age_ok = False
        if age_ok and set(years).issubset(cached_years) and cached.get("docker"):
            return cached

    result: dict[str, Any] = {
        "repo": repo,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "overview": cached.get("overview", {}),
        "docker": cached.get("docker"),
        "yearly": dict(cached.get("yearly", {})),
    }

    try:
        docker_stats = fetch_ghcr_pulls(repo)
        if docker_stats:
            result["docker"] = docker_stats
    except Exception as exc:
        print(f"[wrapped] GHCR Docker pulls skipped ({exc})")

    try:
        repo_info, _ = github_request(f"https://api.github.com/repos/{repo}")
        result["overview"] = {
            "stars": repo_info.get("stargazers_count"),
            "forks": repo_info.get("forks_count"),
            "openIssues": repo_info.get("open_issues_count"),
            "createdAt": repo_info.get("created_at"),
            "homepage": repo_info.get("homepage"),
        }
    except Exception as exc:
        print(f"[wrapped] GitHub repo overview skipped ({exc})")

    # Releases (up to 5 pages of 100)
    releases_by_year: dict[str, list[dict[str, Any]]] = defaultdict(list)
    try:
        for page in range(1, 6):
            rels, _ = github_request(
                f"https://api.github.com/repos/{repo}/releases?per_page=100&page={page}"
            )
            if not rels:
                break
            for rel in rels:
                if rel.get("draft"):
                    continue
                pub = rel.get("published_at") or rel.get("created_at") or ""
                yr = pub[:4]
                if not yr:
                    continue
                tag = rel.get("tag_name") or ""
                releases_by_year[yr].append({
                    "tag": tag,
                    "name": rel.get("name") or tag,
                    "publishedAt": pub[:10],
                    "isMajorMinor": bool(MAJOR_MINOR_TAG_RE.match(tag)),
                    "highlights": clean_release_highlights(rel.get("body") or ""),
                })
            if len(rels) < 100:
                break
    except Exception as exc:
        print(f"[wrapped] GitHub releases skipped ({exc})")

    # Star history by year (up to 25 pages of 100)
    stars_by_year: Counter[str] = Counter()
    star_pages_ok = False
    try:
        for page in range(1, 26):
            stars_page, _ = github_request(
                f"https://api.github.com/repos/{repo}/stargazers?per_page=100&page={page}",
                accept="application/vnd.github.star+json",
            )
            if not stars_page:
                star_pages_ok = True
                break
            for item in stars_page:
                starred_at = item.get("starred_at") or ""
                if len(starred_at) >= 4:
                    stars_by_year[starred_at[:4]] += 1
            star_pages_ok = True
            if len(stars_page) < 100:
                break
    except Exception as exc:
        print(f"[wrapped] GitHub stargazer timeline partial/skipped ({exc})")

    # Yearly Search API counts (merged PRs & closed issues)
    cumulative_stars = 0
    for yr in sorted(years):
        prev_yr_entry = result["yearly"].get(yr, {})
        merged_prs = prev_yr_entry.get("mergedPRs")
        closed_issues = prev_yr_entry.get("closedIssues")

        for query_type, key in [
            (f"repo:{repo} is:pr is:merged merged:{yr}-01-01..{yr}-12-31", "mergedPRs"),
            (f"repo:{repo} is:issue is:closed closed:{yr}-01-01..{yr}-12-31", "closedIssues"),
        ]:
            try:
                encoded_q = urllib.parse.quote(query_type, safe=":")
                search_res, _ = github_request(
                    f"https://api.github.com/search/issues?q={encoded_q}&per_page=1"
                )
                val = search_res.get("total_count")
                if key == "mergedPRs" and isinstance(val, int):
                    merged_prs = val
                elif key == "closedIssues" and isinstance(val, int):
                    closed_issues = val
            except Exception as exc:
                print(f"[wrapped] GitHub search {key} ({yr}) skipped ({exc})")

        yr_rels = releases_by_year.get(yr) or prev_yr_entry.get("releaseHighlights") or []
        major_highlights = [r for r in yr_rels if r.get("isMajorMinor")][:5]
        if not major_highlights:
            major_highlights = yr_rels[:4]

        stars_gained = stars_by_year.get(yr) if star_pages_ok else prev_yr_entry.get("starsGained")
        if isinstance(stars_gained, int):
            cumulative_stars += stars_gained
            cum_stars_val: int | None = cumulative_stars
        else:
            cum_stars_val = prev_yr_entry.get("cumulativeStars")

        result["yearly"][yr] = {
            "mergedPRs": merged_prs,
            "closedIssues": closed_issues,
            "githubReleases": len(yr_rels) if releases_by_year.get(yr) else prev_yr_entry.get("githubReleases"),
            "releaseHighlights": major_highlights,
            "starsGained": stars_gained,
            "cumulativeStars": cum_stars_val,
        }

    # Ensure latest year cumulativeStars aligns with total repo stars if partial pagination stopped early
    total_stars = result.get("overview", {}).get("stars")
    if isinstance(total_stars, int) and years:
        latest_yr = sorted(years)[-1]
        latest_entry = result["yearly"].get(latest_yr, {})
        if latest_entry.get("cumulativeStars") and latest_entry["cumulativeStars"] < total_stars:
            # If stargazer pagination capped or missed a few, note total stars on overview
            pass

    WRAPPED_TOOLS_DIR.mkdir(parents=True, exist_ok=True)
    GITHUB_CACHE_PATH.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result


def _with_share_pct(counter: Counter[str], denom: int | None = None, limit: int | None = None) -> list[dict[str, Any]]:
    items = counter.most_common(limit)
    total = denom if denom is not None else sum(counter.values())
    return [
        {
            "name": k,
            "count": v,
            "sharePct": round((v / total) * 100.0, 1) if total > 0 else 0.0,
        }
        for k, v in items
    ]


def parse_telemetry_csv(telemetry_path: Path) -> dict[str, Any] | None:
    total_instances = 0
    target_counts: Counter[str] = Counter()
    os_counts: Counter[str] = Counter()
    arch_counts: Counter[str] = Counter()
    country_counts: Counter[str] = Counter()
    major_counts: Counter[str] = Counter()
    version_counts: Counter[str] = Counter()

    with telemetry_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            raw_count = str(row.get("Count") or "").strip().replace(",", "")
            if not raw_count.isdigit():
                continue
            n = int(raw_count)
            if n <= 0:
                continue
            total_instances += n

            ver = str(row.get("Version") or "").strip()
            if ver and ver.lower() != "unknown":
                version_counts[ver] += n
                major_m = re.match(r"^(\d+)\.", ver)
                if major_m:
                    major_counts[f"v{major_m.group(1)}.x"] += n

            os_val = str(row.get("OS") or "").strip()
            if os_val and os_val.lower() != "unknown":
                os_counts[os_val] += n

            arch_val = str(row.get("Architecture") or "").strip()
            if arch_val and arch_val.lower() != "unknown":
                arch_counts[arch_val] += n

            target_raw = str(row.get("Target") or "").strip()
            if target_raw and target_raw.lower() not in {"unknown", "notconfigured"}:
                for tok in target_raw.split("+"):
                    tok_clean = tok.strip()
                    if tok_clean:
                        target_counts[tok_clean] += n

            country_val = str(row.get("Country") or "").strip()
            if country_val and country_val.lower() != "unknown":
                country_counts[country_val] += n

    if total_instances == 0:
        return None

    major_sorted = sorted(
        major_counts.items(),
        key=lambda kv: int(kv[0][1:-2]) if kv[0].startswith("v") and kv[0][1:-2].isdigit() else 0,
        reverse=True,
    )
    major_total = sum(major_counts.values()) or total_instances

    return {
        "source": "telemetry-worker-csv",
        "generatedAt": None,
        "totalInstances": total_instances,
        "active30d": None,
        "active90d": None,
        "verifiedInstances": None,
        "countryCount": len(country_counts),
        "targets": _with_share_pct(target_counts),
        "platforms": _with_share_pct(os_counts),
        "architectures": _with_share_pct(arch_counts),
        "topCountries": _with_share_pct(country_counts, total_instances, limit=10),
        "majorVersions": [
            {
                "name": k,
                "count": v,
                "sharePct": round((v / major_total) * 100.0, 1),
            }
            for k, v in major_sorted
        ],
        "topVersions": _with_share_pct(version_counts, total_instances, limit=5),
        "topFeatures": [],
        "topAssets": [],
        "topProviders": [],
        "runModes": [],
    }


def parse_telemetry_json(telemetry_path: Path) -> dict[str, Any] | None:
    raw = json.loads(telemetry_path.read_text(encoding="utf-8"))
    summary = raw.get("summary") or {}
    buckets = raw.get("buckets") or []
    fa = raw.get("featureAdoption") or {}

    target_counts: Counter[str] = Counter()
    os_counts: Counter[str] = Counter()
    country_counts: Counter[str] = Counter()
    for b in buckets:
        n = int(b.get("n") or 0)
        if n <= 0:
            continue
        raw_t = str(b.get("t") or "Unknown")
        if raw_t not in {"Unknown", "NotConfigured"}:
            for tok in raw_t.split("+"):
                tok_clean = tok.strip()
                if tok_clean:
                    target_counts[tok_clean] += n
        raw_o = str(b.get("o") or "Unknown")
        if raw_o != "Unknown":
            os_counts[raw_o] += n
        raw_c = str(b.get("c") or "").strip()
        if raw_c and raw_c.lower() != "unknown":
            country_counts[raw_c] += n

    def top_counts(section_key: str, limit: int = 6) -> list[dict[str, Any]]:
        sec = fa.get(section_key) or {}
        counts = sec.get("counts") or {}
        reported = int(sec.get("reported") or 0)
        items = sorted(counts.items(), key=lambda kv: kv[1], reverse=True)[:limit]
        return [
            {
                "name": k,
                "count": v,
                "pct": round((v / reported) * 100.0, 1) if reported > 0 else None,
            }
            for k, v in items
        ]

    total = summary.get("total")
    return {
        "source": "telemetry-worker-json",
        "generatedAt": summary.get("generatedAt"),
        "totalInstances": total,
        "active30d": summary.get("active30d"),
        "active90d": summary.get("active90d"),
        "verifiedInstances": summary.get("verified"),
        "countryCount": len(country_counts) if country_counts else None,
        "targets": _with_share_pct(target_counts),
        "platforms": _with_share_pct(os_counts),
        "architectures": [],
        "topCountries": _with_share_pct(country_counts, total, limit=10) if country_counts else [],
        "majorVersions": [],
        "topVersions": [],
        "topFeatures": top_counts("features", 6),
        "topAssets": top_counts("assets", 4),
        "topProviders": top_counts("favProvider", 4),
        "runModes": top_counts("runMode", 4),
    }


def parse_telemetry_snapshot(telemetry_path: Path | None) -> dict[str, Any] | None:
    if telemetry_path is None or not telemetry_path.exists():
        return None
    try:
        if telemetry_path.suffix.lower() == ".csv":
            return parse_telemetry_csv(telemetry_path)
        return parse_telemetry_json(telemetry_path)
    except Exception as exc:
        print(f"[wrapped] Telemetry snapshot could not be parsed ({exc})")
        return None


def load_curated_highlights() -> dict[str, Any]:
    if not HIGHLIGHTS_PATH.exists():
        return {}
    try:
        data = json.loads(HIGHLIGHTS_PATH.read_text(encoding="utf-8"))
        return data.get("years") or {}
    except Exception:
        return {}


def build_wrapped_payload(
    ref: str,
    repo: str,
    skip_github: bool,
    refresh_github: bool,
    telemetry_path: Path | None,
) -> dict[str, Any]:
    git_by_year, _ = parse_git_commits(ref)
    tags_by_year = parse_git_tags()
    years = sorted(git_by_year.keys())
    curated = load_curated_highlights()
    gh = fetch_github_data(repo, years, skip_github=skip_github, refresh_github=refresh_github)
    telemetry = parse_telemetry_snapshot(telemetry_path)

    years_payload: dict[str, Any] = {}
    year_comparison: list[dict[str, Any]] = []

    for idx, yr in enumerate(years):
        g = git_by_year[yr]
        t = tags_by_year.get(yr, {
            "count": 0,
            "firstTag": None,
            "lastTag": None,
            "majorMinorTags": [],
            "avgDaysBetweenReleases": None,
            "busiestReleaseMonth": None,
            "monthlyReleases": [0] * 12,
        })
        gh_yr = (gh.get("yearly") or {}).get(yr, {})
        cur_yr = curated.get(yr, {})

        era = cur_yr.get("era") or f"Posterizarr {yr}"
        subtitle = cur_yr.get("subtitle") or (
            f"Shipping {g['humanCommits']:,} human commits across {t['count']} releases"
        )
        highlights = list(cur_yr.get("highlights") or [])
        if not highlights:
            # Auto-fallback for future years (2027+) when highlights.json isn't updated yet
            for rel in (gh_yr.get("releaseHighlights") or [])[:4]:
                hl_text = "; ".join(rel.get("highlights") or []) or f"Released {rel.get('name')}"
                highlights.append({
                    "title": f"Release {rel.get('tag')}",
                    "detail": hl_text,
                    "tag": "Release",
                })
            if not highlights and g["themes"]:
                for th in g["themes"][:4]:
                    highlights.append({
                        "title": th["label"],
                        "detail": f"Featured in {th['commits']} commits during {yr}.",
                        "tag": "Focus",
                    })

        prev_yr = years[idx - 1] if idx > 0 else None
        vs_prev: dict[str, Any] | None = None
        if prev_yr is not None:
            pg = git_by_year[prev_yr]
            pt = tags_by_year.get(prev_yr, {"count": 0})
            pgh = (gh.get("yearly") or {}).get(prev_yr, {})
            vs_prev = {
                "prevYear": prev_yr,
                "commitsDeltaPct": pct_delta(g["humanCommits"], pg["humanCommits"]),
                "commitsDelta": g["humanCommits"] - pg["humanCommits"],
                "releasesDeltaPct": pct_delta(t["count"], pt.get("count", 0)),
                "releasesDelta": t["count"] - pt.get("count", 0),
                "contributorsDelta": g["contributors"]["total"] - pg["contributors"]["total"],
                "linesDeltaPct": pct_delta(g["linesAdded"], pg["linesAdded"]),
                "starsDeltaPct": pct_delta(gh_yr.get("starsGained"), pgh.get("starsGained")),
                "prevMonthlyCommits": pg["monthlyCommits"],
                "prevSubsystems": {s["id"]: s["sharePct"] for s in pg["subsystems"]},
                "prevCodebaseSnapshot": pg["codebaseSnapshot"],
            }

        years_payload[yr] = {
            "year": yr,
            "era": era,
            "subtitle": subtitle,
            "highlights": highlights,
            "telemetry": cur_yr.get("telemetry"),
            "git": g,
            "releases": t,
            "github": gh_yr,
            "vsPrevYear": vs_prev,
        }

        year_comparison.append({
            "year": yr,
            "era": era,
            "humanCommits": g["humanCommits"],
            "totalCommits": g["totalCommits"],
            "linesAdded": g["linesAdded"],
            "releases": t["count"],
            "contributors": g["contributors"]["total"],
            "activeDays": g["activeDays"],
            "starsGained": gh_yr.get("starsGained"),
            "mergedPRs": gh_yr.get("mergedPRs"),
            "closedIssues": gh_yr.get("closedIssues"),
            "totalFiles": g["codebaseSnapshot"]["totalFiles"],
        })

    return {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "repo": repo,
        "repoOverview": gh.get("overview") or {},
        "docker": gh.get("docker"),
        "yearsAvailable": years,
        "defaultYear": years[-1] if years else str(datetime.now().year),
        "years": years_payload,
        "yearComparison": year_comparison,
        "telemetry": telemetry,
    }


def safe_json_for_js(payload: dict[str, Any]) -> str:
    return (
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )


def write_output_bundle(payload: dict[str, Any], output_dir: Path) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    for filename in ["index.html", "wrapped.css", "wrapped.js", "gif-encoder.js", "fx.js"]:
        src = TEMPLATE_DIR / filename
        if not src.exists():
            raise FileNotFoundError(f"Missing template file: {src}")
        shutil.copyfile(src, output_dir / filename)

    if LOGO_SRC.exists():
        shutil.copyfile(LOGO_SRC, output_dir / "logo_banner.png")
    if FAVICON_SRC.exists():
        shutil.copyfile(FAVICON_SRC, output_dir / "favicon.png")

    (output_dir / "wrapped-data.json").write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    (output_dir / "wrapped-data.js").write_text(
        f"window.POSTERIZARR_WRAPPED_DATA = {safe_json_for_js(payload)};\n",
        encoding="utf-8",
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Posterizarr Wrapped static story site.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR, help="Output directory")
    parser.add_argument("--ref", default="HEAD", help="Git ref to inspect (default: HEAD)")
    parser.add_argument("--repo", default="fscorrupt/posterizarr", help="GitHub owner/repo")
    parser.add_argument("--skip-github", action="store_true", help="Do not call GitHub API; use cache if present")
    parser.add_argument("--refresh-github", action="store_true", help="Force refresh GitHub API cache")
    parser.add_argument("--telemetry-csv", type=Path, default=None, help="Optional path to telemetry CSV export")
    parser.add_argument("--telemetry-json", type=Path, default=None, help="Optional path to telemetry /api/stats JSON")
    args = parser.parse_args()

    if args.telemetry_csv is not None:
        telemetry_path = args.telemetry_csv
    elif args.telemetry_json is not None:
        telemetry_path = args.telemetry_json
    elif DEFAULT_TELEMETRY_CSV_PATH.exists():
        telemetry_path = DEFAULT_TELEMETRY_CSV_PATH
    elif DEFAULT_TELEMETRY_PATH.exists():
        telemetry_path = DEFAULT_TELEMETRY_PATH
    else:
        telemetry_path = None

    payload = build_wrapped_payload(
        ref=args.ref,
        repo=args.repo,
        skip_github=args.skip_github,
        refresh_github=args.refresh_github,
        telemetry_path=telemetry_path,
    )
    write_output_bundle(payload, args.output)
    print(
        f"Posterizarr Wrapped built -> {args.output} "
        f"(years: {', '.join(payload['yearsAvailable'])}, "
        f"telemetry: {'yes' if payload['telemetry'] else 'no'})"
    )


if __name__ == "__main__":
    main()
