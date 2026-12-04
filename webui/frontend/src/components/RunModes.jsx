import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  Play,
  TestTube,
  FolderOpen,
  Save,
  RefreshCw,
  Wrench,
  RotateCcw,
  AlertCircle,
  Loader2,
  CheckCircle,
  XCircle,
  Film,
  Tv,
  FolderHeart,
  Clapperboard,
  Image as ImageIcon,
  Cloud,
  X,
  ExternalLink,
  Download,
  Search, // <--- Added Search Icon
  Upload,
  FileCheck,
  GripVertical,
  CalendarClock,
  ListOrdered,
  Terminal,
  HelpCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import ConfirmDialog from "./ConfirmDialog";
import DangerZone from "./DangerZone";
import RestoreModeModal from "./modals/RestoreModeModal";
import NormalModeModal from "./modals/NormalModeModal";
import TestingModeModal from "./modals/TestingModeModal";
import ResetPostersModal from "./modals/ResetPostersModal";
import { useToast } from "../context/ToastContext";
import { BLUEPRINTS } from "./Blueprints";
import SiloSupportNotice, { useSiloEnabled } from "./SiloSupportNotice";
import MediaServerLogo from "./MediaServerLogo";
import {
  WorkspaceShell,
  WorkspaceControlBar,
  WorkspaceCard,
  WorkspaceTabs,
  WorkspaceActionButton,
} from "./workspace";

const API_URL = "/api";
const QUICK_RUN_ORDER_STORAGE_KEY = "run_modes_quick_order";
const DEFAULT_QUICK_RUN_ORDER = [
  "normal",
  "testing",
  "backup",
  "restore",
  "syncJellyfin",
  "syncEmby",
  "syncSilo",
  "logoUpdater",
  "resetPosters",
];

const normalizeQuickRunOrder = (candidate) => {
  if (!Array.isArray(candidate)) {
    return [...DEFAULT_QUICK_RUN_ORDER];
  }
  const seen = new Set();
  const valid = [];
  for (const id of candidate) {
    if (
      typeof id === "string" &&
      DEFAULT_QUICK_RUN_ORDER.includes(id) &&
      !seen.has(id)
    ) {
      seen.add(id);
      valid.push(id);
    }
  }
  for (const id of DEFAULT_QUICK_RUN_ORDER) {
    if (!seen.has(id)) {
      valid.push(id);
    }
  }
  return valid;
};

const loadQuickRunOrder = () => {
  try {
    const saved = localStorage.getItem(QUICK_RUN_ORDER_STORAGE_KEY);
    if (!saved) return [...DEFAULT_QUICK_RUN_ORDER];
    return normalizeQuickRunOrder(JSON.parse(saved));
  } catch (e) {
    console.error("Failed to load quick run order:", e);
    return [...DEFAULT_QUICK_RUN_ORDER];
  }
};

// ============================================================================
// LOG FILE MAPPING - Maps run modes to their respective log files
// ============================================================================
const getLogFileForMode = (mode) => {
  const logMapping = {
    testing: "Testinglog.log",
    manual: "Manuallog.log",
    normal: "Scriptlog.log",
    backup: "Scriptlog.log",
    syncjelly: "Scriptlog.log",
    syncemby: "Scriptlog.log",
    reset: "Scriptlog.log",
    scheduled: "Scriptlog.log",
    logoupdater: "Scriptlog.log",
  };
  return logMapping[mode] || "Scriptlog.log";
};

// ============================================================================
// WAIT FOR LOG FILE - Polls backend until log file exists
// ============================================================================
const waitForLogFile = async (logFileName, maxAttempts = 30, delayMs = 200) => {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const response = await fetch(`${API_URL}/logs/${logFileName}/exists`);
      const data = await response.json();

      if (data.exists) {
        console.log(`Log file ${logFileName} exists after ${i + 1} attempts`);
        return true;
      }

      // Wait before next attempt
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    } catch (error) {
      console.error(`Error checking log file existence: ${error}`);
      // Continue trying even if there's an error
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  console.warn(
    `Log file ${logFileName} not found after ${maxAttempts} attempts`
  );
  return false;
};

