import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Search,
  RefreshCw,
  FileCode2,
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
  Image as ImageIcon,
  Star,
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

function formatSetCountSummary(counts) {
  if (!counts) return "";
  const parts = [];
  if (counts.posters) parts.push(`${counts.posters}P`);
  if (counts.backdrops) parts.push(`${counts.backdrops}B`);
  if (counts.seasons) parts.push(`${counts.seasons}S`);
  if (counts.titlecards) parts.push(`${counts.titlecards}TC`);
  if (counts.square_arts) parts.push(`${counts.square_arts}SQ`);
  return parts.join(" · ");
}

function itemExistsLocally(item, stemsSet) {
  if (!item || !stemsSet || stemsSet.size === 0) return false;
  if (item.type === "square_art") {
    return (
      stemsSet.has("squareart") ||
      stemsSet.has("square") ||
      stemsSet.has("backgroundsquare")
    );
  }
  const stem = String(item.suggested_filename || "")
    .replace(/\.[^.]+$/, "")
    .toLowerCase();
  return Boolean(stem && stemsSet.has(stem));
}

function sortSetsByPreferredCreators(setList, creators) {
  const cleanCreators = Array.isArray(creators)
    ? creators.map((c) => String(c || "").trim()).filter(Boolean)
    : [];
  const lookup = new Map(cleanCreators.map((c, idx) => [c.toLowerCase(), idx]));
  const annotated = (setList || []).map((s) => {
    const key = String(s?.creator || "").trim().toLowerCase();
    const rank = key && lookup.has(key) ? lookup.get(key) : cleanCreators.length;
    const isPref = rank < cleanCreators.length;
    return {
      ...s,
      is_preferred_creator: isPref,
      preferred_creator_rank: isPref ? rank + 1 : null,
    };
  });
  annotated.sort((a, b) => {
    const rankA = a.preferred_creator_rank ?? cleanCreators.length + 1;
    const rankB = b.preferred_creator_rank ?? cleanCreators.length + 1;
    if (rankA !== rankB) return rankA - rankB;
    const popDiff = Number(b.popularity || 0) - Number(a.popularity || 0);
    if (popDiff !== 0) return popDiff;
    return String(a.date_updated || "").localeCompare(String(b.date_updated || ""));
  });
  return annotated;
}

