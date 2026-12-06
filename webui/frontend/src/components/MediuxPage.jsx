import React, { useEffect, useState, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Layers,
  Search,
  RefreshCw,
  FileCode2,
  Trash2,
  Copy,
  Check,
  Save,
  Plus,
  ExternalLink,
  FolderOpen,
  User,
  Clock,
  Loader2,
  X,
  Film,
  Tv,
  CheckCircle2,
} from "lucide-react";
import { useToast } from "../context/ToastContext";
import ConfirmDialog from "./ConfirmDialog";
import MediuxSetBrowser from "./MediuxSetBrowser";
import {
  WorkspaceCard,
  WorkspaceControlBar,
  WorkspaceShell,
} from "./workspace";

const API_URL = "/api";

function formatTimestamp(ts) {
  if (!ts) return "";
  try {
    return new Date(ts * 1000).toLocaleString();
  } catch {
    return "";
  }
}

export default function MediuxPage() {
  const { t } = useTranslation();
  const { showSuccess, showError } = useToast();

  const [activeTab, setActiveTab] = useState("saved"); // "saved" | "browser"

  // Saved / active sets state
  const [savedSets, setSavedSets] = useState([]);
  const [stats, setStats] = useState({ total: 0, applied: 0, drafts: 0, libraries: [] });
  const [loadingSets, setLoadingSets] = useState(true);
  const [searchFilter, setSearchFilter] = useState("");
  const [libraryFilter, setLibraryFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  // Library media picker state (Tab 2)
  const [libQuery, setLibQuery] = useState("");
  const [libItems, setLibItems] = useState([]);
  const [loadingLibItems, setLoadingLibItems] = useState(false);

  // Active editor/browser props passed into MediuxSetBrowser
  const [selectedMediaMeta, setSelectedMediaMeta] = useState({
    tmdb_id: "",
    media_type: "movie",
    library_name: "",
    folder_name: "",
    title: "",
  });
  const [browserInitialMode, setBrowserInitialMode] = useState("browse");
  const [browserInitialYaml, setBrowserInitialYaml] = useState("");
  const [browserSavedSetId, setBrowserSavedSetId] = useState(null);
  const [browserTitle, setBrowserTitle] = useState("");

  // YAML viewer/editor modal
  const [yamlModalSet, setYamlModalSet] = useState(null);
  const [yamlModalText, setYamlModalText] = useState("");
  const [yamlModalTitle, setYamlModalTitle] = useState("");
  const [savingModalYaml, setSavingModalYaml] = useState(false);
  const [copiedYaml, setCopiedYaml] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState(null);

  const fetchSavedSets = useCallback(async () => {
    setLoadingSets(true);
    try {
      const params = new URLSearchParams();
      if (searchFilter.trim()) params.set("search", searchFilter.trim());
      if (libraryFilter) params.set("library", libraryFilter);
      if (sourceFilter) params.set("source", sourceFilter);
      if (statusFilter) params.set("status", statusFilter);
      const res = await fetch(`${API_URL}/mediux/saved-sets?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      setSavedSets(data.sets || []);
      if (data.stats) setStats(data.stats);
    } catch (err) {
      showError(err.message || "Failed to load saved MediUX sets");
    } finally {
      setLoadingSets(false);
    }
  }, [searchFilter, libraryFilter, sourceFilter, statusFilter, showError]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSavedSets();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchSavedSets]);

  const fetchLibraryItems = useCallback(async (queryText) => {
    setLoadingLibItems(true);
    try {
      const params = new URLSearchParams();
      if (queryText.trim()) params.set("q", queryText.trim());
      params.set("limit", "24");
      const res = await fetch(`${API_URL}/mediux/library-items?${params.toString()}`);
      const data = await res.json();
      if (res.ok && data.success) {
        setLibItems(data.items || []);
      }
    } catch {
      // Optional helper when media_export.db is empty
    } finally {
      setLoadingLibItems(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== "browser") return;
    const timer = setTimeout(() => {
      fetchLibraryItems(libQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [activeTab, libQuery, fetchLibraryItems]);

  const handleOpenInBrowser = (savedSet) => {
    setSelectedMediaMeta({
      tmdb_id: savedSet.tmdb_id || "",
      media_type: savedSet.media_type === "tv" ? "tv" : "movie",
      library_name: savedSet.library_name || "",
      folder_name: savedSet.folder_name || "",
      title: savedSet.title || savedSet.folder_name || "",
    });
    setBrowserInitialMode(savedSet.yaml_text ? "yaml" : "browse");
    setBrowserInitialYaml(savedSet.yaml_text || "");
    setBrowserSavedSetId(savedSet.id);
    setBrowserTitle(savedSet.title || "");
    setActiveTab("browser");
  };

  const handleNewImport = () => {
    setBrowserSavedSetId(null);
    setBrowserInitialYaml("");
    setBrowserTitle("");
    setActiveTab("browser");
  };

  const handleOpenYamlModal = (savedSet) => {
    setYamlModalSet(savedSet);
    setYamlModalText(savedSet.yaml_text || "");
    setYamlModalTitle(savedSet.title || "");
    setCopiedYaml(false);
  };

  const handleSaveModalYaml = async () => {
    if (!yamlModalSet) return;
    setSavingModalYaml(true);
    try {
      const res = await fetch(`${API_URL}/mediux/saved-sets/${yamlModalSet.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: yamlModalTitle.trim() || yamlModalSet.title,
          yaml_text: yamlModalText,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      showSuccess(t("mediux.yamlUpdated", "Updated saved MediUX YAML"));
      setYamlModalSet(null);
      fetchSavedSets();
    } catch (err) {
      showError(err.message || "Failed to update saved YAML");
    } finally {
      setSavingModalYaml(false);
    }
  };

  const handleCopyModalYaml = async () => {
    try {
      await navigator.clipboard.writeText(yamlModalText);
      setCopiedYaml(true);
      setTimeout(() => setCopiedYaml(false), 1800);
    } catch {
      showError("Could not copy YAML to clipboard");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`${API_URL}/mediux/saved-sets/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      showSuccess(t("mediux.deletedSet", "Removed MediUX entry"));
      setDeleteTarget(null);
      fetchSavedSets();
    } catch (err) {
      showError(err.message || "Failed to remove entry");
    }
  };

  const libraryOptions = useMemo(() => stats.libraries || [], [stats.libraries]);

  return (
    <WorkspaceShell>
      <WorkspaceControlBar
        icon={Layers}
        title={t("nav.mediux", "MediUX Sets")}
        subtitle={t(
          "mediuxPage.subtitle",
          "Save Kometa/MediUX YAMLs persistently and track which MediUX set is active on every movie or show."
        )}
        meta={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full border border-theme bg-theme-bg px-2.5 py-0.5 text-theme-text">
              <CheckCircle2 className="h-3 w-3 text-theme-primary" />
              {stats.applied} {t("mediuxPage.activeCount", "active")}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-theme bg-theme-bg px-2.5 py-0.5 text-theme-muted">
              <FileCode2 className="h-3 w-3" />
              {stats.drafts} {t("mediuxPage.savedDrafts", "saved YAMLs")}
            </span>
          </div>
        }
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("saved")}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                activeTab === "saved"
                  ? "bg-theme-primary text-white"
                  : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text"
              }`}
            >
              {t("mediuxPage.savedSetsTab", "Active & Saved Sets")} ({stats.total})
            </button>
            <button
              type="button"
              onClick={handleNewImport}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                activeTab === "browser"
                  ? "bg-theme-primary text-white"
                  : "bg-theme-bg border border-theme text-theme-text hover:border-theme-primary"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("mediuxPage.browseImportTab", "Browse & Import")}
            </button>
          </div>
        }
      />

      {activeTab === "saved" && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <WorkspaceCard padding="sm">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-theme-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder={t(
                    "mediuxPage.searchPlaceholder",
                    "Search by title, folder, creator, or TMDB ID..."
                  )}
                  className="w-full pl-9 pr-3 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                />
              </div>

              <select
                value={libraryFilter}
                onChange={(e) => setLibraryFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              >
                <option value="">{t("mediuxPage.allLibraries", "All Libraries")}</option>
                {libraryOptions.map((lib) => (
                  <option key={lib} value={lib}>
                    {lib}
                  </option>
                ))}
              </select>

              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              >
                <option value="">{t("mediuxPage.allSources", "All Sources")}</option>
                <option value="mediux_api">API Browser</option>
                <option value="mediux_yaml">YAML Import</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              >
                <option value="">{t("mediuxPage.allStatuses", "All Statuses")}</option>
                <option value="applied">{t("mediuxPage.statusActive", "Active")}</option>
                <option value="saved">{t("mediuxPage.statusDraft", "Saved YAML")}</option>
              </select>

              <button
                type="button"
                onClick={fetchSavedSets}
                disabled={loadingSets}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme hover:border-theme-primary rounded-lg text-xs text-theme-text flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingSets ? "animate-spin" : ""}`} />
                {t("common.refresh", "Refresh")}
              </button>
            </div>
          </WorkspaceCard>

          {/* Saved Sets Grid */}
          {loadingSets ? (
            <WorkspaceCard padding="md" className="flex items-center justify-center py-12 text-theme-muted text-sm gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              {t("common.loading", "Loading...")}
            </WorkspaceCard>
          ) : savedSets.length === 0 ? (
            <WorkspaceCard padding="md" className="text-center py-12 space-y-3">
              <Layers className="w-10 h-10 text-theme-muted mx-auto opacity-60" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-theme-text">
                  {t("mediuxPage.emptyTitle", "No saved or active MediUX sets yet")}
                </p>
                <p className="text-xs text-theme-muted max-w-md mx-auto">
                  {t(
                    "mediuxPage.emptyHint",
                    "Browse sets by TMDB ID or paste a MediUX / Kometa YAML snippet to save it permanently and track active sets per movie or show."
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={handleNewImport}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-theme-primary hover:bg-theme-primary-hover text-white rounded-lg text-xs font-medium"
              >
                <Plus className="w-4 h-4" />
                {t("mediuxPage.browseImportTab", "Browse & Import")}
              </button>
            </WorkspaceCard>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {savedSets.map((entry) => {
                const thumbItem =
                  (entry.items || []).find((i) => i.type === "poster") ||
                  (entry.items || [])[0];
                const isApplied = entry.status === "applied";
                const counts = entry.counts || {};
                return (
                  <WorkspaceCard key={entry.id} padding="sm" className="flex flex-col justify-between gap-3">
                    <div className="flex gap-3">
                      <div className="w-20 shrink-0 aspect-[2/3] bg-theme-bg rounded-md overflow-hidden border border-theme flex items-center justify-center">
                        {thumbItem?.url ? (
                          <img
                            src={`${API_URL}/mediux/image?url=${encodeURIComponent(thumbItem.thumb_url || thumbItem.url)}`}
                            alt={entry.title}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <FileCode2 className="w-6 h-6 text-theme-muted opacity-50" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-theme-text truncate" title={entry.title}>
                            {entry.title}
                          </h3>
                          <span
                            className={`shrink-0 px-2 py-0.5 text-[10px] rounded-full border font-medium ${
                              entry.source === "mediux_api"
                                ? "bg-blue-500/15 text-blue-300 border-blue-500/30"
                                : "bg-purple-500/15 text-purple-300 border-purple-500/30"
                            }`}
                          >
                            {entry.source === "mediux_api" ? "API" : "YAML"}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span
                            className={`px-2 py-0.5 rounded-full border font-medium ${
                              isApplied
                                ? entry.target === "assets"
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                  : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                                : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                            }`}
                          >
                            {isApplied
                              ? `Active (${entry.target === "assets" ? "assets" : "manualassets"})`
                              : "Saved YAML"}
                          </span>
                          {entry.tmdb_id && (
                            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted font-mono">
                              TMDB:{entry.tmdb_id}
                            </span>
                          )}
                        </div>

                        {(entry.library_name || entry.folder_name) && (
                          <p
                            className="text-xs text-theme-muted flex items-center gap-1 truncate"
                            title={`${entry.library_name} / ${entry.folder_name}`}
                          >
                            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {entry.library_name ? `${entry.library_name} / ` : ""}
                              {entry.folder_name}
                            </span>
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-theme-muted">
                          {entry.creator && (
                            <span className="flex items-center gap-1">
                              <User className="w-3 h-3" />
                              {entry.creator}
                            </span>
                          )}
                          {(entry.applied_at || entry.updated_at) && (
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {formatTimestamp(entry.applied_at || entry.updated_at)}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-1 pt-0.5 text-[10px]">
                          {counts.posters > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted">
                              {counts.posters} Poster
                            </span>
                          )}
                          {counts.backdrops > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted">
                              {counts.backdrops} Backdrop
                            </span>
                          )}
                          {counts.seasons > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted">
                              {counts.seasons} Season
                            </span>
                          )}
                          {counts.titlecards > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted">
                              {counts.titlecards} Titlecard
                            </span>
                          )}
                          {counts.square_arts > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted">
                              {counts.square_arts} Square
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-theme">
                      <button
                        type="button"
                        onClick={() => handleOpenYamlModal(entry)}
                        className="px-2.5 py-1 rounded-md border border-theme bg-theme-bg hover:border-theme-primary text-xs text-theme-text flex items-center gap-1"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        YAML
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenInBrowser(entry)}
                        className="px-2.5 py-1 rounded-md bg-theme-primary hover:bg-theme-primary-hover text-xs text-white flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {t("mediuxPage.openReapply", "Open / Re-Apply")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(entry)}
                        title={t("common.delete", "Delete")}
                        className="p-1.5 rounded-md border border-theme bg-theme-bg hover:border-red-500/50 text-theme-muted hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </WorkspaceCard>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === "browser" && (
        <div className="space-y-4">
          {/* Quick Library Media Picker */}
          <WorkspaceCard padding="sm" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-theme-text">
                  {t("mediuxPage.pickerTitle", "Pick Movie or Show from Library (Optional)")}
                </h3>
                <p className="text-[11px] text-theme-muted">
                  {t(
                    "mediuxPage.pickerHint",
                    "Select an exported library item to auto-fill Library, Folder Name, and TMDB ID, or enter them manually below."
                  )}
                </p>
              </div>
              {selectedMediaMeta.folder_name && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedMediaMeta({
                      tmdb_id: "",
                      media_type: "movie",
                      library_name: "",
                      folder_name: "",
                      title: "",
                    })
                  }
                  className="text-xs text-theme-muted hover:text-theme-text flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  {t("common.clear", "Clear selection")}
                </button>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-theme-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={libQuery}
                onChange={(e) => setLibQuery(e.target.value)}
                placeholder={t(
                  "mediuxPage.pickerSearch",
                  "Filter Plex / Jellyfin / Emby library items by title, folder, or TMDB ID..."
                )}
                className="w-full pl-9 pr-3 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              />
            </div>

            {loadingLibItems ? (
              <div className="flex items-center gap-2 text-xs text-theme-muted py-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {t("common.loading", "Loading...")}
              </div>
            ) : libItems.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                {libItems.map((item) => {
                  const isActive =
                    selectedMediaMeta.folder_name === item.folder_name &&
                    selectedMediaMeta.library_name === item.library_name;
                  return (
                    <button
                      key={`${item.library_name}-${item.folder_name}`}
                      type="button"
                      onClick={() =>
                        setSelectedMediaMeta({
                          tmdb_id: item.tmdb_id || "",
                          media_type: item.media_type === "tv" ? "tv" : "movie",
                          library_name: item.library_name || "",
                          folder_name: item.folder_name || "",
                          title: item.title || "",
                        })
                      }
                      className={`px-2.5 py-1 rounded-md border text-xs flex items-center gap-1.5 transition-colors ${
                        isActive
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-bg border-theme text-theme-text hover:border-theme-primary"
                      }`}
                    >
                      {item.media_type === "tv" ? (
                        <Tv className="w-3 h-3 shrink-0" />
                      ) : (
                        <Film className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate max-w-[200px]">
                        {item.title}
                        {item.year ? ` (${item.year})` : ""}
                      </span>
                      {item.library_name && (
                        <span className="text-[10px] opacity-75">[{item.library_name}]</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-theme-muted">
                {t(
                  "mediuxPage.noLibraryExport",
                  "No matching items in Media Server Export cache — you can enter Library, Folder Name, and TMDB ID directly below."
                )}
              </p>
            )}
          </WorkspaceCard>

          <WorkspaceCard padding="md">
            <MediuxSetBrowser
              metadata={selectedMediaMeta}
              initialMode={browserInitialMode}
              initialYamlText={browserInitialYaml}
              initialSavedSetId={browserSavedSetId}
              initialTitle={browserTitle}
              onSavedSetChange={() => fetchSavedSets()}
            />
          </WorkspaceCard>
        </div>
      )}

      {/* YAML View / Edit Modal */}
      {yamlModalSet && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-theme-card border border-theme rounded-xl max-w-3xl w-full p-4 sm:p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-theme-text flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-theme-primary" />
                {t("mediuxPage.yamlModalTitle", "Saved MediUX YAML")}
              </h3>
              <button
                type="button"
                onClick={() => setYamlModalSet(null)}
                className="p-1 rounded-lg hover:bg-theme-hover text-theme-muted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-theme-muted mb-1">
                {t("mediuxPage.setTitleLabel", "Name / Label")}
              </label>
              <input
                type="text"
                value={yamlModalTitle}
                onChange={(e) => setYamlModalTitle(e.target.value)}
                className="w-full px-3 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              />
            </div>

            <textarea
              rows={12}
              value={yamlModalText}
              onChange={(e) => setYamlModalText(e.target.value)}
              className="w-full px-3 py-2 bg-theme-bg border border-theme rounded-lg text-xs font-mono text-theme-text"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopyModalYaml}
                className="px-3 py-1.5 rounded-lg border border-theme bg-theme-bg hover:border-theme-primary text-xs text-theme-text flex items-center gap-1.5"
              >
                {copiedYaml ? (
                  <Check className="w-3.5 h-3.5 text-green-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedYaml ? t("common.copied", "Copied!") : t("common.copy", "Copy YAML")}
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setYamlModalSet(null)}
                  className="px-3 py-1.5 rounded-lg border border-theme bg-theme-bg text-xs text-theme-muted hover:text-theme-text"
                >
                  {t("common.cancel", "Cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleSaveModalYaml}
                  disabled={savingModalYaml}
                  className="px-4 py-1.5 rounded-lg bg-theme-primary hover:bg-theme-primary-hover text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  {savingModalYaml ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  {t("common.save", "Save")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title={t("mediuxPage.confirmDeleteTitle", "Delete MediUX Set Record?")}
        message={t("mediuxPage.confirmDeleteMessage", {
          title: deleteTarget?.title || "",
          defaultValue: `Remove "${deleteTarget?.title || ""}" from saved MediUX sets? Files already written to disk will not be deleted.`,
        })}
        confirmText={t("common.delete", "Delete")}
        type="warning"
      />
    </WorkspaceShell>
  );
}
