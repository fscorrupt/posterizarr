import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useToast } from "../context/ToastContext";
import {
  RefreshCw,
  Loader2,
  Film,
  Tv,
  ChevronLeft,
  ChevronRight,
  Download,
  Calendar,
  X,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  MoreVertical,
  Activity,
  FolderSearch,
  Trash2,
  RotateCcw
} from "lucide-react";
import {
  formatDateToLocale,
} from "../utils/timeUtils";
import ScrollToButtons from "./ScrollToButtons";
import {
  WorkspaceShell,
  WorkspaceControlBar,
  WorkspaceCard,
  WorkspaceTabs,
  WorkspaceActionButton,
  useResizableColumns,
  ColumnResizeHandle
} from "./workspace";

const API_URL = "/api";
const API_PREFIX = "plex-export";

const LIBRARY_DEFAULT_WIDTHS = {
  title: 280,
  year: 82,
  library_name: 150,
  resolution: 105,
  rating_key: 120,
  labels: 180,
  external_ids: 170,
  actions: 74,
};

const LIBRARY_MIN_WIDTHS = {
  title: 140,
  year: 64,
  library_name: 90,
  resolution: 80,
  rating_key: 80,
  labels: 90,
  external_ids: 110,
  actions: 64,
};

const EPISODES_DEFAULT_WIDTHS = {
  show_name: 280,
  season_number: 92,
  episodes: 96,
  library_name: 160,
  tvdbid: 170,
  actions: 74,
};

const EPISODES_MIN_WIDTHS = {
  show_name: 140,
  season_number: 70,
  episodes: 70,
  library_name: 90,
  tvdbid: 110,
  actions: 64,
};

// Sub-components defined OUTSIDE to prevent focus loss

const SortIcon = ({ sortConfig, columnKey }) => {
  if (sortConfig.key !== columnKey) return <ArrowUpDown className="w-3 h-3 text-theme-muted opacity-30 shrink-0" />;
  return sortConfig.direction === "asc"
    ? <ArrowUp className="w-3 h-3 text-theme-primary shrink-0" />
    : <ArrowDown className="w-3 h-3 text-theme-primary shrink-0" />;
};

