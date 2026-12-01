import React, { useEffect } from "react";
import {
  Clock,
  Plus,
  Check,
  X,
  ChevronDown,
  Calendar,
  Grid,
  Zap,
  Trash2,
  AlertTriangle,
  RefreshCw,
  Download,
  Layers,
  Sparkles,
  Loader2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import MediaServerLogo from "./MediaServerLogo";
import SiloSupportNotice from "./SiloSupportNotice";
import { MODE_ACCENTS } from "./SchedulerTimeline";

const hours = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, "0"));
const minutes = Array.from({ length: 60 }, (_, i) => i.toString().padStart(2, "0"));
const QUICK_TIMES = ["00:00", "02:00", "06:00", "12:00", "18:00"];

const ScheduleFormModal = ({
  isOpen,
  onClose,
  onSubmit,
  isUpdating,
  editingIndex,
  runModes,
  modeConfigs,
  frequencies,
  months,
  daysOfWeek,
  intervalUnits,
  // Form values & setters
  newTime,
  setNewTime,
  selectedHour,
  setSelectedHour,
  selectedMinute,
  setSelectedMinute,
  newMode,
  setNewMode,
  frequency,
  setFrequency,
  dayOfWeek,
  setDayOfWeek,
  dayOfMonth,
  setDayOfMonth,
  newMonth,
  setNewMonth,
  intervalValue,
  setIntervalValue,
  intervalUnit,
  setIntervalUnit,
  newDescription,
  setNewDescription,
  // Logo updater
  logoLibrary,
  setLogoLibrary,
  logoLibraries,
  loadingLogoLibraries,
  fetchLogoLibraries,
  getActiveLogoServerName,
  logoForceReplace,
  setLogoForceReplace,
  logoExifCheck,
  setLogoExifCheck,
  logoRevert,
  setLogoRevert,
  isSiloConfigured,
  // Plex sync
  plexSyncLibrary,
  setPlexSyncLibrary,
  plexLibraries,
  loadingPlexLibraries,
  fetchPlexLibraries,
  plexSyncAssetTypes,
  setPlexSyncAssetTypes,
  // Plex image cleanup
  cleanupPath,
  setCleanupPath,
  cleanupAction,
  setCleanupAction,
  cleanupReadOnly,
  setCleanupReadOnly,
  cleanupSource,
  setCleanupSource,
  cleanupAge,
  setCleanupAge,
  cleanupRemovalConfirmed,
  setCleanupRemovalConfirmed,
}) => {
  const { t } = useTranslation();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toggleCalendarDay = (day) => {
    let selectedDays = String(dayOfMonth || "1").split(",").filter((d) => d !== "");
    const dayStr = day.toString();
    if (selectedDays.includes(dayStr)) {
      selectedDays = selectedDays.filter((d) => d !== dayStr);
    } else {
      selectedDays.push(dayStr);
    }
    setDayOfMonth(
      selectedDays.length > 0
        ? selectedDays.sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).join(",")
        : "1"
    );
  };

  const handleTimeSelect = (hour, minute) => {
    const h = String(hour ?? "00").padStart(2, "0");
    const m = String(minute ?? "00").padStart(2, "0");
    setNewTime(`${h}:${m}`);
    setSelectedHour(h);
    setSelectedMinute(m);
  };

  const isEditing = editingIndex !== null && editingIndex !== undefined;
  const activeModeCfg = modeConfigs[newMode] || {};
  const activeAccent = MODE_ACCENTS[newMode] || MODE_ACCENTS.normal;
  const activeModeLabel = runModes.find((m) => m.id === newMode)?.label || newMode;
  const activeFreqLabel = frequencies.find((f) => f.id === frequency)?.label || frequency;
  const displayHour = String(selectedHour || newTime?.split(":")[0] || "00").padStart(2, "0");
  const displayMinute = String(selectedMinute || newTime?.split(":")[1] || "00").padStart(2, "0");
  const displayTime = `${displayHour}:${displayMinute}`;

  const scheduleSummaryExtra =
    frequency === "weekly"
      ? daysOfWeek.find((d) => d.id === dayOfWeek)?.label
      : frequency === "monthly"
      ? months.find((m) => m.id === newMonth)?.label
      : frequency === "interval"
      ? `${intervalValue} ${intervalUnits.find((u) => u.id === intervalUnit)?.label || intervalUnit}`
      : null;

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4 overscroll-contain app-dialog-backdrop"
      onClick={onClose}
    >
      <div
        className="bg-theme-card border border-theme rounded-xl max-w-2xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col shadow-2xl overflow-hidden app-dialog-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TimePlanner Header */}
        <div className="bg-theme-bg border-b border-theme px-4 sm:px-5 py-3.5 rounded-t-xl flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${activeAccent.badge}`}
            >
              {activeModeCfg.logoServer ? (
                <MediaServerLogo server={activeModeCfg.logoServer} className="w-4 h-4" />
              ) : (
                React.createElement(activeModeCfg.icon || Clock, {
                  className: `w-4 h-4 ${activeAccent.text}`,
                })
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-theme-text truncate">
                {isEditing
                  ? t("schedulerSettings.editingSchedule", { number: editingIndex + 1 })
                  : t("schedulerSettings.modal.addTitle", "Add Schedule")}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-theme-muted mt-0.5">
                <span className={`font-mono font-semibold ${activeAccent.text}`}>
                  {displayTime}
                </span>
                <span>·</span>
                <span>
                  {activeFreqLabel}
                  {scheduleSummaryExtra ? ` (${scheduleSummaryExtra})` : ""}
                </span>
                <span>·</span>
                <span className="text-theme-text truncate">{activeModeLabel}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-theme-muted hover:text-theme-text transition-colors p-1.5 hover:bg-theme-hover rounded-lg shrink-0"
            aria-label={t("common.close", "Close")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form id="schedule-modal-form" onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 min-h-0 overscroll-contain">
            {newMode === "syncsilo" && <SiloSupportNotice enabled scope="mirror" />}
            {newMode === "logoupdater" && <SiloSupportNotice enabled={isSiloConfigured} scope="logos" />}

            {/* Section 1: Run Mode Selector Tiles (zero clipping, preserves mode colors) */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-theme-muted mb-2">
                {t("schedulerSettings.runMode", "Run Mode")}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {runModes.map((mode) => {
                  const mCfg = modeConfigs[mode.id] || {};
                  const accent = MODE_ACCENTS[mode.id] || MODE_ACCENTS.normal;
                  const isSelected = newMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      disabled={isUpdating}
                      title={mode.label}
                      onClick={() => setNewMode(mode.id)}
                      className={`px-2.5 py-2 rounded-lg border border-l-4 text-left transition-all flex items-center gap-2 disabled:opacity-50 ${
                        accent.borderL
                      } ${
                        isSelected
                          ? "bg-theme-bg border-theme-primary ring-1 ring-theme-primary text-theme-text shadow-sm"
                          : "bg-theme-bg/50 border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                      }`}
                    >
                      {mCfg.logoServer ? (
                        <MediaServerLogo server={mCfg.logoServer} className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        React.createElement(mCfg.icon || Clock, {
                          className: `w-3.5 h-3.5 shrink-0 ${accent.text}`,
                        })
                      )}
                      <span className="text-xs font-medium truncate flex-1">{mode.label}</span>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${accent.dot}`} />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 2: TimePlanner Schedule Block (Frequency + Time + Interval/Day/Month) */}
            <div className="p-3.5 bg-theme-bg/60 border border-theme rounded-xl space-y-3.5">
              {/* Frequency Segmented Pills */}
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-theme-muted mb-2">
                  {t("schedulerSettings.modal.frequencyLabel", "Frequency")}
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {frequencies.map((freq) => {
                    const selected = frequency === freq.id;
                    return (
                      <button
                        key={freq.id}
                        type="button"
                        disabled={isUpdating}
                        onClick={() => setFrequency(freq.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs border transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                          selected
                            ? "bg-theme-primary text-white border-theme-primary font-semibold"
                            : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                        }`}
                      >
                        <Calendar className="w-3 h-3 shrink-0" />
                        <span className="truncate">{freq.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Time Selector (Native 24h Hour:Minute + Quick Presets) */}
              <div className="pt-2 border-t border-theme/70">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-theme-muted mb-2">
                  {frequency === "interval"
                    ? t("schedulerSettings.modal.startTimeLabel", "Anchor / Start Time")
                    : t("schedulerSettings.modal.timeLabel", "Execution Time")}
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="inline-flex items-center gap-1.5 bg-theme-card border border-theme rounded-lg px-2.5 py-1.5 shrink-0 self-start">
                    <Clock className={`w-3.5 h-3.5 ${activeAccent.text} shrink-0`} />
                    <select
                      aria-label={t("schedulerSettings.hour", "Hour")}
                      value={displayHour}
                      disabled={isUpdating}
                      onChange={(e) => handleTimeSelect(e.target.value, displayMinute)}
                      className="bg-transparent text-sm font-mono font-semibold text-theme-text focus:outline-none cursor-pointer pr-1"
                    >
                      {hours.map((h) => (
                        <option key={h} value={h} className="bg-theme-card text-theme-text">
                          {h}
                        </option>
                      ))}
                    </select>
                    <span className="font-mono font-bold text-theme-muted">:</span>
                    <select
                      aria-label={t("schedulerSettings.minute", "Minute")}
                      value={displayMinute}
                      disabled={isUpdating}
                      onChange={(e) => handleTimeSelect(displayHour, e.target.value)}
                      className="bg-transparent text-sm font-mono font-semibold text-theme-text focus:outline-none cursor-pointer pl-1"
                    >
                      {minutes.map((m) => (
                        <option key={m} value={m} className="bg-theme-card text-theme-text">
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Quick Time Presets */}
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] uppercase tracking-wider text-theme-muted mr-1">
                      {t("schedulerSettings.modal.quickTimes", "Quick")}:
                    </span>
                    {QUICK_TIMES.map((preset) => {
                      const [ph, pm] = preset.split(":");
                      const isPresetActive = displayTime === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleTimeSelect(ph, pm)}
                          className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors disabled:opacity-50 ${
                            isPresetActive
                              ? "bg-theme-primary text-white border-theme-primary font-semibold"
                              : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Frequency-specific controls */}
              {frequency === "interval" && (
                <div className="pt-2 border-t border-theme/70">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-theme-muted mb-1.5">
                    {t("schedulerSettings.interval.every", "Every")}
                  </label>
                  <div className="flex items-center gap-2 max-w-xs">
                    <input
                      type="number"
                      min="1"
                      value={intervalValue}
                      disabled={isUpdating}
                      onChange={(e) => setIntervalValue(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className="w-24 px-3 py-2 bg-theme-card border border-theme rounded-lg text-sm font-mono text-theme-text focus:outline-none focus:ring-1 focus:ring-theme-primary"
                    />
                    <select
                      value={intervalUnit}
                      disabled={isUpdating}
                      onChange={(e) => setIntervalUnit(e.target.value)}
                      className="flex-1 px-3 py-2 bg-theme-card border border-theme rounded-lg text-sm text-theme-text focus:outline-none focus:ring-1 focus:ring-theme-primary"
                    >
                      {intervalUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {frequency === "weekly" && (
                <div className="pt-2 border-t border-theme/70">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-theme-muted mb-2">
                    {t("schedulerSettings.modal.dayOfWeekLabel", "Day of Week")}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {daysOfWeek.map((day) => {
                      const activeDay = dayOfWeek === day.id;
                      return (
                        <button
                          key={day.id}
                          type="button"
                          disabled={isUpdating}
                          onClick={() => setDayOfWeek(day.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors disabled:opacity-50 ${
                            activeDay
                              ? "bg-theme-primary text-white border-theme-primary font-semibold"
                              : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                          }`}
                        >
                          {day.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {frequency === "monthly" && (
                <div className="pt-2 border-t border-theme/70 space-y-3">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-theme-muted mb-1.5">
                      {t("schedulerSettings.modal.monthLabel", "Month")}
                    </label>
                    <div className="relative max-w-xs">
                      <select
                        value={newMonth}
                        disabled={isUpdating}
                        onChange={(e) => setNewMonth(e.target.value)}
                        className="w-full px-3 py-2 bg-theme-card border border-theme rounded-lg text-sm text-theme-text focus:outline-none focus:ring-1 focus:ring-theme-primary appearance-none pr-8"
                      >
                        {months.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-theme-muted pointer-events-none absolute right-2.5 top-2.5" />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-2 mb-2 text-xs font-medium text-theme-text">
                      <Grid className="w-3.5 h-3.5 text-theme-primary" />
                      {t("schedulerSettings.calendar.selectDays")}
                    </div>
                    <div className="grid grid-cols-7 sm:grid-cols-11 gap-1">
                      {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                        <button
                          key={day}
                          type="button"
                          disabled={isUpdating}
                          onClick={() => toggleCalendarDay(day)}
                          className={`h-8 rounded text-xs font-medium transition-colors border ${
                            String(dayOfMonth).split(",").includes(day.toString())
                              ? "bg-theme-primary text-white border-theme-primary"
                              : "bg-theme-card text-theme-muted border-theme hover:border-theme-primary"
                          }`}
                        >
                          {day}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[10px] text-theme-muted">{t("schedulerSettings.calendar.hint")}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Section 3: Description */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-theme-muted mb-1.5">
                {t("schedulerSettings.modal.descriptionLabel", "Description")}
              </label>
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder={t("schedulerSettings.descriptionPlaceholder")}
                disabled={isUpdating}
                className="w-full px-3.5 py-2 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text placeholder-theme-muted focus:outline-none focus:ring-1 focus:ring-theme-primary disabled:opacity-50"
              />
            </div>

            {/* Logo Updater Options */}
            {newMode === "logoupdater" && (
              <div className="space-y-3 p-3.5 bg-purple-500/5 border border-purple-500/20 rounded-lg">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-purple-300">
                      {t("schedulerSettings.logoUpdater.libraryLabel", { server: getActiveLogoServerName() })}
                    </label>
                    <button
                      type="button"
                      onClick={() => fetchLogoLibraries(true)}
                      disabled={loadingLogoLibraries}
                      className="flex items-center gap-1 text-[11px] text-purple-400/80 hover:text-purple-300 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingLogoLibraries ? "animate-spin" : ""}`} />
                      <span className="text-[10px]">{t("schedulerSettings.refresh")}</span>
                    </button>
                  </div>
                  <div className="relative">
                    <select
                      value={logoLibrary}
                      onChange={(e) => setLogoLibrary(e.target.value)}
                      disabled={loadingLogoLibraries}
                      className="w-full px-3 py-2 bg-theme-bg border border-theme rounded-md text-sm text-theme-text focus:outline-none focus:ring-1 focus:ring-purple-400 pr-8"
                    >
                      <option value="all">{t("schedulerSettings.allIncludedLibraries")}</option>
                      {logoLibraries.filter((lib) => !(typeof lib === "object" && lib.is_excluded)).length > 0 && (
                        <optgroup label={t("schedulerSettings.includedLibraries")}>
                          {logoLibraries
                            .filter((lib) => !(typeof lib === "object" && lib.is_excluded))
                            .map((lib) => {
                              const name = typeof lib === "string" ? lib : lib.name;
                              const type =
                                typeof lib === "object" && lib.type
                                  ? ` (${lib.type === "movie" || lib.type === "movies" ? t("schedulerSettings.libraryTypes.movies") : lib.type === "show" || lib.type === "tvshows" ? t("schedulerSettings.libraryTypes.tvShows") : lib.type})`
                                  : "";
                              return (
                                <option key={name} value={name}>
                                  {name}{type}
                                </option>
                              );
                            })}
                        </optgroup>
                      )}
                      {logoLibraries.filter((lib) => typeof lib === "object" && lib.is_excluded).length > 0 && (
                        <optgroup label={t("schedulerSettings.excludedInConfig")}>
                          {logoLibraries
                            .filter((lib) => typeof lib === "object" && lib.is_excluded)
                            .map((lib) => {
                              const name = typeof lib === "string" ? lib : lib.name;
                              const type =
                                typeof lib === "object" && lib.type
                                  ? ` (${lib.type === "movie" || lib.type === "movies" ? t("schedulerSettings.libraryTypes.movies") : lib.type === "show" || lib.type === "tvshows" ? t("schedulerSettings.libraryTypes.tvShows") : lib.type})`
                                  : "";
                              return (
                                <option key={name} value={name}>
                                  {name}{type} ({t("schedulerSettings.excluded")})
                                </option>
                              );
                            })}
                        </optgroup>
                      )}
                      {logoLibrary &&
                        logoLibrary !== "all" &&
                        !logoLibraries.some((lib) => (typeof lib === "string" ? lib : lib.name) === logoLibrary) && (
                          <option value={logoLibrary}>
                            {logoLibrary} ({t("schedulerSettings.configured")})
                          </option>
                        )}
                    </select>
                    <ChevronDown className="w-4 h-4 text-theme-muted pointer-events-none absolute right-2.5 top-2.5" />
                  </div>
                  <p className="text-[10px] text-theme-muted mt-1">{t("schedulerSettings.logoUpdater.allLibrariesHint")}</p>
                </div>

                <div className="flex flex-wrap items-center gap-5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={logoForceReplace}
                      onChange={(e) => setLogoForceReplace(e.target.checked)}
                      disabled={logoRevert}
                      className="w-4 h-4 rounded border-theme bg-theme-bg text-purple-500"
                    />
                    <span className={`text-xs ${logoRevert ? "text-theme-muted" : "text-theme-text"}`}>
                      {t("schedulerSettings.logoUpdater.forceReplace")}
                    </span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={logoExifCheck}
                      onChange={(e) => setLogoExifCheck(e.target.checked)}
                      disabled={logoRevert}
                      className="w-4 h-4 rounded border-theme bg-theme-bg text-purple-500"
                    />
                    <span className={`text-xs ${logoRevert ? "text-theme-muted" : "text-theme-text"}`}>
                      {t("schedulerSettings.logoUpdater.exifCheck")}
                    </span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={logoRevert}
                      onChange={(e) => setLogoRevert(e.target.checked)}
                      className="w-4 h-4 rounded border-theme bg-theme-bg text-purple-500"
                    />
                    <span className="text-xs text-theme-text">{t("schedulerSettings.logoUpdater.revertMode")}</span>
                  </label>
                </div>
              </div>
            )}

            {/* Plex Sync Options */}
            {newMode === "plexsync" && (
              <div className="flex flex-col gap-3 p-3.5 bg-amber-500/5 border border-amber-500/20 rounded-lg">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/20 pb-2">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-500" />
                    <span className="text-xs font-semibold text-amber-400">{t("schedulerSettings.plexSync.title")}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPlexSyncAssetTypes(["collection", "poster", "season", "titlecard", "background"])}
                      className="text-[11px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                    >
                      {t("schedulerSettings.plexSync.selectAll")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlexSyncAssetTypes(["collection"])}
                      className="text-[11px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                    >
                      {t("schedulerSettings.plexSync.collectionsOnly")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlexSyncAssetTypes([])}
                      className="text-[11px] px-2 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
                    >
                      {t("common.clear")}
                    </button>
                  </div>
                </div>

                <div className="flex items-start gap-2 p-2.5 bg-amber-500/10 border border-amber-500/30 rounded text-amber-200 text-[11px] leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-amber-300">{t("schedulerSettings.plexSync.warningTitle")}</span>{" "}
                    {t("schedulerSettings.plexSync.warningMessage")}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-medium text-amber-300">{t("schedulerSettings.plexSync.targetLibrary")}</label>
                      <button
                        type="button"
                        onClick={() => fetchPlexLibraries(true)}
                        disabled={loadingPlexLibraries}
                        className="flex items-center gap-1 text-[10px] text-amber-400/80 hover:text-amber-300 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${loadingPlexLibraries ? "animate-spin" : ""}`} />
                        <span>{t("schedulerSettings.refresh")}</span>
                      </button>
                    </div>
                    <div className="relative">
                      <select
                        value={plexSyncLibrary}
                        onChange={(e) => setPlexSyncLibrary(e.target.value)}
                        disabled={loadingPlexLibraries}
                        className="w-full px-3 py-2 bg-theme-bg border border-theme rounded-md text-xs text-theme-text pr-8"
                      >
                        <option value="all">{t("schedulerSettings.allIncludedLibraries")}</option>
                        {plexLibraries.filter((lib) => !(typeof lib === "object" && lib.is_excluded)).length > 0 && (
                          <optgroup label={t("schedulerSettings.includedLibraries")}>
                            {plexLibraries
                              .filter((lib) => !(typeof lib === "object" && lib.is_excluded))
                              .map((lib) => {
                                const name = typeof lib === "string" ? lib : lib.name;
                                const type =
                                  typeof lib === "object" && lib.type
                                    ? ` (${lib.type === "movie" ? t("schedulerSettings.libraryTypes.movies") : lib.type === "show" ? t("schedulerSettings.libraryTypes.tvShows") : lib.type})`
                                    : "";
                                return (
                                  <option key={name} value={name}>
                                    {name}{type}
                                  </option>
                                );
                              })}
                          </optgroup>
                        )}
                        {plexLibraries.filter((lib) => typeof lib === "object" && lib.is_excluded).length > 0 && (
                          <optgroup label={t("schedulerSettings.excludedInConfig")}>
                            {plexLibraries
                              .filter((lib) => typeof lib === "object" && lib.is_excluded)
                              .map((lib) => {
                                const name = typeof lib === "string" ? lib : lib.name;
                                const type =
                                  typeof lib === "object" && lib.type
                                    ? ` (${lib.type === "movie" ? t("schedulerSettings.libraryTypes.movies") : lib.type === "show" ? t("schedulerSettings.libraryTypes.tvShows") : lib.type})`
                                    : "";
                                return (
                                  <option key={name} value={name}>
                                    {name}{type} ({t("schedulerSettings.excluded")})
                                  </option>
                                );
                              })}
                          </optgroup>
                        )}
                        {plexSyncLibrary &&
                          plexSyncLibrary !== "all" &&
                          !plexLibraries.some((lib) => (typeof lib === "string" ? lib : lib.name) === plexSyncLibrary) && (
                            <option value={plexSyncLibrary}>
                              {plexSyncLibrary} ({t("schedulerSettings.configured")})
                            </option>
                          )}
                      </select>
                      <ChevronDown className="w-4 h-4 text-theme-muted pointer-events-none absolute right-2 top-2" />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-amber-300 mb-1.5">
                      {t("schedulerSettings.plexSync.assetTypes")}
                    </label>
                    <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                      {[
                        { id: "collection", label: t("schedulerSettings.plexSync.assetCollections") },
                        { id: "poster", label: t("schedulerSettings.plexSync.assetPosters") },
                        { id: "season", label: t("schedulerSettings.plexSync.assetSeasons") },
                        { id: "titlecard", label: t("schedulerSettings.plexSync.assetTitlecards") },
                        { id: "background", label: t("schedulerSettings.plexSync.assetBackgrounds") },
                      ].map((type) => {
                        const isChecked = plexSyncAssetTypes.includes(type.id);
                        return (
                          <label key={type.id} className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setPlexSyncAssetTypes([...plexSyncAssetTypes, type.id]);
                                } else {
                                  setPlexSyncAssetTypes(plexSyncAssetTypes.filter((x) => x !== type.id));
                                }
                              }}
                              className="w-3.5 h-3.5 rounded border-theme bg-theme-bg text-amber-500"
                            />
                            <span className={`text-xs ${isChecked ? "text-amber-200 font-medium" : "text-theme-muted"}`}>
                              {type.label}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Plex Image Cleanup */}
            {newMode === "pleximagecleanup" && (
              <section aria-label={t("schedulerSettings.cleanup.title")} className="border-t border-theme pt-3 space-y-2.5">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-theme-text">
                  <Trash2 className="w-4 h-4 text-rose-400" />
                  {t("schedulerSettings.cleanup.title")}
                </h3>
                <p className="text-xs text-theme-muted">{t("schedulerSettings.cleanup.description")}</p>
                <aside className="flex items-start gap-2 border-l-2 border-amber-500 pl-3 py-1.5 text-xs text-theme-muted">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                  <div className="space-y-1">
                    <p>{t("schedulerSettings.cleanup.requirements")}</p>
                    <a
                      href="https://fscorrupt.github.io/posterizarr/plex_image_cleanup/#configuration"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block text-theme-primary underline"
                    >
                      {t("schedulerSettings.cleanup.readWiki")}
                    </a>
                  </div>
                </aside>
                <label className="flex items-center justify-between gap-3 text-xs text-theme-text">
                  {t("schedulerSettings.cleanup.readOnly")}
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={t("schedulerSettings.cleanup.readOnly")}
                    checked={cleanupReadOnly}
                    onChange={(event) => {
                      setCleanupReadOnly(event.target.checked);
                      setCleanupRemovalConfirmed(false);
                      if (event.target.checked) setCleanupAction("report");
                    }}
                  />
                </label>
                <label className="block text-xs text-theme-muted">
                  {t("schedulerSettings.cleanup.dataDirectory")}
                  <input
                    aria-label={t("schedulerSettings.cleanup.dataDirectory")}
                    value={cleanupPath}
                    onChange={(event) => setCleanupPath(event.target.value)}
                    placeholder="/plex"
                    className="mt-1 w-full bg-theme-bg border border-theme rounded-lg p-2 text-sm text-theme-text"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="text-xs text-theme-muted">
                    {t("schedulerSettings.cleanup.action")}
                    <select
                      aria-label={t("schedulerSettings.cleanup.action")}
                      disabled={cleanupReadOnly}
                      value={cleanupReadOnly ? "report" : cleanupAction}
                      onChange={(event) => {
                        setCleanupAction(event.target.value);
                        setCleanupRemovalConfirmed(false);
                      }}
                      className="mt-1 w-full bg-theme-bg border border-theme rounded-lg p-2 text-xs text-theme-text disabled:opacity-60"
                    >
                      <option value="report">{t("schedulerSettings.cleanup.reportOnly")}</option>
                      <option value="quarantine">{t("schedulerSettings.cleanup.quarantine")}</option>
                      <option value="remove">{t("schedulerSettings.cleanup.permanentlyRemove")}</option>
                    </select>
                  </label>
                  <label className="text-xs text-theme-muted">
                    {t("schedulerSettings.cleanup.databaseSnapshot")}
                    <select
                      aria-label={t("schedulerSettings.cleanup.databaseSnapshot")}
                      value={cleanupSource}
                      onChange={(event) => setCleanupSource(event.target.value)}
                      className="mt-1 w-full bg-theme-bg border border-theme rounded-lg p-2 text-xs text-theme-text"
                    >
                      <option value="plex">{t("schedulerSettings.cleanup.plexApiExport")}</option>
                      <option value="local">{t("schedulerSettings.cleanup.localDatabase")}</option>
                    </select>
                  </label>
                  <label className="text-xs text-theme-muted">
                    {t("schedulerSettings.cleanup.minimumAge")}
                    <input
                      aria-label={t("schedulerSettings.cleanup.minimumAge")}
                      type="number"
                      min="1"
                      max="3650"
                      step="1"
                      value={cleanupAge}
                      onChange={(event) => setCleanupAge(event.target.value)}
                      className="mt-1 w-full bg-theme-bg border border-theme rounded-lg p-2 text-xs text-theme-text"
                    />
                  </label>
                </div>
                {!cleanupReadOnly && cleanupAction === "remove" && (
                  <label className="flex items-start gap-2 text-xs text-rose-400">
                    <input
                      type="checkbox"
                      checked={cleanupRemovalConfirmed}
                      onChange={(event) => setCleanupRemovalConfirmed(event.target.checked)}
                      className="mt-0.5"
                    />
                    {t("schedulerSettings.cleanup.confirmPermanentRemoval")}
                  </label>
                )}
                <div className="text-[11px] text-theme-muted">
                  <a
                    href="https://github.com/Kometa-Team/ImageMaid"
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    {t("schedulerSettings.cleanup.inspiredByImageMaid")}
                  </a>
                </div>
              </section>
            )}

            {newMode === "kometadefaults" && (
              <div className="p-3 bg-cyan-500/10 border border-cyan-500/30 rounded-lg space-y-1">
                <div className="flex items-center gap-2 text-cyan-400 font-semibold text-xs">
                  <Download className="w-4 h-4" />
                  {t("schedulerSettings.modeDescriptions.overlayDefaultsTitle")}
                </div>
                <p className="text-xs text-theme-muted leading-relaxed">
                  {t("schedulerSettings.modeDescriptions.overlayDefaultsDescription")}{" "}
                  <span className="text-cyan-300 font-mono">Overlayfiles/dynamic_overlays/defaults/</span>
                  {t("schedulerSettings.modeDescriptions.overlayDefaultsSuffix")}
                </p>
              </div>
            )}

            {newMode === "dynamicoverlays" && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg space-y-1">
                <div className="flex items-center gap-2 text-emerald-400 font-semibold text-xs">
                  <Layers className="w-4 h-4" />
                  {t("schedulerSettings.modeDescriptions.dynamicOverlaysTitle")}
                </div>
                <p className="text-xs text-theme-muted leading-relaxed">
                  {t("schedulerSettings.modeDescriptions.dynamicOverlaysDescription")}
                </p>
              </div>
            )}

            {newMode === "animetafill" && (
              <div className="p-3 bg-pink-500/10 border border-pink-500/30 rounded-lg space-y-1">
                <div className="flex items-center gap-2 text-pink-400 font-semibold text-xs">
                  <Sparkles className="w-4 h-4" />
                  {t("schedulerSettings.modeDescriptions.aniMetaFillTitle")}
                </div>
                <p className="text-xs text-theme-muted leading-relaxed">
                  {t("schedulerSettings.modeDescriptions.aniMetaFillDescription")}{" "}
                  <span className="text-pink-300 font-mono">Overlayfiles/dynamic_overlays/configs/anime_overlays.yml</span>.
                </p>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="bg-theme-bg px-5 py-3 rounded-b-xl flex items-center justify-end gap-2.5 border-t border-theme shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isUpdating}
              className="px-4 py-2 bg-theme-card border border-theme hover:bg-theme-hover text-theme-muted hover:text-theme-text rounded-lg text-sm font-medium transition-colors"
            >
              {t("common.cancel", "Cancel")}
            </button>
            <button
              type="submit"
              disabled={isUpdating}
              className={`flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-semibold transition-all shadow-sm disabled:opacity-50 ${
                isEditing
                  ? "bg-amber-500 hover:bg-amber-600 text-black"
                  : "bg-theme-primary hover:opacity-90 text-white"
              }`}
            >
              {isUpdating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isEditing ? (
                <Check className="w-4 h-4" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>{isEditing ? t("common.save", "Save") : t("schedulerSettings.add", "Add")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ScheduleFormModal;
