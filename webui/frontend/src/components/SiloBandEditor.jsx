import React, { useState, useEffect } from "react";
import { Layers, Plus, Trash2, ArrowUp, ArrowDown, Upload, Eye, Save, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

const BAND_ITEMS = [
  { key: "resolution", labelKey: "siloEdgeBand.items.resolution", fallback: "Resolution" },
  { key: "hdr", labelKey: "siloEdgeBand.items.hdr", fallback: "HDR / DV" },
  { key: "resolution_hdr", labelKey: "siloEdgeBand.items.resolution_hdr", fallback: "Resolution + HDR" },
  { key: "resolution_hdr_audio", labelKey: "siloEdgeBand.items.resolution_hdr_audio", fallback: "Resolution + HDR + Audio" },
  { key: "audio_codec", labelKey: "siloEdgeBand.items.audio_codec", fallback: "Audio Codec" },
  { key: "video_format", labelKey: "siloEdgeBand.items.video_format", fallback: "Source / Version" },
  { key: "edition", labelKey: "siloEdgeBand.items.edition", fallback: "Edition" },
  { key: "aspect_ratio", labelKey: "siloEdgeBand.items.aspect_ratio", fallback: "Aspect Ratio" },
  { key: "audio_languages", labelKey: "siloEdgeBand.items.audio_languages", fallback: "Audio Languages" },
  { key: "subtitle_languages", labelKey: "siloEdgeBand.items.subtitle_languages", fallback: "Subtitles" },
  { key: "language_count", labelKey: "siloEdgeBand.items.language_count", fallback: "Track Count" },
  { key: "age_rating", labelKey: "siloEdgeBand.items.age_rating", fallback: "Age Rating" },
  { key: "year", labelKey: "siloEdgeBand.items.year", fallback: "Release Year" },
  { key: "runtime", labelKey: "siloEdgeBand.items.runtime", fallback: "Runtime" },
  { key: "status", labelKey: "siloEdgeBand.items.status", fallback: "Show Status" },
  { key: "studio", labelKey: "siloEdgeBand.items.studio", fallback: "Studio" },
  { key: "network", labelKey: "siloEdgeBand.items.network", fallback: "Network" },
  { key: "streaming", labelKey: "siloEdgeBand.items.streaming", fallback: "Streaming" },
  { key: "ratings", labelKey: "siloEdgeBand.items.ratings", fallback: "Ratings" },
];

const RATING_SOURCES = [
  { id: "imdb", label: "IMDb" },
  { id: "tmdb", label: "TMDb" },
  { id: "tomatoes", label: "RT" },
  { id: "tomatoesaudience", label: "RT%" },
  { id: "metacritic", label: "MC" },
  { id: "trakt", label: "Trakt" },
  { id: "letterboxd", label: "LB" },
  { id: "mdblist", label: "MDB" },
];

const FORMAT_TABS = [
  { id: "movie_poster", label: "Movie Poster" },
  { id: "show_poster", label: "Show Poster" },
  { id: "season_poster", label: "Season" },
  { id: "titlecard", label: "Titlecard" },
  { id: "backdrop", label: "Background" },
];

const DEFAULT_MOVIE_TOP = [{ items: ["resolution", "hdr", "audio_codec"], align: "left", scale: 100 }];
const DEFAULT_MOVIE_BOT = [
  { items: ["audio_languages", "age_rating", "runtime"], align: "center", scale: 100 },
  { items: ["ratings"], align: "center", scale: 105 },
];
const DEFAULT_SHOW_BOT = [
  { items: ["network", "status"], align: "center", scale: 105 },
  { items: ["ratings"], align: "center", scale: 95 },
];

function normalizeRows(rawRows, fallbackItems, fallbackAlign, fallbackScale, defaultRows) {
  if (Array.isArray(rawRows) && rawRows.length > 0) {
    return rawRows
      .filter((r) => r && typeof r === "object")
      .map((r) => ({
        items: Array.isArray(r.items) ? [...r.items] : [],
        align: ["left", "center", "right"].includes(r.align) ? r.align : fallbackAlign,
        scale: Math.max(50, Math.min(180, Number(r.scale) || fallbackScale)),
        offset_x: Math.max(-500, Math.min(500, Math.round(Number(r.offset_x) || 0))),
        offset_y: Math.max(-500, Math.min(500, Math.round(Number(r.offset_y) || 0))),
      }));
  }
  if (Array.isArray(fallbackItems) && fallbackItems.length > 0) {
    return [{ items: [...fallbackItems], align: fallbackAlign, scale: fallbackScale, offset_x: 0, offset_y: 0 }];
  }
  return defaultRows.map((r) => ({ ...r, items: [...r.items], offset_x: 0, offset_y: 0 }));
}

export default function SiloBandEditor({
  libraryName,
  libraryConfig,
  mediaType,
  allLibraries = {},
  onSelectLibrary,
  previewTemplate,
  onChangePreviewTemplate,
  onSaved,
  onDisableBand,
  onImportFromSilo,
  isImportingSilo,
  showSuccess,
  showError,
}) {
  const { t } = useTranslation();
  const effectiveMediaType = (() => {
    const raw = String(mediaType || libraryConfig?.media_type || "").toLowerCase();
    if (raw === "show" || raw === "series" || raw === "tv") return "show";
    if (raw === "movie") return "movie";
    return /(tv|show|series|serie|season|episode)/i.test(libraryName || "") ? "show" : "movie";
  })();
  const visibleFormatTabs =
    effectiveMediaType === "show"
      ? FORMAT_TABS.filter((tab) => tab.id !== "movie_poster")
      : FORMAT_TABS.filter((tab) => tab.id === "movie_poster" || tab.id === "backdrop");
  const initialFmt = visibleFormatTabs.some((f) => f.id === previewTemplate)
    ? previewTemplate
    : visibleFormatTabs[0]?.id || "movie_poster";
  const [activeFmt, setActiveFmt] = useState(initialFmt);
  const [topRows, setTopRows] = useState(DEFAULT_MOVIE_TOP);
  const [bottomRows, setBottomRows] = useState(DEFAULT_MOVIE_BOT);
  const [ratingSources, setRatingSources] = useState(["imdb", "tmdb", "tomatoesaudience"]);
  const [separator, setSeparator] = useState("|");
  const [textColor, setTextColor] = useState("");
  const [topGradientOpacity, setTopGradientOpacity] = useState(215);
  const [bottomGradientOpacity, setBottomGradientOpacity] = useState(215);
  const [itemScales, setItemScales] = useState({});
  const [flagDirection, setFlagDirection] = useState("horizontal");
  const [flagOverlap, setFlagOverlap] = useState(0.35);
  const [useKometaIcons, setUseKometaIcons] = useState(true);
  const [fskFallback, setFskFallback] = useState(false);
  const [iconMap, setIconMap] = useState({});
  const [newMapKey, setNewMapKey] = useState("");
  const [newMapVal, setNewMapVal] = useState("");
  const [saving, setSaving] = useState(false);

  const byTypeMap =
    libraryConfig?.edge_band_by_type && typeof libraryConfig.edge_band_by_type === "object"
      ? libraryConfig.edge_band_by_type
      : {};
  const isTypeDisabled = (fmtId) =>
    Object.prototype.hasOwnProperty.call(byTypeMap, fmtId) &&
    byTypeMap[fmtId] &&
    typeof byTypeMap[fmtId] === "object" &&
    byTypeMap[fmtId].enabled === false;
  const isActiveFmtDisabled = isTypeDisabled(activeFmt);

  const labelFor = (key) => {
    const meta = BAND_ITEMS.find((i) => i.key === key);
    return meta ? t(meta.labelKey, meta.fallback) : key;
  };

  useEffect(() => {
    if (visibleFormatTabs.some((f) => f.id === previewTemplate)) {
      setActiveFmt(previewTemplate);
    } else if (!visibleFormatTabs.some((f) => f.id === activeFmt)) {
      const fallback = visibleFormatTabs[0]?.id || "movie_poster";
      setActiveFmt(fallback);
    }
  }, [previewTemplate, effectiveMediaType, libraryName]);

  useEffect(() => {
    const byType = libraryConfig?.edge_band_by_type && typeof libraryConfig.edge_band_by_type === "object"
      ? libraryConfig.edge_band_by_type
      : {};
    const hasTypedCfg = Object.prototype.hasOwnProperty.call(byType, activeFmt) && byType[activeFmt] && typeof byType[activeFmt] === "object";
    const cfg = hasTypedCfg ? byType[activeFmt] : (libraryConfig?.edge_band || null);
    const isShow = activeFmt === "show_poster" || activeFmt === "season_poster";
    const isExplicitlyDisabled = Boolean(cfg && cfg.enabled === false);
    if (isExplicitlyDisabled) {
      setTopRows([{ items: [], align: cfg?.top_align || "left", scale: Number(cfg?.top_scale) || 100, offset_x: 0, offset_y: 0 }]);
      setBottomRows([{ items: [], align: cfg?.bottom_align || "center", scale: Number(cfg?.bottom_scale) || 100, offset_x: 0, offset_y: 0 }]);
    } else {
      setTopRows(
        Array.isArray(cfg?.top_items) && cfg.top_items.length === 0
          ? [{ items: [], align: cfg?.top_align || "left", scale: Number(cfg?.top_scale) || 100, offset_x: 0, offset_y: 0 }]
          : normalizeRows(cfg?.top_rows, cfg?.top_items, cfg?.top_align || "left", Number(cfg?.top_scale) || 100, DEFAULT_MOVIE_TOP)
      );
      setBottomRows(
        Array.isArray(cfg?.bottom_items) && cfg.bottom_items.length === 0
          ? [{ items: [], align: cfg?.bottom_align || "center", scale: Number(cfg?.bottom_scale) || 100, offset_x: 0, offset_y: 0 }]
          : normalizeRows(
              cfg?.bottom_rows_cfg,
              cfg?.bottom_items,
              cfg?.bottom_align || "center",
              Number(cfg?.bottom_scale) || 100,
              isShow ? DEFAULT_SHOW_BOT : DEFAULT_MOVIE_BOT
            )
      );
    }
    setRatingSources(Array.isArray(cfg?.rating_sources) && cfg.rating_sources.length > 0 ? [...cfg.rating_sources] : ["imdb", "tmdb", "tomatoesaudience"]);
    setSeparator(cfg?.separator || "|");
    setTextColor(typeof cfg?.text_color === "string" ? cfg.text_color : "");
    setTopGradientOpacity(
      cfg?.top_gradient_opacity !== undefined && cfg?.top_gradient_opacity !== null
        ? Math.max(0, Math.min(255, Math.round(Number(cfg.top_gradient_opacity))))
        : 215
    );
    setBottomGradientOpacity(
      cfg?.bottom_gradient_opacity !== undefined && cfg?.bottom_gradient_opacity !== null
        ? Math.max(0, Math.min(255, Math.round(Number(cfg.bottom_gradient_opacity))))
        : 215
    );
    setItemScales(cfg?.item_scales && typeof cfg.item_scales === "object" ? { ...cfg.item_scales } : {});
    setFlagDirection(cfg?.flag_direction === "vertical" ? "vertical" : "horizontal");
    setFlagOverlap(typeof cfg?.flag_overlap === "number" ? cfg.flag_overlap : 0.35);
    setUseKometaIcons(cfg?.use_kometa_icons !== false);
    setFskFallback(Boolean(cfg?.fsk_fallback));
    const mergedMap = {
      ...(libraryConfig?.silo_icon_map || {}),
      ...(libraryConfig?.edge_band?.icon_map || {}),
      ...(cfg?.icon_map || {}),
    };
    setIconMap(mergedMap);
  }, [libraryName, libraryConfig, activeFmt]);

  const usedKeys = new Set([
    ...topRows.flatMap((r) => r.items || []),
    ...bottomRows.flatMap((r) => r.items || []),
  ]);
  const unusedItems = BAND_ITEMS.filter((i) => {
    if (usedKeys.has(i.key)) return false;
    if (effectiveMediaType === "movie" && (i.key === "status" || i.key === "network")) return false;
    return true;
  });

  const copyableLibraries = Object.entries(allLibraries || {})
    .filter(([name, cfg]) => {
      if (!name || name === libraryName || !cfg || typeof cfg !== "object") return false;
      const hasEb = Boolean(cfg.edge_band && typeof cfg.edge_band === "object" && (cfg.edge_band.enabled || (cfg.edge_band.top_items?.length || cfg.edge_band.bottom_items?.length)));
      const hasByType = Boolean(
        cfg.edge_band_by_type &&
        typeof cfg.edge_band_by_type === "object" &&
        Object.values(cfg.edge_band_by_type).some((v) => v && typeof v === "object" && v.enabled)
      );
      return hasEb || hasByType;
    })
    .map(([name]) => name);

  const handleCopyFromLibrary = (sourceLibName) => {
    if (!sourceLibName) return;
    const srcLib = allLibraries?.[sourceLibName];
    if (!srcLib || typeof srcLib !== "object") return;
    const srcByType = srcLib.edge_band_by_type && typeof srcLib.edge_band_by_type === "object" ? srcLib.edge_band_by_type : {};
    const posterFallbackKey = effectiveMediaType === "show" ? "movie_poster" : "show_poster";
    const srcCfg =
      srcByType[activeFmt] ||
      srcByType[posterFallbackKey] ||
      srcByType.movie_poster ||
      srcByType.show_poster ||
      srcLib.edge_band ||
      Object.values(srcByType).find((v) => v && typeof v === "object" && v.enabled);
    if (!srcCfg || typeof srcCfg !== "object") return;

    const isShow = activeFmt === "show_poster" || activeFmt === "season_poster";
    setTopRows(normalizeRows(srcCfg.top_rows, srcCfg.top_items, srcCfg.top_align || "left", Number(srcCfg.top_scale) || 100, DEFAULT_MOVIE_TOP));
    setBottomRows(
      normalizeRows(
        srcCfg.bottom_rows_cfg,
        srcCfg.bottom_items,
        srcCfg.bottom_align || "center",
        Number(srcCfg.bottom_scale) || 100,
        isShow ? DEFAULT_SHOW_BOT : DEFAULT_MOVIE_BOT
      )
    );
    if (Array.isArray(srcCfg.rating_sources) && srcCfg.rating_sources.length > 0) {
      setRatingSources([...srcCfg.rating_sources]);
    }
    setSeparator(srcCfg.separator || "|");
    setTextColor(typeof srcCfg.text_color === "string" ? srcCfg.text_color : "");
    setTopGradientOpacity(
      srcCfg.top_gradient_opacity !== undefined && srcCfg.top_gradient_opacity !== null
        ? Math.max(0, Math.min(255, Math.round(Number(srcCfg.top_gradient_opacity))))
        : 215
    );
    setBottomGradientOpacity(
      srcCfg.bottom_gradient_opacity !== undefined && srcCfg.bottom_gradient_opacity !== null
        ? Math.max(0, Math.min(255, Math.round(Number(srcCfg.bottom_gradient_opacity))))
        : 215
    );
    setItemScales(srcCfg.item_scales && typeof srcCfg.item_scales === "object" ? { ...srcCfg.item_scales } : {});
    setFlagDirection(srcCfg.flag_direction === "vertical" ? "vertical" : "horizontal");
    setFlagOverlap(typeof srcCfg.flag_overlap === "number" ? srcCfg.flag_overlap : 0.35);
    setUseKometaIcons(srcCfg.use_kometa_icons !== false);
    setFskFallback(Boolean(srcCfg.fsk_fallback));
    const mergedMap = {
      ...(iconMap || {}),
      ...(srcLib.silo_icon_map || {}),
      ...(srcLib.edge_band?.icon_map || {}),
      ...(srcCfg.icon_map || {}),
    };
    setIconMap(mergedMap);
    showSuccess(
      t("siloEdgeBand.copiedFromLibrary", "Copied layout from {{source}}. Click Save to apply.", { source: sourceLibName })
    );
  };

  const moveItemInRow = (band, rIdx, idx, dir) => {
    const setter = band === "top" ? setTopRows : setBottomRows;
    setter((prev) =>
      prev.map((row, i) => {
        if (i !== rIdx) return row;
        const arr = [...row.items];
        const target = idx + dir;
        if (target < 0 || target >= arr.length) return row;
        [arr[idx], arr[target]] = [arr[target], arr[idx]];
        return { ...row, items: arr };
      })
    );
  };

  const moveItemTo = (key, targetBand, targetRowIdx) => {
    const strip = (rows) => rows.map((r) => ({ ...r, items: r.items.filter((k) => k !== key) }));
    const nextTop = strip(topRows);
    const nextBot = strip(bottomRows);
    if (targetBand === "top" && nextTop[targetRowIdx]) {
      nextTop[targetRowIdx].items.push(key);
    } else if (targetBand === "bottom" && nextBot[targetRowIdx]) {
      nextBot[targetRowIdx].items.push(key);
    }
    setTopRows(nextTop);
    setBottomRows(nextBot);
  };

  const addRow = (band) => {
    const setter = band === "top" ? setTopRows : setBottomRows;
    setter((prev) => (prev.length >= 4 ? prev : [...prev, { items: [], align: band === "top" ? "left" : "center", scale: 100, offset_x: 0, offset_y: 0 }]));
  };

  const removeRow = (band, rIdx) => {
    const setter = band === "top" ? setTopRows : setBottomRows;
    setter((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== rIdx)));
  };

  const updateRowProp = (band, rIdx, field, value) => {
    const setter = band === "top" ? setTopRows : setBottomRows;
    setter((prev) => prev.map((r, i) => (i === rIdx ? { ...r, [field]: value } : r)));
  };

  const handleDisableForType = async () => {
    try {
      setSaving(true);
      const emptyTop = [{ items: [], align: "left", scale: 100, offset_x: 0, offset_y: 0 }];
      const emptyBot = [{ items: [], align: "center", scale: 100, offset_x: 0, offset_y: 0 }];
      setTopRows(emptyTop);
      setBottomRows(emptyBot);
      const payload = {
        mode: "band",
        libraries: [libraryName],
        template_type: activeFmt,
        top_rows: [],
        bottom_rows_cfg: [],
        top_items: [],
        bottom_items: [],
        rating_sources: ratingSources,
        separator,
        text_color: textColor,
        top_gradient_opacity: 0,
        bottom_gradient_opacity: 0,
        flag_direction: flagDirection,
        flag_overlap: flagOverlap,
        use_kometa_icons: useKometaIcons,
        fsk_fallback: fskFallback,
        icon_map: iconMap,
      };
      const res = await fetch("/api/dynamic-overlays/silo-edge-band-preset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(t("siloEdgeBand.disabledForType", "Disabled Edge Band for {{type}}.", { type: activeFmt }));
        onSaved?.(data.config, data.scan);
      } else {
        showError(data.error || data.detail || "Failed to disable Edge Band for this type.");
      }
    } catch (err) {
      showError("Save failed: " + (err.message || String(err)));
    } finally {
      setSaving(false);
    }
  };

  const handleEnableForType = async () => {
    try {
      setSaving(true);
      const isShow = activeFmt === "show_poster" || activeFmt === "season_poster";
      const nextTop = DEFAULT_MOVIE_TOP.map((r) => ({ ...r, items: [...r.items], offset_x: 0, offset_y: 0 }));
      const nextBot = (isShow ? DEFAULT_SHOW_BOT : DEFAULT_MOVIE_BOT).map((r) => ({ ...r, items: [...r.items], offset_x: 0, offset_y: 0 }));
      setTopRows(nextTop);
      setBottomRows(nextBot);
      setTopGradientOpacity(215);
      setBottomGradientOpacity(215);
      const payload = {
        mode: "band",
        libraries: [libraryName],
        template_type: activeFmt,
        top_rows: nextTop,
        bottom_rows_cfg: nextBot,
        top_items: nextTop.flatMap((r) => r.items),
        bottom_items: nextBot.flatMap((r) => r.items),
        rating_sources: ratingSources,
        separator,
        text_color: textColor,
        top_gradient_opacity: 215,
        bottom_gradient_opacity: 215,
        flag_direction: flagDirection,
        flag_overlap: flagOverlap,
        use_kometa_icons: useKometaIcons,
        fsk_fallback: fskFallback,
        icon_map: iconMap,
      };
      const res = await fetch("/api/dynamic-overlays/silo-edge-band-preset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(t("siloEdgeBand.enabledForType", "Enabled Edge Band for {{type}}.", { type: activeFmt }));
        onSaved?.(data.config, data.scan);
      } else {
        showError(data.error || data.detail || "Failed to enable Edge Band for this type.");
      }
    } catch (err) {
      showError("Save failed: " + (err.message || String(err)));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (applyAllTypes = false) => {
    try {
      setSaving(true);
      const payload = {
        mode: "band",
        libraries: [libraryName],
        template_type: applyAllTypes ? "all" : activeFmt,
        top_rows: topRows,
        bottom_rows_cfg: bottomRows,
        top_items: topRows.flatMap((r) => r.items),
        bottom_items: bottomRows.flatMap((r) => r.items),
        rating_sources: ratingSources,
        separator,
        text_color: textColor,
        top_gradient_opacity: topGradientOpacity,
        bottom_gradient_opacity: bottomGradientOpacity,
        item_scales: itemScales,
        flag_direction: flagDirection,
        flag_overlap: flagOverlap,
        use_kometa_icons: useKometaIcons,
        fsk_fallback: fskFallback,
        icon_map: iconMap,
      };
      const res = await fetch("/api/dynamic-overlays/silo-edge-band-preset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccess(data.message || `Saved Silo Band for ${libraryName}.`);
        onSaved?.(data.config, data.scan);
      } else {
        showError(data.error || data.detail || "Failed to save Silo Band.");
      }
    } catch (err) {
      showError("Save failed: " + (err.message || String(err)));
    } finally {
      setSaving(false);
    }
  };

  const renderBand = (band, title, rows) => {
    const gradVal = band === "top" ? topGradientOpacity : bottomGradientOpacity;
    const setGradVal = band === "top" ? setTopGradientOpacity : setBottomGradientOpacity;
    const gradPct = Math.round((gradVal / 255) * 100);
    return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-theme-muted">{title}</span>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1 text-[10px] text-theme-muted cursor-pointer" title={t("siloEdgeBand.gradientTooltip", "Dark fade behind this band (0% = off)")}>
            <input
              type="checkbox"
              checked={gradVal > 0}
              onChange={(e) => setGradVal(e.target.checked ? 215 : 0)}
              className="rounded border-theme accent-sky-500"
            />
            <span>{t("siloEdgeBand.gradient", "Gradient")}</span>
          </label>
          {gradVal > 0 && (
            <>
              <input
                type="range"
                min={0}
                max={255}
                step={5}
                value={gradVal}
                onChange={(e) => setGradVal(Number(e.target.value))}
                className="w-16 accent-sky-500"
              />
              <span className="font-mono text-[10px] text-theme-muted w-7 text-right">{gradPct}%</span>
            </>
          )}
          {rows.length < 4 && (
            <button
              type="button"
              onClick={() => addRow(band)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/20"
            >
              <Plus className="w-3 h-3" /> {t("siloEdgeBand.addRow", "Row")}
            </button>
          )}
        </div>
      </div>
      {rows.map((row, rIdx) => (
        <div key={`${band}-${rIdx}`} className="rounded-xl border border-theme bg-theme-hover/25 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <span className="font-semibold text-theme-muted uppercase">
              {t("siloEdgeBand.rowLabel", "Row")} {rIdx + 1}
            </span>
            <div className="flex items-center gap-1.5">
              {["left", "center", "right"].map((al) => (
                <button
                  key={al}
                  type="button"
                  onClick={() => updateRowProp(band, rIdx, "align", al)}
                  className={`px-1.5 py-0.5 rounded border font-bold ${
                    row.align === al ? "bg-sky-500/25 border-sky-500/50 text-sky-300" : "border-theme text-theme-muted hover:text-theme-text"
                  }`}
                >
                  {al[0].toUpperCase()}
                </button>
              ))}
              <input
                type="range"
                min={50}
                max={180}
                step={5}
                value={row.scale}
                onChange={(e) => updateRowProp(band, rIdx, "scale", Number(e.target.value))}
                className="w-20 accent-sky-500"
              />
              <span className="font-mono text-theme-muted w-9 text-right">{row.scale}%</span>
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeRow(band, rIdx)}
                  className="text-rose-400 hover:text-rose-300 p-0.5"
                  title={t("siloEdgeBand.removeRow", "Remove row")}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[10px] text-theme-muted">
            <span className="font-semibold uppercase">{t("siloEdgeBand.offset", "Offset")}:</span>
            <label className="inline-flex items-center gap-1">
              <span>X</span>
              <input
                type="number"
                min={-500}
                max={500}
                step={1}
                value={row.offset_x ?? 0}
                onChange={(e) => updateRowProp(band, rIdx, "offset_x", Math.max(-500, Math.min(500, Math.round(Number(e.target.value) || 0))))}
                className="w-14 px-1.5 py-0.5 rounded border border-theme bg-theme-bg text-theme-text font-mono text-right"
              />
              <span>px</span>
            </label>
            <label className="inline-flex items-center gap-1">
              <span>Y</span>
              <input
                type="number"
                min={-500}
                max={500}
                step={1}
                value={row.offset_y ?? 0}
                onChange={(e) => updateRowProp(band, rIdx, "offset_y", Math.max(-500, Math.min(500, Math.round(Number(e.target.value) || 0))))}
                className="w-14 px-1.5 py-0.5 rounded border border-theme bg-theme-bg text-theme-text font-mono text-right"
              />
              <span>px</span>
            </label>
            {((row.offset_x ?? 0) !== 0 || (row.offset_y ?? 0) !== 0) && (
              <button
                type="button"
                onClick={() => {
                  updateRowProp(band, rIdx, "offset_x", 0);
                  updateRowProp(band, rIdx, "offset_y", 0);
                }}
                className="px-1.5 py-0.5 rounded border border-theme hover:text-theme-text"
                title={t("siloEdgeBand.resetOffset", "Reset offset")}
              >
                0
              </button>
            )}
          </div>

          {row.items.length === 0 ? (
            <p className="text-[11px] text-theme-muted/70 italic px-2 py-1 rounded border border-dashed border-theme">
              {t("siloEdgeBand.noItems", "No items in this row")}
            </p>
          ) : (
            <div className="space-y-1">
              {row.items.map((key, idx) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg border border-sky-500/30 bg-sky-500/10 text-xs"
                >
                  <span className="font-semibold text-theme-text truncate">{labelFor(key)}</span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <label className="inline-flex items-center gap-0.5 mr-1 text-[10px] text-theme-muted" title="Item scale (%)">
                      <input
                        type="number"
                        min={50}
                        max={150}
                        step={5}
                        value={itemScales[key] ?? 100}
                        onChange={(e) => {
                          const val = Math.max(50, Math.min(150, Math.round(Number(e.target.value) || 100)));
                          setItemScales((prev) => {
                            const next = { ...prev };
                            if (val === 100) delete next[key];
                            else next[key] = val;
                            return next;
                          });
                        }}
                        className="w-11 px-1 py-0.5 rounded border border-theme bg-theme-bg text-theme-text font-mono text-[10px] text-right"
                      />
                      <span>%</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => moveItemInRow(band, rIdx, idx, -1)}
                      disabled={idx === 0}
                      className="p-0.5 rounded hover:bg-theme-card disabled:opacity-30"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveItemInRow(band, rIdx, idx, 1)}
                      disabled={idx === row.items.length - 1}
                      className="p-0.5 rounded hover:bg-theme-card disabled:opacity-30"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    {rIdx > 0 && (
                      <button
                        type="button"
                        onClick={() => moveItemTo(key, band, rIdx - 1)}
                        className="px-1 py-0.5 rounded bg-theme-hover text-[10px] text-amber-300"
                      >
                        ↑R{rIdx}
                      </button>
                    )}
                    {rIdx < rows.length - 1 && (
                      <button
                        type="button"
                        onClick={() => moveItemTo(key, band, rIdx + 1)}
                        className="px-1 py-0.5 rounded bg-theme-hover text-[10px] text-amber-300"
                      >
                        ↓R{rIdx + 2}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => moveItemTo(key, band === "top" ? "bottom" : "top", band === "top" ? bottomRows.length - 1 : 0)}
                      className="px-1 py-0.5 rounded bg-theme-hover text-[10px] text-sky-300"
                    >
                      {band === "top" ? "→ Bot" : "→ Top"}
                    </button>
                    <button
                      type="button"
                      onClick={() => moveItemTo(key, "off", 0)}
                      className="px-1 py-0.5 rounded bg-theme-hover text-[10px] text-rose-400"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
  };

  return (
    <div className="bg-theme-card border border-sky-500/30 rounded-2xl p-4 space-y-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-theme pb-3">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-sky-400" />
          <div>
            <h3 className="text-sm font-bold text-theme-text">
              Silo Band — {libraryName}
            </h3>
            <p className="text-[11px] text-theme-muted">
              Auto-flow `|` rows. Replaces standard badges on this library (zero double-overlays).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {Object.keys(allLibraries || {}).length > 1 && onSelectLibrary && (
            <select
              value={libraryName}
              onChange={(e) => onSelectLibrary(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-theme bg-theme-bg text-theme-text text-xs font-semibold"
              title={t("siloEdgeBand.switchLibrary", "Switch library")}
            >
              {Object.keys(allLibraries).map((libKey) => (
                <option key={libKey} value={libKey}>
                  {libKey}
                </option>
              ))}
            </select>
          )}
          {copyableLibraries.length > 0 && (
            <select
              defaultValue=""
              onChange={(e) => {
                const val = e.target.value;
                e.target.value = "";
                if (val) handleCopyFromLibrary(val);
              }}
              className="px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs font-semibold"
              title={t("siloEdgeBand.copyFromTooltip", "Copy Edge Band layout and icon map from another library")}
            >
              <option value="">{t("siloEdgeBand.copyFrom", "Copy from...")}</option>
              {copyableLibraries.map((srcName) => (
                <option key={srcName} value={srcName}>
                  {srcName}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={onImportFromSilo}
            disabled={isImportingSilo}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-300 text-xs font-semibold hover:bg-sky-500/20 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isImportingSilo ? "Importing..." : "Import from Silo"}</span>
          </button>
          <button
            type="button"
            onClick={onDisableBand}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-theme bg-theme-hover text-theme-text text-xs font-semibold hover:bg-theme-hover/80"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Switch to Visual Badges</span>
          </button>
        </div>
      </div>

      {/* Format Tabs (filtered to media types supported by this library) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleFormatTabs.map((tab) => {
            const tabOff = isTypeDisabled(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveFmt(tab.id);
                  onChangePreviewTemplate?.(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  activeFmt === tab.id
                    ? tabOff
                      ? "bg-rose-500/15 border-rose-500/50 text-rose-300"
                      : "bg-sky-500/20 border-sky-500/50 text-sky-300"
                    : tabOff
                      ? "bg-theme-hover/20 border-theme/60 text-theme-muted/60 line-through hover:text-theme-muted"
                      : "bg-theme-hover/40 border-theme text-theme-muted hover:text-theme-text"
                }`}
              >
                {tabOff && <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
        {isActiveFmtDisabled ? (
          <button
            type="button"
            onClick={handleEnableForType}
            disabled={saving}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            {t("siloEdgeBand.enableForType", "Enable for {{type}}", { type: FORMAT_TABS.find((f) => f.id === activeFmt)?.label || activeFmt })}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleDisableForType}
            disabled={saving}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
            title={t("siloEdgeBand.disableForTypeTooltip", "Remove all items and disable Edge Band overlay for this media type")}
          >
            {t("siloEdgeBand.disableForType", "Disable for {{type}}", { type: FORMAT_TABS.find((f) => f.id === activeFmt)?.label || activeFmt })}
          </button>
        )}
      </div>

      {isActiveFmtDisabled && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>
            {t("siloEdgeBand.disabledBanner", "Edge Band is disabled for {{type}}. No overlays will be rendered for this type.", {
              type: FORMAT_TABS.find((f) => f.id === activeFmt)?.label || activeFmt,
            })}
          </span>
        </div>
      )}

      {/* Bands */}
      <div className={`space-y-4 transition-opacity ${isActiveFmtDisabled ? "opacity-40 pointer-events-none select-none" : ""}`}>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {renderBand("top", "Top Band", topRows)}
        {renderBand("bottom", "Bottom Band", bottomRows)}
      </div>

      {/* Available items */}
      {unusedItems.length > 0 && (
        <div className="space-y-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-theme-muted">Add items</span>
          <div className="flex flex-wrap gap-1.5">
            {unusedItems.map((item) => (
              <div key={item.key} className="inline-flex items-center rounded-lg border border-theme bg-theme-hover/40 text-[11px]">
                <span className="px-2 py-0.5 text-theme-text font-medium">{t(item.labelKey, item.fallback)}</span>
                <button
                  type="button"
                  onClick={() => moveItemTo(item.key, "top", topRows.length - 1)}
                  className="px-1.5 py-0.5 border-l border-theme text-sky-400 hover:bg-sky-500/15"
                >
                  +Top
                </button>
                <button
                  type="button"
                  onClick={() => moveItemTo(item.key, "bottom", bottomRows.length - 1)}
                  className="px-1.5 py-0.5 border-l border-theme text-emerald-400 hover:bg-emerald-500/15"
                >
                  +Bot
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Rating sources & Flags */}
      <div className="flex flex-wrap items-center gap-4 border-t border-theme pt-3 text-[11px]">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-theme-muted font-semibold mr-1">Ratings:</span>
          {RATING_SOURCES.map((src) => {
            const on = ratingSources.includes(src.id);
            return (
              <button
                key={src.id}
                type="button"
                onClick={() =>
                  setRatingSources((prev) =>
                    on ? (prev.length > 1 ? prev.filter((x) => x !== src.id) : prev) : [...prev, src.id]
                  )
                }
                className={`px-2 py-0.5 rounded border font-semibold ${
                  on ? "bg-amber-500/20 border-amber-500/50 text-amber-300" : "border-theme text-theme-muted hover:text-theme-text"
                }`}
              >
                {src.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-theme-muted font-semibold">Flags:</span>
          <button
            type="button"
            onClick={() => setFlagDirection((d) => (d === "horizontal" ? "vertical" : "horizontal"))}
            className="px-2 py-0.5 rounded border border-theme bg-theme-hover text-theme-text font-semibold"
          >
            {flagDirection}
          </button>
          <select
            value={flagOverlap}
            onChange={(e) => setFlagOverlap(Number(e.target.value))}
            className="px-2 py-0.5 rounded border border-theme bg-theme-bg text-theme-text font-semibold"
          >
            <option value={0}>No overlap</option>
            <option value={0.35}>35% overlap</option>
            <option value={0.5}>50% overlap</option>
          </select>
        </div>
        <label className="flex items-center gap-1.5 cursor-pointer text-theme-text font-semibold">
          <input
            type="checkbox"
            checked={useKometaIcons}
            onChange={(e) => setUseKometaIcons(e.target.checked)}
            className="rounded border-theme accent-sky-500"
          />
          <span>Kometa icons</span>
        </label>
        <div className="flex items-center gap-1.5">
          <label
            className="flex items-center gap-1.5 cursor-pointer text-theme-text font-semibold"
            title={t("siloEdgeBand.fskFallbackTooltip", "Map numeric age ratings without an exact match (e.g. 8, 10) to the next German FSK tier (0, 6, 12, 16, 18)")}
          >
            <input
              type="checkbox"
              checked={fskFallback}
              onChange={(e) => setFskFallback(e.target.checked)}
              className="rounded border-theme accent-sky-500"
            />
            <span>{t("siloEdgeBand.fskFallback", "FSK fallback")}</span>
          </label>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              try {
                setSaving(true);
                const res = await fetch("/api/dynamic-overlays/silo-edge-band-fsk-fallback", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ enabled: fskFallback }),
                });
                const data = await res.json();
                if (res.ok && data.success) {
                  showSuccess(
                    t("siloEdgeBand.fskFallbackAppliedAll", "Applied FSK fallback ({{state}}) to all libraries and types.", {
                      state: fskFallback ? "ON" : "OFF",
                    })
                  );
                  onSaved?.(data.config, null);
                } else {
                  showError(data.error || "Failed to apply FSK fallback globally.");
                }
              } catch (err) {
                showError("Save failed: " + (err.message || String(err)));
              } finally {
                setSaving(false);
              }
            }}
            className="px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/10 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
            title={t("siloEdgeBand.fskFallbackApplyAllTooltip", "Apply current FSK fallback state to all libraries and types without changing other settings")}
          >
            {t("siloEdgeBand.applyAllLibs", "All libs")}
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-theme-muted font-semibold">{t("siloEdgeBand.textColor", "Text color")}:</span>
          <input
            type="color"
            value={textColor && /^#[0-9a-fA-F]{6}$/.test(textColor) ? textColor : "#ffffff"}
            onChange={(e) => setTextColor(e.target.value)}
            className="w-6 h-6 rounded border border-theme bg-transparent cursor-pointer p-0"
          />
          <input
            type="text"
            value={textColor}
            onChange={(e) => setTextColor(e.target.value)}
            placeholder={t("siloEdgeBand.textColorDefault", "Auto")}
            className="w-20 px-1.5 py-0.5 rounded border border-theme bg-theme-bg text-theme-text font-mono text-[11px]"
          />
          {textColor && (
            <button
              type="button"
              onClick={() => setTextColor("")}
              className="px-1.5 py-0.5 rounded border border-theme text-theme-muted hover:text-theme-text"
              title={t("siloEdgeBand.resetTextColor", "Reset to automatic colors")}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Custom Icon Map */}
      <div className="space-y-2 border-t border-theme pt-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-theme-text">
            Icon mapping ({Object.keys(iconMap).length})
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <input
            type="text"
            value={newMapKey}
            onChange={(e) => setNewMapKey(e.target.value)}
            placeholder="e.g. resolution:2160p DV HDR10+ or audio_codec:Atmos"
            className="flex-1 min-w-[200px] px-2.5 py-1 rounded-lg border border-theme bg-theme-bg text-xs text-theme-text"
          />
          <input
            type="text"
            value={newMapVal}
            onChange={(e) => setNewMapVal(e.target.value)}
            placeholder="e.g. Atmos.png"
            className="flex-1 min-w-[140px] px-2.5 py-1 rounded-lg border border-theme bg-theme-bg text-xs text-theme-text"
          />
          <button
            type="button"
            onClick={() => {
              const k = newMapKey.trim();
              const v = newMapVal.trim();
              if (!k || !v) return;
              setIconMap((prev) => ({ ...prev, [k]: v }));
              setNewMapKey("");
              setNewMapVal("");
            }}
            className="px-2.5 py-1 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-300 text-xs font-semibold"
          >
            + Add
          </button>
        </div>
        {Object.keys(iconMap).length > 0 && (
          <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1 pr-1">
            {Object.entries(iconMap).map(([mk, mv]) => (
              <div key={mk} className="flex items-center justify-between gap-2 px-2 py-1 rounded border border-theme bg-theme-hover/30 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={`/api/dynamic-overlays/silo-edge-band-icon/${encodeURIComponent(String(mv || "").replace(/\\/g, "/").split("/").pop())}`}
                    alt={mk}
                    className="h-4 max-w-[48px] object-contain rounded bg-black/50 px-0.5 shrink-0"
                    loading="lazy"
                  />
                  <span className="font-mono text-theme-text truncate">{mk}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setIconMap((prev) => {
                      const next = { ...prev };
                      delete next[mk];
                      return next;
                    })
                  }
                  className="text-rose-400 hover:text-rose-300 px-1 shrink-0"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Save buttons */}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-theme pt-3">
        <button
          type="button"
          onClick={() => handleSave(true)}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-300 text-xs font-semibold hover:bg-sky-500/20 disabled:opacity-50"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Save for all types</span>
        </button>
        <button
          type="button"
          onClick={() => handleSave(false)}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-black text-xs font-bold disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? "Saving..." : `Save & Preview (${activeFmt})`}</span>
        </button>
      </div>
    </div>
  );
}
