/**
 * Pure geometry helpers for ImageCropModal so preview framing and canvas export
 * stay strictly 1:1 aligned across all viewport sizes and aspect ratios.
 */

export function fitImageToViewport(naturalWidth, naturalHeight, maxWidth, maxHeight) {
  if (!naturalWidth || !naturalHeight || !maxWidth || !maxHeight) {
    return { width: 0, height: 0, scale: 1 };
  }

  const scale = Math.min(maxWidth / naturalWidth, maxHeight / naturalHeight);
  return {
    width: naturalWidth * scale,
    height: naturalHeight * scale,
    scale,
  };
}

export function clampCropPosition(x, y, cropW, cropH, naturalWidth, naturalHeight) {
  const safeW = Math.min(Math.max(0, cropW), naturalWidth);
  const safeH = Math.min(Math.max(0, cropH), naturalHeight);
  const maxX = Math.max(0, naturalWidth - safeW);
  const maxY = Math.max(0, naturalHeight - safeH);

  return {
    x: Math.max(0, Math.min(maxX, x)),
    y: Math.max(0, Math.min(maxY, y)),
  };
}

export function computeCropPercentRect(cropPos, cropW, cropH, naturalWidth, naturalHeight) {
  if (!naturalWidth || !naturalHeight) {
    return { leftPct: 0, topPct: 0, widthPct: 0, heightPct: 0 };
  }

  const safeW = Math.min(Math.max(0, cropW), naturalWidth);
  const safeH = Math.min(Math.max(0, cropH), naturalHeight);
  const clamped = clampCropPosition(
    cropPos?.x ?? 0,
    cropPos?.y ?? 0,
    safeW,
    safeH,
    naturalWidth,
    naturalHeight
  );

  return {
    leftPct: (clamped.x / naturalWidth) * 100,
    topPct: (clamped.y / naturalHeight) * 100,
    widthPct: (safeW / naturalWidth) * 100,
    heightPct: (safeH / naturalHeight) * 100,
  };
}

export function computeDrawImageRect(cropPos, cropW, cropH, naturalWidth, naturalHeight) {
  if (!naturalWidth || !naturalHeight) {
    return { sx: 0, sy: 0, sw: 0, sh: 0 };
  }

  const sw = Math.min(Math.max(0, cropW), naturalWidth);
  const sh = Math.min(Math.max(0, cropH), naturalHeight);
  const clamped = clampCropPosition(
    cropPos?.x ?? 0,
    cropPos?.y ?? 0,
    sw,
    sh,
    naturalWidth,
    naturalHeight
  );

  return {
    sx: clamped.x,
    sy: clamped.y,
    sw,
    sh,
  };
}
