import React from "react";
import AssetGalleryGrid from "./AssetGalleryGrid";

const getTitleCardNumberDisplay = (image) => {
  const filename =
    image?.name || (image?.path ? image.path.split(/[\\/]/).pop() : "") || "";

  const seMatch = filename.match(/[_\s.-]?s(\d+)e(\d+)/i);
  if (seMatch) {
    const sNum = parseInt(seMatch[1], 10);
    const eNum = parseInt(seMatch[2], 10);
    const sCode = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
    const sLabel = sNum === 0 ? "Specials" : `Season ${sNum}`;
    return `${sCode} • ${sLabel}, Episode ${eNum}`;
  }

  const xMatch = filename.match(/[_\s.-]?(\d+)x(\d+)/i);
  if (xMatch) {
    const sNum = parseInt(xMatch[1], 10);
    const eNum = parseInt(xMatch[2], 10);
    const sCode = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
    const sLabel = sNum === 0 ? "Specials" : `Season ${sNum}`;
    return `${sCode} • ${sLabel}, Episode ${eNum}`;
  }

  const textMatch = filename.match(/season\s*(\d+).*?episode\s*(\d+)/i);
  if (textMatch) {
    const sNum = parseInt(textMatch[1], 10);
    const eNum = parseInt(textMatch[2], 10);
    const sCode = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
    const sLabel = sNum === 0 ? "Specials" : `Season ${sNum}`;
    return `${sCode} • ${sLabel}, Episode ${eNum}`;
  }

  const epOnlyMatch =
    filename.match(/ep(?:isode)?[_\s.-]*(\d+)/i) ||
    filename.match(/^e(\d+)/i);
  if (epOnlyMatch) {
    const eNum = parseInt(epOnlyMatch[1], 10);
    return `Episode ${eNum}`;
  }

  return filename.replace(/\.[^/.]+$/, "");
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
  return "Episode";
};

const TITLECARDS_CONFIG = {
  id: "titlecards",
  folderCountKey: "titlecard_count",
  imagesEndpointPrefix: "titlecards",
  deleteEndpointPrefix: "titlecards",
  sizeStorageKey: "gallery-titlecard-size",
  itemsPerPageStorageKey: "titlecard-items-per-page",
  aspectClass: "aspect-video",
  getSubtitle: getTitleCardNumberDisplay,
  getMediaType,
  getMessages: (t) => ({
    foldersLoaded: (folders, titlecards) =>
      t("titleCardGallery.success.foldersLoaded", { folders, titlecards }),
    foldersFoundEmpty: (count) =>
      t("titleCardGallery.success.foldersFound", { count }),
    loadFoldersError: t("gallery.loadFoldersError", "Failed to load folders"),
    imagesLoaded: (count, folder) =>
      t("titleCardGallery.success.titleCardsLoaded", { count, folder }),
    loadImagesError: (folder) => t("gallery.loadImagesError", { folder }),
    deleteSuccess: (name) =>
      t("titleCardGallery.success.titleCardDeleted", { name }),
    deleteError: (message) => t("gallery.deleteError", { message }),
    deleteFailedFallback: "Failed to delete title card",
    bulkDeleteFailedFallback: "Failed to delete title cards",
    bulkDeletePartial: (deleted, failed) =>
      t("titleCardGallery.errors.bulkDeletePartial", { deleted, failed }),
    bulkDeleteSuccess: (count) =>
      t("titleCardGallery.success.bulkDeleteSuccess", { count }),
    searchPlaceholder: (folder) =>
      t("titleCardGallery.searchPlaceholder", { folder }),
    select: t("titleCardGallery.select"),
    cancelSelect: t("titleCardGallery.cancelSelect"),
    refresh: t("titleCardGallery.refresh"),
    selectAll: t("titleCardGallery.selectAll"),
    deselectAll: t("titleCardGallery.deselectAll"),
    selectedCount: (count) => t("titleCardGallery.selected", { count }),
    deleteSelected: (count) => t("titleCardGallery.deleteSelected", { count }),
    loadingFolders: t("titleCardGallery.loadingFolders"),
    errorTitle: t("titleCardGallery.errorLoadingTitle"),
    tryAgain: t("titleCardGallery.tryAgain"),
    noFoldersTitle: t("titleCardGallery.noFoldersTitle"),
    noFoldersDescription: t("titleCardGallery.noFoldersMessage"),
    loadingImages: t("titleCardGallery.loadingTitleCards"),
    noMatchingTitle: t("titleCardGallery.noMatchingTitle"),
    noImagesTitle: t("titleCardGallery.noTitleCardsTitle"),
    noMatchingDescription: t("titleCardGallery.noMatchingMessage"),
    noImagesInFolder: (folder) =>
      t("titleCardGallery.noTitleCardsMessage", { folder }),
    replaceAssetTooltip: t("gallery.replaceAsset"),
    deleteTooltip: t("common.delete", "Delete"),
    deleteMultipleTitle: t("titleCardGallery.deleteMultipleTitle"),
    deleteSingleTitle: t("titleCardGallery.deleteSingleTitle"),
    deleteMultipleMessage: (count) =>
      t("titleCardGallery.deleteMultipleMessage", { count }),
    deleteSingleMessage: t("titleCardGallery.deleteSingleMessage"),
    assetReplaced: t("gallery.assetReplaced"),
    itemsPerPageLabel: t("gallery.itemsPerPage"),
  }),
};

function TitleCardGallery() {
  return <AssetGalleryGrid key="titlecards" config={TITLECARDS_CONFIG} />;
}

export default TitleCardGallery;
