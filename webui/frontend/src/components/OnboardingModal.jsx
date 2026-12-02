import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, ChevronLeft, Save, Server, Key, Settings, Bell, Rocket, Shield, Activity, HardDrive, Database, ExternalLink, Loader2, Clock, Calendar, Zap, RefreshCw, Grid, X, Eye, EyeOff, Layers, Sparkles, TestTube, Palette } from "lucide-react";
import SiloSupportNotice from "./SiloSupportNotice";

const ClearableInput = ({ value, onChange, placeholder, isPassword }) => {
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = useState(false);
  const showAsPassword = isPassword && !showPassword;

  return (
    <div className="relative flex items-center">
      <input
        type={showAsPassword ? "password" : "text"}
        className="w-full bg-white border-transparent rounded-md px-3 py-1.5 text-sm text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary transition-all pr-14 placeholder-gray-500 hover:bg-gray-50"
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      <div className="absolute right-2 flex items-center gap-1">
        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            className="p-1 text-gray-500 hover:text-gray-700 transition-colors"
            title={showPassword ? "Hide text" : "Show text"}
          >
            {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        )}
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="p-1 text-gray-500 hover:text-gray-700 transition-colors"
            title={t("onboarding.clearInput")}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
import ValidateButton from "./ValidateButton";
import LanguageSwitcher from "./LanguageSwitcher";
import LibraryExclusionSelector from "./LibraryExclusionSelector";
import PlexOAuthButton from "./PlexOAuthButton";
import MediaServerLogo from "./MediaServerLogo";

export default function OnboardingModal({ onComplete }) {
  const { t } = useTranslation();

const STEPS = [
  { id: "welcome", title: t("onboarding.welcome"), icon: <Rocket className="w-5 h-5" /> },
  { id: "server", title: t("onboarding.mediaServer"), icon: <Server className="w-5 h-5" /> },
  { id: "keys", title: t("onboarding.apiKeys"), icon: <Key className="w-5 h-5" /> },
  { id: "auto", title: t("onboarding.automation"), icon: <Settings className="w-5 h-5" /> },
  { id: "perf", title: t("onboarding.performance"), icon: <Activity className="w-5 h-5" /> },
  { id: "notif", title: t("onboarding.notifications"), icon: <Bell className="w-5 h-5" /> },
  { id: "style", title: t("onboarding.posterStyle", "Poster Style"), icon: <Palette className="w-5 h-5" /> },
  { id: "overlays", title: t("dynamicOverlays.title", "Dynamic Overlays"), icon: <Zap className="w-5 h-5" /> },
  { id: "schedule", title: t("onboarding.schedule"), icon: <Clock className="w-5 h-5" /> },
  { id: "finish", title: t("onboarding.ready"), icon: <Check className="w-5 h-5" /> },
];

  const frequencies = [
  { id: "daily", label: t("onboarding.daily") },
  { id: "weekly", label: t("onboarding.weekly") },
  { id: "monthly", label: t("onboarding.monthly") },
  { id: "interval", label: t("onboarding.interval") },
];

const months = [
  { id: "*", label: "Every Month" },
  { id: "1", label: "January" },
  { id: "2", label: "February" },
  { id: "3", label: "March" },
  { id: "4", label: "April" },
  { id: "5", label: "May" },
  { id: "6", label: "June" },
  { id: "7", label: "July" },
  { id: "8", label: "August" },
  { id: "9", label: "September" },
  { id: "10", label: "October" },
  { id: "11", label: "November" },
  { id: "12", label: "December" },
];

const daysOfWeek = [
  { id: "mon", label: t("onboarding.monday") },
  { id: "tue", label: t("onboarding.tuesday") },
  { id: "wed", label: t("onboarding.wednesday") },
  { id: "thu", label: t("onboarding.thursday") },
  { id: "fri", label: t("onboarding.friday") },
  { id: "sat", label: t("onboarding.saturday") },
  { id: "sun", label: t("onboarding.sunday") },
];

const intervalUnits = [
  { id: "hours", label: t("onboarding.hours") },
  { id: "days", label: t("onboarding.days") },
  { id: "weeks", label: "Weeks" },
];

const runModes = [
  { id: "normal", label: "Normal Run" },
  { id: "syncjelly", label: "Sync Jellyfin" },
  { id: "syncemby", label: "Sync Emby" },
  { id: "syncsilo", label: t("silo.syncTitle") },
  { id: "backup", label: "System Backup" },
  { id: "logoupdater", label: "Logo Updater" },
];




  const [currentStep, setCurrentStep] = useState(0);

  // UI State for selections
  const [primaryServer, setPrimaryServer] = useState(null); // 'plex', 'jellyfin', 'emby'
  const [syncFromPlex, setSyncFromPlex] = useState(false);
  const [plexSyncServer, setPlexSyncServer] = useState(null); // 'jellyfin', 'emby'
  const [enableSchedule, setEnableSchedule] = useState(false);
  const [frequency, setFrequency] = useState("daily");
  const [dayOfWeek, setDayOfWeek] = useState("mon");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [newMonth, setNewMonth] = useState("*");
  const [intervalValue, setIntervalValue] = useState(1);
  const [intervalUnit, setIntervalUnit] = useState("hours");
  const [newMode, setNewMode] = useState("normal");
  const [newTime, setNewTime] = useState("03:00");
  const [enableDynamicOverlays, setEnableDynamicOverlays] = useState(false);
  const [posterStylePreset, setPosterStylePreset] = useState("clearlogo");
  const [nextDestination, setNextDestination] = useState("blueprints");
  const [logoLibrary, setLogoLibrary] = useState("all");
  const [logoForceReplace, setLogoForceReplace] = useState(false);
  const [logoExifCheck, setLogoExifCheck] = useState(false);
  const [logoRevert, setLogoRevert] = useState(false);
  const [notificationType, setNotificationType] = useState('none'); // 'none', 'discord', 'apprise'
  const [favProvider, setFavProvider] = useState("TMDB");

  const [plexValidated, setPlexValidated] = useState(false);
  const [jellyfinValidated, setJellyfinValidated] = useState(false);
  const [embyValidated, setEmbyValidated] = useState(false);
  const [siloValidated, setSiloValidated] = useState(false);

  const [plexLibsValid, setPlexLibsValid] = useState(false);
  const [jellyfinLibsValid, setJellyfinLibsValid] = useState(false);
  const [embyLibsValid, setEmbyLibsValid] = useState(false);
  const [siloLibsValid, setSiloLibsValid] = useState(false);
  const [validationErrors, setValidationErrors] = useState({});

  const [config, setConfig] = useState({
    // Server URLs and Tokens
    PlexUrl: "",
    PlexToken: "",
    UsePlex: "false",
    JellyfinUrl: "",
    JellyfinAPIKey: "",
    UseJellyfin: "false",
    EmbyUrl: "",
    EmbyAPIKey: "",
    UseEmby: "false",
    SiloUrl: "",
    SiloAPIKey: "",
    UseSilo: "false",

    // API Keys
    tmdbtoken: "",
    tvdbapi: "",
    FanartTvAPIKey: "",

    // Automation
    AssetCleanup: "false",
    SkipJapTitle: "false",
    SkipTBA: "false",

    // Performance
    ImageProcessing: "true",
    outputQuality: "92%",
    maxLogs: "5",
    ParallelJobs: "5",

    // Notifications
    SendNotification: "false",
    Discord: "",
    DiscordUserName: "Posterizarr",
    AppriseUrl: "",
    UseUptimeKuma: "false",
    UptimeKumaUrl: "",
  });
  const [saving, setSaving] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [loading, setLoading] = useState(true);

  const hasTmdb = Boolean(config.tmdbtoken?.trim());
  const hasTvdb = Boolean(config.tvdbapi?.trim());
  const hasFanart = Boolean(config.FanartTvAPIKey?.trim());
  const hasAnyMetadataProvider = hasTmdb || hasTvdb;

  useEffect(() => {
    document.body.style.overflow = "hidden";

    // Fetch full config to prevent overwriting missing keys on save
    const fetchConfig = async () => {
      try {
        const response = await fetch('/api/config');
        const data = await response.json();
        if (data.success && data.config) {
          // Merge existing config into state so we don't lose anything
          setConfig(prev => {
            const newConfig = { ...prev, ...data.config };

            // Clear out default example values so they don't get appended to
            const defaultsToClear = {
              tmdbtoken: "TMDBTOKEN",
              tvdbapi: "TVDBAPIKEY",
              FanartTvAPIKey: "FANARTAPIKEY",
              Discord: "https://discordapp.com/api/webhooks/",
              AppriseUrl: "discord://{WebhookID}/{WebhookToken}/",
              UptimeKumaUrl: "https://uptime-kuma.domain.com"
            };

            for (const [key, defaultVal] of Object.entries(defaultsToClear)) {
              if (newConfig[key] === defaultVal) {
                newConfig[key] = "";
              }
            }

            if (newConfig.Discord) setNotificationType('discord');
            else if (newConfig.AppriseUrl) setNotificationType('apprise');

            const initialFav = (newConfig.FavProvider || newConfig.ApiPart?.FavProvider || "TMDB").toUpperCase();
            if (initialFav === "TVDB" || initialFav === "TMDB") {
              setFavProvider(initialFav);
            }
            const prereq = newConfig.PrerequisitePart || {};
            const ovPart = newConfig.OverlayPart || {};
            const pPart = newConfig.PosterOverlayPart || {};
            const useLogoVal = String(newConfig.UseLogo ?? prereq.UseLogo ?? "").toLowerCase();
            const imgProcVal = String(newConfig.ImageProcessing ?? ovPart.ImageProcessing ?? "").toLowerCase();
            const addTextVal = String(newConfig.PosterAddText ?? pPart.AddText ?? "").toLowerCase();
            if (useLogoVal === "true") {
              setPosterStylePreset("clearlogo");
            } else if (imgProcVal === "false" || (addTextVal === "false" && useLogoVal !== "true")) {
              setPosterStylePreset("standard");
            } else if (useLogoVal === "false" && imgProcVal === "true") {
              setPosterStylePreset("uniform-text");
            }
            return newConfig;
          });
        }
      } catch (err) {
        console.error("Failed to fetch initial config", err);
      } finally {
        setLoading(false);
      }
    };

    fetchConfig();

    return () => {
      document.body.style.overflow = "unset";
    };
  }, []);

  const handleChange = (key, value) => {
    setConfig(prev => ({ ...prev, [key]: value }));
    const serverKey = ["silo", "plex", "jellyfin", "emby"].find((prefix) =>
      key.toLowerCase().startsWith(prefix)
    );
    if (serverKey) {
      setValidationErrors((prev) =>
        prev[serverKey] ? { ...prev, [serverKey]: "" } : prev
      );
    }
  };

  const handleNext = () => {
    if (currentStep < STEPS.length - 1) {
      setCurrentStep(prev => prev + 1);
    }
  };

  const handlePrev = () => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    }
  };

  const handleFinish = async () => {
    setSaving(true);
    try {
      const finalConfig = { ...config };

      // Enforce Media Server flags based on UI selections
      finalConfig.UsePlex = (primaryServer === 'plex') ? "true" : "false";
      finalConfig.UseJellyfin = (primaryServer === 'jellyfin') ? "true" : "false";
      finalConfig.UseEmby = (primaryServer === 'emby') ? "true" : "false";
      finalConfig.UseSilo = (primaryServer === 'silo') ? "true" : "false";
      // Note: If syncFromPlex is true, the secondary server URLs/Tokens are sent, but their 'Use' flag remains false.

      // Enforce Notification toggle
      if (notificationType === 'discord') {
          finalConfig.SendNotification = finalConfig.Discord ? "true" : "false";
          finalConfig.AppriseUrl = "";
      } else if (notificationType === 'apprise') {
          finalConfig.SendNotification = finalConfig.AppriseUrl ? "true" : "false";
          finalConfig.Discord = "";
          finalConfig.DiscordUserName = "";
      } else {
          finalConfig.SendNotification = "false";
          finalConfig.Discord = "";
          finalConfig.AppriseUrl = "";
      }

      // Enforce Uptime Kuma toggle
      if (finalConfig.UseUptimeKuma !== "true") {
          finalConfig.UptimeKumaUrl = "";
      }

      // Configure Active Providers based on entered credentials
      const finishHasTmdb = Boolean(finalConfig.tmdbtoken?.trim());
      const finishHasTvdb = Boolean(finalConfig.tvdbapi?.trim());
      const finishHasFanart = Boolean(finalConfig.FanartTvAPIKey?.trim());

      const chosenPrimary = (finishHasTvdb && !finishHasTmdb)
        ? "TVDB"
        : (finishHasTmdb && !finishHasTvdb)
          ? "TMDB"
          : (favProvider || "TMDB");

      const activeProviders = [];
      if (chosenPrimary === "TVDB") {
        if (finishHasTvdb) activeProviders.push("TVDB");
        if (finishHasTmdb) activeProviders.push("TMDB");
      } else {
        if (finishHasTmdb) activeProviders.push("TMDB");
        if (finishHasTvdb) activeProviders.push("TVDB");
      }
      if (finishHasFanart) {
        activeProviders.push("FANART");
      }
      // Always include local server as fallback
      activeProviders.push("PLEX");

      finalConfig.FavProvider = chosenPrimary;
      finalConfig.ProviderPriorityMode = "Global";
      finalConfig.ProviderOrder = activeProviders;
      finalConfig.MovieProviderOrder = activeProviders;
      finalConfig.ShowProviderOrder = activeProviders;

      if (finalConfig.ApiPart && typeof finalConfig.ApiPart === "object") {
        finalConfig.ApiPart.FavProvider = chosenPrimary;
        finalConfig.ApiPart.ProviderPriorityMode = "Global";
        finalConfig.ApiPart.ProviderOrder = activeProviders;
        finalConfig.ApiPart.MovieProviderOrder = activeProviders;
        finalConfig.ApiPart.ShowProviderOrder = activeProviders;
      }

      const applyStyleField = (section, flatKey, nestedKey, val) => {
        finalConfig[flatKey] = val;
        if (finalConfig[section] && typeof finalConfig[section] === "object") {
          finalConfig[section][nestedKey] = val;
        }
      };
      const stripXxLang = (arr) => {
        const list = Array.isArray(arr) ? arr.filter((lang) => String(lang).toLowerCase() !== "xx") : [];
        return list.length > 0 ? list : ["en"];
      };

      if (posterStylePreset === "clearlogo") {
        applyStyleField("PrerequisitePart", "UseLogo", "UseLogo", "true");
        applyStyleField("PrerequisitePart", "UseBGLogo", "UseBGLogo", "true");
        applyStyleField("PrerequisitePart", "UseClearlogo", "UseClearlogo", "true");
        applyStyleField("PrerequisitePart", "UseClearart", "UseClearart", "false");
        applyStyleField("PrerequisitePart", "ConvertLogoColor", "ConvertLogoColor", "false");
        applyStyleField("PrerequisitePart", "TextlessPosterBypass", "TextlessPosterBypass", "true");
        applyStyleField("OverlayPart", "ImageProcessing", "ImageProcessing", "true");
        applyStyleField("PosterOverlayPart", "AddText", "AddText", "true");
        applyStyleField("BackgroundOverlayPart", "AddText", "AddText", "true");
      } else if (posterStylePreset === "standard") {
        applyStyleField("PrerequisitePart", "UseLogo", "UseLogo", "false");
        applyStyleField("PrerequisitePart", "UseBGLogo", "UseBGLogo", "false");
        applyStyleField("PrerequisitePart", "UseClearlogo", "UseClearlogo", "false");
        applyStyleField("PrerequisitePart", "UseClearart", "UseClearart", "false");
        applyStyleField("OverlayPart", "ImageProcessing", "ImageProcessing", "false");
        applyStyleField("PosterOverlayPart", "AddText", "AddText", "false");
        applyStyleField("PosterOverlayPart", "AddBorder", "AddBorder", "false");
        applyStyleField("PosterOverlayPart", "AddOverlay", "AddOverlay", "false");
        applyStyleField("SeasonPosterOverlayPart", "AddText", "AddText", "false");
        applyStyleField("SeasonPosterOverlayPart", "AddBorder", "AddBorder", "false");
        applyStyleField("SeasonPosterOverlayPart", "AddOverlay", "AddOverlay", "false");
        applyStyleField("BackgroundOverlayPart", "AddText", "AddText", "false");
        applyStyleField("BackgroundOverlayPart", "AddBorder", "AddBorder", "false");
        applyStyleField("BackgroundOverlayPart", "AddOverlay", "AddOverlay", "false");
        const posterLangs = stripXxLang(finalConfig.PreferredLanguageOrder ?? finalConfig.ApiPart?.PreferredLanguageOrder);
        const seasonLangs = stripXxLang(finalConfig.PreferredSeasonLanguageOrder ?? finalConfig.ApiPart?.PreferredSeasonLanguageOrder);
        applyStyleField("ApiPart", "PreferredLanguageOrder", "PreferredLanguageOrder", posterLangs);
        applyStyleField("ApiPart", "PreferredSeasonLanguageOrder", "PreferredSeasonLanguageOrder", seasonLangs);
      } else if (posterStylePreset === "uniform-text") {
        applyStyleField("PrerequisitePart", "UseLogo", "UseLogo", "false");
        applyStyleField("PrerequisitePart", "UseBGLogo", "UseBGLogo", "false");
        applyStyleField("PrerequisitePart", "UseClearlogo", "UseClearlogo", "false");
        applyStyleField("PrerequisitePart", "UseClearart", "UseClearart", "false");
        applyStyleField("OverlayPart", "ImageProcessing", "ImageProcessing", "true");
        applyStyleField("PosterOverlayPart", "AddText", "AddText", "true");
        applyStyleField("BackgroundOverlayPart", "AddText", "AddText", "true");
      }

      // Save config updates
      await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: finalConfig }),
      });

      const shouldEnableDynamicOverlays = enableDynamicOverlays || nextDestination === "dynamic-overlays";

      if (shouldEnableDynamicOverlays) {
        const overlaysResponse = await fetch("/api/dynamic-overlays/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: true, change_detection_dry_run: true }),
        });
        const overlaysData = await overlaysResponse.json();
        if (!overlaysResponse.ok || !overlaysData.success) {
          throw new Error(overlaysData.error || "Failed to enable Dynamic Overlays.");
        }
      }

      // Save Schedule if enabled
      if (enableSchedule) {
        try {
          await fetch("/api/scheduler/enable", { method: "POST" });

          const payload = {
            time: newTime,
            description: "Onboarding Schedule",
            mode: newMode,
            frequency: frequency,
            month: newMonth,
          };

          if (newMode === "logoupdater") {
            payload.library = logoLibrary;
            payload.force_replace = logoForceReplace;
            payload.exif_check = logoExifCheck;
            payload.revert = logoRevert;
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

          await fetch("/api/scheduler/schedule", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
        } catch (scheduleErr) {
          console.error("Failed to setup schedule during onboarding", scheduleErr);
        }
      }

      // Mark onboarding as complete
      await fetch("/api/onboarding/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" }
      });

      const destinationRoutes = {
        blueprints: "/blueprints",
        "dynamic-overlays": "/dynamic-overlays?setupWizard=1",
        testing: "/run-modes?open=testing",
        dashboard: "/",
      };

      onComplete(destinationRoutes[nextDestination] || "/");
    } catch (err) {
      console.error("Failed to complete onboarding", err);
    } finally {
      setSaving(false);
    }
  };

  const handleSkipSetup = async () => {
    setSkipping(true);
    try {
      await fetch("/api/onboarding/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      console.error("Failed to mark onboarding complete on skip", err);
    } finally {
      setSkipping(false);
      onComplete("/");
    }
  };

  const renderServerForm = (type) => {
    if (type === 'silo') {
      return (
        <div className="mt-2 p-3 bg-theme-bg/30 rounded-lg flex flex-col gap-3 min-h-0 overflow-y-auto">
          <h4 className="font-semibold text-sm text-theme-primary flex items-center gap-2">
            <MediaServerLogo server="silo" className="w-4 h-4 rounded-sm" />
            {t("silo.name")}
          </h4>
          <label className="block text-xs font-medium text-theme-muted">
            {t("silo.serverUrl")}
            <ClearableInput value={config.SiloUrl} onChange={value => { handleChange("SiloUrl", value); setSiloValidated(false); setSiloLibsValid(false); }} placeholder="http://silo:8080" />
          </label>
          <label className="block text-xs font-medium text-theme-muted">
            {t("onboarding.apiKey")}
            <ClearableInput value={config.SiloAPIKey} onChange={value => { handleChange("SiloAPIKey", value); setSiloValidated(false); setSiloLibsValid(false); }} isPassword />
          </label>
          <div className="flex justify-end">
            <ValidateButton
              type="silo"
              config={config}
              label={t("onboarding.testConnection")}
              disabled={!config.SiloUrl || !config.SiloAPIKey}
              onSuccess={() => {
                setSiloValidated(true);
                setValidationErrors((prev) => ({ ...prev, silo: "" }));
              }}
              onError={(msg) => {
                setSiloValidated(false);
                setValidationErrors((prev) => ({ ...prev, silo: msg }));
              }}
            />
          </div>
          {validationErrors.silo && (
            <p role="alert" className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-md px-3 py-2">
              {validationErrors.silo}
            </p>
          )}
          <LibraryExclusionSelector value={config.SiloLibstoExclude || []} onChange={value => handleChange("SiloLibstoExclude", value)} mediaServerType="silo" config={config}
            disabled={!siloValidated} inlineMode={true} autoFetchTrigger={siloValidated} onValidStateChange={setSiloLibsValid} />
        </div>
      );
    }
    if (type === 'plex') {
      return (
        <div className="mt-2 p-3 bg-theme-bg/30 rounded-xl animate-fade-in flex flex-col h-full overflow-hidden">
          <h4 className="font-semibold text-sm text-theme-primary mb-2 flex items-center shrink-0">
            <img src="/plex.svg" alt="Plex" className="w-4 h-4 mr-2 object-contain" /> {t("onboarding.plexConfiguration")}
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 h-full min-h-0">
            <div className="space-y-3 shrink-0">
              <div>
                <label className="block text-xs font-medium text-theme-muted mb-1">{t("onboarding.plexUrl")}</label>
                <ClearableInput value={config.PlexUrl} onChange={val => handleChange("PlexUrl", val)} placeholder={t("onboarding.plexUrlExample") || "http://192.168.1.93:32400"} />
              </div>
              <div>
                <label className="flex items-center justify-between text-xs font-medium text-theme-muted mb-1">
                  {t("onboarding.plexToken")}
                  <a href="https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/" target="_blank" rel="noreferrer" className="text-[10px] text-theme-primary hover:underline font-normal">{t("onboarding.howToFindThis")}</a>
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <ClearableInput value={config.PlexToken} onChange={val => handleChange("PlexToken", val)} placeholder={t("onboarding.yourPlexToken")} isPassword />
                  </div>
                  <PlexOAuthButton onTokenReceived={(token) => handleChange("PlexToken", token)} className="h-[38px] shrink-0" />
                </div>
              </div>
              <div className="flex justify-end pt-1 shrink-0">
                <ValidateButton
                  type="plex"
                  config={config}
                  label={t("onboarding.testConnection")}
                  disabled={!config.PlexUrl || !config.PlexToken}
                  onSuccess={() => {
                    setPlexValidated(true);
                    setValidationErrors((prev) => ({ ...prev, plex: "" }));
                  }}
                  onError={(msg) => {
                    setPlexValidated(false);
                    setValidationErrors((prev) => ({ ...prev, plex: msg }));
                  }}
                />
              </div>
              {validationErrors.plex && (
                <p role="alert" className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-md px-3 py-2">
                  {validationErrors.plex}
                </p>
              )}
            </div>
            <div className="pl-4 h-full min-h-[160px] max-h-full border-l border-white/5">
              <LibraryExclusionSelector
                value={config.PlexLibstoExclude || []}
                onChange={(val) => handleChange('PlexLibstoExclude', val)}
                mediaServerType="plex"
                config={config}
                disabled={!config.PlexUrl || !config.PlexToken}
                inlineMode={true}
                autoFetchTrigger={plexValidated}
                onValidStateChange={setPlexLibsValid}
              />
            </div>
          </div>
        </div>
      );
    }
    if (type === 'jellyfin') {
      return (
        <div className="mt-2 p-3 bg-theme-bg/30 rounded-xl animate-fade-in flex flex-col h-full overflow-hidden">
          <h4 className="font-semibold text-sm text-theme-primary mb-2 flex items-center shrink-0">
            <img src="/jellyfin.svg" alt="Jellyfin" className="w-4 h-4 mr-2 object-contain" />{t("onboarding.jellyfinConfiguration")}</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 h-full min-h-0">
            <div className="space-y-3 shrink-0">
              <div className="text-xs text-theme-muted bg-theme-primary/10 border border-theme-primary/20 p-2 rounded-lg flex items-start gap-2">
                <Rocket className="w-4 h-4 shrink-0 text-theme-primary" />
                <div>{t("onboarding.noteAnOfficial")}<a href="https://fscorrupt.github.io/posterizarr/jellyfin_plugin/" target="_blank" rel="noreferrer" className="text-theme-primary hover:underline font-medium flex items-center gap-1 inline-flex">{t("onboarding.jellyfinPlugin")}<ExternalLink className="w-3 h-3" /></a> is available to act as an asset middleware for Posterizarr.
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-theme-muted mb-1">{t("onboarding.jellyfinUrl")}</label>
                <ClearableInput value={config.JellyfinUrl} onChange={val => handleChange("JellyfinUrl", val)} placeholder={t("onboarding.jellyfinUrlExample") || "http://192.168.1.93:8096"} />
              </div>
              <div>
                <label className="block text-xs font-medium text-theme-muted mb-1">{t("onboarding.apiKey")}</label>
                <ClearableInput value={config.JellyfinAPIKey} onChange={val => handleChange("JellyfinAPIKey", val)} placeholder={t("onboarding.jellyfinApiKey")} isPassword />
              </div>
              <div className="flex justify-end pt-1 shrink-0">
                <ValidateButton
                  type="jellyfin"
                  config={config}
                  label={t("onboarding.testConnection")}
                  disabled={!config.JellyfinUrl || !config.JellyfinAPIKey}
                  onSuccess={() => {
                    setJellyfinValidated(true);
                    setValidationErrors((prev) => ({ ...prev, jellyfin: "" }));
                  }}
                  onError={(msg) => {
                    setJellyfinValidated(false);
                    setValidationErrors((prev) => ({ ...prev, jellyfin: msg }));
                  }}
                />
              </div>
              {validationErrors.jellyfin && (
                <p role="alert" className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-md px-3 py-2">
                  {validationErrors.jellyfin}
                </p>
              )}
            </div>
            <div className="pl-4 h-full min-h-[160px] max-h-full border-l border-white/5">
              <LibraryExclusionSelector
                value={config.JellyfinLibstoExclude || []}
                onChange={(val) => handleChange('JellyfinLibstoExclude', val)}
                mediaServerType="jellyfin"
                config={config}
                disabled={!config.JellyfinUrl || !config.JellyfinAPIKey}
                inlineMode={true}
                autoFetchTrigger={jellyfinValidated}
                onValidStateChange={setJellyfinLibsValid}
              />
            </div>
          </div>
        </div>
      );
    }
    if (type === 'emby') {
      return (
        <div className="mt-2 p-3 bg-theme-bg/30 rounded-xl animate-fade-in flex flex-col h-full overflow-hidden">
          <h4 className="font-semibold text-sm text-theme-primary mb-2 flex items-center shrink-0">
            <img src="/emby.svg" alt="Emby" className="w-4 h-4 mr-2 object-contain" />{t("onboarding.embyConfiguration")}</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 h-full min-h-0">
            <div className="space-y-3 shrink-0">
              <div className="text-xs text-theme-muted bg-theme-primary/10 border border-theme-primary/20 p-2 rounded-lg flex items-start gap-2">
                <Rocket className="w-4 h-4 shrink-0 text-theme-primary" />
                <div>{t("onboarding.noteAnOfficial")}<a href="https://fscorrupt.github.io/posterizarr/emby_plugin/" target="_blank" rel="noreferrer" className="text-theme-primary hover:underline font-medium flex items-center gap-1 inline-flex">{t("onboarding.embyPlugin")}<ExternalLink className="w-3 h-3" /></a> is available to act as an asset middleware for Posterizarr.
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-theme-muted mb-1">{t("onboarding.embyUrl")}</label>
                <ClearableInput value={config.EmbyUrl} onChange={val => handleChange("EmbyUrl", val)} placeholder={t("onboarding.embyUrlExample") || "http://192.168.1.93:8096/emby"} />
              </div>
              <div>
                <label className="block text-xs font-medium text-theme-muted mb-1">{t("onboarding.apiKey")}</label>
                <ClearableInput value={config.EmbyAPIKey} onChange={val => handleChange("EmbyAPIKey", val)} placeholder={t("onboarding.embyApiKey")} isPassword />
              </div>
              <div className="flex justify-end pt-1 shrink-0">
                <ValidateButton
                  type="emby"
                  config={config}
                  label={t("onboarding.testConnection")}
                  disabled={!config.EmbyUrl || !config.EmbyAPIKey}
                  onSuccess={() => {
                    setEmbyValidated(true);
                    setValidationErrors((prev) => ({ ...prev, emby: "" }));
                  }}
                  onError={(msg) => {
                    setEmbyValidated(false);
                    setValidationErrors((prev) => ({ ...prev, emby: msg }));
                  }}
                />
              </div>
              {validationErrors.emby && (
                <p role="alert" className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-md px-3 py-2">
                  {validationErrors.emby}
                </p>
              )}
            </div>
            <div className="pl-4 h-full min-h-[160px] max-h-full border-l border-white/5">
              <LibraryExclusionSelector
                value={config.EmbyLibstoExclude || []}
                onChange={(val) => handleChange('EmbyLibstoExclude', val)}
                mediaServerType="emby"
                config={config}
                disabled={!config.EmbyUrl || !config.EmbyAPIKey}
                inlineMode={true}
                autoFetchTrigger={embyValidated}
                onValidStateChange={setEmbyLibsValid}
              />
            </div>
          </div>
        </div>
      );
    }
    return null;
  };

  const renderStepContent = () => {
    switch (STEPS[currentStep]?.id) {
      case "welcome": // Welcome
        return (
          <div className="flex flex-col items-center justify-center text-center space-y-6 animate-fade-in py-10">
            <div className="mb-4">
              <img src="/logo.png" alt="Posterizarr Logo" className="h-24 object-contain" />
            </div>
            <p className="text-theme-muted max-w-md text-lg">
              Posterizarr automates artwork styling for your media server. Configure the essentials in a few steps.
            </p>
          </div>
        );
      case "server": // Server
        return (
          <div className="animate-fade-in flex flex-col h-full">
            {!primaryServer && (
              <div className="shrink-0 mb-4 animate-fade-in">
                <h3 className="text-xl font-bold text-white mb-1">{t("onboarding.primaryMediaServer")}</h3>
                <p className="text-sm text-theme-muted">{t("onboarding.selectPrimaryServer")}</p>
              </div>
            )}

            <div className={`grid grid-cols-1 min-[440px]:grid-cols-2 md:grid-cols-4 gap-3 shrink-0 transition-all duration-300 ${primaryServer ? 'mb-2' : 'mb-6'}`}>
              <button
                onClick={() => setPrimaryServer('plex')}
                className={`py-2 px-3 rounded-xl flex flex-row items-center justify-center transition-all ${primaryServer === 'plex' ? 'bg-theme-primary/15 text-theme-primary shadow-sm ring-1 ring-theme-primary/50' : 'bg-theme-bg-dark/40 text-theme-muted hover:bg-theme-bg-dark/60'}`}
              >
                <MediaServerLogo server="plex" className="w-5 h-5 mr-2 drop-shadow-md opacity-90 transition-transform hover:scale-110" />
                <span className="font-semibold text-sm">Plex</span>
              </button>
              <button
                onClick={() => setPrimaryServer('jellyfin')}
                className={`py-2 px-3 rounded-xl flex flex-row items-center justify-center transition-all ${primaryServer === 'jellyfin' ? 'bg-theme-primary/15 text-theme-primary shadow-sm ring-1 ring-theme-primary/50' : 'bg-theme-bg-dark/40 text-theme-muted hover:bg-theme-bg-dark/60'}`}
              >
                <MediaServerLogo server="jellyfin" className="w-5 h-5 mr-2 drop-shadow-md opacity-90 transition-transform hover:scale-110" />
                <span className="font-semibold text-sm">Jellyfin</span>
              </button>
              <button
                onClick={() => setPrimaryServer('emby')}
                className={`py-2 px-3 rounded-xl flex flex-row items-center justify-center transition-all ${primaryServer === 'emby' ? 'bg-theme-primary/15 text-theme-primary shadow-sm ring-1 ring-theme-primary/50' : 'bg-theme-bg-dark/40 text-theme-muted hover:bg-theme-bg-dark/60'}`}
              >
                <MediaServerLogo server="emby" className="w-5 h-5 mr-2 drop-shadow-md opacity-90 transition-transform hover:scale-110" />
                <span className="font-semibold text-sm">Emby</span>
              </button>
              <button onClick={() => setPrimaryServer('silo')}
                className={`py-2 px-3 rounded-lg flex items-center justify-center transition-all ${primaryServer === 'silo' ? 'bg-theme-primary/15 text-theme-primary ring-1 ring-theme-primary/50' : 'bg-theme-bg-dark/40 text-theme-muted hover:bg-theme-bg-dark/60'}`}>
                <MediaServerLogo server="silo" className="w-5 h-5 mr-2 rounded-sm" />
                <span className="font-semibold text-sm">Silo</span>
              </button>
            </div>

            <div className="flex-1 flex flex-col min-h-0">
              <SiloSupportNotice enabled={primaryServer === "silo"} />
              {primaryServer && renderServerForm(primaryServer)}
            </div>

            {primaryServer === 'plex' && (
              <div className="mt-4 border-t border-white/5 pt-4 animate-fade-in shrink-0">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h4 className="font-semibold text-sm text-white">{t("onboarding.syncFromPlex")}</h4>
                    <p className="text-xs text-theme-muted">{t("onboarding.syncFromPlexDesc")}</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" className="sr-only peer" checked={syncFromPlex} onChange={(e) => {
                      setSyncFromPlex(e.target.checked);
                      if (!e.target.checked) setPlexSyncServer(null);
                    }} />
                    <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
                  </label>
                </div>

                {syncFromPlex && (
                  <div className="space-y-3 animate-fade-in">
                    <p className="text-xs text-theme-muted">{t("onboarding.selectSecondaryServer")}</p>
                    <div className="grid grid-cols-2 gap-4">
                      <button
                        onClick={() => setPlexSyncServer('jellyfin')}
                        className={`py-2 px-3 rounded-xl flex items-center justify-center transition-all font-medium text-sm ${plexSyncServer === 'jellyfin' ? 'bg-theme-primary/15 text-theme-primary shadow-sm' : 'bg-theme-bg-dark/40 text-theme-muted hover:bg-theme-bg-dark/60'}`}
                      >
                        <img src="/jellyfin.svg" alt="Jellyfin" className="w-4 h-4 mr-2 object-contain" /> Jellyfin
                      </button>
                      <button
                        onClick={() => setPlexSyncServer('emby')}
                        className={`py-2 px-3 rounded-xl flex items-center justify-center transition-all font-medium text-sm ${plexSyncServer === 'emby' ? 'bg-theme-primary/15 text-theme-primary shadow-sm' : 'bg-theme-bg-dark/40 text-theme-muted hover:bg-theme-bg-dark/60'}`}
                      >
                        <img src="/emby.svg" alt="Emby" className="w-4 h-4 mr-2 object-contain" /> Emby
                      </button>
                    </div>
                    {plexSyncServer && renderServerForm(plexSyncServer)}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      case "keys": // API Keys
        return (
          <div className="space-y-4 animate-fade-in flex flex-col h-full">
            <div className="shrink-0">
              <h3 className="text-xl font-bold text-white mb-1">{t("onboarding.apiKeys")}</h3>
              <p className="text-sm text-theme-muted">{t("onboarding.requiredToFetchArtwork")}</p>
            </div>

            <div className="flex flex-col gap-3 flex-1 justify-center max-w-2xl mx-auto w-full">
              {/* TMDb Card */}
              <div className={`p-3 rounded-xl flex flex-row items-center gap-4 transition-colors ${hasTmdb ? "bg-theme-bg/50 border border-emerald-500/30" : "bg-theme-bg/30 border border-transparent hover:bg-theme-bg/50"}`}>
                <div className="flex-1">
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-sm font-medium text-white flex items-center flex-wrap gap-1.5">
                      <img src="/tmdb.png" alt="TMDb" className="w-5 h-5 mr-1 object-contain rounded" />
                      <span>{t("onboarding.tmdbApiTokenRequired")}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium">
                        {t("onboarding.badgeFreeInstant")}
                      </span>
                      {hasTmdb ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold flex items-center gap-0.5">
                          <Check className="w-2.5 h-2.5" /> {t("onboarding.badgeActive")}
                        </span>
                      ) : (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-theme-muted">
                          {hasTvdb ? t("onboarding.badgeOptional") : t("onboarding.badgeRequired", "Required (at least one)")}
                        </span>
                      )}
                    </label>
                    <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer" className="text-[10px] text-theme-primary flex items-center hover:underline">
                      {t("onboarding.howToGet")}<ExternalLink className="w-3 h-3 ml-1" />
                    </a>
                  </div>
                  <ClearableInput value={config.tmdbtoken} onChange={val => handleChange("tmdbtoken", val)} placeholder={t("onboarding.v3ApiKeyV4Token")} isPassword />
                  <p className="text-[10px] text-theme-muted mt-1.5 leading-tight">{t("onboarding.tmdbNote")}</p>
                </div>
                <div className="mt-2">
                  <ValidateButton type="tmdb" config={config} label={t("onboarding.test")} disabled={!config.tmdbtoken} />
                </div>
              </div>

              {/* TVDb Card */}
              <div className={`p-3 rounded-xl flex flex-row items-center gap-4 transition-colors ${hasTvdb ? "bg-theme-bg/50 border border-blue-500/30" : "bg-theme-bg/30 border border-transparent hover:bg-theme-bg/50"}`}>
                <div className="flex-1">
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-sm font-medium text-white flex items-center flex-wrap gap-1.5">
                      <img src="/tvdb.png" alt="TVDb" className="w-5 h-5 mr-1 object-contain rounded bg-white/10 p-0.5" />
                      <span>{t("onboarding.tvdbApiKeyRequired")}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 font-medium">
                        {t("onboarding.badgeProjectOrPin")}
                      </span>
                      {hasTvdb ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 font-semibold flex items-center gap-0.5">
                          <Check className="w-2.5 h-2.5" /> {t("onboarding.badgeActive")}
                        </span>
                      ) : (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-theme-muted">
                          {t("onboarding.badgeOptional")}
                        </span>
                      )}
                    </label>
                    <a href="https://thetvdb.com/api-information" target="_blank" rel="noreferrer" className="text-[10px] text-theme-primary flex items-center hover:underline">
                      {t("onboarding.howToGet")}<ExternalLink className="w-3 h-3 ml-1" />
                    </a>
                  </div>
                  <ClearableInput value={config.tvdbapi} onChange={val => handleChange("tvdbapi", val)} placeholder={t("onboarding.v4ApiKey")} isPassword />
                  <p className="text-[10px] text-theme-muted mt-1.5 leading-tight">{t("onboarding.tvdbNote")}</p>
                </div>
                <div className="mt-2">
                  <ValidateButton type="tvdb" config={config} label={t("onboarding.test")} disabled={!config.tvdbapi} />
                </div>
              </div>

              {/* Fanart.tv Card */}
              <div className={`p-3 rounded-xl flex flex-row items-center gap-4 transition-colors ${hasFanart ? "bg-theme-bg/50 border border-purple-500/30" : "bg-theme-bg/30 border border-transparent hover:bg-theme-bg/50"}`}>
                <div className="flex-1">
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-sm font-medium text-white flex items-center flex-wrap gap-1.5">
                      <img src="/fanart.png" alt="Fanart" className="w-5 h-5 mr-1 object-contain rounded" />
                      <span>{t("onboarding.fanartTvApiKeyRequired")}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-400 border border-purple-500/20 font-medium">
                        (Free)
                      </span>
                      {hasFanart ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 font-semibold flex items-center gap-0.5">
                          <Check className="w-2.5 h-2.5" /> {t("onboarding.badgeActive")}
                        </span>
                      ) : (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-theme-muted">
                          {t("onboarding.badgeOptional")}
                        </span>
                      )}
                    </label>
                    <a href="https://fanart.tv/get-an-api-key/" target="_blank" rel="noreferrer" className="text-[10px] text-theme-primary flex items-center hover:underline">
                      {t("onboarding.howToGet")}<ExternalLink className="w-3 h-3 ml-1" />
                    </a>
                  </div>
                  <ClearableInput value={config.FanartTvAPIKey} onChange={val => handleChange("FanartTvAPIKey", val)} placeholder={t("onboarding.personalApiKey")} isPassword />
                  <p className="text-[10px] text-theme-muted mt-1.5 leading-tight">{t("onboarding.fanartNote")}</p>
                </div>
                <div className="mt-2">
                  <ValidateButton type="fanart" config={config} label={t("onboarding.test")} disabled={!config.FanartTvAPIKey} />
                </div>
              </div>

              {/* Activated Providers Bar */}
              <div className="p-3 bg-theme-bg/40 rounded-xl border border-white/5 flex flex-col gap-2 mt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-theme-primary" />
                    {t("onboarding.activeProviders")}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {hasTmdb && (
                      <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1 font-medium">
                        <Check className="w-3 h-3" /> TMDb
                      </span>
                    )}
                    {hasTvdb && (
                      <span className="text-xs px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 flex items-center gap-1 font-medium">
                        <Check className="w-3 h-3" /> TVDb
                      </span>
                    )}
                    {hasFanart && (
                      <span className="text-xs px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center gap-1 font-medium">
                        <Check className="w-3 h-3" /> Fanart.tv
                      </span>
                    )}
                    <span className="text-xs px-2 py-0.5 rounded bg-white/10 text-white/80 border border-white/10 flex items-center gap-1">
                      <Server className="w-3 h-3" /> {t("onboarding.localServerFallback")}
                    </span>
                    {!hasTmdb && !hasTvdb && (
                      <span className="text-xs px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {t("onboarding.atLeastOneProviderRequired")}
                      </span>
                    )}
                  </div>
                </div>

                {/* Primary Provider Selector when both are present */}
                {hasTmdb && hasTvdb && (
                  <div className="pt-2 border-t border-white/5 flex items-center justify-between text-xs">
                    <span className="text-theme-muted font-medium">{t("onboarding.primaryProvider")}</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setFavProvider("TMDB")}
                        className={`px-3 py-1 rounded text-xs font-semibold transition-all ${
                          favProvider === "TMDB"
                            ? "bg-theme-primary text-black shadow-sm"
                            : "bg-white/5 text-theme-muted hover:bg-white/10"
                        }`}
                      >
                        TMDb (Recommended)
                      </button>
                      <button
                        type="button"
                        onClick={() => setFavProvider("TVDB")}
                        className={`px-3 py-1 rounded text-xs font-semibold transition-all ${
                          favProvider === "TVDB"
                            ? "bg-theme-primary text-black shadow-sm"
                            : "bg-white/5 text-theme-muted hover:bg-white/10"
                        }`}
                      >
                        TVDb
                      </button>
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-theme-muted">
                  {t("onboarding.onlyConfiguredProvidersUsed")}
                </p>
              </div>
            </div>
          </div>
        );
      case "auto": // Automation
        return (
          <div className="space-y-6 animate-fade-in">
            <h3 className="text-2xl font-bold text-white mb-2">{t("onboarding.automationPreferences")}</h3>
            <p className="text-theme-muted mb-6">{t("onboarding.configureHowPosterizarrProcesses")}</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50 hover:border-theme-primary/50 transition-colors">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.assetCleanup")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.removeUnusedAssets")}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={config.AssetCleanup === "true"} onChange={e => handleChange("AssetCleanup", e.target.checked ? "true" : "false")} />
                  <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
                </label>
              </div>
              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50 hover:border-theme-primary/50 transition-colors">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.skipAsianTitles")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.skipProcessingAsianMedia")}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={config.SkipJapTitle === "true"} onChange={e => handleChange("SkipJapTitle", e.target.checked ? "true" : "false")} />
                  <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
                </label>
              </div>
              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50 hover:border-theme-primary/50 transition-colors">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.skipTbaItems")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.skipItemsToBeAnnounced")}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={config.SkipTBA === "true"} onChange={e => handleChange("SkipTBA", e.target.checked ? "true" : "false")} />
                  <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
                </label>
              </div>
            </div>
          </div>
        );
      case "perf": // Performance
        return (
          <div className="space-y-6 animate-fade-in">
            <h3 className="text-2xl font-bold text-white mb-2">{t("onboarding.performanceQuality")}</h3>
            <p className="text-theme-muted mb-6">{t("onboarding.tuneResourceUsage")}</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.imageProcessing")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.useAdvancedImageMagickProcessing")}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={config.ImageProcessing === "true"} onChange={e => handleChange("ImageProcessing", e.target.checked ? "true" : "false")} />
                  <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
                </label>
              </div>

              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.outputQuality")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.setJpegQualityCompression")}</p>
                </div>
                <div className="flex items-center gap-2">
                  <input type="number" min="1" max="100" className="w-20 bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-3 py-1.5 text-gray-900 font-semibold text-right focus:border-theme-primary focus:ring-1 focus:ring-theme-primary" value={(config.outputQuality || "92").replace('%', '')} onChange={e => handleChange("outputQuality", `${e.target.value}%`)} />
                  <span className="text-white font-medium">%</span>
                </div>
              </div>

              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.maxLogsRetained")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.previousRunLogsToKeep")}</p>
                </div>
                <input type="number" min="1" max="50" className="w-24 bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-3 py-1.5 text-gray-900 font-semibold text-right focus:border-theme-primary focus:ring-1 focus:ring-theme-primary" value={config.maxLogs} onChange={e => handleChange("maxLogs", e.target.value)} />
              </div>

              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.parallelJobs")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.concurrentPosterCreations")}</p>
                </div>
                <input type="number" min="1" max="50" className="w-24 bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-3 py-1.5 text-gray-900 font-semibold text-right focus:border-theme-primary focus:ring-1 focus:ring-theme-primary" value={config.ParallelJobs} onChange={e => handleChange("ParallelJobs", e.target.value)} />
              </div>
            </div>
          </div>
        );
      case "notif": // Notifications
        return (
          <div className="space-y-6 animate-fade-in">
            <h3 className="text-2xl font-bold text-white mb-2">{t("onboarding.notifications")}</h3>
            <p className="text-theme-muted mb-6">{t("onboarding.receiveAlertsWhenPosterizarrCompletes")}</p>

            <div className="grid grid-cols-1 min-[440px]:grid-cols-3 gap-3 sm:gap-4 mb-6">
              <button
                onClick={() => setNotificationType('none')}
                className={`py-3 px-4 rounded-lg border flex flex-col items-center justify-center transition-all font-medium ${notificationType === 'none' ? 'bg-theme-primary/10 border-theme-primary text-theme-primary shadow-inner shadow-theme-primary/10' : 'bg-theme-bg-dark border-theme-border text-theme-muted hover:border-theme-primary/50'}`}
              >{t("onboarding.none") || "None"}</button>
              <button
                onClick={() => setNotificationType('discord')}
                className={`py-3 px-4 rounded-lg border flex flex-col items-center justify-center transition-all font-medium ${notificationType === 'discord' ? 'bg-[#5865F2]/10 border-[#5865F2] text-[#5865F2] shadow-inner shadow-[#5865F2]/10' : 'bg-theme-bg-dark border-theme-border text-theme-muted hover:border-[#5865F2]/50'}`}
              >{t("onboarding.discord")}</button>
              <button
                onClick={() => setNotificationType('apprise')}
                className={`py-3 px-4 rounded-lg border flex flex-col items-center justify-center transition-all font-medium ${notificationType === 'apprise' ? 'bg-green-500/10 border-green-500 text-green-500 shadow-inner shadow-green-500/10' : 'bg-theme-bg-dark border-theme-border text-theme-muted hover:border-green-500/50'}`}
              >{t("onboarding.apprise")}</button>
            </div>

            {notificationType === 'discord' && (
              <div className="p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50 animate-fade-in">
                <label className="block text-sm font-medium text-white mb-2">{t("onboarding.discordWebhookUrl")}</label>
                <ClearableInput value={config.Discord} onChange={val => handleChange("Discord", val)} placeholder={t("onboarding.discordWebhookUrlExample") || "https://discordapp.com/api/webhooks/..."} />

                <div className="mt-4 pt-4 border-t border-theme-border/30">
                  <label className="block text-sm font-medium text-white mb-2">{t("onboarding.discordBotName")}</label>
                <ClearableInput value={config.DiscordUserName} onChange={val => handleChange("DiscordUserName", val)} placeholder="" />
                </div>
              </div>
            )}

            {notificationType === 'apprise' && (
              <div className="p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50 animate-fade-in">
                <div className="flex justify-between items-center mb-2">
                  <label className="text-sm font-medium text-white flex items-center">{t("onboarding.appriseUrl")}</label>
                  <a href="https://github.com/caronc/apprise/wiki" target="_blank" rel="noreferrer" className="text-xs text-theme-primary flex items-center hover:underline">{t("onboarding.howToGuide")}<ExternalLink className="w-3 h-3 ml-1" />
                  </a>
                </div>
                <ClearableInput value={config.AppriseUrl} onChange={val => handleChange("AppriseUrl", val)} placeholder={t("onboarding.discordWebhookUrlExample")} />
                <p className="text-xs text-theme-muted mt-2">{t("onboarding.usesAppriseSupportsDiscord")}</p>
                <div className="mt-4 flex justify-end">
                  <ValidateButton type="apprise" config={config} label={t("onboarding.testConnection")} disabled={!config.AppriseUrl} />
                </div>
              </div>
            )}

            {/* Uptime Kuma Section */}
            <div className="mt-8 border-t border-theme-border/50 pt-6">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.uptimeKumaHealthCheck")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.sendPushNotificationToUptimeKuma")}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={config.UseUptimeKuma === "true"} onChange={e => handleChange("UseUptimeKuma", e.target.checked ? "true" : "false")} />
                  <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
                </label>
              </div>

              {config.UseUptimeKuma === "true" && (
                <div className="p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50 animate-fade-in">
                  <label className="block text-sm font-medium text-white mb-2">{t("onboarding.pushUrl")}</label>
                  <ClearableInput value={config.UptimeKumaUrl} onChange={val => handleChange("UptimeKumaUrl", val)} placeholder={t("onboarding.uptimeKumaPushUrlExample")} />
                  <div className="mt-4 flex justify-end">
                    <ValidateButton type="uptimekuma" config={config} label={t("onboarding.testConnection")} disabled={!config.UptimeKumaUrl} />
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      case "style": { // Poster Style
        const styleOptions = [
          {
            id: "clearlogo",
            recommended: true,
            preview: "/blueprint-previews/clearlogo-instead-of-text_poster.png",
            title: t("onboarding.posterStyleClearLogoTitle", "Textless + Original ClearLogos"),
            badge: t("onboarding.posterStyleClearLogoBadge", "Recommended"),
            description: t(
              "onboarding.posterStyleClearLogoDesc",
              "Fetches clean textless posters and places each movie or show's official logo in a consistent position so overlay badges never cover titles (falls back to standard posters if no logo exists)."
            ),
          },
          {
            id: "standard",
            recommended: false,
            preview: "/blueprint-previews/minimalist-posters_en.png",
            title: t("onboarding.posterStyleStandardTitle", "Standard Posters (Kometa-style)"),
            badge: null,
            description: t(
              "onboarding.posterStyleStandardDesc",
              "Keeps regular posters with their built-in title art, without drawing custom text, borders, or overlays. Ideal if you mainly want Dynamic Overlays badges."
            ),
          },
          {
            id: "uniform-text",
            recommended: false,
            preview: "/blueprint-previews/only-text.png",
            title: t("onboarding.posterStyleUniformTitle", "Textless + Uniform Text"),
            badge: null,
            description: t(
              "onboarding.posterStyleUniformDesc",
              "Classic Posterizarr look: fetches textless posters and draws clean, uniform typography across your entire library."
            ),
          },
        ];

        return (
          <div className="space-y-4 animate-fade-in">
            <div>
              <h3 className="text-2xl font-bold text-white mb-1">
                {t("onboarding.posterStyleTitle", "Choose Your Base Poster Style")}
              </h3>
              <p className="text-sm text-theme-muted">
                {t(
                  "onboarding.posterStyleIntro",
                  "This sets how Posterizarr builds your clean base posters before optional Dynamic Overlays are applied."
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {styleOptions.map((opt) => {
                const isSelected = posterStylePreset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setPosterStylePreset(opt.id);
                      setConfig((prev) => ({
                        ...prev,
                        ImageProcessing: opt.id === "standard" ? "false" : "true",
                      }));
                    }}
                    className={`group rounded-xl border text-left transition-all overflow-hidden flex flex-col ${
                      isSelected
                        ? "bg-theme-primary/15 border-theme-primary ring-1 ring-theme-primary/50 shadow-md"
                        : "bg-theme-bg/50 border-theme-border/60 hover:border-theme-primary/50"
                    }`}
                  >
                    <div className="relative h-44 w-full bg-black/50 flex items-center justify-center p-2 overflow-hidden">
                      <img
                        src={opt.preview}
                        alt={opt.title}
                        className="h-full w-auto max-w-full object-contain rounded shadow-sm group-hover:scale-[1.02] transition-transform"
                      />
                      {isSelected && (
                        <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-theme-primary text-black flex items-center justify-center shadow">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                      )}
                      {opt.badge && (
                        <span className="absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          {opt.badge}
                        </span>
                      )}
                    </div>
                    <div className="p-3.5 space-y-1.5 flex-1">
                      <div className="text-sm font-semibold text-white leading-snug">{opt.title}</div>
                      <p className="text-xs text-theme-muted leading-relaxed">{opt.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <p className="text-xs text-theme-muted text-center">
              {t(
                "onboarding.posterStyleFooterHint",
                "You can switch presets or fine-tune fonts, colors, and borders anytime under Blueprints or Config → Global Visuals."
              )}
            </p>
          </div>
        );
      }
      case "overlays": // Dynamic Overlays
        return (
          <div className="space-y-6 animate-fade-in">
            <h3 className="text-2xl font-bold text-white mb-2">{t("onboarding.dynamicOverlaysTitle")}</h3>
            <p className="text-theme-muted mb-6">{t("onboarding.dynamicOverlaysIntro")}</p>

            <div className="flex items-center justify-between gap-4 p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50">
              <div>
                <h4 className="font-semibold text-white">{t("onboarding.dynamicOverlaysEnable")}</h4>
                <p className="text-sm text-theme-muted">{t("onboarding.dynamicOverlaysDescription")}</p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  className="sr-only peer"
                  checked={enableDynamicOverlays}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setEnableDynamicOverlays(checked);
                    if (checked) {
                      setNextDestination("dynamic-overlays");
                    } else if (nextDestination === "dynamic-overlays") {
                      setNextDestination("blueprints");
                    }
                  }}
                />
                <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
              </label>
            </div>

            <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-sm text-theme-muted">
              {enableDynamicOverlays
                ? t("onboarding.dynamicOverlaysEnabledHint")
                : t("onboarding.dynamicOverlaysDisabledHint")}
            </div>
          </div>
        );
      case "schedule": // Schedule
        return (
          <div className="space-y-6 animate-fade-in">
            <h3 className="text-2xl font-bold text-white mb-2">{t("onboarding.automatedSchedule")}</h3>
            <p className="text-theme-muted mb-6">{t("onboarding.configureWhenPosterizarrShouldRun") || "Configure exactly when Posterizarr should run."}</p>

            <div className="space-y-5">
              <div className="flex items-center justify-between p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50">
                <div>
                  <h4 className="font-semibold text-white">{t("onboarding.enableAutomation")}</h4>
                  <p className="text-sm text-theme-muted">{t("onboarding.turnOnScheduler")}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={enableSchedule} onChange={e => setEnableSchedule(e.target.checked)} />
                  <div className="w-11 h-6 bg-theme-bg peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-theme-primary"></div>
                </label>
              </div>

              {enableSchedule && (
                <div className="p-4 bg-theme-bg/50 rounded-xl border border-theme-border/50 animate-fade-in space-y-4">
                  <div className="flex flex-col md:flex-row gap-4">
                    {/* Time Input */}
                    {frequency !== "interval" && (
                      <div className="flex-1">
                        <label className="block text-sm font-medium text-white mb-2">{t("onboarding.timeHhMm")}</label>
                        <input type="time" className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-semibold focus:border-theme-primary focus:ring-1 focus:ring-theme-primary" value={newTime} onChange={e => setNewTime(e.target.value)} required />
                      </div>
                    )}

                    {/* Mode Selector */}
                    <div className="flex-1">
                      <label className="block text-sm font-medium text-white mb-2">{t("onboarding.runMode")}</label>
                      <select value={newMode} onChange={(e) => setNewMode(e.target.value)} className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary appearance-none">
                        {runModes.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                      </select>
                    </div>

                    {/* Frequency Selector */}
                    <div className="flex-1">
                      <label className="block text-sm font-medium text-white mb-2">{t("onboarding.frequency")}</label>
                      <select value={frequency} onChange={(e) => setFrequency(e.target.value)} className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary appearance-none">
                        {frequencies.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-col md:flex-row gap-4">
                    {/* Interval specifics */}
                    {frequency === "interval" && (
                      <div className="flex-1 flex gap-2">
                        <div className="flex-1">
                           <label className="block text-sm font-medium text-white mb-2">{t("onboarding.every")}</label>
                           <input type="number" min="1" value={intervalValue} onChange={(e) => setIntervalValue(Math.max(1, parseInt(e.target.value) || 1))} className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary" />
                        </div>
                        <div className="flex-1">
                          <label className="block text-sm font-medium text-white mb-2">{t("onboarding.unit")}</label>
                          <select value={intervalUnit} onChange={(e) => setIntervalUnit(e.target.value)} className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary appearance-none">
                            {intervalUnits.map(unit => <option key={unit.id} value={unit.id}>{unit.label}</option>)}
                          </select>
                        </div>
                      </div>
                    )}

                    {/* Monthly specifics */}
                    {frequency === "monthly" && (
                      <div className="flex-1 flex gap-2">
                         <div className="flex-1">
                           <label className="block text-sm font-medium text-white mb-2">Month</label>
                           <select value={newMonth} onChange={(e) => setNewMonth(e.target.value)} className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary appearance-none">
                             {months.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                           </select>
                         </div>
                         <div className="flex-1">
                           <label className="block text-sm font-medium text-white mb-2">{t("onboarding.daysOfMonth")}</label>
                           <input type="text" placeholder={t("onboarding.eg1_15_30")} value={dayOfMonth} onChange={e => setDayOfMonth(e.target.value)} className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary placeholder-gray-500" />
                         </div>
                      </div>
                    )}

                    {/* Weekly specifics */}
                    {frequency === "weekly" && (
                      <div className="flex-1">
                        <label className="block text-sm font-medium text-white mb-2">{t("onboarding.dayOfWeek")}</label>
                        <select value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)} className="w-full bg-white border border-transparent hover:bg-gray-50 transition-all rounded-lg px-4 py-2.5 text-gray-900 font-medium focus:border-theme-primary focus:ring-1 focus:ring-theme-primary appearance-none">
                          {daysOfWeek.map(day => <option key={day.id} value={day.id}>{day.label}</option>)}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Logo Updater Options */}
                  {newMode === "logoupdater" && (
                    <div className="flex flex-col md:flex-row gap-4 p-4 mt-4 bg-[#8b5cf6]/10 border border-[#8b5cf6]/30 rounded-lg">
                      <div className="flex-1">
                        <label className="block text-xs font-medium text-[#c4b5fd] mb-1">{t("onboarding.plexLibrary")}</label>
                        <input type="text" value={logoLibrary} onChange={(e) => setLogoLibrary(e.target.value)} placeholder={t("onboarding.libraryNameOrAll")} className="w-full px-3 py-2 bg-white border border-transparent hover:bg-gray-50 transition-all rounded-md text-sm text-gray-900 font-medium focus:outline-none focus:ring-1 focus:border-theme-primary focus:ring-theme-primary placeholder-gray-500" />
                      </div>
                      <div className="flex items-center gap-6 pt-5">
                        <label className="flex items-center gap-2 cursor-pointer group">
                          <input type="checkbox" checked={logoForceReplace} onChange={(e) => setLogoForceReplace(e.target.checked)} disabled={logoRevert} className="w-4 h-4 rounded border-theme-border bg-theme-bg-dark text-[#8b5cf6] focus:ring-[#8b5cf6]" />
                          <span className={`text-sm ${logoRevert ? 'text-theme-muted' : 'text-white group-hover:text-[#c4b5fd]'} transition-colors`}>{t("onboarding.forceReplace")}</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer group">
                          <input type="checkbox" checked={logoExifCheck} onChange={(e) => setLogoExifCheck(e.target.checked)} disabled={logoRevert} className="w-4 h-4 rounded border-theme-border bg-theme-bg-dark text-[#8b5cf6] focus:ring-[#8b5cf6]" />
                          <span className={`text-sm ${logoRevert ? 'text-theme-muted' : 'text-white group-hover:text-[#c4b5fd]'} transition-colors`}>EXIF Check</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer group">
                          <input type="checkbox" checked={logoRevert} onChange={(e) => setLogoRevert(e.target.checked)} className="w-4 h-4 rounded border-theme-border bg-theme-bg-dark text-[#8b5cf6] focus:ring-[#8b5cf6]" />
                          <span className="text-sm text-white group-hover:text-[#c4b5fd] transition-colors">{t("onboarding.revertMode")}</span>
                        </label>
                      </div>
                    </div>
                  )}

                </div>
              )}
            </div>
          </div>
        );
      case "finish": { // Finish
        const nextDestinations = [
          {
            id: "blueprints",
            icon: Layers,
            recommended: !enableDynamicOverlays,
            title: t("onboarding.nextStep.blueprints.title"),
            description: t("onboarding.nextStep.blueprints.description"),
          },
          {
            id: "dynamic-overlays",
            icon: Sparkles,
            recommended: enableDynamicOverlays,
            title: t("onboarding.nextStep.dynamicOverlays.title"),
            description: t("onboarding.nextStep.dynamicOverlays.description"),
          },
          {
            id: "testing",
            icon: TestTube,
            recommended: false,
            title: t("onboarding.nextStep.testing.title"),
            description: t("onboarding.nextStep.testing.description"),
          },
          {
            id: "dashboard",
            icon: Activity,
            recommended: false,
            title: t("onboarding.nextStep.dashboard.title"),
            description: t("onboarding.nextStep.dashboard.description"),
          },
        ];

        return (
          <div className="flex flex-col items-center text-center space-y-5 animate-fade-in py-4">
            <div className="w-14 h-14 rounded-full bg-green-500/20 flex items-center justify-center text-green-500 ring-4 ring-green-500/10">
              <Check className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-2xl sm:text-3xl font-bold text-white">{t("onboarding.allSet")}</h2>
              <p className="text-sm text-theme-muted max-w-lg">{t("onboarding.yourConfigurationHasBeenPrepared")}</p>
            </div>

            <div className="w-full max-w-2xl space-y-2.5 text-left">
              <p className="text-xs font-semibold uppercase tracking-wider text-theme-muted text-center">
                {t("onboarding.nextStep.heading")}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {nextDestinations.map((dest) => {
                  const Icon = dest.icon;
                  const isSelected = nextDestination === dest.id;
                  return (
                    <button
                      key={dest.id}
                      type="button"
                      onClick={() => setNextDestination(dest.id)}
                      aria-pressed={isSelected}
                      className={`p-3.5 rounded-xl border text-left transition-all flex items-start gap-3 ${
                        isSelected
                          ? "bg-theme-primary/15 border-theme-primary ring-1 ring-theme-primary/40 shadow-sm"
                          : "bg-theme-bg/50 border-theme-border/60 hover:border-theme-primary/50"
                      }`}
                    >
                      <div className={`p-2 rounded-lg shrink-0 ${isSelected ? "bg-theme-primary/20 text-theme-primary" : "bg-theme-bg-dark text-theme-muted"}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white">{dest.title}</span>
                          {dest.recommended && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-theme-primary/20 text-theme-primary shrink-0">
                              {t("onboarding.nextStep.recommended")}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-theme-muted mt-1 leading-relaxed">{dest.description}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-3 bg-theme-bg/50 rounded-xl border border-theme-border text-xs sm:text-sm text-theme-muted inline-flex items-center">
              <Shield className="w-4 h-4 mr-2 text-theme-primary shrink-0" />
              <span>{t("onboarding.changeSettingsAnytime")}</span>
            </div>
          </div>
        );
      }
      default:
        return null;
    }
  };

  if (loading) {
    return (
      <div
        className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 font-sans"
        style={{
          '--theme-primary': '#e5a00d',
          '--theme-primary-hover': '#cc8f0c',
          '--theme-accent': '#ffc107'
        }}
      >
        <div className="flex flex-col items-center">
          <Loader2 className="w-10 h-10 animate-spin text-theme-primary mb-4" />
          <p className="text-white font-medium">{t("onboarding.preparingEnvironment")}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="app-dialog-backdrop fixed inset-0 z-[10000] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 font-sans"
      style={{
        '--theme-primary': '#e5a00d',
        '--theme-primary-hover': '#cc8f0c',
        '--theme-accent': '#ffc107'
      }}
    >
      <div role="dialog" aria-modal="true" aria-label="Posterizarr setup" className="app-dialog-panel bg-theme-bg-dark w-full min-w-0 max-w-5xl rounded-lg shadow-2xl border border-theme-border/50 overflow-hidden flex flex-col md:flex-row h-[calc(100dvh-2rem)] max-h-[700px] animate-scale-in">

        {/* Left Sidebar - Stepper */}
        <div className="w-full md:w-64 bg-theme-bg-dark border-r border-theme-border/30 p-6 flex flex-col shrink-0 hidden md:flex">
          <div className="mb-8">
            <h1 className="text-xl font-bold text-white tracking-tight flex items-center">
              <Rocket className="w-6 h-6 mr-2 text-theme-primary" />
              Posterizarr
            </h1>
          </div>

          <div className="flex-1 space-y-1">
            {STEPS.map((step, index) => {
              const isActive = index === currentStep;
              const isPast = index < currentStep;
              return (
                <div
                  key={step.id}
                  className={`flex items-center px-4 py-3 rounded-xl transition-all duration-300 ${
                    isActive ? "bg-theme-primary/10 text-theme-primary" :
                    isPast ? "text-white hover:bg-theme-bg/50 cursor-pointer" : "text-theme-muted"
                  }`}
                  onClick={() => isPast && setCurrentStep(index)}
                >
                  <div className={`mr-3 ${isActive ? "text-theme-primary" : isPast ? "text-green-500" : "text-theme-muted"}`}>
                    {isPast ? <Check className="w-5 h-5" /> : step.icon}
                  </div>
                  <span className={`font-medium ${isActive ? "font-semibold" : ""}`}>{step.title}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Main Content Area */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden bg-gradient-to-br from-theme-darker to-theme-dark h-full">
              {/* Language Switcher */}
              <div className="hidden md:block absolute top-4 right-6 z-50">
                <LanguageSwitcher compact={true} />
              </div>

            {/* Mobile Stepper (visible only on small screens) */}
            <div className="md:hidden flex gap-3 p-4 border-b border-theme-border/30 items-center justify-between bg-theme-bg-dark shrink-0">
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-theme-primary">Step {currentStep + 1} of {STEPS.length}</span>
                <span className="block text-sm text-theme-muted break-words">{STEPS[currentStep].title}</span>
              </div>
              <LanguageSwitcher compact={true} />
            </div>

            <div className="flex-1 min-h-0 p-4 sm:p-6 md:p-8 overflow-y-auto overscroll-contain scrollbar-thin scrollbar-thumb-theme-border scrollbar-track-transparent">
              {renderStepContent()}
            </div>

            {/* Footer Actions */}
            <div className="app-dialog-actions px-4 sm:px-6 py-3 sm:py-4 bg-theme-bg-dark border-t border-theme-border/30 flex flex-wrap gap-2 justify-between items-center shrink-0">
              {currentStep === 0 ? (
                <button
                  type="button"
                  onClick={handleSkipSetup}
                  disabled={saving || skipping}
                  className="flex items-center px-3 py-2 rounded-lg font-medium transition-colors text-sm text-theme-muted hover:text-white hover:bg-theme-bg disabled:opacity-50"
                >
                  {skipping ? t("onboarding.skipping") : t("onboarding.skipForNow")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePrev}
                  disabled={saving || skipping}
                  className="flex items-center px-4 py-2 rounded-lg font-medium transition-colors text-sm text-theme-muted hover:text-white hover:bg-theme-bg disabled:opacity-50"
                >
                  <ChevronLeft className="w-4 h-4 mr-1" />{t("onboarding.back")}
                </button>
              )}

              {currentStep < STEPS.length - 1 ? (
                <div className="flex items-center gap-3">
                  {currentStep > 0 && (
                    <button
                      type="button"
                      onClick={handleSkipSetup}
                      disabled={saving || skipping}
                      className="px-3 py-2 rounded-lg font-medium transition-colors text-xs sm:text-sm text-theme-muted hover:text-white hover:bg-theme-bg disabled:opacity-50"
                    >
                      {skipping ? t("onboarding.skipping") : t("onboarding.skipShort")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleNext}
                    disabled={
                      saving || skipping ||
                      (currentStep === 1 && !({ plex: plexValidated && plexLibsValid, jellyfin: jellyfinValidated && jellyfinLibsValid, emby: embyValidated && embyLibsValid, silo: siloValidated && siloLibsValid && config.SiloUrl && config.SiloAPIKey }[primaryServer])) ||
                      (currentStep === 2 && !hasAnyMetadataProvider)
                    }
                    className="flex items-center px-5 py-2 bg-theme-primary text-black rounded-lg font-semibold shadow-md shadow-theme-primary/20 hover:bg-theme-accent hover:-translate-y-0.5 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                  >{t("onboarding.continue")}<ChevronRight className="w-4 h-4 ml-1" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleFinish}
                  disabled={saving || skipping}
                  className="flex items-center px-6 py-2 bg-gradient-to-r from-theme-primary to-theme-accent text-black rounded-lg font-bold shadow-md shadow-theme-primary/30 hover:shadow-theme-primary/50 hover:-translate-y-0.5 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                >
                  {saving ? (
                    <span className="flex items-center">
                      <Activity className="w-4 h-4 mr-2 animate-spin" />{t("onboarding.saving")}</span>
                  ) : (
                    <span className="flex items-center">{t("onboarding.finishSetup")}<Save className="w-4 h-4 ml-2" />
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
      </div>
    </div>
  );
}

