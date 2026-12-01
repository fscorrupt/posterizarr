import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Pencil,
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
} from "../utils/schedulerTimeline";

const SchedulerTimeline = ({
  schedules = [],
  modeMetrics = {},
  modeConfigs = {},
  timezone = "Europe/Berlin",
  schedulerEnabled = false,
  onEditSchedule,
}) => {
  const { t, i18n } = useTranslation();
  const [viewMode, setViewMode] = useState("24h");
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

  // 24h view data + hourly load buckets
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

    return {
      items: occs,
      hours,
      maxHourSec,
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

  // Inline plain-language summary text
  const summaryInfo = useMemo(() => {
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
      {/* Compact Header Toolbar + Inline Status Summary */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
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
                className={`min-h-[28px] px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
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
              className="min-h-[28px] min-w-[26px] flex items-center justify-center text-theme-muted hover:text-theme-text rounded transition-colors"
              aria-label="Previous"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={resetToToday}
              className={`min-h-[28px] px-2 text-[11px] font-medium rounded transition-colors ${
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
              className="min-h-[28px] min-w-[26px] flex items-center justify-center text-theme-muted hover:text-theme-text rounded transition-colors"
              aria-label="Next"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline plain-language summary */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!schedulerEnabled && schedules.length > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted">
              {t("schedulerSettings.timeline.schedulerPaused", "Scheduler paused (preview)")}
            </span>
          )}
          <div
            className={`inline-flex items-center gap-1.5 ${
              summaryInfo.hasOverlap
                ? "text-amber-300"
                : summaryInfo.empty
                ? "text-theme-muted"
                : "text-theme-muted"
            }`}
          >
            {summaryInfo.hasOverlap ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${
                  summaryInfo.empty ? "text-theme-muted/60" : "text-green-400"
                }`}
              />
            )}
            <span>{summaryInfo.text}</span>
          </div>
        </div>
      </div>

      {/* 24H VIEW: Airy 24h Vertical Bar Chart + Optional Click-to-Inspect Hour Strip */}
      {viewMode === "24h" && (
        <div className="space-y-2.5">
          <div className="bg-theme-bg border border-theme rounded-lg px-3 pt-2.5 pb-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-theme-muted">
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
                  className="inline-flex items-center gap-1 text-theme-primary hover:underline text-[11px] font-medium"
                >
                  <span>
                    {String(selectedHour).padStart(2, "0")}:00 ({filteredHourItems.length})
                  </span>
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-12 sm:grid-cols-[repeat(24,minmax(0,1fr))] gap-1 items-end pt-1">
              {dayData.hours.map((bucket) => {
                const isCurrentHour = isViewingToday && todayParts.hour === bucket.hour;
                const isSelected = selectedHour === bucket.hour;
                const hasRuns = bucket.runs.length > 0;
                const fillPct = hasRuns
                  ? Math.max(20, Math.round((bucket.totalSec / dayData.maxHourSec) * 100))
                  : 0;

                return (
                  <button
                    key={bucket.hour}
                    type="button"
                    onClick={() =>
                      setSelectedHour((prev) => (prev === bucket.hour ? null : bucket.hour))
                    }
                    className={`group relative flex flex-col items-center justify-end py-1 px-0.5 rounded-md transition-colors ${
                      isSelected
                        ? "bg-theme-primary/15 ring-1 ring-theme-primary"
                        : isCurrentHour
                        ? "bg-theme-card/70 ring-1 ring-red-400/60"
                        : "hover:bg-theme-card/50"
                    }`}
                  >
                    {/* Current hour badge or overlap indicator */}
                    <div className="h-3.5 flex items-center justify-center">
                      {isCurrentHour ? (
                        <span className="px-1 py-[1px] rounded bg-red-500/85 text-white text-[8px] font-bold uppercase leading-none">
                          {t("schedulerSettings.timeline.now", "Now")}
                        </span>
                      ) : bucket.hasOverlap ? (
                        <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                      ) : hasRuns && bucket.runs.length > 1 ? (
                        <span className="text-[9px] font-mono text-theme-muted leading-none">
                          {bucket.runs.length}×
                        </span>
                      ) : null}
                    </div>

                    {/* Vertical Bar */}
                    <div className="w-full h-11 flex items-end justify-center px-1 border-b border-theme/60 pb-0.5">
                      {hasRuns ? (
                        <div
                          className={`w-full max-w-[16px] rounded-t-sm transition-all ${
                            bucket.hasOverlap
                              ? "bg-amber-400"
                              : "bg-theme-primary/80 group-hover:bg-theme-primary"
                          } ${!schedulerEnabled ? "opacity-55" : ""}`}
                          style={{ height: `${fillPct}%` }}
                        />
                      ) : (
                        <div className="w-full max-w-[12px] h-[2px] rounded-full bg-theme-border/40" />
                      )}
                    </div>

                    <span
                      className={`text-[10px] font-mono leading-none mt-1.5 ${
                        isCurrentHour
                          ? "text-red-300 font-bold"
                          : hasRuns
                          ? "text-theme-text font-semibold"
                          : "text-theme-muted/60"
                      }`}
                    >
                      {String(bucket.hour).padStart(2, "0")}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Click-to-inspect selected hour detail strip */}
          {selectedHour !== null && (
            <div className="bg-theme-bg border border-theme rounded-lg px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-theme-text">
                  {String(selectedHour).padStart(2, "0")}:00 – {String((selectedHour + 1) % 24).padStart(2, "0")}:00
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedHour(null)}
                  className="text-theme-muted hover:text-theme-text inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {filteredHourItems.length === 0 ? (
                <div className="text-xs text-theme-muted">
                  {t("schedulerSettings.timeline.noRunsInPeriod", "No scheduled tasks")}
                </div>
              ) : (
                <div className="divide-y divide-theme/50">
                  {filteredHourItems.map((occ) => {
                    const isOverlap = dayData.overlappingIds.has(occ.id);
                    const lastDur = formatDurationShort(occ.lastDurationSeconds);
                    const avgDur =
                      occ.avgDurationSeconds != null
                        ? formatDurationShort(occ.avgDurationSeconds)
                        : `~${formatDurationShort(occ.effectiveDurationSeconds)}`;

                    return (
                      <div
                        key={occ.id}
                        className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono font-semibold text-theme-text">
                            {occ.timeLabel}
                          </span>
                          <span className="text-theme-text truncate">{getRunLabel(occ)}</span>
                          {isOverlap && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-amber-300">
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
                              className="p-1 text-theme-muted hover:text-theme-primary rounded"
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
          )}
        </div>
      )}

      {/* WEEK VIEW: Calm Monochrome 7-Column Calendar Week */}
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

                  <div className="space-y-1">
                    <div className="h-1 w-full rounded-full bg-theme-card overflow-hidden">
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

                {day.occurrences.length > 0 && (
                  <div className="divide-y divide-theme/40 border-t border-theme/50 pt-1">
                    {day.occurrences.slice(0, 6).map((occ) => {
                      const isOverlap = day.overlaps?.some(
                        (ov) => ov.first.id === occ.id || ov.second.id === occ.id
                      );
                      return (
                        <button
                          key={occ.id}
                          type="button"
                          onClick={() => drillIntoDay(day.dateParts)}
                          className={`w-full text-left py-1 px-1 rounded text-[11px] flex items-center justify-between gap-1.5 transition-colors hover:bg-theme-card/60 ${
                            isOverlap ? "text-amber-300" : "text-theme-text"
                          }`}
                        >
                          <span className="min-w-0 truncate">
                            <span className="font-mono font-semibold mr-1">{occ.timeLabel}</span>
                            <span className="text-theme-muted">{getRunLabel(occ)}</span>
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
                        className="w-full text-center pt-1.5 text-[11px] font-medium text-theme-primary hover:underline"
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

      {/* MONTH VIEW: Calm Load Calendar + Selected Day List */}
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
                  "bg-theme-card/30 border-theme/40",
                  "bg-theme-primary/5 border-theme/60",
                  "bg-theme-primary/10 border-theme-primary/25",
                  "bg-theme-primary/15 border-theme-primary/35",
                  "bg-theme-primary/25 border-theme-primary/50",
                ][cell.loadLevel];

                const totalDur = formatDurationShort(cell.totalDurationSeconds);
                const isSelected = activeMonthCell?.dateKey === cell.dateKey;

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    onClick={() => setSelectedMonthDateKey(cell.dateKey)}
                    className={`min-h-[46px] sm:min-h-[58px] p-1.5 rounded-md border text-left flex flex-col justify-between transition-all hover:border-theme-primary ${loadClasses} ${
                      !cell.inCurrentMonth ? "opacity-35" : ""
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
                        <span className="sm:hidden inline-flex items-center justify-center self-start px-1.5 py-0.2 rounded bg-theme-primary/20 text-[10px] font-semibold text-theme-text">
                          {cell.occurrences.length}×
                        </span>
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
                      <span className="text-[10px] text-theme-muted/40 hidden sm:inline">—</span>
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
                  {activeMonthCell.occurrences.map((occ) => (
                    <button
                      key={occ.id}
                      type="button"
                      onClick={() =>
                        onEditSchedule && onEditSchedule(occ.schedule, occ.scheduleIndex)
                      }
                      className="text-left flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border bg-theme-card/50 border-theme hover:border-theme-primary/50 text-xs transition-colors"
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
                  ))}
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
