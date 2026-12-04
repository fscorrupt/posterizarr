import React from "react";
import AssetGalleryGrid from "./AssetGalleryGrid";

const getMediaType = (imagePath, imageName) => {
  const path = imagePath.toLowerCase();
  const name = imageName.toLowerCase();

  if (path.includes("/collections/") || path.includes("\\collections\\")) {
    return "Collection";
  }
  if (path.includes("/seasons/") || path.includes("\\seasons\\")) {
    return "Season";
  }
  if (path.includes("/titlecards/") || path.includes("\\titlecards\\")) {
    return "Episode";
  }
  if (path.includes("/backgrounds/") || path.includes("\\backgrounds\\")) {
    return "Background";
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
  return "Movie";
};

const POSTERS_CONFIG = {
  id: "posters",
  folderCountKey: "poster_count",
  imagesEndpointPrefix: "posters",
  deleteEndpointPrefix: "gallery",
  sizeStorageKey: "gallery-poster-size",
  itemsPerPageStorageKey: "gallery-items-per-page",
  aspectClass: "aspect-[2/3]",
  getMediaType,
  getMessages: (t) => ({
    foldersLoaded: (folderCount, posterCount) =>
      t("gallery.foldersLoaded", { folderCount, posterCount }),
    foldersFoundEmpty: (count) => t("gallery.foldersFound", { count }),
    loadFoldersError: t("gallery.loadFoldersError"),
    imagesLoaded: (count, folder) =>
      t("gallery.postersLoaded", { count, folder }),
    loadImagesError: (folder) => t("gallery.loadImagesError", { folder }),
    deleteSuccess: (name) => t("gallery.posterDeleted", { name }),
    deleteError: (message) => t("gallery.deleteError", { message }),
    deleteFailedFallback: "Failed to delete poster",
    bulkDeleteFailedFallback: "Failed to delete posters",
    bulkDeletePartial: (deleted, failed) =>
      t("gallery.bulkDeletePartial", { deleted, failed }),
    bulkDeleteSuccess: (count) => t("gallery.bulkDeleteSuccess", { count }),
    searchPlaceholder: (folder) => t("gallery.searchPlaceholder", { folder }),
    select: t("gallery.select"),
    cancelSelect: t("gallery.cancelSelect"),
    refresh: t("gallery.refresh"),
    selectAll: t("gallery.selectAll"),
    deselectAll: t("gallery.deselectAll"),
    selectedCount: (count) => t("gallery.selected", { count }),
    deleteSelected: (count) => t("gallery.deleteSelected", { count }),
    loadingFolders: t("gallery.loadingFolders"),
    errorTitle: t("gallery.errorLoadingGallery"),
    tryAgain: t("gallery.tryAgain"),
    noFoldersTitle: t("gallery.noFoldersFound"),
    noFoldersDescription: t("gallery.noFoldersDescription"),
    loadingImages: t("gallery.loadingPosters"),
    noMatchingTitle: t("gallery.noMatchingPosters"),
    noImagesTitle: t("gallery.noPostersFound"),
    noMatchingDescription: t("gallery.adjustSearch"),
    noImagesInFolder: (folder) => t("gallery.noPostersInFolder", { folder }),
    replaceAssetTooltip: t("gallery.replaceAsset"),
    deleteTooltip: t("gallery.deletePoster"),
    deleteMultipleTitle: t("gallery.deleteMultipleTitle"),
    deleteSingleTitle: t("gallery.deletePosterTitle"),
    deleteMultipleMessage: (count) =>
      t("gallery.deleteMultipleMessage", { count }),
    deleteSingleMessage: t("gallery.deletePosterMessage"),
    assetReplaced: t("gallery.assetReplaced"),
    itemsPerPageLabel: t("gallery.itemsPerPage"),
  }),
};

function Gallery() {
  return <AssetGalleryGrid key="posters" config={POSTERS_CONFIG} />;
}

export default Gallery;
