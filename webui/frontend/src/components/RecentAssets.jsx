import React, { useState, useEffect, useRef } from "react";
import {
  FileImage,
  ExternalLink,
  RefreshCw,
  Loader2,
  ImageOff,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDashboardLoading } from "../context/DashboardLoadingContext";
import { useToast } from "../context/ToastContext";
import ImagePreviewModal from "./ImagePreviewModal";
import AssetReplacer from "./AssetReplacer";
import {
  WorkspaceCard,
  WorkspaceTabs,
  WorkspaceActionButton,
} from "./workspace";

const API_URL = "/api";

let cachedAssets = null;
let lastCacheBuster = 0;

const THUMBNAIL_PATH_PREFIX_RE =
  /^\/(poster_assets|manual_poster_assets|backup_assets|test|images)\//;

const getAssetImageVersion = (asset, cacheBuster) =>
  Math.max(cacheBuster || 0, Math.floor((asset?.modified || 0) * 1000));

const buildAssetThumbnailUrl = (asset, cacheBuster) => {
  if (!asset?.poster_url) return "";
  const version = getAssetImageVersion(asset, cacheBuster);
  const cleanPath = asset.poster_url.split("?")[0];
  if (THUMBNAIL_PATH_PREFIX_RE.test(cleanPath)) {
    return `/api/thumbnail?path=${encodeURIComponent(cleanPath)}&t=${version}`;
  }
  const sep = asset.poster_url.includes("?") ? "&" : "?";
  return `${asset.poster_url}${sep}t=${version}`;
};

