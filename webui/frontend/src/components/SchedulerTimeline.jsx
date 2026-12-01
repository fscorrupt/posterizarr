import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Pencil,
  ExternalLink,
  Eye,
  EyeOff,
  Calendar,
  X,
  Clock,
} from "lucide-react";
import {
  getDatePartsInTimezone,
  makeDateKey,
  createDateFromYMD,
  shiftCalendarYMD,
  getScheduleOccurrencesForDay,
  detectScheduleOverlaps,
  buildWeekMatrix,
  buildMonthMatrix,
  formatDurationShort,
  formatIntervalShort,
} from "../utils/schedulerTimeline";

const MODE_ACCENTS = {
  normal: { border: "border-l-theme-primary", fill: "bg-theme-primary", dot: "bg-theme-primary" },
  syncjelly: { border: "border-l-blue-400", fill: "bg-blue-400", dot: "bg-blue-400" },
  syncemby: { border: "border-l-green-400", fill: "bg-green-400", dot: "bg-green-400" },
  syncsilo: { border: "border-l-emerald-400", fill: "bg-emerald-400", dot: "bg-emerald-400" },
  backup: { border: "border-l-amber-400", fill: "bg-amber-400", dot: "bg-amber-400" },
  logoupdater: { border: "border-l-purple-400", fill: "bg-purple-400", dot: "bg-purple-400" },
  plexsync: { border: "border-l-amber-500", fill: "bg-amber-500", dot: "bg-amber-500" },
  pleximagecleanup: { border: "border-l-rose-400", fill: "bg-rose-400", dot: "bg-rose-400" },
  kometadefaults: { border: "border-l-cyan-400", fill: "bg-cyan-400", dot: "bg-cyan-400" },
  dynamicoverlays: { border: "border-l-emerald-400", fill: "bg-emerald-400", dot: "bg-emerald-400" },
  animetafill: { border: "border-l-pink-400", fill: "bg-pink-400", dot: "bg-pink-400" },
};

const DAY_PERIODS = [
  { id: "night", startHour: 0, endHour: 6, range: "00–06" },
  { id: "morning", startHour: 6, endHour: 12, range: "06–12" },
  { id: "afternoon", startHour: 12, endHour: 18, range: "12–18" },
  { id: "evening", startHour: 18, endHour: 24, range: "18–24" },
];

