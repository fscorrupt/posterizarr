import React, { useState, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import {
  Folder,
  ImageIcon,
  Loader2,
  Search,
  ChevronRight,
  Home,
  ChevronDown,
  RefreshCw,
  Trash2,
  Check,
  CheckSquare,
  Square,
  ArrowUpDown,
  AlertCircle,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useToast } from "../context/ToastContext";
import CompactImageSizeSlider from "./CompactImageSizeSlider";
import ConfirmDialog from "./ConfirmDialog";
import ImagePreviewModal from "./ImagePreviewModal";
import ScrollToButtons from "./ScrollToButtons";
import AssetReplacer from "./AssetReplacer";
import { buildResponsiveGridClass } from "../utils/gridClass";
import { WorkspaceCard } from "./workspace";

const API_URL = "/api";

function FolderView() {
  const { t } = useTranslation();
  const location = useLocation();
  const { showSuccess, showError } = useToast();
  const lastGlobalSearchTsRef = useRef(null);

  // Navigation and data state
  const [currentPath, setCurrentPath] = useState(""); // e.g., "Collections/Movies"
  const [items, setItems] = useState([]);
  const [folderStats, setFolderStats] = useState({
    total: 0,
    posters: 0,
    backgrounds: 0,
    seasons: 0,
    titlecards: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // UI state
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [cacheBuster, setCacheBuster] = useState(Date.now());

  // Search history to preserve filters per folder
  const searchHistoryRef = useRef({});

  // --- SORTING STATE ---
  const [sortOrder, setSortOrder] = useState(() => {
    return localStorage.getItem("folder-sort-order") || "name_asc";
  });
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const sortDropdownRef = useRef(null);

  // Helper to encode path segments but keep slashes
  const safeEncodePath = (path) => {
    return path
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
  };

  useEffect(() => {
    localStorage.setItem("folder-sort-order", sortOrder);
  }, [sortOrder]);

  // Click outside listener
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        sortDropdownRef.current &&
        !sortDropdownRef.current.contains(event.target)
      ) {
        setSortDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Sorting Helper
  const sortItems = (itemsToSort) => {
    const sorted = [...itemsToSort];
    sorted.sort((a, b) => {
      if (sortOrder === "name_asc") return a.name.localeCompare(b.name);
      if (sortOrder === "name_desc") return b.name.localeCompare(a.name);

      // Folder items might not have modified dates, handle gracefully
      const dateA = a.modified || a.created || 0;
      const dateB = b.modified || b.created || 0;

      if (sortOrder === "date_newest") return dateB - dateA;
      if (sortOrder === "date_oldest") return dateA - dateB;

      return 0;
    });
    return sorted;
  };

  // Bulk delete state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedAssets, setSelectedAssets] = useState(new Set());
  const [deleteConfirm, setDeleteConfirm] = useState(null);

  // Asset replacer state
  const [replacerOpen, setReplacerOpen] = useState(false);
  const [assetToReplace, setAssetToReplace] = useState(null);

  // Image size state
  const [imageSize, setImageSize] = useState(() => {
    const saved = localStorage.getItem("gallery-folder-size");
    const parsed = saved ? parseInt(saved) : 5;
    return Math.min(Math.max(parsed, 2), 20);
  });

  useEffect(() => {
    localStorage.setItem("gallery-folder-size", imageSize);
  }, [imageSize]);

  // Fetch data from the new recursive API
  const fetchData = async (
    path,
    showToast = false,
    keepScrollPosition = false
  ) => {
    if (!keepScrollPosition) {
      setLoading(true);
      // ONLY clear selection if this is a "hard" load (new folder/view)
      // If we are keeping scroll position (silent refresh), we keep selection too.
      setSelectMode(false);
      setSelectedAssets(new Set());
    }
    setError(null);

    try {
      const response = await fetch(
        `${API_URL}/folder-view/browse?path=${encodeURIComponent(path)}`
      );
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      if (data.success) {
        setItems(data.items || []);
        setCurrentPath(data.path || "");
        setFolderStats(
          data.stats || {
            total: 0,
            posters: 0,
            backgrounds: 0,
            seasons: 0,
            titlecards: 0,
          }
        );
        if (showToast) {
          showSuccess(`Loaded content for ${data.path || "root"}`);
        }
      } else {
        throw new Error(data.error || "Failed to load folder items");
      }
    } catch (err) {
      console.error("Error fetching folder items:", err);
      setError(err.message);
      showError(err.message);
    } finally {
      if (!keepScrollPosition) {
        setLoading(false);
      }
    }
  };

  // Initial load
  useEffect(() => {
    const initialFolder = location.state?.globalSearchFolder || "";
    const initialTerm = location.state?.globalSearchTerm;
    if (initialFolder || initialTerm !== undefined) {
      lastGlobalSearchTsRef.current = location.state?.ts || `${initialFolder}:${initialTerm || ""}`;
    }
    if (typeof initialTerm === "string") {
      setSearchTerm(initialTerm);
    }
    fetchData(initialFolder);
  }, []);

  useEffect(() => {
    const stateTerm = location.state?.globalSearchTerm;
    const stateFolder = location.state?.globalSearchFolder;
    if (stateTerm === undefined && stateFolder === undefined) return;
    const jumpTs = location.state?.ts || `${stateFolder || ""}:${stateTerm || ""}`;
    if (lastGlobalSearchTsRef.current === jumpTs) return;
    lastGlobalSearchTsRef.current = jumpTs;
    if (typeof stateTerm === "string") {
      setSearchTerm(stateTerm);
    }
    if (typeof stateFolder === "string") {
      fetchData(stateFolder);
    }
  }, [location.state]);

  // Enhanced navigation that handles search term persistence
  const handleNavigation = (path) => {
    // Save current search term for the current path before we move away
    searchHistoryRef.current[currentPath] = searchTerm;

    // Determine the search term for the new path
    // If we've been there before (e.g. going back), restore it.
    // If it's a new folder, default to empty "" (clear filter).
    const nextSearchTerm = searchHistoryRef.current[path] || "";

    // Update search state immediately
    setSearchTerm(nextSearchTerm);

    // Fetch data for the new path
    fetchData(path);
  };

  // Handle navigation (Updated to use handleNavigation)
  const navigateTo = (path) => {
    handleNavigation(path);
  };

  // Handle breadcrumb navigation (Updated to use handleNavigation)
  const navigateToBreadcrumb = (index) => {
    if (index < 0) {
      handleNavigation(""); // Go home
      return;
    }
    const pathParts = currentPath.split("/");
    const newPath = pathParts.slice(0, index + 1).join("/");
    handleNavigation(newPath);
  };

  // Bulk delete actions
  const toggleSelectMode = () => {
    setSelectMode(!selectMode);
    setSelectedAssets(new Set());
  };

  const toggleAssetSelection = (assetPath) => {
    setSelectedAssets((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(assetPath)) {
        newSet.delete(assetPath);
      } else {
        newSet.add(assetPath);
      }
      return newSet;
    });
  };

  const toggleSelectAll = () => {
    const allAssetPaths = filteredItems
      .filter((item) => item.type === "asset")
      .map((item) => item.path);
    if (selectedAssets.size === allAssetPaths.length) {
      setSelectedAssets(new Set());
    } else {
      setSelectedAssets(new Set(allAssetPaths));
    }
  };

  const bulkDeleteAssets = async () => {
    if (selectedAssets.size === 0) return;
    setDeleteConfirm({
      bulk: true,
      count: selectedAssets.size,
      onConfirm: async () => {
        try {
          const response = await fetch(`${API_URL}/gallery/bulk-delete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paths: Array.from(selectedAssets) }),
          });
          const data = await response.json();
          if (!response.ok)
            throw new Error(data.detail || "Bulk delete failed");
          if (data.failed?.length > 0) {
            showError(
              `Deleted ${data.deleted.length}, but ${data.failed.length} failed.`
            );
          } else {
            showSuccess(`Successfully deleted ${data.deleted.length} asset(s)`);
          }
          fetchData(currentPath); // Refresh
        } catch (error) {
          showError(`Bulk delete failed: ${error.message}`);
        }
      },
    });
  };

  // Single asset delete
  const deleteAsset = (asset) => {
    setDeleteConfirm({
      bulk: false,
      name: asset.name,
      onConfirm: async () => {
        try {
          // FIX: Use safeEncodePath instead of encodeURIComponent
          const response = await fetch(
            `${API_URL}/gallery/${safeEncodePath(asset.path)}`,
            {
              method: "DELETE",
            }
          );

          if (!response.ok) {
            // Fix: Check for JSON content type before parsing to avoid syntax errors
            const contentType = response.headers.get("content-type");
            if (contentType && contentType.includes("application/json")) {
              const data = await response.json();
              throw new Error(data.detail || "Failed to delete asset");
            } else {
              throw new Error(`Server returned status ${response.status}`);
            }
          }

          showSuccess(`Deleted "${asset.name}"`);

          // Refresh the data
          if (currentPath) {
            fetchData(currentPath);
          }
        } catch (error) {
          console.error(error);
          showError(`Failed to delete: ${error.message}`);
        }
      },
    });
  };

  // Get asset type badge color
  const getAssetTypeBadgeColor = (type) => {
    switch (type) {
      case "poster":
        return "bg-blue-500/20 text-blue-400 border-blue-500/50";
      case "background":
        return "bg-pink-500/20 text-pink-400 border-pink-500/50";
      case "season":
        return "bg-indigo-500/20 text-indigo-400 border-indigo-500/50";
      case "titlecard":
        return "bg-cyan-500/20 text-cyan-400 border-cyan-500/50";
      default:
        return "bg-gray-500/20 text-gray-400 border-gray-500/50";
    }
  };

  // Get asset aspect ratio
  const getAssetAspectRatio = (type) => {
    switch (type) {
      case "background":
      case "titlecard":
        return "aspect-[16/9]";
      case "poster":
      case "season":
      default:
        return "aspect-[2/3]";
    }
  };

  const getGridClass = (size) => buildResponsiveGridClass(size);

  // Filter items based on search
  const filteredItems = items.filter((item) =>
    item.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Split AND Sort
  const folderItems = sortItems(
    filteredItems.filter((item) => item.type === "folder")
  );
  const assetItems = sortItems(
    filteredItems.filter((item) => item.type === "asset")
  );

  const portraitAssets = assetItems.filter(
    (asset) => asset.asset_type !== "background" && asset.asset_type !== "titlecard"
  );
  const landscapeAssets = assetItems.filter(
    (asset) => asset.asset_type === "background" || asset.asset_type === "titlecard"
  );
  const hasMixedOrientations =
    portraitAssets.length > 0 && landscapeAssets.length > 0;

  const renderAssetCard = (asset) => {
    const isSelected = selectMode && selectedAssets.has(asset.path);
    const typeLabel =
      asset.asset_type.charAt(0).toUpperCase() + asset.asset_type.slice(1);

    return (
      <div
        key={asset.path}
        className={`relative group bg-theme-bg border rounded-lg overflow-hidden transition-colors ${
          isSelected
            ? "ring-2 ring-theme-primary border-theme-primary"
            : "border-theme hover:border-theme-primary"
        }`}
      >
        {/* Artwork (full-bleed) */}
        <div
          className={`${getAssetAspectRatio(
            asset.asset_type
          )} bg-theme-bg-dark relative cursor-pointer overflow-hidden`}
          onClick={() => {
            if (selectMode) {
              toggleAssetSelection(asset.path);
            } else {
              setSelectedImage(asset);
            }
          }}
        >
          <img
            src={`/api/thumbnail?path=${encodeURIComponent(
              asset.url
            )}&t=${cacheBuster}`}
            alt={asset.name}
            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            loading="lazy"
            onError={(e) => {
              e.target.style.display = "none";
              e.target.nextSibling.style.display = "flex";
            }}
          />
          <div
            className="w-full h-full items-center justify-center bg-theme-bg-dark text-theme-muted"
            style={{ display: "none" }}
          >
            <ImageIcon className="w-8 h-8 opacity-40" />
          </div>

          {selectMode ? (
            <div
              className="absolute top-1.5 left-1.5 z-10 cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                toggleAssetSelection(asset.path);
              }}
            >
              <div
                className={`w-6 h-6 rounded flex items-center justify-center transition-colors ${
                  isSelected
                    ? "bg-theme-primary text-white"
                    : "bg-black/60 text-white border border-white/40 hover:bg-black/80"
                }`}
              >
                {isSelected ? (
                  <Check className="w-4 h-4 text-white" />
                ) : (
                  <Square className="w-4 h-4 text-white" />
                )}
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAssetToReplace(asset);
                  setReplacerOpen(true);
                }}
                className="absolute top-1.5 left-1.5 z-10 p-1.5 rounded-md bg-black/70 hover:bg-theme-primary text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
                title={t("gallery.replaceAsset", "Replace asset")}
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteAsset(asset);
                }}
                className="absolute top-1.5 right-1.5 z-10 p-1.5 rounded-md bg-black/70 hover:bg-red-600 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
                title={t("common.delete", "Delete")}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        {/* Compact Info Footer */}
        <div className="px-2 py-1.5 border-t border-theme/70 bg-theme-card">
          <p
            className="text-[11px] font-medium text-theme-text truncate"
            title={asset.name}
          >
            {asset.name}
          </p>
          <div className="flex items-center justify-between gap-1.5 mt-0.5">
            <span className="text-[10px] font-mono text-theme-muted">
              {(asset.size / 1024).toFixed(0)} KB
            </span>
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase tracking-wide ${getAssetTypeBadgeColor(
                asset.asset_type
              )}`}
            >
              {typeLabel}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const pathParts = currentPath ? currentPath.split("/").filter(Boolean) : [];

  return (
    <>
      <ScrollToButtons />

      <WorkspaceCard padding="none">
        {/* Row 1: Compact Path Breadcrumb Strip */}
        <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/35 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 flex-wrap min-w-0">
            <button
              type="button"
              onClick={() => navigateToBreadcrumb(-1)}
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium transition-colors ${
                currentPath === ""
                  ? "bg-theme-primary text-white shadow-sm"
                  : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
              }`}
            >
              <Home className="w-3.5 h-3.5 shrink-0" />
              <span>{t("galleryHub.assetsRoot")}</span>
            </button>
            {pathParts.map((part, index) => {
              const isLast = index === pathParts.length - 1;
              return (
                <React.Fragment key={`${part}-${index}`}>
                  <ChevronRight className="w-3.5 h-3.5 text-theme-muted shrink-0" />
                  <button
                    type="button"
                    onClick={() => navigateToBreadcrumb(index)}
                    className={`px-2 py-0.5 rounded-md text-xs font-medium transition-colors truncate max-w-[200px] ${
                      isLast
                        ? "bg-theme-primary text-white shadow-sm"
                        : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                    title={part}
                  >
                    {part}
                  </button>
                </React.Fragment>
              );
            })}
          </div>

          {!loading && !error && (
            <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono tabular-nums">
              <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-text font-semibold">
                Total: {folderStats.total}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-blue-400">
                Posters: {folderStats.posters}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-pink-400">
                Backgrounds: {folderStats.backgrounds}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-indigo-400">
                Seasons: {folderStats.seasons}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-cyan-400">
                Episodes: {folderStats.titlecards}
              </span>
            </div>
          )}
        </div>

        {/* Row 2: Dense Action & Filter Toolbar */}
        <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/20 flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder={t("galleryHub.searchCurrentFolder")}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-7 w-full pl-8 pr-7 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <CompactImageSizeSlider
              compact
              value={imageSize}
              onChange={setImageSize}
              storageKey="gallery-folder-size"
            />

            {/* Sorting Dropdown */}
            <div className="relative" ref={sortDropdownRef}>
              <button
                type="button"
                onClick={() => setSortDropdownOpen(!sortDropdownOpen)}
                className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text transition-colors"
                title={t("common.sorting.title")}
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                <span className="hidden sm:inline">
                  {sortOrder.includes("date")
                    ? t("common.date")
                    : t("common.name")}
                </span>
              </button>

              {sortDropdownOpen && (
                <div className="absolute z-50 right-0 top-full mt-1.5 w-44 bg-theme-card border border-theme rounded-lg shadow-xl overflow-hidden py-1">
                  {[
                    { id: "name_asc", label: t("common.sorting.nameAsc") },
                    { id: "name_desc", label: t("common.sorting.nameDesc") },
                    { divider: true },
                    { id: "date_newest", label: t("common.sorting.dateNewest") },
                    { id: "date_oldest", label: t("common.sorting.dateOldest") },
                  ].map((opt, idx) =>
                    opt.divider ? (
                      <div key={`div-${idx}`} className="border-t border-theme my-1" />
                    ) : (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setSortOrder(opt.id);
                          setSortDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                          sortOrder === opt.id
                            ? "bg-theme-primary text-white font-medium"
                            : "text-theme-text hover:bg-theme-hover"
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>

            {assetItems.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectMode}
                className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                  selectMode
                    ? "bg-orange-600 hover:bg-orange-700 border-orange-600 text-white"
                    : "bg-theme-bg border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover"
                }`}
              >
                {selectMode ? (
                  <Square className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <CheckSquare className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                )}
                <span>
                  {selectMode
                    ? t("folderView.cancelSelect")
                    : t("folderView.select")}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => fetchData(currentPath, true)}
              disabled={loading}
              className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              title={t("gallery.refresh", "Refresh")}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-theme-primary shrink-0 ${
                  loading ? "animate-spin" : ""
                }`}
              />
            </button>
          </div>
        </div>

        {/* Row 3: Bulk Actions Bar */}
        {selectMode && (
          <div className="px-3.5 py-1.5 border-b border-theme bg-theme-bg/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text transition-colors"
              >
                {selectedAssets.size === assetItems.length ? (
                  <Square className="w-3.5 h-3.5 text-theme-primary" />
                ) : (
                  <CheckSquare className="w-3.5 h-3.5 text-theme-primary" />
                )}
                <span>
                  {selectedAssets.size === assetItems.length
                    ? t("gallery.deselectAll")
                    : t("gallery.selectAll")}
                </span>
              </button>
              <span className="text-xs font-mono text-theme-muted">
                {t("gallery.selected", { count: selectedAssets.size })}
              </span>
            </div>
            <button
              type="button"
              onClick={bulkDeleteAssets}
              disabled={selectedAssets.size === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {t("gallery.deleteSelected", { count: selectedAssets.size })}
              </span>
            </button>
          </div>
        )}

        {/* Content Area */}
        <div className="p-3.5">
          {loading ? (
            <div className="flex items-center justify-center py-14">
              <Loader2 className="w-7 h-7 animate-spin text-theme-primary" />
            </div>
          ) : error ? (
            <div className="text-center py-12 px-4 rounded-lg border border-red-500/30 bg-red-950/20">
              <AlertCircle className="w-7 h-7 text-red-400 mx-auto mb-2" />
              <p className="text-xs text-red-300">{error}</p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="text-center py-14">
              <Search className="w-8 h-8 text-theme-muted/50 mx-auto mb-2" />
              <p className="text-xs text-theme-muted">
                {t("galleryHub.noItemsFound")}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Compact Folders Grid */}
              {folderItems.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-theme-muted">
                    {t("galleryHub.folders")} ({folderItems.length})
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2">
                    {folderItems.map((item) => {
                      const stats = item.stats;
                      const hasStats = stats && stats.total > 0;
                      const breakdownTitle = hasStats
                        ? `${item.name} — Total: ${stats.total} | Posters: ${stats.posters} | Backgrounds: ${stats.backgrounds} | Seasons: ${stats.seasons} | Episodes: ${stats.titlecards}`
                        : item.name;
                      return (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => navigateTo(item.path)}
                          className="group px-2.5 py-2 rounded-lg bg-theme-bg border border-theme hover:border-theme-primary hover:bg-theme-hover transition-colors flex items-center gap-2.5 text-left"
                          title={breakdownTitle}
                        >
                          <div className="p-1.5 rounded-md bg-theme-card border border-theme group-hover:bg-theme-primary group-hover:border-theme-primary transition-colors shrink-0">
                            <Folder className="w-4 h-4 text-theme-muted group-hover:text-white transition-colors" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-medium text-theme-text truncate">
                              {item.name}
                            </div>
                            <div className="text-[10px] font-mono text-theme-muted">
                              {item.item_count} {t("galleryHub.items")}
                            </div>
                          </div>
                          <ChevronRight className="w-3.5 h-3.5 text-theme-muted shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Assets Grid(s) */}
              {assetItems.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-theme-muted">
                    {t("galleryHub.assets")} ({assetItems.length})
                  </h3>

                  {hasMixedOrientations ? (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-theme-muted">
                          Posters &amp; Seasons ({portraitAssets.length})
                        </div>
                        <div
                          className={`grid ${getGridClass(imageSize)} gap-2.5`}
                        >
                          {portraitAssets.map(renderAssetCard)}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-theme-muted">
                          Backgrounds &amp; Titlecards ({landscapeAssets.length})
                        </div>
                        <div
                          className={`grid ${getGridClass(imageSize)} gap-2.5`}
                        >
                          {landscapeAssets.map(renderAssetCard)}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className={`grid ${getGridClass(imageSize)} gap-2.5`}>
                      {assetItems.map(renderAssetCard)}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </WorkspaceCard>

      {/* Confirmation Dialog and Modals (unchanged) */}
      {deleteConfirm && (
        <ConfirmDialog
          isOpen={!!deleteConfirm}
          onClose={() => setDeleteConfirm(null)}
          onConfirm={() => {
            deleteConfirm.onConfirm();
            setDeleteConfirm(null);
          }}
          title={
            deleteConfirm.bulk
              ? t("gallery.deleteMultipleTitle")
              : t("gallery.deletePosterTitle")
          }
          message={
            deleteConfirm.bulk
              ? t("gallery.deleteMultipleMessage", {
                  count: deleteConfirm.count,
                })
              : t("gallery.deletePosterMessage")
          }
          itemName={deleteConfirm.bulk ? undefined : deleteConfirm.name}
          confirmText={t("common.delete")}
          type="danger"
        />
      )}

      {selectedImage && (
        <ImagePreviewModal
          selectedImage={selectedImage}
          onClose={() => setSelectedImage(null)}
          onDelete={deleteAsset}
          onReplace={(image) => {
            setAssetToReplace(image);
            setReplacerOpen(true);
          }}
          isDeleting={false}
          cacheBuster={cacheBuster}
          formatDisplayPath={(p) => p}
          formatTimestamp={() => new Date().toLocaleString("sv-SE")}
          getMediaType={(p, n) => selectedImage.full_type}
          getTypeColor={(t) => getAssetTypeBadgeColor(selectedImage.asset_type)}
        />
      )}

      {replacerOpen && assetToReplace && (
        <AssetReplacer
          asset={assetToReplace}
          onClose={() => {
            setReplacerOpen(false);
            setAssetToReplace(null);
          }}
          onSuccess={() => {
            setCacheBuster(Date.now());
            setReplacerOpen(false);
            setAssetToReplace(null);
            setSelectedImage(null);
            showSuccess(
              t("gallery.assetReplaced") || "Asset replaced successfully."
            );
            setTimeout(() => {
              fetchData(currentPath, false, true);
            }, 500);
          }}
        />
      )}
    </>
  );
}

export default FolderView;