const HeaderCell = ({
  label,
  columnKey,
  className = "",
  sortConfig,
  columnFilters,
  onSort,
  onFilterChange,
  activeColumn,
  onResizeStart,
  onResetColumn,
  t
}) => (
  <th className={`relative py-2 px-3 text-left align-top ${className}`}>
    <div className="flex flex-col gap-1.5 min-w-0">
      <button
        type="button"
        onClick={() => onSort(columnKey)}
        className="flex items-center gap-1 text-[10px] font-bold text-theme-text hover:text-theme-primary transition-colors uppercase tracking-wider min-w-0 w-full text-left"
        title={label}
      >
        <span className="truncate">{label}</span>
        <SortIcon sortConfig={sortConfig} columnKey={columnKey} />
      </button>
      <div className="relative">
        <input
          type="text"
          placeholder={t("common.filter", "Filter") + "..."}
          value={columnFilters[columnKey] || ""}
          onChange={(e) => onFilterChange(columnKey, e.target.value)}
          className="w-full px-2 py-1 text-[11px] bg-theme-bg border border-theme rounded focus:border-theme-primary focus:outline-none text-theme-text"
        />
        {columnFilters[columnKey] && (
          <button
            type="button"
            onClick={() => onFilterChange(columnKey, "")}
            className="absolute right-1 top-1/2 -translate-y-1/2 text-theme-muted hover:text-red-400"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
    <ColumnResizeHandle
      columnKey={columnKey}
      activeColumn={activeColumn}
      onResizeStart={onResizeStart}
      onResetColumn={onResetColumn}
    />
  </th>
);

// Custom Header for External IDs
const ExternalIdsHeader = ({
  columnFilters,
  onFilterChange,
  className = "",
  activeColumn,
  onResizeStart,
  onResetColumn,
  t
}) => (
  <th className={`relative py-2 px-3 text-left align-top ${className}`}>
    <div className="flex flex-col gap-1.5 min-w-0">
      <div
        className="text-[10px] font-bold text-theme-text uppercase tracking-wider flex items-center gap-1 h-[15px] min-w-0"
        title={t("plexExport.externalIds", "External IDs")}
      >
        <span className="truncate">{t("plexExport.externalIds", "External IDs")}</span>
      </div>
      <div className="relative">
        <input
          type="text"
          placeholder="tmdb/imdb/tvdb..."
          value={columnFilters["external_ids"] || ""}
          onChange={(e) => onFilterChange("external_ids", e.target.value)}
          className="w-full px-2 py-1 text-[11px] bg-theme-bg border border-theme rounded focus:border-theme-primary focus:outline-none text-theme-text"
        />
        {columnFilters["external_ids"] && (
          <button
            type="button"
            onClick={() => onFilterChange("external_ids", "")}
            className="absolute right-1 top-1/2 -translate-y-1/2 text-theme-muted hover:text-red-400"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
    <ColumnResizeHandle
      columnKey="external_ids"
      activeColumn={activeColumn}
      onResizeStart={onResizeStart}
      onResetColumn={onResetColumn}
    />
  </th>
);

// Action Menu Component
const ActionMenu = ({ item, onAction, t }) => {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        className="p-1.5 rounded-md hover:bg-theme-hover text-theme-muted hover:text-theme-primary transition-colors"
        title="Actions"
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-1 w-52 bg-theme-card border border-theme rounded-lg shadow-xl z-50 overflow-hidden">
          <div className="py-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
                onAction("refresh_item", item);
              }}
              className="w-full text-left px-3 py-2 text-xs text-theme-text hover:bg-theme-hover flex items-center gap-2"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t("plexActions.refreshMetadata", "Refresh Metadata")}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
                onAction("analyze_item", item);
              }}
              className="w-full text-left px-3 py-2 text-xs text-theme-text hover:bg-theme-hover flex items-center gap-2"
            >
              <Activity className="w-3.5 h-3.5" />
              {t("plexActions.analyzeItem", "Analyze Item")}
            </button>

            <div className="border-t border-theme my-1" />

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
                onAction("scan_library", item);
              }}
              className="w-full text-left px-3 py-2 text-xs text-theme-text hover:bg-theme-hover flex items-center gap-2"
            >
              <FolderSearch className="w-3.5 h-3.5" />
              {t("plexActions.scanLibrary", "Scan Library")}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
                onAction("empty_trash", item);
              }}
              className="w-full text-left px-3 py-2 text-xs hover:bg-theme-hover flex items-center gap-2 text-red-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t("plexActions.emptyTrash", "Empty Trash")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const Badge = ({ children, color = "primary", className = "" }) => {
    const colors = {
        primary: "bg-theme-hover text-theme-primary border-theme-primary",
        blue: "bg-blue-500/15 text-blue-400 border-blue-500/30",
        green: "bg-green-500/15 text-green-400 border-green-500/30",
        yellow: "bg-amber-500/15 text-amber-400 border-amber-500/30",
        purple: "bg-purple-500/15 text-purple-400 border-purple-500/30",
    };
    return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${colors[color] || colors.primary} ${className}`}>
            {children}
        </span>
    );
};

function DetailRow({ label, value, multiline = false, monospace = false, nested = false }) {
  if (!value) return null;
  return (
    <div className={`flex flex-col ${!nested && "sm:flex-row sm:items-start"} gap-1 sm:gap-2`}>
      <span className={`text-xs font-semibold text-theme-muted uppercase tracking-wider ${!nested && "sm:min-w-[120px] sm:pt-0.5"}`}>
        {label}:
      </span>
      <span
        className={`text-sm text-theme-text flex-1 break-words ${
          multiline ? "whitespace-pre-wrap" : ""
        } ${
          monospace ? "font-mono text-xs bg-theme-hover/50 px-2 py-1 rounded border border-theme/30" : ""
        }`}
      >
        {multiline ? value.replace(/;/g, "\n") : value}
      </span>
    </div>
  );
}

// Helper to safely format DB dates
const formatDbDate = (dateStr) => {
    if (!dateStr) return "-";
    // Replace space with T to ensure ISO format for consistent parsing
    const isoStr = dateStr.replace(" ", "T");
    return formatDateToLocale(isoStr);
};

// Main Component

function PlexExport() {
  const { t } = useTranslation();
  const { showSuccess, showInfo } = useToast();

  // Data State
  const [statistics, setStatistics] = useState(null);
  const [libraryData, setLibraryData] = useState([]);
  const [episodeData, setEpisodeData] = useState([]);
  const [runs, setRuns] = useState([]);
  const [selectedRun, setSelectedRun] = useState(null);

  // UI State
  const [activeTab, setActiveTab] = useState("library");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [importing, setImporting] = useState(false);

  // Library specific filters
  const [libraryTypeFilter, setLibraryTypeFilter] = useState("all"); // 'all', 'movie', 'show'
  const [libraryNameFilter, setLibraryNameFilter] = useState("all"); // 'all' or specific library name

  // Filter/Sort/Pagination State
  const [globalSearch, setGlobalSearch] = useState("");
  const [columnFilters, setColumnFilters] = useState({});
  const [sortConfig, setSortConfig] = useState({ key: "title", direction: "asc" });
  const [currentPage, setCurrentPage] = useState(0);
  const [itemsPerPage, setItemsPerPage] = useState(50);

  // Modal State
  const [selectedItem, setSelectedItem] = useState(null);
  const [showDetailModal, setShowDetailModal] = useState(false);

  // Resizable Table Columns
  const libraryCols = useResizableColumns("plex_export_cols_library_v1", LIBRARY_DEFAULT_WIDTHS, {
    minWidths: LIBRARY_MIN_WIDTHS,
  });
  const episodeCols = useResizableColumns("plex_export_cols_episodes_v1", EPISODES_DEFAULT_WIDTHS, {
    minWidths: EPISODES_MIN_WIDTHS,
  });
  const activeCols = activeTab === "library" ? libraryCols : episodeCols;

  // -- Actions --

  const closeDetailModal = () => {
    setShowDetailModal(false);
    setSelectedItem(null);
  };

  // Plex Actions Handler
  const handlePlexAction = async (action, item) => {
    showInfo(t("plexActions.actionStarted", "Sending command to Plex..."), 2000);

    try {
      const response = await fetch(`${API_URL}/plex/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: action,
          rating_key: item.rating_key || item.media_id,
          library_name: item.library_name
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        showSuccess(data.message, 3000);
      } else {
        showInfo(`Error: ${data.detail || "Action failed"}`, 4000);
      }
    } catch (error) {
      console.error("Action error:", error);
      showInfo("Failed to connect to backend", 3000);
    }
  };

  const fetchStatistics = async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const response = await fetch(`${API_URL}/${API_PREFIX}/statistics`);
      const data = await response.json();
      if (data.success) setStatistics(data.statistics);
    } catch (error) {
      console.error("Error fetching statistics:", error);
    } finally {
      if (!silent) setRefreshing(false);
    }
  };

  const fetchRuns = async (autoSelectLatest = false) => {
    try {
      const response = await fetch(`${API_URL}/${API_PREFIX}/runs`);
      const data = await response.json();
      if (data.success) {
        setRuns(data.runs);
        if (data.runs.length > 0) {
          const latestRun = data.runs[0];
          if (!selectedRun || autoSelectLatest || selectedRun !== latestRun) {
            setSelectedRun(latestRun);
          }
        }
      }
    } catch (error) {
      console.error("Error fetching runs:", error);
    }
  };

  const fetchData = async (endpoint, runTimestamp, setter) => {
    try {
      const url = runTimestamp
        ? `${API_URL}/${API_PREFIX}/${endpoint}?run_timestamp=${encodeURIComponent(runTimestamp)}`
        : `${API_URL}/${API_PREFIX}/${endpoint}`;
      const response = await fetch(url);
      const data = await response.json();
      if (data.success) setter(data.data);
    } catch (error) {
      console.error(`Error fetching ${endpoint} data:`, error);
    }
  };

  const importCSVs = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const response = await fetch(`${API_URL}/${API_PREFIX}/import`, { method: "POST" });
      const data = await response.json();
      if (data.success) {
        if (data.already_imported) {
          showInfo(t("plexExport.alreadyImported", "Data already imported"), 3000);
        } else {
          showSuccess(t("plexExport.importSuccess", "Import successful"), 3000);
        }
        await fetchStatistics(true);
        await fetchRuns();
      }
    } catch (error) {
      console.error("Error importing CSVs:", error);
    } finally {
      setTimeout(() => setImporting(false), 500);
    }
  };

  // -- Effects --

  useEffect(() => {
    const loadInitialData = async () => {
      setLoading(true);
      await Promise.all([fetchStatistics(true), fetchRuns()]);
      setLoading(false);
    };
    loadInitialData();
  }, []);

  useEffect(() => {
    if (selectedRun) {
      fetchData("library", selectedRun, setLibraryData);
      fetchData("episodes", selectedRun, setEpisodeData);
    }
  }, [selectedRun]);

  useEffect(() => {
    const interval = setInterval(async () => {
      await fetchStatistics(true);
      await fetchRuns(true);
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  // -- Logic --

  const handleSort = (key) => {
    let direction = "asc";
    if (sortConfig.key === key && sortConfig.direction === "asc") {
      direction = "desc";
    }
    setSortConfig({ key, direction });
  };

  const handleColumnFilterChange = (key, value) => {
    setColumnFilters((prev) => ({
      ...prev,
      [key]: value,
    }));
    setCurrentPage(0);
  };

  // Helper to get unique library names for the filter pills
  const getUniqueLibraryNames = () => {
    const data = activeTab === "library" ? libraryData : episodeData;
    let filteredForLibraryNames = data;

    if (activeTab === "library" && libraryTypeFilter !== "all") {
      filteredForLibraryNames = data.filter(
        (item) => (item.library_type || "").toLowerCase() === libraryTypeFilter
      );
    }

    const names = [
      ...new Set(filteredForLibraryNames.map((item) => item.library_name)),
    ].filter(Boolean);
    return names.sort();
  };

  const processedData = useMemo(() => {
    let data = activeTab === "library" ? libraryData : episodeData;

    // 0. Apply high-level Library Filters (Pills) first
    if (activeTab === "library" && libraryTypeFilter !== "all") {
      data = data.filter((item) => (item.library_type || "").toLowerCase() === libraryTypeFilter);
    }
    if (libraryNameFilter !== "all") {
      data = data.filter((item) => item.library_name === libraryNameFilter);
    }

    // 1. Global Search
    if (globalSearch) {
      const lowerSearch = globalSearch.toLowerCase();
      data = data.filter((item) =>
        Object.values(item).some(
          (val) => val && String(val).toLowerCase().includes(lowerSearch)
        )
      );
    }

    // 2. Column Filters
    Object.keys(columnFilters).forEach((key) => {
      const filterValue = columnFilters[key].toLowerCase();
      if (filterValue) {
        data = data.filter((item) => {
          // Special handling for External IDs
          if (key === "external_ids") {
            const combinedIds = [
              item.tmdbid ? `tmdb:${item.tmdbid}` : "",
              item.tmdbid ? `${item.tmdbid}` : "",
              item.imdbid ? `imdb:${item.imdbid}` : "",
              item.imdbid ? `${item.imdbid}` : "",
              item.tvdbid ? `tvdb:${item.tvdbid}` : "",
              item.tvdbid ? `${item.tvdbid}` : "",
            ].join(" ").toLowerCase();
            return combinedIds.includes(filterValue);
          }
          // Special handling for Season Number
          if (key === "season_number") {
            const displayValue = `s${item.season_number}`;
            return displayValue.toLowerCase().includes(filterValue);
          }
          // Special handling for Episodes Count
          if (key === "episodes") {
            const count = item.episodes ? String(item.episodes.split(",").length) : "0";
            return count.includes(filterValue);
          }

          const itemValue = item[key];
          return itemValue && String(itemValue).toLowerCase().includes(filterValue);
        });
      }
    });

    // 3. Sorting
    if (sortConfig.key) {
      data = [...data].sort((a, b) => {
        const aValue = a[sortConfig.key];
        const bValue = b[sortConfig.key];

        // Specific handling for NUMERIC IDs
        if (["rating_key", "season_number", "year", "media_id"].includes(sortConfig.key)) {
             const numA = parseFloat(aValue) || 0;
             const numB = parseFloat(bValue) || 0;
             if (numA !== numB) {
                 return sortConfig.direction === "asc" ? numA - numB : numB - numA;
             }
        }

        // Fallback to string comparison
        const strA = String(aValue || "").toLowerCase();
        const strB = String(bValue || "").toLowerCase();

        // Check if string is actually numeric (e.g. "123")
        const aNum = parseFloat(strA);
        const bNum = parseFloat(strB);

        if (!isNaN(aNum) && !isNaN(bNum) && !strA.includes(" ") && !strB.includes(" ")) {
            return sortConfig.direction === "asc" ? aNum - bNum : bNum - aNum;
        }

        if (strA < strB) return sortConfig.direction === "asc" ? -1 : 1;
        if (strA > strB) return sortConfig.direction === "asc" ? 1 : -1;
        return 0;
      });
    }
    return data;
  }, [activeTab, libraryData, episodeData, globalSearch, columnFilters, sortConfig, libraryTypeFilter, libraryNameFilter]);

  const totalItems = processedData.length;
  const totalPages = itemsPerPage === "all" ? 1 : Math.ceil(totalItems / itemsPerPage);
  const paginatedData = itemsPerPage === "all"
    ? processedData
    : processedData.slice(currentPage * itemsPerPage, (currentPage + 1) * itemsPerPage);

  const handlePageChange = (newPage) => {
    if (newPage >= 0 && newPage < totalPages) setCurrentPage(newPage);
  };

  const getTotalEpisodeCount = () => {
    return episodeData.reduce((total, item) => {
      const episodeCount = item.episodes?.split(",").length || 0;
      return total + episodeCount;
    }, 0);
  };

  // Helper props
  const headerProps = (label, key, className = "") => ({
    label,
    columnKey: key,
    className,
    sortConfig,
    columnFilters,
    onSort: handleSort,
    onFilterChange: handleColumnFilterChange,
    activeColumn: activeCols.activeColumn,
    onResizeStart: activeCols.startResize,
    onResetColumn: activeCols.resetColumn,
    t // Pass t
  });

  if (loading) {
    return (
      <WorkspaceShell>
        <div className="flex items-center justify-center py-20">
          <div className="text-center">
            <Loader2 className="w-8 h-8 animate-spin text-theme-primary mx-auto mb-3" />
            <p className="text-xs text-theme-muted">{t("mediaServerExport.loading", "Loading export history...")}</p>
          </div>
        </div>
      </WorkspaceShell>
    );
  }

  const hasActiveFilter = Boolean(globalSearch || Object.values(columnFilters).some(Boolean));
  const uniqueLibraries = getUniqueLibraryNames();

  return (
    <WorkspaceShell>
      <ScrollToButtons />

      {/* Top Control Bar with Inline KPIs & Server Switcher */}
      <WorkspaceControlBar
        icon={Film}
        title="Plex Library Data"
        meta={
          statistics ? (
            <>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-[11px] text-theme-muted">
                <Film className="w-3 h-3 text-blue-400 shrink-0" />
                <span>{t("plexExport.libraryRecords", "Library Records")}:</span>
                <span className="font-mono font-semibold text-theme-text">
                  {statistics.latest_run_library_count || 0}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-[11px] text-theme-muted">
                <Tv className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>{t("plexExport.episodeRecords", "Episode Records")}:</span>
                <span className="font-mono font-semibold text-theme-text">
                  {statistics.latest_run_total_episodes || 0}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-[11px] text-theme-muted">
                <Calendar className="w-3 h-3 shrink-0" />
                <span>{t("plexExport.latestRun", "Latest Run")}:</span>
                <span className="font-mono text-theme-text">
                  {statistics.latest_run ? formatDateToLocale(statistics.latest_run) : t("plexExport.noData", "No data")}
                </span>
              </span>
            </>
          ) : null
        }
        actions={
          <>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-theme-bg border border-theme gap-0.5">
              <Link
                to="/media-server-export/plex"
                className="px-2.5 py-1 rounded-md text-xs font-semibold bg-theme-primary text-white shadow-sm"
              >
                Plex
              </Link>
              <Link
                to="/media-server-export/jellyfin-emby"
                className="px-2.5 py-1 rounded-md text-xs font-medium text-theme-muted hover:text-theme-text hover:bg-theme-hover transition-colors"
              >
                Jellyfin & Emby
              </Link>
            </div>

            <WorkspaceActionButton
              onClick={async () => {
                setRefreshing(true);
                await fetchStatistics(true);
                await fetchRuns();
                setTimeout(() => setRefreshing(false), 500);
              }}
              disabled={refreshing}
            >
              <RefreshCw className={`w-3.5 h-3.5 text-theme-primary ${refreshing ? "animate-spin" : ""}`} />
              <span>{t("plexExport.refresh", "Refresh")}</span>
            </WorkspaceActionButton>

            <WorkspaceActionButton
              onClick={importCSVs}
              disabled={importing}
              variant="primary"
            >
              <Download className={`w-3.5 h-3.5 ${importing ? "animate-bounce" : ""}`} />
              <span>{importing ? t("plexExport.importing", "Importing...") : t("plexExport.import", "Import")}</span>
            </WorkspaceActionButton>
          </>
        }
      />

      {/* Main Data Card */}
      <WorkspaceCard
        padding="none"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-theme-muted">
              <span>
                {t("plexExport.showing", "Showing")}{" "}
                <strong className="font-mono text-theme-text">
                  {paginatedData.length > 0 ? currentPage * (itemsPerPage === "all" ? totalItems : itemsPerPage) + 1 : 0}-
                  {itemsPerPage === "all" ? totalItems : Math.min((currentPage + 1) * itemsPerPage, totalItems)}
                </strong>{" "}
                {t("plexExport.of", "of")}{" "}
                <strong className="font-mono text-theme-text">{totalItems}</strong>
              </span>

              <div className="flex items-center gap-1.5">
                <span>Rows:</span>
                <select
                  value={itemsPerPage}
                  onChange={(e) => {
                    const val = e.target.value;
                    setItemsPerPage(val === "all" ? "all" : Number(val));
                    setCurrentPage(0);
                  }}
                  className="bg-theme-bg border border-theme rounded px-1.5 py-0.5 text-[11px] font-mono text-theme-text focus:border-theme-primary outline-none"
                >
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={500}>500</option>
                  <option value="all">All</option>
                </select>
              </div>
            </div>

            {itemsPerPage !== "all" && totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={currentPage === 0}
                  className="p-1 rounded-md hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5 text-theme-text" />
                </button>
                <span className="px-1.5 text-[11px] font-mono tabular-nums text-theme-muted">
                  {currentPage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => handlePageChange(currentPage + 1)}
                  disabled={currentPage >= totalPages - 1}
                  className="p-1 rounded-md hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5 text-theme-text" />
                </button>
              </div>
            )}
          </div>
        }
      >
        {/* Top Controls Bar: Tabs + Type Segmented Switcher + Search */}
        <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/35 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <WorkspaceTabs
              tabs={[
                { id: "library", label: t("plexExport.library", "Library"), count: libraryData.length },
                { id: "episodes", label: t("plexExport.episodes", "Episodes"), count: getTotalEpisodeCount() },
              ]}
              activeId={activeTab}
              onChange={(id) => {
                setActiveTab(id);
                setCurrentPage(0);
                setColumnFilters({});
              }}
            />

            {activeTab === "library" && (
              <div className="inline-flex items-center p-0.5 rounded-lg bg-theme-bg border border-theme gap-0.5">
                {[
                  { id: "all", label: `All (${libraryData.length})` },
                  { id: "movie", label: `Movies (${libraryData.filter((item) => (item.library_type || "").toLowerCase() === "movie").length})` },
                  { id: "show", label: `Shows (${libraryData.filter((item) => (item.library_type || "").toLowerCase() === "show").length})` },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLibraryTypeFilter(opt.id);
                      setCurrentPage(0);
                    }}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                      libraryTypeFilter === opt.id
                        ? "bg-theme-primary text-white shadow-sm"
                        : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder={t("plexExport.searchPlaceholder", "Search all columns...")}
                value={globalSearch}
                onChange={(e) => { setGlobalSearch(e.target.value); setCurrentPage(0); }}
                className="w-full pl-8 pr-7 py-1 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary"
              />
              {globalSearch && (
                <button
                  type="button"
                  onClick={() => { setGlobalSearch(""); setCurrentPage(0); }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => { setGlobalSearch(""); setColumnFilters({}); setCurrentPage(0); }}
                className="px-2 py-1 rounded-md text-[11px] text-theme-muted hover:text-theme-text bg-theme-bg border border-theme hover:border-theme-primary transition-colors whitespace-nowrap"
              >
                {t("common.clear", "Clear")}
              </button>
            )}
            {activeCols.isCustomized && (
              <button
                type="button"
                onClick={activeCols.resetWidths}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-theme-muted hover:text-theme-text bg-theme-bg border border-theme hover:border-theme-primary transition-colors whitespace-nowrap"
                title={t("plexExport.resetColumns", "Reset column widths")}
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset columns</span>
              </button>
            )}
          </div>
        </div>

        {/* Library Name Filter Strip */}
        {uniqueLibraries.length > 0 && (
          <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/20 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => { setLibraryNameFilter("all"); setCurrentPage(0); }}
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                libraryNameFilter === "all"
                  ? "bg-theme-primary text-white border-theme-primary"
                  : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
              }`}
            >
              All Libraries
            </button>
            {uniqueLibraries.map((libraryName) => {
              const count = (activeTab === "library" ? libraryData : episodeData).filter((item) => {
                let match = item.library_name === libraryName;
                if (activeTab === "library" && libraryTypeFilter !== "all") {
                  match = match && (item.library_type || "").toLowerCase() === libraryTypeFilter;
                }
                return match;
              }).length;

              return (
                <button
                  key={libraryName}
                  type="button"
                  onClick={() => { setLibraryNameFilter(libraryName); setCurrentPage(0); }}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                    libraryNameFilter === libraryName
                      ? "bg-theme-primary text-white border-theme-primary"
                      : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                  }`}
                >
                  {libraryName} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* Compact Table */}
        <div className="overflow-x-auto">
          <table
            className="table-fixed border-collapse min-w-full"
            style={{ width: `${activeCols.totalWidth}px` }}
          >
            <colgroup>
              {(activeTab === "library"
                ? ["title", "year", "library_name", "resolution", "rating_key", "labels", "external_ids", "actions"]
                : ["show_name", "season_number", "episodes", "library_name", "tvdbid", "actions"]
              ).map((colKey) => (
                <col key={colKey} style={{ width: `${activeCols.widths[colKey]}px` }} />
              ))}
              <col />
            </colgroup>
            <thead className="bg-theme-bg/50 border-b border-theme">
              <tr>
                {activeTab === "library" ? (
                  <>
                    <HeaderCell {...headerProps(t("plexExport.title", "Title"), "title")} />
                    <HeaderCell {...headerProps(t("plexExport.year", "Year"), "year")} />
                    <HeaderCell {...headerProps(t("plexExport.library", "Library"), "library_name")} />
                    <HeaderCell {...headerProps(t("plexExport.resolution", "Resolution"), "resolution")} />
                    <HeaderCell {...headerProps(t("plexExport.ratingKey", "ID"), "rating_key")} />
                    <HeaderCell {...headerProps(t("plexExport.labels", "Labels"), "labels")} />
                    <ExternalIdsHeader
                      columnFilters={columnFilters}
                      onFilterChange={handleColumnFilterChange}
                      activeColumn={activeCols.activeColumn}
                      onResizeStart={activeCols.startResize}
                      onResetColumn={activeCols.resetColumn}
                      t={t}
                    />
                    <th className="relative py-2 px-3 text-left align-middle text-[10px] font-bold text-theme-muted uppercase tracking-wider">
                      <span className="block truncate">{t("common.actions", "Actions")}</span>
                      <ColumnResizeHandle
                        columnKey="actions"
                        activeColumn={activeCols.activeColumn}
                        onResizeStart={activeCols.startResize}
                        onResetColumn={activeCols.resetColumn}
                      />
                    </th>
                    <th className="p-0" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <HeaderCell {...headerProps(t("plexExport.show", "Show"), "show_name")} />
                    <HeaderCell {...headerProps(t("plexExport.season", "Season"), "season_number")} />
                    <HeaderCell {...headerProps(t("plexExport.episodes", "Episodes"), "episodes")} />
                    <HeaderCell {...headerProps(t("plexExport.library", "Library"), "library_name")} />
                    <HeaderCell {...headerProps("IDs", "tvdbid")} />
                    <th className="relative py-2 px-3 text-left align-middle text-[10px] font-bold text-theme-muted uppercase tracking-wider">
                      <span className="block truncate">{t("common.actions", "Actions")}</span>
                      <ColumnResizeHandle
                        columnKey="actions"
                        activeColumn={activeCols.activeColumn}
                        onResizeStart={activeCols.startResize}
                        onResetColumn={activeCols.resetColumn}
                      />
                    </th>
                    <th className="p-0" aria-hidden="true" />
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-theme/60 text-xs">
              {paginatedData.length > 0 ? (
                paginatedData.map((item, index) => (
                  <tr
                    key={item.id || index}
                    className="hover:bg-theme-hover/60 transition-colors cursor-pointer group"
                    onClick={() => { setSelectedItem(item); setShowDetailModal(true); }}
                  >
                    {activeTab === "library" ? (
                      <>
                        <td className="py-2 px-3">
                          <div className="text-xs font-medium text-theme-text truncate" title={item.title}>
                            {item.title}
                          </div>
                          {item.original_title && item.original_title !== item.title && (
                            <div className="text-[11px] text-theme-muted truncate" title={item.original_title}>
                              {item.original_title}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-xs font-mono text-theme-muted truncate" title={item.year || "-"}>
                          {item.year || "-"}
                        </td>
                        <td className="py-2 px-3 text-xs text-theme-text truncate" title={item.library_name}>
                          {item.library_name}
                        </td>
                        <td className="py-2 px-3">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-blue-500/10 text-blue-400 border border-blue-500/20">
                            {item.resolution || "N/A"}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-[11px] font-mono text-theme-muted truncate" title={item.rating_key || "-"}>
                          {item.rating_key || "-"}
                        </td>
                        <td className="py-2 px-3 text-xs text-theme-muted">
                          {item.labels ? (
                            <div className="flex flex-wrap gap-1 items-center overflow-hidden">
                              {(() => {
                                const labelList = item.labels.split(",").map(l => l.trim()).filter(Boolean);
                                const maxLabels = 2;
                                return (
                                  <>
                                    {labelList.slice(0, maxLabels).map((label, i) => (
                                      <Badge key={i} color="primary">{label}</Badge>
                                    ))}
                                    {labelList.length > maxLabels && (
                                       <Badge color="primary" className="opacity-70">+{labelList.length - maxLabels}</Badge>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td className="py-2 px-3 text-[11px] font-mono">
                          <div className="flex flex-col gap-0.5 min-w-0">
                            {item.tmdbid && (
                              <span className="text-blue-400 truncate" title={`TMDB: ${item.tmdbid}`}>
                                TMDB: {item.tmdbid}
                              </span>
                            )}
                            {item.imdbid && (
                              <span className="text-yellow-500 truncate" title={`IMDB: ${item.imdbid}`}>
                                IMDB: {item.imdbid}
                              </span>
                            )}
                            {item.tvdbid && (
                              <span className="text-green-500 truncate" title={`TVDB: ${item.tvdbid}`}>
                                TVDB: {item.tvdbid}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1">
                            <ActionMenu item={item} onAction={handlePlexAction} t={t} />
                          </div>
                        </td>
                        <td className="p-0" aria-hidden="true" />
                      </>
                    ) : (
                      <>
                        <td className="py-2 px-3 text-xs font-medium text-theme-text truncate" title={item.show_name}>
                          {item.show_name}
                        </td>
                        <td className="py-2 px-3 text-xs font-mono text-theme-text truncate" title={`S${item.season_number}`}>
                          S{item.season_number}
                        </td>
                        <td className="py-2 px-3 text-xs">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-green-500/10 text-green-400 border border-green-500/20">
                            {item.episodes?.split(",").length || 0}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-xs text-theme-text truncate" title={item.library_name}>
                          {item.library_name}
                        </td>
                        <td className="py-2 px-3 text-[11px] font-mono">
                          <div className="flex flex-col gap-0.5 min-w-0">
                            {item.tmdbid && (
                              <span className="text-blue-400 truncate" title={`TMDB: ${item.tmdbid}`}>
                                TMDB: {item.tmdbid}
                              </span>
                            )}
                            {item.tvdbid && (
                              <span className="text-green-500 truncate" title={`TVDB: ${item.tvdbid}`}>
                                TVDB: {item.tvdbid}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1">
                            <ActionMenu item={item} onAction={handlePlexAction} t={t} />
                          </div>
                        </td>
                        <td className="p-0" aria-hidden="true" />
                      </>
                    )}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={activeTab === "library" ? 9 : 7} className="px-4 py-10 text-center text-theme-muted">
                    <div className="flex flex-col items-center gap-2">
                      <Search className="w-6 h-6 opacity-30" />
                      <p className="text-xs">{t("plexExport.noResults", "No matching results found")}</p>
                      <button
                        type="button"
                        onClick={() => { setGlobalSearch(""); setColumnFilters({}); }}
                        className="text-xs text-theme-primary hover:underline mt-1"
                      >
                        {t("common.clear", "Clear")}
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </WorkspaceCard>

      {/* Modal */}
      {showDetailModal && selectedItem && (
        <div
          className="app-dialog-backdrop fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={closeDetailModal}
        >
          <div
            className="app-dialog-panel bg-theme-card rounded-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto border border-theme shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-theme-bg border-b border-theme px-4 py-3 flex items-center justify-between z-10">
              <h3 className="text-sm sm:text-base font-bold text-theme-text truncate pr-4">
                {activeTab === "library"
                  ? selectedItem.title
                  : `${selectedItem.show_name} - Season ${selectedItem.season_number}`}
              </h3>
              <button
                type="button"
                onClick={closeDetailModal}
                className="p-1 text-theme-muted hover:text-theme-text hover:bg-theme-hover rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {activeTab === "library" ? (
                <>
                  <div className="flex items-start gap-3 pb-4 border-b border-theme/50">
                    <div className="p-2 bg-theme-hover border border-theme rounded-lg shrink-0">
                      <Film className="w-5 h-5 text-theme-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className="text-base font-bold text-theme-text break-words">
                        {selectedItem.title}
                      </h4>
                      {selectedItem.original_title &&
                        selectedItem.original_title !== selectedItem.title && (
                          <p className="text-xs text-theme-muted mt-0.5 italic">
                            {selectedItem.original_title}
                          </p>
                        )}
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {selectedItem.year && (
                          <Badge color="primary">{selectedItem.year}</Badge>
                        )}
                        {selectedItem.resolution && (
                          <Badge color="blue">{selectedItem.resolution}</Badge>
                        )}
                        {selectedItem.library_type && (
                          <Badge color="purple" className="capitalize">{selectedItem.library_type}</Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-3">
                    <DetailRow label={t("plexExport.library", "Library")} value={selectedItem.library_name} />

                    {(selectedItem.tmdbid || selectedItem.imdbid || selectedItem.tvdbid) && (
                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold text-theme-muted uppercase tracking-wider">{t("plexExport.externalIds", "External IDs")}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedItem.tmdbid && <Badge color="blue">TMDB: {selectedItem.tmdbid}</Badge>}
                          {selectedItem.imdbid && <Badge color="yellow">IMDB: {selectedItem.imdbid}</Badge>}
                          {selectedItem.tvdbid && <Badge color="green">TVDB: {selectedItem.tvdbid}</Badge>}
                        </div>
                      </div>
                    )}

                    <div>
                      <DetailRow label={t("plexExport.ratingKey", "Rating Key")} value={selectedItem.rating_key} monospace />
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-xs font-semibold text-theme-muted uppercase tracking-wider">File Information</span>
                      <div className="bg-theme-bg rounded-lg p-3 space-y-2 border border-theme">
                        <DetailRow label={t("plexExport.path", "Path")} value={selectedItem.path} monospace nested />
                        <DetailRow label={t("plexExport.folder", "Root Folder")} value={selectedItem.root_foldername} monospace nested />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-xs font-semibold text-theme-muted uppercase tracking-wider">{t("plexExport.labels", "Labels")}</span>
                      <div className="bg-theme-bg rounded-lg p-3 border border-theme flex flex-wrap gap-1">
                        {selectedItem.labels ? (
                          selectedItem.labels.split(",").map((label, i) => (
                            <Badge key={i} color="primary">{label.trim()}</Badge>
                          ))
                        ) : (
                          <span className="text-xs text-theme-text">None</span>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start gap-3 pb-4 border-b border-theme/50">
                    <div className="p-2 bg-theme-hover border border-theme rounded-lg shrink-0">
                      <Tv className="w-5 h-5 text-theme-primary" />
                    </div>
                    <div className="flex-1">
                      <h4 className="text-base font-bold text-theme-text">
                        {selectedItem.show_name}
                      </h4>
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        <Badge color="primary">{t("plexExport.season", "Season")} {selectedItem.season_number}</Badge>
                        <Badge color="green">{selectedItem.episodes?.split(",").length || 0} {t("plexExport.episodes", "Episodes")}</Badge>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-3">
                    <DetailRow label={t("plexExport.library", "Library")} value={selectedItem.library_name} />

                    {(selectedItem.tmdbid || selectedItem.tvdbid) && (
                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold text-theme-muted uppercase tracking-wider">{t("plexExport.externalIds", "External IDs")}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedItem.tmdbid && <Badge color="blue">TMDB: {selectedItem.tmdbid}</Badge>}
                          {selectedItem.tvdbid && <Badge color="green">TVDB: {selectedItem.tvdbid}</Badge>}
                        </div>
                      </div>
                    )}

                    {selectedItem.episodes && (
                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                          {t("plexExport.episodes", "Episodes List")}
                        </span>
                        <div className="bg-theme-bg rounded-lg border border-theme max-h-60 overflow-y-auto divide-y divide-theme/40">
                          {selectedItem.episodes.split(",").map((episodeNum, index) => {
                            const titles = selectedItem.title?.split(";") || [];
                            const resolutions = selectedItem.resolutions?.split(",") || [];
                            const title = titles[index]?.trim() || "Unknown";
                            const resolution = resolutions[index]?.trim();

                            return (
                              <div key={index} className="flex items-center gap-3 p-2 hover:bg-theme-hover/50 transition-colors">
                                <span className="font-mono text-xs text-theme-primary min-w-[2rem] text-right">
                                  {episodeNum.trim()}
                                </span>
                                <span className="flex-1 text-xs text-theme-text truncate">
                                  {title}
                                </span>
                                {resolution && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-theme-card border border-theme text-theme-muted">
                                    {resolution}p
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="pt-3 border-t border-theme/50 flex justify-between items-center text-[11px] text-theme-muted">
                <span className="font-mono">{t("plexExport.importedAt", "Imported")}: {new Date(selectedItem.created_at).toLocaleString("sv-SE").replace("T", " ")}</span>
                <span className="font-mono">ID: {selectedItem.id}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}

export default PlexExport;