function RecentAssets({ refreshTrigger = 0, onHasAssetsChange }) {
  const { t } = useTranslation();
  const { showSuccess, showError, showInfo } = useToast();
  const { startLoading, finishLoading } = useDashboardLoading();
  const hasInitiallyLoaded = useRef(false);
  const requestController = useRef(null);
  const [assets, setAssets] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [tabCounts, setTabCounts] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const [refreshing, setRefreshing] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState(null);

  // Asset replacer state
  const [replacerOpen, setReplacerOpen] = useState(false);
  const [assetToReplace, setAssetToReplace] = useState(null);
  const [cacheBuster, setCacheBuster] = useState(() => lastCacheBuster);
  const bumpCacheBuster = () => {
    const now = Date.now();
    lastCacheBuster = now;
    setCacheBuster(now);
  };
  const [failedImageUrls, setFailedImageUrls] = useState(() => new Set());

  // Tab filter state
  const [activeTab, setActiveTab] = useState(() => {
    const saved = localStorage.getItem("recent-assets-tab");
    return ["All", "Posters", "Collections", "Backgrounds", "Seasons", "TitleCards"].includes(saved) ? saved : "All";
  });

  // Pagination offset state
  const [pageOffset, setPageOffset] = useState(() => {
    const saved = localStorage.getItem(`recent-assets-offset-${activeTab}`);
    return Math.max(0, parseInt(saved) || 0);
  });

  // Asset count state
  const [assetCount, setAssetCount] = useState(() => {
    const saved = localStorage.getItem("recent-assets-count");
    const count = parseInt(saved) || 10;
    return Math.min(Math.max(count, 5), 20);
  });

  const query = new URLSearchParams({ limit: assetCount, offset: pageOffset, tab: activeTab }).toString();
  const queryRef = useRef(query);
  queryRef.current = query;

  const fetchRecentAssets = async (silent = false, { forceRefresh = false } = {}) => {
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const requestedQuery = queryRef.current;
    const refreshParam = forceRefresh ? "&refresh=true" : "";
    if (forceRefresh) {
      cachedAssets = null;
    }
    if (!silent) {
      setRefreshing(true);
    }
    setError(null);

    try {
      const response = await fetch(`${API_URL}/recent-assets?${requestedQuery}${refreshParam}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error(t("recentAssets.loadError"));
      const data = await response.json();
      if (controller.signal.aborted || requestedQuery !== queryRef.current) return;

      if (data.success) {
        cachedAssets = { query: requestedQuery, data };
        setAssets(data.assets);
        setTotalCount(data.total_count);
        setTabCounts(data.counts || {});
        setFailedImageUrls(new Set());
        if (forceRefresh) {
          bumpCacheBuster();
        }
        onHasAssetsChange?.((data.total_count || 0) > 0 || Boolean(data.counts?.All));
        const requestedParams = new URLSearchParams(requestedQuery);
        if (Number.isInteger(data.offset) && data.offset !== Number(requestedParams.get("offset"))) {
          setPageOffset(data.offset);
          localStorage.setItem(`recent-assets-offset-${requestedParams.get("tab")}`, String(data.offset));
        }
        setError(null);
      } else {
        const errorMsg = data.error || t("recentAssets.loadError");
        setError(errorMsg);
        showError(errorMsg);
      }
    } catch (err) {
      if (controller.signal.aborted || requestedQuery !== queryRef.current) return;
      const errorMsg = err.message || t("recentAssets.loadError");
      setError(errorMsg);
      showError(errorMsg);
      console.error("Error fetching recent assets:", err);
    } finally {
      if (!controller.signal.aborted && requestedQuery === queryRef.current) {
        setLoading(false);
        setRefreshing(false);
        if (!hasInitiallyLoaded.current) {
          hasInitiallyLoaded.current = true;
          finishLoading("recent-assets");
        }
      }
    }
  };

  useEffect(() => {
    startLoading("recent-assets");
    hasInitiallyLoaded.current = false;
    if (cachedAssets?.query === query) {
      setAssets(cachedAssets.data.assets);
      setTotalCount(cachedAssets.data.total_count);
      setTabCounts(cachedAssets.data.counts || {});
      onHasAssetsChange?.((cachedAssets.data.total_count || 0) > 0 || Boolean(cachedAssets.data.counts?.All));
      setLoading(false);
      hasInitiallyLoaded.current = true;
      finishLoading("recent-assets");
      // Background revalidate on return to Dashboard so stale list never sticks
      fetchRecentAssets(true);
    } else {
      setAssets([]);
      setLoading(true);
      fetchRecentAssets(true);
    }

    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchRecentAssets(true);
    }, 2 * 60 * 1000);

    return () => {
      clearInterval(interval);
      requestController.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    if (refreshTrigger > 0) {
      fetchRecentAssets(true, { forceRefresh: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTrigger]);

  useEffect(() => {
    const handleAssetReplaced = () => {
      cachedAssets = null;
      bumpCacheBuster();
      fetchRecentAssets(true, { forceRefresh: true });
    };
    window.addEventListener("assetReplaced", handleAssetReplaced);
    return () => {
      window.removeEventListener("assetReplaced", handleAssetReplaced);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAssetCountChange = (newCount) => {
    const validCount = Math.min(Math.max(newCount, 5), 20);
    setAssetCount(validCount);
    localStorage.setItem("recent-assets-count", validCount.toString());
    setPageOffset(0);
    localStorage.setItem(`recent-assets-offset-${activeTab}`, "0");
  };

  const handleTabChange = (tab) => {
    setActiveTab(tab);
    localStorage.setItem("recent-assets-tab", tab);
    const savedOffset = localStorage.getItem(`recent-assets-offset-${tab}`);
    setPageOffset(Math.max(0, parseInt(savedOffset) || 0));
  };

  const handlePageChange = (direction) => {
    const maxOffset = Math.max(0, (Math.ceil(totalCount / assetCount) - 1) * assetCount);

    let newOffset = pageOffset;
    if (direction === "prev") {
      newOffset = Math.max(0, pageOffset - assetCount);
    } else if (direction === "next") {
      newOffset = Math.min(maxOffset, pageOffset + assetCount);
    }

    setPageOffset(newOffset);
    localStorage.setItem(
      `recent-assets-offset-${activeTab}`,
      newOffset.toString()
    );
  };

  const getTypeColor = (type) => {
    switch (type?.toLowerCase()) {
      case "collection":
        return "bg-amber-500/10 text-amber-400 border-amber-500/20";
      case "movie":
      case "poster":
        return "bg-blue-500/10 text-blue-400 border-blue-500/20";
      case "show":
        return "bg-purple-500/10 text-purple-400 border-purple-500/20";
      case "season":
        return "bg-indigo-500/10 text-indigo-400 border-indigo-500/20";
      case "episode":
      case "titlecard":
      case "title_card":
        return "bg-cyan-500/10 text-cyan-400 border-cyan-500/20";
      case "background":
        return "bg-pink-500/10 text-pink-400 border-pink-500/20";
      default:
        return "bg-gray-500/10 text-gray-400 border-gray-500/20";
    }
  };

  const getTypeLabel = (type) => {
    switch (type?.toLowerCase()) {
      case "titlecard":
      case "title_card":
        return "Episode";
      case "collection":
        return "Collection";
      default:
        return type;
    }
  };

  const getMediaTypeLabel = (asset) => {
    const type = asset.type?.toLowerCase() || "";

    switch (type) {
      case "collection":
        return "Collection";
      case "movie":
      case "poster":
        return "Movie";
      case "show":
        return "Show";
      case "season":
        return "Season";
      case "episode":
      case "titlecard":
      case "title_card":
        return "Episode";
      case "background":
        return "Background";
      default:
        return "Asset";
    }
  };

  const isLandscapeAsset = (type) => {
    const typeStr = type?.toLowerCase() || "";
    const landscapeTypes = ["background", "episode", "titlecard", "title_card"];
    const isLandscape =
      landscapeTypes.some((t) => typeStr.includes(t)) ||
      typeStr.includes("background");
    return isLandscape;
  };

  const getLanguageColor = (language) => {
    if (language === "Textless") {
      return "bg-green-500/10 text-green-400 border-green-500/20";
    }
    return "bg-yellow-500/10 text-yellow-400 border-yellow-500/20";
  };

  const displayedAssets = assets;

  const totalPages = Math.ceil(totalCount / assetCount);
  const currentPage = Math.floor(pageOffset / assetCount) + 1;
  const hasPrevPage = pageOffset > 0;
  const hasNextPage = pageOffset + assetCount < totalCount;

  const allTabs = [
    { id: "All", label: "All" },
    { id: "Posters", label: "Posters" },
    { id: "Collections", label: "Collections" },
    { id: "Backgrounds", label: "Backgrounds" },
    { id: "Seasons", label: "Seasons" },
    { id: "TitleCards", label: "TitleCards" },
  ];

  const tabs = allTabs
    .filter((tab) => tab.id === activeTab || (tabCounts[tab.id] || 0) > 0)
    .map((tab) => ({
      ...tab,
      count: tabCounts[tab.id] ?? (tab.id === "All" ? totalCount : 0),
    }));

  const COUNT_PRESETS = [5, 10, 15, 20].includes(assetCount)
    ? [5, 10, 15, 20]
    : [5, 10, 15, 20, assetCount].sort((a, b) => a - b);

  if (!loading && !error && totalCount === 0 && !tabCounts.All) {
    return null;
  }

  const headerBadge =
    (tabCounts.All ?? totalCount) > 0 ? (
      <span className="px-1.5 py-0.5 rounded bg-theme-hover border border-theme text-[10px] font-mono tabular-nums text-theme-muted">
        {tabCounts.All ?? totalCount}
      </span>
    ) : null;

  const headerActions = (
    <>
      {tabs.length > 0 && (
        <WorkspaceTabs
          tabs={tabs}
          activeId={activeTab}
          onChange={handleTabChange}
        />
      )}

      <div
        className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-theme-bg border border-theme gap-0.5"
        title={t("dashboard.assets")}
      >
        {COUNT_PRESETS.map((preset) => {
          const selected = assetCount === preset;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => handleAssetCountChange(preset)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono tabular-nums transition-colors ${
                selected
                  ? "bg-theme-primary text-white font-semibold"
                  : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
              }`}
            >
              {preset}
            </button>
          );
        })}
      </div>

      <WorkspaceActionButton
        onClick={() => fetchRecentAssets(false, { forceRefresh: true })}
        disabled={refreshing}
        iconOnly
        title={t("recentAssets.refreshTooltip")}
        aria-label={t("common.refresh")}
      >
        <RefreshCw
          className={`w-3.5 h-3.5 text-theme-primary ${
            refreshing ? "animate-spin" : ""
          }`}
        />
      </WorkspaceActionButton>

      <WorkspaceActionButton to="/asset-overview" variant="ghost">
        <span>{t("dashboard.openOverview", "Overview")}</span>
        <ArrowRight className="w-3 h-3" />
      </WorkspaceActionButton>
    </>
  );

  const footerContent =
    !loading && !(error && assets.length === 0) && displayedAssets.length > 0 ? (
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] text-theme-muted font-medium">
          Showing{" "}
          <span className="text-theme-text font-mono tabular-nums">
            {pageOffset + 1}-{Math.min(pageOffset + assetCount, totalCount)}
          </span>{" "}
          of{" "}
          <span className="text-theme-text font-mono tabular-nums">
            {totalCount}
          </span>{" "}
          {activeTab !== "All" && `${activeTab.toLowerCase()} `}
          {totalCount === 1 ? "asset" : "assets"}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handlePageChange("prev")}
              disabled={!hasPrevPage}
              className="p-1 rounded-md hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              title="Previous"
            >
              <ChevronLeft className="w-3.5 h-3.5 text-theme-text" />
            </button>

            <span className="text-[11px] text-theme-muted font-mono tabular-nums px-1.5">
              {currentPage} / {totalPages}
            </span>

            <button
              type="button"
              onClick={() => handlePageChange("next")}
              disabled={!hasNextPage}
              className="p-1 rounded-md hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              title="Next"
            >
              <ChevronRight className="w-3.5 h-3.5 text-theme-text" />
            </button>
          </div>
        )}
      </div>
    ) : null;

  return (
    <WorkspaceCard
      icon={FileImage}
      title={t("dashboard.recentAssets")}
      badge={headerBadge}
      actions={headerActions}
      footer={footerContent}
    >
      {/* Content */}
      {loading && assets.length === 0 ? (
        <div className="flex justify-center items-center py-6">
          <Loader2 className="w-6 h-6 animate-spin text-theme-primary" />
        </div>
      ) : error && assets.length === 0 ? (
        <div className="text-center py-5 text-red-400 bg-red-500/5 rounded-lg border border-red-500/20">
          <p className="text-xs font-medium">Error: {error}</p>
          <button
            type="button"
            onClick={() => fetchRecentAssets(false, { forceRefresh: true })}
            className="mt-2.5 px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg text-xs transition-colors"
          >
            Retry
          </button>
        </div>
      ) : displayedAssets.length === 0 ? (
        <div className="text-center py-6 text-theme-muted bg-theme-bg rounded-lg border border-theme border-dashed">
          <FileImage className="w-7 h-7 mx-auto mb-1.5 opacity-30" />
          <p className="text-xs">{t("recentAssets.noAssets")}</p>
        </div>
      ) : (
        <div className="flex gap-2.5 overflow-x-auto pb-1.5 scrollbar-thin scrollbar-thumb-theme-border scrollbar-track-transparent">
          {displayedAssets.map((asset, index) => {
            const imgSrc = buildAssetThumbnailUrl(asset, cacheBuster);
            const hasImageError = !imgSrc || failedImageUrls.has(imgSrc);
            const assetKey =
              asset.path ||
              `${asset.library || ""}-${asset.rootfolder || ""}-${asset.type || ""}-${index}`;
            const isLandscape = isLandscapeAsset(asset.type);
            return (
              <div
                key={assetKey}
                onClick={() => setSelectedAsset(asset)}
                className={`shrink-0 ${
                  isLandscape ? "w-[268px]" : "w-[114px]"
                } bg-theme-bg rounded-lg overflow-hidden border border-theme hover:border-theme-primary transition-all duration-200 group flex flex-col cursor-pointer`}
              >
                {/* Equal-height Poster / Background thumbnail */}
                <div className="relative bg-black/40 h-[168px] w-full shrink-0 overflow-hidden">
                  {asset.has_poster && !hasImageError ? (
                    <img
                      src={imgSrc}
                      alt={asset.title}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      onError={() => {
                        setFailedImageUrls((prev) => {
                          if (prev.has(imgSrc)) return prev;
                          const next = new Set(prev);
                          next.add(imgSrc);
                          return next;
                        });
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-theme-hover">
                      <ImageOff className="w-6 h-6 text-theme-muted opacity-30" />
                    </div>
                  )}

                  {/* Hover Overlay Gradient */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />

                  {asset.provider_link && (
                    <a
                      href={asset.provider_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="absolute top-1.5 right-1.5 p-1 rounded-md bg-black/65 backdrop-blur-md hover:bg-theme-primary text-white transition-all opacity-0 group-hover:opacity-100"
                      title="View on provider"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {/* Compact Asset Info */}
                <div className="p-2 flex-1 flex flex-col justify-between gap-1.5">
                  <h3
                    className="font-medium text-theme-text text-[11px] leading-snug truncate group-hover:text-theme-primary transition-colors"
                    title={asset.title}
                  >
                    {asset.title}
                  </h3>

                  <div className="flex flex-wrap gap-1 mt-auto">
                    {asset.type && (
                      <span
                        className={`px-1 py-0.5 rounded text-[9px] font-bold uppercase border ${getTypeColor(
                          asset.type
                        )}`}
                      >
                        {getTypeLabel(asset.type)}
                      </span>
                    )}

                    {asset.library && (
                      <span className="px-1 py-0.5 rounded text-[9px] font-medium bg-gray-500/10 text-gray-400 border border-gray-500/20 truncate max-w-[90px]">
                        {asset.library}
                      </span>
                    )}

                    {asset.is_manually_created && (
                      <span className="px-1 py-0.5 rounded text-[9px] font-medium bg-purple-500/10 text-purple-400 border border-purple-500/20">
                        Manual
                      </span>
                    )}

                    {!asset.is_manually_created &&
                      asset.language &&
                      asset.language !== "N/A" && (
                        <span
                          className={`px-1 py-0.5 rounded text-[9px] font-medium border ${getLanguageColor(
                            asset.language
                          )}`}
                        >
                          {asset.language}
                        </span>
                      )}

                    {asset.fallback && (
                      <span className="px-1 py-0.5 rounded text-[9px] font-medium bg-orange-500/10 text-orange-400 border border-orange-500/20">
                        FB
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Asset Details Modal */}
      {selectedAsset && (
        <ImagePreviewModal
          selectedImage={{
            url: selectedAsset.poster_url,
            name: selectedAsset.path ? selectedAsset.path.split(/[\\/]/).pop() : "poster.jpg",
            title: selectedAsset.title,
            episode_title: selectedAsset.title,
            path: selectedAsset.path || "",
            show_name: selectedAsset.rootfolder,
            type: getMediaTypeLabel(selectedAsset),
            created: selectedAsset.created,
            modified: selectedAsset.modified,
            library: selectedAsset.library,
            language: selectedAsset.language,
            is_manually_created: selectedAsset.is_manually_created,
            fallback: selectedAsset.fallback,
            text_truncated: selectedAsset.text_truncated,
            provider_link: selectedAsset.provider_link
          }}
          onClose={() => setSelectedAsset(null)}
          onReplace={(image) => {
            setAssetToReplace(image);
            setReplacerOpen(true);
          }}
          cacheBuster={getAssetImageVersion(selectedAsset, cacheBuster)}
          formatDisplayPath={(path) => selectedAsset.rootfolder}
          formatTimestamp={() => "Unknown"}
          getTypeColor={getTypeColor}
        />
      )}

      {/* Asset Replacer Modal */}
      {replacerOpen && assetToReplace && (
        <AssetReplacer
          asset={assetToReplace}
          onClose={() => {
            setReplacerOpen(false);
            setAssetToReplace(null);
          }}
          onSuccess={() => {
            cachedAssets = null;
            bumpCacheBuster();
            fetchRecentAssets(true, { forceRefresh: true });
            showSuccess(t("gallery.assetReplaced"));
          }}
        />
      )}
    </WorkspaceCard>
  );
}

export default RecentAssets;
