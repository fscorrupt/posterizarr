import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Check,
  Pencil,
  Trash2,
  Play,
  Plus,
  Calendar,
  Clock,
  Activity,
  FileText,
  List,
  LayoutList,
} from "lucide-react";
import MediaServerLogo from "./MediaServerLogo";
import { sortSchedulesByTime } from "../utils/timeUtils";
import {
  canonicalizeMode,
  getDatePartsInTimezone,
  makeDateKey,
  createDateFromYMD,
  shiftCalendarYMD,
  getScheduleOccurrencesForDay,
  detectScheduleOverlaps,
  buildWeekMatrix,
  buildMonthMatrix,
  buildDayTimelineEntries,
  formatDurationShort,
} from "../utils/schedulerTimeline";

export const MODE_ACCENTS = {
  normal: {
    borderL: "border-l-theme-primary",
    dot: "bg-theme-primary",
    text: "text-theme-primary",
    badge: "bg-theme-card border-theme-primary text-theme-primary",
  },
  syncjelly: {
    borderL: "border-l-blue-400",
    dot: "bg-blue-400",
    text: "text-blue-400",
    badge: "bg-blue-400/10 border-blue-400/40 text-blue-300",
  },
  syncemby: {
    borderL: "border-l-green-500",
    dot: "bg-green-500",
    text: "text-green-400",
    badge: "bg-green-500/10 border-green-500/40 text-green-300",
  },
  syncsilo: {
    borderL: "border-l-emerald-500",
    dot: "bg-emerald-500",
    text: "text-emerald-400",
    badge: "bg-emerald-500/10 border-emerald-500/40 text-emerald-300",
  },
  backup: {
    borderL: "border-l-amber-500",
    dot: "bg-amber-500",
    text: "text-amber-400",
    badge: "bg-amber-500/10 border-amber-500/40 text-amber-300",
  },
  logoupdater: {
    borderL: "border-l-purple-400",
    dot: "bg-purple-400",
    text: "text-purple-400",
    badge: "bg-purple-400/10 border-purple-400/40 text-purple-300",
  },
  plexsync: {
    borderL: "border-l-amber-500",
    dot: "bg-amber-500",
    text: "text-amber-400",
    badge: "bg-amber-500/10 border-amber-500/40 text-amber-300",
  },
  pleximagecleanup: {
    borderL: "border-l-rose-400",
    dot: "bg-rose-400",
    text: "text-rose-400",
    badge: "bg-rose-500/10 border-rose-400/40 text-rose-300",
  },
  kometadefaults: {
    borderL: "border-l-cyan-400",
    dot: "bg-cyan-400",
    text: "text-cyan-400",
    badge: "bg-cyan-400/10 border-cyan-400/40 text-cyan-300",
  },
  dynamicoverlays: {
    borderL: "border-l-emerald-400",
    dot: "bg-emerald-400",
    text: "text-emerald-400",
    badge: "bg-emerald-400/10 border-emerald-400/40 text-emerald-300",
  },
  animetafill: {
    borderL: "border-l-pink-400",
    dot: "bg-pink-400",
    text: "text-pink-400",
    badge: "bg-pink-400/10 border-pink-400/40 text-pink-300",
  },
};

