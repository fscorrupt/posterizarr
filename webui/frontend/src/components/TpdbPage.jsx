import React, { useEffect, useState, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Archive,
  Search,
  RefreshCw,
  Trash2,
  Plus,
  FolderOpen,
  User,
  Clock,
  Loader2,
  Film,
  Tv,
  CheckCircle2,
} from "lucide-react";
import { useToast } from "../context/ToastContext";
import ConfirmDialog from "./ConfirmDialog";
import TpdbZipImporter from "./TpdbZipImporter";
import WorkspaceHeader from "./WorkspaceHeader";

const API_URL = "/api";

function formatTimestamp(ts) {
  if (!ts) return "";
  try {
    return new Date(ts * 1000).toLocaleString();
  } catch {
    return "";
  }
}

export default function TpdbPage() {
  const { t } = useTranslation();
  const { showSuccess, showError } = useToast();

  const [activeTab, setActiveTab] = useState("import"); // "import" | "history"

  const [historySets, setHistorySets] = useState([]);
  const [stats, setStats] = useState({ total: 0, libraries: [] });
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [searchFilter, setSearchFilter] = useState("");
  const [libraryFilter, setLibraryFilter] = useState("");

  // Library media picker state
  const [libQuery, setLibQuery] = useState("");
  const [libItems, setLibItems] = useState([]);
  const [loadingLibItems, setLoadingLibItems] = useState(false);

  const [selectedMediaMeta, setSelectedMediaMeta] = useState({
    tmdb_id: "",
    media_type: "movie",
    library_name: "",
    folder_name: "",
    title: "",
  });

  const [deleteTarget, setDeleteTarget] = useState(null);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const params = new URLSearchParams();
      if (searchFilter.trim()) params.set("search", searchFilter.trim());
      if (libraryFilter) params.set("library", libraryFilter);
      const qs = params.toString();
      const res = await fetch(qs ? `${API_URL}/tpdb/history?${qs}` : `${API_URL}/tpdb/history`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      setHistorySets(data.sets || []);
      if (data.stats) setStats(data.stats);
    } catch (err) {
      showError(err.message || "Failed to load TPDb import history");
    } finally {
      setLoadingHistory(false);
    }
  }, [searchFilter, libraryFilter, showError]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchHistory();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchHistory]);

  const fetchLibraryItems = useCallback(async (queryText) => {
    setLoadingLibItems(true);
    try {
      const params = new URLSearchParams();
      if (queryText.trim()) params.set("q", queryText.trim());
      params.set("limit", "24");
      const res = await fetch(`${API_URL}/tpdb/library-items?${params.toString()}`);
      const data = await res.json();
      if (res.ok && data.success) {
        setLibItems(data.items || []);
      }
    } catch {
      // Optional media server export cache
    } finally {
      setLoadingLibItems(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== "import") return;
    const timer = setTimeout(() => {
      fetchLibraryItems(libQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [activeTab, libQuery, fetchLibraryItems]);

  const handleSelectLibraryItem = (item) => {
    setSelectedMediaMeta({
      tmdb_id: item.tmdb_id || "",
      media_type: item.media_type === "tv" ? "tv" : "movie",
      library_name: item.library_name || "",
      folder_name: item.folder_name || "",
      title: item.title || "",
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`${API_URL}/tpdb/history/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      showSuccess(t("tpdbPage.historyDeleted", "Removed entry from TPDb import history"));
      setDeleteTarget(null);
      fetchHistory();
    } catch (err) {
      showError(err.message || "Failed to remove entry");
    }
  };

  const libraryOptions = useMemo(() => stats.libraries || [], [stats.libraries]);

  const libraryPickerSlot = (
    <div className="bg-theme-card border border-theme rounded-xl p-3 space-y-2 min-w-0 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-theme-text">
          {t("tpdbPage.pickMediaTitle", "1. Pick Target Movie / Show (optional)")}
        </span>
        <span className="text-[11px] text-theme-muted">
          {t("tpdbPage.pickMediaHint", "Auto-fills Library & Folder from export cache")}
        </span>
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          id="tpdb-library-picker-search"
          name="tpdbLibraryPickerSearch"
          type="text"
          value={libQuery}
          onChange={(e) => setLibQuery(e.target.value)}
          placeholder={t(
            "tpdbPage.searchLibraryPlaceholder",
            "Search your Plex / Jellyfin / Emby library by title..."
          )}
          className="w-full pl-8 pr-8 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
        />
        {loadingLibItems && (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-theme-muted absolute right-2.5 top-1/2 -translate-y-1/2" />
        )}
      </div>

      {libItems.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
          {libItems.map((item, idx) => {
            const active =
              selectedMediaMeta.folder_name === item.folder_name &&
              selectedMediaMeta.library_name === item.library_name;
            return (
              <button
                key={`${item.library_name}-${item.folder_name}-${idx}`}
                type="button"
                onClick={() => handleSelectLibraryItem(item)}
                title={`${item.title}${item.year ? ` (${item.year})` : ""} • ${item.library_name}`}
                className={`px-2 py-1 rounded-md border text-[11px] flex items-center gap-1.5 transition-colors max-w-full ${
                  active
                    ? "bg-theme-primary/20 border-theme-primary text-theme-text font-medium"
                    : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:border-theme-primary/50"
                }`}
              >
                {item.media_type === "tv" ? (
                  <Tv className="w-3 h-3 text-emerald-400 shrink-0" />
                ) : (
                  <Film className="w-3 h-3 text-blue-400 shrink-0" />
                )}
                <span className="truncate max-w-[170px]">
                  {item.title}
                  {item.year ? ` (${item.year})` : ""}
                </span>
                {item.library_name && (
                  <span className="text-[10px] opacity-75 shrink-0">[{item.library_name}]</span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] text-theme-muted">
          {t(
            "tpdbPage.noLibraryExport",
            "No matching items in Media Server Export cache — Library & Folder are auto-detected from your ZIP."
          )}
        </p>
      )}
    </div>
  );

  return (
    <div className="workspace-page space-y-4">
      <WorkspaceHeader
        icon={Archive}
        title={t("nav.tpdbImport", "TPDb / ZIP Import")}
        subtitle={t(
          "tpdbPage.subtitle",
          "Import official ThePosterDB set ZIP downloads or custom artwork archives — zero scraping, full preview & EXIF/overlay support."
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-theme bg-theme-bg px-2.5 py-1 text-xs text-theme-text">
            <CheckCircle2 className="h-3.5 w-3.5 text-theme-primary" />
            {stats.total} {t("tpdbPage.importedCount", "imported")}
          </span>

          <button
            type="button"
            onClick={() => setActiveTab("import")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
              activeTab === "import"
                ? "bg-theme-primary text-white"
                : "bg-theme-card border border-theme text-theme-text hover:border-theme-primary"
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            {t("tpdbPage.importTab", "Import ZIP")}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("history")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              activeTab === "history"
                ? "bg-theme-primary text-white"
                : "bg-theme-card border border-theme text-theme-muted hover:text-theme-text"
            }`}
          >
            {t("tpdbPage.historyTab", "Import History")} ({stats.total})
          </button>
        </div>
      </WorkspaceHeader>

      {activeTab === "import" && (
        <TpdbZipImporter
          metadata={selectedMediaMeta}
          headerSlot={libraryPickerSlot}
          onImportApplied={() => fetchHistory()}
        />
      )}

      {activeTab === "history" && (
        <div className="space-y-4">
          <div className="bg-theme-card rounded-xl shadow-sm border border-theme p-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-theme-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="tpdb-history-search"
                  name="tpdbHistorySearch"
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder={t(
                    "tpdbPage.searchPlaceholder",
                    "Search by title, folder, or creator..."
                  )}
                  className="w-full pl-9 pr-3 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
                />
              </div>

              <select
                id="tpdb-history-library-filter"
                name="tpdbHistoryLibraryFilter"
                value={libraryFilter}
                onChange={(e) => setLibraryFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text"
              >
                <option value="">{t("tpdbPage.allLibraries", "All Libraries")}</option>
                {libraryOptions.map((lib) => (
                  <option key={lib} value={lib}>
                    {lib}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={fetchHistory}
                className="px-3 py-1.5 bg-theme-bg border border-theme hover:border-theme-primary rounded-lg text-xs text-theme-text flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? "animate-spin" : ""}`} />
                {t("common.refresh", "Refresh")}
              </button>
            </div>
          </div>

          {loadingHistory && historySets.length === 0 ? (
            <div className="py-12 flex items-center justify-center text-theme-muted text-sm gap-2">
              <Loader2 className="w-5 h-5 animate-spin" />
              {t("common.loading", "Loading...")}
            </div>
          ) : historySets.length === 0 ? (
            <div className="bg-theme-card rounded-xl border border-theme p-8 text-center space-y-3">
              <Archive className="w-10 h-10 text-theme-muted mx-auto opacity-50" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-theme-text">
                  {t("tpdbPage.emptyTitle", "No TPDb ZIP imports recorded yet")}
                </p>
                <p className="text-xs text-theme-muted max-w-md mx-auto">
                  {t(
                    "tpdbPage.emptyHint",
                    "Upload a ThePosterDB set .zip file in the Import ZIP tab to preview and apply artwork."
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("import")}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-theme-primary hover:bg-theme-primary-hover text-white rounded-lg text-xs font-medium"
              >
                <Plus className="w-4 h-4" />
                {t("tpdbPage.importTab", "Import ZIP")}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {historySets.map((entry) => {
                const counts = entry.counts || {};
                return (
                  <div
                    key={entry.id}
                    className="bg-theme-card rounded-xl shadow-sm border border-theme p-3.5 flex flex-col justify-between gap-3 min-w-0"
                  >
                    <div className="flex gap-3 min-w-0">
                      <div className="w-16 shrink-0 aspect-[2/3] bg-theme-bg rounded-md overflow-hidden border border-theme flex items-center justify-center">
                        <Archive className="w-6 h-6 text-amber-300/75" />
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-theme-text truncate" title={entry.title}>
                            {entry.title}
                          </h3>
                          <span className="shrink-0 px-2 py-0.5 text-[10px] rounded-full border font-medium bg-amber-500/15 text-amber-300 border-amber-500/30">
                            TPDb / ZIP
                          </span>
                        </div>

                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] rounded-full border font-medium ${
                            entry.target === "assets"
                              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                              : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                          }`}
                        >
                          {entry.target === "assets" ? "assets (EXIF)" : "manualassets"}
                        </span>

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

                    <div className="flex items-center justify-end pt-2 border-t border-theme">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(entry)}
                        title={t("common.delete", "Delete")}
                        className="px-2.5 py-1 rounded-md border border-theme bg-theme-bg hover:border-red-500/50 text-xs text-theme-muted hover:text-red-400 flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {t("common.delete", "Delete")}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title={t("tpdbPage.deleteTitle", "Remove TPDb Import Entry")}
        message={t("tpdbPage.deleteMessage", {
          title: deleteTarget?.title || "",
          defaultValue: `Remove "${deleteTarget?.title || ""}" from TPDb import history? Local files in assets/manualassets will not be deleted.`,
        })}
        confirmText={t("common.delete", "Delete")}
        type="danger"
      />
    </div>
  );
}
