import React, { useState, useEffect, useRef } from "react";
import { WorkspaceShell, WorkspaceControlBar, WorkspaceCard } from "./workspace";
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
  FolderOpen,
  Film,
  Layers,
  Tv,
  Download,
  LayoutGrid,
  FolderTree,
  Home,
  CheckSquare,
  Square,
  Check,
  Calendar,
  HardDrive,
  X,
  ArrowUpDown,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import CompactImageSizeSlider from "./CompactImageSizeSlider";
import { useToast } from "../context/ToastContext";
import ScrollToButtons from "./ScrollToButtons";
import { buildResponsiveGridClass } from "../utils/gridClass";

const API_URL = "/api";

function ManualAssets() {
  const { t } = useTranslation();
  const { showSuccess, showError } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [libraries, setLibraries] = useState([]);
  const [totalAssets, setTotalAssets] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [expandedLibraries, setExpandedLibraries] = useState({});
  const [expandedFolders, setExpandedFolders] = useState({});
  const [selectedAssets, setSelectedAssets] = useState(new Set());
  const [bulkDeleteMode, setBulkDeleteMode] = useState(false);

  // --- SORTING STATE (ADDED) ---
  const [sortOrder, setSortOrder] = useState(() => {
    return localStorage.getItem("manual-assets-sort-order") || "name_asc";
  });
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const sortDropdownRef = useRef(null);

  useEffect(() => {
    localStorage.setItem("manual-assets-sort-order", sortOrder);
  }, [sortOrder]);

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

  // Sorting Helper Function (ADDED)
  const getSortedAssets = (assetsToSort) => {
    const sorted = [...assetsToSort];
    sorted.sort((a, b) => {
      if (sortOrder === "name_asc") return a.name.localeCompare(b.name);
      if (sortOrder === "name_desc") return b.name.localeCompare(a.name);

      // Handle date sorting
      const dateA = a.modified || a.created || 0;
      const dateB = b.modified || b.created || 0;

      if (sortOrder === "date_newest") return dateB - dateA;
      if (sortOrder === "date_oldest") return dateA - dateB;

      return 0;
    });
    return sorted;
  };

  // --- PAGINATION STATE ---
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(() => {
    const saved = localStorage.getItem("manual-assets-items-per-page"); // Use unique key
    return saved ? parseInt(saved) : 50;
  });
  // --- END PAGINATION STATE ---

  // View mode: 'folder' (default) or 'grid'
  const [viewMode, setViewMode] = useState(() => {
    const saved = localStorage.getItem("manual-assets-view-mode");
    return saved || "folder";
  });

  // Active library filter for grid view
  const [activeLibrary, setActiveLibrary] = useState("all");

  // Navigation state for folder view
  const [currentPath, setCurrentPath] = useState([]); // [libraryName, folderName]
  const [currentLibrary, setCurrentLibrary] = useState(null);
  const [currentFolder, setCurrentFolder] = useState(null);

  // Image size state with localStorage (2-20 range, default 5)
  const [imageSize, setImageSize] = useState(() => {
    const saved = localStorage.getItem("manual-assets-grid-size");
    const parsed = saved ? parseInt(saved) : 5;
    return Math.min(Math.max(parsed, 2), 20);
  });

  // Helper to encode path segments but keep slashes
  const safeEncodePath = (path) => {
    return path
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
  };

  // Dropdown state
  const [itemsPerPageDropdownOpen, setItemsPerPageDropdownOpen] =
    useState(false);
  const [itemsPerPageDropdownUp, setItemsPerPageDropdownUp] = useState(false);
  const itemsPerPageDropdownRef = useRef(null);

  // Save view mode to localStorage
  useEffect(() => {
    localStorage.setItem("manual-assets-view-mode", viewMode);
  }, [viewMode]);

  // Save image size to localStorage
  useEffect(() => {
    localStorage.setItem("manual-assets-grid-size", imageSize);
  }, [imageSize]);

  const getGridClass = (size) => buildResponsiveGridClass(size);

  // Fetch manual assets
  const fetchAssets = async (showToast = false) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_URL}/manual-assets-gallery`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      setLibraries(data.libraries || []);
      setTotalAssets(data.total_assets || 0);

      if (showToast && data.total_assets > 0) {
        showSuccess(
          `Loaded ${data.total_assets} manual asset(s) from ${data.libraries.length} library(ies)`
        );
      }
    } catch (error) {
      console.error("Error fetching manual assets:", error);
      const errorMsg = error.message || "Failed to load manual assets";
      setError(errorMsg);
      showError(errorMsg);
      setLibraries([]);
      setTotalAssets(0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssets();
  }, []);

  // Toggle library expansion
  const toggleLibrary = (libraryName) => {
    setExpandedLibraries((prev) => ({
      ...prev,
      [libraryName]: !prev[libraryName],
    }));
  };

  // Toggle folder expansion
  const toggleFolder = (folderPath) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderPath]: !prev[folderPath],
    }));
  };

  // Handle asset selection for bulk delete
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

  // Clear selection
  const clearSelection = () => {
    setSelectedAssets(new Set());
  };

  // Delete single asset
  const deleteAsset = async (assetPath, assetName) => {
    if (!confirm(`Are you sure you want to delete "${assetName}"?`)) {
      return;
    }

    try {
      // FIX: Use safeEncodePath instead of encodeURIComponent
      const response = await fetch(
        `${API_URL}/manual-assets/${safeEncodePath(assetPath)}`,
        {
          method: "DELETE",
        }
      );

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || "Failed to delete asset");
      }

      showSuccess(`Deleted "${assetName}"`);
      fetchAssets(); // Refresh list
    } catch (error) {
      showError(`Failed to delete: ${error.message}`);
    }
  };

  // Bulk delete assets
  const bulkDeleteAssets = async () => {
    if (selectedAssets.size === 0) {
      showError("No assets selected");
      return;
    }

    if (
      !confirm(
        `Are you sure you want to delete ${selectedAssets.size} asset(s)?`
      )
    ) {
      return;
    }

    try {
      const response = await fetch(`${API_URL}/manual-assets/bulk-delete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          paths: Array.from(selectedAssets),
        }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || "Failed to delete assets");
      }

      const data = await response.json();
      if (data.failed && data.failed.length > 0) {
        showError(
          `Deleted ${data.deleted.length} asset(s). ${data.failed.length} failed.`
        );
      } else {
        showSuccess(`Successfully deleted ${data.deleted.length} asset(s)`);
      }

      clearSelection();
      setBulkDeleteMode(false);
      fetchAssets(); // Refresh list
    } catch (error) {
      showError(`Bulk delete failed: ${error.message}`);
    }
  };

  // Check if asset matches search query
  const matchesSearch = (asset, folder, library) => {
    if (!searchQuery.trim()) return true;

    const query = searchQuery.toLowerCase();
    return (
      asset.name.toLowerCase().includes(query) ||
      folder.name.toLowerCase().includes(query) ||
      library.name.toLowerCase().includes(query) ||
      asset.type.toLowerCase().includes(query)
    );
  };

  // Get asset type icon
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
        return <ImageIcon className="w-4 h-4" />;
    }
  };

  // Get asset type badge color
  const getAssetTypeBadgeColor = (type) => {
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

  // Get asset aspect ratio based on type
  const getAssetAspectRatio = (type) => {
    switch (type) {
      case "background":
      case "titlecard":
        return "aspect-[16/9]"; // Landscape for backgrounds and title cards
      case "poster":
      case "season":
      default:
        return "aspect-[2/3]"; // Portrait for posters and seasons
    }
  };

  // Helper function to get media type label
  const getMediaTypeLabel = (type) => {
    switch (type) {
      case "poster":
        return "Movie";
      case "background":
        return "Background";
      case "season":
        return "Season";
      case "titlecard":
        return "Episode";
      default:
        return "Asset";
    }
  };

  // Get color for media type badge
  const getMediaTypeColor = (type) => {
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

  // Format timestamp for display
  const formatTimestamp = () => {
    try {
      return new Date().toLocaleString("sv-SE").replace("T", " ");
    } catch (e) {
      return "Unknown";
    }
  };

  // --- NEW: Reset page when filters change ---
  useEffect(() => {
    setCurrentPage(1); // Reset to page 1 on search, view mode, or active library change
  }, [searchQuery, viewMode, activeLibrary, currentPath, itemsPerPage]);

  // --- NEW: Items per page handler ---
  const handleItemsPerPageChange = (value) => {
    setItemsPerPage(value);
    localStorage.setItem("manual-assets-items-per-page", value.toString());
    setCurrentPage(1); // Reset to first page
  };

  // Flatten all assets for grid view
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
              });
            }
          }
        });
      });
    });
    return getSortedAssets(allAssets);
  };

  // Folder view navigation
  const navigateHome = () => {
    setCurrentPath([]);
    setCurrentLibrary(null);
    setCurrentFolder(null);
    setSearchQuery("");
  };

  const navigateToLibrary = (libraryName) => {
    setCurrentPath([libraryName]);
    setCurrentLibrary(libraryName);
    setCurrentFolder(null);
    setSearchQuery("");
  };

  const navigateToFolder = (libraryName, folderName) => {
    setCurrentPath([libraryName, folderName]);
    setCurrentLibrary(libraryName);
    setCurrentFolder(folderName);
    setSearchQuery("");
  };

  const navigateToLevel = (level) => {
    if (level === 0) {
      navigateHome();
    } else if (level === 1 && currentPath[0]) {
      navigateToLibrary(currentPath[0]);
    }
  };

  // Get current view data for folder view
  const getCurrentViewData = () => {
    if (currentPath.length === 0) {
      // Libraries Level
      const filteredLibraries = libraries.filter((lib) =>
        lib.name.toLowerCase().includes(searchQuery.toLowerCase())
      );
      // Apply the selected sort order
      return {
        type: "libraries",
        items: getSortedAssets(filteredLibraries),
      };
    } else if (currentPath.length === 1) {
      // Folders Level
      const library = libraries.find((lib) => lib.name === currentPath[0]);
      if (!library) return { type: "folders", items: [] };

      const filteredFolders = library.folders.filter((folder) =>
        folder.name.toLowerCase().includes(searchQuery.toLowerCase())
      );

      // Apply the selected sort order
      return {
        type: "folders",
        items: getSortedAssets(filteredFolders),
      };
    } else if (currentPath.length === 2) {
      // Assets Level
      const library = libraries.find((lib) => lib.name === currentPath[0]);
      if (!library) return { type: "assets", items: [] };
      const folder = library.folders.find((f) => f.name === currentPath[1]);
      if (!folder) return { type: "assets", items: [] };

      const filteredAssets = folder.assets.filter((asset) =>
        asset.name.toLowerCase().includes(searchQuery.toLowerCase())
      );

      return {
        type: "assets",
        items: getSortedAssets(filteredAssets),
      };
    }
    return { type: "libraries", items: [] };
  };

  // --- NEW: Grid View Pagination Logic ---
  const allGridAssets = viewMode === "grid" ? getAllAssets() : [];
  const totalGridPages = Math.ceil(allGridAssets.length / itemsPerPage);
  const displayedGridAssets = allGridAssets.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const toggleSelectAllGrid = () => {
    if (selectedAssets.size === displayedGridAssets.length) {
      clearSelection();
    } else {
      setSelectedAssets(
        new Set(displayedGridAssets.map((asset) => asset.path))
      );
    }
  };
  // --- END Grid View Pagination ---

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
  const totalFolderPages = Math.ceil(allFolderAssets.length / itemsPerPage);
  const displayedFolderAssets = allFolderAssets.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const getCurrentFolderStats = () => {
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
  const currentLevelStats = getCurrentFolderStats();

  const toggleSelectAllCurrentPage = (itemsOnPage) => {
    if (itemsOnPage.length === 0) return;
    if (selectedAssets.size === itemsOnPage.length) {
      clearSelection();
    } else {
      setSelectedAssets(new Set(itemsOnPage.map((asset) => asset.path)));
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

  const renderManualAssetCard = (asset, showLocation = false) => {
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
          )} bg-theme-bg-dark relative cursor-pointer overflow-hidden`}
          onClick={() => {
            if (bulkDeleteMode) {
              toggleAssetSelection(asset.path);
            } else {
              setSelectedImage(asset);
            }
          }}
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
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                deleteAsset(asset.path, asset.name);
              }}
              className="absolute top-1.5 right-1.5 z-10 p-1.5 rounded-md bg-black/70 hover:bg-red-600 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
              title="Delete"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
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
                ? `${asset.libraryName} / ${asset.folderName}`
                : `${(asset.size / 1024).toFixed(0)} KB`}
            </span>
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase tracking-wide shrink-0 ${getAssetTypeBadgeColor(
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
          <div className="text-center">
            <Loader2 className="w-8 h-8 animate-spin text-theme-primary mx-auto mb-3" />
            <p className="text-xs text-theme-muted">Loading manual assets...</p>
          </div>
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
            <div>
              <h3 className="text-sm font-semibold text-red-400">
                Error Loading Manual Assets
              </h3>
              <p className="text-xs text-red-300/80 mt-0.5">{error}</p>
            </div>
          </div>
        </div>
      </WorkspaceShell>
    );
  }

  const activeItemsList =
    viewMode === "grid" ? allGridAssets : allFolderAssets;
  const activeDisplayedItems =
    viewMode === "grid" ? displayedGridAssets : displayedFolderAssets;
  const activeTotalPages =
    viewMode === "grid" ? totalGridPages : totalFolderPages;
  const showFooterPagination =
    totalAssets > 0 &&
    (viewMode === "grid"
      ? allGridAssets.length > 0
      : viewData?.type === "assets" && allFolderAssets.length > 0);
  const startItemNum =
    activeItemsList.length > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0;
  const endItemNum = Math.min(currentPage * itemsPerPage, activeItemsList.length);

  return (
    <WorkspaceShell>
      <ScrollToButtons />

      <WorkspaceControlBar
        icon={FolderOpen}
        title="Manual Assets"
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
              <span>Grid View</span>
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
              <span>Folder View</span>
            </button>
          </div>
        }
      />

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
                  {viewMode === "grid" && allGridAssets.length !== totalAssets && (
                    <span className="ml-1.5">({totalAssets} total)</span>
                  )}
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
        {totalAssets === 0 ? (
          <div className="py-14 px-4 text-center">
            <FolderOpen className="w-8 h-8 text-theme-muted/50 mx-auto mb-2" />
            <h3 className="text-sm font-semibold text-theme-text mb-1">
              No Manual Assets Found
            </h3>
            <p className="text-xs text-theme-muted max-w-md mx-auto">
              Assets saved without overlay processing will appear here. Use the Asset Replacer with the overlay toggle OFF to save assets to the manualassets/ folder.
            </p>
          </div>
        ) : viewMode === "grid" ? (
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
                <Folder className="w-3.5 h-3.5 shrink-0" />
                <span>All Libraries</span>
                <span
                  className={`text-[10px] font-mono tabular-nums ${
                    activeLibrary === "all" ? "text-white/90" : "text-theme-muted"
                  }`}
                >
                  {overallStats.total}
                </span>
              </button>

              {libraries.map((library) => {
                const count = library.folders.reduce(
                  (sum, f) => sum + f.asset_count,
                  0
                );
                const isActive = activeLibrary === library.name;
                return (
                  <button
                    key={library.name}
                    type="button"
                    onClick={() => setActiveLibrary(library.name)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      isActive
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    <Folder className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate max-w-[160px]">
                      {library.name}
                    </span>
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
                    placeholder="Search assets..."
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
                  storageKey="manual-assets-grid-size"
                />

                {/* Sort Dropdown */}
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
                  <span>{bulkDeleteMode ? "Cancel" : "Select"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => fetchAssets(true)}
                  disabled={loading}
                  className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover disabled:opacity-50 transition-colors"
                  title="Refresh"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-theme-primary shrink-0 ${
                      loading ? "animate-spin" : ""
                    }`}
                  />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              </div>
            </div>

            {/* Row 3: Bulk Delete Controls */}
            {bulkDeleteMode && (
              <div className="px-3.5 py-1.5 border-b border-theme bg-theme-bg/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleSelectAllCurrentPage(displayedGridAssets)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text transition-colors"
                  >
                    {selectedAssets.size === displayedGridAssets.length &&
                    displayedGridAssets.length > 0 ? (
                      <Square className="w-3.5 h-3.5 text-theme-primary" />
                    ) : (
                      <CheckSquare className="w-3.5 h-3.5 text-theme-primary" />
                    )}
                    <span>
                      {selectedAssets.size === displayedGridAssets.length &&
                      displayedGridAssets.length > 0
                        ? "Deselect Page"
                        : "Select Page"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    disabled={selectedAssets.size === 0}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text disabled:opacity-40 transition-colors"
                  >
                    Clear ({selectedAssets.size})
                  </button>
                </div>

                {selectedAssets.size > 0 && (
                  <button
                    type="button"
                    onClick={bulkDeleteAssets}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete ({selectedAssets.size})</span>
                  </button>
                )}
              </div>
            )}

            {/* Grid Canvas */}
            <div className="p-3.5">
              {displayedGridAssets.length === 0 ? (
                <div className="py-14 text-center">
                  <Search className="w-8 h-8 text-theme-muted/50 mx-auto mb-2" />
                  <p className="text-xs text-theme-muted">
                    No matching manual assets found.
                  </p>
                </div>
              ) : (
                <div className={`grid ${getGridClass(imageSize)} gap-2.5`}>
                  {displayedGridAssets.map((asset) =>
                    renderManualAssetCard(asset, true)
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          /* Folder View */
          <>
            {/* Row 1: Breadcrumbs + Live Level Stats */}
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
                  <span>Assets</span>
                </button>
                {currentPath.map((pathPart, index) => (
                  <React.Fragment key={`${pathPart}-${index}`}>
                    <ChevronRight className="w-3.5 h-3.5 text-theme-muted shrink-0" />
                    <button
                      type="button"
                      onClick={() => navigateToLevel(index + 1)}
                      className={`px-2 py-0.5 rounded-md text-xs font-medium transition-colors truncate max-w-[200px] ${
                        index === currentPath.length - 1
                          ? "bg-theme-primary text-white shadow-sm"
                          : "bg-theme-bg border border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                      }`}
                      title={pathPart}
                    >
                      {pathPart}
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
                  placeholder={
                    currentPath.length === 0
                      ? "Search libraries..."
                      : currentPath.length === 1
                      ? "Search items..."
                      : "Search assets..."
                  }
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
                      storageKey="manual-assets-grid-size"
                      min={2}
                      max={20}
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
                      <span>{bulkDeleteMode ? "Cancel" : "Select"}</span>
                    </button>
                  </>
                )}

                {/* Sort Dropdown */}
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

            {/* Row 3: Bulk Delete Bar (Assets level) */}
            {currentPath.length === 2 && bulkDeleteMode && (
              <div className="px-3.5 py-1.5 border-b border-theme bg-theme-bg/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleSelectAllCurrentPage(displayedFolderAssets)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text transition-colors"
                  >
                    {selectedAssets.size === displayedFolderAssets.length &&
                    displayedFolderAssets.length > 0 ? (
                      <Square className="w-3.5 h-3.5 text-theme-primary" />
                    ) : (
                      <CheckSquare className="w-3.5 h-3.5 text-theme-primary" />
                    )}
                    <span>
                      {selectedAssets.size === displayedFolderAssets.length &&
                      displayedFolderAssets.length > 0
                        ? "Deselect Page"
                        : "Select Page"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    disabled={selectedAssets.size === 0}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text disabled:opacity-40 transition-colors"
                  >
                    Clear ({selectedAssets.size})
                  </button>
                </div>

                {selectedAssets.size > 0 && (
                  <button
                    type="button"
                    onClick={bulkDeleteAssets}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete ({selectedAssets.size})</span>
                  </button>
                )}
              </div>
            )}

            {/* Folder View Content Area */}
            <div className="p-3.5">
              {viewData?.type === "libraries" ? (
                viewData.items.length === 0 ? (
                  <div className="py-12 text-center text-xs text-theme-muted">
                    No matching libraries found.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                    {viewData.items.map((library) => {
                      const libStats = countFolderListStats(library.folders || []);
                      return (
                        <button
                          key={library.name}
                          type="button"
                          onClick={() => navigateToLibrary(library.name)}
                          title={`${library.name} · ${libStats.total} assets (P: ${libStats.posters} · B: ${libStats.backgrounds} · S: ${libStats.seasons} · E: ${libStats.titlecards})`}
                          className="group p-2.5 rounded-lg bg-theme-bg border border-theme hover:border-theme-primary hover:bg-theme-hover transition-colors text-left flex items-center gap-3"
                        >
                          <div className="p-2 rounded-md bg-theme-card border border-theme group-hover:bg-theme-primary group-hover:border-theme-primary transition-colors shrink-0">
                            <Folder className="w-4 h-4 text-theme-muted group-hover:text-white transition-colors" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="text-xs font-semibold text-theme-text truncate">
                              {library.name}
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
                    No matching folders found.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2">
                    {viewData.items.map((folder) => (
                      <button
                        key={folder.path}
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
                  No matching assets found.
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
                              renderManualAssetCard(a, false)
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
                              renderManualAssetCard(a, false)
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div className={`grid ${getGridClass(imageSize)} gap-2.5`}>
                      {displayedFolderAssets.map((a) =>
                        renderManualAssetCard(a, false)
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </>
        )}
      </WorkspaceCard>

      {/* Image Preview Modal */}
      {selectedImage && (
        <div
          className="app-dialog-backdrop fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
          onClick={() => setSelectedImage(null)}
        >
          <div
            className="app-dialog-panel relative max-w-7xl max-h-[90vh] bg-theme-card rounded-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setSelectedImage(null)}
              className="absolute top-4 right-4 z-10 p-2 bg-black/50 hover:bg-black/70 text-white rounded-lg transition-colors"
            >
              <X className="w-6 h-6" />
            </button>

            <div className="flex flex-col md:flex-row max-h-[90vh]">
              {/* Image */}
              <div className="flex-1 flex items-center justify-center bg-black p-4">
                <img
                  src={selectedImage.url}
                  alt={selectedImage.name}
                  className="max-w-full max-h-[80vh] object-contain"
                />
              </div>

              {/* Info Panel */}
              <div className="md:w-80 p-6 bg-theme-card overflow-y-auto">
                <h3 className="text-xl font-bold text-theme-text mb-4">
                  Asset Details
                </h3>

                <div className="space-y-4">
                  {/* Media Type */}
                  <div>
                    <label className="text-sm text-theme-muted">
                      {t("common.mediaType")}
                    </label>
                    <div className="mt-1">
                      <span
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded border text-sm font-medium ${getMediaTypeColor(
                          selectedImage.type
                        )}`}
                      >
                        {t(
                          `common.${getMediaTypeLabel(
                            selectedImage.type
                          ).toLowerCase()}`
                        )}
                      </span>
                    </div>
                  </div>

                  <div>
                    <label className="text-sm text-theme-muted">Name</label>
                    <p className="text-theme-text break-all mt-1">
                      {selectedImage.name}
                    </p>
                  </div>

                  <div>
                    <label className="text-sm text-theme-muted">Type</label>
                    <div
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs font-medium mt-1 ${getAssetTypeBadgeColor(
                        selectedImage.type
                      )}`}
                    >
                      {getAssetTypeIcon(selectedImage.type)}
                      <span className="capitalize">{selectedImage.type}</span>
                    </div>
                  </div>

                  {/* Timestamp */}
                  <div>
                    <label className="text-sm text-theme-muted flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      {t("common.lastViewed")}
                    </label>
                    <p className="text-theme-text mt-1 text-sm">
                      {formatTimestamp()}
                    </p>
                  </div>

                  <div>
                    <label className="text-sm text-theme-muted flex items-center gap-1">
                      <HardDrive className="w-3.5 h-3.5" />
                      {t("common.path")}
                    </label>
                    <p className="text-theme-text text-sm break-all mt-1 font-mono bg-theme-bg p-2 rounded border border-theme">
                      {selectedImage.path}
                    </p>
                  </div>

                  <div>
                    <label className="text-sm text-theme-muted">
                      {t("common.size")}
                    </label>
                    <p className="text-theme-text mt-1">
                      {(selectedImage.size / 1024).toFixed(2)} KB
                    </p>
                  </div>

                  <div className="pt-4 border-t border-theme space-y-2">
                    <a
                      href={selectedImage.url}
                      download={selectedImage.name}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-theme-primary hover:opacity-90 text-white rounded-lg transition-all"
                    >
                      <Download className="w-4 h-4" />
                      Download
                    </a>
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            `Delete "${selectedImage.name}"? This cannot be undone.`
                          )
                        ) {
                          deleteAsset(selectedImage.path, selectedImage.name);
                          setSelectedImage(null);
                        }
                      }}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-400 rounded-lg transition-all"
                    >
                      <Trash2 className="w-4 h-4" />
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}

export default ManualAssets;