export default function MediuxSetBrowser({
  metadata,
  onSuccess,
  initialMode = "browse",
  initialYamlText = "",
  initialSavedSetId = null,
  initialTitle = "",
  onSavedSetChange = null,
  headerSlot = null,
  autoFetchTrigger = 0,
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
  const [localAssetStems, setLocalAssetStems] = useState(() => new Set());
  const [localFolderExists, setLocalFolderExists] = useState(false);
  const [preferredCreators, setPreferredCreators] = useState([]);
  const [onlyPreferredCreators, setOnlyPreferredCreators] = useState(false);
  const [updatingPreferred, setUpdatingPreferred] = useState(false);
  const selectionTouchedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/mediux/preferred-creators`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.creators)) {
          setPreferredCreators(data.creators);
          if (typeof data?.only_preferred_creators === "boolean") {
            setOnlyPreferredCreators(data.only_preferred_creators);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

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

  const selectSetWithDefaults = useCallback(
    (setObj, stemsOverride = null) => {
      selectionTouchedRef.current = false;
      if (!setObj) {
        setSelectedSetId(null);
        setSelectedKeys(new Set());
        return;
      }
      const stems = stemsOverride ?? localAssetStems;
      setSelectedSetId(setObj.id);
      setSelectedKeys(
        new Set(
          (setObj.items || [])
            .filter((item) => itemExistsLocally(item, stems))
            .map((item) => item.key)
        )
      );
      setTypeFilter("all");
    },
    [localAssetStems]
  );

  const fetchLocalAssets = useCallback(
    async (libName, folderName, { syncSelection = true } = {}) => {
      const cleanFolder = String(folderName || "").trim();
      const cleanLib = String(libName || "").trim();
      if (!cleanFolder) {
        const empty = new Set();
        setLocalAssetStems(empty);
        setLocalFolderExists(false);
        return empty;
      }
      try {
        const params = new URLSearchParams({
          library_name: cleanLib,
          folder_name: cleanFolder,
        });
        const res = await fetch(`${API_URL}/mediux/local-assets?${params.toString()}`);
        const data = await res.json();
        const nextStems = new Set(res.ok && data.success ? data.stems || [] : []);
        setLocalAssetStems(nextStems);
        setLocalFolderExists(Boolean(res.ok && data.exists));
        if (syncSelection && !selectionTouchedRef.current && activeSet) {
          setSelectedKeys(
            new Set(
              (activeSet.items || [])
                .filter((item) => itemExistsLocally(item, nextStems))
                .map((item) => item.key)
            )
          );
        }
        return nextStems;
      } catch {
        return new Set();
      }
    },
    [activeSet]
  );

  useEffect(() => {
    if (!selectionTouchedRef.current && activeSet) {
      setSelectedKeys(
        new Set(
          (activeSet.items || [])
            .filter((item) => itemExistsLocally(item, localAssetStems))
            .map((item) => item.key)
        )
      );
    }
  }, [localAssetStems, activeSet]);

  useEffect(() => {
    selectionTouchedRef.current = false;
    const timer = setTimeout(() => {
      fetchLocalAssets(libraryNameInput, folderNameInput, { syncSelection: true });
    }, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryNameInput, folderNameInput]);

  const fetchMediuxSets = useCallback(
    async (forceRefresh = false, overrideTmdbId = null, overrideMediaType = null) => {
      const cleanId = String(overrideTmdbId ?? tmdbId ?? "").trim();
      const targetType = overrideMediaType ?? mediaType;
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
            media_type: targetType,
            force_refresh: forceRefresh,
          }),
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.detail || `HTTP ${response.status}`);
        }

        setApiEnabled(data.enabled !== false);
        setIsCached(Boolean(data.cached));
        if (Array.isArray(data.preferred_creators)) {
          setPreferredCreators(data.preferred_creators);
        }
        if (typeof data.only_preferred_creators === "boolean") {
          setOnlyPreferredCreators(data.only_preferred_creators);
        }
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
          selectSetWithDefaults(null);
        } else if (fetchedSets.length === 0) {
          setStatusMessage(
            t("mediux.noSetsFound", "No MediUX sets found for this TMDB ID.")
          );
          selectSetWithDefaults(null);
        } else {
          selectSetWithDefaults(fetchedSets[0]);
        }
      } catch (error) {
        showError(error.message || "Failed to fetch MediUX sets");
      } finally {
        setLoadingSets(false);
      }
    },
    [tmdbId, mediaType, showError, t, selectSetWithDefaults]
  );

  // Auto-fetch sets when triggered by picking a library item with TMDB ID
  useEffect(() => {
    if (autoFetchTrigger > 0 && mode === "browse" && metadata?.tmdb_id) {
      fetchMediuxSets(
        false,
        String(metadata.tmdb_id),
        metadata.media_type === "tv" ? "tv" : "movie"
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFetchTrigger]);

  const handleParseYaml = async () => {
    if (!yamlText.trim()) {
      showError(t("mediux.emptyYaml", "Paste a MediUX / Kometa YAML snippet or live YAML link first."));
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

      if (data.source_url && data.resolved_yaml) {
        setYamlText(data.resolved_yaml);
      }

      const parsedSets = data.sets || [];
      setSets(parsedSets);
      setYamlWarnings(data.warnings || []);
      setIsCached(false);
      if (parsedSets.length > 0) {
        selectSetWithDefaults(parsedSets[0]);
        const totalItems = parsedSets.reduce(
          (sum, s) => sum + (s.items?.length || 0),
          0
        );
        showSuccess(
          parsedSets.length > 1
            ? t("mediux.yamlParsedMulti", {
                sets: parsedSets.length,
                count: totalItems,
                defaultValue: `Parsed ${parsedSets.length} sets (${totalItems} asset links) from YAML`,
              })
            : t("mediux.yamlParsed", {
                count: parsedSets[0].items?.length || 0,
                defaultValue: `Parsed ${parsedSets[0].items?.length || 0} asset links from YAML`,
              })
        );
      } else {
        selectSetWithDefaults(null);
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

  const handleTogglePreferredCreator = async (e, creatorName) => {
    e.stopPropagation();
    const clean = String(creatorName || "").trim();
    if (!clean || clean === "Unknown" || updatingPreferred) return;

    const lower = clean.toLowerCase();
    const exists = preferredCreators.some((c) => c.toLowerCase() === lower);
    const nextCreators = exists
      ? preferredCreators.filter((c) => c.toLowerCase() !== lower)
      : [...preferredCreators, clean];

    setUpdatingPreferred(true);
    try {
      const response = await fetch(`${API_URL}/mediux/preferred-creators`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creators: nextCreators }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
      }
      const saved = Array.isArray(data.creators) ? data.creators : nextCreators;
      setPreferredCreators(saved);
      setSets((prev) => sortSetsByPreferredCreators(prev, saved));
      showSuccess(
        exists
          ? t("mediux.creatorUnpinned", {
              creator: clean,
              defaultValue: `Removed ${clean} from preferred MediUX creators`,
            })
          : t("mediux.creatorPinned", {
              creator: clean,
              defaultValue: `Pinned ${clean} as preferred MediUX creator`,
            })
      );
    } catch (error) {
      showError(error.message || "Failed to update preferred MediUX creators");
    } finally {
      setUpdatingPreferred(false);
    }
  };

  const handleToggleOnlyPreferredCreators = async () => {
    if (updatingPreferred) return;
    const nextOnly = !onlyPreferredCreators;
    setUpdatingPreferred(true);
    try {
      const response = await fetch(`${API_URL}/mediux/preferred-creators`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          creators: preferredCreators,
          only_preferred_creators: nextOnly,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
      }
      const savedOnly =
        typeof data.only_preferred_creators === "boolean"
          ? data.only_preferred_creators
          : nextOnly;
      setOnlyPreferredCreators(savedOnly);
      if (tmdbId.trim() && mode === "browse") {
        await fetchMediuxSets(false);
      }
    } catch (error) {
      showError(error.message || "Failed to update MediUX filter mode");
    } finally {
      setUpdatingPreferred(false);
    }
  };

  const toggleItem = (key) => {
    selectionTouchedRef.current = true;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectVisible = (selectAll) => {
    selectionTouchedRef.current = true;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const item of visibleItems) {
        if (selectAll) next.add(item.key);
        else next.delete(item.key);
      }
      return next;
    });
  };

  const selectExistingVisible = () => {
    selectionTouchedRef.current = true;
    setSelectedKeys(
      new Set(
        (activeSet?.items || [])
          .filter((item) => itemExistsLocally(item, localAssetStems))
          .map((item) => item.key)
      )
    );
  };

  const visibleExistingCount = useMemo(
    () => visibleItems.filter((item) => itemExistsLocally(item, localAssetStems)).length,
    [visibleItems, localAssetStems]
  );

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
      const clearedNote =
        data.removed_from_assets_count > 0
          ? ` • Cleared ${data.removed_from_assets_count} old file(s) from assets`
          : "";
      showSuccess(
        t("mediux.applySuccess", {
          count: data.saved_count,
          target: targetLabel,
          defaultValue: `Saved ${data.saved_count} file(s) to ${targetLabel}${exifNote}${pushedNote}${clearedNote}`,
        })
      );
      if (data.push_errors?.length) {
        showInfo(data.push_errors.join(" "));
      }
      if (data.errors?.length) {
        showInfo(`${data.errors.length} item(s) could not be downloaded.`);
      }
      await fetchLocalAssets(libraryNameInput, folderNameInput, { syncSelection: false });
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
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 items-start min-w-0 w-full">
      {/* LEFT PANE: Library Picker (optional) + Search / YAML Controls + Sets List */}
      <div className="min-w-0 space-y-3">
        {headerSlot}

        {/* Controls Card */}
        <div className="bg-theme-card border border-theme rounded-xl p-3.5 space-y-3 min-w-0 shadow-sm">
          {/* Sub-mode switcher + detected folder indicator */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setMode("browse")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                  mode === "browse"
                    ? "bg-theme-primary text-white"
                    : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                {t("mediux.browseSetsTab", "Browse Sets (API)")}
              </button>
              <button
                type="button"
                onClick={() => setMode("yaml")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                  mode === "yaml"
                    ? "bg-theme-primary text-white"
                    : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                {t("mediux.yamlImporterTab", "YAML Importer (No API Key)")}
              </button>
            </div>

            {(libraryNameInput || folderNameInput) && (
              <div className="flex items-center gap-1.5 text-[11px] text-theme-muted min-w-0 max-w-full">
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate" title={`${libraryNameInput}/${folderNameInput}`}>
                  {libraryNameInput ? `${libraryNameInput} / ` : ""}
                  {folderNameInput}
                </span>
              </div>
            )}
          </div>

          {/* Mode 1: Browse Sets via MediUX GraphQL API */}
          {mode === "browse" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_120px_auto] gap-2 items-end">
                <div className="min-w-0">
                  <label className="block text-[11px] text-theme-muted mb-1">
                    {t("mediux.tmdbIdLabel", "TMDB ID")}
                  </label>
                  <input
                    type="text"
                    value={tmdbId}
                    onChange={(e) => setTmdbId(e.target.value)}
                    placeholder="e.g. 603"
                    className="w-full px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-[11px] text-theme-muted mb-1">
                    {t("mediux.mediaTypeLabel", "Media Type")}
                  </label>
                  <select
                    value={mediaType}
                    onChange={(e) => setMediaType(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                  >
                    <option value="movie">{t("mediux.movie", "Movie")}</option>
                    <option value="tv">{t("mediux.show", "TV Show")}</option>
                  </select>
                </div>

                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => fetchMediuxSets(false)}
                    disabled={loadingSets}
                    className="px-3 py-1.5 bg-theme-primary hover:bg-theme-primary-hover text-white rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                  >
                    {loadingSets ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    {t("mediux.loadSets", "Load Sets")}
                  </button>
                  <button
                    type="button"
                    onClick={() => fetchMediuxSets(true)}
                    disabled={loadingSets}
                    title={t("mediux.refreshCacheTooltip", "Bypass 24h cache and refresh from MediUX")}
                    className="px-2.5 py-1.5 bg-theme-bg border border-theme hover:bg-theme-hover text-theme-text rounded-lg text-xs flex items-center justify-center disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingSets ? "animate-spin" : ""}`} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={libraryNameInput}
                  onChange={(e) => setLibraryNameInput(e.target.value)}
                  placeholder={t("mediux.libraryOptional", "Target Library (e.g. Movies)")}
                  className="w-full min-w-0 px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                />
                <input
                  type="text"
                  value={folderNameInput}
                  onChange={(e) => setFolderNameInput(e.target.value)}
                  placeholder={t("mediux.folderRequired", "Target Folder Name (e.g. The Matrix (1999))")}
                  className="w-full min-w-0 px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                />
              </div>

              {!apiEnabled && (
                <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-medium">
                      {t("mediux.apiKeyRequiredTitle", "MediUX API key not configured")}
                    </p>
                    <p className="text-amber-200/80 text-[11px]">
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
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-theme-text">
                  {t("mediux.pasteYamlLabel", "Paste Kometa / MediUX YAML or Live YAML Link")}
                </label>
                <span className="text-[11px] text-theme-muted">
                  {t("mediux.yamlNoKeyHint", "Works without a MediUX API key")}
                </span>
              </div>

              <textarea
                rows={5}
                value={yamlText}
                onChange={(e) => setYamlText(e.target.value)}
                placeholder={`https://api.mediux.io/show-set/25368.yaml\n\n# or paste YAML directly:\nmetadata:\n  movie-550-set-52895:\n    url_poster: https://img.mediux.io/assets/jpg/...`}
                className="w-full px-2.5 py-2 bg-theme-bg border border-theme rounded-lg text-xs font-mono text-theme-text"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={libraryNameInput}
                  onChange={(e) => setLibraryNameInput(e.target.value)}
                  placeholder={t("mediux.libraryOptional", "Library (e.g. Movies)")}
                  className="w-full min-w-0 px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                />
                <input
                  type="text"
                  value={folderNameInput}
                  onChange={(e) => setFolderNameInput(e.target.value)}
                  placeholder={t("mediux.folderRequired", "Folder Name (e.g. The Matrix (1999))")}
                  className="w-full min-w-0 px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={handleSaveYaml}
                  disabled={savingYaml || parsingYaml}
                  className="px-3 py-1.5 bg-theme-bg border border-theme hover:border-theme-primary text-theme-text rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  {savingYaml ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  {savedSetId
                    ? t("mediux.updateYaml", "Update Saved YAML")
                    : t("mediux.saveYaml", "Save YAML")}
                </button>

                <button
                  type="button"
                  onClick={handleParseYaml}
                  disabled={parsingYaml || savingYaml}
                  className="px-3.5 py-1.5 bg-theme-primary hover:bg-theme-primary-hover text-white rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  {parsingYaml ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileCode2 className="w-3.5 h-3.5" />
                  )}
                  {t("mediux.parseYaml", "Parse YAML")}
                </button>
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
        </div>

        {/* Sets Selector List (Left Column, with mini thumbnails!) */}
        {sets.length > 0 && activeSet && (
          <div className="bg-theme-card border border-theme rounded-xl p-3 space-y-2 min-w-0 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-theme-text">
                {t("mediux.availableSets", {
                  count: sets.length,
                  defaultValue: `Available Sets (${sets.length})`,
                })}
              </h4>
              <span className="text-[11px] text-theme-muted">
                {t("mediux.clickSetHint", "Select a set to preview")}
              </span>
            </div>

            {preferredCreators.length > 0 && (
              <div className="text-[11px] text-theme-muted flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-theme-bg/60 border border-theme">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
                  <span>
                    {t("mediux.preferredOrderLabel", "Preferred order:")}{" "}
                    {preferredCreators.map((c, idx) => `#${idx + 1} ${c}`).join(" · ")}
                  </span>
                </div>
                <label className="flex items-center gap-1.5 cursor-pointer select-none shrink-0 text-theme-text">
                  <input
                    type="checkbox"
                    checked={onlyPreferredCreators}
                    onChange={handleToggleOnlyPreferredCreators}
                    disabled={updatingPreferred}
                    className="rounded border-theme bg-theme-bg text-theme-primary focus:ring-0"
                  />
                  <span>{t("mediux.onlyPreferred", "Only preferred")}</span>
                </label>
              </div>
            )}

            <div className="max-h-[340px] overflow-y-auto space-y-1.5 pr-1">
              {sets.map((s) => {
                const isSelected = s.id === activeSet.id;
                const previewItem =
                  (s.items || []).find((i) => i.type === "poster") || (s.items || [])[0];
                const previewUrl = previewItem
                  ? `${API_URL}/mediux/image?url=${encodeURIComponent(
                      previewItem.thumb_url || previewItem.url
                    )}`
                  : "";
                const countSummary = formatSetCountSummary(s.counts);
                const isPreferred = Boolean(s.is_preferred_creator);
                const canPinCreator = Boolean(s.creator && s.creator !== "Unknown");
                return (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => selectSetWithDefaults(s)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        selectSetWithDefaults(s);
                      }
                    }}
                    className={`w-full text-left p-2 rounded-lg border transition-colors flex items-center gap-2.5 min-w-0 cursor-pointer ${
                      isSelected
                        ? "bg-theme-primary/15 border-theme-primary text-theme-text"
                        : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:border-theme-primary/50"
                    }`}
                  >
                    <div className="w-9 aspect-[2/3] shrink-0 rounded overflow-hidden border border-theme bg-theme-hover flex items-center justify-center">
                      {previewUrl ? (
                        <img
                          src={previewUrl}
                          alt={s.title}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImageIcon className="w-4 h-4 opacity-50" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{s.title}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {isPreferred && (
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-0.5 font-medium"
                              title={t("mediux.preferredCreatorBadge", "Preferred creator")}
                            >
                              <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                              #{s.preferred_creator_rank}
                            </span>
                          )}
                          {s.popularity > 0 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-theme-hover border border-theme flex items-center gap-0.5">
                              <TrendingUp className="w-2.5 h-2.5" />
                              {Math.round(s.popularity)}
                            </span>
                          )}
                          {canPinCreator && (
                            <button
                              type="button"
                              onClick={(e) => handleTogglePreferredCreator(e, s.creator)}
                              disabled={updatingPreferred}
                              className={`p-1 rounded border transition-colors ${
                                isPreferred
                                  ? "border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                                  : "border-theme bg-theme-hover/50 text-theme-muted hover:text-amber-400 hover:border-amber-500/40"
                              }`}
                              title={
                                isPreferred
                                  ? t("mediux.unpinCreator", {
                                      creator: s.creator,
                                      defaultValue: `Remove ${s.creator} from preferred creators`,
                                    })
                                  : t("mediux.pinCreator", {
                                      creator: s.creator,
                                      defaultValue: `Prioritize ${s.creator} in preferred creators`,
                                    })
                              }
                            >
                              <Star
                                className={`w-3 h-3 ${isPreferred ? "fill-amber-400 text-amber-400" : ""}`}
                              />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-theme-muted">
                        <span className="flex items-center gap-1 truncate">
                          <User className="w-3 h-3 shrink-0" />
                          {s.creator}
                        </span>
                        <span>•</span>
                        <span>{s.items?.length || 0} items</span>
                        {countSummary && (
                          <>
                            <span>•</span>
                            <span className="font-mono text-[10px]">{countSummary}</span>
                          </>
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

      {/* RIGHT PANE: Artwork Previews Immediately Visible + Apply Bar */}
      <div className="min-w-0 lg:sticky lg:top-4">
        <div className="bg-theme-card border border-theme rounded-xl p-4 space-y-3 min-w-0 shadow-sm">
          {!activeSet ? (
            <div className="py-16 px-4 text-center space-y-2.5">
              <ImageIcon className="w-10 h-10 text-theme-muted mx-auto opacity-50" />
              <p className="text-sm font-medium text-theme-text">
                {t("mediux.previewEmptyTitle", "Artwork preview appears here")}
              </p>
              <p className="text-xs text-theme-muted max-w-sm mx-auto">
                {t(
                  "mediux.previewEmptyHint",
                  "Pick a movie or show on the left, enter a TMDB ID and click Load Sets, or paste & parse a MediUX / Kometa YAML snippet."
                )}
              </p>
            </div>
          ) : (
            <>
              {/* Active Set Header + Type Filter + Select All */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-semibold text-theme-text truncate" title={activeSet.title}>
                      {activeSet.title}
                    </h4>
                    <p className="text-xs text-theme-muted">
                      by {activeSet.creator} • {selectedItems.length} / {activeSet.items?.length || 0}{" "}
                      {t("mediux.selected", "selected")}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-xs shrink-0">
                    {localFolderExists && (
                      <button
                        type="button"
                        onClick={selectExistingVisible}
                        title={t("mediux.selectExistingHint", "Select only items that already exist under /assets")}
                        className="px-2 py-1 rounded bg-theme-bg border border-emerald-500/40 text-emerald-300 hover:border-emerald-400"
                      >
                        {t("mediux.selectExisting", "In /assets")} ({visibleExistingCount})
                      </button>
                    )}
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
                      {t("common.deselectAll", "None")}
                    </button>
                  </div>
                </div>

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
              </div>

              {selectedItems.length === 0 && (
                <p className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-md px-2.5 py-1.5">
                  {localFolderExists
                    ? t(
                        "mediux.noLocalMatchesHint",
                        "None of these items currently exist in /assets — select individual items below or click Select All to add new artwork."
                      )
                    : t(
                        "mediux.noFolderMatchesHint",
                        "Target folder not found under /assets yet — select the items you want to download or click Select All."
                      )}
                </p>
              )}

              {/* Immediately Visible Image Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[54vh] overflow-y-auto pr-1">
                {visibleItems.map((item) => {
                  const checked = selectedKeys.has(item.key);
                  const inAssets = itemExistsLocally(item, localAssetStems);
                  const badgeCls =
                    TYPE_BADGE_CLASSES[item.type] ||
                    "bg-gray-500/20 text-gray-300 border-gray-500/30";
                  return (
                    <div
                      key={item.key}
                      onClick={() => toggleItem(item.key)}
                      className={`cursor-pointer rounded-lg border p-2 transition-colors space-y-1.5 min-w-0 ${
                        checked
                          ? "bg-theme-primary/10 border-theme-primary"
                          : "bg-theme-bg border-theme opacity-75 hover:opacity-100"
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
                            {inAssets && (
                              <span className="px-1.5 py-0.5 text-[10px] rounded border bg-emerald-500/15 text-emerald-300 border-emerald-500/30">
                                In /assets
                              </span>
                            )}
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

              {/* Bottom Apply Bar */}
              <div className="border-t border-theme pt-3 space-y-2.5">
                <label className="flex items-start gap-2 cursor-pointer select-none px-3 py-2 rounded-lg border border-theme bg-theme-bg text-xs min-w-0">
                  <input
                    type="checkbox"
                    checked={directToAssets}
                    onChange={(e) => setDirectToAssets(e.target.checked)}
                    className="mt-0.5 rounded border-theme text-theme-primary focus:ring-theme-primary shrink-0"
                  />
                  <div className="min-w-0 flex-1">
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
                    <span className="text-[11px] text-theme-muted block leading-snug">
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
                  className="w-full px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
