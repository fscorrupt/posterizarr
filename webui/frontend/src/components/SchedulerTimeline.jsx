import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Clock,
  Activity,
  Pencil,
  ExternalLink,
  Eye,
  EyeOff,
  Calendar,
} from "lucide-react";
import {
  getDatePartsInTimezone,
  makeDateKey,
  createDateFromYMD,
  shiftCalendarYMD,
  getScheduleOccurrencesForDay,
  getMonitorOccurrencesForDay,
  detectScheduleOverlaps,
  assignSwimlanes,
  buildWeekMatrix,
  buildMonthMatrix,
  formatDurationShort,
  formatIntervalShort,
  formatMinutesHHMM,
} from "../utils/schedulerTimeline";

const MODE_BAR_COLORS = {
  normal: { bar: "bg-theme-primary/25 border-theme-primary text-theme-text", dot: "bg-theme-primary" },
  syncjelly: { bar: "bg-blue-500/25 border-blue-400 text-blue-200", dot: "bg-blue-400" },
  syncemby: { bar: "bg-green-500/25 border-green-400 text-green-200", dot: "bg-green-400" },
  syncsilo: { bar: "bg-emerald-500/25 border-emerald-400 text-emerald-200", dot: "bg-emerald-400" },
  backup: { bar: "bg-amber-500/25 border-amber-400 text-amber-200", dot: "bg-amber-400" },
  logoupdater: { bar: "bg-purple-500/25 border-purple-400 text-purple-200", dot: "bg-purple-400" },
  plexsync: { bar: "bg-amber-500/25 border-amber-500 text-amber-200", dot: "bg-amber-500" },
  pleximagecleanup: { bar: "bg-rose-500/25 border-rose-400 text-rose-200", dot: "bg-rose-400" },
  kometadefaults: { bar: "bg-cyan-500/25 border-cyan-400 text-cyan-200", dot: "bg-cyan-400" },
  dynamicoverlays: { bar: "bg-emerald-500/25 border-emerald-400 text-emerald-200", dot: "bg-emerald-400" },
  animetafill: { bar: "bg-pink-500/25 border-pink-400 text-pink-200", dot: "bg-pink-400" },
};

