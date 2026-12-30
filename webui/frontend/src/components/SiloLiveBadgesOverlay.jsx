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

function SiloBadgeItem({ badge, large = false }) {
  const [imgError, setImgError] = useState(false);
  const isRating = String(badge.key || "").startsWith("rating_");
  const hasImage = Boolean(badge.preview_url && !imgError);
  const shortText = SHORT_LABELS[badge.key] || badge.label;

  return (
    <span
      title={`Silo: ${badge.label}`}
      className="inline-flex items-center gap-1.5 leading-none shrink-0"
    >
      {hasImage ? (
        <img
          src={badge.preview_url}
          alt={badge.label}
          onError={() => setImgError(true)}
          className={`${large ? "h-5" : "h-4"} w-auto object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
        />
      ) : (
        <span
          className={`${
            large ? "text-[12px]" : "text-[10px]"
          } font-extrabold uppercase tracking-wide text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
        >
          {shortText}
        </span>
      )}
      {isRating && (
        <span
          className={`${
            large ? "text-[13px]" : "text-[11px]"
          } font-extrabold text-amber-300 leading-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
        >
          8.4
        </span>
      )}
    </span>
  );
}

/**
 * Non-interactive preview reference layer mirroring Silo's real poster badge layout.
 * In preset="band" ("Edge band"), Silo groups badges into:
 * - Top full-width band (left-aligned): resolution, hdr, audio/video codecs
 * - Left middle edge (plain bold text): original_language
 * - Bottom full-width band (centered): release_type / show_status | ratings
 */
export default function SiloLiveBadgesOverlay({ siloOverlays, template = "movie_poster" }) {
  if (!siloOverlays?.active || !siloOverlays?.enabled) return null;
  const rawBadges = Array.isArray(siloOverlays.active_badges) ? siloOverlays.active_badges : [];
  if (rawBadges.length === 0) return null;

  const isMovie = String(template || "").includes("movie");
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
          {idx > 0 && <span className="text-white/40 text-[12px] font-light leading-none">|</span>}
          <SiloBadgeItem badge={badge} large />
        </React.Fragment>
      ));

    return (
      <div className="pointer-events-none absolute inset-0 z-30 select-none" aria-hidden="true">
        {/* Top Edge Band */}
        {(topBadges.length > 0 || hasRequestBadge) && (
          <div className="absolute top-0 left-0 right-0 flex items-center justify-between gap-2 px-3 py-2 bg-gradient-to-b from-black/85 via-black/60 to-transparent">
            <div className="flex items-center gap-2 flex-wrap">
              {renderPipeRow(topBadges)}
            </div>
            {hasRequestBadge && (
              <span
                title="Silo: Available / Request Status"
                className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-black text-[11px] font-black shadow"
              >
                ✓
              </span>
            )}
          </div>
        )}

        {/* Left Middle Edge (Language) */}
        {leftEdge.length > 0 && (
          <div className="absolute left-3 top-1/2 -translate-y-1/2 flex flex-col gap-1">
            {leftEdge.map((badge) => (
              <SiloBadgeItem key={`left-${badge.key}`} badge={badge} large />
            ))}
          </div>
        )}

        {/* Bottom Edge Band (Centered — matches Silo Edge Band) */}
        {bottomBadges.length > 0 && (
          <div className="absolute bottom-0 left-0 right-0 flex items-center justify-center gap-2 flex-wrap px-3 py-2 bg-gradient-to-t from-black/90 via-black/65 to-transparent">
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

  return (
    <div className="pointer-events-none absolute inset-0 z-30 select-none" aria-hidden="true">
      {Object.entries(grouped).map(([zone, zoneBadges]) => (
        <div
          key={zone}
          className={`absolute flex gap-1.5 ${ZONE_CLASSES[zone] || ZONE_CLASSES["top-left"]}`}
        >
          {zoneBadges.map((badge) => (
            <div
              key={`${zone}-${badge.key}`}
              className="flex items-center gap-1 px-2 py-1 rounded bg-black/70 border border-dashed border-sky-400/70 backdrop-blur-[2px]"
            >
              <SiloBadgeItem badge={badge} large />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