const SchedulerTimeline = ({
  schedules = [],
  backgroundMonitors = [],
  modeMetrics = {},
  modeConfigs = {},
  timezone = "Europe/Berlin",
  schedulerEnabled = false,
  onEditSchedule,
}) => {
  const { t, i18n } = useTranslation();
  const [viewMode, setViewMode] = useState("24h");
  const [showMonitors, setShowMonitors] = useState(true);
  const [anchorParts, setAnchorParts] = useState(() => getDatePartsInTimezone(new Date(), timezone));
  const [selectedHour, setSelectedHour] = useState(null);
  const [selectedMonthDateKey, setSelectedMonthDateKey] = useState(null);

  const todayParts = useMemo(() => getDatePartsInTimezone(new Date(), timezone), [timezone]);
  const todayKey = makeDateKey(todayParts);
  const anchorKey = makeDateKey(anchorParts);
  const isViewingToday = anchorKey === todayKey;
  const locale = i18n.language || undefined;

  const getModeLabel = (mode) =>
    modeConfigs[mode]?.label || t(`schedulerSettings.modes.${mode}`, mode);

  const getRunLabel = (occ) => occ.schedule?.description || getModeLabel(occ.mode);

  const getMonitorShortName = (id) =>
    t(
      `schedulerSettings.backgroundMonitors.items.${id}.shortName`,
      t(`schedulerSettings.backgroundMonitors.items.${id}.name`, id)
    );

  // 24h view data + hourly load buckets + 4 period groups
  const dayData = useMemo(() => {
    const occs = getScheduleOccurrencesForDay(schedules, anchorParts, timezone, modeMetrics);
    const { overlaps, overlappingIds } = detectScheduleOverlaps(occs);
    const totalSeconds = occs.reduce((sum, o) => sum + (o.effectiveDurationSeconds || 0), 0);

    const hours = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      runs: [],
      totalSec: 0,
      hasOverlap: false,
    }));

    occs.forEach((occ) => {
      const h = Math.min(23, Math.max(0, Math.floor(occ.startMin / 60)));
      hours[h].runs.push(occ);
      hours[h].totalSec += occ.effectiveDurationSeconds || 0;
      if (overlappingIds.has(occ.id)) {
        hours[h].hasOverlap = true;
      }
    });

    const maxHourSec = Math.max(1, ...hours.map((b) => b.totalSec));

    const periods = DAY_PERIODS.map((p) => {
      const runs = occs.filter((occ) => {
        const h = Math.min(23, Math.max(0, Math.floor(occ.startMin / 60)));
        return h >= p.startHour && h < p.endHour;
      });
      const periodSec = runs.reduce((sum, r) => sum + (r.effectiveDurationSeconds || 0), 0);
      const hasOverlap = runs.some((r) => overlappingIds.has(r.id));
      return { ...p, runs, totalSeconds: periodSec, hasOverlap };
    });

    return {
      items: occs,
      hours,
      maxHourSec,
      periods,
      overlaps,
      overlappingIds,
      totalSeconds,
    };
  }, [schedules, anchorParts, timezone, modeMetrics]);

  const filteredHourItems = useMemo(() => {
    if (selectedHour === null) return [];
    return dayData.items.filter(
      (occ) => Math.min(23, Math.max(0, Math.floor(occ.startMin / 60))) === selectedHour
    );
  }, [dayData.items, selectedHour]);

  const activeMonitors = useMemo(
    () => backgroundMonitors.filter((m) => m.enabled || m.running),
    [backgroundMonitors]
  );

  // Week matrix data
  const weekDays = useMemo(
    () => buildWeekMatrix(schedules, anchorParts, timezone, modeMetrics),
    [schedules, anchorParts, timezone, modeMetrics]
  );

  const weekStats = useMemo(() => {
    const totalRuns = weekDays.reduce((s, d) => s + d.occurrences.length, 0);
    const totalSeconds = weekDays.reduce((s, d) => s + (d.totalDurationSeconds || 0), 0);
    const overlaps = weekDays.reduce((s, d) => s + d.overlapCount, 0);
    const maxDaySec = Math.max(1, ...weekDays.map((d) => d.totalDurationSeconds || 0));
    return { totalRuns, totalSeconds, overlaps, maxDaySec };
  }, [weekDays]);

  // Month matrix data
  const monthCells = useMemo(
    () => buildMonthMatrix(schedules, anchorParts.year, anchorParts.month - 1, timezone, modeMetrics),
    [schedules, anchorParts.year, anchorParts.month, timezone, modeMetrics]
  );

  const monthStats = useMemo(() => {
    const currentCells = monthCells.filter((c) => c.inCurrentMonth);
    const totalRuns = currentCells.reduce((s, c) => s + c.occurrences.length, 0);
    const totalSeconds = currentCells.reduce((s, c) => s + (c.totalDurationSeconds || 0), 0);
    const overlaps = currentCells.reduce((s, c) => s + c.overlapCount, 0);
    return { totalRuns, totalSeconds, overlaps };
  }, [monthCells]);

  const activeMonthCell = useMemo(() => {
    if (monthCells.length === 0) return null;
    if (selectedMonthDateKey) {
      const explicit = monthCells.find((c) => c.dateKey === selectedMonthDateKey);
      if (explicit) return explicit;
    }
    return (
      monthCells.find((c) => c.isToday) ||
      monthCells.find((c) => c.inCurrentMonth && c.dateParts.day === 1) ||
      monthCells[0]
    );
  }, [monthCells, selectedMonthDateKey]);

  const navigateDate = (direction) => {
    if (viewMode === "24h") {
      setAnchorParts((prev) => shiftCalendarYMD(prev, direction));
    } else if (viewMode === "week") {
      setAnchorParts((prev) => shiftCalendarYMD(prev, direction * 7));
    } else {
      setAnchorParts((prev) => {
        const d = new Date(Date.UTC(prev.year, prev.month - 1 + direction, 1, 12, 0, 0));
        return {
          year: d.getUTCFullYear(),
          month: d.getUTCMonth() + 1,
          day: 1,
          weekday: d.getUTCDay(),
        };
      });
    }
    setSelectedHour(null);
    setSelectedMonthDateKey(null);
  };

  const resetToToday = () => {
    setAnchorParts(getDatePartsInTimezone(new Date(), timezone));
    setSelectedHour(null);
    setSelectedMonthDateKey(null);
  };

  const headerDateLabel = useMemo(() => {
    const anchorDate = createDateFromYMD(anchorParts.year, anchorParts.month, anchorParts.day);
    if (viewMode === "24h") {
      return anchorDate.toLocaleDateString(locale, {
        timeZone: "UTC",
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    if (viewMode === "week" && weekDays.length === 7) {
      const startD = createDateFromYMD(
        weekDays[0].dateParts.year,
        weekDays[0].dateParts.month,
        weekDays[0].dateParts.day
      );
      const endD = createDateFromYMD(
        weekDays[6].dateParts.year,
        weekDays[6].dateParts.month,
        weekDays[6].dateParts.day
      );
      return `${startD.toLocaleDateString(locale, { timeZone: "UTC", day: "2-digit", month: "short" })} – ${endD.toLocaleDateString(locale, { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" })}`;
    }
    return anchorDate.toLocaleDateString(locale, {
      timeZone: "UTC",
      month: "long",
      year: "numeric",
    });
  }, [anchorParts, viewMode, weekDays, locale]);

  const weekdayHeaders = useMemo(() => {
    return Array.from({ length: 7 }, (_, idx) => {
      const d = new Date(Date.UTC(2024, 0, 1 + idx, 12, 0, 0));
      return d.toLocaleDateString(locale, { timeZone: "UTC", weekday: "short" });
    });
  }, [locale]);

  const drillIntoDay = (parts) => {
    setAnchorParts(parts);
    setViewMode("24h");
    setSelectedHour(null);
  };

  const formatEstTime = (iso) => {
    if (!iso) return null;
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return null;
      return d.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: timezone || undefined,
      });
    } catch {
      return null;
    }
  };

  // Plain-language summary banner content for the current view
  const summaryBanner = useMemo(() => {
    if (viewMode === "24h") {
      const count = dayData.items.length;
      const dur = formatDurationShort(dayData.totalSeconds) || "0s";
      if (count === 0) {
        return {
          hasOverlap: false,
          empty: true,
          text: t("schedulerSettings.timeline.summaryDayEmpty", "No scheduled runs on this day."),
        };
      }
      if (dayData.overlaps.length > 0) {
        const firstOv = dayData.overlaps[0];
        return {
          hasOverlap: true,
          empty: false,
          text: t("schedulerSettings.timeline.summaryDayOverlap", {
            time: firstOv.atLabel,
            first: getRunLabel(firstOv.first),
            second: getRunLabel(firstOv.second),
            count,
            duration: dur,
            defaultValue: "Overlap at {{time}}: {{first}} & {{second}} ({{count}} runs · ~{{duration}} total)",
          }),
        };
      }
      return {
        hasOverlap: false,
        empty: false,
        text: t("schedulerSettings.timeline.summaryDayClean", {
          count,
          duration: dur,
          defaultValue: "{{count}} scheduled runs (~{{duration}} total) — no overlaps.",
        }),
      };
    }

    if (viewMode === "week") {
      const dur = formatDurationShort(weekStats.totalSeconds) || "0s";
      if (weekStats.overlaps > 0) {
        return {
          hasOverlap: true,
          empty: false,
          text: t("schedulerSettings.timeline.summaryWeekOverlap", {
            overlaps: weekStats.overlaps,
            count: weekStats.totalRuns,
            duration: dur,
            defaultValue: "{{overlaps}} overlap(s) this week ({{count}} runs · ~{{duration}} total)",
          }),
        };
      }
      return {
        hasOverlap: false,
        empty: weekStats.totalRuns === 0,
        text: t("schedulerSettings.timeline.summaryWeekClean", {
          count: weekStats.totalRuns,
          duration: dur,
          defaultValue: "{{count}} scheduled runs this week (~{{duration}} total) — no overlaps.",
        }),
      };
    }

    const dur = formatDurationShort(monthStats.totalSeconds) || "0s";
    if (monthStats.overlaps > 0) {
      return {
        hasOverlap: true,
        empty: false,
        text: t("schedulerSettings.timeline.summaryMonthOverlap", {
          overlaps: monthStats.overlaps,
          count: monthStats.totalRuns,
          duration: dur,
          defaultValue: "{{overlaps}} overlap(s) this month ({{count}} runs · ~{{duration}} total)",
        }),
      };
    }
    return {
      hasOverlap: false,
      empty: monthStats.totalRuns === 0,
      text: t("schedulerSettings.timeline.summaryMonthClean", {
        count: monthStats.totalRuns,
        duration: dur,
        defaultValue: "{{count}} scheduled runs this month (~{{duration}} total) — no overlaps.",
      }),
    };
  }, [viewMode, dayData, weekStats, monthStats, modeConfigs, t]);

  return (
    <div className="bg-theme-card rounded-xl border border-theme p-3.5 sm:p-4 space-y-3 shadow-sm">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-theme-text mr-1">
            <Calendar className="w-4 h-4 text-theme-primary" />
            <span>{t("schedulerSettings.timeline.title", "Execution Timeline")}</span>
          </div>

          <div className="inline-flex rounded-lg bg-theme-bg border border-theme p-0.5">
            {[
              { id: "24h", label: t("schedulerSettings.timeline.views.day24h", "24h") },
              { id: "week", label: t("schedulerSettings.timeline.views.week", "Week") },
              { id: "month", label: t("schedulerSettings.timeline.views.month", "Month") },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setViewMode(tab.id);
                  setSelectedHour(null);
                }}
                className={`min-h-[30px] px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                  viewMode === tab.id
                    ? "bg-theme-primary text-white shadow-sm"
                    : "text-theme-muted hover:text-theme-text"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-0.5 bg-theme-bg border border-theme rounded-lg px-1 py-0.5">
            <button
              type="button"
              onClick={() => navigateDate(-1)}
              className="min-h-[30px] min-w-[28px] flex items-center justify-center text-theme-muted hover:text-theme-text rounded transition-colors"
              aria-label="Previous"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={resetToToday}
              className={`min-h-[30px] px-2 text-[11px] font-medium rounded transition-colors ${
                isViewingToday ? "text-theme-primary" : "text-theme-muted hover:text-theme-text"
              }`}
            >
              {t("schedulerSettings.timeline.today", "Today")}
            </button>
            <span className="text-xs font-medium text-theme-text px-1 text-center truncate max-w-[155px] sm:max-w-none">
              {headerDateLabel}
            </span>
            <button
              type="button"
              onClick={() => navigateDate(1)}
              className="min-h-[30px] min-w-[28px] flex items-center justify-center text-theme-muted hover:text-theme-text rounded transition-colors"
              aria-label="Next"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!schedulerEnabled && schedules.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md bg-theme-bg border border-theme text-theme-muted">
              {t("schedulerSettings.timeline.schedulerPaused", "Scheduler paused (preview)")}
            </span>
          )}

          {viewMode === "24h" && (
            <button
              type="button"
              onClick={() => setShowMonitors((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                showMonitors
                  ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                  : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text"
              }`}
            >
              {showMonitors ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{t("schedulerSettings.timeline.showMonitors", "Monitors")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Plain-Language Summary Banner */}
      <div
        className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs ${
          summaryBanner.hasOverlap
            ? "bg-amber-500/10 border-amber-500/40 text-amber-200"
            : summaryBanner.empty
            ? "bg-theme-bg border-theme text-theme-muted"
            : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
        }`}
      >
        {summaryBanner.hasOverlap ? (
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
        ) : (
          <CheckCircle2
            className={`w-4 h-4 shrink-0 ${
              summaryBanner.empty ? "text-theme-muted" : "text-emerald-400"
            }`}
          />
        )}
        <span className="font-medium leading-snug">{summaryBanner.text}</span>
      </div>

      {/* 24H VIEW: Hourly Load Bars + 4-Period Overview + Automatic Background Checks */}
      {viewMode === "24h" && (
        <div className="space-y-3">
          {/* Hourly Activity Chart (00-23) */}
          <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-theme-muted">
              <span>
                {t(
                  "schedulerSettings.timeline.hourlyLoadHint",
                  "Activity by hour (bar height = runtime)"
                )}
              </span>
              {selectedHour !== null && (
                <button
                  type="button"
                  onClick={() => setSelectedHour(null)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-theme-primary/15 border border-theme-primary/40 text-theme-primary text-[11px] font-medium"
                >
                  <span>
                    {String(selectedHour).padStart(2, "0")}:00 ({filteredHourItems.length})
                  </span>
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-12 sm:grid-cols-[repeat(24,minmax(0,1fr))] gap-1">
              {dayData.hours.map((bucket) => {
                const isCurrentHour = isViewingToday && todayParts.hour === bucket.hour;
                const isSelected = selectedHour === bucket.hour;
                const hasRuns = bucket.runs.length > 0;
                const fillPct = hasRuns
                  ? Math.max(24, Math.round((bucket.totalSec / dayData.maxHourSec) * 100))
                  : 0;

                return (
                  <button
                    key={bucket.hour}
                    type="button"
                    onClick={() =>
                      setSelectedHour((prev) => (prev === bucket.hour ? null : bucket.hour))
                    }
                    className={`relative min-h-[60px] rounded-md border px-0.5 py-1 flex flex-col items-center justify-between transition-all ${
                      isSelected
                        ? "ring-2 ring-theme-primary bg-theme-primary/15 border-theme-primary"
                        : bucket.hasOverlap
                        ? "bg-amber-500/10 border-amber-400/70 hover:bg-amber-500/20"
                        : hasRuns
                        ? "bg-theme-card/70 border-theme hover:border-theme-primary/60"
                        : "bg-theme-card/25 border-theme/40 hover:bg-theme-hover/40"
                    } ${isCurrentHour && !isSelected ? "ring-1 ring-red-400/80" : ""}`}
                  >
                    {isCurrentHour && (
                      <span className="px-1 py-[1px] rounded bg-red-500/85 text-white text-[8px] font-bold uppercase leading-none">
                        {t("schedulerSettings.timeline.now", "Now")}
                      </span>
                    )}
                    {!isCurrentHour && bucket.hasOverlap && (
                      <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                    )}

                    {/* Stacked duration bar */}
                    <div className="w-full h-7 flex items-end justify-center px-0.5 mt-auto">
                      {hasRuns && (
                        <div
                          className={`w-full rounded-sm overflow-hidden flex flex-col-reverse gap-[1px] ${
                            !schedulerEnabled ? "opacity-60" : ""
                          }`}
                          style={{ height: `${fillPct}%` }}
                        >
                          {bucket.runs.map((run) => {
                            const accent = MODE_ACCENTS[run.mode] || MODE_ACCENTS.normal;
                            const share = Math.max(
                              1,
                              Math.round(
                                ((run.effectiveDurationSeconds || 60) / Math.max(1, bucket.totalSec)) * 100
                              )
                            );
                            return (
                              <div
                                key={run.id}
                                className={`w-full ${accent.fill}`}
                                style={{ flexGrow: share }}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <span
                      className={`text-[10px] font-mono leading-none mt-1 ${
                        isCurrentHour
                          ? "text-red-300 font-bold"
                          : hasRuns
                          ? "text-theme-text font-semibold"
                          : "text-theme-muted/70"
                      }`}
                    >
                      {String(bucket.hour).padStart(2, "0")}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Either filtered single-hour details OR 4-Period Day Overview (Night/Morning/Afternoon/Evening) */}
          {selectedHour !== null ? (
            <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-theme-text">
                  {String(selectedHour).padStart(2, "0")}:00 – {String((selectedHour + 1) % 24).padStart(2, "0")}:00
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedHour(null)}
                  className="text-xs text-theme-primary hover:underline"
                >
                  {t("schedulerSettings.timeline.showAllDay", "Show full day")}
                </button>
              </div>
              {filteredHourItems.length === 0 ? (
                <div className="text-xs text-theme-muted py-2">
                  {t("schedulerSettings.timeline.quietPeriod", "Quiet — no runs scheduled")}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredHourItems.map((occ) => {
                    const accent = MODE_ACCENTS[occ.mode] || MODE_ACCENTS.normal;
                    const isOverlap = dayData.overlappingIds.has(occ.id);
                    const lastDur = formatDurationShort(occ.lastDurationSeconds);
                    const avgDur =
                      occ.avgDurationSeconds != null
                        ? formatDurationShort(occ.avgDurationSeconds)
                        : `~${formatDurationShort(occ.effectiveDurationSeconds)}`;

                    return (
                      <div
                        key={occ.id}
                        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-l-4 ${accent.border} ${
                          isOverlap ? "bg-amber-500/5 border-amber-500/40" : "bg-theme-card/60 border-theme"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono text-xs font-bold text-theme-text">
                            {occ.timeLabel}
                          </span>
                          <span className="text-xs font-semibold text-theme-text truncate">
                            {getRunLabel(occ)}
                          </span>
                          {isOverlap && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300">
                              <AlertTriangle className="w-3 h-3 text-amber-400" />
                              {t("schedulerSettings.timeline.overlapDetected", "Overlaps another job")}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-theme-muted">
                          {lastDur && (
                            <span>
                              {t("schedulerSettings.timeline.lastDuration", "Last")}:{" "}
                              <strong className="text-theme-text">{lastDur}</strong>
                            </span>
                          )}
                          <span>
                            {t("schedulerSettings.timeline.avgDuration", "Ø")}:{" "}
                            <strong className="text-theme-text">{avgDur}</strong>
                          </span>
                          {onEditSchedule && (
                            <button
                              type="button"
                              onClick={() => onEditSchedule(occ.schedule, occ.scheduleIndex)}
                              className="p-1.5 rounded bg-theme-bg border border-theme hover:border-theme-primary text-theme-muted hover:text-theme-text"
                              title={t("schedulerSettings.editSchedule", "Edit schedule")}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
              {dayData.periods.map((period) => {
                const periodDur = formatDurationShort(period.totalSeconds);
                return (
                  <div
                    key={period.id}
                    className={`bg-theme-bg rounded-lg border p-2.5 flex flex-col gap-2 ${
                      period.hasOverlap ? "border-amber-500/50" : "border-theme"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-theme/60">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-theme-text">
                          {t(`schedulerSettings.timeline.periods.${period.id}`, period.id)}
                        </span>
                        <span className="text-[10px] font-mono text-theme-muted">
                          {period.range}
                        </span>
                      </div>
                      <span className="text-[10px] font-medium text-theme-muted">
                        {period.runs.length > 0
                          ? `${period.runs.length}× · ~${periodDur}`
                          : t("schedulerSettings.timeline.quietPeriod", "Quiet")}
                      </span>
                    </div>

                    {period.runs.length === 0 ? (
                      <div className="text-[11px] text-theme-muted/65 py-1">
                        {t("schedulerSettings.timeline.noRunsInPeriod", "No scheduled tasks")}
                      </div>
                    ) : (
                      <div className="space-y-1">
                        {period.runs.map((occ) => {
                          const accent = MODE_ACCENTS[occ.mode] || MODE_ACCENTS.normal;
                          const isOverlap = dayData.overlappingIds.has(occ.id);
                          const dur = formatDurationShort(occ.effectiveDurationSeconds);

                          return (
                            <button
                              key={occ.id}
                              type="button"
                              onClick={() =>
                                onEditSchedule && onEditSchedule(occ.schedule, occ.scheduleIndex)
                              }
                              className={`w-full text-left flex items-center justify-between gap-2 px-2 py-1.5 rounded border border-l-4 transition-colors ${accent.border} ${
                                isOverlap
                                  ? "bg-amber-500/10 border-amber-500/40"
                                  : "bg-theme-card/50 border-theme/70 hover:border-theme-primary/50"
                              } ${!schedulerEnabled ? "opacity-75" : ""}`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <span className="font-mono text-[11px] font-bold text-theme-text shrink-0">
                                  {occ.timeLabel}
                                </span>
                                <span className="text-[11px] text-theme-text truncate">
                                  {getRunLabel(occ)}
                                </span>
                              </span>
                              <span className="flex items-center gap-1 shrink-0 text-[10px] font-mono text-theme-muted">
                                {isOverlap && <AlertTriangle className="w-3 h-3 text-amber-400" />}
                                {dur && <span>{occ.measuredDuration ? dur : `~${dur}`}</span>}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Automatic Background Checks Strip (Plain Language) */}
          {showMonitors && activeMonitors.length > 0 && (
            <div className="bg-theme-bg border border-dashed border-theme/70 rounded-lg p-2.5 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider font-semibold text-theme-muted">
                {t(
                  "schedulerSettings.backgroundMonitors.plainTitle",
                  "Automatic background checks (run independently)"
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeMonitors.map((mon) => {
                  const name = getMonitorShortName(mon.id);
                  const intervalText =
                    mon.schedule_type === "continuous"
                      ? t("schedulerSettings.backgroundMonitors.continuous", "Continuous")
                      : t("schedulerSettings.backgroundMonitors.everyInterval", {
                          interval: formatIntervalShort(mon.interval_minutes),
                          defaultValue: "Every {{interval}}",
                        });
                  const est = formatEstTime(mon.next_run);
                  const nextText = est
                    ? t("schedulerSettings.backgroundMonitors.nextShortPrefix", {
                        time: est,
                        defaultValue: "next ~{{time}}",
                      })
                    : null;

                  return (
                    <Link
                      key={mon.id}
                      to={mon.config_path || "/scheduler#background-monitors"}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-theme-card border border-theme hover:border-cyan-500/40 text-[11px] transition-colors"
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          mon.running
                            ? "bg-green-400 animate-pulse"
                            : mon.category === "system"
                            ? "bg-emerald-400"
                            : "bg-cyan-400"
                        }`}
                      />
                      <span className="font-medium text-theme-text">{name}</span>
                      <span className="text-[10px] text-theme-muted">
                        {[intervalText, nextText].filter(Boolean).join(" · ")}
                      </span>
                      <ExternalLink className="w-3 h-3 text-theme-muted/70 shrink-0" />
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* WEEK VIEW: True 7-Column Readable Calendar Week (Desktop + Mobile) */}
      {viewMode === "week" && (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
          {weekDays.map((day) => {
            const dObj = createDateFromYMD(day.dateParts.year, day.dateParts.month, day.dateParts.day);
            const dayName = dObj.toLocaleDateString(locale, { timeZone: "UTC", weekday: "short" });
            const dateShort = dObj.toLocaleDateString(locale, {
              timeZone: "UTC",
              day: "2-digit",
              month: "2-digit",
            });
            const totalDur = formatDurationShort(day.totalDurationSeconds);
            const loadPct =
              day.totalDurationSeconds > 0
                ? Math.max(12, Math.round((day.totalDurationSeconds / weekStats.maxDaySec) * 100))
                : 0;

            return (
              <div
                key={day.dateKey}
                className={`rounded-lg border p-2.5 flex flex-col gap-2 ${
                  day.isToday
                    ? "bg-theme-primary/10 border-theme-primary/50"
                    : "bg-theme-bg border-theme"
                }`}
              >
                {/* Clickable Day Header */}
                <button
                  type="button"
                  onClick={() => drillIntoDay(day.dateParts)}
                  className="text-left space-y-1.5 group"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-theme-text group-hover:text-theme-primary transition-colors">
                        {dayName}
                      </span>
                      <span className="text-[11px] text-theme-muted">{dateShort}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {day.isToday && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-theme-primary/20 text-theme-primary">
                          {t("schedulerSettings.timeline.today", "Today")}
                        </span>
                      )}
                      {day.overlapCount > 0 && (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                      )}
                    </div>
                  </div>

                  {/* Thin load bar + plain summary */}
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-theme-card overflow-hidden">
                      {loadPct > 0 && (
                        <div
                          className={`h-full rounded-full ${
                            day.overlapCount > 0 ? "bg-amber-400" : "bg-theme-primary"
                          }`}
                          style={{ width: `${loadPct}%` }}
                        />
                      )}
                    </div>
                    <div className="text-[10px] text-theme-muted">
                      {day.occurrences.length > 0
                        ? `${t("schedulerSettings.timeline.runsShort", {
                            count: day.occurrences.length,
                            defaultValue: "{{count}} runs",
                          })} · ~${totalDur}`
                        : t("schedulerSettings.timeline.quietPeriod", "Quiet")}
                    </div>
                  </div>
                </button>

                {/* Readable Run Rows */}
                {day.occurrences.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-theme/50">
                    {day.occurrences.slice(0, 6).map((occ) => {
                      const accent = MODE_ACCENTS[occ.mode] || MODE_ACCENTS.normal;
                      const isOverlap = day.overlaps?.some(
                        (ov) => ov.first.id === occ.id || ov.second.id === occ.id
                      );
                      return (
                        <button
                          key={occ.id}
                          type="button"
                          onClick={() => drillIntoDay(day.dateParts)}
                          className={`w-full text-left px-1.5 py-1 rounded border border-l-[3px] text-[11px] flex items-center justify-between gap-1.5 transition-colors ${accent.border} ${
                            isOverlap
                              ? "bg-amber-500/10 border-amber-500/40"
                              : "bg-theme-card/60 border-theme/60 hover:border-theme-primary/50"
                          }`}
                        >
                          <span className="min-w-0 truncate">
                            <span className="font-mono font-semibold text-theme-text mr-1">
                              {occ.timeLabel}
                            </span>
                            <span className="text-theme-text">{getRunLabel(occ)}</span>
                          </span>
                          <span className="shrink-0 text-[10px] font-mono text-theme-muted">
                            {formatDurationShort(occ.effectiveDurationSeconds)}
                          </span>
                        </button>
                      );
                    })}
                    {day.occurrences.length > 6 && (
                      <button
                        type="button"
                        onClick={() => drillIntoDay(day.dateParts)}
                        className="w-full text-center py-1 text-[11px] font-medium text-theme-primary hover:underline"
                      >
                        {t("schedulerSettings.timeline.moreRuns", {
                          count: day.occurrences.length - 6,
                          defaultValue: "+{{count}} more",
                        })}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* MONTH VIEW: Clear Daily Load Cells + Always-Visible Selected Day Breakdown */}
      {viewMode === "month" && (
        <div className="space-y-2.5">
          <div className="bg-theme-bg border border-theme rounded-lg p-2.5 sm:p-3 space-y-1.5">
            <div className="grid grid-cols-7 gap-1 text-[10px] font-semibold uppercase tracking-wider text-theme-muted text-center">
              {weekdayHeaders.map((label, idx) => (
                <div key={idx} className="py-1">
                  {label}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {monthCells.map((cell) => {
                const loadClasses = [
                  "bg-theme-card/40 border-theme/50",
                  "bg-theme-primary/5 border-theme/70",
                  "bg-theme-primary/10 border-theme-primary/30",
                  "bg-theme-primary/20 border-theme-primary/40",
                  "bg-theme-primary/30 border-theme-primary/60",
                ][cell.loadLevel];

                const totalDur = formatDurationShort(cell.totalDurationSeconds);
                const isSelected = activeMonthCell?.dateKey === cell.dateKey;

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    onClick={() => setSelectedMonthDateKey(cell.dateKey)}
                    className={`min-h-[48px] sm:min-h-[60px] p-1.5 rounded-md border text-left flex flex-col justify-between transition-all hover:border-theme-primary ${loadClasses} ${
                      !cell.inCurrentMonth ? "opacity-40" : ""
                    } ${
                      isSelected
                        ? "ring-2 ring-theme-primary border-theme-primary"
                        : cell.isToday
                        ? "ring-1 ring-theme-primary/70"
                        : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`text-xs font-semibold ${
                          cell.isToday ? "text-theme-primary" : "text-theme-text"
                        }`}
                      >
                        {cell.dateParts.day}
                      </span>
                      {cell.overlapCount > 0 && (
                        <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                      )}
                    </div>

                    {cell.occurrences.length > 0 ? (
                      <>
                        {/* Mobile: clear count pill */}
                        <span className="sm:hidden inline-flex items-center justify-center self-start px-1.5 py-0.2 rounded bg-theme-primary/20 text-[10px] font-semibold text-theme-text">
                          {cell.occurrences.length}×
                        </span>
                        {/* Desktop: plain text count + duration */}
                        <div className="hidden sm:flex flex-col leading-tight">
                          <span className="text-[11px] font-medium text-theme-text">
                            {t("schedulerSettings.timeline.runsShort", {
                              count: cell.occurrences.length,
                              defaultValue: "{{count}} runs",
                            })}
                          </span>
                          {totalDur && (
                            <span className="text-[10px] text-theme-muted">~{totalDur}</span>
                          )}
                        </div>
                      </>
                    ) : (
                      <span className="text-[10px] text-theme-muted/50 hidden sm:inline">—</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Inline Selected-Day Detail Card */}
          {activeMonthCell && (
            <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Clock className="w-3.5 h-3.5 text-theme-primary" />
                  <span className="font-semibold text-theme-text">
                    {createDateFromYMD(
                      activeMonthCell.dateParts.year,
                      activeMonthCell.dateParts.month,
                      activeMonthCell.dateParts.day
                    ).toLocaleDateString(locale, {
                      timeZone: "UTC",
                      weekday: "long",
                      day: "2-digit",
                      month: "short",
                    })}
                  </span>
                  <span className="text-theme-muted">
                    ({t("schedulerSettings.timeline.runsShort", {
                      count: activeMonthCell.occurrences.length,
                      defaultValue: "{{count}} runs",
                    })}
                    {activeMonthCell.totalDurationSeconds > 0
                      ? ` · ~${formatDurationShort(activeMonthCell.totalDurationSeconds)}`
                      : ""})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => drillIntoDay(activeMonthCell.dateParts)}
                  className="text-xs font-semibold text-theme-primary hover:underline"
                >
                  {t("schedulerSettings.timeline.openDayView", "Open 24h view")} →
                </button>
              </div>

              {activeMonthCell.occurrences.length === 0 ? (
                <div className="text-xs text-theme-muted">
                  {t("schedulerSettings.timeline.noRunsOnDay", "No scheduled runs on this day.")}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                  {activeMonthCell.occurrences.map((occ) => {
                    const accent = MODE_ACCENTS[occ.mode] || MODE_ACCENTS.normal;
                    return (
                      <button
                        key={occ.id}
                        type="button"
                        onClick={() =>
                          onEditSchedule && onEditSchedule(occ.schedule, occ.scheduleIndex)
                        }
                        className={`text-left flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-l-4 ${accent.border} bg-theme-card/50 border-theme hover:border-theme-primary/50 text-xs transition-colors`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono font-semibold text-theme-text shrink-0">
                            {occ.timeLabel}
                          </span>
                          <span className="truncate text-theme-text">{getRunLabel(occ)}</span>
                        </span>
                        <span className="shrink-0 text-[10px] font-mono text-theme-muted">
                          ~{formatDurationShort(occ.effectiveDurationSeconds)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SchedulerTimeline;