const HOUR_TICKS = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24];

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
  const [selectedItem, setSelectedItem] = useState(null);

  const todayParts = useMemo(() => getDatePartsInTimezone(new Date(), timezone), [timezone]);
  const todayKey = makeDateKey(todayParts);
  const anchorKey = makeDateKey(anchorParts);
  const isViewingToday = anchorKey === todayKey;
  const nowMinutes = todayParts.hour * 60 + todayParts.minute;

  const locale = i18n.language || undefined;

  const getModeLabel = (mode) =>
    modeConfigs[mode]?.label || t(`schedulerSettings.modes.${mode}`, mode);

  const getMonitorLabel = (id) =>
    t(`schedulerSettings.backgroundMonitors.items.${id}.name`, id);

  // 24h view data
  const dayData = useMemo(() => {
    const occs = getScheduleOccurrencesForDay(schedules, anchorParts, timezone, modeMetrics);
    const { overlaps, overlappingIds } = detectScheduleOverlaps(occs);
    const { items, laneCount } = assignSwimlanes(occs);
    const monitorData = getMonitorOccurrencesForDay(backgroundMonitors, anchorParts, timezone);
    const continuousMonitors = backgroundMonitors.filter(
      (m) => m.enabled && m.schedule_type === "continuous"
    );
    const totalSeconds = occs.reduce((sum, o) => sum + (o.effectiveDurationSeconds || 0), 0);
    return {
      items,
      laneCount,
      overlaps,
      overlappingIds,
      monitorTicks: monitorData.ticks,
      monitorBands: monitorData.bands,
      continuousMonitors,
      totalSeconds,
    };
  }, [schedules, backgroundMonitors, anchorParts, timezone, modeMetrics]);

  // Week matrix data
  const weekDays = useMemo(
    () => buildWeekMatrix(schedules, anchorParts, timezone, modeMetrics),
    [schedules, anchorParts, timezone, modeMetrics]
  );

  // Month matrix data
  const monthCells = useMemo(
    () => buildMonthMatrix(schedules, anchorParts.year, anchorParts.month - 1, timezone, modeMetrics),
    [schedules, anchorParts.year, anchorParts.month, timezone, modeMetrics]
  );

  const activeOverlapsCount = useMemo(() => {
    if (viewMode === "24h") return dayData.overlaps.length;
    if (viewMode === "week") return weekDays.reduce((s, d) => s + d.overlapCount, 0);
    return monthCells.reduce((s, c) => s + (c.inCurrentMonth ? c.overlapCount : 0), 0);
  }, [viewMode, dayData.overlaps.length, weekDays, monthCells]);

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
    setSelectedItem(null);
  };

  const resetToToday = () => {
    setAnchorParts(getDatePartsInTimezone(new Date(), timezone));
    setSelectedItem(null);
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
    // Monday-anchored 2024-01-01 is a Monday
    return Array.from({ length: 7 }, (_, idx) => {
      const d = new Date(Date.UTC(2024, 0, 1 + idx, 12, 0, 0));
      return d.toLocaleDateString(locale, { timeZone: "UTC", weekday: "short" });
    });
  }, [locale]);

  const drillIntoDay = (parts) => {
    setAnchorParts(parts);
    setViewMode("24h");
    setSelectedItem(null);
  };

  return (
    <div className="bg-theme-card rounded-xl border border-theme p-4 space-y-3 shadow-sm">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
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
                  setSelectedItem(null);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                  viewMode === tab.id
                    ? "bg-theme-primary text-white shadow-sm"
                    : "text-theme-muted hover:text-theme-text"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 bg-theme-bg border border-theme rounded-lg px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => navigateDate(-1)}
              className="p-1 text-theme-muted hover:text-theme-text rounded transition-colors"
              aria-label="Previous"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetToToday}
              className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                isViewingToday
                  ? "text-theme-primary"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              {t("schedulerSettings.timeline.today", "Today")}
            </button>
            <span className="text-xs font-medium text-theme-text px-1 min-w-[115px] text-center">
              {headerDateLabel}
            </span>
            <button
              type="button"
              onClick={() => navigateDate(1)}
              className="p-1 text-theme-muted hover:text-theme-text rounded transition-colors"
              aria-label="Next"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!schedulerEnabled && schedules.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-theme-muted">
              {t("schedulerSettings.timeline.schedulerPaused", "Scheduler paused (preview)")}
            </span>
          )}

          {activeOverlapsCount > 0 && (
            <span
              className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300"
              title={t("schedulerSettings.timeline.overlapHint", "Two or more scheduled runs overlap based on average duration")}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              {t("schedulerSettings.timeline.overlapsCount", {
                count: activeOverlapsCount,
                defaultValue: "{{count}} overlap(s)",
              })}
            </span>
          )}

          {viewMode === "24h" && (
            <button
              type="button"
              onClick={() => setShowMonitors((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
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

      {/* 24H VIEW */}
      {viewMode === "24h" && (
        <div className="space-y-2">
          <div className="relative bg-theme-bg border border-theme rounded-lg p-3 overflow-x-auto">
            <div className="min-w-[600px]">
              {/* Hour ruler */}
              <div className="relative h-5 border-b border-theme/70 mb-2">
                {HOUR_TICKS.map((hour) => (
                  <div
                    key={hour}
                    className="absolute top-0 text-[10px] font-mono text-theme-muted -translate-x-1/2 select-none"
                    style={{ left: `${(hour / 24) * 100}%` }}
                  >
                    {String(hour).padStart(2, "0")}
                  </div>
                ))}
              </div>

              {/* Scheduler track */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-theme-muted font-semibold">
                  <span>{t("schedulerSettings.schedules", "Schedules")}</span>
                  <span>
                    {dayData.items.length > 0
                      ? `${dayData.items.length} ${t("schedulerSettings.timeline.runs", "runs")} · ${t("schedulerSettings.timeline.avgTotal", "Ø total")}: ${formatDurationShort(dayData.totalSeconds) || "0s"}`
                      : t("schedulerSettings.timeline.noRunsOnDay", "No scheduled runs on this day")}
                  </span>
                </div>

                <div
                  className="relative rounded-md bg-theme-card/40 border border-theme/50"
                  style={{ height: `${Math.max(36, dayData.laneCount * 26 + 8)}px` }}
                >
                  {/* Vertical 2h gridlines */}
                  {HOUR_TICKS.slice(1, -1).map((hour) => (
                    <div
                      key={hour}
                      className="absolute top-0 bottom-0 w-px bg-theme-border/40 pointer-events-none"
                      style={{ left: `${(hour / 24) * 100}%` }}
                    />
                  ))}

                  {/* Current time line */}
                  {isViewingToday && (
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-red-400/80 z-20 pointer-events-none"
                      style={{ left: `${(nowMinutes / 1440) * 100}%` }}
                      title={`${t("schedulerSettings.timeline.now", "Now")}: ${formatMinutesHHMM(nowMinutes)}`}
                    >
                      <span className="absolute -top-1.5 -left-1 w-2.5 h-2.5 rounded-full bg-red-400" />
                    </div>
                  )}

                  {dayData.items.map((occ) => {
                    const colors = MODE_BAR_COLORS[occ.mode] || MODE_BAR_COLORS.normal;
                    const leftPct = (occ.startMin / 1440) * 100;
                    const widthPct = Math.max(1.6, ((occ.endMin - occ.startMin) / 1440) * 100);
                    const isOverlap = dayData.overlappingIds.has(occ.id);
                    const isSelected = selectedItem?.kind === "schedule" && selectedItem?.data?.id === occ.id;
                    const durText = formatDurationShort(occ.effectiveDurationSeconds);
                    const titleLabel = occ.schedule?.description || getModeLabel(occ.mode);

                    return (
                      <button
                        key={occ.id}
                        type="button"
                        onClick={() => setSelectedItem({ kind: "schedule", data: occ })}
                        onMouseEnter={() => setSelectedItem({ kind: "schedule", data: occ })}
                        className={`absolute h-5 rounded border text-[10px] font-medium px-1.5 flex items-center gap-1 truncate transition-all z-10 ${colors.bar} ${
                          !occ.measuredDuration ? "border-dashed opacity-85" : ""
                        } ${isOverlap ? "ring-1 ring-amber-400" : ""} ${
                          isSelected ? "ring-2 ring-white/70 scale-[1.02] z-20" : "hover:brightness-110"
                        } ${!schedulerEnabled ? "opacity-60" : ""}`}
                        style={{
                          left: `${Math.min(98.4, leftPct)}%`,
                          width: `${Math.min(100 - Math.min(98.4, leftPct), widthPct)}%`,
                          top: `${4 + occ.lane * 26}px`,
                        }}
                        title={`${occ.timeLabel} · ${titleLabel}${durText ? ` (~${durText})` : ""}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${colors.dot}`} />
                        <span className="truncate">
                          {occ.timeLabel} {titleLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Background Monitors track */}
              {showMonitors && backgroundMonitors.length > 0 && (
                <div className="space-y-1 mt-2.5 pt-2 border-t border-theme/50">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-theme-muted font-semibold">
                    <span>
                      {t("schedulerSettings.backgroundMonitors.trackTitle", "Background Monitors (Read-Only · Est.)")}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 normal-case font-normal">
                      {dayData.monitorBands.map((band) => (
                        <button
                          key={band.id}
                          type="button"
                          onClick={() => setSelectedItem({ kind: "monitor", data: band.monitor })}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 text-[10px] hover:bg-cyan-500/20"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
                          {getMonitorLabel(band.monitor.id)} · {formatIntervalShort(band.intervalMinutes)} ({band.countPerDay}×/d)
                        </button>
                      ))}
                      {dayData.continuousMonitors.map((mon) => (
                        <button
                          key={mon.id}
                          type="button"
                          onClick={() => setSelectedItem({ kind: "monitor", data: mon })}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[10px] hover:bg-emerald-500/20"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                          {getMonitorLabel(mon.id)} · {t("schedulerSettings.backgroundMonitors.continuous", "Continuous")}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative h-7 rounded-md bg-theme-card/30 border border-dashed border-theme/60">
                    {HOUR_TICKS.slice(1, -1).map((hour) => (
                      <div
                        key={hour}
                        className="absolute top-0 bottom-0 w-px bg-theme-border/30 pointer-events-none"
                        style={{ left: `${(hour / 24) * 100}%` }}
                      />
                    ))}
                    {isViewingToday && (
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-red-400/50 z-10 pointer-events-none"
                        style={{ left: `${(nowMinutes / 1440) * 100}%` }}
                      />
                    )}
                    {dayData.monitorTicks.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-[10px] text-theme-muted/70">
                        {dayData.monitorBands.length > 0 || dayData.continuousMonitors.length > 0
                          ? t("schedulerSettings.timeline.highFreqMonitorsOnly", "Continuous / sub-30m system loops shown above")
                          : t("schedulerSettings.timeline.noActiveIntervalMonitors", "No active interval monitors")}
                      </div>
                    ) : (
                      dayData.monitorTicks.map((tick) => {
                        const leftPct = (tick.startMin / 1440) * 100;
                        const widthPct = Math.max(0.8, (tick.durationMin / 1440) * 100);
                        const isSelected =
                          selectedItem?.kind === "monitor" && selectedItem?.data?.id === tick.monitor.id;
                        return (
                          <button
                            key={tick.id}
                            type="button"
                            onClick={() => setSelectedItem({ kind: "monitor", data: tick.monitor, tick })}
                            onMouseEnter={() => setSelectedItem({ kind: "monitor", data: tick.monitor, tick })}
                            className={`absolute top-1.5 bottom-1.5 rounded-sm bg-cyan-400/35 border border-cyan-400/70 hover:bg-cyan-400/60 transition-all ${
                              isSelected ? "ring-2 ring-cyan-300 z-20" : ""
                            }`}
                            style={{
                              left: `${Math.min(99, leftPct)}%`,
                              width: `${Math.min(100 - Math.min(99, leftPct), widthPct)}%`,
                            }}
                            title={`~${tick.timeLabel} · ${getMonitorLabel(tick.monitor.id)}`}
                          />
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Detail bar */}
          {selectedItem && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-theme-bg border border-theme text-xs">
              {selectedItem.kind === "schedule" ? (
                <>
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="font-mono font-semibold text-theme-primary">
                      {selectedItem.data.timeLabel}
                    </span>
                    <span className="font-semibold text-theme-text">
                      {getModeLabel(selectedItem.data.mode)}
                    </span>
                    {selectedItem.data.schedule?.description && (
                      <span className="text-theme-muted truncate max-w-[240px]">
                        — {selectedItem.data.schedule.description}
                      </span>
                    )}
                    <span className="text-theme-muted">
                      {t("schedulerSettings.timeline.lastDuration", "Last")}:{" "}
                      <strong className="text-theme-text">
                        {formatDurationShort(selectedItem.data.lastDurationSeconds) || "—"}
                      </strong>
                    </span>
                    <span className="text-theme-muted">
                      {t("schedulerSettings.timeline.avgDuration", "Ø")}:{" "}
                      <strong className="text-theme-text">
                        {selectedItem.data.avgDurationSeconds != null
                          ? formatDurationShort(selectedItem.data.avgDurationSeconds)
                          : `~${formatDurationShort(selectedItem.data.effectiveDurationSeconds)} (${t("schedulerSettings.timeline.estimated", "est.")})`}
                      </strong>
                    </span>
                    {selectedItem.data.runCount > 0 && (
                      <span className="text-theme-muted">
                        ({selectedItem.data.runCount}×)
                      </span>
                    )}
                    {dayData.overlappingIds.has(selectedItem.data.id) && (
                      <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {t("schedulerSettings.timeline.overlapDetected", "Overlaps another job")}
                      </span>
                    )}
                  </div>
                  {onEditSchedule && (
                    <button
                      type="button"
                      onClick={() => onEditSchedule(selectedItem.data.schedule, selectedItem.data.scheduleIndex)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-theme-card border border-theme hover:border-theme-primary text-theme-text text-[11px] transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      {t("common.edit", "Edit")}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px] font-semibold uppercase">
                      {t("schedulerSettings.backgroundMonitors.readOnlyBadge", "Read-Only")}
                    </span>
                    <span className="font-semibold text-theme-text">
                      {getMonitorLabel(selectedItem.data.id)}
                    </span>
                    {selectedItem.tick && (
                      <span className="font-mono text-cyan-300">~{selectedItem.tick.timeLabel}</span>
                    )}
                    <span className="text-theme-muted">
                      {selectedItem.data.interval_minutes
                        ? `${t("schedulerSettings.timeline.every", "Every")} ${formatIntervalShort(selectedItem.data.interval_minutes)}`
                        : t("schedulerSettings.backgroundMonitors.continuous", "Continuous")}
                    </span>
                    <span className="text-theme-muted">
                      {t("schedulerSettings.timeline.lastDuration", "Last")}:{" "}
                      <strong className="text-theme-text">
                        {formatDurationShort(selectedItem.data.last_duration_seconds) || "—"}
                      </strong>
                    </span>
                    <span className="text-theme-muted">
                      {t("schedulerSettings.timeline.avgDuration", "Ø")}:{" "}
                      <strong className="text-theme-text">
                        {formatDurationShort(selectedItem.data.avg_duration_seconds) || "—"}
                      </strong>
                    </span>
                  </div>
                  {selectedItem.data.config_path && (
                    <Link
                      to={selectedItem.data.config_path}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-theme-card border border-theme hover:border-theme-primary text-theme-primary text-[11px] transition-colors"
                    >
                      {t("schedulerSettings.backgroundMonitors.configure", "Configure")}
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* WEEK MATRIX */}
      {viewMode === "week" && (
        <div className="bg-theme-bg border border-theme rounded-lg p-3 overflow-x-auto">
          <div className="min-w-[680px] space-y-1">
            {/* Hour header */}
            <div className="grid grid-cols-[120px_repeat(24,minmax(0,1fr))] gap-0.5 text-[10px] font-mono text-theme-muted pb-1 border-b border-theme/70">
              <div className="font-sans font-semibold uppercase tracking-wider">
                {t("schedulerSettings.timeline.day", "Day")}
              </div>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="text-center">
                  {String(h).padStart(2, "0")}
                </div>
              ))}
            </div>

            {weekDays.map((day) => {
              const dObj = createDateFromYMD(day.dateParts.year, day.dateParts.month, day.dateParts.day);
              const dayName = dObj.toLocaleDateString(locale, { timeZone: "UTC", weekday: "short" });
              const dateShort = dObj.toLocaleDateString(locale, {
                timeZone: "UTC",
                day: "2-digit",
                month: "2-digit",
              });
              const totalDur = formatDurationShort(day.totalDurationSeconds);

              return (
                <div
                  key={day.dateKey}
                  className={`grid grid-cols-[120px_repeat(24,minmax(0,1fr))] gap-0.5 items-center rounded py-0.5 ${
                    day.isToday ? "bg-theme-primary/10" : "hover:bg-theme-hover/40"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => drillIntoDay(day.dateParts)}
                    className="flex flex-col text-left px-1.5 py-0.5 rounded hover:text-theme-primary transition-colors"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-theme-text">
                      <span>{dayName}</span>
                      <span className="text-[10px] font-normal text-theme-muted">{dateShort}</span>
                      {day.overlapCount > 0 && (
                        <AlertTriangle className="w-3 h-3 text-amber-400" />
                      )}
                    </div>
                    <span className="text-[10px] text-theme-muted">
                      {day.occurrences.length > 0
                        ? `${day.occurrences.length}× · ${totalDur || "0s"}`
                        : "—"}
                    </span>
                  </button>

                  {day.hours.map((bucket) => {
                    const count = bucket.items.length;
                    const tooltip = count > 0
                      ? bucket.items
                          .map(
                            (o) =>
                              `${o.timeLabel} ${o.schedule?.description || getModeLabel(o.mode)} (~${formatDurationShort(o.effectiveDurationSeconds)})`
                          )
                          .join("\n")
                      : `${String(bucket.hour).padStart(2, "0")}:00`;

                    return (
                      <button
                        key={bucket.hour}
                        type="button"
                        onClick={() => drillIntoDay(day.dateParts)}
                        title={tooltip}
                        className={`h-7 rounded-sm border flex flex-wrap items-center justify-center gap-0.5 p-0.5 transition-colors ${
                          bucket.hasOverlap
                            ? "border-amber-400/70 bg-amber-500/15"
                            : count > 0
                            ? "border-theme-primary/30 bg-theme-primary/10 hover:bg-theme-primary/20"
                            : "border-theme/40 bg-theme-card/40 hover:bg-theme-hover/50"
                        }`}
                      >
                        {bucket.items.slice(0, 3).map((item) => {
                          const colors = MODE_BAR_COLORS[item.mode] || MODE_BAR_COLORS.normal;
                          return <span key={item.id} className={`w-1.5 h-1.5 rounded-full ${colors.dot}`} />;
                        })}
                        {count > 3 && (
                          <span className="text-[8px] font-bold text-theme-text leading-none">
                            +{count - 3}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MONTH MATRIX */}
      {viewMode === "month" && (
        <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-1.5">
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

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => drillIntoDay(cell.dateParts)}
                  className={`min-h-[64px] p-1.5 rounded-md border text-left flex flex-col justify-between transition-all hover:border-theme-primary ${loadClasses} ${
                    !cell.inCurrentMonth ? "opacity-40" : ""
                  } ${cell.isToday ? "ring-1 ring-theme-primary" : ""}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`text-xs font-semibold ${
                        cell.isToday ? "text-theme-primary" : "text-theme-text"
                      }`}
                    >
                      {cell.dateParts.day}
                    </span>
                    <div className="flex items-center gap-1">
                      {cell.overlapCount > 0 && (
                        <AlertTriangle className="w-3 h-3 text-amber-400" />
                      )}
                      {totalDur && cell.occurrences.length > 0 && (
                        <span className="text-[9px] font-mono text-theme-muted">{totalDur}</span>
                      )}
                    </div>
                  </div>

                  {cell.occurrences.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {cell.occurrences.slice(0, 3).map((occ) => {
                        const colors = MODE_BAR_COLORS[occ.mode] || MODE_BAR_COLORS.normal;
                        return (
                          <span
                            key={occ.id}
                            className={`inline-flex items-center gap-1 px-1 py-0.2 rounded text-[9px] border truncate max-w-full ${colors.bar}`}
                            title={`${occ.timeLabel} ${getModeLabel(occ.mode)}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${colors.dot}`} />
                            <span className="truncate">{occ.timeLabel}</span>
                          </span>
                        );
                      })}
                      {cell.occurrences.length > 3 && (
                        <span className="text-[9px] text-theme-muted font-medium px-1">
                          +{cell.occurrences.length - 3}
                        </span>
                      )}
                    </div>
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
