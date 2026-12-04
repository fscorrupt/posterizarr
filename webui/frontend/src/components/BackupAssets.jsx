import React, { useState, useEffect, useRef } from "react";
import {
  WorkspaceShell,
  WorkspaceControlBar,
  WorkspaceCard,
  WorkspaceActionButton,
} from "./workspace";
import {
  ImageIcon,
  Folder,
  Trash2,
  RefreshCw,
  Loader2,
  Search,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Film,
  Layers,
  Tv,
  LayoutGrid,
  FolderTree,
  Home,
  CheckSquare,
  Square,
  Check,
  X,
  ArrowUpDown,
  Download,
  Archive,
  UploadCloud,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import CompactImageSizeSlider from "./CompactImageSizeSlider";
import { useToast } from "../context/ToastContext";
import ScrollToButtons from "./ScrollToButtons";
import { buildResponsiveGridClass } from "../utils/gridClass";
import RestoreModeModal from "./modals/RestoreModeModal";

const API_URL = "/api";

const sortLabelKeys = {
  name_asc: "common.sorting.nameAsc",
  name_desc: "common.sorting.nameDesc",
  date_newest: "common.sorting.dateNewest",
  date_oldest: "common.sorting.dateOldest",
};

const getBackupTypeBadgeColor = (type) => {
  switch (type) {
    case "poster":
      return "bg-blue-500/20 text-blue-400 border-blue-500/40";
    case "background":
      return "bg-pink-500/20 text-pink-400 border-pink-500/40";
    case "season":
      return "bg-indigo-500/20 text-indigo-400 border-indigo-500/40";
    case "titlecard":
      return "bg-cyan-500/20 text-cyan-400 border-cyan-500/40";
    default:
      return "bg-gray-500/20 text-theme-muted border-theme";
  }
};

// ++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++
// ++ MAIN BACKUP ASSETS COMPONENT
// ++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++

function BackupAssets() {
  const { t } = useTranslation();
  const { showSuccess, showError } = useToast();

  // State
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [libraries, setLibraries] = useState([]);
  const [totalAssets, setTotalAssets] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [selectedAssets, setSelectedAssets] = useState(new Set());
  const [bulkDeleteMode, setBulkDeleteMode] = useState(false);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [assetToRestore, setAssetToRestore] = useState(null);

  const [advancedRestoreOpen, setAdvancedRestoreOpen] = useState(false);
  const [initialRestoreLibrary, setInitialRestoreLibrary] = useState("");
  const [initialRestoreItem, setInitialRestoreItem] = useState("");
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [assetToDelete, setAssetToDelete] = useState(null);

  // Sorting
  const [sortOrder, setSortOrder] = useState(
    () => localStorage.getItem("backup-assets-sort-order") || "name_asc"
  );
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const sortDropdownRef = useRef(null);

  // Helper to encode path segments but keep slashes
  const safeEncodePath = (path) => {
    return path
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
  };

  useEffect(
    () => localStorage.setItem("backup-assets-sort-order", sortOrder),
    [sortOrder]
  );

  // Click outside listener for sorting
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

  const getSortedAssets = (assetsToSort) => {
    const sorted = [...assetsToSort];
    sorted.sort((a, b) => {
      if (sortOrder === "name_asc") return a.name.localeCompare(b.name);
      if (sortOrder === "name_desc") return b.name.localeCompare(a.name);
      const dateA = a.modified || 0;
      const dateB = b.modified || 0;
      if (sortOrder === "date_newest") return dateB - dateA;
      if (sortOrder === "date_oldest") return dateA - dateB;
      return 0;
    });
    return sorted;
  };

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(() => {
    const saved = localStorage.getItem("backup-assets-items-per-page");
    return saved ? parseInt(saved) : 50;
  });

  // View Mode
  const [viewMode, setViewMode] = useState(
    () => localStorage.getItem("backup-assets-view-mode") || "folder"
  );
  const [activeLibrary, setActiveLibrary] = useState("all");

  // Navigation (Folder View)
  const [currentPath, setCurrentPath] = useState([]); // [libraryName, folderName]

  // Image Grid Size
  const [imageSize, setImageSize] = useState(() => {
    const saved = localStorage.getItem("backup-assets-grid-size");
    const parsed = saved ? parseInt(saved) : 5;
    return Math.min(Math.max(parsed, 2), 20);
  });

  useEffect(
    () => localStorage.setItem("backup-assets-view-mode", viewMode),
    [viewMode]
  );
  useEffect(
    () => localStorage.setItem("backup-assets-grid-size", imageSize),
    [imageSize]
  );

  const getGridClass = (size) => buildResponsiveGridClass(size);

  const fetchAssets = async (showToast = false) => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/backup-assets-gallery`);
      if (!response.ok)
        throw new Error(`HTTP error! status: ${response.status}`);
      const data = await response.json();
      setLibraries(data.libraries || []);
      setTotalAssets(data.total_assets || 0);
      if (showToast && data.total_assets > 0) {
        showSuccess(t("backupAssets.loaded", { count: data.total_assets }));
      }
    } catch (error) {
      setError(error.message);
      showError(error.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssets();
  }, []);

  // Selection Logic
  const toggleAssetSelection = (assetPath) => {
    setSelectedAssets((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(assetPath)) newSet.delete(assetPath);
      else newSet.add(assetPath);
      return newSet;
    });
  };

  const clearSelection = () => setSelectedAssets(new Set());

  const confirmRestore = (asset) => {
    setAssetToRestore(asset);
    setRestoreModalOpen(true);
  };

  const openAdvancedRestore = (library = "", item = "") => {
    setInitialRestoreLibrary(library);
    setInitialRestoreItem(item);
    setAdvancedRestoreOpen(true);
  };

  const handleRunAdvancedRestore = async (options) => {
    try {
      const response = await fetch(`${API_URL}/run-restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        showSuccess(t("runModes.startedMode", { mode: "Restore" }));
      } else {
        showError(`Error: ${data.detail || data.message || "Failed to start restore mode"}`);
      }
    } catch (error) {
      showError(`Error: ${error.message}`);
    }
  };

  const restoreAsset = async (assetPath, assetName) => {
    let library = null;
    let item = null;
    let type = null;

    const parts = assetPath.split(/[\/\\]/);
    if (parts.length >= 3) {
      library = parts[0];
      item = parts[1];
    } else if (parts.length === 2) {
      item = parts[0];
    }

    if (assetName.toLowerCase().includes('poster')) type = 'poster';
    if (assetName.toLowerCase().includes('background')) type = 'background';
    if (assetName.toLowerCase().includes('season')) type = 'season';
    if (assetName.toLowerCase().includes('titlecard')) type = 'titlecard';

    try {
      const response = await fetch(`${API_URL}/run-restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          library_name: library,
          item_name: item,
          asset_type: type
        })
      });
      if (!response.ok) throw new Error("Failed to start restore");
      showSuccess(`Started restore for ${assetName}`);
    } catch (error) {
      showError(error.message);
    }
  };

  // Delete Actions
  const deleteAsset = async (assetPath, assetName) => {
    try {
      const response = await fetch(
        `${API_URL}/backup-assets/${safeEncodePath(assetPath)}`,
        { method: "DELETE" }
      );

      if (!response.ok) throw new Error("Failed to delete asset");

      showSuccess(t("backupAssets.deleteSuccess", { name: assetName }));

      // Refresh logic
      await fetchAssets();
      setDeleteModalOpen(false);
      setAssetToDelete(null);
    } catch (error) {
      showError(error.message);
    }
  };

  const bulkDeleteAssets = async () => {
    if (selectedAssets.size === 0) return;
    if (
      !confirm(
        t("backupAssets.bulkDeleteConfirm", { count: selectedAssets.size })
      )
    )
      return;
    try {
      const response = await fetch(`${API_URL}/backup-assets/bulk-delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: Array.from(selectedAssets) }),
      });
      if (!response.ok) throw new Error("Failed to delete assets");

      showSuccess(t("backupAssets.bulkDeleteSuccess"));
      clearSelection();
      setBulkDeleteMode(false);
      fetchAssets();
      setCurrentPage(1);
    } catch (error) {
      showError(error.message);
    }
  };

  // Helpers
  const formatTimestamp = (ts) => {
    if (!ts) return "Unknown";
    return new Date(ts * 1000).toLocaleString();
  };

  const getAssetTypeIcon = (type) => {
    switch (type) {
      case "poster":
        return <ImageIcon className="w-4 h-4" />;
      case "background":
        return <Layers className="w-4 h-4" />;
      case "season":
        return <Film className="w-4 h-4" />;
      case "titlecard":
        return <Tv className="w-4 h-4" />;
      default:
        return <Archive className="w-4 h-4" />;
    }
  };

  const getAssetAspectRatio = (type) => {
    if (type === "background" || type === "titlecard") return "aspect-[16/9]";
    return "aspect-[2/3]";
  };

  const matchesSearch = (asset, folder, library) => {
    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase();
    return (
      asset.name.toLowerCase().includes(query) ||
      folder.name.toLowerCase().includes(query)
    );
  };

  // Reset page when filters change
  useEffect(
    () => setCurrentPage(1),
    [searchQuery, viewMode, activeLibrary, currentPath, itemsPerPage]
  );

  // Data Aggregation
  const getAllAssets = () => {
    const allAssets = [];
    libraries.forEach((library) => {
      library.folders.forEach((folder) => {
        folder.assets.forEach((asset) => {
          if (matchesSearch(asset, folder, library)) {
            if (activeLibrary === "all" || library.name === activeLibrary) {
              allAssets.push({
                ...asset,
                libraryName: library.name,
                folderName: folder.name,
                is_configured: library.is_configured,
              });
            }
          }
        });
      });
    });
    return getSortedAssets(allAssets);
  };

  // Navigation Logic
  const navigateHome = () => {
    setCurrentPath([]);
    setSearchQuery("");
  };
  const navigateToLibrary = (lib) => {
    setCurrentPath([lib]);
    setSearchQuery("");
  };
  const navigateToFolder = (lib, folder) => {
    setCurrentPath([lib, folder]);
    setSearchQuery("");
  };

  const getCurrentViewData = () => {
    if (currentPath.length === 0) {
      // List Libraries
      return {
        type: "libraries",
        items: libraries.filter((l) =>
          l.name.toLowerCase().includes(searchQuery.toLowerCase())
        ),
      };
    } else if (currentPath.length === 1) {
      // List Folders in Library
      const lib = libraries.find((l) => l.name === currentPath[0]);
      return lib
        ? {
            type: "folders",
            items: lib.folders.filter((f) =>
              f.name.toLowerCase().includes(searchQuery.toLowerCase())
            ),
          }
        : { type: "folders", items: [] };
    } else if (currentPath.length === 2) {
      // List Assets in Folder
      const lib = libraries.find((l) => l.name === currentPath[0]);
      if (!lib) return { type: "assets", items: [] };
      const folder = lib.folders.find((f) => f.name === currentPath[1]);
      return folder
        ? {
            type: "assets",
            items: getSortedAssets(
              folder.assets.filter((a) =>
                a.name.toLowerCase().includes(searchQuery.toLowerCase())
              ).map(a => ({...a, libraryName: lib.name, folderName: folder.name, is_configured: lib.is_configured}))
            ),
          }
        : { type: "assets", items: [] };
    }
    return { type: "libraries", items: [] };
  };

  const allGridAssets = viewMode === "grid" ? getAllAssets() : [];
  const displayedGridAssets = allGridAssets.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // --- Grid View Pagination Logic for FOLDER view ---
  // When in folder view, if we are at level 2 (assets), we might need pagination
  const toggleSelectAllGrid = () => {
    const viewData = getCurrentViewData();
    if (viewData.type === "assets") {
      const displayedAssets = viewData.items.slice(
        (currentPage - 1) * itemsPerPage,
        currentPage * itemsPerPage
      );
      if (selectedAssets.size === displayedAssets.length) {
        clearSelection();
      } else {
        setSelectedAssets(new Set(displayedAssets.map((a) => a.path)));
      }
    }
  };

  const countAssetListStats = (assetsList) => {
    const counts = { total: 0, posters: 0, backgrounds: 0, seasons: 0, titlecards: 0 };
    for (const asset of assetsList) {
      counts.total += 1;
      if (asset.type === "poster") counts.posters += 1;
      else if (asset.type === "background") counts.backgrounds += 1;
      else if (asset.type === "season") counts.seasons += 1;
      else if (asset.type === "titlecard") counts.titlecards += 1;
    }
    return counts;
  };

  const countFolderListStats = (foldersList) =>
    countAssetListStats(foldersList.flatMap((f) => f.assets || []));

  const overallStats = countFolderListStats(
    libraries.flatMap((lib) => lib.folders || [])
  );

  const viewData = viewMode === "folder" ? getCurrentViewData() : null;
  const allFolderAssets =
    viewData && viewData.type === "assets" ? viewData.items : [];
  const displayedFolderAssets = allFolderAssets.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const getCurrentLevelStats = () => {
    if (currentPath.length === 0) return overallStats;
    if (currentPath.length === 1) {
      const lib = libraries.find((l) => l.name === currentPath[0]);
      return countFolderListStats(lib?.folders || []);
    }
    if (currentPath.length === 2) {
      const lib = libraries.find((l) => l.name === currentPath[0]);
      const folder = lib?.folders.find((f) => f.name === currentPath[1]);
      return countAssetListStats(folder?.assets || []);
    }
    return overallStats;
  };
  const currentLevelStats = getCurrentLevelStats();

  const handleItemsPerPageChange = (value) => {
    setItemsPerPage(value);
    localStorage.setItem("backup-assets-items-per-page", value.toString());
    setCurrentPage(1);
  };

  const toggleSelectAllCurrentPage = (itemsOnPage) => {
    if (itemsOnPage.length === 0) return;
    if (selectedAssets.size === itemsOnPage.length) {
      clearSelection();
    } else {
      setSelectedAssets(new Set(itemsOnPage.map((a) => a.path)));
    }
  };

  const getPageNumbersList = (page, total) => {
    const pages = [];
    const maxPagesToShow = 5;
    const half = Math.floor(maxPagesToShow / 2);
    if (total <= maxPagesToShow + 2) {
      for (let i = 1; i <= total; i++) pages.push(i);
    } else {
      pages.push(1);
      if (page > half + 2) pages.push("...");
      let start = Math.max(2, page - half);
      let end = Math.min(total - 1, page + half);
      if (page <= half + 2) end = maxPagesToShow - 1;
      if (page >= total - half - 1) start = total - maxPagesToShow + 2;
      for (let i = start; i <= end; i++) pages.push(i);
      if (page < total - half - 1) pages.push("...");
      pages.push(total);
    }
    return pages;
  };

  const renderBackupAssetCard = (asset, showLocation = false) => {
    const isSelected = bulkDeleteMode && selectedAssets.has(asset.path);
    return (
      <div
        key={asset.path}
        className={`relative group bg-theme-bg border rounded-lg overflow-hidden transition-colors ${
          isSelected
            ? "ring-2 ring-theme-primary border-theme-primary"
            : "border-theme hover:border-theme-primary"
        }`}
      >
        <div
          className={`${getAssetAspectRatio(
            asset.type
          )} relative cursor-pointer overflow-hidden bg-theme-bg-dark`}
          onClick={() =>
            bulkDeleteMode
              ? toggleAssetSelection(asset.path)
              : setSelectedImage(asset)
          }
        >
          <img
            src={`/api/thumbnail?path=${encodeURIComponent(asset.url)}`}
            alt={asset.name}
            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            loading="lazy"
          />

          {bulkDeleteMode ? (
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
                  <Check className="w-4 h-4" />
                ) : (
                  <Square className="w-4 h-4" />
                )}
              </div>
            </div>
          ) : (
            <>
              {asset.is_configured && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    confirmRestore(asset);
                  }}
                  className="absolute top-1.5 left-1.5 z-10 p-1.5 rounded-md bg-black/70 hover:bg-blue-600 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
                  title={t("backupAssets.restore", "Restore")}
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAssetToDelete(asset);
                  setDeleteModalOpen(true);
                }}
                className="absolute top-1.5 right-1.5 z-10 p-1.5 rounded-md bg-black/70 hover:bg-red-600 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
                title={t("backupAssets.delete", "Delete")}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        <div className="px-2 py-1.5 border-t border-theme/70 bg-theme-card">
          <p
            className="text-[11px] font-medium text-theme-text truncate"
            title={asset.path}
          >
            {asset.name}
          </p>
          <div className="flex items-center justify-between gap-1.5 mt-0.5">
            <span className="text-[10px] font-mono text-theme-muted truncate">
              {showLocation
                ? `${asset.libraryName}/${asset.folderName}`
                : `${(asset.size / 1024).toFixed(0)} KB`}
            </span>
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase tracking-wide shrink-0 ${getBackupTypeBadgeColor(
                asset.type
              )}`}
            >
              {asset.type}
            </span>
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <WorkspaceShell>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="animate-spin w-8 h-8 text-theme-primary" />
        </div>
      </WorkspaceShell>
    );
  }

  if (error) {
    return (
      <WorkspaceShell>
        <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-5">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
            <p className="text-xs text-red-300">{error}</p>
          </div>
        </div>
      </WorkspaceShell>
    );
  }

  const activeItemsList =
    viewMode === "grid" ? allGridAssets : allFolderAssets;
  const activeTotalPages = Math.ceil(activeItemsList.length / itemsPerPage);
  const showFooterPagination =
    viewMode === "grid"
      ? allGridAssets.length > 0
      : viewData?.type === "assets" && allFolderAssets.length > 0;
  const startItemNum =
    activeItemsList.length > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0;
  const endItemNum = Math.min(currentPage * itemsPerPage, activeItemsList.length);

  return (
    <WorkspaceShell>
      <ScrollToButtons />

      {/* Restore Confirmation Modal */}
      {restoreModalOpen && assetToRestore && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="app-dialog-panel bg-theme-bg border border-theme rounded-xl shadow-2xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-6">
              <div className="flex items-center gap-3 mb-4">
                <UploadCloud className="w-8 h-8 text-yellow-500" />
                <h3 className="text-xl font-semibold text-yellow-500">
                  Confirm Restore
                </h3>
              </div>
              <div className="text-theme-text space-y-4">
                <p>
                  Are you sure you want to restore <span className="font-bold">{assetToRestore.name}</span>?
                </p>
                <p className="text-sm text-theme-muted">
                  This will overwrite the current asset and instantly trigger an upload to your media server.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 p-4 bg-theme-card/50 border-t border-theme">
              <button
                onClick={() => {
                  setRestoreModalOpen(false);
                  setAssetToRestore(null);
                }}
                className="px-5 py-2.5 rounded-lg text-sm font-medium bg-theme-hover text-theme-text hover:bg-theme-border transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setRestoreModalOpen(false);
                  await restoreAsset(assetToRestore.path, assetToRestore.name);
                  setAssetToRestore(null);
                }}
                className="px-5 py-2.5 rounded-lg text-sm font-medium bg-yellow-500 text-white hover:bg-yellow-600 transition-colors flex items-center gap-2 shadow-sm shadow-yellow-500/20"
              >
                <UploadCloud className="w-4 h-4" /> Restore
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteModalOpen && assetToDelete && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="app-dialog-panel bg-theme-bg border border-theme rounded-xl shadow-2xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-6">
              <div className="flex items-center gap-3 mb-4">
                <Trash2 className="w-8 h-8 text-red-500" />
                <h3 className="text-xl font-semibold text-red-500">
                  Confirm Delete
                </h3>
              </div>
              <div className="text-theme-text">
                <p>
                  Are you sure you want to permanently delete <span className="font-bold">{assetToDelete.name}</span>?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 p-4 bg-theme-card/50 border-t border-theme">
              <button
                onClick={() => {
                  setDeleteModalOpen(false);
                  setAssetToDelete(null);
                }}
                className="px-5 py-2.5 rounded-lg text-sm font-medium bg-theme-hover text-theme-text hover:bg-theme-border transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => deleteAsset(assetToDelete.path, assetToDelete.name)}
                className="px-5 py-2.5 rounded-lg text-sm font-medium bg-red-600 text-white hover:bg-red-700 transition-colors flex items-center gap-2 shadow-sm shadow-red-500/20"
              >
                <Trash2 className="w-4 h-4" /> Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Control Bar */}
      <WorkspaceControlBar
        icon={Archive}
        title={t("backupAssets.title", "Asset Backups")}
        meta={
          <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono tabular-nums">
            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-text font-semibold">
              Total: {overallStats.total}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-blue-400">
              Posters: {overallStats.posters}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-pink-400">
              Backgrounds: {overallStats.backgrounds}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-indigo-400">
              Seasons: {overallStats.seasons}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-cyan-400">
              Episodes: {overallStats.titlecards}
            </span>
          </div>
        }
        actions={
          <>
            <WorkspaceActionButton
              onClick={() => openAdvancedRestore()}
              variant="primary"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Restore Mode</span>
            </WorkspaceActionButton>

            <div className="inline-flex items-center p-0.5 rounded-lg bg-theme-bg border border-theme gap-0.5">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === "grid"
                    ? "bg-theme-primary text-white font-semibold shadow-sm"
                    : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>{t("backupAssets.grid", "Grid")}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("folder")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === "folder"
                    ? "bg-theme-primary text-white font-semibold shadow-sm"
                    : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                }`}
              >
                <FolderTree className="w-3.5 h-3.5 shrink-0" />
                <span>{t("backupAssets.folder", "Folder")}</span>
              </button>
            </div>
          </>
        }
      />

      {/* Main Content Card */}
      <WorkspaceCard
        padding="none"
        footer={
          showFooterPagination ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-theme-muted">
                <span>
                  Showing{" "}
                  <strong className="font-mono text-theme-text">
                    {startItemNum}–{endItemNum}
                  </strong>{" "}
                  of{" "}
                  <strong className="font-mono text-theme-text">
                    {activeItemsList.length}
                  </strong>
                </span>

                <div className="flex items-center gap-1.5">
                  <span>{t("gallery.itemsPerPage")}:</span>
                  <select
                    value={itemsPerPage}
                    onChange={(e) =>
                      handleItemsPerPageChange(Number(e.target.value))
                    }
                    className="bg-theme-bg border border-theme rounded px-1.5 py-0.5 text-[11px] font-mono text-theme-text focus:border-theme-primary outline-none"
                  >
                    {[25, 50, 100, 200, 500].map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {activeTotalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                    className="h-7 min-w-[28px] px-1.5 inline-flex items-center justify-center rounded-md bg-theme-bg border border-theme hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 text-theme-text" />
                  </button>

                  {getPageNumbersList(currentPage, activeTotalPages).map(
                    (page, idx) =>
                      typeof page === "number" ? (
                        <button
                          key={page}
                          type="button"
                          onClick={() => setCurrentPage(page)}
                          className={`h-7 min-w-[28px] px-2 inline-flex items-center justify-center rounded-md text-[11px] font-mono transition-colors ${
                            currentPage === page
                              ? "bg-theme-primary text-white font-semibold"
                              : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                          }`}
                        >
                          {page}
                        </button>
                      ) : (
                        <span
                          key={`ellipsis-${idx}`}
                          className="px-1 text-[11px] font-mono text-theme-muted"
                        >
                          ...
                        </span>
                      )
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setCurrentPage(Math.min(activeTotalPages, currentPage + 1))
                    }
                    disabled={currentPage >= activeTotalPages}
                    className="h-7 min-w-[28px] px-1.5 inline-flex items-center justify-center rounded-md bg-theme-bg border border-theme hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronRight className="w-3.5 h-3.5 text-theme-text" />
                  </button>
                </div>
              )}
            </div>
          ) : null
        }
      >
        {viewMode === "grid" ? (
          <>
            {/* Row 1: Library Filter Strip */}
            <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/35 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveLibrary("all")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                  activeLibrary === "all"
                    ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                    : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                }`}
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                <span>{t("backupAssets.allLibraries")}</span>
                <span
                  className={`text-[10px] font-mono tabular-nums ${
                    activeLibrary === "all" ? "text-white/90" : "text-theme-muted"
                  }`}
                >
                  {overallStats.total}
                </span>
              </button>

              {libraries.map((lib) => {
                const count = lib.folders.reduce(
                  (sum, f) => sum + f.asset_count,
                  0
                );
                const isActive = activeLibrary === lib.name;
                return (
                  <button
                    key={lib.name}
                    type="button"
                    onClick={() => setActiveLibrary(lib.name)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      isActive
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    <Folder className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate max-w-[160px]">{lib.name}</span>
                    <span
                      className={`text-[10px] font-mono tabular-nums ${
                        isActive ? "text-white/90" : "text-theme-muted"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Row 2: Dense Toolbar */}
            <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/20 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder={t("backupAssets.searchPlaceholder")}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-7 w-full pl-8 pr-7 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <span className="text-[11px] font-mono text-theme-muted whitespace-nowrap tabular-nums">
                  {allGridAssets.length !== totalAssets
                    ? `${allGridAssets.length} / ${totalAssets}`
                    : `${allGridAssets.length}`}
                </span>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <CompactImageSizeSlider
                  compact
                  value={imageSize}
                  onChange={setImageSize}
                  storageKey="backup-assets-grid-size"
                />

                {/* Sort Dropdown */}
                <div className="relative" ref={sortDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setSortDropdownOpen(!sortDropdownOpen)}
                    className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text transition-colors"
                    title={t("backupAssets.sort")}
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
                        "name_asc",
                        "name_desc",
                        "date_newest",
                        "date_oldest",
                      ].map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setSortOrder(opt);
                            setSortDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                            sortOrder === opt
                              ? "bg-theme-primary text-white font-medium"
                              : "text-theme-text hover:bg-theme-hover"
                          }`}
                        >
                          {t(sortLabelKeys[opt])}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setBulkDeleteMode(!bulkDeleteMode);
                    if (bulkDeleteMode) clearSelection();
                  }}
                  className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                    bulkDeleteMode
                      ? "bg-orange-600 hover:bg-orange-700 border-orange-600 text-white"
                      : "bg-theme-bg border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover"
                  }`}
                >
                  {bulkDeleteMode ? (
                    <Square className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <CheckSquare className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                  )}
                  <span>
                    {bulkDeleteMode
                      ? t("backupAssets.cancel")
                      : t("backupAssets.select")}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => fetchAssets(true)}
                  className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover transition-colors"
                  title="Refresh"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                </button>
              </div>
            </div>

            {/* Row 3: Bulk Delete Bar */}
            {bulkDeleteMode && (
              <div className="px-3.5 py-1.5 border-b border-theme bg-theme-bg/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleSelectAllCurrentPage(displayedGridAssets)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text transition-colors"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-theme-primary" />
                    <span>{t("backupAssets.selectPage")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    disabled={selectedAssets.size === 0}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text disabled:opacity-40 transition-colors"
                  >
                    {t("backupAssets.clear")} ({selectedAssets.size})
                  </button>
                </div>

                {selectedAssets.size > 0 && (
                  <button
                    type="button"
                    onClick={bulkDeleteAssets}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {t("backupAssets.delete")} ({selectedAssets.size})
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Grid Canvas */}
            <div className="p-3.5">
              {displayedGridAssets.length === 0 ? (
                <div className="py-14 text-center text-xs text-theme-muted">
                  {t("backupAssets.noBackups")}
                </div>
              ) : (
                <div className={`grid ${getGridClass(imageSize)} gap-2.5`}>
                  {displayedGridAssets.map((asset) =>
                    renderBackupAssetCard(asset, true)
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          /* Folder View */
          <>
            {/* Row 1: Breadcrumbs + Recursive Stats */}
            <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/35 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 flex-wrap min-w-0">
                <button
                  type="button"
                  onClick={navigateHome}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium transition-colors ${
                    currentPath.length === 0
                      ? "bg-theme-primary text-white shadow-sm"
                      : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                  }`}
                >
                  <Home className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("backupAssets.title")}</span>
                </button>
                {currentPath.map((part, i) => (
                  <React.Fragment key={`${part}-${i}`}>
                    <ChevronRight className="w-3.5 h-3.5 text-theme-muted shrink-0" />
                    <button
                      type="button"
                      onClick={() => (i === 0 ? navigateToLibrary(part) : null)}
                      className={`px-2 py-0.5 rounded-md text-xs font-medium transition-colors truncate max-w-[200px] ${
                        i === currentPath.length - 1
                          ? "bg-theme-primary text-white shadow-sm"
                          : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                      }`}
                      title={part}
                    >
                      {part}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono tabular-nums">
                <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-text font-semibold">
                  Total: {currentLevelStats.total}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-blue-400">
                  Posters: {currentLevelStats.posters}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-pink-400">
                  Backgrounds: {currentLevelStats.backgrounds}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-indigo-400">
                  Seasons: {currentLevelStats.seasons}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-cyan-400">
                  Episodes: {currentLevelStats.titlecards}
                </span>
              </div>
            </div>

            {/* Row 2: Dense Toolbar */}
            <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/20 flex flex-wrap items-center justify-between gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder={t("backupAssets.searchPlaceholder")}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-7 w-full pl-8 pr-7 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {currentPath.length === 2 && (
                  <>
                    <CompactImageSizeSlider
                      compact
                      value={imageSize}
                      onChange={setImageSize}
                      storageKey="backup-assets-grid-size"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setBulkDeleteMode(!bulkDeleteMode);
                        if (bulkDeleteMode) clearSelection();
                      }}
                      className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                        bulkDeleteMode
                          ? "bg-orange-600 hover:bg-orange-700 border-orange-600 text-white"
                          : "bg-theme-bg border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover"
                      }`}
                    >
                      {bulkDeleteMode ? (
                        <Square className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <CheckSquare className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                      )}
                      <span>
                        {bulkDeleteMode
                          ? t("backupAssets.cancelSelection")
                          : t("backupAssets.selectMultiple")}
                      </span>
                    </button>
                  </>
                )}

                {/* Sorting */}
                <div className="relative" ref={sortDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setSortDropdownOpen(!sortDropdownOpen)}
                    className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text transition-colors"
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
                        "name_asc",
                        "name_desc",
                        "date_newest",
                        "date_oldest",
                      ].map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setSortOrder(opt);
                            setSortDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                            sortOrder === opt
                              ? "bg-theme-primary text-white font-medium"
                              : "text-theme-text hover:bg-theme-hover"
                          }`}
                        >
                          {t(sortLabelKeys[opt])}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => fetchAssets(true)}
                  className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover transition-colors"
                  title="Refresh"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              </div>
            </div>

            {/* Row 3: Bulk Selection Bar */}
            {bulkDeleteMode && currentPath.length === 2 && (
              <div className="px-3.5 py-1.5 border-b border-theme bg-theme-bg/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleSelectAllGrid}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text transition-colors"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-theme-primary" />
                    <span>{t("backupAssets.selectPage")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    disabled={selectedAssets.size === 0}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text disabled:opacity-40 transition-colors"
                  >
                    {t("backupAssets.clear")} ({selectedAssets.size})
                  </button>
                </div>

                {selectedAssets.size > 0 && (
                  <button
                    type="button"
                    onClick={bulkDeleteAssets}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {t("backupAssets.deleteSelected")} ({selectedAssets.size})
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Folder View Content Area */}
            <div className="p-3.5">
              {viewData?.type === "libraries" ? (
                viewData.items.length === 0 ? (
                  <div className="py-12 text-center text-xs text-theme-muted">
                    {t("backupAssets.noBackups")}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                    {viewData.items.map((lib) => {
                      const libStats = countFolderListStats(lib.folders || []);
                      return (
                        <button
                          key={lib.name}
                          type="button"
                          onClick={() => navigateToLibrary(lib.name)}
                          title={`${lib.name} · ${libStats.total} assets (P: ${libStats.posters} · B: ${libStats.backgrounds} · S: ${libStats.seasons} · E: ${libStats.titlecards})`}
                          className="group p-2.5 rounded-lg bg-theme-bg border border-theme hover:border-theme-primary hover:bg-theme-hover transition-colors text-left flex items-center gap-3"
                        >
                          <div className="p-2 rounded-md bg-theme-card border border-theme group-hover:bg-theme-primary group-hover:border-theme-primary transition-colors shrink-0">
                            <Archive className="w-4 h-4 text-theme-muted group-hover:text-white transition-colors" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="text-xs font-semibold text-theme-text truncate">
                              {lib.name}
                            </h3>
                            <span className="text-[10px] font-mono text-theme-muted tabular-nums">
                              {libStats.total} assets
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : viewData?.type === "folders" ? (
                viewData.items.length === 0 ? (
                  <div className="py-12 text-center text-xs text-theme-muted">
                    {t("backupAssets.noBackups")}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2">
                    {viewData.items.map((folder) => (
                      <button
                        key={folder.name}
                        type="button"
                        onClick={() =>
                          navigateToFolder(currentPath[0], folder.name)
                        }
                        className="group px-2.5 py-2 rounded-lg bg-theme-bg border border-theme hover:border-theme-primary hover:bg-theme-hover transition-colors flex items-center gap-2.5 text-left"
                      >
                        <div className="p-1.5 rounded-md bg-theme-card border border-theme group-hover:bg-theme-primary group-hover:border-theme-primary transition-colors shrink-0">
                          <Folder className="w-4 h-4 text-theme-muted group-hover:text-white transition-colors" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div
                            className="text-xs font-medium text-theme-text truncate"
                            title={folder.name}
                          >
                            {folder.name}
                          </div>
                          <div className="text-[10px] font-mono text-theme-muted">
                            {folder.asset_count} assets
                          </div>
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 text-theme-muted shrink-0" />
                      </button>
                    ))}
                  </div>
                )
              ) : displayedFolderAssets.length === 0 ? (
                <div className="py-12 text-center text-xs text-theme-muted">
                  {t("backupAssets.noBackups")}
                </div>
              ) : (
                (() => {
                  const portraitAssets = displayedFolderAssets.filter(
                    (a) => a.type !== "background" && a.type !== "titlecard"
                  );
                  const landscapeAssets = displayedFolderAssets.filter(
                    (a) => a.type === "background" || a.type === "titlecard"
                  );
                  const hasMixed =
                    portraitAssets.length > 0 && landscapeAssets.length > 0;

                  if (hasMixed) {
                    return (
                      <div className="space-y-4">
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-theme-muted">
                            Posters &amp; Seasons ({portraitAssets.length})
                          </div>
                          <div
                            className={`grid ${getGridClass(imageSize)} gap-2.5`}
                          >
                            {portraitAssets.map((a) =>
                              renderBackupAssetCard(a, false)
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-theme-muted">
                            Backgrounds &amp; Titlecards ({landscapeAssets.length})
                          </div>
                          <div
                            className={`grid ${getGridClass(imageSize)} gap-2.5`}
                          >
                            {landscapeAssets.map((a) =>
                              renderBackupAssetCard(a, false)
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div className={`grid ${getGridClass(imageSize)} gap-2.5`}>
                      {displayedFolderAssets.map((a) =>
                        renderBackupAssetCard(a, false)
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </>
        )}
      </WorkspaceCard>

      {/* 4. IMAGE PREVIEW MODAL */}
      {selectedImage && (
        <div
          className="app-dialog-backdrop fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => setSelectedImage(null)}
        >
          <div
            className="app-dialog-panel relative max-w-7xl w-full max-h-[90vh] bg-theme-card rounded-lg flex flex-col md:flex-row overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Image Area */}
            <div className="flex-1 bg-black/50 flex items-center justify-center p-4 min-h-[50vh]">
              <img
                src={selectedImage.url}
                alt={selectedImage.name}
                className="max-h-full max-w-full object-contain shadow-lg"
              />
            </div>

            {/* Sidebar */}
            <div className="w-full md:w-80 bg-theme-card p-6 border-l border-theme-border overflow-y-auto">
              <div className="flex justify-between items-start mb-6">
                <h3 className="text-xl font-bold">
                  {t("backupAssets.details")}
                </h3>
                <button
                  onClick={() => setSelectedImage(null)}
                  className="p-1 hover:bg-theme-hover rounded-full transition-colors"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="space-y-4 text-sm">
                <div className="bg-theme-bg p-3 rounded-lg border border-theme-border">
                  <label className="text-theme-muted text-xs uppercase font-bold block mb-1">
                    {t("backupAssets.nameLabel")}
                  </label>
                  <p className="break-all font-medium">{selectedImage.name}</p>
                </div>

                <div>
                  <label className="text-theme-muted text-xs uppercase font-bold block mb-1">
                    {t("backupAssets.pathLabel")}
                  </label>
                  <p className="break-all font-mono text-xs bg-theme-bg p-2 rounded border border-theme-border text-theme-muted">
                    {selectedImage.path}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-theme-bg p-2 rounded border border-theme-border">
                    <label className="text-theme-muted text-xs block">
                      {t("backupAssets.sizeLabel")}
                    </label>
                    <p className="font-mono">
                      {(selectedImage.size / 1024).toFixed(2)} KB
                    </p>
                  </div>
                  <div className="bg-theme-bg p-2 rounded border border-theme-border">
                    <label className="text-theme-muted text-xs block">
                      {t("backupAssets.modifiedLabel")}
                    </label>
                    <p className="font-mono text-xs">
                      {formatTimestamp(selectedImage.modified).split(",")[0]}
                    </p>
                  </div>
                </div>

                <div className="pt-6 flex gap-3 flex-col mt-auto">
                  <a
                    href={selectedImage.url}
                    download
                    className="flex items-center justify-center gap-2 btn bg-theme-primary text-white py-2.5 rounded-lg hover:opacity-90 transition-opacity"
                  >
                    <Download className="w-4 h-4" />{" "}
                    {t("backupAssets.download")}
                  </a>
                  {selectedImage?.is_configured && (
                    <button
                      onClick={() => {
                        const img = selectedImage;
                        setSelectedImage(null);
                        confirmRestore(img);
                      }}
                      className="flex items-center justify-center gap-2 btn bg-blue-500 text-white hover:bg-blue-600 py-2.5 rounded-lg transition-colors shadow-sm shadow-blue-500/20"
                    >
                      <UploadCloud className="w-4 h-4" /> {t("backupAssets.restore", "Restore")}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          t("backupAssets.deleteConfirm", {
                            name: selectedImage.name,
                          })
                        )
                      ) {
                        deleteAsset(selectedImage.path, selectedImage.name);
                        setSelectedImage(null);
                      }
                    }}
                    className="flex items-center justify-center gap-2 btn bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white border border-red-500/20 py-2.5 rounded-lg transition-all"
                  >
                    <Trash2 className="w-4 h-4" /> {t("backupAssets.delete")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Restore Mode Modal */}
      <RestoreModeModal
        show={advancedRestoreOpen}
        onClose={() => setAdvancedRestoreOpen(false)}
        onStart={(options) => {
          setAdvancedRestoreOpen(false);
          handleRunAdvancedRestore(options);
        }}
        loading={loading}
        status={{ running: false }}
        initialLibrary={initialRestoreLibrary}
        initialItem={initialRestoreItem}
      />
    </WorkspaceShell>
  );
}

export default BackupAssets;
