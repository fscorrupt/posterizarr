import React, { useState } from "react";

const ZONE_CLASSES = {
  "top-left": "top-2 left-2 flex-row flex-wrap items-center max-w-[85%]",
  "bottom-left": "bottom-2 left-2 flex-row flex-wrap items-center max-w-[55%]",
  "bottom-right": "bottom-2 right-2 flex-row-reverse flex-wrap items-center max-w-[55%]",
  "left-edge": "left-1.5 top-1/2 -translate-y-1/2 flex-col items-start",
  "right-edge": "right-1.5 top-1/2 -translate-y-1/2 flex-col items-end",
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
  request_status: "REQ",
};

function SiloBadgeItem({ badge }) {
  const [imgError, setImgError] = useState(false);
  const isRating = String(badge.key || "").startsWith("rating_");
  const hasImage = Boolean(badge.preview_url && !imgError);
  const shortText = SHORT_LABELS[badge.key] || badge.label;

  return (
    <span
      title={`Silo: ${badge.label} (${badge.position})`}
      className="inline-flex items-center gap-1 leading-none"
    >
      {hasImage ? (
        <img
          src={badge.preview_url}
          alt={badge.label}
          onError={() => setImgError(true)}
          className="h-3.5 w-auto object-contain drop-shadow"
        />
      ) : (
        <span className="text-[9px] font-bold uppercase tracking-wide text-white/95 drop-shadow">
          {shortText}
        </span>
      )}
      {isRating && (
        <span className="text-[10px] font-bold text-amber-300 leading-none drop-shadow">
          8.4
        </span>
      )}
    </span>
  );
}

/**
 * Non-interactive preview reference layer mirroring Silo's live badge layout
 * (including the full-width translucent "band" / Edge band preset).
 */
export default function SiloLiveBadgesOverlay({ siloOverlays, template = "movie_poster" }) {
  if (!siloOverlays?.active || !siloOverlays?.enabled) return null;
  const rawBadges = Array.isArray(siloOverlays.active_badges) ? siloOverlays.active_badges : [];
  if (rawBadges.length === 0) return null;

  const isMovie = String(template || "").includes("movie");
  const badges = rawBadges.filter((b) => {
    if (isMovie && b.key === "show_status") return false;
    return true;
  });
  if (badges.length === 0) return null;

  const isBand = String(siloOverlays.preset || "band").toLowerCase() === "band";

  if (isBand) {
    const topBadges = badges.filter((b) => b.position === "top-left");
    const bottomLeft = badges.filter((b) => b.position === "bottom-left");
    const bottomRight = badges.filter((b) => b.position === "bottom-right");
    const leftEdge = badges.filter((b) => b.position === "left-edge");
    const rightEdge = badges.filter((b) => b.position === "right-edge");

    const renderPipeRow = (list) =>
      list.map((badge, idx) => (
        <React.Fragment key={`${badge.position}-${badge.key}`}>
          {idx > 0 && <span className="text-white/30 text-[9px] leading-none">|</span>}
          <SiloBadgeItem badge={badge} />
        </React.Fragment>
      ));

    return (
      <div className="pointer-events-none absolute inset-0 z-30 select-none" aria-hidden="true">
        {topBadges.length > 0 && (
          <div className="absolute top-0 left-0 right-0 flex items-center gap-1.5 px-2.5 py-1.5 bg-gradient-to-b from-black/80 via-black/60 to-transparent border-b border-dashed border-sky-400/50">
            {renderPipeRow(topBadges)}
          </div>
        )}
        {leftEdge.length > 0 && (
          <div className="absolute left-1.5 top-1/2 -translate-y-1/2 flex flex-col gap-1 px-1.5 py-1 rounded bg-black/65 border border-dashed border-sky-400/60">
            {leftEdge.map((badge) => (
              <SiloBadgeItem key={`left-${badge.key}`} badge={badge} />
            ))}
          </div>
        )}
        {rightEdge.length > 0 && (
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex flex-col items-end gap-1 px-1.5 py-1 rounded bg-black/65 border border-dashed border-sky-400/60">
            {rightEdge.map((badge) => (
              <SiloBadgeItem key={`right-${badge.key}`} badge={badge} />
            ))}
          </div>
        )}
        {(bottomLeft.length > 0 || bottomRight.length > 0) && (
          <div className="absolute bottom-0 left-0 right-0 flex items-center justify-between gap-2 px-2.5 py-1.5 bg-gradient-to-t from-black/85 via-black/65 to-transparent border-t border-dashed border-sky-400/50">
            <div className="flex items-center gap-1.5">{renderPipeRow(bottomLeft)}</div>
            <div className="flex items-center gap-1.5">{renderPipeRow(bottomRight)}</div>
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
          className={`absolute flex gap-1 ${ZONE_CLASSES[zone] || ZONE_CLASSES["top-left"]}`}
        >
          {zoneBadges.map((badge) => (
            <div
              key={`${zone}-${badge.key}`}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/65 border border-dashed border-sky-400/70 backdrop-blur-[2px]"
            >
              <SiloBadgeItem badge={badge} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
