/**
 * Dynamic Overlays UI Component for Posterizarr
 * ==============================================================================
 * HONOR & ATTRIBUTION:
 * Dynamic Overlays was designed and built with deep gratitude to the Kometa Project
 * (formerly Plex Meta Manager) created by meisnate12 & contributors under the MIT License.
 * The coordinate algorithms, optical bounding box calculations, dynamic queue slotting,
 * and template schema designs are adapted to provide seamless, config-driven dynamic artwork overlays.
 * ==============================================================================
 */

import React, { useState, useEffect, useRef, useMemo } from "react";
import SiloSupportNotice from "./SiloSupportNotice";
import {
  WorkspaceCard,
  WorkspaceControlBar,
  WorkspaceShell,
} from "./workspace";
import MediaServerLogo from "./MediaServerLogo";
import ConfirmDialog from "./ConfirmDialog";
import ImdbDatasetPanel from "./ImdbDatasetPanel";
import OverlayBundleTransfer from "./OverlayBundleTransfer";
import CommunityGallery from "./CommunityGallery";
import LanguageUpgradeSettingsCard from "./LanguageUpgradeSettingsCard";
import SiloLiveBadgesOverlay from "./SiloLiveBadgesOverlay";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Layers,
  Tag,
  Sparkles,
  Heart,
  RefreshCw,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  FileText,
  Eye,
  EyeOff,
  Search,
  Key,
  CheckSquare,
  Square,
  Database,
  Server,
  HardDrive,
  Film,
  Tv,
  Check,
  X,
  Loader2,
  HelpCircle,
  Clock,
  Play,
  Sliders,
  Trash2,
  FolderOpen,
  Plus,
  Save,
  Code,
  Edit3,
  Move,
  RotateCcw,
  Maximize2,
  Minimize2,
  Copy,
  FileCode,
  Zap,
  AlertCircle,
  ShieldCheck,
  StopCircle,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Star,
  Filter,
  Calendar,
  Activity,
  LayoutGrid,
  Magnet,
  Image as ImageIcon,
  Volume2,
  Clapperboard,
  Type,
  Terminal,
  Palette,
  Globe
} from "lucide-react";
import { useToast } from "../context/ToastContext";
import { getAssetPreviewFormats, getAssetPreviewGuides } from "../utils/assetPreviewGuides";
import { getAniMetaFillPreview, getConfiguredPreviewBadges, getPreviewSpriteBounds, getPreviewSpriteOffset } from "../utils/overlayPreview";

const DEFAULT_STATUS_COLORS = {
  airing: "#27C24C",
  returning: "#FFA500",
  ended: "#FF0000",
  canceled: "#ED1F1F",
};
const DEFAULT_STATUS_STATES = {
  airing: true,
  returning: true,
  ended: true,
  canceled: true,
};
const DEFAULT_STATUS_TEXTS = {
  airing: "",
  returning: "",
  ended: "",
  canceled: "",
};
const STATUS_STATE_META = [
  { key: "airing", label: "Airing", previewValue: "AIRING", defaultText: "AIRING", defaultColor: "#27C24C" },
  { key: "returning", label: "Returning", previewValue: "RETURNING SERIES", defaultText: "RETURNING", defaultColor: "#FFA500" },
  { key: "ended", label: "Ended", previewValue: "ENDED", defaultText: "ENDED", defaultColor: "#FF0000" },
  { key: "canceled", label: "Canceled", previewValue: "CANCELED", defaultText: "CANCELED", defaultColor: "#ED1F1F" },
];

function normalizeStatusStateKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "airing") return "airing";
  if (s === "returning" || s === "returning series" || s === "continuing") return "returning";
  if (s === "ended") return "ended";
  if (s === "canceled" || s === "cancelled") return "canceled";
  return null;
}

function toSafeColorPickerHex(value, fallback = "#FFFFFF") {
  const raw = String(value || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-fA-F]{8}$/.test(raw)) return raw.slice(0, 7);
  return fallback;
}

function templateVisualValues(name, fields) {
  const values = {
    builder_level: fields.level || undefined,
    artwork_type: fields.artworkType === "both" ? undefined : fields.artworkType,
    horizontal_align: fields.hAlign, vertical_align: fields.vAlign,
    horizontal_offset: fields.hOffset === "" ? undefined : Number(fields.hOffset),
    vertical_offset: fields.vOffset === "" ? undefined : Number(fields.vOffset),
    back_color: fields.backColor || undefined, font: fields.font || undefined,
    font_size: Number(fields.fontSize) > 0 ? Number(fields.fontSize) : undefined,
    font_color: fields.fontColor || undefined,
  };
  if (name.toLowerCase().includes("lang")) {
    values.languages = fields.languages.split(",").map(code => code.trim()).filter(Boolean);
    values.use_subtitles = fields.useSubtitles;
    values.style = fields.flagStyle;
  }
  if (name.toLowerCase().includes("status")) {
    delete values.font_color;
    delete values.text;
    for (const meta of STATUS_STATE_META) {
      const stColor = fields.statusColors?.[meta.key];
      const stText = String(fields.statusTexts?.[meta.key] || "").trim();
      const stEnabled = fields.statusStates?.[meta.key];
      values[`font_color_${meta.key}`] = stColor || undefined;
      values[`text_${meta.key}`] = stText || undefined;
      values[`use_${meta.key}`] = stEnabled === false ? false : undefined;
    }
  }
  return values;
}

function TemplateVariableHelp({ name }) {
  const { t } = useTranslation();
  const aliases = { horizontal_position: "horizontal_align", vertical_position: "vertical_align", final_text: "text" };
  const key = name.startsWith("file_") ? "image_override"
    : name.startsWith("font_color_") ? "font_color"
      : name.startsWith("country_") ? "country"
        : name.startsWith("use_") && !["use_subtitles", "use_lowercase"].includes(name) ? "use_feature"
          : aliases[name] || name;
  const description = t(`dynamicOverlays.templateVariableHelp.fields.${key}`, {
    defaultValue: t("dynamicOverlays.templateVariableHelp.unknown", { name }),
  });
  return <span tabIndex={0} role="img" title={description}
    aria-label={`${t("dynamicOverlays.templateVariableHelp.label", { name })}: ${description}`}
    onClick={event => event.preventDefault()}
    className="ml-1 inline-flex shrink-0 align-middle text-theme-muted hover:text-theme-primary focus:text-theme-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-primary rounded-sm cursor-help">
    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
  </span>;
}

function TemplateVariableField({ name, value, inherited, onChange, onReset, onValidityChange }) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  const [draft, setDraft] = useState(serialized ?? "");
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setDraft(serialized ?? ""); }, [serialized, inherited]);
  const update = text => {
    setDraft(text);
    try {
      const parsed = typeof value === "string" ? text : JSON.parse(text);
      setInvalid(false);
      onValidityChange(name, false);
      onChange(parsed);
    } catch {
      setInvalid(true);
      onValidityChange(name, true);
    }
  };
  return <div className="space-y-1 min-w-0">
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={`template-variable-${name}`} className="text-xs font-mono text-theme-text break-all">{name}<TemplateVariableHelp name={name} /></label>
      {!inherited && <button type="button" title={`Reset ${name}`} aria-label={`Reset ${name}`} onClick={() => { setInvalid(false); onValidityChange(name, false); onReset(); }} className="p-1 text-theme-muted hover:text-theme-primary"><RotateCcw className="w-3.5 h-3.5" /></button>}
    </div>
    {typeof value === "boolean" ? <input id={`template-variable-${name}`} type="checkbox" checked={value} onChange={event => onChange(event.target.checked)} />
      : <input id={`template-variable-${name}`} type={typeof value === "number" ? "number" : "text"} aria-invalid={invalid} value={draft} onChange={event => update(event.target.value)} className={`w-full min-w-0 bg-theme-hover border rounded-lg px-2 py-1.5 text-xs font-mono text-theme-text ${invalid ? "border-red-500" : "border-theme"}`} />}
  </div>;
}

const DEFAULT_RATING_SOURCES = ["imdb", "tomatoes", "tmdb"];
const MAINTENANCE_TABS = [
  { id: "sync", key: "syncSection", icon: RefreshCw },
  { id: "media-changes", key: "mediaChanges", icon: Activity },
  { id: "overlay-cache", key: "overlayCache", icon: Database },
  { id: "ratings-cache", key: "ratingsCache", icon: Star },
];
const MAINTENANCE_TAB_IDS = MAINTENANCE_TABS.map(tab => tab.id);
const OVERLAY_TAB_IDS = ["rules", "importer", "config", "preview", "anime", ...MAINTENANCE_TAB_IDS];
const normalizeOverlayTab = value => value === "cache" ? "overlay-cache" : value;
const RATING_PROVIDER_OPTIONS = [
  { id: "imdb", label: "IMDb" },
  { id: "tomatoes", label: "RT Critics" },
  { id: "tomatoesaudience", label: "RT Audience" },
  { id: "tmdb", label: "TMDb" },
  { id: "trakt", label: "Trakt" },
  { id: "metacritic", label: "Metacritic" },
  { id: "letterboxd", label: "Letterboxd" },
  { id: "mdblist_episode", label: "MDBList Episodes" },
  { id: "simkl", label: "SIMKL" },
  { id: "mal", label: "MyAnimeList" },
];

const RatingScoreLayoutControls = ({ options, onChange }) => {
  const mode = options.score_size_mode || "auto";
  const controlClass = "mt-1 w-full min-w-0 bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text disabled:opacity-50";
  return (
    <div className="grid grid-cols-2 gap-2 min-w-0">
      <label className="text-xs text-theme-muted">Score sizing
        <select aria-label="Rating score size mode" value={mode} onChange={event => {
          const value = event.target.value;
          onChange({ score_size_mode: value, ...(value === "fixed" && !options.score_width ? { score_width: 120 } : {}) });
        }} className={controlClass}>
          <option value="auto">Automatic fixed slots</option>
          <option value="fixed">Custom fixed width</option>
          <option value="content">Fit score content</option>
        </select>
      </label>
      <label className="text-xs text-theme-muted">Number side
        <select aria-label="Rating number side" value={options.score_position || "right"} onChange={event => onChange({ score_position: event.target.value })} className={controlClass}>
          <option value="left">Left of logo</option>
          <option value="right">Right of logo</option>
        </select>
      </label>
      {mode === "fixed" && (
        <label className="text-xs text-theme-muted">Score width (px)
          <input aria-label="Rating score width" type="number" min="16" max="600" step="1" value={options.score_width || 120} onChange={event => onChange({ score_width: Math.max(16, Math.min(600, Number(event.target.value) || 16)) })} className={controlClass} />
        </label>
      )}
      <label className="text-xs text-theme-muted">Number alignment
        <select aria-label="Rating number alignment" disabled={mode === "content"} value={options.score_alignment || "left"} onChange={event => onChange({ score_alignment: event.target.value })} className={controlClass}>
          <option value="left">Left</option>
          <option value="center">Center</option>
          <option value="right">Right</option>
        </select>
      </label>
    </div>
  );
};

const AssetPreviewGuides = ({ config, template }) => {
  const guides = getAssetPreviewGuides(config, template);
  if (!guides) return null;

  return (
    <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden" aria-label="Asset configuration boundaries">
      {guides.borderX > 0 && (
        <div className="absolute border border-dashed border-rose-400" style={{
          left: `${guides.borderX}%`, right: `${guides.borderX}%`,
          top: `${guides.borderY}%`, bottom: `${guides.borderY}%`,
        }} />
      )}
      {guides.boxes.map((box) => (
        <div key={box.label} className="absolute border-2 border-dashed" style={{
          left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%`,
          borderColor: box.color, backgroundColor: `${box.color}26`,
        }}>
          <span className="absolute top-0 left-0 max-w-full truncate bg-black/85 px-1 text-[10px] leading-4 font-semibold" style={{ color: box.color }}>{box.label}</span>
        </div>
      ))}
    </div>
  );
};

const AssetPreviewLegend = ({ config, template, showAssetGuides, guideMode, snapToGuides, hasBadges }) => {
  const guides = showAssetGuides ? getAssetPreviewGuides(config, template) : null;
  const entries = (guides?.boxes || []).map((box) => ({
    label: `Reserved ${box.label.toLowerCase()} area`, color: box.color, dashed: true,
  }));
  if (guides?.borderX > 0) entries.push({ label: "Border inner edge", color: "#fb7185", dashed: true });
  if (guideMode !== "off" && hasBadges) {
    entries.push({ label: "Badge alignment", color: "#fbbf24" });
    if (snapToGuides) entries.push({ label: "Magnetic snap", color: "#34d399" });
  }
  if (!entries.length) return null;
  return (
    <section aria-label="Preview legend" className="w-full border-t border-theme pt-3 text-xs text-theme-muted">
      <h4 className="font-semibold text-theme-text mb-2">Legend</h4>
      <ul className="flex flex-wrap gap-x-5 gap-y-2">
        {entries.map((entry) => (
          <li key={entry.label} className="flex items-center gap-2 min-w-0">
            <span aria-hidden="true" className="w-6 shrink-0 border-t-2" style={{ borderColor: entry.color, borderStyle: entry.dashed ? "dashed" : "solid" }} />
            <span>{entry.label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
};

const DEFAULT_OVERLAY_PRESETS = [
  // User's core favorites
  { id: "runtimes", label: "Media Runtime", desc: "Duration badge (e.g. 124 min) - Recommended for Titlecards / Movies", level: "library_media", category: "Core Overlays" },
  { id: "genres", label: "Genre", desc: "Primary or prioritized genre badge, with optional inline rating (e.g. Adventure • ★ 8.3)", level: "library", category: "Core Overlays" },
  { id: "languages", label: "Audio Languages", desc: "Flags/badges for available audio tracks (DE, EN, JA, etc.) - Recommended for Titlecards / Movies", level: "library_media", category: "Core Overlays" },
  { id: "aspect", label: "Aspect Ratio", desc: "Video display ratio (1.33, 1.78, 2.35, etc.)", level: "library", category: "Quality & Codecs" },
  { id: "ratings", label: "Audience / Critic Rating", desc: "IMDb / Rotten Tomatoes / TMDB / Metacritic score badges", level: "library", category: "Core Overlays" },
  { id: "network", label: "Network Logo", desc: "TV network logos on season posters (HBO, Netflix, Apple TV+, etc.)", level: "season", category: "Core Overlays" },
  { id: "status", label: "Series Status", desc: "Airing, Returning, Ended, Canceled banner for TV series", level: "show", category: "Core Overlays" },
  { id: "recently_added", label: "Recently Added", desc: "Pill badge for newly added items (auto-expires after X days, customizable text & colors)", level: "library", category: "Core Overlays" },
  { id: "maintainerr", label: "Maintainerr / Leaving Soon", desc: "Pill badge for items in Maintainerr collections (customizable text template like 'Leaving in {days}d')", level: "library", category: "Core Overlays" },
  { id: "release_year", label: "Release Year", desc: "Display the movie or show release year badge (skips items without a year)", level: "library", category: "Core Overlays" },
  { id: "commonsense", label: "Common Sense Media", desc: "Age rating badge (e.g. 10+, 14+, 18+)", level: "library", category: "Core Overlays" },
  { id: "resolution", label: "Quality / Resolution Ribbon", desc: "4K, 1080p, HDR badges (used in overlays_movies.yml / overlays_tv.yml)", level: "library", category: "Quality & Codecs" },
  { id: "ribbon", label: "Award / Chart Ribbon", desc: "Corner ribbons for awards & charts (Oscars, Emmys, Golden Globes, IMDb Top 250, Rotten Tomatoes, Metacritic)", level: "library", category: "Core Overlays" },
  { id: "audio_codec", label: "Audio Codec", desc: "Dolby Atmos, TrueHD, DTS:X, DTS-HD MA, EAC3 badges", level: "library", category: "Quality & Codecs" },
  { id: "video_format", label: "Video Source", desc: "WEB, Blu-ray, Remux, HDTV, DVD from the media filename", level: "library", category: "Quality & Codecs" },
  { id: "streaming", label: "Streaming Service", desc: "Platform badges (Netflix, Prime, Disney+, Apple TV+, Paramount+)", level: "library", category: "Branding" },
  { id: "studio", label: "Movie Studio", desc: "Studio logo overlays (Universal, Warner Bros, 20th Century, etc.)", level: "library", category: "Branding" },
  { id: "content_rating_us_movie", label: "US Content Rating (Movie)", desc: "MPAA age rating (G, PG, PG-13, R, NC-17)", level: "movie", category: "Content Ratings" },
  { id: "content_rating_us_show", label: "US Content Rating (TV)", desc: "TV Parental Guidelines (TV-MA, TV-14, TV-PG)", level: "show", category: "Content Ratings" },
  { id: "content_rating_de", label: "German FSK Rating", desc: "FSK 0, 6, 12, 16, 18 badges", level: "library", category: "Content Ratings" },
  { id: "content_rating_au", label: "Australian Content Rating", desc: "Australian classification badges", level: "library", category: "Content Ratings" },
  { id: "content_rating_nz", label: "New Zealand Content Rating", desc: "New Zealand classification badges", level: "library", category: "Content Ratings" },
  { id: "content_rating_uk", label: "UK Content Rating", desc: "BBFC classification badges", level: "library", category: "Content Ratings" },
  { id: "direct_play", label: "Direct Play", desc: "Direct-play compatibility overlay", level: "all", category: "Core Overlays" },
  { id: "episode_info", label: "Episode Info", desc: "Episode information overlay", level: "episode", category: "Core Overlays" },
  { id: "language_count", label: "Language Count", desc: "Count of available audio languages", level: "all", category: "Core Overlays" },
  { id: "mediastinger", label: "Media Stinger", desc: "Post-credits scene indicator via TMDb keywords (Movies only)", level: "movie", category: "Core Overlays" },
  { id: "templates", label: "Templates", desc: "Kometa overlay template definitions", level: "all", category: "Core Overlays" },
  { id: "versions", label: "Versions", desc: "Media version badges", level: "library", category: "Core Overlays" },
];

function resolvePresetBuilderLevel(presetId, libraryMediaType = "movie") {
  const preset = DEFAULT_OVERLAY_PRESETS.find((p) => p.id === presetId);
  const isShow = libraryMediaType === "show";
  if (!preset?.level) return isShow ? "show" : "movie";
  if (preset.level === "library_media") return isShow ? "episode" : "movie";
  if (preset.level === "library") return isShow ? "show" : "movie";
  return preset.level;
}

const ASSET_OVERRIDE_DEFAULTS = [
  { value: "resolution", label: "Resolution" },
  { value: "audio_codec", label: "Audio Codec" },
  { value: "languages", label: "Language Flags" },
  { value: "network", label: "Network" },
  { value: "studio", label: "Studio" },
  { value: "streaming", label: "Streaming" },
  { value: "ratings", label: "Ratings" },
  { value: "single_rating", label: "Single Rating" },
  { value: "commonsense", label: "Common Sense" },
  { value: "content_rating_de", label: "German Content Rating" },
  { value: "content_rating_uk", label: "UK Content Rating" },
  { value: "content_rating_au", label: "Australian Content Rating" },
  { value: "content_rating_nz", label: "New Zealand Content Rating" },
  { value: "content_rating_us_movie", label: "US Movie Content Rating" },
  { value: "content_rating_us_show", label: "US TV Content Rating" },
  { value: "direct_play", label: "Direct Play" },
  { value: "mediastinger", label: "Media Stinger" },
  { value: "versions", label: "Versions" },
  { value: "ribbon", label: "Ribbon" },
  { value: "edition", label: "Edition" },
];

const ASSET_OVERRIDE_CATEGORIES = {
  resolution: "resolution",
  audio_codec: "audio_codec",
  languages: "languages",
  network: "network",
  studio: "studio",
  streaming: "streaming",
  ratings: "ratings",
  single_rating: "ratings",
  commonsense: "age_rating",
  content_rating_de: "age_rating",
  content_rating_uk: "age_rating",
  content_rating_au: "age_rating",
  content_rating_nz: "age_rating",
  content_rating_us_movie: "age_rating",
  content_rating_us_show: "age_rating",
  direct_play: "root",
  mediastinger: "root",
  versions: "root",
};

const PositionPicker = ({ value, onChange, label = "Position" }) => {
  const positions = [
    ["top-left", "top-center", "top-right"],
    ["center-left", "center", "center-right"],
    ["bottom-left", "bottom-center", "bottom-right"]
  ];
  const shortLabels = {
    "top-left": "TL", "top-center": "TC", "top-right": "TR",
    "center-left": "CL", "center": "C", "center-right": "CR",
    "bottom-left": "BL", "bottom-center": "BC", "bottom-right": "BR"
  };
  return (
    <div className="space-y-1 shrink-0">
      <div className="flex items-center justify-between gap-1">
        <label className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">{label}</label>
        <span className="text-[9px] font-mono text-theme-primary capitalize font-medium">{value?.replace("-", " ") || "top-left"}</span>
      </div>
      <div className="grid grid-cols-3 gap-0.5 w-20 p-1 bg-theme-hover/60 border border-theme rounded-lg">
        {positions.flat().map((pos) => {
          const isSel = value === pos;
          return (
            <button
              key={pos}
              type="button"
              onClick={() => onChange(pos)}
              className={`h-5 rounded text-[9px] font-bold transition-all ${
                isSel
                  ? "bg-theme-primary text-white shadow-sm ring-1 ring-white/30"
                  : "bg-theme-card/60 hover:bg-theme-card text-theme-muted hover:text-theme-text border border-theme/40"
              }`}
              title={pos}
            >
              {shortLabels[pos]}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const normalizeFontFilename = (raw) => {
  const s = String(raw || "").trim();
  if (!s) return "";
  const parts = s.split(/[\\/]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "";
};

const BadgeOffsetControls = ({ itemKey, offset = {}, onChange, fonts = [] }) => {
  const [isOpen, setIsOpen] = useState(false);
  const align = offset.align || "right";
  const valign = offset.valign || "bottom";
  const x = offset.x ?? 0;
  const y = offset.y ?? 0;
  const fontSize = offset.font_size ?? "";
  const font = normalizeFontFilename(offset.font);
  const isTextBadge = ["resolution", "rating", "age_rating", "runtime", "status"].includes(itemKey);

  return (
    <div className="pt-2 border-t border-theme/40 mt-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-theme-muted font-medium flex items-center gap-1.5">
          <Sliders className="w-3 h-3 text-theme-primary" />
          <span>Position:</span>
          <span className="font-mono text-theme-text text-[10px] bg-theme-hover px-1.5 py-0.5 rounded border border-theme">
            {align} {x}px · {valign} {y}px
            {isTextBadge && fontSize ? ` · ${fontSize}px` : ""}
          </span>
        </span>
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="text-[11px] font-semibold text-theme-primary hover:underline transition-colors"
        >
          {isOpen ? "Done" : "Fine-tune"}
        </button>
      </div>

      {isOpen && (
        <div className="space-y-2.5 bg-theme-hover/20 p-2.5 rounded-xl border border-theme mt-2 animate-in fade-in duration-150">
          <div className="grid grid-cols-2 gap-2.5">
            {/* Horizontal */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-theme-muted font-medium">
                <span>Align</span>
                <span>Offset (px)</span>
              </div>
              <div className="flex items-center gap-1">
                <select
                  value={align}
                  onChange={(e) => onChange(itemKey, { ...offset, align: e.target.value }, true)}
                  className="bg-theme-card border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium flex-1 focus:ring-1 focus:ring-theme-primary focus:outline-none"
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
                <input
                  type="number"
                  value={x}
                  onChange={(e) => onChange(itemKey, { ...offset, x: parseInt(e.target.value) || 0 }, false)}
                  className="w-16 bg-theme-card border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono focus:ring-1 focus:ring-theme-primary focus:outline-none text-right"
                  placeholder="0"
                />
              </div>
            </div>

            {/* Vertical */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-theme-muted font-medium">
                <span>Align</span>
                <span>Offset (px)</span>
              </div>
              <div className="flex items-center gap-1">
                <select
                  value={valign}
                  onChange={(e) => onChange(itemKey, { ...offset, valign: e.target.value }, true)}
                  className="bg-theme-card border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium flex-1 focus:ring-1 focus:ring-theme-primary focus:outline-none"
                >
                  <option value="top">Top</option>
                  <option value="center">Center</option>
                  <option value="bottom">Bottom</option>
                </select>
                <input
                  type="number"
                  value={y}
                  onChange={(e) => onChange(itemKey, { ...offset, y: parseInt(e.target.value) || 0 }, false)}
                  className="w-16 bg-theme-card border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono focus:ring-1 focus:ring-theme-primary focus:outline-none text-right"
                  placeholder="0"
                />
              </div>
            </div>
          </div>

          {/* Typography: Font & Font Size controls if badge involves text */}
          {isTextBadge && (
            <div className="pt-2 border-t border-theme/40 grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-theme-muted font-medium">
                  <span className="flex items-center gap-1">
                    <Type className="w-2.5 h-2.5 text-theme-primary" />
                    Font Family
                  </span>
                </div>
                <select
                  value={font}
                  onChange={(e) => onChange(itemKey, { ...offset, font: e.target.value }, true)}
                  className="w-full bg-theme-card border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium focus:ring-1 focus:ring-theme-primary focus:outline-none truncate"
                >
                  <option value="">Default Font</option>
                  {font && !(fonts || []).includes(font) && (
                    <option value={font}>
                      {font.replace(/\.(ttf|otf|woff2?)$/i, "")}
                    </option>
                  )}
                  {(fonts || []).map((f) => (
                    <option key={f} value={f}>
                      {f.replace(/\.(ttf|otf|woff2?)$/i, "")}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-theme-muted font-medium">
                  <span>Font Size (px)</span>
                  {fontSize && <span className="font-mono text-[9px] text-theme-muted">{fontSize}px</span>}
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min="10"
                    max="180"
                    value={fontSize}
                    onChange={(e) => onChange(itemKey, { ...offset, font_size: e.target.value === "" ? "" : parseInt(e.target.value) || 0 }, true)}
                    placeholder="e.g. 50"
                    className="w-full bg-theme-card border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono focus:ring-1 focus:ring-theme-primary focus:outline-none"
                  />
                  {fontSize ? (
                    <button
                      type="button"
                      title="Reset font size to default"
                      onClick={() => onChange(itemKey, { ...offset, font_size: "" }, true)}
                      className="text-[10px] text-theme-muted hover:text-theme-primary px-1"
                    >
                      ↺
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default function DynamicOverlays() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { showSuccess, showError, showInfo } = useToast();

  const [schedulerConfig, setSchedulerConfig] = useState(null);
  const [isQuickScheduling, setIsQuickScheduling] = useState(false);

  const showToast = (message, type = "info") => {
    if (type === "error") {
      showError(message);
    } else if (type === "success") {
      showSuccess(message);
    } else {
      showInfo(message);
    }
  };

  const [activeTab, setActiveTab] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const tabParam = normalizeOverlayTab(params.get("tab"));
      if (OVERLAY_TAB_IDS.includes(tabParam)) {
        return tabParam;
      }
      const savedTab = normalizeOverlayTab(localStorage.getItem("posterizarr_active_overlay_tab"));
      if (OVERLAY_TAB_IDS.includes(savedTab)) {
        return savedTab;
      }
    } catch {}
    return "rules";
  });

  useEffect(() => {
    const rawTab = searchParams.get("tab");
    if (rawTab === "episode-titles") {
      navigate("/asset-title-review", { replace: true });
      return;
    }
    const tab = normalizeOverlayTab(rawTab);
    if (OVERLAY_TAB_IDS.includes(tab)) setActiveTab(tab);
  }, [searchParams, navigate]);

  const handleTabChange = (tabId) => {
    setActiveTab(tabId);
    setSearchParams(current => { const next = new URLSearchParams(current); next.set("tab", tabId); return next; }, { replace: true });
    try {
      localStorage.setItem("posterizarr_active_overlay_tab", tabId);
    } catch {}
    if ((tabId === "config" || tabId === "visual" || tabId === "preview") && !isVisualDirty) {
      fetchVisualConfig();
    } else if (tabId === "rules") {
      refreshScanData();
    }
    if (MAINTENANCE_TAB_IDS.includes(tabId)) {
      fetchOverlaySyncStatus();
      fetchCleanAssetsCount();
    } else if (tabId === "anime") {
      fetchAnimetafillStatus();
    }
  };

  const [activeAssetTarget, setActiveAssetTarget] = useState("poster"); // "poster", "backdrop", "season", "titlecard"
  const [multiRatingsParam, setMultiRatingsParam] = useState("");
  const [deleteConfirmModal, setDeleteConfirmModal] = useState({
    open: false,
    title: "",
    message: "",
    confirmLabel: "Delete",
    onConfirm: null
  });
  const [selectedLibraries, setSelectedLibraries] = useState([]);
  const [removeLibraryModal, setRemoveLibraryModal] = useState({
    isOpen: false,
    librariesToRemove: []
  });
  const [isRemovingLibraries, setIsRemovingLibraries] = useState(false);
  const [isGlobalSettingsOpen, setIsGlobalSettingsOpen] = useState(false);
  const [isYamlToolsModalOpen, setIsYamlToolsModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  // Helper counts for badges per asset target
  const getAllActiveCount = (badges = {}) => {
    let count = 0;
    if (badges.critic_rating?.enabled || (badges.rating?.source === "ratings" && badges.rating?.enabled)) count++;
    if (badges.resolution?.enabled) count++;
    if (badges.age_rating?.enabled || (badges.rating?.source && badges.rating?.source !== "ratings" && badges.rating?.enabled)) count++;
    if (badges.runtime?.enabled) count++;
    if (badges.genres?.enabled) count++;
    if (badges.audio_languages?.enabled) count++;
    if (badges.status?.enabled) count++;
    if (badges.network?.enabled) count++;
    if (badges.anime?.enabled) count++;
    if (badges.audio_codec?.enabled) count++;
    if (badges.video_format?.enabled) count++;
    return count;
  };

  const getPosterActiveCount = (badges = {}, isTv = false) => {
    let count = 0;
    if (badges.critic_rating?.enabled || (badges.rating?.source === "ratings" && badges.rating?.enabled)) count++;
    if (badges.resolution?.enabled) count++;
    if (badges.age_rating?.enabled || (badges.rating?.source && badges.rating?.source !== "ratings" && badges.rating?.enabled)) count++;
    if (badges.audio_codec?.enabled) count++;
    if (badges.video_format?.enabled) count++;
    if (isTv) {
      if (badges.status?.enabled) count++;
      if (badges.network?.enabled && (badges.network?.level === "show" || badges.network?.level === "movie")) count++;
    } else {
      if (badges.runtime?.enabled) count++;
      if (badges.genres?.enabled) count++;
      if (badges.audio_languages?.enabled) count++;
    }
    return count;
  };

  const getBackdropActiveCount = () => {
    return featureSettings?.backdrop_overlays_enabled ? 1 : 0;
  };

  const getSeasonActiveCount = (badges = {}) => {
    let count = 0;
    if (badges.network?.enabled && (badges.network?.level === "season" || !badges.network?.level)) count++;
    if (badges.season_rating?.enabled) count++;
    if (badges.age_rating?.enabled && badges.age_rating?.level === "season") count++;
    return count;
  };

  const getTitleCardActiveCount = (badges = {}) => {
    let count = 0;
    if (badges.runtime?.enabled) count++;
    if (badges.audio_languages?.enabled) count++;
    if (badges.anime?.enabled) count++;
    if (badges.episode_rating?.enabled) count++;
    return count;
  };

  // Master Feature Settings (OFF by default)
  const [featureSettings, setFeatureSettings] = useState({
    enabled: false,
    sync_mode: "incremental",
    backdrop_overlays_enabled: true,
    rating_sources: ["imdb", "tomatoes", "tmdb", "tomatoesaudience"],
    rating_slots: { rating1: "imdb", rating2: "tomatoes", rating3: "tmdb" },
    rating_alignment: "horizontal",
    rating_position: "top-right",
    rating_contrast_box: true,
    mdblist_api_key: "",
    omdb_api_key: "",
    simkl_client_id: "",
    season_rating_libraries: [],
    rating_cache_ttl_days: 7,
    ratings_auto_refresh_enabled: true,
    ratings_auto_refresh_interval_hours: 1,
    additional_servers: [],
    change_detection_dry_run: true,
    language_upgrade_enabled: false,
    language_upgrade_libraries: {}
  });
  const isChangeDetectionDryRun = featureSettings?.change_detection_dry_run !== false;
  const [isUpdatingFeatureSettings, setIsUpdatingFeatureSettings] = useState(false);
  const [featureSettingsLoaded, setFeatureSettingsLoaded] = useState(false);
  const [ratingsCacheStats, setRatingsCacheStats] = useState(null);
  const [isClearingRatingsCache, setIsClearingRatingsCache] = useState(false);
  const [isBackdropPanelOpen, setIsBackdropPanelOpen] = useState(true);
  const [testingApiKey, setTestingApiKey] = useState({ mdblist: false, omdb: false, simkl: false });
  const [apiKeyTestResult, setApiKeyTestResult] = useState({ mdblist: null, omdb: null, simkl: null });
  const [showMdblistKey, setShowMdblistKey] = useState(false);
  const [showOmdbKey, setShowOmdbKey] = useState(false);
  const [showRatingsSimklKey, setShowRatingsSimklKey] = useState(false);

  // Visual Studio / YAML Translator state
  const [visualConfig, setVisualConfig] = useState({ libraries: {} });
  const [isVisualDirty, setIsVisualDirty] = useState(false);
  const [selectedVisualLib, setSelectedVisualLib] = useState(() => {
    try {
      return localStorage.getItem("posterizarr_selected_visual_lib") || "";
    } catch {
      return "";
    }
  });
  const [highlightedOverlayLib, setHighlightedOverlayLib] = useState(null);
  const lastOverlayJumpTsRef = useRef(null);
  useEffect(() => {
    const targetLib = location.state?.selectedLibrary;
    if (!targetLib) return undefined;
    const jumpTs = location.state?.ts || targetLib;
    if (lastOverlayJumpTsRef.current === jumpTs) return undefined;
    lastOverlayJumpTsRef.current = jumpTs;

    if (visualConfig?.libraries?.[targetLib]) {
      setSelectedVisualLib(targetLib);
      try {
        localStorage.setItem("posterizarr_selected_visual_lib", targetLib);
      } catch {}
    }
    setHighlightedOverlayLib(targetLib);

    const scrollTimer = setTimeout(() => {
      const cardEl = document.getElementById(`overlay-library-card-${encodeURIComponent(targetLib)}`);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 150);
    const clearTimer = setTimeout(() => {
      setHighlightedOverlayLib((prev) => (prev === targetLib ? null : prev));
    }, 3000);
    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearTimer);
    };
  }, [location.state, visualConfig]);
  const [highlightedOverlaySetting, setHighlightedOverlaySetting] = useState(null);
  const lastOverlaySettingJumpTsRef = useRef(null);
  useEffect(() => {
    const targetSetting = location.state?.overlaySettingKey;
    if (!targetSetting || !featureSettingsLoaded) return undefined;
    const jumpTs = location.state?.ts || targetSetting;
    if (lastOverlaySettingJumpTsRef.current === jumpTs) return undefined;

    if (!featureSettings?.enabled) {
      lastOverlaySettingJumpTsRef.current = jumpTs;
      setHighlightedOverlaySetting("master_switch");
      const scrollTimer = setTimeout(() => {
        const masterEl = document.getElementById("overlay-master-switch");
        masterEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 100);
      showToast("Enable Dynamic Overlays first to configure this setting.", "info");
      const clearTimer = setTimeout(() => {
        setHighlightedOverlaySetting((prev) => (prev === "master_switch" ? null : prev));
      }, 3500);
      return () => {
        clearTimeout(scrollTimer);
        clearTimeout(clearTimer);
      };
    }

    if (location.state?.targetTab && activeTab !== location.state.targetTab) {
      setActiveTab(location.state.targetTab);
      return undefined;
    }

    lastOverlaySettingJumpTsRef.current = jumpTs;
    if (location.state?.openEngineSettings) {
      setIsGlobalSettingsOpen(true);
    }
    setHighlightedOverlaySetting(targetSetting);

    const scrollTimer = setTimeout(() => {
      const el = document.getElementById(`overlay-setting-${targetSetting}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        if (["mdblist_api_key", "omdb_api_key", "simkl_client_id", "animetafill_simkl_client_id"].includes(targetSetting)) {
          const input = el.querySelector("input");
          input?.focus({ preventScroll: true });
        }
      }
    }, 180);
    const clearTimer = setTimeout(() => {
      setHighlightedOverlaySetting((prev) => (prev === targetSetting ? null : prev));
    }, 3500);
    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearTimer);
    };
  }, [location.state, featureSettingsLoaded, featureSettings?.enabled, activeTab]);
  const [isVisualLoading, setIsVisualLoading] = useState(false);
  const [isVisualSaving, setIsVisualSaving] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importYamlText, setImportYamlText] = useState("");
  const [isImportingYaml, setIsImportingYaml] = useState(false);
  const [isAddLibModalOpen, setIsAddLibModalOpen] = useState(false);
  const [newLibForm, setNewLibForm] = useState({ name: "", media_type: "movie" });
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [dontShowWizardAgain, setDontShowWizardAgain] = useState(false);
  const [hasCompletedWizard, setHasCompletedWizard] = useState(() => {
    try {
      return localStorage.getItem("posterizarr_overlays_wizard_dismissed") === "true";
    } catch {
      return false;
    }
  });

  const dismissWizardInDb = async () => {
    setHasCompletedWizard(true);
    try {
      localStorage.setItem("posterizarr_overlays_wizard_dismissed", "true");
    } catch {}
    try {
      await fetch("/api/dynamic-overlays/wizard-dismiss", { method: "POST" });
    } catch (err) {
      console.warn("Failed saving wizard dismissal to DB:", err);
    }
  };
  const [wizardQuickStartDone, setWizardQuickStartDone] = useState(false);
  const [wizardConfigMode, setWizardConfigMode] = useState("presets"); // "presets" | "upload" | "community"
  const [pendingCommunityBundle, setPendingCommunityBundle] = useState(null);
  const [wizardUploadedFiles, setWizardUploadedFiles] = useState([]);
  const [wizardExtractedKeys, setWizardExtractedKeys] = useState([]);
  const [isWizardUploading, setIsWizardUploading] = useState(false);
  const setupWizardLaunchHandled = useRef(false);
  const wizardFileInputRef = useRef(null);

  const [animetafillConfig, setAnimetafillConfig] = useState(null);
  const [animetafillStatus, setAnimetafillStatus] = useState(null);
  const [isAnimetafillSaving, setIsAnimetafillSaving] = useState(false);
  const [isAnimetafillRunning, setIsAnimetafillRunning] = useState(false);
  const [animetafillForce, setAnimetafillForce] = useState(false);
  const [isAnimetafillLogExpanded, setIsAnimetafillLogExpanded] = useState(false);
  const [isAutoScrollAnimetafillLogs, setIsAutoScrollAnimetafillLogs] = useState(true);
  const animetafillLogsRef = useRef(null);
  const [animetafillPreviewTag, setAnimetafillPreviewTag] = useState("CANON");
  const [animetafillLibraries, setAnimetafillLibraries] = useState([]);
  const [isLoadingAnimLibraries, setIsLoadingAnimLibraries] = useState(false);
  const [animLibraryFilter, setAnimLibraryFilter] = useState("");
  const [isTestingSonarr, setIsTestingSonarr] = useState(false);
  const [sonarrTestResult, setSonarrTestResult] = useState(null);
  const [showSonarrKey, setShowSonarrKey] = useState(false);
  const [showSimklKey, setShowSimklKey] = useState(false);
  const [statusData, setStatusData] = useState(null);
  const [scanData, setScanData] = useState(null);
  const [cacheData, setCacheData] = useState(null);
  const [assetOverrideDefault, setAssetOverrideDefault] = useState("resolution");
  const [assetOverrideVariant, setAssetOverrideVariant] = useState("");
  const [assetOverridePath, setAssetOverridePath] = useState("");
  const [assetOverrideChoices, setAssetOverrideChoices] = useState([]);
  const [assetOverrideChoicesLoading, setAssetOverrideChoicesLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const category = ASSET_OVERRIDE_CATEGORIES[assetOverrideDefault] || "all";
    setAssetOverrideChoicesLoading(true);
    fetch(`/api/dynamic-overlays/assets?category=${encodeURIComponent(category)}`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("Could not load overlay assets")))
      .then(data => {
        if (!controller.signal.aborted) setAssetOverrideChoices(Array.isArray(data.assets) ? data.assets : []);
      })
      .catch(error => {
        if (error.name !== "AbortError" && !controller.signal.aborted) setAssetOverrideChoices([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAssetOverrideChoicesLoading(false);
      });
    return () => controller.abort();
  }, [assetOverrideDefault]);

  // Overlay Cache Browser State
  const [isOverlayCacheModalOpen, setIsOverlayCacheModalOpen] = useState(false);
  const [overlayCacheItems, setOverlayCacheItems] = useState([]);
  const [overlayCacheLoading, setOverlayCacheLoading] = useState(false);
  const [overlayCacheSearch, setOverlayCacheSearch] = useState("");
  const [overlayCacheServer, setOverlayCacheServer] = useState("all");
  const [overlayCacheAssetType, setOverlayCacheAssetType] = useState("all");
  const [overlayCachePage, setOverlayCachePage] = useState(1);
  const [overlayCacheLimit, setOverlayCacheLimit] = useState(25);
  const [overlayCacheTotal, setOverlayCacheTotal] = useState(0);
  const [overlayCacheTotalPages, setOverlayCacheTotalPages] = useState(1);
  const [deletingOverlayCacheId, setDeletingOverlayCacheId] = useState(null);
  const [isClearCacheModalOpen, setIsClearCacheModalOpen] = useState(false);
  const [isClearingOverlayCache, setIsClearingOverlayCache] = useState(false);

  // Ratings Cache Browser State
  const [isRatingsCacheModalOpen, setIsRatingsCacheModalOpen] = useState(false);
  const [ratingsCacheItems, setRatingsCacheItems] = useState([]);
  const [ratingsCacheLoading, setRatingsCacheLoading] = useState(false);
  const [ratingsCacheSearch, setRatingsCacheSearch] = useState("");
  const [ratingsCacheServer, setRatingsCacheServer] = useState("all");
  const [ratingsCacheMediaType, setRatingsCacheMediaType] = useState("all");
  const [ratingsCacheStatus, setRatingsCacheStatus] = useState("all");
  const [ratingsCacheShowStatus, setRatingsCacheShowStatus] = useState("all");
  const [ratingsCacheSource, setRatingsCacheSource] = useState("all");
  const [ratingsCacheScore, setRatingsCacheScore] = useState("all");
  const [ratingsCachePage, setRatingsCachePage] = useState(1);
  const [ratingsCacheLimit, setRatingsCacheLimit] = useState(25);
  const [ratingsCacheTotal, setRatingsCacheTotal] = useState(0);
  const [ratingsCacheTotalPages, setRatingsCacheTotalPages] = useState(1);
  const [ratingsCacheStatsSummary, setRatingsCacheStatsSummary] = useState({ total: 0, valid: 0, expired: 0, show_status_counts: {} });
  const [actionRatingCacheId, setActionRatingCacheId] = useState(null);
  const [ratingsRefreshJob, setRatingsRefreshJob] = useState(null);
  const [ratingsRefreshSubmitting, setRatingsRefreshSubmitting] = useState(false);
  const [isRatingsRefreshConfirmOpen, setIsRatingsRefreshConfirmOpen] = useState(false);
  const [ratingsRefreshError, setRatingsRefreshError] = useState("");
  const [seasonRatingMapping, setSeasonRatingMapping] = useState(null);
  const [episodeImdbEntry, setEpisodeImdbEntry] = useState(null);
  const ratingsCacheAvailableShowStatuses = Object.entries(ratingsCacheStatsSummary.show_status_counts || {})
    .filter(([, count]) => count > 0)
    .map(([id, count]) => ({
      id,
      count,
      label: ({ ended: "Ended", returning: "Returning", canceled: "Canceled", cancelled: "Canceled", airing: "Airing" })[id]
        || id.replace(/\b\w/g, character => character.toUpperCase()),
    }));

  // High-Speed Change Detection State
  const [isDetectingChanges, setIsDetectingChanges] = useState(false);
  const [changeDetectionReport, setChangeDetectionReport] = useState(null);
  const [isChangeModalOpen, setIsChangeModalOpen] = useState(false);
  const [isSyncingChanged, setIsSyncingChanged] = useState(false);
  const [changeSearchQuery, setChangeSearchQuery] = useState("");
  const [changeFilterType, setChangeFilterType] = useState("all");

  // Action states
  const [isScanning, setIsScanning] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [defaultsImportReport, setDefaultsImportReport] = useState(null);
  const [isImportingImages, setIsImportingImages] = useState(false);
  const [showImportImagesWarningModal, setShowImportImagesWarningModal] = useState(false);
  const [showImportImagesProgressModal, setShowImportImagesProgressModal] = useState(false);
  const [importImagesOverwrite, setImportImagesOverwrite] = useState(false);
  const [importImagesProgress, setImportImagesProgress] = useState({
    is_running: false,
    phase: "idle",
    download_bytes: 0,
    total_bytes: 0,
    download_percent: 0,
    extracted_count: 0,
    processed_count: 0,
    total_images: 0,
    imported_count: 0,
    updated_count: 0,
    unchanged_count: 0,
    outdated_count: 0,
    extract_percent: 0,
    overall_percent: 0,
    message: "",
    error: null,
  });
  const importProgressPollRef = useRef(null);
  const [isBatchFetching, setIsBatchFetching] = useState(false);
  const [fetchingAsset, setFetchingAsset] = useState(null);
  const [isUploading, setIsUploading] = useState(false);

  // Preview controls
  const [previewTemplate, setPreviewTemplate] = useState("movie_poster");
  const [showAssetGuides, setShowAssetGuides] = useState(true);
  const [showSiloLiveBadges, setShowSiloLiveBadges] = useState(true);
  const [siloLiveOverlays, setSiloLiveOverlays] = useState(null);
  const [applyAssetOverlay, setApplyAssetOverlay] = useState(true);
  const [previewRating, setPreviewRating] = useState("8.4");
  const [previewRatingMode, setPreviewRatingMode] = useState("providers");
  const [previewRatingDefaults, setPreviewRatingDefaults] = useState({ sources: [...DEFAULT_RATING_SOURCES], theme: "dark", orientation: "horizontal", contrast_box: true, spacing: 15, score_size_mode: "auto", score_width: 0, score_position: "right", score_alignment: "left" });
  const [previewResolution, setPreviewResolution] = useState("4K");
  const [previewStatus, setPreviewStatus] = useState("");
  const [previewStatusColor, setPreviewStatusColor] = useState("#FFA500");
  const [previewStatusColors, setPreviewStatusColors] = useState({ ...DEFAULT_STATUS_COLORS });
  const handlePreviewStatusColorChange = (nextColor) => {
    setPreviewStatusColor(nextColor);
    const stateKey = normalizeStatusStateKey(previewStatus);
    if (stateKey) {
      setPreviewStatusColors(prev => ({ ...prev, [stateKey]: nextColor }));
    }
    setPreviewTimestamp(Date.now());
  };
  const [previewRuntime, setPreviewRuntime] = useState("1h 58m");
  const [previewRuntimePrefix, setPreviewRuntimePrefix] = useState("");
  const [previewRuntimeFormat, setPreviewRuntimeFormat] = useState("<<runtimeH>>h <<runtimeM>>m");
  const [previewLanguageLabels, setPreviewLanguageLabels] = useState(false);
  const [previewSubtitleLabels, setPreviewSubtitleLabels] = useState(false);
  const [previewLanguageStyle, setPreviewLanguageStyle] = useState("round");
  const [previewSubtitleStyle, setPreviewSubtitleStyle] = useState("round");
  const [previewLanguages, setPreviewLanguages] = useState("de,en");
  const [previewLanguageLimit, setPreviewLanguageLimit] = useState(5);
  const effectivePreviewLanguageLimit = (() => {
    const parsed = parseInt(previewLanguageLimit, 10);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 5;
  })();
  const [previewSubtitles, setPreviewSubtitles] = useState("");
  const [previewAspect, setPreviewAspect] = useState("");
  const [previewStudio, setPreviewStudio] = useState("");
  const [previewStreaming, setPreviewStreaming] = useState("");
  const [previewRibbon, setPreviewRibbon] = useState("");
  const [previewRibbonStyle, setPreviewRibbonStyle] = useState("yellow");
  const [previewMediastinger, setPreviewMediastinger] = useState(false);
  const [previewNetwork, setPreviewNetwork] = useState("");
  const [previewAnimeTag, setPreviewAnimeTag] = useState("");
  const [previewAgeRating, setPreviewAgeRating] = useState("15+");
  const [previewAgeSource, setPreviewAgeSource] = useState("commonsense");
  const [previewAudioCodec, setPreviewAudioCodec] = useState("truehd_atmos");
  const [previewAudioCodecStyle, setPreviewAudioCodecStyle] = useState("compact");
  const [previewVideoFormat, setPreviewVideoFormat] = useState("REMUX");
  const [isQuickStarting, setIsQuickStarting] = useState(false);
  const [previewTimestamp, setPreviewTimestamp] = useState(Date.now());
  const [sampleImageRevision, setSampleImageRevision] = useState(0);
  const [previewRecipeRevision, setPreviewRecipeRevision] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [renderedPreviewUrl, setRenderedPreviewUrl] = useState("");
  const [previewSprites, setPreviewSprites] = useState(null);
  const [spriteLoading, setSpriteLoading] = useState(false);
  const [spriteError, setSpriteError] = useState("");

  // Badge Alignment Guidelines & Custom Test Images
  const [guideMode, setGuideMode] = useState("active"); // "active" | "all" | "off"
  const [selectedBadge, setSelectedBadge] = useState("rating");
  const [hoveredBadge, setHoveredBadge] = useState(null);
  const [snapToGuides, setSnapToGuides] = useState(true);
  const [customImages, setCustomImages] = useState({}); // { [template_type]: { dataUrl, filename, previewImageId, width, height } }
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const previewFileInputRef = useRef(null);
  const importFileInputRef = useRef(null);

  const handleImportFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === "string") {
        setImportYamlText(content);
        showSuccess(`Loaded ${file.name}`);
      }
    };
    reader.onerror = () => {
      showError("Failed to read file.");
    };
    reader.readAsText(file);
    e.target.value = "";
  };
  const [activeSnapGuides, setActiveSnapGuides] = useState([]); // [{ type: "x" | "y", pos: number, label: string }]
  const [availableFonts, setAvailableFonts] = useState([]);
  const [resolutionMode, setResolutionMode] = useState("banner");

  useEffect(() => {
    fetch("/api/fonts")
      .then(r => r.json())
      .then(d => {
        if (d && Array.isArray(d.files)) {
          setAvailableFonts(d.files);
        }
      })
      .catch(err => console.error("Error loading fonts:", err));
  }, []);

  // Drag-and-drop layout editor state (aligned with Kometa / Alien reference)
  const defaultPortraitOffsets = {
    rating: { x: 30, y: 25, align: "right", valign: "bottom", font_size: "", font: "" },
    runtime: { x: 140, y: 37, align: "center", valign: "bottom", font_size: 40, font: "" },
    status: { x: 0, y: 30, align: "center", valign: "bottom", font_size: "", font: "" },
    resolution: { x: 0, y: 0, align: "center", valign: "top", mode: "banner", back_color: "#00000099", back_radius: 15, back_width: 245, back_height: 95 },
    languages: { x: 30, y: 35, align: "left", valign: "bottom", font_size: "", font: "" },
    subtitle_languages: { x: 30, y: 135, align: "left", valign: "bottom" },
    aspect: { x: 0, y: 150, align: "center", valign: "bottom" },
    studio: { x: 30, y: 150, align: "right", valign: "top" },
    streaming: { x: 30, y: 250, align: "left", valign: "bottom" },
    ribbon: { x: 0, y: 0, align: "right", valign: "bottom" },
    mediastinger: { x: 15, y: 15, align: "right", valign: "top" },
    network: { x: 25, y: 25, align: "right", valign: "top" },
    anime: { x: 20, y: 20, align: "left", valign: "top", font_size: "", font: "" },
    age_rating: { x: 255, y: 37, align: "left", valign: "bottom", font_size: "", font: "" },
    audio_codec: { x: 30, y: 70, align: "right", valign: "bottom" },
    video_format: { x: 30, y: 30, align: "right", valign: "top" }
  };
  const defaultLandscapeOffsets = {
    rating: { x: 30, y: 25, align: "right", valign: "bottom" },
    runtime: { x: 140, y: 30, align: "center", valign: "bottom", font_size: 52 },
    status: { x: 0, y: 25, align: "center", valign: "bottom" },
    resolution: { x: 15, y: 15, align: "left", valign: "top", mode: "corner_badge", back_color: "#00000099", back_radius: 15, back_width: 260, back_height: 85 },
    languages: { x: 30, y: 30, align: "left", valign: "bottom" },
    subtitle_languages: { x: 30, y: 130, align: "left", valign: "bottom" },
    aspect: { x: 0, y: 100, align: "center", valign: "bottom" },
    studio: { x: 30, y: 100, align: "right", valign: "top" },
    streaming: { x: 30, y: 150, align: "left", valign: "bottom" },
    ribbon: { x: 0, y: 0, align: "right", valign: "bottom" },
    mediastinger: { x: 15, y: 15, align: "right", valign: "top" },
    network: { x: 25, y: 25, align: "right", valign: "top" },
    anime: { x: 20, y: 20, align: "left", valign: "top" },
    age_rating: { x: 110, y: 30, align: "left", valign: "bottom" },
    audio_codec: { x: 30, y: 70, align: "right", valign: "bottom" },
    video_format: { x: 30, y: 25, align: "right", valign: "top" }
  };

  const [customLangInput, setCustomLangInput] = useState("");

  const [previewMode, setPreviewMode] = useState("interactive"); // "interactive" or "rendered"
  const [offsets, setOffsets] = useState(defaultPortraitOffsets);
  const [draggingItem, setDraggingItem] = useState(null);
  const [selectedSaveLibrary, setSelectedSaveLibrary] = useState(() => {
    try {
      return localStorage.getItem("posterizarr_selected_visual_lib") || "";
    } catch {
      return "";
    }
  });
  const [isSavingLayout, setIsSavingLayout] = useState(false);
  const canvasRef = useRef(null);

  // Apply / Sync Execution State
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);
  const [selectedRunMode, setSelectedRunMode] = useState("normal"); // "normal", "plexsync", "syncjelly", "syncemby", "testing"
  const [isStartingRun, setIsStartingRun] = useState(false);
  const [systemRunStatus, setSystemRunStatus] = useState({ running: false, current_mode: null, pid: null });
  const [serverConfig, setServerConfig] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const loadSiloOverlays = async () => {
      try {
        const res = await fetch("/api/dynamic-overlays/silo-overlays");
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setSiloLiveOverlays(data);
      } catch {
        // Silo optional / offline
      }
    };
    loadSiloOverlays();
    return () => { cancelled = true; };
  }, [featureSettings?.additional_servers, serverConfig?.SiloPart?.UseSilo]);
  const [isUpdatingConfig, setIsUpdatingConfig] = useState(false);

  // Dedicated Dynamic Overlay Sync state
  const [syncScope, setSyncScope] = useState("incremental"); // "incremental" or "all"
  const [syncServer, setSyncServer] = useState(""); // dynamically set based on enabledServers
  const [syncLibrary, setSyncLibrary] = useState(""); // dynamically set based on configuredLibraries
  const [isItemSyncPickerOpen, setIsItemSyncPickerOpen] = useState(false);
  const [syncTargetMode, setSyncTargetMode] = useState("item");
  const [syncAssetType, setSyncAssetType] = useState("season");
  const [syncItemQuery, setSyncItemQuery] = useState("");
  const [syncItemResults, setSyncItemResults] = useState([]);
  const [syncItemSearchLoading, setSyncItemSearchLoading] = useState(false);
  const [syncItemSearchErrors, setSyncItemSearchErrors] = useState([]);
  const [selectedSyncItem, setSelectedSyncItem] = useState(null);
  const [forceSelectedItemSync, setForceSelectedItemSync] = useState(false);
  const [isForceAssetReapplyConfirmOpen, setIsForceAssetReapplyConfirmOpen] = useState(false);
  const [isOverlaySyncRunning, setIsOverlaySyncRunning] = useState(false);
  const [overlaySyncStatus, setOverlaySyncStatus] = useState(null);
  const [autoOverlaySync, setAutoOverlaySync] = useState(false);
  const [isSavingAutoSync, setIsSavingAutoSync] = useState(false);
  const [overlaySyncLogs, setOverlaySyncLogs] = useState([]);
  const [isFullSyncLog, setIsFullSyncLog] = useState(false);
  const [isLoadingFullSyncLog, setIsLoadingFullSyncLog] = useState(false);
  const fullSyncLogModeRef = useRef(false);
  const fullSyncLogLoadingRef = useRef(false);
  const [isSyncLogExpanded, setIsSyncLogExpanded] = useState(false);
  const [isAutoScrollLogs, setIsAutoScrollLogs] = useState(true);
  const syncLogsRef = useRef(null);
  const [cleanAssetsCount, setCleanAssetsCount] = useState(null);
  const [dryRunPreviews, setDryRunPreviews] = useState([]);
  const [selectedDryRunPreview, setSelectedDryRunPreview] = useState(null);
  const [isClearingDryRunPreviews, setIsClearingDryRunPreviews] = useState(false);

  // Dynamically compute enabled media servers from Posterizarr server configuration
  const primaryServers = useMemo(() => {
    if (!serverConfig) return [];
    const list = [];

    // Plex
    const plexUse = serverConfig.UsePlex ?? serverConfig.PlexPart?.UsePlex;
    const plexUrl = serverConfig.PlexUrl || serverConfig.PlexPart?.PlexUrl;
    const isPlexEnabled = (plexUse === true || String(plexUse).toLowerCase() === "true" || plexUse === 1) && Boolean(plexUrl);
    if (isPlexEnabled) {
      list.push({ id: "plex", name: "Plex Media Server" });
    }

    // Jellyfin
    const jfUse = serverConfig.UseJellyfin ?? serverConfig.JellyfinPart?.UseJellyfin;
    const jfUrl = serverConfig.JellyfinUrl || serverConfig.JellyfinPart?.JellyfinUrl;
    const isJfEnabled = (jfUse === true || String(jfUse).toLowerCase() === "true" || jfUse === 1) && Boolean(jfUrl);
    if (isJfEnabled) {
      list.push({ id: "jellyfin", name: "Jellyfin" });
    }

    // Emby
    const embyUse = serverConfig.UseEmby ?? serverConfig.EmbyPart?.UseEmby;
    const embyUrl = serverConfig.EmbyUrl || serverConfig.EmbyPart?.EmbyUrl;
    const isEmbyEnabled = (embyUse === true || String(embyUse).toLowerCase() === "true" || embyUse === 1) && Boolean(embyUrl);
    if (isEmbyEnabled) {
      list.push({ id: "emby", name: "Emby" });
    }

    const siloUse = serverConfig.UseSilo ?? serverConfig.SiloPart?.UseSilo;
    const siloUrl = serverConfig.SiloUrl || serverConfig.SiloPart?.SiloUrl;
    if ((siloUse === true || String(siloUse).toLowerCase() === "true") && siloUrl) {
      list.push({ id: "silo", name: t("silo.name") });
    }

    return list;
  }, [serverConfig, t]);

  const enabledServers = useMemo(() => {
    if (!serverConfig) return [];
    const list = [...primaryServers];
    const existingIds = new Set(list.map((s) => s.id));
    const extras = Array.isArray(featureSettings?.additional_servers)
      ? featureSettings.additional_servers.map((s) => String(s).trim().toLowerCase())
      : [];

    const candidates = [
      { id: "plex", name: "Plex Media Server", url: serverConfig.PlexUrl || serverConfig.PlexPart?.PlexUrl },
      { id: "jellyfin", name: "Jellyfin", url: serverConfig.JellyfinUrl || serverConfig.JellyfinPart?.JellyfinUrl },
      { id: "emby", name: "Emby", url: serverConfig.EmbyUrl || serverConfig.EmbyPart?.EmbyUrl },
      { id: "silo", name: t("silo.name"), url: serverConfig.SiloUrl || serverConfig.SiloPart?.SiloUrl },
    ];
    for (const c of candidates) {
      if (!existingIds.has(c.id) && extras.includes(c.id) && c.url) {
        list.push({ id: c.id, name: c.name });
        existingIds.add(c.id);
      }
    }
    return list;
  }, [serverConfig, primaryServers, featureSettings?.additional_servers, t]);

  const getLibraryMediaType = (libName) => {
    const explicit = visualConfig?.libraries?.[libName]?.media_type || scanData?.libraries?.[libName]?.media_type;
    if (explicit === "show" || explicit === "movie") return explicit;
    return /tv|show|serie/i.test(libName || "") ? "show" : "movie";
  };

  // Dynamically compute user-configured libraries from visual studio and scanned rules
  const configuredLibraries = useMemo(() => {
    const libSet = new Set();
    if (visualConfig?.libraries && typeof visualConfig.libraries === "object") {
      Object.keys(visualConfig.libraries).forEach((k) => {
        if (k && k.trim()) libSet.add(k.trim());
      });
    }
    if (scanData?.libraries && typeof scanData.libraries === "object") {
      Object.keys(scanData.libraries).forEach((k) => {
        if (k && k.trim()) libSet.add(k.trim());
      });
    }
    return Array.from(libSet).sort();
  }, [visualConfig, scanData]);
  const seasonRatingLibraryOptions = Array.from(new Set([
    ...configuredLibraries,
    ...(Array.isArray(featureSettings?.season_rating_libraries) ? featureSettings.season_rating_libraries : []),
  ])).sort();

  // Sync server auto-selection: default to single enabled server or 'all' if multiple
  useEffect(() => {
    if (enabledServers.length === 0) {
      setSyncServer("");
    } else if (enabledServers.length === 1) {
      setSyncServer(enabledServers[0].id);
    } else {
      if (syncServer !== "all" && !enabledServers.some((s) => s.id === syncServer)) {
        setSyncServer("all");
      }
    }
  }, [enabledServers]);

  // Sync library auto-selection: default to single configured library or 'all' if multiple
  useEffect(() => {
    if (configuredLibraries.length === 0) {
      setSyncLibrary("");
    } else if (configuredLibraries.length === 1) {
      setSyncLibrary(configuredLibraries[0]);
    } else {
      if (syncLibrary !== "all" && !configuredLibraries.includes(syncLibrary)) {
        setSyncLibrary("all");
      }
    }
  }, [configuredLibraries]);

  useEffect(() => {
    if (isAutoScrollLogs && syncLogsRef.current) {
      syncLogsRef.current.scrollTop = syncLogsRef.current.scrollHeight;
    }
  }, [overlaySyncLogs, isAutoScrollLogs]);

  useEffect(() => {
    if (isAutoScrollAnimetafillLogs && animetafillLogsRef.current) {
      animetafillLogsRef.current.scrollTop = animetafillLogsRef.current.scrollHeight;
    }
  }, [animetafillStatus?.recent_logs, isAutoScrollAnimetafillLogs]);

  const fetchFullOverlaySyncLog = async () => {
    if (fullSyncLogLoadingRef.current) return;
    fullSyncLogLoadingRef.current = true;
    setIsLoadingFullSyncLog(true);
    try {
      const response = await fetch("/api/logs/DynamicOverlaysSync.log?tail=0");
      if (!response.ok) throw new Error("Could not load the full sync log");
      const data = await response.json();
      if (!Array.isArray(data.content)) throw new Error("Invalid sync log response");
      if (fullSyncLogModeRef.current) {
        setOverlaySyncLogs(data.content.map((line) => String(line).replace(/\r?\n$/, "")));
        setIsFullSyncLog(true);
      }
    } finally {
      fullSyncLogLoadingRef.current = false;
      setIsLoadingFullSyncLog(false);
    }
  };

  const fetchCleanAssetsCount = async () => {
    try {
      const res = await fetch("/api/assets/stats");
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.stats) {
          const total =
            (data.stats.posters || 0) +
            (data.stats.backgrounds || 0) +
            (data.stats.seasons || 0) +
            (data.stats.titlecards || 0);
          setCleanAssetsCount(total);
        }
      }
    } catch (_) {}
  };

  const fetchOverlaySyncStatus = async () => {
    try {
      const res = await fetch("/api/dynamic-overlays/sync/status");
      if (res.ok) {
        const data = await res.json();
        setIsOverlaySyncRunning(Boolean(data.is_running));
        if (data.last_result) setOverlaySyncStatus(data.last_result);
        if (Array.isArray(data.dry_run_previews)) setDryRunPreviews(data.dry_run_previews);
        if (fullSyncLogModeRef.current) {
          await fetchFullOverlaySyncLog();
        } else if (Array.isArray(data.recent_logs)) {
          setOverlaySyncLogs(data.recent_logs);
        }
      }
    } catch (_) {}
  };

  const handleClearDryRunPreviews = async () => {
    if (isClearingDryRunPreviews) return;
    try {
      setIsClearingDryRunPreviews(true);
      const res = await fetch("/api/dynamic-overlays/dry-run-previews", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setDryRunPreviews([]);
        setSelectedDryRunPreview(null);
        showSuccess("Cleared Dry-Run previews.");
      } else {
        showError(data.error || "Could not clear Dry-Run previews.");
      }
    } catch (err) {
      showError("Error clearing Dry-Run previews: " + err.message);
    } finally {
      setIsClearingDryRunPreviews(false);
    }
  };

  useEffect(() => {
    if (!selectedDryRunPreview) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        setSelectedDryRunPreview(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedDryRunPreview]);

  const handleToggleFullSyncLog = async () => {
    if (fullSyncLogLoadingRef.current) return;
    if (fullSyncLogModeRef.current) {
      fullSyncLogModeRef.current = false;
      setIsFullSyncLog(false);
      setOverlaySyncLogs((logs) => logs.slice(-60));
      await fetchOverlaySyncStatus();
      return;
    }
    fullSyncLogModeRef.current = true;
    try {
      await fetchFullOverlaySyncLog();
    } catch (error) {
      fullSyncLogModeRef.current = false;
      setIsFullSyncLog(false);
      showError(error.message || "Could not load the full sync log");
    }
  };

  const handleDownloadSyncLog = () => {
    if (!overlaySyncLogs || overlaySyncLogs.length === 0) return;
    const text = overlaySyncLogs.join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `posterizarr_sync_${new Date().toISOString().slice(0, 10)}.log`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadAnimetafillLog = async () => {
    try {
      const res = await fetch("/api/logs/AniMetaFill.log?tail=0");
      if (res.ok) {
        const data = await res.json();
        if (data?.content && data.content.length > 0) {
          const text = Array.isArray(data.content) ? data.content.join("") : String(data.content);
          const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `animetafill_sync_${new Date().toISOString().slice(0, 10)}.log`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          return;
        }
      }
    } catch (_) {}

    if (!animetafillStatus?.recent_logs || animetafillStatus.recent_logs.length === 0) return;
    const text = animetafillStatus.recent_logs.join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `animetafill_sync_${new Date().toISOString().slice(0, 10)}.log`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const fetchWebUISettings = async () => {
    try {
      const res = await fetch("/api/webui-settings");
      if (res.ok) {
        const data = await res.json();
        if (data.settings) {
          const autoVal = data.settings.auto_overlay_sync !== undefined
            ? data.settings.auto_overlay_sync
            : data.settings.auto_kometa_overlay_sync;
          if (autoVal !== undefined) {
            setAutoOverlaySync(Boolean(autoVal));
          }
        }
      }
    } catch (_) {}
  };

  const handleToggleAutoSync = async () => {
    const nextVal = !autoOverlaySync;
    try {
      setIsSavingAutoSync(true);
      const res = await fetch("/api/webui-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { auto_overlay_sync: nextVal, auto_kometa_overlay_sync: nextVal } })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success !== false) {
        setAutoOverlaySync(nextVal);
        showSuccess(nextVal
          ? "Enabled automated overlay sync on new media creation!"
          : "Disabled automated overlay sync."
        );
      } else {
        showError("Failed to update auto-sync setting.");
      }
    } catch (err) {
      showError("Error updating setting: " + err.message);
    } finally {
      setIsSavingAutoSync(false);
    }
  };

  const handleTriggerOverlaySync = async (targetScope = syncScope, targetServer = syncServer, targetLib = syncLibrary, targetItems = null, targetAssetType = null, forceReapply = false) => {
    if (configuredLibraries.length === 0) {
      showError("No libraries configured in Dynamic Overlays yet. Please configure a library before syncing.");
      return false;
    }
    if (enabledServers.length === 0) {
      showError("No media server is configured or enabled in Posterizarr settings.");
      return false;
    }
    const finalServer = targetServer || (enabledServers.length === 1 ? enabledServers[0].id : "all");
    const finalLib = targetLib || (configuredLibraries.length === 1 ? configuredLibraries[0] : "all");
    try {
      setIsOverlaySyncRunning(true);
      const res = await fetch("/api/dynamic-overlays/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_server: finalServer,
          scope: targetScope,
          library: finalLib,
          ...(targetItems ? { target_items: targetItems } : {}),
          ...(targetAssetType ? { asset_type: targetAssetType } : {}),
          ...(forceReapply ? { force_reapply: true } : {}),
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(targetItems ? (targetItems[0].force_reapply
          ? `Started Force Reapply for "${targetItems[0].title}".`
          : `Started overlay scan for "${targetItems[0].title}".`) : forceReapply && targetAssetType
          ? `Started Force Reapply for ${targetAssetType} in ${finalLib === "all" ? "all libraries" : finalLib}.`
          : `Started Dynamic Overlay Sync (${targetScope.toUpperCase()}) for ${finalServer.toUpperCase()}!`);
        setIsApplyModalOpen(false);
        fetchOverlaySyncStatus();
        return true;
      } else {
        showError(data.error || "Failed to start overlay sync.");
        setIsOverlaySyncRunning(false);
      }
    } catch (err) {
      showError("Error triggering overlay sync: " + err.message);
      setIsOverlaySyncRunning(false);
    }
    return false;
  };

  useEffect(() => {
    setSelectedSyncItem(null);
    setSyncItemResults([]);
    setSyncItemSearchErrors([]);
    const query = syncItemQuery.trim();
    if (!isItemSyncPickerOpen || syncTargetMode !== "item" || query.length < 2) {
      setSyncItemSearchLoading(false);
      return;
    }
    const controller = new AbortController();
    setSyncItemSearchLoading(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ query, target_server: syncServer || "all", library: syncLibrary || "all" });
        const response = await fetch(`/api/dynamic-overlays/sync/items?${params}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || data.detail || "Could not search media items");
        if (!controller.signal.aborted) {
          setSyncItemResults(data.items || []);
          setSyncItemSearchErrors(data.errors || []);
        }
      } catch (error) {
        if (!controller.signal.aborted) setSyncItemSearchErrors([error.message]);
      } finally {
        if (!controller.signal.aborted) setSyncItemSearchLoading(false);
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [isItemSyncPickerOpen, syncTargetMode, syncItemQuery, syncServer, syncLibrary]);

  const handleSyncSelectedItem = async () => {
    if (syncItemSearchLoading || isOverlaySyncRunning || (syncTargetMode === "item" && !selectedSyncItem)) return;
    const targetAssetType = syncAssetType === "all" ? null : syncAssetType;
    if (syncTargetMode === "all") {
      setIsForceAssetReapplyConfirmOpen(true);
      return;
    }
    const started = await handleTriggerOverlaySync(
      forceSelectedItemSync ? "full" : "incremental", selectedSyncItem.server_type, selectedSyncItem.library_name,
      [{ ...selectedSyncItem, force_reapply: forceSelectedItemSync }], targetAssetType,
    );
    if (started) setIsItemSyncPickerOpen(false);
  };

  const handleConfirmForceAssetReapply = async () => {
    const targetAssetType = syncAssetType === "all" ? null : syncAssetType;
    const started = await handleTriggerOverlaySync("incremental", syncServer, syncLibrary, null, targetAssetType, true);
    if (started) setIsItemSyncPickerOpen(false);
  };

  const handleStopOverlaySync = async () => {
    try {
      const res = await fetch("/api/dynamic-overlays/sync/stop", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess("Dynamic overlay sync cancellation requested.");
        setIsOverlaySyncRunning(false);
        fetchOverlaySyncStatus();
      } else {
        showError(data.error || "Failed to stop overlay sync.");
      }
    } catch (err) {
      showError("Error stopping overlay sync: " + err.message);
    }
  };

  const handleResetOverlaySyncLock = async () => {
    try {
      const res = await fetch("/api/dynamic-overlays/sync/reset", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess("Overlay sync lock reset successfully.");
        setIsOverlaySyncRunning(false);
        fetchOverlaySyncStatus();
      } else {
        showError(data.error || "Failed to reset sync lock.");
      }
    } catch (err) {
      showError("Error resetting sync lock: " + err.message);
    }
  };

  const handleDetectChanges = async (targetServer = syncServer, targetLib = syncLibrary) => {
    if (configuredLibraries.length === 0) {
      showError("No libraries configured in Dynamic Overlays yet. Please configure a library before scanning.");
      return;
    }
    if (enabledServers.length === 0) {
      showError("No media server is configured or enabled in Posterizarr settings.");
      return;
    }
    const finalServer = targetServer || (enabledServers.length === 1 ? enabledServers[0].id : "all");
    const finalLib = targetLib || (configuredLibraries.length === 1 ? configuredLibraries[0] : "all");
    try {
      setIsDetectingChanges(true);
      const params = new URLSearchParams({
        target_server: finalServer,
        library: finalLib
      });
      const res = await fetch(`/api/dynamic-overlays/detect-changes?${params.toString()}`);
      const data = await res.json();
      if (res.ok && data.success) {
        setChangeDetectionReport(data);
        setIsChangeModalOpen(true);
        if (data.changed_count > 0) {
          showSuccess(`Scan complete: Found ${data.changed_count} media update(s) requiring overlay refresh!`);
        } else {
          showSuccess(`All ${data.total_scanned} media items are completely up to date.`);
        }
      } else {
        showError(data.error || "Failed to scan for media changes.");
      }
    } catch (err) {
      showError("Error detecting media changes: " + err.message);
    } finally {
      setIsDetectingChanges(false);
    }
  };

  const handleSyncChangedOnly = async (targetServer = syncServer, targetLib = syncLibrary) => {
    if (configuredLibraries.length === 0) {
      showError("No libraries configured in Dynamic Overlays yet. Please configure a library before syncing.");
      return;
    }
    if (enabledServers.length === 0) {
      showError("No media server is configured or enabled in Posterizarr settings.");
      return;
    }
    const finalServer = targetServer || (enabledServers.length === 1 ? enabledServers[0].id : "all");
    const finalLib = targetLib || (configuredLibraries.length === 1 ? configuredLibraries[0] : "all");
    try {
      setIsSyncingChanged(true);
      const res = await fetch("/api/dynamic-overlays/sync-changed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_server: finalServer,
          library: finalLib
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(`Sync started for modified media items (${finalServer.toUpperCase()})!`);
        setIsChangeModalOpen(false);
        setIsOverlaySyncRunning(true);
        fetchOverlaySyncStatus();
      } else {
        showError(data.error || "Failed to start sync for changed items.");
      }
    } catch (err) {
      showError("Error triggering changed sync: " + err.message);
    } finally {
      setIsSyncingChanged(false);
    }
  };

  // AniMetaFill Classification Browser State & Handlers
  const [animShows, setAnimShows] = useState([]);
  const [animTotalShows, setAnimTotalShows] = useState(0);
  const [animShowsPage, setAnimShowsPage] = useState(1);
  const [animShowsQuery, setAnimShowsQuery] = useState("");
  const [animShowsCategory, setAnimShowsCategory] = useState("all");
  const [isLoadingAnimShows, setIsLoadingAnimShows] = useState(false);
  const [expandedAnimShow, setExpandedAnimShow] = useState(null);
  const [animEpisodes, setAnimEpisodes] = useState([]);
  const [isLoadingAnimEpisodes, setIsLoadingAnimEpisodes] = useState(false);
  const [isAddAnimeModalOpen, setIsAddAnimeModalOpen] = useState(false);
  const [addAnimeForm, setAddAnimeForm] = useState({
    title: "",
    episodeRange: "",
    category: "canon",
    episodeTitle: ""
  });
  const [isSubmittingAnimeItem, setIsSubmittingAnimeItem] = useState(false);

  const fetchAnimShows = async (page = animShowsPage, query = animShowsQuery, category = animShowsCategory) => {
    try {
      setIsLoadingAnimShows(true);
      const params = new URLSearchParams({
        page: String(page),
        page_size: "15"
      });
      if (query?.trim()) params.append("query", query.trim());
      if (category && category !== "all") params.append("category", category);
      const res = await fetch(`/api/animetafill/shows?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setAnimShows(data.shows || []);
        setAnimTotalShows(data.total_shows || 0);
        setAnimShowsPage(data.page || 1);
      }
    } catch (err) {
      console.error("Error fetching anime classification shows:", err);
    } finally {
      setIsLoadingAnimShows(false);
    }
  };

  const handleToggleExpandShow = async (showTitle) => {
    if (expandedAnimShow === showTitle) {
      setExpandedAnimShow(null);
      setAnimEpisodes([]);
      return;
    }
    setExpandedAnimShow(showTitle);
    try {
      setIsLoadingAnimEpisodes(true);
      const res = await fetch(`/api/animetafill/shows/${encodeURIComponent(showTitle)}/episodes`);
      if (res.ok) {
        const data = await res.json();
        setAnimEpisodes(data.episodes || []);
      }
    } catch (err) {
      console.error("Error fetching anime episodes:", err);
    } finally {
      setIsLoadingAnimEpisodes(false);
    }
  };

  const handleUpdateEpisodeCategory = async (showTitle, epNumber, newCategory) => {
    try {
      const res = await fetch("/api/animetafill/episodes/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          anime_title: showTitle,
          episode_number: epNumber,
          category: newCategory
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(`Updated Ep ${epNumber} to ${newCategory.toUpperCase()}`);
        setAnimEpisodes(prev => prev.map(e => e.number === epNumber ? { ...e, category: newCategory } : e));
        fetchAnimShows(animShowsPage);
      } else {
        showError(data.error || "Failed to update episode category");
      }
    } catch (err) {
      showError("Error updating episode: " + err.message);
    }
  };

  const handleUpsertAnimeItem = async (e) => {
    e?.preventDefault?.();
    if (!addAnimeForm.title?.trim() || !addAnimeForm.episodeRange?.trim()) {
      showError("Please enter both show title and episode range (e.g. 1-24).");
      return;
    }
    try {
      setIsSubmittingAnimeItem(true);
      const res = await fetch("/api/animetafill/items/upsert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          anime_title: addAnimeForm.title.trim(),
          episode_range: addAnimeForm.episodeRange.trim(),
          category: addAnimeForm.category,
          episode_title: addAnimeForm.episodeTitle?.trim() || undefined
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(data.message || "Anime classification saved!");
        setIsAddAnimeModalOpen(false);
        setAddAnimeForm({ title: "", episodeRange: "", category: "canon", episodeTitle: "" });
        fetchAnimShows(1);
      } else {
        showError(data.error || "Failed to save classification");
      }
    } catch (err) {
      showError("Error saving classification: " + err.message);
    } finally {
      setIsSubmittingAnimeItem(false);
    }
  };

  const handleDeleteAnimeShow = async (showTitle) => {
    if (!window.confirm(`Are you sure you want to delete '${showTitle}' from AniMetaFill and remove its overlay block?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/animetafill/shows/${encodeURIComponent(showTitle)}`, {
        method: "DELETE"
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(`Deleted '${showTitle}' successfully.`);
        if (expandedAnimShow === showTitle) {
          setExpandedAnimShow(null);
          setAnimEpisodes([]);
        }
        fetchAnimShows(animShowsPage);
      } else {
        showError(data.error || "Failed to delete show");
      }
    } catch (err) {
      showError("Error deleting show: " + err.message);
    }
  };

  const fetchServerConfig = async () => {
    try {
      const res = await fetch("/api/config");
      if (res.ok) {
        const data = await res.json();
        setServerConfig(data.config || {});
        setPreviewRecipeRevision(previous => previous + 1);
      }
    } catch (_) {}
  };

  const handleTogglePlexUpload = async (enable = true) => {
    try {
      setIsUpdatingConfig(true);
      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: {
            PlexUpload: enable
          }
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(enable ? "Plex Upload enabled successfully!" : "Plex Upload disabled.");
        fetchServerConfig();
      } else {
        showError(data.detail || "Failed to update configuration.");
      }
    } catch (err) {
      showError("Error updating configuration: " + err.message);
    } finally {
      setIsUpdatingConfig(false);
    }
  };

  const isPlexUploadEnabled = Boolean(
    serverConfig?.PlexUpload === true || String(serverConfig?.PlexUpload).toLowerCase() === "true"
  );
  const isPlexUploadExistingEnabled = Boolean(
    serverConfig?.PlexUploadExistingAssets === true || String(serverConfig?.PlexUploadExistingAssets).toLowerCase() === "true"
  );

  const fetchRunStatus = async () => {
    try {
      const res = await fetch("/api/status");
      if (res.ok) {
        const data = await res.json();
        setSystemRunStatus({
          running: Boolean(data.running),
          current_mode: data.current_mode || null,
          pid: data.pid || null
        });
      }
    } catch (_) {}
  };

  const handleStartApplyRun = async (modeToRun = selectedRunMode) => {
    if (systemRunStatus.running) {
      showError(`Posterizarr is already running in ${systemRunStatus.current_mode || "another"} mode.`);
      return;
    }
    try {
      setIsStartingRun(true);
      if (modeToRun === "plexsync") {
        const res = await fetch("/api/plex/sync/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (res.ok && data.success) {
          showSuccess("Started Plex Sync in background! Pushing local assets to Plex.");
          setIsApplyModalOpen(false);
          navigate("/logs", { state: { logFile: "PlexSync.log" } });
        } else {
          showError(data.error || data.detail || "Failed to start Plex sync.");
        }
        return;
      }

      const res = await fetch(`/api/run/${modeToRun}`, { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(`Started Posterizarr in ${modeToRun} mode (PID: ${data.pid})!`);
        fetchRunStatus();
      } else {
        showError(data.detail || data.message || "Failed to start run.");
      }
    } catch (err) {
      console.error(err);
      showError("Error starting run: " + (err.message || String(err)));
    } finally {
      setIsStartingRun(false);
    }
  };

  const BADGE_DIMS = {
    portrait: {
      resolution: { w: 1000, h: 65 },
      rating: { w: 211, h: 65 },
      status: { w: 920, h: 130 },
      runtime: { w: 205, h: 80 },
      languages: { w: 60, h: 65 },
      network: { w: 200, h: 70 },
      anime: { w: 240, h: 80 },
      age_rating: { w: 120, h: 48 },
      audio_codec: { w: 140, h: 42 },
      video_format: { w: 120, h: 36 },
      ribbon: { w: 300, h: 300 },
      mediastinger: { w: 105, h: 105 }
    },
    landscape: {
      resolution: { w: 240, h: 80 },
      rating: { w: 140, h: 65 },
      status: { w: 1400, h: 110 },
      runtime: { w: 180, h: 65 },
      languages: { w: 80, h: 65 },
      network: { w: 260, h: 85 },
      anime: { w: 280, h: 90 },
      age_rating: { w: 140, h: 55 },
      audio_codec: { w: 160, h: 48 },
      video_format: { w: 140, h: 40 },
      ribbon: { w: 220, h: 220 },
      mediastinger: { w: 105, h: 105 }
    }
  };

  const isLandscapeFormat = (fmt) => fmt === "episode_card" || fmt === "backdrop" || fmt === "background" || fmt === "titlecard";

  const getItemStyle = (itemKey, offset) => {
    const isLandscape = isLandscapeFormat(previewTemplate);
    const canvasW = isLandscape ? 1920 : 1000;
    const canvasH = isLandscape ? 1080 : 1500;
    const align = offset?.align || "left";
    const valign = offset?.valign || "top";
    const ho = Number(offset?.x) || 0;
    const vo = Number(offset?.y) || 0;

    const style = { position: "absolute" };
    let tx = "";
    let ty = "";

    if (align === "left") {
      style.left = `${(ho / canvasW) * 100}%`;
    } else if (align === "right") {
      style.right = `${(ho / canvasW) * 100}%`;
    } else {
      style.left = `calc(50% + ${(ho / canvasW) * 100}%)`;
      tx = "-50%";
    }

    if (valign === "top") {
      style.top = `${(vo / canvasH) * 100}%`;
    } else if (valign === "bottom") {
      style.bottom = `${(vo / canvasH) * 100}%`;
    } else {
      style.top = `calc(50% + ${(vo / canvasH) * 100}%)`;
      ty = "-50%";
    }

    if (tx && ty) {
      style.transform = `translate(${tx}, ${ty})`;
    } else if (tx) {
      style.transform = `translateX(${tx})`;
    } else if (ty) {
      style.transform = `translateY(${ty})`;
    }

    return style;
  };

  const getCanvasCoords = (itemKey, offset) => {
    const isLandscape = isLandscapeFormat(previewTemplate);
    const canvasW = isLandscape ? 1920 : 1000;
    const canvasH = isLandscape ? 1080 : 1500;

    if (!offset) {
      return { x: Math.round(canvasW / 2), y: Math.round(canvasH / 2) };
    }

    const dims = (isLandscape ? BADGE_DIMS.landscape : BADGE_DIMS.portrait)[itemKey] || { w: 200, h: 70 };
    const hw = Math.round(dims.w / 2);
    const hh = Math.round(dims.h / 2);

    const ho = Number(offset.x) || 0;
    const vo = Number(offset.y) || 0;
    let cx = Math.round(canvasW / 2);
    let cy = Math.round(canvasH / 2);

    if (offset.align === "left") {
      cx = ho + hw;
    } else if (offset.align === "right") {
      cx = canvasW - ho - hw;
    } else {
      cx = Math.round(canvasW / 2) + ho;
    }

    if (offset.valign === "top") {
      cy = vo + hh;
    } else if (offset.valign === "bottom") {
      cy = canvasH - vo - hh;
    } else {
      cy = Math.round(canvasH / 2) + vo;
    }

    return {
      x: Math.max(hw, Math.min(canvasW - hw, cx)),
      y: Math.max(hh, Math.min(canvasH - hh, cy))
    };
  };

  const BADGE_NAMES = {
    rating: "Audience Rating",
    runtime: "Runtime",
    age_rating: "Age Rating",
    resolution: "Resolution",
    languages: "Audio Languages",
    subtitle_languages: "Subtitle Languages",
    aspect: "Aspect Ratio",
    studio: "Studio Logo",
    streaming: "Streaming Services",
    ribbon: "Award / Chart Ribbon",
    mediastinger: "Media Stinger",
    network: "Network Logo",
    anime: "Anime Tag",
    status: "Show Status",
    audio_codec: "Audio Codec",
    video_format: "Video Format"
  };

  const getActiveBadges = () => {
    if (previewSprites?.template_type === previewTemplate) {
      return previewSprites.sprites.map((sprite) => sprite.key);
    }
    return [];
  };

  const getRequestedBadges = () => {
    const list = [];
    if (previewRating && previewRating !== "Off") list.push("rating");
    if (previewRuntime && previewRuntime !== "Off") list.push("runtime");
    if (previewAgeRating && previewAgeRating !== "Off") list.push("age_rating");
    if (previewResolution && previewResolution !== "None") list.push("resolution");
    if (previewLanguages && previewLanguages !== "Off") list.push("languages");
    if (previewSubtitles) list.push("subtitle_languages");
    if (previewAspect) list.push("aspect");
    if (previewStudio) list.push("studio");
    if (previewStreaming) list.push("streaming");
    if (previewRibbon) list.push("ribbon");
    if (previewMediastinger && !["show_poster", "season_poster", "episode_card", "titlecard"].includes(previewTemplate)) list.push("mediastinger");
    if (previewNetwork && previewNetwork !== "Off") list.push("network");
    if (previewAnimeTag && previewAnimeTag !== "Off" && isLandscapeFormat(previewTemplate)) list.push("anime");
    if (previewStatus) list.push("status");
    if (previewAudioCodec && previewAudioCodec !== "Off") list.push("audio_codec");
    if (previewVideoFormat && previewVideoFormat !== "Off") list.push("video_format");
    return list;
  };

  const getBadgeBounds = (key, customCenter = null) => {
    const isLandscape = isLandscapeFormat(previewTemplate);
    const canvasW = isLandscape ? 1920 : 1000;
    const canvasH = isLandscape ? 1080 : 1500;
    const sprite = previewSprites?.template_type === previewTemplate
      ? previewSprites.sprites.find((item) => item.key === key) : null;
    if (sprite) {
      const bounds = getPreviewSpriteBounds(sprite, offsets[key], canvasW, canvasH);
      if (!customCenter) return bounds;
      return getPreviewSpriteBounds(sprite, {
        align: "left", valign: "top",
        x: customCenter.x - bounds.w / 2, y: customCenter.y - bounds.h / 2,
      }, canvasW, canvasH);
    }
    const dims = (isLandscape ? BADGE_DIMS.landscape : BADGE_DIMS.portrait)[key] || { w: 200, h: 70 };
    const hw = dims.w / 2;
    const hh = dims.h / 2;

    let cx, cy;
    if (customCenter) {
      cx = customCenter.x;
      cy = customCenter.y;
    } else {
      const center = getCanvasCoords(key, offsets[key]);
      cx = center.x;
      cy = center.y;
    }

    const left = cx - hw;
    const right = cx + hw;
    const top = cy - hh;
    const bottom = cy + hh;

    return {
      key,
      canvasW,
      canvasH,
      cx,
      cy,
      left,
      right,
      top,
      bottom,
      w: dims.w,
      h: dims.h,
      leftPct: (left / canvasW) * 100,
      rightPct: (right / canvasW) * 100,
      topPct: (top / canvasH) * 100,
      bottomPct: (bottom / canvasH) * 100,
      centerXPct: (cx / canvasW) * 100,
      centerYPct: (cy / canvasH) * 100
    };
  };

  // Modals for Rule Management
  const [selectedYamlFile, setSelectedYamlFile] = useState("config.yml");
  const [isRawYamlOpen, setIsRawYamlOpen] = useState(false);
  const [isYamlFullscreen, setIsYamlFullscreen] = useState(false);
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [rawYamlContent, setRawYamlContent] = useState("");
  const [isSavingYaml, setIsSavingYaml] = useState(false);
  const [yamlError, setYamlError] = useState(null);
  const [isDeletingYaml, setIsDeletingYaml] = useState(false);
  const yamlFileInputRef = useRef(null);

  // Add Overlay Modal
  const [addOverlayModal, setAddOverlayModal] = useState(null); // { libraryName: "TV Shows" }
  const [newOverlayType, setNewOverlayType] = useState("default"); // "default", "custom_image", or "file"
  const [newOverlayName, setNewOverlayName] = useState("network");
  const [newOverlayLevel, setNewOverlayLevel] = useState("season");
  const [isAddingOverlay, setIsAddingOverlay] = useState(false);
  const [customImageSources, setCustomImageSources] = useState({ overlay_builder: [], dynamic_assets: [] });
  const [customImageSourcesLoading, setCustomImageSourcesLoading] = useState(false);
  const [customImageMode, setCustomImageMode] = useState("upload"); // "upload" | "existing"
  const [customImageFile, setCustomImageFile] = useState(null);
  const [customImagePreviewUrl, setCustomImagePreviewUrl] = useState("");
  const [customExistingSelection, setCustomExistingSelection] = useState("");
  const [customOverlayLabel, setCustomOverlayLabel] = useState("");
  const [customPlacementMode, setCustomPlacementMode] = useState("badge"); // "badge" | "full_canvas"
  const [customCorner, setCustomCorner] = useState("top-left");
  const [customOffsetX, setCustomOffsetX] = useState("30");
  const [customOffsetY, setCustomOffsetY] = useState("30");
  const [customScaleWidth, setCustomScaleWidth] = useState("");
  const [customArtworkType, setCustomArtworkType] = useState("poster");
  const customImageInputRef = useRef(null);

  useEffect(() => {
    if (!customImageFile) {
      setCustomImagePreviewUrl("");
      return;
    }
    const objectUrl = URL.createObjectURL(customImageFile);
    setCustomImagePreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [customImageFile]);

  useEffect(() => {
    if (!addOverlayModal?.libraryName) return;
    setCustomImageMode("upload");
    setCustomImageFile(null);
    setCustomExistingSelection("");
    setCustomOverlayLabel("");
    setCustomPlacementMode("badge");
    setCustomCorner("top-left");
    setCustomOffsetX("30");
    setCustomOffsetY("30");
    setCustomScaleWidth("");
    setCustomArtworkType("poster");

    let active = true;
    const controller = new AbortController();
    setCustomImageSourcesLoading(true);
    fetch("/api/dynamic-overlays/custom-image-sources", { signal: controller.signal })
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.success) {
          const nextSources = {
            overlay_builder: Array.isArray(data.overlay_builder) ? data.overlay_builder : [],
            dynamic_assets: Array.isArray(data.dynamic_assets) ? data.dynamic_assets : [],
          };
          setCustomImageSources(nextSources);
          if (nextSources.overlay_builder.length > 0) {
            setCustomExistingSelection(`overlay_builder:${nextSources.overlay_builder[0]}`);
          } else if (nextSources.dynamic_assets.length > 0) {
            setCustomExistingSelection(`dynamic_assets:${nextSources.dynamic_assets[0]}`);
          }
        }
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          console.error("Failed loading custom overlay image sources:", err);
        }
      })
      .finally(() => {
        if (active) setCustomImageSourcesLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [addOverlayModal]);

  // Add Library Modal
  const [isAddLibraryOpen, setIsAddLibraryOpen] = useState(false);
  const [newLibraryName, setNewLibraryName] = useState("");
  const [isAddingLibrary, setIsAddingLibrary] = useState(false);

  // Edit Variables Modal (Dual Visual + JSON mode)
  const [editVariablesModal, setEditVariablesModal] = useState(null); // { libraryName, overlayIndex, overlay }
  const [editVariablesTab, setEditVariablesTab] = useState("visual"); // "visual" or "json"
  const [editVariablesJson, setEditVariablesJson] = useState("{}");
  const [visualLevel, setVisualLevel] = useState("");
  const [visualArtworkType, setVisualArtworkType] = useState("both");
  const [visualHAlign, setVisualHAlign] = useState("center");
  const [visualVAlign, setVisualVAlign] = useState("bottom");
  const [visualHOffset, setVisualHOffset] = useState("0");
  const [visualVOffset, setVisualVOffset] = useState("0");
  const [visualBackColor, setVisualBackColor] = useState("#00000000");
  const [visualLanguages, setVisualLanguages] = useState("de, en, ja");
  const [visualUseSubtitles, setVisualUseSubtitles] = useState(false);
  const [visualFlagStyle, setVisualFlagStyle] = useState("round");
  const visualVariableBaseline = useRef({});
  const [templateVariableErrors, setTemplateVariableErrors] = useState({});
  const [visualStatusStates, setVisualStatusStates] = useState({ ...DEFAULT_STATUS_STATES });
  const [visualStatusColors, setVisualStatusColors] = useState({ ...DEFAULT_STATUS_COLORS });
  const [visualStatusTexts, setVisualStatusTexts] = useState({ ...DEFAULT_STATUS_TEXTS });
  const [visualFont, setVisualFont] = useState("");
  const [visualFontSize, setVisualFontSize] = useState("");
  const [visualFontColor, setVisualFontColor] = useState("");
  const [isSavingVariables, setIsSavingVariables] = useState(false);

  const fileInputRef = useRef(null);

  // 1. Feature Settings (OFF by default)
  const fetchFeatureSettings = async () => {
    try {
      const res = await fetch("/api/dynamic-overlays/settings");
      if (res.ok) {
        const data = await res.json();
        if (data.settings) {
          setFeatureSettings(data.settings);
          if (data.settings.wizard_dismissed !== undefined) {
            setHasCompletedWizard(Boolean(data.settings.wizard_dismissed));
          }
        }
      }
    } catch (err) {
      console.error("Failed fetching dynamic overlays settings:", err);
    } finally {
      setFeatureSettingsLoaded(true);
    }
  };

  const fetchLastDetectionReport = async () => {
    try {
      const res = await fetch("/api/dynamic-overlays/last-detection-report");
      if (res.ok) {
        const data = await res.json();
        if (data && data.success) {
          setChangeDetectionReport(data);
        }
      }
    } catch (err) {
      console.error("Failed fetching last detection report:", err);
    }
  };

  const handleToggleMasterEnabled = async (nextVal) => {
    try {
      setIsUpdatingFeatureSettings(true);
      const res = await fetch("/api/dynamic-overlays/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextVal })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeatureSettings(data.settings);
        if (nextVal) {
          fetchVisualConfig();
          fetchAllData();
          if (!hasCompletedWizard) {
            setWizardStep(1);
            setIsWizardOpen(true);
          }
        } else {
          setIsApplyModalOpen(false);
          setIsChangeModalOpen(false);
          setIsWizardOpen(false);
          setIsOverlayCacheModalOpen(false);
          setIsRatingsCacheModalOpen(false);
          setIsClearCacheModalOpen(false);
          setIsAddAnimeModalOpen(false);
        }
      } else {
        showError(data.error || "Failed to update master setting.");
      }
    } catch (err) {
      showError("Error: " + err.message);
    } finally {
      setIsUpdatingFeatureSettings(false);
    }
  };

  const fetchRatingsCacheStats = async () => {
    try {
      const res = await fetch("/api/dynamic-overlays/ratings-cache");
      if (res.ok) {
        const data = await res.json();
        if (data.stats) setRatingsCacheStats(data.stats);
      }
    } catch (_) {}
  };

  const handleClearRatingsCache = async () => {
    try {
      setIsClearingRatingsCache(true);
      const res = await fetch("/api/dynamic-overlays/ratings-cache/clear", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess("Media ratings cache cleared! Fresh ratings will be retrieved on next sync.");
        fetchRatingsCacheStats();
      } else {
        showError(data.error || "Failed to clear ratings cache.");
      }
    } catch (err) {
      showError("Error clearing ratings cache: " + err.message);
    } finally {
      setIsClearingRatingsCache(false);
    }
  };

  const handleUpdateDynamicSettings = async (patch) => {
    try {
      setIsUpdatingFeatureSettings(true);
      const res = await fetch("/api/dynamic-overlays/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeatureSettings(data.settings);
        showSuccess("Settings updated.");
      } else {
        showError(data.error === "settings_not_persisted"
          ? t("dynamicOverlays.changeDetection.settingsNotPersisted")
          : data.error || "Failed to update settings.");
      }
    } catch (err) {
      showError("Error: " + err.message);
    } finally {
      setIsUpdatingFeatureSettings(false);
    }
  };

  const handleTestApiKey = async (provider) => {
    const settingName = { mdblist: "mdblist_api_key", omdb: "omdb_api_key", simkl: "simkl_client_id" }[provider];
    const key = featureSettings?.[settingName] || "";
    if (!key.trim()) {
      showError(`Please enter an API key for ${provider.toUpperCase()} before testing.`);
      return;
    }
    setTestingApiKey(prev => ({ ...prev, [provider]: true }));
    setApiKeyTestResult(prev => ({ ...prev, [provider]: null }));
    try {
      const res = await fetch("/api/dynamic-overlays/test-api-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, api_key: key.trim() })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setApiKeyTestResult(prev => ({ ...prev, [provider]: { success: true, message: data.message } }));
        showSuccess(data.message || `${provider.toUpperCase()} key verified!`);
        // If successful and settings aren't saved yet, auto-persist the verified key
        handleUpdateDynamicSettings({ [settingName]: key.trim() });
      } else {
        setApiKeyTestResult(prev => ({ ...prev, [provider]: { success: false, error: data.error || "Verification failed." } }));
        showError(data.error || `Invalid ${provider.toUpperCase()} key.`);
      }
    } catch (err) {
      setApiKeyTestResult(prev => ({ ...prev, [provider]: { success: false, error: err.message } }));
      showError(`Test error: ${err.message}`);
    } finally {
      setTestingApiKey(prev => ({ ...prev, [provider]: false }));
    }
  };

  // 1b. Visual Studio / YAML Translator Handlers
  const applySyncedVisualConfig = (cfg) => {
    if (!cfg || !cfg.libraries) return;
    setVisualConfig(cfg);
    setIsVisualDirty(false);
    setPreviewRecipeRevision(previous => previous + 1);
    const libKeys = Object.keys(cfg.libraries);
    if (libKeys.length === 0) {
      setSelectedVisualLib("");
      setSelectedSaveLibrary("");
      try { localStorage.removeItem("posterizarr_selected_visual_lib"); } catch {}
      return;
    }
    if (!selectedVisualLib || !cfg.libraries[selectedVisualLib]) {
      let savedLib = "";
      try { savedLib = localStorage.getItem("posterizarr_selected_visual_lib") || ""; } catch {}
      const targetLib = (savedLib && cfg.libraries[savedLib]) ? savedLib : libKeys[0];
      setSelectedVisualLib(targetLib);
      setSelectedSaveLibrary(targetLib);
      try { localStorage.setItem("posterizarr_selected_visual_lib", targetLib); } catch {}
      handleSelectPreviewLibrary(targetLib, cfg);
    }
  };

  const fetchVisualConfig = async () => {
    try {
      setIsVisualLoading(true);
      const res = await fetch("/api/dynamic-overlays/visual-config");
      if (res.ok) {
        const data = await res.json();
        if (data.config && data.config.libraries) {
          setVisualConfig(data.config);
          setIsVisualDirty(false);
          setPreviewRecipeRevision(previous => previous + 1);
          const libKeys = Object.keys(data.config.libraries);
          if (libKeys.length === 0) {
            setSelectedVisualLib("");
            setSelectedSaveLibrary("");
            try { localStorage.removeItem("posterizarr_selected_visual_lib"); } catch {}
          } else {
            const savedLib = localStorage.getItem("posterizarr_selected_visual_lib");
            const targetLib = (savedLib && data.config.libraries[savedLib]) ? savedLib : (libKeys[0] || "");
            if (targetLib) {
              setSelectedVisualLib(targetLib);
              setSelectedSaveLibrary(targetLib);
              handleSelectPreviewLibrary(targetLib, data.config);
            }
          }
        }
      }
    } catch (err) {
      console.error("Failed fetching visual configuration:", err);
    } finally {
      setIsVisualLoading(false);
    }
  };

  const handleSaveVisualConfig = async () => {
    try {
      setIsVisualSaving(true);
      const res = await fetch("/api/dynamic-overlays/visual-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: visualConfig })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setIsVisualDirty(false);
        if (data.scan) setScanData(data.scan);
        if (data.config?.libraries) {
          applySyncedVisualConfig(data.config);
        }
        showSuccess("Visual configuration saved and compiled! No YAML edits needed.");
        fetchAllData();
      } else {
        showError(data.error || "Failed to save visual configuration.");
      }
    } catch (err) {
      showError("Error saving visual configuration: " + err.message);
    } finally {
      setIsVisualSaving(false);
    }
  };

  const handleQuickStart = async () => {
    try {
      setIsQuickStarting(true);
      const res = await fetch("/api/dynamic-overlays/quick-start", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(data.message || "Turnkey overlays configured successfully!");
        setIsVisualDirty(false);
        if (data.scan) {
          setScanData(data.scan);
        } else {
          fetchAllData();
        }
        if (data.config) {
          setVisualConfig(data.config);
          const libKeys = Object.keys(data.config.libraries || {});
          if (libKeys.length > 0) {
            const firstLib = libKeys[0];
            setSelectedVisualLib(firstLib);
            setSelectedSaveLibrary(firstLib);
            try { localStorage.setItem("posterizarr_selected_visual_lib", firstLib); } catch {}
            handleSelectPreviewLibrary(firstLib, data.config);
          }
        }
      } else {
        showError(data.detail || data.error || "Failed to configure Quick Start");
      }
    } catch (err) {
      console.error(err);
      showError("Quick Start error: " + (err.message || String(err)));
    } finally {
      setIsQuickStarting(false);
    }
  };

  const handleImportYamlSubmit = async () => {
    if (!importYamlText.trim()) {
      showError("Please paste YAML configuration content to import.");
      return;
    }
    try {
      setIsImportingYaml(true);
      const res = await fetch("/api/dynamic-overlays/import-yaml", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yaml_text: importYamlText })
      });
      const data = await res.json();
      if (res.ok && data.success && data.config) {
        setVisualConfig(data.config);
        setIsVisualDirty(false);
        refreshScanData();
        if (data.settings) {
          setFeatureSettings(data.settings);
        } else {
          await fetchFeatureSettings();
        }
        const libKeys = Object.keys(data.config.libraries || {});
        if (libKeys.length > 0) {
          const firstLib = libKeys[0];
          setSelectedVisualLib(firstLib);
          setSelectedSaveLibrary(firstLib);
          try { localStorage.setItem("posterizarr_selected_visual_lib", firstLib); } catch {}
          handleSelectPreviewLibrary(firstLib);
        }
        setIsImportModalOpen(false);
        setImportYamlText("");
        const extracted = data.extracted_keys || [];
        const extractedNames = [];
        if (extracted.includes("mdblist_api_key")) extractedNames.push("MDBList");
        if (extracted.includes("omdb_api_key")) extractedNames.push("OMDb");
        const extraNote = extractedNames.length > 0 ? ` (Imported ${extractedNames.join(" & ")} API key${extractedNames.length > 1 ? "s" : ""})` : "";
        showSuccess(`YAML successfully translated and saved into visual controls!${extraNote}`);
      } else {
        showError(data.error || "Failed to parse and translate YAML.");
      }
    } catch (err) {
      showError("Import error: " + err.message);
    } finally {
      setIsImportingYaml(false);
    }
  };

  // Initial Load / Refresh
  const fetchAllData = async (isInitial = false) => {
    try {
      if (isInitial) {
        setLoading(true);
      }
      const [resStatus, resScan, resCache, resSched] = await Promise.all([
        fetch("/api/dynamic-overlays/status"),
        fetch("/api/dynamic-overlays/scan"),
        fetch("/api/dynamic-overlays/cache"),
        fetch("/api/scheduler/config").catch(() => null)
      ]);

      if (resStatus.ok) {
        const s = await resStatus.json();
        setStatusData(s);
      }
      if (resScan.ok) {
        const sc = await resScan.json();
        setScanData(sc);
      }
      if (resCache.ok) {
        const c = await resCache.json();
        setCacheData(c);
      }
      if (resSched && resSched.ok) {
        const sched = await resSched.json();
        setSchedulerConfig(sched);
      }
      await Promise.all([
        fetchFeatureSettings(),
        fetchVisualConfig(),
        fetchRatingsCacheStats(),
        fetchLastDetectionReport()
      ]);
    } catch (err) {
      console.error("Failed fetching dynamic overlays data:", err);
      showToast(t("dynamicOverlays.errorLoad", "Failed to load dynamic overlays status"), "error");
    } finally {
      setLoading(false);
    }
  };

  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("setupWizard") !== "1" || !featureSettings?.enabled || setupWizardLaunchHandled.current) return;
    setupWizardLaunchHandled.current = true;
    setWizardStep(1);
    setIsWizardOpen(true);
    url.searchParams.delete("setupWizard");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [featureSettings?.enabled]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const isAnimetafillRunningRef = useRef(isAnimetafillRunning);
  useEffect(() => {
    isAnimetafillRunningRef.current = isAnimetafillRunning;
  }, [isAnimetafillRunning]);

  const isOverlaySyncRunningRef = useRef(isOverlaySyncRunning);
  useEffect(() => {
    isOverlaySyncRunningRef.current = isOverlaySyncRunning;
  }, [isOverlaySyncRunning]);

  const systemRunStatusRef = useRef(systemRunStatus);
  useEffect(() => {
    systemRunStatusRef.current = systemRunStatus;
  }, [systemRunStatus]);

  useEffect(() => {
    fetchAllData(true);
    fetchRunStatus();
    fetchServerConfig();
    fetchWebUISettings();
    fetchOverlaySyncStatus();
    fetchCleanAssetsCount();
    fetchAnimetafillData();

    let tick = 0;
    const interval = setInterval(() => {
      // Pause polling completely when browser tab is minimized or in background
      if (typeof document !== "undefined" && document.hidden) return;
      tick++;

      const isAnimeRunning = isAnimetafillRunningRef.current;
      const isSyncRunning = isOverlaySyncRunningRef.current;
      const isSysRunning = systemRunStatusRef.current?.running;
      const curTab = activeTabRef.current;

      // 1. Overall System Run Status (/api/status):
      // Fast polling (3.5s) only if active run detected; otherwise relaxed to every ~14s (every 4 ticks)
      if (isSysRunning || tick % 4 === 0) {
        fetchRunStatus();
      }

      // 2. Dynamic Overlay Sync Status (/api/dynamic-overlays/sync/status):
      // Fast polling (3.5s) if sync is running; if idle, only poll every ~14s if user is actively on sync/cache tab
      if (isSyncRunning || (MAINTENANCE_TAB_IDS.includes(curTab) && tick % 4 === 0)) {
        fetchOverlaySyncStatus();
      }

      // 3. AniMetaFill Status (/api/animetafill/status):
      // Fast polling (3.5s) if anime sync is running; if idle, only poll every ~14s if user is actively on anime tab
      if (isAnimeRunning || (curTab === "anime" && tick % 4 === 0)) {
        fetchAnimetafillStatus();
      }
    }, 3500);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (activeTab === "anime") {
      fetchAnimShows(1);
    }
  }, [activeTab]);

  const overlaySchedule = schedulerConfig?.schedules?.find(
    (s) => ["overlaydefaults", "overlay_defaults", "kometadefaults", "kometa_defaults"].includes((s.mode || "").toLowerCase())
  );
  const isDefaultsScheduled = Boolean(schedulerConfig?.enabled && overlaySchedule);

  const getScheduleDescription = (sch) => {
    if (!sch) return "";
    if (sch.frequency === "interval") return `Every ${sch.interval_value || 1} ${sch.interval_unit || "hours"}`;
    const time = sch.time || "03:00";
    if (sch.frequency === "weekly") {
      const days = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
      const day = days[sch.day_of_week] || sch.day_of_week || "Sun";
      return `Weekly (${day} @ ${time})`;
    }
    if (sch.frequency === "monthly") return `Monthly (Day ${sch.day || 1} @ ${time})`;
    return `Daily @ ${time}`;
  };

  const handleQuickSchedule = async () => {
    try {
      setIsQuickScheduling(true);
      const schedPayload = {
        time: "03:00",
        description: "Weekly Overlay Defaults Update from GitHub",
        mode: "overlaydefaults",
        frequency: "weekly",
        day_of_week: "sun",
        day: "*",
        month: "*"
      };
      const res = await fetch("/api/scheduler/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(schedPayload)
      });
      if (res.ok) {
        if (!schedulerConfig?.enabled) {
          await fetch("/api/scheduler/enable", { method: "POST" });
        }
        showSuccess("Scheduled weekly overlay defaults update (Sunday @ 03:00)");
        await fetchAllData();
      } else {
        const err = await res.json().catch(() => ({}));
        showError(err.detail || "Failed to schedule overlay defaults update");
      }
    } catch (err) {
      console.error("Error scheduling defaults update:", err);
      showError("Failed to schedule overlay defaults update");
    } finally {
      setIsQuickScheduling(false);
    }
  };

  // AniMetaFill Handlers
  const fetchMediaServerLibraries = async (serverType, forceRefresh = false) => {
    const srv = (serverType || animetafillConfig?.media_server || "plex").toLowerCase();
    try {
      setIsLoadingAnimLibraries(true);
      const res = await fetch(`/api/libraries/${srv}/cached?refresh=${forceRefresh ? "true" : "false"}`);
      if (res.ok) {
        const data = await res.json();
        if (data.libraries) {
          setAnimetafillLibraries(data.libraries);
          // If no target libraries are configured yet, preselect ONLY libraries whose type is strictly "show"
          setAnimetafillConfig(prev => {
            if (!prev) return prev;
            const currentSelected = prev.target_libraries || prev.plex_libraries || [];
            if (currentSelected.length === 0) {
              const showLibs = data.libraries
                .filter(l => (l.type || "").toLowerCase() === "show")
                .map(l => l.name);
              if (showLibs.length > 0) {
                return { ...prev, target_libraries: showLibs, plex_libraries: showLibs };
              }
            }
            return prev;
          });
        }
      }
    } catch (e) {
      console.debug("Failed fetching server libraries:", e);
    } finally {
      setIsLoadingAnimLibraries(false);
    }
  };

  const fetchAnimetafillStatus = async () => {
    try {
      const resStat = await fetch("/api/animetafill/status");
      if (resStat.ok) {
        const s = await resStat.json();
        setAnimetafillStatus(s);
        setIsAnimetafillRunning(Boolean(s.is_running));
      }
    } catch (e) {
      console.debug("Failed fetching AniMetaFill status:", e);
    }
  };

  const fetchAnimetafillData = async () => {
    try {
      const [resCfg, resStat] = await Promise.all([
        fetch("/api/animetafill/config"),
        fetch("/api/animetafill/status")
      ]);
      if (resCfg.ok) {
        const c = await resCfg.json();
        if (c.config) {
          setAnimetafillConfig(c.config);
          fetchMediaServerLibraries(c.config.media_server || "plex");
        }
      }
      if (resStat.ok) {
        const s = await resStat.json();
        setAnimetafillStatus(s);
        setIsAnimetafillRunning(Boolean(s.is_running));
      }
    } catch (e) {
      console.debug("Failed fetching AniMetaFill data:", e);
    }
  };

  const handleSelectMediaServer = (serverType) => {
    if (!animetafillConfig || animetafillConfig.media_server === serverType) return;
    const selectedServer = (animetafillConfig.available_servers || []).find(server => server.id === serverType);
    setAnimetafillLibraries([]);
    setAnimetafillConfig(prev => ({
      ...prev,
      media_server: serverType,
      server_url: selectedServer?.url || "",
      target_libraries: [],
      plex_libraries: []
    }));
    fetchMediaServerLibraries(serverType);
  };

  const handleToggleTargetLibrary = (libName) => {
    if (!animetafillConfig) return;
    const current = animetafillConfig.target_libraries || animetafillConfig.plex_libraries || [];
    let updated;
    if (current.includes(libName)) {
      updated = current.filter(l => l !== libName);
    } else {
      updated = [...current, libName];
    }
    setAnimetafillConfig({
      ...animetafillConfig,
      target_libraries: updated,
      plex_libraries: updated
    });
  };

  const handleTestSonarr = async () => {
    if (!animetafillConfig?.sonarr_url?.trim() || !animetafillConfig?.sonarr_api_key?.trim()) {
      showToast("Please enter both Sonarr URL and API Key first to test", "warning");
      return;
    }
    try {
      setIsTestingSonarr(true);
      setSonarrTestResult(null);
      const res = await fetch("/api/animetafill/test-sonarr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: animetafillConfig?.sonarr_url || "",
          api_key: animetafillConfig?.sonarr_api_key || ""
        })
      });
      const data = await res.json();
      setSonarrTestResult(data);
      if (data.success) {
        showToast(data.message || "Connected to Sonarr successfully!", "success");
      } else {
        showToast(data.message || data.error || "Failed to connect to Sonarr", "error");
      }
    } catch (e) {
      setSonarrTestResult({ success: false, message: `Request error: ${e.message}` });
      showToast("Error testing Sonarr connection", "error");
    } finally {
      setIsTestingSonarr(false);
    }
  };

  const handleToggleAnimetafill = async (newVal) => {
    try {
      setAnimetafillConfig(prev => ({ ...(prev || {}), enabled: newVal }));
      const res = await fetch("/api/animetafill/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: newVal })
      });
      if (res.ok) {
        showToast(newVal ? "AniMetaFill enabled" : "AniMetaFill disabled", "success");
        fetchAnimetafillData();
      }
    } catch (e) {
      showToast("Error updating AniMetaFill setting", "error");
    }
  };

  const handleSaveAnimetafillConfig = async () => {
    if (!animetafillConfig) return;
    if (!animetafillConfig.simkl_client_id || !animetafillConfig.simkl_client_id.trim()) {
      showToast("SIMKL Client ID is required for AniMetaFill synchronization", "warning");
      return;
    }
    try {
      setIsAnimetafillSaving(true);
      const res = await fetch("/api/animetafill/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(animetafillConfig)
      });
      if (res.ok) {
        showToast("AniMetaFill settings saved to config.db successfully", "success");
        fetchAnimetafillData();
      } else {
        showToast("Failed to save AniMetaFill settings", "error");
      }
    } catch (e) {
      showToast("Error saving AniMetaFill settings", "error");
    } finally {
      setIsAnimetafillSaving(false);
    }
  };

  const handleRunAnimetafill = async () => {
    if (!animetafillConfig?.simkl_client_id || !animetafillConfig.simkl_client_id.trim()) {
      showToast("Cannot start sync: SIMKL Client ID is required. Please enter your SIMKL Client ID first.", "warning");
      return;
    }
    try {
      setIsAnimetafillRunning(true);
      // Auto-save configuration before starting sync so entered token and library choices are saved
      try {
        await fetch("/api/animetafill/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(animetafillConfig)
        });
      } catch (saveErr) {
        console.warn("Failed to auto-save AniMetaFill config before run:", saveErr);
      }

      const res = await fetch(`/api/animetafill/run?force=${animetafillForce ? "true" : "false"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(animetafillConfig)
      });
      const data = await res.json();
      if (data.success) {
        showToast("AniMetaFill synchronization started in background", "success");
      } else {
        showToast(data.error || "Failed starting AniMetaFill sync", "error");
      }
    } catch (e) {
      showToast("Error triggering AniMetaFill sync", "error");
    } finally {
      setTimeout(fetchAnimetafillData, 1500);
    }
  };

  // 2. Scan / Recheck
  const refreshScanData = async () => {
    try {
      const res = await fetch("/api/dynamic-overlays/scan");
      if (res.ok) {
        const sc = await res.json();
        setScanData(sc);
      }
    } catch (_) {}
  };

  const handleScan = async () => {
    try {
      setIsScanning(true);
      const res = await fetch("/api/dynamic-overlays/scan");
      if (res.ok) {
        const sc = await res.json();
        setScanData(sc);
        showToast(t("dynamicOverlays.scanSuccess", "Scan completed successfully"), "success");
      } else {
        showToast(t("dynamicOverlays.scanFailed", "Scan failed"), "error");
      }
    } catch (err) {
      console.error(err);
      showToast(t("dynamicOverlays.scanError", "Error connecting to server"), "error");
    } finally {
      setIsScanning(false);
    }
  };

  // 3. Import Overlay Template Defaults (from repository)
  const handleImport = async (overwrite = true) => {
    try {
      setIsImporting(true);
      setDefaultsImportReport(null);
      const res = await fetch("/api/dynamic-overlays/import-defaults", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overwrite })
      });
      const data = await res.json();
      if (data.success) {
        const imp = data.import_result || {};
        setDefaultsImportReport({ ...imp, checkedAt: Date.now() });
        const count = imp.count || 0;
        const newCount = imp.new?.length || 0;
        const updatedCount = imp.updated?.length || 0;
        const total = imp.total_available || 25;
        let msg = "";
        if (newCount > 0 && updatedCount > 0) {
          msg = `Overlay Templates: ${newCount} newly added, ${updatedCount} updated (${total} total templates).`;
        } else if (newCount > 0) {
          msg = `Overlay Templates: Downloaded ${newCount} new templates (${total} total).`;
        } else if (updatedCount > 0) {
          msg = `Overlay Templates: Updated ${updatedCount} templates to latest upstream versions (${total} total).`;
        } else if (count > 0) {
          msg = `Imported ${count} official overlay templates into Overlayfiles/dynamic_overlays/defaults/`;
        } else {
          msg = `All ${total} official overlay templates are already downloaded and up to date.`;
        }
        showSuccess(msg);
        await fetchAllData();
      } else {
        showError(data.error || "Import failed");
      }
    } catch (err) {
      console.error(err);
      showError("Error importing overlay templates from repository");
    } finally {
      setIsImporting(false);
    }
  };

  // Progress polling for official Kometa images download/extraction
  const startPollingImportProgress = () => {
    if (importProgressPollRef.current) clearInterval(importProgressPollRef.current);
    importProgressPollRef.current = setInterval(async () => {
      try {
        const res = await fetch("/api/dynamic-overlays/import-images/progress");
        if (res.ok) {
          const data = await res.json();
          const p = data.progress || {};
          setImportImagesProgress(p);
          if (!p.is_running) {
            setIsImportingImages(false);
            if (importProgressPollRef.current) {
              clearInterval(importProgressPollRef.current);
              importProgressPollRef.current = null;
            }
            if (p.phase === "completed") {
              fetchAllData();
            }
          } else {
            setIsImportingImages(true);
          }
        }
      } catch (err) {
        console.debug("Failed polling import images progress:", err);
      }
    }, 800);
  };

  const handlePromptImportImages = () => {
    if (isImportingImages) {
      setShowImportImagesProgressModal(true);
    } else {
      setShowImportImagesWarningModal(true);
    }
  };

  const handleStartImportImages = async (overwrite = false) => {
    setShowImportImagesWarningModal(false);
    setShowImportImagesProgressModal(true);
    setIsImportingImages(true);
    setImportImagesProgress({
      is_running: true,
      phase: "downloading",
      download_bytes: 0,
      total_bytes: 0,
      download_percent: 0,
      extracted_count: 0,
      processed_count: 0,
      total_images: 0,
      imported_count: 0,
      updated_count: 0,
      unchanged_count: 0,
      outdated_count: 0,
      extract_percent: 0,
      overall_percent: 0,
      message: "Connecting to GitHub archive...",
      error: null,
    });

    try {
      const res = await fetch("/api/dynamic-overlays/import-images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overwrite }),
      });
      const data = await res.json();
      if (!data.success) {
        setImportImagesProgress((prev) => ({
          ...prev,
          is_running: false,
          phase: "error",
          error: data.error || "Failed to initiate import",
          message: data.error || "Failed to initiate import",
        }));
        setIsImportingImages(false);
      } else {
        startPollingImportProgress();
      }
    } catch (err) {
      setImportImagesProgress((prev) => ({
        ...prev,
        is_running: false,
        phase: "error",
        error: err.message,
        message: err.message,
      }));
      setIsImportingImages(false);
    }
  };

  // 4. Fetch Single Asset
  const handleFetchAsset = async (asset) => {
    try {
      setFetchingAsset(asset.name);
      const res = await fetch("/api/dynamic-overlays/fetch-asset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          asset_name: asset.name,
          category: asset.category,
          custom_url: asset.download_url
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast(t("dynamicOverlays.assetFetched", { name: asset.name }), "success");
        handleScan();
      } else {
        showToast(data.error || `Failed fetching ${asset.name}`, "error");
      }
    } catch (err) {
      console.error(err);
      showToast(`Error fetching ${asset.name}`, "error");
    } finally {
      setFetchingAsset(null);
    }
  };

  // 5. Batch Fetch All Missing
  const handleBatchFetch = async () => {
    try {
      setIsBatchFetching(true);
      const res = await fetch("/api/dynamic-overlays/fetch-all-missing", {
        method: "POST"
      });
      const data = await res.json();
      if (data.success) {
        showToast(t("dynamicOverlays.batchSuccess", { count: data.downloaded_count || 0 }), "success");
        await fetchAllData();
      } else {
        showToast(data.error || "Batch fetch failed", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error batch fetching assets", "error");
    } finally {
      setIsBatchFetching(false);
    }
  };
  const handleFetchAllMissing = handleBatchFetch;

  // 6. Custom File Upload (Multi-file enabled)
  const handleFileUpload = async (e, defaultCategory = "image") => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    if (fileList.length === 0) return;

    try {
      setIsUploading(true);
      const formData = new FormData();
      fileList.forEach((file) => {
        formData.append("files", file);
      });
      if (defaultCategory) {
        formData.append("category", defaultCategory);
      }

      const res = await fetch("/api/dynamic-overlays/upload-asset", {
        method: "POST",
        body: formData
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const count = data.count || fileList.length;
        const extracted = data.extracted_keys || [];
        const extractedNames = [];
        if (extracted.includes("mdblist_api_key")) extractedNames.push("MDBList");
        if (extracted.includes("omdb_api_key")) extractedNames.push("OMDb");
        const extraNote = extractedNames.length > 0 ? ` (Imported ${extractedNames.join(" & ")} API key${extractedNames.length > 1 ? "s" : ""})` : "";
        if (count === 1) {
          const fname = data.saved_files?.[0]?.filename || fileList[0].name;
          const cat = data.saved_files?.[0]?.category || "asset";
          const folderName = cat === "config" ? "configs" : (cat === "font" ? "fonts" : "assets");
          showSuccess(`Uploaded ${fname} to Overlayfiles/dynamic_overlays/${folderName}/${extraNote}`);
        } else {
          showSuccess(`Successfully uploaded ${count} files to Overlayfiles/dynamic_overlays/!${extraNote}`);
        }
        await fetchAllData();
      } else {
        const errorMsg = data.detail || data.error || (data.errors && data.errors.join("; ")) || "Upload failed";
        showError(errorMsg);
      }
    } catch (err) {
      console.error("Error uploading file:", err);
      showError("Error uploading file: " + (err.message || String(err)));
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = "";
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (yamlFileInputRef.current) yamlFileInputRef.current.value = "";
    }
  };

  // 6a-wizard. Multi-Config Upload Handler for Setup Wizard
  const handleWizardMultiUpload = async (e) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    if (fileList.length === 0) return;

    try {
      setIsWizardUploading(true);
      const formData = new FormData();
      fileList.forEach((file) => {
        formData.append("files", file);
      });
      formData.append("category", "config");

      const res = await fetch("/api/dynamic-overlays/upload-asset", {
        method: "POST",
        body: formData
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const count = data.count || fileList.length;
        const saved = data.saved_files || [];
        setWizardUploadedFiles(prev => [...prev, ...saved.map(f => f.filename)]);
        const extracted = data.extracted_keys || [];
        if (extracted.length > 0) {
          setWizardExtractedKeys(prev => Array.from(new Set([...prev, ...extracted])));
        }
        showSuccess(`Successfully imported ${count} Kometa configuration file${count > 1 ? "s" : ""}!`);
        await fetchAllData();
      } else {
        const errorMsg = data.detail || data.error || (data.errors && data.errors.join("; ")) || "Upload failed";
        showError(errorMsg);
      }
    } catch (err) {
      console.error("Error uploading wizard files:", err);
      showError("Error uploading files: " + (err.message || String(err)));
    } finally {
      setIsWizardUploading(false);
      if (e.target) e.target.value = "";
      if (wizardFileInputRef.current) wizardFileInputRef.current.value = "";
    }
  };

  // 6b. Delete Config / Overlay YAML file
  const handleDeleteYamlFile = async (filename) => {
    if (filename === "config.yml" || filename === "config.yaml") {
      if (!window.confirm(`Warning: ${filename} is the primary overlay configuration file! Deleting it may reset your library configurations. Are you sure you want to proceed? (A backup will be saved).`)) {
        return;
      }
    } else {
      if (!window.confirm(`Are you sure you want to delete ${filename}? (A backup will be saved).`)) {
        return;
      }
    }

    try {
      setIsDeletingYaml(true);
      const res = await fetch(`/api/dynamic-overlays/config-file?filename=${encodeURIComponent(filename)}`, {
        method: "DELETE"
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(`Deleted ${filename} (backup preserved)`);
        await fetchAllData();
      } else {
        showError(data.error || `Failed to delete ${filename}`);
      }
    } catch (err) {
      console.error("Error deleting config file:", err);
      showError("Error deleting file: " + (err.message || String(err)));
    } finally {
      setIsDeletingYaml(false);
    }
  };

  // 7. Clear Overlay Push Cache
  const handleClearCache = () => {
    setIsClearCacheModalOpen(true);
  };

  const executeClearOverlayCache = async () => {
    try {
      setIsClearingOverlayCache(true);
      const res = await fetch("/api/dynamic-overlays/cache/clear", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(`Cleared ${data.deleted_count ?? 0} cached dynamic overlay records.`);
        setIsClearCacheModalOpen(false);
        const resCache = await fetch("/api/dynamic-overlays/cache");
        if (resCache.ok) setCacheData(await resCache.json());
        fetchOverlayCacheItems(1);
        fetchAllData();
      } else {
        showError(data.error || "Failed to clear dynamic overlay cache.");
      }
    } catch (err) {
      console.error("Error clearing overlay cache:", err);
      showError("Error clearing cache: " + (err.message || String(err)));
    } finally {
      setIsClearingOverlayCache(false);
    }
  };

  // --- OVERLAY CACHE BROWSER HANDLERS ---
  const fetchOverlayCacheItems = async (
    page = overlayCachePage,
    search = overlayCacheSearch,
    server = overlayCacheServer,
    assetType = overlayCacheAssetType,
    limit = overlayCacheLimit
  ) => {
    try {
      setOverlayCacheLoading(true);
      const params = new URLSearchParams();
      params.set("page", page);
      params.set("limit", limit);
      if (search && search.trim()) params.set("search", search.trim());
      if (server && server !== "all") params.set("server_type", server);
      if (assetType && assetType !== "all") params.set("asset_type", assetType);

      const res = await fetch(`/api/dynamic-overlays/cache/entries?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setOverlayCacheItems(data.entries || []);
        setOverlayCacheTotal(data.total || 0);
        setOverlayCacheTotalPages(data.total_pages || 1);
        setOverlayCachePage(page);
      } else {
        showError(data.error || "Failed to load overlay cache records");
      }
    } catch (err) {
      console.error("Error fetching overlay cache:", err);
      showError("Error loading overlay cache: " + err.message);
    } finally {
      setOverlayCacheLoading(false);
    }
  };

  const handleDeleteOverlayCacheEntry = async (entry) => {
    const title = entry.item_title || entry.item_id || "entry";
    if (!window.confirm(`Remove "${title}" (${entry.asset_type || "poster"}) from the overlay cache?\n\nThis will cause Posterizarr to re-composite and re-upload this artwork on the next sync.`)) {
      return;
    }
    try {
      setDeletingOverlayCacheId(entry.id);
      const res = await fetch(`/api/dynamic-overlays/cache/entry/${entry.id}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        showSuccess(`Removed "${title}" from cache.`);
        fetchOverlayCacheItems(overlayCachePage, overlayCacheSearch, overlayCacheServer, overlayCacheAssetType, overlayCacheLimit);
        const resCache = await fetch("/api/dynamic-overlays/cache");
        if (resCache.ok) setCacheData(await resCache.json());
      } else {
        showError(data.error || "Failed to delete cache record.");
      }
    } catch (err) {
      showError("Error removing entry: " + err.message);
    } finally {
      setDeletingOverlayCacheId(null);
    }
  };

  useEffect(() => {
    if (!isOverlayCacheModalOpen) return;
    const timer = setTimeout(() => {
      fetchOverlayCacheItems(1, overlayCacheSearch, overlayCacheServer, overlayCacheAssetType, overlayCacheLimit);
    }, 300);
    return () => clearTimeout(timer);
  }, [overlayCacheSearch, overlayCacheServer, overlayCacheAssetType, overlayCacheLimit, isOverlayCacheModalOpen]);

  // --- RATINGS CACHE BROWSER HANDLERS ---
  const handleOpenSeasonRatingMapping = async (entry) => {
    setSeasonRatingMapping({ entry, loading: true, mapping: null, selection: "auto", customId: "", saving: false, error: "" });
    try {
      const response = await fetch(`/api/dynamic-overlays/ratings-cache/season/${encodeURIComponent(entry.id)}`);
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.detail || data.error || "Could not load season mapping");
      setSeasonRatingMapping(previous => previous?.entry.id === entry.id ? {
        ...previous, loading: false, mapping: data.mapping,
        selection: data.mapping.mode === "manual" && data.mapping.simkl_id ? String(data.mapping.simkl_id) : "auto",
      } : previous);
    } catch (error) {
      setSeasonRatingMapping(previous => previous?.entry.id === entry.id ? { ...previous, loading: false, error: error.message } : previous);
    }
  };

  const handleSaveSeasonRatingMapping = async (event) => {
    event.preventDefault();
    if (!seasonRatingMapping || seasonRatingMapping.loading || seasonRatingMapping.saving) return;
    const rawId = seasonRatingMapping.selection === "custom" ? seasonRatingMapping.customId : seasonRatingMapping.selection;
    const simklId = rawId === "auto" ? null : Number(rawId);
    if (simklId !== null && (!Number.isSafeInteger(simklId) || simklId <= 0)) {
      setSeasonRatingMapping(previous => ({ ...previous, error: "Enter a positive SIMKL Anime ID" }));
      return;
    }
    setSeasonRatingMapping(previous => ({ ...previous, saving: true, error: "" }));
    try {
      const response = await fetch(`/api/dynamic-overlays/ratings-cache/season/${encodeURIComponent(seasonRatingMapping.entry.id)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ simkl_id: simklId }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.detail || data.error || "Could not save season mapping");
      setSeasonRatingMapping(null);
      showSuccess("Season rating mapping saved");
      await fetchRatingsCacheItems(ratingsCachePage);
    } catch (error) {
      setSeasonRatingMapping(previous => previous ? { ...previous, saving: false, error: error.message } : previous);
    }
  };

  const fetchRatingsCacheItems = async (
    page = ratingsCachePage,
    search = ratingsCacheSearch,
    server = ratingsCacheServer,
    mediaType = ratingsCacheMediaType,
    status = ratingsCacheStatus,
    showStatus = ratingsCacheShowStatus,
    limit = ratingsCacheLimit,
    source = ratingsCacheSource,
    score = ratingsCacheScore
  ) => {
    try {
      setRatingsCacheLoading(true);
      const params = new URLSearchParams();
      params.set("page", page);
      params.set("limit", limit);
      if (search && search.trim()) params.set("search", search.trim());
      if (server && server !== "all") params.set("server_type", server);
      if (mediaType && mediaType !== "all") params.set("media_type", mediaType);
      if (status && status !== "all") params.set("status", status);
      if (showStatus && showStatus !== "all") params.set("show_status", showStatus);
      if (source && source !== "all") params.set("source", source);
      if (score && score !== "all") params.set("score", score);

      const res = await fetch(`/api/dynamic-overlays/ratings-cache/entries?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setRatingsCacheItems(data.entries || []);
        setRatingsCacheTotal(data.total || 0);
        setRatingsCacheTotalPages(data.total_pages || 1);
        setRatingsCachePage(page);
        if (data.stats) {
          setRatingsCacheStatsSummary(data.stats);
          setRatingsCacheStats(data.stats);
        }
      } else {
        showError(data.error || "Failed to load ratings cache");
      }
    } catch (err) {
      console.error("Error fetching ratings cache:", err);
      showError("Error loading ratings cache: " + err.message);
    } finally {
      setRatingsCacheLoading(false);
    }
  };

  const handleRefreshRatings = async (entry = null, confirmed = false) => {
    if (ratingsRefreshSubmitting || ratingsRefreshJob?.running) return;
    if (!entry && !confirmed) {
      setIsRatingsRefreshConfirmOpen(true);
      return;
    }
    setRatingsRefreshSubmitting(true);
    setRatingsRefreshError("");
    try {
      const response = await fetch("/api/dynamic-overlays/ratings-cache/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entry_id: entry?.id ?? null }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || data.detail || "Could not start ratings refresh");
      setRatingsRefreshJob(data.job);
    } catch (error) {
      setRatingsRefreshError(error.message);
      showError(error.message);
    } finally {
      setRatingsRefreshSubmitting(false);
    }
  };

  const handleCancelRatingsRefresh = async () => {
    setRatingsRefreshSubmitting(true);
    try {
      const response = await fetch("/api/dynamic-overlays/ratings-cache/refresh/cancel", { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not cancel ratings refresh");
      setRatingsRefreshJob(data.job);
      fetchRatingsCacheItems();
    } catch (error) {
      setRatingsRefreshError(error.message);
    } finally {
      setRatingsRefreshSubmitting(false);
    }
  };

  useEffect(() => {
    if (!isRatingsCacheModalOpen) return;
    let active = true;
    let wasRunning = Boolean(ratingsRefreshJob?.running);
    const poll = async () => {
      try {
        const response = await fetch("/api/dynamic-overlays/ratings-cache/refresh/status");
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error("Could not read ratings refresh status");
        if (!active) return;
        setRatingsRefreshJob(data.job);
        setRatingsRefreshError("");
        if (wasRunning && !data.job.running) fetchRatingsCacheItems();
        wasRunning = Boolean(data.job.running);
      } catch (error) {
        if (active) setRatingsRefreshError(error.message);
      }
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [isRatingsCacheModalOpen, ratingsRefreshJob?.started_at, ratingsCachePage, ratingsCacheSearch, ratingsCacheServer, ratingsCacheMediaType, ratingsCacheStatus, ratingsCacheShowStatus, ratingsCacheLimit, ratingsCacheSource, ratingsCacheScore]);

  const handleResetRatingsCacheEntry = async (entry) => {
    const title = entry.title || entry.item_id || "item";
    if (!window.confirm(`Reset cached ratings and overlay metadata for "${title}"?\n\nThe next overlay sync will fetch the metadata again and may reapply its artwork.`)) {
      return;
    }
    try {
      setActionRatingCacheId(entry.id);
      const res = await fetch(`/api/dynamic-overlays/ratings-cache/entry/${entry.id}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        showSuccess(`Reset cached data for "${title}". It will be refreshed on the next overlay sync.`);
        fetchRatingsCacheItems(ratingsCachePage, ratingsCacheSearch, ratingsCacheServer, ratingsCacheMediaType, ratingsCacheStatus, ratingsCacheShowStatus, ratingsCacheLimit);
        fetchRatingsCacheStats();
      } else {
        showError(data.error || "Failed to delete rating record.");
      }
    } catch (err) {
      showError("Error deleting rating: " + err.message);
    } finally {
      setActionRatingCacheId(null);
    }
  };

  const handleExpireRatingsCacheEntry = async (entry) => {
    const title = entry.title || entry.item_id || "item";
    try {
      setActionRatingCacheId(entry.id);
      const res = await fetch(`/api/dynamic-overlays/ratings-cache/expire/${entry.id}`, { method: "POST" });
      const data = await res.json();
      if (data.success) {
        showSuccess(`Marked "${title}" as expired. Eligible for automatic or manual ratings refresh.`);
        fetchRatingsCacheItems(ratingsCachePage, ratingsCacheSearch, ratingsCacheServer, ratingsCacheMediaType, ratingsCacheStatus, ratingsCacheShowStatus, ratingsCacheLimit);
        fetchRatingsCacheStats();
      } else {
        showError(data.error || "Failed to expire rating record.");
      }
    } catch (err) {
      showError("Error expiring rating: " + err.message);
    } finally {
      setActionRatingCacheId(null);
    }
  };

  useEffect(() => {
    if (!isRatingsCacheModalOpen) return;
    const timer = setTimeout(() => {
      fetchRatingsCacheItems(1, ratingsCacheSearch, ratingsCacheServer, ratingsCacheMediaType, ratingsCacheStatus, ratingsCacheShowStatus, ratingsCacheLimit);
    }, 300);
    return () => clearTimeout(timer);
  }, [ratingsCacheSearch, ratingsCacheServer, ratingsCacheMediaType, ratingsCacheStatus, ratingsCacheShowStatus, ratingsCacheLimit, ratingsCacheSource, ratingsCacheScore, isRatingsCacheModalOpen]);


  // 8. Open Raw YAML Editor
  const handleOpenRawYaml = async (filename = "config.yml") => {
    try {
      const targetName = typeof filename === "string" ? filename : "config.yml";
      setSelectedYamlFile(targetName);
      setYamlError(null);
      const res = await fetch(`/api/dynamic-overlays/config-content?filename=${encodeURIComponent(targetName)}`);
      const data = await res.json();
      if (data.success) {
        setRawYamlContent(data.content || "");
        setIsRawYamlOpen(true);
      } else {
        showToast(data.error || `Failed to load ${targetName}`, "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to fetch YAML content", "error");
    }
  };

  // 9. Save Raw YAML
  const handleSaveRawYaml = async () => {
    try {
      setIsSavingYaml(true);
      setYamlError(null);
      const res = await fetch("/api/dynamic-overlays/config-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: selectedYamlFile, content: rawYamlContent })
      });
      const data = await res.json();
      if (data.success) {
        showToast(t("dynamicOverlays.yamlSaved", `${selectedYamlFile} saved successfully! Backup created.`), "success");
        setIsRawYamlOpen(false);
        await fetchAllData();
      } else {
        setYamlError(data.error || "Failed saving YAML");
      }
    } catch (err) {
      console.error(err);
      setYamlError("Network error while saving YAML");
    } finally {
      setIsSavingYaml(false);
    }
  };

  // 10. Remove Rule from Library
  const handleRemoveOverlay = async (libraryName, overlayIndex, overlayName) => {
    if (!window.confirm(`Are you sure you want to remove overlay '${overlayName}' from '${libraryName}'?`)) {
      return;
    }
    try {
      const res = await fetch("/api/dynamic-overlays/rules/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ library_name: libraryName, overlay_index: overlayIndex })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Removed overlay from ${libraryName}.`, "success");
        if (data.scan) setScanData(data.scan);
        if (data.config?.libraries) applySyncedVisualConfig(data.config);
        else await fetchVisualConfig();
        setPreviewTimestamp(Date.now());
      } else {
        showToast(data.error || "Failed to remove overlay", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error removing overlay rule", "error");
    }
  };

  // 11. Add Rule to Library
  const handleAddOverlay = async () => {
    if (!addOverlayModal?.libraryName) return;
    if (newOverlayType === "custom_image") {
      if (customImageMode === "upload" && !customImageFile) {
        showToast(t("dynamicOverlays.customImage.missingUploadError", "Please choose an image file to upload."), "error");
        return;
      }
      if (customImageMode === "existing" && !customExistingSelection) {
        showToast(t("dynamicOverlays.customImage.missingExistingError", "Please choose an existing image."), "error");
        return;
      }
      const cornerMap = {
        "top-left": ["left", "top"],
        "top-right": ["right", "top"],
        "bottom-left": ["left", "bottom"],
        "bottom-right": ["right", "bottom"],
        "center": ["center", "center"],
      };
      const [hAlign, vAlign] = cornerMap[customCorner] || ["left", "top"];
      try {
        setIsAddingOverlay(true);
        const formData = new FormData();
        formData.append("library_name", addOverlayModal.libraryName);
        if (customImageMode === "upload" && customImageFile) {
          formData.append("file", customImageFile);
        } else {
          const splitIdx = customExistingSelection.indexOf(":");
          const existingSource = splitIdx >= 0 ? customExistingSelection.slice(0, splitIdx) : "";
          const existingImage = splitIdx >= 0 ? customExistingSelection.slice(splitIdx + 1) : "";
          formData.append("existing_source", existingSource);
          formData.append("existing_image", existingImage);
        }
        if (customOverlayLabel.trim()) formData.append("overlay_name", customOverlayLabel.trim());
        formData.append("builder_level", newOverlayLevel);
        formData.append("artwork_type", customArtworkType || "poster");
        formData.append("horizontal_align", hAlign);
        formData.append("vertical_align", vAlign);
        formData.append("horizontal_offset", String(parseInt(customOffsetX, 10) || 0));
        formData.append("vertical_offset", String(parseInt(customOffsetY, 10) || 0));
        if (customPlacementMode === "badge" && customScaleWidth.trim()) {
          const parsedWidth = parseInt(customScaleWidth.trim(), 10);
          if (Number.isFinite(parsedWidth) && parsedWidth > 0) {
            formData.append("scale_width", String(parsedWidth));
          }
        }
        formData.append("fit_full_canvas", customPlacementMode === "full_canvas" ? "true" : "false");

        const res = await fetch("/api/dynamic-overlays/rules/add-custom-image", {
          method: "POST",
          body: formData,
        });
        const data = await res.json();
        if (res.ok && data.success) {
          showToast(
            t("dynamicOverlays.customImage.addedToast", "Added custom image '{{name}}' to {{library}}!", {
              name: data.overlay_key || data.image_file || "custom",
              library: addOverlayModal.libraryName,
            }),
            "success"
          );
          setAddOverlayModal(null);
          if (data.scan) setScanData(data.scan);
          if (data.config?.libraries) applySyncedVisualConfig(data.config);
          else await fetchVisualConfig();
        } else {
          showToast(
            data.detail || data.error || t("dynamicOverlays.customImage.addFailed", "Failed to add custom image overlay."),
            "error"
          );
        }
      } catch (err) {
        console.error(err);
        showToast(t("dynamicOverlays.customImage.addFailed", "Failed to add custom image overlay."), "error");
      } finally {
        setIsAddingOverlay(false);
      }
      return;
    }

    try {
      setIsAddingOverlay(true);
      const variables = {};
      if (newOverlayLevel) variables.builder_level = newOverlayLevel;

      const res = await fetch("/api/dynamic-overlays/rules/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          library_name: addOverlayModal.libraryName,
          overlay_type: newOverlayType,
          overlay_name: newOverlayName,
          template_variables: variables
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Added ${newOverlayName} to ${addOverlayModal.libraryName}!`, "success");
        setAddOverlayModal(null);
        if (data.scan) setScanData(data.scan);
        if (data.config?.libraries) applySyncedVisualConfig(data.config);
        else await fetchVisualConfig();
        setPreviewTimestamp(Date.now());
      } else {
        showToast(data.error || "Failed to add overlay", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error adding overlay", "error");
    } finally {
      setIsAddingOverlay(false);
    }
  };

  // 12. Add Library Handler
  const handleAddLibrary = async () => {
    if (!newLibraryName.trim()) return;
    try {
      setIsAddingLibrary(true);
      const res = await fetch("/api/dynamic-overlays/libraries/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ library_name: newLibraryName.trim() })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Added library '${newLibraryName.trim()}' to config.yml!`, "success");
        setIsAddLibraryOpen(false);
        setNewLibraryName("");
        if (data.scan) setScanData(data.scan);
        if (data.config?.libraries) applySyncedVisualConfig(data.config);
        else await fetchVisualConfig();
      } else {
        showToast(data.error || "Failed to add library", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error adding library", "error");
    } finally {
      setIsAddingLibrary(false);
    }
  };

  // 13. Remove Library Handlers (Themed Modal & Multi-Removal)
  const handleOpenRemoveLibrary = (libraryName) => {
    setRemoveLibraryModal({
      isOpen: true,
      librariesToRemove: [libraryName]
    });
  };

  const handleOpenBatchRemoveLibraries = () => {
    if (!selectedLibraries.length) return;
    setRemoveLibraryModal({
      isOpen: true,
      librariesToRemove: [...selectedLibraries]
    });
  };

  const handleConfirmRemoveLibraries = async () => {
    const toRemove = removeLibraryModal.librariesToRemove || [];
    if (!toRemove.length) return;

    setIsRemovingLibraries(true);
    try {
      const res = await fetch("/api/dynamic-overlays/libraries/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ library_names: toRemove })
      });
      const data = await res.json();
      if (data.success) {
        const count = data.removed_count || toRemove.length;
        showToast(
          count === 1
            ? `Removed library section '${toRemove[0]}'.`
            : `Removed ${count} library sections.`,
          "success"
        );
        setSelectedLibraries(prev => prev.filter(name => !toRemove.includes(name)));
        setRemoveLibraryModal({ isOpen: false, librariesToRemove: [] });
        if (data.scan) setScanData(data.scan);
        if (data.config?.libraries) applySyncedVisualConfig(data.config);
        else await fetchVisualConfig();
      } else {
        showToast(data.error || "Failed to remove library section(s)", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error removing library section(s)", "error");
    } finally {
      setIsRemovingLibraries(false);
    }
  };

  // 14. Open Edit Variables (prefills visual & json states)
  const handleOpenEditVariables = (libName, oIdx, ov) => {
    setEditVariablesModal({
      libraryName: libName,
      overlayIndex: oIdx,
      overlay: ov
    });
    setEditVariablesTab("visual");
    const vars = { ...ov.template_defaults, ...ov.variables };
    setEditVariablesJson(JSON.stringify(ov.variables || {}, null, 2));
    setTemplateVariableErrors({});
    const parseBoolVar = (val) => {
      if (typeof val === "boolean") return val;
      if (val === 1 || String(val).trim().toLowerCase() === "true") return true;
      if (val === 0 || String(val).trim().toLowerCase() === "false") return false;
      return null;
    };
    const useAllStatus = parseBoolVar(vars.use_all);
    const fallbackStatusColor = String(vars.font_color || "").trim();
    const initStatusStates = {};
    const initStatusColors = {};
    const initStatusTexts = {};
    for (const meta of STATUS_STATE_META) {
      const explicitUse = parseBoolVar(vars[`use_${meta.key}`]);
      initStatusStates[meta.key] = explicitUse !== null ? explicitUse : (useAllStatus !== null ? useAllStatus : true);
      initStatusColors[meta.key] = String(vars[`font_color_${meta.key}`] || "").trim() || fallbackStatusColor || meta.defaultColor;
      initStatusTexts[meta.key] = String(vars[`text_${meta.key}`] || "");
    }
    const normalizedFont = normalizeFontFilename(vars.font);
    visualVariableBaseline.current = templateVisualValues(ov.name, {
      level: vars.builder_level || "", artworkType: vars.artwork_type || "both",
      hAlign: vars.horizontal_align || vars.horizontal_position || "center",
      vAlign: vars.vertical_align || vars.vertical_position || "bottom",
      hOffset: vars.horizontal_offset !== undefined ? String(vars.horizontal_offset) : "0",
      vOffset: vars.vertical_offset !== undefined ? String(vars.vertical_offset) : "0",
      backColor: vars.back_color || "#00000000", font: normalizedFont,
      fontSize: vars.font_size !== undefined && vars.font_size !== null ? String(vars.font_size) : "",
      fontColor: vars.font_color || "", languages: Array.isArray(vars.languages) ? vars.languages.join(", ") : "de, en, ja",
      useSubtitles: vars.use_subtitles === true || vars.use_subtitles === "true",
      flagStyle: vars.style || "round",
      statusStates: initStatusStates,
      statusColors: initStatusColors,
      statusTexts: initStatusTexts,
    });
    setVisualLevel(vars.builder_level || "");
    setVisualArtworkType(vars.artwork_type || "both");
    setVisualHAlign(vars.horizontal_align || vars.horizontal_position || "center");
    setVisualVAlign(vars.vertical_align || vars.vertical_position || "bottom");
    setVisualHOffset(vars.horizontal_offset !== undefined ? String(vars.horizontal_offset) : "0");
    setVisualVOffset(vars.vertical_offset !== undefined ? String(vars.vertical_offset) : "0");
    setVisualBackColor(vars.back_color || "#00000000");
    setVisualLanguages(Array.isArray(vars.languages) ? vars.languages.join(", ") : "de, en, ja");
    setVisualUseSubtitles(vars.use_subtitles === true || vars.use_subtitles === "true");
    setVisualFlagStyle(vars.style || ov.template_defaults?.style || "round");
    setVisualStatusStates(initStatusStates);
    setVisualStatusColors(initStatusColors);
    setVisualStatusTexts(initStatusTexts);
    setVisualFont(normalizedFont);
    setVisualFontSize(vars.font_size !== undefined && vars.font_size !== null ? String(vars.font_size) : "");
    setVisualFontColor(vars.font_color || "");
  };

  const getEditedTemplateVariables = () => {
      const finalVariables = JSON.parse(editVariablesJson);
      if (!finalVariables || Array.isArray(finalVariables) || typeof finalVariables !== "object") throw new Error("Variables must be a JSON object");
      if (editVariablesTab === "visual") {
        const values = templateVisualValues(editVariablesModal.overlay.name, {
          level: visualLevel, artworkType: visualArtworkType, hAlign: visualHAlign, vAlign: visualVAlign,
          hOffset: visualHOffset, vOffset: visualVOffset, backColor: visualBackColor,
          font: visualFont, fontSize: visualFontSize, fontColor: visualFontColor,
          languages: visualLanguages, useSubtitles: visualUseSubtitles, flagStyle: visualFlagStyle,
          statusStates: visualStatusStates, statusColors: visualStatusColors, statusTexts: visualStatusTexts,
        });
        for (const [key, value] of Object.entries(values)) {
          if (JSON.stringify(value) === JSON.stringify(visualVariableBaseline.current[key])) continue;
          if (value === undefined) delete finalVariables[key];
          else finalVariables[key] = value;
          if (key === "horizontal_align" && "horizontal_position" in finalVariables) finalVariables.horizontal_position = value;
          if (key === "vertical_align" && "vertical_position" in finalVariables) finalVariables.vertical_position = value;
        }
        if (String(editVariablesModal.overlay.name || "").toLowerCase().includes("status")) {
          delete finalVariables.font_color;
          delete finalVariables.text;
          const useAllRaw = finalVariables.use_all;
          const isUseAllFalse = useAllRaw === false || String(useAllRaw).trim().toLowerCase() === "false";
          for (const meta of STATUS_STATE_META) {
            if (isUseAllFalse && visualStatusStates[meta.key] !== false) {
              finalVariables[`use_${meta.key}`] = true;
            }
          }
        }
      }
      return finalVariables;
  };

  // 15. Save Edited Variables
  const handleSaveVariables = async () => {
    if (!editVariablesModal || (editVariablesTab === "visual" && Object.values(templateVariableErrors).some(Boolean))) return;
    try {
      const finalVariables = getEditedTemplateVariables();
      setIsSavingVariables(true);
      const res = await fetch("/api/dynamic-overlays/rules/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          library_name: editVariablesModal.libraryName,
          overlay_index: editVariablesModal.overlayIndex,
          template_variables: finalVariables
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast("Updated template variables!", "success");
        setEditVariablesModal(null);
        if (data.scan) setScanData(data.scan);
        if (data.config?.libraries) applySyncedVisualConfig(data.config);
        else await fetchVisualConfig();
        setPreviewTimestamp(Date.now());
      } else {
        showToast(data.error || "Failed updating variables", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error saving variables", "error");
    } finally {
      setIsSavingVariables(false);
    }
  };

  // 16. Drag-and-drop Layout Handlers
  const dragInfo = useRef(null);
  const previewDebounceTimer = useRef(null);

  const triggerPreviewRefresh = (delay = 300) => {
    if (previewDebounceTimer.current) {
      clearTimeout(previewDebounceTimer.current);
    }
    if (delay === 0) {
      setPreviewTimestamp(Date.now());
    } else {
      previewDebounceTimer.current = setTimeout(() => {
        setPreviewTimestamp(Date.now());
      }, delay);
    }
  };

  const handleOffsetChange = (itemKey, updatedOffset, isImmediate = false) => {
    setOffsets(prev => ({
      ...prev,
      [itemKey]: updatedOffset
    }));

    setVisualConfig(prev => {
      const activeLib = selectedSaveLibrary || selectedVisualLib;
      if (!prev?.libraries?.[activeLib]?.badges) return prev;
      const nextLibs = { ...prev.libraries };
      const curLib = { ...nextLibs[activeLib] };
      const curBadges = { ...curLib.badges };
      const badgeKeyMap = {
        rating: curBadges.critic_rating?.enabled ? "critic_rating" : "rating",
        runtime: "runtime",
        status: "status",
        resolution: "resolution",
        languages: "audio_languages",
        network: "network",
        anime: "anime",
        age_rating: "age_rating",
        audio_codec: "audio_codec",
        video_format: "video_format"
      };
      const targetBadge = badgeKeyMap[itemKey] || itemKey;
      if (curBadges[targetBadge]) {
        curBadges[targetBadge] = {
          ...curBadges[targetBadge],
          offset_x: updatedOffset.x,
          offset_y: updatedOffset.y,
          position: `${updatedOffset.valign || "bottom"}-${updatedOffset.align || "center"}`,
          ...(itemKey === "resolution" ? {
            mode: updatedOffset.mode || (updatedOffset.banner_4k ? "banner" : "corner_badge"),
            banner_4k: updatedOffset.mode === "banner" || Boolean(updatedOffset.banner_4k),
            ...(updatedOffset.back_color !== undefined ? { back_color: updatedOffset.back_color } : {}),
            ...(updatedOffset.back_radius !== undefined ? { back_radius: updatedOffset.back_radius } : {}),
            ...(updatedOffset.back_width !== undefined ? { back_width: updatedOffset.back_width } : {}),
            ...(updatedOffset.back_height !== undefined ? { back_height: updatedOffset.back_height } : {})
          } : {}),
          ...(itemKey === "runtime" && updatedOffset.font_size ? {
            font_size: updatedOffset.font_size
          } : {})
        };
        curLib.badges = curBadges;
        nextLibs[activeLib] = curLib;
        return { ...prev, libraries: nextLibs };
      }
      return prev;
    });

    triggerPreviewRefresh(isImmediate ? 0 : 350);
  };

  const handleFormatChange = (newFormat) => {
    syncPreviewWithLibraryAndFormat(selectedSaveLibrary, newFormat, visualConfig);
  };

  const handlePointerDown = (item, e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}

    if (canvasRef.current) {
      const canvasRect = canvasRef.current.getBoundingClientRect();
      const elemRect = e.currentTarget.getBoundingClientRect();
      const isLandscape = isLandscapeFormat(previewTemplate);
      const canvasW = isLandscape ? 1920 : 1000;
      const canvasH = isLandscape ? 1080 : 1500;

      const elemW = (elemRect.width / canvasRect.width) * canvasW;
      const elemH = (elemRect.height / canvasRect.height) * canvasH;

      const grabX = ((e.clientX - elemRect.left) / canvasRect.width) * canvasW;
      const grabY = ((e.clientY - elemRect.top) / canvasRect.height) * canvasH;

      dragInfo.current = {
        item,
        pointerId: e.pointerId,
        elemW,
        elemH,
        grabX,
        grabY,
        canvasW,
        canvasH
      };
    }
    setDraggingItem(item);
  };

  const handlePointerMove = (e) => {
    if (!draggingItem || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const isLandscape = isLandscapeFormat(previewTemplate);
    const canvasW = isLandscape ? 1920 : 1000;
    const canvasH = isLandscape ? 1080 : 1500;

    const clampClientX = Math.max(rect.left, Math.min(rect.right, e.clientX));
    const clampClientY = Math.max(rect.top, Math.min(rect.bottom, e.clientY));

    const nativeX = ((clampClientX - rect.left) / rect.width) * canvasW;
    const nativeY = ((clampClientY - rect.top) / rect.height) * canvasH;

    let elemW = 200;
    let elemH = 70;
    let grabX = 100;
    let grabY = 35;

    if (dragInfo.current) {
      elemW = dragInfo.current.elemW;
      elemH = dragInfo.current.elemH;
      grabX = dragInfo.current.grabX;
      grabY = dragInfo.current.grabY;
    } else {
      const dims = (isLandscape ? BADGE_DIMS.landscape : BADGE_DIMS.portrait)[draggingItem] || { w: 200, h: 70 };
      elemW = dims.w;
      elemH = dims.h;
      grabX = dims.w / 2;
      grabY = dims.h / 2;
    }

    let elemLeft = nativeX - grabX;
    let elemTop = nativeY - grabY;

    elemLeft = Math.max(0, Math.min(canvasW - elemW, elemLeft));
    elemTop = Math.max(0, Math.min(canvasH - elemH, elemTop));

    let elemCenterX = elemLeft + elemW / 2;
    let elemCenterY = elemTop + elemH / 2;

    const snapIndicators = [];
    if (snapToGuides && guideMode !== "off") {
      const snapThreshold = 14;

      // 1. Collect target snap lines from OTHER active badges
      const otherBadges = getActiveBadges().filter(k => k !== draggingItem);
      const xTargets = [];
      const yTargets = [];

      for (const ok of otherBadges) {
        const ob = getBadgeBounds(ok);
        const oname = BADGE_NAMES[ok] || ok;
        // Y alignments:
        yTargets.push({ pos: ob.bottom, label: `${oname} (Bottom)` });
        yTargets.push({ pos: ob.top, label: `${oname} (Top)` });
        yTargets.push({ pos: ob.cy, label: `${oname} (Center)` });

        // X alignments:
        xTargets.push({ pos: ob.left, label: `${oname} (Left)` });
        xTargets.push({ pos: ob.right, label: `${oname} (Right)` });
        xTargets.push({ pos: ob.cx, label: `${oname} (Center)` });
      }

      // Also snap to Canvas Centerlines
      xTargets.push({ pos: canvasW * 0.5, label: "Canvas Center X" });
      yTargets.push({ pos: canvasH * 0.5, label: "Canvas Center Y" });

      // Check Y snapping (bottom-to-bottom, top-to-top, center-to-center)
      for (const t of yTargets) {
        // Bottom-to-Target snap
        if (Math.abs(elemTop + elemH - t.pos) < snapThreshold) {
          elemTop = t.pos - elemH;
          elemCenterY = elemTop + elemH / 2;
          snapIndicators.push({ type: "y", pos: (t.pos / canvasH) * 100, label: t.label });
          break;
        }
        // Top-to-Target snap
        if (Math.abs(elemTop - t.pos) < snapThreshold) {
          elemTop = t.pos;
          elemCenterY = elemTop + elemH / 2;
          snapIndicators.push({ type: "y", pos: (t.pos / canvasH) * 100, label: t.label });
          break;
        }
        // Center-to-Target snap
        if (Math.abs(elemCenterY - t.pos) < snapThreshold) {
          elemTop = t.pos - elemH / 2;
          elemCenterY = t.pos;
          snapIndicators.push({ type: "y", pos: (t.pos / canvasH) * 100, label: t.label });
          break;
        }
      }

      // Check X snapping (center-to-center, left-to-left, right-to-right)
      for (const t of xTargets) {
        // Center-to-Target snap
        if (Math.abs(elemCenterX - t.pos) < snapThreshold) {
          elemLeft = t.pos - elemW / 2;
          elemCenterX = t.pos;
          snapIndicators.push({ type: "x", pos: (t.pos / canvasW) * 100, label: t.label });
          break;
        }
        // Left-to-Target snap
        if (Math.abs(elemLeft - t.pos) < snapThreshold) {
          elemLeft = t.pos;
          elemCenterX = elemLeft + elemW / 2;
          snapIndicators.push({ type: "x", pos: (t.pos / canvasW) * 100, label: t.label });
          break;
        }
        // Right-to-Target snap
        if (Math.abs(elemLeft + elemW - t.pos) < snapThreshold) {
          elemLeft = t.pos - elemW;
          elemCenterX = elemLeft + elemW / 2;
          snapIndicators.push({ type: "x", pos: (t.pos / canvasW) * 100, label: t.label });
          break;
        }
      }
    }
    setActiveSnapGuides(snapIndicators);;

    let hAlign = "center";
    let ho = 0;
    if (elemCenterX < canvasW * 0.35) {
      hAlign = "left";
      ho = Math.max(0, Math.round(elemLeft));
    } else if (elemCenterX > canvasW * 0.65) {
      hAlign = "right";
      ho = Math.max(0, Math.round(canvasW - elemW - elemLeft));
    } else {
      hAlign = "center";
      ho = Math.round(elemCenterX - canvasW / 2);
    }

    let vAlign = "center";
    let vo = 0;
    if (elemCenterY < canvasH * 0.35) {
      vAlign = "top";
      vo = Math.max(0, Math.round(elemTop));
    } else if (elemCenterY > canvasH * 0.65) {
      vAlign = "bottom";
      vo = Math.max(0, Math.round(canvasH - elemH - elemTop));
    } else {
      vAlign = "center";
      vo = Math.round(elemCenterY - canvasH / 2);
    }

    const sprite = previewSprites?.sprites.find((item) => item.key === draggingItem);
    if (sprite) {
      hAlign = sprite.placement.align;
      vAlign = sprite.placement.valign;
      const corrected = getPreviewSpriteOffset(sprite, elemLeft, elemTop, hAlign, vAlign, canvasW, canvasH);
      ho = corrected.x;
      vo = corrected.y;
    }

    setOffsets(prev => ({
      ...prev,
      [draggingItem]: {
        ...prev[draggingItem],
        x: ho,
        y: vo,
        align: hAlign,
        valign: vAlign
      }
    }));
  };

  const handlePointerUp = (e) => {
    setActiveSnapGuides([]);
    if (draggingItem) {
      if (dragInfo.current?.pointerId !== undefined && e?.currentTarget?.releasePointerCapture) {
        try {
          e.currentTarget.releasePointerCapture(dragInfo.current.pointerId);
        } catch (_) {}
      }
      const draggedKey = draggingItem;
      const currentOffset = offsets[draggedKey];
      if (currentOffset) {
        setVisualConfig(prev => {
          const activeLib = selectedSaveLibrary || selectedVisualLib;
          if (!prev?.libraries?.[activeLib]?.badges) return prev;
          const nextLibs = { ...prev.libraries };
          const curLib = { ...nextLibs[activeLib] };
          const curBadges = { ...curLib.badges };
          const badgeKeyMap = {
            rating: curBadges.critic_rating?.enabled ? "critic_rating" : "rating",
            runtime: "runtime",
            status: "status",
            resolution: "resolution",
            languages: "audio_languages",
            network: "network",
            anime: "anime",
            age_rating: "age_rating",
            audio_codec: "audio_codec",
            video_format: "video_format"
          };
          const targetBadge = badgeKeyMap[draggedKey] || draggedKey;
          if (curBadges[targetBadge]) {
            curBadges[targetBadge] = {
              ...curBadges[targetBadge],
              offset_x: currentOffset.x,
              offset_y: currentOffset.y,
              position: `${currentOffset.valign || "bottom"}-${currentOffset.align || "center"}`,
              ...(draggedKey === "resolution" ? {
                mode: currentOffset.mode || (currentOffset.banner_4k ? "banner" : "corner_badge"),
                banner_4k: currentOffset.mode === "banner" || Boolean(currentOffset.banner_4k),
                back_color: currentOffset.back_color,
                back_radius: currentOffset.back_radius,
                back_width: currentOffset.back_width,
                back_height: currentOffset.back_height
              } : {}),
              ...(draggedKey === "runtime" && currentOffset.font_size ? {
                font_size: currentOffset.font_size
              } : {})
            };
            curLib.badges = curBadges;
            nextLibs[activeLib] = curLib;
            return { ...prev, libraries: nextLibs };
          }
          return prev;
        });
      }
      setDraggingItem(null);
      dragInfo.current = null;
      setPreviewTimestamp(Date.now());
    }
  };

  const processUploadedFile = async (file) => {
    if (!file || !file.type.startsWith("image/")) {
      showError("Please upload a valid image file (PNG, JPG, or WebP).");
      return;
    }

    // 1. Instant local preview
    // Uploaded artwork is usually a finished asset that already carries the overlay and border.
    setApplyAssetOverlay(false);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target.result;
      setCustomImages((prev) => ({
        ...prev,
        [previewTemplate]: {
          ...(prev[previewTemplate] || {}),
          dataUrl,
          filename: file.name
        }
      }));
    };
    reader.readAsDataURL(file);

    // 2. Upload to server so Pillow backend can composite over it
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("template_type", previewTemplate);

      const res = await fetch("/api/dynamic-overlays/upload-preview-image", {
        method: "POST",
        body: formData
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCustomImages((prev) => ({
          ...prev,
          [previewTemplate]: {
            dataUrl: prev[previewTemplate]?.dataUrl || data.url,
            filename: data.filename || file.name,
            previewImageId: data.preview_image_id,
            width: data.width,
            height: data.height
          }
        }));
        setPreviewTimestamp(Date.now());
        showSuccess(`Loaded test artwork '${file.name}' for ${previewTemplate.replace('_', ' ')}!`);
      } else {
        showError(data.error || "Failed uploading test image to server.");
      }
    } catch (err) {
      console.error("Upload test image error:", err);
      showError("Error uploading test image: " + (err.message || String(err)));
    }
  };

  const handleRemoveCustomImage = async () => {
    const current = customImages[previewTemplate];
    if (current?.previewImageId) {
      try {
        await fetch(`/api/dynamic-overlays/custom-preview-image/${current.previewImageId}`, {
          method: "DELETE"
        });
      } catch (e) {}
    }
    setCustomImages((prev) => {
      const next = { ...prev };
      delete next[previewTemplate];
      return next;
    });
    setApplyAssetOverlay(true);
    setPreviewTimestamp(Date.now());
    showSuccess("Reverted to standard sample artwork.");
  };

  const handleCanvasDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer?.types?.includes("Files")) {
      setIsDraggingFile(true);
    }
  };

  const handleCanvasDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
  };

  const handleCanvasDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      processUploadedFile(files[0]);
    }
  };

  const handleSaveLayout = async () => {
    let libName = selectedSaveLibrary || selectedVisualLib;
    if (libName === "__NEW__" || !libName) {
      libName = newLibraryName.trim();
    }
    if (!libName && Object.keys(libraries).length > 0) {
      const isTvFormat = previewTemplate.startsWith("show_") || previewTemplate.startsWith("season_") || previewTemplate === "episode_card";
      const matching = Object.keys(libraries).filter(l => {
        const isTv = l.toLowerCase().includes("tv") || l.toLowerCase().includes("show") || l.toLowerCase().includes("series");
        return isTvFormat ? isTv : !isTv;
      });
      libName = matching[0] || Object.keys(libraries)[0];
    }
    if (!libName) {
      showError("Please enter or select a library name to save layout coordinates.");
      return;
    }
    try {
      setIsSavingLayout(true);
      const layoutPayload = {};
      const curLibForSave = visualConfig?.libraries?.[libName];
      const curBadgesForSave = curLibForSave?.badges || {};
      const scopedBadgesForSave = curLibForSave ? getConfiguredPreviewBadges(curLibForSave, previewTemplate) : null;
      layoutPayload.asset_overrides = curLibForSave?.asset_overrides || {};
      const isCriticRatingEnabled = previewRatingMode === "providers";
      const isRatingEnabled = Boolean(previewRating && previewRating !== "Off");
      const criticInScope = !curBadgesForSave?.critic_rating?.enabled || Boolean(scopedBadgesForSave?.critic_rating?.preview_scope_matches);
      const singleInScope = !curBadgesForSave?.rating?.enabled || Boolean(scopedBadgesForSave?.rating?.preview_scope_matches);

      if (isRatingEnabled && isCriticRatingEnabled) {
        layoutPayload.ratings = {
          enabled: true,
          ...previewRatingOptions,
          horizontal_offset: offsets.rating.x,
          vertical_offset: offsets.rating.y,
          horizontal_align: offsets.rating.align,
          vertical_align: offsets.rating.valign,
          ...(offsets.rating.font_size ? { font_size: offsets.rating.font_size } : {}),
          ...(offsets.rating.font ? { font: offsets.rating.font } : {})
        };
      } else if (criticInScope) {
        // Never append default: ratings if Critic Scores are not enabled! Explicitly remove any orphan rules.
        layoutPayload.ratings = null;
      }

      if (isRatingEnabled && !isCriticRatingEnabled) {
        // Single audience rating badge coordinates (applied to overlays_movies.yml / overlays_tv.yml)
        layoutPayload.rating = {
          enabled: true,
          theme: previewRatingOptions.theme,
          horizontal_offset: offsets.rating.x,
          vertical_offset: offsets.rating.y,
          horizontal_align: offsets.rating.align,
          vertical_align: offsets.rating.valign,
          ...(offsets.rating.font_size ? { font_size: offsets.rating.font_size } : {}),
          ...(offsets.rating.font ? { font: offsets.rating.font } : {})
        };
      } else if (singleInScope) {
        layoutPayload.rating = null;
      }
      if (previewRuntime && previewRuntime !== "Off") {
        const isLandscape = isLandscapeFormat(previewTemplate);
        layoutPayload.runtimes = {
          horizontal_offset: offsets.runtime.x,
          vertical_offset: offsets.runtime.y,
          horizontal_align: offsets.runtime.align,
          vertical_align: offsets.runtime.valign,
          font_size: Number(offsets.runtime.font_size) || (isLandscape ? 52 : 40),
          text: previewRuntimePrefix,
          format: previewRuntimeFormat,
          ...(offsets.runtime.font ? { font: offsets.runtime.font } : {})
        };
      }
      if (previewStatus && previewStatus !== "Off") {
        const activeStateKey = normalizeStatusStateKey(previewStatus);
        const effectiveStatusColors = {
          ...DEFAULT_STATUS_COLORS,
          ...previewStatusColors,
          ...(activeStateKey && previewStatusColor ? { [activeStateKey]: previewStatusColor } : {}),
        };
        layoutPayload.status = {
          horizontal_offset: offsets.status.x,
          vertical_offset: offsets.status.y,
          horizontal_align: offsets.status.align,
          vertical_align: offsets.status.valign,
          font_color_airing: effectiveStatusColors.airing,
          font_color_returning: effectiveStatusColors.returning,
          font_color_ended: effectiveStatusColors.ended,
          font_color_canceled: effectiveStatusColors.canceled,
          ...(offsets.status.font_size ? { font_size: offsets.status.font_size } : {}),
          ...(offsets.status.font ? { font: offsets.status.font } : {})
        };
      }
      if (previewResolution && previewResolution !== "None" && (!configuredPreviewBadges || configuredPreviewBadges.resolution?.enabled)) {
        const isLandscape = isLandscapeFormat(previewTemplate);
        const isBanner = !isLandscape && (offsets.resolution?.mode || resolutionMode) === "banner";
        layoutPayload.resolution = isBanner
          ? {
            mode: "banner",
            horizontal_offset: 0,
            vertical_offset: 0,
            horizontal_align: "center",
            vertical_align: "top",
            banner_4k: true
          }
          : {
            mode: "corner_badge",
            horizontal_offset: offsets.resolution?.x ?? 15,
            vertical_offset: offsets.resolution?.y ?? 15,
            horizontal_align: offsets.resolution?.align || "left",
            vertical_align: offsets.resolution?.valign || "top",
            banner_4k: false,
            back_color: offsets.resolution?.back_color ?? "#00000099",
            back_radius: offsets.resolution?.back_radius !== undefined ? Number(offsets.resolution.back_radius) : 15,
            back_width: offsets.resolution?.back_width ? Number(offsets.resolution.back_width) : (isLandscape ? 260 : 245),
            back_height: offsets.resolution?.back_height ? Number(offsets.resolution.back_height) : (isLandscape ? 85 : 95)
          };
      }
      if (previewLanguages && previewLanguages !== "Off") {
        layoutPayload.languages = {
          languages: previewLanguages.split(",").map(code => code.trim()).filter(Boolean),
          overlay_limit: effectivePreviewLanguageLimit,
          style: previewLanguageStyle,
          hide_text: !previewLanguageLabels,
          horizontal_offset: offsets.languages?.x ?? 30,
          vertical_offset: offsets.languages?.y ?? 35,
          horizontal_align: offsets.languages?.align ?? "left",
          vertical_align: offsets.languages?.valign ?? "bottom",
          ...(offsets.languages?.font_size ? { font_size: offsets.languages.font_size } : {}),
          ...(offsets.languages?.font ? { font: offsets.languages.font } : {})
        };
      }
      for (const [key, enabled] of [["subtitle_languages", previewSubtitles], ["aspect", previewAspect], ["studio", previewStudio], ["streaming", previewStreaming]]) {
        if (!enabled) continue;
        const position = offsets[key];
        layoutPayload[key] = {
          horizontal_offset: position?.x ?? 0,
          vertical_offset: position?.y ?? 0,
          horizontal_align: position?.align || "center",
          vertical_align: position?.valign || "bottom",
          ...(key === "subtitle_languages" ? { use_subtitles: true, style: previewSubtitleStyle, languages: previewSubtitles.split(",").map(code => code.trim()).filter(Boolean), hide_text: !previewSubtitleLabels } : {}),
          ...(key === "streaming" ? previewStreamingOptions : {})
        };
      }
      if (previewRibbon) {
        layoutPayload.ribbon = {
          horizontal_offset: offsets.ribbon?.x ?? 0,
          vertical_offset: offsets.ribbon?.y ?? 0,
          horizontal_align: offsets.ribbon?.align || "right",
          vertical_align: offsets.ribbon?.valign || "bottom",
          style: previewRibbonStyle || "yellow"
        };
      }
      if (previewMediastinger && !["show_poster", "season_poster", "episode_card", "titlecard"].includes(previewTemplate)) {
        const stingerBadge = curBadgesForSave?.mediastinger;
        layoutPayload.mediastinger = {
          horizontal_offset: offsets.mediastinger?.x ?? 15,
          vertical_offset: offsets.mediastinger?.y ?? 15,
          horizontal_align: offsets.mediastinger?.align || "right",
          vertical_align: offsets.mediastinger?.valign || "top",
          ...(stingerBadge?.back_color ? { back_color: stingerBadge.back_color } : {}),
          ...(stingerBadge?.back_width ? { back_width: Number(stingerBadge.back_width) } : {}),
          ...(stingerBadge?.back_height ? { back_height: Number(stingerBadge.back_height) } : {})
        };
      }
      if (previewNetwork && previewNetwork !== "Off") {
        layoutPayload.network = {
          horizontal_offset: offsets.network?.x ?? 25,
          vertical_offset: offsets.network?.y ?? 25,
          horizontal_align: offsets.network?.align ?? "right",
          vertical_align: offsets.network?.valign ?? "top"
        };
      }
      if (previewAnimeTag && previewAnimeTag !== "Off") {
        layoutPayload.anime = {
          horizontal_offset: offsets.anime?.x ?? 20,
          vertical_offset: offsets.anime?.y ?? 20,
          horizontal_align: offsets.anime?.align ?? "left",
          vertical_align: offsets.anime?.valign ?? "top",
          ...(offsets.anime?.font_size ? { font_size: offsets.anime.font_size } : {}),
          ...(offsets.anime?.font ? { font: offsets.anime.font } : {})
        };
      }
      if (previewAgeRating && previewAgeRating !== "Off") {
        const sourceName = previewAgeSource || "commonsense";
        layoutPayload[sourceName] = {
          horizontal_offset: offsets.age_rating?.x ?? 255,
          vertical_offset: offsets.age_rating?.y ?? 37,
          horizontal_align: offsets.age_rating?.align || "left",
          vertical_align: offsets.age_rating?.valign || "bottom",
          ...(offsets.age_rating?.font_size ? { font_size: offsets.age_rating.font_size } : {}),
          ...(offsets.age_rating?.font ? { font: offsets.age_rating.font } : {})
        };
      }
      if (previewAudioCodec && previewAudioCodec !== "Off") {
        layoutPayload.audio_codec = {
          style: previewAudioCodecStyle,
          horizontal_offset: offsets.audio_codec?.x ?? 30,
          vertical_offset: offsets.audio_codec?.y ?? 70,
          horizontal_align: offsets.audio_codec?.align || "right",
          vertical_align: offsets.audio_codec?.valign || "bottom"
        };
      }
      if (previewVideoFormat && previewVideoFormat !== "Off") {
        layoutPayload.video_format = {
          horizontal_offset: offsets.video_format?.x ?? 30,
          vertical_offset: offsets.video_format?.y ?? 30,
          horizontal_align: offsets.video_format?.align || "right",
          vertical_align: offsets.video_format?.valign || "top"
        };
      }

      const libMetaForSave = libraries?.[libName];
      const explicitTypeForSave = curLibForSave?.media_type || libMetaForSave?.media_type;
      const isTvForSave = explicitTypeForSave ? explicitTypeForSave === "show" : (isLandscapeFormat(previewTemplate) || previewTemplate.includes("show") || previewTemplate.includes("season"));
      const savedMediaType = explicitTypeForSave || (isTvForSave ? "show" : "movie");

      const res = await fetch("/api/dynamic-overlays/save-layout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          library_name: libName,
          layout: layoutPayload,
          target_format: previewTemplate,
          media_type: savedMediaType
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(`Saved overlay layout coordinates to '${libName}' in config.yml!`);
        setIsVisualDirty(false);
        if (data.scan) setScanData(data.scan);
        if (data.config && data.config.libraries) {
          applySyncedVisualConfig(data.config);
        } else {
          setVisualConfig(prev => {
            if (!prev?.libraries?.[libName]) return prev;
            const nextLibs = { ...prev.libraries };
            const cur = { ...nextLibs[libName] };
            const curBadges = { ...cur.badges };
            if (curBadges.audio_languages && offsets.languages) {
              curBadges.audio_languages = {
                ...curBadges.audio_languages,
                limit: effectivePreviewLanguageLimit,
                offset_x: offsets.languages.x,
                offset_y: offsets.languages.y,
                position: `${offsets.languages.valign || "bottom"}-${offsets.languages.align || "left"}`
              };
            }
            if (curBadges.runtime && offsets.runtime) {
              curBadges.runtime = {
                ...curBadges.runtime,
                offset_x: offsets.runtime.x,
                offset_y: offsets.runtime.y,
                position: `${offsets.runtime.valign || "bottom"}-${offsets.runtime.align || "center"}`,
                ...(offsets.runtime.font_size ? { font_size: offsets.runtime.font_size } : {})
              };
            }
            if (curBadges.resolution && offsets.resolution) {
              curBadges.resolution = {
                ...curBadges.resolution,
                offset_x: offsets.resolution.x,
                offset_y: offsets.resolution.y,
                position: `${offsets.resolution.valign || "top"}-${offsets.resolution.align || "left"}`,
                back_color: offsets.resolution.back_color || "#00000099",
                back_radius: offsets.resolution.back_radius !== undefined ? offsets.resolution.back_radius : 15,
                back_width: offsets.resolution.back_width || (isLandscapeFormat(previewTemplate) ? 260 : 245),
                back_height: offsets.resolution.back_height || (isLandscapeFormat(previewTemplate) ? 85 : 95)
              };
            }
            const scoreBadgeKey = curBadges.critic_rating?.enabled ? "critic_rating" : "rating";
            if (curBadges[scoreBadgeKey] && offsets.rating) {
              curBadges[scoreBadgeKey] = {
                ...curBadges[scoreBadgeKey],
                ...(scoreBadgeKey === "critic_rating" ? previewRatingOptions : {}),
                offset_x: offsets.rating.x,
                offset_y: offsets.rating.y,
                position: `${offsets.rating.valign || "bottom"}-${offsets.rating.align || "right"}`
              };
            }
            if (curBadges.audio_codec && offsets.audio_codec) {
              curBadges.audio_codec = {
                ...curBadges.audio_codec,
                offset_x: offsets.audio_codec.x,
                offset_y: offsets.audio_codec.y,
                position: `${offsets.audio_codec.valign || "bottom"}-${offsets.audio_codec.align || "right"}`
              };
            }
            if (curBadges.video_format && offsets.video_format) {
              curBadges.video_format = {
                ...curBadges.video_format,
                offset_x: offsets.video_format.x,
                offset_y: offsets.video_format.y,
                position: `${offsets.video_format.valign || "top"}-${offsets.video_format.align || "right"}`
              };
            }
            cur.badges = curBadges;
            nextLibs[libName] = cur;
            return { ...prev, libraries: nextLibs };
          });
        }
      } else {
        showError(data.detail || data.error || "Failed saving layout");
      }
    } catch (err) {
      console.error(err);
      showError("Error saving layout: " + (err.message || String(err)));
    } finally {
      setIsSavingLayout(false);
    }
  };

  const getAvailableFormats = (libName = selectedSaveLibrary, configOverride = null) => {
    const activeCfg = configOverride || visualConfig;
    const effectiveLib = libName || selectedSaveLibrary || selectedVisualLib || Object.keys(activeCfg?.libraries || {})[0];
    const curLib = activeCfg?.libraries?.[effectiveLib];
    const libMeta = libraries?.[effectiveLib];
    const explicitType = curLib?.media_type || libMeta?.media_type;
    const isTv = explicitType
      ? explicitType === "show"
      : (effectiveLib && (effectiveLib.toLowerCase().includes("tv") || effectiveLib.toLowerCase().includes("show") || effectiveLib.toLowerCase().includes("series")));

    return getAssetPreviewFormats(effectiveLib ? (isTv ? "show" : "movie") : undefined);
  };

  const libraryHasCustomYamlFiles = (lib) => Boolean(
    lib?.preserved_overlay_files?.some(
      (entry) => entry?.rule && typeof entry.rule.file === "string" && entry.rule.file.trim()
    )
  );

  const syncPreviewWithLibraryAndFormat = (libName, targetFormat, configOverride = null) => {
    setPreviewSprites(null);
    setRenderedPreviewUrl("");
    setSelectedSaveLibrary(libName);
    setPreviewTemplate(targetFormat);

    const isLandscape = isLandscapeFormat(targetFormat);
    const nextOffsets = { ...(isLandscape ? defaultLandscapeOffsets : defaultPortraitOffsets) };

    const activeCfg = configOverride || visualConfig;
    const curLib = activeCfg?.libraries?.[libName];
    if (!curLib) {
      setPreviewResolution("");
      setPreviewStatus("");
      setPreviewLanguages("");
      setPreviewSubtitles("");
      setPreviewAspect("");
      setPreviewStudio("");
      setPreviewStreaming("");
      setPreviewRibbon("");
      setPreviewMediastinger(false);
      setPreviewRuntime("");
      setPreviewRating("");
      setPreviewAgeRating("Off");
      setPreviewNetwork("");
      setPreviewAnimeTag("");
      setPreviewAudioCodec("");
      setPreviewVideoFormat("");
      setOffsets(nextOffsets);
      setPreviewTimestamp(Date.now());
      return;
    }

    const badges = getConfiguredPreviewBadges(curLib, targetFormat);
    const isTv = curLib.media_type === "show";

    const parsePos = (posStr, defAlign, defValign) => {
      if (!posStr) return { align: defAlign, valign: defValign };
      const parts = posStr.split("-");
      if (parts.length === 2) return { align: parts[1], valign: parts[0] };
      return { align: defAlign, valign: defValign };
    };

    // 1. RESOLUTION BADGE / 4K BANNER
    // Landscape formats (Titlecards, Backdrops) NEVER use top banner ribbons!
    const tierToPreviewLabel = { "4k": "4K", "1080p": "1080p", "720p": "720p", "576p": "576p", "480p": "480p" };
    const firstEnabledRes = Array.isArray(badges.resolution?.tiers) && badges.resolution.tiers.length > 0
      ? (tierToPreviewLabel[String(badges.resolution.tiers[0]).toLowerCase()] || "4K")
      : "4K";
    const isResBanner = !isLandscape && (
      badges.resolution?.mode === "banner" ||
      badges.resolution?.mode === "ribbon" ||
      (
        !["corner_badge", "badge"].includes(badges.resolution?.mode) &&
        Boolean(badges.resolution?.banner_4k || (!badges.resolution?.offset_y && badges.resolution?.position?.includes("top")))
      )
    );
    setResolutionMode(isLandscape ? "corner_badge" : (isResBanner ? "banner" : "corner_badge"));
    if (badges.resolution?.preview_scope_matches && (badges.resolution?.enabled || badges.resolution?.banner_4k || badges.resolution?.banner_1080p || badges.resolution?.titlecard_enabled)) {
      const parseNumericOffset = (raw, fallback) =>
        raw !== undefined && raw !== null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
      const savedResPill = {
        back_color: badges.resolution.back_color ?? "#00000099",
        back_radius: badges.resolution.back_radius !== undefined ? Number(badges.resolution.back_radius) : 15,
        back_width: Number(badges.resolution.back_width) || (isLandscape ? 260 : 245),
        back_height: Number(badges.resolution.back_height) || (isLandscape ? 85 : 95)
      };
      if (targetFormat === "movie_poster" || targetFormat === "show_poster" || targetFormat === "season_poster") {
        if (isResBanner) {
          nextOffsets.resolution = { x: 0, y: 0, align: "center", valign: "top", mode: "banner", banner_4k: true, ...savedResPill };
          setPreviewResolution(firstEnabledRes);
        } else if (badges.resolution.banner_1080p && !Array.isArray(badges.resolution?.tiers)) {
          nextOffsets.resolution = { x: 0, y: 0, align: "center", valign: "top", mode: "banner", banner_4k: true, ...savedResPill };
          setPreviewResolution("1080p");
        } else {
          const p = parsePos(badges.resolution.position, "left", "top");
          nextOffsets.resolution = {
            x: parseNumericOffset(badges.resolution.offset_x, 15),
            y: parseNumericOffset(badges.resolution.offset_y, 15),
            align: p.align,
            valign: p.valign,
            mode: "corner_badge",
            banner_4k: false,
            ...savedResPill
          };
          setPreviewResolution(firstEnabledRes);
        }
      } else if (targetFormat === "episode_card" || targetFormat === "backdrop") {
        const rawPos = badges.resolution.titlecard_position || badges.resolution.position;
        // On Titlecards, ignore top-center (which comes from poster banner defaults) and default to top-left!
        const safePos = (rawPos && rawPos !== "top-center") ? rawPos : "top-left";
        const p = parsePos(safePos, "left", "top");
        const tcX = badges.resolution.titlecard_offset_x ?? badges.resolution.offset_x;
        const tcY = badges.resolution.titlecard_offset_y ?? badges.resolution.offset_y;
        nextOffsets.resolution = {
          x: parseNumericOffset(tcX, 15),
          y: parseNumericOffset(tcY, 15),
          align: p.align,
          valign: p.valign,
          mode: "corner_badge",
          ...savedResPill
        };
        setPreviewResolution(firstEnabledRes || (badges.resolution.banner_1080p ? "1080p" : "4K"));
      } else {
        setPreviewResolution("");
      }
    } else {
      setPreviewResolution(libraryHasCustomYamlFiles(curLib) ? "4K" : "");
    }

    // 2. STATUS BANNER (SHOW POSTER ONLY)
    if (badges.status?.enabled) {
      const p = parsePos(badges.status.position, "center", "bottom");
      nextOffsets.status = {
        x: Number(badges.status.offset_x) || 0,
        y: Number(badges.status.offset_y ?? 23),
        align: p.align,
        valign: p.valign,
        font_size: badges.status?.font_size ?? "",
        font: normalizeFontFilename(badges.status?.font)
      };
      const savedColors = {
        ...DEFAULT_STATUS_COLORS,
        ...(badges.status.colors || {}),
      };
      const savedStates = {
        ...DEFAULT_STATUS_STATES,
        ...(badges.status.states || {}),
      };
      setPreviewStatusColors(savedColors);
      const preferredOrder = ["returning", "airing", "ended", "canceled"];
      const initialKey = preferredOrder.find((k) => savedStates[k] !== false) || null;
      if (initialKey) {
        const meta = STATUS_STATE_META.find((m) => m.key === initialKey);
        setPreviewStatus(meta?.previewValue || "RETURNING SERIES");
        setPreviewStatusColor(savedColors[initialKey] || meta?.defaultColor || "#FFA500");
      } else {
        setPreviewStatus("");
      }
    } else {
      setPreviewStatus("");
      setPreviewStatusColors({ ...DEFAULT_STATUS_COLORS });
    }

    // 3. AUDIO LANGUAGES (FLAGS)
    setPreviewLanguageLabels(Boolean(badges.audio_languages?.show_labels));
    setPreviewSubtitleLabels(Boolean(badges.subtitle_languages?.show_labels));
    setPreviewLanguageStyle(badges.audio_languages?.style || "round");
    setPreviewSubtitleStyle(badges.subtitle_languages?.style || "round");
    const shouldShowLanguages = Boolean(badges.audio_languages?.enabled);

    if (shouldShowLanguages) {
      const p = parsePos(badges.audio_languages.position, "left", "bottom");
      const rawX = badges.audio_languages.offset_x;
      const rawY = badges.audio_languages.offset_y;
      nextOffsets.languages = {
        x: rawX !== undefined && rawX !== null && rawX !== "" && Number.isFinite(Number(rawX)) ? Number(rawX) : 48,
        y: rawY !== undefined && rawY !== null && rawY !== "" && Number.isFinite(Number(rawY)) ? Number(rawY) : 37,
        align: p.align,
        valign: p.valign,
        font_size: badges.audio_languages?.font_size ?? "",
        font: normalizeFontFilename(badges.audio_languages?.font)
      };
      const langs = badges.audio_languages.languages?.length > 0
        ? badges.audio_languages.languages.join(",")
        : "de,en";
      setPreviewLanguages(langs);
      const savedLimit = parseInt(badges.audio_languages.limit, 10);
      setPreviewLanguageLimit(Number.isFinite(savedLimit) && savedLimit >= 1 ? savedLimit : 5);
    } else {
      setPreviewLanguages("");
    }

    for (const [key, setter, sample] of [["subtitle_languages", setPreviewSubtitles, "de,en"], ["aspect", setPreviewAspect, "2.35"], ["studio", setPreviewStudio, "Universal Pictures"], ["streaming", setPreviewStreaming, "netflix,disney"]]) {
      const badge = badges[key];
      const enabled = badge?.enabled;
      setter(enabled ? (key === "subtitle_languages" ? (badge.languages || ["de", "en"]).join(",") : sample) : "");
      if (enabled) {
        const position = parsePos(badge.position, "center", "bottom");
        nextOffsets[key] = {
          x: badge.offset_x ?? (key === "subtitle_languages" ? 48 : 0),
          y: badge.offset_y ?? (key === "subtitle_languages" ? 37 : 150),
          align: position.align,
          valign: position.valign
        };
      }
    }

    const ribbonBadge = badges.ribbon;
    setPreviewRibbonStyle(ribbonBadge?.style || "yellow");
    if (ribbonBadge?.enabled) {
      const p = parsePos(ribbonBadge.position, "right", "bottom");
      nextOffsets.ribbon = {
        x: ribbonBadge.offset_x ?? 0,
        y: ribbonBadge.offset_y ?? 0,
        align: p.align,
        valign: p.valign
      };
      setPreviewRibbon("imdb");
    } else {
      setPreviewRibbon("");
    }

    const stingerBadge = badges.mediastinger;
    const showStinger = Boolean(!isTv && stingerBadge?.enabled);
    if (showStinger) {
      const p = parsePos(stingerBadge.position, "right", "top");
      nextOffsets.mediastinger = {
        x: stingerBadge.offset_x ?? 15,
        y: stingerBadge.offset_y ?? 15,
        align: p.align,
        valign: p.valign
      };
    }
    setPreviewMediastinger(showStinger);

    // 4. RUNTIME DURATION
    const shouldShowRuntime = Boolean(badges.runtime?.enabled);

    if (shouldShowRuntime) {
      const p = parsePos(badges.runtime.position, isTv ? "right" : "center", "bottom");
      nextOffsets.runtime = {
        x: (badges.runtime?.offset_x !== undefined && badges.runtime?.offset_x !== null)
          ? Number(badges.runtime.offset_x)
          : (isLandscape ? 140 : 116),
        y: (badges.runtime?.offset_y !== undefined && badges.runtime?.offset_y !== null)
          ? Number(badges.runtime.offset_y)
          : (isLandscape ? 30 : (isTv ? 20 : 37)),
        align: p.align,
        valign: p.valign,
        font_size: badges.runtime?.font_size ?? (isLandscape ? 52 : 40),
        font: normalizeFontFilename(badges.runtime?.font)
      };
      setPreviewRuntime(targetFormat === "episode_card" ? "45 min" : "1h 58m");
      setPreviewRuntimePrefix(badges.runtime.text || "");
      setPreviewRuntimeFormat(badges.runtime.format || "<<runtimeH>>h <<runtimeM>>m");
    } else {
      setPreviewRuntime("");
    }

    // 5. AUDIENCE / CRITIC RATINGS
    const ratingBadge = badges.critic_rating?.enabled
      ? badges.critic_rating
      : (badges.rating?.enabled && ["ratings", "audience_rating"].includes(badges.rating.source) ? badges.rating : null);
    setPreviewRatingMode(badges.critic_rating?.enabled || badges.rating?.source === "ratings" ? "providers" : "single");
    const shouldShowRating = Boolean(ratingBadge?.enabled);

    if (shouldShowRating) {
      const isLandscape = isLandscapeFormat(targetFormat);
      const p = parsePos(ratingBadge.position, isLandscape ? "right" : "center", "bottom");
      nextOffsets.rating = {
        x: (ratingBadge?.offset_x !== undefined && ratingBadge?.offset_x !== null)
          ? Number(ratingBadge.offset_x)
          : (isLandscape ? 30 : 375),
        y: (ratingBadge?.offset_y !== undefined && ratingBadge?.offset_y !== null)
          ? Number(ratingBadge.offset_y)
          : (isLandscape ? 25 : 0),
        align: p.align,
        valign: p.valign,
        font_size: ratingBadge?.font_size ?? "",
        font: normalizeFontFilename(ratingBadge?.font)
      };
      setPreviewRating("8.4");
    } else {
      setPreviewRating("");
    }

    // 6. AGE / CONTENT RATING
    const ageBadge = badges.age_rating;
    const shouldShowAge = Boolean(ageBadge?.enabled);

    if (shouldShowAge) {
      const p = parsePos(ageBadge.position, "left", "bottom");
      nextOffsets.age_rating = {
        x: Number(ageBadge.offset_x ?? 255),
        y: Number(ageBadge.offset_y ?? 37),
        align: p.align,
        valign: p.valign,
        font_size: ageBadge?.font_size ?? "",
        font: normalizeFontFilename(ageBadge?.font)
      };
      const src = ageBadge.source || "commonsense";
      setPreviewAgeSource(src);
      setPreviewAgeRating(src === "content_rating_de" ? "FSK 16" : (src === "content_rating_us_movie" ? "PG-13" : "15+"));
    } else {
      setPreviewAgeRating("Off");
    }

    // 7. NETWORK / STUDIO LOGO
    const netBadge = badges.network;
    const shouldShowNetwork = Boolean(netBadge?.enabled);

    if (shouldShowNetwork) {
      const p = parsePos(netBadge.position, "right", "top");
      nextOffsets.network = {
        x: Number(netBadge.offset_x ?? 25),
        y: Number(netBadge.offset_y ?? 25),
        align: p.align,
        valign: p.valign
      };
      setPreviewNetwork(netBadge.name || "HBO");
    } else {
      setPreviewNetwork("");
    }

    // 8. ANIME TAG
    if (badges.anime?.enabled) {
      const p = parsePos(badges.anime.position, "left", "top");
      nextOffsets.anime = {
        x: Number(badges.anime.offset_x ?? 20),
        y: Number(badges.anime.offset_y ?? 20),
        align: p.align,
        valign: p.valign,
        font_size: badges.anime?.font_size ?? "",
        font: normalizeFontFilename(badges.anime?.font)
      };
      setPreviewAnimeTag("Canon");
    } else {
      setPreviewAnimeTag("");
    }

    // 9. AUDIO CODEC BADGES
    if (badges.audio_codec?.enabled) {
      const p = parsePos(badges.audio_codec.position, "right", "bottom");
      nextOffsets.audio_codec = {
        x: Number(badges.audio_codec.offset_x ?? 30),
        y: Number(badges.audio_codec.offset_y ?? 70),
        align: p.align,
        valign: p.valign
      };
      setPreviewAudioCodecStyle(badges.audio_codec.style || "compact");
      const sampleCodec = badges.audio_codec.codecs?.[0] || "truehd_atmos";
      setPreviewAudioCodec(sampleCodec);
    } else {
      setPreviewAudioCodec("");
    }

    // 10. VIDEO FORMAT / SOURCE BADGES
    if (badges.video_format?.enabled) {
      const p = parsePos(badges.video_format.position, "right", "top");
      nextOffsets.video_format = {
        x: Number(badges.video_format.offset_x ?? 30),
        y: Number(badges.video_format.offset_y ?? 30),
        align: p.align,
        valign: p.valign
      };
      const sampleFmt = badges.video_format.formats?.[0] || "REMUX";
      setPreviewVideoFormat(sampleFmt);
    } else {
      setPreviewVideoFormat("");
    }

    setOffsets(nextOffsets);
    setPreviewTimestamp(Date.now());
  };

  useEffect(() => {
    const animePreview = getAniMetaFillPreview(animetafillConfig, selectedSaveLibrary, previewTemplate);
    if (animePreview) {
      setPreviewAnimeTag(animePreview.tag);
      setOffsets((previous) => ({ ...previous, anime: animePreview.offset }));
    } else if (!visualConfig?.libraries?.[selectedSaveLibrary]?.badges?.anime?.enabled) {
      setPreviewAnimeTag("");
    }
  }, [animetafillConfig, selectedSaveLibrary, previewTemplate, visualConfig?.libraries?.[selectedSaveLibrary]?.badges?.anime?.enabled]);

  const handleResetLayout = () => {
    setOffsets(isLandscapeFormat(previewTemplate) ? defaultLandscapeOffsets : defaultPortraitOffsets);
    setPreviewTimestamp(Date.now());
    showInfo("Reset layout coordinates to default template positions.");
  };

  const handleSelectPreviewLibrary = (libName, configOverride = null) => {
    if (!libName || libName === "__NEW__") {
      setSelectedSaveLibrary(libName);
      return;
    }
    const activeCfg = configOverride || visualConfig;
    const curLib = activeCfg?.libraries?.[libName];
    const libMeta = libraries?.[libName];
    const explicitType = curLib?.media_type || libMeta?.media_type;
    const isTv = explicitType
      ? explicitType === "show"
      : (libName && (libName.toLowerCase().includes("tv") || libName.toLowerCase().includes("show") || libName.toLowerCase().includes("series")));
    const available = getAvailableFormats(libName, configOverride);
    let targetFormat = previewTemplate;
    if (!available.some(f => f.id === targetFormat)) {
      targetFormat = isTv ? "show_poster" : "movie_poster";
    }
    setSelectedVisualLib(libName);
    setSelectedSaveLibrary(libName);
    try { localStorage.setItem("posterizarr_selected_visual_lib", libName); } catch {}
    syncPreviewWithLibraryAndFormat(libName, targetFormat, configOverride);
  };

  useEffect(() => {
    if (visualConfig?.libraries) {
      const keys = Object.keys(visualConfig.libraries);
      if (keys.length > 0) {
        let savedLib = "";
        try { savedLib = localStorage.getItem("posterizarr_selected_visual_lib"); } catch {}
        const currentActive = (selectedSaveLibrary && visualConfig.libraries[selectedSaveLibrary])
          ? selectedSaveLibrary
          : ((selectedVisualLib && visualConfig.libraries[selectedVisualLib]) ? selectedVisualLib : null);

        const targetLib = currentActive || ((savedLib && visualConfig.libraries[savedLib]) ? savedLib : keys[0]);

        if (selectedVisualLib !== targetLib) {
          setSelectedVisualLib(targetLib);
        }
        if (selectedSaveLibrary !== targetLib) {
          setSelectedSaveLibrary(targetLib);
        }
        try { localStorage.setItem("posterizarr_selected_visual_lib", targetLib); } catch {}

        if (!currentActive) {
          handleSelectPreviewLibrary(targetLib, visualConfig);
        }
      }
    }
  }, [visualConfig]);

  useEffect(() => {
    if (activeTab === "preview" && selectedVisualLib && visualConfig?.libraries?.[selectedVisualLib]) {
      handleSelectPreviewLibrary(selectedVisualLib, visualConfig);
    }
  }, [activeTab]);

  const formatFileSize = (bytes) => {
    if (!bytes || bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  };

  const formatFileDate = (timestamp) => {
    if (!timestamp) return "-";
    try {
      return new Date(timestamp * 1000).toLocaleString();
    } catch {
      return "-";
    }
  };

  const getYamlFileBadge = (fileName) => {
    const lower = (fileName || "").toLowerCase();
    if (lower === "config.yml" || lower === "config.yaml") {
      return { label: "Main Config", className: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" };
    }
    if (lower.includes("tv")) {
      return { label: "TV Overlays", className: "bg-blue-500/10 border-blue-500/30 text-blue-400" };
    }
    if (lower.includes("movie")) {
      return { label: "Movie Overlays", className: "bg-indigo-500/10 border-indigo-500/30 text-indigo-400" };
    }
    if (lower.includes("anime")) {
      return { label: "Anime Overlays", className: "bg-purple-500/10 border-purple-500/30 text-purple-400" };
    }
    return { label: "Overlay Rules", className: "bg-amber-500/10 border-amber-500/30 text-amber-400" };
  };

  const readiness = scanData?.readiness || { total: 0, ready: 0, fetchable: 0, missing: 0, upload_needed: 0, assets: [] };
  const libraries = scanData?.libraries || {};
  const yamlFiles = statusData?.yaml_files || scanData?.yaml_files || [];
  const inventory = statusData?.inventory;
  const officialDefaultsAvailable = defaultsImportReport?.total_available ?? inventory?.defaults?.official_known ?? 0;

  const activeCustomImageId = customImages[previewTemplate]?.previewImageId;
  const customImgParam = activeCustomImageId ? `&custom_image_id=${encodeURIComponent(activeCustomImageId)}` : "";

  const selectedScoreBadge = visualConfig?.libraries?.[selectedSaveLibrary || selectedVisualLib]?.badges?.critic_rating;
  const selectedStreamingBadge = visualConfig?.libraries?.[selectedSaveLibrary || selectedVisualLib]?.badges?.streaming;
  const selectedRibbonBadge = visualConfig?.libraries?.[selectedSaveLibrary || selectedVisualLib]?.badges?.ribbon;
  const selectedMediastingerBadge = visualConfig?.libraries?.[selectedSaveLibrary || selectedVisualLib]?.badges?.mediastinger;
  const previewStreamingOptions = {
    region: selectedStreamingBadge?.region || "US",
    availability_types: selectedStreamingBadge?.availability_types || ["flatrate"],
    style: selectedStreamingBadge?.style || "color",
    overlay_limit: selectedStreamingBadge?.limit ?? 3,
    spacing: selectedStreamingBadge?.spacing ?? 115,
    orientation: selectedStreamingBadge?.orientation || "vertical"
  };
  const previewRatingOptions = {
    sources: selectedScoreBadge?.sources || previewRatingDefaults.sources,
    theme: selectedScoreBadge?.theme || previewRatingDefaults.theme,
    orientation: selectedScoreBadge?.orientation || previewRatingDefaults.orientation,
    contrast_box: selectedScoreBadge?.contrast_box ?? previewRatingDefaults.contrast_box,
    spacing: selectedScoreBadge?.spacing ?? previewRatingDefaults.spacing,
    score_size_mode: selectedScoreBadge?.score_size_mode || previewRatingDefaults.score_size_mode,
    score_width: selectedScoreBadge?.score_width ?? previewRatingDefaults.score_width,
    score_position: selectedScoreBadge?.score_position || previewRatingDefaults.score_position,
    score_alignment: selectedScoreBadge?.score_alignment || previewRatingDefaults.score_alignment
  };
  const updatePreviewRatingOptions = (patch) => {
    setPreviewRatingDefaults(previous => ({ ...previous, ...patch }));
    const library = selectedSaveLibrary || selectedVisualLib;
    setVisualConfig(previous => {
      if (!previous?.libraries?.[library]?.badges?.critic_rating) return previous;
      const current = previous.libraries[library];
      return { ...previous, libraries: { ...previous.libraries, [library]: { ...current, badges: { ...current.badges, critic_rating: { ...current.badges.critic_rating, ...patch } } } } };
    });
    setPreviewTimestamp(Date.now());
  };

  const previewLibrary = visualConfig?.libraries?.[selectedSaveLibrary];
  const configuredPreviewBadges = previewLibrary ? getConfiguredPreviewBadges(previewLibrary, previewTemplate) : null;
  const isPreviewControlConfigured = key => !configuredPreviewBadges || Boolean(configuredPreviewBadges[key]?.enabled);
  const hasCustomYamlPreview = libraryHasCustomYamlFiles(previewLibrary);
  const isBuiltInResolutionConfigured = isPreviewControlConfigured("resolution");

  const fontParams = [
    `&rating_mode=${previewRatingMode}`,
    `&runtime_prefix=${encodeURIComponent(previewRuntimePrefix)}&runtime_format=${encodeURIComponent(previewRuntimeFormat)}&language_labels=${previewLanguageLabels}&subtitle_labels=${previewSubtitleLabels}`,
    `&language_style=${encodeURIComponent(previewLanguageStyle)}&subtitle_style=${encodeURIComponent(previewSubtitleStyle)}`,
    `&streaming=${encodeURIComponent(previewStreaming)}&streaming_options=${encodeURIComponent(JSON.stringify(previewStreamingOptions))}`,
    `&ribbon=${encodeURIComponent(previewRibbon || "off")}&ribbon_style=${encodeURIComponent(previewRibbonStyle || selectedRibbonBadge?.style || "yellow")}`,
    `&mediastinger=${previewMediastinger ? "on" : "off"}`,
    selectedMediastingerBadge?.back_color ? `&mediastinger_back_color=${encodeURIComponent(selectedMediastingerBadge.back_color)}` : "",
    selectedMediastingerBadge?.back_width ? `&mediastinger_back_width=${encodeURIComponent(selectedMediastingerBadge.back_width)}` : "",
    selectedMediastingerBadge?.back_height ? `&mediastinger_back_height=${encodeURIComponent(selectedMediastingerBadge.back_height)}` : "",
    `&rating_options=${encodeURIComponent(JSON.stringify(previewRatingOptions))}`,
    `&subtitle_languages=${encodeURIComponent(previewSubtitles)}&studio=${encodeURIComponent(previewStudio)}${previewAspect ? `&aspect_ratio=${encodeURIComponent(previewAspect)}` : ""}`,
    `&supplemental_layout=${encodeURIComponent(JSON.stringify({ subtitle_languages: offsets.subtitle_languages, aspect: offsets.aspect, studio: offsets.studio, streaming: offsets.streaming, ribbon: offsets.ribbon, mediastinger: offsets.mediastinger }))}`,
    offsets.runtime?.font_size ? `&runtime_font_size=${offsets.runtime.font_size}` : (isLandscapeFormat(previewTemplate) ? `&runtime_font_size=52` : `&runtime_font_size=40`),
    offsets.runtime?.font ? `&runtime_font=${encodeURIComponent(offsets.runtime.font)}` : "",
    offsets.rating?.font_size ? `&rating_font_size=${offsets.rating.font_size}` : "",
    offsets.rating?.font ? `&rating_font=${encodeURIComponent(offsets.rating.font)}` : "",
    offsets.age_rating?.font_size ? `&age_rating_font_size=${offsets.age_rating.font_size}` : "",
    offsets.age_rating?.font ? `&age_rating_font=${encodeURIComponent(offsets.age_rating.font)}` : "",
    offsets.status?.font_size ? `&status_font_size=${offsets.status.font_size}` : "",
    offsets.status?.font ? `&status_font=${encodeURIComponent(offsets.status.font)}` : "",
    `&resolution_mode=${encodeURIComponent(offsets.resolution?.mode || resolutionMode || "corner_badge")}`,
    `&resolution_back_color=${encodeURIComponent(offsets.resolution?.back_color ?? "#00000099")}`,
    `&resolution_back_radius=${offsets.resolution?.back_radius ?? 15}`,
    `&resolution_back_width=${offsets.resolution?.back_width || (isLandscapeFormat(previewTemplate) ? 260 : 245)}`,
    `&resolution_back_height=${offsets.resolution?.back_height || (isLandscapeFormat(previewTemplate) ? 85 : 95)}`
  ].join("");

  const previewUrl = `/api/dynamic-overlays/preview?template_type=${previewTemplate}&rating=${encodeURIComponent(previewRating)}&runtime=${encodeURIComponent(previewRuntime)}&status_label=${encodeURIComponent(previewStatus)}&status_color=${encodeURIComponent(previewStatusColor)}&resolution=${encodeURIComponent(previewResolution)}&audio_codec=${encodeURIComponent(previewAudioCodec || "")}&audio_codec_style=${encodeURIComponent(previewAudioCodecStyle || "compact")}&video_format=${encodeURIComponent(previewVideoFormat || "")}&languages=${encodeURIComponent(previewLanguages)}&network=${encodeURIComponent(previewNetwork)}&anime_tag=${encodeURIComponent(previewAnimeTag)}&age_rating=${encodeURIComponent(previewAgeRating || "")}&age_rating_source=${encodeURIComponent(previewAgeSource || "commonsense")}&age_rating_x=${offsets.age_rating?.x ?? 255}&age_rating_y=${offsets.age_rating?.y ?? 37}&age_rating_align=${offsets.age_rating?.align || "left"}&age_rating_valign=${offsets.age_rating?.valign || "bottom"}&rating_x=${offsets.rating?.x ?? 30}&rating_y=${offsets.rating?.y ?? 25}&rating_align=${offsets.rating?.align || "right"}&rating_valign=${offsets.rating?.valign || "bottom"}&runtime_x=${offsets.runtime?.x ?? 140}&runtime_y=${offsets.runtime?.y ?? 37}&runtime_align=${offsets.runtime?.align || "center"}&runtime_valign=${offsets.runtime?.valign || "bottom"}&status_x=${offsets.status?.x ?? 0}&status_y=${offsets.status?.y ?? 30}&status_align=${offsets.status?.align || "center"}&status_valign=${offsets.status?.valign || "bottom"}&res_x=${offsets.resolution?.x ?? 0}&res_y=${offsets.resolution?.y ?? 0}&res_align=${offsets.resolution?.align || "center"}&res_valign=${offsets.resolution?.valign || "top"}&audio_codec_x=${offsets.audio_codec?.x ?? 30}&audio_codec_y=${offsets.audio_codec?.y ?? 70}&audio_codec_align=${offsets.audio_codec?.align || "right"}&audio_codec_valign=${offsets.audio_codec?.valign || "bottom"}&video_format_x=${offsets.video_format?.x ?? 30}&video_format_y=${offsets.video_format?.y ?? 30}&video_format_align=${offsets.video_format?.align || "right"}&video_format_valign=${offsets.video_format?.valign || "top"}&anime_x=${offsets.anime?.x ?? 20}&anime_y=${offsets.anime?.y ?? 20}&anime_align=${offsets.anime?.align || "left"}&anime_valign=${offsets.anime?.valign || "top"}&lang_x=${offsets.languages?.x ?? 30}&lang_y=${offsets.languages?.y ?? 35}&lang_align=${offsets.languages?.align ?? "left"}&lang_valign=${offsets.languages?.valign ?? "bottom"}&network_x=${offsets.network?.x ?? 25}&network_y=${offsets.network?.y ?? 25}&network_align=${offsets.network?.align ?? "right"}&network_valign=${offsets.network?.valign ?? "top"}${customImgParam}${fontParams}&t=${previewTimestamp}`;

  const assetMediaType = ["show_poster", "season_poster", "episode_card"].includes(previewTemplate)
    || (selectedSaveLibrary && selectedSaveLibrary !== "__NEW__" && getAvailableFormats(selectedSaveLibrary).some((format) => format.id === "show_poster"))
    ? "show" : "movie";
  const assetOverlayQuery = `&asset_overlay=${applyAssetOverlay}&media_type=${assetMediaType}`;
  const compositorPreviewUrl = `${previewUrl}&language_limit=${effectivePreviewLanguageLimit}${assetOverlayQuery}${selectedSaveLibrary && selectedSaveLibrary !== "__NEW__" ? `&library_name=${encodeURIComponent(selectedSaveLibrary)}` : ""}`;
  const spritePreviewUrl = (() => {
    const [path, query = ""] = compositorPreviewUrl.split("?");
    const params = new URLSearchParams(query);
    params.delete("t");
    params.set("preview_recipe_revision", String(previewRecipeRevision));
    return `${path}?${params.toString()}`;
  })();

  useEffect(() => {
    if (previewMode !== "rendered") return;
    const timer = setTimeout(() => setRenderedPreviewUrl(compositorPreviewUrl), 350);
    return () => clearTimeout(timer);
  }, [compositorPreviewUrl, previewMode]);

  useEffect(() => {
    if (activeTab !== "preview" || !featureSettings?.enabled || draggingItem || previewMode !== "interactive") {
      setSpriteLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSpriteLoading(true);
      setSpriteError("");
      try {
        const response = await fetch(`${spritePreviewUrl}&output=sprites`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not render badges. Check the library recipe, overlay assets, and fonts.");
        const data = await response.json();
        if (!Array.isArray(data.sprites)) throw new Error("The overlay renderer returned an invalid preview.");
        if (!controller.signal.aborted) setPreviewSprites(data);
      } catch (error) {
        if (!controller.signal.aborted) {
          setPreviewSprites(null);
          setSpriteError(error.message);
        }
      } finally {
        if (!controller.signal.aborted) setSpriteLoading(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [spritePreviewUrl, activeTab, featureSettings?.enabled, draggingItem, previewMode]);

  const renderGuidelinesOverlay = (isLandscape) => {
    if (guideMode === "off") return null;

    const activeKeys = getActiveBadges();
    if (activeKeys.length === 0) return null;

    // Badges to display helper lines for:
    // If "all": all active badges
    // If "active": currently draggingItem, hoveredBadge, selectedBadge, or first active badge
    let targetKeys = [];
    if (guideMode === "all") {
      targetKeys = activeKeys;
    } else {
      const target = draggingItem || hoveredBadge || selectedBadge || activeKeys[0];
      if (target && activeKeys.includes(target)) {
        targetKeys = [target];
      } else if (activeKeys.length > 0) {
        targetKeys = [activeKeys[0]];
      }
    }

    return (
      <div className="absolute inset-0 pointer-events-none select-none z-15 overflow-hidden">
        {targetKeys.map((key) => {
          const bounds = getBadgeBounds(key);
          const name = BADGE_NAMES[key] || key;
          const isPrimary = (key === (draggingItem || hoveredBadge || selectedBadge));

          return (
            <React.Fragment key={`badge-guide-${key}`}>
              {/* Vertical Left Helper Line (Top to Bottom across whole image) */}
              <div
                className={`absolute top-0 bottom-0 border-l ${
                  isPrimary
                    ? "border-amber-400/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                    : "border-amber-400/60 shadow-[0_0_2px_rgba(0,0,0,0.8)]"
                }`}
                style={{ left: `${bounds.leftPct}%` }}
              >
                <span className="absolute top-1 -translate-x-full pr-1 text-[8px] font-mono font-bold text-amber-300 bg-black/85 px-1 py-0.5 rounded shadow whitespace-nowrap">
                  {name} L
                </span>
              </div>

              {/* Vertical Right Helper Line (Top to Bottom across whole image) */}
              <div
                className={`absolute top-0 bottom-0 border-l ${
                  isPrimary
                    ? "border-amber-400/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                    : "border-amber-400/60 shadow-[0_0_2px_rgba(0,0,0,0.8)]"
                }`}
                style={{ left: `${bounds.rightPct}%` }}
              >
                <span className="absolute top-1 pl-1 text-[8px] font-mono font-bold text-amber-300 bg-black/85 px-1 py-0.5 rounded shadow whitespace-nowrap">
                  {name} R
                </span>
              </div>

              {/* Horizontal Top Helper Line (Left to Right across whole image) */}
              <div
                className={`absolute left-0 right-0 border-t ${
                  isPrimary
                    ? "border-amber-400/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                    : "border-amber-400/60 shadow-[0_0_2px_rgba(0,0,0,0.8)]"
                }`}
                style={{ top: `${bounds.topPct}%` }}
              >
                <span className="absolute left-2 -translate-y-full pb-0.5 text-[8px] font-mono font-bold text-amber-300 bg-black/85 px-1 py-0.5 rounded shadow whitespace-nowrap">
                  {name} Top
                </span>
              </div>

              {/* Horizontal Bottom Helper Line (Left to Right across whole image) */}
              <div
                className={`absolute left-0 right-0 border-t ${
                  isPrimary
                    ? "border-amber-400/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                    : "border-amber-400/60 shadow-[0_0_2px_rgba(0,0,0,0.8)]"
                }`}
                style={{ top: `${bounds.bottomPct}%` }}
              >
                <span className="absolute left-2 pt-0.5 text-[8px] font-mono font-bold text-amber-300 bg-black/85 px-1 py-0.5 rounded shadow whitespace-nowrap">
                  {name} Bottom
                </span>
              </div>

              {/* Bounding Box Frame around the badge */}
              <div
                className={`absolute border rounded-[3px] pointer-events-none transition-all ${
                  isPrimary
                    ? "border-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.6)]"
                    : "border-amber-400/50"
                }`}
                style={{
                  left: `${bounds.leftPct}%`,
                  top: `${bounds.topPct}%`,
                  width: `${(bounds.w / bounds.canvasW) * 100}%`,
                  height: `${(bounds.h / bounds.canvasH) * 100}%`
                }}
              >
                {/* Center marker inside the badge */}
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-amber-400 shadow" />
              </div>
            </React.Fragment>
          );
        })}

        {/* Active Smart Snapping Lines during Drag */}
        {activeSnapGuides.map((g, idx) => (
          g.type === "x" ? (
            <div
              key={`snap-x-${idx}`}
              className="absolute top-0 bottom-0 border-l-2 border-emerald-400 shadow-[0_0_8px_#10b981] z-30 animate-pulse"
              style={{ left: `${g.pos}%` }}
            >
              <span className="absolute top-8 left-1 text-[9px] font-mono font-black text-emerald-300 bg-black/90 px-1.5 py-0.5 rounded border border-emerald-500/50 shadow whitespace-nowrap">
                SNAP {g.label}
              </span>
            </div>
          ) : (
            <div
              key={`snap-y-${idx}`}
              className="absolute left-0 right-0 border-t-2 border-emerald-400 shadow-[0_0_8px_#10b981] z-30 animate-pulse"
              style={{ top: `${g.pos}%` }}
            >
              <span className="absolute top-1 right-8 text-[9px] font-mono font-black text-emerald-300 bg-black/90 px-1.5 py-0.5 rounded border border-emerald-500/50 shadow whitespace-nowrap">
                SNAP {g.label}
              </span>
            </div>
          )
        ))}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <Loader2 className="w-12 h-12 animate-spin text-theme-primary" />
        <p className="text-theme-muted font-medium">Loading Dynamic Overlays...</p>
      </div>
    );
  }

  return (
    <WorkspaceShell className="pb-12">
      {/* HEADER WITH TITLE & MASTER SWITCH */}
      <WorkspaceControlBar
        icon={Sparkles}
        title={t("dynamicOverlays.title", "Dynamic Overlays")}
        subtitle={featureSettings?.enabled ? "Active" : "Disabled"}
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <div
              id="overlay-master-switch"
              className={`flex items-center gap-2 bg-theme-bg border px-2.5 py-1 rounded-md transition-colors ${
                highlightedOverlaySetting === "master_switch"
                  ? "ring-2 ring-theme-primary border-theme-primary"
                  : "border-theme"
              }`}
            >
              <span className="text-[11px] font-semibold text-theme-muted">Master:</span>
              <button
                type="button"
                onClick={() => handleToggleMasterEnabled(!featureSettings?.enabled)}
                role="switch"
                aria-checked={Boolean(featureSettings?.enabled)}
                aria-label="Enable Dynamic Overlays"
                disabled={isUpdatingFeatureSettings}
                className={`relative inline-flex h-4 w-8 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  featureSettings?.enabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                }`}
                title="Toggle Dynamic Overlays on or off"
              >
                <span
                  className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                    featureSettings?.enabled ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div
              role="status"
              aria-label={t(isChangeDetectionDryRun ? "dynamicOverlays.changeDetection.dryRunStatus" : "dynamicOverlays.changeDetection.livePushStatus")}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold ${
                isChangeDetectionDryRun
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                  : "border-red-500/30 bg-red-500/10 text-red-300"
              }`}
              title={isChangeDetectionDryRun
                ? t("dynamicOverlays.changeDetection.dryRunTooltip")
                : t("dynamicOverlays.changeDetection.livePushTooltip")}
            >
              {isChangeDetectionDryRun ? <ShieldCheck className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
              <span>{t(isChangeDetectionDryRun ? "dynamicOverlays.changeDetection.dryRunBadge" : "dynamicOverlays.changeDetection.livePushBadge")}</span>
              <span className="font-normal opacity-80">
                {t(featureSettings?.enabled ? "dynamicOverlays.changeDetection.active" : "dynamicOverlays.changeDetection.pausedMasterOff")}
              </span>
            </div>

            {featureSettings?.enabled && (
              <>
                <span className="px-2 py-0.5 rounded bg-theme-bg border border-theme text-[11px] font-mono tabular-nums text-theme-muted flex items-center gap-1">
                  <FolderOpen className="w-3 h-3 text-theme-primary" />
                  <span>{yamlFiles.length} cfg</span>
                </span>
                <span className="px-2 py-0.5 rounded bg-theme-bg border border-theme text-[11px] font-mono tabular-nums text-theme-muted flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-theme-primary" />
                  <span>{readiness.ready}/{readiness.total}</span>
                </span>
                <span className="px-2 py-0.5 rounded bg-theme-bg border border-theme text-[11px] font-mono tabular-nums text-theme-muted flex items-center gap-1">
                  <Database className="w-3 h-3 text-theme-primary" />
                  <span>{cacheData?.stats?.total_cached || 0} cached</span>
                </span>
              </>
            )}
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OverlayBundleTransfer
              disabled={systemRunStatus.running || isAnimetafillRunning}
              onImported={() => window.location.reload()}
              pendingCommunityEntry={pendingCommunityBundle}
              onPendingCommunityEntryHandled={() => setPendingCommunityBundle(null)}
            />

            {featureSettings?.enabled && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setWizardStep(1);
                    setIsWizardOpen(true);
                  }}
                  className="px-2.5 py-1.5 rounded-md bg-theme-bg hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text flex items-center gap-1.5 transition-colors"
                  title="Interactive Setup & Onboarding Wizard"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Setup Wizard</span>
                </button>

                <button
                  onClick={() => {
                    fetchRunStatus();
                    setIsApplyModalOpen(true);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all ${
                    systemRunStatus.running
                      ? "bg-amber-500/10 border border-amber-500/30 text-amber-400 hover:bg-amber-500/20"
                      : "bg-theme-primary hover:opacity-90 text-white"
                  }`}
                >
                  {systemRunStatus.running ? (
                    <>
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                      </span>
                      <span>Running {systemRunStatus.current_mode || "Sync"}...</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Apply Overlays / Sync</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        }
      />

      <SiloSupportNotice enabled={enabledServers.some(server => server.id === "silo")} scope="artwork" />

      {/* WELCOME ONBOARDING BANNER (NEW USER COMPANION) */}
      {featureSettings?.enabled && !hasCompletedWizard && (
        <div className="p-3 rounded-lg bg-theme-card border border-theme-primary flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs animate-in fade-in">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-md bg-theme-bg border border-theme text-amber-400 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-theme-text flex items-center gap-2">
                <span>Getting Started with Dynamic Overlays</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-theme-bg border border-theme text-theme-primary font-semibold">Quick Guide</span>
              </div>
              <p className="text-theme-muted mt-0.5">
                Take a quick tour to see how badges work, choose recommended presets, and preview your artwork.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setWizardStep(1);
                setIsWizardOpen(true);
              }}
              className="px-3 py-1 rounded-md bg-theme-primary hover:opacity-90 text-white font-semibold flex items-center gap-1.5 transition-opacity"
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span>Open Guide</span>
            </button>
            <button
              type="button"
              onClick={dismissWizardInDb}
              className="p-1.5 rounded-md text-theme-muted hover:text-theme-text hover:bg-theme-hover transition-colors"
              title="Dismiss banner"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* NAVIGATION TABS (ACTIVE WHEN ENABLED) */}
      {featureSettings?.enabled && (
        <WorkspaceCard padding="sm">
          <nav aria-label="Dynamic overlay sections">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-4">
              {[
                {
                  step: "01",
                  title: t("dynamicOverlays.navigation.configure"),
                  description: t("dynamicOverlays.navigation.configureDescription"),
                  tabs: [
                    { id: "rules", label: t("dynamicOverlays.navigation.librariesRules"), icon: Layers, badge: Object.keys(libraries || {}).length },
                    { id: "importer", label: t("dynamicOverlays.navigation.configYaml"), icon: FileCode, badge: yamlFiles.length }
                  ]
                },
                {
                  step: "02",
                  title: t("dynamicOverlays.navigation.design"),
                  description: t("dynamicOverlays.navigation.designDescription"),
                  tabs: [
                    { id: "config", label: t("dynamicOverlays.navigation.visualBadges"), icon: Sliders },
                    { id: "preview", label: t("dynamicOverlays.navigation.livePreview"), icon: Eye }
                  ]
                },
                {
                  step: "03",
                  title: t("dynamicOverlays.navigation.applyMaintain"),
                  description: t("dynamicOverlays.navigation.applyMaintainDescription"),
                  tabs: [
                    { id: "sync", label: t("dynamicOverlays.navigation.maintenance"), icon: RefreshCw },
                    { id: "anime", label: t("dynamicOverlays.navigation.aniMetaFill"), icon: Sparkles }
                  ]
                }
              ].map((group) => (
                <section key={group.step} className="min-w-0 border-l-2 border-theme pl-3">
                  <div className="mb-1.5">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-theme-text">
                      <span className="font-mono text-theme-primary">{group.step}</span>
                      {group.title}
                    </h2>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-theme-muted">{group.description}</p>
                  </div>
                  <div className="flex flex-col gap-1">
                    {group.tabs.map((tab) => {
                      const Icon = tab.icon;
                      const isActive =
                        activeTab === tab.id ||
                        (tab.id === "config" && activeTab === "visual") ||
                        (tab.id === "sync" && MAINTENANCE_TAB_IDS.includes(activeTab));
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => handleTabChange(tab.id)}
                          aria-current={isActive ? "page" : undefined}
                          className={`flex w-full min-w-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                            isActive
                              ? "bg-theme-primary text-white"
                              : "text-theme-muted hover:bg-theme-hover hover:text-theme-text"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{tab.label}</span>
                          {tab.badge !== undefined && tab.badge > 0 && (
                            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                              isActive ? "bg-white/20 text-white" : "bg-theme-hover text-theme-muted"
                            }`}>
                              {tab.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </nav>
        </WorkspaceCard>
      )}

      {/* ACTIVATION SCREEN WHEN DISABLED */}
      {!featureSettings?.enabled && (
        <div className="bg-theme-card border border-theme rounded-2xl p-8 sm:p-10 shadow-sm text-center max-w-3xl mx-auto space-y-6">
          <div className="inline-flex p-3 rounded-2xl bg-theme-hover border border-theme text-theme-primary">
            <Sliders className="w-8 h-8" />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-theme-hover border border-theme text-xs font-medium text-theme-muted">
              Overlays Currently Off
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-theme-text">
              Dynamic Overlays
            </h2>
            <p className="text-sm text-theme-muted leading-relaxed max-w-xl mx-auto">
              Add badges like ratings, audio language flags, resolution, and duration to your posters and backdrops. Your original artwork files are never modified.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                handleToggleMasterEnabled(true);
                setWizardStep(1);
                setIsWizardOpen(true);
              }}
              disabled={isUpdatingFeatureSettings}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white font-semibold text-sm shadow-sm transition-all disabled:opacity-50"
            >
              {isUpdatingFeatureSettings ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4 text-amber-300" />
              )}
              <span>Turn On & Launch Setup Wizard</span>
            </button>
            <button
              type="button"
              onClick={() => handleToggleMasterEnabled(true)}
              disabled={isUpdatingFeatureSettings}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text font-semibold text-sm shadow-sm transition-all disabled:opacity-50"
            >
              <span>Turn On Only</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4 text-left border-t border-theme/60">
            <div className="p-3.5 rounded-xl bg-theme-hover/30 border border-theme space-y-1">
              <span className="font-semibold text-xs text-theme-text block">Visual Editor</span>
              <p className="text-[11px] text-theme-muted">
                Turn badges on or off and reposition them directly on the artwork.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-theme-hover/30 border border-theme space-y-1">
              <span className="font-semibold text-xs text-theme-text block">Easy Setup</span>
              <p className="text-[11px] text-theme-muted">
                Import your existing configuration to manage everything visually.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-theme-hover/30 border border-theme space-y-1">
              <span className="font-semibold text-xs text-theme-text block">Safe & Clean</span>
              <p className="text-[11px] text-theme-muted">
                Badges are applied only when sending to your server. Your original files stay untouched.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 0: VISUAL CONFIGURATOR STUDIO (100% UI, ZERO YAML EDITING) */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && (activeTab === "config" || activeTab === "visual") && (
        <div className="space-y-5">
          {/* TOP TOOLBAR: LIBRARY SELECTOR & ACTIONS */}
          <div className="bg-theme-card border border-theme rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-theme-muted uppercase tracking-wider mr-1">Library:</span>
              {Object.keys(visualConfig.libraries || {}).map((libKey) => {
                const lib = visualConfig.libraries[libKey];
                const isSel = selectedVisualLib === libKey;
                const isTv = lib?.media_type === "show";
                const activeCount = Object.values(lib?.badges || {}).filter(b => b?.enabled).length;
                return (
                  <button
                    key={libKey}
                    type="button"
                    onClick={() => {
                      setSelectedVisualLib(libKey);
                      try { localStorage.setItem("posterizarr_selected_visual_lib", libKey); } catch {}
                      handleSelectPreviewLibrary(libKey);
                      const libObj = visualConfig.libraries?.[libKey];
                      if (libObj && libObj.media_type === "movie" && (activeAssetTarget === "season" || activeAssetTarget === "titlecard")) {
                        setActiveAssetTarget("poster");
                      }
                    }}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                      isSel
                        ? "bg-theme-primary text-white shadow-sm ring-1 ring-theme-primary"
                        : "bg-theme-hover border border-theme text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    {isTv ? <Tv className="w-3.5 h-3.5" /> : <Film className="w-3.5 h-3.5" />}
                    <span>{libKey}</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                      isSel ? "bg-white/20 text-white" : "bg-theme-hover text-theme-muted"
                    }`}>
                      {activeCount}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setNewLibForm({ name: "", media_type: "movie" });
                  setIsAddLibModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all"
                title="Add new media library"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Library</span>
              </button>

              <button
                type="button"
                onClick={handleQuickStart}
                disabled={isQuickStarting}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all disabled:opacity-50"
                title="Auto-configure detected media libraries with recommended overlay presets"
              >
                <Zap className={`w-3.5 h-3.5 text-theme-primary ${isQuickStarting ? "animate-spin" : ""}`} />
                <span>{isQuickStarting ? "Configuring..." : "Quick Start"}</span>
              </button>
            </div>

            {/* ACTION BUTTONS */}
            <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all"
                title="Paste or import existing YAML configuration once"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import YAML</span>
              </button>

              <button
                type="button"
                onClick={fetchVisualConfig}
                disabled={isVisualLoading}
                className="p-2 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-muted hover:text-theme-text text-xs transition-all disabled:opacity-50"
                title="Reload configuration"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${isVisualLoading ? "animate-spin text-theme-primary" : ""}`} />
              </button>

              {isVisualDirty && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[11px] font-semibold">
                  Unsaved changes
                </span>
              )}

              <button
                type="button"
                onClick={handleSaveVisualConfig}
                disabled={isVisualSaving}
                className="flex items-center gap-2 px-4 py-1.5 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
              >
                {isVisualSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Configuration</span>
              </button>
            </div>
          </div>

          {/* ACTIVE LIBRARY CONFIGURATION PANELS */}
          {(() => {
            const curLib = visualConfig.libraries?.[selectedVisualLib];
            if (!curLib) {
              return (
                <div className="bg-theme-card border border-theme rounded-2xl p-10 text-center space-y-3">
                  <div className="p-3 w-fit mx-auto rounded-2xl bg-theme-hover text-theme-muted border border-theme">
                    <Sliders className="w-7 h-7" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-theme-text">No Library Selected</h3>
                    <p className="text-xs text-theme-muted mt-0.5">
                      Choose an existing library above or click "Add Library" to configure overlays.
                    </p>
                  </div>
                </div>
              );
            }

            const badges = curLib.badges || {};
            const isTv = curLib.media_type === "show";

            const updateBadge = (badgeKey, patch) => {
              setIsVisualDirty(true);
              setVisualConfig((prev) => {
                const nextLibs = { ...prev.libraries };
                const targetLib = { ...nextLibs[selectedVisualLib] };
                const targetBadges = { ...targetLib.badges };
                targetBadges[badgeKey] = {
                  ...(targetBadges[badgeKey] || {}),
                  ...patch
                };
                targetLib.badges = targetBadges;
                nextLibs[selectedVisualLib] = targetLib;
                return { ...prev, libraries: nextLibs };
              });
              if (badgeKey === "resolution") {
                const normalizedMode = patch.mode === "badge" ? "corner_badge" : (patch.mode === "ribbon" ? "banner" : patch.mode);
                setOffsets(prev => ({
                  ...prev,
                  resolution: {
                    ...(prev.resolution || {}),
                    ...(patch.position ? {
                      align: patch.position.split("-")[1] || "center",
                      valign: patch.position.split("-")[0] || "top"
                    } : {}),
                    ...(patch.offset_x !== undefined ? { x: patch.offset_x } : {}),
                    ...(patch.offset_y !== undefined ? { y: patch.offset_y } : {}),
                    ...(patch.back_color !== undefined ? { back_color: patch.back_color } : {}),
                    ...(patch.back_radius !== undefined ? { back_radius: patch.back_radius } : {}),
                    ...(patch.back_width !== undefined ? { back_width: patch.back_width } : {}),
                    ...(patch.back_height !== undefined ? { back_height: patch.back_height } : {}),
                    ...(normalizedMode !== undefined ? { mode: normalizedMode } : {})
                  }
                }));
                setPreviewTimestamp(Date.now());
              } else if (badgeKey === "runtime") {
                setOffsets(prev => ({
                  ...prev,
                  runtime: {
                    ...(prev.runtime || {}),
                    ...(patch.position ? {
                      align: patch.position.split("-")[1] || "center",
                      valign: patch.position.split("-")[0] || "bottom"
                    } : {}),
                    ...(patch.offset_x !== undefined ? { x: patch.offset_x } : {}),
                    ...(patch.offset_y !== undefined ? { y: patch.offset_y } : {}),
                    ...(patch.font_size !== undefined ? { font_size: patch.font_size } : {})
                  }
                }));
                setPreviewTimestamp(Date.now());
              }
            };

            const toggleBadgeEnabled = (badgeKey) => {
              const curEnabled = Boolean(badges[badgeKey]?.enabled);
              updateBadge(badgeKey, { enabled: !curEnabled });
            };

            const updateAssetOverrides = (nextOverrides) => {
              setIsVisualDirty(true);
              setVisualConfig(previous => {
                const nextLibraries = { ...previous.libraries };
                nextLibraries[selectedVisualLib] = {
                  ...nextLibraries[selectedVisualLib],
                  asset_overrides: nextOverrides
                };
                return { ...previous, libraries: nextLibraries };
              });
              setPreviewTimestamp(Date.now());
            };

            const renderAssetOverridesCard = () => {
              const assetOverrides = curLib.asset_overrides || {};
              const assetDefaultOptions = [
                ...ASSET_OVERRIDE_DEFAULTS,
                ...Object.keys(assetOverrides)
                  .filter(name => !ASSET_OVERRIDE_DEFAULTS.some(option => option.value === name))
                  .map(value => ({ value, label: value }))
              ];
              const overrideRows = Object.entries(assetOverrides).flatMap(([defaultName, variants]) =>
                Object.entries(variants || {}).map(([variant, assetPath]) => ({ defaultName, variant, assetPath }))
              );

              return (
                <details className="group rounded-xl bg-theme-card border border-theme">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3.5 sm:p-4">
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-theme-text">{t("dynamicOverlays.assetOverrides.title")}</span>
                      <span className="mt-0.5 block text-[10px] text-theme-muted">{t("dynamicOverlays.assetOverrides.description")}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-theme-muted">
                      {overrideRows.length > 0
                        ? t("dynamicOverlays.assetOverrides.active", { count: overrideRows.length })
                        : t("dynamicOverlays.assetOverrides.none")}
                      <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                    </span>
                  </summary>
                  <div className="space-y-3 border-t border-theme p-3.5 sm:p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="text-[10px] text-theme-muted">Default
                      <input aria-label="Asset override default" list={`asset-override-defaults-${selectedVisualLib}`} value={assetOverrideDefault} onChange={event => {
                        setAssetOverrideDefault(event.target.value);
                        setAssetOverrideVariant("");
                        setAssetOverridePath("");
                      }} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" />
                      <datalist id={`asset-override-defaults-${selectedVisualLib}`}>
                        {assetDefaultOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </datalist>
                    </label>
                    <label className="text-[10px] text-theme-muted">Variant key
                      <input aria-label="Asset override variant key" value={assetOverrideVariant} onChange={event => setAssetOverrideVariant(event.target.value)} placeholder="e.g. 1080p or truehd_atmos" className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text font-mono" />
                    </label>
                    <label className="text-[10px] text-theme-muted">Image asset
                      <select aria-label="Asset override image" value={assetOverridePath} onChange={event => setAssetOverridePath(event.target.value)} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text">
                        <option value="">Select local image...</option>
                        {assetOverrideChoices.map(assetPath => <option key={assetPath} value={assetPath}>{assetPath}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-theme-muted">
                      {assetOverrideChoicesLoading ? "Loading images..." : assetOverrideChoices.length ? `${assetOverrideChoices.length} local images` : "No local images; upload or import assets first."}
                    </span>
                    <button type="button" disabled={!assetOverrideVariant.trim() || !assetOverridePath} onClick={() => {
                      const next = Object.fromEntries(Object.entries(assetOverrides).map(([name, values]) => [name, { ...values }]));
                      next[assetOverrideDefault] = { ...(next[assetOverrideDefault] || {}), [assetOverrideVariant.trim().toLowerCase()]: assetOverridePath };
                      updateAssetOverrides(next);
                    }} className="px-2.5 py-1.5 rounded-lg bg-theme-primary text-white text-xs font-semibold disabled:opacity-40">
                      Set Override
                    </button>
                  </div>
                  {overrideRows.length > 0 && (
                    <div className="divide-y divide-theme/50 border-t border-theme/50">
                      {overrideRows.map(({ defaultName, variant, assetPath }) => (
                        <div key={`${defaultName}:${variant}`} className="flex items-center justify-between gap-2 py-1.5 text-[10px]">
                          <span className="min-w-0 truncate text-theme-text font-mono">{defaultName} / {variant}: {assetPath}</span>
                          <button type="button" title={`Remove ${defaultName} ${variant} asset override`} aria-label={`Remove ${defaultName} ${variant} asset override`} onClick={() => {
                            const next = Object.fromEntries(Object.entries(assetOverrides).map(([name, values]) => [name, { ...values }]));
                            delete next[defaultName]?.[variant];
                            if (next[defaultName] && Object.keys(next[defaultName]).length === 0) delete next[defaultName];
                            updateAssetOverrides(next);
                          }} className="p-1 rounded text-theme-muted hover:text-red-400 shrink-0">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  </div>
                </details>
              );
            };

            const POPULAR_LANGUAGES = [
              { code: "de", label: "DE" },
              { code: "en", label: "EN" },
              { code: "ja", label: "JA" },
              { code: "fr", label: "FR" },
              { code: "es", label: "ES" },
              { code: "it", label: "IT" },
              { code: "ko", label: "KO" },
              { code: "zh", label: "ZH" },
              { code: "pt", label: "PT" },
              { code: "ru", label: "RU" },
              { code: "pl", label: "PL" },
              { code: "nl", label: "NL" },
              { code: "tr", label: "TR" },
              { code: "sv", label: "SV" }
            ];

            const activeLangs = badges.audio_languages?.languages || [];

            const handleAddCustomLang = () => {
              const code = customLangInput.trim().toLowerCase();
              if (!code) return;
              if (!activeLangs.includes(code)) {
                updateBadge("audio_languages", { languages: [...activeLangs, code] });
              }
              setCustomLangInput("");
            };

                        // =========================================================================
            // REUSABLE BADGE CARD RENDERERS (USED UNIFORMLY ACROSS POSTERS, BACKDROPS, SEASONS & TITLECARDS)
            // =========================================================================

            // 1. Critic & Multi-Rating Scores Card
            const renderCriticRatingCard = (isBackdrop = false) => {
              const criticBadge = badges.critic_rating || (badges.rating?.source === "ratings" ? badges.rating : null) || {};
              const isCriticEnabled = Boolean(criticBadge.enabled);
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isCriticEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Critic & Audience Scores</h4>
                        <p className="text-[10px] text-theme-muted">
                          {isBackdrop ? "Multi-rating on Backdrops" : "IMDb / TMDb / RT / Metacritic"}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextVal = !isCriticEnabled;
                        updateBadge("critic_rating", { ...criticBadge, enabled: nextVal, source: "ratings" });
                        if (isBackdrop && nextVal && !featureSettings?.backdrop_overlays_enabled) {
                          handleUpdateDynamicSettings({ backdrop_overlays_enabled: true });
                        }
                      }}
                      title={isCriticEnabled ? "Disable Critic Scores" : "Enable Critic Scores"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isCriticEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isCriticEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isCriticEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      {isTv && !isBackdrop && (
                        <div className="space-y-0.5">
                          <label className="text-[9px] font-semibold text-theme-muted uppercase flex items-center justify-between">
                            <span>Target Scope</span>
                            <span className="text-[9px] text-theme-primary font-mono">{criticBadge.level || "show"}</span>
                          </label>
                          <select
                            value={criticBadge.level || "show"}
                            onChange={(e) => updateBadge("critic_rating", { level: e.target.value })}
                            className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                          >
                            <option value="all">All (Show, Season, Episode)</option>
                            <option value="show">Show Main Poster (2:3)</option>
                            <option value="season">Season Posters (2:3)</option>
                            <option value="episode">Episode Titlecards (16:9)</option>
                          </select>
                        </div>
                      )}

                      {/* Position & Offsets */}
                      <div className="flex items-start gap-2.5">
                        <PositionPicker
                          value={criticBadge.position || (isBackdrop ? (featureSettings?.rating_position || "top-right") : "top-right")}
                          onChange={(p) => {
                            updateBadge("critic_rating", { position: p });
                            if (isBackdrop) handleUpdateDynamicSettings({ rating_position: p });
                          }}
                        />
                        <div className="grid grid-cols-2 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X (px)</label>
                            <input
                              type="number"
                              value={criticBadge.offset_x ?? (isBackdrop ? 30 : 0)}
                              onChange={(e) => updateBadge("critic_rating", { offset_x: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y (px)</label>
                            <input
                              type="number"
                              value={criticBadge.offset_y ?? (isBackdrop ? 30 : 0)}
                              onChange={(e) => updateBadge("critic_rating", { offset_y: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Active Rating Sources Selection */}
                      <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Active Rating Sources</label>
                        <div className="flex flex-wrap gap-1">
                          {RATING_PROVIDER_OPTIONS.map((src) => {
                            const curSources = criticBadge.sources || featureSettings?.rating_sources || DEFAULT_RATING_SOURCES;
                            const isSel = curSources.includes(src.id);
                            return (
                              <button
                                key={src.id}
                                type="button"
                                onClick={() => {
                                  const next = isSel
                                    ? curSources.filter(s => s !== src.id)
                                    : [...curSources, src.id];
                                  updateBadge("critic_rating", { sources: next });
                                  if (isBackdrop) handleUpdateDynamicSettings({ rating_sources: next });
                                }}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-all ${
                                  isSel
                                    ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                    : "bg-theme-hover/60 border-theme text-theme-muted hover:text-theme-text"
                                }`}
                              >
                                {isSel ? "✓ " : "+ "}{src.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Orientation & Contrast Box */}
                      <div className="grid grid-cols-2 gap-2 pt-0.5">
                        <div className="space-y-0.5">
                          <label className="text-[9px] font-semibold text-theme-muted uppercase">Layout Direction</label>
                          <select
                            value={criticBadge.orientation || (isBackdrop ? (featureSettings?.rating_alignment || "vertical") : "horizontal")}
                            onChange={(e) => {
                              updateBadge("critic_rating", { orientation: e.target.value });
                              if (isBackdrop) handleUpdateDynamicSettings({ rating_alignment: e.target.value });
                            }}
                            className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                          >
                            <option value="horizontal">Horizontal (Row)</option>
                            <option value="vertical">Vertical (Stacked)</option>
                          </select>
                        </div>
                        <div className="space-y-0.5">
                          <label className="text-[9px] font-semibold text-theme-muted uppercase">Contrast Box</label>
                          <label className="flex items-center gap-1.5 p-1 rounded-lg bg-theme-hover border border-theme cursor-pointer">
                            <input
                              type="checkbox"
                              checked={criticBadge.contrast_box !== false}
                              onChange={(e) => {
                                updateBadge("critic_rating", { contrast_box: e.target.checked });
                                if (isBackdrop) handleUpdateDynamicSettings({ rating_contrast_box: e.target.checked });
                              }}
                              className="rounded bg-theme-card border-theme text-theme-primary focus:ring-0 w-3.5 h-3.5"
                            />
                            <span className="text-[11px] text-theme-text font-medium">Dark Pill Box</span>
                          </label>
                        </div>
                      </div>

                      <div className="space-y-0.5 pt-0.5">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Badge Theme</label>
                        <select
                          value={criticBadge.theme || (isBackdrop ? (featureSettings?.rating_theme || "dark") : "dark")}
                          onChange={(e) => {
                            updateBadge("critic_rating", { theme: e.target.value });
                            if (isBackdrop) handleUpdateDynamicSettings({ rating_theme: e.target.value });
                          }}
                          className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                        >
                          <option value="dark">Dark (uses Dark Pill Box setting)</option>
                          <option value="brand">Brand colors (IMDb yellow, RT red, TMDb navy…)</option>
                          <option value="score">Score colors (green / yellow / red)</option>
                        </select>
                        <p className="text-[10px] text-theme-muted">Shown as the rating badge in Live Preview after saving.</p>
                      </div>
                      <RatingScoreLayoutControls options={criticBadge} onChange={patch => updateBadge("critic_rating", patch)} />
                    </div>
                  )}
                </div>
              );
            };

            // 2. Resolution & Quality Badges / Banners Card
            const renderResolutionCard = () => {
              const resBadge = badges.resolution || {};
              const isResEnabled = Boolean(resBadge.enabled);
              const isBannerMode = ["banner", "ribbon", "both"].includes(resBadge.mode) || (!resBadge.mode && Boolean(resBadge.banner_4k));
              const activeTiers = Array.isArray(resBadge.tiers) ? resBadge.tiers : ["4k", "1080p", "720p", "576p", "480p"];
              const updateResolutionTiers = (nextTiers) => {
                const ordered = ["4k", "1080p", "720p", "576p", "480p"].filter((t) => nextTiers.includes(t));
                updateBadge("resolution", {
                  tiers: ordered,
                  banner_4k: isBannerMode && ordered.includes("4k"),
                  banner_1080p: isBannerMode && ordered.includes("1080p"),
                  banner_720p: isBannerMode && ordered.includes("720p")
                });
              };

              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isResEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Resolution & Quality Badges</h4>
                        <p className="text-[10px] text-theme-muted">4K, 1080p, 720p, 576p, 480p + HDR/DV</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("resolution")}
                      title={isResEnabled ? "Disable Resolution Badges" : "Enable Resolution Badges"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isResEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isResEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isResEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      {/* Target Scope / Builder Level */}
                      <div className="space-y-0.5">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase flex items-center justify-between">
                          <span>Target Scope / Builder Level</span>
                          <span className="text-[9px] text-theme-primary font-mono">{resBadge.level || (isTv ? "all" : "movie")}</span>
                        </label>
                        <select
                          value={resBadge.level || (isTv ? "all" : "movie")}
                          onChange={(e) => updateBadge("resolution", { level: e.target.value })}
                          className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                        >
                          <option value="all">All Library Items (all)</option>
                          <option value="movie">Movie Posters & Backdrops (movie)</option>
                          <option value="show">Show Main Posters (show)</option>
                          <option value="season">Season Posters (season)</option>
                          <option value="episode">Episode Titlecards & Backdrops (episode)</option>
                        </select>
                      </div>

                      {/* Mode Switch: Corner Badges vs Ribbon Banner */}
                      <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Overlay Display Style</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateBadge("resolution", { mode: "corner_badge", banner_4k: false, banner_1080p: false, banner_720p: false })}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                              !isBannerMode
                                ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            Corner Badges (default)
                          </button>
                          <button
                            type="button"
                            onClick={() => updateBadge("resolution", {
                              mode: "banner",
                              banner_4k: activeTiers.includes("4k"),
                              banner_1080p: activeTiers.includes("1080p"),
                              banner_720p: activeTiers.includes("720p")
                            })}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                              isBannerMode
                                ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            Top Ribbon Banner
                          </button>
                        </div>
                      </div>

                      {!isBannerMode && (
                        <>
                          {/* Position & Offsets for Corner Badges */}
                          <div className="flex items-start gap-2.5">
                            <PositionPicker
                              value={resBadge.position || "top-left"}
                              onChange={(p) => updateBadge("resolution", { position: p })}
                            />
                            <div className="grid grid-cols-2 gap-1.5 flex-1">
                              <div className="space-y-0.5">
                                <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X (px)</label>
                                <input
                                  type="number"
                                  value={resBadge.offset_x ?? 0}
                                  onChange={(e) => updateBadge("resolution", { offset_x: parseInt(e.target.value) || 0 })}
                                  className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y (px)</label>
                                <input
                                  type="number"
                                  value={resBadge.offset_y ?? 0}
                                  onChange={(e) => updateBadge("resolution", { offset_y: parseInt(e.target.value) || 0 })}
                                  className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                                />
                              </div>
                            </div>
                          </div>

                          {/* Contrast Background Pill Controls */}
                          <div className="p-2.5 rounded-lg bg-theme-hover/40 border border-theme/50 space-y-2">
                            <div className="flex items-center justify-between">
                              <label className="text-[10px] font-semibold text-theme-text flex items-center gap-1.5">
                                <Palette className="w-3 h-3 text-theme-primary" />
                                <span>Contrast Pill Background</span>
                              </label>
                              <span className="text-[9px] font-mono text-theme-muted">
                                {resBadge.back_color || "#00000099"}
                              </span>
                            </div>

                            {/* Preset Buttons */}
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1">
                              {[
                                { label: "Dark Glass", val: "#00000099" },
                                { label: "Solid Dark", val: "#000000E6" },
                                { label: "Light Glass", val: "#FFFFFF99" },
                                { label: "Solid Light", val: "#FFFFFFAA" },
                                { label: "Transparent", val: "#00000000" }
                              ].map((preset) => {
                                const isCurrent = (resBadge.back_color || "#00000099").toLowerCase() === preset.val.toLowerCase();
                                return (
                                  <button
                                    key={preset.val}
                                    type="button"
                                    onClick={() => updateBadge("resolution", { back_color: preset.val })}
                                    className={`px-1.5 py-1 rounded text-[10px] font-semibold border transition-all truncate ${
                                      isCurrent
                                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                        : "bg-theme-card border-theme text-theme-muted hover:text-theme-text"
                                    }`}
                                    title={preset.val}
                                  >
                                    {preset.label}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Fine-tuning row: Hex, Radius, Width, Height */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 border-t border-theme/30">
                              <div className="space-y-0.5">
                                <label className="text-[9px] font-semibold text-theme-muted uppercase">Color Hex</label>
                                <input
                                  type="text"
                                  value={resBadge.back_color ?? "#00000099"}
                                  onChange={(e) => updateBadge("resolution", { back_color: e.target.value })}
                                  placeholder="#00000099"
                                  className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[9px] font-semibold text-theme-muted uppercase">Radius (px)</label>
                                <input
                                  type="number"
                                  min="0"
                                  max="50"
                                  value={resBadge.back_radius ?? 15}
                                  onChange={(e) => updateBadge("resolution", { back_radius: parseInt(e.target.value) || 0 })}
                                  className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[9px] font-semibold text-theme-muted uppercase">Width (px)</label>
                                <input
                                  type="number"
                                  value={resBadge.back_width ?? (isTv ? 260 : 245)}
                                  onChange={(e) => updateBadge("resolution", { back_width: parseInt(e.target.value) || 0 })}
                                  className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[9px] font-semibold text-theme-muted uppercase">Height (px)</label>
                                <input
                                  type="number"
                                  value={resBadge.back_height ?? (isTv ? 85 : 95)}
                                  onChange={(e) => updateBadge("resolution", { back_height: parseInt(e.target.value) || 0 })}
                                  className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                                />
                              </div>
                            </div>
                          </div>
                        </>
                      )}

                      {/* Resolution Tiers Checkboxes (Corner Badges & Top Ribbon Banner) */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <label className="text-[9px] font-semibold text-theme-muted uppercase">Enabled Resolution Tiers</label>
                          <div className="flex items-center gap-1">
                            {[
                              { label: "4K Only", tiers: ["4k"] },
                              { label: "4K + 1080p", tiers: ["4k", "1080p"] },
                              { label: "All", tiers: ["4k", "1080p", "720p", "576p", "480p"] }
                            ].map((preset) => {
                              const isPresetActive =
                                activeTiers.length === preset.tiers.length &&
                                preset.tiers.every((tier) => activeTiers.includes(tier));
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  onClick={() => updateResolutionTiers(preset.tiers)}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-all ${
                                    isPresetActive
                                      ? "bg-theme-primary text-white border-theme-primary"
                                      : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {[
                            { id: "4k", label: "4K UHD (HDR/DV)" },
                            { id: "1080p", label: "1080p Full HD" },
                            { id: "720p", label: "720p HD" },
                            { id: "576p", label: "576p SD / PAL" },
                            { id: "480p", label: "480p SD / NTSC" }
                          ].map((t) => {
                            const isChecked = activeTiers.includes(t.id);
                            return (
                              <label key={t.id} className="flex items-center gap-2 p-1.5 rounded-lg bg-theme-hover/40 border border-theme/40 cursor-pointer hover:bg-theme-hover">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...activeTiers, t.id]
                                      : activeTiers.filter(x => x !== t.id);
                                    updateResolutionTiers(next);
                                  }}
                                  className="rounded bg-theme-card border-theme text-theme-primary focus:ring-0 w-3.5 h-3.5"
                                />
                                <span className="font-semibold text-xs text-theme-text truncate">{t.label}</span>
                              </label>
                            );
                          })}
                        </div>
                        <p className="text-[10px] text-theme-muted">
                          Unchecked resolutions will not show a badge or banner (compiles to Kometa <span className="font-mono">use_all</span> / <span className="font-mono">use_&lt;resolution&gt;</span>).
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 2b. Audio Codec Badges Card
            const renderAudioCodecCard = () => {
              const audioBadge = badges.audio_codec || {};
              const isAudioEnabled = Boolean(audioBadge.enabled);
              const codecStyle = audioBadge.style || "compact";
              const activeCodecs = audioBadge.codecs || [
                "truehd_atmos", "dtsx", "plus_atmos", "truehd", "ma", "flac", "pcm", "plus", "dts", "digital", "aac", "opus"
              ];

              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isAudioEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Volume2 className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Audio Codec Badges</h4>
                        <p className="text-[10px] text-theme-muted">Dolby Atmos, TrueHD, DTS:X, DTS-HD MA, EAC3, AAC</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("audio_codec")}
                      title={isAudioEnabled ? "Disable Audio Codec Badges" : "Enable Audio Codec Badges"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isAudioEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isAudioEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isAudioEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      {/* Target Scope / Builder Level */}
                      <div className="space-y-0.5">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase flex items-center justify-between">
                          <span>Target Scope / Builder Level</span>
                          <span className="text-[9px] text-theme-primary font-mono">{audioBadge.level || (isTv ? "all" : "movie")}</span>
                        </label>
                        <select
                          value={audioBadge.level || (isTv ? "all" : "movie")}
                          onChange={(e) => updateBadge("audio_codec", { level: e.target.value })}
                          className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                        >
                          <option value="all">All Library Items (all)</option>
                          <option value="movie">Movie Posters & Backdrops (movie)</option>
                          <option value="show">Show Main Posters (show)</option>
                          <option value="season">Season Posters (season)</option>
                          <option value="episode">Episode Titlecards & Backdrops (episode)</option>
                        </select>
                      </div>

                      {/* Badge Style: Compact vs Standard */}
                      <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Badge Style</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateBadge("audio_codec", { style: "compact" })}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                              codecStyle === "compact"
                                ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            Compact (Pill)
                          </button>
                          <button
                            type="button"
                            onClick={() => updateBadge("audio_codec", { style: "standard" })}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                              codecStyle === "standard"
                                ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            Standard (Square)
                          </button>
                        </div>
                      </div>

                      {/* Position & Offsets */}
                      <div className="flex items-start gap-2.5">
                        <PositionPicker
                          value={audioBadge.position || "bottom-right"}
                          onChange={(p) => updateBadge("audio_codec", { position: p })}
                        />
                        <div className="grid grid-cols-2 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X (px)</label>
                            <input
                              type="number"
                              value={audioBadge.offset_x ?? 30}
                              onChange={(e) => updateBadge("audio_codec", { offset_x: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y (px)</label>
                            <input
                              type="number"
                              value={audioBadge.offset_y ?? 70}
                              onChange={(e) => updateBadge("audio_codec", { offset_y: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Contrast Background Pill Controls */}
                      <div className="p-2.5 rounded-lg bg-theme-hover/40 border border-theme/50 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-semibold text-theme-text flex items-center gap-1.5">
                            <Palette className="w-3 h-3 text-theme-primary" />
                            <span>Contrast Pill Background</span>
                          </label>
                          <span className="text-[9px] font-mono text-theme-muted">
                            {audioBadge.back_color || "#00000099"}
                          </span>
                        </div>

                        {/* Preset Buttons */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1">
                          {[
                            { label: "Dark Glass", val: "#00000099" },
                            { label: "Solid Dark", val: "#000000E6" },
                            { label: "Light Glass", val: "#FFFFFF99" },
                            { label: "Solid Light", val: "#FFFFFFAA" },
                            { label: "Transparent", val: "#00000000" }
                          ].map((preset) => {
                            const isCurrent = (audioBadge.back_color || "#00000099").toLowerCase() === preset.val.toLowerCase();
                            return (
                              <button
                                key={preset.val}
                                type="button"
                                onClick={() => updateBadge("audio_codec", { back_color: preset.val })}
                                className={`px-1.5 py-1 rounded text-[10px] font-semibold border transition-all truncate ${
                                  isCurrent
                                    ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                    : "bg-theme-card border-theme text-theme-muted hover:text-theme-text"
                                }`}
                                title={preset.val}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Fine-tuning row: Hex, Radius, Width, Height */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 border-t border-theme/30">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Color Hex</label>
                            <input
                              type="text"
                              value={audioBadge.back_color ?? "#00000099"}
                              onChange={(e) => updateBadge("audio_codec", { back_color: e.target.value })}
                              placeholder="#00000099"
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Radius (px)</label>
                            <input
                              type="number"
                              min="0"
                              max="50"
                              value={audioBadge.back_radius ?? 15}
                              onChange={(e) => updateBadge("audio_codec", { back_radius: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Width (px)</label>
                            <input
                              type="number"
                              value={audioBadge.back_width ?? 305}
                              onChange={(e) => updateBadge("audio_codec", { back_width: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Height (px)</label>
                            <input
                              type="number"
                              value={audioBadge.back_height ?? 105}
                              onChange={(e) => updateBadge("audio_codec", { back_height: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Codecs Filter Grid */}
                      <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Supported Audio Formats</label>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {[
                            { id: "truehd_atmos", label: "Dolby Atmos" },
                            { id: "dtsx", label: "DTS:X" },
                            { id: "truehd", label: "Dolby TrueHD" },
                            { id: "ma", label: "DTS-HD MA" },
                            { id: "flac", label: "FLAC" },
                            { id: "pcm", label: "PCM / LPCM" },
                            { id: "plus", label: "Dolby Digital+ (EAC3)" },
                            { id: "dts", label: "DTS 5.1" },
                            { id: "digital", label: "Dolby Digital (AC3)" },
                            { id: "aac", label: "AAC" },
                            { id: "opus", label: "Opus" }
                          ].map((c) => {
                            const isChecked = activeCodecs.includes(c.id);
                            return (
                              <label key={c.id} className="flex items-center gap-2 p-1.5 rounded-lg bg-theme-hover/40 border border-theme/40 cursor-pointer hover:bg-theme-hover">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...activeCodecs, c.id]
                                      : activeCodecs.filter(x => x !== c.id);
                                    updateBadge("audio_codec", { codecs: next });
                                  }}
                                  className="rounded bg-theme-card border-theme text-theme-primary focus:ring-0 w-3.5 h-3.5"
                                />
                                <span className="font-semibold text-xs text-theme-text truncate">{c.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 2c. Video Format & Source Badges Card
            const renderVideoFormatCard = () => {
              const fmtBadge = badges.video_format || {};
              const isFmtEnabled = Boolean(fmtBadge.enabled);
              const activeFormats = fmtBadge.formats || ["REMUX", "BLU-RAY", "WEB", "HDTV", "DVD", "TELESYNC", "CAM"];

              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isFmtEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Clapperboard className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Video Format & Source Badges</h4>
                        <p className="text-[10px] text-theme-muted">Remux, Blu-ray, Web-DL, Telesync, CAM</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("video_format")}
                      title={isFmtEnabled ? "Disable Video Format Badges" : "Enable Video Format Badges"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isFmtEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isFmtEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isFmtEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      {/* Position & Offsets */}
                      <div className="flex items-start gap-2.5">
                        <PositionPicker
                          value={fmtBadge.position || "top-right"}
                          onChange={(p) => updateBadge("video_format", { position: p })}
                        />
                        <div className="grid grid-cols-2 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X (px)</label>
                            <input
                              type="number"
                              value={fmtBadge.offset_x ?? 30}
                              onChange={(e) => updateBadge("video_format", { offset_x: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y (px)</label>
                            <input
                              type="number"
                              value={fmtBadge.offset_y ?? 30}
                              onChange={(e) => updateBadge("video_format", { offset_y: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Format Badges Grid */}
                      <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Enabled Source Formats</label>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {[
                            { id: "REMUX", label: "Remux" },
                            { id: "BLU-RAY", label: "Blu-ray" },
                            { id: "WEB", label: "Web-DL" },
                            { id: "HDTV", label: "HDTV" },
                            { id: "DVD", label: "DVD / SDTV" },
                            { id: "TELESYNC", label: "Telesync / TS" },
                            { id: "CAM", label: "Cam / HD-CAM" }
                          ].map((f) => {
                            const isChecked = activeFormats.includes(f.id);
                            return (
                              <label key={f.id} className="flex items-center gap-2 p-1.5 rounded-lg bg-theme-hover/40 border border-theme/40 cursor-pointer hover:bg-theme-hover">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...activeFormats, f.id]
                                      : activeFormats.filter(x => x !== f.id);
                                    updateBadge("video_format", { formats: next });
                                  }}
                                  className="rounded bg-theme-card border-theme text-theme-primary focus:ring-0 w-3.5 h-3.5"
                                />
                                <span className="font-semibold text-xs text-theme-text truncate">{f.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 3. Age & Content Ratings Card
            const renderAgeRatingCard = () => {
              const ageBadge = badges.age_rating || (badges.rating?.source !== "ratings" ? badges.rating : null) || {};
              const isAgeEnabled = Boolean(ageBadge.enabled);
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isAgeEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <ShieldCheck className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Age & Content Ratings</h4>
                        <p className="text-[10px] text-theme-muted">Common Sense Media / FSK / MPAA</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextVal = !isAgeEnabled;
                        updateBadge("age_rating", { ...ageBadge, enabled: nextVal });
                        updateBadge("rating", { ...ageBadge, enabled: nextVal });
                      }}
                      title={isAgeEnabled ? "Disable Age Ratings" : "Enable Age Ratings"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isAgeEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isAgeEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isAgeEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      <div className="space-y-0.5">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Rating Authority</label>
                        <select
                          value={ageBadge.source || "commonsense"}
                          onChange={(e) => {
                            updateBadge("age_rating", { source: e.target.value });
                            updateBadge("rating", { source: e.target.value });
                          }}
                          className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                        >
                          <option value="commonsense">Common Sense Media (10+, 14+, etc.)</option>
                          <option value="content_rating_de">German FSK Rating (FSK 0, 6, 12, 16, 18)</option>
                          <option value="content_rating_us_movie">US Content Rating (MPAA: PG, PG-13, R)</option>
                          <option value="content_rating_uk">UK BBFC Rating (U, PG, 12A, 15, 18)</option>
                        </select>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <PositionPicker
                          value={ageBadge.position || "bottom-left"}
                          onChange={(p) => {
                            updateBadge("age_rating", { position: p });
                            updateBadge("rating", { position: p });
                          }}
                        />
                        <div className="grid grid-cols-3 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X</label>
                            <input
                              type="number"
                              value={ageBadge.offset_x ?? 255}
                              onChange={(e) => {
                                const val = parseInt(e.target.value) || 0;
                                updateBadge("age_rating", { offset_x: val });
                                updateBadge("rating", { offset_x: val });
                              }}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y</label>
                            <input
                              type="number"
                              value={ageBadge.offset_y ?? 37}
                              onChange={(e) => {
                                const val = parseInt(e.target.value) || 0;
                                updateBadge("age_rating", { offset_y: val });
                                updateBadge("rating", { offset_y: val });
                              }}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Box Width</label>
                            <input
                              type="number"
                              value={ageBadge.back_width ?? 230}
                              onChange={(e) => {
                                const val = parseInt(e.target.value) || 230;
                                updateBadge("age_rating", { back_width: val });
                                updateBadge("rating", { back_width: val });
                              }}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 4. Audio Languages Flags Card
            const renderAudioLanguagesCard = (contextDesc = "Badges for audio tracks (DE, EN, JA, etc.)") => {
              const activeLangs = badges.audio_languages?.languages || [];
              const isLangEnabled = Boolean(badges.audio_languages?.enabled);
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isLangEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Audio Languages Flags</h4>
                        <p className="text-[10px] text-theme-muted">{contextDesc}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("audio_languages")}
                      title={isLangEnabled ? "Disable Languages" : "Enable Languages"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isLangEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isLangEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isLangEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      {/* Active Languages Chips + Add Inline */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[9px] font-semibold text-theme-muted uppercase tracking-wider">
                            Active Flags ({activeLangs.length})
                          </label>
                          {activeLangs.length > 0 && (
                            <button
                              type="button"
                              onClick={() => updateBadge("audio_languages", { languages: [] })}
                              className="text-[10px] text-rose-400 hover:underline"
                            >
                              Clear All
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1 p-1.5 bg-theme-hover/40 border border-theme rounded-lg min-h-[30px] items-center">
                          {activeLangs.map((lang) => (
                            <span
                              key={lang}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-theme-primary text-white text-[10px] font-bold shadow-sm"
                            >
                              <span>{lang.toUpperCase()}</span>
                              <button
                                type="button"
                                onClick={() => updateBadge("audio_languages", {
                                  languages: activeLangs.filter(l => l !== lang)
                                })}
                                className="hover:opacity-75"
                                title={`Remove ${lang.toUpperCase()}`}
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          ))}
                          {activeLangs.length === 0 && (
                            <span className="text-[11px] text-theme-muted px-1">None selected</span>
                          )}
                        </div>
                      </div>

                      {/* Add Custom + Presets Inline */}
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={customLangInput}
                            onChange={(e) => setCustomLangInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleAddCustomLang();
                              }
                            }}
                            placeholder="Add code (e.g. TR, CA-VALENCIA)..."
                            maxLength={24}
                            className="flex-1 bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono uppercase focus:outline-none focus:border-theme-primary"
                          />
                          <button
                            type="button"
                            onClick={handleAddCustomLang}
                            disabled={!customLangInput.trim()}
                            className="px-2.5 py-1 rounded-lg bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold disabled:opacity-40 transition-all shrink-0"
                          >
                            + Add
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {POPULAR_LANGUAGES.map((lang) => {
                            const isSel = activeLangs.includes(lang.code);
                            return (
                              <button
                                key={lang.code}
                                type="button"
                                onClick={() => {
                                  const next = isSel
                                    ? activeLangs.filter(c => c !== lang.code)
                                    : [...activeLangs, lang.code];
                                  updateBadge("audio_languages", { languages: next });
                                }}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-all ${
                                  isSel
                                    ? "bg-theme-primary text-white border-theme-primary"
                                    : "bg-theme-hover/60 border-theme text-theme-muted hover:text-theme-text"
                                }`}
                              >
                                {isSel ? "✓ " : "+ "}{lang.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {curLib?.media_type === "show" && (
                        <label className="block space-y-1 text-xs text-theme-text">
                          <span>{t("dynamicOverlays.parentLanguageMode.label")}</span>
                          <select
                            aria-label={t("dynamicOverlays.parentLanguageMode.label")}
                            value={badges.audio_languages?.template_variables?.parent_language_mode || "preferred_then_frequency"}
                            onChange={event => updateBadge("audio_languages", {
                              template_variables: {
                                ...badges.audio_languages?.template_variables,
                                parent_language_mode: event.target.value
                              }
                            })}
                            className="w-full min-w-0 bg-theme-hover border border-theme rounded-lg px-2 py-1.5 text-xs text-theme-text"
                          >
                            <option value="frequency">{t("dynamicOverlays.parentLanguageMode.frequency")}</option>
                            <option value="preferred_then_frequency">{t("dynamicOverlays.parentLanguageMode.preferredThenFrequency")}</option>
                          </select>
                          <span className="block text-[11px] leading-relaxed text-theme-muted">{t("dynamicOverlays.parentLanguageMode.help")}</span>
                        </label>
                      )}

                      {/* Position & Offsets */}
                      <div className="flex items-start gap-2.5 pt-1 border-t border-theme/40">
                        <PositionPicker
                          value={badges.audio_languages?.position || "bottom-left"}
                          onChange={(p) => updateBadge("audio_languages", { position: p })}
                        />
                        <label className="flex items-center gap-2 text-xs text-theme-text"><input type="checkbox" checked={Boolean(badges.audio_languages?.show_labels)} onChange={event => updateBadge("audio_languages", { show_labels: event.target.checked })} />Show Language Codes</label>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X</label>
                            <input
                              type="number"
                              value={badges.audio_languages?.offset_x !== undefined && badges.audio_languages?.offset_x !== null && badges.audio_languages?.offset_x !== 0 ? badges.audio_languages.offset_x : 30}
                              onChange={(e) => updateBadge("audio_languages", { offset_x: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y</label>
                            <input
                              type="number"
                              value={badges.audio_languages?.offset_y !== undefined && badges.audio_languages?.offset_y !== null && badges.audio_languages?.offset_y !== 0 ? badges.audio_languages.offset_y : (curLib?.media_type === "show" ? 30 : 35)}
                              onChange={(e) => updateBadge("audio_languages", { offset_y: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Max Limit</label>
                            <input
                              type="number"
                              min={1}
                              value={badges.audio_languages?.limit ?? 5}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw === "") {
                                  updateBadge("audio_languages", { limit: "" });
                                  return;
                                }
                                const parsed = parseInt(raw, 10);
                                if (Number.isFinite(parsed) && parsed >= 1) {
                                  updateBadge("audio_languages", { limit: parsed });
                                }
                              }}
                              onBlur={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                if (!Number.isFinite(parsed) || parsed < 1) {
                                  updateBadge("audio_languages", { limit: 5 });
                                }
                              }}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Radius (px)</label>
                            <input
                              type="number"
                              min={0}
                              max={50}
                              value={badges.audio_languages?.back_radius ?? 15}
                              onChange={(e) => updateBadge("audio_languages", { back_radius: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            const renderSupplementalBadges = () => (
              <div className="space-y-4">
                {[
                  ["subtitle_languages", "Subtitle Languages"],
                  ["aspect", "Aspect Ratio"],
                  ["studio", "Studio Logo"],
                  ["streaming", "Streaming Services"],
                  ["ribbon", "Award / Chart Ribbon"],
                  ...(!isTv ? [["mediastinger", "Media Stinger"]] : [])
                ].map(([key, label]) => {
                  const badge = badges[key] || {};
                  const defaultLevel = key === "subtitle_languages"
                    ? (isTv ? "episode" : "movie")
                    : (key === "mediastinger" ? "movie" : (isTv ? "show" : "movie"));
                  const defaultPosition = key === "ribbon"
                    ? "bottom-right"
                    : (key === "mediastinger" ? "top-right" : "bottom-center");
                  const defaultOffsetX = key === "ribbon" ? 0 : (key === "mediastinger" ? 15 : (key === "subtitle_languages" ? 48 : 0));
                  const defaultOffsetY = key === "ribbon" ? 0 : (key === "mediastinger" ? 15 : (key === "subtitle_languages" ? 37 : 150));
                  const levelOptions = key === "mediastinger" ? ["movie", "all"] : ["movie", "show", "season", "episode", "all"];
                  return (
                    <section key={key} className="border border-theme rounded-lg p-3 space-y-3">
                      <label className="flex items-center justify-between gap-3 text-xs font-semibold text-theme-text">
                        {label}
                        <input
                          type="checkbox"
                          checked={Boolean(badge.enabled)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            if (checked && key === "ribbon") {
                              updateBadge(key, {
                                enabled: true,
                                level: badge.level || defaultLevel,
                                style: badge.style || "yellow",
                                position: badge.position || defaultPosition,
                                offset_x: badge.offset_x ?? defaultOffsetX,
                                offset_y: badge.offset_y ?? defaultOffsetY
                              });
                            } else if (checked && key === "mediastinger") {
                              updateBadge(key, {
                                enabled: true,
                                level: badge.level || defaultLevel,
                                position: badge.position || defaultPosition,
                                offset_x: badge.offset_x ?? defaultOffsetX,
                                offset_y: badge.offset_y ?? defaultOffsetY,
                                back_color: badge.back_color ?? "#00000099",
                                back_width: badge.back_width ?? 105,
                                back_height: badge.back_height ?? 105
                              });
                            } else {
                              updateBadge(key, { enabled: checked });
                            }
                          }}
                        />
                      </label>
                      {badge.enabled && <>
                        <select aria-label={`${label} target`} value={badge.level || defaultLevel} onChange={(event) => updateBadge(key, { level: event.target.value })} className="w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text">
                          {levelOptions.map(level => <option key={level} value={level}>{level}</option>)}
                        </select>
                        {key === "subtitle_languages" && <input aria-label="Subtitle language codes" value={(badge.languages || ["de", "en"]).join(", ")} onChange={(event) => updateBadge(key, { languages: event.target.value.split(",").map(code => code.trim()).filter(Boolean) })} className="w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" />}
                        {key === "subtitle_languages" && <label className="flex items-center gap-2 text-xs text-theme-text"><input type="checkbox" checked={Boolean(badge.show_labels)} onChange={event => updateBadge(key, { show_labels: event.target.checked })} />Show Language Codes</label>}
                        {key === "ribbon" && (
                          <div className="space-y-2">
                            <label className="text-xs text-theme-muted block">
                              Ribbon Style
                              <select
                                aria-label="Ribbon style"
                                value={badge.style || "yellow"}
                                onChange={(event) => updateBadge(key, { style: event.target.value })}
                                className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                              >
                                <option value="yellow">Yellow (Default)</option>
                                <option value="red">Red</option>
                                <option value="black">Black</option>
                                <option value="gray">Gray</option>
                              </select>
                            </label>
                            <p className="text-[11px] text-theme-muted">
                              Highlights winners &amp; top lists (Oscars, Emmys, Golden Globes, IMDb Top 250, Rotten Tomatoes, Metacritic).
                            </p>
                          </div>
                        )}
                        {key === "mediastinger" && (
                          <div className="space-y-2">
                            <div className="space-y-1">
                              <label className="text-xs text-theme-muted block">
                                Background Color
                                <input
                                  aria-label="Media Stinger background color"
                                  type="text"
                                  value={badge.back_color ?? "#00000099"}
                                  onChange={(event) => updateBadge(key, { back_color: event.target.value })}
                                  className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text font-mono"
                                />
                              </label>
                              <div className="flex flex-wrap gap-1">
                                {[
                                  { label: "Dark Glass", val: "#00000099" },
                                  { label: "Solid Dark", val: "#000000E6" },
                                  { label: "Transparent", val: "#00000000" }
                                ].map((preset) => (
                                  <button
                                    key={preset.val}
                                    type="button"
                                    onClick={() => updateBadge(key, { back_color: preset.val })}
                                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                      String(badge.back_color ?? "#00000099").toLowerCase() === preset.val.toLowerCase()
                                        ? "bg-theme-primary text-white border-theme-primary"
                                        : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                                    }`}
                                  >
                                    {preset.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="text-xs text-theme-muted">
                                Width (px)
                                <input
                                  aria-label="Media Stinger width"
                                  type="number"
                                  min="1"
                                  value={badge.back_width ?? 105}
                                  onChange={(event) => updateBadge(key, { back_width: Number(event.target.value) })}
                                  className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text font-mono"
                                />
                              </label>
                              <label className="text-xs text-theme-muted">
                                Height (px)
                                <input
                                  aria-label="Media Stinger height"
                                  type="number"
                                  min="1"
                                  value={badge.back_height ?? 105}
                                  onChange={(event) => updateBadge(key, { back_height: Number(event.target.value) })}
                                  className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text font-mono"
                                />
                              </label>
                            </div>
                            <p className="text-[11px] text-theme-muted">
                              Shown when TMDb keywords include <span className="font-mono">aftercreditsstinger</span> or <span className="font-mono">duringcreditsstinger</span> (Movies only).
                            </p>
                          </div>
                        )}
                        {key === "streaming" && <>
                          <label className="text-xs text-theme-muted">Country
                            <input aria-label="Streaming country code" maxLength={2} value={badge.region || "US"} onChange={event => updateBadge(key, { region: event.target.value.toUpperCase() })} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" />
                          </label>
                          <div className="flex flex-wrap gap-3">
                            {[["flatrate", "Subscription"], ["free", "Free"], ["ads", "With Ads"], ["rent", "Rent"], ["buy", "Buy"]].map(([availability, text]) => (
                              <label key={availability} className="flex items-center gap-1 text-xs text-theme-text"><input type="checkbox" checked={(badge.availability_types || ["flatrate"]).includes(availability)} onChange={event => updateBadge(key, { availability_types: event.target.checked ? [...(badge.availability_types || ["flatrate"]), availability] : (badge.availability_types || ["flatrate"]).filter(value => value !== availability) })} />{text}</label>
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <select aria-label="Streaming logo style" value={badge.style || "color"} onChange={event => updateBadge(key, { style: event.target.value })} className="bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"><option value="color">Color</option><option value="white">White</option></select>
                            <select aria-label="Streaming logo direction" value={badge.orientation || "vertical"} onChange={event => updateBadge(key, { orientation: event.target.value })} className="bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option></select>
                            <label className="text-xs text-theme-muted">Logo Limit<input aria-label="Streaming logo limit" type="number" min="0" max="22" value={badge.limit ?? 3} onChange={event => updateBadge(key, { limit: Number(event.target.value) })} className="w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" /></label>
                            <label className="text-xs text-theme-muted">Spacing<input aria-label="Streaming logo spacing" type="number" min="0" value={badge.spacing ?? 115} onChange={event => updateBadge(key, { spacing: Number(event.target.value) })} className="w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" /></label>
                          </div>
                          <a href="https://www.justwatch.com/" target="_blank" rel="noreferrer" className="text-xs text-theme-muted underline">Availability: TMDb / JustWatch</a>
                        </>}
                        <PositionPicker value={badge.position || defaultPosition} onChange={position => updateBadge(key, { position })} />
                        <div className="grid grid-cols-2 gap-2">
                          {["x", "y"].map(axis => <label key={axis} className="text-xs text-theme-muted">{axis.toUpperCase()}<input type="number" value={badge[`offset_${axis}`] ?? (axis === "x" ? defaultOffsetX : defaultOffsetY)} onChange={event => updateBadge(key, { [`offset_${axis}`]: Number(event.target.value) })} className="w-full bg-theme-hover border border-theme rounded-lg p-2 text-theme-text" /></label>)}
                        </div>
                      </>}
                    </section>
                  );
                })}
              </div>
            );

            // 5. Media Runtime Duration Card
            const renderRuntimeCard = (contextDesc = "Duration badge (e.g. 24 min / 124 min)") => {
              const isRtEnabled = Boolean(badges.runtime?.enabled);
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isRtEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Clock className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Media Runtime Duration</h4>
                        <p className="text-[10px] text-theme-muted">{contextDesc}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("runtime")}
                      title={isRtEnabled ? "Disable Runtime" : "Enable Runtime"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isRtEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isRtEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isRtEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      <div className="space-y-0.5">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase flex items-center justify-between">
                          <span>Overlay Scope</span>
                          <span className="text-[9px] text-theme-primary font-mono">{badges.runtime?.level || (isTv ? "episode" : "movie")}</span>
                        </label>
                        <select
                          value={badges.runtime?.level || (isTv ? "episode" : "movie")}
                          onChange={(e) => updateBadge("runtime", { level: e.target.value })}
                          className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                        >
                          <option value="all">All Library Items (all)</option>
                          {isTv ? (
                            <>
                              <option value="episode">Episode Titlecards & Backdrops (16:9)</option>
                              <option value="season">Season Posters (2:3)</option>
                              <option value="show">Show Main Poster (2:3)</option>
                            </>
                          ) : (
                            <>
                              <option value="movie">Movie Posters (2:3) & Backdrops (16:9)</option>
                            </>
                          )}
                        </select>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <PositionPicker
                          value={badges.runtime?.position || "bottom-right"}
                          onChange={(p) => updateBadge("runtime", { position: p })}
                        />
                        <div className="grid grid-cols-2 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X</label>
                            <input
                              type="number"
                              value={badges.runtime?.offset_x ?? (isTv ? 18 : 140)}
                              onChange={(e) => updateBadge("runtime", { offset_x: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y</label>
                            <input
                              type="number"
                              value={badges.runtime?.offset_y ?? (isTv ? 20 : 37)}
                              onChange={(e) => updateBadge("runtime", { offset_y: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Contrast Background Pill Controls */}
                      <div className="p-2.5 rounded-lg bg-theme-hover/40 border border-theme/50 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-semibold text-theme-text flex items-center gap-1.5">
                            <Palette className="w-3 h-3 text-theme-primary" />
                            <span>Contrast Pill Background</span>
                          </label>
                          <span className="text-[9px] font-mono text-theme-muted">
                            {badges.runtime?.back_color || "#00000000"}
                          </span>
                        </div>

                        {/* Preset Buttons */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1">
                          {[
                            { label: "Transparent", val: "#00000000" },
                            { label: "Dark Glass", val: "#00000099" },
                            { label: "Solid Dark", val: "#000000E6" },
                            { label: "Light Glass", val: "#FFFFFF99" },
                            { label: "Solid Light", val: "#FFFFFFAA" }
                          ].map((preset) => {
                            const isCurrent = (badges.runtime?.back_color || "#00000000").toLowerCase() === preset.val.toLowerCase();
                            return (
                              <button
                                key={preset.val}
                                type="button"
                                onClick={() => updateBadge("runtime", { back_color: preset.val })}
                                className={`px-1.5 py-1 rounded text-[10px] font-semibold border transition-all truncate ${
                                  isCurrent
                                    ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                    : "bg-theme-card border-theme text-theme-muted hover:text-theme-text"
                                }`}
                                title={preset.val}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Fine-tuning row: Hex, Radius, Width, Height */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 border-t border-theme/30">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Color Hex</label>
                            <input
                              type="text"
                              value={badges.runtime?.back_color ?? "#00000000"}
                              onChange={(e) => updateBadge("runtime", { back_color: e.target.value })}
                              placeholder="#00000000"
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Radius (px)</label>
                            <input
                              type="number"
                              min="0"
                              max="50"
                              value={badges.runtime?.back_radius ?? 15}
                              onChange={(e) => updateBadge("runtime", { back_radius: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Width (px)</label>
                            <input
                              type="number"
                              value={badges.runtime?.back_width ?? 205}
                              onChange={(e) => updateBadge("runtime", { back_width: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Height (px)</label>
                            <input
                              type="number"
                              value={badges.runtime?.back_height ?? 80}
                              onChange={(e) => updateBadge("runtime", { back_height: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs text-theme-muted">Label<input aria-label="Saved runtime label" value={badges.runtime?.text || ""} onChange={event => updateBadge("runtime", { text: event.target.value })} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" /></label>
                        <label className="text-xs text-theme-muted">Format<select aria-label="Saved runtime format" value={badges.runtime?.format || "<<runtimeH>>h <<runtimeM>>m"} onChange={event => updateBadge("runtime", { format: event.target.value })} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"><option value="<<runtimeH>>h <<runtimeM>>m">Hours / Minutes</option><option value="<<runtime>> min">Total Minutes</option></select></label>
                      </div>

                      {/* Runtime Text Size & Font Styling */}
                      <div className="p-2.5 rounded-lg bg-theme-hover/40 border border-theme/50 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-semibold text-theme-text flex items-center gap-1.5">
                            <Clock className="w-3 h-3 text-theme-primary" />
                            <span>Text Font Size (px)</span>
                          </label>
                          <span className="text-[9px] font-mono text-theme-primary font-bold">
                            {(badges.runtime?.font_size ?? (isTv ? 52 : 40))}px
                            {isTv && (badges.runtime?.font_size ?? 52) >= 50 && " (Crisp on 4K/Emby)"}
                          </span>
                        </div>

                        {/* Size Presets */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1">
                          {[
                            { label: "Compact 36px", size: 36 },
                            { label: isTv ? "Normal 44px" : "Standard 40px", size: isTv ? 44 : 40 },
                            { label: isTv ? "Titlecard 52px" : "Medium 44px", size: isTv ? 52 : 44 },
                            { label: isTv ? "Large 60px" : "Large 52px", size: isTv ? 60 : 52 },
                            { label: isTv ? "Extra Large 70px" : "Extra Large 60px", size: isTv ? 70 : 60 }
                          ].map((preset) => {
                            const curSize = badges.runtime?.font_size ?? (isTv ? 52 : 40);
                            const isCurrent = Number(curSize) === preset.size;
                            return (
                              <button
                                key={preset.size}
                                type="button"
                                onClick={() => updateBadge("runtime", { font_size: preset.size })}
                                className={`px-1.5 py-1 rounded text-[10px] font-semibold border transition-all truncate ${
                                  isCurrent
                                    ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                    : "bg-theme-card border-theme text-theme-muted hover:text-theme-text"
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Font Family Selector */}
                        <div className="space-y-0.5 pt-1 border-t border-theme/30">
                          <label className="text-[9px] font-semibold text-theme-muted uppercase">Font Family</label>
                          <select
                            value={badges.runtime?.font || ""}
                            onChange={(e) => updateBadge("runtime", { font: e.target.value })}
                            className="w-full bg-theme-card border border-theme rounded-md px-2 py-1 text-xs text-theme-text font-medium"
                          >
                            <option value="">Default Font</option>
                            {(availableFonts || []).map((f) => (
                              <option key={f} value={f}>
                                {f.replace(/\.(ttf|otf|woff2?)$/i, "")}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Custom px input with explanatory note */}
                        <div className="flex items-center gap-2 pt-1 border-t border-theme/30">
                          <div className="flex-1 space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Custom Font Size (px)</label>
                            <input
                              type="number"
                              min="20"
                              max="120"
                              value={badges.runtime?.font_size ?? (isTv ? 52 : 40)}
                              onChange={(e) => updateBadge("runtime", { font_size: parseInt(e.target.value) || (isTv ? 52 : 40) })}
                              className="w-full bg-theme-card border border-theme rounded-md px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <p className="flex-1 text-[10px] text-theme-muted leading-tight">
                            {isTv ? (
                              <span>Default for titlecards is <span className="font-semibold text-theme-text">52px</span> so numbers stay sharp and legible in small Emby/Jellyfin thumbnails.</span>
                            ) : (
                              <span>Default for movie posters is <span className="font-semibold text-theme-text">40px</span> so text remains cleanly aligned in poster margins.</span>
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 5b. Genre Badge Card (primary or priority + optional inline star rating)
            const renderGenresCard = () => {
              const g = badges.genres || {};
              const isGenresEnabled = Boolean(g.enabled);
              const gMode = String(g.genre_mode || "primary").toLowerCase();
              const gIncRating = Boolean(g.include_rating);
              const gPrioText = Array.isArray(g.genre_priority)
                ? g.genre_priority.join(", ")
                : String(g.genre_priority || "");
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isGenresEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme shrink-0">
                        <Tag className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-bold text-xs text-theme-text">{t("dynamicOverlays.genres.cardTitle")}</h4>
                        <p className="text-[10px] text-theme-muted">{t("dynamicOverlays.genres.cardSubtitle")}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("genres")}
                      aria-label={t("dynamicOverlays.genres.cardTitle")}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isGenresEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition duration-200 ease-in-out ${
                          isGenresEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isGenresEnabled && (
                    <div className="mt-3 pt-3 border-t border-theme/50 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.levelLabel")}
                          <select
                            value={g.level || (isTv ? "show" : "movie")}
                            onChange={(e) => updateBadge("genres", { level: e.target.value })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          >
                            <option value="movie">movie</option>
                            <option value="show">show</option>
                            <option value="season">season</option>
                            <option value="episode">episode</option>
                            <option value="all">all</option>
                          </select>
                        </label>
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.modeLabel")}
                          <select
                            value={gMode}
                            onChange={(e) => updateBadge("genres", { genre_mode: e.target.value })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          >
                            <option value="primary">{t("dynamicOverlays.genres.modePrimary")}</option>
                            <option value="priority">{t("dynamicOverlays.genres.modePriority")}</option>
                          </select>
                        </label>
                      </div>

                      {gMode === "priority" && (
                        <div className="space-y-2">
                          <label className="block text-xs text-theme-muted">
                            {t("dynamicOverlays.genres.priorityLabel")}
                            <input
                              type="text"
                              value={gPrioText}
                              placeholder={t("dynamicOverlays.genres.priorityPlaceholder")}
                              onChange={(e) =>
                                updateBadge("genres", {
                                  genre_priority: e.target.value
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                })
                              }
                              className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                            />
                          </label>
                          <label className="inline-flex items-center gap-2 text-xs text-theme-muted cursor-pointer">
                            <input
                              type="checkbox"
                              checked={g.fallback_to_primary !== false}
                              onChange={(e) => updateBadge("genres", { fallback_to_primary: e.target.checked })}
                              className="rounded border-theme text-theme-primary focus:ring-theme-primary"
                            />
                            <span>{t("dynamicOverlays.genres.fallbackLabel")}</span>
                          </label>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.maxGenresLabel")}
                          <input
                            type="number"
                            min={1}
                            max={5}
                            value={g.max_genres ?? 1}
                            onChange={(e) => updateBadge("genres", { max_genres: Math.max(1, Math.min(5, parseInt(e.target.value, 10) || 1)) })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          />
                        </label>
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.separatorLabel")}
                          <input
                            type="text"
                            value={g.genre_separator ?? " · "}
                            onChange={(e) => updateBadge("genres", { genre_separator: e.target.value })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          />
                        </label>
                      </div>

                      <label className="flex items-center gap-2 text-xs text-theme-text font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={gIncRating}
                          onChange={(e) =>
                            updateBadge("genres", {
                              include_rating: e.target.checked,
                              ...(e.target.checked && !g.back_color ? { back_color: "#00000000" } : {}),
                            })
                          }
                          className="rounded border-theme text-theme-primary focus:ring-theme-primary"
                        />
                        <span>{t("dynamicOverlays.genres.includeRatingLabel")}</span>
                      </label>

                      {gIncRating && (
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs text-theme-muted">
                            {t("dynamicOverlays.genres.ratingSourceLabel")}
                            <select
                              value={g.rating_source || "imdb"}
                              onChange={(e) => updateBadge("genres", { rating_source: e.target.value })}
                              className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                            >
                              {["imdb", "tmdb", "tomatoes", "tomatoesaudience", "mdblist", "omdb", "trakt", "mal"].map((src) => (
                                <option key={src} value={src}>{src}</option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs text-theme-muted">
                            {t("dynamicOverlays.genres.bulletLabel")}
                            <input
                              type="text"
                              value={g.bullet_separator ?? " • "}
                              onChange={(e) => updateBadge("genres", { bullet_separator: e.target.value })}
                              className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                            />
                          </label>
                        </div>
                      )}

                      <div className="grid grid-cols-3 gap-2">
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.positionLabel")}
                          <select
                            value={g.position || (gIncRating ? "bottom-center" : "top-left")}
                            onChange={(e) => updateBadge("genres", { position: e.target.value })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          >
                            {["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"].map((pos) => (
                              <option key={pos} value={pos}>{pos}</option>
                            ))}
                          </select>
                        </label>
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.offsetXLabel")}
                          <input
                            type="number"
                            value={g.offset_x ?? (gIncRating ? 0 : 40)}
                            onChange={(e) => updateBadge("genres", { offset_x: parseInt(e.target.value, 10) || 0 })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          />
                        </label>
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.offsetYLabel")}
                          <input
                            type="number"
                            value={g.offset_y ?? 40}
                            onChange={(e) => updateBadge("genres", { offset_y: parseInt(e.target.value, 10) || 0 })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.fontSizeLabel")}
                          <input
                            type="number"
                            min={12}
                            max={120}
                            value={g.font_size ?? (gIncRating ? 42 : 40)}
                            onChange={(e) => updateBadge("genres", { font_size: parseInt(e.target.value, 10) || 40 })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                          />
                        </label>
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.fontColorLabel")}
                          <input
                            type="text"
                            value={g.font_color || (gIncRating ? "#E5E5E5" : "#FFFFFF")}
                            onChange={(e) => updateBadge("genres", { font_color: e.target.value })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text font-mono"
                          />
                        </label>
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.starColorLabel")}
                          <input
                            type="text"
                            value={g.star_color || g.font_color || "#E5E5E5"}
                            onChange={(e) => updateBadge("genres", { star_color: e.target.value })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text font-mono"
                          />
                        </label>
                        <label className="text-xs text-theme-muted">
                          {t("dynamicOverlays.genres.backColorLabel")}
                          <input
                            type="text"
                            value={g.back_color ?? (gIncRating ? "#00000000" : "#000000B3")}
                            onChange={(e) => updateBadge("genres", { back_color: e.target.value })}
                            className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text font-mono"
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 6. Series Status Banner Card (Show only)
            const renderStatusCard = () => {
              const isStatusEnabled = Boolean(badges.status?.enabled);
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isStatusEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Activity className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Series Status Banner</h4>
                        <p className="text-[10px] text-theme-muted">Airing, Returning, Ended, Canceled</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("status")}
                      title={isStatusEnabled ? "Disable Status Banner" : "Enable Status Banner"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isStatusEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isStatusEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isStatusEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      {/* Target Scope / Builder Level */}
                      <div className="space-y-0.5">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase flex items-center justify-between">
                          <span>Target Scope / Builder Level</span>
                          <span className="text-[9px] text-theme-primary font-mono">{badges.status?.level || "show"}</span>
                        </label>
                        <select
                          value={badges.status?.level || "show"}
                          onChange={(e) => updateBadge("status", { level: e.target.value })}
                          className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                        >
                          <option value="show">Show Main Posters (show)</option>
                          <option value="season">Season Posters (season)</option>
                          <option value="episode">Episode Titlecards & Backdrops (episode)</option>
                          <option value="all">All Library Items (all)</option>
                        </select>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <PositionPicker
                          value={badges.status?.position || "bottom-center"}
                          onChange={(p) => updateBadge("status", { position: p })}
                        />
                        <div className="grid grid-cols-3 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X</label>
                            <input
                              type="number"
                              value={badges.status?.offset_x ?? 0}
                              onChange={(e) => updateBadge("status", { offset_x: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y</label>
                            <input
                              type="number"
                              value={badges.status?.offset_y ?? 23}
                              onChange={(e) => updateBadge("status", { offset_y: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Font Size</label>
                            <input
                              type="number"
                              value={badges.status?.font_size ?? 80}
                              onChange={(e) => updateBadge("status", { font_size: parseInt(e.target.value) || 80 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Per-State Toggles, Custom Text & Font Colors */}
                      {(() => {
                        const statusColors = { ...DEFAULT_STATUS_COLORS, ...(badges.status?.colors || {}) };
                        const statusStates = { ...DEFAULT_STATUS_STATES, ...(badges.status?.states || {}) };
                        const statusTexts = { ...DEFAULT_STATUS_TEXTS, ...(badges.status?.texts || {}) };
                        return (
                          <div className="p-2.5 rounded-lg bg-theme-hover/40 border border-theme/50 space-y-2">
                            <div className="flex items-center justify-between">
                              <label className="text-[10px] font-semibold text-theme-text uppercase tracking-wider">
                                Status States &amp; Colors
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  updateBadge("status", {
                                    colors: { ...DEFAULT_STATUS_COLORS },
                                    states: { ...DEFAULT_STATUS_STATES },
                                    texts: { ...DEFAULT_STATUS_TEXTS },
                                  });
                                  if (selectedSaveLibrary === selectedVisualLib) {
                                    setPreviewStatusColors({ ...DEFAULT_STATUS_COLORS });
                                    const activeKey = normalizeStatusStateKey(previewStatus);
                                    if (activeKey) {
                                      setPreviewStatusColor(DEFAULT_STATUS_COLORS[activeKey]);
                                    }
                                    setPreviewTimestamp(Date.now());
                                  }
                                }}
                                className="text-[10px] text-theme-muted hover:text-theme-primary transition-colors"
                              >
                                Reset Defaults
                              </button>
                            </div>
                            <div className="space-y-1.5">
                              {STATUS_STATE_META.map((meta) => {
                                const isChecked = statusStates[meta.key] !== false;
                                const stateColor = statusColors[meta.key] || meta.defaultColor;
                                const handleStateColorUpdate = (nextColor) => {
                                  updateBadge("status", {
                                    colors: { ...statusColors, [meta.key]: nextColor },
                                  });
                                  if (selectedSaveLibrary === selectedVisualLib) {
                                    setPreviewStatusColors(prev => ({ ...prev, [meta.key]: nextColor }));
                                    if (normalizeStatusStateKey(previewStatus) === meta.key) {
                                      setPreviewStatusColor(nextColor);
                                    }
                                    setPreviewTimestamp(Date.now());
                                  }
                                };
                                return (
                                  <div key={meta.key} className="grid grid-cols-[auto_72px_1fr_auto] items-center gap-2">
                                    <input
                                      type="checkbox"
                                      aria-label={`Enable ${meta.label} status`}
                                      checked={isChecked}
                                      onChange={(e) => updateBadge("status", {
                                        states: { ...statusStates, [meta.key]: e.target.checked },
                                      })}
                                      className="rounded border-theme text-theme-primary focus:ring-theme-primary"
                                    />
                                    <span className={`text-[11px] font-semibold ${isChecked ? "text-theme-text" : "text-theme-muted line-through"}`}>
                                      {meta.label}
                                    </span>
                                    <input
                                      type="text"
                                      aria-label={`${meta.label} custom label`}
                                      value={statusTexts[meta.key] || ""}
                                      onChange={(e) => updateBadge("status", {
                                        texts: { ...statusTexts, [meta.key]: e.target.value },
                                      })}
                                      placeholder={meta.defaultText}
                                      disabled={!isChecked}
                                      className="w-full bg-theme-card border border-theme rounded-md px-2 py-1 text-[11px] text-theme-text disabled:opacity-50"
                                    />
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="color"
                                        aria-label={`${meta.label} font color picker`}
                                        value={toSafeColorPickerHex(stateColor, meta.defaultColor)}
                                        onChange={(e) => handleStateColorUpdate(e.target.value.toUpperCase())}
                                        disabled={!isChecked}
                                        className="h-6 w-7 cursor-pointer rounded border border-theme bg-transparent p-0.5 disabled:opacity-50"
                                      />
                                      <input
                                        type="text"
                                        aria-label={`${meta.label} font color`}
                                        value={stateColor}
                                        onChange={(e) => handleStateColorUpdate(e.target.value)}
                                        placeholder={meta.defaultColor}
                                        disabled={!isChecked}
                                        className="w-20 bg-theme-card border border-theme rounded-md px-1.5 py-1 text-[11px] text-theme-text font-mono disabled:opacity-50"
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Contrast Background Pill Controls */}
                      <div className="p-2.5 rounded-lg bg-theme-hover/40 border border-theme/50 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-semibold text-theme-text flex items-center gap-1.5">
                            <Palette className="w-3 h-3 text-theme-primary" />
                            <span>Contrast Pill Background</span>
                          </label>
                          <span className="text-[9px] font-mono text-theme-muted">
                            {badges.status?.back_color || "#00000000"}
                          </span>
                        </div>

                        {/* Preset Buttons */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1">
                          {[
                            { label: "Transparent", val: "#00000000" },
                            { label: "Dark Glass", val: "#00000099" },
                            { label: "Solid Dark", val: "#000000E6" },
                            { label: "Light Glass", val: "#FFFFFF99" },
                            { label: "Solid Light", val: "#FFFFFFAA" }
                          ].map((preset) => {
                            const isCurrent = (badges.status?.back_color || "#00000000").toLowerCase() === preset.val.toLowerCase();
                            return (
                              <button
                                key={preset.val}
                                type="button"
                                onClick={() => updateBadge("status", { back_color: preset.val })}
                                className={`px-1.5 py-1 rounded text-[10px] font-semibold border transition-all truncate ${
                                  isCurrent
                                    ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                    : "bg-theme-card border-theme text-theme-muted hover:text-theme-text"
                                }`}
                                title={preset.val}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Fine-tuning row: Hex, Radius, Width, Height */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 border-t border-theme/30">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Color Hex</label>
                            <input
                              type="text"
                              value={badges.status?.back_color ?? "#00000000"}
                              onChange={(e) => updateBadge("status", { back_color: e.target.value })}
                              placeholder="#00000000"
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Radius (px)</label>
                            <input
                              type="number"
                              min="0"
                              max="50"
                              value={badges.status?.back_radius ?? 15}
                              onChange={(e) => updateBadge("status", { back_radius: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Width (px)</label>
                            <input
                              type="number"
                              value={badges.status?.back_width ?? 965}
                              onChange={(e) => updateBadge("status", { back_width: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Height (px)</label>
                            <input
                              type="number"
                              value={badges.status?.back_height ?? 149}
                              onChange={(e) => updateBadge("status", { back_height: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-card border border-theme rounded-md px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 7. Streaming Network & Studio Logos Card (Show only)
            const renderNetworkCard = () => {
              const isNetEnabled = Boolean(badges.network?.enabled);
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isNetEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Tv className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">Network / Studio Logos</h4>
                        <p className="text-[10px] text-theme-muted">Netflix, HBO, Disney+, etc.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("network")}
                      title={isNetEnabled ? "Disable Network Logo" : "Enable Network Logo"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isNetEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isNetEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isNetEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2.5">
                      <div className="space-y-0.5">
                        <label className="text-[9px] font-semibold text-theme-muted uppercase">Placement Target</label>
                        <select
                          value={badges.network?.level || "season"}
                          onChange={(e) => updateBadge("network", { level: e.target.value })}
                          className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                        >
                          <option value="season">Season Posters (Recommended)</option>
                          <option value="show">Show Poster</option>
                          <option value="backdrop">Backdrop (16:9)</option>
                        </select>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <PositionPicker
                          value={badges.network?.position || "bottom-center"}
                          onChange={(p) => updateBadge("network", { position: p })}
                        />
                        <div className="grid grid-cols-2 gap-1.5 flex-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset X</label>
                            <input
                              type="number"
                              value={badges.network?.offset_x ?? 30}
                              onChange={(e) => updateBadge("network", { offset_x: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Offset Y</label>
                            <input
                              type="number"
                              value={badges.network?.offset_y ?? 50}
                              onChange={(e) => updateBadge("network", { offset_y: parseInt(e.target.value) || 0 })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // 8. AniMetaFill Anime Badges Card (Titlecard only)
            const renderAnimeCard = () => {
              const isAnimeEnabled = Boolean(badges.anime?.enabled);
              return (
                <div className={`p-3.5 sm:p-4 rounded-xl bg-theme-card border transition-all ${
                  isAnimeEnabled ? "border-theme shadow-sm" : "border-theme/60 opacity-80"
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-theme-hover text-theme-primary border border-theme">
                        <Zap className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-theme-text">AniMetaFill Anime Badges</h4>
                        <p className="text-[10px] text-theme-muted">Canon & Filler on Titlecards</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBadgeEnabled("anime")}
                      title={isAnimeEnabled ? "Disable Anime Badges" : "Enable Anime Badges"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isAnimeEnabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isAnimeEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {isAnimeEnabled && (
                    <div className="pt-3 mt-2.5 border-t border-theme/50 space-y-2">
                      <p className="text-[11px] text-theme-muted">
                        Automatically reads episode canon/filler status from AniMetaFill cache and composites badges onto title cards.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleTabChange("anime")}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-theme-hover border border-theme text-theme-text text-xs font-semibold hover:bg-theme-hover/80 transition-all"
                      >
                        <Sparkles className="w-3 h-3 text-theme-primary" />
                        <span>Configure AniMetaFill Library Rules</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            };

            const posterActiveCount = [
              badges.critic_rating?.enabled,
              badges.resolution?.enabled,
              badges.audio_codec?.enabled,
              badges.video_format?.enabled,
              badges.age_rating?.enabled || badges.rating?.enabled,
              badges.audio_languages?.enabled,
              badges.runtime?.enabled,
              isTv && badges.status?.enabled,
              isTv && badges.network?.enabled
            ].filter(Boolean).length;

            const backdropActiveCount = [
              featureSettings?.backdrop_overlays_enabled && (
                badges.critic_rating?.enabled ||
                badges.resolution?.enabled ||
                badges.audio_codec?.enabled ||
                badges.video_format?.enabled ||
                badges.age_rating?.enabled || badges.rating?.enabled ||
                badges.audio_languages?.enabled ||
                badges.runtime?.enabled ||
                (isTv && badges.status?.enabled) ||
                (isTv && badges.network?.enabled)
              ),
              badges.critic_rating?.enabled,
              badges.resolution?.enabled,
              badges.audio_codec?.enabled,
              badges.video_format?.enabled,
              badges.age_rating?.enabled || badges.rating?.enabled,
              badges.audio_languages?.enabled,
              badges.runtime?.enabled,
              isTv && badges.status?.enabled,
              isTv && badges.network?.enabled
            ].filter(Boolean).length;

            const seasonActiveCount = [
              badges.network?.enabled,
              badges.critic_rating?.enabled,
              badges.age_rating?.enabled || badges.rating?.enabled
            ].filter(Boolean).length;

            const titlecardActiveCount = [
              badges.runtime?.enabled,
              badges.audio_languages?.enabled,
              badges.anime?.enabled,
              badges.critic_rating?.enabled
            ].filter(Boolean).length;

            return (
              <div className="space-y-5">
                {/* LIBRARY HEADER INFO & CONTROLS */}
                <div className="p-3.5 rounded-2xl bg-theme-hover/30 border border-theme flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-theme-hover border border-theme text-theme-primary">
                      {isTv ? <Tv className="w-4 h-4" /> : <Film className="w-4 h-4" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-sm text-theme-text">{selectedVisualLib}</h3>
                        <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded-full bg-theme-hover border border-theme text-theme-muted">
                          {isTv ? "Series & Episodes" : "Movies"}
                        </span>
                      </div>
                      <p className="text-xs text-theme-muted mt-0.5">
                        Overlays are rendered dynamically in RAM. Clean asset files remain untouched.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Media Type Segmented Toggle */}
                    <div className="inline-flex p-0.5 rounded-xl bg-theme-hover border border-theme">
                      <button
                        type="button"
                        onClick={() => {
                          setIsVisualDirty(true);
                          setVisualConfig((prev) => {
                            const nextLibs = { ...prev.libraries };
                            const targetLib = { ...nextLibs[selectedVisualLib], media_type: "movie" };
                            nextLibs[selectedVisualLib] = targetLib;
                            return { ...prev, libraries: nextLibs };
                          });
                          if (activeAssetTarget === "season" || activeAssetTarget === "titlecard") {
                            setActiveAssetTarget("poster");
                          }
                        }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          !isTv
                            ? "bg-theme-primary text-white shadow-sm"
                            : "text-theme-muted hover:text-theme-text"
                        }`}
                        title="Set library type to Movies"
                      >
                        <Film className="w-3.5 h-3.5" />
                        <span>Movie</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsVisualDirty(true);
                          setVisualConfig((prev) => {
                            const nextLibs = { ...prev.libraries };
                            const targetLib = { ...nextLibs[selectedVisualLib], media_type: "show" };
                            nextLibs[selectedVisualLib] = targetLib;
                            return { ...prev, libraries: nextLibs };
                          });
                        }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          isTv
                            ? "bg-theme-primary text-white shadow-sm"
                            : "text-theme-muted hover:text-theme-text"
                        }`}
                        title="Set library type to TV Shows & Series"
                      >
                        <Tv className="w-3.5 h-3.5" />
                        <span>TV Show</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Are you sure you want to remove the library '${selectedVisualLib}' from overlay configuration?`)) {
                          setIsVisualDirty(true);
                          setVisualConfig((prev) => {
                            const next = { ...prev.libraries };
                            delete next[selectedVisualLib];
                            const remaining = Object.keys(next);
                            if (remaining.length > 0) setSelectedVisualLib(remaining[0]);
                            else setSelectedVisualLib("");
                            return { ...prev, libraries: next };
                          });
                        }
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-red-400 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 transition-all"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Library</span>
                    </button>
                  </div>
                </div>


                {/* ASSET TARGET SELECTOR (POSTERS / BACKDROPS / SEASONS / TITLE CARDS) */}
                {(() => {
                  const validAssetTargets = isTv ? ["poster", "backdrop", "season", "titlecard"] : ["poster", "backdrop"];
                  const effectiveAssetTarget = validAssetTargets.includes(activeAssetTarget)
                    ? activeAssetTarget
                    : "poster";

                  return (
                    <>
                      <div className="flex flex-wrap items-center gap-2 p-1.5 bg-theme-hover/40 border border-theme rounded-2xl">
                        {/* 1. Posters Target */}
                        <button
                          type="button"
                          onClick={() => setActiveAssetTarget("poster")}
                          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                            effectiveAssetTarget === "poster"
                              ? "bg-theme-primary text-white shadow-md shadow-theme-primary/30"
                              : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                          }`}
                        >
                          <Film className="w-4 h-4" />
                          <span>{isTv ? "Show Posters (2:3)" : "Movie Posters (2:3)"}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/30 font-mono">
                            {posterActiveCount}
                          </span>
                        </button>

                        {/* 2. Backdrops Target */}
                        <button
                          type="button"
                          onClick={() => setActiveAssetTarget("backdrop")}
                          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                            effectiveAssetTarget === "backdrop"
                              ? "bg-theme-primary text-white shadow-md shadow-theme-primary/30"
                              : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                          }`}
                        >
                          <Layers className="w-4 h-4" />
                          <span>Backdrops (16:9)</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/30 font-mono">
                            {backdropActiveCount}
                          </span>
                        </button>

                        {/* 3. Season Posters Target (TV only) */}
                        {isTv && (
                          <button
                            type="button"
                            onClick={() => setActiveAssetTarget("season")}
                            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                              effectiveAssetTarget === "season"
                                ? "bg-theme-primary text-white shadow-md shadow-theme-primary/30"
                              : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                            }`}
                          >
                            <Tv className="w-4 h-4" />
                            <span>Season Posters (2:3)</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/30 font-mono">
                              {seasonActiveCount}
                            </span>
                          </button>
                        )}

                        {/* 4. Title Cards Target (TV only) */}
                        {isTv && (
                          <button
                            type="button"
                            onClick={() => setActiveAssetTarget("titlecard")}
                            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                              effectiveAssetTarget === "titlecard"
                                ? "bg-theme-primary text-white shadow-md shadow-theme-primary/30"
                                : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                            }`}
                          >
                            <Sparkles className="w-4 h-4" />
                            <span>Title Cards (16:9)</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/30 font-mono">
                              {titlecardActiveCount}
                            </span>
                          </button>
                        )}
                      </div>

                      {/* 16:9 Backdrop Overlays Master Banner (When on Backdrops) */}
                      {effectiveAssetTarget === "backdrop" && (
                        <div className="p-3.5 sm:p-4 rounded-xl bg-theme-hover/30 border border-theme flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
                              <Layers className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="font-bold text-xs text-theme-text">16:9 Movie & Show Backdrop Overlays</h4>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                  featureSettings?.backdrop_overlays_enabled
                                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                                    : "bg-theme-hover text-theme-muted border-theme"
                                }`}>
                                  {featureSettings?.backdrop_overlays_enabled ? "Active" : "Disabled"}
                                </span>
                              </div>
                              <p className="text-[11px] text-theme-muted mt-0.5">
                                Adds ratings, quality ribbons, audio flags, and runtime directly onto your 16:9 backdrops.
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleUpdateDynamicSettings({ backdrop_overlays_enabled: !featureSettings?.backdrop_overlays_enabled })}
                            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none shrink-0 ${
                              featureSettings?.backdrop_overlays_enabled ? "bg-emerald-500" : "bg-theme-card border border-theme"
                            }`}
                            title="Toggle Backdrop Overlays"
                          >
                            <span
                              className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                featureSettings?.backdrop_overlays_enabled ? "translate-x-4" : "translate-x-0"
                              }`}
                            />
                          </button>
                        </div>
                      )}

                      {/* BALANCED 2-COLUMN MASONRY-STYLE LAYOUT (ZERO EMPTY VERTICAL GAPS) */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
                        {/* LEFT COLUMN */}
                        <div className="flex flex-col gap-3.5">
                          {effectiveAssetTarget === "poster" && (
                            <>
                              {renderCriticRatingCard(false)}
                              {renderAgeRatingCard()}
                              {renderRuntimeCard(isTv ? "Duration on Show posters (e.g. 124 min)" : "Duration on Movie posters (e.g. 124 min)")}
                              {renderGenresCard()}
                            </>
                          )}
                          {effectiveAssetTarget === "backdrop" && (
                            <>
                              {renderCriticRatingCard(true)}
                              {renderAgeRatingCard()}
                              {renderRuntimeCard("Duration on 16:9 Backdrops (e.g. 124 min)")}
                              {renderGenresCard()}
                            </>
                          )}
                          {effectiveAssetTarget === "season" && isTv && (
                            <>
                              {renderNetworkCard()}
                              {renderCriticRatingCard(false)}
                            </>
                          )}
                          {effectiveAssetTarget === "titlecard" && isTv && (
                            <>
                              {renderRuntimeCard("Duration on Episode titlecards (e.g. 24 min)")}
                              {renderAnimeCard()}
                            </>
                          )}
                        </div>

                        {/* RIGHT COLUMN */}
                        <div className="flex flex-col gap-3.5">
                          {effectiveAssetTarget === "poster" && (
                            <>
                              {renderResolutionCard()}
                              {renderVideoFormatCard()}
                              {renderAudioCodecCard()}
                              {renderAudioLanguagesCard(isTv ? "Audio tracks on Show posters" : "Audio tracks on Movie posters")}
                              {renderSupplementalBadges()}
                              {isTv && renderStatusCard()}
                              {isTv && renderNetworkCard()}
                            </>
                          )}
                          {effectiveAssetTarget === "backdrop" && (
                            <>
                              {renderResolutionCard()}
                              {renderVideoFormatCard()}
                              {renderAudioCodecCard()}
                              {renderAudioLanguagesCard("Audio tracks on 16:9 Backdrops")}
                              {renderSupplementalBadges()}
                              {isTv && renderStatusCard()}
                              {isTv && renderNetworkCard()}
                            </>
                          )}
                          {effectiveAssetTarget === "season" && isTv && (
                            <>
                              {renderAgeRatingCard()}
                            </>
                          )}
                          {effectiveAssetTarget === "titlecard" && isTv && (
                            <>
                              {renderAudioCodecCard()}
                              {renderAudioLanguagesCard("Audio tracks on Episode titlecards")}
                              {renderSupplementalBadges()}
                              {renderCriticRatingCard(false)}
                            </>
                          )}
                        </div>
                      </div>
                      <div className="mt-3.5">{renderAssetOverridesCard()}</div>
                    </>
                  );
                })()}
              </div>
            );
          })()}

                {/* CENTRAL ENGINE SETTINGS & PROVIDER KEYS (ACCORDION CARD) */}
                {/* RATINGS PROVIDERS & AUTO-REFRESH (ACCORDION CARD) */}
                <div
                  id="overlay-setting-overlay_engine_settings"
                  className={`bg-theme-card border rounded-2xl shadow-sm overflow-hidden transition-all mt-6 ${
                    highlightedOverlaySetting === "overlay_engine_settings"
                      ? "ring-2 ring-theme-primary border-theme-primary"
                      : "border-theme"
                  }`}
                >
                  <div className="p-4 sm:p-5 flex items-center justify-between gap-4 bg-theme-hover/20 border-b border-theme/60">
                    <div className="flex items-center gap-3">
                      <div className="p-2 rounded-xl bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                        <Sliders className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-bold text-sm text-theme-text">Overlay Engine, Concurrency & Provider Settings</h4>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            featureSettings?.debug_logging
                              ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                              : "bg-theme-hover text-theme-muted border-theme"
                          }`}>
                            Debug: {featureSettings?.debug_logging ? "Active" : "Off"}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                            {featureSettings?.concurrency || 4} Workers
                          </span>
                        </div>
                        <p className="text-xs text-theme-muted mt-0.5">
                          Configure parallel RAM workers, debug pixel log, API keys (MDBList, OMDb, SIMKL), and auto-refresh schedule.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsGlobalSettingsOpen(!isGlobalSettingsOpen)}
                      className="p-1.5 rounded-lg bg-theme-hover text-theme-muted hover:text-theme-text transition-all"
                      title={isGlobalSettingsOpen ? "Collapse" : "Expand"}
                    >
                      {isGlobalSettingsOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                  </div>

                  {isGlobalSettingsOpen && (
                    <div className="p-5 space-y-4">
                      {/* Auto-Sync Toggle */}
                      <div
                        id="overlay-setting-auto_sync_on_startup"
                        className={`flex items-center justify-between p-3.5 rounded-xl border transition-all duration-300 ${
                          highlightedOverlaySetting === "auto_sync_on_startup"
                            ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                            : "bg-theme-hover/30 border-theme"
                        }`}
                      >
                        <div>
                          <span className="text-xs font-bold text-theme-text block">Auto-Sync on New Artwork</span>
                          <span className="text-[11px] text-theme-muted">
                            Automatically add overlays whenever Posterizarr creates new artwork in scheduled runs.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUpdateDynamicSettings({ auto_sync_on_startup: !featureSettings?.auto_sync_on_startup })}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            featureSettings?.auto_sync_on_startup ? "bg-emerald-500" : "bg-theme-card border border-theme"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              featureSettings?.auto_sync_on_startup ? "translate-x-4" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>

                      {/* Optional API Keys */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                        {/* MDBList */}
                        <div
                          id="overlay-setting-mdblist_api_key"
                          className={`space-y-1.5 p-3 rounded-xl border transition-all duration-300 ${
                            highlightedOverlaySetting === "mdblist_api_key"
                              ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                              : "bg-theme-hover/20 border-theme"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] font-bold text-theme-text uppercase tracking-wider flex items-center gap-1.5">
                              <Key className="w-3 h-3 text-amber-400" />
                              MDBList API Key <span className="text-theme-muted font-normal">(Optional)</span>
                            </label>
                            <span className="text-[10px] text-theme-muted">Trakt, Letterboxd, IMDb, RT</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                              <input
                                type={showMdblistKey ? "text" : "password"}
                                placeholder="Optional MDBList API key..."
                                value={featureSettings?.mdblist_api_key || ""}
                                onChange={(e) => setFeatureSettings(prev => ({ ...prev, mdblist_api_key: e.target.value }))}
                                onBlur={() => handleUpdateDynamicSettings({ mdblist_api_key: featureSettings?.mdblist_api_key })}
                                className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 pr-9 text-xs text-theme-text font-mono focus:ring-1 focus:ring-theme-primary focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowMdblistKey(!showMdblistKey)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                                title={showMdblistKey ? "Hide key" : "Show key"}
                              >
                                {showMdblistKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleTestApiKey("mdblist")}
                              disabled={testingApiKey.mdblist || !featureSettings?.mdblist_api_key}
                              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-theme-hover hover:bg-theme-primary/20 border border-theme hover:border-theme-primary/40 text-xs font-semibold text-theme-text transition-all disabled:opacity-40"
                              title="Test MDBList API Key against benchmark item"
                            >
                              {testingApiKey.mdblist ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-theme-primary" />
                              ) : (
                                <Zap className="w-3.5 h-3.5 text-amber-400" />
                              )}
                              <span>Test</span>
                            </button>
                          </div>
                          {apiKeyTestResult.mdblist && (
                            <div className={`p-2 rounded-lg text-xs flex items-start gap-1.5 ${
                              apiKeyTestResult.mdblist.success
                                ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400"
                                : "bg-red-500/10 border border-red-500/20 text-red-400"
                            }`}>
                              {apiKeyTestResult.mdblist.success ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              ) : (
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              )}
                              <span className="font-mono text-[11px] leading-tight">
                                {apiKeyTestResult.mdblist.message || apiKeyTestResult.mdblist.error}
                              </span>
                            </div>
                          )}
                        </div>

                        {/* OMDb */}
                        <div
                          id="overlay-setting-omdb_api_key"
                          className={`space-y-1.5 p-3 rounded-xl border transition-all duration-300 ${
                            highlightedOverlaySetting === "omdb_api_key"
                              ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                              : "bg-theme-hover/20 border-theme"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] font-bold text-theme-text uppercase tracking-wider flex items-center gap-1.5">
                              <Key className="w-3 h-3 text-cyan-400" />
                              OMDb API Key <span className="text-theme-muted font-normal">(Optional)</span>
                            </label>
                            <span className="text-[10px] text-theme-muted">IMDb, Rotten Tomatoes, Metacritic</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                              <input
                                type={showOmdbKey ? "text" : "password"}
                                placeholder="Optional OMDb API key..."
                                value={featureSettings?.omdb_api_key || ""}
                                onChange={(e) => setFeatureSettings(prev => ({ ...prev, omdb_api_key: e.target.value }))}
                                onBlur={() => handleUpdateDynamicSettings({ omdb_api_key: featureSettings?.omdb_api_key })}
                                className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 pr-9 text-xs text-theme-text font-mono focus:ring-1 focus:ring-theme-primary focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowOmdbKey(!showOmdbKey)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                                title={showOmdbKey ? "Hide key" : "Show key"}
                              >
                                {showOmdbKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleTestApiKey("omdb")}
                              disabled={testingApiKey.omdb || !featureSettings?.omdb_api_key}
                              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-theme-hover hover:bg-theme-primary/20 border border-theme hover:border-theme-primary/40 text-xs font-semibold text-theme-text transition-all disabled:opacity-40"
                              title="Test OMDb API Key against benchmark item"
                            >
                              {testingApiKey.omdb ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-theme-primary" />
                              ) : (
                                <Zap className="w-3.5 h-3.5 text-cyan-400" />
                              )}
                              <span>Test</span>
                            </button>
                          </div>
                          {apiKeyTestResult.omdb && (
                            <div className={`p-2 rounded-lg text-xs flex items-start gap-1.5 ${
                              apiKeyTestResult.omdb.success
                                ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400"
                                : "bg-red-500/10 border border-red-500/20 text-red-400"
                            }`}>
                              {apiKeyTestResult.omdb.success ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              ) : (
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              )}
                              <span className="font-mono text-[11px] leading-tight">
                                {apiKeyTestResult.omdb.message || apiKeyTestResult.omdb.error}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div
                        id="overlay-setting-simkl_client_id"
                        className={`space-y-2 p-3 rounded-lg border transition-all duration-300 ${
                          highlightedOverlaySetting === "simkl_client_id"
                            ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                            : "bg-theme-hover/20 border-theme"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <label htmlFor="ratings-simkl-client-id" className="text-xs font-semibold text-theme-text flex items-center gap-1.5">
                            <Key className="w-3.5 h-3.5 text-theme-primary" />
                            SIMKL Client ID <span className="text-theme-muted font-normal">(Optional)</span>
                          </label>
                          <a href="https://simkl.com/settings/developer/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-theme-primary hover:underline">
                            Create Client ID <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="relative flex-1 min-w-0">
                            <input
                              id="ratings-simkl-client-id"
                              type={showRatingsSimklKey ? "text" : "password"}
                              autoComplete="off"
                              value={featureSettings?.simkl_client_id || ""}
                              onChange={event => {
                                setFeatureSettings(previous => ({ ...previous, simkl_client_id: event.target.value }));
                                setApiKeyTestResult(previous => ({ ...previous, simkl: null }));
                              }}
                              onBlur={() => handleUpdateDynamicSettings({ simkl_client_id: (featureSettings?.simkl_client_id || "").trim() })}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-3 py-2 pr-9 text-xs text-theme-text font-mono"
                            />
                            <button type="button" onClick={() => setShowRatingsSimklKey(previous => !previous)} title={showRatingsSimklKey ? "Hide SIMKL Client ID" : "Show SIMKL Client ID"} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text">
                              {showRatingsSimklKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                          <button type="button" onClick={() => handleTestApiKey("simkl")} disabled={testingApiKey.simkl || !featureSettings?.simkl_client_id?.trim()} title="Test SIMKL Client ID" className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-theme-hover border border-theme text-xs font-semibold text-theme-text disabled:opacity-40">
                            {testingApiKey.simkl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />} Test
                          </button>
                        </div>
                        {apiKeyTestResult.simkl && (
                          <p role="status" className={`text-xs break-words ${apiKeyTestResult.simkl.success ? "text-emerald-400" : "text-red-400"}`}>
                            {apiKeyTestResult.simkl.message || apiKeyTestResult.simkl.error}
                          </p>
                        )}
                        <fieldset
                          id="overlay-setting-season_rating_libraries"
                          className={`pt-3 border-t space-y-2 transition-all duration-300 ${
                            highlightedOverlaySetting === "season_rating_libraries"
                              ? "ring-2 ring-theme-primary border-theme-primary rounded-lg p-2 bg-theme-primary/10"
                              : "border-theme"
                          }`}
                        >
                          <legend className="text-xs font-semibold text-theme-text px-1">Libraries for Anime Season Ratings</legend>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                            {seasonRatingLibraryOptions.map(libraryName => (
                              <label key={libraryName} className="inline-flex items-start gap-2 min-w-0 text-xs text-theme-text">
                                <input type="checkbox" className="mt-0.5 shrink-0" disabled={isUpdatingFeatureSettings}
                                  checked={(featureSettings?.season_rating_libraries || []).some(name => name.trim().toLowerCase() === libraryName.trim().toLowerCase())}
                                  onChange={event => {
                                    const previous = featureSettings?.season_rating_libraries || [];
                                    const next = event.target.checked ? [...previous, libraryName] : previous.filter(name => name.trim().toLowerCase() !== libraryName.trim().toLowerCase());
                                    handleUpdateDynamicSettings({ season_rating_libraries: next });
                                  }} />
                                <span className="break-words min-w-0">{libraryName}</span>
                              </label>
                            ))}
                          </div>
                          {seasonRatingLibraryOptions.length === 0 && <span className="text-xs text-theme-muted">No configured libraries</span>}
                        </fieldset>
                      </div>

                      {/* Tiered TTL Summary & Clear Ratings Cache */}
                      <div
                        id="overlay-setting-ratings_cache_rules"
                        className={`p-3.5 rounded-xl border space-y-3 transition-all duration-300 ${
                          highlightedOverlaySetting === "ratings_cache_rules"
                            ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                            : "bg-theme-hover/20 border-theme/60"
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-xs text-theme-text flex items-center gap-1.5">
                              <Sparkles className="w-4 h-4 text-amber-400" />
                              Saved Ratings & Refresh Rules
                            </div>
                            <div className="text-[11px] text-theme-muted mt-0.5">
                              Ratings are saved on your computer so external websites aren't spammed with requests. Newer movies refresh more often:
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleClearRatingsCache}
                            disabled={isClearingRatingsCache}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-semibold transition-all self-start sm:self-auto disabled:opacity-50"
                            title="Purge cached ratings so next run re-queries all media with your latest keys"
                          >
                            {isClearingRatingsCache ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                            <span>Clear Ratings Cache</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-theme/40 text-[11px] text-theme-muted">
                          <div>• <strong className="text-theme-text">New releases (&lt; 6 months):</strong> Refreshes every 3 days</div>
                          <div>• <strong className="text-theme-text">Recent (&lt; 2 years):</strong> Refreshes every 14 days</div>
                          <div>• <strong className="text-theme-text">Older (&gt; 2 years):</strong> Refreshes every 30 days</div>
                        </div>
                      </div>

                      {/* Debug Coordinates Logging Toggle */}
                      <div
                        id="overlay-setting-debug_logging"
                        className={`flex items-center justify-between p-3.5 rounded-xl border transition-all duration-300 ${
                          highlightedOverlaySetting === "debug_logging"
                            ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                            : "bg-theme-hover/30 border-theme"
                        }`}
                      >
                        <div className="space-y-0.5 pr-4">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-theme-text">Debug Pixel Coordinates Logging</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              featureSettings?.debug_logging
                                ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                                : "bg-theme-hover text-theme-muted border-theme"
                            }`}>
                              {featureSettings?.debug_logging ? "Active" : "Off"}
                            </span>
                          </div>
                          <span className="text-[11px] text-theme-muted block">
                            Prints exact per-poster pixel coordinates (px), resolution scale factors (e.g. 2000x3000 = 2.0x), and container bounding boxes into DynamicOverlaysSync.log.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUpdateDynamicSettings({ debug_logging: !featureSettings?.debug_logging })}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            featureSettings?.debug_logging ? "bg-amber-500" : "bg-theme-card border border-theme"
                          }`}
                          title="Toggle Debug Coordinates Logging"
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              featureSettings?.debug_logging ? "translate-x-4" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>

                      {/* Parallel In-Memory Processing Concurrency */}
                      <div
                        id="overlay-setting-concurrency"
                        className={`p-3.5 rounded-xl border space-y-2 transition-all duration-300 ${
                          highlightedOverlaySetting === "concurrency"
                            ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                            : "bg-theme-hover/30 border-theme"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <span className="text-xs font-bold text-theme-text block">Parallel In-Memory Processing</span>
                            <span className="text-[11px] text-theme-muted">
                              Number of artwork items composited and synchronized simultaneously in RAM.
                            </span>
                          </div>
                          <span className="px-2.5 py-1 rounded-lg bg-theme-primary/10 border border-theme-primary/20 text-theme-primary font-bold font-mono text-xs">
                            {featureSettings?.concurrency || 4} parallel items
                          </span>
                        </div>
                        <div className="flex items-center gap-3 pt-1">
                          <input
                            type="range"
                            min="1"
                            max="8"
                            step="1"
                            value={featureSettings?.concurrency || 4}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              setFeatureSettings(prev => ({ ...prev, concurrency: val }));
                            }}
                            onMouseUp={() => handleUpdateDynamicSettings({ concurrency: featureSettings?.concurrency || 4 })}
                            onTouchEnd={() => handleUpdateDynamicSettings({ concurrency: featureSettings?.concurrency || 4 })}
                            className="flex-1 accent-theme-primary cursor-pointer"
                          />
                          <div className="flex gap-1 text-[10px] text-theme-muted font-mono">
                            <span>1 (Serial)</span>
                            <span className="mx-1">•</span>
                            <span>4 (Default)</span>
                            <span className="mx-1">•</span>
                            <span>8 (Turbo)</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: IMPORTER & PRE-FLIGHT VALIDATOR */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && activeTab === "importer" && (
        <div className="space-y-6">
          <div className="bg-theme-card border border-theme rounded-xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/20 text-theme-primary shrink-0">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-theme-text">
                  Config Folder & Readiness Checklist
                </h2>
                <p className="text-xs text-theme-muted mt-0.5 font-mono">
                  {t("dynamicOverlays.readiness.configStorage", { path: statusData?.configs_dir || "Overlayfiles/dynamic_overlays/configs/" })}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleScan}
                disabled={isScanning}
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${isScanning ? "animate-spin text-theme-primary" : ""}`} />
                {isScanning ? "Checking..." : t("dynamicOverlays.readiness.recheckWithCount", { count: readiness.total })}
              </button>

              <button
                onClick={() => handleImport(true)}
                disabled={isImporting}
                title="Download and update official overlay templates from repository"
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm disabled:opacity-50"
              >
                <Download className={`w-4 h-4 text-theme-primary ${isImporting ? "animate-bounce" : ""}`} />
                {isImporting ? "Importing Defaults..." : t("dynamicOverlays.readiness.importDefaultsWithCount", {
                  installed: inventory?.defaults?.official_installed ?? 0,
                  available: officialDefaultsAvailable,
                })}
              </button>

              <button
                onClick={handlePromptImportImages}
                title="Download all official overlay images (defaults/overlays/images) from official Kometa GitHub archive"
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm"
              >
                <Download className={`w-4 h-4 text-theme-primary ${isImportingImages ? "animate-bounce" : ""}`} />
                {isImportingImages ? t("dynamicOverlays.readiness.downloadingImages") : t("dynamicOverlays.readiness.downloadOfficialImagesCount", {
                  count: (inventory?.images?.assets?.files || 0) + (inventory?.images?.default_cache?.files || 0),
                })}
              </button>

              {isDefaultsScheduled ? (
                <button
                  onClick={() => navigate("/scheduler", { state: { prefillMode: "overlaydefaults" } })}
                  title="Overlay Defaults auto-update is scheduled. Click to view or adjust schedule in Scheduler."
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm"
                >
                  <Clock className="w-3.5 h-3.5 text-theme-primary" />
                  <span>Auto-Update: {getScheduleDescription(overlaySchedule)}</span>
                </button>
              ) : (
                <button
                  onClick={handleQuickSchedule}
                  disabled={isQuickScheduling}
                  title="Schedule automatic weekly updates from GitHub (Sundays @ 03:00)"
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-muted hover:text-theme-text transition-all shadow-sm disabled:opacity-50"
                >
                  <Clock className="w-3.5 h-3.5 text-theme-muted" />
                  <span>{isQuickScheduling ? "Scheduling..." : "Schedule Auto-Update"}</span>
                </button>
              )}

              {readiness.fetchable > 0 && (
                <button
                  onClick={handleBatchFetch}
                  disabled={isBatchFetching}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                >
                  <Download className={`w-4 h-4 ${isBatchFetching ? "animate-bounce" : ""}`} />
                  {isBatchFetching ? "Downloading..." : `Download All Available (${readiness.fetchable})`}
                </button>
              )}

              <label className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm cursor-pointer">
                <Upload className="w-4 h-4 text-theme-primary" />
                <span>Browse & Upload Asset...</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".png,.jpg,.jpeg,.webp,.ttf,.otf,.yml,.yaml"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e, "image")}
                />
              </label>
            </div>
          </div>

          {defaultsImportReport && (
            <p role="status" className="text-xs text-theme-muted px-1">
              {t("dynamicOverlays.readiness.importReport", {
                added: defaultsImportReport.new?.length || 0,
                updated: defaultsImportReport.updated?.length || 0,
                unchanged: defaultsImportReport.unchanged?.length || 0,
                installed: defaultsImportReport.total_installed || 0,
                available: defaultsImportReport.total_available || 0,
              })}
              {defaultsImportReport.errors?.length > 0 && (
                <> {t("dynamicOverlays.readiness.importErrors", { count: defaultsImportReport.errors.length })}</>
              )}
            </p>
          )}

          {inventory && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-theme-card border border-theme rounded-xl p-4 shadow-sm min-w-0">
                <div className="text-xs font-semibold text-theme-text">{t("dynamicOverlays.readiness.configFiles")}</div>
                <div className="text-xl font-bold text-theme-text mt-1">{inventory.configs.files}</div>
                <div className="text-[11px] text-theme-muted mt-1">{formatFileSize(inventory.configs.size_bytes)}</div>
                <div className="text-[10px] text-theme-muted font-mono break-all mt-1" title={inventory.configs.path}>{inventory.configs.path}</div>
              </div>
              <div className="bg-theme-card border border-theme rounded-xl p-4 shadow-sm min-w-0">
                <div className="text-xs font-semibold text-theme-text">{t("dynamicOverlays.readiness.officialTemplates")}</div>
                <div className="text-xl font-bold text-theme-text mt-1">{inventory.defaults.official_installed} / {officialDefaultsAvailable}</div>
                <div className="text-[11px] text-theme-muted mt-1">{t("dynamicOverlays.readiness.localTemplateFiles", { count: inventory.defaults.files })}</div>
                <div className="text-[11px] text-theme-muted mt-1">{formatFileSize(inventory.defaults.size_bytes)}</div>
                <div className="text-[10px] text-theme-muted font-mono break-all mt-1" title={inventory.defaults.path}>{inventory.defaults.path}</div>
                <div className="text-[10px] text-theme-muted mt-1">
                  {defaultsImportReport ? t("dynamicOverlays.readiness.importFreshnessChecked") : t("dynamicOverlays.readiness.importFreshnessUnknown")}
                </div>
              </div>
              <div className="bg-theme-card border border-theme rounded-xl p-4 shadow-sm min-w-0">
                <div className="text-xs font-semibold text-theme-text">{t("dynamicOverlays.readiness.localImages")}</div>
                <div className="text-xl font-bold text-theme-text mt-1">{inventory.images.assets.files + inventory.images.default_cache.files}</div>
                <div className="text-[11px] text-theme-muted mt-1">{t("dynamicOverlays.readiness.imageInventoryBreakdown", {
                  assets: inventory.images.assets.files,
                  defaults: inventory.images.default_cache.files,
                })}</div>
                <div className="text-[10px] text-theme-muted font-mono break-all mt-1" title={inventory.images.assets.path}>{inventory.images.assets.path}</div>
                <div className="text-[10px] text-theme-muted font-mono break-all" title={inventory.images.default_cache.path}>{inventory.images.default_cache.path}</div>
              </div>
              <div className="bg-theme-card border border-theme rounded-xl p-4 shadow-sm min-w-0">
                <div className="text-xs font-semibold text-theme-text">{t("dynamicOverlays.readiness.localFonts")}</div>
                <div className="text-xl font-bold text-theme-text mt-1">{inventory.fonts.files}</div>
                <div className="text-[11px] text-theme-muted mt-1">{formatFileSize(inventory.fonts.size_bytes)}</div>
                <div className="text-[10px] text-theme-muted font-mono break-all mt-1" title={inventory.fonts.path}>{inventory.fonts.path}</div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-theme-card border border-theme rounded-xl p-5 flex items-center gap-3.5 shadow-sm">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xl font-bold text-theme-text">{readiness.ready || 0}</div>
                <div className="text-xs text-theme-muted">{t("dynamicOverlays.readiness.configuredReady")}</div>
              </div>
            </div>

            <div className="bg-theme-card border border-theme rounded-xl p-5 flex items-center gap-3.5 shadow-sm">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xl font-bold text-theme-text">{readiness.fetchable || 0}</div>
                <div className="text-xs text-theme-muted">{t("dynamicOverlays.readiness.configuredFetchable")}</div>
              </div>
            </div>

            <div className="bg-theme-card border border-theme rounded-xl p-5 flex items-center gap-3.5 shadow-sm">
              <div className="p-2.5 rounded-lg bg-orange-500/10 text-orange-400 border border-orange-500/20">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xl font-bold text-theme-text">{readiness.upload_needed || 0}</div>
                <div className="text-xs text-theme-muted">{t("dynamicOverlays.readiness.configuredUploadNeeded")}</div>
              </div>
            </div>

            <div className="bg-theme-card border border-theme rounded-xl p-5 flex items-center gap-3.5 shadow-sm">
              <div className="p-2.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xl font-bold text-theme-text">{readiness.missing || 0}</div>
                <div className="text-xs text-theme-muted">{t("dynamicOverlays.readiness.configuredMissing")}</div>
              </div>
            </div>
          </div>

          {/* YAML CONFIGURATION & OVERLAY FILES CARD */}
          <div className="bg-theme-card border border-theme rounded-xl overflow-hidden shadow-sm">
            <div className="p-5 border-b border-theme flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                  <FileCode className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-theme-text text-sm">YAML Configuration & Overlay Files</h3>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-theme-bg border border-theme text-theme-muted font-mono">
                      {yamlFiles.length} {yamlFiles.length === 1 ? "file" : "files"}
                    </span>
                  </div>
                  <p className="text-xs text-theme-muted font-mono mt-0.5">
                    {statusData?.configs_dir || "Overlayfiles/dynamic_overlays/configs/"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm cursor-pointer">
                  <FolderOpen className="w-3.5 h-3.5 text-theme-primary" />
                  <span>Browse & Upload YAML...</span>
                  <input
                    ref={yamlFileInputRef}
                    type="file"
                    multiple
                    accept=".yml,.yaml"
                    className="hidden"
                    onChange={(e) => handleFileUpload(e, "config")}
                  />
                </label>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-theme-bg text-theme-muted uppercase tracking-wider text-[11px] border-b border-theme">
                  <tr>
                    <th className="py-3 px-4">File Name</th>
                    <th className="py-3 px-4">Role / Type</th>
                    <th className="py-3 px-4">Size</th>
                    <th className="py-3 px-4">Last Modified</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-theme/40 text-theme-text">
                  {yamlFiles.map((file, idx) => {
                    const badge = getYamlFileBadge(file.name);
                    const isMain = file.name.toLowerCase() === "config.yml" || file.name.toLowerCase() === "config.yaml";
                    return (
                      <tr key={idx} className="hover:bg-theme-hover/30 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 font-mono font-medium">
                            <FileCode className={`w-4 h-4 shrink-0 ${isMain ? "text-theme-primary" : "text-theme-muted"}`} />
                            <span
                              className="text-theme-text hover:text-theme-primary transition-colors cursor-pointer"
                              onClick={() => handleOpenRawYaml(file.name)}
                              title="Click to edit raw YAML"
                            >
                              {file.name}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-semibold uppercase ${badge.className}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-theme-muted">
                          {formatFileSize(file.size_bytes)}
                        </td>
                        <td className="py-3 px-4 text-theme-muted">
                          {formatFileDate(file.modified_at)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => handleOpenRawYaml(file.name)}
                              title={`Edit raw ${file.name}`}
                              className="px-2.5 py-1 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text font-medium transition-all inline-flex items-center gap-1 shadow-sm"
                            >
                              <Code className="w-3 h-3 text-theme-primary" />
                              Edit Raw
                            </button>
                            <button
                              onClick={() => handleDeleteYamlFile(file.name)}
                              disabled={isDeletingYaml}
                              title={`Delete ${file.name}`}
                              className="p-1.5 rounded-lg hover:bg-red-500/10 border border-transparent hover:border-red-500/30 text-theme-muted hover:text-red-400 transition-all disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {yamlFiles.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-theme-muted">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <FileCode className="w-8 h-8 text-theme-muted/50" />
                          <p>{t("dynamicOverlays.readiness.noYamlFiles")}</p>
                          <p className="text-[11px] text-theme-muted/80">
                            {t("dynamicOverlays.readiness.noYamlFilesDescription")}
                          </p>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-theme-card border border-theme rounded-xl overflow-hidden shadow-sm">
            <div className="p-5 border-b border-theme flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-theme-text text-sm flex items-center gap-2">
                  <Layers className="w-4 h-4 text-theme-primary" />
                  {t("dynamicOverlays.readiness.dependencyChecklist")}
                </h3>
                <span className="text-xs text-theme-muted">
                  {t("dynamicOverlays.readiness.dependencyCount", { count: readiness.assets.length })}
                </span>
                <p className="text-[11px] text-theme-muted mt-1">{t("dynamicOverlays.readiness.dependencyScope")}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePromptImportImages}
                  title="Download all official overlay images (defaults/overlays/images) from official Kometa GitHub archive"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all"
                >
                  <Download className={`w-3.5 h-3.5 text-theme-primary ${isImportingImages ? "animate-bounce" : ""}`} />
                  <span>{isImportingImages ? t("dynamicOverlays.readiness.downloadingImages") : t("dynamicOverlays.readiness.downloadOfficialImagesCount", {
                    count: (inventory?.images?.assets?.files || 0) + (inventory?.images?.default_cache?.files || 0),
                  })}</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-theme-bg text-theme-muted uppercase tracking-wider text-[11px] border-b border-theme">
                  <tr>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Resource Name</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Source / Location</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-theme/40 text-theme-text">
                  {readiness.assets.map((asset, idx) => {
                    const isReady = asset.status === "ready";
                    const isFetchable = asset.status === "fetchable";
                    const isUploadNeeded = asset.status === "upload_needed";
                    return (
                      <tr key={idx} className="hover:bg-theme-hover/30 transition-colors">
                        <td className="py-3 px-4">
                          {isReady ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-theme-primary/10 border border-theme-primary/30 text-theme-primary font-medium">
                              <Check className="w-3 h-3" /> Ready
                            </span>
                          ) : isFetchable ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-theme-card border border-theme text-theme-text font-medium">
                              <Download className="w-3 h-3 text-theme-primary" /> Fetchable
                            </span>
                          ) : isUploadNeeded ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-orange-500/10 border border-orange-500/30 text-orange-400 font-medium">
                              <Upload className="w-3 h-3" /> Upload Needed
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 font-medium">
                              <AlertTriangle className="w-3 h-3" /> Missing
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono font-medium">{asset.name}</td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded bg-theme-bg border border-theme text-[10px] uppercase font-semibold">
                            {asset.category}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-theme-muted max-w-xs truncate">
                          {isReady ? (
                            <span className="text-theme-text/80 font-mono text-[11px]">
                              {asset.resolved_path?.split("Overlayfiles")?.[1] || asset.resolved_path}
                            </span>
                          ) : isFetchable ? (
                            <span>
                              {asset.source_type === "local_seed"
                                ? "Local Seed Cache"
                                : "Official Kometa GitHub"}
                            </span>
                          ) : isUploadNeeded ? (
                            <span className="text-orange-400/90 font-medium">
                              Custom font/image — manual upload required
                            </span>
                          ) : (
                            <span className="text-amber-400/90">
                              Place in Overlayfiles/dynamic_overlays/assets/
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {isFetchable && (
                            <button
                              onClick={() => handleFetchAsset(asset)}
                              disabled={fetchingAsset === asset.name}
                              className="px-2.5 py-1 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text font-medium transition-all inline-flex items-center gap-1 shadow-sm"
                            >
                              {fetchingAsset === asset.name ? (
                                <Loader2 className="w-3 h-3 animate-spin text-theme-primary" />
                              ) : (
                                <Download className="w-3 h-3 text-theme-primary" />
                              )}
                              Download
                            </button>
                          )}
                          {!isReady && !isFetchable && (
                            <label className={`px-2.5 py-1 rounded-lg border font-medium transition-all inline-flex items-center gap-1 cursor-pointer shadow-sm ${
                              isUploadNeeded
                                ? "bg-orange-500/10 hover:bg-orange-500/20 border-orange-500/30 text-orange-400"
                                : "bg-theme-card hover:bg-theme-hover border-theme hover:border-theme-primary/50 text-theme-text"
                            }`}>
                              <Upload className="w-3 h-3" />
                              Browse & Upload
                              <input
                                type="file"
                                multiple
                                accept=".png,.jpg,.jpeg,.webp,.ttf,.otf,.yml,.yaml"
                                className="hidden"
                                onChange={(e) => handleFileUpload(e, asset.category)}
                              />
                            </label>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {readiness.assets.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-theme-muted">
                        {t("dynamicOverlays.readiness.noDependencies")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: ACTIVE LIBRARIES & RULES (INTERACTIVE EDITING & REMOVAL) */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && activeTab === "rules" && (
        <div className="space-y-6">
          {/* TOOLBAR */}
          <div className="bg-theme-card border border-theme rounded-xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/20 text-theme-primary shrink-0">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-theme-text">
                  Active Libraries & Rules
                </h2>
                <p className="text-xs text-theme-muted mt-0.5">
                  Customize, add, or remove overlay rules per library. Automatic backup created upon changes.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => { setNewLibraryName(""); setIsAddLibraryOpen(true); }}
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all"
              >
                <Plus className="w-4 h-4" />
                Add Library
              </button>
              <div className="flex min-w-0 max-w-full items-center gap-1.5 bg-theme-bg border border-theme rounded-lg px-2.5 py-1.5">
                <Code className="w-4 h-4 shrink-0 text-theme-muted" />
                <span className="text-xs font-semibold text-theme-muted shrink-0">Edit YAML:</span>
                <select
                  className="min-w-0 flex-1 bg-transparent text-xs font-mono text-theme-text outline-none cursor-pointer pr-1"
                  value={selectedYamlFile}
                  onChange={(e) => handleOpenRawYaml(e.target.value)}
                >
                  {yamlFiles.length > 0 ? (
                    yamlFiles.map((yf) => (
                      <option key={yf.name} value={yf.name} className="bg-theme-card text-theme-text font-mono">
                        {yf.name}
                      </option>
                    ))
                  ) : (
                    <option value="config.yml" className="bg-theme-card text-theme-text font-mono">config.yml</option>
                  )}
                </select>
                <button
                  onClick={() => handleOpenRawYaml(selectedYamlFile)}
                  className="shrink-0 px-2.5 py-1 rounded-md bg-theme-card hover:bg-theme-hover text-xs font-semibold text-theme-text border border-theme transition-colors shadow-sm"
                >
                  Open
                </button>
              </div>
              <button
                onClick={handleScan}
                disabled={isScanning}
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ${isScanning ? "animate-spin text-theme-primary" : ""}`} />
                Re-scan
              </button>
              {inventory?.defaults?.official_known > 0 && (inventory?.defaults?.official_installed || 0) < inventory.defaults.official_known && (
                <button
                  type="button"
                  onClick={() => handleImport(false)}
                  disabled={isImporting}
                  title="Download missing official Kometa default overlay templates"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-400 text-xs font-semibold transition-all disabled:opacity-50"
                >
                  <Download className={`w-4 h-4 ${isImporting ? "animate-bounce" : ""}`} />
                  <span>{isImporting ? "Importing..." : "Import Defaults"}</span>
                </button>
              )}
            </div>
          </div>

          {/* LIBRARIES MULTI-SELECT TOOLBAR */}
          {Object.keys(libraries).length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-theme-hover/20 border border-theme">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-theme-text select-none">
                  <input
                    type="checkbox"
                    checked={
                      Object.keys(libraries).length > 0 &&
                      selectedLibraries.length === Object.keys(libraries).length
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedLibraries(Object.keys(libraries));
                      } else {
                        setSelectedLibraries([]);
                      }
                    }}
                    className="w-4 h-4 rounded border-theme text-theme-primary focus:ring-theme-primary/30 cursor-pointer"
                  />
                  <span>Select All ({Object.keys(libraries).length} libraries)</span>
                </label>
                {selectedLibraries.length > 0 && (
                  <span className="text-xs text-theme-primary font-bold">
                    {selectedLibraries.length} selected
                  </span>
                )}
              </div>

              {selectedLibraries.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedLibraries([])}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-theme-muted hover:text-theme-text transition-colors"
                  >
                    Clear Selection
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenBatchRemoveLibraries}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 text-xs font-bold transition-all shadow-sm"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Selected ({selectedLibraries.length})</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* LIBRARIES GRID */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {Object.entries(libraries).map(([libName, libInfo]) => (
              <div
                key={libName}
                id={`overlay-library-card-${encodeURIComponent(libName)}`}
                className={`bg-theme-card border rounded-xl p-5 shadow-sm space-y-4 flex flex-col justify-between transition-all ${
                  highlightedOverlayLib === libName
                    ? "border-theme-primary ring-2 ring-theme-primary bg-theme-primary/5"
                    : selectedLibraries.includes(libName)
                      ? "border-theme-primary ring-1 ring-theme-primary/30"
                      : "border-theme"
                }`}>
                {/* Library Header */}
                <div className="flex items-center justify-between border-b border-theme pb-3">
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={selectedLibraries.includes(libName)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedLibraries(prev => [...prev, libName]);
                        } else {
                          setSelectedLibraries(prev => prev.filter(n => n !== libName));
                        }
                      }}
                      className="w-4 h-4 rounded border-theme text-theme-primary focus:ring-theme-primary/30 cursor-pointer"
                      title={`Select '${libName}'`}
                    />
                    <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                      {libName.toLowerCase().includes("tv") || libName.toLowerCase().includes("show") ? (
                        <Tv className="w-5 h-5" />
                      ) : (
                        <Film className="w-5 h-5" />
                      )}
                    </div>
                    <div>
                      <h3 className="font-bold text-theme-text text-base">{libName}</h3>
                      <p className="text-xs text-theme-muted">{libInfo.overlays_count || 0} active overlay rules</p>
                    </div>
                  </div>

                  {/* Actions Header */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        setAddOverlayModal({ libraryName: libName });
                        setNewOverlayType("default");
                        setNewOverlayName("runtimes");
                        setNewOverlayLevel(resolvePresetBuilderLevel("runtimes", getLibraryMediaType(libName)));
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text text-xs font-medium transition-all shadow-sm"
                    >
                      <Plus className="w-3.5 h-3.5 text-theme-primary" />
                      Add Overlay
                    </button>
                    <button
                      onClick={() => handleOpenRemoveLibrary(libName)}
                      title={`Remove entire library '${libName}'`}
                      className="p-1.5 rounded-lg hover:bg-red-500/10 text-theme-muted hover:text-red-400 border border-transparent hover:border-red-500/30 transition-all"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Overlays list */}
                <div className="space-y-2.5 flex-1">
                  {(libInfo.overlays || []).map((ov, oIdx) => {
                    const presetMatch = DEFAULT_OVERLAY_PRESETS.find(p => p.id === ov.name);
                    return (
                      <div key={oIdx} className="p-3.5 rounded-xl bg-theme-hover/40 border border-theme/60 flex items-center justify-between gap-3 text-xs group hover:border-theme transition-all">
                        <div className="flex items-center gap-2.5 flex-1 min-w-0">
                          <span className="p-1.5 rounded-lg bg-theme-card border border-theme text-theme-primary">
                            <Sparkles className="w-3.5 h-3.5" />
                          </span>
                          <div className="truncate">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-theme-text capitalize truncate">{ov.name}</span>
                              {presetMatch && (
                                <span className="text-[10px] text-theme-muted px-1.5 py-0.2 rounded bg-theme-card border border-theme/40 hidden sm:inline">
                                  {presetMatch.label}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-theme-muted mt-0.5">
                              <span className="uppercase font-mono px-1.5 py-0.2 rounded bg-theme-card border border-theme/60">
                                {ov.type}
                              </span>
                              {ov.variables?.builder_level && (
                                <span className="text-emerald-400 font-mono">level: {ov.variables.builder_level}</span>
                              )}
                              {ov.variables?.horizontal_align && (
                                <span className="text-theme-muted font-mono">{ov.variables.horizontal_align}</span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Rule Action Buttons */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          {/* Edit Variables */}
                          <button
                            onClick={() => handleOpenEditVariables(libName, oIdx, ov)}
                            title="Edit template variables & level"
                            className="p-1.5 rounded-lg bg-theme-hover border border-theme hover:bg-theme-primary/10 hover:text-theme-primary hover:border-theme-primary/30 transition-all text-theme-muted"
                          >
                            <Sliders className="w-3.5 h-3.5" />
                          </button>

                          {/* Remove Rule */}
                          <button
                            onClick={() => handleRemoveOverlay(libName, oIdx, ov.name)}
                            title="Remove overlay from library"
                            className="p-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 hover:border-red-500/40 transition-all"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {(libInfo.overlays || []).length === 0 && (
                    <div className="p-6 text-center text-theme-muted text-xs border border-dashed border-theme rounded-xl">
                      No overlays configured for this library yet. Click "+ Add Overlay" above.
                    </div>
                  )}
                </div>
              </div>
            ))}

            {Object.keys(libraries).length === 0 && (
              <div className="col-span-2 bg-theme-card border border-theme rounded-2xl p-10 flex flex-col items-center justify-center text-center space-y-4 shadow-md">
                <div className="p-4 rounded-2xl bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                  <FolderOpen className="w-10 h-10" />
                </div>
                <div className="max-w-md">
                  <h3 className="text-base font-bold text-theme-text">No Overlay Configuration Loaded Yet</h3>
                  <p className="text-xs text-theme-muted mt-1 leading-relaxed">
                    Posterizarr leaves your clean asset folders untouched. Import official overlay template defaults, upload a custom <span className="font-mono text-theme-text">config.yaml</span>, or create a new library visually.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    onClick={handleQuickStart}
                    disabled={isQuickStarting}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                  >
                    <Zap className={`w-4 h-4 ${isQuickStarting ? "animate-spin" : ""}`} />
                    <span>{isQuickStarting ? "Configuring..." : "Quick Start: Auto-Configure Overlays"}</span>
                  </button>
                  <button
                    onClick={() => handleImport(true)}
                    disabled={isImporting}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all disabled:opacity-50"
                  >
                    <Download className={`w-4 h-4 ${isImporting ? "animate-bounce" : ""}`} />
                    <span>{isImporting ? "Importing Defaults..." : "Import Overlay Defaults"}</span>
                  </button>
                  {!isDefaultsScheduled ? (
                    <button
                      onClick={handleQuickSchedule}
                      disabled={isQuickScheduling}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all disabled:opacity-50"
                    >
                      <Clock className="w-4 h-4 text-theme-primary" />
                      <span>{isQuickScheduling ? "Scheduling..." : "Schedule Weekly Auto-Update"}</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => navigate("/scheduler", { state: { prefillMode: "overlaydefaults" } })}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all"
                    >
                      <Clock className="w-4 h-4 text-theme-primary" />
                      <span>Scheduled: {getScheduleDescription(overlaySchedule)}</span>
                    </button>
                  )}
                  <label className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-theme-hover border border-theme text-xs font-semibold text-theme-text hover:bg-theme-hover/80 transition-all cursor-pointer">
                    <Upload className="w-4 h-4 text-theme-primary" />
                    Upload config.yaml
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp,.ttf,.otf,.yml,.yaml"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, "config")}
                    />
                  </label>
                  <button
                    onClick={() => { setNewLibraryName(""); setIsAddLibraryOpen(true); }}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20 transition-all"
                  >
                    <Plus className="w-4 h-4" />
                    Create New Library
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: LIVE PREVIEW & DRAG-AND-DROP LAYOUT EDITOR */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && activeTab === "preview" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* CONTROLS COLUMN */}
          <div className="lg:col-span-5 xl:col-span-4 space-y-4">
            {/* Card 1: Canvas Format & Quick Refresh */}
            <div className="bg-theme-card border border-theme rounded-2xl p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-theme/60 pb-3">
                <h3 className="font-bold text-theme-text text-sm flex items-center gap-2">
                  <Layers className="w-4 h-4 text-theme-primary" />
                  Preview Format
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewTimestamp(Date.now())}
                  className="text-xs text-theme-primary hover:underline flex items-center gap-1 font-semibold"
                  title="Reload preview image"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {getAvailableFormats(selectedSaveLibrary).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleFormatChange(t.id)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition-all text-center flex flex-col items-center justify-center gap-0.5 ${
                      previewTemplate === t.id
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    <span>{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Card 2: Badges & Ratings */}
            <div className="bg-theme-card border border-theme rounded-2xl p-5 shadow-sm space-y-4">
              <div className="border-b border-theme/60 pb-3">
                <h3 className="font-bold text-theme-text text-sm flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  Ratings & Quality Badges
                </h3>
                <p className="text-[11px] text-theme-muted mt-0.5">
                  Test badge alignment and layouts on this preview canvas. Live sync dynamically evaluates actual media streams.
                </p>
              </div>

              {/* Resolution Badge */}
              <div hidden={!isBuiltInResolutionConfigured && !hasCustomYamlPreview} className="space-y-1.5 p-3 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-theme-text flex items-center gap-1.5">
                    <span>Resolution Badge</span>
                    {!isBuiltInResolutionConfigured && hasCustomYamlPreview && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-theme-hover border border-theme text-theme-muted">
                        Custom YAML sample
                      </span>
                    )}
                  </label>
                  <span className="text-[11px] font-mono text-theme-muted">{previewResolution || "None"}</span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1">
                  {["4K", "1080p", "720p", "576p", "480p", "None"].map((res) => (
                    <button
                      key={res}
                      onClick={() => { setPreviewResolution(res === "None" ? "" : res); setPreviewTimestamp(Date.now()); }}
                      className={`py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                        previewResolution === res || (res === "None" && !previewResolution)
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                      }`}
                    >
                      {res}
                    </button>
                  ))}
                </div>
                {isBuiltInResolutionConfigured && previewResolution && (
                  <>
                    {!isLandscapeFormat(previewTemplate) && (
                      <div className="pt-2 flex items-center justify-between border-t border-theme/40">
                        <span className="text-[11px] text-theme-muted font-medium">Style</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setResolutionMode("banner");
                              handleOffsetChange("resolution", { ...(offsets.resolution || {}), x: 0, y: 0, align: "center", valign: "top", mode: "banner", banner_4k: true }, true);
                            }}
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-all ${
                              (offsets.resolution?.mode || resolutionMode) === "banner"
                                ? "bg-theme-primary text-white border-theme-primary"
                                : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            Top Banner Ribbon
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResolutionMode("corner_badge");
                              handleOffsetChange("resolution", { ...(offsets.resolution || {}), x: 15, y: 15, align: "left", valign: "top", mode: "corner_badge", banner_4k: false }, true);
                            }}
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-all ${
                              (offsets.resolution?.mode || resolutionMode) === "corner_badge"
                                ? "bg-theme-primary text-white border-theme-primary"
                                : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            Corner Badge
                          </button>
                        </div>
                      </div>
                    )}
                    {(isLandscapeFormat(previewTemplate) || (offsets.resolution?.mode || resolutionMode) === "corner_badge") && (
                      <div className="pt-2 border-t border-theme/40 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-theme-muted font-medium flex items-center gap-1">
                            <Palette className="w-3 h-3 text-theme-primary" />
                            <span>Contrast Pill Background</span>
                          </span>
                          <span className="text-[10px] font-mono text-theme-text bg-theme-hover px-1.5 py-0.5 rounded border border-theme">
                            {offsets.resolution?.back_color || "#00000099"}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-1">
                          {[
                            { label: "Dark Glass", val: "#00000099" },
                            { label: "Solid Dark", val: "#000000E6" },
                            { label: "Light Glass", val: "#FFFFFF99" },
                            { label: "Solid Light", val: "#FFFFFFAA" },
                            { label: "None", val: "#00000000" }
                          ].map((p) => {
                            const isCur = (offsets.resolution?.back_color || "#00000099").toLowerCase() === p.val.toLowerCase();
                            return (
                              <button
                                key={p.val}
                                type="button"
                                onClick={() => handleOffsetChange("resolution", {
                                  ...(offsets.resolution || {}),
                                  back_color: p.val
                                }, true)}
                                className={`px-1.5 py-1 rounded text-[10px] font-semibold border transition-all truncate ${
                                  isCur
                                    ? "bg-theme-primary text-white border-theme-primary"
                                    : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                                }`}
                              >
                                {p.label}
                              </button>
                            );
                          })}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 pt-1">
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Color Hex</label>
                            <input
                              type="text"
                              value={offsets.resolution?.back_color ?? "#00000099"}
                              onChange={(e) => handleOffsetChange("resolution", {
                                ...(offsets.resolution || {}),
                                back_color: e.target.value
                              }, true)}
                              className="w-full bg-theme-hover border border-theme rounded px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                          <div className="space-y-0.5">
                            <label className="text-[9px] font-semibold text-theme-muted uppercase">Radius (px)</label>
                            <input
                              type="number"
                              min="0"
                              max="50"
                              value={offsets.resolution?.back_radius ?? 15}
                              onChange={(e) => handleOffsetChange("resolution", {
                                ...(offsets.resolution || {}),
                                back_radius: parseInt(e.target.value) || 0
                              }, true)}
                              className="w-full bg-theme-hover border border-theme rounded px-1.5 py-1 text-xs text-theme-text font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                    <BadgeOffsetControls
                      itemKey="resolution"
                      offset={offsets.resolution}
                      onChange={handleOffsetChange}
                      fonts={availableFonts}
                    />
                  </>
                )}
              </div>

              {/* Rating Badge */}
              <div hidden={!isPreviewControlConfigured("rating") && !isPreviewControlConfigured("critic_rating")} className="space-y-2 p-3 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-theme-text">
                      {previewRatingMode === "providers" ? "Critic & Audience Scores" : "Single-Score Badge"}
                    </label>
                    {previewTemplate === "episode_card" && (
                      <span className="text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.2 rounded">
                        Titlecard
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      previewRating && previewRating !== "Off"
                        ? "bg-theme-primary/10 text-theme-primary border border-theme-primary/30"
                        : "bg-theme-hover text-theme-muted border border-theme"
                    }`}>
                      {previewRating && previewRating !== "Off" ? previewRating : "Off"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const isCurrentlyOn = previewRating && previewRating !== "Off";
                        setPreviewRating(isCurrentlyOn ? "Off" : "8.4");
                        setPreviewTimestamp(Date.now());
                      }}
                      title={previewRating && previewRating !== "Off" ? "Disable Rating Badge" : "Enable Rating Badge"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        previewRating && previewRating !== "Off" ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          previewRating && previewRating !== "Off" ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <select aria-label="Rating badge mode" value={previewRatingMode} onChange={event => { setPreviewRatingMode(event.target.value); setPreviewTimestamp(Date.now()); }} className="w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text">
                  <option value="single">Single Score</option>
                  <option value="providers">Provider Scores</option>
                </select>
                <div className="grid grid-cols-5 gap-1.5 pt-1">
                  {["Off", "8.4", "7.5", "6.2", "4.0"].map((score) => (
                    <button
                      key={score}
                      type="button"
                      onClick={() => {
                        setPreviewRating(score === "Off" ? "" : score);
                        setPreviewTimestamp(Date.now());
                      }}
                      className={`py-1 rounded-lg text-xs font-semibold border transition-all ${
                        (previewRating === score) || (score === "Off" && (!previewRating || previewRating === "Off"))
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-hover border-theme text-theme-muted"
                      }`}
                    >
                      {score}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-theme-muted">Badge Theme
                    <select aria-label="Rating badge theme" value={previewRatingOptions.theme} onChange={event => updatePreviewRatingOptions({ theme: event.target.value })} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text">
                      <option value="dark">Dark</option>
                      <option value="brand">Brand Colors</option>
                      <option value="score">Score Colors</option>
                    </select>
                  </label>
                  <label className="text-xs text-theme-muted">Direction
                    <select aria-label="Rating badge direction" value={previewRatingOptions.orientation} onChange={event => updatePreviewRatingOptions({ orientation: event.target.value })} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text">
                      <option value="horizontal">Horizontal</option>
                      <option value="vertical">Vertical</option>
                    </select>
                  </label>
                </div>
                {previewRatingMode === "providers" && (
                  <>
                    <fieldset className="space-y-2">
                      <legend className="text-xs text-theme-muted">Rating providers</legend>
                      <div className="grid grid-cols-2 gap-2">
                        {RATING_PROVIDER_OPTIONS.map(provider => (
                          <label key={provider.id} className="flex min-w-0 items-center gap-2 text-xs text-theme-text">
                            <input type="checkbox" aria-label={`Preview rating provider ${provider.label}`} checked={previewRatingOptions.sources.includes(provider.id)} onChange={event => updatePreviewRatingOptions({ sources: event.target.checked ? [...previewRatingOptions.sources, provider.id] : previewRatingOptions.sources.filter(source => source !== provider.id) })} className="shrink-0 accent-theme-primary" />
                            {provider.label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <RatingScoreLayoutControls options={previewRatingOptions} onChange={updatePreviewRatingOptions} />
                  </>
                )}
                <input
                  type="range"
                  min="0.0"
                  max="10.0"
                  step="0.1"
                  value={previewRating && previewRating !== "Off" ? previewRating : 0}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPreviewRating(val === "0" || val === "0.0" ? "" : val);
                    setPreviewTimestamp(Date.now());
                  }}
                  className="w-full accent-theme-primary"
                />
                {previewRating && previewRating !== "Off" && (
                  <BadgeOffsetControls
                    itemKey="rating"
                    offset={offsets.rating}
                    onChange={handleOffsetChange}
                    fonts={availableFonts}
                  />
                )}
              </div>

              {/* Age & Content Ratings Badge */}
              <div hidden={!isPreviewControlConfigured("age_rating")} className="space-y-2 p-3 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-theme-text">Age Rating Badge</label>
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      previewAgeRating && previewAgeRating !== "Off"
                        ? "bg-theme-primary/10 text-theme-primary border border-theme-primary/30"
                        : "bg-theme-hover text-theme-muted border border-theme"
                    }`}>
                      {previewAgeRating && previewAgeRating !== "Off" ? previewAgeRating : "Off"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const isCurrentlyOn = previewAgeRating && previewAgeRating !== "Off";
                        setPreviewAgeRating(isCurrentlyOn ? "Off" : (previewAgeSource === "content_rating_de" ? "FSK 16" : (previewAgeSource === "content_rating_us_movie" ? "PG-13" : "14+")));
                        setPreviewTimestamp(Date.now());
                      }}
                      title={previewAgeRating && previewAgeRating !== "Off" ? "Disable Age Rating" : "Enable Age Rating"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        previewAgeRating && previewAgeRating !== "Off" ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          previewAgeRating && previewAgeRating !== "Off" ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Source Selector */}
                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-theme-muted uppercase">Rating System</label>
                  <select
                    value={previewAgeSource}
                    onChange={(e) => {
                      const newSrc = e.target.value;
                      setPreviewAgeSource(newSrc);
                      if (previewAgeRating && previewAgeRating !== "Off") {
                        if (newSrc === "content_rating_de") setPreviewAgeRating("FSK 16");
                        else if (newSrc === "content_rating_us_movie") setPreviewAgeRating("PG-13");
                        else if (newSrc === "content_rating_uk") setPreviewAgeRating("15");
                        else setPreviewAgeRating("14+");
                      }
                      setPreviewTimestamp(Date.now());
                    }}
                    className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-medium"
                  >
                    <option value="commonsense">Common Sense Media (10+, 14+, 16+, 18+)</option>
                    <option value="content_rating_de">German FSK (FSK 0, 6, 12, 16, 18)</option>
                    <option value="content_rating_us_movie">US MPAA (G, PG, PG-13, R, NC-17)</option>
                    <option value="content_rating_uk">UK BBFC (U, PG, 12A, 15, 18)</option>
                  </select>
                </div>

                {/* Quick Presets */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(
                    previewAgeSource === "content_rating_de"
                      ? ["Off", "FSK 0", "FSK 6", "FSK 12", "FSK 16", "FSK 18"]
                      : previewAgeSource === "content_rating_us_movie"
                      ? ["Off", "G", "PG", "PG-13", "R", "NC-17"]
                      : previewAgeSource === "content_rating_uk"
                      ? ["Off", "U", "PG", "12A", "15", "18"]
                      : ["Off", "10+", "12+", "14+", "16+", "18+"]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setPreviewAgeRating(preset === "Off" ? "Off" : preset);
                        setPreviewTimestamp(Date.now());
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                        (previewAgeRating === preset) || (preset === "Off" && (!previewAgeRating || previewAgeRating === "Off"))
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-hover border-theme text-theme-muted"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                {/* Custom Value Input */}
                <input
                  type="text"
                  value={previewAgeRating && previewAgeRating !== "Off" ? previewAgeRating : ""}
                  onChange={(e) => {
                    setPreviewAgeRating(e.target.value || "Off");
                    setPreviewTimestamp(Date.now());
                  }}
                  placeholder="Custom rating value (e.g. 14+, TV-MA, PG-13)"
                  className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-1.5 text-xs text-theme-text font-medium"
                />

                {/* Offset Controls */}
                {previewAgeRating && previewAgeRating !== "Off" && (
                  <BadgeOffsetControls
                    itemKey="age_rating"
                    offset={offsets.age_rating}
                    onChange={handleOffsetChange}
                    fonts={availableFonts}
                  />
                )}
              </div>

              {/* Audio Codec Badge */}
              <div hidden={!isPreviewControlConfigured("audio_codec")} className="space-y-2 p-3 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Volume2 className="w-3.5 h-3.5 text-theme-primary" />
                    <label className="text-xs font-semibold text-theme-text flex items-center gap-1.5">
                      <span>Audio Codec Badge</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      previewAudioCodec && previewAudioCodec !== "Off"
                        ? "bg-theme-primary/10 text-theme-primary border border-theme-primary/30"
                        : "bg-theme-hover text-theme-muted border border-theme"
                    }`}>
                      {previewAudioCodec && previewAudioCodec !== "Off" ? previewAudioCodec.toUpperCase() : "Off"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const isCurrentlyOn = previewAudioCodec && previewAudioCodec !== "Off";
                        setPreviewAudioCodec(isCurrentlyOn ? "Off" : "truehd_atmos");
                        setPreviewTimestamp(Date.now());
                      }}
                      title={previewAudioCodec && previewAudioCodec !== "Off" ? "Disable Audio Codec Badge" : "Enable Audio Codec Badge"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        previewAudioCodec && previewAudioCodec !== "Off" ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          previewAudioCodec && previewAudioCodec !== "Off" ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {previewAudioCodec && previewAudioCodec !== "Off" && (
                  <div className="space-y-2 pt-1 border-t border-theme/40">
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={previewAudioCodec}
                        onChange={(e) => {
                          setPreviewAudioCodec(e.target.value);
                          setPreviewTimestamp(Date.now());
                        }}
                        className="bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                      >
                        <option value="truehd_atmos">Dolby Atmos (TrueHD)</option>
                        <option value="dtsx">DTS:X</option>
                        <option value="truehd">Dolby TrueHD</option>
                        <option value="ma">DTS-HD Master Audio</option>
                        <option value="flac">FLAC Lossless</option>
                        <option value="pcm">PCM / LPCM</option>
                        <option value="plus">Dolby Digital Plus (EAC3)</option>
                        <option value="dts">DTS 5.1</option>
                        <option value="digital">Dolby Digital (AC3)</option>
                        <option value="aac">AAC</option>
                        <option value="opus">Opus</option>
                      </select>
                      <select
                        value={previewAudioCodecStyle}
                        onChange={(e) => {
                          setPreviewAudioCodecStyle(e.target.value);
                          setPreviewTimestamp(Date.now());
                        }}
                        className="bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-medium"
                      >
                        <option value="compact">Compact (Pill)</option>
                        <option value="standard">Standard (Box)</option>
                      </select>
                    </div>
                    <BadgeOffsetControls
                      itemKey="audio_codec"
                      offset={offsets.audio_codec}
                      onChange={handleOffsetChange}
                      fonts={availableFonts}
                    />
                  </div>
                )}
              </div>

              {/* Video Format Badge */}
              <div hidden={!isPreviewControlConfigured("video_format")} className="space-y-2 p-3 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Clapperboard className="w-3.5 h-3.5 text-theme-primary" />
                    <label className="text-xs font-semibold text-theme-text flex items-center gap-1.5">
                      <span>Video Source Format</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      previewVideoFormat && previewVideoFormat !== "Off"
                        ? "bg-theme-primary/10 text-theme-primary border border-theme-primary/30"
                        : "bg-theme-hover text-theme-muted border border-theme"
                    }`}>
                      {previewVideoFormat && previewVideoFormat !== "Off" ? previewVideoFormat : "Off"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const isCurrentlyOn = previewVideoFormat && previewVideoFormat !== "Off";
                        setPreviewVideoFormat(isCurrentlyOn ? "Off" : "REMUX");
                        setPreviewTimestamp(Date.now());
                      }}
                      title={previewVideoFormat && previewVideoFormat !== "Off" ? "Disable Video Format Badge" : "Enable Video Format Badge"}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        previewVideoFormat && previewVideoFormat !== "Off" ? "bg-theme-primary" : "bg-theme-card border border-theme"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          previewVideoFormat && previewVideoFormat !== "Off" ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {previewVideoFormat && previewVideoFormat !== "Off" && (
                  <div className="space-y-2 pt-1 border-t border-theme/40">
                    <div className="grid grid-cols-4 gap-1">
                      {["REMUX", "BLU-RAY", "WEB", "HDTV", "DVD", "TELESYNC", "CAM"].map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => {
                            setPreviewVideoFormat(fmt);
                            setPreviewTimestamp(Date.now());
                          }}
                          className={`py-1 rounded text-[10px] font-mono font-bold border transition-all ${
                            previewVideoFormat === fmt
                              ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                              : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                    <BadgeOffsetControls
                      itemKey="video_format"
                      offset={offsets.video_format}
                      onChange={handleOffsetChange}
                      fonts={availableFonts}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Card 3: Media & Show Details */}
            <div className="bg-theme-card border border-theme rounded-2xl p-5 shadow-sm space-y-4">
              <div className="border-b border-theme/60 pb-3">
                <h3 className="font-bold text-theme-text text-sm flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-theme-primary" />
                  Media & Show Details
                </h3>
                <p className="text-[11px] text-theme-muted mt-0.5">
                  Flags, runtime duration, series status, and network logos.
                </p>
              </div>

              {/* Audio Languages (Flags / Badges) */}
              <div hidden={!isPreviewControlConfigured("audio_languages")} className="space-y-1.5 p-3 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-theme-text">Audio Language Flags</label>
                  <span className="text-[11px] font-mono text-theme-muted">{previewLanguages || "Off"}</span>
                </div>
                <input
                  type="text"
                  value={previewLanguages}
                  onChange={(e) => { setPreviewLanguages(e.target.value); setPreviewTimestamp(Date.now()); }}
                  placeholder="e.g. de, en, ja (leave empty to disable)"
                  className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                />
                <div className="flex flex-wrap gap-1.5">
                  {["Off", "de, en", "en", "de", "ja, en"].map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => {
                        setPreviewLanguages(lang === "Off" ? "" : lang);
                        setPreviewTimestamp(Date.now());
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                        (previewLanguages === lang) || (lang === "Off" && !previewLanguages)
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-hover border-theme text-theme-muted"
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
                {previewLanguages && (
                  <label className="flex items-center justify-between gap-3 text-xs text-theme-text">
                    <span>Max flags</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label="Maximum audio language flags"
                      value={previewLanguageLimit}
                      onChange={(event) => {
                        const raw = event.target.value;
                        if (raw === "") {
                          setPreviewLanguageLimit("");
                          return;
                        }
                        const parsed = parseInt(raw, 10);
                        if (Number.isFinite(parsed) && parsed >= 1) {
                          setPreviewLanguageLimit(parsed);
                          setPreviewTimestamp(Date.now());
                        }
                      }}
                      onBlur={(event) => {
                        const parsed = parseInt(event.target.value, 10);
                        if (!Number.isFinite(parsed) || parsed < 1) {
                          setPreviewLanguageLimit(5);
                          setPreviewTimestamp(Date.now());
                        }
                      }}
                      className="w-20 bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono text-right"
                    />
                  </label>
                )}
                {previewLanguages && <label className="flex items-center gap-2 text-xs text-theme-text"><input type="checkbox" checked={previewLanguageLabels} onChange={event => { setPreviewLanguageLabels(event.target.checked); setPreviewTimestamp(Date.now()); }} />Show Language Codes</label>}
                {previewLanguages && <label className="flex items-center justify-between gap-3 text-xs text-theme-text">
                  Flag Style
                  <select aria-label="Audio flag style" value={previewLanguageStyle} onChange={event => setPreviewLanguageStyle(event.target.value)} className="bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text">
                    <option value="round">Round</option><option value="square">Square</option><option value="half">Half</option>
                  </select>
                </label>}
                {previewLanguages && (
                  <BadgeOffsetControls
                    itemKey="languages"
                    offset={offsets.languages}
                    onChange={handleOffsetChange}
                    fonts={availableFonts}
                  />
                )}
              </div>

              {[["subtitle_languages", "Subtitle Language Flags", previewSubtitles, setPreviewSubtitles], ["aspect", "Aspect Ratio", previewAspect, setPreviewAspect], ["studio", "Studio Logo", previewStudio, setPreviewStudio], ["streaming", "Streaming Services", previewStreaming, setPreviewStreaming]].map(([key, label, value, setter]) => (
                <div key={key} hidden={!isPreviewControlConfigured(key)} className="space-y-2 border border-theme rounded-lg p-3">
                  <label className="flex items-center justify-between gap-2 text-xs font-semibold text-theme-text" htmlFor={`enable-preview-${key}`}>
                    {label}
                    <input id={`enable-preview-${key}`} type="checkbox" checked={Boolean(value)} onChange={event => { setter(event.target.checked ? ({ subtitle_languages: "de,en", aspect: "1.78", studio: "Universal Pictures", streaming: "netflix,disney" }[key]) : ""); setPreviewTimestamp(Date.now()); }} />
                  </label>
                  <input id={`preview-${key}`} type={key === "aspect" ? "number" : "text"} min={key === "aspect" ? "0.1" : undefined} max={key === "aspect" ? "9.99" : undefined} step={key === "aspect" ? "0.01" : undefined} value={value} onChange={event => { setter(event.target.value); setPreviewTimestamp(Date.now()); }} className="w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" />
                  {key === "subtitle_languages" && value && <label className="flex items-center gap-2 text-xs text-theme-text"><input type="checkbox" checked={previewSubtitleLabels} onChange={event => { setPreviewSubtitleLabels(event.target.checked); setPreviewTimestamp(Date.now()); }} />Show Language Codes</label>}
                  {key === "subtitle_languages" && value && <label className="flex items-center justify-between gap-3 text-xs text-theme-text">
                    Flag Style
                    <select aria-label="Subtitle flag style" value={previewSubtitleStyle} onChange={event => setPreviewSubtitleStyle(event.target.value)} className="bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text">
                      <option value="round">Round</option><option value="square">Square</option><option value="half">Half</option>
                    </select>
                  </label>}
                  {value && <BadgeOffsetControls itemKey={key} offset={offsets[key]} onChange={handleOffsetChange} fonts={availableFonts} />}
                </div>
              ))}

              {/* Award / Chart Ribbon Preview */}
              <div hidden={!isPreviewControlConfigured("ribbon")} className="space-y-2 border border-theme rounded-lg p-3">
                <label className="flex items-center justify-between gap-2 text-xs font-semibold text-theme-text" htmlFor="enable-preview-ribbon">
                  Award / Chart Ribbon
                  <input
                    id="enable-preview-ribbon"
                    type="checkbox"
                    checked={Boolean(previewRibbon)}
                    onChange={(event) => {
                      setPreviewRibbon(event.target.checked ? "imdb" : "");
                      setPreviewTimestamp(Date.now());
                    }}
                  />
                </label>
                {previewRibbon && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Sample ribbon"
                        value={previewRibbon}
                        onChange={(event) => {
                          setPreviewRibbon(event.target.value);
                          setPreviewTimestamp(Date.now());
                        }}
                        className="bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                      >
                        <option value="imdb">IMDb Top 250</option>
                        <option value="emmys">Emmys Winner</option>
                        <option value="golden">Golden Globe Winner</option>
                        <option value="rotten">RT Certified Fresh</option>
                        <option value="metacritic">Metacritic Must See</option>
                        <option value="common">Common Sense Selection</option>
                        {!["show_poster", "season_poster", "episode_card", "titlecard"].includes(previewTemplate) && (
                          <>
                            <option value="oscars">Oscars Best Picture</option>
                            <option value="oscars_director">Oscars Best Director</option>
                            <option value="golden_director">Golden Globe Director</option>
                            <option value="bafta">BAFTA Winners</option>
                            <option value="cannes">Cannes Winners</option>
                            <option value="berlinale">Berlinale Winners</option>
                            <option value="venice">Venice Winners</option>
                            <option value="sundance">Sundance Winners</option>
                            <option value="choice">Critics Choice</option>
                            <option value="spirit">Spirit Winners</option>
                            <option value="cesar">Cesar Winners</option>
                            <option value="letterboxd">Letterboxd Top 500</option>
                            <option value="rottenverified">RT Verified Hot</option>
                            <option value="razzie">Razzies Winner</option>
                          </>
                        )}
                      </select>
                      <select
                        aria-label="Preview ribbon style"
                        value={previewRibbonStyle}
                        onChange={(event) => {
                          setPreviewRibbonStyle(event.target.value);
                          setPreviewTimestamp(Date.now());
                        }}
                        className="bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"
                      >
                        <option value="yellow">Yellow</option>
                        <option value="red">Red</option>
                        <option value="black">Black</option>
                        <option value="gray">Gray</option>
                      </select>
                    </div>
                    <BadgeOffsetControls itemKey="ribbon" offset={offsets.ribbon} onChange={handleOffsetChange} fonts={availableFonts} />
                  </>
                )}
              </div>

              {/* Media Stinger Preview (Movies only) */}
              <div
                hidden={["show_poster", "season_poster", "episode_card", "titlecard"].includes(previewTemplate) || !isPreviewControlConfigured("mediastinger")}
                className="space-y-2 border border-theme rounded-lg p-3"
              >
                <label className="flex items-center justify-between gap-2 text-xs font-semibold text-theme-text" htmlFor="enable-preview-mediastinger">
                  Media Stinger
                  <input
                    id="enable-preview-mediastinger"
                    type="checkbox"
                    checked={Boolean(previewMediastinger)}
                    onChange={(event) => {
                      setPreviewMediastinger(event.target.checked);
                      setPreviewTimestamp(Date.now());
                    }}
                  />
                </label>
                {previewMediastinger && (
                  <BadgeOffsetControls itemKey="mediastinger" offset={offsets.mediastinger} onChange={handleOffsetChange} fonts={availableFonts} />
                )}
              </div>

              {/* Runtime Duration */}
              <div hidden={!isPreviewControlConfigured("runtime")} className="space-y-2 p-3.5 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-theme-muted">Label<input aria-label="Runtime label" value={previewRuntimePrefix} onChange={event => { setPreviewRuntimePrefix(event.target.value); setPreviewTimestamp(Date.now()); }} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text" /></label>
                  <label className="text-xs text-theme-muted">Format<select aria-label="Runtime format" value={previewRuntimeFormat} onChange={event => { setPreviewRuntimeFormat(event.target.value); setPreviewTimestamp(Date.now()); }} className="mt-1 w-full bg-theme-hover border border-theme rounded-lg p-2 text-xs text-theme-text"><option value="<<runtimeH>>h <<runtimeM>>m">Hours / Minutes</option><option value="<<runtime>> min">Total Minutes</option></select></label>
                </div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-theme-text">Runtime Duration</label>
                  <span className="text-[11px] font-mono text-theme-muted">{previewRuntime || "Off"}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {["Off", "24 min", "45 min", "1h 45m", "2h 10m"].map((rt) => (
                    <button
                      key={rt}
                      type="button"
                      onClick={() => {
                        setPreviewRuntime(rt === "Off" ? "" : rt);
                        setPreviewTimestamp(Date.now());
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                        (previewRuntime === rt) || (rt === "Off" && !previewRuntime)
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                      }`}
                    >
                      {rt}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={previewRuntime}
                  onChange={(e) => { setPreviewRuntime(e.target.value); setPreviewTimestamp(Date.now()); }}
                  placeholder="Custom runtime (e.g. 124 min)"
                  className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-1.5 text-xs text-theme-text font-medium"
                />
                {previewRuntime && (
                  <>
                    <div className="pt-2 border-t border-theme/40 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-theme-muted font-medium">Text Size Presets</span>
                        <span className="text-[10px] font-mono text-theme-primary font-bold">
                          {(offsets.runtime?.font_size ?? (isLandscapeFormat(previewTemplate) ? 52 : 40))}px
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[
                          { label: "36px", size: 36 },
                          { label: "44px", size: 44 },
                          { label: "52px", size: 52 },
                          { label: "60px", size: 60 },
                          { label: "70px", size: 70 }
                        ].map((p) => {
                          const curSize = offsets.runtime?.font_size ?? (isLandscapeFormat(previewTemplate) ? 52 : 40);
                          const isCur = Number(curSize) === p.size;
                          return (
                            <button
                              key={p.size}
                              type="button"
                              onClick={() => handleOffsetChange("runtime", {
                                ...(offsets.runtime || {}),
                                font_size: p.size
                              }, true)}
                              className={`py-1 rounded text-[10px] font-semibold border transition-all text-center ${
                                isCur
                                  ? "bg-theme-primary text-white border-theme-primary"
                                  : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                              }`}
                            >
                              {p.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <BadgeOffsetControls
                      itemKey="runtime"
                      offset={offsets.runtime}
                      onChange={handleOffsetChange}
                      fonts={availableFonts}
                    />
                  </>
                )}
              </div>

              {/* Series Status Banner (TV Show Poster only) */}
              {isPreviewControlConfigured("status") && (
                <div className="space-y-2.5 p-3.5 rounded-xl bg-theme-hover/20 border border-theme">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-theme-text">Show Status Banner</label>
                    <span className="text-[11px] font-mono text-theme-muted">{previewStatus || "Off"}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["Off", "AIRING", "RETURNING SERIES", "ENDED", "CANCELED"].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          if (st === "Off") {
                            setPreviewStatus("");
                          } else {
                            const stateKey = normalizeStatusStateKey(st);
                            setPreviewStatus(st);
                            setPreviewStatusColor(
                              (stateKey && previewStatusColors[stateKey]) ||
                              DEFAULT_STATUS_COLORS[stateKey] ||
                              "#FFA500"
                            );
                          }
                          setPreviewTimestamp(Date.now());
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                          (previewStatus === st) || (st === "Off" && !previewStatus)
                            ? "bg-theme-primary text-white border-theme-primary"
                            : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={previewStatus}
                    onChange={(e) => { setPreviewStatus(e.target.value); setPreviewTimestamp(Date.now()); }}
                    placeholder="Custom banner text (e.g. FINAL SEASON)"
                    className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-1.5 text-xs text-theme-text font-medium"
                  />

                  {/* Status Color Picker */}
                  {previewStatus && (() => {
                    const activeStateKey = normalizeStatusStateKey(previewStatus);
                    const activeStateMeta = STATUS_STATE_META.find((m) => m.key === activeStateKey);
                    return (
                      <div className="flex items-center flex-wrap gap-2 pt-1">
                        <span className="text-[11px] text-theme-muted">
                          Color{activeStateMeta ? ` (${activeStateMeta.label})` : ""}:
                        </span>
                        {[
                          { color: "#FFA500", label: "Orange" },
                          { color: "#27C24C", label: "Green" },
                          { color: "#ED1F1F", label: "Red" },
                          { color: "#3B82F6", label: "Blue" },
                          { color: "#A855F7", label: "Purple" }
                        ].map((c) => (
                          <button
                            key={c.color}
                            type="button"
                            onClick={() => handlePreviewStatusColorChange(c.color)}
                            className={`w-5 h-5 rounded-full border-2 transition-transform ${
                              previewStatusColor?.toUpperCase() === c.color ? "scale-125 border-white shadow-md" : "border-transparent"
                            }`}
                            style={{ backgroundColor: c.color }}
                            title={c.label}
                          />
                        ))}
                        <input
                          type="color"
                          aria-label="Preview status color picker"
                          value={toSafeColorPickerHex(previewStatusColor, activeStateMeta?.defaultColor || "#FFA500")}
                          onChange={(e) => handlePreviewStatusColorChange(e.target.value.toUpperCase())}
                          className="h-6 w-7 cursor-pointer rounded border border-theme bg-transparent p-0.5"
                        />
                        <input
                          type="text"
                          aria-label="Preview status color hex"
                          value={previewStatusColor}
                          onChange={(e) => handlePreviewStatusColorChange(e.target.value)}
                          className="w-20 bg-theme-hover border border-theme rounded-lg px-2 py-0.5 text-[11px] text-theme-text font-mono"
                        />
                      </div>
                    );
                  })()}

                  {previewStatus && (
                    <BadgeOffsetControls
                      itemKey="status"
                      offset={offsets.status}
                      onChange={handleOffsetChange}
                      fonts={availableFonts}
                    />
                  )}
                </div>
              )}

              {/* Network Logo */}
              <div hidden={!isPreviewControlConfigured("network")} className="space-y-2 p-3.5 rounded-xl bg-theme-hover/20 border border-theme">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-theme-text">Network Logo</label>
                  <span className="text-[11px] font-mono text-theme-muted">{previewNetwork || "Off"}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {["Off", "HBO", "Netflix", "Apple TV+", "Disney+", "Amazon"].map((net) => (
                    <button
                      key={net}
                      type="button"
                      onClick={() => {
                        setPreviewNetwork(net === "Off" ? "" : net);
                        setPreviewTimestamp(Date.now());
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                        (previewNetwork === net) || (net === "Off" && !previewNetwork)
                          ? "bg-theme-primary text-white border-theme-primary"
                          : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                      }`}
                    >
                      {net}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={previewNetwork}
                  onChange={(e) => { setPreviewNetwork(e.target.value); setPreviewTimestamp(Date.now()); }}
                  placeholder="Custom network name (e.g. Hulu, Paramount+)"
                  className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-1.5 text-xs text-theme-text font-medium"
                />
                {previewNetwork && previewNetwork !== "Off" && (
                  <BadgeOffsetControls
                    itemKey="network"
                    offset={offsets.network}
                    onChange={handleOffsetChange}
                    fonts={availableFonts}
                  />
                )}
              </div>

              {/* Anime Episode Tag (on titlecards) */}
              {previewTemplate === "episode_card" && (
                <div className="space-y-1.5 p-3 rounded-xl bg-theme-hover/20 border border-theme">
                  <label className="text-xs font-semibold text-theme-text">Anime Episode Tag</label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {["Canon", "Filler", "Mixed", "Off"].map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => { setPreviewAnimeTag(tag === "Off" ? "" : tag); setPreviewTimestamp(Date.now()); }}
                        className={`py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                          previewAnimeTag === tag || (tag === "Off" && !previewAnimeTag)
                            ? "bg-theme-primary text-white border-theme-primary"
                            : "bg-theme-hover border-theme text-theme-muted"
                        }`}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                  {previewAnimeTag && (
                    <BadgeOffsetControls
                      itemKey="anime"
                      offset={offsets.anime}
                      onChange={handleOffsetChange}
                      fonts={availableFonts}
                    />
                  )}
                </div>
              )}
            </div>
          </div>

          {/* PREVIEW & DRAG-AND-DROP CANVAS COLUMN */}
          <div className="lg:col-span-7 xl:col-span-8 lg:sticky lg:top-6 bg-theme-card border border-theme rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col space-y-4">
            {/* CANVAS TOOLBAR */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-4">
              {/* Left group: Mode switch, Guidelines, and Custom Image Upload */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Mode switch */}
                <div className="flex rounded-xl bg-theme-hover/60 p-1 border border-theme">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("interactive")}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      previewMode === "interactive"
                        ? "bg-theme-primary text-white shadow-sm"
                        : "text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    <Move className="w-3.5 h-3.5" />
                    Drag & Drop
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("rendered")}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      previewMode === "rendered"
                        ? "bg-theme-primary text-white shadow-sm"
                        : "text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Final Render
                  </button>
                </div>

                <label className="flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-theme-text"
                  title="Adds the configured overlay file and border behind the badges, as Posterizarr does during asset creation. Turn off for uploaded artwork that already includes them.">
                  <input type="checkbox" checked={applyAssetOverlay} onChange={(event) => setApplyAssetOverlay(event.target.checked)} className="accent-amber-500" />
                  Asset overlay & border
                </label>

                <label className="flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-theme-text">
                  <input type="checkbox" checked={showAssetGuides} onChange={(event) => {
                    setShowAssetGuides(event.target.checked);
                    if (event.target.checked) fetchServerConfig();
                  }} className="accent-amber-500" />
                  Asset boundaries
                </label>
                {siloLiveOverlays?.active && siloLiveOverlays?.enabled && (
                  <label className="flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-sky-400">
                    <input
                      type="checkbox"
                      checked={showSiloLiveBadges}
                      onChange={(event) => setShowSiloLiveBadges(event.target.checked)}
                      className="accent-sky-500"
                    />
                    {t("dynamicOverlays.siloLiveBadges.toggle", "Silo live badges")}
                  </label>
                )}
                {showAssetGuides && (
                  <button type="button" onClick={async () => { await fetchServerConfig(); setSampleImageRevision(Date.now()); setPreviewTimestamp(Date.now()); }} title="Reload asset boundaries and overlay from saved configuration" aria-label="Reload asset boundaries" className="p-1.5 rounded-lg text-theme-muted hover:text-theme-text">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                )}
                {showAssetGuides && (
                  <p className="order-last basis-full text-xs text-theme-muted">
                    Configuration changes aren't applied automatically. Save your settings, then click the refresh icon beside Asset boundaries.
                  </p>
                )}

                {/* Badge Alignment Lines Button & Magnetic Snap Toggle */}
                <div className="flex items-center rounded-xl bg-theme-hover/60 p-1 border border-theme gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const modes = ["active", "all", "off"];
                      const next = modes[(modes.indexOf(guideMode) + 1) % modes.length];
                      setGuideMode(next);
                    }}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      guideMode !== "off"
                        ? "bg-amber-500 text-black shadow-sm font-bold"
                        : "text-theme-muted hover:text-theme-text"
                    }`}
                    title="Toggle Photoshop-style badge alignment helper lines"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>
                      {guideMode === "off" ? "Badge Lines: Off" : (guideMode === "active" ? "Badge Lines: Active" : "Badge Lines: All Badges")}
                    </span>
                  </button>
                  {guideMode !== "off" && (
                    <button
                      type="button"
                      onClick={() => setSnapToGuides(!snapToGuides)}
                      className={`p-1.5 rounded-lg text-xs transition-all ${
                        snapToGuides
                          ? "bg-amber-400/20 text-amber-300 border border-amber-400/30"
                          : "text-theme-muted hover:text-theme-text"
                      }`}
                      title={snapToGuides ? "Magnetic snap to badge edges: ON (click to disable)" : "Magnetic snap to badge edges: OFF (click to enable)"}
                    >
                      <Magnet className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Custom Test Image Upload Button */}
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => previewFileInputRef.current?.click()}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                      customImages[previewTemplate]
                        ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/30 shadow-sm"
                        : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                    }`}
                    title="Upload a custom poster, season card, or title card image to test overlays"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{customImages[previewTemplate] ? "Change Image" : "Upload Test Image"}</span>
                  </button>
                  <input
                    ref={previewFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      if (e.target.files?.[0]) processUploadedFile(e.target.files[0]);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                  {customImages[previewTemplate] && (
                    <span
                      className="min-w-0 max-w-[180px] truncate text-xs text-theme-muted"
                      title={customImages[previewTemplate].filename}
                    >
                      {customImages[previewTemplate].filename}
                    </span>
                  )}
                  {customImages[previewTemplate] && (
                    <button
                      type="button"
                      onClick={handleRemoveCustomImage}
                      className="shrink-0 p-1.5 rounded-xl bg-theme-hover border border-theme text-theme-muted hover:text-red-400 transition-all"
                      aria-label="Remove custom preview image"
                      title="Remove custom preview image"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Right group: Save layout controls */}
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const availablePreviewLibs = Array.from(new Set([
                    ...Object.keys(visualConfig?.libraries || {}),
                    ...Object.keys(libraries || {})
                  ])).filter(Boolean);

                  return availablePreviewLibs.length > 0 ? (
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedSaveLibrary || availablePreviewLibs[0] || ""}
                        onChange={(e) => handleSelectPreviewLibrary(e.target.value)}
                        className="bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-medium max-w-[150px] truncate"
                        title="Library to apply layout coordinates"
                      >
                        {availablePreviewLibs.map(lib => (
                          <option key={lib} value={lib}>{lib}</option>
                        ))}
                        <option value="__NEW__">+ New Library...</option>
                      </select>

                      {/* Media Type Segmented Toggle directly in Live Preview */}
                      {selectedSaveLibrary && selectedSaveLibrary !== "__NEW__" && (() => {
                        const curLib = visualConfig?.libraries?.[selectedSaveLibrary];
                        const libMeta = libraries?.[selectedSaveLibrary];
                        const explicitType = curLib?.media_type || libMeta?.media_type;
                        const isTv = explicitType
                          ? explicitType === "show"
                          : (selectedSaveLibrary && (selectedSaveLibrary.toLowerCase().includes("tv") || selectedSaveLibrary.toLowerCase().includes("show") || selectedSaveLibrary.toLowerCase().includes("series")));

                        const handleTogglePreviewType = (newType) => {
                          setVisualConfig((prev) => {
                            const nextLibs = { ...prev.libraries };
                            const existing = nextLibs[selectedSaveLibrary] || {
                              media_type: newType,
                              badges: {}
                            };
                            nextLibs[selectedSaveLibrary] = { ...existing, media_type: newType };
                            return { ...prev, libraries: nextLibs };
                          });
                          const available = newType === "show"
                            ? [
                                { id: "show_poster", label: "Show Poster (2:3)" },
                                { id: "season_poster", label: "Season (2:3)" },
                                { id: "episode_card", label: "Titlecard (16:9)" },
                                { id: "backdrop", label: "Background (16:9)" }
                              ]
                            : [
                                { id: "movie_poster", label: "Movie Poster (2:3)" },
                                { id: "backdrop", label: "Background (16:9)" }
                              ];
                          if (!available.some(f => f.id === previewTemplate)) {
                            setPreviewTemplate(newType === "show" ? "show_poster" : "movie_poster");
                          }
                        };

                        return (
                          <div className="inline-flex p-0.5 rounded-xl bg-theme-hover border border-theme">
                            <button
                              type="button"
                              onClick={() => handleTogglePreviewType("movie")}
                              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                                !isTv ? "bg-theme-primary text-white shadow-sm" : "text-theme-muted hover:text-theme-text"
                              }`}
                              title="Set library type to Movie"
                            >
                              <Film className="w-3 h-3" />
                              <span>Movie</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTogglePreviewType("show")}
                              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                                isTv ? "bg-theme-primary text-white shadow-sm" : "text-theme-muted hover:text-theme-text"
                              }`}
                              title="Set library type to TV Show"
                            >
                              <Tv className="w-3 h-3" />
                              <span>TV Show</span>
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  ) : null;
                })()}

                {(Object.keys(libraries).length === 0 || selectedSaveLibrary === "__NEW__") && (
                  <input
                    type="text"
                    value={newLibraryName}
                    onChange={(e) => setNewLibraryName(e.target.value)}
                    placeholder="Library name (e.g. Movies)"
                    className="w-36 bg-theme-bg border border-theme rounded-lg px-2.5 py-1.5 text-xs text-theme-text font-medium"
                  />
                )}

                <button
                  onClick={handleSaveLayout}
                  disabled={isSavingLayout}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm disabled:opacity-50 transition-all"
                  title="Save current badge coordinates"
                >
                  {isSavingLayout ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Save Layout
                </button>

                <button
                  onClick={() => {
                    fetchRunStatus();
                    setIsApplyModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text text-xs font-medium shadow-sm transition-all"
                  title="Apply overlays and push to media server"
                >
                  <Play className="w-3.5 h-3.5 text-theme-primary fill-current" />
                  Apply to Server
                </button>

                <button
                  onClick={handleResetLayout}
                  className="p-1.5 rounded-xl bg-theme-hover border border-theme text-theme-muted hover:text-theme-text transition-all"
                  title="Reset positions to default"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Silo Live Badge Collision Warning Banner */}
            {siloLiveOverlays?.active && siloLiveOverlays?.enabled && siloLiveOverlays?.collisions?.has_collisions && (
              <div className="mb-3 p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200 flex flex-col gap-1.5">
                <div className="font-semibold flex items-center gap-1.5 text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {t("dynamicOverlays.siloLiveBadges.collisionTitle", "Silo Live Badge Overlap Detected")}
                </div>
                {siloLiveOverlays.collisions.duplicate_badges?.length > 0 && (
                  <div className="text-[11px] text-amber-100/90">
                    {t("dynamicOverlays.siloLiveBadges.duplicateLabel", "Duplicate badges:")}{" "}
                    {siloLiveOverlays.collisions.duplicate_badges
                      .slice(0, 6)
                      .map((d) => `${d.silo_badge} (${d.library})`)
                      .join(", ")}
                  </div>
                )}
                {siloLiveOverlays.collisions.position_conflicts?.length > 0 && (
                  <div className="text-[11px] text-amber-100/90">
                    {t("dynamicOverlays.siloLiveBadges.positionLabel", "Zone conflicts:")}{" "}
                    {siloLiveOverlays.collisions.position_conflicts
                      .slice(0, 6)
                      .map((c) => `${c.posterizarr_overlay} ↔ ${c.zone}`)
                      .join(", ")}
                  </div>
                )}
              </div>
            )}

            {/* CANVAS STAGE */}
            <div className="flex flex-col items-center justify-center py-2">
              {previewMode === "interactive" ? (
                /* INTERACTIVE DRAG & DROP STAGE */
                <div className="flex flex-col items-center w-full">
                  <div
                    ref={canvasRef}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onDragOver={handleCanvasDragOver}
                    onDragLeave={handleCanvasDragLeave}
                    onDrop={handleCanvasDrop}
                    className={`relative select-none border border-theme rounded-2xl overflow-hidden shadow-2xl bg-gradient-to-b from-[#181c24] to-[#0f1117] ${
                      isLandscapeFormat(previewTemplate) ? "w-full max-w-[680px] aspect-[16/9]" : "w-full max-w-[360px] aspect-[2/3]"
                    }`}
                  >
                    {/* Realistic Sample Artwork Backdrop or Custom Uploaded Image */}
                    {(() => {
                      const curCustom = customImages[previewTemplate];
                      const serverSrc = `/api/dynamic-overlays/sample-image?template_type=${previewTemplate}${curCustom?.previewImageId ? `&custom_image_id=${encodeURIComponent(curCustom.previewImageId)}` : ""}${assetOverlayQuery}&resolution=${encodeURIComponent(previewResolution || "")}&revision=${sampleImageRevision}`;
                      const imgSrc = curCustom?.dataUrl && (!applyAssetOverlay || !curCustom.previewImageId) ? curCustom.dataUrl : serverSrc;
                      return (
                        <img
                          src={imgSrc}
                          alt="Sample backdrop"
                          className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
                        />
                      );
                    })()}

                    {/* Drag-and-drop file dropzone overlay */}
                    {isDraggingFile && (
                      <div className="absolute inset-0 z-40 bg-theme-primary/85 backdrop-blur-sm border-2 border-dashed border-white rounded-2xl flex flex-col items-center justify-center text-white gap-2 pointer-events-none animate-in fade-in">
                        <Upload className="w-10 h-10 animate-bounce" />
                        <span className="font-bold text-base">Drop custom artwork here</span>
                        <span className="text-xs text-white/80">Replaces preview background for this format</span>
                      </div>
                    )}

                    {/* Background watermark */}
                    <div className="absolute inset-0 flex items-center justify-center text-white/20 text-xs font-mono uppercase tracking-widest pointer-events-none">
                      {isLandscapeFormat(previewTemplate)
                        ? (previewTemplate === "backdrop" ? "1920 × 1080 Background Stage" : "1920 × 1080 Titlecard Stage")
                        : (previewTemplate === "season_poster" ? "1000 × 1500 Season Stage" : (previewTemplate === "show_poster" ? "1000 × 1500 Show Poster Stage" : "1000 × 1500 Movie Poster Stage"))}
                    </div>

                    {/* Guidelines Overlay (Rule of Thirds, Center Crosshair, Snap Guides) */}
                    {renderGuidelinesOverlay(isLandscapeFormat(previewTemplate))}
                    {showAssetGuides && <AssetPreviewGuides config={serverConfig} template={previewTemplate} />}
                    {showSiloLiveBadges && <SiloLiveBadgesOverlay siloOverlays={siloLiveOverlays} template={previewTemplate} />}
                    {previewSprites?.template_type === previewTemplate && previewSprites.sprites.flatMap((sprite) => {
                      const bounds = getBadgeBounds(sprite.key);
                      return (sprite.parts || [{ ...sprite, order: 0 }]).map((part) => ({
                        ...part, key: sprite.key,
                        left: part.left + bounds.left - sprite.left,
                        top: part.top + bounds.top - sprite.top,
                      }));
                    }).sort((first, second) => first.order - second.order).map((part) => (
                      <img key={`${part.key}-${part.order}`} src={part.src} alt="" draggable={false}
                        className="absolute pointer-events-none select-none"
                        style={{ left: `${part.left / previewSprites.width * 100}%`, top: `${part.top / previewSprites.height * 100}%`, width: `${part.width / previewSprites.width * 100}%`, height: `${part.height / previewSprites.height * 100}%` }} />
                    ))}
                    {previewSprites?.template_type === previewTemplate && previewSprites.sprites.map((sprite) => {
                      const bounds = getBadgeBounds(sprite.key);
                      const isCustomYamlSprite = String(sprite.key || "").startsWith("custom:");
                      const customSpriteName = isCustomYamlSprite ? sprite.key.slice(7) : "";
                      return (
                        <div key={sprite.key} data-preview-badge={sprite.key}
                          onPointerDown={isCustomYamlSprite ? undefined : (event) => { setSelectedBadge(sprite.key); handlePointerDown(sprite.key, event); }}
                          onPointerEnter={() => setHoveredBadge(sprite.key)}
                          onPointerLeave={() => setHoveredBadge(null)}
                          className={`absolute z-20 ${isCustomYamlSprite ? "cursor-default" : "cursor-move touch-none"} ${draggingItem === sprite.key ? "outline outline-1 outline-emerald-400" : ""}`}
                          aria-label={isCustomYamlSprite ? `Custom YAML: ${customSpriteName} (positioned in YAML)` : `Move ${BADGE_NAMES[sprite.key] || sprite.key}`}
                          title={isCustomYamlSprite ? `Custom YAML: ${customSpriteName} (positioned in YAML)` : (BADGE_NAMES[sprite.key] || sprite.key)}
                          style={{ left: `${bounds.leftPct}%`, top: `${bounds.topPct}%`, width: `${bounds.w / bounds.canvasW * 100}%`, height: `${bounds.h / bounds.canvasH * 100}%` }}>
                        </div>
                      );
                    })}




















                  </div>
                  <p className="text-xs text-theme-muted mt-3 text-center flex items-center justify-center gap-1.5">
                    <Move className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                    <span><strong>Drag any badge</strong> on the artwork to reposition it. Click <strong>Save Layout</strong> when done.</span>
                  </p>
                </div>
              ) : (
                /* RENDERED OUTPUT STAGE (PILLOW) */
                <div className="flex flex-col items-center w-full">
                  <div
                    onDragOver={handleCanvasDragOver}
                    onDragLeave={handleCanvasDragLeave}
                    onDrop={handleCanvasDrop}
                    className="relative border border-theme rounded-2xl overflow-hidden shadow-2xl bg-black/40 flex items-center justify-center p-1"
                  >
                    <div className="relative inline-block leading-none rounded-xl overflow-hidden">
                      <img
                        src={renderedPreviewUrl || undefined}
                        alt="Dynamic Overlay Preview"
                        onLoad={() => setPreviewLoading(false)}
                        className={`max-h-[540px] w-auto block object-contain transition-opacity duration-300 ${
                          previewLoading ? "opacity-30" : "opacity-100"
                        }`}
                      />
                      {showAssetGuides && <AssetPreviewGuides config={serverConfig} template={previewTemplate} />}
                    {showSiloLiveBadges && <SiloLiveBadgesOverlay siloOverlays={siloLiveOverlays} template={previewTemplate} />}
                    </div>

                    {/* Drag-and-drop file dropzone overlay in Rendered mode */}
                    {isDraggingFile && (
                      <div className="absolute inset-0 z-40 bg-theme-primary/85 backdrop-blur-sm border-2 border-dashed border-white rounded-2xl flex flex-col items-center justify-center text-white gap-2 pointer-events-none animate-in fade-in">
                        <Upload className="w-10 h-10 animate-bounce" />
                        <span className="font-bold text-base">Drop custom artwork here</span>
                        <span className="text-xs text-white/80">Replaces preview background for this format</span>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-theme-muted mt-3 text-center">
                    ⚡ <strong>Live Rendered Artwork:</strong> Badges are added in memory. Your original local artwork is never modified.
                  </p>
                </div>
              )}
            </div>
            <AssetPreviewLegend
              config={serverConfig}
              template={previewTemplate}
              showAssetGuides={showAssetGuides}
              guideMode={guideMode}
              snapToGuides={snapToGuides}
              hasBadges={getActiveBadges().length > 0}
            />
            {spriteLoading && <p role="status" className="text-xs text-theme-muted">Rendering badges...</p>}
            {spriteError && <p role="alert" className="text-xs text-red-400">{spriteError}</p>}
            {!spriteLoading && !spriteError && previewSprites?.template_type === previewTemplate && getRequestedBadges().length > 0 && previewSprites.sprites.length === 0 && (
              <p role="status" className="text-xs text-theme-muted">No badges in this recipe match the sample metadata.</p>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: CACHE & SYNC */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && MAINTENANCE_TAB_IDS.includes(activeTab) && (
        <div className="min-w-0 space-y-5">
          <div role="tablist" aria-label={t("dynamicOverlays.navigation.maintenance")} className="flex flex-wrap gap-1 border-b border-theme pb-3">
            {MAINTENANCE_TABS.map((tab, index) => {
              const Icon = tab.icon;
              return <button key={tab.id} id={`overlay-tab-${tab.id}`} type="button" role="tab"
                aria-selected={activeTab === tab.id} aria-controls={`overlay-panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => handleTabChange(tab.id)}
                onKeyDown={event => {
                  if (event.altKey || event.ctrlKey || event.metaKey || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                  event.preventDefault();
                  const next = event.key === "Home" ? 0 : event.key === "End" ? MAINTENANCE_TABS.length - 1 :
                    (index + (event.key === "ArrowRight" ? 1 : -1) + MAINTENANCE_TABS.length) % MAINTENANCE_TABS.length;
                  handleTabChange(MAINTENANCE_TABS[next].id);
                  event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next].focus();
                }}
                className={`flex min-h-10 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors ${activeTab === tab.id ? "bg-theme-primary text-white" : "text-theme-muted hover:bg-theme-hover hover:text-theme-text"}`}>
                <Icon className="h-4 w-4 shrink-0" /><span>{t(`dynamicOverlays.navigation.${tab.key}`)}</span>
              </button>;
            })}
          </div>
          <div role="tabpanel" id={`overlay-panel-${activeTab}`} aria-labelledby={`overlay-tab-${activeTab}`} className="min-w-0 space-y-6">
          {activeTab === "sync" && (<>
          {/* AUTOMATED RUN ON NEW MEDIA CARD */}
          <div className="bg-theme-card border border-theme rounded-xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20 shrink-0 mt-0.5">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <div className="font-bold text-sm text-theme-text flex items-center gap-2">
                  Automatically Apply Overlays to New Media
                  {autoOverlaySync ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-theme-primary/10 text-theme-primary border border-theme-primary/30">
                      Enabled
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-theme-bg text-theme-muted border border-theme">
                      Disabled
                    </span>
                  )}
                </div>
                <p className="text-xs text-theme-muted mt-1 leading-relaxed">
                  Whenever Posterizarr finishes generating new artwork (scheduled runs, manual runs, or webhooks), automatically add overlays and send them to your media server in the background.
                </p>
              </div>
            </div>
            <button
              onClick={handleToggleAutoSync}
              disabled={isSavingAutoSync}
              className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none self-start sm:self-center ${
                autoOverlaySync ? "bg-theme-primary" : "bg-theme-card border border-theme"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                  autoOverlaySync ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {/* SYNC OVERLAYS TO MEDIA SERVER CARD */}
          <div className="bg-theme-card border border-theme rounded-xl p-5 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-theme/60">
              <div>
                <h3 className="font-bold text-theme-text text-base flex items-center gap-2">
                  <Play className="w-5 h-5 text-theme-primary fill-current" />
                  Sync Overlays Now
                </h3>
                <p className="text-xs text-theme-muted mt-0.5">
                  Choose what to update and send overlaid artwork directly to your media server. Original assets stay clean and untouched.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleDetectChanges()}
                  disabled={isDetectingChanges || isOverlaySyncRunning || configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text text-xs font-medium transition-all shadow-sm disabled:opacity-50"
                  title="Quick bulk check for audio language updates, edition cuts, runtime changes, and show status"
                >
                  {isDetectingChanges ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 text-theme-primary" />
                  )}
                  {isDetectingChanges ? "Scanning Media..." : "Fast Scan for Updates"}
                </button>
                <button
                  onClick={() => setIsApplyModalOpen(true)}
                  disabled={configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text text-xs font-medium transition-all shadow-sm disabled:opacity-50"
                >
                  <Sliders className="w-3.5 h-3.5 text-theme-primary" />
                  Sync Wizard
                </button>
                <button type="button" onClick={() => { setSyncItemQuery(""); setForceSelectedItemSync(false); setSyncTargetMode("item"); setSyncAssetType("all"); setIsItemSyncPickerOpen(true); }}
                  disabled={isOverlaySyncRunning || configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg border border-theme bg-theme-card hover:bg-theme-hover text-theme-text text-xs font-medium disabled:opacity-50">
                  <Search className="w-4 h-4 shrink-0" />
                  Targeted Reapply
                </button>
                <button
                  onClick={() => handleTriggerOverlaySync()}
                  disabled={isOverlaySyncRunning || configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                >
                  {isOverlaySyncRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                  {isOverlaySyncRunning ? "Sync in Progress..." : `Run Sync (${syncScope === "all" ? "Full" : "Changes Only"})`}
                </button>
              </div>
            </div>

            {/* Warnings when no libraries or servers configured */}
            {configuredLibraries.length === 0 && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>
                  No libraries are configured in Dynamic Overlays yet. Configure a library in <strong>Libraries &amp; Rules</strong> or <strong>Visual Badges</strong> before syncing.
                </span>
              </div>
            )}
            {enabledServers.length === 0 && (
              <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>
                  No media server is configured or enabled. Please enable Plex, Jellyfin, or Emby in Settings before running sync.
                </span>
              </div>
            )}
            {cleanAssetsCount === 0 && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-amber-200">
                  <HardDrive className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-semibold text-amber-300">No clean base assets found in your Assets folder yet</div>
                    <p className="text-amber-200/80 leading-relaxed">
                      Dynamic Overlays composites badges onto clean base artwork created by <strong>Normal Mode</strong> or <strong>Manual Asset</strong> (so originals stay untouched). Run a library or create one test item first — Sync and Targeted Reapply will skip items without local base files.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => navigate("/blueprints")}
                    className="px-3 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-theme-text font-medium transition-colors"
                  >
                    Base Poster Style
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/run-modes")}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold transition-colors"
                  >
                    Open Run Modes
                  </button>
                </div>
              </div>
            )}

            {/* Scope, Server, and Library Selectors */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Scope Selector */}
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-theme-muted uppercase tracking-wider flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-theme-primary" />
                  What to Sync:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSyncScope("incremental")}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-semibold text-left transition-all ${
                      syncScope === "incremental"
                        ? "bg-theme-primary/15 border-theme-primary text-theme-text ring-1 ring-theme-primary"
                        : "bg-theme-hover/40 border-theme text-theme-muted hover:bg-theme-hover/70"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span>Changes Only</span>
                      {syncScope === "incremental" && <Check className="w-3.5 h-3.5 text-theme-primary" />}
                    </div>
                    <div className="text-[10px] text-theme-muted font-normal mt-0.5">New or updated only</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSyncScope("all")}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-semibold text-left transition-all ${
                      syncScope === "all"
                        ? "bg-amber-500/15 border-amber-500 text-theme-text ring-1 ring-amber-500"
                        : "bg-theme-hover/40 border-theme text-theme-muted hover:bg-theme-hover/70"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span>All Items</span>
                      {syncScope === "all" && <Check className="w-3.5 h-3.5 text-amber-500" />}
                    </div>
                    <div className="text-[10px] text-theme-muted font-normal mt-0.5">Re-apply everything</div>
                  </button>
                </div>
              </div>

              {/* Target Server Selector */}
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-theme-muted uppercase tracking-wider flex items-center gap-1.5">
                  <MediaServerLogo server={syncServer === "all" ? "" : syncServer} className="w-3.5 h-3.5" />
                  Media Server:
                </label>
                <select
                  value={syncServer}
                  onChange={(e) => setSyncServer(e.target.value)}
                  disabled={enabledServers.length === 0}
                  className="w-full bg-theme-hover/60 border border-theme rounded-xl px-3 py-2.5 text-xs text-theme-text font-medium disabled:opacity-50"
                >
                  {enabledServers.length === 0 && (
                    <option value="">No Media Server Configured / Enabled</option>
                  )}
                  {enabledServers.length > 1 && (
                    <option value="all">
                      All Configured Servers ({enabledServers.map((s) => s.name).join(", ")})
                    </option>
                  )}
                  {enabledServers.map((srv) => (
                    <option key={srv.id} value={srv.id}>
                      {srv.name}
                    </option>
                  ))}
                </select>
                <div className="text-[11px] text-theme-muted leading-snug">
                  {t("dynamicOverlays.sync.additionalTargetsHint")}{" "}
                  <button
                    type="button"
                    onClick={() => {
                      handleTabChange("media-changes");
                      setHighlightedOverlaySetting("additional_servers");
                      setTimeout(() => {
                        document
                          .getElementById("overlay-setting-additional_servers")
                          ?.scrollIntoView({ behavior: "smooth", block: "center" });
                      }, 180);
                      setTimeout(() => {
                        setHighlightedOverlaySetting((prev) =>
                          prev === "additional_servers" ? null : prev
                        );
                      }, 3500);
                    }}
                    className="text-theme-primary hover:underline font-medium"
                  >
                    {t("dynamicOverlays.sync.manageAdditionalTargets")}
                  </button>
                  .
                </div>
              </div>

              {/* Target Library Selector */}
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-theme-muted uppercase tracking-wider flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5 text-emerald-400" />
                  Library:
                </label>
                <select
                  value={syncLibrary}
                  onChange={(e) => setSyncLibrary(e.target.value)}
                  disabled={configuredLibraries.length === 0}
                  className="w-full bg-theme-hover/60 border border-theme rounded-xl px-3 py-2.5 text-xs text-theme-text font-medium disabled:opacity-50"
                >
                  {configuredLibraries.length === 0 && (
                    <option value="">No Libraries Configured Yet</option>
                  )}
                  {configuredLibraries.length > 1 && (
                    <option value="all">
                      All Configured Libraries ({configuredLibraries.length})
                    </option>
                  )}
                  {configuredLibraries.map((libName) => (
                    <option key={libName} value={libName}>
                      {libName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Sync Engine & Performance Settings (Workers & Debug Pixel Log) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3.5 rounded-xl bg-theme-hover/20 border border-theme/60">
              {/* Parallel Concurrency Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-theme-primary" />
                    <span className="text-xs font-bold text-theme-text">Parallel Processing</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-theme-primary/10 border border-theme-primary/20 text-theme-primary font-bold font-mono text-[11px]">
                    {featureSettings?.concurrency || 4} workers
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-theme-muted font-mono">1</span>
                  <input
                    type="range"
                    min="1"
                    max="8"
                    step="1"
                    value={featureSettings?.concurrency || 4}
                    onChange={(e) => {
                      const val = parseInt(e.target.value) || 4;
                      setFeatureSettings(prev => ({ ...prev, concurrency: val }));
                    }}
                    onMouseUp={() => handleUpdateDynamicSettings({ concurrency: featureSettings?.concurrency || 4 })}
                    onTouchEnd={() => handleUpdateDynamicSettings({ concurrency: featureSettings?.concurrency || 4 })}
                    className="flex-1 h-1.5 bg-theme-hover rounded-lg appearance-none cursor-pointer accent-theme-primary"
                  />
                  <span className="text-[10px] text-theme-muted font-mono">8</span>
                </div>
                <div className="text-[10px] text-theme-muted">
                  Simultaneous artwork items composited in RAM & uploaded to media server.
                </div>
              </div>

              {/* Debug Coordinates Logging Toggle */}
              <div className="flex items-center justify-between gap-3 sm:border-l sm:border-theme/60 sm:pl-4">
                <div className="space-y-0.5 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Terminal className="w-3.5 h-3.5 text-amber-400" />
                    <span className="text-xs font-bold text-theme-text">Debug Pixel Coordinates</span>
                    <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-semibold border ${
                      featureSettings?.debug_logging
                        ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                        : "bg-theme-hover text-theme-muted border-theme"
                    }`}>
                      {featureSettings?.debug_logging ? "Active" : "Off"}
                    </span>
                  </div>
                  <span className="text-[10px] text-theme-muted block leading-tight">
                    Logs per-poster pixel dimensions, scale factors (e.g. 2000x3000 = 2.0x), and layer box bounds to DynamicOverlaysSync.log.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleUpdateDynamicSettings({ debug_logging: !featureSettings?.debug_logging })}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    featureSettings?.debug_logging ? "bg-amber-500" : "bg-theme-card border border-theme"
                  }`}
                  title="Toggle Debug Pixel Coordinates Logging"
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      featureSettings?.debug_logging ? "translate-x-4" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Quick Action Buttons Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-theme">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => handleTriggerOverlaySync("incremental")}
                  disabled={isOverlaySyncRunning || configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="px-3.5 py-1.5 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                >
                  Sync Changes Only
                </button>
                <button
                  onClick={() => handleSyncChangedOnly()}
                  disabled={isOverlaySyncRunning || isSyncingChanged || configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="px-3.5 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text text-xs font-medium transition-all shadow-sm disabled:opacity-50 flex items-center gap-1.5"
                  title="Bulk resync only items with detected language, cut, runtime, or status changes"
                >
                  {isSyncingChanged ? <Loader2 className="w-3 h-3 animate-spin text-theme-primary" /> : <Zap className="w-3 h-3 text-theme-primary" />}
                  Sync Changed Items
                </button>
                <button
                  onClick={() => handleTriggerOverlaySync("all")}
                  disabled={isOverlaySyncRunning || configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="px-3.5 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-text text-xs font-medium transition-all shadow-sm disabled:opacity-50"
                >
                  Force Sync All Items
                </button>
              </div>

              <div className="flex items-center gap-3">
                {isOverlaySyncRunning ? (
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-2 text-xs text-emerald-400 font-semibold animate-pulse">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Syncing overlays...
                    </div>
                    <button
                      type="button"
                      onClick={handleStopOverlaySync}
                      className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-400 text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm"
                      title="Stop running dynamic overlays sync"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      Stop Sync
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleResetOverlaySyncLock}
                    title="Force reset sync lock if state got stuck"
                    className="text-[11px] text-theme-muted hover:text-theme-text transition-colors flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-theme-hover"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Lock
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsClearCacheModalOpen(true)}
                  disabled={isClearingOverlayCache}
                  className="px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-semibold transition-all flex items-center gap-1.5 disabled:opacity-50"
                  title="Clear overlay push cache to force full re-composite on next sync"
                >
                  {isClearingOverlayCache ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>Reset Cache</span>
                </button>
              </div>
            </div>

            {/* Live Sync Progress / Results Summary */}
            {overlaySyncStatus && (
              <div className="p-3.5 rounded-xl bg-theme-hover/30 border border-theme flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span className="font-semibold text-theme-text">Last Sync Result:</span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px]">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-bold">
                    +{overlaySyncStatus.total_synced || 0} Synced
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-blue-500/15 text-blue-400 border border-blue-500/30 font-bold">
                    ={overlaySyncStatus.total_skipped || 0} Up to Date
                  </span>
                  {Boolean(overlaySyncStatus.total_failed) && (
                    <span className="px-2.5 py-1 rounded-lg bg-red-500/15 text-red-400 border border-red-500/30 font-bold">
                      !{overlaySyncStatus.total_failed} Failed
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Dry-Run Previews Gallery */}
            {(isChangeDetectionDryRun || dryRunPreviews.length > 0) && (
              <div className="p-4 rounded-xl bg-theme-hover/25 border border-theme space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-theme-text">
                      <Eye className="w-4 h-4 text-theme-primary" />
                      <span>Dry-Run Previews</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-theme-primary/15 text-theme-primary border border-theme-primary/30">
                        {dryRunPreviews.length}
                      </span>
                    </div>
                    <p className="text-[11px] text-theme-muted">
                      Recent items rendered while Dry Run is active (nothing uploaded to your media server).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleTabChange("preview")}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-colors"
                    >
                      <Palette className="w-3.5 h-3.5 text-theme-primary" />
                      <span>Live Preview</span>
                    </button>
                    {isChangeDetectionDryRun && (
                      <button
                        type="button"
                        onClick={() => handleTabChange("media-changes")}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-colors"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Dry Run Settings</span>
                      </button>
                    )}
                    {dryRunPreviews.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearDryRunPreviews}
                        disabled={isClearingDryRunPreviews}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-medium transition-colors disabled:opacity-50"
                      >
                        {isClearingDryRunPreviews ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        <span>Clear</span>
                      </button>
                    )}
                  </div>
                </div>

                {dryRunPreviews.length === 0 ? (
                  <div className="p-4 rounded-xl bg-theme-bg/50 border border-dashed border-theme text-xs text-theme-muted text-center">
                    Run a Sync or <strong>Targeted Reapply</strong> with Dry Run enabled to inspect rendered artwork right here before pushing live, or use <strong>Live Preview</strong> to test badge placement.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                    {dryRunPreviews.map((preview) => {
                      const assetLabel = ({
                        poster: "Poster",
                        season: "Season",
                        background: "Backdrop",
                        titlecard: "Titlecard",
                      })[preview.asset_type] || preview.asset_type || "Asset";
                      return (
                        <button
                          key={preview.id}
                          type="button"
                          onClick={() => setSelectedDryRunPreview(preview)}
                          className="group rounded-xl bg-theme-card border border-theme hover:border-theme-primary/60 overflow-hidden text-left transition-all flex flex-col shadow-sm"
                        >
                          <div className="relative h-52 w-full bg-black/50 flex items-center justify-center p-1.5 overflow-hidden">
                            <img
                              src={preview.url}
                              alt={preview.title || assetLabel}
                              loading="lazy"
                              className="h-full w-full object-contain group-hover:scale-[1.02] transition-transform"
                            />
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-white">
                              {assetLabel}
                            </span>
                            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-theme-primary/90 text-[10px] font-bold text-black">
                              {preview.layers_count ?? 0}x
                            </span>
                          </div>
                          <div className="p-2 space-y-0.5">
                            <div className="text-xs font-semibold text-theme-text truncate" title={preview.title}>
                              {preview.title || "Untitled"}
                            </div>
                            <div className="text-[10px] text-theme-muted truncate">
                              {preview.library_name || "Library"}{preview.server_type ? ` · ${preview.server_type.toUpperCase()}` : ""}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Live Terminal Log Viewer */}
            {overlaySyncLogs.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-theme-muted uppercase tracking-wider">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 text-theme-text font-bold">
                      <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                      {isFullSyncLog ? "Sync Log (Full)" : "Sync Log (Live)"}
                    </span>
                    <span className="font-mono text-[10px] text-theme-muted font-normal lowercase">
                      ({overlaySyncLogs.length} lines)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadSyncLog}
                      disabled={isLoadingFullSyncLog}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-theme-hover border border-theme text-theme-text hover:border-theme-primary/40 text-[11px] font-semibold transition-all shadow-sm disabled:opacity-50"
                      title={isFullSyncLog ? "Download complete sync log (.log)" : "Download recent sync log lines (.log)"}
                    >
                      <Download className="w-3 h-3 text-emerald-400" />
                      <span>Download</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleFullSyncLog}
                      disabled={isLoadingFullSyncLog}
                      aria-pressed={isFullSyncLog}
                      className="flex min-w-[112px] items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-theme-hover border border-theme text-theme-text hover:border-theme-primary/40 text-[11px] font-semibold transition-all shadow-sm disabled:opacity-50"
                      title={isFullSyncLog ? "Show the latest 60 log lines" : "Load the complete sync log for viewing and download"}
                    >
                      {isLoadingFullSyncLog ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
                      <span>{isLoadingFullSyncLog ? "Loading..." : isFullSyncLog ? "Show Recent" : "Load Full Log"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsSyncLogExpanded(!isSyncLogExpanded)}
                      className="p-1 rounded-lg bg-theme-hover border border-theme hover:bg-theme-hover/80 text-theme-muted hover:text-theme-text transition-all shadow-sm"
                      title={isSyncLogExpanded ? "Collapse log window" : "Make log window bigger"}
                    >
                      {isSyncLogExpanded ? (
                        <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={fetchOverlaySyncStatus}
                      className="p-1 rounded-lg bg-theme-hover border border-theme hover:bg-theme-hover/80 text-theme-muted hover:text-theme-text transition-all shadow-sm"
                      title="Refresh logs"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <div
                    ref={syncLogsRef}
                    onScroll={(e) => {
                      const el = e.currentTarget;
                      const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 35;
                      setIsAutoScrollLogs(isAtBottom);
                    }}
                    className={`bg-slate-950 border border-theme rounded-xl p-3.5 font-mono text-[11px] text-emerald-400/90 overflow-y-auto space-y-1 shadow-inner transition-all duration-300 ${
                      isSyncLogExpanded ? "max-h-[650px] min-h-[380px]" : "max-h-56 min-h-[160px]"
                    }`}
                  >
                    {isFullSyncLog ? (
                      <div className="whitespace-pre-wrap leading-relaxed selection:bg-emerald-500/30">
                        {overlaySyncLogs.join("\n")}
                      </div>
                    ) : overlaySyncLogs.map((logLine, idx) => (
                      <div key={idx} className="whitespace-pre-wrap leading-relaxed selection:bg-emerald-500/30">
                        {logLine}
                      </div>
                    ))}
                  </div>

                  {/* Smart Floating "Jump to Latest" Button when User Scrolls Up */}
                  {!isAutoScrollLogs && (
                    <div className="absolute bottom-3 right-4 z-20 pointer-events-none">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAutoScrollLogs(true);
                          if (syncLogsRef.current) {
                            syncLogsRef.current.scrollTop = syncLogsRef.current.scrollHeight;
                          }
                        }}
                        className="pointer-events-auto px-3 py-1.5 rounded-full bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xl border border-white/20 transition-all"
                        title="Resume automatic scrolling"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                        <span>Jump to Latest</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          </>)}

          {activeTab === "media-changes" && (
          /* MEDIA CHANGE DETECTION CARD */
          <div className="bg-theme-card border border-theme rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-theme/60">
              <div className="flex items-start gap-3.5">
                <div className="p-2.5 rounded-xl bg-theme-hover border border-theme text-theme-text shrink-0 mt-0.5">
                  <RefreshCw className="w-5 h-5 text-theme-primary" />
                </div>
                <div>
                  <h3 className="font-bold text-theme-text text-base">
                    Media Change Detection
                  </h3>
                  <p className="text-xs text-theme-muted mt-1 leading-relaxed max-w-2xl">
                    Checks media servers for modified audio tracks, editions, or runtimes and keeps overlays up to date.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => handleDetectChanges()}
                  disabled={isDetectingChanges || isOverlaySyncRunning}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                >
                  {isDetectingChanges ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  {isDetectingChanges ? "Checking..." : "Check for Changes"}
                </button>
                {(changeDetectionReport || featureSettings?.last_change_detection_summary) && (
                  <button
                    type="button"
                    onClick={() => {
                      setChangeFilterType("all");
                      setIsChangeModalOpen(true);
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-theme-hover border border-theme text-theme-text text-xs font-semibold hover:border-theme-primary/40 transition-all shadow-sm"
                    title="View detected updates"
                  >
                    <Eye className="w-3.5 h-3.5 text-theme-muted" />
                    View Changes ({changeDetectionReport?.changed_count ?? (
                      (featureSettings?.last_change_detection_summary?.languages || 0) +
                      (featureSettings?.last_change_detection_summary?.editions || 0) +
                      (featureSettings?.last_change_detection_summary?.runtimes || 0) +
                      (featureSettings?.last_change_detection_summary?.status || 0) +
                      (featureSettings?.last_change_detection_summary?.new || 0)
                    )})
                  </button>
                )}
              </div>
            </div>

            {/* Change Detection Settings */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Setting 1: Background Monitoring */}
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-theme-text flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-theme-muted" />
                      {t("dynamicOverlays.changeDetection.backgroundChecking")}
                    </div>
                    <div className="text-[11px] text-theme-muted mt-1 leading-relaxed">
                      {t("dynamicOverlays.changeDetection.backgroundDescription")}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleUpdateDynamicSettings({
                      change_detection_enabled: featureSettings?.change_detection_enabled === false ? true : false
                    })}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      featureSettings?.change_detection_enabled !== false ? "bg-theme-primary" : "bg-theme-hover border-theme"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                        featureSettings?.change_detection_enabled !== false ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="pt-2 border-t border-theme/40 flex items-center justify-between text-[11px]">
                  <span className="text-theme-muted">{t("dynamicOverlays.changeDetection.checkInterval")}</span>
                  <select
                    value={featureSettings?.change_detection_interval_minutes || 60}
                    onChange={(e) => handleUpdateDynamicSettings({
                      change_detection_interval_minutes: parseInt(e.target.value, 10)
                    })}
                    className="bg-theme-card border border-theme rounded-lg px-2 py-1 text-[11px] text-theme-text font-medium"
                  >
                    <option value={15}>{t("dynamicOverlays.changeDetection.every15Minutes")}</option>
                    <option value={30}>{t("dynamicOverlays.changeDetection.every30Minutes")}</option>
                    <option value={60}>{t("dynamicOverlays.changeDetection.everyHour")}</option>
                    <option value={120}>{t("dynamicOverlays.changeDetection.every2Hours")}</option>
                    <option value={240}>{t("dynamicOverlays.changeDetection.every4Hours")}</option>
                    <option value={360}>{t("dynamicOverlays.changeDetection.every6Hours")}</option>
                    <option value={720}>{t("dynamicOverlays.changeDetection.every12Hours")}</option>
                    <option value={1440}>{t("dynamicOverlays.changeDetection.every24Hours")}</option>
                  </select>
                </div>
              </div>

              {/* Setting 2: Auto-Resync */}
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-theme-text flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-theme-muted" />
                      {t("dynamicOverlays.changeDetection.automaticResync")}
                    </div>
                    <div className="text-[11px] text-theme-muted mt-1 leading-relaxed">
                      {t("dynamicOverlays.changeDetection.automaticResyncDescription")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={featureSettings?.auto_resync_on_change !== false}
                    aria-label="Automatically resync changed media"
                    onClick={() => handleUpdateDynamicSettings({
                      auto_resync_on_change: featureSettings?.auto_resync_on_change === false
                    })}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      featureSettings?.auto_resync_on_change !== false ? "bg-theme-primary" : "bg-theme-hover border-theme"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                        featureSettings?.auto_resync_on_change !== false ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="pt-2 border-t border-theme/40 text-[11px] text-theme-muted flex items-center justify-between">
                  <span>{t("dynamicOverlays.changeDetection.status")}</span>
                  <span className="font-medium text-theme-text">
                    {t(featureSettings?.auto_resync_on_change !== false
                      ? "dynamicOverlays.changeDetection.autoResyncEnabled"
                      : "dynamicOverlays.changeDetection.manualSyncOnly")}
                  </span>
                </div>
              </div>

              {/* Setting 3: Upload Dry Run */}
              <div
                id="overlay-setting-change_detection_dry_run"
                className={`p-4 rounded-xl border flex flex-col justify-between gap-3 transition-all duration-300 ${
                  highlightedOverlaySetting === "change_detection_dry_run"
                    ? "ring-2 ring-theme-primary border-theme-primary bg-theme-primary/10"
                    : "bg-theme-hover/40 border-theme"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-theme-text flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-theme-muted" />
                      {t("dynamicOverlays.changeDetection.dryRunTitle")}
                    </div>
                    <div className="text-[11px] text-theme-muted mt-1 leading-relaxed">
                      {t("dynamicOverlays.changeDetection.dryRunDescription")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isChangeDetectionDryRun}
                    aria-label="Dry Run without media-server uploads"
                    onClick={() => handleUpdateDynamicSettings({
                      change_detection_dry_run: !isChangeDetectionDryRun
                    })}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      isChangeDetectionDryRun ? "bg-theme-primary" : "bg-theme-hover border-theme"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                        isChangeDetectionDryRun ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="pt-2 border-t border-theme/40 text-[11px] text-theme-muted flex items-center justify-between gap-2 flex-wrap">
                  <span>{t("dynamicOverlays.changeDetection.status")}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-theme-text">
                      {isChangeDetectionDryRun
                        ? featureSettings?.enabled
                          ? t("dynamicOverlays.changeDetection.renderOnlyNoPush")
                          : t("dynamicOverlays.changeDetection.pausedMasterOff")
                        : featureSettings?.enabled
                          ? t("dynamicOverlays.changeDetection.serverPushAllowed")
                          : t("dynamicOverlays.changeDetection.pausedMasterOff")}
                    </span>
                    {(isChangeDetectionDryRun || dryRunPreviews.length > 0) && (
                      <button
                        type="button"
                        onClick={() => handleTabChange("sync")}
                        className="text-theme-primary hover:underline font-medium"
                      >
                        View Dry-Run Previews ({dryRunPreviews.length})
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Setting 4: Additional Overlay Sync Targets (multi-server push) */}
              <div
                id="overlay-setting-additional_servers"
                className="p-4 rounded-xl border bg-theme-hover/40 border-theme flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-bold text-theme-text flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-theme-muted" />
                    {t("dynamicOverlays.changeDetection.additionalTargetsTitle")}
                  </div>
                  <div className="text-[11px] text-theme-muted mt-1 leading-relaxed">
                    {t("dynamicOverlays.changeDetection.additionalTargetsDescription")}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: "plex", label: "Plex" },
                    { id: "jellyfin", label: "Jellyfin" },
                    { id: "emby", label: "Emby" },
                    { id: "silo", label: "Silo" },
                  ]
                    .filter((srv) => !primaryServers.some((es) => String(es.id).toLowerCase() === srv.id))
                    .map((srv) => {
                    const current = Array.isArray(featureSettings?.additional_servers)
                      ? featureSettings.additional_servers
                      : [];
                    const isSelected = current.includes(srv.id);
                    return (
                      <button
                        key={srv.id}
                        type="button"
                        disabled={isUpdatingFeatureSettings}
                        onClick={() => {
                          const next = isSelected
                            ? current.filter((x) => x !== srv.id)
                            : [...current, srv.id];
                          handleUpdateDynamicSettings({ additional_servers: next });
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                          isSelected
                            ? "bg-theme-primary/15 border-theme-primary text-theme-primary"
                            : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                        }`}
                      >
                        {srv.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Per-library Target Language Upgrade Actions (Notifications, Labels/Tags, DateCreated bump) */}
            <LanguageUpgradeSettingsCard
              featureSettings={featureSettings}
              libraries={configuredLibraries}
              onUpdateSettings={handleUpdateDynamicSettings}
              disabled={isUpdatingFeatureSettings}
            />

            {/* Last Scan Summary Banner & Counter Badges */}
            <div className="p-3.5 rounded-xl bg-theme-hover/30 border border-theme flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
              <div className="text-theme-muted text-[11px]">
                Last check:{" "}
                <strong className="text-theme-text font-semibold">
                  {featureSettings?.last_change_detection_at
                    ? new Date(featureSettings.last_change_detection_at).toLocaleString()
                    : "Never run"}
                </strong>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setChangeFilterType("languages");
                    setIsChangeModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-theme-hover/60 hover:bg-theme-hover border border-theme text-theme-text text-[11px] font-medium hover:border-theme-primary/40 transition-colors flex items-center gap-1"
                  title="Audio languages modified"
                >
                  <span className="text-theme-muted">Audio:</span>
                  <span className="font-semibold">{featureSettings?.last_change_detection_summary?.languages ?? changeDetectionReport?.summary?.languages ?? 0}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChangeFilterType("edition");
                    setIsChangeModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-theme-hover/60 hover:bg-theme-hover border border-theme text-theme-text text-[11px] font-medium hover:border-theme-primary/40 transition-colors flex items-center gap-1"
                  title="Edition or Cut upgrades"
                >
                  <span className="text-theme-muted">Editions:</span>
                  <span className="font-semibold">{featureSettings?.last_change_detection_summary?.editions ?? changeDetectionReport?.summary?.editions ?? 0}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChangeFilterType("runtime");
                    setIsChangeModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-theme-hover/60 hover:bg-theme-hover border border-theme text-theme-text text-[11px] font-medium hover:border-theme-primary/40 transition-colors flex items-center gap-1"
                  title="Runtime modifications"
                >
                  <span className="text-theme-muted">Runtimes:</span>
                  <span className="font-semibold">{featureSettings?.last_change_detection_summary?.runtimes ?? changeDetectionReport?.summary?.runtimes ?? 0}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChangeFilterType("status");
                    setIsChangeModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-theme-hover/60 hover:bg-theme-hover border border-theme text-theme-text text-[11px] font-medium hover:border-theme-primary/40 transition-colors flex items-center gap-1"
                  title="Show status changes"
                >
                  <span className="text-theme-muted">Status:</span>
                  <span className="font-semibold">{featureSettings?.last_change_detection_summary?.status ?? changeDetectionReport?.summary?.status ?? 0}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChangeFilterType("new");
                    setIsChangeModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-theme-hover/60 hover:bg-theme-hover border border-theme text-theme-text text-[11px] font-medium hover:border-theme-primary/40 transition-colors flex items-center gap-1"
                  title="Newly added media"
                >
                  <span className="text-theme-muted">New:</span>
                  <span className="font-semibold">{featureSettings?.last_change_detection_summary?.new ?? changeDetectionReport?.summary?.new ?? 0}</span>
                </button>
              </div>
            </div>
          </div>

          )}

          {/* OVERLAY CACHE CARD */}
          {activeTab === "overlay-cache" && (
          <div className="bg-theme-card border border-theme rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-bold text-theme-text text-base flex items-center gap-2">
                  <Database className="w-5 h-5 text-theme-primary" />
                  Overlay Cache
                </h3>
                <p className="text-xs text-theme-muted mt-0.5">
                  Keeps track of which artwork has already been overlaid so only new or updated items need to be uploaded.
                </p>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setIsOverlayCacheModalOpen(true);
                    fetchOverlayCacheItems(1);
                  }}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-theme-primary/10 hover:bg-theme-primary/20 border border-theme-primary/30 text-theme-primary text-xs font-semibold transition-all shadow-sm"
                  title="Browse, search, and manage individual cached overlay artwork"
                >
                  <Eye className="w-4 h-4" />
                  Browse Cache
                  {Boolean(cacheData?.stats?.total_cached) && (
                    <span className="px-1.5 py-0.5 rounded-md bg-theme-primary/20 text-[10px] font-bold ml-0.5">
                      {cacheData.stats.total_cached}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIsClearCacheModalOpen(true)}
                  disabled={isClearingOverlayCache}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-semibold transition-all disabled:opacity-50"
                  title="Wipe entire overlay cache"
                >
                  {isClearingOverlayCache ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  <span>Clear Cache</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-theme/60">
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme">
                <div className="text-xs text-theme-muted">Total Cached Items</div>
                <div className="text-2xl font-bold text-theme-text mt-1">{cacheData?.stats?.total_cached || 0}</div>
              </div>
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme">
                <div className="text-xs text-theme-muted">Media Server</div>
                <div className="text-xs font-mono text-theme-text mt-1">
                  {Object.entries(cacheData?.stats?.by_server || {}).map(([s, c]) => `${s}: ${c}`).join(", ") || "None"}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme">
                <div className="text-xs text-theme-muted">Last Synced</div>
                <div className="text-xs text-theme-text mt-1 truncate">
                  {cacheData?.stats?.last_pushed_at ? new Date(cacheData.stats.last_pushed_at).toLocaleString() : "Never"}
                </div>
              </div>
            </div>
          </div>

          )}

          {/* RATINGS CACHE & AUTO-REFRESH CARD */}
          {activeTab === "ratings-cache" && (
          <div
            id="overlay-setting-ratings_cache"
            className={`bg-theme-card border rounded-2xl p-5 sm:p-6 shadow-sm space-y-4 transition-all duration-300 ${
              highlightedOverlaySetting === "ratings_cache"
                ? "ring-2 ring-theme-primary border-theme-primary"
                : "border-theme"
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-bold text-theme-text text-base flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-amber-400" />
                  Ratings Cache & Auto-Refresh
                </h3>
                <p className="text-xs text-theme-muted mt-0.5">
                  Saves ratings from IMDb, Rotten Tomatoes, TMDb, Trakt, and Letterboxd locally to keep sync fast and avoid API limits.
                </p>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setIsRatingsCacheModalOpen(true);
                    fetchRatingsCacheItems(1);
                  }}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-400 text-xs font-semibold transition-all shadow-sm"
                  title="Browse, search, and inspect cached movie, show, season, and episode ratings"
                >
                  <Eye className="w-4 h-4" />
                  Browse Ratings
                  {Boolean(ratingsCacheStats?.total) && (
                    <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 text-[10px] font-bold ml-0.5">
                      {ratingsCacheStats.total}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleClearRatingsCache}
                  disabled={isClearingRatingsCache}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-semibold transition-all disabled:opacity-50"
                  title="Wipe entire ratings cache"
                >
                  {isClearingRatingsCache ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  Clear Ratings Cache
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-theme/60">
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme">
                <div className="text-xs text-theme-muted">Total Cached Ratings</div>
                <div className="text-2xl font-bold text-theme-text mt-1">{ratingsCacheStats?.total || 0}</div>
                <div className="text-[11px] text-theme-muted mt-0.5">{ratingsCacheStats?.valid || 0} valid / {ratingsCacheStats?.expired || 0} expired</div>
              </div>
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme">
                <div className="text-xs text-theme-muted">Auto-Refresh Schedule</div>
                <div className="text-xs text-theme-text mt-1 space-y-0.5">
                  <div>• New releases (&lt; 6 months): 3-day refresh</div>
                  <div>• Recent (&lt; 2 years): 14-day refresh</div>
                  <div>• Older (&gt; 2 years): 30-day refresh</div>
                </div>
              </div>
              <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme">
                <div className="text-xs text-theme-muted">Server Updates</div>
                <div className="text-xs text-emerald-400 font-semibold mt-1">
                  Active
                </div>
                <p className="text-[11px] text-theme-muted mt-0.5">
                  When ratings change during scheduled runs, updated backdrops and posters are automatically sent to your media server.
                </p>
              </div>
            </div>
          </div>

          )}

          {activeTab === "overlay-cache" && (
          <div className="bg-theme-card border border-theme rounded-2xl overflow-hidden shadow-sm">
            <div className="p-5 border-b border-theme/60 font-bold text-theme-text text-sm">
              Recently Updated Items
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-theme-hover/50 text-theme-muted uppercase tracking-wider text-[11px] border-b border-theme">
                  <tr>
                    <th className="py-3 px-4">Server</th>
                    <th className="py-3 px-4">Item ID</th>
                    <th className="py-3 px-4">Title / Library</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Synced At</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-theme/40 text-theme-text">
                  {(cacheData?.recent || []).map((entry, idx) => (
                    <tr key={idx} className="hover:bg-theme-hover/30">
                      <td className="py-3 px-4 uppercase font-semibold text-theme-primary">{entry.server_type}</td>
                      <td className="py-3 px-4 font-mono">{entry.item_id}</td>
                      <td className="py-3 px-4 font-medium">{entry.item_title || entry.library_name || "—"}</td>
                      <td className="py-3 px-4 capitalize">{entry.asset_type}</td>
                      <td className="py-3 px-4 text-theme-muted">{entry.last_pushed_at ? new Date(entry.last_pushed_at).toLocaleString() : "—"}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 font-medium text-[10px]">
                          {entry.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {(cacheData?.recent || []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-theme-muted">
                        No cached push records found. Overlays will be recorded here when pushed to your media servers.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: ANIMETAFILL (ANIME OVERLAYS) */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && activeTab === "anime" && (
        <div className="space-y-6 animate-in fade-in duration-300">
          <SiloSupportNotice enabled={animetafillConfig?.media_server === "silo"} scope="anime" />
          {/* HEADER HERO */}
          <div className="p-5 rounded-xl bg-theme-card border border-theme flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/20 text-theme-primary shrink-0">
                <Sparkles className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xl font-bold text-theme-text">Anime Episode Badges</h2>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    animetafillConfig?.enabled
                      ? "bg-theme-primary/10 text-theme-primary border-theme-primary/30"
                      : "bg-theme-bg text-theme-muted border-theme"
                  }`}>
                    {animetafillConfig?.enabled ? "Active & Synced" : "Disabled (Off by default)"}
                  </span>
                </div>
                <p className="text-xs text-theme-muted max-w-2xl leading-relaxed">
                  Mark your Anime episodes as <strong>Canon</strong>, <strong>Filler</strong>, or <strong>Mixed</strong> on episode title cards using SIMKL and Sonarr.
                </p>
              </div>
            </div>

            {/* MASTER TOGGLE SWITCH */}
            <div className="flex items-center gap-2.5 bg-theme-bg px-3 py-1.5 rounded-lg border border-theme shrink-0">
              <span className="text-xs font-semibold text-theme-muted">Enable Overlays:</span>
              <button
                type="button"
                onClick={() => handleToggleAnimetafill(!animetafillConfig?.enabled)}
                className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  animetafillConfig?.enabled ? "bg-theme-primary" : "bg-theme-card border border-theme"
                }`}
                title="Toggle AniMetaFill Integration"
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                    animetafillConfig?.enabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* METRIC PILLS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-xl bg-theme-card border border-theme shadow-sm flex items-center gap-3.5">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                <Tv className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-theme-muted">Mapped Anime Shows</p>
                <p className="text-xl font-bold text-theme-text">{animetafillStatus?.shows_mapped || 0}</p>
              </div>
            </div>

            <div className="p-5 rounded-xl bg-theme-card border border-theme shadow-sm flex items-center gap-3.5">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                <Film className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-theme-muted">Episode Classifications</p>
                <p className="text-xl font-bold text-theme-text">{animetafillStatus?.episodes_mapped || 0}</p>
              </div>
            </div>

            <div className="p-5 rounded-xl bg-theme-card border border-theme shadow-sm flex items-center gap-3.5">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-theme-muted">Overlay Recipe File</p>
                <p className="text-sm font-bold text-theme-text">
                  {animetafillStatus?.yaml_exists ? "anime_overlays.yml Ready" : "Not Generated Yet"}
                </p>
                <p className="text-[11px] text-theme-muted">{animetafillStatus?.yaml_last_updated || "Never"}</p>
              </div>
            </div>

            <div className="p-5 rounded-xl bg-theme-card border border-theme shadow-sm flex items-center gap-3.5">
              <div className="p-2.5 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-theme-muted">Sync Status</p>
                <p className="text-sm font-bold text-theme-text capitalize">
                  {animetafillStatus?.is_running ? "Syncing..." : (animetafillStatus?.last_status || "Idle")}
                </p>
                <p className="text-[11px] text-theme-muted">{animetafillStatus?.last_sync || "No runs yet"}</p>
              </div>
            </div>
          </div>

          {/* VISUAL BADGES SHOWCASE */}
          <div className="p-6 rounded-2xl bg-theme-card border border-theme shadow-xl space-y-4">
            <h3 className="text-sm font-bold text-theme-text flex items-center gap-2">
              <Eye className="w-4 h-4 text-theme-primary" />
              <span>Titlecard Overlay Preview & Legend</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-black/40 border border-theme flex items-center justify-between">
                <div>
                  <span className="px-3 py-1 rounded bg-[#000000BF] text-[#27C24C] font-bold text-sm tracking-wide">
                    CANON
                  </span>
                  <p className="text-xs text-theme-muted mt-2">Manga canonical story episodes</p>
                </div>
                <div className="w-3 h-3 rounded-full bg-[#27C24C] shadow-lg shadow-[#27C24C]/40" />
              </div>

              <div className="p-4 rounded-xl bg-black/40 border border-theme flex items-center justify-between">
                <div>
                  <span className="px-3 py-1 rounded bg-[#000000BF] text-[#FF0000] font-bold text-sm tracking-wide">
                    FILLER
                  </span>
                  <p className="text-xs text-theme-muted mt-2">Anime original non-manga filler episodes</p>
                </div>
                <div className="w-3 h-3 rounded-full bg-[#FF0000] shadow-lg shadow-[#FF0000]/40" />
              </div>

              <div className="p-4 rounded-xl bg-black/40 border border-theme flex items-center justify-between">
                <div>
                  <span className="px-3 py-1 rounded bg-[#000000BF] text-[#FFA500] font-bold text-sm tracking-wide">
                    MIXED
                  </span>
                  <p className="text-xs text-theme-muted mt-2">Canon story with filler elements</p>
                </div>
                <div className="w-3 h-3 rounded-full bg-[#FFA500] shadow-lg shadow-[#FFA500]/40" />
              </div>
            </div>
          </div>

          {/* CONFIGURATION & SYNC ACTIONS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* CONFIGURATION FORM */}
            <div className="p-6 rounded-2xl bg-theme-card border border-theme shadow-xl space-y-6">
              <div className="flex items-center justify-between border-b border-theme pb-3">
                <h3 className="text-sm font-bold text-theme-text flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-theme-primary" />
                  <span>Media Server & Integration Settings</span>
                </h3>
                <span className="text-[11px] text-theme-muted flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Synchronized with config.json
                </span>
              </div>

              {/* 1. MEDIA SERVER SELECTION */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-theme-text flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-theme-primary" />
                    <span>Select Media Server Source</span>
                  </label>
                  <span className="text-[11px] text-theme-muted">
                    Active: <strong className="capitalize text-theme-text">{animetafillConfig?.media_server || "plex"}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { id: "plex", name: "Plex" },
                    { id: "jellyfin", name: "Jellyfin" },
                    { id: "emby", name: "Emby" },
                    { id: "silo", name: t("silo.name") }
                  ].map(srv => {
                    const isSelected = (animetafillConfig?.media_server || "plex") === srv.id;
                    const serverObj = (animetafillConfig?.available_servers || []).find(s => s.id === srv.id);
                    const isConfigured = serverObj ? serverObj.configured : Boolean(animetafillConfig?.server_url);

                    return (
                      <button
                        key={srv.id}
                        type="button"
                        onClick={() => handleSelectMediaServer(srv.id)}
                        className={`flex flex-col items-center justify-center p-3 rounded-xl border transition-all text-xs ${
                          isSelected
                            ? "border-theme-primary bg-theme-primary/10 text-theme-primary font-bold shadow-sm"
                            : "border-theme bg-theme-hover/40 text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                        }`}
                      >
                        <MediaServerLogo server={srv.id} className="w-5 h-5 mb-1.5" />
                        <span>{srv.name}</span>
                        <span className={`text-[10px] mt-1 px-1.5 py-0.2 rounded-full border ${
                          isConfigured
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            : "bg-theme-card text-theme-muted border-theme"
                        }`}>
                          {isConfigured ? "Connected" : "Unconfigured"}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {animetafillConfig?.server_url && (
                  <p className="text-[11px] text-theme-muted flex items-center gap-1 pt-1 truncate">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span>Server URL: <code className="text-theme-text">{animetafillConfig.server_url}</code> (from config.json)</span>
                  </p>
                )}
              </div>

              {/* 2. SELECTABLE TARGET LIBRARIES */}
              <div className="space-y-2 pt-2 border-t border-theme">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-theme-text flex items-center gap-1.5">
                      <FolderOpen className="w-3.5 h-3.5 text-purple-400" />
                      <span>Target Anime Libraries</span>
                    </label>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-400 border border-purple-500/20 font-medium">
                      {(animetafillConfig?.target_libraries || animetafillConfig?.plex_libraries || []).length} Selected
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const showNames = animetafillLibraries
                          .filter(l => (l.type || "").toLowerCase() === "show")
                          .map(l => l.name);
                        setAnimetafillConfig({ ...animetafillConfig, target_libraries: showNames, plex_libraries: showNames });
                      }}
                      className="px-2 py-1 rounded-lg bg-theme-hover border border-theme text-[10px] text-theme-muted hover:text-theme-text"
                      title="Select all TV / Show libraries (Anime Shows)"
                    >
                      Select All Shows
                    </button>
                    <button
                      type="button"
                      onClick={() => setAnimetafillConfig({ ...animetafillConfig, target_libraries: [], plex_libraries: [] })}
                      className="px-2 py-1 rounded-lg bg-theme-hover border border-theme text-[10px] text-theme-muted hover:text-theme-text"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => fetchMediaServerLibraries(animetafillConfig?.media_server || "plex", true)}
                      disabled={isLoadingAnimLibraries}
                      title="Reload libraries from media server"
                      className="p-1 rounded-lg bg-theme-hover border border-theme text-theme-muted hover:text-theme-primary transition-all disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAnimLibraries ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                </div>

                {/* SEARCH INPUT */}
                {animetafillLibraries.length > 5 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-theme-muted" />
                    <input
                      type="text"
                      value={animLibraryFilter}
                      onChange={(e) => setAnimLibraryFilter(e.target.value)}
                      placeholder="Filter libraries..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-theme-hover border border-theme text-xs text-theme-text focus:outline-none focus:border-theme-primary"
                    />
                  </div>
                )}

                {/* LIBRARY PILLS LIST */}
                <div className="p-3 rounded-xl bg-theme-hover/30 border border-theme min-h-[100px] max-h-52 overflow-y-auto space-y-1.5">
                  {isLoadingAnimLibraries ? (
                    <div className="flex items-center justify-center py-6 text-xs text-theme-muted gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-theme-primary" />
                      <span>Fetching libraries from {animetafillConfig?.media_server || "Plex"}...</span>
                    </div>
                  ) : animetafillLibraries.length === 0 ? (
                    <div className="text-center py-5 space-y-2">
                      <p className="text-xs text-theme-muted">No libraries cached for {animetafillConfig?.media_server || "Plex"}.</p>
                      <button
                        type="button"
                        onClick={() => fetchMediaServerLibraries(animetafillConfig?.media_server || "plex", true)}
                        className="px-3 py-1.5 rounded-lg bg-theme-primary text-white text-xs font-semibold hover:opacity-90 inline-flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3 h-3" /> Fetch Libraries Now
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {animetafillLibraries
                        .filter(lib => !animLibraryFilter || lib.name.toLowerCase().includes(animLibraryFilter.toLowerCase()))
                        .map(lib => {
                          const currentSelected = animetafillConfig?.target_libraries || animetafillConfig?.plex_libraries || [];
                          const isChecked = currentSelected.includes(lib.name);
                          const isShowType = (lib.type || "").toLowerCase() === "show";

                          return (
                            <button
                              key={lib.name}
                              type="button"
                              onClick={() => handleToggleTargetLibrary(lib.name)}
                              className={`flex items-center justify-between p-2 rounded-lg border text-left transition-all text-xs ${
                                isChecked
                                  ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-400 font-semibold"
                                  : "border-theme bg-theme-card/60 text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                              }`}
                            >
                              <div className="flex items-center gap-2 truncate">
                                {isChecked ? (
                                  <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                                ) : (
                                  <Square className="w-4 h-4 text-theme-muted shrink-0" />
                                )}
                                <span className="truncate">{lib.name}</span>
                              </div>
                              {lib.type && (
                                <span className={`text-[10px] uppercase font-mono px-1.5 py-0.5 rounded border shrink-0 ml-1 ${
                                  isShowType
                                    ? "bg-purple-500/15 text-purple-300 border-purple-500/30 font-semibold"
                                    : "bg-black/30 text-theme-muted border-theme"
                                }`}>
                                  {lib.type}
                                </span>
                              )}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>

              {/* 3. SONARR CREDENTIALS & TEST BUTTON (OPTIONAL) */}
              <div
                id="overlay-setting-animetafill_sonarr"
                className={`space-y-3 pt-2 border-t transition-all duration-300 ${
                  highlightedOverlaySetting === "animetafill_sonarr"
                    ? "ring-2 ring-theme-primary border-theme-primary rounded-xl p-3 bg-theme-primary/10"
                    : "border-theme"
                }`}
              >
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-blue-400" />
                    <span className="text-xs font-semibold text-theme-text">Sonarr Connection</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20 font-medium">Optional</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleTestSonarr}
                    disabled={isTestingSonarr}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-500/10 border border-blue-500/30 text-blue-400 hover:bg-blue-500/20 text-xs font-semibold transition-all disabled:opacity-50"
                  >
                    {isTestingSonarr ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Testing...</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current" />
                        <span>Test Connection</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-theme-muted leading-relaxed">
                  Optional: If Sonarr is not configured or not running, AniMetaFill directly maps season episodes from your selected media server ({animetafillConfig?.media_server ? animetafillConfig.media_server.toUpperCase() : "Plex"}).
                </p>

                {sonarrTestResult && (
                  <div className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                    sonarrTestResult.success
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                      : "bg-red-500/10 border-red-500/30 text-red-400"
                  }`}>
                    {sonarrTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      <p className="font-semibold">{sonarrTestResult.message}</p>
                      {sonarrTestResult.version && (
                        <p className="text-[11px] opacity-80">Version: {sonarrTestResult.version}</p>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block text-theme-muted font-medium mb-1">Sonarr URL</label>
                    <input
                      type="text"
                      value={animetafillConfig?.sonarr_url || ""}
                      onChange={(e) => setAnimetafillConfig({ ...animetafillConfig, sonarr_url: e.target.value })}
                      placeholder="http://192.168.1.93:8989"
                      className="w-full px-3.5 py-2 rounded-xl bg-theme-hover border border-theme text-theme-text focus:outline-none focus:border-theme-primary font-mono"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-theme-muted font-medium">Sonarr API Key</label>
                      <button
                        type="button"
                        onClick={() => setShowSonarrKey(!showSonarrKey)}
                        className="text-theme-muted hover:text-theme-text flex items-center gap-1 text-[11px]"
                      >
                        {showSonarrKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                        <span>{showSonarrKey ? "Hide" : "Show"}</span>
                      </button>
                    </div>
                    <input
                      type={showSonarrKey ? "text" : "password"}
                      value={animetafillConfig?.sonarr_api_key || ""}
                      onChange={(e) => setAnimetafillConfig({ ...animetafillConfig, sonarr_api_key: e.target.value })}
                      placeholder="Enter Sonarr API Key"
                      className="w-full px-3.5 py-2 rounded-xl bg-theme-hover border border-theme text-theme-text focus:outline-none focus:border-theme-primary font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* 4. SIMKL CLIENT ID (REQUIRED) */}
              <div
                id="overlay-setting-animetafill_simkl_client_id"
                className={`space-y-2 pt-2 border-t text-xs transition-all duration-300 ${
                  highlightedOverlaySetting === "animetafill_simkl_client_id"
                    ? "ring-2 ring-theme-primary border-theme-primary rounded-xl p-3 bg-theme-primary/10"
                    : "border-theme"
                }`}
              >
                <div className="flex items-center justify-between">
                  <label className="text-theme-text font-semibold flex items-center gap-1.5">
                    <span>SIMKL Client ID</span>
                    <span className="text-rose-400 font-bold">*</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20 font-medium">Required</span>
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowSimklKey(!showSimklKey)}
                      className="text-theme-muted hover:text-theme-text flex items-center gap-1 text-[11px]"
                    >
                      {showSimklKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      <span>{showSimklKey ? "Hide" : "Show"}</span>
                    </button>
                    <a
                      href="https://simkl.com/settings/developer/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-theme-primary hover:underline flex items-center gap-1 text-[11px]"
                    >
                      Get Free ID <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
                <input
                  type={showSimklKey ? "text" : "password"}
                  required
                  value={animetafillConfig?.simkl_client_id || ""}
                  onChange={(e) => setAnimetafillConfig({ ...animetafillConfig, simkl_client_id: e.target.value })}
                  placeholder="Enter your SIMKL Client ID (Required)"
                  className={`w-full px-3.5 py-2 rounded-xl bg-theme-hover border text-theme-text focus:outline-none font-mono ${
                    !animetafillConfig?.simkl_client_id?.trim() ? "border-amber-500/60 focus:border-amber-500" : "border-theme focus:border-theme-primary"
                  }`}
                />
                {!animetafillConfig?.simkl_client_id?.trim() && (
                  <p className="text-[11px] text-amber-400/90 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 shrink-0" /> SIMKL Client ID is required for anime episode classification & filler detection.
                  </p>
                )}
              </div>

              {/* OVERLAY OUTPUT RULES */}
              <div className="space-y-3 rounded-xl border border-theme bg-theme-hover/30 p-4 text-xs">
                <div>
                  <h4 className="font-semibold text-theme-text">{t("dynamicOverlays.animetafillRules.title")}</h4>
                  <p className="mt-1 text-[11px] text-theme-muted">
                    {t("dynamicOverlays.animetafillRules.description")}
                  </p>
                </div>

                <div className="space-y-2">
                  <span className="text-theme-muted font-medium">{t("dynamicOverlays.animetafillRules.categoriesLabel")}</span>
                  {["canon", "filler", "mixed"].map((category) => (
                    <label key={category} className="flex items-center gap-2.5 cursor-pointer text-theme-text">
                      <input
                        type="checkbox"
                        checked={(animetafillConfig?.overlay_categories || ["canon", "filler", "mixed"]).includes(category)}
                        onChange={(event) => setAnimetafillConfig((prev) => {
                          const current = prev?.overlay_categories || ["canon", "filler", "mixed"];
                          return {
                            ...prev,
                            overlay_categories: event.target.checked
                              ? [...new Set([...current, category])]
                              : current.filter((value) => value !== category)
                          };
                        })}
                        className="rounded bg-theme-card border-theme text-theme-primary focus:ring-0"
                      />
                      <span>{t(`dynamicOverlays.animetafillRules.categories.${category}`)}</span>
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-theme-muted font-medium mb-1" htmlFor="animetafill-threshold-mode">{t("dynamicOverlays.animetafillRules.thresholdLabel")}</label>
                    <select
                      id="animetafill-threshold-mode"
                      value={animetafillConfig?.overlay_threshold_mode || "none"}
                      onChange={(event) => setAnimetafillConfig((prev) => ({ ...prev, overlay_threshold_mode: event.target.value }))}
                      className="w-full px-3 py-2 rounded-lg bg-theme-hover border border-theme text-theme-text focus:outline-none focus:border-theme-primary"
                    >
                      <option value="none">{t("dynamicOverlays.animetafillRules.noThreshold")}</option>
                      <option value="total_episodes">{t("dynamicOverlays.animetafillRules.totalEpisodes")}</option>
                      <option value="filler_episodes">{t("dynamicOverlays.animetafillRules.fillerEpisodes")}</option>
                      <option value="non_canon_percent">{t("dynamicOverlays.animetafillRules.nonCanonPercent")}</option>
                    </select>
                  </div>
                  {animetafillConfig?.overlay_threshold_mode && animetafillConfig.overlay_threshold_mode !== "none" && (
                    <div>
                      <label className="block text-theme-muted font-medium mb-1" htmlFor="animetafill-threshold-value">
                        {t(animetafillConfig.overlay_threshold_mode === "non_canon_percent" ? "dynamicOverlays.animetafillRules.minimumPercent" : "dynamicOverlays.animetafillRules.minimumEpisodes")}
                      </label>
                      <input
                        id="animetafill-threshold-value"
                        type="number"
                        min="0"
                        max={animetafillConfig.overlay_threshold_mode === "non_canon_percent" ? "100" : undefined}
                        step="1"
                        value={animetafillConfig?.overlay_threshold_value ?? 50}
                        onChange={(event) => setAnimetafillConfig((prev) => ({ ...prev, overlay_threshold_value: Number(event.target.value) }))}
                        className="w-full px-3 py-2 rounded-lg bg-theme-hover border border-theme text-theme-text focus:outline-none focus:border-theme-primary"
                      />
                    </div>
                  )}
                </div>
                {animetafillConfig?.overlay_threshold_mode === "non_canon_percent" && (
                  <p className="text-[11px] text-theme-muted">{t("dynamicOverlays.animetafillRules.percentHelp")}</p>
                )}
              </div>

              {/* SAVE BUTTON */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleSaveAnimetafillConfig}
                  disabled={isAnimetafillSaving}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-theme-primary hover:opacity-90 text-white font-bold text-xs shadow-md transition-all disabled:opacity-50"
                >
                  {isAnimetafillSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Save Settings to config.db</span>
                </button>
              </div>
            </div>

            {/* SYNC TRIGGER CARD */}
            <div className="p-5 sm:p-6 rounded-2xl bg-theme-card border border-theme shadow-xl space-y-4 self-start">
              <div>
                <h3 className="text-sm font-bold text-theme-text flex items-center gap-2 mb-2">
                  <Zap className="w-4 h-4 text-purple-400" />
                  <span>Scan & Update Anime Badges</span>
                </h3>
                <p className="text-xs text-theme-muted leading-relaxed mb-4">
                  Checks your episodes against Sonarr and SIMKL to identify which episodes are canon or filler, then saves the overlay badges.
                </p>

                <div className="p-4 rounded-xl bg-theme-hover/40 border border-theme space-y-3 mb-4">
                  <label className="flex items-center gap-2.5 cursor-pointer text-xs text-theme-text">
                    <input
                      type="checkbox"
                      checked={animetafillForce}
                      onChange={(e) => setAnimetafillForce(e.target.checked)}
                      className="rounded bg-theme-card border-theme text-theme-primary focus:ring-0"
                    />
                    <span><strong>Force Full Re-check</strong> (Re-checks all episodes instead of only new ones)</span>
                  </label>
                  <p className="text-[11px] text-theme-muted">
                    Leave unchecked for fast updates that only check new episodes.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={handleRunAnimetafill}
                  disabled={isAnimetafillRunning}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white font-bold text-xs shadow-sm disabled:opacity-50 transition-all"
                >
                  {isAnimetafillRunning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Checking Anime Episodes...</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>Scan Anime Episodes Now</span>
                    </>
                  )}
                </button>

                <p className="text-[11px] text-theme-muted text-center">
                  Output path: <code className="text-purple-400">Overlayfiles/dynamic_overlays/configs/anime_overlays.yml</code>
                </p>
              </div>
            </div>
          </div>

          {/* AESTHETIC & ALIGNMENT STYLING CARD (AnimeBar) */}
          <div className="p-6 rounded-2xl bg-theme-card border border-theme shadow-xl space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-theme gap-3">
              <div>
                <h3 className="text-base font-bold text-theme-text flex items-center gap-2">
                  <Sliders className="w-5 h-5 text-purple-400" />
                  <span>Titlecard Overlay Styling & Alignment (AnimeBar)</span>
                </h3>
                <p className="text-xs text-theme-muted mt-0.5">
                  Customizes how the Canon / Filler badge looks on your episode titlecards. Saved into <code className="text-purple-400 font-mono">anime_overlays.yml</code>.
                </p>
              </div>

              <button
                type="button"
                onClick={handleSaveAnimetafillConfig}
                disabled={isAnimetafillSaving}
                className="px-4 py-2 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-bold flex items-center gap-2 shadow-sm transition-all disabled:opacity-50 shrink-0"
              >
                {isAnimetafillSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>Save Styling</span>
              </button>
            </div>

            {(() => {
              const aesthetic = animetafillConfig?.aesthetic || {};
              const labels = animetafillConfig?.labels || { canon: "Canon", filler: "Filler", mixed: "Mixed" };
              const colors = animetafillConfig?.colors || { canon: "#27C24CB3", filler: "#FF0000B3", mixed: "#FFA500B3" };

              const updateAesthetic = (patch) => {
                setAnimetafillConfig((prev) => ({
                  ...prev,
                  aesthetic: {
                    ...(prev?.aesthetic || {}),
                    ...patch
                  }
                }));
              };

              const updateLabels = (patch) => {
                setAnimetafillConfig((prev) => ({
                  ...prev,
                  labels: {
                    ...(prev?.labels || { canon: "Canon", filler: "Filler", mixed: "Mixed" }),
                    ...patch
                  }
                }));
              };

              const hAlign = aesthetic.horizontal_align || "left";
              const vAlign = aesthetic.vertical_align || "top";
              const unifiedPos = `${vAlign}-${hAlign}`;
              const isUpper = Boolean(aesthetic.uppercase);
              const activeFont = aesthetic.font || "Colus-Regular.ttf";

              return (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Left Controls */}
                  <div className="lg:col-span-7 space-y-4">
                    <div className="flex items-start gap-4">
                      <div>
                        <label className="text-[10px] font-semibold text-theme-muted uppercase block mb-1.5">Preset Anchor</label>
                        <PositionPicker
                          value={unifiedPos}
                          onChange={(pos) => {
                            const parts = (pos || "top-left").split("-");
                            const v = parts[0] || "top";
                            const h = parts[1] || (parts[0] === "center" ? "center" : "left");
                            updateAesthetic({ horizontal_align: h, vertical_align: v });
                          }}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3 flex-1">
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-theme-muted uppercase">Horizontal Align</label>
                          <select
                            value={hAlign}
                            onChange={(e) => updateAesthetic({ horizontal_align: e.target.value })}
                            className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-medium"
                          >
                            <option value="left">Left Corner</option>
                            <option value="center">Center</option>
                            <option value="right">Right Corner</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-theme-muted uppercase">Vertical Align</label>
                          <select
                            value={vAlign}
                            onChange={(e) => updateAesthetic({ vertical_align: e.target.value })}
                            className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-medium"
                          >
                            <option value="top">Top</option>
                            <option value="bottom">Bottom</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-theme-muted uppercase">Horizontal Offset (px)</label>
                          <input
                            type="number"
                            value={aesthetic.horizontal_offset ?? 0}
                            onChange={(e) => updateAesthetic({ horizontal_offset: parseInt(e.target.value) || 0 })}
                            className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-mono"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-theme-muted uppercase">Vertical Offset (px)</label>
                          <input
                            type="number"
                            value={aesthetic.vertical_offset ?? 15}
                            onChange={(e) => updateAesthetic({ vertical_offset: parseInt(e.target.value) || 0 })}
                            className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-mono"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Dimensions & Box Styling */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-theme/60">
                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-theme-muted uppercase">Badge Width (px)</label>
                        <input
                          type="number"
                          value={aesthetic.back_width ?? 300}
                          onChange={(e) => updateAesthetic({ back_width: parseInt(e.target.value) || 300 })}
                          className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-mono"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-theme-muted uppercase">Badge Height (px)</label>
                        <input
                          type="number"
                          value={aesthetic.back_height ?? 100}
                          onChange={(e) => updateAesthetic({ back_height: parseInt(e.target.value) || 100 })}
                          className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-mono"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-theme-muted uppercase">Font Size (px)</label>
                        <input
                          type="number"
                          value={aesthetic.font_size ?? 70}
                          onChange={(e) => updateAesthetic({ font_size: parseInt(e.target.value) || 70 })}
                          className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-mono"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-theme-muted uppercase">Background Color</label>
                        <input
                          type="text"
                          value={aesthetic.back_color || "#000000BF"}
                          onChange={(e) => updateAesthetic({ back_color: e.target.value })}
                          className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-mono"
                        />
                      </div>
                    </div>

                    {/* Typography: Font Family & Text Casing */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-theme/60">
                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-theme-muted uppercase flex items-center gap-1.5">
                          <Type className="w-3.5 h-3.5 text-purple-400" />
                          <span>Font Family</span>
                        </label>
                        <select
                          value={activeFont}
                          onChange={(e) => updateAesthetic({ font: e.target.value })}
                          className="w-full bg-theme-hover border border-theme rounded-xl px-2.5 py-1.5 text-xs text-theme-text font-medium truncate focus:ring-1 focus:ring-purple-400"
                        >
                          <option value="Colus-Regular.ttf">Colus-Regular.ttf (Default)</option>
                          {(availableFonts || [])
                            .filter((f) => f !== "Colus-Regular.ttf")
                            .map((f) => (
                              <option key={f} value={f}>
                                {f.replace(/\.(ttf|otf|woff2?)$/i, "")} ({f})
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-theme-muted uppercase flex items-center justify-between">
                          <span>Text Casing</span>
                          <span className="text-[9px] font-mono text-purple-400 font-bold">
                            {isUpper ? "UPPERCASE" : "Title Case"}
                          </span>
                        </label>
                        <div className="grid grid-cols-2 gap-1.5 bg-theme-hover/40 p-1 rounded-xl border border-theme">
                          <button
                            type="button"
                            onClick={() => {
                              updateAesthetic({ uppercase: true });
                              updateLabels({
                                canon: (labels.canon || "Canon").toUpperCase(),
                                filler: (labels.filler || "Filler").toUpperCase(),
                                mixed: (labels.mixed || "Mixed").toUpperCase()
                              });
                            }}
                            className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all ${
                              isUpper
                                ? "bg-purple-600 text-white shadow-xs"
                                : "text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            UPPERCASE
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateAesthetic({ uppercase: false });
                              updateLabels({
                                canon: (labels.canon || "CANON").charAt(0).toUpperCase() + (labels.canon || "CANON").slice(1).toLowerCase(),
                                filler: (labels.filler || "FILLER").charAt(0).toUpperCase() + (labels.filler || "FILLER").slice(1).toLowerCase(),
                                mixed: (labels.mixed || "MIXED").charAt(0).toUpperCase() + (labels.mixed || "MIXED").slice(1).toLowerCase()
                              });
                            }}
                            className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all ${
                              !isUpper
                                ? "bg-purple-600 text-white shadow-xs"
                                : "text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            Title Case
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Customizable Badge Text Labels */}
                    <div className="space-y-1.5 pt-2 border-t border-theme/60">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-semibold text-theme-muted uppercase">Badge Text Labels</label>
                        <span className="text-[9px] text-theme-muted">
                          {isUpper ? "Output rendered as: CANON / FILLER / MIXED" : "Output rendered as: Canon / Filler / Mixed"}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="text-[9px] font-semibold text-emerald-400 block mb-0.5">Canon</label>
                          <input
                            type="text"
                            value={labels.canon ?? (isUpper ? "CANON" : "Canon")}
                            onChange={(e) => updateLabels({ canon: isUpper ? e.target.value.toUpperCase() : e.target.value })}
                            className="w-full bg-theme-hover border border-theme rounded-xl px-2 py-1 text-xs text-theme-text font-mono"
                            placeholder={isUpper ? "CANON" : "Canon"}
                          />
                        </div>
                        <div>
                          <label className="text-[9px] font-semibold text-red-400 block mb-0.5">Filler</label>
                          <input
                            type="text"
                            value={labels.filler ?? (isUpper ? "FILLER" : "Filler")}
                            onChange={(e) => updateLabels({ filler: isUpper ? e.target.value.toUpperCase() : e.target.value })}
                            className="w-full bg-theme-hover border border-theme rounded-xl px-2 py-1 text-xs text-theme-text font-mono"
                            placeholder={isUpper ? "FILLER" : "Filler"}
                          />
                        </div>
                        <div>
                          <label className="text-[9px] font-semibold text-amber-400 block mb-0.5">Mixed</label>
                          <input
                            type="text"
                            value={labels.mixed ?? (isUpper ? "MIXED" : "Mixed")}
                            onChange={(e) => updateLabels({ mixed: isUpper ? e.target.value.toUpperCase() : e.target.value })}
                            className="w-full bg-theme-hover border border-theme rounded-xl px-2 py-1 text-xs text-theme-text font-mono"
                            placeholder={isUpper ? "MIXED" : "Mixed"}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Preview Box with Live Artwork Backdrop */}
                  <div className="lg:col-span-5 bg-black/60 border border-theme rounded-xl p-4 flex flex-col items-center justify-center space-y-2.5">
                    <style>{`
                      @font-face {
                        font-family: 'AnimeBarFont';
                        src: url('/api/fonts/download/${encodeURIComponent(activeFont)}');
                      }
                    `}</style>
                    <div className="flex items-center justify-between w-full">
                      <span className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5 text-purple-400" />
                        <span>Titlecard Stage Preview (16:9)</span>
                      </span>

                      {/* Tag Switcher (Canon, Filler, Mixed) */}
                      <div className="flex items-center gap-1 bg-black/50 p-0.5 rounded-lg border border-theme">
                        {[
                          { tag: "CANON", labelKey: "canon", color: "text-emerald-400 hover:text-emerald-300" },
                          { tag: "FILLER", labelKey: "filler", color: "text-red-400 hover:text-red-300" },
                          { tag: "MIXED", labelKey: "mixed", color: "text-amber-400 hover:text-amber-300" }
                        ].map((t) => {
                          const activeRaw = labels[t.labelKey] || t.tag;
                          const tagLabel = isUpper ? activeRaw.toUpperCase() : activeRaw;
                          return (
                            <button
                              key={t.tag}
                              type="button"
                              onClick={() => setAnimetafillPreviewTag(t.tag)}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold tracking-wider transition-all ${
                                animetafillPreviewTag === t.tag
                                  ? "bg-white/20 text-white shadow-xs"
                                  : `${t.color} opacity-75 hover:opacity-100`
                              }`}
                            >
                              {tagLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 16:9 Canvas Stage with Sample Artwork */}
                    {(() => {
                      const curCustomTitlecard = customImages?.titlecard || customImages?.episode_card || customImages?.backdrop;
                      const titlecardSampleSrc = curCustomTitlecard?.dataUrl
                        || `/api/dynamic-overlays/sample-image?template_type=titlecard${curCustomTitlecard?.previewImageId ? `&custom_image_id=${encodeURIComponent(curCustomTitlecard.previewImageId)}` : ""}&t=${previewTimestamp}`;

                      const ho = Number(aesthetic.horizontal_offset) || 0;
                      const vo = Number(aesthetic.vertical_offset) || 0;
                      const badgeW = Number(aesthetic.back_width) || 300;
                      const badgeH = Number(aesthetic.back_height) || 100;
                      const fontSize = Number(aesthetic.font_size) || 70;

                      const TAG_STYLES = {
                        CANON: { text: "#27C24C", border: "rgba(39, 194, 76, 0.6)" },
                        FILLER: { text: "#EF4444", border: "rgba(239, 68, 68, 0.6)" },
                        MIXED: { text: "#F59E0B", border: "rgba(245, 158, 11, 0.6)" }
                      };
                      const activeStyle = TAG_STYLES[animetafillPreviewTag] || TAG_STYLES.CANON;

                      const currentKey = animetafillPreviewTag.toLowerCase();
                      const rawBadgeLabel = currentKey === "filler"
                        ? (labels.filler || "Filler")
                        : (currentKey === "mixed" ? (labels.mixed || "Mixed") : (labels.canon || "Canon"));
                      const displayedBadgeText = isUpper ? rawBadgeLabel.toUpperCase() : rawBadgeLabel;

                      return (
                        <div className="w-full aspect-video bg-zinc-900 rounded-lg relative overflow-hidden border border-zinc-800 shadow-2xl flex items-center justify-center">
                          {/* Sample Titlecard Backdrop Artwork */}
                          <img
                            src={titlecardSampleSrc}
                            alt="Sample 16:9 episode titlecard"
                            className="absolute inset-0 w-full h-full object-cover select-none pointer-events-none opacity-90"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/30 pointer-events-none select-none" />

                          {/* Subtle Stage Watermark */}
                          <span className="absolute bottom-1.5 right-2 text-[9px] font-mono text-white/50 bg-black/60 px-1.5 py-0.5 rounded pointer-events-none">
                            1920 × 1080 Titlecard
                          </span>

                          {/* Active Custom Artwork Indicator */}
                          {curCustomTitlecard && (
                            <span className="absolute top-1.5 right-2 text-[9px] font-mono text-emerald-300 bg-black/75 px-1.5 py-0.5 rounded border border-emerald-500/30 flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Custom: {curCustomTitlecard.filename}
                            </span>
                          )}

                          {/* Styled Anime Canon / Filler Badge */}
                          <div
                            className="absolute flex items-center justify-center font-bold tracking-wider shadow-2xl transition-all select-none"
                            style={{
                              backgroundColor: aesthetic.back_color || "#000000BF",
                              color: activeStyle.text,
                              border: `1.5px solid ${activeStyle.border}`,
                              boxShadow: "0 4px 14px rgba(0, 0, 0, 0.7)",
                              fontFamily: "'AnimeBarFont', sans-serif, monospace",
                              textTransform: isUpper ? "uppercase" : "none",
                              top: vAlign === "top" ? `${(vo / 1080) * 100}%` : "auto",
                              bottom: vAlign === "bottom" ? `${(vo / 1080) * 100}%` : "auto",
                              left: hAlign === "left" ? `${(ho / 1920) * 100}%` : (hAlign === "center" ? "50%" : "auto"),
                              right: hAlign === "right" ? `${(ho / 1920) * 100}%` : "auto",
                              transform: hAlign === "center" ? "translateX(-50%)" : "none",
                              width: `${Math.min(65, Math.max(12, (badgeW / 1920) * 100))}%`,
                              height: `${Math.min(40, Math.max(8, (badgeH / 1080) * 100))}%`,
                              borderRadius: `${Math.min(20, Math.max(4, Math.round(((aesthetic.back_radius ?? 15) / 1080) * 100 * 2)))}px`,
                              fontSize: `${Math.max(10, Math.round((fontSize / 1080) * 150))}px`,
                              padding: "2px 6px"
                            }}
                          >
                            {displayedBadgeText}
                          </div>
                        </div>
                      );
                    })()}

                    <span className="text-[10px] text-theme-muted text-center">
                      Badge in {hAlign.toUpperCase()} {vAlign.toUpperCase()} with {aesthetic.horizontal_offset ?? 0}px H / {aesthetic.vertical_offset ?? 15}px V offset • Font: <span className="text-purple-300 font-mono">{activeFont}</span> ({isUpper ? "UPPERCASE" : "Title Case"}).
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* ANIME DATABASE & CLASSIFICATION BROWSER */}
          <div className="p-5 rounded-xl bg-theme-card border border-theme shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-theme">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20 shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-theme-text">Anime Classification Database</h3>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-theme-bg border border-theme text-theme-muted font-mono font-medium">
                      {animTotalShows} Shows Indexed
                    </span>
                  </div>
                  <p className="text-xs text-theme-muted mt-0.5">
                    Browse cached episode classifications, inspect canon/filler ratios, or manually adjust classifications.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddAnimeModalOpen(true)}
                  className="px-3.5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add / Override Show</span>
                </button>
                <button
                  type="button"
                  onClick={() => fetchAnimShows(animShowsPage)}
                  disabled={isLoadingAnimShows}
                  className="p-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-theme-muted hover:text-theme-text transition-all disabled:opacity-50 shadow-sm"
                  title="Refresh list"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoadingAnimShows ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-theme-muted" />
                <input
                  type="text"
                  value={animShowsQuery}
                  onChange={(e) => setAnimShowsQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") fetchAnimShows(1, animShowsQuery, animShowsCategory);
                  }}
                  placeholder="Search 400+ anime titles..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl bg-theme-hover border border-theme text-xs text-theme-text focus:outline-none focus:border-theme-primary"
                />
                {animShowsQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setAnimShowsQuery("");
                      fetchAnimShows(1, "", animShowsCategory);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                {[
                  { id: "all", label: "All Shows" },
                  { id: "has_filler", label: "Has Filler" },
                  { id: "canon_only", label: "100% Canon" },
                  { id: "mixed", label: "Has Mixed" }
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setAnimShowsCategory(f.id);
                      fetchAnimShows(1, animShowsQuery, f.id);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all border ${
                      animShowsCategory === f.id
                        ? "bg-purple-500/15 border-purple-500/40 text-purple-400"
                        : "bg-theme-hover/60 border-theme text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Shows List */}
            {isLoadingAnimShows ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3">
                <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
                <span className="text-xs text-theme-muted font-medium">Loading anime classification index...</span>
              </div>
            ) : animShows.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-theme-hover/30 border border-theme space-y-2">
                <AlertCircle className="w-6 h-6 text-theme-muted mx-auto" />
                <p className="text-xs text-theme-muted font-semibold">No anime shows match your filter criteria.</p>
                <button
                  type="button"
                  onClick={() => {
                    setAnimShowsQuery("");
                    setAnimShowsCategory("all");
                    fetchAnimShows(1, "", "all");
                  }}
                  className="px-3 py-1.5 rounded-lg bg-theme-primary text-white text-xs font-semibold hover:opacity-90 inline-block mt-2"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="border border-theme rounded-xl overflow-hidden divide-y divide-theme">
                {animShows.map((show) => {
                  const isExpanded = expandedAnimShow === show.title;
                  return (
                    <div key={show.title} className="bg-theme-hover/10 hover:bg-theme-hover/20 transition-colors">
                      <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div
                          className="flex items-center gap-3 cursor-pointer flex-1 min-w-0"
                          onClick={() => handleToggleExpandShow(show.title)}
                        >
                          <div className="p-1 rounded-lg hover:bg-theme-hover text-theme-muted">
                            {isExpanded ? <ChevronDown className="w-4 h-4 text-purple-400" /> : <ChevronRight className="w-4 h-4" />}
                          </div>
                          <div className="truncate">
                            <h4 className="text-xs font-bold text-theme-text truncate">{show.title}</h4>
                            <span className="text-[11px] text-theme-muted font-mono">{show.total_episodes} Total Episodes</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[11px] font-bold">
                            {show.canon_count} Canon
                          </span>
                          {show.filler_count > 0 && (
                            <span className="px-2 py-0.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 text-[11px] font-bold">
                              {show.filler_count} Filler
                            </span>
                          )}
                          {show.mixed_count > 0 && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[11px] font-bold">
                              {show.mixed_count} Mixed
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => handleToggleExpandShow(show.title)}
                            className="px-2.5 py-1 rounded-lg bg-theme-hover border border-theme text-[11px] text-theme-muted hover:text-theme-text font-semibold ml-1"
                          >
                            {isExpanded ? "Hide" : "Inspect"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteAnimeShow(show.title)}
                            title={`Delete '${show.title}'`}
                            className="p-1.5 rounded-lg hover:bg-red-500/20 text-theme-muted hover:red-400 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expandable Episode Drawer */}
                      {isExpanded && (
                        <div className="p-4 bg-black/40 border-t border-theme space-y-3">
                          <div className="flex items-center justify-between text-xs text-theme-muted pb-2 border-b border-theme/60">
                            <span className="font-semibold text-theme-text">Episode Breakdown for {show.title}:</span>
                            <span className="text-[11px]">Click pill to cycle category</span>
                          </div>

                          {isLoadingAnimEpisodes ? (
                            <div className="py-6 flex items-center justify-center gap-2 text-xs text-theme-muted">
                              <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                              <span>Loading episodes...</span>
                            </div>
                          ) : animEpisodes.length === 0 ? (
                            <div className="text-center py-4 text-xs text-theme-muted">No episodes found.</div>
                          ) : (
                            <div className="max-h-64 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                              {animEpisodes.map((ep) => {
                                const cat = (ep.category || "canon").toLowerCase();
                                const badgeColor =
                                  cat === "canon"
                                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                                    : (cat === "filler"
                                        ? "bg-red-500/20 text-red-300 border-red-500/40"
                                        : "bg-amber-500/20 text-amber-300 border-amber-500/40");

                                const nextCat = cat === "canon" ? "filler" : (cat === "filler" ? "mixed" : "canon");

                                return (
                                  <div
                                    key={ep.number}
                                    className="p-2 rounded-xl bg-theme-hover/40 border border-theme/60 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="truncate">
                                      <span className="font-bold font-mono text-theme-text mr-1.5">Ep {ep.number}</span>
                                      <span className="text-theme-muted text-[11px] truncate">{ep.title || ""}</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateEpisodeCategory(show.title, ep.number, nextCat)}
                                      title={`Click to set as ${nextCat.toUpperCase()}`}
                                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold uppercase transition-all hover:scale-105 shrink-0 ${badgeColor}`}
                                    >
                                      {cat}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination Controls */}
            {animTotalShows > 15 && (
              <div className="flex items-center justify-between pt-3 border-t border-theme text-xs">
                <span className="text-theme-muted font-medium">
                  Page {animShowsPage} of {Math.ceil(animTotalShows / 15)}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fetchAnimShows(animShowsPage - 1)}
                    disabled={animShowsPage <= 1 || isLoadingAnimShows}
                    className="px-3 py-1.5 rounded-lg bg-theme-hover border border-theme text-theme-text font-semibold disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    onClick={() => fetchAnimShows(animShowsPage + 1)}
                    disabled={animShowsPage >= Math.ceil(animTotalShows / 15) || isLoadingAnimShows}
                    className="px-3 py-1.5 rounded-lg bg-theme-hover border border-theme text-theme-text font-semibold disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* RECENT LOGS VIEWER */}
          <div className="p-6 rounded-2xl bg-theme-card border border-theme shadow-xl space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-theme-muted uppercase tracking-wider">
              <div className="flex items-center gap-2">
                <span className="flex items-center gap-1.5 text-theme-text font-bold">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                  Recent AniMetaFill Logs
                </span>
                <span className="font-mono text-[10px] text-theme-muted font-normal lowercase">
                  ({animetafillStatus?.recent_logs?.length || 0} lines)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDownloadAnimetafillLog}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-theme-hover border border-theme text-theme-text hover:border-theme-primary/40 text-[11px] font-semibold transition-all shadow-sm"
                  title="Download AniMetaFill log (.log)"
                >
                  <Download className="w-3 h-3 text-emerald-400" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsAnimetafillLogExpanded(!isAnimetafillLogExpanded)}
                  className="p-1 rounded-lg bg-theme-hover border border-theme hover:bg-theme-hover/80 text-theme-muted hover:text-theme-text transition-all shadow-sm"
                  title={isAnimetafillLogExpanded ? "Collapse log window" : "Make log window bigger"}
                >
                  {isAnimetafillLogExpanded ? (
                    <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={fetchAnimetafillData}
                  className="p-1 rounded-lg bg-theme-hover border border-theme hover:bg-theme-hover/80 text-theme-muted hover:text-theme-text transition-all shadow-sm"
                  title="Refresh logs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="relative">
              <div
                ref={animetafillLogsRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 35;
                  setIsAutoScrollAnimetafillLogs(isAtBottom);
                }}
                className={`bg-slate-950 border border-theme rounded-xl p-3.5 font-mono text-[11px] text-emerald-400/90 overflow-y-auto space-y-1 shadow-inner transition-all duration-300 ${
                  isAnimetafillLogExpanded ? "max-h-[650px] min-h-[380px]" : "max-h-56 min-h-[160px]"
                }`}
              >
                {animetafillStatus?.recent_logs && animetafillStatus.recent_logs.length > 0 ? (
                  animetafillStatus.recent_logs.map((logLine, idx) => (
                    <div key={idx} className="whitespace-pre-wrap leading-relaxed selection:bg-emerald-500/30">
                      {logLine}
                    </div>
                  ))
                ) : (
                  <div className="text-theme-muted italic">No logs recorded yet.</div>
                )}
              </div>

              {/* Smart Floating "Jump to Latest" Button when User Scrolls Up */}
              {!isAutoScrollAnimetafillLogs && animetafillStatus?.recent_logs && animetafillStatus.recent_logs.length > 0 && (
                <div className="absolute bottom-3 right-4 z-20 pointer-events-none">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAutoScrollAnimetafillLogs(true);
                      if (animetafillLogsRef.current) {
                        animetafillLogsRef.current.scrollTop = animetafillLogsRef.current.scrollHeight;
                      }
                    }}
                    className="pointer-events-auto px-3 py-1.5 rounded-full bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xl border border-white/20 transition-all"
                    title="Resume automatic scrolling"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                    <span>Jump to Latest</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: RAW YAML EDITOR */}
      {/* ========================================================================= */}
      {isRawYamlOpen && (
        <div className={`app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center ${isYamlFullscreen ? "p-0" : "p-3 sm:p-6"} animate-in fade-in duration-200`}>
          <div className={`app-dialog-panel bg-theme-card border border-theme flex flex-col shadow-2xl overflow-hidden transition-all duration-200 ${
            isYamlFullscreen
              ? "w-full h-full rounded-none"
              : "w-full max-w-5xl h-[85vh] min-h-[550px] rounded-2xl"
          }`}>
            <div className="p-4 sm:p-5 border-b border-theme flex items-center justify-between bg-theme-hover/10">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-theme-primary/10 text-theme-primary">
                  <Code className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-theme-text text-base sm:text-lg">Raw {selectedYamlFile} Editor</h3>
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-theme-hover border border-theme text-theme-muted">
                      {(rawYamlContent || "").split("\n").length} lines
                    </span>
                  </div>
                  <p className="text-xs text-theme-muted font-mono mt-0.5">Overlayfiles/dynamic_overlays/configs/{selectedYamlFile}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(rawYamlContent || "");
                    setCopiedYaml(true);
                    setTimeout(() => setCopiedYaml(false), 2000);
                  }}
                  className="p-2 rounded-xl hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-colors"
                  title="Copy YAML to clipboard"
                >
                  {copiedYaml ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setIsYamlFullscreen(!isYamlFullscreen)}
                  className="p-2 rounded-xl hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-colors"
                  title={isYamlFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                >
                  {isYamlFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsRawYamlOpen(false);
                    setIsYamlFullscreen(false);
                  }}
                  className="p-2 rounded-xl hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-colors"
                  title="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {yamlError && (
              <div className="p-3 mx-4 sm:mx-6 mt-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="font-mono">{yamlError}</span>
              </div>
            )}

            <div className="p-4 sm:p-6 flex-1 min-h-0 flex flex-col">
              <div className="relative flex-1 w-full min-h-0 flex flex-col rounded-xl overflow-hidden border border-theme bg-black/70 focus-within:border-theme-primary transition-colors">
                <textarea
                  value={rawYamlContent}
                  onChange={(e) => setRawYamlContent(e.target.value)}
                  className="w-full h-full flex-1 bg-transparent p-4 font-mono text-xs sm:text-sm text-theme-text focus:outline-none resize-none leading-relaxed overflow-y-auto selection:bg-theme-primary/30"
                  spellCheck="false"
                  placeholder={`Enter your ${selectedYamlFile} content here...`}
                />
              </div>
            </div>

            <div className="p-4 sm:p-5 border-t border-theme flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-theme-card">
              <span className="text-xs text-theme-muted flex items-center gap-1.5">
                <span>🛡️</span>
                <span>Automatic backup (<span className="font-mono text-theme-text">{selectedYamlFile}.bak</span>) created upon save.</span>
              </span>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsRawYamlOpen(false);
                    setIsYamlFullscreen(false);
                  }}
                  className="px-4 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-all shadow-sm"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveRawYaml}
                  disabled={isSavingYaml}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                >
                  {isSavingYaml ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Save & Validate YAML
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: ADD OVERLAY TO LIBRARY */}
      {/* ========================================================================= */}
      {addOverlayModal && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl space-y-5 p-6">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div className="flex items-center gap-2">
                <Plus className="w-5 h-5 text-emerald-400" />
                <h3 className="font-bold text-theme-text text-base">Add Overlay to {addOverlayModal.libraryName}</h3>
              </div>
              <button
                onClick={() => setAddOverlayModal(null)}
                className="p-1 rounded-lg hover:bg-theme-hover text-theme-muted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Type selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Overlay Source</label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewOverlayType("default");
                    setNewOverlayName("network");
                    setNewOverlayLevel(resolvePresetBuilderLevel("network", getLibraryMediaType(addOverlayModal?.libraryName)));
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-semibold border transition-colors ${
                    newOverlayType === "default" ? "bg-theme-primary text-white border-theme-primary" : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                  }`}
                >
                  {t("dynamicOverlays.customImage.sourcePresets", "Default Presets")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewOverlayType("custom_image");
                    const libMedia = scanData?.libraries?.[addOverlayModal.libraryName]?.media_type;
                    setNewOverlayLevel(libMedia === "show" ? "show" : "movie");
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-semibold border transition-colors ${
                    newOverlayType === "custom_image" ? "bg-theme-primary text-white border-theme-primary" : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                  }`}
                >
                  {t("dynamicOverlays.customImage.sourceCustomPng", "Custom PNG Image")}
                </button>
                <button
                  type="button"
                  onClick={() => { setNewOverlayType("file"); setNewOverlayName("config/overlays_movies.yml"); }}
                  className={`py-2 px-2 rounded-xl text-xs font-semibold border transition-colors ${
                    newOverlayType === "file" ? "bg-theme-primary text-white border-theme-primary" : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                  }`}
                >
                  {t("dynamicOverlays.customImage.sourceCustomYaml", "Custom YAML File")}
                </button>
              </div>
            </div>

            {/* Name / Preset / Custom PNG Selector */}
            {newOverlayType === "default" ? (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Choose Preset</label>
                <select
                  value={newOverlayName}
                  onChange={(e) => {
                    setNewOverlayName(e.target.value);
                    setNewOverlayLevel(resolvePresetBuilderLevel(e.target.value, getLibraryMediaType(addOverlayModal?.libraryName)));
                  }}
                  className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                >
                  {DEFAULT_OVERLAY_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>{p.label} ({p.id})</option>
                  ))}
                </select>
                <p className="text-[11px] text-theme-muted mt-1">
                  {DEFAULT_OVERLAY_PRESETS.find(p => p.id === newOverlayName)?.desc}
                </p>
              </div>
            ) : newOverlayType === "custom_image" ? (
              <div className="space-y-4">
                {/* Upload vs Existing sub-toggle */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                    {t("dynamicOverlays.customImage.modeLabel", "Image Source")}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCustomImageMode("upload")}
                      className={`py-1.5 px-2.5 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                        customImageMode === "upload" ? "bg-theme-primary/15 text-theme-primary border-theme-primary/50" : "bg-theme-hover border-theme text-theme-muted"
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {t("dynamicOverlays.customImage.modeUpload", "Upload PNG / Image")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomImageMode("existing")}
                      className={`py-1.5 px-2.5 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                        customImageMode === "existing" ? "bg-theme-primary/15 text-theme-primary border-theme-primary/50" : "bg-theme-hover border-theme text-theme-muted"
                      }`}
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      {t("dynamicOverlays.customImage.modeExisting", "From Overlay Builder / Assets")}
                    </button>
                  </div>
                </div>

                {customImageMode === "upload" ? (
                  <div className="space-y-2">
                    <input
                      ref={customImageInputRef}
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      onChange={(e) => {
                        const chosen = e.target.files?.[0] || null;
                        setCustomImageFile(chosen);
                        if (chosen && !customOverlayLabel.trim()) {
                          setCustomOverlayLabel(chosen.name.replace(/\.[^.]+$/, ""));
                        }
                      }}
                      className="hidden"
                    />
                    <div className="flex items-center gap-3 p-3 rounded-xl bg-theme-hover/50 border border-dashed border-theme">
                      {customImagePreviewUrl ? (
                        <img src={customImagePreviewUrl} alt="Preview" className="w-12 h-12 rounded-lg object-contain bg-black/40 border border-theme shrink-0" />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-theme-card border border-theme flex items-center justify-center text-theme-muted shrink-0">
                          <ImageIcon className="w-5 h-5" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-theme-text truncate">
                          {customImageFile ? customImageFile.name : t("dynamicOverlays.customImage.noFileSelected", "No image selected yet")}
                        </p>
                        <p className="text-[11px] text-theme-muted">
                          {t("dynamicOverlays.customImage.uploadHint", "Select a PNG, JPG, or WebP file (max 15 MB). Stored in dynamic_overlays/assets/.")}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => customImageInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-semibold text-theme-text shrink-0"
                      >
                        {t("dynamicOverlays.customImage.chooseFile", "Choose Image File")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {customImageSourcesLoading ? (
                      <div className="flex items-center gap-2 text-xs text-theme-muted py-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {t("dynamicOverlays.customImage.loadingSources", "Loading available images...")}
                      </div>
                    ) : (customImageSources.overlay_builder.length === 0 && customImageSources.dynamic_assets.length === 0) ? (
                      <p className="text-xs text-theme-muted rounded-xl bg-theme-hover/40 border border-theme p-3">
                        {t("dynamicOverlays.customImage.noExistingImages", "No custom images found yet. Upload one or create a PNG in Builders > Overlay Builder.")}
                      </p>
                    ) : (
                      <div className="flex items-center gap-3">
                        {customExistingSelection.startsWith("overlay_builder:") && (
                          <img
                            src={`/api/overlayfiles/preview/${encodeURIComponent(customExistingSelection.slice("overlay_builder:".length))}`}
                            alt="Selected overlay"
                            className="w-11 h-11 rounded-lg object-contain bg-black/40 border border-theme shrink-0"
                          />
                        )}
                        <select
                          value={customExistingSelection}
                          onChange={(e) => setCustomExistingSelection(e.target.value)}
                          className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                        >
                          <option value="">{t("dynamicOverlays.customImage.selectExistingPlaceholder", "-- Choose an existing image --")}</option>
                          {customImageSources.overlay_builder.length > 0 && (
                            <optgroup label={t("dynamicOverlays.customImage.groupOverlayBuilder", "Overlay Builder (Overlayfiles)")}>
                              {customImageSources.overlay_builder.map((name) => (
                                <option key={`ob:${name}`} value={`overlay_builder:${name}`}>{name}</option>
                              ))}
                            </optgroup>
                          )}
                          {customImageSources.dynamic_assets.length > 0 && (
                            <optgroup label={t("dynamicOverlays.customImage.groupDynamicAssets", "Dynamic Overlays Assets")}>
                              {customImageSources.dynamic_assets.map((name) => (
                                <option key={`da:${name}`} value={`dynamic_assets:${name}`}>{name}</option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {/* Optional Rule Name */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                    {t("dynamicOverlays.customImage.ruleNameLabel", "Overlay Name (optional)")}
                  </label>
                  <input
                    type="text"
                    value={customOverlayLabel}
                    onChange={(e) => setCustomOverlayLabel(e.target.value)}
                    placeholder={t("dynamicOverlays.customImage.ruleNamePlaceholder", "e.g. bootlegs")}
                    className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text"
                  />
                </div>

                {/* Placement Mode: Corner Badge vs Full Poster */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                    {t("dynamicOverlays.customImage.placementModeLabel", "Placement Mode")}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCustomPlacementMode("badge")}
                      className={`py-1.5 px-2.5 rounded-xl text-xs font-semibold border ${
                        customPlacementMode === "badge" ? "bg-theme-primary/15 text-theme-primary border-theme-primary/50" : "bg-theme-hover border-theme text-theme-muted"
                      }`}
                    >
                      {t("dynamicOverlays.customImage.modeBadge", "Corner Badge")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomPlacementMode("full_canvas")}
                      className={`py-1.5 px-2.5 rounded-xl text-xs font-semibold border ${
                        customPlacementMode === "full_canvas" ? "bg-theme-primary/15 text-theme-primary border-theme-primary/50" : "bg-theme-hover border-theme text-theme-muted"
                      }`}
                    >
                      {t("dynamicOverlays.customImage.modeFullCanvas", "Full Poster / Frame")}
                    </button>
                  </div>
                  {customPlacementMode === "full_canvas" && (
                    <p className="text-[11px] text-theme-muted">
                      {t("dynamicOverlays.customImage.fullCanvasHint", "Scales automatically to fill the whole poster or frame (ideal for Overlay Builder frames).")}
                    </p>
                  )}
                </div>

                {customPlacementMode === "badge" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5 col-span-2">
                      <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                        {t("dynamicOverlays.customImage.cornerLabel", "Corner / Position")}
                      </label>
                      <select
                        value={customCorner}
                        onChange={(e) => setCustomCorner(e.target.value)}
                        className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                      >
                        <option value="top-left">{t("dynamicOverlays.customImage.cornerTopLeft", "Top Left")}</option>
                        <option value="top-right">{t("dynamicOverlays.customImage.cornerTopRight", "Top Right")}</option>
                        <option value="bottom-left">{t("dynamicOverlays.customImage.cornerBottomLeft", "Bottom Left")}</option>
                        <option value="bottom-right">{t("dynamicOverlays.customImage.cornerBottomRight", "Bottom Right")}</option>
                        <option value="center">{t("dynamicOverlays.customImage.cornerCenter", "Center")}</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                        {t("dynamicOverlays.customImage.offsetXLabel", "Offset X (px)")}
                      </label>
                      <input
                        type="number"
                        value={customOffsetX}
                        onChange={(e) => setCustomOffsetX(e.target.value)}
                        className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                        {t("dynamicOverlays.customImage.offsetYLabel", "Offset Y (px)")}
                      </label>
                      <input
                        type="number"
                        value={customOffsetY}
                        onChange={(e) => setCustomOffsetY(e.target.value)}
                        className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                      />
                    </div>
                    <div className="space-y-1.5 col-span-2">
                      <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                        {t("dynamicOverlays.customImage.scaleWidthLabel", "Scale Width (px, optional)")}
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="4000"
                        value={customScaleWidth}
                        onChange={(e) => setCustomScaleWidth(e.target.value)}
                        placeholder={t("dynamicOverlays.customImage.scaleWidthPlaceholder", "Auto (natural size)")}
                        className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                      />
                    </div>
                  </div>
                )}

                {/* Artwork Type */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                    {t("dynamicOverlays.customImage.artworkTypeLabel", "Artwork Type")}
                  </label>
                  <select
                    value={customArtworkType}
                    onChange={(e) => setCustomArtworkType(e.target.value)}
                    className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                  >
                    <option value="poster">{t("dynamicOverlays.customImage.artworkTypePoster", "Posters / Titlecards Only")}</option>
                    <option value="backdrop">{t("dynamicOverlays.customImage.artworkTypeBackdrop", "Backgrounds Only")}</option>
                    <option value="both">{t("dynamicOverlays.customImage.artworkTypeBoth", "Both Posters & Backgrounds")}</option>
                  </select>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Select Detected Config File</label>
                  <select
                    value={scanData?.available_config_files?.some(cf => `config/${cf}` === newOverlayName || cf === newOverlayName) ? (newOverlayName.startsWith("config/") ? newOverlayName.slice(7) : newOverlayName) : ""}
                    onChange={(e) => {
                      if (e.target.value) setNewOverlayName(`config/${e.target.value}`);
                    }}
                    className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                  >
                    <option value="">-- Choose from detected configs --</option>
                    {(scanData?.available_config_files || []).map((cf) => (
                      <option key={cf} value={cf}>{cf}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Or Custom File Path</label>
                  <input
                    type="text"
                    value={newOverlayName}
                    onChange={(e) => setNewOverlayName(e.target.value)}
                    placeholder="e.g. config/overlays_movies.yml"
                    className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                  />
                </div>
              </div>
            )}

            {/* Builder Level */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Builder Level</label>
              <select
                value={newOverlayLevel}
                onChange={(e) => setNewOverlayLevel(e.target.value)}
                className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
              >
                <option value="season">Season Posters (e.g. for Network logos)</option>
                <option value="episode">Episode Titlecards (e.g. for Languages, Runtime, Anime)</option>
                <option value="movie">Movie Posters (e.g. for 4K banners, Ratings)</option>
                <option value="show">Show Posters (e.g. for Status banners)</option>
                <option value="all">All Item Levels</option>
                <option value="">Default / Inherit</option>
              </select>
            </div>

            <div className="pt-3 border-t border-theme flex justify-end gap-2">
              <button
                onClick={() => setAddOverlayModal(null)}
                className="px-4 py-2 rounded-xl bg-theme-hover border border-theme text-xs font-semibold text-theme-text"
              >
                Cancel
              </button>
              <button
                onClick={handleAddOverlay}
                disabled={isAddingOverlay}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold shadow-lg shadow-emerald-500/20 disabled:opacity-50"
              >
                {isAddingOverlay ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Add Rule to Library
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: EDIT TEMPLATE VARIABLES (DUAL VISUAL + JSON) */}
      {/* ========================================================================= */}
      {editVariablesModal && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden space-y-4 p-6">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="w-5 h-5 text-theme-primary" />
                <div>
                  <h3 className="font-bold text-theme-text text-base">Edit Template Variables</h3>
                  <p className="text-xs text-theme-muted font-mono">{editVariablesModal.overlay.name}</p>
                </div>
              </div>
              <button
                onClick={() => setEditVariablesModal(null)}
                className="p-1 rounded-lg hover:bg-theme-hover text-theme-muted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mode Toggle Tabs */}
            <div className="flex rounded-xl bg-theme-hover/60 p-1 border border-theme">
              <button
                type="button"
                onClick={() => {
                  try {
                    const variables = getEditedTemplateVariables();
                    handleOpenEditVariables(editVariablesModal.libraryName, editVariablesModal.overlayIndex, { ...editVariablesModal.overlay, variables });
                  } catch { showToast("Invalid JSON formatting for variables", "error"); }
                }}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  editVariablesTab === "visual"
                    ? "bg-theme-primary text-white shadow-sm"
                    : "text-theme-muted hover:text-theme-text"
                }`}
              >
                Visual Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  if (Object.values(templateVariableErrors).some(Boolean)) return;
                  try {
                    setEditVariablesJson(JSON.stringify(getEditedTemplateVariables(), null, 2));
                    setEditVariablesTab("json");
                  } catch { showToast("Invalid JSON formatting for variables", "error"); }
                }}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  editVariablesTab === "json"
                    ? "bg-theme-primary text-white shadow-sm"
                    : "text-theme-muted hover:text-theme-text"
                }`}
              >
                Raw JSON Editor
              </button>
            </div>

            {/* TAB CONTENT: VISUAL */}
            {editVariablesTab === "visual" ? (
              <div className="space-y-3.5 max-h-[55vh] overflow-y-auto pr-1">
                {/* Builder Level */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Builder Level<TemplateVariableHelp name="builder_level" /></label>
                  <select
                    value={visualLevel}
                    onChange={(e) => setVisualLevel(e.target.value)}
                    className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                  >
                    <option value="">Default / Inherit</option>
                    <option value="season">Season Posters (e.g. for Network logos)</option>
                    <option value="episode">Episode Titlecards (e.g. for Languages, Runtime, Anime)</option>
                    <option value="movie">Movie Posters (e.g. for 4K banners, Ratings)</option>
                    <option value="show">Show Posters (e.g. for Status banners)</option>
                    <option value="backdrop">Backgrounds Only (Legacy)</option>
                    <option value="all">All Item Levels</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="rule-artwork-type" className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Artwork Type<TemplateVariableHelp name="artwork_type" /></label>
                  <select
                    id="rule-artwork-type"
                    value={visualArtworkType}
                    onChange={(e) => setVisualArtworkType(e.target.value)}
                    className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                  >
                    <option value="both">Both</option>
                    <option value="poster">Posters / Titlecards Only</option>
                    <option value="backdrop">Backgrounds Only</option>
                  </select>
                </div>

                {/* Alignment */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Horizontal Position<TemplateVariableHelp name="horizontal_align" /></label>
                    <select
                      value={visualHAlign}
                      onChange={(e) => setVisualHAlign(e.target.value)}
                      className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Vertical Position<TemplateVariableHelp name="vertical_align" /></label>
                    <select
                      value={visualVAlign}
                      onChange={(e) => setVisualVAlign(e.target.value)}
                      className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                    >
                      <option value="top">Top</option>
                      <option value="center">Center</option>
                      <option value="bottom">Bottom</option>
                    </select>
                  </div>
                </div>

                {/* Offsets */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">H-Offset (px)<TemplateVariableHelp name="horizontal_offset" /></label>
                    <input
                      type="number"
                      value={visualHOffset}
                      onChange={(e) => setVisualHOffset(e.target.value)}
                      className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">V-Offset (px)<TemplateVariableHelp name="vertical_offset" /></label>
                    <input
                      type="number"
                      value={visualVOffset}
                      onChange={(e) => setVisualVOffset(e.target.value)}
                      className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                    />
                  </div>
                </div>

                {/* Back Color */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Background Color (Hex / Alpha)<TemplateVariableHelp name="back_color" /></label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={visualBackColor}
                      onChange={(e) => setVisualBackColor(e.target.value)}
                      placeholder="#00000000"
                      className="flex-1 bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                    />
                    <div
                      className="w-8 h-8 rounded-xl border border-theme shrink-0"
                      style={{ backgroundColor: visualBackColor.length === 9 ? visualBackColor.slice(0, 7) : visualBackColor }}
                      title="Color preview"
                    />
                  </div>
                </div>

                {/* Typography: Font Family, Size & Color */}
                <div className="p-3.5 rounded-xl bg-theme-hover/30 border border-theme space-y-3">
                  <div className="flex items-center justify-between border-b border-theme/40 pb-2">
                    <span className="text-xs font-bold text-theme-text flex items-center gap-1.5">
                      <Type className="w-3.5 h-3.5 text-theme-primary" />
                      <span>Typography &amp; Font Styling</span>
                    </span>
                    {visualFontSize && (
                      <span className="text-[10px] font-mono text-theme-primary font-bold">
                        {visualFontSize}px
                      </span>
                    )}
                  </div>

                  {/* Font Family Selector */}
                  <div className="space-y-1">
                    <label className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">Font Family<TemplateVariableHelp name="font" /></label>
                    <select
                      value={visualFont}
                      onChange={(e) => setVisualFont(e.target.value)}
                      className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium"
                    >
                      <option value="">Default Font</option>
                      {visualFont && !(availableFonts || []).includes(visualFont) && (
                        <option value={visualFont}>
                          {visualFont.replace(/\.(ttf|otf|woff2?)$/i, "")}
                        </option>
                      )}
                      {(availableFonts || []).map((f) => (
                        <option key={f} value={f}>
                          {f.replace(/\.(ttf|otf|woff2?)$/i, "")}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Font Size Presets & Custom Input */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">Font Size (px)<TemplateVariableHelp name="font_size" /></label>
                      {visualFontSize && (
                        <button
                          type="button"
                          onClick={() => setVisualFontSize("")}
                          className="text-[10px] text-theme-muted hover:text-theme-primary transition-colors"
                        >
                          Reset to default
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                      {[
                        { label: "36px", size: 36 },
                        { label: "40px", size: 40 },
                        { label: "44px", size: 44 },
                        { label: "52px", size: 52 },
                        { label: "60px", size: 60 }
                      ].map((p) => {
                        const isCur = Number(visualFontSize) === p.size;
                        return (
                          <button
                            key={p.size}
                            type="button"
                            onClick={() => setVisualFontSize(String(p.size))}
                            className={`py-1 rounded-lg text-[10px] font-semibold border transition-all text-center ${
                              isCur
                                ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                                : "bg-theme-hover border-theme text-theme-muted hover:text-theme-text"
                            }`}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="number"
                      min="10"
                      max="160"
                      value={visualFontSize}
                      onChange={(e) => setVisualFontSize(e.target.value)}
                      placeholder="Custom font size in px (e.g. 48)"
                      className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-1.5 text-xs text-theme-text font-mono"
                    />
                  </div>

                  {/* Font Color */}
                  {!editVariablesModal.overlay.name.toLowerCase().includes("status") && (
                    <div className="space-y-1">
                      <label className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">Font Color (Hex)<TemplateVariableHelp name="font_color" /></label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={visualFontColor}
                          onChange={(e) => setVisualFontColor(e.target.value)}
                          placeholder="#FFFFFF"
                          className="flex-1 bg-theme-hover border border-theme rounded-xl px-3 py-1.5 text-xs text-theme-text font-mono"
                        />
                        <div
                          className="w-7 h-7 rounded-lg border border-theme shrink-0"
                          style={{ backgroundColor: visualFontColor || "#FFFFFF" }}
                          title="Font Color Preview"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Per-State Series Status Controls */}
                {editVariablesModal.overlay.name.toLowerCase().includes("status") && (
                  <div className="space-y-2 p-3 rounded-xl bg-theme-hover/40 border border-theme">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                        Series Status States &amp; Colors<TemplateVariableHelp name="font_color" />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setVisualStatusStates({ ...DEFAULT_STATUS_STATES });
                          setVisualStatusColors({ ...DEFAULT_STATUS_COLORS });
                          setVisualStatusTexts({ ...DEFAULT_STATUS_TEXTS });
                        }}
                        className="text-[11px] text-theme-muted hover:text-theme-primary transition-colors"
                      >
                        Reset Defaults
                      </button>
                    </div>
                    <div className="space-y-2">
                      {STATUS_STATE_META.map((meta) => {
                        const isChecked = visualStatusStates[meta.key] !== false;
                        const stateColor = visualStatusColors[meta.key] || meta.defaultColor;
                        return (
                          <div key={meta.key} className="grid grid-cols-[auto_76px_1fr_auto] items-center gap-2">
                            <input
                              type="checkbox"
                              aria-label={`Enable ${meta.label} status in template`}
                              checked={isChecked}
                              onChange={(e) => setVisualStatusStates(prev => ({ ...prev, [meta.key]: e.target.checked }))}
                              className="rounded border-theme text-theme-primary focus:ring-theme-primary"
                            />
                            <span className={`text-xs font-semibold ${isChecked ? "text-theme-text" : "text-theme-muted line-through"}`}>
                              {meta.label}
                            </span>
                            <input
                              type="text"
                              aria-label={`${meta.label} custom text`}
                              value={visualStatusTexts[meta.key] || ""}
                              onChange={(e) => setVisualStatusTexts(prev => ({ ...prev, [meta.key]: e.target.value }))}
                              placeholder={meta.defaultText}
                              disabled={!isChecked}
                              className="w-full bg-theme-hover border border-theme rounded-lg px-2.5 py-1 text-xs text-theme-text disabled:opacity-50"
                            />
                            <div className="flex items-center gap-1.5">
                              <input
                                type="color"
                                aria-label={`${meta.label} color picker`}
                                value={toSafeColorPickerHex(stateColor, meta.defaultColor)}
                                onChange={(e) => setVisualStatusColors(prev => ({ ...prev, [meta.key]: e.target.value.toUpperCase() }))}
                                disabled={!isChecked}
                                className="h-6 w-7 cursor-pointer rounded border border-theme bg-transparent p-0.5 disabled:opacity-50"
                              />
                              <input
                                type="text"
                                aria-label={`${meta.label} color hex`}
                                value={stateColor}
                                onChange={(e) => setVisualStatusColors(prev => ({ ...prev, [meta.key]: e.target.value }))}
                                placeholder={meta.defaultColor}
                                disabled={!isChecked}
                                className="w-24 bg-theme-hover border border-theme rounded-lg px-2 py-1 text-xs text-theme-text font-mono disabled:opacity-50"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Optional Languages input */}
                {editVariablesModal.overlay.name.toLowerCase().includes("lang") && (
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2 text-xs text-theme-text">
                      <input type="checkbox" checked={visualUseSubtitles} onChange={event => setVisualUseSubtitles(event.target.checked)} />
                      Subtitle languages
                      <TemplateVariableHelp name="use_subtitles" />
                    </label>
                    <label className="block space-y-1 text-xs text-theme-text">
                      <span>Flag Style<TemplateVariableHelp name="style" /></span>
                      <select aria-label="Template flag style" value={visualFlagStyle} onChange={event => setVisualFlagStyle(event.target.value)} className="w-full bg-theme-hover border border-theme rounded-lg px-2 py-1.5 text-xs text-theme-text">
                        <option value="round">Round</option><option value="square">Square</option><option value="half">Half</option>
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Languages (comma-separated)<TemplateVariableHelp name="languages" /></label>
                    <input
                      type="text"
                      value={visualLanguages}
                      onChange={(e) => setVisualLanguages(e.target.value)}
                      placeholder="de, en, ja, zh, ko"
                      className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-mono"
                    />
                  </div>
                )}
                <div className="space-y-3 border-t border-theme pt-3">
                  <h4 className="text-xs font-semibold text-theme-text">Template Variables</h4>
                  {(() => {
                    let configured;
                    try { configured = JSON.parse(editVariablesJson); } catch { return null; }
                    const defaults = editVariablesModal.overlay.template_defaults || {};
                    return Object.keys({ ...defaults, ...configured }).filter(key => !(key in visualVariableBaseline.current)).sort().map(key => (
                      <TemplateVariableField key={key} name={key} value={Object.prototype.hasOwnProperty.call(configured, key) ? configured[key] : defaults[key] ?? null}
                        inherited={!Object.prototype.hasOwnProperty.call(configured, key)}
                        onValidityChange={(name, invalid) => setTemplateVariableErrors(previous => ({ ...previous, [name]: invalid }))}
                        onChange={value => setEditVariablesJson(previous => JSON.stringify({ ...JSON.parse(previous), [key]: value }, null, 2))}
                        onReset={() => setEditVariablesJson(previous => { const next = JSON.parse(previous); delete next[key]; return JSON.stringify(next, null, 2); })} />
                    ));
                  })()}
                </div>
              </div>
            ) : (
              /* TAB CONTENT: RAW JSON */
              <div className="space-y-2">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider flex justify-between">
                  <span>Variables JSON</span>
                  <span className="text-[11px] text-theme-muted font-normal">All overlay template keys supported</span>
                </label>
                <textarea
                  value={editVariablesJson}
                  onChange={(e) => setEditVariablesJson(e.target.value)}
                  rows={9}
                  className="w-full bg-black/60 border border-theme rounded-xl p-3 font-mono text-xs text-theme-text focus:outline-none focus:border-theme-primary"
                  spellCheck="false"
                />
              </div>
            )}

            <div className="pt-2 border-t border-theme flex justify-end gap-2">
              <button
                onClick={() => setEditVariablesModal(null)}
                className="px-4 py-2 rounded-xl bg-theme-hover border border-theme text-xs font-semibold text-theme-text"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveVariables}
                disabled={isSavingVariables || (editVariablesTab === "visual" && Object.values(templateVariableErrors).some(Boolean))}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-lg shadow-theme-primary/20 disabled:opacity-50"
              >
                {isSavingVariables ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Variables
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: ADD NEW LIBRARY */}
      {/* ========================================================================= */}
      {isAddLibraryOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-xl w-full max-w-md shadow-2xl overflow-hidden space-y-4 p-6">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                  <Plus className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-theme-text text-base">Add New Library</h3>
              </div>
              <button
                onClick={() => setIsAddLibraryOpen(false)}
                className="p-1 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Library Name</label>
              <input
                type="text"
                value={newLibraryName}
                onChange={(e) => setNewLibraryName(e.target.value)}
                placeholder="e.g. Anime Shows, 4K Movies, Kids Movies"
                className="w-full bg-theme-bg border border-theme rounded-lg px-3 py-2 text-xs text-theme-text font-medium"
                autoFocus
              />
              <p className="text-[11px] text-theme-muted">
                Must match your media server library name to apply overlays automatically.
              </p>
            </div>

            <div className="pt-2 border-t border-theme flex justify-end gap-2">
              <button
                onClick={() => setIsAddLibraryOpen(false)}
                className="px-4 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-all shadow-sm"
              >
                Cancel
              </button>
              <button
                onClick={handleAddLibrary}
                disabled={isAddingLibrary || !newLibraryName.trim()}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm disabled:opacity-50 transition-all"
              >
                {isAddingLibrary ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Create Library
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* REMOVE LIBRARY SECTION MODAL (MATCHING UI THEME & MULTI-REMOVE) */}
      {/* ========================================================================= */}
      {removeLibraryModal.isOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-2xl w-full max-w-md shadow-2xl overflow-hidden space-y-5 p-6 animate-in zoom-in-95 duration-200">
            <div className="flex items-start gap-3.5">
              <div className="p-3 rounded-full bg-red-500/10 border border-red-500/20 text-red-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="font-bold text-theme-text text-base">
                  {removeLibraryModal.librariesToRemove.length === 1
                    ? "Remove Library Section"
                    : `Remove ${removeLibraryModal.librariesToRemove.length} Library Sections`}
                </h3>
                <p className="text-xs text-theme-muted leading-relaxed">
                  {removeLibraryModal.librariesToRemove.length === 1
                    ? `Are you sure you want to remove the library section '${removeLibraryModal.librariesToRemove[0]}' from config.yml?`
                    : `Are you sure you want to remove the following ${removeLibraryModal.librariesToRemove.length} library sections from config.yml?`}
                </p>
              </div>
            </div>

            {removeLibraryModal.librariesToRemove.length > 0 && (
              <div className="p-3 rounded-xl bg-theme-hover/30 border border-theme/60 space-y-1.5 max-h-40 overflow-y-auto">
                <span className="text-[10px] font-bold text-theme-muted uppercase tracking-wider block">
                  Sections to be deleted:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {removeLibraryModal.librariesToRemove.map((name) => (
                    <span
                      key={name}
                      className="px-2.5 py-1 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold font-mono"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="text-[11px] text-theme-muted bg-theme-hover/20 p-3 rounded-xl border border-theme/40">
              <strong className="text-theme-text font-semibold">Note:</strong> A backup of config.yml (config.yml.bak) will be created automatically. Clean original assets on disk remain untouched.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-theme/60">
              <button
                type="button"
                onClick={() => setRemoveLibraryModal({ isOpen: false, librariesToRemove: [] })}
                disabled={isRemovingLibraries}
                className="px-4 py-2 rounded-xl bg-theme-card hover:bg-theme-hover border border-theme text-theme-text text-xs font-semibold transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRemoveLibraries}
                disabled={isRemovingLibraries}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-all shadow-lg shadow-red-500/20 disabled:opacity-50"
              >
                {isRemovingLibraries ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>
                  {isRemovingLibraries
                    ? "Removing..."
                    : removeLibraryModal.librariesToRemove.length === 1
                    ? "Remove Library"
                    : `Remove (${removeLibraryModal.librariesToRemove.length}) Libraries`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: IMPORT EXISTING YAML ONCE */}
      {isImportModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-xl w-full max-w-2xl shadow-xl overflow-hidden space-y-4 p-5 sm:p-6">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-theme-text text-base">Import YAML to Visual Configurator</h3>
                  <p className="text-xs text-theme-muted">Import existing YAML configs once and translate them into visual UI controls</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
                  Paste or Browse Config YAML
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => importFileInputRef.current?.click()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme hover:border-theme-primary/50 text-xs font-medium text-theme-text transition-all shadow-sm"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-theme-primary" />
                    <span>Browse File...</span>
                  </button>
                  <input
                    ref={importFileInputRef}
                    type="file"
                    accept=".yml,.yaml,.txt"
                    className="hidden"
                    onChange={handleImportFileSelect}
                  />
                </div>
              </div>

              <textarea
                value={importYamlText}
                onChange={(e) => setImportYamlText(e.target.value)}
                onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const file = e.dataTransfer.files?.[0];
                  if (file) {
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      if (typeof ev.target?.result === "string") {
                        setImportYamlText(ev.target.result);
                        showSuccess(`Loaded ${file.name}`);
                      }
                    };
                    reader.readAsText(file);
                  }
                }}
                placeholder={`libraries:
  Movies:
    overlay_files:
      - default: languages
        template_variables:
          languages: [de, en]`}
                className="w-full h-64 bg-theme-bg border border-theme rounded-lg p-3 text-xs font-mono text-theme-text placeholder:text-theme-muted/50 focus:outline-none focus:ring-1 focus:ring-theme-primary resize-none leading-relaxed"
              />
              <p className="text-[11px] text-theme-muted">
                The visual editor turns imported libraries and rules into visual toggles and position controls, so common changes do not require editing YAML.
              </p>
            </div>

            <div className="pt-3 border-t border-theme flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-all shadow-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleImportYamlSubmit}
                disabled={isImportingYaml}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
              >
                {isImportingYaml ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                Translate into Visual Controls
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD MEDIA LIBRARY */}
      {isAddLibModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-xl w-full max-w-md shadow-2xl overflow-hidden space-y-4 p-6">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                  <Plus className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-theme-text text-base">Add Media Library</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddLibModalOpen(false)}
                className="p-1 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Library Name</label>
                <input
                  type="text"
                  value={newLibForm.name}
                  onChange={(e) => setNewLibForm({ ...newLibForm, name: e.target.value })}
                  placeholder="e.g. Movies, TV Shows, Anime"
                  className="w-full bg-theme-bg border border-theme rounded-lg px-3 py-2 text-xs text-theme-text font-medium"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Media Type</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNewLibForm({ ...newLibForm, media_type: "movie" })}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition-all ${
                      newLibForm.media_type === "movie"
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-card hover:bg-theme-hover border-theme text-theme-muted"
                    }`}
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>Movie Library</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewLibForm({ ...newLibForm, media_type: "show" })}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition-all ${
                      newLibForm.media_type === "show"
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-card hover:bg-theme-hover border-theme text-theme-muted"
                    }`}
                  >
                    <Tv className="w-3.5 h-3.5" />
                    <span>TV Show Library</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-theme flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAddLibModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-all shadow-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const cleanName = newLibForm.name.trim();
                  if (!cleanName) {
                    showError("Please enter a library name.");
                    return;
                  }
                  setIsVisualDirty(true);
                  setVisualConfig((prev) => {
                    const next = { ...prev.libraries };
                    next[cleanName] = {
                      name: cleanName,
                      media_type: newLibForm.media_type,
                      enabled: true,
                      badges: {
                        resolution: { enabled: false, mode: "corner_badge", banner_4k: false, banner_1080p: false, banner_720p: false, tiers: ["4k", "1080p", "720p", "576p", "480p"], position: "top-left", offset_x: 15, offset_y: 15 },
                        audio_languages: { enabled: true, languages: ["de", "en"], position: "bottom-left", offset_x: 48, offset_y: 37, limit: 5 },
                        runtime: { enabled: true, position: "bottom-right", offset_x: 18, offset_y: 20, back_width: 205, back_height: 80 },
                        status: { enabled: newLibForm.media_type === "show", position: "bottom-center", offset_x: 0, offset_y: 23, font_size: 80, colors: { ...DEFAULT_STATUS_COLORS }, states: { ...DEFAULT_STATUS_STATES }, texts: { ...DEFAULT_STATUS_TEXTS } },
                        network: { enabled: false, level: "season", position: "bottom-center", offset_x: 30, offset_y: 50 },
                        rating: { enabled: false, source: "commonsense", position: "bottom-left", offset_x: 255, offset_y: 37, back_width: 230 },
                        anime: { enabled: false, level: "episode" }
                      }
                    };
                    return { ...prev, libraries: next };
                  });
                  setSelectedVisualLib(cleanName);
                  setIsAddLibModalOpen(false);
                  showSuccess(`Added '${cleanName}' to visual configuration!`);
                }}
                className="px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all"
              >
                Create Library
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 5: DYNAMIC OVERLAYS SYNC WIZARD */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && isApplyModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme w-full max-w-xl rounded-xl p-6 shadow-2xl flex flex-col space-y-5 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-theme/60">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                  <Play className="w-5 h-5 text-theme-primary fill-current" />
                </div>
                <div>
                  <h3 className="font-bold text-theme-text text-base">Apply Overlays to Media Server</h3>
                  <p className="text-xs text-theme-muted mt-0.5">Send overlaid artwork directly to Plex, Jellyfin, or Emby</p>
                </div>
              </div>
              <button
                onClick={() => setIsApplyModalOpen(false)}
                className="p-1 rounded-lg text-theme-muted hover:text-theme-text hover:bg-theme-hover transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Explanation banner */}
            <div className="p-3.5 rounded-lg bg-theme-bg border border-theme text-xs text-theme-text space-y-1">
              <div className="font-semibold flex items-center gap-1.5 text-theme-primary">
                <ShieldCheck className="w-3.5 h-3.5 text-theme-primary" />
                Safe & Reversible
              </div>
              <p className="text-theme-muted leading-relaxed">
                Your original artwork files stay clean and untouched in your folders. Overlays are placed on top only when uploading to your media server.
              </p>
            </div>

            {/* Warnings when unconfigured */}
            {configuredLibraries.length === 0 && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>
                  No libraries are configured in Dynamic Overlays yet. Please configure a library before syncing.
                </span>
              </div>
            )}
            {enabledServers.length === 0 && (
              <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>
                  No media server is configured or enabled. Please enable Plex, Jellyfin, or Emby in Settings.
                </span>
              </div>
            )}

            {/* Execution Scope Selection */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-theme-primary" />
                What to Sync:
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setSyncScope("incremental")}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    syncScope === "incremental"
                      ? "bg-theme-primary/15 border-theme-primary ring-1 ring-theme-primary text-theme-text"
                      : "bg-theme-hover/40 border-theme hover:bg-theme-hover/70 text-theme-muted"
                  }`}
                >
                  <div className="font-semibold text-xs text-theme-text flex items-center justify-between">
                    <span>Changes Only</span>
                    {syncScope === "incremental" && <Check className="w-3.5 h-3.5 text-theme-primary" />}
                  </div>
                  <div className="text-[11px] text-theme-muted mt-1 leading-relaxed">
                    Only updates new items or items with changed ratings (fastest).
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSyncScope("all")}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    syncScope === "all"
                      ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500 text-theme-text"
                      : "bg-theme-hover/40 border-theme hover:bg-theme-hover/70 text-theme-muted"
                  }`}
                >
                  <div className="font-semibold text-xs text-theme-text flex items-center justify-between">
                    <span>All Artwork</span>
                    {syncScope === "all" && <Check className="w-3.5 h-3.5 text-amber-500" />}
                  </div>
                  <div className="text-[11px] text-theme-muted mt-1 leading-relaxed">
                    Re-applies and re-uploads overlays to every item in the library.
                  </div>
                </button>
              </div>
            </div>

            {/* Target Server and Library Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-theme-muted uppercase tracking-wider">
                  <MediaServerLogo server={syncServer === "all" ? "" : syncServer} className="w-3.5 h-3.5" />
                  Target Server
                </label>
                <select
                  value={syncServer}
                  onChange={(e) => setSyncServer(e.target.value)}
                  disabled={enabledServers.length === 0}
                  className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium disabled:opacity-50"
                >
                  {enabledServers.length === 0 && (
                    <option value="">No Media Server Configured / Enabled</option>
                  )}
                  {enabledServers.length > 1 && (
                    <option value="all">
                      All Configured Servers ({enabledServers.map((s) => s.name).join(", ")})
                    </option>
                  )}
                  {enabledServers.map((srv) => (
                    <option key={srv.id} value={srv.id}>
                      {srv.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider">
                  Target Library
                </label>
                <select
                  value={syncLibrary}
                  onChange={(e) => setSyncLibrary(e.target.value)}
                  disabled={configuredLibraries.length === 0}
                  className="w-full bg-theme-hover border border-theme rounded-xl px-3 py-2 text-xs text-theme-text font-medium disabled:opacity-50"
                >
                  {configuredLibraries.length === 0 && (
                    <option value="">No Libraries Configured Yet</option>
                  )}
                  {configuredLibraries.length > 1 && (
                    <option value="all">
                      All Configured Libraries ({configuredLibraries.length})
                    </option>
                  )}
                  {configuredLibraries.map((libName) => (
                    <option key={libName} value={libName}>{libName}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Running Indicator */}
            {isOverlaySyncRunning && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  <span>Dynamic Overlay Sync is currently executing in background...</span>
                </div>
                <button
                  type="button"
                  onClick={handleStopOverlaySync}
                  className="px-3 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-400 font-bold transition-all flex items-center gap-1.5"
                >
                  <StopCircle className="w-3.5 h-3.5" />
                  Stop
                </button>
              </div>
            )}

            <div className="pt-3 border-t border-theme flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-theme-muted font-mono">
                Logs: UILogs/DynamicOverlaysSync.log
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsApplyModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-all shadow-sm"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleTriggerOverlaySync(syncScope, syncServer, syncLibrary)}
                  disabled={isOverlaySyncRunning || configuredLibraries.length === 0 || enabledServers.length === 0}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm disabled:opacity-50 transition-all"
                >
                  {isOverlaySyncRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                  {isOverlaySyncRunning ? "Sync in Progress" : "Start Dynamic Overlay Sync Now"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 6: ADD / OVERRIDE ANIME CLASSIFICATION */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && isAddAnimeModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-xl w-full max-w-md shadow-2xl overflow-hidden space-y-4 p-6">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary border border-theme-primary/20">
                  <Plus className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-theme-text text-base">Add / Override Anime Classification</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddAnimeModalOpen(false)}
                className="p-1 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpsertAnimeItem} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Anime Show Title</label>
                <input
                  type="text"
                  value={addAnimeForm.title}
                  onChange={(e) => setAddAnimeForm({ ...addAnimeForm, title: e.target.value })}
                  placeholder="e.g. Naruto, Bleach, Attack on Titan"
                  className="w-full bg-theme-bg border border-theme rounded-lg px-3 py-2 text-xs text-theme-text font-medium"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Episode Range</label>
                <input
                  type="text"
                  value={addAnimeForm.episodeRange}
                  onChange={(e) => setAddAnimeForm({ ...addAnimeForm, episodeRange: e.target.value })}
                  placeholder="e.g. 1-24, or 136-220, or 42"
                  className="w-full bg-theme-bg border border-theme rounded-lg px-3 py-2 text-xs text-theme-text font-mono"
                  required
                />
                <p className="text-[10px] text-theme-muted">
                  Use hyphen for range (e.g. <span className="font-mono">1-24</span>) or single number for one episode.
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Classification</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: "canon", label: "Canon", color: "bg-theme-primary/15 text-theme-primary border-theme-primary/30" },
                    { id: "filler", label: "Filler", color: "bg-red-500/20 text-red-400 border-red-500/40" },
                    { id: "mixed", label: "Mixed", color: "bg-amber-500/20 text-amber-400 border-amber-500/40" }
                  ].map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setAddAnimeForm({ ...addAnimeForm, category: c.id })}
                      className={`py-2 rounded-lg text-xs font-semibold border transition-all ${
                        addAnimeForm.category === c.id
                          ? `${c.color} ring-1 ring-current`
                          : "bg-theme-card border-theme text-theme-muted hover:text-theme-text"
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-theme-muted uppercase tracking-wider">Episode Title (Optional)</label>
                <input
                  type="text"
                  value={addAnimeForm.episodeTitle}
                  onChange={(e) => setAddAnimeForm({ ...addAnimeForm, episodeTitle: e.target.value })}
                  placeholder="e.g. The Departure"
                  className="w-full bg-theme-bg border border-theme rounded-lg px-3 py-2 text-xs text-theme-text font-medium"
                />
              </div>

              <div className="pt-3 border-t border-theme flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddAnimeModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-xs font-medium text-theme-text transition-all shadow-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAnimeItem || !addAnimeForm.title.trim() || !addAnimeForm.episodeRange.trim()}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                >
                  {isSubmittingAnimeItem ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Save Classification
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CLEAR / RESET OVERLAY CACHE CONFIRMATION */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && isClearCacheModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 shrink-0 mt-0.5">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-bold text-theme-text text-base">Clear Dynamic Overlay Cache?</h3>
                <p className="text-xs text-theme-muted leading-relaxed">
                  This will reset all <strong className="text-theme-text font-semibold">{cacheData?.stats?.total_cached || 0}</strong> recorded overlay pushes across all media servers.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-theme-hover/40 border border-theme text-xs text-theme-muted space-y-1.5">
              <div className="flex items-center gap-1.5 text-theme-text font-semibold">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Original Assets Are Safe</span>
              </div>
              <p className="leading-relaxed">
                Your clean original artwork files in your library folders remain completely untouched. On the next sync run, Posterizarr will re-composite and re-push fresh overlays to your media servers.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-theme/60">
              <button
                type="button"
                onClick={() => setIsClearCacheModalOpen(false)}
                disabled={isClearingOverlayCache}
                className="px-4 py-2 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold transition-all disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeClearOverlayCache}
                disabled={isClearingOverlayCache}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
              >
                {isClearingOverlayCache ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                {isClearingOverlayCache ? "Clearing Cache..." : "Yes, Clear Cache"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: OVERLAY CACHE BROWSER */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && isOverlayCacheModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-xl w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-5 border-b border-theme flex items-start sm:items-center justify-between gap-4 bg-theme-card">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/20 text-theme-primary">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-theme-text">Overlay Cache Browser</h2>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-theme-primary/10 text-theme-primary border border-theme-primary/30">
                      {overlayCacheTotal} Cached Items
                    </span>
                  </div>
                  <p className="text-xs text-theme-muted mt-0.5">
                    Browse all overlaid assets pushed to your media servers. Delete an item to force re-rendering on next sync.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsClearCacheModalOpen(true)}
                  disabled={isClearingOverlayCache || overlayCacheTotal === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-semibold transition-all disabled:opacity-40"
                  title="Clear all cached overlay records"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear All</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsOverlayCacheModalOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-all shrink-0"
                  title="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Filter Toolbar */}
            <div className="p-4 bg-theme-bg/60 border-b border-theme flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 text-xs">
              <div className="flex-1 flex items-center gap-2 relative">
                <Search className="w-4 h-4 text-theme-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={overlayCacheSearch}
                  onChange={(e) => setOverlayCacheSearch(e.target.value)}
                  placeholder="Search by title, item ID, library, or file path..."
                  className="w-full bg-theme-bg border border-theme rounded-lg pl-9 pr-8 py-2 text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary transition-all font-medium"
                />
                {overlayCacheSearch && (
                  <button
                    type="button"
                    onClick={() => setOverlayCacheSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Server Filter */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider mr-1">Server:</span>
                {["all", "plex", "emby", "jellyfin"].map((srv) => (
                  <button
                    key={srv}
                    type="button"
                    onClick={() => {
                      setOverlayCacheServer(srv);
                      setOverlayCachePage(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize border transition-all ${
                      overlayCacheServer === srv
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    {srv}
                  </button>
                ))}
              </div>

              {/* Asset Type Filter */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider mr-1">Type:</span>
                {[
                  { id: "all", label: "All" },
                  { id: "poster", label: "Posters" },
                  { id: "backdrop", label: "Backdrops" },
                  { id: "season", label: "Seasons" },
                  { id: "titlecard", label: "Titlecards" }
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setOverlayCacheAssetType(t.id);
                      setOverlayCachePage(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
                      overlayCacheAssetType === t.id
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => fetchOverlayCacheItems(overlayCachePage)}
                  disabled={overlayCacheLoading}
                  className="p-1.5 rounded-lg bg-theme-card border border-theme hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-all ml-1 disabled:opacity-50 shadow-sm"
                  title="Refresh list"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${overlayCacheLoading ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

            {ratingsCacheMediaType === "episode" && (
              <p className="px-4 py-2 text-[11px] text-theme-muted border-b border-theme">
                {t("dynamicOverlays.episodeRatingProviderNote")}
              </p>
            )}

            {/* Table Content */}
            <div className="flex-1 overflow-auto bg-theme-bg/20">
              {overlayCacheLoading ? (
                <div className="py-20 flex flex-col items-center justify-center gap-3 text-theme-muted">
                  <Loader2 className="w-8 h-8 animate-spin text-theme-primary" />
                  <span className="text-xs">Loading overlay cache records...</span>
                </div>
              ) : overlayCacheItems.length === 0 ? (
                <div className="py-20 flex flex-col items-center justify-center gap-2 text-center text-theme-muted px-4">
                  <Database className="w-10 h-10 text-theme-muted/50 mb-1" />
                  <span className="text-sm font-semibold text-theme-text">No cached overlay records found</span>
                  <p className="text-xs text-theme-muted max-w-sm">
                    {overlayCacheSearch || overlayCacheServer !== "all" || overlayCacheAssetType !== "all"
                      ? "Try adjusting your search query or filter pills."
                      : "Items will appear here automatically when dynamic overlays are rendered and pushed to your media server."}
                  </p>
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-theme-bg text-theme-muted uppercase tracking-wider text-[11px] border-b border-theme sticky top-0 z-10 font-semibold">
                    <tr>
                      <th className="py-3 px-4">Server</th>
                      <th className="py-3 px-4">Item & Library</th>
                      <th className="py-3 px-4">Asset Type</th>
                      <th className="py-3 px-4">Source Asset & Recipe</th>
                      <th className="py-3 px-4">Detected Stream Meta</th>
                      <th className="py-3 px-4">Last Pushed</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-theme/40 text-theme-text">
                    {overlayCacheItems.map((entry) => {
                      const serverLower = (entry.server_type || "").toLowerCase();
                      const serverPill =
                        serverLower === "plex"
                          ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                          : serverLower === "emby"
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                          : serverLower === "jellyfin"
                          ? "bg-purple-500/15 text-purple-400 border-purple-500/30"
                          : "bg-blue-500/15 text-blue-400 border-blue-500/30";

                      const assetLower = (entry.asset_type || "poster").toLowerCase();
                      const assetPill =
                        assetLower === "poster"
                          ? "bg-theme-primary/10 text-theme-primary border-theme-primary/20"
                          : assetLower === "backdrop" || assetLower === "background"
                          ? "bg-indigo-500/10 text-indigo-300 border-indigo-500/20"
                          : assetLower === "season"
                          ? "bg-teal-500/10 text-teal-300 border-teal-500/20"
                          : "bg-pink-500/10 text-pink-300 border-pink-500/20";

                      const isDeleting = deletingOverlayCacheId === entry.id;

                      return (
                        <tr key={entry.id} className="hover:bg-theme-hover/30 transition-colors">
                          <td className="py-3 px-4 align-middle">
                            <span className={`px-2 py-0.5 rounded-md font-bold uppercase text-[10px] border tracking-wider ${serverPill}`}>
                              {entry.server_type}
                            </span>
                          </td>
                          <td className="py-3 px-4 align-middle">
                            <div className="font-semibold text-theme-text text-xs max-w-xs truncate" title={entry.item_title || entry.item_id}>
                              {entry.item_title || `Item ${entry.item_id}`}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-theme-muted">
                              {entry.library_name && (
                                <span className="px-1.5 py-0.2 rounded bg-theme-bg border border-theme text-theme-text text-[10px]">
                                  {entry.library_name}
                                </span>
                              )}
                              <span className="font-mono text-theme-muted text-[10px]">ID: {entry.item_id}</span>
                              {entry.media_type && (
                                <span className="capitalize text-theme-muted text-[10px]">• {entry.media_type}</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 align-middle">
                            <span className={`px-2 py-0.5 rounded-md font-semibold text-[11px] border capitalize ${assetPill}`}>
                              {entry.asset_type}
                            </span>
                          </td>
                          <td className="py-3 px-4 align-middle text-theme-muted">
                            {entry.clean_asset_path ? (
                              <div
                                className="font-mono text-[11px] text-theme-text max-w-xs truncate hover:text-theme-primary transition-colors"
                                title={entry.clean_asset_path}
                              >
                                {entry.clean_asset_path.split(/[\\/]/).pop()}
                              </div>
                            ) : (
                              <span className="text-theme-muted italic text-[11px]">Server original</span>
                            )}
                            <div className="text-[10px] text-theme-muted font-mono mt-0.5">
                              Recipe: {entry.overlay_recipe_hash ? entry.overlay_recipe_hash.substring(0, 10) : "default"}
                            </div>
                          </td>
                          <td className="py-3 px-4 align-middle text-theme-text">
                            <div className="flex flex-wrap items-center gap-1.5 max-w-xs">
                              {entry.detected_languages ? (
                                <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-text font-mono text-[10px]" title="Detected Audio Languages">
                                  {entry.detected_languages.toUpperCase()}
                                </span>
                              ) : null}
                              {entry.edition ? (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[10px] font-semibold" title="Detected Edition / Cut">
                                  {entry.edition}
                                </span>
                              ) : null}
                              {entry.runtime_mins ? (
                                <span className="px-1.5 py-0.5 rounded bg-theme-bg border border-theme text-theme-muted font-mono text-[10px]" title="Runtime">
                                  {entry.runtime_mins}m
                                </span>
                              ) : null}
                              {entry.show_status ? (
                                <span className="px-1.5 py-0.5 rounded bg-theme-primary/10 border border-theme-primary/30 text-theme-primary capitalize text-[10px]" title="Show Status">
                                  {entry.show_status}
                                </span>
                              ) : null}
                              {!entry.detected_languages && !entry.edition && !entry.runtime_mins && !entry.show_status && (
                                <span className="text-theme-muted text-[10px] italic">Standard (clean)</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 align-middle text-theme-muted text-xs">
                            {entry.last_pushed_at ? (
                              <div>
                                <div className="text-theme-text">{new Date(entry.last_pushed_at).toLocaleDateString()}</div>
                                <div className="text-[10px] text-theme-muted">{new Date(entry.last_pushed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                              </div>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-3 px-4 align-middle text-center">
                            <span className="px-2 py-0.5 rounded-full bg-theme-primary/10 text-theme-primary border border-theme-primary/30 font-semibold text-[10px]">
                              {entry.status || "synced"}
                            </span>
                          </td>
                          <td className="py-3 px-4 align-middle text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteOverlayCacheEntry(entry)}
                              disabled={isDeleting}
                              className="p-1.5 rounded-lg hover:bg-red-500/10 text-theme-muted hover:text-red-400 transition-all border border-transparent hover:border-red-500/30 disabled:opacity-50"
                              title="Delete from cache (forces re-composite on next sync)"
                            >
                              {isDeleting ? <Loader2 className="w-4 h-4 animate-spin text-red-400" /> : <Trash2 className="w-4 h-4" />}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Pagination Footer */}
            <div className="p-3.5 bg-theme-card border-t border-theme flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-theme-muted">
              <div className="flex items-center gap-2">
                <span>
                  Showing{" "}
                  <strong className="text-theme-text">
                    {overlayCacheTotal === 0 ? 0 : (overlayCachePage - 1) * overlayCacheLimit + 1}
                  </strong>{" "}
                  to{" "}
                  <strong className="text-theme-text">
                    {Math.min(overlayCachePage * overlayCacheLimit, overlayCacheTotal)}
                  </strong>{" "}
                  of <strong className="text-theme-text">{overlayCacheTotal}</strong> items
                </span>

                <div className="flex items-center gap-1 ml-3 border-l border-theme pl-3">
                  <span className="text-theme-muted text-[11px]">Rows:</span>
                  {[25, 50, 100].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => {
                        setOverlayCacheLimit(num);
                        setOverlayCachePage(1);
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-all ${
                        overlayCacheLimit === num
                          ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                          : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text"
                      }`}
                    >
                      {num}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fetchOverlayCacheItems(overlayCachePage - 1)}
                  disabled={overlayCachePage <= 1 || overlayCacheLoading}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-theme-card border border-theme hover:bg-theme-hover text-theme-text disabled:opacity-40 disabled:pointer-events-none transition-all font-medium text-xs shadow-sm"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Previous
                </button>
                <span className="px-2 text-theme-muted font-medium">
                  Page <strong className="text-theme-text">{overlayCachePage}</strong> of{" "}
                  <strong className="text-theme-text">{overlayCacheTotalPages}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => fetchOverlayCacheItems(overlayCachePage + 1)}
                  disabled={overlayCachePage >= overlayCacheTotalPages || overlayCacheLoading}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-theme-card border border-theme hover:bg-theme-hover text-theme-text disabled:opacity-40 disabled:pointer-events-none transition-all font-medium text-xs shadow-sm"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: RATINGS CACHE & AUTO-REFRESH BROWSER */}
      {/* ========================================================================= */}
      <ConfirmDialog
        isOpen={Boolean(featureSettings?.enabled && isRatingsRefreshConfirmOpen)}
        onClose={() => setIsRatingsRefreshConfirmOpen(false)}
        onConfirm={() => handleRefreshRatings(null, true)}
        title="Refresh Ratings?"
        message="Refresh missing and expired movie, show, season, and episode ratings across all configured servers?"
        confirmText="Refresh Ratings"
        cancelText="Cancel"
        type="warning"
      />
      <ConfirmDialog
        isOpen={Boolean(featureSettings?.enabled && isForceAssetReapplyConfirmOpen)}
        onClose={() => setIsForceAssetReapplyConfirmOpen(false)}
        onConfirm={handleConfirmForceAssetReapply}
        title={t("dynamicOverlays.forceReapplyConfirm.title")}
        message={t("dynamicOverlays.forceReapplyConfirm.message", {
          assetType: t(`dynamicOverlays.forceReapplyConfirm.assetTypes.${syncAssetType}`),
          server: syncServer === "all"
            ? t("dynamicOverlays.forceReapplyConfirm.allServers")
            : (enabledServers.find((server) => server.id === syncServer)?.name || syncServer),
          library: syncLibrary === "all"
            ? t("dynamicOverlays.forceReapplyConfirm.allLibraries")
            : syncLibrary,
        })}
        confirmText={t("dynamicOverlays.forceReapplyConfirm.confirm")}
        cancelText={t("dynamicOverlays.forceReapplyConfirm.cancel")}
        type="warning"
      />
      {featureSettings?.enabled && isItemSyncPickerOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
          <div role="dialog" aria-modal="true" aria-label="Force Reapply by Asset Type"
            className="app-dialog-panel w-full max-w-3xl max-h-[92vh] overflow-y-auto bg-theme-card border border-theme rounded-lg shadow-2xl">
            <div className="flex items-center justify-between gap-3 p-4 border-b border-theme">
              <h2 className="text-base font-bold text-theme-text flex items-center gap-2"><Search className="w-5 h-5 shrink-0" />Force Reapply by Asset Type</h2>
              <button type="button" onClick={() => setIsItemSyncPickerOpen(false)} title="Close item picker" aria-label="Close item picker"
                className="p-2 shrink-0 rounded-lg text-theme-muted hover:bg-theme-hover"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 border-b border-theme space-y-3">
              {cleanAssetsCount === 0 && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-amber-200">
                    No clean base assets exist in <strong>/assets</strong> yet. Targeted Reapply only composites onto existing local base artwork — create at least one item via <strong>Run Modes</strong> first.
                  </span>
                  <button
                    type="button"
                    onClick={() => { setIsItemSyncPickerOpen(false); navigate("/run-modes"); }}
                    className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-black font-semibold shrink-0"
                  >
                    Open Run Modes
                  </button>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="text-xs text-theme-muted space-y-1"><span>Target</span>
                  <select value={syncTargetMode} onChange={(event) => {
                    setSyncTargetMode(event.target.value);
                    setSelectedSyncItem(null);
                    if (event.target.value === "all") setSyncAssetType("season");
                  }}
                    className="w-full min-w-0 bg-theme-bg border border-theme rounded-lg px-3 py-2 text-theme-text">
                    <option value="item">One movie or series</option>
                    <option value="all">All matching items</option>
                  </select>
                </label>
                <label className="text-xs text-theme-muted space-y-1"><span className="flex items-center gap-1.5"><MediaServerLogo server={syncServer || "all"} className="w-4 h-4" />Media Server</span>
                  <select value={syncServer || "all"} onChange={(event) => setSyncServer(event.target.value)}
                    className="w-full min-w-0 bg-theme-bg border border-theme rounded-lg px-3 py-2 text-theme-text">
                    <option value="all">All Configured Servers</option>
                    {enabledServers.map((server) => <option key={server.id} value={server.id}>{server.name}</option>)}
                  </select>
                </label>
                <label className="text-xs text-theme-muted space-y-1"><span>Library</span>
                  <select value={syncLibrary || "all"} onChange={(event) => setSyncLibrary(event.target.value)}
                    className="w-full min-w-0 bg-theme-bg border border-theme rounded-lg px-3 py-2 text-theme-text">
                    <option value="all">All Configured Libraries</option>
                    {configuredLibraries.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                </label>
              </div>
              <label className="block text-xs text-theme-muted space-y-1"><span>Asset Type</span>
                <select value={syncAssetType} onChange={(event) => setSyncAssetType(event.target.value)}
                  className="w-full min-w-0 bg-theme-bg border border-theme rounded-lg px-3 py-2 text-theme-text">
                  <option value="all">All asset types</option>
                  <option value="poster">Movie / show posters</option>
                  <option value="background">Backgrounds</option>
                  <option value="season">Season posters</option>
                  <option value="titlecard">Episode titlecards</option>
                </select>
              </label>
              {syncTargetMode === "item" ? <label className="block text-xs text-theme-muted space-y-1"><span>Movie or Show Title</span>
                <input autoFocus type="search" value={syncItemQuery} maxLength={150} onChange={(event) => setSyncItemQuery(event.target.value)}
                  placeholder="Search titles..." className="w-full min-w-0 px-3 py-2 rounded-lg border border-theme bg-theme-bg text-theme-text" />
              </label> : null}
            </div>
            <div className="p-4 space-y-2">
              {syncTargetMode === "item" && syncItemSearchErrors.map((error, index) => <p key={index} role="alert" className="text-xs text-red-400 break-words">{error}</p>)}
              {syncTargetMode === "all" ? (
                <p className="text-xs text-theme-muted py-6">Force Reapply will process the selected asset type in the selected library scope.</p>
              ) : syncItemSearchLoading ? (
                <div role="status" className="flex items-center gap-2 py-6 text-xs text-theme-muted"><Loader2 className="w-4 h-4 animate-spin" />Searching...</div>
              ) : syncItemResults.length ? (
                <fieldset className="min-w-0"><legend className="text-xs text-theme-muted mb-2">Results ({syncItemResults.length}{syncItemResults.length === 30 ? "+" : ""})</legend>
                  <div className="max-h-72 overflow-y-auto divide-y divide-theme">
                    {syncItemResults.map((item) => (
                      <label key={`${item.server_type}:${item.id}`} className="flex items-start gap-3 py-3 cursor-pointer hover:bg-theme-hover">
                        <input type="radio" name="overlay-sync-item" className="mt-1 shrink-0"
                          checked={selectedSyncItem?.id === item.id && selectedSyncItem?.server_type === item.server_type}
                          onChange={() => setSelectedSyncItem(item)}
                          aria-label={`${item.title}${item.year ? ` (${item.year})` : ""}, ${item.library_name}, ${item.server_type}, ID ${item.id}`} />
                        {item.media_type === "show" ? <Tv className="w-4 h-4 mt-0.5 text-theme-muted shrink-0" /> : <Film className="w-4 h-4 mt-0.5 text-theme-muted shrink-0" />}
                        <div className="min-w-0 text-xs break-words">
                          <div className="font-semibold text-theme-text">{item.title}{item.year ? ` (${item.year})` : ""}</div>
                          <div className="text-theme-muted mt-1">{item.library_name} / {item.server_type.toUpperCase()} / {item.media_type === "show" ? "Show" : "Movie"} / ID {item.id}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : <p className="text-xs text-theme-muted py-6">{syncItemQuery.trim().length >= 2 ? "No matching movies or shows." : "Movies & Shows"}</p>}
            </div>
            <div className="p-4 border-t border-theme flex flex-wrap justify-between items-center gap-3">
              {syncTargetMode === "item" ? <label className="flex items-center gap-2 text-xs text-theme-text">
                <input type="checkbox" checked={forceSelectedItemSync} onChange={(event) => setForceSelectedItemSync(event.target.checked)} />
                Force Reapply
              </label> : <span className="text-xs font-medium text-theme-text">Force Reapply</span>}
              <button type="button" onClick={handleSyncSelectedItem} disabled={(syncTargetMode === "item" && !selectedSyncItem) || syncItemSearchLoading || isOverlaySyncRunning}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-theme-primary text-white text-xs font-semibold disabled:opacity-50">
                {isOverlaySyncRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                {isOverlaySyncRunning ? "Starting..." : syncTargetMode === "all"
                  ? `Reapply ${syncAssetType === "all" ? "All Assets" : ({ poster: "Posters", background: "Backgrounds", season: "Season Posters", titlecard: "Titlecards" })[syncAssetType]}`
                  : forceSelectedItemSync ? "Reapply Selected Item" : "Scan Selected Item"}
              </button>
            </div>
          </div>
        </div>
      )}
      {featureSettings?.enabled && isRatingsCacheModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
          <div role="dialog" aria-modal="true" aria-label="Ratings Cache & Refresh" className="app-dialog-panel bg-theme-card border border-theme rounded-xl w-full max-w-6xl max-h-[92vh] shadow-2xl overflow-y-auto animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-5 border-b border-theme flex items-start sm:items-center justify-between gap-4 bg-theme-card">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/20 text-theme-primary">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-theme-text">Ratings Cache & Refresh</h2>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-theme-primary/10 text-theme-primary border border-theme-primary/30">
                      {ratingsCacheStatsSummary.total || ratingsCacheTotal} Total
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-theme-bg border border-theme text-theme-text">
                      {ratingsCacheStatsSummary.valid} Valid
                    </span>
                    {Boolean(ratingsCacheStatsSummary.expired) && (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-500/15 text-red-400 border border-red-500/30">
                        {ratingsCacheStatsSummary.expired} Expired
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setIsRatingsCacheModalOpen(false); setEpisodeImdbEntry(null); }}
                className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-all shrink-0"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <SiloSupportNotice enabled={enabledServers.some(server => server.id === "silo")} scope="ratings" />
            <ImdbDatasetPanel entry={episodeImdbEntry} onClose={() => setEpisodeImdbEntry(null)}
              onSaved={() => fetchRatingsCacheItems(ratingsCachePage)} disabled={ratingsRefreshJob?.running || isOverlaySyncRunning} />

            {/* Filter Toolbar */}
            <div className="p-4 border-b border-theme space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs text-theme-text">
                    <input type="checkbox" checked={featureSettings?.ratings_auto_refresh_enabled !== false}
                      disabled={isUpdatingFeatureSettings}
                      onChange={(event) => handleUpdateDynamicSettings({ ratings_auto_refresh_enabled: event.target.checked })} />
                    {t("dynamicOverlays.ratingsAutomaticRefresh")}
                  </label>
                  <label className="flex items-center gap-2 text-xs text-theme-text">
                    <span>{t("dynamicOverlays.ratingsRefreshEvery")}</span>
                    <input type="number" min="1" max="8760" step="1"
                      aria-label={t("dynamicOverlays.ratingsRefreshIntervalHours")}
                      value={featureSettings?.ratings_auto_refresh_interval_hours ?? 1}
                      disabled={isUpdatingFeatureSettings || featureSettings?.ratings_auto_refresh_enabled === false}
                      onChange={(event) => setFeatureSettings(previous => ({ ...previous, ratings_auto_refresh_interval_hours: event.target.value }))}
                      onBlur={() => {
                        const interval = Math.min(8760, Math.max(1, Number(featureSettings?.ratings_auto_refresh_interval_hours) || 1));
                        handleUpdateDynamicSettings({ ratings_auto_refresh_interval_hours: interval });
                      }}
                      className="w-20 rounded-lg border border-theme bg-theme-card px-2 py-1.5 text-xs text-theme-text disabled:opacity-50" />
                    <span>{t("dynamicOverlays.ratingsRefreshIntervalHours")}</span>
                  </label>
                  <p className="basis-full text-[11px] text-theme-muted">
                    {t("dynamicOverlays.ratingsRefreshScheduleHelp")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {ratingsRefreshJob?.running && (
                    <button type="button" onClick={handleCancelRatingsRefresh} disabled={ratingsRefreshSubmitting}
                      title="Cancel ratings refresh" aria-label="Cancel ratings refresh"
                      className="p-2 border border-theme rounded-lg text-theme-muted hover:text-red-400 disabled:opacity-50">
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button type="button" onClick={() => handleRefreshRatings()} disabled={ratingsRefreshSubmitting || ratingsRefreshJob?.running}
                    title="Refresh missing and expired movie, show, season, and episode ratings across all servers without changing artwork"
                    className="flex items-center gap-2 px-3 py-2 border border-theme rounded-lg text-xs text-theme-text hover:bg-theme-hover disabled:opacity-50">
                    <RefreshCw className={`w-4 h-4 shrink-0 ${ratingsRefreshJob?.running ? "animate-spin" : ""}`} />
                    <span>Refresh Missing &amp; Expired</span>
                  </button>
                </div>
              </div>
              {ratingsRefreshError && <p role="alert" className="text-xs text-red-400">{ratingsRefreshError}</p>}
              {ratingsRefreshJob?.status && ratingsRefreshJob.status !== "idle" && (
                <div role="status" className="text-xs text-theme-muted space-y-1 break-words">
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <strong className="text-theme-text capitalize">{ratingsRefreshJob.status}</strong>
                    <span>{ratingsRefreshJob.completed || 0}/{ratingsRefreshJob.total || 0}</span>
                    <span className="text-green-400">{ratingsRefreshJob.success || 0} Succeeded</span>
                    <span className="text-amber-400">{ratingsRefreshJob.partial || 0} Partial</span>
                    <span className="text-red-400">{ratingsRefreshJob.failed || 0} Failed</span>
                    {ratingsRefreshJob.deferred > 0 && <span className="text-theme-muted">{ratingsRefreshJob.deferred} Deferred</span>}
                    <span>{ratingsRefreshJob.trigger === "automatic" ? "Automatic" : "Manual"}</span>
                    <time>{new Date(ratingsRefreshJob.finished_at || ratingsRefreshJob.started_at).toLocaleString()}</time>
                  </div>
                  {ratingsRefreshJob.running && <progress aria-label="Ratings refresh progress" className="w-full h-2" max={Math.max(1, ratingsRefreshJob.total || 0)} value={ratingsRefreshJob.completed || 0} />}
                  {ratingsRefreshJob.current_title && <div>{ratingsRefreshJob.current_title}</div>}
                  {ratingsRefreshJob.message && <div>{ratingsRefreshJob.message}</div>}
                  {Boolean(ratingsRefreshJob.errors?.length) && (
                    <details><summary className="cursor-pointer text-red-400">Recent Refresh Issues ({ratingsRefreshJob.errors.length})</summary>
                      <ul className="mt-2 space-y-1 max-h-28 overflow-auto">
                        {ratingsRefreshJob.errors.map((error, index) => <li key={index}>
                          <strong>{error.title}</strong>: {error.message}
                          {Object.entries(error.providers || {}).map(([provider, outcome]) => <span key={provider}>; {provider}: {outcome.message || outcome.status}</span>)}
                        </li>)}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </div>
            <div className="p-4 bg-theme-bg/60 border-b border-theme flex flex-wrap items-center gap-3 text-xs">
              <div className="basis-full w-full min-w-0 flex items-center gap-2 relative">
                <Search className="w-4 h-4 text-theme-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={ratingsCacheSearch}
                  aria-label="Search ratings cache"
                  onChange={(e) => setRatingsCacheSearch(e.target.value)}
                  placeholder="Search by title, year, IMDb ID (tt...), or TMDb ID..."
                  className="w-full min-w-0 bg-theme-bg border border-theme rounded-lg pl-9 pr-10 py-3 text-sm text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary transition-all font-medium"
                />
                {ratingsCacheSearch && (
                  <button
                    type="button"
                    onClick={() => setRatingsCacheSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Status Filter */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider mr-1">Status:</span>
                {[
                  { id: "all", label: "All" },
                  { id: "valid", label: "Valid Only" },
                  { id: "expired", label: "Expired" }
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setRatingsCacheStatus(s.id);
                      setRatingsCachePage(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
                      ratingsCacheStatus === s.id
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {/* Server Filter */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider mr-1">Server:</span>
                {["all", "plex", "emby", "jellyfin"].map((srv) => (
                  <button
                    key={srv}
                    type="button"
                    onClick={() => {
                      setRatingsCacheServer(srv);
                      setRatingsCachePage(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize border transition-all ${
                      ratingsCacheServer === srv
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    {srv}
                  </button>
                ))}
              </div>

              {/* Media Type Filter */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider mr-1">Type:</span>
                {[
                  { id: "all", label: "All" },
                  { id: "movie", label: "Movies" },
                  { id: "show", label: "Shows" },
                  { id: "season", label: "Seasons" },
                  { id: "episode", label: "Episodes" }
                ].map((mt) => (
                  <button
                    key={mt.id}
                    type="button"
                    onClick={() => {
                      setRatingsCacheMediaType(mt.id);
                      setRatingsCachePage(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
                      ratingsCacheMediaType === mt.id
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                        : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                    }`}
                  >
                    {mt.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 text-[11px] font-semibold text-theme-muted uppercase tracking-wider">
                <span>Source:</span>
                <select
                  aria-label="Filter ratings by source"
                  value={ratingsCacheSource}
                  onChange={(event) => {
                    setRatingsCacheSource(event.target.value);
                    setRatingsCachePage(1);
                  }}
                  className="min-w-36 bg-theme-card border border-theme rounded-lg px-2.5 py-1.5 text-xs font-medium normal-case text-theme-text"
                >
                  <option value="all">All Sources</option>
                  <option value="plex">Plex</option>
                  <option value="tmdb">TMDb</option>
                  <option value="mdblist">MDBList</option>
                  <option value="omdb">OMDb</option>
                  <option value="simkl">SIMKL</option>
                  <option value="imdb_dataset">IMDb Dataset</option>
                  <option value="jellyfin">Jellyfin</option>
                  <option value="emby">Emby</option>
                  <option value="silo">Silo</option>
                </select>
              </label>

              <label className="flex items-center gap-2 text-[11px] font-semibold text-theme-muted uppercase tracking-wider">
                <span>Rating score:</span>
                <select
                  aria-label="Filter by cached rating score"
                  value={ratingsCacheScore}
                  onChange={(event) => {
                    setRatingsCacheScore(event.target.value);
                    setRatingsCachePage(1);
                  }}
                  className="min-w-36 bg-theme-card border border-theme rounded-lg px-2.5 py-1.5 text-xs font-medium normal-case text-theme-text"
                >
                  <option value="all">All Scores</option>
                  <option value="missing">No Scores</option>
                  <option value="imdb">IMDb</option>
                  <option value="tmdb">TMDb</option>
                  <option value="rt_critic">Rotten Tomatoes Critic</option>
                  <option value="rt_audience">Rotten Tomatoes Audience</option>
                  <option value="trakt">Trakt</option>
                  <option value="metacritic">Metacritic</option>
                  <option value="letterboxd">Letterboxd</option>
                  <option value="mdblist_episode">MDBList Episode</option>
                  <option value="simkl">SIMKL</option>
                  <option value="mal">MyAnimeList</option>
                </select>
              </label>

              {ratingsCacheAvailableShowStatuses.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider mr-1">Show Status:</span>
                  {[{ id: "all", label: "All" }, ...ratingsCacheAvailableShowStatuses].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setRatingsCacheShowStatus(st.id);
                        setRatingsCachePage(1);
                      }}
                      className={`px-2 py-1 rounded-lg text-xs font-semibold border transition-all ${
                        ratingsCacheShowStatus === st.id
                          ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                          : "bg-theme-card border-theme text-theme-muted hover:text-theme-text hover:bg-theme-hover"
                      }`}
                    >
                      {st.label}{st.count ? ` (${st.count})` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Table Content */}
            <div className="overflow-x-auto bg-theme-bg/20">
              {ratingsCacheLoading ? (
                <div className="py-20 flex flex-col items-center justify-center gap-3 text-theme-muted">
                  <Loader2 className="w-8 h-8 animate-spin text-theme-primary" />
                  <span className="text-xs">Loading ratings cache entries...</span>
                </div>
              ) : ratingsCacheItems.length === 0 ? (
                <div className="py-20 flex flex-col items-center justify-center gap-2 text-center text-theme-muted px-4">
                  <Sparkles className="w-10 h-10 text-theme-muted/50 mb-1" />
                  <span className="text-sm font-semibold text-theme-text">No cached ratings found</span>
                  <p className="text-xs text-theme-muted max-w-sm">
                    {ratingsCacheSearch || ratingsCacheServer !== "all" || ratingsCacheStatus !== "all" || ratingsCacheShowStatus !== "all" || ratingsCacheMediaType !== "all" || ratingsCacheSource !== "all" || ratingsCacheScore !== "all"
                      ? "Try adjusting your search query or filters."
                      : "Ratings will be cached here automatically from Plex, TMDb, or MDBList as overlays are synchronized."}
                  </p>
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-theme-bg text-theme-muted uppercase tracking-wider text-[11px] border-b border-theme sticky top-0 z-10 font-semibold">
                    <tr>
                      <th className="py-3 px-4">Title & Identifiers</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Cached Rating Scores</th>
                      <th className="py-3 px-4">Source</th>
                      <th className="py-3 px-4">Cache Expiration</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-theme/40 text-theme-text">
                    {ratingsCacheItems.map((entry) => {
                      const serverLower = (entry.server_type || "").toLowerCase();
                      const serverPill =
                        serverLower === "plex"
                          ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                          : serverLower === "emby"
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                          : serverLower === "jellyfin"
                          ? "bg-purple-500/15 text-purple-400 border-purple-500/30"
                          : "bg-blue-500/15 text-blue-400 border-blue-500/30";

                      const isActing = actionRatingCacheId === entry.id;
                      const displayTitle = entry.overlay_title || entry.title || `Item ${entry.item_id}`;

                      const hasAnyRating =
                        entry.imdb_rating !== null ||
                        entry.tmdb_rating !== null ||
                        entry.rt_critic_rating !== null ||
                        entry.rt_audience_rating !== null ||
                        entry.trakt_rating !== null ||
                        entry.metacritic_rating !== null ||
                        entry.letterboxd_rating != null || entry.simkl_rating != null || entry.mal_rating != null ||
                        entry.mdblist_rating != null;

                      return (
                        <tr key={entry.id} className="hover:bg-theme-hover/30 transition-colors">
                          <td className="py-3 px-4 align-middle">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-theme-text text-xs">
                                {displayTitle}
                              </span>
                              {entry.year && (
                                <span className="text-theme-muted text-xs font-normal">({entry.year})</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 mt-1 text-[11px] text-theme-muted flex-wrap">
                              <span className={`px-1.5 py-0.2 rounded font-bold uppercase text-[9px] border tracking-wider ${serverPill}`}>
                                {entry.server_type}
                              </span>
                              <span className="font-mono text-theme-muted text-[10px]">ID: {entry.item_id}</span>
                              {entry.library_name && (
                                <span className="px-1.5 py-0.2 rounded bg-theme-bg border border-theme text-theme-muted text-[10px]" title="Library">
                                  {entry.library_name}
                                </span>
                              )}
                              {entry.imdb_id && (
                                <a
                                  href={`https://www.imdb.com/title/${entry.imdb_id}/`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 text-[10px] font-mono hover:bg-amber-500/20 transition-colors"
                                >
                                  {entry.imdb_id}
                                  <ExternalLink className="w-2.5 h-2.5 ml-0.5" />
                                </a>
                              )}
                              {entry.simkl_url?.startsWith("https://simkl.com/") && (
                                <a href={entry.simkl_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-theme-primary text-[11px] hover:underline">
                                  <img src="https://us.simkl.in/img_favicon/v2/favicon-192x192.png" alt="" width="12" height="12" loading="lazy" referrerPolicy="no-referrer" />
                                  Source: SIMKL <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                              {entry.tmdb_id && (
                                <span className="px-1.5 py-0.2 rounded bg-theme-bg border border-theme text-theme-muted text-[10px] font-mono">
                                  TMDb: {entry.tmdb_id}
                                </span>
                              )}
                              {entry.content_rating && (
                                <span className="px-1.5 py-0.2 rounded bg-theme-bg border border-theme text-theme-text text-[10px] font-semibold tracking-wide">
                                  {entry.content_rating}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 align-middle">
                            <div className="flex flex-col gap-1 items-start">
                              <span className="px-2 py-0.5 rounded-md font-semibold text-[11px] border capitalize bg-theme-bg text-theme-text border-theme">
                                {entry.media_type || "movie"}
                              </span>
                              {entry.show_status && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${
                                    entry.show_status === "ended"
                                      ? "bg-theme-bg text-theme-muted border-theme"
                                      : entry.show_status === "returning"
                                      ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                                      : entry.show_status === "canceled"
                                      ? "bg-rose-500/15 text-rose-400 border-rose-500/30"
                                      : entry.show_status === "airing"
                                      ? "bg-theme-primary/10 text-theme-primary border-theme-primary/30"
                                      : "bg-blue-500/15 text-blue-400 border-blue-500/30"
                                  }`}
                                >
                                  {entry.show_status}
                                </span>
                              )}
                              {entry.network && (
                                <span className="text-[10px] text-theme-muted font-medium truncate max-w-[120px]" title={entry.network}>
                                  {entry.network}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 align-middle">
                            {hasAnyRating ? (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {entry.imdb_rating !== null && entry.imdb_rating !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/10 text-amber-300 border border-amber-400/30 text-[11px] font-bold">
                                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                                    {Number(entry.imdb_rating).toFixed(1)}
                                  </span>
                                )}
                                {entry.tmdb_rating !== null && entry.tmdb_rating !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-400/10 text-emerald-300 border border-emerald-400/30 text-[11px] font-bold">
                                    <span className="text-[10px]">TMDb</span>
                                    {Number(entry.tmdb_rating).toFixed(1)}
                                  </span>
                                )}
                                {entry.rt_critic_rating !== null && entry.rt_critic_rating !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-300 border border-rose-500/30 text-[11px] font-bold" title="Rotten Tomatoes Critic">
                                    <span>🍅</span>
                                    {entry.rt_critic_rating}%
                                  </span>
                                )}
                                {entry.rt_audience_rating !== null && entry.rt_audience_rating !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-400/10 text-orange-300 border border-orange-400/30 text-[11px] font-bold" title="Rotten Tomatoes Audience">
                                    <span>🍿</span>
                                    {entry.rt_audience_rating}%
                                  </span>
                                )}
                                {entry.trakt_rating !== null && entry.trakt_rating !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-500/10 text-red-300 border border-red-500/30 text-[11px] font-bold" title="Trakt">
                                    <span className="text-[10px]">Trakt</span>
                                    {Number(entry.trakt_rating).toFixed(1)}
                                  </span>
                                )}
                                {entry.metacritic_rating !== null && entry.metacritic_rating !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-yellow-400/10 text-yellow-300 border border-yellow-400/30 text-[11px] font-bold" title="Metacritic">
                                    <span className="text-[10px]">MC</span>
                                    {entry.metacritic_rating}
                                  </span>
                                )}
                                {entry.letterboxd_rating !== null && entry.letterboxd_rating !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-green-500/10 text-green-300 border border-green-500/30 text-[11px] font-bold" title="Letterboxd">
                                    <span className="text-[10px]">LB</span>
                                    {Number(entry.letterboxd_rating).toFixed(1)}
                                  </span>
                                )}
                                {[{ key: "simkl", label: "SIMKL" }, { key: "mal", label: "MAL" }].map(provider => entry[`${provider.key}_rating`] != null && (
                                  <span key={provider.key} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-theme-hover text-theme-text border border-theme text-[11px] font-bold">
                                    {provider.label} {Number(entry[`${provider.key}_rating`]).toFixed(1)}
                                  </span>
                                ))}
                                {entry.mdblist_rating != null && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-300 border border-sky-500/30 text-[11px] font-bold" title="MDBList episode rating">
                                    MDB {Number(entry.mdblist_rating).toFixed(1)}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-theme-muted italic text-[11px]">{entry.media_type === "season" ? "No season scores; show fallback" : "No scores recorded"}</span>
                            )}
                          </td>

                          <td className="py-3 px-4 align-middle">
                            <span className="px-2 py-0.5 rounded-md font-mono text-[10px] uppercase bg-theme-bg text-theme-muted border border-theme">
                              {entry.source || "plex"}
                            </span>
                          </td>

                          <td className="py-3 px-4 align-middle">
                            {entry.is_expired ? (
                              <div className="flex items-center gap-1 text-red-400 font-semibold text-[11px]">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>Expired (Refresh Due)</span>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1 text-theme-primary font-semibold text-[11px]">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Valid</span>
                              </div>
                            )}
                            <div className="text-[10px] text-theme-muted mt-0.5">
                              Expires: {entry.expires_at ? new Date(entry.expires_at).toLocaleDateString() : "—"}
                            </div>
                            {entry.last_refresh_status && (
                              <details className="mt-1 text-[11px] text-theme-muted">
                                <summary className={`cursor-pointer capitalize ${entry.last_refresh_status === "failed" ? "text-red-400" : entry.last_refresh_status === "partial" ? "text-amber-400" : "text-green-400"}`}>
                                  Last Refresh: {entry.last_refresh_status}
                                </summary>
                                <div>{entry.last_refresh_at ? new Date(entry.last_refresh_at).toLocaleString() : ""}</div>
                                <pre className="whitespace-pre-wrap break-words max-w-xs text-[10px]">{entry.last_refresh_details}</pre>
                              </details>
                            )}
                          </td>

                          <td className="py-3 px-4 align-middle text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button type="button" onClick={() => handleRefreshRatings(entry)}
                                disabled={isActing || ratingsRefreshSubmitting || ratingsRefreshJob?.running || (entry.server_type === "silo" && entry.media_type === "episode")}
                                title={entry.server_type === "silo" && entry.media_type === "episode" ? t("silo.support.ratings") : "Refresh ratings now"} aria-label={`Refresh ratings for ${entry.title || entry.item_id}`}
                                className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text disabled:opacity-50">
                                <RefreshCw className="w-4 h-4" />
                              </button>
                              {entry.media_type === "episode" && (
                                <button type="button" onClick={() => setEpisodeImdbEntry(entry)}
                                  disabled={isActing || ratingsRefreshJob?.running || isOverlaySyncRunning || entry.server_type === "silo"}
                                  title={entry.server_type === "silo" ? t("silo.support.ratings") : t("imdbDataset.mapping")} aria-label={`${t("imdbDataset.mapping")}: ${entry.title || entry.item_id}`}
                                  className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text disabled:opacity-50">
                                  <Sliders className="w-4 h-4" />
                                </button>
                              )}
                              {entry.media_type === "season" && (
                                <button type="button" onClick={() => handleOpenSeasonRatingMapping(entry)}
                                  disabled={isActing || ratingsRefreshJob?.running}
                                  title="Season rating mapping" aria-label={`Season rating mapping for ${entry.title || entry.item_id}`}
                                  className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text disabled:opacity-50">
                                  <Sliders className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleExpireRatingsCacheEntry(entry)}
                                disabled={isActing || ratingsRefreshJob?.running}
                                className="p-1.5 rounded-lg hover:bg-amber-500/10 text-theme-muted hover:text-amber-400 transition-all border border-transparent hover:border-amber-500/30 disabled:opacity-50"
                                title="Mark expired for the next ratings refresh"
                              >
                                {isActing ? <Loader2 className="w-4 h-4 animate-spin text-amber-400" /> : <RotateCcw className="w-4 h-4" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleResetRatingsCacheEntry(entry)}
                                disabled={isActing || ratingsRefreshJob?.running}
                                className="p-1.5 rounded-lg hover:bg-red-500/10 text-theme-muted hover:text-red-400 transition-all border border-transparent hover:border-red-500/30 disabled:opacity-50"
                                title="Reset this item's ratings and overlay cache"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Pagination Footer */}
            <div className="p-3.5 bg-theme-card border-t border-theme flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-theme-muted">
              <div className="flex items-center gap-2">
                <span>
                  Showing{" "}
                  <strong className="text-theme-text">
                    {ratingsCacheTotal === 0 ? 0 : (ratingsCachePage - 1) * ratingsCacheLimit + 1}
                  </strong>{" "}
                  to{" "}
                  <strong className="text-theme-text">
                    {Math.min(ratingsCachePage * ratingsCacheLimit, ratingsCacheTotal)}
                  </strong>{" "}
                  of <strong className="text-theme-text">{ratingsCacheTotal}</strong> ratings
                </span>

                <div className="flex items-center gap-1 ml-3 border-l border-theme pl-3">
                  <span className="text-theme-muted text-[11px]">Rows:</span>
                  {[25, 50, 100].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => {
                        setRatingsCacheLimit(num);
                        setRatingsCachePage(1);
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-all ${
                        ratingsCacheLimit === num
                          ? "bg-theme-primary text-white border-theme-primary shadow-sm"
                          : "bg-theme-bg border-theme text-theme-muted hover:text-theme-text"
                      }`}
                    >
                      {num}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fetchRatingsCacheItems(ratingsCachePage - 1)}
                  disabled={ratingsCachePage <= 1 || ratingsCacheLoading}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-theme-card border border-theme hover:bg-theme-hover text-theme-text disabled:opacity-40 disabled:pointer-events-none transition-all font-medium text-xs shadow-sm"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Previous
                </button>
                <span className="px-2 text-theme-muted font-medium">
                  Page <strong className="text-theme-text">{ratingsCachePage}</strong> of{" "}
                  <strong className="text-theme-text">{ratingsCacheTotalPages}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => fetchRatingsCacheItems(ratingsCachePage + 1)}
                  disabled={ratingsCachePage >= ratingsCacheTotalPages || ratingsCacheLoading}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-theme-card border border-theme hover:bg-theme-hover text-theme-text disabled:opacity-40 disabled:pointer-events-none transition-all font-medium text-xs shadow-sm"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {seasonRatingMapping && (
        <div className="app-dialog-backdrop fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={event => { if (event.target === event.currentTarget && !seasonRatingMapping.saving) setSeasonRatingMapping(null); }}>
          <form onSubmit={handleSaveSeasonRatingMapping} role="dialog" aria-modal="true" aria-labelledby="season-rating-mapping-title"
            onKeyDown={event => { if (event.key === "Escape" && !seasonRatingMapping.saving) { event.stopPropagation(); setSeasonRatingMapping(null); } }}
            className="app-dialog-panel bg-theme-card border border-theme rounded-lg w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-theme flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="season-rating-mapping-title" className="text-base font-semibold text-theme-text">Season Rating Mapping</h3>
                <p className="text-xs text-theme-muted break-words mt-1">{seasonRatingMapping.entry.title || seasonRatingMapping.entry.item_id}</p>
              </div>
              <button type="button" onClick={() => setSeasonRatingMapping(null)} disabled={seasonRatingMapping.saving}
                title="Close season rating mapping" className="p-2 text-theme-muted hover:text-theme-text disabled:opacity-50"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto">
              {seasonRatingMapping.loading ? <Loader2 className="w-5 h-5 animate-spin text-theme-primary" /> : (
                <>
                  <div className="text-xs text-theme-muted">Status: <span className="text-theme-text capitalize">{seasonRatingMapping.mapping?.status || "unmapped"}</span></div>
                  <label className="block text-xs font-medium text-theme-text" htmlFor="season-rating-source">Anime Entry</label>
                  <select id="season-rating-source" autoFocus value={seasonRatingMapping.selection}
                    onChange={event => setSeasonRatingMapping(previous => ({ ...previous, selection: event.target.value, error: "" }))}
                    className="w-full min-w-0 bg-theme-hover border border-theme rounded-lg px-3 py-2 text-sm text-theme-text">
                    <option value="auto">Automatic (exact season match)</option>
                    {(seasonRatingMapping.mapping?.candidates || []).map(candidate => (
                      <option key={candidate.simkl_id} value={String(candidate.simkl_id)}>
                        {candidate.title} | SIMKL {candidate.simkl_id}{candidate.mal_id ? ` | MAL ${candidate.mal_id}` : ""}
                      </option>
                    ))}
                    {seasonRatingMapping.mapping?.simkl_id && !(seasonRatingMapping.mapping.candidates || []).some(candidate => String(candidate.simkl_id) === String(seasonRatingMapping.mapping.simkl_id)) && (
                      <option value={String(seasonRatingMapping.mapping.simkl_id)}>SIMKL {seasonRatingMapping.mapping.simkl_id}</option>
                    )}
                    <option value="custom">Enter SIMKL Anime ID</option>
                  </select>
                  {seasonRatingMapping.selection === "custom" && (
                    <label className="block text-xs font-medium text-theme-text">SIMKL Anime ID
                      <input type="number" min="1" step="1" required value={seasonRatingMapping.customId}
                        onChange={event => setSeasonRatingMapping(previous => ({ ...previous, customId: event.target.value }))}
                        className="mt-1 w-full bg-theme-hover border border-theme rounded-lg px-3 py-2 text-sm text-theme-text" />
                    </label>
                  )}
                  {seasonRatingMapping.mapping?.mal_id && <div className="text-xs text-theme-muted">MAL ID: {seasonRatingMapping.mapping.mal_id}</div>}
                  {seasonRatingMapping.selection !== "auto" && seasonRatingMapping.selection !== "custom" && (
                    <a href={`https://simkl.com/anime/${encodeURIComponent(seasonRatingMapping.selection)}`} target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-theme-primary hover:underline">SIMKL <ExternalLink className="w-3 h-3" /></a>
                  )}
                </>
              )}
              {seasonRatingMapping.error && <p role="alert" className="text-xs text-red-400 break-words">{seasonRatingMapping.error}</p>}
            </div>
            <div className="p-4 border-t border-theme flex justify-end gap-2">
              <button type="button" disabled={seasonRatingMapping.saving} onClick={() => setSeasonRatingMapping(null)} className="px-3 py-2 rounded-lg border border-theme text-sm text-theme-text">Cancel</button>
              <button type="submit" disabled={seasonRatingMapping.loading || seasonRatingMapping.saving}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-theme-primary text-white text-sm disabled:opacity-50">
                {seasonRatingMapping.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save Mapping
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: FAST MEDIA CHANGE AUTODETECTION RESULTS */}
      {/* ========================================================================= */}
      {featureSettings?.enabled && isChangeModalOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-xl w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-5 border-b border-theme flex items-start sm:items-center justify-between gap-4 bg-theme-card">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/20 text-theme-primary">
                  <RefreshCw className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-theme-text">
                      Detected Changes
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-theme-primary/10 text-theme-primary border border-theme-primary/30">
                      {changeDetectionReport?.changed_count ?? 0} Changed
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-theme-bg text-theme-muted border border-theme">
                      {changeDetectionReport?.unchanged_count ?? 0} Up to Date
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-theme-bg text-theme-muted border border-theme">
                      {changeDetectionReport?.total_scanned ?? 0} Scanned
                    </span>
                  </div>
                  <p className="text-xs text-theme-muted mt-0.5">
                    Media items with updated audio streams, cuts, runtimes, or newly added files.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsChangeModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-all shrink-0"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filter Toolbar */}
            <div className="p-4 bg-theme-bg/60 border-b border-theme flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 text-xs">
              <div className="flex-1 flex items-center gap-2 relative">
                <Search className="w-4 h-4 text-theme-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={changeSearchQuery}
                  onChange={(e) => setChangeSearchQuery(e.target.value)}
                  placeholder="Filter by title, library, server, or change details..."
                  className="w-full bg-theme-bg border border-theme rounded-lg pl-9 pr-8 py-2 text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary transition-all font-medium"
                />
                {changeSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setChangeSearchQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={changeFilterType}
                  onChange={(e) => setChangeFilterType(e.target.value)}
                  className="bg-theme-bg border border-theme rounded-lg px-3 py-2 text-xs text-theme-text font-medium focus:outline-none cursor-pointer"
                >
                  <option value="all">All Change Types</option>
                  <option value="languages">Audio Languages (Flag/Stream)</option>
                  <option value="edition">Cut / Edition Upgrades</option>
                  <option value="runtime">Runtime / Duration</option>
                  <option value="status">TV Show Status</option>
                  <option value="new">Newly Added Media</option>
                  <option value="asset_modified">Base Artwork Modified</option>
                </select>

                <button
                  type="button"
                  onClick={() => handleDetectChanges()}
                  disabled={isDetectingChanges}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-theme-card hover:bg-theme-hover text-theme-text border border-theme hover:border-theme-primary/50 text-xs font-medium transition-all shadow-sm disabled:opacity-50"
                  title="Re-run bulk scan"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isDetectingChanges ? "animate-spin text-theme-primary" : ""}`} />
                  Re-Scan
                </button>
              </div>
            </div>

            {/* Change List Table */}
            <div className="flex-1 overflow-y-auto">
              {(() => {
                const changes = (changeDetectionReport?.changes || []).filter((item) => {
                  const q = changeSearchQuery.trim().toLowerCase();
                  const matchesQuery = !q || (
                    (item.title && item.title.toLowerCase().includes(q)) ||
                    (item.library && item.library.toLowerCase().includes(q)) ||
                    (item.server_type && item.server_type.toLowerCase().includes(q)) ||
                    (item.details && item.details.toLowerCase().includes(q))
                  );
                  const matchesType = changeFilterType === "all" || (item.change_types || []).includes(changeFilterType);
                  return matchesQuery && matchesType;
                });

                if (changes.length === 0) {
                  return (
                    <div className="p-12 text-center text-slate-400 space-y-3">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
                        <CheckCircle2 className="w-6 h-6" />
                      </div>
                      <div className="font-bold text-white text-sm">
                        {changeDetectionReport?.changed_count === 0
                          ? "All media items are completely current!"
                          : "No items match your active search filters."}
                      </div>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        {changeDetectionReport?.changed_count === 0
                          ? `All ${changeDetectionReport?.total_scanned ?? 0} items match the active dynamic overlay cache. No audio language updates, cuts, or runtime shifts were detected.`
                          : "Try clearing your search query or changing the filter type."}
                      </p>
                    </div>
                  );
                }

                return (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-theme-bg sticky top-0 text-theme-muted uppercase tracking-wider text-[11px] border-b border-theme font-semibold">
                      <tr>
                        <th className="py-3 px-4">Server</th>
                        <th className="py-3 px-4">Media Item / Library</th>
                        <th className="py-3 px-4">Type</th>
                        <th className="py-3 px-4">Detected Updates</th>
                        <th className="py-3 px-4">Detailed Differences</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-theme/40 text-theme-text">
                      {changes.map((item, idx) => (
                        <tr key={idx} className="hover:bg-theme-hover/30 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold uppercase text-[11px] text-theme-primary">
                            {item.server_type}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-theme-text text-xs">{item.title}</div>
                            <div className="text-[11px] text-theme-muted mt-0.5">{item.library}</div>
                          </td>
                          <td className="py-3 px-4 capitalize text-theme-muted font-medium">
                            {item.media_type}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(item.change_types || []).map((ct, cIdx) => {
                                let badgeClass = "bg-theme-bg text-theme-muted border-theme";
                                let label = ct;
                                if (ct === "languages") {
                                  badgeClass = "bg-theme-primary/10 text-theme-primary border-theme-primary/30";
                                  label = "Audio Languages";
                                } else if (ct === "edition") {
                                  badgeClass = "bg-amber-500/20 text-amber-300 border-amber-500/40";
                                  label = "Cut / Edition";
                                } else if (ct === "runtime") {
                                  badgeClass = "bg-blue-500/20 text-blue-300 border-blue-500/40";
                                  label = "Runtime";
                                } else if (ct === "status") {
                                  badgeClass = "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
                                  label = "Show Status";
                                } else if (ct === "new") {
                                  badgeClass = "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
                                  label = "New Item";
                                } else if (ct === "asset_modified") {
                                  badgeClass = "bg-orange-500/20 text-orange-300 border-orange-500/40";
                                  label = "Base Art Changed";
                                }
                                return (
                                  <span key={cIdx} className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badgeClass}`}>
                                    {label}
                                  </span>
                                );
                              })}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs font-mono text-theme-text max-w-md">
                            <div className="leading-relaxed whitespace-pre-wrap">{item.details}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-theme-card border-t border-theme flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <div className="text-theme-muted">
                Found <strong className="text-theme-text">{changeDetectionReport?.changed_count ?? 0}</strong> modified items across libraries.
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsChangeModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-theme-text text-xs font-medium transition-all shadow-sm"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => handleSyncChangedOnly()}
                  disabled={isSyncingChanged || isOverlaySyncRunning || (changeDetectionReport?.changed_count || 0) === 0}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
                >
                  {isSyncingChanged ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  {isSyncingChanged
                    ? "Starting Sync..."
                    : `Sync Changed Items (${changeDetectionReport?.changed_count ?? 0})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: ONBOARDING SETUP WIZARD */}
      {/* ========================================================================= */}
      {isWizardOpen && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme w-full max-w-2xl rounded-2xl p-5 sm:p-6 shadow-2xl flex flex-col space-y-5 animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-theme/60">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-gradient-to-br from-theme-primary/20 to-amber-500/20 border border-theme-primary/30 text-theme-primary">
                  <Sparkles className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <h3 className="font-bold text-theme-text text-base sm:text-lg">Dynamic Overlays Setup Guide</h3>
                  <p className="text-xs text-theme-muted">
                    {wizardStep === 1 && "Step 1 of 4: How it works"}
                    {wizardStep === 2 && "Step 2 of 4: Choose your setup"}
                    {wizardStep === 3 && "Step 3 of 4: Customizing your badges"}
                    {wizardStep === 4 && "Step 4 of 4: Sending to your server"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsWizardOpen(false)}
                className="p-1.5 rounded-xl text-theme-muted hover:text-theme-text hover:bg-theme-hover transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Step Progress Indicator */}
            <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
              {[
                { step: 1, label: "How It Works", icon: ShieldCheck },
                { step: 2, label: "Setup", icon: Zap },
                { step: 3, label: "Customize", icon: Eye },
                { step: 4, label: "Send to Server", icon: RefreshCw }
              ].map((s) => {
                const StepIcon = s.icon;
                const isCurrent = wizardStep === s.step;
                const isDone = wizardStep > s.step;
                return (
                  <button
                    key={s.step}
                    type="button"
                    onClick={() => setWizardStep(s.step)}
                    className={`py-2 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all border ${
                      isCurrent
                        ? "bg-theme-primary text-white border-theme-primary shadow-sm ring-1 ring-theme-primary"
                        : isDone
                        ? "bg-theme-primary/10 text-theme-primary border-theme-primary/30 hover:bg-theme-primary/20"
                        : "bg-theme-hover/40 border-theme text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    {isDone ? (
                      <Check className="w-3.5 h-3.5 text-theme-primary" />
                    ) : (
                      <StepIcon className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">{s.label}</span>
                    <span className="sm:hidden font-mono">{s.step}</span>
                  </button>
                );
              })}
            </div>

            {/* STEP 1: How it works */}
            {wizardStep === 1 && (
              <div className="space-y-4 animate-in fade-in duration-200">
                <div className="p-4 rounded-xl bg-gradient-to-r from-theme-primary/10 via-theme-bg to-theme-hover/20 border border-theme space-y-1.5">
                  <span className="text-xs font-bold text-theme-primary uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    Safe & Non-Destructive
                  </span>
                  <h4 className="text-sm font-bold text-theme-text">
                    Your original posters and files on disk are never changed
                  </h4>
                  <p className="text-xs text-theme-muted leading-relaxed">
                    Posterizarr adds badges (such as 4K resolution, ratings, languages, or runtime) directly when sending artwork to your media server. Your original downloaded posters, titlecards, and backgrounds remain completely clean.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <div className="p-1 rounded bg-theme-primary/20 text-theme-primary">
                        <Layers className="w-3.5 h-3.5" />
                      </div>
                      <span>Easy to Turn Off</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      You can turn badges on or off anytime. If you decide you do not want an overlay anymore, your artwork remains untouched.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <div className="p-1 rounded bg-amber-500/20 text-amber-400">
                        <Zap className="w-3.5 h-3.5" />
                      </div>
                      <span>All in One Tool</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Everything runs directly inside Posterizarr. You do not need to install or run separate software like Kometa.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <div className="p-1 rounded bg-blue-500/20 text-blue-400">
                        <Server className="w-3.5 h-3.5" />
                      </div>
                      <span>Works with Your Server</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Sends artwork directly to Plex, Jellyfin, or Emby using the server connection you already set up.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <div className="p-1 rounded bg-emerald-500/20 text-emerald-400">
                        <Database className="w-3.5 h-3.5" />
                      </div>
                      <span>Fast Updates</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Posterizarr remembers what was already updated, so future updates only take a few seconds.
                    </p>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-amber-400" />
                      <span>Two-Stage Flow: Base Poster Style + Dynamic Overlays</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Clean base artwork (<strong>ClearLogos</strong>, <strong>Standard Posters</strong>, or text titles) is configured in <strong>Blueprints / Config</strong> and fetched by <strong>Normal Run</strong> (or <strong>Manual Asset</strong>). Dynamic Overlays then composites badges onto those clean files — inspect real outputs anytime under <strong>Synchronize → Dry-Run Previews</strong>.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => navigate("/blueprints")}
                      className="px-2.5 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-theme-text font-medium transition-colors"
                    >
                      Blueprints
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate("/run-modes")}
                      className="px-2.5 py-1.5 rounded-lg bg-theme-card hover:bg-theme-hover border border-theme text-theme-text font-medium transition-colors"
                    >
                      Run Modes
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2: Presets OR Direct Kometa Multi-Upload */}
            {wizardStep === 2 && (
              <div className="space-y-4 animate-in fade-in duration-200">
                {/* Mode Selector Tabs */}
                <div className="flex p-1 rounded-xl bg-theme-hover/40 border border-theme text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setWizardConfigMode("presets")}
                    className={`flex-1 py-2 px-3 rounded-lg flex items-center justify-center gap-2 transition-all ${
                      wizardConfigMode === "presets"
                        ? "bg-theme-card text-theme-text font-bold shadow-sm border border-theme"
                        : "text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5 text-amber-400" />
                    <span>Recommended Presets</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWizardConfigMode("upload")}
                    className={`flex-1 py-2 px-3 rounded-lg flex items-center justify-center gap-2 transition-all ${
                      wizardConfigMode === "upload"
                        ? "bg-theme-card text-theme-text font-bold shadow-sm border border-theme"
                        : "text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-theme-primary" />
                    <span>Import Existing Files</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWizardConfigMode("community")}
                    className={`flex-1 py-2 px-3 rounded-lg flex items-center justify-center gap-2 transition-all ${
                      wizardConfigMode === "community"
                        ? "bg-theme-card text-theme-text font-bold shadow-sm border border-theme"
                        : "text-theme-muted hover:text-theme-text"
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5 text-theme-primary" />
                    <span>Community Gallery</span>
                  </button>
                </div>

                {/* Sub-Mode A: Presets */}
                {wizardConfigMode === "presets" && (
                  <div className="space-y-4 animate-in fade-in duration-150">
                    <div className="space-y-1">
                      <h4 className="text-sm font-bold text-theme-text">Start with popular badge layouts</h4>
                      <p className="text-xs text-theme-muted leading-relaxed">
                        If you are starting fresh, apply recommended badges for your libraries below. You can customize, move, or disable any badge at any time.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                      <div className="border-l-2 border-theme pl-3 space-y-2">
                        <div className="flex items-center gap-2 font-bold text-theme-text">
                          <Film className="w-4 h-4 text-theme-primary" />
                          <span>Movie Libraries</span>
                        </div>
                        <ul className="text-theme-muted space-y-1 text-[11px]">
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>4K resolution badge in the corner</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Ratings (IMDb, TMDb, Rotten Tomatoes)</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Movie runtime (e.g. 1h 58m)</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Age rating (e.g. PG-13, FSK 16)</span>
                          </li>
                        </ul>
                      </div>

                      <div className="border-l-2 border-theme pl-3 space-y-2">
                        <div className="flex items-center gap-2 font-bold text-theme-text">
                          <Tv className="w-4 h-4 text-theme-primary" />
                          <span>TV Show Libraries</span>
                        </div>
                        <ul className="text-theme-muted space-y-1 text-[11px]">
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Show status (Airing, Returning, Ended)</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>TV Network logo (HBO, Netflix, etc.)</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Episode runtime on titlecards</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>4K badge on titlecards</span>
                          </li>
                        </ul>
                      </div>

                      <div className="border-l-2 border-theme pl-3 space-y-2">
                        <div className="flex items-center gap-2 font-bold text-theme-text">
                          <ImageIcon className="w-4 h-4 text-theme-primary" />
                          <span>Background Art (16:9)</span>
                        </div>
                        <ul className="text-theme-muted space-y-1 text-[11px]">
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Rating scores with source logos</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>IMDb, Rotten Tomatoes, and TMDb</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Dark contrast box for clear text</span>
                          </li>
                          <li className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Uses your media server ratings</span>
                          </li>
                        </ul>
                      </div>
                    </div>

                    <div className="border-t border-theme pt-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div>
                        <span className="font-semibold text-xs text-theme-text block">Apply Recommended Presets</span>
                        <span className="text-[11px] text-theme-muted">Sets up popular badges for your media libraries in one click.</span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await handleQuickStart();
                          setWizardQuickStartDone(true);
                        }}
                        disabled={isQuickStarting}
                        className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all shadow-sm ${
                          wizardQuickStartDone
                            ? "bg-emerald-600 text-white"
                            : "bg-theme-primary hover:bg-theme-primary/90 text-white"
                        } disabled:opacity-50`}
                      >
                        {isQuickStarting ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Applying Presets...</span>
                          </>
                        ) : wizardQuickStartDone ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Presets Applied!</span>
                          </>
                        ) : (
                          <>
                            <Zap className="w-3.5 h-3.5 fill-current" />
                            <span>Apply Presets</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Sub-Mode B: Direct Multi-Config Upload */}
                {wizardConfigMode === "upload" && (
                  <div className="space-y-3 animate-in fade-in duration-150">
                    <div className="p-4 rounded-xl bg-theme-hover/20 border border-theme space-y-1">
                      <h4 className="text-sm font-bold text-theme-text flex items-center gap-2">
                        <FolderOpen className="w-4 h-4 text-theme-primary" />
                        <span>Import existing Kometa or PMM files</span>
                      </h4>
                      <p className="text-xs text-theme-muted leading-relaxed">
                        Already have YAML configuration files from Kometa or Plex Meta Manager? Drop them here (such as <code className="text-theme-primary font-mono font-semibold">config.yml</code> or <code className="text-theme-primary font-mono font-semibold">overlays_movies.yml</code>) to load them into the visual editor.
                      </p>
                    </div>

                    <div
                      className="border-2 border-dashed border-theme hover:border-theme-primary/60 rounded-2xl p-6 sm:p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all bg-theme-card hover:bg-theme-hover/20 group"
                      onClick={() => wizardFileInputRef.current && wizardFileInputRef.current.click()}
                      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                          handleWizardMultiUpload({ target: { files: e.dataTransfer.files } });
                        }
                      }}
                    >
                      <input
                        ref={wizardFileInputRef}
                        type="file"
                        multiple
                        accept=".yml,.yaml"
                        className="hidden"
                        onChange={handleWizardMultiUpload}
                      />
                      <div className="p-3.5 rounded-2xl bg-theme-primary/10 text-theme-primary group-hover:scale-110 transition-transform mb-3">
                        {isWizardUploading ? (
                          <Loader2 className="w-6 h-6 animate-spin text-theme-primary" />
                        ) : (
                          <Upload className="w-6 h-6 text-theme-primary" />
                        )}
                      </div>
                      <span className="text-sm font-bold text-theme-text group-hover:text-theme-primary transition-colors">
                        {isWizardUploading ? "Reading and loading files..." : "Select or Drop YAML Files Here"}
                      </span>
                      <span className="text-xs text-theme-muted mt-1 max-w-sm">
                        You can select one or multiple <span className="font-mono text-theme-text">.yml</span> / <span className="font-mono text-theme-text">.yaml</span> files.
                      </span>
                      <button
                        type="button"
                        className="mt-4 px-4 py-2 rounded-xl bg-theme-primary text-white text-xs font-semibold shadow hover:bg-theme-primary/90 flex items-center gap-2 pointer-events-none"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Browse Files</span>
                      </button>
                    </div>

                    {/* Uploaded Files Status Badge List */}
                    {wizardUploadedFiles.length > 0 && (
                      <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 animate-in fade-in duration-200">
                        <div className="flex items-center justify-between text-xs font-bold text-emerald-400">
                          <span className="flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                            <span>{wizardUploadedFiles.length} file{wizardUploadedFiles.length > 1 ? "s" : ""} imported successfully</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setWizardStep(3)}
                            className="text-[11px] underline text-emerald-300 hover:text-white"
                          >
                            Proceed to Customize &rarr;
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {wizardUploadedFiles.map((fn, i) => (
                            <span key={i} className="px-2 py-0.5 rounded-md bg-emerald-900/40 border border-emerald-500/40 text-[11px] font-mono text-emerald-200 flex items-center gap-1">
                              <Check className="w-3 h-3 text-emerald-400" />
                              {fn}
                            </span>
                          ))}
                        </div>
                        {wizardExtractedKeys.length > 0 && (
                          <p className="text-[11px] text-emerald-300">
                            Found API keys: <span className="font-semibold text-white">{wizardExtractedKeys.join(", ")}</span>
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Sub-Mode C: Community Gallery */}
                {wizardConfigMode === "community" && (
                  <div className="animate-in fade-in duration-150">
                    <CommunityGallery
                      kind="dynamic-overlays"
                      compact
                      onSelectOverlayBundle={(entry) => {
                        setIsWizardOpen(false);
                        setPendingCommunityBundle(entry);
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* STEP 3: Customize */}
            {wizardStep === 3 && (
              <div className="space-y-4 animate-in fade-in duration-200">
                <div className="p-4 rounded-xl bg-theme-hover/20 border border-theme space-y-1">
                  <h4 className="text-sm font-bold text-theme-text">Visual Editor & Live Preview</h4>
                  <p className="text-xs text-theme-muted leading-relaxed">
                    You can easily customize badge positions and appearance visually without writing any code.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <Move className="w-4 h-4 text-theme-primary" />
                      <span>Drag and Drop</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Click directly on any badge on the preview poster (ratings, 4K logo, duration) and drag it to where you want it to appear.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <Magnet className="w-4 h-4 text-theme-primary" />
                      <span>Grid & Alignment Guides</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Turn on alignment guides and grid lines to snap badges neatly into corners or center them.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <Sliders className="w-4 h-4 text-theme-primary" />
                      <span>Simple Sliders</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Adjust badge distances, text size, and background boxes using straightforward sliders on the side.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <LayoutGrid className="w-4 h-4 text-theme-primary" />
                      <span>All Artwork Types</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Easily switch between Movie Posters (2:3), TV Shows, Season Posters, Episode Titlecards, and Backgrounds.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 4: Send to server */}
            {wizardStep === 4 && (
              <div className="space-y-4 animate-in fade-in duration-200">
                <div className="p-4 rounded-xl bg-theme-hover/20 border border-theme space-y-1">
                  <h4 className="text-sm font-bold text-theme-text">Sending Artwork to Your Media Server</h4>
                  <p className="text-xs text-theme-muted leading-relaxed">
                    When you are happy with your badges, sending them to your server is quick and straightforward.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <Play className="w-4 h-4 text-theme-primary fill-current" />
                      <span>Manual Update</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Click <strong className="text-theme-text">Apply Overlays</strong> in the top bar anytime. Choose <strong className="text-theme-text">Changes Only</strong> for a quick update of new items, or Full Sync.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-theme-hover/20 border border-theme space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-theme-text">
                      <Clock className="w-4 h-4 text-theme-primary" />
                      <span>Automatic Schedule</span>
                    </div>
                    <p className="text-theme-muted leading-relaxed">
                      Turn on scheduled updates in the Scheduler tab (daily or weekly). Newly added movies and episodes are badged automatically in the background.
                    </p>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs space-y-1">
                  <span className="font-bold text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    You are all set!
                  </span>
                  <p className="text-theme-muted leading-relaxed">
                    You can reopen this guide anytime by clicking the <strong className="text-theme-text">Setup Wizard</strong> button at the top of the Dynamic Overlays page.
                  </p>
                </div>
              </div>
            )}

            {/* Modal Footer */}
            <div className="pt-3 border-t border-theme/60 flex flex-col sm:flex-row items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-theme-muted cursor-pointer self-start sm:self-auto select-none">
                <input
                  type="checkbox"
                  checked={dontShowWizardAgain}
                  onChange={(e) => setDontShowWizardAgain(e.target.checked)}
                  className="rounded border-theme bg-theme-hover text-theme-primary focus:ring-0"
                />
                <span>Do not show this welcome guide automatically</span>
              </label>

              <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                {wizardStep > 1 && (
                  <button
                    type="button"
                    onClick={() => setWizardStep(prev => prev - 1)}
                    className="px-3.5 py-1.5 rounded-xl bg-theme-hover hover:bg-theme-hover/80 border border-theme text-theme-text text-xs font-semibold flex items-center gap-1 transition-all"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>
                )}

                {wizardStep < 4 ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep(prev => prev + 1)}
                    className="px-4 py-1.5 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold flex items-center gap-1 shadow-sm transition-all"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (dontShowWizardAgain) {
                        dismissWizardInDb();
                      }
                      setIsWizardOpen(false);
                      handleTabChange("preview");
                    }}
                    className="px-4 py-1.5 rounded-xl bg-theme-primary hover:bg-theme-primary/90 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Finish & Open Live Preview</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: DOWNLOAD KOMETA IMAGES - DISK SPACE & RAW FETCH NOTICE */}
      {/* ========================================================================= */}
      {showImportImagesWarningModal && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="p-5 border-b border-theme/60 flex items-start justify-between gap-4 bg-theme-card">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400">
                  <Download className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-theme-text">
                    Official Kometa Images Archive
                  </h3>
                  <p className="text-xs text-theme-muted mt-0.5">
                    Choose how you want to retrieve overlay image assets
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowImportImagesWarningModal(false)}
                className="p-1.5 rounded-lg hover:bg-theme-hover text-theme-muted hover:text-theme-text transition-all"
                title="Cancel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              {/* Option 1: Recommended Lightweight Raw Fetch */}
              <div className="p-4 rounded-xl bg-green-500/10 border border-green-500/20 text-green-300 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-xs text-green-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-green-400" />
                  <span>Recommended: Lightweight On-Demand Fetch (Zero Waste)</span>
                </div>
                <p className="text-xs text-theme-text leading-relaxed">
                  {t("dynamicOverlays.readiness.fetchConfiguredDescription")}
                </p>
              </div>

              {/* Option 2: Full Bulk Archive Warning */}
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-xs text-amber-400">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                  <span>{t("dynamicOverlays.readiness.fullArchiveNotice")}</span>
                </div>
                <p className="text-xs text-theme-text leading-relaxed">
                  {t("dynamicOverlays.readiness.fullArchiveDescription")}
                </p>
                <ul className="text-xs text-theme-muted list-disc list-inside space-y-0.5 pl-1 font-mono text-[11px]">
                  <li>{statusData?.assets_dir || "Overlayfiles/dynamic_overlays/assets/"}</li>
                  <li>{statusData?.defaults_dir ? `${statusData.defaults_dir}/images` : "Overlayfiles/dynamic_overlays/defaults/images/"}</li>
                </ul>
                <div className="text-[11px] text-amber-400/90 pt-1 font-medium">
                  {t("dynamicOverlays.readiness.fullArchiveSpaceWarning")}
                </div>
              </div>

              {/* Overwrite option */}
              <label className="flex items-center gap-3 p-3 rounded-xl border border-theme/50 hover:bg-theme-hover/40 cursor-pointer transition-colors text-xs">
                <input
                  type="checkbox"
                  checked={importImagesOverwrite}
                  onChange={(e) => setImportImagesOverwrite(e.target.checked)}
                  className="w-4 h-4 rounded border-theme text-theme-primary focus:ring-theme-primary/30"
                />
                <span className="text-theme-text">
                  Overwrite existing image files if already present
                </span>
              </label>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-theme-bg/40 border-t border-theme/60 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowImportImagesWarningModal(false);
                  handleBatchFetch();
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-theme-hover hover:bg-theme-hover/80 text-theme-text border border-theme transition-all"
                title="Fetch only the specific assets needed by your current active rules"
              >
                <Download className="w-3.5 h-3.5 text-green-400" />
                <span>{t("dynamicOverlays.readiness.fetchConfiguredAssets", { count: readiness.fetchable })}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportImagesWarningModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-theme-muted hover:bg-theme-hover hover:text-theme-text transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleStartImportImages(importImagesOverwrite)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-black shadow-md transition-all"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Full Archive</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: KOMETA IMAGES DOWNLOAD & EXTRACTION PROGRESS */}
      {/* ========================================================================= */}
      {showImportImagesProgressModal && (
        <div className="app-dialog-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card border border-theme rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-5 border-b border-theme/60 flex items-start justify-between gap-4 bg-theme-card">
              <div className="flex items-center gap-3">
                <div className={`p-2.5 rounded-xl ${
                  importImagesProgress.phase === "completed"
                    ? "bg-green-500/10 border border-green-500/20 text-green-400"
                    : importImagesProgress.phase === "error"
                    ? "bg-red-500/10 border border-red-500/20 text-red-400"
                    : "bg-blue-500/10 border border-blue-500/20 text-blue-400"
                }`}>
                  {importImagesProgress.phase === "completed" ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : importImagesProgress.phase === "error" ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : (
                    <Download className="w-5 h-5 animate-bounce" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-theme-text">
                    {importImagesProgress.phase === "completed"
                      ? t("dynamicOverlays.readiness.imagesCheckedTitle")
                      : importImagesProgress.phase === "error"
                      ? "Image Import Failed"
                      : "Importing Official Kometa Images..."}
                  </h3>
                  <p className="text-xs text-theme-muted mt-0.5">
                    {importImagesProgress.phase === "downloading"
                      ? "Phase 1: Downloading repository archive from GitHub..."
                      : importImagesProgress.phase === "extracting"
                      ? "Phase 2: Extracting overlay images to storage..."
                      : importImagesProgress.phase === "completed"
                      ? t(importImagesProgress.outdated_count > 0
                        ? "dynamicOverlays.readiness.imagesCheckedWithOutdated"
                        : "dynamicOverlays.readiness.imagesCheckedSummary", {
                          added: importImagesProgress.imported_count || 0,
                          updated: importImagesProgress.updated_count || 0,
                          unchanged: importImagesProgress.unchanged_count || 0,
                          outdated: importImagesProgress.outdated_count || 0,
                        })
                      : "An error occurred during download or extraction."}
                  </p>
                </div>
              </div>
              <span className={`px-2.5 py-1 rounded-full text-xs font-bold font-mono ${
                importImagesProgress.phase === "completed"
                  ? "bg-green-500/10 border border-green-500/30 text-green-400"
                  : importImagesProgress.phase === "error"
                  ? "bg-red-500/10 border border-red-500/30 text-red-400"
                  : "bg-blue-500/10 border border-blue-500/30 text-blue-400"
              }`}>
                {importImagesProgress.phase === "completed"
                  ? "100%"
                  : `${importImagesProgress.overall_percent || 0}%`}
              </span>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              {/* Progress Bar */}
              <div className="space-y-1.5">
                <div className="w-full bg-theme-bg/80 border border-theme/60 rounded-full h-3 overflow-hidden p-0.5">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      importImagesProgress.phase === "completed"
                        ? "bg-green-500"
                        : importImagesProgress.phase === "error"
                        ? "bg-red-500"
                        : "bg-gradient-to-r from-theme-primary to-blue-500"
                    }`}
                    style={{ width: `${Math.max(3, Math.min(100, importImagesProgress.overall_percent || 0))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-theme-muted font-mono">
                  <span>{importImagesProgress.message || "Processing..."}</span>
                  <span className="font-semibold text-theme-text">
                    {importImagesProgress.phase === "completed" ? "Done" : `${importImagesProgress.overall_percent || 0}%`}
                  </span>
                </div>
              </div>

              {/* Stepper Details */}
              <div className="space-y-2.5 pt-1">
                {/* Step 1: Download */}
                <div className={`p-3 rounded-xl border flex items-center justify-between text-xs transition-colors ${
                  importImagesProgress.phase === "downloading"
                    ? "bg-blue-500/5 border-blue-500/30 text-blue-300"
                    : (importImagesProgress.download_percent >= 100 || importImagesProgress.phase === "extracting" || importImagesProgress.phase === "completed")
                    ? "bg-green-500/5 border-green-500/20 text-theme-text"
                    : "bg-theme-bg/40 border-theme/50 text-theme-muted"
                }`}>
                  <div className="flex items-center gap-2.5">
                    {(importImagesProgress.download_percent >= 100 || importImagesProgress.phase === "extracting" || importImagesProgress.phase === "completed") ? (
                      <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />
                    ) : importImagesProgress.phase === "downloading" ? (
                      <RefreshCw className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                    ) : (
                      <div className="w-4 h-4 rounded-full border border-theme-muted shrink-0" />
                    )}
                    <div>
                      <div className="font-semibold text-theme-text">1. Download GitHub Archive</div>
                      <div className="text-[11px] text-theme-muted">Kometa-Team/Kometa master.tar.gz</div>
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <div>{importImagesProgress.download_percent ? `${importImagesProgress.download_percent}%` : "In progress"}</div>
                    <div className="text-theme-muted">
                      {((importImagesProgress.download_bytes || 0) / (1024 * 1024)).toFixed(1)} MB
                      {importImagesProgress.total_bytes > 0 ? ` / ${((importImagesProgress.total_bytes) / (1024 * 1024)).toFixed(1)} MB` : ""}
                    </div>
                  </div>
                </div>

                {/* Step 2: Extraction */}
                <div className={`p-3 rounded-xl border flex items-center justify-between text-xs transition-colors ${
                  importImagesProgress.phase === "extracting"
                    ? "bg-blue-500/5 border-blue-500/30 text-blue-300"
                    : importImagesProgress.phase === "completed"
                    ? "bg-green-500/5 border-green-500/20 text-theme-text"
                    : "bg-theme-bg/40 border-theme/50 text-theme-muted"
                }`}>
                  <div className="flex items-center gap-2.5">
                    {importImagesProgress.phase === "completed" ? (
                      <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />
                    ) : importImagesProgress.phase === "extracting" ? (
                      <RefreshCw className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                    ) : (
                      <div className="w-4 h-4 rounded-full border border-theme-muted shrink-0" />
                    )}
                    <div>
                      <div className="font-semibold text-theme-text">2. Extract Overlay Images</div>
                      <div className="text-[11px] text-theme-muted">Extracting defaults/overlays/images/</div>
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <div>{importImagesProgress.extract_percent ? `${importImagesProgress.extract_percent}%` : "Pending"}</div>
                    <div className="text-theme-muted">
                      {importImagesProgress.processed_count || importImagesProgress.extracted_count || 0}
                      {importImagesProgress.total_images > 0 ? ` / ${importImagesProgress.total_images}` : ""} {t("dynamicOverlays.readiness.checkedFiles")}
                    </div>
                  </div>
                </div>
              </div>

              {/* Error Alert */}
              {importImagesProgress.phase === "error" && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Error during download or extraction</div>
                    <div className="text-[11px] text-red-300 mt-0.5">{importImagesProgress.error || "Unknown error occurred"}</div>
                  </div>
                </div>
              )}

              {/* Space Notice Reminder */}
              <div className="text-[11px] text-theme-muted text-center pt-0.5">
                <span>{t("dynamicOverlays.readiness.imageStoragePaths", {
                  assets: statusData?.assets_dir || "Overlayfiles/dynamic_overlays/assets/",
                  defaults: statusData?.defaults_dir ? `${statusData.defaults_dir}/images` : "Overlayfiles/dynamic_overlays/defaults/images/",
                })}</span>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 bg-theme-bg/40 border-t border-theme/60 flex items-center justify-between">
              <div>
                {importImagesProgress.is_running && (
                  <span className="text-xs text-theme-muted flex items-center gap-1.5">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
                    </span>
                    <span>Running in background...</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {importImagesProgress.is_running && (
                  <button
                    type="button"
                    onClick={() => setShowImportImagesProgressModal(false)}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-medium text-theme-muted hover:bg-theme-hover hover:text-theme-text transition-colors"
                  >
                    Run in Background
                  </button>
                )}
                {importImagesProgress.phase === "completed" && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowImportImagesProgressModal(false);
                      fetchAllData();
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-green-500 hover:bg-green-600 text-white shadow-md transition-all"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Done & Refresh Status</span>
                  </button>
                )}
                {importImagesProgress.phase === "error" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowImportImagesProgressModal(false)}
                      className="px-3.5 py-1.5 rounded-xl text-xs font-medium text-theme-muted hover:bg-theme-hover hover:text-theme-text transition-colors"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartImportImages(importImagesOverwrite)}
                      className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-theme-primary hover:bg-theme-primary/90 text-white transition-all"
                    >
                      Retry
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {selectedDryRunPreview && (
        <div
          className="app-dialog-backdrop fixed inset-0 z-[70] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedDryRunPreview(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Dry-Run Preview: ${selectedDryRunPreview.title || "Asset"}`}
            className="app-dialog-panel w-full max-w-4xl bg-theme-card border border-theme rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-theme">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-theme-text truncate">
                  {selectedDryRunPreview.title || "Dry-Run Preview"}
                </h3>
                <p className="text-[11px] text-theme-muted truncate">
                  {selectedDryRunPreview.library_name || "Library"} · {(selectedDryRunPreview.server_type || "").toUpperCase()} · {selectedDryRunPreview.asset_type || "asset"} · {selectedDryRunPreview.layers_count ?? 0} layer(s)
                  {selectedDryRunPreview.sync_reason ? ` · ${selectedDryRunPreview.sync_reason}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDryRunPreview(null)}
                aria-label="Close Dry-Run preview"
                className="p-1.5 rounded-lg text-theme-muted hover:text-theme-text hover:bg-theme-hover"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-black/60 flex items-center justify-center overflow-auto">
              <img
                src={selectedDryRunPreview.url}
                alt={selectedDryRunPreview.title || "Dry-Run Preview"}
                className="max-h-[75vh] w-auto max-w-full object-contain rounded-lg shadow-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* FOOTER: GRATITUDE & ATTRIBUTION */}
      <footer className="pt-4 mt-8 border-t border-theme text-xs text-theme-muted flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Heart className="w-4 h-4 text-theme-primary shrink-0" />
          <span>
            Dynamic Overlays is built with gratitude to <strong className="text-theme-text font-medium">meisnate12</strong> and the <strong className="text-theme-text font-medium">Kometa Team</strong> (formerly Plex Meta Manager) under the <strong className="text-theme-text font-medium">MIT License</strong>.
          </span>
        </div>
        <a
          href="https://github.com/Kometa-Team/Kometa"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-theme-muted hover:text-theme-primary transition-colors text-xs shrink-0"
          title="Visit Kometa repository on GitHub"
        >
          <span>Kometa on GitHub</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </footer>
    </WorkspaceShell>
  );
}
