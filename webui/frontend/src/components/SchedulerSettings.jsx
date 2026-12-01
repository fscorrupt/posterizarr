import React, { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Clock,
  Plus,
  Trash2,
  Power,
  RefreshCw,
  Play,
  Calendar,
  AlertCircle,
  Loader2,
  Zap,
  ChevronDown,
  Database,
  Grid,
  Activity,
  Pencil,
  Download,
  Layers,
  Sparkles,
  FileText,
  ExternalLink,
  Info,
  X,
  Radio,
} from "lucide-react";
import { useToast } from "../context/ToastContext";
import ConfirmDialog from "./ConfirmDialog";
import { formatDateTimeInTimezone, sortSchedulesByTime } from "../utils/timeUtils";
import {
  canonicalizeMode,
  formatDurationShort,
  formatIntervalShort,
} from "../utils/schedulerTimeline";
import WorkspaceHeader from "./WorkspaceHeader";
import SiloSupportNotice from "./SiloSupportNotice";
import MediaServerLogo from "./MediaServerLogo";
import SchedulerTimeline from "./SchedulerTimeline";
import ScheduleFormModal from "./ScheduleFormModal";

const API_URL = "/api";

const waitForLogFile = async (logFileName, maxAttempts = 30, delayMs = 200) => {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const response = await fetch(`${API_URL}/logs/${logFileName}/exists`);
      const data = await response.json();
      if (data.exists) return true;
    } catch {
      // continue polling
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return false;
};

