import React from "react";
import AssetGalleryGrid from "./AssetGalleryGrid";

const getSeasonNumberDisplay = (image) => {
  const filename =
    image?.name || (image?.path ? image.path.split(/[\\/]/).pop() : "") || "";
  const match =
    filename.match(/season[_\s-]*(\d+)/i) ||
    filename.match(/^s(\d+)/i) ||
    filename.match(/[_\s-]s(\d+)/i);
  if (match) {
    const num = parseInt(match[1], 10);
    return num === 0 ? "Season 0 (Specials)" : `Season ${num}`;
  }
  if (/specials?/i.test(filename)) {
    return "Specials";
  }
  const clean = filename.replace(/\.[^/.]+$/, "");
  return clean || "Season";
};

const getMediaType = (assetPath, assetName) => {
  const path = assetPath.toLowerCase();
  const name = assetName.toLowerCase();

  if (
    name.includes("titlecard") ||
    name.match(/s\d+e\d+/i) ||
    name.match(/_s\d+e\d+/i)
  ) {
    return "Episode";
  }
  if (name.includes("season") && (name.includes("poster") || name.match(/s\d+/i))) {
    return "Season";
  }
  if (name.includes("background")) {
    return "Background";
  }
  if (
    path.includes("/series/") ||
    path.includes("\\series\\") ||
    path.includes("/shows/") ||
    path.includes("\\shows\\")
  ) {
    return "Show";
  }
  if (
    path.includes("/movies/") ||
    path.includes("\\movies\\") ||
    path.includes("/films/") ||
    path.includes("\\films\\")
  ) {
    return "Movie";
  }
  return "Season";
};

const SEASONS_CONFIG = {
  id: "seasons",
  folderCountKey: "season_count",
  imagesEndpointPrefix: "seasons",
  deleteEndpointPrefix: "seasons",
  sizeStorageKey: "gallery-season-size",
  itemsPerPageStorageKey: "season-items-per-page",
  aspectClass: "aspect-[2/3]",
  getSubtitle: getSeasonNumberDisplay,
  getMediaType,
  getMessages: (t) => ({
    foldersLoaded: (folderCount, seasonCount) =>
      t("seasonGallery.foldersLoaded", { folderCount, seasonCount }),
    foldersFoundEmpty: (count) =>
      t("seasonGallery.foldersFoundNoSeasons", { count }),
    loadFoldersError: t("seasonGallery.errors.loadFolders"),
    imagesLoaded: (count, folderName) =>
      t("seasonGallery.seasonsLoaded", { count, folderName }),
    loadImagesError: (folderName) =>
      t("seasonGallery.errors.loadImages", { folderName }),
    deleteSuccess: (name) => t("seasonGallery.deleteSuccess", { name }),
    deleteError: (message) =>
      t("seasonGallery.errors.deleteError", { message }),
    deleteFailedFallback: t("seasonGallery.errors.deleteSeason"),
    bulkDeleteFailedFallback: t("seasonGallery.errors.bulkDelete"),
    bulkDeletePartial: (deletedCount, failedCount) =>
      t("seasonGallery.bulkDeletePartial", { deletedCount, failedCount }),
    bulkDeleteSuccess: (count) => t("seasonGallery.bulkDeleteSuccess", { count }),
    searchPlaceholder: (folderName) =>
      t("seasonGallery.searchPlaceholder", { folderName }),
    select: t("seasonGallery.select"),
    cancelSelect: t("seasonGallery.cancelSelect"),
    refresh: t("seasonGallery.refresh"),
    selectAll: t("seasonGallery.selectAll"),
    deselectAll: t("seasonGallery.deselectAll"),
    selectedCount: (count) => t("seasonGallery.selectedCount", { count }),
    deleteSelected: (count) => t("seasonGallery.deleteSelected", { count }),
    loadingFolders: t("seasonGallery.loadingFolders"),
    errorTitle: t("seasonGallery.errorLoadingTitle"),
    tryAgain: t("seasonGallery.tryAgain"),
    noFoldersTitle: t("seasonGallery.noFoldersTitle"),
    noFoldersDescription: t("seasonGallery.noFoldersDescription"),
    loadingImages: t("seasonGallery.loadingSeasons"),
    noMatchingTitle: t("seasonGallery.noMatchingTitle"),
    noImagesTitle: t("seasonGallery.noSeasonsTitle"),
    noMatchingDescription: t("seasonGallery.noMatchingDescription"),
    noImagesInFolder: (folderName) =>
      t("seasonGallery.noSeasonsDescription", { folderName }),
    replaceAssetTooltip: t("seasonGallery.replaceAsset"),
    deleteTooltip: t("seasonGallery.deleteSeason"),
    deleteMultipleTitle: t("seasonGallery.deleteMultipleTitle"),
    deleteSingleTitle: t("seasonGallery.deleteSeasonTitle"),
    deleteMultipleMessage: (count) =>
      t("seasonGallery.deleteMultipleMessage", { count }),
    deleteSingleMessage: t("seasonGallery.deleteSeasonMessage"),
    assetReplaced: t("seasonGallery.assetReplaced"),
    itemsPerPageLabel: t("gallery.itemsPerPage"),
  }),
};

function SeasonGallery() {
  return <AssetGalleryGrid key="seasons" config={SEASONS_CONFIG} />;
}

export default SeasonGallery;
