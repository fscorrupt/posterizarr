import React from "react";
import AssetGalleryGrid from "./AssetGalleryGrid";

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
  return "Background";
};

const BACKGROUNDS_CONFIG = {
  id: "backgrounds",
  folderCountKey: "background_count",
  imagesEndpointPrefix: "backgrounds",
  deleteEndpointPrefix: "backgrounds",
  sizeStorageKey: "gallery-background-size",
  itemsPerPageStorageKey: "background-items-per-page",
  aspectClass: "aspect-video",
  getMediaType,
  getMessages: (t) => ({
    foldersLoaded: (folders, backgrounds) =>
      t("backgroundsGallery.foldersLoaded", { folders, backgrounds }),
    foldersFoundEmpty: (count) =>
      t("backgroundsGallery.foldersFoundEmpty", { count }),
    loadFoldersError: t("backgroundsGallery.failedLoadFolders"),
    imagesLoaded: (count, folder) =>
      t("backgroundsGallery.loadedFromFolder", { count, folder }),
    loadImagesError: (folder) =>
      t("backgroundsGallery.failedLoadImages", { folder }),
    deleteSuccess: (name) => t("backgroundsGallery.deleteSuccess", { name }),
    deleteError: (error) => t("backgroundsGallery.deleteError", { error }),
    deleteFailedFallback: t("backgroundsGallery.failedDeleteBackground"),
    bulkDeleteFailedFallback: t("backgroundsGallery.failedBulkDelete"),
    bulkDeletePartial: (deleted, failed) =>
      t("backgroundsGallery.bulkDeletePartial", { deleted, failed }),
    bulkDeleteSuccess: (count) =>
      t("backgroundsGallery.bulkDeleteSuccess", { count }),
    searchPlaceholder: (folder) =>
      t("backgroundsGallery.searchPlaceholder", { folder }),
    select: t("backgroundsGallery.select"),
    cancelSelect: t("backgroundsGallery.cancelSelect"),
    refresh: t("gallery.refresh"),
    selectAll: t("backgroundsGallery.selectAll"),
    deselectAll: t("backgroundsGallery.deselectAll"),
    selectedCount: (count) => t("backgroundsGallery.selectedCount", { count }),
    deleteSelected: (count) =>
      t("backgroundsGallery.deleteSelected", { count }),
    loadingFolders: t("backgroundsGallery.loadingFolders"),
    errorTitle: t("backgroundsGallery.errorTitle"),
    tryAgain: t("backgroundsGallery.tryAgain"),
    noFoldersTitle: t("backgroundsGallery.noFoldersTitle"),
    noFoldersDescription: t("backgroundsGallery.noFoldersDescription"),
    loadingImages: t("backgroundsGallery.loadingBackgrounds"),
    noMatchingTitle: t("backgroundsGallery.noMatchingTitle"),
    noImagesTitle: t("backgroundsGallery.noBackgroundsTitle"),
    noMatchingDescription: t("backgroundsGallery.noMatchingDescription"),
    noImagesInFolder: (folder) =>
      t("backgroundsGallery.noBackgroundsDescription", { folder }),
    replaceAssetTooltip: t("backgroundsGallery.replaceTooltip"),
    deleteTooltip: t("backgroundsGallery.deleteTooltip"),
    deleteMultipleTitle: t("backgroundsGallery.deleteMultipleTitle"),
    deleteSingleTitle: t("backgroundsGallery.deleteSingleTitle"),
    deleteMultipleMessage: (count) =>
      t("backgroundsGallery.deleteMultipleMessage", { count }),
    deleteSingleMessage: t("backgroundsGallery.deleteSingleMessage"),
    assetReplaced: t("backgroundsGallery.replaceSuccess"),
    itemsPerPageLabel: t("gallery.itemsPerPage"),
  }),
};

function BackgroundsGallery() {
  return <AssetGalleryGrid key="backgrounds" config={BACKGROUNDS_CONFIG} />;
}

export default BackgroundsGallery;