// ============================================================================
// TMDB POSTER SEARCH MODAL - Multi-Provider Support (TMDB, TVDB, Fanart.tv)
// ============================================================================
const TMDBPosterSearchModal = React.memo(
  ({ tmdbSearch, setTmdbSearch, manualForm, setManualForm, showSuccess }) => {
    const { t } = useTranslation();
    const scrollRef = React.useRef(null);
    const [localDisplayedCount, setLocalDisplayedCount] = React.useState(10);
    const [sourceFilter, setSourceFilter] = React.useState(null); // null, "provided_id", or "title_search"
    const [languageFilter, setLanguageFilter] = React.useState("all");

    // Reset displayed count and filter only when modal opens (not on every render)
    React.useEffect(() => {
      if (tmdbSearch.showModal) {
        setLocalDisplayedCount(10);
        setSourceFilter(null);
        setLanguageFilter("all");
      }
    }, [tmdbSearch.showModal]);

    const handleLoadMore = () => {
      setLocalDisplayedCount((prev) => prev + 10);
    };

    const handleClose = () => {
      setTmdbSearch({
        ...tmdbSearch,
        showModal: false,
        seasonNumber: "",
        episodeNumber: "",
        displayedCount: 10,
        isLogoSearch: false, // Reset logo search flag
      });
    };

    const handleSelectPoster = (poster) => {
      const posterUrl = poster.original_url || poster.poster_url || poster.url;
      const lang = (poster.language || "").toLowerCase();
      // If language is empty, 'xx', 'null', 'none', or 'textless', assume no text
      const hasText = !(lang === "" || lang === "xx" || lang === "null" || lang === "none" || lang === "textless");

      if (tmdbSearch.isLogoSearch) {
        // If logo search, update titletext with URL
        setManualForm({ ...manualForm, titletext: posterUrl });
        showSuccess(t("runModes.tmdb.logoUrlApplied"));
      } else {
        // Normal behavior: update picturePath and text status
        setManualForm({ ...manualForm, picturePath: posterUrl, posterWithText: hasText });
        showSuccess(t("runModes.tmdb.posterSelected"));
      }

      handleClose();
    };

    const handleDownloadPoster = async (e, poster) => {
      e.stopPropagation(); // Prevent poster selection when clicking download
      try {
        const response = await fetch(poster.original_url || poster.url);
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;

        // Create filename from source and metadata
        const source = poster.source?.toLowerCase() || "image";
        const lang = poster.language || "";
        const title = poster.title?.replace(/[^a-z0-9]/gi, "_") || "";
        const timestamp = Date.now();
        const extension =
          poster.original_url?.split(".").pop()?.split("?")[0] || "jpg";
        a.download = `${source}_${title}_${lang}_${timestamp}.${extension}`;

        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);
      } catch (error) {
        console.error("Download failed:", error);
      }
    };

    if (!tmdbSearch.showModal) return null;

    // Get active provider results
    const activeResults = tmdbSearch.results[tmdbSearch.activeProvider] || [];

    // Calculate available languages for the active provider
    const availableLanguages = ["all", ...new Set(activeResults.map(p => (p.language || "xx").toLowerCase()))];
    const effectiveLanguageFilter = availableLanguages.includes(languageFilter) ? languageFilter : "all";

    // Apply source and language filters
    const filteredResults = activeResults.filter(p => {
      const matchSource = sourceFilter ? p.source_type === sourceFilter : true;
      const matchLang = effectiveLanguageFilter === "all" ? true : (p.language || "xx").toLowerCase() === effectiveLanguageFilter;
      return matchSource && matchLang;
    });

    // Count total results across all providers
    const totalResults =
      (tmdbSearch.results.tmdb?.length || 0) +
      (tmdbSearch.results.tvdb?.length || 0) +
      (tmdbSearch.results.fanart?.length || 0);

    return (
      <div className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
        <div className="app-dialog-panel bg-theme-card border border-theme-primary rounded-xl max-w-6xl w-full max-h-[90vh] shadow-2xl animate-in fade-in duration-200 flex flex-col">
          {/* Header */}
          <div className="bg-theme-primary px-6 py-4 rounded-t-xl flex items-center justify-between flex-shrink-0">
            <div className="flex items-center">
              <ImageIcon className="w-6 h-6 mr-3 text-white" />
              <h3 className="text-xl font-bold text-white">
                {tmdbSearch.isLogoSearch
                  ? t("runModes.tmdb.selectLogo") + ` (${totalResults})`
                  : manualForm.posterType === "season"
                    ? t("runModes.tmdb.seasonResults", {
                      season: tmdbSearch.seasonNumber,
                    }) + ` (${totalResults})`
                    : manualForm.posterType === "titlecard"
                      ? t("runModes.tmdb.episodeResults", {
                        season: tmdbSearch.seasonNumber,
                        episode: tmdbSearch.episodeNumber,
                      }) + ` (${totalResults})`
                      : t("runModes.tmdb.results") + ` (${totalResults})`}
              </h3>
            </div>
            <button
              onClick={handleClose}
              className="text-white/80 hover:text-white transition-colors p-1 hover:bg-white/10 rounded"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          {/* Provider Tabs */}
          <div className="flex gap-2 px-6 pt-4 border-b border-theme">
            {/* TMDB Tab - only show if in visibleProviders */}
            {tmdbSearch.visibleProviders.includes("tmdb") && (
              <button
                onClick={() =>
                  setTmdbSearch({ ...tmdbSearch, activeProvider: "tmdb" })
                }
                className={`px-4 py-2 rounded-t-lg font-medium transition-all ${tmdbSearch.activeProvider === "tmdb"
                  ? "bg-theme-primary text-white"
                  : "bg-theme-hover text-theme-muted hover:bg-theme-bg"
                  }`}
              >
                <div className="flex items-center gap-2">
                  <span>TMDB</span>
                  {tmdbSearch.results.tmdb?.length > 0 && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs ${tmdbSearch.activeProvider === "tmdb"
                        ? "bg-white/20 text-white"
                        : "bg-theme-primary text-white"
                        }`}
                    >
                      {tmdbSearch.results.tmdb.length}
                    </span>
                  )}
                </div>
              </button>
            )}

            {/* TVDB Tab - only show if in visibleProviders */}
            {tmdbSearch.visibleProviders.includes("tvdb") && (
              <button
                onClick={() =>
                  setTmdbSearch({ ...tmdbSearch, activeProvider: "tvdb" })
                }
                className={`px-4 py-2 rounded-t-lg font-medium transition-all ${tmdbSearch.activeProvider === "tvdb"
                  ? "bg-theme-primary text-white"
                  : "bg-theme-hover text-theme-muted hover:bg-theme-bg"
                  }`}
              >
                <div className="flex items-center gap-2">
                  <span>TVDB</span>
                  {tmdbSearch.results.tvdb?.length > 0 && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs ${tmdbSearch.activeProvider === "tvdb"
                        ? "bg-white/20 text-white"
                        : "bg-theme-primary text-white"
                        }`}
                    >
                      {tmdbSearch.results.tvdb.length}
                    </span>
                  )}
                </div>
              </button>
            )}

            {/* Fanart.tv Tab - only show if in visibleProviders */}
            {tmdbSearch.visibleProviders.includes("fanart") && (
              <button
                onClick={() =>
                  setTmdbSearch({ ...tmdbSearch, activeProvider: "fanart" })
                }
                className={`px-4 py-2 rounded-t-lg font-medium transition-all ${tmdbSearch.activeProvider === "fanart"
                  ? "bg-theme-primary text-white"
                  : "bg-theme-hover text-theme-muted hover:bg-theme-bg"
                  }`}
              >
                <div className="flex items-center gap-2">
                  <span>Fanart.tv</span>
                  {tmdbSearch.results.fanart?.length > 0 && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs ${tmdbSearch.activeProvider === "fanart"
                        ? "bg-white/20 text-white"
                        : "bg-theme-primary text-white"
                        }`}
                    >
                      {tmdbSearch.results.fanart.length}
                    </span>
                  )}
                </div>
              </button>
            )}
          </div>

          {/* Content - Scrollable */}
          <div ref={scrollRef} className="p-6 overflow-y-auto flex-1">
            {activeResults.length === 0 ? (
              <div className="text-center py-12 text-theme-muted">
                <ImageIcon className="w-16 h-16 mx-auto mb-4 opacity-50" />
                <p>{t("runModes.tmdb.noResults")}</p>
              </div>
            ) : (
              <>
                {/* Source Type Filter Badges */}
                {(() => {
                  const idResultsCount = activeResults.filter(
                    (p) => p.source_type === "provided_id"
                  ).length;
                  const textResultsCount = activeResults.filter(
                    (p) => p.source_type === "title_search"
                  ).length;

                  return (
                    (idResultsCount > 0 || textResultsCount > 0) && (
                      <div className="flex gap-2 mb-4">
                        {textResultsCount > 0 && (
                          <button
                            onClick={() =>
                              setSourceFilter(
                                sourceFilter === "title_search"
                                  ? null
                                  : "title_search"
                              )
                            }
                            className={`px-4 py-2 rounded-lg font-medium text-sm flex items-center gap-2 border-2 transition-all ${sourceFilter === "title_search"
                              ? "bg-theme-primary text-white border-theme-primary shadow-lg"
                              : "bg-theme-hover text-theme-text border-theme hover:border-theme-primary"
                              }`}
                          >
                            <span>{t("runModes.tmdb.textResult")}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs ${sourceFilter === "title_search"
                                ? "bg-white/20 text-white"
                                : "bg-theme-primary text-white"
                                }`}
                            >
                              {textResultsCount}
                            </span>
                          </button>
                        )}
                        {idResultsCount > 0 && (
                          <button
                            onClick={() =>
                              setSourceFilter(
                                sourceFilter === "provided_id"
                                  ? null
                                  : "provided_id"
                              )
                            }
                            className={`px-4 py-2 rounded-lg font-medium text-sm flex items-center gap-2 border-2 transition-all ${sourceFilter === "provided_id"
                              ? "bg-theme-primary text-white border-theme-primary shadow-lg"
                              : "bg-theme-hover text-theme-text border-theme hover:border-theme-primary"
                              }`}
                          >
                            <span>{t("runModes.tmdb.idResult")}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs ${sourceFilter === "provided_id"
                                ? "bg-white/20 text-white"
                                : "bg-theme-primary text-white"
                                }`}
                            >
                              {idResultsCount}
                            </span>
                          </button>
                        )}
                      </div>
                    )
                  );
                })()}

                {/* Language Filter */}
                {availableLanguages.length > 2 && (
                  <div className="flex gap-2 mb-4 overflow-x-auto pb-1">
                    {availableLanguages.map((lang) => (
                      <button
                        key={lang}
                        onClick={() => setLanguageFilter(lang)}
                        className={`px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                          effectiveLanguageFilter === lang
                            ? "bg-theme-primary text-white"
                            : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
                        }`}
                      >
                        {lang === "all" ? t("common.all") : lang.toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                  {filteredResults
                    .slice(0, localDisplayedCount)
                    .map((poster, index) => (
                      <div
                        key={
                          poster.poster_path ||
                          poster.original_url ||
                          poster.url ||
                          index
                        }
                        className="group relative bg-theme-hover rounded-lg overflow-hidden border border-theme hover:border-theme-primary transition-all cursor-pointer"
                        onClick={() => handleSelectPoster(poster)}
                      >
                        {/* Poster/Logo Image */}
                        <div className={`${tmdbSearch.isLogoSearch ? 'bg-slate-700/50 p-2' : ''} h-full`}>
                          <img
                            src={poster.url || poster.poster_url}
                            alt={poster.title || poster.source}
                            className={`w-full h-auto ${tmdbSearch.isLogoSearch ? 'object-contain aspect-square' : 'object-cover'} group-hover:scale-105 transition-transform duration-300`}
                          />
                        </div>

                        {/* Overlay on Hover */}
                        <div className="absolute inset-0 bg-black/70 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center p-4 text-center">
                          {/* Download Button - Top Right */}
                          <button
                            onClick={(e) => handleDownloadPoster(e, poster)}
                            className="absolute top-2 right-2 px-3 py-2 bg-theme-primary hover:opacity-90 rounded-lg transition-all shadow-lg z-10 flex items-center gap-2"
                            title={t("runModes.tmdb.download")}
                          >
                            <Download className="w-4 h-4 text-white" />
                            <span className="text-white text-sm font-medium">
                              {t("runModes.tmdb.download")}
                            </span>
                          </button>

                          <CheckCircle className="w-8 h-8 text-green-400 mb-2" />
                          <p className="text-white text-sm font-semibold mb-1">
                            {poster.title || poster.source}
                          </p>
                          <div className="flex flex-wrap gap-1 justify-center">
                            {/* Dimensions Badge */}
                            {(poster.width || poster.height) && (
                              <span className="bg-slate-600 px-2 py-1 rounded text-xs text-white">
                                {poster.width} × {poster.height}
                              </span>
                            )}
                            {poster.source && (
                              <span className="bg-blue-600 px-2 py-1 rounded text-xs text-white">
                                {poster.source}
                              </span>
                            )}
                            {poster.language && (
                              <span className="bg-theme-primary px-2 py-1 rounded text-xs text-white">
                                {poster.language.toUpperCase()}
                              </span>
                            )}
                            {poster.type === "episode_still" && (
                              <span className="bg-purple-600 px-2 py-1 rounded text-xs text-white">
                                {t("runModes.tmdb.episodeStill")}
                              </span>
                            )}
                            {poster.type === "season_poster" && (
                              <span className="bg-green-600 px-2 py-1 rounded text-xs text-white">
                                {t("runModes.tmdb.seasonPoster")}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                </div>

                {/* Load More Button */}
                {localDisplayedCount < filteredResults.length && (
                  <div className="mt-6 text-center">
                    <button
                      onClick={handleLoadMore}
                      className="px-6 py-3 bg-theme-primary hover:opacity-90 text-white rounded-lg font-medium transition-all shadow-lg flex items-center gap-2 mx-auto"
                    >
                      <RefreshCw className="w-5 h-5" />
                      {t("runModes.tmdb.loadMore", {
                        remaining: filteredResults.length - localDisplayedCount,
                      })}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          <div className="bg-theme-bg px-6 py-4 rounded-b-xl border-t border-theme flex-shrink-0">
            <p className="text-sm text-theme-muted text-center">
              {tmdbSearch.isLogoSearch ? t("runModes.tmdb.clickToSelectLogo") : t("runModes.tmdb.clickToSelect")}
            </p>
          </div>
        </div>
      </div>
    );
  }
);

function RunModes() {
  const siloEnabled = useSiloEnabled();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { showSuccess, showError, showInfo } = useToast();
  const [loading, setLoading] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [showSearchTips, setShowSearchTips] = useState(false);
  const [showManualHelp, setShowManualHelp] = useState(false);
  const [customBlueprints, setCustomBlueprints] = useState([]);
  const [status, setStatus] = useState({
    running: false,
    current_mode: null,
    running_file_exists: false,
    already_running_detected: false,
  });

  // Manual Mode Form State
  const [manualForm, setManualForm] = useState({
    picturePath: "",
    titletext: "",
    folderName: "",
    libraryName: "",
    posterType: "standard", // standard, season, collection, titlecard, background
    mediaTypeSelection: "movie", // "movie" or "tv" - for standard posters only
    seasonPosterName: "",
    epTitleName: "",
    episodeNumber: "",
    posterWithText: false,
    blueprintId: "none",
  });

  // State for Add to Queue
  const [addToQueue, setAddToQueue] = useState(false);
  const [autoQueueChanges, setAutoQueueChanges] = useState(false);
  const [queueSettingsLoaded, setQueueSettingsLoaded] = useState(false);
  const [savingQueueSettings, setSavingQueueSettings] = useState(false);

  useEffect(() => {
    let active = true;
    let preferenceChanged = false;
    const applyPreference = (enabled) => {
      if (!active) return;
      setAutoQueueChanges(enabled);
      setAddToQueue(enabled);
    };
    const onPreferenceChanged = (event) => {
      preferenceChanged = true;
      applyPreference(event.detail?.enabled === true);
    };
    window.addEventListener("assetAutoQueueChanged", onPreferenceChanged);
    fetch("/api/webui-settings").then(async response => {
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error("Could not load queue settings");
      if (!preferenceChanged) applyPreference(data.settings?.auto_queue_changes === true);
    }).catch(() => {
      if (active) showError(t("assetReplacer.autoQueueLoadError"));
    }).finally(() => { if (active) setQueueSettingsLoaded(true); });
    return () => {
      active = false;
      window.removeEventListener("assetAutoQueueChanged", onPreferenceChanged);
    };
  }, []);

  const handleToggleAutoQueue = async (enabled) => {
    if (savingQueueSettings || !queueSettingsLoaded || loading) return;
    setSavingQueueSettings(true);
    try {
      const response = await fetch("/api/webui-settings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { auto_queue_changes: enabled } }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.detail || "Could not save Auto-Queue setting");
      setAutoQueueChanges(enabled);
      setAddToQueue(enabled);
      window.dispatchEvent(new CustomEvent("assetAutoQueueChanged", { detail: { enabled } }));
    } catch (error) {
      showError(error.message);
    } finally {
      setSavingQueueSettings(false);
    }
  };

  // File upload state
  const [uploadedFile, setUploadedFile] = useState(null);
  const [uploadPreview, setUploadPreview] = useState(null);


  // Folder selector state
  const [showFolderSelector, setShowFolderSelector] = useState(false);
  const [folderItems, setFolderItems] = useState([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [folderSearchQuery, setFolderSearchQuery] = useState("");

  // Library selector state
  const [showLibrarySelector, setShowLibrarySelector] = useState(false);
  const [libraryItems, setLibraryItems] = useState([]);
  const [loadingLibraries, setLoadingLibraries] = useState(false);
  const [librarySearchQuery, setLibrarySearchQuery] = useState("");

  // Reset Posters Form State
  const [resetLibrary, setResetLibrary] = useState("");

  // Sync Modal States
  const openParamHandledRef = React.useRef(false);
  const [showNormalModeModal, setShowNormalModeModal] = useState(false);
  const [showTestingModeModal, setShowTestingModeModal] = useState(false);
  const [autoRedirectTesting, setAutoRedirectTesting] = useState(true);
  const [showJellyfinSyncModal, setShowJellyfinSyncModal] = useState(false);
  const [showEmbySyncModal, setShowEmbySyncModal] = useState(false);
  const [showSiloSyncModal, setShowSiloSyncModal] = useState(false);
  const [showBackupModeModal, setShowBackupModeModal] = useState(false);
  const [showRestoreModeModal, setShowRestoreModeModal] = useState(false);
  const [showLogoUpdaterModal, setShowLogoUpdaterModal] = useState(false);
  const [showResetPostersModal, setShowResetPostersModal] = useState(false);
  const [logoUpdaterLibrary, setLogoUpdaterLibrary] = useState("");
  const [forceLogoReplace, setForceLogoReplace] = useState(false);
  const [logoExifCheck, setLogoExifCheck] = useState(false);
  const [logoRevert, setLogoRevert] = useState(false);
  const [processAllLibraries, setProcessAllLibraries] = useState(false);

  // Skipped Modals ("Don't show this again") State
  const checkSkippedModals = () => {
    return [
      "posterizarr_skip_modal_normal",
      "posterizarr_skip_modal_testing",
      "posterizarr_skip_modal_backup",
      "posterizarr_skip_modal_syncjelly",
      "posterizarr_skip_modal_syncemby",
    ].some((k) => localStorage.getItem(k) === "true");
  };

  const [hasSkippedModals, setHasSkippedModals] = useState(checkSkippedModals);

  const [quickRunOrder, setQuickRunOrder] = useState(loadQuickRunOrder);
  const quickRunOrderRef = useRef(quickRunOrder);
  const [draggedQuickRunId, setDraggedQuickRunId] = useState(null);
  const didDragQuickRunRef = useRef(false);

  const isQuickRunOrderCustom =
    quickRunOrder.length !== DEFAULT_QUICK_RUN_ORDER.length ||
    quickRunOrder.some((id, idx) => id !== DEFAULT_QUICK_RUN_ORDER[idx]);

  const saveQuickRunOrder = (newOrder) => {
    try {
      localStorage.setItem(QUICK_RUN_ORDER_STORAGE_KEY, JSON.stringify(newOrder));
    } catch (e) {
      console.error("Failed to save quick run order:", e);
    }
  };

  const resetQuickRunOrder = () => {
    const defaultOrder = [...DEFAULT_QUICK_RUN_ORDER];
    quickRunOrderRef.current = defaultOrder;
    setQuickRunOrder(defaultOrder);
    saveQuickRunOrder(defaultOrder);
  };

  const handleQuickRunDragStart = (e, id) => {
    if (loading || status.running) {
      e.preventDefault();
      return;
    }
    setDraggedQuickRunId(id);
    didDragQuickRunRef.current = true;
    quickRunOrderRef.current = quickRunOrder;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
    }
  };

  const handleQuickRunDragOver = (e, targetId) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
    if (!draggedQuickRunId || draggedQuickRunId === targetId) return;

    const current = quickRunOrderRef.current;
    const draggedIndex = current.indexOf(draggedQuickRunId);
    const targetIndex = current.indexOf(targetId);
    if (draggedIndex === -1 || targetIndex === -1 || draggedIndex === targetIndex) {
      return;
    }
    const next = [...current];
    const [moved] = next.splice(draggedIndex, 1);
    next.splice(targetIndex, 0, moved);
    quickRunOrderRef.current = next;
    setQuickRunOrder(next);
  };

  const handleQuickRunDragEnd = () => {
    if (draggedQuickRunId) {
      saveQuickRunOrder(quickRunOrderRef.current);
    }
    setDraggedQuickRunId(null);
    setTimeout(() => {
      didDragQuickRunRef.current = false;
    }, 0);
  };

  const resetModalPreferences = () => {
    [
      "posterizarr_skip_modal_normal",
      "posterizarr_skip_modal_testing",
      "posterizarr_skip_modal_backup",
      "posterizarr_skip_modal_syncjelly",
      "posterizarr_skip_modal_syncemby",
    ].forEach((k) => localStorage.removeItem(k));
    setHasSkippedModals(false);
    showSuccess(t("runModes.quickRun.promptsReset"));
  };

  const handleNormalModeClick = () => {
    if (localStorage.getItem("posterizarr_skip_modal_normal") === "true") {
      runScript("normal");
    } else {
      setShowNormalModeModal(true);
    }
  };

  const handleTestingModeClick = () => {
    if (localStorage.getItem("posterizarr_skip_modal_testing") === "true") {
      const savedAutoRedirect = localStorage.getItem("posterizarr_testing_auto_redirect") !== "false";
      runScript("testing", {
        redirectToOnFinish: savedAutoRedirect ? "/test-gallery" : null,
      });
    } else {
      setShowTestingModeModal(true);
    }
  };

  const handleBackupModeClick = () => {
    if (localStorage.getItem("posterizarr_skip_modal_backup") === "true") {
      runScript("backup");
    } else {
      setShowBackupModeModal(true);
    }
  };

  const handleJellyfinSyncClick = () => {
    if (localStorage.getItem("posterizarr_skip_modal_syncjelly") === "true") {
      runScript("syncjelly");
    } else {
      setShowJellyfinSyncModal(true);
    }
  };

  const handleEmbySyncClick = () => {
    if (localStorage.getItem("posterizarr_skip_modal_syncemby") === "true") {
      runScript("syncemby");
    } else {
      setShowEmbySyncModal(true);
    }
  };

  // Global Config for Defaults
  const [globalConfig, setGlobalConfig] = useState(null);

  // TMDB Poster Search State (now multi-provider)
  const [tmdbSearch, setTmdbSearch] = useState({
    query: "",
    year: "", // Year for search (required for numeric titles)
    mediaType: "standard",
    searching: false,
    results: { tmdb: [], tvdb: [], fanart: [] }, // Changed to object with providers
    showModal: false,
    seasonNumber: "",
    episodeNumber: "",
    // Pagination
    displayedCount: 10, // Start with 10 items
    // Search by ID toggle
    searchByID: false, // When true, treat query as TMDB ID
    // Active provider tab
    activeProvider: "tmdb", // Track which provider tab is active
    // Visible providers based on search type
    visibleProviders: ["tmdb", "tvdb", "fanart"], // Default: show all tabs
    isLogoSearch: false, // New flag for logo search mode
  });

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("open") !== "testing" || openParamHandledRef.current) return;
    openParamHandledRef.current = true;
    setShowTestingModeModal(true);
    url.searchParams.delete("open");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  }, []);

  useEffect(() => {
    fetchStatus();
    fetchConfig();

    // Load custom blueprints
    fetch("/api/custom-blueprints")
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) {
          setCustomBlueprints(data);
        }
      })
      .catch(e => console.error("Failed to fetch custom blueprints", e));

    const interval = setInterval(fetchStatus, 5000);
    return () => clearInterval(interval);
  }, []);

  const fetchConfig = async () => {
    try {
      const response = await fetch(`${API_URL}/config`);
      if (response.ok) {
        const data = await response.json();
        setGlobalConfig(data.config || {});
      }
    } catch (error) {
      console.error("Error fetching config:", error);
    }
  };

  const fetchStatus = async () => {
    try {
      const response = await fetch(`${API_URL}/status`);
      const data = await response.json();

      // Only update state if something actually changed (prevents unnecessary re-renders)
      setStatus((prevStatus) => {
        if (JSON.stringify(prevStatus) === JSON.stringify(data)) {
          return prevStatus; // No re-render
        }
        return data;
      });
    } catch (error) {
      console.error("Error fetching status:", error);
    }
  };

  // Handle file upload
  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      // Validate file type
      if (!file.type.startsWith("image/")) {
        showError(t("runModes.validation.imageFileRequired"));
        return;
      }

      setUploadedFile(file);

      // Create preview
      const reader = new FileReader();
      reader.onloadend = () => {
        setUploadPreview(reader.result);
      };
      reader.readAsDataURL(file);

      // Clear picturePath when file is uploaded
      setManualForm({ ...manualForm, picturePath: "" });
      showSuccess(t("runModes.manual.fileUploaded", { name: file.name }));
    }
  };

  // Clear uploaded file
  const clearUploadedFile = () => {
    setUploadedFile(null);
    setUploadPreview(null);
  };

  // Load folder items from assets directory
  const loadFolderItems = async () => {
    if (!manualForm.libraryName.trim()) {
      showError(t("runModes.validation.libraryNameRequired"));
      return;
    }

    setLoadingFolders(true);
    setShowFolderSelector(true);

    try {
      // Fetch folders from assets directory
      const response = await fetch(
        `${API_URL}/assets/folders?library_name=${encodeURIComponent(
          manualForm.libraryName.trim()
        )}`
      );

      const data = await response.json();

      if (data.success) {
        setFolderItems(data.folders || []);
        console.log(
          `Loaded ${data.folders?.length || 0} folders from assets/${manualForm.libraryName
          }`
        );

        if (data.folders?.length === 0) {
          showError(t("runModes.validation.noFoldersForLibrary", { library: manualForm.libraryName }));
        }
      } else {
        showError(t("runModes.validation.loadFoldersFailed", { error: data.error }));
        setShowFolderSelector(false);
      }
    } catch (error) {
      console.error("Error loading folder items:", error);
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
      setShowFolderSelector(false);
    } finally {
      setLoadingFolders(false);
    }
  };

  // Handle folder selection
  const handleFolderSelect = (folderName, title) => {
    setManualForm((prevForm) => {
      let finalTitle = prevForm.titletext;

      // ONLY populate the extracted folder title if we are NOT in season mode,
      // AND the text box is currently empty.
      if (prevForm.posterType !== "season" && (!finalTitle || finalTitle.trim() === "")) {
        finalTitle = title;
      }

      return {
        ...prevForm,
        folderName,
        titletext: finalTitle
      };
    });

    setShowFolderSelector(false);
    setFolderSearchQuery("");
    showSuccess(t("runModes.manual.folderSelected", { folder: folderName }));
  };

  const loadLibraryItems = async () => {
    setLoadingLibraries(true);
    setShowLibrarySelector(true);

    try {
      // Fetch libraries from assets directory
      const response = await fetch(`${API_URL}/assets/folders`);
      const data = await response.json();

      if (data.success) {
        // Filter out the "Collections" folder by checking the 'name' property
        const allLibraries = data.libraries || [];
        const filteredLibraries = allLibraries.filter(
          (library) => library.name !== "Collections"
        );

        setLibraryItems(filteredLibraries);
        console.log(
          `Loaded ${filteredLibraries.length || 0} libraries from assets`
        );

        if (filteredLibraries.length === 0) {
          showError(t("runModes.validation.noLibraryFolders"));
        }
      } else {
        showError(t("runModes.validation.loadLibrariesFailed", { error: data.error }));
        setShowLibrarySelector(false);
      }
    } catch (error) {
      console.error("Error loading library items:", error);
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
      setShowLibrarySelector(false);
    } finally {
      setLoadingLibraries(false);
    }
  };

  // Handle library selection
  const handleLibrarySelect = (libraryName) => {
    if (showLogoUpdaterModal) {
      setLogoUpdaterLibrary(libraryName);
    } else {
      setManualForm({ ...manualForm, libraryName, folderName: "" });
    }
    setShowLibrarySelector(false);
    setLibrarySearchQuery("");
    showSuccess(t("runModes.manual.librarySelected", { library: libraryName }));
  };

  const handleRunRestore = async (options) => {
    if (status.running) {
      showError(
        `${t("runModes.scriptRunning")} - ${t("runModes.status.mode")}: ${status.current_mode}`
      );
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/run-restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        showSuccess(t("runModes.startedMode", { mode: "Restore" }));
        fetchStatus();

        const logFile = getLogFileForMode("restore");
        const logExists = await waitForLogFile(logFile);
        navigate("/logs", { state: { logFile: logFile } });
      } else {
        showError(t("runModes.validation.errorOccurred", { error: data.detail || data.message || t("runModes.validation.startRestoreFailed") }));
      }
    } catch (error) {
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
    } finally {
      setLoading(false);
    }
  };

  const runScript = async (mode, options = {}) => {
    if (status.running) {
      showError(
        `${t("runModes.scriptRunning")} - ${t("runModes.status.mode")}: ${status.current_mode.charAt(0).toUpperCase() +
        status.current_mode.slice(1)
        }`
      );
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/run/${mode}`, {
        method: "POST",
      });

      const data = await response.json();

      if (data.success) {
        showSuccess(
          t("runModes.startedMode", {
            mode: mode.charAt(0).toUpperCase() + mode.slice(1),
          })
        );
        fetchStatus();

        if (options.directRedirectTo) {
          navigate(options.directRedirectTo);
          return;
        }

        const logFile = getLogFileForMode(mode);
        console.log(`Waiting for log file: ${logFile}`);

        // Wait for log file to be created before navigating
        const logExists = await waitForLogFile(logFile);

        const navState = {
          logFile: logFile,
          ...(options.redirectToOnFinish ? { redirectToOnFinish: options.redirectToOnFinish, mode } : {})
        };

        if (logExists) {
          console.log(`Redirecting to LogViewer with log: ${logFile}`);
          navigate("/logs", { state: navState });
        } else {
          console.warn(`Log file ${logFile} not found, redirecting anyway`);
          // Still navigate even if log doesn't exist yet
          navigate("/logs", { state: navState });
        }
      } else {
        showError(t("runModes.validation.errorOccurred", { error: data.message || t("runModes.validation.unknownError") }));
      }
    } catch (error) {
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
    } finally {
      setLoading(false);
    }
  };

  const runManualMode = async () => {
    if (!queueSettingsLoaded || savingQueueSettings || loading) return;
    if (status.running) {
      showError(
        `${t("runModes.scriptRunning")} - ${t("runModes.status.mode")}: ${status.current_mode.charAt(0).toUpperCase() +
        status.current_mode.slice(1)
        }`
      );
      return;
    }

    // Validation - Check if file was uploaded or URL/path provided
    if (!uploadedFile && !manualForm.picturePath.trim()) {
      showError(t("runModes.validation.imageRequired"));
      return;
    }

    // Folder name is required for all types
    if (!manualForm.folderName.trim()) {
      showError(t("runModes.validation.folderRequired"));
      return;
    }

    if (!manualForm.libraryName.trim()) {
      showError(t("runModes.validation.libraryRequired"));
      return;
    }

    if (
      manualForm.posterType === "season" &&
      !manualForm.seasonPosterName.trim()
    ) {
      showError(t("runModes.validation.seasonRequired"));
      return;
    }

    // Title card validation
    if (manualForm.posterType === "titlecard") {
      if (!manualForm.epTitleName.trim()) {
        showError(t("runModes.validation.episodeTitleRequired"));
        return;
      }
      if (!manualForm.seasonPosterName.trim()) {
        showError(t("runModes.validation.seasonNameRequired"));
        return;
      }
      if (!manualForm.episodeNumber.trim()) {
        showError(t("runModes.validation.episodeNumberRequired"));
        return;
      }
    }

    setLoading(true);
    try {
      let requestPayload = { ...manualForm, add_to_queue: addToQueue };
      delete requestPayload.mediaTypeSelection;

      // Check if blueprint overrides are needed
      if (manualForm.blueprintId && manualForm.blueprintId !== "none") {
        const bp = [...BLUEPRINTS, ...customBlueprints].find(b => b.id === manualForm.blueprintId);
        if (bp && bp.updates?.nested) {
          const bpName = bp.customTitle || (bp.titleKey ? t(bp.titleKey) : bp.id);
          const overridesWithContext = { ...bp.updates.nested, ActiveBlueprintName: bpName };
          requestPayload.blueprint_overrides = uploadedFile ? JSON.stringify(overridesWithContext) : overridesWithContext;
        }
      }
      delete requestPayload.blueprintId;

      // If a file was uploaded, use FormData for multipart upload
      if (uploadedFile) {
        console.log("Preparing manual upload with file:", {
          fileName: uploadedFile.name,
          fileSize: uploadedFile.size,
          fileType: uploadedFile.type,
          payload: requestPayload,
        });

        const formData = new FormData();
        formData.append("file", uploadedFile);
        formData.append("add_to_queue", addToQueue);
        // Note: manualForm.posterWithText is already appended by the Object.keys loop below

        // Append all other form fields
        Object.keys(requestPayload).forEach((key) => {
          formData.append(key, requestPayload[key]);
          console.log(`FormData field: ${key} = ${requestPayload[key]}`);
        });

        const response = await fetch(`${API_URL}/run-manual-upload`, {
          method: "POST",
          body: formData,
        });

        const data = await response.json();

        if (!response.ok) {
          // Log detailed error information
          console.error("Manual upload failed:", {
            status: response.status,
            statusText: response.statusText,
            error: data,
          });
          showError(
            t("runModes.validation.uploadFailed", { error: data.detail || data.message || t("runModes.validation.unknownError") })
          );
          setLoading(false);
          return;
        }

        if (data.success) {
          showSuccess(addToQueue ? t("runModes.manual.runQueued") : t("runModes.manualModeSuccess"));
          // Reset form
          setManualForm({
            picturePath: "",
            titletext: "",
            folderName: "",
            libraryName: "",
            posterType: "standard",
            mediaTypeSelection: "movie",
            seasonPosterName: "",
            epTitleName: "",
            episodeNumber: "",
            posterWithText: false,
          });
          setUploadedFile(null);
          setUploadPreview(null);
          setAddToQueue(autoQueueChanges);
          fetchStatus();
        } else {
          showError(t("runModes.validation.errorOccurred", { error: data.message || t("runModes.validation.unknownError") }));
        }
      } else {
        // Use URL/path - existing behavior
        const payloadWithQueue = { ...requestPayload, add_to_queue: addToQueue };

        const response = await fetch(`${API_URL}/run-manual`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payloadWithQueue),
        });

        const data = await response.json();

        if (!response.ok) {
          // Log detailed error information
          console.error("Manual mode (URL) failed:", {
            status: response.status,
            statusText: response.statusText,
            error: data,
          });
          showError(t("runModes.validation.errorOccurred", { error: data.detail || data.message || t("runModes.validation.unknownError") }));
          setLoading(false);
          return;
        }

        if (data.success) {
          showSuccess(addToQueue ? t("runModes.manual.runQueued") : t("runModes.manualModeSuccess"));
          // Reset form
          setManualForm({
            picturePath: "",
            titletext: "",
            folderName: "",
            libraryName: "",
            posterType: "standard",
            mediaTypeSelection: "movie",
            seasonPosterName: "",
            epTitleName: "",
            episodeNumber: "",
            posterWithText: false,
            blueprintId: "none",
          });
          setUploadedFile(null);
          setAddToQueue(autoQueueChanges);
          setUploadPreview(null);
          fetchStatus();
        } else {
          showError(t("runModes.validation.errorOccurred", { error: data.message || t("runModes.validation.unknownError") }));
        }
      }
    } catch (error) {
      console.error("Manual mode execution error:", error);
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
    } finally {
      setLoading(false);
    }
  };

  const resetPosters = (selectedLibrary = resetLibrary) => {
    if (status.running) {
      showError(t("runModes.reset.stopFirst"));
      return;
    }

    const libraryName = String(selectedLibrary || "").trim();
    if (!libraryName) {
      showError(t("runModes.validation.libraryNameRequired"));
      return;
    }

    setResetLibrary(libraryName);
    setResetConfirm(true);
  };

  const handleResetConfirm = async () => {
    setResetConfirm(false);

    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/reset-posters`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ library: resetLibrary }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        showSuccess(data.message);
        setResetLibrary("");
        setShowResetPostersModal(false);
        fetchStatus();
      } else {
        showError(t("runModes.validation.errorOccurred", { error: data.detail || data.message || t("runModes.validation.unknownError") }));
      }
    } catch (error) {
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
    } finally {
      setLoading(false);
    }
  };

  // ============================================================================
  // LOGO FETCHING (For Title Text)
  // ============================================================================
  const handleFetchLogos = async () => {
    let query = "";

    if (manualForm.posterType === "season") {
      // For seasons, titletext is usually "Season X", which breaks logo searches.
      // Prioritize the search box query or folder name first.
      query =
        tmdbSearch.query.trim() ||
        manualForm.folderName.replace(/\s*\(\d{4}\).*$/, "").trim() ||
        manualForm.titletext.trim();
    } else {
      // 1. Priority: Manual Title Text
      query = manualForm.titletext.trim();

      // 2. Fallback: Use the Search Box text (Supports Title, tmdb-123, tvdb-456)
      if (!query && tmdbSearch.query.trim()) {
        query = tmdbSearch.query.trim();
      }

      // 3. Fallback: Folder Name
      if (!query && manualForm.folderName.trim()) {
        query = manualForm.folderName.replace(/\s*\(\d{4}\).*$/, "").trim();
      }
    }

    if (!query) {
      showError(t("validation.enterTitleOrFolder"));
      return;
    }

    // Set initial loading state
    setTmdbSearch({
      ...tmdbSearch,
      searching: true,
      isLogoSearch: true,
      visibleProviders: ["tmdb", "tvdb", "fanart"],
      query: query
    });

    try {
      // ----------------------------------------------------------------------
      // 1. Fetch User Config (FavProvider & LogoLanguageOrder)
      // ----------------------------------------------------------------------
      let userFavProvider = "fanart";
      let languageOrder = [];

      try {
        const configResponse = await fetch(`${API_URL}/config`);
        if (configResponse.ok) {
          const configData = await configResponse.json();
          // Handle flat or grouped config structure
          const cfg = configData.config || {};
          const apiPart = cfg.ApiPart || {};

          // A) Get FavProvider
          const provider = cfg.FavProvider || cfg.favprovider || apiPart.FavProvider || apiPart.favprovider;
          if (provider) {
            const p = provider.toLowerCase();
            if (p.includes("tmdb")) userFavProvider = "tmdb";
            else if (p.includes("tvdb")) userFavProvider = "tvdb";
            else if (p.includes("fanart")) userFavProvider = "fanart";
          }

          // B) Get LogoLanguageOrder (Handle Array or String)
          const rawOrder = cfg.LogoLanguageOrder || apiPart.LogoLanguageOrder;

          if (Array.isArray(rawOrder)) {
            // It's already an array ["en", "de"]
            languageOrder = rawOrder.map(lang => lang.trim().toLowerCase());
          } else if (typeof rawOrder === 'string' && rawOrder) {
            // It's a string "en, de"
            languageOrder = rawOrder.split(",").map(lang => lang.trim().toLowerCase());
          }

          if (languageOrder.length > 0) {
            console.log("Applying Logo Language Order:", languageOrder);
          }
        }
      } catch (e) {
        console.warn("Failed to fetch config for logo preference:", e);
      }

      // ----------------------------------------------------------------------
      // 2. Determine media type & Prepare Request
      // ----------------------------------------------------------------------
      let mediaType;
      if (manualForm.posterType === "standard" || manualForm.posterType === "background") {
        mediaType = manualForm.mediaTypeSelection;
      } else if (manualForm.posterType === "season" || manualForm.posterType === "titlecard") {
        mediaType = "tv";
      } else {
        mediaType = "movie";
      }

      const requestBody = {
        asset_path: `manual_logo_${Date.now()}`,
        media_type: mediaType,
        asset_type: "logo",
        title: query
      };

      // ----------------------------------------------------------------------
      // 3. Call API
      // ----------------------------------------------------------------------
      const response = await fetch(`${API_URL}/assets/fetch-replacements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      const data = await response.json();

      if (data.success) {
        let results = {
          tmdb: data.results.tmdb || [],
          tvdb: data.results.tvdb || [],
          fanart: data.results.fanart || [],
        };

        // --------------------------------------------------------------------
        // 4. Filter & Sort by LogoLanguageOrder (STRICT MODE)
        // --------------------------------------------------------------------
        if (languageOrder.length > 0) {
          const processLogos = (logoList) => {
            if (!logoList) return [];

            // A) Filter: REMOVE logos not in the allowed list
            const filtered = logoList.filter(logo => {
              // Default to "xx" (textless) if language is missing
              const logoLang = (logo.language || "xx").toLowerCase();
              return languageOrder.includes(logoLang);
            });

            // B) Sort: Order exactly as they appear in LogoLanguageOrder
            return filtered.sort((a, b) => {
              const langA = (a.language || "xx").toLowerCase();
              const langB = (b.language || "xx").toLowerCase();
              return languageOrder.indexOf(langA) - languageOrder.indexOf(langB);
            });
          };

          // Apply to all providers
          results.tmdb = processLogos(results.tmdb);
          results.tvdb = processLogos(results.tvdb);
          results.fanart = processLogos(results.fanart);
        }

        // --------------------------------------------------------------------
        // 5. Determine Active Provider
        // --------------------------------------------------------------------
        let activeProvider = userFavProvider;

        // Fallback if preferred provider has no logos (after filtering)
        if (!results[activeProvider] || results[activeProvider].length === 0) {
          if (results.fanart.length > 0) activeProvider = "fanart";
          else if (results.tmdb.length > 0) activeProvider = "tmdb";
          else if (results.tvdb.length > 0) activeProvider = "tvdb";
        }

        setTmdbSearch({
          ...tmdbSearch,
          searching: false,
          isLogoSearch: true,
          results: results,
          showModal: true,
          displayedCount: 10,
          activeProvider: activeProvider,
          visibleProviders: ["tmdb", "tvdb", "fanart"],
          query: query
        });

        // Check for empty results
        const totalResults = results.tmdb.length + results.tvdb.length + results.fanart.length;
        if (totalResults === 0) {
          if (languageOrder.length > 0) {
            // Translate: "No logos found matching languages: en, de"
            showError(t("runModes.tmdb.noLogosMatchingLanguages", { languages: languageOrder.join(", ") }));
          } else {
            showError(t("runModes.tmdb.noLogosFoundForQuery", { query }));
          }
        }

      } else {
        showError(t("runModes.validation.errorOccurred", { error: data.message || t("runModes.validation.unknownError") }));
        setTmdbSearch({ ...tmdbSearch, searching: false, isLogoSearch: false });
      }
    } catch (error) {
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
      setTmdbSearch({ ...tmdbSearch, searching: false, isLogoSearch: false });
    }
  };

  // ============================================================================
  // MULTI-PROVIDER POSTER SEARCH (TMDB, TVDB, Fanart.tv)
  // ============================================================================
  const searchTMDBPosters = async () => {
    if (!tmdbSearch.query.trim()) {
      showError(t("runModes.validation.tmdbQueryRequired"));
      return;
    }

    // Validation for Season Poster
    if (manualForm.posterType === "season" && !tmdbSearch.seasonNumber) {
      showError(t("runModes.validation.seasonNumberRequired"));
      return;
    }

    // Validation for Title Cards
    if (manualForm.posterType === "titlecard") {
      if (!tmdbSearch.seasonNumber) {
        showError(t("runModes.validation.seasonNumberRequired"));
        return;
      }
      if (!tmdbSearch.episodeNumber) {
        showError(t("runModes.validation.episodeInfoRequired"));
        return;
      }
    }

    setTmdbSearch({ ...tmdbSearch, searching: true, isLogoSearch: false }); // Ensure standard search mode

    try {
      // Determine media type based on posterType and mediaTypeSelection
      let mediaType;

      if (
        manualForm.posterType === "standard" ||
        manualForm.posterType === "background"
      ) {
        // For standard and background posters, use the user's selection
        mediaType = manualForm.mediaTypeSelection; // "movie" or "tv"
      } else if (
        manualForm.posterType === "season" ||
        manualForm.posterType === "titlecard"
      ) {
        // Season and titlecard are always TV
        mediaType = "tv";
      } else {
        // Collection defaults to movie
        mediaType = "movie";
      }

      const requestBody = {
        asset_path: `manual_${manualForm.posterType}_${Date.now()}`, // Dummy path for manual mode
        media_type: mediaType,
        asset_type: manualForm.posterType,
      };

      // Check if query contains provider prefix (tmdb-, tvdb-, imdb-, tt)
      // If prefix exists, backend will extract the ID automatically
      // If no prefix, treat as title search (even for numeric titles like "1917")
      const queryLower = tmdbSearch.query.trim().toLowerCase();
      const hasPrefix =
        queryLower.startsWith("tmdb-") ||
        queryLower.startsWith("tmdb:") ||
        queryLower.startsWith("tvdb-") ||
        queryLower.startsWith("tvdb:") ||
        queryLower.startsWith("imdb-") ||
        queryLower.startsWith("imdb:") ||
        queryLower.startsWith("tt");

      // Always send as title - backend will detect prefixes and extract IDs
      requestBody.title = tmdbSearch.query.trim();

      if (hasPrefix) {
        console.log(`Searching with ID prefix: ${tmdbSearch.query}`);
      } else {
        console.log(`Searching by title: ${tmdbSearch.query}`);
      }

      // Add year if provided
      if (tmdbSearch.year) {
        requestBody.year = parseInt(tmdbSearch.year);
      }

      // Add Season/Episode if available
      if (tmdbSearch.seasonNumber) {
        requestBody.season_number = parseInt(tmdbSearch.seasonNumber);
      }
      if (tmdbSearch.episodeNumber) {
        requestBody.episode_number = parseInt(tmdbSearch.episodeNumber);
      }
      if (manualForm.posterType === "season" && tmdbSearch.seasonNumber) {
        // 1. Create the text once based on config or fallback to translation
        let seasonPrefix = t("runModes.manual.types.season");
        let specialSeasonText = null;

        if (globalConfig) {
          const seasonOverlay = globalConfig.SeasonPosterOverlayPart || globalConfig;
          const overrideVal = seasonOverlay.OverrideSeasonName ?? globalConfig.SeasonPosterOverrideSeasonName;
          const overrideSeasonName = String(overrideVal).toLowerCase() === "true";

          if (overrideSeasonName) {
            const specialText = seasonOverlay.SpecialSeasonOverrideText ?? globalConfig.SeasonPosterSpecialSeasonOverrideText;
            const seasonTextOverride = seasonOverlay.SeasonOverrideText ?? globalConfig.SeasonPosterSeasonOverrideText;

            if (tmdbSearch.seasonNumber === "0" || tmdbSearch.seasonNumber === "00") {
              if (specialText && specialText.trim() !== "") {
                specialSeasonText = specialText;
              }
            } else {
              if (seasonTextOverride && seasonTextOverride.trim() !== "") {
                seasonPrefix = seasonTextOverride;
              }
            }
          }
        }

        const seasonText = specialSeasonText || `${seasonPrefix} ${tmdbSearch.seasonNumber}`;

        // 2. Apply it to both fields
        setManualForm(prev => ({
          ...prev,
          titletext: seasonText,
          seasonPosterName: seasonText
        }));
      }
      // Use the multi-provider endpoint
      const response = await fetch(`${API_URL}/assets/fetch-replacements`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      const data = await response.json();

      if (data.success) {
        console.log("Received results from API:");
        console.log("  TMDB:", data.results.tmdb?.length || 0, "items");
        console.log("  TVDB:", data.results.tvdb?.length || 0, "items");
        console.log("  Fanart:", data.results.fanart?.length || 0, "items");
        console.log("  Detected Provider:", data.detected_provider || "none");

        const results = {
          tmdb: data.results.tmdb || [],
          tvdb: data.results.tvdb || [],
          fanart: data.results.fanart || [],
        };

        // Determine which providers should be visible
        let visibleProviders = [];

        if (data.detected_provider) {
          // User used a prefix (tmdb-, tvdb-, imdb-, tt) - only show that provider
          console.log(
            `Prefix detected: showing only ${data.detected_provider} tab`
          );

          if (data.detected_provider === "tmdb") {
            visibleProviders = ["tmdb"];
          } else if (data.detected_provider === "tvdb") {
            visibleProviders = ["tvdb"];
          } else if (data.detected_provider === "imdb") {
            // IMDB uses Fanart.tv for display
            visibleProviders = ["fanart"];
          }
        } else {
          // No prefix - show all providers that have results
          console.log("No prefix detected: showing all providers with results");

          if (results.tmdb.length > 0) visibleProviders.push("tmdb");
          if (results.tvdb.length > 0) visibleProviders.push("tvdb");
          if (results.fanart.length > 0) visibleProviders.push("fanart");
        }

        // Auto-switch to first visible provider
        let activeProvider = visibleProviders[0] || "tmdb";

        setTmdbSearch({
          ...tmdbSearch,
          searching: false,
          results: results,
          showModal: true,
          displayedCount: 10, // Reset to show first 10
          activeProvider: activeProvider,
          visibleProviders: visibleProviders, // Track which tabs to show
          isLogoSearch: false // Ensure logo search is off
        });

        // Check if there are any results in visible providers only
        const visibleResultsCount = visibleProviders.reduce(
          (count, provider) => {
            return count + (results[provider]?.length || 0);
          },
          0
        );

        if (visibleResultsCount === 0) {
          let message = t("runModes.tmdb.noImagesFound");
          if (manualForm.posterType === "season") {
            message = t("runModes.tmdb.noSeasonPostersFound", { season: tmdbSearch.seasonNumber });
          } else if (manualForm.posterType === "titlecard") {
            message = t("runModes.tmdb.noEpisodeImagesFound", { season: tmdbSearch.seasonNumber, episode: tmdbSearch.episodeNumber });
          }

          // Add provider-specific message if prefix was used
          if (data.detected_provider) {
            const providerName =
              data.detected_provider === "imdb"
                ? "Fanart.tv (via IMDB)"
                : data.detected_provider.toUpperCase();
            message = t("runModes.tmdb.noImagesFromProvider", { message, provider: providerName });
          }

          showError(message);
        }
      } else {
        showError(t("runModes.validation.errorOccurred", { error: data.message || t("runModes.tmdb.providerSearchFailed") }));
        setTmdbSearch({ ...tmdbSearch, searching: false });
      }
    } catch (error) {
      showError(t("runModes.validation.errorOccurred", { error: error.message }));
      setTmdbSearch({ ...tmdbSearch, searching: false });
    }
  };

// ============================================================================
// JELLYFIN SYNC MODAL
// ============================================================================
const JellyfinSyncModal = React.memo(({ show, onClose, onStart, loading, status, t }) => {
  const [dontShowAgain, setDontShowAgain] = useState(false);
  useEffect(() => {
    if (show) setDontShowAgain(false);
  }, [show]);

  if (!show) return null;

  return (
    <div className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="app-dialog-panel bg-theme-card border border-theme-primary rounded-xl max-w-2xl w-full max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl animate-in fade-in duration-200">
        <div className="bg-theme-primary px-6 py-4 rounded-t-xl flex items-center justify-between">
          <div className="flex items-center">
            <Cloud className="w-6 h-6 mr-3 text-white" />
            <h3 className="text-xl font-bold text-white">{t("runModes.jellyfin.title")}</h3>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white transition-all p-1 hover:bg-white/10 rounded">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          <div className="bg-orange-900/20 border-l-4 border-orange-500 p-4 rounded">
            <p className="text-orange-200 font-medium mb-2">{t("runModes.jellyfin.syncInfo")}</p>
            <p className="text-orange-100 text-sm">{t("runModes.jellyfin.description")}</p>
          </div>
          <div className="space-y-3">
            <h4 className="font-semibold text-theme-primary text-lg">{t("runModes.jellyfin.howItWorks")}</h4>
            <ul className="space-y-3 text-theme-text">
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">1</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.jellyfin.step1Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.jellyfin.step1Text")}</p>
                </div>
              </li>
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">2</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.jellyfin.step2Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.jellyfin.step2Text")}</p>
                </div>
              </li>
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">3</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.jellyfin.step3Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.jellyfin.step3Text")}</p>
                </div>
              </li>
            </ul>
            <div className="bg-blue-900/20 border-l-4 border-blue-500 p-4 rounded mt-4">
              <p className="text-blue-200 text-sm">{t("runModes.jellyfin.tip")}</p>
            </div>
            <div className="bg-yellow-900/20 border-l-4 border-yellow-500 p-4 rounded mt-4">
              <p className="text-yellow-200 text-sm">{t("runModes.jellyfin.important")}</p>
            </div>
          </div>
          <div className="pt-4 border-t-2 border-theme">
            <a href="https://fscorrupt.github.io/posterizarr/modes/#sync-modessync-modes" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center px-6 py-3 bg-theme-bg hover:bg-theme-hover border border-theme rounded-lg font-medium transition-all text-theme-text shadow-lg">
              <ExternalLink className="w-5 h-5 mr-2" />
              {t("runModes.viewDocumentation")}
            </a>
          </div>
        </div>
        <div className="bg-theme-bg px-6 py-4 rounded-b-xl flex flex-wrap items-center justify-between gap-3 border-t-2 border-theme">
          <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-theme-muted hover:text-theme-text transition-colors">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="w-4 h-4 rounded border-theme text-theme-primary focus:ring-theme-primary focus:ring-offset-theme-bg cursor-pointer"
            />
            <span>{t("common.dontShowAgain")}</span>
          </label>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-5 py-2 bg-theme-card hover:bg-theme-hover border border-theme rounded-lg font-medium transition-all text-theme-text text-sm">{t("runModes.jellyfin.cancel")}</button>
            <button onClick={() => onStart({ dontShowAgain })} disabled={loading || status.running} className="px-6 py-2 bg-theme-primary hover:opacity-90 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-medium transition-all text-white flex items-center shadow-lg text-sm">
              <RefreshCw className="w-5 h-5 mr-2" />
              {t("runModes.jellyfin.start")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});


  // Emby Sync Modal Component