const SchedulerTimeline = ({
  schedules = [],
  activeJobsMap = new Map(),
  modeMetrics = {},
  modeConfigs = {},
  frequencies = [],
  months = [],
  daysOfWeek = [],
  timezone = "Europe/Berlin",
  schedulerEnabled = false,
  isUpdating = false,
  isExecuting = false,
  onAddSchedule,
  onEditSchedule,
  onDeleteSchedule,
  onRunSchedule,
  onClearAll,
  onOpenCleanupLog,
  onSelectedDayChange,
}) => {
  const { t, i18n } = useTranslation();
  const [activeTab, setActiveTab] = useState("timeline");
  const [anchorParts, setAnchorParts] = useState(() => getDatePartsInTimezone(new Date(), timezone));

  const todayParts = useMemo(() => getDatePartsInTimezone(new Date(), timezone), [timezone]);
  const todayKey = makeDateKey(todayParts);
  const anchorKey = makeDateKey(anchorParts);
  const isViewingToday = anchorKey === todayKey;
  const nowMinutes = todayParts.hour * 60 + todayParts.minute;
  const locale = i18n.language || undefined;

  const getModeConfig = (mode) =>
    modeConfigs[mode] ||
    modeConfigs.normal || {
      icon: Clock,
      color: "text-theme-primary",
      bgColor: "bg-theme-card",
      label: mode,
    };

  const getModeLabel = (mode) =>
    modeConfigs[mode]?.label || t(`schedulerSettings.modes.${mode}`, mode);

  const getScheduleFrequencyText = (schedule) => {
    const freqVal = schedule.frequency || "daily";
    const freqLabel = frequencies.find((f) => f.id === freqVal)?.label || freqVal;
    let detailText = "";
    const monthVal = schedule.month || "*";
    const monthLabel = months.find((m) => m.id === monthVal)?.label || monthVal;

    if (freqVal === "interval") {
      detailText = t("schedulerSettings.interval.summary", {
        count: schedule.interval_value,
        unit: t(`schedulerSettings.interval.${schedule.interval_unit}`),
      });
    } else {
      if (monthVal !== "*") detailText = `${monthLabel} `;
      if (freqVal === "weekly") {
        detailText +=
          daysOfWeek.find((d) => d.id === schedule.day_of_week)?.label || schedule.day_of_week;
      } else if (freqVal === "monthly") {
        detailText += t("schedulerSettings.daySummary", { day: schedule.day });
      }
    }
    return detailText ? `${freqLabel}, ${detailText}` : freqLabel;
  };

  const formatCompactTime = (isoString) => {
    if (!isoString) return "—";
    try {
      const d = new Date(isoString);
      if (Number.isNaN(d.getTime())) return "—";
      return d.toLocaleString(undefined, {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: timezone,
      });
    } catch {
      return "—";
    }
  };

  // Selected day data & TimePlanner vertical entries
  const dayData = useMemo(() => {
    const occs = getScheduleOccurrencesForDay(schedules, anchorParts, timezone, modeMetrics);
    const { overlaps, overlappingIds } = detectScheduleOverlaps(occs);
    const totalSeconds = occs.reduce((sum, o) => sum + (o.effectiveDurationSeconds || 0), 0);
    const entries = buildDayTimelineEntries(occs, nowMinutes, isViewingToday);
    return {
      dateParts: anchorParts,
      dateKey: anchorKey,
      isViewingToday,
      items: occs,
      entries,
      overlaps,
      overlappingIds,
      totalSeconds,
    };
  }, [schedules, anchorParts, anchorKey, timezone, modeMetrics, nowMinutes, isViewingToday]);

  useEffect(() => {
    if (onSelectedDayChange) {
      onSelectedDayChange(dayData);
    }
  }, [dayData, onSelectedDayChange]);

  // Week strip (always computed for the week containing anchorParts)
  const weekDays = useMemo(
    () => buildWeekMatrix(schedules, anchorParts, timezone, modeMetrics),
    [schedules, anchorParts, timezone, modeMetrics]
  );

  // Month calendar
  const monthCells = useMemo(
    () => buildMonthMatrix(schedules, anchorParts.year, anchorParts.month - 1, timezone, modeMetrics),
    [schedules, anchorParts.year, anchorParts.month, timezone, modeMetrics]
  );

  const navigatePeriod = (direction) => {
    if (activeTab === "month") {
      setAnchorParts((prev) => {
        const d = new Date(Date.UTC(prev.year, prev.month - 1 + direction, 1, 12, 0, 0));
        return {
          year: d.getUTCFullYear(),
          month: d.getUTCMonth() + 1,
          day: 1,
          weekday: d.getUTCDay(),
        };
      });
    } else {
      setAnchorParts((prev) => shiftCalendarYMD(prev, direction * 7));
    }
  };

  const resetToToday = () => {
    setAnchorParts(getDatePartsInTimezone(new Date(), timezone));
  };

  const headerPeriodLabel = useMemo(() => {
    const anchorDate = createDateFromYMD(anchorParts.year, anchorParts.month, anchorParts.day);
    if (activeTab === "month") {
      return anchorDate.toLocaleDateString(locale, {
        timeZone: "UTC",
        month: "long",
        year: "numeric",
      });
    }
    if (weekDays.length === 7) {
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
      return `${startD.toLocaleDateString(locale, {
        timeZone: "UTC",
        day: "2-digit",
        month: "short",
      })} – ${endD.toLocaleDateString(locale, {
        timeZone: "UTC",
        day: "2-digit",
        month: "short",
      })}`;
    }
    return anchorDate.toLocaleDateString(locale, {
      timeZone: "UTC",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }, [anchorParts, activeTab, weekDays, locale]);

  const weekdayHeaders = useMemo(() => {
    return Array.from({ length: 7 }, (_, idx) => {
      const d = new Date(Date.UTC(2024, 0, 1 + idx, 12, 0, 0));
      return d.toLocaleDateString(locale, { timeZone: "UTC", weekday: "short" });
    });
  }, [locale]);

  const renderModeDetails = (schedule, mode, mConfig) => (
    <>
      {mode === "logoupdater" && (
        <div className="flex flex-wrap gap-2 mt-0.5 text-[10px] text-purple-300/80 font-medium">
          <span>
            {t("schedulerSettings.scheduleDetails.library", { library: schedule.library || "all" })}
          </span>
          {schedule.force_replace && <span>• {t("schedulerSettings.logoUpdater.forceReplace")}</span>}
          {schedule.exif_check && <span>• {t("schedulerSettings.logoUpdater.exifCheck")}</span>}
          {schedule.revert && (
            <span className="text-red-400">
              • {t("schedulerSettings.logoUpdater.revertMode").toUpperCase()}
            </span>
          )}
        </div>
      )}

      {mode === "plexsync" && (
        <div className="flex flex-wrap gap-1.5 mt-0.5 text-[10px] text-amber-400/85 font-medium">
          <span>
            {t("schedulerSettings.scheduleDetails.library", { library: schedule.library || "all" })}
          </span>
          <span>•</span>
          <span>
            {t("schedulerSettings.scheduleDetails.types", {
              types: Array.isArray(schedule.asset_types)
                ? schedule.asset_types.join(", ")
                : schedule.asset_types || "all",
            })}
          </span>
        </div>
      )}

      {mode === "kometadefaults" && (
        <div className="flex flex-wrap gap-1.5 mt-0.5 text-[10px] text-cyan-400/85 font-medium">
          <span>{t("schedulerSettings.scheduleDetails.sourceOfficialTemplates")}</span>
          <span>•</span>
          <span>
            {t("schedulerSettings.scheduleDetails.target", {
              path: "Overlayfiles/dynamic_overlays/defaults/",
            })}
          </span>
        </div>
      )}

      {mode === "pleximagecleanup" && (
        <div className="mt-0.5 text-[11px] text-theme-muted break-words">
          {t("schedulerSettings.cleanup.scheduleSummary", {
            mode: mConfig.label,
            action:
              schedule.cleanup_read_only !== false
                ? t("schedulerSettings.cleanup.readOnlyReport")
                : t(`schedulerSettings.cleanup.actions.${schedule.cleanup_action || "report"}`),
            age: schedule.minimum_age_days ?? 7,
            path: schedule.plex_data_path,
          })}
        </div>
      )}
    </>
  );

  const renderActionButtons = (schedule, index, mode, mConfig) => (
    <div className="flex items-center gap-0.5 shrink-0">
      {mode === "pleximagecleanup" && onOpenCleanupLog && (
        <button
          type="button"
          onClick={onOpenCleanupLog}
          className="p-1.5 text-theme-muted hover:text-theme-text rounded-lg transition-colors"
          title={t("schedulerSettings.cleanup.viewLog")}
        >
          <FileText className="w-4 h-4" />
        </button>
      )}
      {onRunSchedule && (
        <button
          type="button"
          onClick={() => onRunSchedule(schedule)}
          disabled={isUpdating || isExecuting}
          className="p-1.5 text-green-400 hover:bg-green-500/10 rounded-lg transition-all disabled:opacity-50"
          title={t("schedulerSettings.runModeNow", { mode: mConfig.label })}
          aria-label={t("schedulerSettings.runModeNow", { mode: mConfig.label })}
        >
          <Play className="w-4 h-4" />
        </button>
      )}
      {onEditSchedule && (
        <button
          type="button"
          onClick={() => onEditSchedule(schedule, index)}
          disabled={isUpdating}
          className="p-1.5 text-theme-muted hover:text-amber-400 hover:bg-amber-500/10 rounded-lg transition-all"
          title={t("schedulerSettings.editSchedule")}
        >
          <Pencil className="w-4 h-4" />
        </button>
      )}
      {onDeleteSchedule && (
        <button
          type="button"
          onClick={() => onDeleteSchedule(schedule.time, index)}
          disabled={isUpdating}
          className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition-all"
          title={t("schedulerSettings.deleteSchedule")}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      )}
    </div>
  );

  return (
    <div className="bg-theme-card rounded-xl border border-theme p-3.5 sm:p-4 space-y-3.5 shadow-sm">
      {/* Top Bar: Segmented View Switcher + Date Nav + Actions */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-theme-bg border border-theme p-0.5">
            {[
              {
                id: "timeline",
                icon: LayoutList,
                label: t("schedulerSettings.planner.tabs.timeline", "Timeline"),
              },
              {
                id: "all",
                icon: List,
                label: `${t("schedulerSettings.planner.tabs.allRules", "All Rules")} (${schedules.length})`,
              },
              {
                id: "month",
                icon: Calendar,
                label: t("schedulerSettings.planner.tabs.month", "Month"),
              },
            ].map((tab) => {
              const TabIcon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[30px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                    activeTab === tab.id
                      ? "bg-theme-primary text-white shadow-sm"
                      : "text-theme-muted hover:text-theme-text"
                  }`}
                >
                  <TabIcon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab !== "all" && (
            <div className="inline-flex items-center gap-0.5 bg-theme-bg border border-theme rounded-lg px-1 py-0.5">
              <button
                type="button"
                onClick={() => navigatePeriod(-1)}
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
              <span className="text-xs font-medium text-theme-text px-1 text-center truncate max-w-[140px] sm:max-w-none">
                {headerPeriodLabel}
              </span>
              <button
                type="button"
                onClick={() => navigatePeriod(1)}
                className="min-h-[28px] min-w-[26px] flex items-center justify-center text-theme-muted hover:text-theme-text rounded transition-colors"
                aria-label="Next"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!schedulerEnabled && schedules.length > 0 && (
            <span className="text-[11px] px-2 py-1 rounded-md bg-theme-bg border border-theme text-theme-muted">
              {t("schedulerSettings.timeline.schedulerPaused", "Scheduler paused (preview)")}
            </span>
          )}
          {activeTab === "all" && schedules.length > 0 && onClearAll && (
            <button
              type="button"
              onClick={onClearAll}
              disabled={isUpdating}
              className="text-xs text-red-400 hover:text-red-300 font-medium disabled:opacity-50 px-2 py-1 rounded hover:bg-red-500/10 transition-colors"
            >
              {t("schedulerSettings.clearAll")}
            </button>
          )}
          {onAddSchedule && (
            <button
              type="button"
              onClick={() => onAddSchedule("")}
              disabled={isUpdating}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-theme-bg hover:bg-theme-hover text-theme-primary border border-theme-primary rounded-lg text-xs font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("schedulerSettings.add", "Add")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Horizontal 7-Day Week Strip (Timeline Tab) */}
      {activeTab === "timeline" && (
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {weekDays.map((day) => {
            const dObj = createDateFromYMD(day.dateParts.year, day.dateParts.month, day.dateParts.day);
            const weekdayShort = dObj.toLocaleDateString(locale, {
              timeZone: "UTC",
              weekday: "short",
            });
            const isSelected = day.dateKey === anchorKey;
            const uniqueModes = Array.from(new Set(day.occurrences.map((o) => o.mode)));

            return (
              <button
                key={day.dateKey}
                type="button"
                onClick={() => setAnchorParts(day.dateParts)}
                className={`rounded-xl border py-2 px-1 flex flex-col items-center justify-between gap-1 transition-all ${
                  isSelected
                    ? "border-theme-primary ring-1 ring-theme-primary bg-theme-bg shadow-sm"
                    : day.isToday
                    ? "border-theme bg-theme-hover/50 hover:border-theme-primary"
                    : "border-theme/70 bg-theme-bg/60 hover:bg-theme-hover/40"
                }`}
              >
                <span
                  className={`text-[10px] uppercase tracking-wider font-semibold ${
                    day.isToday ? "text-theme-primary" : "text-theme-muted"
                  }`}
                >
                  {weekdayShort}
                </span>
                <span
                  className={`text-sm font-bold leading-none ${
                    isSelected || day.isToday ? "text-theme-text" : "text-theme-muted"
                  }`}
                >
                  {String(day.dateParts.day).padStart(2, "0")}
                </span>

                {/* Colored mode dots + overlap alert */}
                <div className="flex items-center justify-center gap-0.5 min-h-[10px]">
                  {uniqueModes.slice(0, 3).map((mode) => {
                    const accent = MODE_ACCENTS[mode] || MODE_ACCENTS.normal;
                    return (
                      <span
                        key={mode}
                        className={`w-1.5 h-1.5 rounded-full ${accent.dot}`}
                      />
                    );
                  })}
                  {day.overlapCount > 0 && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-amber-400"
                      title={t("schedulerSettings.timeline.overlapDetected", "Overlaps another job")}
                    />
                  )}
                </div>

                <span className="text-[10px] font-mono text-theme-muted leading-none">
                  {day.occurrences.length > 0 ? `${day.occurrences.length}×` : "—"}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* TAB 1: TIMEPLANNER VERTICAL TIMELINE */}
      {activeTab === "timeline" && (
        <div>
          {dayData.items.length === 0 ? (
            <div className="text-center py-10 bg-theme-bg rounded-xl border border-theme space-y-2.5">
              <Clock className="w-10 h-10 mx-auto text-theme-muted opacity-35" />
              <div>
                <p className="text-sm font-semibold text-theme-text">
                  {t("schedulerSettings.timeline.summaryDayEmpty", "No scheduled runs on this day.")}
                </p>
                <p className="text-xs text-theme-muted mt-0.5">
                  {t("schedulerSettings.addScheduleHint")}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {onAddSchedule && (
                  <button
                    type="button"
                    onClick={() => onAddSchedule("02:00")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-theme-primary text-white rounded-lg text-xs font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t("schedulerSettings.planner.scheduleOnDay", "Add schedule")}
                  </button>
                )}
                {schedules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("all")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-theme-card border border-theme text-theme-text hover:border-theme-primary rounded-lg text-xs font-medium"
                  >
                    <List className="w-3.5 h-3.5" />
                    {t("schedulerSettings.planner.viewAllRules", "View all rules")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-0">
              {dayData.entries.map((entry, entryIdx) => {
                const isLast = entryIdx === dayData.entries.length - 1;

                if (entry.type === "now") {
                  return (
                    <div key={entry.id} className="flex items-center gap-2 py-2">
                      <div className="w-14 sm:w-16 shrink-0 text-right pr-2.5">
                        <span className="inline-block px-1.5 py-0.5 rounded bg-red-500 text-white font-mono text-[10px] font-bold">
                          {entry.timeLabel}
                        </span>
                      </div>
                      <div className="w-4 shrink-0 flex items-center justify-center">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-500 ring-2 ring-red-500/30" />
                      </div>
                      <div className="flex-1 flex items-center gap-2">
                        <div className="h-[2px] flex-1 bg-red-500/70 rounded-full" />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-red-400 shrink-0">
                          {t("schedulerSettings.timeline.now", "Now")}
                        </span>
                      </div>
                    </div>
                  );
                }

                if (entry.type === "gap") {
                  return (
                    <div key={entry.id} className="flex items-stretch gap-2">
                      <div className="w-14 sm:w-16 shrink-0 text-right pr-2.5 py-2 text-[10px] font-mono text-theme-muted/65">
                        {entry.startLabel}
                      </div>
                      <div className="w-4 shrink-0 flex flex-col items-center">
                        <div className="w-px flex-1 border-l border-dashed border-theme-border/60" />
                        <span className="w-2 h-2 rounded-full border border-theme-muted/40 bg-theme-card shrink-0 my-0.5" />
                        {!isLast && (
                          <div className="w-px flex-1 border-l border-dashed border-theme-border/60" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 py-1.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] text-theme-muted">
                            {t("schedulerSettings.planner.freeGap", {
                              duration: formatDurationShort(entry.durationMin * 60),
                              defaultValue: "{{duration}} free",
                            })}
                          </span>
                          <span className="text-[10px] font-mono text-theme-muted/70">
                            {entry.startLabel}–{entry.endLabel}
                          </span>
                        </div>
                        {onAddSchedule && (
                          <button
                            type="button"
                            onClick={() => onAddSchedule(entry.suggestedTime)}
                            disabled={isUpdating}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-dashed border-theme hover:border-theme-primary text-[11px] text-theme-muted hover:text-theme-primary bg-theme-bg/60 transition-colors"
                          >
                            <Plus className="w-3 h-3" />
                            <span>
                              {t("schedulerSettings.planner.planHere", "Plan here")} ({entry.suggestedTime})
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                if (entry.type === "overlap_warning") {
                  return (
                    <div key={entry.id} className="flex items-stretch gap-2">
                      <div className="w-14 sm:w-16 shrink-0" />
                      <div className="w-4 shrink-0 flex flex-col items-center">
                        <div className="w-px flex-1 bg-amber-400/50" />
                      </div>
                      <div className="flex-1 min-w-0 pb-2">
                        <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/40 text-amber-300 text-[11px]">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="font-medium">
                            {t("schedulerSettings.timeline.summaryDayOverlap", {
                              time: entry.atLabel,
                              first:
                                entry.first.schedule?.description ||
                                getModeLabel(entry.first.mode),
                              second:
                                entry.second.schedule?.description ||
                                getModeLabel(entry.second.mode),
                              count: dayData.items.length,
                              duration: formatDurationShort(dayData.totalSeconds) || "0s",
                              defaultValue:
                                "Overlap at {{time}}: {{first}} & {{second}}",
                            })}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }

                // entry.type === "run"
                const occ = entry.occurrence;
                const schedule = occ.schedule;
                const index = occ.scheduleIndex;
                const mode = occ.mode;
                const mConfig = getModeConfig(schedule.mode || mode);
                const Icon = mConfig.icon || Clock;
                const accent = MODE_ACCENTS[mode] || MODE_ACCENTS.normal;
                const jobMatch = activeJobsMap.get(`posterizarr_${schedule.mode || "normal"}_${index}`);
                const lastDur = formatDurationShort(occ.lastDurationSeconds);
                const avgDur = formatDurationShort(occ.avgDurationSeconds);
                const estDur = formatDurationShort(occ.effectiveDurationSeconds);

                return (
                  <div key={entry.id} className="flex items-stretch gap-2">
                    {/* Left Time Column */}
                    <div className="w-14 sm:w-16 shrink-0 text-right pr-2.5 py-2.5 flex flex-col justify-start">
                      <span className="font-mono text-xs sm:text-sm font-bold text-theme-text leading-tight">
                        {occ.timeLabel}
                      </span>
                      <span className="font-mono text-[10px] text-theme-muted leading-tight mt-0.5">
                        {occ.measuredDuration ? estDur : `~${estDur}`}
                      </span>
                    </div>

                    {/* Vertical Timeline Rail */}
                    <div className="w-4 shrink-0 flex flex-col items-center">
                      <div
                        className={`w-2.5 h-2.5 rounded-full shrink-0 mt-3.5 ${
                          entry.isNow
                            ? "bg-green-400 animate-pulse ring-4 ring-green-400/20"
                            : entry.isOverlap
                            ? "bg-amber-400 ring-2 ring-amber-400/30"
                            : accent.dot
                        }`}
                      />
                      {!isLast && (
                        <div className="w-px flex-1 bg-theme-border/60 mt-1" />
                      )}
                    </div>

                    {/* Colored TimePlanner Task Card */}
                    <div className="flex-1 min-w-0 pb-2">
                      <div
                        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-l-4 bg-theme-bg transition-all ${
                          accent.borderL
                        } ${
                          entry.isOverlap
                            ? "border-amber-500/50 bg-amber-500/5"
                            : "border-theme hover:border-theme-primary/60"
                        } ${
                          entry.isPast ? "opacity-75 hover:opacity-100" : ""
                        } ${!schedulerEnabled ? "opacity-75" : ""}`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className={`p-2 rounded-lg shrink-0 ${mConfig.bgColor}`}>
                            {mConfig.logoServer ? (
                              <MediaServerLogo server={mConfig.logoServer} className="w-4 h-4" />
                            ) : (
                              <Icon className={`w-4 h-4 ${mConfig.color}`} />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {entry.isPast && (
                                <Check
                                  className="w-3.5 h-3.5 text-green-400 shrink-0"
                                  title={t("dashboard.controlDeck.completed", "Completed")}
                                />
                              )}
                              <span className="text-xs sm:text-sm font-semibold text-theme-text truncate">
                                {schedule.description || mConfig.label}
                              </span>
                              {schedule.description && (
                                <span
                                  className={`text-[10px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded border ${accent.badge}`}
                                >
                                  {mConfig.label}
                                </span>
                              )}
                              <span className="text-[10px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded border border-theme-muted/30 text-theme-muted">
                                {getScheduleFrequencyText(schedule)}
                              </span>
                            </div>

                            {renderModeDetails(schedule, schedule.mode || mode, mConfig)}

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[11px] text-theme-muted">
                              {lastDur && (
                                <span>
                                  {t("schedulerSettings.timeline.lastDuration", "Last")}:{" "}
                                  <strong className="text-theme-text font-medium">{lastDur}</strong>
                                </span>
                              )}
                              {avgDur && (
                                <span>
                                  {t("schedulerSettings.timeline.avgDuration", "Ø")}:{" "}
                                  <strong className="text-theme-text font-medium">{avgDur}</strong>
                                </span>
                              )}
                              {jobMatch?.next_run && (
                                <span>
                                  {t("schedulerSettings.next", "Next")}:{" "}
                                  <span className="text-theme-text">
                                    {formatCompactTime(jobMatch.next_run)}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {renderActionButtons(schedule, index, schedule.mode || mode, mConfig)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ALL CONFIGURED RULES */}
      {activeTab === "all" && (
        <div>
          {schedules.length > 0 ? (
            <div className="space-y-2">
              {sortSchedulesByTime(schedules).map(({ schedule, index }) => {
                const mode = schedule.mode || "normal";
                const canonical = canonicalizeMode(mode);
                const mConfig = getModeConfig(mode);
                const Icon = mConfig.icon || Clock;
                const accent = MODE_ACCENTS[canonical] || MODE_ACCENTS.normal;
                const jobMatch = activeJobsMap.get(`posterizarr_${mode}_${index}`);
                const metric = modeMetrics[canonical] || modeMetrics[mode] || null;
                const rawLastDur =
                  schedule.last_duration_seconds > 0
                    ? schedule.last_duration_seconds
                    : metric?.last_duration_seconds > 0
                    ? metric.last_duration_seconds
                    : null;
                const lastDur = formatDurationShort(rawLastDur);
                const avgDur = formatDurationShort(
                  metric?.avg_duration_seconds > 0 ? metric.avg_duration_seconds : null
                );
                const statusDotColor =
                  schedule.status === "failed"
                    ? "bg-red-400"
                    : schedule.status === "retrying"
                    ? "bg-amber-400 animate-pulse"
                    : schedule.status === "success"
                    ? "bg-green-400"
                    : "bg-theme-muted/50";

                return (
                  <div
                    key={index}
                    className={`flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 bg-theme-bg rounded-xl border border-l-4 ${accent.borderL} border-theme hover:border-theme-primary/50 hover:bg-theme-hover/40 transition-all`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className={`p-2 rounded-lg shrink-0 ${mConfig.bgColor}`}>
                        {mConfig.logoServer ? (
                          <MediaServerLogo server={mConfig.logoServer} className="w-4 h-4" />
                        ) : (
                          <Icon className={`w-4 h-4 ${mConfig.color}`} />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${statusDotColor}`}
                            title={schedule.status || "pending"}
                          />
                          <span className="font-mono font-semibold text-sm text-theme-text">
                            {(schedule.frequency || "daily") === "interval" ? (
                              <span className="inline-flex items-center gap-1">
                                <Activity className="w-3.5 h-3.5 text-theme-muted" />
                                {schedule.time || ""}
                              </span>
                            ) : (
                              schedule.time
                            )}
                          </span>
                          <span
                            className={`text-[10px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded border ${accent.badge}`}
                          >
                            {mConfig.label}
                          </span>
                          <span className="text-[10px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded border border-theme-muted/30 text-theme-muted">
                            {getScheduleFrequencyText(schedule)}
                          </span>
                        </div>

                        {schedule.description && (
                          <div className="text-xs text-theme-muted mt-0.5 truncate">
                            {schedule.description}
                          </div>
                        )}

                        {renderModeDetails(schedule, mode, mConfig)}

                        <div className="sm:hidden flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[11px] text-theme-muted">
                          <span>
                            {t("schedulerSettings.next", "Next")}:{" "}
                            <span className="text-theme-text font-medium">
                              {formatCompactTime(jobMatch?.next_run)}
                            </span>
                          </span>
                          {(lastDur || avgDur) && (
                            <span>
                              {lastDur ? `${t("schedulerSettings.timeline.lastDuration", "Last")}: ${lastDur}` : ""}
                              {lastDur && avgDur ? " · " : ""}
                              {avgDur ? `${t("schedulerSettings.timeline.avgDuration", "Ø")}: ${avgDur}` : ""}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="hidden sm:flex flex-col items-end text-[11px] leading-tight">
                        <span className="text-theme-muted">
                          {t("schedulerSettings.next", "Next")}:{" "}
                          <span className="text-theme-text font-medium">
                            {formatCompactTime(jobMatch?.next_run)}
                          </span>
                        </span>
                        {(lastDur || avgDur) && (
                          <span className="text-theme-muted">
                            {lastDur ? `${t("schedulerSettings.timeline.lastDuration", "Last")}: ${lastDur}` : ""}
                            {lastDur && avgDur ? " · " : ""}
                            {avgDur ? `${t("schedulerSettings.timeline.avgDuration", "Ø")}: ${avgDur}` : ""}
                          </span>
                        )}
                      </div>

                      {renderActionButtons(schedule, index, mode, mConfig)}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-8 bg-theme-bg rounded-xl border border-theme">
              <Clock className="w-10 h-10 mx-auto mb-2 text-theme-muted opacity-30" />
              <p className="text-sm font-semibold text-theme-text mb-1">
                {t("schedulerSettings.noSchedulesConfigured")}
              </p>
              <p className="text-xs text-theme-muted mb-3">{t("schedulerSettings.addScheduleHint")}</p>
              {onAddSchedule && (
                <button
                  type="button"
                  onClick={() => onAddSchedule("")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-theme-primary text-white rounded-lg text-xs font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t("schedulerSettings.modal.addButton", "Add Schedule")}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MONTH CALENDAR (Click day -> opens that day in Timeline) */}
      {activeTab === "month" && (
        <div className="bg-theme-bg border border-theme rounded-xl p-2.5 sm:p-3 space-y-1.5">
          <div className="grid grid-cols-7 gap-1 text-[10px] font-semibold uppercase tracking-wider text-theme-muted text-center">
            {weekdayHeaders.map((label, idx) => (
              <div key={idx} className="py-1">
                {label}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {monthCells.map((cell) => {
              const totalDur = formatDurationShort(cell.totalDurationSeconds);
              const isSelected = cell.dateKey === anchorKey;
              const uniqueModes = Array.from(new Set(cell.occurrences.map((o) => o.mode)));

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => {
                    setAnchorParts(cell.dateParts);
                    setActiveTab("timeline");
                  }}
                  className={`min-h-[52px] sm:min-h-[66px] p-1.5 rounded-lg border text-left flex flex-col justify-between transition-all hover:border-theme-primary ${
                    isSelected
                      ? "border-theme-primary ring-1 ring-theme-primary bg-theme-card"
                      : cell.isToday
                      ? "border-theme-primary bg-theme-card/80"
                      : "border-theme/70 bg-theme-card/40 hover:bg-theme-hover/40"
                  } ${!cell.inCurrentMonth ? "opacity-35" : ""}`}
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
                    <div className="space-y-1">
                      <div className="flex flex-wrap gap-0.5">
                        {uniqueModes.slice(0, 4).map((mode) => {
                          const accent = MODE_ACCENTS[mode] || MODE_ACCENTS.normal;
                          return (
                            <span
                              key={mode}
                              className={`w-1.5 h-1.5 rounded-full ${accent.dot}`}
                            />
                          );
                        })}
                      </div>
                      <div className="hidden sm:flex items-center justify-between text-[10px] text-theme-muted leading-none">
                        <span className="font-medium text-theme-text">
                          {t("schedulerSettings.timeline.runsShort", {
                            count: cell.occurrences.length,
                            defaultValue: "{{count}} runs",
                          })}
                        </span>
                        {totalDur && <span>~{totalDur}</span>}
                      </div>
                      <span className="sm:hidden text-[10px] font-mono font-semibold text-theme-text">
                        {cell.occurrences.length}×
                      </span>
                    </div>
                  ) : (
                    <span className="text-[10px] text-theme-muted/40 hidden sm:inline">—</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default SchedulerTimeline;
