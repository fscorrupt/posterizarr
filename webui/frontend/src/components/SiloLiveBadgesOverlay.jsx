import React, { useState } from "react";

const ZONE_CLASSES = {
  "top-left": "top-2.5 left-2.5 flex-row flex-wrap items-center max-w-[85%]",
  "bottom-left": "bottom-2.5 left-2.5 flex-row flex-wrap items-center max-w-[55%]",
  "bottom-right": "bottom-2.5 right-2.5 flex-row-reverse flex-wrap items-center max-w-[55%]",
  "left-edge": "left-2 top-1/2 -translate-y-1/2 flex-col items-start",
  "right-edge": "right-2 top-1/2 -translate-y-1/2 flex-col items-end",
};

const SHORT_LABELS = {
  resolution: "4K",
  hdr: "DV",
  resolution_hdr: "4K DV",
  resolution_hdr_audio: "4K DV ATMOS",
  audio: "ATMOS",
  release_type: "REMUX",
  show_status: "RETURNING",
  rating_imdb: "IMDb",
  rating_tmdb: "TMDb",
  rating_rt: "RT",
  rating_rt_audience: "RT%",
  original_language: "ENGLISH",
  request_status: "REQ",
};

const TOP_BAND_KEYS = new Set([
  "resolution",
  "hdr",
  "resolution_hdr",
  "resolution_hdr_audio",
  "audio",
  "audio_channels",
  "video_codec",
]);

const BOTTOM_BAND_KEYS = new Set([
  "release_type",
  "edition",
  "show_status",
  "rating_imdb",
  "rating_tmdb",
  "rating_rt",
  "rating_rt_audience",
  "content_rating",
  "advisory_age",
  "year",
  "runtime",
  "container",
  "aspect_ratio",
  "multi_audio",
  "multi_sub",
  "studio",
  "network",
]);

const LEFT_EDGE_KEYS = new Set(["original_language"]);

