import React, { useState, useEffect, useMemo } from "react";
import {
  Search,
  RefreshCw,
  FileCode2,
  Check,
  Download,
  Loader2,
  Layers,
  User,
  TrendingUp,
  AlertCircle,
  CheckSquare,
  Square,
  FolderOpen,
  Save,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useToast } from "../context/ToastContext";

const API_URL = "/api";

const TYPE_LABELS = {
  poster: "Poster",
  backdrop: "Backdrop",
  square_art: "Square Art",
  season: "Season",
  titlecard: "Titlecard",
};

const TYPE_BADGE_CLASSES = {
  poster: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  backdrop: "bg-purple-500/20 text-purple-300 border-purple-500/30",
  square_art: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  season: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  titlecard: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
};

function MediuxThumb({ url, label, type }) {
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  const proxyUrl = url
    ? `${API_URL}/mediux/image?url=${encodeURIComponent(url)}`
    : "";

  const aspectClass =
    type === "backdrop" || type === "titlecard"
      ? "aspect-[16/9]"
      : type === "square_art"
        ? "aspect-square"
        : "aspect-[2/3]";

  return (
    <div className={`relative w-full ${aspectClass} bg-theme rounded-md overflow-hidden border border-theme`}>
      {!loaded && !errored && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-theme-muted" />
        </div>
      )}
      {errored || !proxyUrl ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-2 text-center text-xs text-theme-muted">
          <AlertCircle className="w-5 h-5 mb-1 opacity-60" />
          <span className="truncate w-full">{label}</span>
        </div>
      ) : (
        <img
          src={proxyUrl}
          alt={label}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setErrored(true)}
          className={`w-full h-full object-cover transition-opacity duration-200 ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
    </div>
  );
}

export default function MediuxSetBrowser({
  metadata,
  onSuccess,
  initialMode = "browse",
  initialYamlText = "",
  initialSavedSetId = null,
  initialTitle = "",
  onSavedSetChange = null,
}) {
  const { t } = useTranslation();
  const { showSuccess, showError, showInfo } = useToast();

  const [mode, setMode] = useState(initialMode); // "browse" | "yaml"
  const [tmdbId, setTmdbId] = useState(metadata?.tmdb_id ? String(metadata.tmdb_id) : "");
  const [mediaType, setMediaType] = useState(
    metadata?.media_type === "tv" ? "tv" : "movie"
  );
  const [loadingSets, setLoadingSets] = useState(false);
  const [apiEnabled, setApiEnabled] = useState(true);
  const [isCached, setIsCached] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [sets, setSets] = useState([]);
  const [selectedSetId, setSelectedSetId] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [typeFilter, setTypeFilter] = useState("all");

  // YAML importer & persistence state
  const [yamlText, setYamlText] = useState(initialYamlText || "");
  const [parsingYaml, setParsingYaml] = useState(false);
  const [savingYaml, setSavingYaml] = useState(false);
  const [savedSetId, setSavedSetId] = useState(initialSavedSetId);
  const [customTitle, setCustomTitle] = useState(initialTitle || "");
  const [yamlWarnings, setYamlWarnings] = useState([]);

  // Apply state
  const [directToAssets, setDirectToAssets] = useState(false); // default: manualassets
  const [dynamicOverlaysEnabled, setDynamicOverlaysEnabled] = useState(false);
  const [applying, setApplying] = useState(false);
  const [libraryNameInput, setLibraryNameInput] = useState(
    metadata?.library_name || ""
  );
  const [folderNameInput, setFolderNameInput] = useState(
    metadata?.folder_name || ""
  );

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/dynamic-overlays/settings`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.settings) {
          setDynamicOverlaysEnabled(Boolean(data.settings.enabled));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (metadata?.tmdb_id !== undefined) setTmdbId(metadata.tmdb_id ? String(metadata.tmdb_id) : "");
    if (metadata?.media_type) setMediaType(metadata.media_type === "tv" ? "tv" : "movie");
    if (metadata?.library_name !== undefined) setLibraryNameInput(metadata.library_name || "");
    if (metadata?.folder_name !== undefined) setFolderNameInput(metadata.folder_name || "");
  }, [metadata]);

  useEffect(() => {
    setMode(initialMode || "browse");
  }, [initialMode]);

  useEffect(() => {
    if (initialYamlText !== undefined && initialYamlText !== "") {
      setYamlText(initialYamlText);
    }
  }, [initialYamlText]);

  useEffect(() => {
    setSavedSetId(initialSavedSetId ?? null);
  }, [initialSavedSetId]);

  useEffect(() => {
    setCustomTitle(initialTitle || "");
  }, [initialTitle]);

  const activeSet = useMemo(
    () => sets.find((s) => s.id === selectedSetId) || sets[0] || null,
    [sets, selectedSetId]
  );

  const selectSetAndAllItems = (setObj) => {
    if (!setObj) {
      setSelectedSetId(null);
      setSelectedKeys(new Set());
      return;
    }
    setSelectedSetId(setObj.id);
    setSelectedKeys(new Set((setObj.items || []).map((item) => item.key)));
    setTypeFilter("all");
  };

  const fetchMediuxSets = async (forceRefresh = false) => {
    const cleanId = tmdbId.trim();
    if (!cleanId) {
      showError(t("mediux.missingTmdbId", "Please enter a TMDB ID to browse MediUX sets."));
      return;
    }

    setLoadingSets(true);
    setStatusMessage("");
    try {
      const response = await fetch(`${API_URL}/mediux/sets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tmdb_id: cleanId,
          media_type: mediaType,
          force_refresh: forceRefresh,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
      }

      setApiEnabled(data.enabled !== false);
      setIsCached(Boolean(data.cached));
      const fetchedSets = data.sets || [];
      setSets(fetchedSets);
      if (data.enabled === false) {
        setStatusMessage(
          data.message ||
            t(
              "mediux.noApiKey",
              "No MediUX API key configured. Add MediuxAPIKey in Config -> Provider Settings or use the YAML Importer."
            )
        );
        selectSetAndAllItems(null);
      } else if (fetchedSets.length === 0) {
        setStatusMessage(
          t("mediux.noSetsFound", "No MediUX sets found for this TMDB ID.")
        );
        selectSetAndAllItems(null);
      } else {
        selectSetAndAllItems(fetchedSets[0]);
      }
    } catch (error) {
      showError(error.message || "Failed to fetch MediUX sets");
    } finally {
      setLoadingSets(false);
    }
  };

  const handleParseYaml = async () => {
    if (!yamlText.trim()) {
      showError(t("mediux.emptyYaml", "Paste a MediUX / Kometa YAML snippet first."));
      return;
    }

    setParsingYaml(true);
    setYamlWarnings([]);
    setStatusMessage("");
    try {
      const response = await fetch(`${API_URL}/mediux/parse-yaml`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yaml_text: yamlText }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
      }

      const parsedSets = data.sets || [];
      setSets(parsedSets);
      setYamlWarnings(data.warnings || []);
      setIsCached(false);
      if (parsedSets.length > 0) {
        selectSetAndAllItems(parsedSets[0]);
        showSuccess(
          t("mediux.yamlParsed", {
            count: parsedSets[0].items?.length || 0,
            defaultValue: `Parsed ${parsedSets[0].items?.length || 0} asset links from YAML`,
          })
        );
      } else {
        selectSetAndAllItems(null);
      }
    } catch (error) {
      showError(error.message || "Failed to parse MediUX YAML");
    } finally {
      setParsingYaml(false);
    }
  };

  const visibleItems = useMemo(() => {
    const items = activeSet?.items || [];
    if (typeFilter === "all") return items;
    return items.filter((item) => item.type === typeFilter);
  }, [activeSet, typeFilter]);

  const toggleItem = (key) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectVisible = (selectAll) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const item of visibleItems) {
        if (selectAll) next.add(item.key);
        else next.delete(item.key);
      }
      return next;
    });
  };

  const selectedItems = useMemo(() => {
    if (!activeSet) return [];
    return (activeSet.items || []).filter((item) => selectedKeys.has(item.key));
  }, [activeSet, selectedKeys]);

  const handleApplySet = async () => {
    if (selectedItems.length === 0) {
      showError(t("mediux.noItemsSelected", "Select at least one artwork item to apply."));
      return;
    }
    if (!folderNameInput.trim()) {
      showError(t("mediux.missingFolderName", "Target folder name is required."));
      return;
    }

    setApplying(true);
    try {
      const response = await fetch(`${API_URL}/mediux/apply-set`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: directToAssets ? "assets" : "manual",
          push_to_mediaserver: directToAssets && !dynamicOverlaysEnabled,
          library_name: libraryNameInput.trim() || null,
          folder_name: folderNameInput.trim(),
          tmdb_id: tmdbId.trim() || activeSet?.tmdb_id || null,
          media_type: mediaType,
          set_id: activeSet?.id ? String(activeSet.id) : null,
          set_title: customTitle.trim() || activeSet?.title || null,
          creator: activeSet?.creator || null,
          source: activeSet?.source || (mode === "yaml" ? "mediux_yaml" : "mediux_api"),
          yaml_text: mode === "yaml" && yamlText.trim() ? yamlText : null,
          saved_set_id: savedSetId || null,
          items: selectedItems.map((item) => ({
            type: item.type,
            url: item.url,
            season_number: item.season_number,
            episode_number: item.episode_number,
            suggested_filename: item.suggested_filename,
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
      }

      if (data.saved_set_id) {
        setSavedSetId(data.saved_set_id);
      }

      const targetLabel = directToAssets ? "assets" : "manualassets";
      const pushedNote =
        data.pushed_count > 0 ? ` • Pushed ${data.pushed_count} item(s) to Media Server` : "";
      const exifNote = data.exif_tagged ? " (Posterizarr EXIF added)" : "";
      showSuccess(
        t("mediux.applySuccess", {
          count: data.saved_count,
          target: targetLabel,
          defaultValue: `Saved ${data.saved_count} file(s) to ${targetLabel}${exifNote}${pushedNote}`,
        })
      );
      if (data.push_errors?.length) {
        showInfo(data.push_errors.join(" "));
      }
      if (data.errors?.length) {
        showInfo(`${data.errors.length} item(s) could not be downloaded.`);
      }
      if (onSavedSetChange) onSavedSetChange(data);
      if (onSuccess) onSuccess();
    } catch (error) {
      showError(error.message || "Failed to apply MediUX set");
    } finally {
      setApplying(false);
    }
  };

  const handleSaveYaml = async () => {
    if (!yamlText.trim()) {
      showError(t("mediux.emptyYaml", "Paste a MediUX / Kometa YAML snippet first."));
      return;
    }

    setSavingYaml(true);
    try {
      const isUpdate = Boolean(savedSetId);
      const endpoint = isUpdate
        ? `${API_URL}/mediux/saved-sets/${savedSetId}`
        : `${API_URL}/mediux/saved-sets`;
      const payload = {
        title:
          customTitle.trim() ||
          folderNameInput.trim() ||
          activeSet?.title ||
          (tmdbId.trim() ? `YAML Set (TMDB ${tmdbId.trim()})` : "Saved MediUX YAML"),
        source: "mediux_yaml",
        creator: activeSet?.creator || undefined,
        tmdb_id: tmdbId.trim() || activeSet?.tmdb_id || "",
        media_type: mediaType,
        library_name: libraryNameInput.trim(),
        folder_name: folderNameInput.trim(),
        target: directToAssets ? "assets" : "manual",
        yaml_text: yamlText,
      };
      const response = await fetch(endpoint, {
        method: isUpdate ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
      }
      if (data.set?.id) {
        setSavedSetId(data.set.id);
      }
      showSuccess(
        isUpdate
          ? t("mediux.yamlUpdated", "Updated saved MediUX YAML")
          : t("mediux.yamlSaved", "Saved MediUX YAML to library")
      );
      if (onSavedSetChange) onSavedSetChange(data.set);
    } catch (error) {
      showError(error.message || "Failed to save MediUX YAML");
    } finally {
      setSavingYaml(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-mode switcher: Set Browser vs YAML Importer */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-theme-hover border border-theme rounded-lg p-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode("browse")}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition-colors ${
              mode === "browse"
                ? "bg-theme-primary text-white"
                : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
            }`}
          >
            <Layers className="w-4 h-4" />
            {t("mediux.browseSetsTab", "Browse Sets (API)")}
          </button>
          <button
            type="button"
            onClick={() => setMode("yaml")}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition-colors ${
              mode === "yaml"
                ? "bg-theme-primary text-white"
                : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
            }`}
          >
            <FileCode2 className="w-4 h-4" />
            {t("mediux.yamlImporterTab", "YAML Importer (No API Key)")}
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-theme-muted">
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="truncate max-w-xs" title={`${libraryNameInput}/${folderNameInput}`}>
            {libraryNameInput ? `${libraryNameInput} / ` : ""}
            {folderNameInput || t("mediux.noFolderDetected", "No folder detected")}
          </span>
        </div>
      </div>

      {/* Mode 1: Browse Sets via MediUX GraphQL API */}
      {mode === "browse" && (
        <div className="bg-theme-hover border border-theme rounded-lg p-3 sm:p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-5">
              <label className="block text-xs text-theme-muted mb-1">
                {t("mediux.tmdbIdLabel", "TMDB ID")}
              </label>
              <input
                type="text"
                value={tmdbId}
                onChange={(e) => setTmdbId(e.target.value)}
                placeholder="e.g. 603"
                className="w-full px-3 py-1.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs text-theme-muted mb-1">
                {t("mediux.mediaTypeLabel", "Media Type")}
              </label>
              <select
                value={mediaType}
                onChange={(e) => setMediaType(e.target.value)}
                className="w-full px-3 py-1.5 bg-theme-bg border border-theme rounded-lg text-sm text-theme-text"
              >
                <option value="movie">{t("mediux.movie", "Movie")}</option>
                <option value="tv">{t("mediux.show", "TV Show")}</option>
              </select>
            </div>

            <div className="sm:col-span-4 flex gap-2">
              <button
                type="button"
                onClick={() => fetchMediuxSets(false)}
                disabled={loadingSets}
                className="flex-1 px-3 py-1.5 bg-theme-primary hover:bg-theme-primary-hover text-white rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {loadingSets ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                {t("mediux.loadSets", "Load Sets")}
              </button>
              <button
                type="button"
                onClick={() => fetchMediuxSets(true)}
                disabled={loadingSets}
                title={t("mediux.refreshCacheTooltip", "Bypass 24h cache and refresh from MediUX")}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme hover:bg-theme-hover text-theme-text rounded-lg text-sm flex items-center justify-center disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${loadingSets ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={libraryNameInput}
              onChange={(e) => setLibraryNameInput(e.target.value)}
              placeholder={t("mediux.libraryOptional", "Target Library (e.g. Movies)")}
              className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
            />
            <input
              type="text"
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              placeholder={t("mediux.folderRequired", "Target Folder Name (e.g. The Matrix (1999))")}
              className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
            />
          </div>

          {!apiEnabled && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <div className="space-y-1">
                <p className="font-medium">
                  {t("mediux.apiKeyRequiredTitle", "MediUX API key not configured")}
                </p>
                <p className="text-amber-200/80">
                  {t(
                    "mediux.apiKeyRequiredHint",
                    "Configure MediuxAPIKey under Config -> Provider Settings to browse sets directly, or switch to the YAML Importer tab to import Copy Links without an API key."
                  )}
                </p>
              </div>
            </div>
          )}

          {apiEnabled && statusMessage && (
            <p className="text-xs text-theme-muted">{statusMessage}</p>
          )}

          {isCached && sets.length > 0 && (
            <p className="text-[11px] text-theme-muted">
              {t("mediux.cachedNotice", "Showing 24h cached MediUX results. Click Refresh to fetch live updates.")}
            </p>
          )}
        </div>
      )}

      {/* Mode 2: YAML Importer */}
      {mode === "yaml" && (
        <div className="bg-theme-hover border border-theme rounded-lg p-3 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-medium text-theme-text">
              {t("mediux.pasteYamlLabel", "Paste Kometa / MediUX YAML (Copy Links)")}
            </label>
            <span className="text-[11px] text-theme-muted">
              {t("mediux.yamlNoKeyHint", "Works without a MediUX API key")}
            </span>
          </div>

          <textarea
            rows={6}
            value={yamlText}
            onChange={(e) => setYamlText(e.target.value)}
            placeholder={`603:\n  url_poster: https://api.mediux.pro/assets/...\n  url_background: https://api.mediux.pro/assets/...\n  url_square_art: https://api.mediux.pro/assets/...`}
            className="w-full px-3 py-2 bg-theme-bg border border-theme rounded-lg text-xs font-mono text-theme-text"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="grid grid-cols-2 gap-2 flex-1 min-w-[240px]">
              <input
                type="text"
                value={libraryNameInput}
                onChange={(e) => setLibraryNameInput(e.target.value)}
                placeholder={t("mediux.libraryOptional", "Library (e.g. Movies)")}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              />
              <input
                type="text"
                value={folderNameInput}
                onChange={(e) => setFolderNameInput(e.target.value)}
                placeholder={t("mediux.folderRequired", "Folder Name (e.g. The Matrix (1999))")}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleSaveYaml}
                disabled={savingYaml || parsingYaml}
                className="px-3.5 py-1.5 bg-theme-bg border border-theme hover:border-theme-primary text-theme-text rounded-lg text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                {savingYaml ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                {savedSetId
                  ? t("mediux.updateYaml", "Update Saved YAML")
                  : t("mediux.saveYaml", "Save YAML")}
              </button>

              <button
                type="button"
                onClick={handleParseYaml}
                disabled={parsingYaml || savingYaml}
                className="px-4 py-1.5 bg-theme-primary hover:bg-theme-primary-hover text-white rounded-lg text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                {parsingYaml ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileCode2 className="w-4 h-4" />
                )}
                {t("mediux.parseYaml", "Parse YAML")}
              </button>
            </div>
          </div>

          {yamlWarnings.length > 0 && (
            <div className="text-xs text-amber-300 space-y-0.5">
              {yamlWarnings.map((w, idx) => (
                <p key={idx}>{w}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sets Selector + Item Preview Grid */}
      {sets.length > 0 && activeSet && (
        <div className="space-y-4">
          {/* Set list cards when multiple sets exist */}
          {sets.length > 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {sets.map((s) => {
                const isSelected = s.id === activeSet.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => selectSetAndAllItems(s)}
                    className={`text-left p-3 rounded-lg border transition-colors ${
                      isSelected
                        ? "bg-theme-primary/15 border-theme-primary text-theme-text"
                        : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold truncate">{s.title}</span>
                      {s.popularity > 0 && (
                        <span className="shrink-0 text-[11px] px-1.5 py-0.5 rounded bg-theme-bg border border-theme flex items-center gap-1">
                          <TrendingUp className="w-3 h-3" />
                          {Math.round(s.popularity)}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-theme-muted">
                      <span className="flex items-center gap-1">
                        <User className="w-3 h-3" />
                        {s.creator}
                      </span>
                      <span>•</span>
                      <span>{s.items?.length || 0} items</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Active Set Toolbar & Apply Controls */}
          <div className="bg-theme-hover border border-theme rounded-lg p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-semibold text-theme-text">{activeSet.title}</h4>
                <p className="text-xs text-theme-muted">
                  by {activeSet.creator} • {selectedItems.length} / {activeSet.items?.length || 0}{" "}
                  {t("mediux.selected", "selected")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-start gap-2 cursor-pointer select-none px-3 py-1.5 rounded-lg border border-theme bg-theme-bg text-xs">
                  <input
                    type="checkbox"
                    checked={directToAssets}
                    onChange={(e) => setDirectToAssets(e.target.checked)}
                    className="mt-0.5 rounded border-theme text-theme-primary focus:ring-theme-primary"
                  />
                  <div>
                    <span className="font-medium text-theme-text block">
                      {dynamicOverlaysEnabled
                        ? t(
                            "mediux.directToAssetsDynamicLabel",
                            "Save directly to assets (for Dynamic Overlays)"
                          )
                        : t(
                            "mediux.directToAssetsPushLabel",
                            "Save directly to assets & push to Media Server"
                          )}
                    </span>
                    <span className="text-[11px] text-theme-muted block">
                      {!directToAssets
                        ? t(
                            "mediux.defaultManualHint",
                            "Default: saves raw artwork to manualassets for Posterizarr processing."
                          )
                        : dynamicOverlaysEnabled
                          ? t(
                              "mediux.directDynamicHint",
                              "Adds 'created with posterizarr' EXIF/comment tag in assets; Dynamic Overlays handles overlays & sync."
                            )
                          : t(
                              "mediux.directPushHint",
                              "Adds 'created with posterizarr' EXIF/comment tag in assets and pushes directly to configured Media Server."
                            )}
                    </span>
                  </div>
                </label>

                <button
                  type="button"
                  onClick={handleApplySet}
                  disabled={applying || selectedItems.length === 0}
                  className="px-4 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  {applying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {t("mediux.applySelected", {
                    count: selectedItems.length,
                    defaultValue: `Apply Selected (${selectedItems.length})`,
                  })}
                </button>
              </div>
            </div>

            {/* Type filter & Select All / None */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-theme">
              <div className="flex flex-wrap gap-1.5">
                {[
                  ["all", "All", activeSet.items?.length || 0],
                  ["poster", "Posters", activeSet.counts?.posters || 0],
                  ["backdrop", "Backdrops", activeSet.counts?.backdrops || 0],
                  ["season", "Seasons", activeSet.counts?.seasons || 0],
                  ["titlecard", "Titlecards", activeSet.counts?.titlecards || 0],
                  ["square_art", "Square Art", activeSet.counts?.square_arts || 0],
                ]
                  .filter(([key, , count]) => key === "all" || count > 0)
                  .map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTypeFilter(key)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        typeFilter === key
                          ? "bg-theme-primary text-white"
                          : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
                      }`}
                    >
                      {label} ({count})
                    </button>
                  ))}
              </div>

              <div className="flex gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => toggleSelectVisible(true)}
                  className="px-2 py-1 rounded bg-theme-bg border border-theme text-theme-text hover:border-theme-primary"
                >
                  {t("common.selectAll", "Select All")}
                </button>
                <button
                  type="button"
                  onClick={() => toggleSelectVisible(false)}
                  className="px-2 py-1 rounded bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
                >
                  {t("common.deselectAll", "Deselect All")}
                </button>
              </div>
            </div>
          </div>

          {/* Item Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {visibleItems.map((item) => {
              const checked = selectedKeys.has(item.key);
              const badgeCls =
                TYPE_BADGE_CLASSES[item.type] ||
                "bg-gray-500/20 text-gray-300 border-gray-500/30";
              return (
                <div
                  key={item.key}
                  onClick={() => toggleItem(item.key)}
                  className={`cursor-pointer rounded-lg border p-2 transition-colors space-y-2 ${
                    checked
                      ? "bg-theme-primary/10 border-theme-primary"
                      : "bg-theme-hover border-theme opacity-70 hover:opacity-100"
                  }`}
                >
                  <MediuxThumb
                    url={item.thumb_url || item.url}
                    label={item.label}
                    type={item.type}
                  />

                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-theme-text truncate" title={item.label}>
                        {item.label}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <span className={`px-1.5 py-0.5 text-[10px] rounded border ${badgeCls}`}>
                          {TYPE_LABELS[item.type] || item.type}
                        </span>
                        <span className="text-[10px] font-mono text-theme-muted truncate">
                          {item.suggested_filename}
                        </span>
                      </div>
                    </div>

                    <div className="pt-0.5 text-theme-primary shrink-0">
                      {checked ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-theme-muted" />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
