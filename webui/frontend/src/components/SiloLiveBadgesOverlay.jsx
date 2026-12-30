import React, { useState } from "react";

const ZONE_CLASSES = {
  "top-left": "top-2 left-2 flex-row flex-wrap items-start max-w-[70%]",
  "bottom-left": "bottom-2 left-2 flex-row flex-wrap items-end max-w-[60%]",
  "bottom-right": "bottom-2 right-2 flex-row-reverse flex-wrap items-end max-w-[60%]",
  "left-edge": "left-1.5 top-1/2 -translate-y-1/2 flex-col items-start",
  "right-edge": "right-1.5 top-1/2 -translate-y-1/2 flex-col items-end",
};

function SiloBadgeChip({ badge }) {
  const [imgError, setImgError] = useState(false);
  return (
    <div
      title={`Silo: ${badge.label} (${badge.position})`}
      className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/25 border border-dashed border-sky-400/90 backdrop-blur-[2px] shadow-sm"
    >
      {badge.preview_url && !imgError ? (
        <img
          src={badge.preview_url}
          alt={badge.label}
          onError={() => setImgError(true)}
          className="h-4 w-auto object-contain opacity-90"
        />
      ) : null}
      <span className="text-[8px] font-bold uppercase tracking-wide text-sky-100 leading-none drop-shadow">
        {badge.label}
      </span>
    </div>
  );
}

/**
 * Non-interactive preview reference layer showing Silo's globally enabled live badges
 * at their real layout zones so Dynamic Overlays can be positioned without overlapping.
 */
export default function SiloLiveBadgesOverlay({ siloOverlays }) {
  if (!siloOverlays?.active || !siloOverlays?.enabled) return null;
  const badges = Array.isArray(siloOverlays.active_badges) ? siloOverlays.active_badges : [];
  if (badges.length === 0) return null;

  const grouped = badges.reduce((acc, badge) => {
    const zone = ZONE_CLASSES[badge.position] ? badge.position : "top-left";
    if (!acc[zone]) acc[zone] = [];
    acc[zone].push(badge);
    return acc;
  }, {});

  return (
    <div
      className="pointer-events-none absolute inset-0 z-30 select-none"
      aria-hidden="true"
    >
      {Object.entries(grouped).map(([zone, zoneBadges]) => (
        <div
          key={zone}
          className={`absolute flex gap-1 ${ZONE_CLASSES[zone] || ZONE_CLASSES["top-left"]}`}
        >
          {zoneBadges.map((badge) => (
            <SiloBadgeChip key={`${zone}-${badge.key}`} badge={badge} />
          ))}
        </div>
      ))}
    </div>
  );
}
