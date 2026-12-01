import React, { useEffect, useRef, useState } from "react";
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

const hours = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, "0"));
const minutes = Array.from({ length: 60 }, (_, i) => i.toString().padStart(2, "0"));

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

  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [modeDropdownOpen, setModeDropdownOpen] = useState(false);
  const [freqDropdownOpen, setFreqDropdownOpen] = useState(false);
  const [monthDropdownOpen, setMonthDropdownOpen] = useState(false);

  const timePickerRef = useRef(null);
  const modeDropdownRef = useRef(null);
  const freqDropdownRef = useRef(null);
  const monthDropdownRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    const handleClickOutside = (event) => {
      if (timePickerRef.current && !timePickerRef.current.contains(event.target)) setTimePickerOpen(false);
      if (modeDropdownRef.current && !modeDropdownRef.current.contains(event.target)) setModeDropdownOpen(false);
      if (freqDropdownRef.current && !freqDropdownRef.current.contains(event.target)) setFreqDropdownOpen(false);
      if (monthDropdownRef.current && !monthDropdownRef.current.contains(event.target)) setMonthDropdownOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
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
    setNewTime(`${hour}:${minute}`);
    setSelectedHour(hour);
    setSelectedMinute(minute);
    setTimePickerOpen(false);
  };

  const isEditing = editingIndex !== null && editingIndex !== undefined;

  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4 overscroll-contain app-dialog-backdrop"
      onClick={onClose}
    >
      <div
        className="bg-theme-card border border-theme-primary rounded-xl max-w-2xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col shadow-2xl overflow-hidden app-dialog-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-theme-primary px-5 py-3.5 rounded-t-xl flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 text-white">
            <Clock className="w-5 h-5" />
            <h3 className="text-base sm:text-lg font-bold">
              {isEditing
                ? t("schedulerSettings.editingSchedule", { number: editingIndex + 1 })
                : t("schedulerSettings.modal.addTitle", "Add Schedule")}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white transition-all p-1 hover:bg-white/10 rounded"
            aria-label={t("common.close", "Close")}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form id="schedule-modal-form" onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 min-h-0 overscroll-contain">
            {newMode === "syncsilo" && <SiloSupportNotice enabled scope="mirror" />}
            {newMode === "logoupdater" && <SiloSupportNotice enabled={isSiloConfigured} scope="logos" />}

            {/* Row 1: Mode & Frequency */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative" ref={modeDropdownRef}>
                <label className="block text-xs font-medium text-theme-muted mb-1">
                  {t("schedulerSettings.runMode", "Run Mode")}
                </label>
                <button
                  type="button"
                  onClick={() => !isUpdating && setModeDropdownOpen((v) => !v)}
                  disabled={isUpdating}
                  className="w-full px-3.5 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text hover:bg-theme-hover hover:border-theme-primary/50 focus:outline-none focus:ring-2 focus:ring-theme-primary disabled:opacity-50 transition-all flex items-center justify-between"
                >
                  <div className="flex items-center gap-2 truncate">
                    {modeConfigs[newMode]?.logoServer
                      ? <MediaServerLogo server={modeConfigs[newMode].logoServer} className="w-4 h-4 shrink-0" />
                      : React.createElement(modeConfigs[newMode]?.icon || Clock, {
                          className: `w-4 h-4 shrink-0 ${modeConfigs[newMode]?.color || "text-theme-primary"}`,
                        })}
                    <span className="truncate">{runModes.find((m) => m.id === newMode)?.label}</span>
                  </div>
                  <ChevronDown className={`w-4 h-4 text-theme-muted transition-transform shrink-0 ${modeDropdownOpen ? "rotate-180" : ""}`} />
                </button>
                {modeDropdownOpen && !isUpdating && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-1.5 bg-theme-card border border-theme-primary rounded-lg shadow-xl max-h-60 overflow-y-auto">
                    {runModes.map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          setNewMode(mode.id);
                          setModeDropdownOpen(false);
                        }}
                        className={`w-full px-3.5 py-2.5 text-sm transition-all text-left flex items-center gap-2.5 ${
                          newMode === mode.id
                            ? "bg-theme-primary text-white"
                            : "text-theme-text hover:bg-theme-hover hover:text-theme-primary"
                        }`}
                      >
                        {modeConfigs[mode.id]?.logoServer
                          ? <MediaServerLogo server={modeConfigs[mode.id].logoServer} className="w-4 h-4 shrink-0" />
                          : React.createElement(modeConfigs[mode.id].icon, { className: "w-4 h-4 shrink-0" })}
                        <span>{mode.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative" ref={freqDropdownRef}>
                <label className="block text-xs font-medium text-theme-muted mb-1">
                  {t("schedulerSettings.modal.frequencyLabel", "Frequency")}
                </label>
                <button
                  type="button"
                  onClick={() => !isUpdating && setFreqDropdownOpen((v) => !v)}
                  disabled={isUpdating}
                  className="w-full px-3.5 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text hover:bg-theme-hover hover:border-theme-primary/50 focus:outline-none focus:ring-2 focus:ring-theme-primary disabled:opacity-50 transition-all flex items-center justify-between"
                >
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-theme-primary" />
                    <span>{frequencies.find((f) => f.id === frequency)?.label}</span>
                  </div>
                  <ChevronDown className={`w-4 h-4 text-theme-muted transition-transform ${freqDropdownOpen ? "rotate-180" : ""}`} />
                </button>
                {freqDropdownOpen && !isUpdating && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-1.5 bg-theme-card border border-theme-primary rounded-lg shadow-xl max-h-60 overflow-y-auto">
                    {frequencies.map((freq) => (
                      <button
                        key={freq.id}
                        type="button"
                        onClick={() => {
                          setFrequency(freq.id);
                          setFreqDropdownOpen(false);
                        }}
                        className={`w-full px-3.5 py-2.5 text-sm transition-all text-left ${
                          frequency === freq.id
                            ? "bg-theme-primary text-white"
                            : "text-theme-text hover:bg-theme-hover hover:text-theme-primary"
                        }`}
                      >
                        {freq.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Row 2: Time & Frequency-specific inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative" ref={timePickerRef}>
                <label className="block text-xs font-medium text-theme-muted mb-1">
                  {frequency === "interval"
                    ? t("schedulerSettings.modal.startTimeLabel", "Anchor / Start Time")
                    : t("schedulerSettings.modal.timeLabel", "Execution Time")}
                </label>
                <button
                  type="button"
                  onClick={() => !isUpdating && setTimePickerOpen((v) => !v)}
                  disabled={isUpdating}
                  className="w-full px-3.5 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text hover:bg-theme-hover hover:border-theme-primary/50 focus:outline-none focus:ring-2 focus:ring-theme-primary disabled:opacity-50 transition-all flex items-center justify-between"
                >
                  <span className={newTime ? "font-mono" : "text-theme-muted"}>
                    {newTime || t("schedulerSettings.timePlaceholder")}
                  </span>
                  <Clock className="w-4 h-4 text-theme-muted" />
                </button>
                {timePickerOpen && !isUpdating && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-1.5 bg-theme-card border border-theme-primary rounded-lg shadow-xl">
                    <div className="flex divide-x divide-theme">
                      <div className="flex-1 max-h-56 overflow-y-auto">
                        <div className="sticky top-0 bg-theme-card border-b border-theme px-3 py-1.5 text-xs font-semibold text-theme-primary">
                          {t("schedulerSettings.hour")}
                        </div>
                        {hours.map((hour) => (
                          <button
                            key={hour}
                            type="button"
                            onClick={() => handleTimeSelect(hour, selectedMinute)}
                            className={`w-full px-3 py-1.5 text-sm transition-all text-center ${
                              selectedHour === hour
                                ? "bg-theme-primary text-white"
                                : "text-theme-text hover:bg-theme-hover hover:text-theme-primary"
                            }`}
                          >
                            {hour}
                          </button>
                        ))}
                      </div>
                      <div className="flex-1 max-h-56 overflow-y-auto">
                        <div className="sticky top-0 bg-theme-card border-b border-theme px-3 py-1.5 text-xs font-semibold text-theme-primary">
                          {t("schedulerSettings.minute")}
                        </div>
                        {minutes.map((minute) => (
                          <button
                            key={minute}
                            type="button"
                            onClick={() => handleTimeSelect(selectedHour, minute)}
                            className={`w-full px-3 py-1.5 text-sm transition-all text-center ${
                              selectedMinute === minute
                                ? "bg-theme-primary text-white"
                                : "text-theme-text hover:bg-theme-hover hover:text-theme-primary"
                            }`}
                          >
                            {minute}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {frequency === "interval" && (
                <div>
                  <label className="block text-xs font-medium text-theme-muted mb-1">
                    {t("schedulerSettings.interval.every", "Every")}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min="1"
                      value={intervalValue}
                      onChange={(e) => setIntervalValue(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className="w-24 px-3 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text focus:outline-none focus:ring-2 focus:ring-theme-primary"
                    />
                    <select
                      value={intervalUnit}
                      onChange={(e) => setIntervalUnit(e.target.value)}
                      className="flex-1 px-3 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text focus:outline-none focus:ring-2 focus:ring-theme-primary"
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
                <div>
                  <label className="block text-xs font-medium text-theme-muted mb-1">
                    {t("schedulerSettings.modal.dayOfWeekLabel", "Day of Week")}
                  </label>
                  <select
                    value={dayOfWeek}
                    onChange={(e) => setDayOfWeek(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text focus:outline-none focus:ring-2 focus:ring-theme-primary"
                  >
                    {daysOfWeek.map((day) => (
                      <option key={day.id} value={day.id}>
                        {day.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {frequency === "monthly" && (
                <div className="relative" ref={monthDropdownRef}>
                  <label className="block text-xs font-medium text-theme-muted mb-1">
                    {t("schedulerSettings.modal.monthLabel", "Month")}
                  </label>
                  <button
                    type="button"
                    onClick={() => !isUpdating && setMonthDropdownOpen((v) => !v)}
                    disabled={isUpdating}
                    className="w-full px-3.5 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text hover:bg-theme-hover hover:border-theme-primary/50 focus:outline-none focus:ring-2 focus:ring-theme-primary flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-theme-primary" />
                      <span>{months.find((m) => m.id === newMonth)?.label}</span>
                    </div>
                    <ChevronDown className={`w-4 h-4 text-theme-muted transition-transform ${monthDropdownOpen ? "rotate-180" : ""}`} />
                  </button>
                  {monthDropdownOpen && !isUpdating && (
                    <div className="absolute z-50 left-0 right-0 top-full mt-1.5 bg-theme-card border border-theme-primary rounded-lg shadow-xl max-h-56 overflow-y-auto">
                      {months.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setNewMonth(m.id);
                            setMonthDropdownOpen(false);
                          }}
                          className={`w-full px-3.5 py-2 text-sm text-left transition-all ${
                            newMonth === m.id
                              ? "bg-theme-primary text-white"
                              : "text-theme-text hover:bg-theme-hover hover:text-theme-primary"
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {frequency === "daily" && (
                <div>
                  <label className="block text-xs font-medium text-theme-muted mb-1">
                    {t("schedulerSettings.modal.descriptionLabel", "Description")}
                  </label>
                  <input
                    type="text"
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    placeholder={t("schedulerSettings.descriptionPlaceholder")}
                    disabled={isUpdating}
                    className="w-full px-3.5 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text placeholder-theme-muted focus:outline-none focus:ring-2 focus:ring-theme-primary disabled:opacity-50"
                  />
                </div>
              )}
            </div>

            {frequency !== "daily" && (
              <div>
                <label className="block text-xs font-medium text-theme-muted mb-1">
                  {t("schedulerSettings.modal.descriptionLabel", "Description")}
                </label>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder={t("schedulerSettings.descriptionPlaceholder")}
                  disabled={isUpdating}
                  className="w-full px-3.5 py-2.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text placeholder-theme-muted focus:outline-none focus:ring-2 focus:ring-theme-primary disabled:opacity-50"
                />
              </div>
            )}

            {/* Calendar Day Picker for Monthly */}
            {frequency === "monthly" && (
              <div className="p-3 bg-theme-bg border border-theme rounded-lg">
                <div className="flex items-center gap-2 mb-2 text-xs font-medium text-theme-text">
                  <Grid className="w-3.5 h-3.5 text-theme-primary" />
                  {t("schedulerSettings.calendar.selectDays")}
                </div>
                <div className="grid grid-cols-7 sm:grid-cols-11 gap-1">
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleCalendarDay(day)}
                      className={`h-8 rounded text-xs font-medium transition-all border ${
                        String(dayOfMonth).split(",").includes(day.toString())
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-card text-theme-muted border-theme hover:border-theme-primary/50"
                      }`}
                    >
                      {day}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[10px] text-theme-muted">{t("schedulerSettings.calendar.hint")}</p>
              </div>
            )}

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
                  : "bg-theme-primary hover:bg-theme-primary/90 text-white"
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
