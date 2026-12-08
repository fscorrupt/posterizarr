import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  Upload,
  ExternalLink,
  Download,
  Loader2,
  User,
  AlertCircle,
  CheckSquare,
  Square,
  FolderOpen,
  Image as ImageIcon,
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

function getDefaultKeysForSet(setObj, stemsSet) {
  const items = setObj?.items || [];
  const matched = items
    .filter((item) => itemExistsLocally(item, stemsSet))
    .map((item) => item.key);
  if (matched.length === 0) {
    return new Set(items.map((item) => item.key));
  }
  return new Set(matched);
}

function ZipThumb({ url, label, type }) {
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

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
      {errored || !url ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-2 text-center text-xs text-theme-muted">
          <AlertCircle className="w-5 h-5 mb-1 opacity-60" />
          <span className="truncate w-full">{label}</span>
        </div>
      ) : (
        <img
          src={url}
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

export default function TpdbZipImporter({
  metadata,
  onSuccess,
  onImportApplied = null,
  headerSlot = null,
}) {
  const { t } = useTranslation();
  const { showSuccess, showError, showInfo } = useToast();

  const [uploadingZip, setUploadingZip] = useState(false);
  const [zipDragActive, setZipDragActive] = useState(false);
  const [zipFileName, setZipFileName] = useState("");
  const [zipWarnings, setZipWarnings] = useState([]);
  const [sets, setSets] = useState([]);
  const [selectedSetId, setSelectedSetId] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [typeFilter, setTypeFilter] = useState("all");

  const [directToAssets, setDirectToAssets] = useState(false);
  const [dynamicOverlaysEnabled, setDynamicOverlaysEnabled] = useState(false);
  const [applying, setApplying] = useState(false);

  const [libraryNameInput, setLibraryNameInput] = useState(
    metadata?.library_name || ""
  );
  const [folderNameInput, setFolderNameInput] = useState(
    metadata?.folder_name || ""
  );
  const [mediaType, setMediaType] = useState(
    metadata?.media_type === "tv" ? "tv" : "movie"
  );
  const [localAssetStems, setLocalAssetStems] = useState(() => new Set());
  const [localFolderExists, setLocalFolderExists] = useState(false);

  const selectionTouchedRef = useRef(false);
  const zipInputRef = useRef(null);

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
    if (metadata?.library_name !== undefined) {
      setLibraryNameInput(metadata.library_name || "");
    }
    if (metadata?.folder_name !== undefined) {
      setFolderNameInput(metadata.folder_name || "");
    }
    if (metadata?.media_type) {
      setMediaType(metadata.media_type === "tv" ? "tv" : "movie");
    }
  }, [metadata]);

  const activeSet = useMemo(
    () => sets.find((s) => s.id === selectedSetId) || sets[0] || null,
    [sets, selectedSetId]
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
          setSelectedKeys(getDefaultKeysForSet(activeSet, nextStems));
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
      setSelectedKeys(getDefaultKeysForSet(activeSet, localAssetStems));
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

  const selectSet = useCallback(
    (setObj, { forceFolderHint = false } = {}) => {
      selectionTouchedRef.current = false;
      if (!setObj) {
        setSelectedSetId(null);
        setSelectedKeys(new Set());
        return;
      }
      if (setObj.folder_hint && (!folderNameInput.trim() || forceFolderHint)) {
        setFolderNameInput(setObj.folder_hint);
      }
      if (setObj.media_type) {
        setMediaType(setObj.media_type === "show" ? "tv" : "movie");
      }
      setSelectedSetId(setObj.id);
      setSelectedKeys(getDefaultKeysForSet(setObj, localAssetStems));
      setTypeFilter("all");
    },
    [folderNameInput, localAssetStems]
  );

  const handleZipFileUpload = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      showError(
        t(
          "tpdb.invalidZipFile",
          "Please select a .zip archive (e.g. a ThePosterDB set download)."
        )
      );
      return;
    }

    setUploadingZip(true);
    setZipWarnings([]);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch(`${API_URL}/tpdb/parse-zip`, {
        method: "POST",
        body: formData,
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
      }

      const parsedSets = data.sets || [];
      setSets(parsedSets);
      setZipWarnings(data.warnings || []);
      setZipFileName(file.name);

      if (parsedSets.length > 0) {
        const firstSet = parsedSets[0];
        selectSet(firstSet, { forceFolderHint: sets.length > 0 || !folderNameInput.trim() });
        const totalImages = parsedSets.reduce((acc, s) => acc + (s.items?.length || 0), 0);
        showSuccess(
          t("tpdb.zipParsed", {
            count: totalImages,
            defaultValue: `Imported ${totalImages} image(s) from ZIP`,
          })
        );
      } else {
        selectSet(null);
      }
    } catch (error) {
      showError(error.message || "Failed to parse ZIP archive");
    } finally {
      setUploadingZip(false);
      if (zipInputRef.current) {
        zipInputRef.current.value = "";
      }
    }
  };

  const visibleItems = useMemo(() => {
    const items = activeSet?.items || [];
    if (typeFilter === "all") return items;
    return items.filter((item) => item.type === typeFilter);
  }, [activeSet, typeFilter]);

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

  const tpdbSearchTerm = useMemo(() => {
    const raw = (metadata?.title || folderNameInput || "").trim();
    return raw.replace(/\s*\(\d{4}\)\s*$/, "").trim();
  }, [metadata, folderNameInput]);

  const tpdbSearchUrl = tpdbSearchTerm
    ? `https://theposterdb.com/search?term=${encodeURIComponent(tpdbSearchTerm)}`
    : "https://theposterdb.com/";

  const handleApplyZip = async () => {
    if (selectedItems.length === 0) {
      showError(t("tpdb.noItemsSelected", "Select at least one artwork item to apply."));
      return;
    }
    if (!folderNameInput.trim()) {
      showError(t("tpdb.missingFolderName", "Target folder name is required."));
      return;
    }

    setApplying(true);
    try {
      const response = await fetch(`${API_URL}/tpdb/apply-zip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: directToAssets ? "assets" : "manual",
          push_to_mediaserver: directToAssets && !dynamicOverlaysEnabled,
          library_name: libraryNameInput.trim() || null,
          folder_name: folderNameInput.trim(),
          tmdb_id: metadata?.tmdb_id ? String(metadata.tmdb_id) : null,
          media_type: mediaType,
          set_id: activeSet?.id ? String(activeSet.id) : null,
          set_title: activeSet?.title || folderNameInput.trim(),
          creator: activeSet?.creator || "Local ZIP",
          source: "tpdb_zip",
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

      const targetLabel = directToAssets ? "assets" : "manualassets";
      const pushedNote =
        data.pushed_count > 0 ? ` • Pushed ${data.pushed_count} item(s) to Media Server` : "";
      const exifNote = data.exif_tagged ? " (Posterizarr EXIF added)" : "";
      const clearedNote =
        data.removed_from_assets_count > 0
          ? ` • Cleared ${data.removed_from_assets_count} old file(s) from assets`
          : "";
      showSuccess(
        t("tpdb.applySuccess", {
          count: data.saved_count,
          target: targetLabel,
          defaultValue: `Saved ${data.saved_count} file(s) to ${targetLabel}${exifNote}${pushedNote}${clearedNote}`,
        })
      );
      if (data.push_errors?.length) {
        showInfo(data.push_errors.join(" "));
      }
      if (data.errors?.length) {
        showInfo(`${data.errors.length} item(s) could not be applied.`);
      }
      await fetchLocalAssets(libraryNameInput, folderNameInput, { syncSelection: false });
      if (onImportApplied) onImportApplied(data);
      if (onSuccess) onSuccess();
    } catch (error) {
      showError(error.message || "Failed to apply ZIP artwork");
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 items-start min-w-0 w-full">
      {/* LEFT PANE */}
      <div className="min-w-0 space-y-3">
        {headerSlot}

        <div className="bg-theme-card border border-theme rounded-xl p-3.5 space-y-3 min-w-0 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Archive className="w-4 h-4 text-theme-primary" />
              <h3 className="text-xs font-semibold text-theme-text">
                {t("tpdb.zipDropLabel", "Import ThePosterDB / Artwork Set (.zip)")}
              </h3>
            </div>

            <a
              href={tpdbSearchUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-theme-primary hover:underline"
            >
              <ExternalLink className="w-3 h-3" />
              {tpdbSearchTerm
                ? t("tpdb.searchOnTpdbTitle", {
                    title: tpdbSearchTerm,
                    defaultValue: `Search "${tpdbSearchTerm}" on TPDb`,
                  })
                : t("tpdb.searchOnTpdb", "Search on TPDb")}
            </a>
          </div>

          <div
            role="button"
            tabIndex={0}
            onClick={() => !uploadingZip && zipInputRef.current?.click()}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !uploadingZip) {
                e.preventDefault();
                zipInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setZipDragActive(true);
            }}
            onDragLeave={() => setZipDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setZipDragActive(false);
              const droppedFile = e.dataTransfer?.files?.[0];
              if (droppedFile) handleZipFileUpload(droppedFile);
            }}
            className={`border-2 border-dashed rounded-lg p-5 text-center cursor-pointer transition-colors ${
              zipDragActive
                ? "border-theme-primary bg-theme-primary/10"
                : "border-theme bg-theme-bg hover:border-theme-primary/60"
            }`}
          >
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) handleZipFileUpload(chosen);
              }}
            />
            {uploadingZip ? (
              <div className="flex flex-col items-center gap-1.5 text-xs text-theme-muted">
                <Loader2 className="w-6 h-6 animate-spin text-theme-primary" />
                <span>{t("tpdb.parsingZip", "Extracting & classifying artwork...")}</span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1.5">
                <Upload className="w-6 h-6 text-theme-primary opacity-80" />
                <p className="text-xs font-medium text-theme-text">
                  {zipFileName
                    ? zipFileName
                    : t(
                        "tpdb.zipDropHint",
                        "Drop a TPDb Set .zip here, or click to select file"
                      )}
                </p>
                <p className="text-[11px] text-theme-muted">
                  {t(
                    "tpdb.zipClassificationHint",
                    "Detects show/movie posters, Season 00–XX, Backdrops, Square Art & SxxExx Titlecards automatically — 0 requests sent to TPDb."
                  )}
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={libraryNameInput}
              onChange={(e) => setLibraryNameInput(e.target.value)}
              placeholder={t("tpdb.libraryOptional", "Target Library (e.g. TV Shows)")}
              className="w-full min-w-0 px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
            />
            <input
              type="text"
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              placeholder={t(
                "tpdb.folderRequired",
                "Target Folder Name (e.g. Avatar The Last Airbender (2024))"
              )}
              className="w-full min-w-0 px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
            />
          </div>

          {(libraryNameInput || folderNameInput) && (
            <div className="flex items-center gap-1.5 text-[11px] text-theme-muted min-w-0">
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate" title={`${libraryNameInput}/${folderNameInput}`}>
                {libraryNameInput ? `${libraryNameInput} / ` : ""}
                {folderNameInput}
              </span>
            </div>
          )}

          <p className="text-[11px] text-theme-muted leading-relaxed">
            {t(
              "tpdb.mediuxCrossTip",
              "Note: Many TPDb sets include posters & seasons only while creators host episode titlecards on "
            )}
            <Link to="/mediux" className="text-theme-primary hover:underline font-medium">
              MediUX Sets
            </Link>
            .
          </p>

          {zipWarnings.length > 0 && (
            <div className="text-xs text-amber-300 space-y-0.5">
              {zipWarnings.map((w, idx) => (
                <p key={idx}>{w}</p>
              ))}
            </div>
          )}
        </div>

        {/* Detected Set(s) List */}
        {sets.length > 0 && activeSet && (
          <div className="bg-theme-card border border-theme rounded-xl p-3 space-y-2 min-w-0 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-theme-text">
                {t("tpdb.detectedSets", {
                  count: sets.length,
                  defaultValue: `Detected Sets (${sets.length})`,
                })}
              </h4>
              <span className="text-[11px] text-theme-muted">
                {sets.length > 1
                  ? t("tpdb.clickSetHint", "Select a title to preview & apply")
                  : zipFileName}
              </span>
            </div>

            <div className="max-h-[300px] overflow-y-auto space-y-1.5 pr-1">
              {sets.map((s) => {
                const isSelected = s.id === activeSet.id;
                const previewItem =
                  (s.items || []).find((i) => i.type === "poster") || (s.items || [])[0];
                const countSummary = formatSetCountSummary(s.counts);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => selectSet(s, { forceFolderHint: sets.length > 1 })}
                    className={`w-full text-left p-2 rounded-lg border transition-colors flex items-center gap-2.5 min-w-0 ${
                      isSelected
                        ? "bg-theme-primary/15 border-theme-primary text-theme-text"
                        : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:border-theme-primary/50"
                    }`}
                  >
                    <div className="w-9 aspect-[2/3] shrink-0 rounded overflow-hidden border border-theme bg-theme-hover flex items-center justify-center">
                      {previewItem?.thumb_url ? (
                        <img
                          src={previewItem.thumb_url}
                          alt={s.title}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImageIcon className="w-4 h-4 opacity-50" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <span className="text-xs font-semibold truncate block">{s.title}</span>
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
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* RIGHT PANE */}
      <div className="min-w-0 lg:sticky lg:top-4">
        <div className="bg-theme-card border border-theme rounded-xl p-4 space-y-3 min-w-0 shadow-sm">
          {!activeSet ? (
            <div className="py-16 px-4 text-center space-y-2.5">
              <Archive className="w-10 h-10 text-theme-muted mx-auto opacity-50" />
              <p className="text-sm font-medium text-theme-text">
                {t("tpdb.previewEmptyTitle", "ZIP artwork preview appears here")}
              </p>
              <p className="text-xs text-theme-muted max-w-sm mx-auto">
                {t(
                  "tpdb.previewEmptyHint",
                  "Download any set ZIP from ThePosterDB in your browser and drop it on the left to classify, preview, and apply it."
                )}
              </p>
            </div>
          ) : (
            <>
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
                      <ZipThumb url={item.thumb_url} label={item.label} type={item.type} />

                      <div className="flex items-start justify-between gap-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-theme-text truncate" title={item.original_filename || item.label}>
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
                  onClick={handleApplyZip}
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