// ============================================================================
// EMBY SYNC MODAL
// ============================================================================
const EmbySyncModal = React.memo(({ show, onClose, onStart, loading, status, t }) => {
  const [dontShowAgain, setDontShowAgain] = useState(false);
  useEffect(() => {
    if (show) setDontShowAgain(false);
  }, [show]);

  if (!show) return null;

  return (
    <div className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="app-dialog-panel bg-theme-card border border-theme-primary rounded-xl max-w-2xl w-full shadow-2xl animate-in fade-in duration-200">
        <div className="bg-theme-primary px-6 py-4 rounded-t-xl flex items-center justify-between">
          <div className="flex items-center">
            <Cloud className="w-6 h-6 mr-3 text-white" />
            <h3 className="text-xl font-bold text-white">{t("runModes.emby.title")}</h3>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white transition-all p-1 hover:bg-white/10 rounded">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          <div className="bg-orange-900/20 border-l-4 border-orange-500 p-4 rounded">
            <p className="text-orange-200 font-medium mb-2">{t("runModes.emby.syncInfo")}</p>
            <p className="text-orange-100 text-sm">{t("runModes.emby.description")}</p>
          </div>
          <div className="space-y-3">
            <h4 className="font-semibold text-theme-primary text-lg">{t("runModes.emby.howItWorks")}</h4>
            <ul className="space-y-3 text-theme-text">
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">1</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.emby.step1Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.emby.step1Text")}</p>
                </div>
              </li>
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">2</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.emby.step2Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.emby.step2Text")}</p>
                </div>
              </li>
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">3</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.emby.step3Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.emby.step3Text")}</p>
                </div>
              </li>
            </ul>
            <div className="bg-blue-900/20 border-l-4 border-blue-500 p-4 rounded mt-4">
              <p className="text-blue-200 text-sm">{t("runModes.emby.tip")}</p>
            </div>
            <div className="bg-yellow-900/20 border-l-4 border-yellow-500 p-4 rounded mt-4">
              <p className="text-yellow-200 text-sm">{t("runModes.emby.important")}</p>
            </div>
          </div>
          <div className="pt-4 border-t-2 border-theme">
            <a href="https://fscorrupt.github.io/posterizarr/modes/#sync-modessync-modes" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center px-6 py-3 bg-theme-bg hover:bg-theme-hover border border-theme rounded-lg font-medium transition-all text-theme-text shadow-lg">
              <ExternalLink className="w-5 h-5 mr-2" />
              {t("runModes.viewDocumentation")}
            </a>
          </div>
        </div>
        <div className="bg-theme-bg px-6 py-4 rounded-b-xl flex flex-wrap items-center justify-between gap-3 border-t-2 border-theme">
          <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-theme-muted hover:text-theme-text transition-colors">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="w-4 h-4 rounded border-theme text-theme-primary focus:ring-theme-primary focus:ring-offset-theme-bg cursor-pointer"
            />
            <span>{t("common.dontShowAgain")}</span>
          </label>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-5 py-2 bg-theme-card hover:bg-theme-hover border border-theme rounded-lg font-medium transition-all text-theme-text text-sm">{t("runModes.emby.cancel")}</button>
            <button onClick={() => onStart({ dontShowAgain })} disabled={loading || status.running} className="px-6 py-2 bg-theme-primary hover:opacity-90 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-medium transition-all text-white flex items-center shadow-lg text-sm">
              <RefreshCw className="w-5 h-5 mr-2" />
              {t("runModes.emby.start")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});


  // Backup Mode Modal Component