const SchedulerSettings = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { showSuccess, showError } = useToast();

  const [config, setConfig] = useState(null);
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [timezone, setTimezone] = useState("Europe/Berlin");
  const [isUpdating, setIsUpdating] = useState(false);
  const [clearAllConfirm, setClearAllConfirm] = useState(false);

  // Modal & Form State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);
  const [newTime, setNewTime] = useState("");
  const [selectedHour, setSelectedHour] = useState("00");
  const [selectedMinute, setSelectedMinute] = useState("00");
  const [newDescription, setNewDescription] = useState("");
  const [newMode, setNewMode] = useState("normal");
  const [frequency, setFrequency] = useState("daily");
  const [dayOfWeek, setDayOfWeek] = useState("mon");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [newMonth, setNewMonth] = useState("*");
  const [intervalValue, setIntervalValue] = useState(1);
  const [intervalUnit, setIntervalUnit] = useState("hours");

  // Mode-specific options
  const [logoLibrary, setLogoLibrary] = useState("all");
  const [logoForceReplace, setLogoForceReplace] = useState(false);
  const [logoExifCheck, setLogoExifCheck] = useState(false);
  const [logoRevert, setLogoRevert] = useState(false);
  const [plexSyncLibrary, setPlexSyncLibrary] = useState("all");
  const [cleanupPath, setCleanupPath] = useState("");
  const [cleanupAction, setCleanupAction] = useState("report");
  const [cleanupReadOnly, setCleanupReadOnly] = useState(true);
  const [cleanupSource, setCleanupSource] = useState("plex");
  const [cleanupAge, setCleanupAge] = useState(7);
  const [cleanupRemovalConfirmed, setCleanupRemovalConfirmed] = useState(false);
  const [plexSyncAssetTypes, setPlexSyncAssetTypes] = useState([
    "collection", "poster", "season", "titlecard", "background",
  ]);

  // Config & Libraries
  const [appConfig, setAppConfig] = useState(null);
  const [serverStatus, setServerStatus] = useState(null);
  const [logoLibraries, setLogoLibraries] = useState([]);
  const [loadingLogoLibraries, setLoadingLogoLibraries] = useState(false);
  const [plexLibraries, setPlexLibraries] = useState([]);
  const [loadingPlexLibraries, setLoadingPlexLibraries] = useState(false);

  // UI Toggles
  const [timezoneDropdownOpen, setTimezoneDropdownOpen] = useState(false);
  const timezoneDropdownRef = useRef(null);
  const [showAllMonitors, setShowAllMonitors] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(() => {
    try {
      return localStorage.getItem("scheduler_container_notice_dismissed") === "true";
    } catch {
      return false;
    }
  });

  const toggleNoticeDismissed = (dismiss) => {
    setNoticeDismissed(dismiss);
    try {
      localStorage.setItem("scheduler_container_notice_dismissed", dismiss ? "true" : "false");
    } catch {
      // ignore storage errors
    }
  };

  const isPlexConfigured = () => {
    if (serverStatus && serverStatus.plex !== undefined) return Boolean(serverStatus.plex);
    if (!appConfig) return true;
    const isFlat = Boolean(appConfig.using_flat_structure);
    const usePlex = isFlat ? appConfig.UsePlex : appConfig.PlexPart?.UsePlex;
    const plexUrl = isFlat ? appConfig.PlexUrl : appConfig.PlexPart?.PlexUrl;
    return (String(usePlex).toLowerCase() === "true" || usePlex === true) && Boolean(plexUrl);
  };

  const isJellyfinConfigured = () => {
    if (serverStatus && serverStatus.jellyfin !== undefined) return Boolean(serverStatus.jellyfin);
    if (!appConfig) return true;
    const isFlat = Boolean(appConfig.using_flat_structure);
    const useJelly = isFlat ? appConfig.UseJellyfin : appConfig.JellyfinPart?.UseJellyfin;
    const jellyUrl = isFlat ? appConfig.JellyfinUrl : appConfig.JellyfinPart?.JellyfinUrl;
    return (String(useJelly).toLowerCase() === "true" || useJelly === true) && Boolean(jellyUrl);
  };

  const isEmbyConfigured = () => {
    if (serverStatus && serverStatus.emby !== undefined) return Boolean(serverStatus.emby);
    if (!appConfig) return true;
    const isFlat = Boolean(appConfig.using_flat_structure);
    const useEmby = isFlat ? appConfig.UseEmby : appConfig.EmbyPart?.UseEmby;
    const embyUrl = isFlat ? appConfig.EmbyUrl : appConfig.EmbyPart?.EmbyUrl;
    return (String(useEmby).toLowerCase() === "true" || useEmby === true) && Boolean(embyUrl);
  };

  const isSiloConfigured = () => {
    if (!appConfig) return false;
    return (
      String(appConfig.UseSilo ?? appConfig.SiloPart?.UseSilo).toLowerCase() === "true" &&
      Boolean(appConfig.SiloUrl || appConfig.SiloPart?.SiloUrl)
    );
  };

  const canMirrorSilo = () =>
    isSiloConfigured() &&
    Boolean((appConfig?.PlexUrl || appConfig?.PlexPart?.PlexUrl) && (appConfig?.PlexToken || appConfig?.ApiPart?.PlexToken));

  const isAnyServerConfigured = () =>
    isPlexConfigured() || isJellyfinConfigured() || isEmbyConfigured() || isSiloConfigured();

  const getActiveLogoServerType = () => {
    if (isSiloConfigured()) return "silo";
    if (isPlexConfigured()) return "plex";
    if (isJellyfinConfigured()) return "jellyfin";
    if (isEmbyConfigured()) return "emby";
    return "plex";
  };

  const getActiveLogoServerName = () => {
    const type = getActiveLogoServerType();
    if (type === "silo") return t("silo.name");
    if (type === "plex") return "Plex";
    if (type === "jellyfin") return "Jellyfin";
    if (type === "emby") return "Emby";
    return "Media Server";
  };

  const fetchLogoLibraries = async (forceRefresh = false) => {
    setLoadingLogoLibraries(true);
    try {
      const serverType = getActiveLogoServerType();
      const url = forceRefresh
        ? `${API_URL}/libraries/${serverType}/cached?refresh=true`
        : `${API_URL}/libraries/${serverType}/cached`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.success && Array.isArray(data.libraries)) {
        setLogoLibraries(data.libraries);
      }
    } catch (err) {
      console.error("Error fetching logo libraries:", err);
    } finally {
      setLoadingLogoLibraries(false);
    }
  };

  const fetchPlexLibraries = async (forceRefresh = false) => {
    setLoadingPlexLibraries(true);
    try {
      const url = forceRefresh
        ? `${API_URL}/libraries/plex/cached?refresh=true`
        : `${API_URL}/libraries/plex/cached`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.success && Array.isArray(data.libraries)) {
        setPlexLibraries(data.libraries);
      }
    } catch (err) {
      console.error("Error fetching Plex libraries:", err);
    } finally {
      setLoadingPlexLibraries(false);
    }
  };

  const frequencies = [
    { id: "daily", label: t("schedulerSettings.frequencies.daily") },
    { id: "weekly", label: t("schedulerSettings.frequencies.weekly") },
    { id: "monthly", label: t("schedulerSettings.frequencies.monthly") },
    { id: "interval", label: t("schedulerSettings.frequencies.interval") },
  ];

  const months = [
    { id: "*", label: t("schedulerSettings.months.every") },
    { id: "1", label: t("schedulerSettings.months.january") },
    { id: "2", label: t("schedulerSettings.months.february") },
    { id: "3", label: t("schedulerSettings.months.march") },
    { id: "4", label: t("schedulerSettings.months.april") },
    { id: "5", label: t("schedulerSettings.months.may") },
    { id: "6", label: t("schedulerSettings.months.june") },
    { id: "7", label: t("schedulerSettings.months.july") },
    { id: "8", label: t("schedulerSettings.months.august") },
    { id: "9", label: t("schedulerSettings.months.september") },
    { id: "10", label: t("schedulerSettings.months.october") },
    { id: "11", label: t("schedulerSettings.months.november") },
    { id: "12", label: t("schedulerSettings.months.december") },
  ];

  const daysOfWeek = [
    { id: "mon", label: t("schedulerSettings.days.mon") },
    { id: "tue", label: t("schedulerSettings.days.tue") },
    { id: "wed", label: t("schedulerSettings.days.wed") },
    { id: "thu", label: t("schedulerSettings.days.thu") },
    { id: "fri", label: t("schedulerSettings.days.fri") },
    { id: "sat", label: t("schedulerSettings.days.sat") },
    { id: "sun", label: t("schedulerSettings.days.sun") },
  ];

  const intervalUnits = [
    { id: "hours", label: t("schedulerSettings.interval.hours") },
    { id: "days", label: t("schedulerSettings.interval.days") },
    { id: "weeks", label: t("schedulerSettings.interval.weeks") },
  ];

  const timezones = [
    "UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
    "America/Los_Angeles", "America/Anchorage", "America/Honolulu", "America/Boise",
    "America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg",
    "America/Halifax", "America/St_Johns", "America/Mexico_City", "America/Sao_Paulo",
    "America/Buenos_Aires", "America/Bogota", "America/Lima", "America/Santiago",
    "Europe/London", "Europe/Dublin", "Europe/Paris", "Europe/Berlin", "Europe/Amsterdam",
    "Europe/Brussels", "Europe/Madrid", "Europe/Rome", "Europe/Vienna", "Europe/Zurich",
    "Europe/Stockholm", "Europe/Oslo", "Europe/Copenhagen", "Europe/Helsinki", "Europe/Warsaw",
    "Europe/Prague", "Europe/Budapest", "Europe/Athens", "Europe/Istanbul", "Europe/Moscow",
    "Asia/Dubai", "Asia/Kolkata", "Asia/Bangkok", "Asia/Singapore", "Asia/Hong_Kong",
    "Asia/Shanghai", "Asia/Tokyo", "Asia/Seoul", "Asia/Jakarta", "Asia/Manila", "Asia/Taipei",
    "Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Perth",
    "Australia/Adelaide", "Pacific/Auckland", "Africa/Cairo", "Africa/Johannesburg",
    "Africa/Lagos", "Africa/Nairobi",
  ];

  const runModes = [
    { id: "normal", label: t("schedulerSettings.modes.normal") },
    ...(isJellyfinConfigured() ? [{ id: "syncjelly", label: t("schedulerSettings.modes.syncjelly") }] : []),
    ...(isEmbyConfigured() ? [{ id: "syncemby", label: t("schedulerSettings.modes.syncemby") }] : []),
    ...(canMirrorSilo() ? [{ id: "syncsilo", label: t("silo.syncTitle") }] : []),
    { id: "backup", label: t("schedulerSettings.modes.backup") },
    ...(isAnyServerConfigured() ? [{ id: "logoupdater", label: t("schedulerSettings.modes.logoupdater") }] : []),
    ...(isPlexConfigured() ? [{ id: "plexsync", label: t("schedulerSettings.modes.plexsync") }] : []),
    ...(isPlexConfigured() ? [{ id: "pleximagecleanup", label: t("schedulerSettings.modes.pleximagecleanup") }] : []),
    { id: "kometadefaults", label: t("schedulerSettings.modes.kometadefaults") },
    ...(isAnyServerConfigured() ? [{ id: "dynamicoverlays", label: t("schedulerSettings.modes.dynamicoverlays") }] : []),
    ...(isAnyServerConfigured() ? [{ id: "animetafill", label: t("schedulerSettings.modes.animetafill") }] : []),
  ];

  const modeConfigs = {
    normal: { icon: Clock, color: "text-theme-primary", bgColor: "bg-theme-primary/10", label: t("schedulerSettings.modes.normal") },
    syncjelly: { icon: RefreshCw, color: "text-blue-400", bgColor: "bg-blue-400/10", label: t("schedulerSettings.modes.syncjelly") },
    syncemby: { icon: RefreshCw, color: "text-green-500", bgColor: "bg-green-500/10", label: t("schedulerSettings.modes.syncemby") },
    syncsilo: { icon: RefreshCw, logoServer: "silo", color: "text-emerald-500", bgColor: "bg-emerald-500/10", label: t("silo.syncTitle") },
    backup: { icon: Database, color: "text-amber-500", bgColor: "bg-amber-500/10", label: t("schedulerSettings.modes.backup") },
    logoupdater: { icon: Grid, color: "text-purple-400", bgColor: "bg-purple-400/10", label: t("schedulerSettings.modes.logoupdater") },
    plexsync: { icon: Zap, color: "text-amber-500", bgColor: "bg-amber-500/10", label: t("schedulerSettings.modes.plexsync") },
    pleximagecleanup: { icon: Trash2, color: "text-rose-400", bgColor: "bg-rose-500/10", label: t("schedulerSettings.modes.pleximagecleanup") },
    kometadefaults: { icon: Download, color: "text-cyan-400", bgColor: "bg-cyan-400/10", label: t("schedulerSettings.modes.kometadefaults") },
    dynamicoverlays: { icon: Layers, color: "text-emerald-400", bgColor: "bg-emerald-400/10", label: t("schedulerSettings.modes.dynamicoverlays") },
    animetafill: { icon: Sparkles, color: "text-pink-400", bgColor: "bg-pink-400/10", label: t("schedulerSettings.modes.animetafill") },
  };

  useEffect(() => {
    if (appConfig) {
      if (newMode === "plexsync" && !isPlexConfigured()) setNewMode("normal");
      if (newMode === "pleximagecleanup" && !isPlexConfigured()) setNewMode("normal");
      if (newMode === "logoupdater" && !isAnyServerConfigured()) setNewMode("normal");
      if (newMode === "syncjelly" && !isJellyfinConfigured()) setNewMode("normal");
      if (newMode === "syncemby" && !isEmbyConfigured()) setNewMode("normal");
      if (newMode === "syncsilo" && !canMirrorSilo()) setNewMode("normal");
    }
  }, [appConfig, newMode]);

  const resetFormState = () => {
    setEditingIndex(null);
    setNewTime("");
    setSelectedHour("00");
    setSelectedMinute("00");
    setNewDescription("");
    setNewMode("normal");
    setFrequency("daily");
    setDayOfWeek("mon");
    setDayOfMonth("1");
    setNewMonth("*");
    setIntervalValue(1);
    setIntervalUnit("hours");
    setPlexSyncLibrary("all");
    setPlexSyncAssetTypes(["collection", "poster", "season", "titlecard", "background"]);
    setLogoLibrary("all");
    setLogoForceReplace(false);
    setLogoExifCheck(false);
    setLogoRevert(false);
    setCleanupPath("");
    setCleanupAction("report");
    setCleanupReadOnly(true);
    setCleanupSource("plex");
    setCleanupAge(7);
    setCleanupRemovalConfirmed(false);
  };

  useEffect(() => {
    if (location.state?.prefillMode) {
      resetFormState();
      setNewMode(location.state.prefillMode);
      if (location.state.prefillFrequency) setFrequency(location.state.prefillFrequency);
      if (location.state.prefillTime) {
        setNewTime(location.state.prefillTime);
        const [h, m] = location.state.prefillTime.split(":");
        if (h) setSelectedHour(h);
        if (m) setSelectedMinute(m);
      }
      if (location.state.prefillDescription) setNewDescription(location.state.prefillDescription);
      setModalOpen(true);
    }
  }, [location.state]);

  useEffect(() => {
    fetchSchedulerData();
    fetchPlexLibraries();
    fetchLogoLibraries();
    const interval = setInterval(fetchSchedulerData, 30000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!loading && location.hash === "#background-monitors") {
      const el = document.getElementById("background-monitors");
      if (el) {
        setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
      }
    }
  }, [loading, location.hash]);

  useEffect(() => {
    if (newMode === "logoupdater" && logoLibraries.length === 0) {
      fetchLogoLibraries();
    }
  }, [newMode]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (timezoneDropdownRef.current && !timezoneDropdownRef.current.contains(event.target)) {
        setTimezoneDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const fetchSchedulerData = async () => {
    try {
      const [configRes, statusRes, appConfigRes] = await Promise.all([
        fetch(`${API_URL}/scheduler/config`),
        fetch(`${API_URL}/scheduler/status`),
        fetch(`${API_URL}/config`),
      ]);
      const configData = await configRes.json();
      const statusData = await statusRes.json();
      const appConfigData = await appConfigRes.json();
      if (configData.success) {
        setConfig(configData.config);
        setTimezone(configData.config.timezone || "Europe/Berlin");
        if (configData.servers) setServerStatus(configData.servers);
      }
      if (statusData.success) setStatus(statusData);
      if (appConfigData && (appConfigData.config || appConfigData.PlexPart || appConfigData.UsePlex !== undefined)) {
        setAppConfig(appConfigData.config || appConfigData);
      }
    } catch (error) {
      console.error("Error fetching scheduler data:", error);
      showError(t("schedulerSettings.errors.loadData"));
    } finally {
      setLoading(false);
    }
  };

  const openAddModal = () => {
    resetFormState();
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    setModalOpen(false);
    resetFormState();
  };

  const handleEditSchedule = (schedule, index) => {
    setEditingIndex(index);
    setNewTime(schedule.time || "");
    if (schedule.time && schedule.time.includes(":")) {
      const [h, m] = schedule.time.split(":");
      setSelectedHour(h || "00");
      setSelectedMinute(m || "00");
    }
    setNewDescription(schedule.description || "");
    setNewMode(schedule.mode || "normal");
    setFrequency(schedule.frequency || "daily");
    setDayOfWeek(schedule.day_of_week || "mon");
    setDayOfMonth(schedule.day ? schedule.day.toString() : "1");
    setNewMonth(schedule.month || "*");
    setIntervalValue(schedule.interval_value || 1);
    setIntervalUnit(schedule.interval_unit || "hours");

    if (schedule.mode === "logoupdater") {
      setLogoLibrary(schedule.library || "all");
      setLogoForceReplace(Boolean(schedule.force_replace));
      setLogoExifCheck(Boolean(schedule.exif_check));
      setLogoRevert(Boolean(schedule.revert));
    } else if (schedule.mode === "plexsync") {
      setPlexSyncLibrary(schedule.library || "all");
      setPlexSyncAssetTypes(
        Array.isArray(schedule.asset_types)
          ? schedule.asset_types
          : ["collection", "poster", "season", "titlecard", "background"]
      );
    } else if (schedule.mode === "pleximagecleanup") {
      setCleanupPath(schedule.plex_data_path || "");
      setCleanupReadOnly(schedule.cleanup_read_only !== false);
      setCleanupAction(schedule.cleanup_read_only !== false ? "report" : schedule.cleanup_action || "report");
      setCleanupSource(schedule.database_source || "plex");
      setCleanupAge(schedule.minimum_age_days ?? 7);
      setCleanupRemovalConfirmed(schedule.cleanup_read_only === false && schedule.confirm_image_removal === true);
    }

    setModalOpen(true);
  };

  const toggleScheduler = async () => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const endpoint = config.enabled ? "disable" : "enable";
      const response = await fetch(`${API_URL}/scheduler/${endpoint}`, { method: "POST" });
      const data = await response.json();
      if (data.success) {
        showSuccess(t(`schedulerSettings.success.scheduler${config.enabled ? "Disabled" : "Enabled"}`));
        await fetchSchedulerData();
      } else {
        showError(data.detail || t("schedulerSettings.errors.updateScheduler"));
      }
    } catch (error) {
      console.error("Error toggling scheduler:", error);
      showError(t("schedulerSettings.errors.updateScheduler"));
    } finally {
      setIsUpdating(false);
    }
  };

  const addSchedule = async (e) => {
    e.preventDefault();

    const effectiveTime = newTime || (frequency === "interval" ? "00:00" : "");
    if (!effectiveTime) {
      showError(t("schedulerSettings.errors.enterTime"));
      return;
    }
    if (frequency !== "interval") {
      const timePattern = /^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$/;
      if (!timePattern.test(effectiveTime)) {
        showError(t("schedulerSettings.errors.invalidTimeFormat"));
        return;
      }
    }
    if (isUpdating) return;
    if (
      newMode === "pleximagecleanup" &&
      (!cleanupPath.trim() ||
        !Number.isInteger(Number(cleanupAge)) ||
        Number(cleanupAge) < 1 ||
        Number(cleanupAge) > 3650 ||
        (!cleanupReadOnly && cleanupAction === "remove" && !cleanupRemovalConfirmed))
    ) {
      showError(t("schedulerSettings.cleanup.validationError"));
      return;
    }

    setIsUpdating(true);
    try {
      const payload = {
        time: effectiveTime,
        description: newDescription,
        mode: newMode,
        frequency,
        month: newMonth,
      };

      if (newMode === "logoupdater") {
        payload.library = logoLibrary;
        payload.force_replace = logoForceReplace;
        payload.exif_check = logoExifCheck;
        payload.revert = logoRevert;
      } else if (newMode === "plexsync") {
        payload.library = plexSyncLibrary;
        payload.asset_types = plexSyncAssetTypes;
      } else if (newMode === "pleximagecleanup") {
        payload.plex_data_path = cleanupPath.trim();
        payload.cleanup_read_only = cleanupReadOnly;
        payload.cleanup_action = cleanupReadOnly ? "report" : cleanupAction;
        payload.database_source = cleanupSource;
        payload.minimum_age_days = Number(cleanupAge);
        payload.confirm_image_removal = !cleanupReadOnly && cleanupRemovalConfirmed;
      }

      if (frequency === "weekly") {
        payload.day_of_week = dayOfWeek;
        payload.day = "*";
      } else if (frequency === "monthly") {
        payload.day = dayOfMonth;
        payload.day_of_week = "*";
      } else if (frequency === "interval") {
        payload.interval_value = intervalValue;
        payload.interval_unit = intervalUnit;
        payload.day = "*";
        payload.day_of_week = "*";
      } else {
        payload.day = "*";
        payload.day_of_week = "*";
      }

      const isEditing = editingIndex !== null;
      const endpoint = isEditing
        ? `${API_URL}/scheduler/schedule/${editingIndex}`
        : `${API_URL}/scheduler/schedule`;
      const method = isEditing ? "PUT" : "POST";

      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (data.success) {
        showSuccess(isEditing ? t("schedulerSettings.success.scheduleUpdated") : t("schedulerSettings.success.scheduleAdded"));
        window.dispatchEvent(new Event("plexQuarantineChanged"));
        handleCloseModal();
        await new Promise((resolve) => setTimeout(resolve, 400));
        await fetchSchedulerData();
      } else {
        showError(data.detail || (isEditing ? t("schedulerSettings.errors.updateSchedule") : t("schedulerSettings.errors.addSchedule")));
      }
    } catch (error) {
      console.error("Error saving schedule:", error);
      showError(editingIndex !== null ? t("schedulerSettings.errors.updateSchedule") : t("schedulerSettings.errors.addSchedule"));
    } finally {
      setIsUpdating(false);
    }
  };

  const removeSchedule = async (time, index) => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const endpoint =
        index !== undefined && index !== null
          ? `${API_URL}/scheduler/schedule/index/${index}`
          : `${API_URL}/scheduler/schedule/${encodeURIComponent(time)}`;
      const response = await fetch(endpoint, { method: "DELETE" });
      const data = await response.json();
      if (data.success) {
        if (editingIndex === index) {
          handleCloseModal();
        } else if (editingIndex !== null && editingIndex > index) {
          setEditingIndex(editingIndex - 1);
        }
        showSuccess(t("schedulerSettings.success.scheduleRemoved"));
        window.dispatchEvent(new Event("plexQuarantineChanged"));
        await new Promise((resolve) => setTimeout(resolve, 200));
        await fetchSchedulerData();
      } else {
        showError(data.detail || t("schedulerSettings.errors.removeSchedule"));
      }
    } catch (error) {
      console.error("Error removing schedule:", error);
      showError(t("schedulerSettings.errors.removeSchedule"));
    } finally {
      setIsUpdating(false);
    }
  };

  const handleClearAllConfirm = async () => {
    setClearAllConfirm(false);
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const response = await fetch(`${API_URL}/scheduler/schedules`, { method: "DELETE" });
      const data = await response.json();
      if (data.success) {
        setStatus(data);
        const configRes = await fetch(`${API_URL}/scheduler/config`);
        const configData = await configRes.json();
        if (configData.success) setConfig(configData.config);
        showSuccess(t("schedulerSettings.success.allCleared"));
        window.dispatchEvent(new Event("plexQuarantineChanged"));
      } else {
        showError(data.detail || t("schedulerSettings.errors.clearSchedules"));
      }
    } catch (error) {
      console.error("Error clearing schedules:", error);
      showError(t("schedulerSettings.errors.clearSchedules"));
    } finally {
      setIsUpdating(false);
    }
  };

  const updateTimezone = async (newTimezone) => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const response = await fetch(`${API_URL}/scheduler/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timezone: newTimezone }),
      });
      const data = await response.json();
      if (data.success) {
        showSuccess(t("schedulerSettings.success.timezoneUpdated"));
        setTimezone(newTimezone);
        await new Promise((resolve) => setTimeout(resolve, 400));
        await fetchSchedulerData();
      } else {
        showError(data.detail || t("schedulerSettings.errors.updateTimezone"));
      }
    } catch (error) {
      console.error("Error updating timezone:", error);
      showError(t("schedulerSettings.errors.updateTimezone"));
    } finally {
      setIsUpdating(false);
    }
  };

  const updateSkipIfRunning = async (value) => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const response = await fetch(`${API_URL}/scheduler/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skip_if_running: value }),
      });
      const data = await response.json();
      if (data.success) {
        showSuccess(value ? t("schedulerSettings.success.willSkip") : t("schedulerSettings.success.willAllow"));
        await fetchSchedulerData();
      } else {
        showError(data.detail || t("schedulerSettings.errors.updateConfig"));
      }
    } catch (error) {
      console.error("Error updating config:", error);
      showError(t("schedulerSettings.errors.updateConfig"));
    } finally {
      setIsUpdating(false);
    }
  };

  const triggerNow = async () => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const response = await fetch(`${API_URL}/scheduler/run-now`, { method: "POST" });
      const data = await response.json();
      if (data.success) {
        showSuccess(t("schedulerSettings.success.manualRunTriggered"));
        fetchSchedulerData();
        const logFile = "Scriptlog.log";
        await waitForLogFile(logFile);
        navigate("/logs", { state: { logFile } });
      } else {
        showError(data.detail || t("schedulerSettings.errors.triggerRun"));
      }
    } catch (error) {
      console.error("Error in triggerNow:", error);
      showError(t("schedulerSettings.errors.triggerRun"));
    } finally {
      setIsUpdating(false);
    }
  };

  const triggerScheduleNow = async (schedule) => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const mode = schedule?.mode || "normal";
      const response = await fetch(`${API_URL}/scheduler/run-now`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, schedule_config: schedule }),
      });
      const data = await response.json();
      if (data.success) {
        showSuccess(t("schedulerSettings.success.runTriggered", { mode: modeConfigs[mode]?.label || mode }));
        fetchSchedulerData();
        let logFile = "Scriptlog.log";
        if (mode === "plexsync") logFile = "PlexSync.log";
        else if (mode === "pleximagecleanup") logFile = "PlexImageCleanup.log";
        else if (mode === "kometadefaults") logFile = "OverlayDefaults.log";
        else if (mode === "dynamicoverlays") logFile = "DynamicOverlaysSync.log";
        await waitForLogFile(logFile);
        navigate("/logs", { state: { logFile } });
      } else {
        showError(data.detail || t("schedulerSettings.errors.triggerRun"));
      }
    } catch (error) {
      console.error("Error in triggerScheduleNow:", error);
      showError(t("schedulerSettings.errors.triggerRun"));
    } finally {
      setIsUpdating(false);
    }
  };

  const restartScheduler = async () => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const response = await fetch(`${API_URL}/scheduler/restart`, { method: "POST" });
      const data = await response.json();
      if (data.success) {
        showSuccess(t("schedulerSettings.success.schedulerRestarted"));
        await fetchSchedulerData();
      } else {
        showError(data.detail || t("schedulerSettings.errors.restartScheduler"));
      }
    } catch (error) {
      console.error("Error restarting scheduler:", error);
      showError(t("schedulerSettings.errors.restartScheduler"));
    } finally {
      setIsUpdating(false);
    }
  };

  const formatDateTime = (isoString) =>
    formatDateTimeInTimezone(isoString, timezone, t("schedulerSettings.never"));

  const formatCompactTime = (isoString) => {
    if (!isoString) return t("schedulerSettings.never");
    try {
      const d = new Date(isoString);
      if (Number.isNaN(d.getTime())) return t("schedulerSettings.never");
      return d.toLocaleString(undefined, {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: timezone,
      });
    } catch {
      return formatDateTime(isoString);
    }
  };

  const activeJobsMap = useMemo(() => {
    const map = new Map();
    (status?.active_jobs || []).forEach((job) => {
      map.set(job.id, job);
    });
    return map;
  }, [status?.active_jobs]);

  const backgroundMonitors = status?.background_monitors || [];
  const modeMetrics = status?.mode_metrics || {};

  const activeMonitorsCount = useMemo(
    () => backgroundMonitors.filter((m) => m.enabled).length,
    [backgroundMonitors]
  );

  const visibleMonitors = useMemo(() => {
    if (showAllMonitors) return backgroundMonitors;
    return backgroundMonitors.filter(
      (m) => m.category === "monitor" || m.enabled || m.running
    );
  }, [backgroundMonitors, showAllMonitors]);

  const hiddenMonitorsCount = backgroundMonitors.length - visibleMonitors.length;

  const formatMonitorSummary = (monitor) => {
    const s = monitor?.summary;
    if (!s || typeof s !== "object") return null;
    if (monitor.id === "asset_title_review" && (s.detected !== undefined || s.regenerated !== undefined)) {
      return t("schedulerSettings.backgroundMonitors.summary.titleReview", {
        detected: s.detected || 0,
        regenerated: s.regenerated || 0,
        defaultValue: "Detected {{detected}}, regenerated {{regenerated}}",
      });
    }
    if (monitor.id === "imdb_dataset_update" && s.ratings) {
      return `${Number(s.ratings).toLocaleString()} IMDb ratings`;
    }
    if (monitor.id === "ratings_auto_refresh" && s.total !== undefined) {
      return `${s.success || 0}/${s.total || 0} ok`;
    }
    if (monitor.id === "asset_cache_refresh" && s.posters !== undefined) {
      const total = (s.posters || 0) + (s.backgrounds || 0) + (s.seasons || 0) + (s.titlecards || 0);
      return `${total.toLocaleString()} assets`;
    }
    if (monitor.id === "episode_coordinate_backfill" && s.remaining !== undefined) {
      return `${s.remaining} remaining`;
    }
    return null;
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin text-theme-primary mx-auto mb-4" />
          <p className="text-theme-muted">{t("schedulerSettings.loading")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="workspace-page space-y-4">
      <ConfirmDialog
        isOpen={clearAllConfirm}
        onClose={() => setClearAllConfirm(false)}
        onConfirm={handleClearAllConfirm}
        title={t("schedulerSettings.confirmClearAllTitle")}
        message={t("schedulerSettings.confirmClearAllMessage")}
        type="danger"
      />

      <ScheduleFormModal
        isOpen={modalOpen}
        onClose={handleCloseModal}
        onSubmit={addSchedule}
        isUpdating={isUpdating}
        editingIndex={editingIndex}
        runModes={runModes}
        modeConfigs={modeConfigs}
        frequencies={frequencies}
        months={months}
        daysOfWeek={daysOfWeek}
        intervalUnits={intervalUnits}
        newTime={newTime}
        setNewTime={setNewTime}
        selectedHour={selectedHour}
        setSelectedHour={setSelectedHour}
        selectedMinute={selectedMinute}
        setSelectedMinute={setSelectedMinute}
        newMode={newMode}
        setNewMode={setNewMode}
        frequency={frequency}
        setFrequency={setFrequency}
        dayOfWeek={dayOfWeek}
        setDayOfWeek={setDayOfWeek}
        dayOfMonth={dayOfMonth}
        setDayOfMonth={setDayOfMonth}
        newMonth={newMonth}
        setNewMonth={setNewMonth}
        intervalValue={intervalValue}
        setIntervalValue={setIntervalValue}
        intervalUnit={intervalUnit}
        setIntervalUnit={setIntervalUnit}
        newDescription={newDescription}
        setNewDescription={setNewDescription}
        logoLibrary={logoLibrary}
        setLogoLibrary={setLogoLibrary}
        logoLibraries={logoLibraries}
        loadingLogoLibraries={loadingLogoLibraries}
        fetchLogoLibraries={fetchLogoLibraries}
        getActiveLogoServerName={getActiveLogoServerName}
        logoForceReplace={logoForceReplace}
        setLogoForceReplace={setLogoForceReplace}
        logoExifCheck={logoExifCheck}
        setLogoExifCheck={setLogoExifCheck}
        logoRevert={logoRevert}
        setLogoRevert={setLogoRevert}
        isSiloConfigured={isSiloConfigured()}
        plexSyncLibrary={plexSyncLibrary}
        setPlexSyncLibrary={setPlexSyncLibrary}
        plexLibraries={plexLibraries}
        loadingPlexLibraries={loadingPlexLibraries}
        fetchPlexLibraries={fetchPlexLibraries}
        plexSyncAssetTypes={plexSyncAssetTypes}
        setPlexSyncAssetTypes={setPlexSyncAssetTypes}
        cleanupPath={cleanupPath}
        setCleanupPath={setCleanupPath}
        cleanupAction={cleanupAction}
        setCleanupAction={setCleanupAction}
        cleanupReadOnly={cleanupReadOnly}
        setCleanupReadOnly={setCleanupReadOnly}
        cleanupSource={cleanupSource}
        setCleanupSource={setCleanupSource}
        cleanupAge={cleanupAge}
        setCleanupAge={setCleanupAge}
        cleanupRemovalConfirmed={cleanupRemovalConfirmed}
        setCleanupRemovalConfirmed={setCleanupRemovalConfirmed}
      />

      {/* Compact Header with Master Toggle & Add CTA */}
      <WorkspaceHeader
        icon={Calendar}
        title={t("sidebar.scheduler", "Scheduler")}
        subtitle={timezone}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {noticeDismissed && (
              <button
                type="button"
                onClick={() => toggleNoticeDismissed(false)}
                className="p-2 rounded-lg bg-theme-card border border-theme hover:border-theme-primary/50 text-blue-400 hover:text-blue-300 transition-colors"
                title={t("schedulerSettings.containerUsersOnly")}
                aria-label={t("schedulerSettings.containerUsersOnly")}
              >
                <Info className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleScheduler}
              disabled={isUpdating}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-all shadow-sm ${
                config?.enabled
                  ? "bg-green-600 hover:bg-green-700 text-white"
                  : "bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text"
              } ${isUpdating ? "opacity-50 cursor-not-allowed" : ""}`}
            >
              {isUpdating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
              <span>{config?.enabled ? t("schedulerSettings.enabled") : t("schedulerSettings.disabled")}</span>
            </button>
            <button
              type="button"
              onClick={openAddModal}
              disabled={isUpdating}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-theme-primary hover:bg-theme-primary/90 text-white rounded-lg text-sm font-medium transition-all shadow-sm disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{t("schedulerSettings.modal.addButton", "Add Schedule")}</span>
            </button>
          </div>
        }
      />

      <SiloSupportNotice enabled={isSiloConfigured()} />

      {/* Collapsible / Dismissable Container Notice */}
      {!noticeDismissed && (
        <div className="workspace-notice !py-2.5 !px-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-blue-400 flex-shrink-0" />
            <p className="text-xs text-blue-200 leading-snug">
              <strong className="text-blue-300 mr-1.5">{t("schedulerSettings.containerUsersOnly")}:</strong>
              <span dangerouslySetInnerHTML={{ __html: t("schedulerSettings.containerUsersInfo") }} />
            </p>
          </div>
          <button
            type="button"
            onClick={() => toggleNoticeDismissed(true)}
            className="p-1 text-blue-300/70 hover:text-blue-200 rounded transition-colors shrink-0"
            aria-label={t("common.close", "Dismiss")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Single Compact Control Strip */}
      <div className="bg-theme-card rounded-xl border border-theme px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
        {/* Left: Live status & key timestamps */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                status?.is_executing
                  ? "bg-yellow-500 animate-pulse"
                  : status?.running
                  ? "bg-green-500"
                  : "bg-theme-muted"
              }`}
            />
            <span className="font-semibold text-theme-text">
              {status?.is_executing
                ? t("schedulerSettings.status.running")
                : status?.running
                ? t("schedulerSettings.status.active")
                : t("schedulerSettings.status.inactive")}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-theme-muted">
            <Clock className="w-3.5 h-3.5" />
            <span>{t("schedulerSettings.nextRun")}:</span>
            <span className="font-medium text-theme-text">{formatCompactTime(status?.next_run)}</span>
          </div>

          <div className="flex items-center gap-1.5 text-theme-muted">
            <Calendar className="w-3.5 h-3.5" />
            <span>{t("schedulerSettings.lastRun")}:</span>
            <span className="font-medium text-theme-text">{formatCompactTime(status?.last_run)}</span>
          </div>

          <div className="flex items-center gap-1.5 text-theme-muted">
            <Radio className="w-3.5 h-3.5 text-cyan-400" />
            <span>
              {t("schedulerSettings.controlBar.summaryCounts", {
                jobs: config?.schedules?.length || 0,
                monitors: activeMonitorsCount,
                defaultValue: "{{jobs}} jobs · {{monitors}} monitors active",
              })}
            </span>
          </div>
        </div>

        {/* Right: Compact inline controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Compact Timezone Dropdown */}
          <div className="relative" ref={timezoneDropdownRef}>
            <button
              type="button"
              onClick={() => !isUpdating && setTimezoneDropdownOpen((v) => !v)}
              disabled={isUpdating}
              className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text hover:border-theme-primary/50 flex items-center gap-1.5 disabled:opacity-50"
              title={t("schedulerSettings.timezoneDescription")}
            >
              <span className="font-mono">{timezone}</span>
              <ChevronDown className={`w-3.5 h-3.5 text-theme-muted transition-transform ${timezoneDropdownOpen ? "rotate-180" : ""}`} />
            </button>
            {timezoneDropdownOpen && !isUpdating && (
              <div className="absolute z-50 right-0 top-full mt-1.5 w-56 bg-theme-card border border-theme-primary rounded-lg shadow-xl max-h-72 overflow-y-auto">
                {timezones.map((tz) => (
                  <button
                    key={tz}
                    type="button"
                    onClick={() => {
                      updateTimezone(tz);
                      setTimezoneDropdownOpen(false);
                    }}
                    className={`w-full px-3 py-1.5 text-xs text-left transition-all ${
                      timezone === tz
                        ? "bg-theme-primary text-white"
                        : "text-theme-text hover:bg-theme-hover hover:text-theme-primary"
                    }`}
                  >
                    {tz}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Skip if running */}
          <label
            className="flex items-center gap-2 px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text cursor-pointer"
            title={t("schedulerSettings.skipIfRunningDesc")}
          >
            <span className="text-theme-muted">{t("schedulerSettings.controlBar.skipOverlap", "Skip if running")}</span>
            <input
              type="checkbox"
              checked={config?.skip_if_running || false}
              onChange={(e) => updateSkipIfRunning(e.target.checked)}
              disabled={isUpdating}
              className="w-3.5 h-3.5 rounded border-theme text-theme-primary cursor-pointer"
            />
          </label>

          <button
            type="button"
            onClick={restartScheduler}
            disabled={isUpdating || !config?.enabled}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-theme-bg hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text rounded-lg text-xs font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isUpdating ? "animate-spin" : ""}`} />
            <span>{t("schedulerSettings.restartScheduler")}</span>
          </button>

          <button
            type="button"
            onClick={triggerNow}
            disabled={isUpdating || status?.is_executing}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-xs font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{t("schedulerSettings.runNow")}</span>
          </button>
        </div>
      </div>

      {/* 24h / Week / Month Timeline & Matrix */}
      <SchedulerTimeline
        schedules={config?.schedules || []}
        backgroundMonitors={backgroundMonitors}
        modeMetrics={modeMetrics}
        modeConfigs={modeConfigs}
        timezone={timezone}
        schedulerEnabled={Boolean(config?.enabled)}
        onEditSchedule={handleEditSchedule}
      />

      {/* 2-Column Workspace Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-4 items-start">
        {/* LEFT: Scheduled Jobs */}
        <div className="bg-theme-card rounded-xl shadow-sm border border-theme p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-theme-primary/10">
                <Clock className="w-4 h-4 text-theme-primary" />
              </div>
              <h2 className="text-base font-semibold text-theme-primary">
                {t("schedulerSettings.schedules")}
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-theme-bg border border-theme text-theme-muted">
                {config?.schedules?.length || 0}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {config?.schedules?.length > 0 && (
                <button
                  type="button"
                  onClick={() => setClearAllConfirm(true)}
                  disabled={isUpdating}
                  className="text-xs text-red-400 hover:text-red-300 font-medium disabled:opacity-50 px-2 py-1 rounded hover:bg-red-500/10 transition-colors"
                >
                  {t("schedulerSettings.clearAll")}
                </button>
              )}
              <button
                type="button"
                onClick={openAddModal}
                disabled={isUpdating}
                className="flex items-center gap-1 px-2.5 py-1 bg-theme-primary/15 hover:bg-theme-primary/25 text-theme-primary border border-theme-primary/30 rounded-lg text-xs font-medium transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("schedulerSettings.add", "Add")}</span>
              </button>
            </div>
          </div>

          {config?.schedules?.length > 0 ? (
            <div className="space-y-2">
              {sortSchedulesByTime(config.schedules).map(({ schedule, index }) => {
                const mode = schedule.mode || "normal";
                const canonical = canonicalizeMode(mode);
                const mConfig = modeConfigs[mode] ||
                  modeConfigs.normal || {
                    icon: Clock,
                    color: "text-theme-primary",
                    bgColor: "bg-theme-primary/10",
                    label: mode,
                  };
                const Icon = mConfig.icon || Clock;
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
                      daysOfWeek.find((d) => d.id === schedule.day_of_week)?.label ||
                      schedule.day_of_week;
                  } else if (freqVal === "monthly") {
                    detailText += t("schedulerSettings.daySummary", { day: schedule.day });
                  }
                }

                const jobMatch = activeJobsMap.get(`posterizarr_${mode}_${index}`);
                const metric = modeMetrics[canonical] || modeMetrics[mode] || null;
                const lastDur = formatDurationShort(
                  schedule.last_duration_seconds ?? metric?.last_duration_seconds
                );
                const avgDur = formatDurationShort(metric?.avg_duration_seconds);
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
                    className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 bg-theme-bg rounded-lg border border-theme hover:border-theme-primary/50 hover:bg-theme-hover/60 transition-all"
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
                            {freqVal === "interval" ? (
                              <span className="inline-flex items-center gap-1">
                                <Activity className="w-3.5 h-3.5 text-theme-muted" />
                                {schedule.time || ""}
                              </span>
                            ) : (
                              schedule.time
                            )}
                          </span>
                          <span
                            className={`text-[10px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded border ${mConfig.color} ${mConfig.bgColor} border-current opacity-85`}
                          >
                            {mConfig.label}
                          </span>
                          <span className="text-[10px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded border border-theme-muted/30 text-theme-muted">
                            {freqLabel}
                            {detailText ? `, ${detailText}` : ""}
                          </span>
                        </div>

                        {schedule.description && (
                          <div className="text-xs text-theme-muted mt-0.5 truncate">
                            {schedule.description}
                          </div>
                        )}

                        {mode === "logoupdater" && (
                          <div className="flex flex-wrap gap-2 mt-0.5 text-[10px] text-purple-300/75 font-medium">
                            <span>{t("schedulerSettings.scheduleDetails.library", { library: schedule.library || "all" })}</span>
                            {schedule.force_replace && <span>• {t("schedulerSettings.logoUpdater.forceReplace")}</span>}
                            {schedule.exif_check && <span>• {t("schedulerSettings.logoUpdater.exifCheck")}</span>}
                            {schedule.revert && <span className="text-red-400">• {t("schedulerSettings.logoUpdater.revertMode").toUpperCase()}</span>}
                          </div>
                        )}

                        {mode === "plexsync" && (
                          <div className="flex flex-wrap gap-1.5 mt-0.5 text-[10px] text-amber-400/80 font-medium">
                            <span>{t("schedulerSettings.scheduleDetails.library", { library: schedule.library || "all" })}</span>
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
                          <div className="flex flex-wrap gap-1.5 mt-0.5 text-[10px] text-cyan-400/80 font-medium">
                            <span>{t("schedulerSettings.scheduleDetails.sourceOfficialTemplates")}</span>
                            <span>•</span>
                            <span>{t("schedulerSettings.scheduleDetails.target", { path: "Overlayfiles/dynamic_overlays/defaults/" })}</span>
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

                        <div className="sm:hidden flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[11px] text-theme-muted">
                          <span>
                            {t("schedulerSettings.next", "Next")}:{" "}
                            <span className="text-theme-text font-medium">
                              {jobMatch?.next_run ? formatCompactTime(jobMatch.next_run) : "—"}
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

                    {/* Inline Telemetry & Actions */}
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="hidden sm:flex flex-col items-end text-[11px] leading-tight">
                        <span className="text-theme-muted">
                          {t("schedulerSettings.next", "Next")}:{" "}
                          <span className="text-theme-text font-medium">
                            {jobMatch?.next_run ? formatCompactTime(jobMatch.next_run) : "—"}
                          </span>
                        </span>
                        <span className="text-theme-muted">
                          {lastDur ? `${t("schedulerSettings.timeline.lastDuration", "Last")}: ${lastDur}` : ""}
                          {lastDur && avgDur ? " · " : ""}
                          {avgDur ? `${t("schedulerSettings.timeline.avgDuration", "Ø")}: ${avgDur}` : ""}
                        </span>
                      </div>

                      <div className="flex items-center gap-0.5">
                        {mode === "pleximagecleanup" && (
                          <button
                            type="button"
                            onClick={() => navigate("/logs", { state: { logFile: "PlexImageCleanup.log" } })}
                            className="p-1.5 text-theme-muted hover:text-theme-text rounded-lg"
                            title={t("schedulerSettings.cleanup.viewLog")}
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => triggerScheduleNow(schedule)}
                          disabled={isUpdating || status?.is_executing}
                          className="p-1.5 text-green-400 hover:bg-green-500/10 rounded-lg transition-all disabled:opacity-50"
                          title={t("schedulerSettings.runModeNow", { mode: mConfig.label })}
                          aria-label={t("schedulerSettings.runModeNow", { mode: mConfig.label })}
                        >
                          <Play className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditSchedule(schedule, index)}
                          disabled={isUpdating}
                          className="p-1.5 text-theme-muted hover:text-amber-400 hover:bg-amber-500/10 rounded-lg transition-all"
                          title={t("schedulerSettings.editSchedule")}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSchedule(schedule.time, index)}
                          disabled={isUpdating}
                          className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition-all"
                          title={t("schedulerSettings.deleteSchedule")}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-8 bg-theme-bg rounded-lg border border-theme">
              <Clock className="w-10 h-10 mx-auto mb-2 text-theme-muted opacity-30" />
              <p className="text-sm font-semibold text-theme-text mb-1">
                {t("schedulerSettings.noSchedulesConfigured")}
              </p>
              <p className="text-xs text-theme-muted mb-3">{t("schedulerSettings.addScheduleHint")}</p>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-theme-primary text-white rounded-lg text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                {t("schedulerSettings.modal.addButton", "Add Schedule")}
              </button>
            </div>
          )}
        </div>

        {/* RIGHT: Read-Only Background Monitors */}
        <div
          id="background-monitors"
          className="bg-theme-card rounded-xl shadow-sm border border-theme p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="p-1.5 rounded-lg bg-cyan-500/10">
                <Radio className="w-4 h-4 text-cyan-400" />
              </div>
              <h2 className="text-base font-semibold text-theme-text truncate">
                {t("schedulerSettings.backgroundMonitors.title", "Background Monitors")}
              </h2>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                {t("schedulerSettings.backgroundMonitors.readOnlyBadge", "Read-Only")}
              </span>
            </div>

            {(hiddenMonitorsCount > 0 || showAllMonitors) && (
              <button
                type="button"
                onClick={() => setShowAllMonitors((v) => !v)}
                className="text-[11px] text-theme-muted hover:text-theme-primary transition-colors"
              >
                {showAllMonitors
                  ? t("schedulerSettings.backgroundMonitors.hideSystem", "Compact view")
                  : t("schedulerSettings.backgroundMonitors.showAll", {
                      count: backgroundMonitors.length,
                      defaultValue: "Show all ({{count}})",
                    })}
              </button>
            )}
          </div>

          <p className="text-xs text-theme-muted leading-snug">
            {t(
              "schedulerSettings.backgroundMonitors.subtitle",
              "Independent backend interval tasks. Configure them on their respective pages."
            )}
          </p>

          <div className="space-y-2">
            {visibleMonitors.map((monitor) => {
              const monitorName = t(
                `schedulerSettings.backgroundMonitors.items.${monitor.id}.name`,
                monitor.id
              );
              const intervalLabel =
                monitor.schedule_type === "continuous"
                  ? t("schedulerSettings.backgroundMonitors.continuous", "Continuous")
                  : t("schedulerSettings.backgroundMonitors.everyInterval", {
                      interval: formatIntervalShort(monitor.interval_minutes),
                      defaultValue: "Every {{interval}}",
                    });
              const lastDur = formatDurationShort(monitor.last_duration_seconds);
              const avgDur = formatDurationShort(monitor.avg_duration_seconds);
              const summaryText = formatMonitorSummary(monitor);

              const dotClass = monitor.running
                ? "bg-green-400 animate-pulse"
                : monitor.status === "error"
                ? "bg-red-400"
                : monitor.enabled
                ? "bg-cyan-400"
                : "bg-theme-muted/50";

              return (
                <div
                  key={monitor.id}
                  className={`px-3 py-2.5 rounded-lg border bg-theme-bg transition-colors ${
                    monitor.enabled || monitor.running
                      ? "border-theme hover:border-cyan-500/40"
                      : "border-theme/60 opacity-65"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                        <span className="text-xs font-semibold text-theme-text truncate">
                          {monitorName}
                        </span>
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-theme-card border border-theme text-theme-muted">
                          {intervalLabel}
                        </span>
                        {monitor.category === "system" && (
                          <span className="text-[9px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded bg-theme-hover text-theme-muted">
                            {t("schedulerSettings.backgroundMonitors.systemBadge", "System")}
                          </span>
                        )}
                        {monitor.status === "completed" && (
                          <span className="text-[9px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded bg-green-500/15 text-green-300">
                            {t("dashboard.controlDeck.completed", "Completed")}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-theme-muted">
                        {monitor.schedule_type !== "continuous" && (
                          <>
                            <span>
                              {t("schedulerSettings.backgroundMonitors.lastShort", "Last")}:{" "}
                              <span className="text-theme-text">{formatCompactTime(monitor.last_run)}</span>
                            </span>
                            {monitor.enabled && monitor.next_run && (
                              <span>
                                {t("schedulerSettings.backgroundMonitors.nextEstShort", "Next (~)")}:{" "}
                                <span className="text-cyan-300">{formatCompactTime(monitor.next_run)}</span>
                              </span>
                            )}
                          </>
                        )}
                        {(lastDur || avgDur) && (
                          <span>
                            {lastDur ? `${t("schedulerSettings.timeline.lastDuration", "Last")}: ${lastDur}` : ""}
                            {lastDur && avgDur ? " · " : ""}
                            {avgDur ? `${t("schedulerSettings.timeline.avgDuration", "Ø")}: ${avgDur}` : ""}
                          </span>
                        )}
                      </div>

                      {summaryText && (
                        <div className="mt-0.5 text-[10px] text-theme-muted/90 truncate">
                          {summaryText}
                        </div>
                      )}
                    </div>

                    {monitor.config_path && (
                      <Link
                        to={monitor.config_path}
                        className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-theme-card border border-theme hover:border-theme-primary text-[11px] font-medium text-theme-primary transition-colors"
                      >
                        <span>{t("schedulerSettings.backgroundMonitors.configure", "Configure")}</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SchedulerSettings;
