import React, { useState, useEffect, useRef } from "react";
import {
  WorkspaceShell,
  WorkspaceControlBar,
  WorkspaceCard,
  WorkspaceActionButton,
} from "./workspace";
import { useTranslation } from "react-i18next";
import {
  RefreshCw,
  Image as ImageIcon,
  Search,
  Play,
  ChevronDown,
  ChevronUp,
  Loader2,
  X,
  TestTube,
  Expand,
  Minimize,
} from "lucide-react";
import { useToast } from "../context/ToastContext";
import ScrollToButtons from "./ScrollToButtons";

const API_URL = "/api";

function TestGallery() {
  const { t } = useTranslation();
  const { showSuccess, showError } = useToast();
  const [images, setImages] = useState([]);
  const wasRunningRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);

  const [scriptLoading, setScriptLoading] = useState(false);
  const [expandedCategories, setExpandedCategories] = useState({
    posters: true,
    backgrounds: true,
    seasonPosters: true,
    titleCards: true,
  });
  const [status, setStatus] = useState({
    running: false,
    current_mode: null,
  });

  // Categorization function
  const categorizeImages = (images) => {
    const categories = {
      posters: [],
      backgrounds: [],
      seasonPosters: [],
      titleCards: [],
    };

    images.forEach((img) => {
      const name = img.name.toLowerCase();

      if (name.includes("poster") && !name.includes("season")) {
        categories.posters.push(img);
      } else if (name.includes("background")) {
        categories.backgrounds.push(img);
      } else if (name.includes("seasonposter")) {
        categories.seasonPosters.push(img);
      } else if (name.includes("titlecard")) {
        categories.titleCards.push(img);
      }
    });

    return categories;
  };

  const toggleCategory = (category, event) => {
    // Prevent scrolling to top
    if (event) {
      event.preventDefault();
    }
    setExpandedCategories((prev) => ({
      ...prev,
      [category]: !prev[category],
    }));
  };

  const fetchImages = async (showToast = false) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_URL}/test-gallery`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      setImages(data.images || []);

      if (showToast && data.images && data.images.length > 0) {
        showSuccess(
          t("testGallery.success.filesLoaded", { count: data.images.length })
        );
      }
    } catch (error) {
      console.error("Error fetching test images:", error);
      const errorMsg = error.message || t("testGallery.errors.loadFailed");
      setError(errorMsg);
      showError(errorMsg);
      setImages([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchStatus = async () => {
    try {
      const response = await fetch(`${API_URL}/status`);
      const data = await response.json();
      setStatus(data);
    } catch (error) {
      console.error("Error fetching status:", error);
    }
  };

  const runTestMode = async () => {
    if (status.running) {
      showError(t("testGallery.errors.scriptRunning"));
      return;
    }

    setScriptLoading(true);
    try {
      const response = await fetch(`${API_URL}/run/testing`, {
        method: "POST",
      });
      const data = await response.json();

      if (data.success) {
        showSuccess(t("testGallery.success.testModeStarted"));
        fetchStatus();
      } else {
        showError(
          t("testGallery.errors.withMessage", { message: data.message })
        );
      }
    } catch (error) {
      showError(
        t("testGallery.errors.withMessage", { message: error.message })
      );
    } finally {
      setScriptLoading(false);
    }
  };

  useEffect(() => {
    fetchImages(false);
    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => clearInterval(interval);
  }, []);

  // Auto-refresh gallery when a running test script completes
  useEffect(() => {
    if (status.running) {
      wasRunningRef.current = true;
    } else if (wasRunningRef.current && !status.running) {
      wasRunningRef.current = false;
      fetchImages(true);
      showSuccess(
        t("testGallery.success.testComplete", "Test run completed! Test assets refreshed.")
      );
    }
  }, [status.running]);

  // Filter images based on search term
  const filteredImages = images.filter(
    (img) =>
      img.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      img.path.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Categorize filtered images
  const categorizedImages = categorizeImages(filteredImages);

  // Category Component
  const CategorySection = ({ title, images, categoryKey, description }) => {
    if (images.length === 0) return null;

    const isExpanded = expandedCategories[categoryKey];

    // Aspect ratio based on category
    const isPortrait =
      categoryKey === "posters" || categoryKey === "seasonPosters";
    const aspectRatio = isPortrait ? "aspect-[2/3]" : "aspect-[16/9]";
    const gridCols = isPortrait
      ? "grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8"
      : "grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";

    return (
      <div className="rounded-lg border border-theme bg-theme-bg overflow-hidden">
        <button
          type="button"
          onClick={(e) => toggleCategory(categoryKey, e)}
          className="w-full flex items-center justify-between px-3 py-2 bg-theme-bg hover:bg-theme-hover transition-colors text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded bg-theme-card border border-theme text-[11px] font-mono font-bold text-theme-primary tabular-nums shrink-0">
              {images.length}
            </span>
            <span className="text-xs font-semibold text-theme-text truncate">
              {title}
            </span>
            {description && (
              <span className="hidden md:inline text-[11px] text-theme-muted truncate">
                — {description}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                isExpanded
                  ? "bg-theme-primary text-white border-theme-primary"
                  : "bg-theme-card text-theme-muted border-theme"
              }`}
            >
              {isExpanded ? t("testGallery.open") : t("testGallery.closed")}
            </span>
            {isExpanded ? (
              <ChevronUp className="w-4 h-4 text-theme-primary" />
            ) : (
              <ChevronDown className="w-4 h-4 text-theme-muted" />
            )}
          </div>
        </button>

        {isExpanded && (
          <div className={`p-3 border-t border-theme/70 grid ${gridCols} gap-2.5 bg-theme-card/40`}>
            {images.map((image, index) => (
              <div
                key={image.path || index}
                className="group relative bg-theme-bg rounded-lg overflow-hidden border border-theme hover:border-theme-primary transition-colors cursor-pointer"
                onClick={() => setSelectedImage(image)}
              >
                <div
                  className={`${aspectRatio} bg-theme-bg-dark flex items-center justify-center overflow-hidden`}
                >
                  <img
                    src={`/api/thumbnail?path=${encodeURIComponent(image.url)}`}
                    alt={image.name}
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    loading="lazy"
                    onError={(e) => {
                      e.target.style.display = "none";
                      e.target.nextSibling.style.display = "flex";
                    }}
                  />
                  <div
                    className="hidden flex-col items-center justify-center text-theme-muted p-3"
                    style={{ display: "none" }}
                  >
                    <ImageIcon className="w-7 h-7 mb-1 opacity-40" />
                    <span className="text-[10px] text-center">
                      {t("testGallery.previewUnavailable")}
                    </span>
                  </div>
                </div>

                <div className="px-2 py-1.5 border-t border-theme/70 bg-theme-card">
                  <p
                    className="text-[11px] text-theme-text truncate font-medium"
                    title={image.name}
                  >
                    {image.name}
                  </p>
                  <p className="text-[10px] font-mono text-theme-muted mt-0.5">
                    {(image.size / 1024).toFixed(1)} KB
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const allCategorized = categorizeImages(images);

  return (
    <WorkspaceShell>
      <ScrollToButtons />

      <WorkspaceControlBar
        icon={TestTube}
        title={t("testGallery.title", "Test Gallery")}
        meta={
          <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono tabular-nums">
            <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-text font-semibold">
              Total: {images.length}
            </span>
            {status.running && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-orange-950/60 border border-orange-500/40 text-orange-300">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>{status.current_mode || "Running"}</span>
              </span>
            )}
          </div>
        }
        actions={
          <>
            <WorkspaceActionButton
              onClick={() => fetchImages(true)}
              disabled={loading}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-theme-primary ${
                  loading ? "animate-spin" : ""
                }`}
              />
              <span>{t("testGallery.refresh")}</span>
            </WorkspaceActionButton>

            <WorkspaceActionButton
              onClick={runTestMode}
              disabled={scriptLoading || status.running}
              variant="primary"
            >
              {scriptLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{t("testGallery.startTestMode")}</span>
            </WorkspaceActionButton>
          </>
        }
      />

      <WorkspaceCard padding="none">
        {/* Running Status Strip */}
        {status.running && (
          <div className="px-3.5 py-2 border-b border-orange-500/30 bg-orange-950/30 flex items-center gap-2.5 text-xs">
            <Loader2 className="w-4 h-4 text-orange-400 animate-spin shrink-0" />
            <span className="font-medium text-orange-200">
              {t("testGallery.scriptRunning")}
            </span>
            <span className="text-orange-300/80 font-mono text-[11px]">
              ({t("testGallery.mode")}:{" "}
              {status.current_mode || t("testGallery.unknown")})
            </span>
          </div>
        )}

        {/* Toolbar */}
        {images.length > 0 && (
          <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/35 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder={t("testGallery.searchPlaceholder")}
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

              <span className="text-[11px] font-mono text-theme-muted whitespace-nowrap tabular-nums">
                {images.length !== filteredImages.length
                  ? `${filteredImages.length} / ${images.length}`
                  : `${filteredImages.length}`}
              </span>
            </div>

            {filteredImages.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCategories({
                      posters: true,
                      backgrounds: true,
                      seasonPosters: true,
                      titleCards: true,
                    })
                  }
                  className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover transition-colors"
                >
                  <Expand className="w-3.5 h-3.5 text-theme-primary" />
                  <span>{t("testGallery.expandAll")}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCategories({
                      posters: false,
                      backgrounds: false,
                      seasonPosters: false,
                      titleCards: false,
                    })
                  }
                  className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium bg-theme-bg border border-theme hover:border-theme-primary text-theme-text hover:bg-theme-hover transition-colors"
                >
                  <Minimize className="w-3.5 h-3.5 text-theme-muted" />
                  <span>{t("testGallery.collapseAll")}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Content */}
        <div className="p-3.5 space-y-3">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-theme-primary mb-2" />
              <p className="text-xs text-theme-muted">{t("testGallery.loading")}</p>
            </div>
          ) : error ? (
            <div className="py-12 px-4 text-center rounded-lg border border-red-500/30 bg-red-950/20">
              <ImageIcon className="w-7 h-7 text-red-400 mx-auto mb-2" />
              <h3 className="text-sm font-semibold text-red-300 mb-1">
                {t("testGallery.errorLoadingTitle")}
              </h3>
              <p className="text-xs text-red-200/80">{error}</p>
            </div>
          ) : filteredImages.length === 0 ? (
            <div className="py-14 text-center">
              <ImageIcon className="w-8 h-8 text-theme-muted/50 mx-auto mb-2" />
              <h3 className="text-sm font-semibold text-theme-text mb-1">
                {t("testGallery.noFilesTitle")}
              </h3>
              <p className="text-xs text-theme-muted max-w-md mx-auto">
                {searchTerm
                  ? t("testGallery.noFilesSearchHint")
                  : t("testGallery.noFilesHint")}
              </p>
            </div>
          ) : (
            <>
              <CategorySection
                title={t("testGallery.categories.posters")}
                images={categorizedImages.posters}
                categoryKey="posters"
                description={t("testGallery.categories.postersDesc")}
              />

              <CategorySection
                title={t("testGallery.categories.backgrounds")}
                images={categorizedImages.backgrounds}
                categoryKey="backgrounds"
                description={t("testGallery.categories.backgroundsDesc")}
              />

              <CategorySection
                title={t("testGallery.categories.seasonPosters")}
                images={categorizedImages.seasonPosters}
                categoryKey="seasonPosters"
                description={t("testGallery.categories.seasonPostersDesc")}
              />

              <CategorySection
                title={t("testGallery.categories.titleCards")}
                images={categorizedImages.titleCards}
                categoryKey="titleCards"
                description={t("testGallery.categories.titleCardsDesc")}
              />
            </>
          )}
        </div>
      </WorkspaceCard>

      {/* Image Modal - Enhanced */}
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
                  onError={(e) => {
                    e.target.style.display = "none";
                    e.target.nextSibling.style.display = "block";
                  }}
                />
                <div className="text-center" style={{ display: "none" }}>
                  <div className="p-4 rounded-full bg-theme-bg border border-theme inline-block mb-4">
                    <ImageIcon className="w-16 h-16 text-theme-primary" />
                  </div>
                  <p className="text-white text-lg font-semibold mb-2">
                    {t("testGallery.imagePreviewNotAvailable")}
                  </p>
                  <p className="text-gray-400 text-sm">
                    {t("testGallery.useFileExplorer")}
                  </p>
                </div>
              </div>

              {/* Info Panel */}
              <div className="md:w-80 p-6 bg-theme-card overflow-y-auto">
                <h3 className="text-xl font-bold text-theme-text mb-4">
                  Image Details
                </h3>

                <div className="space-y-4">
                  <div>
                    <label className="text-sm text-theme-muted">Filename</label>
                    <p className="text-theme-text break-all">
                      {selectedImage.name}
                    </p>
                  </div>

                  <div>
                    <label className="text-sm text-theme-muted">Size</label>
                    <p className="text-theme-text">
                      {(selectedImage.size / 1024).toFixed(2)} KB
                    </p>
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

export default TestGallery;