// ============================================================================
// BACKUP MODE MODAL
// ============================================================================
const BackupModeModal = React.memo(({ show, onClose, onStart, loading, status, t }) => {
  const [dontShowAgain, setDontShowAgain] = useState(false);
  useEffect(() => {
    if (show) setDontShowAgain(false);
  }, [show]);

  if (!show) return null;

  return (
    <div className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="app-dialog-panel bg-theme-card border border-theme-primary rounded-xl max-w-2xl w-full shadow-2xl animate-in fade-in duration-200">
        <div className="bg-theme-primary px-6 py-4 rounded-t-xl flex items-center justify-between">
          <div className="flex items-center">
            <Save className="w-6 h-6 mr-3 text-white" />
            <h3 className="text-xl font-bold text-white">{t("runModes.backup.title")}</h3>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white transition-all p-1 hover:bg-white/10 rounded">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          <div className="bg-orange-900/20 border-l-4 border-orange-500 p-4 rounded">
            <p className="text-orange-200 font-medium mb-2">{t("runModes.backup.info")}</p>
            <p className="text-orange-100 text-sm">{t("runModes.backup.description")}</p>
          </div>
          <SiloSupportNotice scope="backup" />
          <div className="space-y-3">
            <h4 className="font-semibold text-theme-primary text-lg">{t("runModes.backup.benefitsTitle")}</h4>
            <ul className="space-y-3 text-theme-text">
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">1</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.backup.step1Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.backup.step1Text")}</p>
                </div>
              </li>
              <li className="flex">
                <span className="bg-theme-primary text-white rounded-full w-6 h-6 flex items-center justify-center mr-3 flex-shrink-0 text-sm font-bold">2</span>
                <div>
                  <strong className="text-theme-primary">{t("runModes.backup.step2Title")}</strong>
                  <p className="text-sm text-theme-muted mt-1">{t("runModes.backup.step2Text")}</p>
                </div>
              </li>
            </ul>
          </div>
          <div className="pt-4 border-t-2 border-theme">
            <a href="https://fscorrupt.github.io/posterizarr/modes/#backup-mode" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center px-6 py-3 bg-theme-bg hover:bg-theme-hover border border-theme rounded-lg font-medium transition-all text-theme-text shadow-lg">
              <ExternalLink className="w-5 h-5 mr-2" />
              {t("runModes.viewDocumentation")}
            </a>
          </div>
        </div>
        <div className="bg-theme-bg px-6 py-4 rounded-b-xl flex flex-wrap items-center justify-between gap-3 border-t-2 border-theme">
          <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-theme-muted hover:text-theme-text transition-colors">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="w-4 h-4 rounded border-theme text-theme-primary focus:ring-theme-primary focus:ring-offset-theme-bg cursor-pointer"
            />
            <span>{t("common.dontShowAgain")}</span>
          </label>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-5 py-2 bg-theme-card hover:bg-theme-hover border border-theme rounded-lg font-medium transition-all text-theme-text text-sm">{t("runModes.backup.cancel")}</button>
            <button onClick={() => onStart({ dontShowAgain })} disabled={loading || status.running} className="px-6 py-2 bg-theme-primary hover:opacity-90 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-medium transition-all text-white flex items-center shadow-lg text-sm">
              <RefreshCw className="w-5 h-5 mr-2" />
              {t("runModes.backup.start")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

// ============================================================================
// RESTORE MODE MODAL (Moved to src/components/modals/RestoreModeModal.jsx)
// ============================================================================


  // Dynamic hints based on poster type
  const getHints = (type) => {
    switch (type) {
      case "season":
      case "titlecard": // Title Card uses the same hints as Season
        return {
          folderName: {
            label: t("runModes.hints.folderNameLabel"),
            placeholder: t("runModes.hints.tvShowPlaceholder"),
            description: t("runModes.hints.tvShowDescription"),
          },
          libraryName: {
            placeholder: t("runModes.hints.tvLibraryPlaceholder"),
            description: t("runModes.hints.tvLibraryDescription"),
          },
        };
      case "collection":
        return {
          folderName: {
            label: t("runModes.hints.collectionLabel"),
            placeholder: t("runModes.hints.collectionPlaceholder"),
            description: t("runModes.hints.collectionDescription"),
          },
          libraryName: {
            placeholder: t("runModes.hints.movieLibraryPlaceholder"),
            description: t("runModes.hints.collectionLibraryDescription"),
          },
        };
      case "background":
        // Background uses same hints as standard
        if (manualForm.mediaTypeSelection === "tv") {
          return {
            folderName: {
              label: t("runModes.hints.folderNameLabel"),
              placeholder: t("runModes.hints.tvShowPlaceholder"),
              description: t("runModes.hints.tvShowDescription"),
            },
            libraryName: {
              placeholder: t("runModes.hints.tvLibraryPlaceholder"),
              description: t("runModes.hints.tvLibraryDescription"),
            },
          };
        } else {
          return {
            folderName: {
              label: t("runModes.hints.folderNameLabel"),
              placeholder: t("runModes.hints.moviePlaceholder"),
              description: t("runModes.hints.movieDescription"),
            },
            libraryName: {
              placeholder: t("runModes.hints.movieLibraryPlaceholder"),
              description: t("runModes.hints.movieLibraryDescription"),
            },
          };
        }
      case "standard":
        // Different hints for movies vs TV shows
        if (manualForm.mediaTypeSelection === "tv") {
          return {
            folderName: {
              label: t("runModes.hints.folderNameLabel"),
              placeholder: t("runModes.hints.tvShowPlaceholder"),
              description: t("runModes.hints.tvShowDescription"),
            },
            libraryName: {
              placeholder: t("runModes.hints.tvLibraryPlaceholder"),
              description: t("runModes.hints.tvLibraryDescription"),
            },
          };
        } else {
          return {
            folderName: {
              label: t("runModes.hints.folderNameLabel"),
              placeholder: t("runModes.hints.moviePlaceholder"),
              description: t("runModes.hints.movieDescription"),
            },
            libraryName: {
              placeholder: t("runModes.hints.movieLibraryPlaceholder"),
              description: t("runModes.hints.movieLibraryDescription"),
            },
          };
        }
      default:
        return {
          folderName: {
            label: t("runModes.hints.folderNameLabel"),
            placeholder: t("runModes.hints.moviePlaceholder"),
            description: t("runModes.hints.defaultDescription"),
          },
          libraryName: {
            placeholder: t("runModes.hints.movieLibraryPlaceholder"),
            description: t("runModes.hints.movieLibraryDescription"),
          },
        };
    }
  };

// ============================================================================
// LOGO UPDATER MODAL
// ============================================================================
const LogoUpdaterModal = React.memo(({
  show,
  onClose,
  onStart,
  library,
  setLibrary,
  forceReplace,
  setForceReplace,
  exifCheck,
  setExifCheck,
  revert,
  setRevert,
  processAll,
  setProcessAll,
  loading,
  loadingLibraries,
  status,
  onBrowse,
  t
}) => {
  if (!show) return null;

  return (
    <div className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="app-dialog-panel bg-theme-card border border-theme-primary rounded-xl max-w-lg w-full max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl animate-in fade-in duration-200">
        <div className="bg-theme-primary px-6 py-4 rounded-t-xl flex items-center justify-between">
          <div className="flex items-center">
            <ImageIcon className="w-6 h-6 mr-3 text-white" />
            <h3 className="text-xl font-bold text-white">{t("runModes.logoUpdater.title")}</h3>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white transition-all p-1 hover:bg-white/10 rounded">
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="bg-blue-900/20 border-l-4 border-blue-500 p-4 rounded">
            <p className="text-blue-200 font-medium mb-2">{t("runModes.logoUpdater.info")}</p>
            <p className="text-blue-100 text-sm">{t("runModes.logoUpdater.subtitle")}</p>
          </div>
          <SiloSupportNotice scope="logos" />

          {/* Process All Libraries Toggle */}
          <div className="flex items-center justify-between p-3 bg-theme-bg/50 border border-theme rounded-lg transition-all cursor-pointer" onClick={() => setProcessAll(!processAll)}>
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-lg transition-colors ${processAll ? 'bg-theme-primary text-white' : 'bg-theme-hover text-theme-muted'}`}>
                <RefreshCw className={`w-5 h-5 ${processAll ? 'animate-spin-slow' : ''}`} />
              </div>
              <div>
                <p className="font-medium text-theme-text">{t("runModes.logoUpdater.processAllLibraries")}</p>
                <p className="text-xs text-theme-muted">{t("runModes.logoUpdater.processAllLibrariesDesc")}</p>
              </div>
            </div>
            <button type="button" className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${processAll ? 'bg-theme-primary' : 'bg-gray-700'}`}>
              <span className={`${processAll ? 'translate-x-6' : 'translate-x-1'} inline-block h-4 w-4 transform rounded-full bg-white transition-transform`} />
            </button>
          </div>

          {!processAll && (
            <div>
              <label className="block text-sm font-medium text-theme-text mb-2">
                {t("runModes.logoUpdater.selectLibrary")} <span className="text-red-400">*</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={library}
                  onChange={(e) => setLibrary(e.target.value)}
                  placeholder={t("runModes.logoUpdater.libraryPlaceholder")}
                  disabled={loading || status.running}
                  className="flex-1 px-3 py-2 bg-theme-bg border border-theme rounded-lg text-theme-text focus:outline-none focus:ring-2 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                />
                <button
                  onClick={onBrowse}
                  disabled={loadingLibraries || loading || status.running}
                  className="px-4 py-2 bg-theme-hover hover:bg-theme-bg text-theme-text border border-theme hover:border-theme-primary rounded-lg transition-all flex items-center gap-2"
                >
                  {loadingLibraries ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
                  {t("runModes.logoUpdater.browse")}
                </button>
              </div>
            </div>
          )}

          {/* Revert Mode Toggle */}
          <div className="flex items-center justify-between p-3 bg-red-900/10 border border-red-500/20 rounded-lg group hover:border-red-500/50 transition-all cursor-pointer" onClick={() => setRevert(!revert)}>
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-lg transition-colors ${revert ? 'bg-red-600 text-white' : 'bg-red-600/10 text-red-400'}`}>
                <RotateCcw className="w-5 h-5" />
              </div>
              <div>
                <p className="font-medium text-theme-text">{t("runModes.logoUpdater.revertMode")}</p>
                <p className="text-xs text-theme-muted">{t("runModes.logoUpdater.revertModeDesc")}</p>
              </div>
            </div>
            <button type="button" className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${revert ? 'bg-red-600' : 'bg-gray-700'}`}>
              <span className={`${revert ? 'translate-x-6' : 'translate-x-1'} inline-block h-4 w-4 transform rounded-full bg-white transition-transform`} />
            </button>
          </div>

          {/* EXIF Check Toggle (only if not revert) */}
          {!revert && (
            <div className="flex items-center justify-between p-3 bg-theme-bg/50 border border-theme rounded-lg group hover:border-theme-primary transition-all cursor-pointer" onClick={() => setExifCheck(!exifCheck)}>
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-lg transition-colors ${exifCheck ? 'bg-purple-500/10 text-purple-400' : 'bg-theme-hover text-theme-muted'}`}>
                  <FileCheck className="w-5 h-5" />
                </div>
                <div>
                    <p className="font-medium text-theme-text">{t("runModes.logoUpdater.exifCheck")}</p>
                      <p className="text-xs text-theme-muted">{t("runModes.logoUpdater.exifCheckDesc")}</p>
                </div>
              </div>
              <button type="button" className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${exifCheck ? 'bg-purple-600' : 'bg-gray-700'}`}>
                <span className={`${exifCheck ? 'translate-x-6' : 'translate-x-1'} inline-block h-4 w-4 transform rounded-full bg-white transition-transform`} />
              </button>
            </div>
          )}

          {/* Force Replace Toggle (only if not revert) */}
          {!revert && (
            <div className="flex items-center justify-between p-3 bg-theme-bg/50 border border-theme rounded-lg group hover:border-theme-primary transition-all cursor-pointer" onClick={() => setForceReplace(!forceReplace)}>
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-lg transition-colors ${forceReplace ? 'bg-orange-500/10 text-orange-500' : 'bg-theme-hover text-theme-muted'}`}>
                  <RefreshCw className={`w-5 h-5 ${forceReplace ? 'animate-spin-slow' : ''}`} />
                </div>
                <div>
                  <p className="font-medium text-theme-text">{t("runModes.logoUpdater.forceReplace")}</p>
                  <p className="text-xs text-theme-muted">{t("runModes.logoUpdater.forceReplaceDesc")}</p>
                </div>
              </div>
              <button type="button" className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${forceReplace ? 'bg-orange-600' : 'bg-gray-700'}`}>
                <span className={`${forceReplace ? 'translate-x-6' : 'translate-x-1'} inline-block h-4 w-4 transform rounded-full bg-white transition-transform`} />
              </button>
            </div>
          )}

          <div className="flex justify-end gap-3 mt-6">
            <button onClick={onClose} className="px-4 py-2 bg-theme-hover hover:bg-theme-bg text-theme-text border border-theme rounded-lg transition-all">{t("common.cancel")}</button>
            <button
              onClick={onStart}
              disabled={(!processAll && !library.trim()) || loading || status.running}
              className={`flex items-center gap-2 px-4 py-2 ${revert ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'} disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded-lg font-medium transition-all shadow-lg`}
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {revert ? t("runModes.logoUpdater.startRevert") : t("runModes.logoUpdater.start")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

  const hints = getHints(manualForm.posterType);
  const isConfigTrue = (value) => String(value).toLowerCase() === "true";
  const resetServerType =
    siloEnabled || isConfigTrue(globalConfig?.UseSilo ?? globalConfig?.SiloPart?.UseSilo)
      ? "silo"
      : isConfigTrue(globalConfig?.UsePlex ?? globalConfig?.PlexPart?.UsePlex)
      ? "plex"
      : isConfigTrue(globalConfig?.UseJellyfin ?? globalConfig?.JellyfinPart?.UseJellyfin)
      ? "jellyfin"
      : isConfigTrue(globalConfig?.UseEmby ?? globalConfig?.EmbyPart?.UseEmby)
      ? "emby"
      : "plex";
  const hasRunningFile = Boolean(
    status.running_file_exists || status.already_running_detected
  );
  const showDangerZone = Boolean(status.running || hasRunningFile);

  return (
    <WorkspaceShell>
      {/* Confirm Dialog */}
      <ConfirmDialog
        isOpen={resetConfirm}
        onClose={() => setResetConfirm(false)}
        onConfirm={handleResetConfirm}
        title={t("runModes.reset.confirmTitle")}
        message={siloEnabled ? `${resetLibrary}\n\n${t("silo.support.reset")}` : t("runModes.reset.confirmMessage", { library: resetLibrary })}
        type="danger"
      />

      <ConfirmDialog
        isOpen={showSiloSyncModal}
        onClose={() => setShowSiloSyncModal(false)}
        onConfirm={() => runScript("syncsilo")}
        title={t("silo.syncTitle")}
        message={t("silo.support.mirror")}
        confirmText={t("silo.syncTitle")}
        type="warning"
      />

      <NormalModeModal
        show={showNormalModeModal}
        onClose={() => setShowNormalModeModal(false)}
        onStart={({ dontShowAgain } = {}) => {
          if (dontShowAgain) {
            localStorage.setItem("posterizarr_skip_modal_normal", "true");
            setHasSkippedModals(true);
          }
          setShowNormalModeModal(false);
          runScript("normal");
        }}
        loading={loading}
        status={status}
        t={t}
      />
      <TestingModeModal
        show={showTestingModeModal}
        onClose={() => setShowTestingModeModal(false)}
        onStart={({ autoRedirect, dontShowAgain } = {}) => {
          localStorage.setItem("posterizarr_testing_auto_redirect", autoRedirect ? "true" : "false");
          if (dontShowAgain) {
            localStorage.setItem("posterizarr_skip_modal_testing", "true");
            setHasSkippedModals(true);
          }
          setShowTestingModeModal(false);
          runScript("testing", {
            redirectToOnFinish: autoRedirect ? "/test-gallery" : null,
          });
        }}
        onStartAndGoToGallery={({ dontShowAgain } = {}) => {
          if (dontShowAgain) {
            localStorage.setItem("posterizarr_skip_modal_testing", "true");
            setHasSkippedModals(true);
          }
          setShowTestingModeModal(false);
          runScript("testing", { directRedirectTo: "/test-gallery" });
        }}
        autoRedirect={autoRedirectTesting}
        setAutoRedirect={setAutoRedirectTesting}
        loading={loading}
        status={status}
        t={t}
        navigate={navigate}
      />
      <JellyfinSyncModal
        show={showJellyfinSyncModal}
        onClose={() => setShowJellyfinSyncModal(false)}
        onStart={({ dontShowAgain } = {}) => {
          if (dontShowAgain) {
            localStorage.setItem("posterizarr_skip_modal_syncjelly", "true");
            setHasSkippedModals(true);
          }
          setShowJellyfinSyncModal(false);
          runScript("syncjelly");
        }}
        loading={loading}
        status={status}
        t={t}
      />
      <EmbySyncModal
        show={showEmbySyncModal}
        onClose={() => setShowEmbySyncModal(false)}
        onStart={({ dontShowAgain } = {}) => {
          if (dontShowAgain) {
            localStorage.setItem("posterizarr_skip_modal_syncemby", "true");
            setHasSkippedModals(true);
          }
          setShowEmbySyncModal(false);
          runScript("syncemby");
        }}
        loading={loading}
        status={status}
        t={t}
      />
      <BackupModeModal
        show={showBackupModeModal}
        onClose={() => setShowBackupModeModal(false)}
        onStart={({ dontShowAgain } = {}) => {
          if (dontShowAgain) {
            localStorage.setItem("posterizarr_skip_modal_backup", "true");
            setHasSkippedModals(true);
          }
          setShowBackupModeModal(false);
          runScript("backup");
        }}
        loading={loading}
        status={status}
        t={t}
      />
      <RestoreModeModal
        show={showRestoreModeModal}
        onClose={() => setShowRestoreModeModal(false)}
        onStart={(options) => {
          setShowRestoreModeModal(false);
          handleRunRestore(options);
        }}
        loading={loading}
        status={status}
        t={t}
      />
      <LogoUpdaterModal
        show={showLogoUpdaterModal}
        onClose={() => setShowLogoUpdaterModal(false)}
        onStart={async () => {
          if (!processAllLibraries && !logoUpdaterLibrary.trim()) {
            showError(t("runModes.validation.libraryRequired"));
            return;
          }

          if (status.running) {
            showError(t("runModes.scriptRunning"));
            return;
          }

          setLoading(true);
          try {
            const response = await fetch(`${API_URL}/run-logoupdater`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                library: processAllLibraries ? "all" : logoUpdaterLibrary,
                force_replace: forceLogoReplace,
                exif_check: logoExifCheck,
                revert: logoRevert
              }),
            });

            const data = await response.json();
            if (response.ok && data.success) {
              showSuccess(data.message);
              setShowLogoUpdaterModal(false);
              setLogoUpdaterLibrary("");
              fetchStatus();

              const logFile = getLogFileForMode("logoupdater");
              const logExists = await waitForLogFile(logFile);
              navigate("/logs", { state: { logFile: logFile } });
            } else {
              showError(t("runModes.validation.errorOccurred", { error: data.detail || data.message || t("runModes.logoUpdater.failedToStart") }));
            }
          } catch (error) {
            showError(t("runModes.validation.errorOccurred", { error: error.message }));
          } finally {
            setLoading(false);
          }
        }}
        library={logoUpdaterLibrary}
        setLibrary={setLogoUpdaterLibrary}
        forceReplace={forceLogoReplace}
        setForceReplace={setForceLogoReplace}
        exifCheck={logoExifCheck}
        setExifCheck={setLogoExifCheck}
        revert={logoRevert}
        setRevert={setLogoRevert}
        processAll={processAllLibraries}
        setProcessAll={setProcessAllLibraries}
        loading={loading}
        loadingLibraries={loadingLibraries}
        status={status}
        onBrowse={loadLibraryItems}
        t={t}
      />

      <ResetPostersModal
        show={showResetPostersModal}
        onClose={() => setShowResetPostersModal(false)}
        onStart={resetPosters}
        loading={loading}
        status={status}
        serverType={resetServerType}
        siloEnabled={siloEnabled}
      />

      {/* TMDB Modal - Now with stable props */}
      <TMDBPosterSearchModal
        tmdbSearch={tmdbSearch}
        setTmdbSearch={setTmdbSearch}
        manualForm={manualForm}
        setManualForm={setManualForm}
        showSuccess={showSuccess}
      />

      {/* Control Bar */}
      <WorkspaceControlBar
        topBanner={
          showDangerZone ? (
            <DangerZone
              compact
              embedded
              status={status}
              loading={loading}
              onStatusUpdate={fetchStatus}
              onSuccess={showSuccess}
              onError={showError}
            />
          ) : null
        }
        icon={Play}
        title={t("nav.runModes")}
        meta={
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium ${
              status.running
                ? "bg-green-500/10 border-green-500/30 text-green-300"
                : "bg-theme-bg border-theme text-theme-muted"
            }`}
          >
            {status.running ? (
              <Loader2 className="w-3 h-3 animate-spin text-green-400 shrink-0" />
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-500 shrink-0" />
            )}
            <span className="font-semibold">
              {status.running
                ? t("runModes.status.scriptRunning")
                : t("dashboard.controlDeck.idle", "Idle")}
            </span>
            {status.running && status.current_mode && (
              <span className="font-mono text-green-200">
                · {status.current_mode.charAt(0).toUpperCase() + status.current_mode.slice(1)}
              </span>
            )}
          </span>
        }
        actions={
          <>
            {isQuickRunOrderCustom && (
              <WorkspaceActionButton
                onClick={resetQuickRunOrder}
                title={t("runModes.quickRun.resetOrderTooltip")}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t("runModes.quickRun.resetOrder")}</span>
              </WorkspaceActionButton>
            )}
            {hasSkippedModals && (
              <WorkspaceActionButton
                onClick={resetModalPreferences}
                title={t("runModes.quickRun.resetPromptsTooltip")}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t("runModes.quickRun.resetPrompts")}</span>
              </WorkspaceActionButton>
            )}
            <WorkspaceActionButton to="/scheduler">
              <CalendarClock className="w-3.5 h-3.5 text-blue-400" />
              <span className="hidden sm:inline">
                {t("dashboard.controlDeck.scheduler", "Scheduler")}
              </span>
            </WorkspaceActionButton>
            <WorkspaceActionButton to="/queue">
              <ListOrdered className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">{t("nav.queue", "Queue")}</span>
            </WorkspaceActionButton>
            <WorkspaceActionButton to="/logs">
              <Terminal className="w-3.5 h-3.5 text-theme-muted" />
              <span className="hidden md:inline">{t("nav.logs", "Logs")}</span>
            </WorkspaceActionButton>
          </>
        }
      />

      <SiloSupportNotice enabled={siloEnabled} />

      {/* Quick Run Modes */}
      <WorkspaceCard
        icon={Play}
        title={t("runModes.quickRun.title")}
        badge={
          <span className="px-1.5 py-0.5 rounded bg-theme-hover border border-theme text-[10px] font-mono tabular-nums text-theme-muted">
            {quickRunOrder.length}
          </span>
        }
      >
        {(() => {
          const isDisabled = loading || status.running;
          const quickRunCardsById = {
            normal: {
              onClick: handleNormalModeClick,
              accentClass: "border-l-theme-primary",
              icon: <Play className="w-4 h-4 text-theme-primary" />,
              title: t("runModes.quickRun.normal.title"),
              description: t("runModes.quickRun.normal.description"),
            },
            testing: {
              onClick: handleTestingModeClick,
              accentClass: "border-l-blue-400",
              icon: <TestTube className="w-4 h-4 text-blue-400" />,
              title: t("runModes.quickRun.testing.title"),
              description: t("runModes.quickRun.testing.description"),
            },
            backup: {
              onClick: handleBackupModeClick,
              accentClass: "border-l-amber-500",
              icon: <Save className="w-4 h-4 text-amber-400" />,
              title: t("runModes.quickRun.backup.title"),
              description: t("runModes.quickRun.backup.description"),
            },
            restore: {
              onClick: () => setShowRestoreModeModal(true),
              accentClass: "border-l-sky-400",
              icon: <Upload className="w-4 h-4 text-sky-400" />,
              title: t("runModes.quickRun.restore.title"),
              description: t("runModes.quickRun.restore.description"),
            },
            syncJellyfin: {
              onClick: handleJellyfinSyncClick,
              accentClass: "border-l-purple-400",
              icon: <RefreshCw className="w-4 h-4 text-purple-400" />,
              title: t("runModes.quickRun.syncJellyfin.title"),
              description: t("runModes.quickRun.syncJellyfin.description"),
            },
            syncEmby: {
              onClick: handleEmbySyncClick,
              accentClass: "border-l-green-500",
              icon: <RefreshCw className="w-4 h-4 text-green-400" />,
              title: t("runModes.quickRun.syncEmby.title"),
              description: t("runModes.quickRun.syncEmby.description"),
            },
            syncSilo: {
              onClick: () => setShowSiloSyncModal(true),
              accentClass: "border-l-emerald-500",
              icon: <MediaServerLogo server="silo" className="w-4 h-4 rounded-sm" />,
              title: t("silo.syncTitle"),
              description: t("silo.syncDescription"),
            },
            logoUpdater: {
              onClick: () => setShowLogoUpdaterModal(true),
              accentClass: "border-l-indigo-400",
              icon: <ImageIcon className="w-4 h-4 text-indigo-400" />,
              title: t("runModes.quickRun.logoUpdater.title"),
              description: t("runModes.quickRun.logoUpdater.description"),
            },
            resetPosters: {
              onClick: () => setShowResetPostersModal(true),
              accentClass: "border-l-red-500",
              icon: <RotateCcw className="w-4 h-4 text-red-400" />,
              title: t("runModes.reset.title"),
              description: t("runModes.reset.description"),
              isDanger: true,
            },
          };

          return (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {quickRunOrder.map((id) => {
                const card = quickRunCardsById[id];
                if (!card) return null;
                const isDragging = draggedQuickRunId === id;

                return (
                  <div
                    key={id}
                    role="button"
                    tabIndex={isDisabled ? -1 : 0}
                    aria-disabled={isDisabled || undefined}
                    draggable={!isDisabled}
                    onDragStart={(e) => handleQuickRunDragStart(e, id)}
                    onDragOver={(e) => handleQuickRunDragOver(e, id)}
                    onDrop={(e) => e.preventDefault()}
                    onDragEnd={handleQuickRunDragEnd}
                    onClick={() => {
                      if (!isDisabled && !didDragQuickRunRef.current) {
                        card.onClick();
                      }
                    }}
                    onKeyDown={(e) => {
                      if (isDisabled) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        card.onClick();
                      }
                    }}
                    className={`relative flex items-start gap-2.5 px-3 py-2.5 rounded-lg border border-l-4 transition-all group focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-primary ${
                      card.accentClass
                    } ${
                      isDisabled
                        ? `bg-theme-bg/40 cursor-not-allowed opacity-50 ${
                            card.isDanger ? "border-red-500/30" : "border-theme"
                          }`
                        : card.isDanger
                        ? "bg-theme-bg hover:bg-red-950/25 border-red-500/30 hover:border-red-500 cursor-pointer"
                        : "bg-theme-bg hover:bg-theme-hover border-theme hover:border-theme-primary cursor-pointer"
                    } ${isDragging ? "opacity-50" : ""}`}
                  >
                    <span className="p-1.5 rounded-md bg-theme-card border border-theme shrink-0 mt-0.5">
                      {card.icon}
                    </span>
                    <div className="min-w-0 flex-1 pr-4">
                      <div className="text-xs font-semibold text-theme-text leading-tight truncate">
                        {card.title}
                      </div>
                      <p className="text-[11px] text-theme-muted leading-snug mt-0.5 line-clamp-2">
                        {card.description}
                      </p>
                    </div>
                    {!isDisabled && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 right-2 pointer-events-none opacity-0 group-hover:opacity-60 transition-opacity text-theme-muted"
                      >
                        <GripVertical className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </WorkspaceCard>

      {/* Manual Mode */}
      <WorkspaceCard
        icon={Wrench}
        title={t("runModes.manual.title")}
        subtitle={t("runModes.manual.description")}
        actions={
          <>
            <WorkspaceTabs
              tabs={[
                { id: "standard", label: t("runModes.manual.types.poster") },
                { id: "season", label: t("runModes.manual.types.season") },
                { id: "titlecard", label: t("runModes.manual.types.titleCard") },
                { id: "background", label: t("runModes.manual.types.background") },
                { id: "collection", label: t("runModes.manual.types.collection") },
              ]}
              activeId={manualForm.posterType}
              onChange={(id) => {
                if (!(loading || status.running)) {
                  setManualForm({ ...manualForm, posterType: id });
                }
              }}
              className={loading || status.running ? "opacity-50 pointer-events-none" : ""}
            />

            {(manualForm.posterType === "standard" ||
              manualForm.posterType === "background") && (
              <div
                className="inline-flex items-center p-0.5 rounded-lg bg-theme-bg border border-theme gap-0.5"
                title={t("runModes.manual.mediaTypeHint")}
              >
                <button
                  type="button"
                  disabled={loading || status.running}
                  onClick={() =>
                    setManualForm({ ...manualForm, mediaTypeSelection: "movie" })
                  }
                  className={`px-2 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
                    manualForm.mediaTypeSelection === "movie"
                      ? "bg-theme-primary text-white shadow-sm"
                      : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                  }`}
                >
                  <Film className="w-3 h-3" />
                  <span>{t("runModes.manual.mediaTypes.movie")}</span>
                </button>
                <button
                  type="button"
                  disabled={loading || status.running}
                  onClick={() =>
                    setManualForm({ ...manualForm, mediaTypeSelection: "tv" })
                  }
                  className={`px-2 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
                    manualForm.mediaTypeSelection === "tv"
                      ? "bg-theme-primary text-white shadow-sm"
                      : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                  }`}
                >
                  <Tv className="w-3 h-3" />
                  <span>{t("runModes.manual.mediaTypes.tv")}</span>
                </button>
              </div>
            )}

            <WorkspaceActionButton
              onClick={() => setShowManualHelp((v) => !v)}
              iconOnly
              title={t("runModes.manual.howItWorks")}
              aria-label={t("runModes.manual.howItWorks")}
            >
              <HelpCircle
                className={`w-3.5 h-3.5 ${
                  showManualHelp ? "text-theme-primary" : "text-theme-muted"
                }`}
              />
            </WorkspaceActionButton>

            <WorkspaceActionButton
              href="https://fscorrupt.github.io/posterizarr/modes/#manual-mode-semi-automated"
              target="_blank"
              rel="noopener noreferrer"
              variant="ghost"
              title={t("runModes.viewDocumentation")}
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </WorkspaceActionButton>
          </>
        }
      >
        {showManualHelp && (
          <div className="mb-3.5 p-3 rounded-lg bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold inline-flex items-center gap-1.5 text-blue-300">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {t("runModes.manual.howItWorks")}
              </span>
              <a
                href="https://fscorrupt.github.io/posterizarr/modes/#manual-mode-semi-automated"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-300 hover:text-white"
              >
                <span>{t("runModes.viewDocumentation")}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <ul className="list-disc list-inside space-y-0.5 text-[11px] text-blue-200/85">
              <li>{t("runModes.manual.step1")}</li>
              <li>{t("runModes.manual.step2")}</li>
              <li>{t("runModes.manual.step3")}</li>
              <li>{t("runModes.manual.step4")}</li>
            </ul>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5 items-stretch">
          {/* LEFT COLUMN: Artwork Search & Image Source */}
          <div className="space-y-3 flex flex-col">
            {/* Multi-Provider Search Panel */}
            <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Cloud className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                  <h3 className="text-xs font-semibold text-theme-text truncate">
                    {t("runModes.manual.tmdbSearchTitle", {
                      type:
                        manualForm.posterType === "season"
                          ? t("runModes.manual.tmdbTypeSeasonPosters")
                          : manualForm.posterType === "titlecard"
                          ? t("runModes.manual.tmdbTypeEpisodeImages")
                          : manualForm.posterType === "standard"
                          ? manualForm.mediaTypeSelection === "tv"
                            ? t("runModes.manual.tmdbTypeTvPosters")
                            : t("runModes.manual.tmdbTypeMoviePosters")
                          : t("runModes.manual.tmdbTypePosters"),
                    })}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSearchTips((v) => !v)}
                  className="text-[11px] text-theme-muted hover:text-theme-primary inline-flex items-center gap-1 shrink-0 transition-colors"
                >
                  <HelpCircle className="w-3 h-3" />
                  <span>{t("runModes.tmdb.searchTips.title")}</span>
                </button>
              </div>

              <p className="text-[11px] text-theme-muted">
                {manualForm.posterType === "season"
                  ? t("runModes.manual.tmdbHintSeason")
                  : manualForm.posterType === "titlecard"
                  ? t("runModes.manual.tmdbHintTitleCard")
                  : t("runModes.manual.tmdbHintStandard")}
              </p>

              {showSearchTips && (
                <div className="text-[11px] bg-blue-500/10 border border-blue-500/25 rounded-md p-2.5 text-blue-200/90 space-y-1">
                  <ul className="space-y-0.5">
                    <li>
                      <strong>{t("runModes.tmdb.searchTips.byTitle")}</strong>{" "}
                      {t("runModes.tmdb.searchTips.byTitleExample")}
                    </li>
                    <li>
                      <strong>{t("runModes.tmdb.searchTips.byTmdbId")}</strong>{" "}
                      {t("runModes.tmdb.searchTips.byTmdbIdExample")}
                    </li>
                    <li>
                      <strong>{t("runModes.tmdb.searchTips.byTvdbId")}</strong>{" "}
                      {t("runModes.tmdb.searchTips.byTvdbIdExample")}
                    </li>
                    <li>
                      <strong>{t("runModes.tmdb.searchTips.byImdbId")}</strong>{" "}
                      {t("runModes.tmdb.searchTips.byImdbIdExample")}
                    </li>
                  </ul>
                  <p className="text-blue-300/80 italic">
                    {t("runModes.tmdb.searchTips.noPrefixNote")}
                  </p>
                </div>
              )}

              {/* Search Input + Year + Search Button */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <input
                    type="text"
                    value={tmdbSearch.query}
                    onChange={(e) =>
                      setTmdbSearch({ ...tmdbSearch, query: e.target.value })
                    }
                    onKeyPress={(e) => {
                      if (e.key === "Enter") searchTMDBPosters();
                    }}
                    placeholder={
                      tmdbSearch.searchByID
                        ? t("runModes.manual.tmdbIdPlaceholder")
                        : t("runModes.manual.tmdbSearchPlaceholder")
                    }
                    disabled={loading || status.running || tmdbSearch.searching}
                    className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                  />
                  {tmdbSearch.query &&
                    !loading &&
                    !status.running &&
                    !tmdbSearch.searching && (
                      <button
                        type="button"
                        onClick={() => setTmdbSearch({ ...tmdbSearch, query: "" })}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>

                <input
                  type="number"
                  value={tmdbSearch.year}
                  onChange={(e) =>
                    setTmdbSearch({ ...tmdbSearch, year: e.target.value })
                  }
                  onKeyPress={(e) => {
                    if (e.key === "Enter") searchTMDBPosters();
                  }}
                  placeholder="2024"
                  aria-label={t("runModes.manual.yearLabel")}
                  min="1900"
                  max="2100"
                  disabled={
                    loading ||
                    status.running ||
                    tmdbSearch.searching ||
                    tmdbSearch.searchByID
                  }
                  className="w-20 px-2.5 py-1.5 bg-theme-card border border-theme rounded-lg text-xs font-mono text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary disabled:opacity-50"
                />

                <button
                  type="button"
                  onClick={searchTMDBPosters}
                  disabled={loading || status.running || tmdbSearch.searching}
                  className="px-3 py-1.5 bg-theme-primary hover:opacity-90 disabled:bg-gray-600 text-white rounded-lg text-xs font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {tmdbSearch.searching ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{t("runModes.manual.tmdbSearching")}</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-3.5 h-3.5" />
                      <span>{t("runModes.manual.tmdbSearchButton")}</span>
                    </>
                  )}
                </button>
              </div>

              {(manualForm.posterType === "season" ||
                manualForm.posterType === "titlecard") && (
                <div className="space-y-1.5 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-theme-muted mb-1">
                        {t("runModes.manual.seasonName")}{" "}
                        <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={tmdbSearch.seasonNumber}
                        onChange={(e) =>
                          setTmdbSearch({
                            ...tmdbSearch,
                            seasonNumber: e.target.value,
                          })
                        }
                        placeholder="1"
                        disabled={loading || status.running || tmdbSearch.searching}
                        className="w-full px-2.5 py-1.5 bg-theme-card border border-theme rounded-lg text-xs font-mono text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary disabled:opacity-50"
                      />
                    </div>
                    {manualForm.posterType === "titlecard" && (
                      <div>
                        <label className="block text-[11px] font-medium text-theme-muted mb-1">
                          {t("runModes.manual.episodeNumber")}{" "}
                          <span className="text-red-400">*</span>
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={tmdbSearch.episodeNumber}
                          onChange={(e) =>
                            setTmdbSearch({
                              ...tmdbSearch,
                              episodeNumber: e.target.value,
                            })
                          }
                          placeholder="1"
                          disabled={loading || status.running || tmdbSearch.searching}
                          className="w-full px-2.5 py-1.5 bg-theme-card border border-theme rounded-lg text-xs font-mono text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary disabled:opacity-50"
                        />
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-theme-muted">
                    {manualForm.posterType === "season"
                      ? t("runModes.tmdb.seasonNumberHint")
                      : t("runModes.tmdb.episodeNumberHint")}
                  </p>
                </div>
              )}
            </div>

            {/* Picture Source & Styling Panel */}
            <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2.5 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-theme-text">
                  {t("runModes.manual.pictureSource")}{" "}
                  <span className="text-red-400">*</span>
                </label>
                <span className="text-[10px] text-blue-300 bg-blue-500/10 border border-blue-500/25 px-2 py-0.5 rounded">
                  {t("runModes.manual.recommendedSizes")}:{" "}
                  {manualForm.posterType === "background" ||
                  manualForm.posterType === "titlecard"
                    ? t("runModes.manual.landscapeSizeHint")
                    : t("runModes.manual.portraitSizeHint")}
                </span>
              </div>

              {/* Combined Upload + URL Row */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <label
                  htmlFor="file-upload"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    uploadedFile
                      ? "bg-green-600 border-green-500 text-white"
                      : "bg-theme-card border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover"
                  } ${loading || status.running ? "opacity-50 pointer-events-none" : ""}`}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>
                    {uploadedFile
                      ? t("runModes.manual.fileSelected")
                      : t("runModes.manual.uploadImage")}
                  </span>
                </label>
                <input
                  id="file-upload"
                  type="file"
                  accept="image/*"
                  onChange={handleFileUpload}
                  disabled={loading || status.running}
                  className="hidden"
                />

                {uploadedFile && (
                  <button
                    type="button"
                    onClick={clearUploadedFile}
                    disabled={loading || status.running}
                    className="p-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors disabled:opacity-50 shrink-0"
                    title={t("common.delete")}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                <div className="relative flex-1 min-w-[180px]">
                  <input
                    type="text"
                    value={manualForm.picturePath}
                    onChange={(e) => {
                      setManualForm({ ...manualForm, picturePath: e.target.value });
                      if (e.target.value.trim()) {
                        clearUploadedFile();
                      }
                    }}
                    placeholder={t("runModes.manual.urlPlaceholder")}
                    disabled={loading || status.running || uploadedFile}
                    className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                  />
                  {manualForm.picturePath &&
                    !loading &&
                    !status.running &&
                    !uploadedFile && (
                      <button
                        type="button"
                        onClick={() =>
                          setManualForm({ ...manualForm, picturePath: "" })
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>
              </div>

              {uploadPreview && (
                <div className="bg-theme-card border border-theme rounded-lg p-2 flex items-center gap-2.5">
                  <img
                    src={uploadPreview}
                    alt={t("common.preview")}
                    className="w-10 h-14 object-cover rounded border border-theme-primary shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-theme-text truncate">
                      {uploadedFile.name}
                    </p>
                    <p className="text-[11px] font-mono text-theme-muted">
                      {(uploadedFile.size / 1024 / 1024).toFixed(2)} MB
                    </p>
                  </div>
                </div>
              )}

              {/* Compact Styling Row: Blueprint + Asset Text/Textless */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-theme-muted mb-1">
                    {t("runModes.manual.blueprintSelection")}
                  </label>
                  <select
                    value={manualForm.blueprintId}
                    onChange={(e) =>
                      setManualForm({ ...manualForm, blueprintId: e.target.value })
                    }
                    disabled={loading || status.running}
                    className="w-full px-2.5 py-1.5 bg-theme-card border border-theme rounded-lg text-xs text-theme-text focus:outline-none focus:border-theme-primary"
                  >
                    <option value="none">{t("assetReplacer.defaultGlobalConfig")}</option>
                    {[...BLUEPRINTS, ...customBlueprints].map((bp) => (
                      <option key={bp.id} value={bp.id}>
                        {bp.id.startsWith("custom_")
                          ? bp.titleKey || bp.customTitle
                          : t(bp.titleKey)}
                      </option>
                    ))}
                  </select>
                </div>

                {(uploadedFile || manualForm.picturePath) && (
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wider text-theme-muted mb-1">
                      {t("runModes.manual.assetType")}
                    </label>
                    <select
                      value={manualForm.posterWithText ? "text" : "textless"}
                      onChange={(e) =>
                        setManualForm({
                          ...manualForm,
                          posterWithText: e.target.value === "text",
                        })
                      }
                      disabled={loading || status.running}
                      className="w-full px-2.5 py-1.5 bg-theme-card border border-theme rounded-lg text-xs text-theme-text focus:outline-none focus:border-theme-primary"
                    >
                      <option value="textless">{t("runModes.manual.textlessAsset")}</option>
                      <option value="text">{t("runModes.manual.assetHasText")}</option>
                    </select>
                  </div>
                )}
              </div>

              <p className="text-[11px] text-theme-muted">
                {t("runModes.manual.uploadHint")} · {t("runModes.manual.blueprintOverrideHint")}
              </p>
            </div>
          </div>

          {/* RIGHT COLUMN: Destination, Metadata & Execution */}
          <div className="space-y-3 flex flex-col">
            <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2.5 flex-1">
              {/* Library Name */}
              <div>
                <label className="block text-xs font-medium text-theme-text mb-1">
                  {t("runModes.manual.libraryName")}{" "}
                  <span className="text-red-400">*</span>
                </label>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <input
                      type="text"
                      value={manualForm.libraryName}
                      onChange={(e) =>
                        setManualForm({ ...manualForm, libraryName: e.target.value })
                      }
                      placeholder={hints.libraryName.placeholder}
                      disabled={loading || status.running}
                      className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                    />
                    {manualForm.libraryName && !loading && !status.running && (
                      <button
                        type="button"
                        onClick={() =>
                          setManualForm({ ...manualForm, libraryName: "" })
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={loadLibraryItems}
                    disabled={loading || status.running}
                    className="px-3 py-1.5 bg-theme-primary hover:opacity-90 text-white rounded-lg text-xs font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    title={t("runModes.manual.selectLibraryTitle")}
                  >
                    <FolderHeart className="w-3.5 h-3.5" />
                    <span>{t("runModes.manual.selectLibraryButton")}</span>
                  </button>
                </div>
                <p className="text-[11px] text-theme-muted mt-0.5">
                  {hints.libraryName.description}
                </p>
              </div>

              {/* Folder Name */}
              <div>
                <label className="block text-xs font-medium text-theme-text mb-1">
                  {hints.folderName.label} <span className="text-red-400">*</span>
                </label>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <input
                      type="text"
                      value={manualForm.folderName}
                      onChange={(e) =>
                        setManualForm({ ...manualForm, folderName: e.target.value })
                      }
                      placeholder={hints.folderName.placeholder}
                      disabled={loading || status.running}
                      className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                    />
                    {manualForm.folderName && !loading && !status.running && (
                      <button
                        type="button"
                        onClick={() =>
                          setManualForm({ ...manualForm, folderName: "" })
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {manualForm.posterType !== "collection" && (
                    <button
                      type="button"
                      onClick={loadFolderItems}
                      disabled={
                        loading || status.running || !manualForm.libraryName.trim()
                      }
                      className="px-3 py-1.5 bg-theme-primary hover:opacity-90 text-white rounded-lg text-xs font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      title={
                        !manualForm.libraryName.trim()
                          ? t("runModes.manual.selectLibraryFirstTooltip")
                          : t("runModes.manual.selectFolderTitle")
                      }
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{t("runModes.manual.selectFolderButton")}</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-theme-muted mt-0.5">
                  {hints.folderName.description}
                </p>
              </div>

              {/* Title Text - Hidden for title cards */}
              {manualForm.posterType !== "titlecard" && (
                <div>
                  <label className="block text-xs font-medium text-theme-text mb-1">
                    {t("runModes.manual.titleText")}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1 min-w-0">
                      <input
                        type="text"
                        value={manualForm.titletext}
                        onChange={(e) =>
                          setManualForm({ ...manualForm, titletext: e.target.value })
                        }
                        placeholder={t("runModes.manual.titlePlaceholder")}
                        disabled={loading || status.running}
                        className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                      />
                      {manualForm.titletext && !loading && !status.running && (
                        <button
                          type="button"
                          onClick={() =>
                            setManualForm({ ...manualForm, titletext: "" })
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {(manualForm.posterType === "standard" ||
                      manualForm.posterType === "background" ||
                      manualForm.posterType === "season") && (
                      <button
                        type="button"
                        onClick={handleFetchLogos}
                        disabled={loading || status.running || tmdbSearch.searching}
                        className="px-2.5 py-1.5 bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary rounded-lg text-xs font-medium text-theme-text transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        title={t("runModes.manual.browseLogosTooltip")}
                      >
                        {tmdbSearch.searching && tmdbSearch.isLogoSearch ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden sm:inline">
                          {t("runModes.manual.browseLogos")}
                        </span>
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-theme-muted mt-0.5">
                    {t("runModes.manual.titleHint")}
                  </p>
                </div>
              )}

              {/* Season Poster Name */}
              {manualForm.posterType === "season" && (
                <div>
                  <label className="block text-xs font-medium text-theme-text mb-1">
                    {t("runModes.manual.seasonPosterName")}{" "}
                    <span className="text-red-400">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={manualForm.seasonPosterName}
                      onChange={(e) =>
                        setManualForm({
                          ...manualForm,
                          seasonPosterName: e.target.value,
                        })
                      }
                      placeholder={t("runModes.manual.seasonPlaceholder")}
                      disabled={loading || status.running}
                      className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                    />
                    {manualForm.seasonPosterName && !loading && !status.running && (
                      <button
                        type="button"
                        onClick={() =>
                          setManualForm({ ...manualForm, seasonPosterName: "" })
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-theme-muted mt-0.5">
                    {t("runModes.manual.seasonHint")}
                  </p>
                </div>
              )}

              {/* Episode Title Card Fields */}
              {manualForm.posterType === "titlecard" && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium text-theme-text mb-1">
                        {t("runModes.manual.seasonName")}{" "}
                        <span className="text-red-400">*</span>
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={manualForm.seasonPosterName}
                          onChange={(e) =>
                            setManualForm({
                              ...manualForm,
                              seasonPosterName: e.target.value,
                            })
                          }
                          placeholder={t("runModes.manual.seasonNamePlaceholder")}
                          disabled={loading || status.running}
                          className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                        />
                        {manualForm.seasonPosterName && !loading && !status.running && (
                          <button
                            type="button"
                            onClick={() =>
                              setManualForm({ ...manualForm, seasonPosterName: "" })
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-theme-muted mt-0.5">
                        {t("runModes.manual.seasonNameHint")}
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-theme-text mb-1">
                        {t("runModes.manual.episodeNumber")}{" "}
                        <span className="text-red-400">*</span>
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={manualForm.episodeNumber}
                          onChange={(e) =>
                            setManualForm({
                              ...manualForm,
                              episodeNumber: e.target.value,
                            })
                          }
                          placeholder={t("runModes.manual.episodeNumberPlaceholder")}
                          disabled={loading || status.running}
                          className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                        />
                        {manualForm.episodeNumber && !loading && !status.running && (
                          <button
                            type="button"
                            onClick={() =>
                              setManualForm({ ...manualForm, episodeNumber: "" })
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-theme-muted mt-0.5">
                        {t("runModes.manual.episodeNumberHint")}
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-theme-text mb-1">
                      {t("runModes.manual.episodeTitle")}{" "}
                      <span className="text-red-400">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={manualForm.epTitleName}
                        onChange={(e) =>
                          setManualForm({
                            ...manualForm,
                            epTitleName: e.target.value,
                          })
                        }
                        placeholder={t("runModes.manual.episodeTitlePlaceholder")}
                        disabled={loading || status.running}
                        className="w-full px-3 py-1.5 pr-8 bg-theme-card border border-theme rounded-lg text-xs text-theme-text placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-theme-primary focus:border-theme-primary disabled:opacity-50"
                      />
                      {manualForm.epTitleName && !loading && !status.running && (
                        <button
                          type="button"
                          onClick={() =>
                            setManualForm({ ...manualForm, epTitleName: "" })
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5 rounded"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-theme-muted mt-0.5">
                      {t("runModes.manual.episodeTitleHint")}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Queue & Execute Bar */}
            <div className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-theme-text">
                    {t("assetReplacer.addToQueue")}
                  </div>
                  <p className="text-[11px] text-theme-muted leading-snug">
                    {addToQueue
                      ? t("assetReplacer.queueDescriptionOn")
                      : t("assetReplacer.queueDescriptionOff")}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label={t("assetReplacer.addToQueue")}
                  aria-checked={addToQueue}
                  onClick={() => setAddToQueue(!addToQueue)}
                  disabled={
                    autoQueueChanges || !queueSettingsLoaded || savingQueueSettings || loading
                  }
                  title={
                    autoQueueChanges
                      ? t("runModes.manual.autoQueueControlled")
                      : t("runModes.manual.queueManualSubmission")
                  }
                  className={`shrink-0 relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-1 focus:ring-theme-primary ${
                    addToQueue ? "bg-theme-primary" : "bg-gray-600"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      addToQueue ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              {addToQueue && (
                <label className="flex items-center gap-2 text-xs text-theme-text">
                  <input
                    type="checkbox"
                    checked={autoQueueChanges}
                    disabled={!queueSettingsLoaded || savingQueueSettings || loading}
                    onChange={(event) => handleToggleAutoQueue(event.target.checked)}
                    title={t("runModes.manual.rememberQueue")}
                    className="w-3.5 h-3.5 shrink-0 rounded border-theme text-theme-primary"
                  />
                  <span>{t("runModes.manual.autoQueueChanges")}</span>
                </label>
              )}

              <button
                type="button"
                onClick={runManualMode}
                disabled={
                  loading || status.running || !queueSettingsLoaded || savingQueueSettings
                }
                className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-theme-primary hover:opacity-90 disabled:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-all"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t("runModes.manual.processing")}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    <span>
                      {addToQueue
                        ? t("runModes.manual.queueButton")
                        : t("runModes.manual.runButton")}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </WorkspaceCard>

      {/* Folder Selector Modal */}
      {showFolderSelector && (
        <div className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="app-dialog-panel bg-theme-card border border-theme-primary rounded-xl max-w-4xl w-full max-h-[80vh] shadow-2xl animate-in fade-in duration-200 flex flex-col">
            {/* Header */}
            <div className="bg-theme-primary px-6 py-4 rounded-t-xl flex items-center justify-between flex-shrink-0">
              <div className="flex items-center">
                <FolderOpen className="w-6 h-6 mr-3 text-white" />
                <h3 className="text-xl font-bold text-white">
                  {t('runModes.folderSelector.title', { libraryName: manualForm.libraryName })}
                  {folderItems.length > 0 && ` (${t('runModes.folderSelector.folderCount', { count: folderItems.length })})`}
                </h3>
              </div>
              <button
                onClick={() => {
                  setShowFolderSelector(false);
                  setFolderSearchQuery("");
                }}
                className="text-white/80 hover:text-white transition-colors p-1 hover:bg-white/10 rounded"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* Search Bar */}
            <div className="px-6 py-4 border-b border-theme">
              <div className="relative">
                <input
                  type="text"
                  value={folderSearchQuery}
                  onChange={(e) => setFolderSearchQuery(e.target.value)}
                  placeholder={t('runModes.folderSelector.searchPlaceholder')}
                  className="w-full px-4 py-2 pr-10 bg-theme-bg border border-theme rounded-lg text-theme-text placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-theme-primary"
                />
                {folderSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setFolderSearchQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-1 hover:bg-theme-hover rounded-full transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6">
              {loadingFolders ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <Loader2 className="w-12 h-12 text-theme-primary animate-spin mb-4" />
                  <p className="text-theme-muted">{t('runModes.folderSelector.loading')}</p>
                </div>
              ) : folderItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <FolderOpen className="w-16 h-16 text-theme-muted mb-4" />
                  <p className="text-theme-muted text-center">
                    {t('runModes.folderSelector.noFolders', { libraryName: manualForm.libraryName })}
                  </p>
                  <p className="text-theme-muted text-sm mt-2">
                    {t('runModes.folderSelector.noFoldersSubtext')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2">
                  {folderItems
                    .filter((item) =>
                      folderSearchQuery
                        ? item.folderName
                          .toLowerCase()
                          .includes(folderSearchQuery.toLowerCase()) ||
                        item.title
                          .toLowerCase()
                          .includes(folderSearchQuery.toLowerCase())
                        : true
                    )
                    .map((item, index) => (
                      <button
                        key={index}
                        onClick={() =>
                          handleFolderSelect(item.folderName, item.title)
                        }
                        className="w-full text-left px-4 py-3 bg-theme-bg hover:bg-theme-hover border border-theme hover:border-theme-primary rounded-lg transition-all duration-200 group"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex-1 min-w-0">
                            <p className="text-theme-text font-medium truncate">
                              {item.title}
                              {item.year && (
                                <span className="text-theme-muted ml-2">
                                  ({item.year})
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-theme-muted mt-1 truncate">
                              {t('runModes.folderSelector.folderPrefix')}: {item.folderName}
                            </p>
                          </div>
                          <div className="ml-4 opacity-0 group-hover:opacity-100 transition-opacity">
                            <CheckCircle className="w-5 h-5 text-green-400" />
                          </div>
                        </div>
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-theme flex justify-end">
              <button
                onClick={() => {
                  setShowFolderSelector(false);
                  setFolderSearchQuery("");
                }}
                className="px-4 py-2 bg-theme-bg hover:bg-theme-bg/80 text-theme-text rounded-lg transition-all duration-200"
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Library Selector Modal */}
      {showLibrarySelector && (
        <div className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="app-dialog-panel bg-theme-card border border-theme-primary rounded-xl max-w-3xl w-full max-h-[70vh] shadow-2xl animate-in fade-in duration-200 flex flex-col">
            {/* Header */}
            <div className="bg-theme-primary px-6 py-4 rounded-t-xl flex items-center justify-between flex-shrink-0">
              <div className="flex items-center">
                <FolderHeart className="w-6 h-6 mr-3 text-white" />
                <h3 className="text-xl font-bold text-white">
                  {t('runModes.librarySelector.title')}
                  {libraryItems.length > 0 &&
                    ` (${t('runModes.librarySelector.libraryCount', { count: libraryItems.length })})`}
                </h3>
              </div>
              <button
                onClick={() => {
                  setShowLibrarySelector(false);
                  setLibrarySearchQuery("");
                }}
                className="text-white/80 hover:text-white transition-colors p-1 hover:bg-white/10 rounded"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* Search Bar */}
            <div className="px-6 py-4 border-b border-theme">
              <div className="relative">
                <input
                  type="text"
                  value={librarySearchQuery}
                  onChange={(e) => setLibrarySearchQuery(e.target.value)}
                  placeholder={t('runModes.librarySelector.searchPlaceholder')}
                  className="w-full px-4 py-2 pr-10 bg-theme-bg border border-theme rounded-lg text-theme-text placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-theme-primary"
                />
                {librarySearchQuery && (
                  <button
                    type="button"
                    onClick={() => setLibrarySearchQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-1 hover:bg-theme-hover rounded-full transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6">
              {loadingLibraries ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <Loader2 className="w-12 h-12 text-theme-primary animate-spin mb-4" />
                  <p className="text-theme-muted">{t('runModes.librarySelector.loading')}</p>
                </div>
              ) : libraryItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <FolderHeart className="w-16 h-16 text-theme-muted mb-4" />
                  <p className="text-theme-muted text-center">
                    {t('runModes.librarySelector.noLibraries')}
                  </p>
                  <p className="text-theme-muted text-sm mt-2">
                    {t('runModes.librarySelector.noLibrariesSubtext')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2">
                  {libraryItems
                    .filter((lib) =>
                      librarySearchQuery
                        ? lib.name
                          .toLowerCase()
                          .includes(librarySearchQuery.toLowerCase())
                        : true
                    )
                    .map((lib, index) => (
                      <button
                        key={index}
                        onClick={() => handleLibrarySelect(lib.name)}
                        className="w-full text-left px-4 py-3 bg-theme-bg hover:bg-theme-hover border border-theme hover:border-theme-primary rounded-lg transition-all duration-200 group"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex-1 min-w-0">
                            <p className="text-theme-text font-medium truncate">
                              {lib.name}
                            </p>
                            <p className="text-xs text-theme-muted mt-1">
                              {t('runModes.librarySelector.itemCount', { count: lib.itemCount })}
                            </p>
                          </div>
                          <div className="ml-4 opacity-0 group-hover:opacity-100 transition-opacity">
                            <CheckCircle className="w-5 h-5 text-green-400" />
                          </div>
                        </div>
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-theme flex justify-end">
              <button
                onClick={() => {
                  setShowLibrarySelector(false);
                  setLibrarySearchQuery("");
                }}
                className="px-4 py-2 bg-theme-bg hover:bg-theme-bg/80 text-theme-text rounded-lg transition-all duration-200"
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

    </WorkspaceShell>
  );
}

export default RunModes;