function SiloBadgeItem({ badge, large = false, scale = null }) {
  const [imgError, setImgError] = useState(false);
  const isRating = String(badge.key || "").startsWith("rating_");
  const hasImage = Boolean(badge.preview_url && !imgError);
  const shortText = SHORT_LABELS[badge.key] || badge.label;

  return (
    <span
      title={`Silo: ${badge.label}`}
      className="inline-flex items-center leading-none shrink-0"
      style={scale ? { gap: scale.itemGap } : { gap: "0.375rem" }}
    >
      {hasImage ? (
        <img
          src={badge.preview_url}
          alt={badge.label}
          onError={() => setImgError(true)}
          className={`${scale ? "" : large ? "h-5" : "h-4"} w-auto object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
          style={scale ? { height: scale.imgHeight } : undefined}
        />
      ) : (
        <span
          className={`${
            scale ? "" : large ? "text-[12px]" : "text-[10px]"
          } font-extrabold uppercase tracking-wide text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
          style={scale ? { fontSize: scale.textSize } : undefined}
        >
          {shortText}
        </span>
      )}
      {isRating && (
        <span
          className={`${
            scale ? "" : large ? "text-[13px]" : "text-[11px]"
          } font-extrabold text-amber-300 leading-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
          style={scale ? { fontSize: scale.ratingSize } : undefined}
        >
          8.4
        </span>
      )}
    </span>
  );
}

/**
 * Non-interactive preview reference layer mirroring Silo's real poster badge layout.
 * Uses CSS container-query width (cqw) units so badges scale proportionally to the
 * artwork stage instead of staying locked to tiny fixed pixel sizes.
 * In preset="band" ("Edge band"), Silo groups badges into:
 * - Top full-width band (left-aligned): resolution, hdr, audio/video codecs
 * - Left middle edge (plain bold text): original_language
 * - Bottom full-width band (centered): release_type / show_status | ratings
 */
export default function SiloLiveBadgesOverlay({ siloOverlays, template = "movie_poster" }) {
  if (!siloOverlays?.active || !siloOverlays?.enabled) return null;
  const rawBadges = Array.isArray(siloOverlays.active_badges) ? siloOverlays.active_badges : [];
  if (rawBadges.length === 0) return null;

  const tpl = String(template || "").toLowerCase();
  const isMovie = tpl.includes("movie");
  const isLandscape = tpl.includes("backdrop") || tpl.includes("background") || tpl.includes("titlecard") || tpl.includes("episode");

  // Match Silo's real rendered badge proportions relative to poster width.
  // On a 220px poster card, 6.2cqw ≈ 13.6px text, 6.8cqw ≈ 15px badge, 11cqw ≈ 24px check circle.
  // Landscape 16:9 stages are wider relative to height, so scale cqw down proportionally.
  const scale = isLandscape
    ? {
        textSize: "2.4cqw",
        ratingSize: "2.6cqw",
        imgHeight: "2.8cqw",
        pipeSize: "2.3cqw",
        checkSize: "4.4cqw",
        checkText: "2.4cqw",
        padX: "2cqw",
        padY: "1.4cqw",
        bandGap: "1.1cqw",
        itemGap: "0.7cqw",
        edgeLeft: "1.8cqw",
        chipPadX: "0.9cqw",
        chipPadY: "0.5cqw",
        zoneOffset: "1.5cqw",
      }
    : {
        textSize: "6.2cqw",
        ratingSize: "6.6cqw",
        imgHeight: "6.8cqw",
        pipeSize: "5.8cqw",
        checkSize: "11cqw",
        checkText: "6cqw",
        padX: "4cqw",
        padY: "3.2cqw",
        bandGap: "2.4cqw",
        itemGap: "1.6cqw",
        edgeLeft: "4cqw",
        chipPadX: "2.2cqw",
        chipPadY: "1.2cqw",
        zoneOffset: "3.2cqw",
      };

  const badges = rawBadges.filter((b) => {
    if (isMovie && b.key === "show_status") return false;
    if (!isMovie && b.key === "release_type") return false;
    if (b.key === "request_status") return false; // shown only as corner checkmark on available items
    return true;
  });

  const hasRequestBadge = rawBadges.some((b) => b.key === "request_status");
  const isBand = String(siloOverlays.preset || "band").toLowerCase() === "band";

  if (isBand) {
    const topBadges = badges.filter((b) => TOP_BAND_KEYS.has(b.key) || (!BOTTOM_BAND_KEYS.has(b.key) && !LEFT_EDGE_KEYS.has(b.key) && b.position === "top-left"));
    const leftEdge = badges.filter((b) => LEFT_EDGE_KEYS.has(b.key));
    const bottomBadges = badges
      .filter((b) => BOTTOM_BAND_KEYS.has(b.key))
      .sort((a, b) => {
        const aIsRating = a.key.startsWith("rating_") ? 1 : 0;
        const bIsRating = b.key.startsWith("rating_") ? 1 : 0;
        return aIsRating - bIsRating;
      });

    const renderPipeRow = (list) =>
      list.map((badge, idx) => (
        <React.Fragment key={`band-${badge.key}`}>
          {idx > 0 && (
            <span
              className="text-white/40 font-light leading-none"
              style={{ fontSize: scale.pipeSize }}
            >
              |
            </span>
          )}
          <SiloBadgeItem badge={badge} large scale={scale} />
        </React.Fragment>
      ));

    return (
      <div
        className="pointer-events-none absolute inset-0 z-30 select-none"
        style={{ containerType: "inline-size" }}
        aria-hidden="true"
      >
        {/* Top Edge Band */}
        {(topBadges.length > 0 || hasRequestBadge) && (
          <div
            className="absolute top-0 left-0 right-0 flex items-center justify-between bg-gradient-to-b from-black/85 via-black/60 to-transparent"
            style={{ padding: `${scale.padY} ${scale.padX}`, gap: scale.bandGap }}
          >
            <div className="flex items-center flex-wrap" style={{ gap: scale.bandGap }}>
              {renderPipeRow(topBadges)}
            </div>
            {hasRequestBadge && (
              <span
                title="Silo: Available / Request Status"
                className="inline-flex items-center justify-center rounded-full bg-emerald-500 text-black font-black shadow shrink-0 leading-none"
                style={{ width: scale.checkSize, height: scale.checkSize, fontSize: scale.checkText }}
              >
                ✓
              </span>
            )}
          </div>
        )}

        {/* Left Middle Edge (Language) */}
        {leftEdge.length > 0 && (
          <div
            className="absolute top-1/2 -translate-y-1/2 flex flex-col"
            style={{ left: scale.edgeLeft, gap: scale.itemGap }}
          >
            {leftEdge.map((badge) => (
              <SiloBadgeItem key={`left-${badge.key}`} badge={badge} large scale={scale} />
            ))}
          </div>
        )}

        {/* Bottom Edge Band (Centered — matches Silo Edge Band) */}
        {bottomBadges.length > 0 && (
          <div
            className="absolute bottom-0 left-0 right-0 flex items-center justify-center flex-wrap bg-gradient-to-t from-black/90 via-black/65 to-transparent"
            style={{ padding: `${scale.padY} ${scale.padX}`, gap: scale.bandGap }}
          >
            {renderPipeRow(bottomBadges)}
          </div>
        )}
      </div>
    );
  }

  const grouped = badges.reduce((acc, badge) => {
    const zone = ZONE_CLASSES[badge.position] ? badge.position : "top-left";
    if (!acc[zone]) acc[zone] = [];
    acc[zone].push(badge);
    return acc;
  }, {});

  const getZoneStyle = (zone) => {
    if (zone === "top-left") return { top: scale.zoneOffset, left: scale.zoneOffset, gap: scale.itemGap };
    if (zone === "bottom-left") return { bottom: scale.zoneOffset, left: scale.zoneOffset, gap: scale.itemGap };
    if (zone === "bottom-right") return { bottom: scale.zoneOffset, right: scale.zoneOffset, gap: scale.itemGap };
    if (zone === "left-edge") return { left: scale.zoneOffset, gap: scale.itemGap };
    if (zone === "right-edge") return { right: scale.zoneOffset, gap: scale.itemGap };
    return { top: scale.zoneOffset, left: scale.zoneOffset, gap: scale.itemGap };
  };

  return (
    <div
      className="pointer-events-none absolute inset-0 z-30 select-none"
      style={{ containerType: "inline-size" }}
      aria-hidden="true"
    >
      {Object.entries(grouped).map(([zone, zoneBadges]) => (
        <div
          key={zone}
          className={`absolute flex ${ZONE_CLASSES[zone] || ZONE_CLASSES["top-left"]}`}
          style={getZoneStyle(zone)}
        >
          {zoneBadges.map((badge) => (
            <div
              key={`${zone}-${badge.key}`}
              className="flex items-center rounded bg-black/70 border border-dashed border-sky-400/70 backdrop-blur-[2px]"
              style={{ gap: scale.itemGap, padding: `${scale.chipPadY} ${scale.chipPadX}` }}
            >
              <SiloBadgeItem badge={badge} large scale={scale} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
