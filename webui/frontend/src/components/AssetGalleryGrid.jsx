import React, { useState, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import {
  ImageIcon,
  Folder,
  Trash2,
  RefreshCw,
  Loader2,
  Search,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  Square,
  ArrowUpDown,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import CompactImageSizeSlider from "./CompactImageSizeSlider";
import { useToast } from "../context/ToastContext";
import ConfirmDialog from "./ConfirmDialog";
import AssetReplacer from "./AssetReplacer";
import ScrollToButtons from "./ScrollToButtons";
import ImagePreviewModal from "./ImagePreviewModal";
import { buildResponsiveGridClass } from "../utils/gridClass";
import { WorkspaceCard } from "./workspace";

const API_URL = "/api";

const safeEncodePath = (path) =>
  path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

const getTypeColor = (type) => {
  switch (type) {
    case "Collection":
      return "bg-amber-500/20 text-amber-400 border-amber-500/50";
    case "Movie":
      return "bg-blue-500/20 text-blue-400 border-blue-500/50";
    case "Show":
      return "bg-purple-500/20 text-purple-400 border-purple-500/50";
    case "Season":
      return "bg-indigo-500/20 text-indigo-400 border-indigo-500/50";
    case "Episode":
      return "bg-cyan-500/20 text-cyan-400 border-cyan-500/50";
    case "Background":
      return "bg-pink-500/20 text-pink-400 border-pink-500/50";
    default:
      return "bg-gray-500/20 text-gray-400 border-gray-500/50";
  }
};

const formatTimestamp = () => {
  try {
    return new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return "Unknown";
  }
};

const getPageNumbers = (currentPage, totalPages) => {
  const pages = [];
  const maxPagesToShow = 5;
  const half = Math.floor(maxPagesToShow / 2);

  if (totalPages <= maxPagesToShow + 2) {
    for (let i = 1; i <= totalPages; i++) {
      pages.push(i);
    }
  } else {
    pages.push(1);
    if (currentPage > half + 2) {
      pages.push("...");
    }

    let start = Math.max(2, currentPage - half);
    let end = Math.min(totalPages - 1, currentPage + half);
    if (currentPage <= half + 2) {
      end = maxPagesToShow - 1;
    }
    if (currentPage >= totalPages - half - 1) {
      start = totalPages - maxPagesToShow + 2;
    }

    for (let i = start; i <= end; i++) {
      pages.push(i);
    }

    if (currentPage < totalPages - half - 1) {
      pages.push("...");
    }
    pages.push(totalPages);
  }

  return pages;
};

function AssetGalleryGrid({ config }) {
  const { t } = useTranslation();
  const location = useLocation();
  const { showSuccess, showError } = useToast();

  const {
    folderCountKey,
    imagesEndpointPrefix,
    deleteEndpointPrefix,
    sizeStorageKey,
    itemsPerPageStorageKey,
    aspectClass,
    getSubtitle,
    getMediaType,
    getMessages,
  } = config;

  const msgs = getMessages(t);

  const [folders, setFolders] = useState([]);
  const [activeFolder, setActiveFolder] = useState(null);
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [error, setError] = useState(null);

  const [selectedImage, setSelectedImage] = useState(null);
  const [deletingImage, setDeletingImage] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [searchTerm, setSearchTerm] = useState(
    () => location.state?.globalSearchTerm || ""
  );
  const pendingGlobalFolderRef = useRef(
    location.state?.globalSearchFolder || null
  );
  const lastGlobalSearchTsRef = useRef(null);

  const [sortOrder, setSortOrder] = useState(
    () => localStorage.getItem("gallery-sort-order") || "name_asc"
  );
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const sortDropdownRef = useRef(null);

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(() => {
    const saved = localStorage.getItem(itemsPerPageStorageKey);
    return saved ? parseInt(saved, 10) : 25;
  });

  const [selectMode, setSelectMode] = useState(false);
  const [selectedImages, setSelectedImages] = useState([]);
  const [replacerOpen, setReplacerOpen] = useState(false);
  const [assetToReplace, setAssetToReplace] = useState(null);
  const [cacheBuster, setCacheBuster] = useState(Date.now());

  const [imageSize, setImageSize] = useState(() => {
    const saved = localStorage.getItem(sizeStorageKey);
    const parsed = saved ? parseInt(saved, 10) : 5;
    return Math.min(Math.max(Number.isFinite(parsed) ? parsed : 5, 2), 20);
  });

  useEffect(() => {
    localStorage.setItem("gallery-sort-order", sortOrder);
  }, [sortOrder]);

  useEffect(() => {
    const stateTerm = location.state?.globalSearchTerm;
    const stateFolder = location.state?.globalSearchFolder;
    if (stateTerm === undefined && stateFolder === undefined) return;
    const jumpTs =
      location.state?.ts || `${stateFolder || ""}:${stateTerm || ""}`;
    if (lastGlobalSearchTsRef.current === jumpTs) return;
    lastGlobalSearchTsRef.current = jumpTs;

    if (typeof stateTerm === "string") {
      setSearchTerm(stateTerm);
    }
    if (stateFolder) {
      if (folders.length > 0) {
        const matched = folders.find(
          (f) => f.name === stateFolder || f.path === stateFolder
        );
        if (matched) {
          pendingGlobalFolderRef.current = null;
          setActiveFolder(matched);
          return;
        }
      }
      pendingGlobalFolderRef.current = stateFolder;
    }
  }, [location.state, folders]);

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

  const fetchFolders = async (showNotification = false) => {
    try {
      const response = await fetch(`${API_URL}/assets-folders`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const loadedFolders = data.folders || [];
      setFolders(loadedFolders);
      setError(null);

      if (showNotification && loadedFolders) {
        const totalCount = loadedFolders.reduce(
          (sum, folder) => sum + (folder[folderCountKey] || 0),
          0
        );
        const populatedCount = loadedFolders.filter(
          (f) => (f[folderCountKey] || 0) > 0
        ).length;

        if (totalCount > 0) {
          showSuccess(msgs.foldersLoaded(populatedCount, totalCount));
        } else {
          showSuccess(msgs.foldersFoundEmpty(loadedFolders.length));
        }
      }

      if (loadedFolders.length > 0) {
        const requestedFolder = pendingGlobalFolderRef.current;
        if (requestedFolder) {
          const matched = loadedFolders.find(
            (f) => f.name === requestedFolder || f.path === requestedFolder
          );
          if (matched) {
            pendingGlobalFolderRef.current = null;
            setActiveFolder(matched);
            return;
          }
        }
        if (!activeFolder) {
          const folderWithImages = loadedFolders.find(
            (f) => (f[folderCountKey] || 0) > 0
          );
          if (folderWithImages) {
            setActiveFolder(folderWithImages);
          }
        }
      }
    } catch (err) {
      console.error("Error fetching folders:", err);
      const errorMsg = err.message || msgs.loadFoldersError;
      setError(errorMsg);
      showError(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  const fetchFolderImages = async (
    folder,
    showNotification = false,
    keepScrollPosition = false
  ) => {
    if (!folder) return;
    if (!keepScrollPosition) {
      setImagesLoading(true);
    }
    try {
      const response = await fetch(
        `${API_URL}/assets-folder-images/${imagesEndpointPrefix}/${folder.path}`
      );
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const loadedImages = data.images || [];
      setImages(loadedImages);
      setError(null);

      if (showNotification && loadedImages.length > 0) {
        showSuccess(msgs.imagesLoaded(loadedImages.length, folder.name));
      }
    } catch (err) {
      console.error("Error fetching images:", err);
      const errorMsg = err.message || msgs.loadImagesError(folder.name);
      setError(errorMsg);
      showError(errorMsg);
      setImages([]);
    } finally {
      if (!keepScrollPosition) {
        setImagesLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchFolders(false);
  }, []);

  useEffect(() => {
    if (activeFolder) {
      setSelectedImages([]);
      setSelectMode(false);
      fetchFolderImages(activeFolder, false);
    }
  }, [activeFolder]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, activeFolder, itemsPerPage, sortOrder]);

  const deleteSingleAsset = async (imagePath, imageName, event) => {
    if (event) event.stopPropagation();

    setDeletingImage(imagePath);
    try {
      const response = await fetch(
        `${API_URL}/${deleteEndpointPrefix}/${safeEncodePath(imagePath)}`,
        { method: "DELETE" }
      );

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || msgs.deleteFailedFallback);
      }

      const data = await response.json();
      if (data.success) {
        showSuccess(msgs.deleteSuccess(imageName));
        setImages((prev) => prev.filter((img) => img.path !== imagePath));
        if (selectedImage && selectedImage.path === imagePath) {
          setSelectedImage(null);
        }
        fetchFolders(false);
      } else {
        throw new Error(data.message || msgs.deleteFailedFallback);
      }
    } catch (err) {
      console.error("Error deleting asset:", err);
      showError(msgs.deleteError(err.message));
    } finally {
      setDeletingImage(null);
    }
  };

  const bulkDeleteAssets = async () => {
    if (selectedImages.length === 0) return;

    setDeletingImage("bulk");
    try {
      const response = await fetch(
        `${API_URL}/${deleteEndpointPrefix}/bulk-delete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paths: selectedImages }),
        }
      );

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || msgs.bulkDeleteFailedFallback);
      }

      const data = await response.json();
      if (data.success) {
        const deletedCount = data.deleted.length;
        const failedCount = data.failed.length;

        if (failedCount > 0) {
          showError(msgs.bulkDeletePartial(deletedCount, failedCount));
        } else {
          showSuccess(msgs.bulkDeleteSuccess(deletedCount));
        }

        setImages((prev) =>
          prev.filter((img) => !data.deleted.includes(img.path))
        );
        setSelectedImages([]);
        setSelectMode(false);
        fetchFolders(false);
      } else {
        throw new Error(data.message || msgs.bulkDeleteFailedFallback);
      }
    } catch (err) {
      console.error("Error bulk deleting assets:", err);
      showError(msgs.deleteError(err.message));
    } finally {
      setDeletingImage(null);
    }
  };

  const toggleImageSelection = (imagePath) => {
    setSelectedImages((prev) =>
      prev.includes(imagePath)
        ? prev.filter((path) => path !== imagePath)
        : [...prev, imagePath]
    );
  };

  const cancelSelectMode = () => {
    setSelectMode(false);
    setSelectedImages([]);
  };

  const handleItemsPerPageChange = (value) => {
    setItemsPerPage(value);
    localStorage.setItem(itemsPerPageStorageKey, value.toString());
    setCurrentPage(1);
  };

  const getSortedImages = (imagesToSort) => {
    const sorted = [...imagesToSort];
    sorted.sort((a, b) => {
      const getNameForSort = (img) => {
        const parts = img.path.split(/[\\/]/);
        return parts.length > 1 ? parts[parts.length - 2] : img.name;
      };

      const nameA = getNameForSort(a).toLowerCase();
      const nameB = getNameForSort(b).toLowerCase();

      if (sortOrder === "name_asc") return nameA.localeCompare(nameB);
      if (sortOrder === "name_desc") return nameB.localeCompare(nameA);

      const dateA = a.modified || a.created || 0;
      const dateB = b.modified || b.created || 0;

      if (sortOrder === "date_newest") return dateB - dateA;
      if (sortOrder === "date_oldest") return dateA - dateB;

      return 0;
    });
    return sorted;
  };

  const filteredImages = images.filter(
    (img) =>
      img.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      img.path.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const sortedImages = getSortedImages(filteredImages);

  const totalPages = Math.ceil(sortedImages.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const displayedImages = sortedImages.slice(startIndex, endIndex);

  const toggleSelectAll = () => {
    if (selectedImages.length === displayedImages.length) {
      setSelectedImages([]);
    } else {
      setSelectedImages(displayedImages.map((img) => img.path));
    }
  };

  const populatedFolders = folders.filter(
    (folder) => (folder[folderCountKey] || 0) > 0
  );

  return (
    <>
      <ScrollToButtons />

      <WorkspaceCard
        padding="none"
        footer={
          sortedImages.length > 0 && !loading && !imagesLoading && !error ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-theme-muted">
                <span>
                  Showing{" "}
                  <strong className="font-mono text-theme-text">
                    {startIndex + 1}–{Math.min(endIndex, sortedImages.length)}
                  </strong>{" "}
                  of{" "}
                  <strong className="font-mono text-theme-text">
                    {sortedImages.length}
                  </strong>
                  {images.length !== sortedImages.length && (
                    <span className="ml-1.5 text-theme-muted">
                      ({images.length} total)
                    </span>
                  )}
                </span>

                <div className="flex items-center gap-1.5">
                  <span>{msgs.itemsPerPageLabel}:</span>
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

              {totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                    className="h-7 min-w-[28px] px-1.5 inline-flex items-center justify-center rounded-md bg-theme-bg border border-theme hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    title={t("pagination.previous", "Previous")}
                  >
                    <ChevronLeft className="w-3.5 h-3.5 text-theme-text" />
                  </button>

                  {getPageNumbers(currentPage, totalPages).map((page, idx) =>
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
                      setCurrentPage(Math.min(totalPages, currentPage + 1))
                    }
                    disabled={currentPage === totalPages}
                    className="h-7 min-w-[28px] px-1.5 inline-flex items-center justify-center rounded-md bg-theme-bg border border-theme hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    title={t("pagination.next", "Next")}
                  >
                    <ChevronRight className="w-3.5 h-3.5 text-theme-text" />
                  </button>
                </div>
              )}
            </div>
          ) : null
        }
      >
        {/* Row 1: Compact Library Folder Strip */}
        {populatedFolders.length > 0 && (
          <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/35 flex flex-wrap items-center gap-1.5">
            {populatedFolders.map((folder) => {
              const isActive = activeFolder?.path === folder.path;
              return (
                <button
                  key={folder.path}
                  type="button"
                  onClick={() => setActiveFolder(folder)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                    isActive
                      ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                      : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                  }`}
                >
                  <Folder className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[160px]">{folder.name}</span>
                  <span
                    className={`text-[10px] font-mono tabular-nums ${
                      isActive ? "text-white/90" : "text-theme-muted"
                    }`}
                  >
                    {folder[folderCountKey]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Row 2: Dense Action & Search Toolbar */}
        <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/20 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder={
                  activeFolder
                    ? msgs.searchPlaceholder(activeFolder.name)
                    : t("common.search", "Search...")
                }
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                disabled={!activeFolder}
                className="h-7 w-full pl-8 pr-7 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary disabled:opacity-50"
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

            {activeFolder && !imagesLoading && (
              <span className="text-[11px] font-mono text-theme-muted whitespace-nowrap tabular-nums">
                {searchTerm
                  ? `${filteredImages.length} / ${images.length}`
                  : `${images.length}`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <CompactImageSizeSlider
              compact
              value={imageSize}
              onChange={setImageSize}
              storageKey={sizeStorageKey}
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

            {activeFolder && images.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  selectMode ? cancelSelectMode() : setSelectMode(true)
                }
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
                <span>{selectMode ? msgs.cancelSelect : msgs.select}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                fetchFolders(true);
                if (activeFolder) {
                  fetchFolderImages(activeFolder, true);
                }
              }}
              disabled={loading || imagesLoading}
              className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              title={msgs.refresh}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-theme-primary shrink-0 ${
                  loading || imagesLoading ? "animate-spin" : ""
                }`}
              />
              <span className="hidden sm:inline">{msgs.refresh}</span>
            </button>
          </div>
        </div>

        {/* Row 3: Inline Bulk Selection Bar */}
        {selectMode && (
          <div className="px-3.5 py-1.5 border-b border-theme bg-theme-bg/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-theme-card border border-theme hover:border-theme-primary text-theme-text transition-colors"
              >
                {selectedImages.length === displayedImages.length ? (
                  <Square className="w-3.5 h-3.5 text-theme-primary" />
                ) : (
                  <CheckSquare className="w-3.5 h-3.5 text-theme-primary" />
                )}
                <span>
                  {selectedImages.length === displayedImages.length
                    ? msgs.deselectAll
                    : msgs.selectAll}
                </span>
              </button>
              <span className="text-xs font-mono text-theme-muted">
                {msgs.selectedCount(selectedImages.length)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                if (selectedImages.length > 0) {
                  setDeleteConfirm({
                    bulk: true,
                    count: selectedImages.length,
                  });
                }
              }}
              disabled={selectedImages.length === 0 || deletingImage === "bulk"}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors"
            >
              <Trash2
                className={`w-3.5 h-3.5 ${
                  deletingImage === "bulk" ? "animate-spin" : ""
                }`}
              />
              <span>{msgs.deleteSelected(selectedImages.length)}</span>
            </button>
          </div>
        )}

        {/* Main Grid Canvas */}
        <div className="p-3.5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-theme-primary mb-2" />
              <p className="text-xs text-theme-muted">{msgs.loadingFolders}</p>
            </div>
          ) : error ? (
            <div className="py-12 px-4 text-center rounded-lg border border-red-500/30 bg-red-950/20">
              <ImageIcon className="w-7 h-7 text-red-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-red-300 mb-1">
                {msgs.errorTitle}
              </p>
              <p className="text-xs text-red-200/80 mb-3 max-w-md mx-auto">
                {error}
              </p>
              <button
                type="button"
                onClick={() => {
                  fetchFolders(true);
                  if (activeFolder) {
                    fetchFolderImages(activeFolder, true);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-medium transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{msgs.tryAgain}</span>
              </button>
            </div>
          ) : !activeFolder ? (
            <div className="py-14 text-center">
              <Folder className="w-8 h-8 text-theme-muted/50 mx-auto mb-2" />
              <p className="text-sm font-medium text-theme-text mb-1">
                {msgs.noFoldersTitle}
              </p>
              <p className="text-xs text-theme-muted max-w-md mx-auto">
                {msgs.noFoldersDescription}
              </p>
            </div>
          ) : imagesLoading ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-theme-primary mb-2" />
              <p className="text-xs text-theme-muted">{msgs.loadingImages}</p>
            </div>
          ) : filteredImages.length === 0 ? (
            <div className="py-14 text-center">
              <ImageIcon className="w-8 h-8 text-theme-muted/50 mx-auto mb-2" />
              <p className="text-sm font-medium text-theme-text mb-1">
                {searchTerm ? msgs.noMatchingTitle : msgs.noImagesTitle}
              </p>
              <p className="text-xs text-theme-muted max-w-md mx-auto">
                {searchTerm
                  ? msgs.noMatchingDescription
                  : msgs.noImagesInFolder(activeFolder.name)}
              </p>
            </div>
          ) : (
            <div className={`grid ${buildResponsiveGridClass(imageSize)} gap-2.5`}>
              {displayedImages.map((image, index) => {
                const isSelected =
                  selectMode && selectedImages.includes(image.path);
                const parentTitle =
                  image.path.split(/[\\/]/).slice(-2, -1)[0] || image.name;
                const subtitle = getSubtitle ? getSubtitle(image) : null;
                const sizeKb = (image.size / 1024).toFixed(1);

                return (
                  <div
                    key={image.path || index}
                    className={`group relative bg-theme-bg rounded-lg border overflow-hidden transition-colors ${
                      isSelected
                        ? "border-theme-primary ring-2 ring-theme-primary"
                        : "border-theme hover:border-theme-primary"
                    }`}
                  >
                    {/* Artwork Container (full-bleed) */}
                    <div
                      className={`relative cursor-pointer overflow-hidden bg-theme-bg-dark ${aspectClass}`}
                      onClick={() =>
                        selectMode
                          ? toggleImageSelection(image.path)
                          : setSelectedImage(image)
                      }
                    >
                      <img
                        src={`/api/thumbnail?path=${encodeURIComponent(
                          image.url
                        )}&t=${cacheBuster}`}
                        alt={image.name}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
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
                          className="absolute top-1.5 left-1.5 z-10"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleImageSelection(image.path);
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
                              <CheckSquare className="w-4 h-4" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAssetToReplace(image);
                              setReplacerOpen(true);
                            }}
                            className="absolute top-1.5 left-1.5 z-10 p-1.5 rounded-md bg-black/70 hover:bg-theme-primary text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
                            title={msgs.replaceAssetTooltip}
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteConfirm({
                                path: image.path,
                                name: image.name,
                              });
                            }}
                            disabled={deletingImage === image.path}
                            className="absolute top-1.5 right-1.5 z-10 p-1.5 rounded-md bg-black/70 hover:bg-red-600 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-md disabled:opacity-50"
                            title={msgs.deleteTooltip}
                          >
                            <Trash2
                              className={`w-3.5 h-3.5 ${
                                deletingImage === image.path
                                  ? "animate-spin"
                                  : ""
                              }`}
                            />
                          </button>
                        </>
                      )}
                    </div>

                    {/* Compact Card Footer */}
                    <div className="px-2 py-1.5 border-t border-theme/70 bg-theme-card">
                      <p
                        className="text-[11px] font-medium text-theme-text truncate"
                        title={image.path}
                      >
                        {parentTitle}
                      </p>
                      {subtitle ? (
                        <div className="flex items-center justify-between gap-1.5 mt-0.5">
                          <span
                            className="text-[10px] font-medium text-theme-primary truncate"
                            title={subtitle}
                          >
                            {subtitle}
                          </span>
                          <span className="text-[10px] font-mono text-theme-muted shrink-0">
                            {sizeKb} KB
                          </span>
                        </div>
                      ) : (
                        <p className="text-[10px] font-mono text-theme-muted mt-0.5">
                          {sizeKb} KB
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </WorkspaceCard>

      {/* Image Preview Modal */}
      <ImagePreviewModal
        selectedImage={selectedImage}
        onClose={() => setSelectedImage(null)}
        onDelete={(image) => {
          setDeleteConfirm({
            path: image.path,
            name: image.name,
          });
        }}
        onReplace={(image) => {
          setAssetToReplace(image);
          setReplacerOpen(true);
        }}
        isDeleting={deletingImage === selectedImage?.path}
        cacheBuster={cacheBuster}
        formatDisplayPath={(p) => p}
        formatTimestamp={formatTimestamp}
        getMediaType={getMediaType}
        getTypeColor={getTypeColor}
      />

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={deleteConfirm !== null}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={() => {
          if (deleteConfirm) {
            if (deleteConfirm.bulk) {
              bulkDeleteAssets();
            } else {
              deleteSingleAsset(deleteConfirm.path, deleteConfirm.name);
            }
            setDeleteConfirm(null);
          }
        }}
        title={
          deleteConfirm?.bulk ? msgs.deleteMultipleTitle : msgs.deleteSingleTitle
        }
        message={
          deleteConfirm?.bulk
            ? msgs.deleteMultipleMessage(deleteConfirm.count)
            : msgs.deleteSingleMessage
        }
        itemName={deleteConfirm?.bulk ? undefined : deleteConfirm?.name}
        confirmText={t("gallery.deleteButton", "Delete")}
        type="danger"
      />

      {/* Asset Replacer Modal */}
      {replacerOpen && assetToReplace && (
        <AssetReplacer
          asset={assetToReplace}
          onClose={() => {
            setReplacerOpen(false);
            setAssetToReplace(null);
          }}
          onSuccess={() => {
            const now = Date.now();
            setCacheBuster(now);

            if (selectedImage && assetToReplace) {
              setSelectedImage({
                ...selectedImage,
                url: `${selectedImage.url.split("?")[0]}?t=${now}`,
              });
            }

            setTimeout(() => {
              fetchFolderImages(activeFolder, false, true);
            }, 500);
            showSuccess(msgs.assetReplaced);
          }}
        />
      )}
    </>
  );
}

export default AssetGalleryGrid;
