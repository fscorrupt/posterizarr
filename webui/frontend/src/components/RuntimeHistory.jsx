import React, { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  Clock, RefreshCw, Loader2, Image, AlertTriangle, Database,
  BarChart2, List as ListIcon, ChevronDown, X, Globe,
  PieChart, HardDrive, Cpu, Layers, FileType, FileImage, ExternalLink,
  ChevronRight, Folder, File, Box, Activity, CheckCircle2, AlertCircle,
  ArrowUpRight, TrendingUp, Calendar, Filter, Trash2, Download, Eye,
  Copy, Check, Search, SlidersHorizontal, Sparkles, ShieldCheck, Terminal,
  Share2, ArrowUpDown
} from "lucide-react";
import { useToast } from "../context/ToastContext";
import OverlayDatabaseBrowser from "./OverlayDatabaseBrowser";

const API_URL = "/api";

// --- TRACEARR DESIGN CONSTANTS & THEMES ---
const THEME = {
  gold: '#f59e0b',       // Primary / Focus
  green: '#10b981',      // Success / Operational
  red: '#f43f5e',        // Error / Alert
  blue: '#0ea5e9',       // Analytics / Posters
  purple: '#8b5cf6',     // Scheduled / Titlecards
  teal: '#14b8a6',       // Seasons
  gray: '#6b7280',       // Backgrounds / Muted

  // Metadata Providers
  tmdb: '#01b4e4',
  tvdb: '#22c55e',
  fanart: '#38bdf8',
  other: '#a855f7',
};

// Mode Color & Styling mapping
const MODE_STYLES = {
  normal: { bg: 'bg-blue-500/15', text: 'text-blue-400', border: 'border-blue-500/30' },
  scheduled: { bg: 'bg-purple-500/15', text: 'text-purple-400', border: 'border-purple-500/30' },
  manual: { bg: 'bg-emerald-500/15', text: 'text-emerald-400', border: 'border-emerald-500/30' },
  testing: { bg: 'bg-amber-500/15', text: 'text-amber-400', border: 'border-amber-500/30' },
  tautulli: { bg: 'bg-orange-500/15', text: 'text-orange-400', border: 'border-orange-500/30' },
  arr: { bg: 'bg-cyan-500/15', text: 'text-cyan-400', border: 'border-cyan-500/30' },
  backup: { bg: 'bg-teal-500/15', text: 'text-teal-400', border: 'border-teal-500/30' },
  syncjelly: { bg: 'bg-indigo-500/15', text: 'text-indigo-400', border: 'border-indigo-500/30' },
  syncemby: { bg: 'bg-lime-500/15', text: 'text-lime-400', border: 'border-lime-500/30' },
  replace: { bg: 'bg-sky-500/15', text: 'text-sky-400', border: 'border-sky-500/30' },
  replacer: { bg: 'bg-cyan-500/15', text: 'text-cyan-400', border: 'border-cyan-500/30' },
  dynamic_overlays: { bg: 'bg-fuchsia-500/15', text: 'text-fuchsia-400', border: 'border-fuchsia-500/30' },
  default: { bg: 'bg-gray-500/15', text: 'text-gray-300', border: 'border-gray-500/30' },
};

const BASE_RUN_MODES = [
  'scheduled',
  'normal',
  'manual',
  'testing',
  'tautulli',
  'arr',
  'backup',
  'syncjelly',
  'syncemby',
  'replace',
];

// --- UTILITIES ---
const getSafeValue = (data, key) => {
  if (!data) return 0;
  return data[key] || data[key.toLowerCase()] || data[key.toUpperCase()] || 0;
};

const formatBytes = (bytes, decimals = 1) => {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
};

const parseSpaceSavedBytes = (val) => {
  if (val === null || val === undefined) return 0;
  const str = String(val).trim();
  if (!str || str === '0') return 0;
  const match = str.match(/^(-?[\d.,]+)\s*(bytes?|b|kb|kib|mb|mib|gb|gib|tb|tib)?$/i);
  if (!match) return 0;
  let numStr = match[1];
  if (numStr.includes(',') && numStr.includes('.')) {
    numStr = numStr.replace(/,/g, '');
  } else if (/,\d{3}(?!\d)/.test(numStr)) {
    numStr = numStr.replace(/,/g, '');
  } else {
    numStr = numStr.replace(',', '.');
  }
  const num = parseFloat(numStr);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const unit = (match[2] || 'b').toLowerCase();
  if (unit === 'tb' || unit === 'tib') return num * (1024 ** 4);
  if (unit === 'gb' || unit === 'gib') return num * (1024 ** 3);
  if (unit === 'mb' || unit === 'mib') return num * (1024 ** 2);
  if (unit === 'kb' || unit === 'kib') return num * 1024;
  return num;
};

const formatSpaceSaved = (val) => {
  const bytes = parseSpaceSavedBytes(val);
  return bytes > 0 ? formatBytes(bytes, 2) : '0 B';
};

const formatDuration = (seconds) => {
  if (seconds === undefined || seconds === null) return '0s';
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
};

// Robust parser for runtime timestamps in ISO, European (DD.MM.YYYY), and localized strings
export const parseRuntimeDate = (val) => {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val === 'number') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  const str = String(val).trim();
  if (!str) return null;

  // DD.MM.YYYY, HH:MM:SS or DD.MM.YYYY HH:MM:SS or DD.MM.YYYY
  const ddmmyyyyMatch = str.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[,\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (ddmmyyyyMatch) {
    const day = parseInt(ddmmyyyyMatch[1], 10);
    const month = parseInt(ddmmyyyyMatch[2], 10) - 1;
    const year = parseInt(ddmmyyyyMatch[3], 10);
    const hours = ddmmyyyyMatch[4] ? parseInt(ddmmyyyyMatch[4], 10) : 0;
    const minutes = ddmmyyyyMatch[5] ? parseInt(ddmmyyyyMatch[5], 10) : 0;
    const seconds = ddmmyyyyMatch[6] ? parseInt(ddmmyyyyMatch[6], 10) : 0;
    const d = new Date(year, month, day, hours, minutes, seconds);
    if (!isNaN(d.getTime())) return d;
  }

  // YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS
  const yyyymmddMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (yyyymmddMatch) {
    const year = parseInt(yyyymmddMatch[1], 10);
    const month = parseInt(yyyymmddMatch[2], 10) - 1;
    const day = parseInt(yyyymmddMatch[3], 10);
    const hours = yyyymmddMatch[4] ? parseInt(yyyymmddMatch[4], 10) : 0;
    const minutes = yyyymmddMatch[5] ? parseInt(yyyymmddMatch[5], 10) : 0;
    const seconds = yyyymmddMatch[6] ? parseInt(yyyymmddMatch[6], 10) : 0;
    const d = new Date(year, month, day, hours, minutes, seconds);
    if (!isNaN(d.getTime())) return d;
  }

  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
};

const formatRelativeTime = (dateInput) => {
  if (!dateInput) return '-';
  const date = parseRuntimeDate(dateInput);
  if (!date || isNaN(date.getTime())) return '-';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

// Realistic mock run telemetry generator (shown if database has 0 historical entries or if user toggles demo preview)
const generateMockRuns = (count = 28) => {
  const modes = ['scheduled', 'normal', 'manual', 'dynamic_overlays'];
  const now = Date.now();
  const runs = [];

  for (let i = 0; i < count; i++) {
    const timestamp = new Date(now - (count - i) * 86400000 * 0.95 + (i * 3600000)).toISOString();
    const mode = i % 7 === 0 ? 'manual' : (i % 5 === 0 ? 'dynamic_overlays' : 'scheduled');
    const runtime_seconds = 45 + Math.floor(Math.sin(i * 0.8) * 40) + (i % 4) * 55;
    const posters = 10 + (i % 8) * 12 + Math.floor(Math.random() * 8);
    const titlecards = 8 + (i % 5) * 16;
    const seasons = 2 + (i % 4) * 4;
    const backgrounds = 1 + (i % 3) * 3;
    const total_images = posters + titlecards + seasons + backgrounds;
    const errors = (i === 12 || i === 23) ? 1 : 0;
    const fallbacks = (i % 6 === 0) ? 2 : 0;
    const textless = (i % 4 === 0) ? 3 : 1;
    const space_saved = `${(total_images * 0.38).toFixed(1)} MB`;

    runs.push({
      id: 100 + i,
      timestamp,
      start_time: timestamp,
      end_time: new Date(new Date(timestamp).getTime() + runtime_seconds * 1000).toISOString(),
      mode,
      runtime_seconds,
      runtime_formatted: formatDuration(runtime_seconds),
      total_images,
      posters,
      titlecards,
      seasons,
      backgrounds,
      collections: 0,
      errors,
      fallbacks,
      textless,
      truncated: 0,
      text: 0,
      tba_skipped: i % 3 === 0 ? 2 : 0,
      jap_chines_skipped: 0,
      notification_sent: 1,
      uptime_kuma: 1,
      images_cleared: 0,
      folders_cleared: 0,
      space_saved,
      script_version: '4.0.0',
      im_version: 'ImageMagick 7.1.1-29',
      log_file: `posterizarr_${timestamp.slice(0, 10)}.log`,
      status: errors > 0 ? 'warning' : 'completed',
    });
  }
  return runs.reverse();
};

export default function RuntimeHistory() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { showSuccess, showError, showInfo } = useToast();

  // Core Data
  const [history, setHistory] = useState([]);
  const [providerStats, setProviderStats] = useState([]);
  const [assetStats, setAssetStats] = useState(null);
  const [exportStats, setExportStats] = useState(null);
  const [overlayStats, setOverlayStats] = useState([]);
  const [overlayDatabaseStats, setOverlayDatabaseStats] = useState(null);
  const [overlayDatabaseError, setOverlayDatabaseError] = useState("");
  const [selectedDbTarget, setSelectedDbTarget] = useState(null);

  // UI & Filter States
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [timeRange, setTimeRange] = useState("30d"); // 24h, 7d, 30d, 90d, 1y, all
  const [viewTab, setViewTab] = useState("overview"); // 'overview', 'charts', 'table'
  const [searchQuery, setSearchQuery] = useState("");
  const [modeFilter, setModeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [assetFilter, setAssetFilter] = useState("all"); // 'all' | 'with_assets' | 'no_assets'
  const [sortBy, setSortBy] = useState("date_desc"); // 'date_desc' | 'date_asc' | 'duration_desc' | 'assets_desc' | 'errors_desc'
  const [currentPage, setCurrentPage] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  const [isLivePolling, setIsLivePolling] = useState(false);
  const [copiedLogId, setCopiedLogId] = useState(null);
  const [useDemoData, setUseDemoData] = useState(false);
  const tableSectionRef = useRef(null);

  const scrollToTable = () => {
    setViewTab(prev => (prev === "charts" ? "overview" : prev));
    setTimeout(() => {
      if (tableSectionRef.current) {
        tableSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 100);
  };

  const handleBrowseDatabase = (database, table) => {
    setSelectedDbTarget({ database, table, seq: Date.now() });
    document.getElementById("overlay-database-records")?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Inspector & Modal States
  const [selectedEntry, setSelectedEntry] = useState(null);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [activeModalTab, setActiveModalTab] = useState("telemetry"); // 'telemetry' | 'assets'
  const [runAssets, setRunAssets] = useState([]);
  const [loadingRunAssets, setLoadingRunAssets] = useState(false);

  // Prune/Cleanup Dialog
  const [showPruneModal, setShowPruneModal] = useState(false);
  const [pruneDays, setPruneDays] = useState(90);
  const [isPruning, setIsPruning] = useState(false);

  // Map timeRange string to days
  const rangeDays = useMemo(() => {
    switch (timeRange) {
      case "24h": return 1;
      case "7d": return 7;
      case "30d": return 30;
      case "90d": return 90;
      case "1y": return 365;
      case "all": return 9999;
      default: return 30;
    }
  }, [timeRange]);

  // --- DATA FETCHING ---
  const fetchAllData = async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const configRes = await fetch(`${API_URL}/config`).catch(() => null);
      const configData = configRes ? await configRes.json().catch(() => ({})) : {};
      const usePlex = configData?.success && configData?.config?.UsePlex === "true";

      const requests = [
        fetch(`${API_URL}/runtime-history?limit=50000&offset=0${rangeDays < 9999 ? `&days=${rangeDays}` : ''}`).then(r => r.json()).catch(() => ({ success: false })),
        fetch(`${API_URL}/analytics/providers?days=${Math.min(rangeDays, 365)}`).then(r => r.json()).catch(() => ({ success: false })),
        fetch(`${API_URL}/assets/stats`).then(r => r.json()).catch(() => ({ success: false })),
        fetch(`${API_URL}/overlayfiles`).then(r => r.json()).catch(() => ({ success: false })),
        fetch(usePlex ? `${API_URL}/plex-export/statistics` : `${API_URL}/other-media-export/statistics`).then(r => r.json()).catch(() => ({ success: false })),
        fetch(`${API_URL}/dynamic-overlays/database-stats`).then(r => r.json()).catch(() => ({ success: false }))
      ];

      const [histData, provData, statsData, overlayData, expData, databaseData] = await Promise.all(requests);

      if (databaseData?.success && Array.isArray(databaseData.databases)) {
        setOverlayDatabaseStats(databaseData.databases);
        setOverlayDatabaseError("");
      } else {
        setOverlayDatabaseError(databaseData?.error || "Database statistics are unavailable.");
      }

      if (histData?.success && Array.isArray(histData.history)) {
        setHistory(histData.history);
        // If DB has 0 real entries, offer demo data seamlessly
        if (histData.history.length === 0) {
          setUseDemoData(true);
        }
      }
      if (provData?.success && Array.isArray(provData.stats)) {
        setProviderStats(provData.stats);
      }
      if (statsData?.success) setAssetStats(statsData);

      if (overlayData?.success && Array.isArray(overlayData.files)) {
        const fonts = overlayData.files.filter(f => f.type === 'font');
        const images = overlayData.files.filter(f => f.type === 'image');
        setOverlayStats([
          { labelKey: 'runtime_history.ui.installedFonts', value: fonts.length, size: fonts.reduce((acc, f) => acc + (f.size || 0), 0), type: 'font' },
          { labelKey: 'runtime_history.ui.overlayImages', value: images.length, size: images.reduce((acc, f) => acc + (f.size || 0), 0), type: 'image' }
        ]);
      }

      if (expData?.success && expData.statistics) {
        setExportStats(expData.statistics);
      }
    } catch (err) {
      console.error("Failed to load runtime telemetry:", err);
    } finally {
      setLoading(false);
      if (!silent) setTimeout(() => setRefreshing(false), 400);
    }
  };

  useEffect(() => {
    fetchAllData(false);
  }, [rangeDays]);

  // Live Auto-Refresh polling
  useEffect(() => {
    if (!isLivePolling) return;
    const interval = setInterval(() => {
      fetchAllData(true);
    }, 30000);
    return () => clearInterval(interval);
  }, [isLivePolling, rangeDays]);

  // Active dataset: Real or Sample
  const rawDataset = useMemo(() => {
    if (useDemoData) {
      return generateMockRuns(Math.min(rangeDays === 1 ? 8 : (rangeDays <= 7 ? 14 : 32), 40));
    }
    return history;
  }, [history, useDemoData, rangeDays]);

  const availableModes = useMemo(() => {
    const modeSet = new Set(BASE_RUN_MODES);
    for (const run of rawDataset) {
      if (run.mode) modeSet.add(String(run.mode).toLowerCase());
    }
    return Array.from(modeSet);
  }, [rawDataset]);

  // Filtered by Time Range using robust date parsing
  const timeFilteredHistory = useMemo(() => {
    if (!rawDataset.length) return [];
    if (rangeDays >= 9999) return rawDataset;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - rangeDays);
    return rawDataset.filter(entry => {
      const d = parseRuntimeDate(entry.start_time || entry.timestamp);
      return d && d >= cutoff;
    });
  }, [rawDataset, rangeDays]);

  // KPI Calculations across current filtered time window
  const kpis = useMemo(() => {
    const totalRuns = timeFilteredHistory.length;
    if (totalRuns === 0) {
      return {
        totalRuns: 0,
        successRuns: 0,
        failedRuns: 0,
        successRate: 100,
        totalAssets: 0,
        avgDurationSec: 0,
        avgDurationFormatted: "0s",
        minDurationSec: 0,
        maxDurationSec: 0,
        totalErrors: 0,
        totalSpaceSaved: "0 B",
        posters: 0,
        titlecards: 0,
        seasons: 0,
        backgrounds: 0,
        collections: 0
      };
    }

    let successCount = 0;
    let errorCount = 0;
    let totalImages = 0;
    let totalDuration = 0;
    let minDur = Infinity;
    let maxDur = 0;
    let posters = 0;
    let titlecards = 0;
    let seasons = 0;
    let backgrounds = 0;
    let collections = 0;
    let totalSpaceSavedBytes = 0;

    timeFilteredHistory.forEach(r => {
      const err = r.errors || 0;
      if (err === 0) successCount++;
      else errorCount += err;

      const dur = r.runtime_seconds || 0;
      totalDuration += dur;
      if (dur > 0 && dur < minDur) minDur = dur;
      if (dur > maxDur) maxDur = dur;

      totalImages += (r.total_images || 0);
      posters += (r.posters || 0);
      titlecards += (r.titlecards || 0);
      seasons += (r.seasons || 0);
      backgrounds += (r.backgrounds || 0);
      collections += (r.collections || 0);
      totalSpaceSavedBytes += parseSpaceSavedBytes(r.space_saved);
    });

    const avgDur = Math.round(totalDuration / totalRuns);
    const successRate = totalRuns > 0 ? ((successCount / totalRuns) * 100).toFixed(1) : "100.0";

    return {
      totalRuns,
      successRuns: successCount,
      failedRuns: totalRuns - successCount,
      successRate: parseFloat(successRate),
      totalAssets: totalImages,
      avgDurationSec: avgDur,
      avgDurationFormatted: formatDuration(avgDur),
      minDurationSec: minDur === Infinity ? 0 : minDur,
      maxDurationSec: maxDur,
      totalErrors: errorCount,
      totalSpaceSaved: totalSpaceSavedBytes > 0 ? formatBytes(totalSpaceSavedBytes, 2) : "0 B",
      posters,
      titlecards,
      seasons,
      backgrounds,
      collections
    };
  }, [timeFilteredHistory]);

  // Chart-ready Chronological Trend Data (with adaptive daily bucketing for high-density datasets)
  const chartTrends = useMemo(() => {
    const sorted = [...timeFilteredHistory].sort((a, b) => {
      const da = parseRuntimeDate(a.start_time || a.timestamp);
      const db = parseRuntimeDate(b.start_time || b.timestamp);
      const ta = da ? da.getTime() : 0;
      const tb = db ? db.getTime() : 0;
      return ta - tb;
    });

    if (sorted.length <= 36) {
      return sorted.map(run => {
        const dateObj = parseRuntimeDate(run.start_time || run.timestamp) || new Date();
        return {
          id: run.id,
          shortDate: dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
          fullDate: dateObj.toLocaleString(),
          runtimeSec: run.runtime_seconds || 0,
          runtimeFormatted: run.runtime_formatted || formatDuration(run.runtime_seconds),
          assets: run.total_images || 0,
          posters: run.posters || 0,
          titlecards: run.titlecards || 0,
          seasons: run.seasons || 0,
          backgrounds: run.backgrounds || 0,
          collections: run.collections || 0,
          errors: run.errors || 0,
          mode: run.mode || 'normal',
          raw: run,
          isBucket: false
        };
      });
    }

    // High density dataset (>36 runs): aggregate chronologically by day
    const bucketMap = new Map();
    for (const run of sorted) {
      const dateObj = parseRuntimeDate(run.start_time || run.timestamp) || new Date();
      const dayKey = dateObj.toLocaleDateString('en-CA'); // YYYY-MM-DD
      if (!bucketMap.has(dayKey)) {
        bucketMap.set(dayKey, {
          dayKey,
          dateObj,
          runs: [],
          totalSec: 0,
          maxSec: 0,
          assets: 0,
          posters: 0,
          titlecards: 0,
          seasons: 0,
          backgrounds: 0,
          collections: 0,
          errors: 0
        });
      }
      const b = bucketMap.get(dayKey);
      const sec = run.runtime_seconds || 0;
      b.runs.push(run);
      b.totalSec += sec;
      if (sec > b.maxSec) b.maxSec = sec;
      b.assets += (run.total_images || 0);
      b.posters += (run.posters || 0);
      b.titlecards += (run.titlecards || 0);
      b.seasons += (run.seasons || 0);
      b.backgrounds += (run.backgrounds || 0);
      b.collections += (run.collections || 0);
      b.errors += (run.errors || 0);
    }

    return Array.from(bucketMap.values()).map(b => {
      const avgSec = Math.round(b.totalSec / b.runs.length);
      const latestRun = b.runs[b.runs.length - 1];
      return {
        id: latestRun?.id,
        shortDate: b.dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        fullDate: b.dateObj.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
        runtimeSec: avgSec,
        runtimeFormatted: formatDuration(avgSec),
        maxSec: b.maxSec,
        maxFormatted: formatDuration(b.maxSec),
        assets: b.assets,
        posters: b.posters,
        titlecards: b.titlecards,
        seasons: b.seasons,
        backgrounds: b.backgrounds,
        collections: b.collections,
        errors: b.errors,
        runCount: b.runs.length,
        raw: latestRun,
        isBucket: true
      };
    });
  }, [timeFilteredHistory]);

  // Search, Filter & Sort for Table
  const tableEntries = useMemo(() => {
    let result = [...timeFilteredHistory];

    if (modeFilter !== "all") {
      result = result.filter(r => (r.mode || "").toLowerCase() === modeFilter.toLowerCase());
    }

    if (statusFilter === "success") {
      result = result.filter(r => (r.errors || 0) === 0);
    } else if (statusFilter === "errors") {
      result = result.filter(r => (r.errors || 0) > 0);
    }

    if (assetFilter === "with_assets") {
      result = result.filter(r => (r.total_images || 0) > 0);
    } else if (assetFilter === "no_assets") {
      result = result.filter(r => (r.total_images || 0) === 0);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(r =>
        String(r.id).includes(q) ||
        (r.mode || "").toLowerCase().includes(q) ||
        (r.log_file || "").toLowerCase().includes(q) ||
        (r.start_time || "").toLowerCase().includes(q)
      );
    }

    // Sort table entries
    result.sort((a, b) => {
      if (sortBy === "duration_desc") {
        return (b.runtime_seconds || 0) - (a.runtime_seconds || 0);
      }
      if (sortBy === "duration_asc") {
        return (a.runtime_seconds || 0) - (b.runtime_seconds || 0);
      }
      if (sortBy === "assets_desc") {
        return (b.total_images || 0) - (a.total_images || 0);
      }
      if (sortBy === "errors_desc") {
        return (b.errors || 0) - (a.errors || 0);
      }
      if (sortBy === "date_asc") {
        const da = parseRuntimeDate(a.start_time || a.timestamp);
        const db = parseRuntimeDate(b.start_time || b.timestamp);
        return (da ? da.getTime() : 0) - (db ? db.getTime() : 0);
      }
      // Default: date_desc
      const da = parseRuntimeDate(a.start_time || a.timestamp);
      const db = parseRuntimeDate(b.start_time || b.timestamp);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });

    return result;
  }, [timeFilteredHistory, modeFilter, statusFilter, assetFilter, searchQuery, sortBy]);

  // Paginated Rows
  const paginatedEntries = useMemo(() => {
    const start = currentPage * pageSize;
    return tableEntries.slice(start, start + pageSize);
  }, [tableEntries, currentPage, pageSize]);

  // Handlers
  const handleOpenDetail = async (entry, wide = false) => {
    setSelectedEntry(entry);
    setShowDetailModal(true);
    setActiveModalTab("telemetry");
    setRunAssets([]);
    setLoadingRunAssets(true);

    try {
      const url = wide
        ? `${API_URL}/runtime-history/${entry.id}/assets?wide=true`
        : `${API_URL}/runtime-history/${entry.id}/assets`;
      const res = await fetch(url);
      const data = await res.json();
      if (data?.success && Array.isArray(data.assets)) {
        setRunAssets(data.assets);
      }
    } catch {
      setRunAssets([]);
    } finally {
      setLoadingRunAssets(false);
    }
  };

  const handleCopyLog = (logPath, e) => {
    if (e) e.stopPropagation();
    if (!logPath) return;
    navigator.clipboard.writeText(logPath);
    setCopiedLogId(logPath);
    showSuccess("Log path copied to clipboard");
    setTimeout(() => setCopiedLogId(null), 2000);
  };

  const handlePruneHistory = async () => {
    setIsPruning(true);
    try {
      const res = await fetch(`${API_URL}/runtime-history/cleanup?days=${pruneDays}`, { method: 'DELETE' });
      const data = await res.json();
      if (data?.success) {
        showSuccess(`Cleaned up ${data.deleted_count || 0} older runtime records`);
        setShowPruneModal(false);
        fetchAllData(false);
      } else {
        showError(data?.message || "Failed to cleanup runtime records");
      }
    } catch (e) {
      showError("Server error executing history cleanup");
    } finally {
      setIsPruning(false);
    }
  };

  // Export handlers
  const exportToCsv = () => {
    if (!timeFilteredHistory.length) {
      showInfo("No records available to export");
      return;
    }
    const headers = ["ID", "Timestamp", "Mode", "Duration_Seconds", "Duration_Formatted", "Total_Images", "Posters", "Seasons", "Backgrounds", "Titlecards", "Collections", "Errors", "Space_Saved", "Script_Version", "Log_File", "Status"];
    const rows = timeFilteredHistory.map(r => [
      r.id,
      r.start_time || r.timestamp,
      r.mode,
      r.runtime_seconds,
      `"${r.runtime_formatted || ''}"`,
      r.total_images || 0,
      r.posters || 0,
      r.seasons || 0,
      r.backgrounds || 0,
      r.titlecards || 0,
      r.collections || 0,
      r.errors || 0,
      `"${r.space_saved || ''}"`,
      `"${r.script_version || ''}"`,
      `"${r.log_file || ''}"`,
      r.status || 'completed'
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map(e => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `posterizarr_runtime_history_${timeRange}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showSuccess("Exported runtime history CSV");
  };

  const exportToJson = () => {
    if (!timeFilteredHistory.length) {
      showInfo("No records available to export");
      return;
    }
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(timeFilteredHistory, null, 2));
    const link = document.createElement("a");
    link.setAttribute("href", dataStr);
    link.setAttribute("download", `posterizarr_runtime_history_${timeRange}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showSuccess("Exported runtime history JSON");
  };

  // Format folder storage for horizontal bars
  const folderData = useMemo(() => {
    if (!assetStats?.stats?.folders) return [];
    return [...assetStats.stats.folders]
      .sort((a, b) => b.size - a.size)
      .map(f => ({
        label: f.name,
        size: f.size,
        files: f.files,
        displayValue: `${formatBytes(f.size)} (${f.files.toLocaleString()} items)`
      }));
  }, [assetStats]);

  return (
    <div className="space-y-6 pb-12 select-none animate-fadeIn text-theme-text font-sans">

      {/* TOP HERO BAR */}
      <div className="bg-theme-card/85 backdrop-blur-md rounded-2xl border border-white/[0.08] p-5 shadow-xl relative overflow-hidden">
        {/* Subtle decorative glow */}
        <div className="absolute top-0 right-1/4 w-96 h-32 bg-amber-500/10 rounded-full blur-3xl pointer-events-none -z-0"></div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 relative z-10">
          {/* Title & Live Status Indicator */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-600/10 border border-amber-500/30 text-amber-400 shadow-inner">
                <Activity size={22} className="animate-pulse" />
              </div>
              <div>
                <h1 className="text-xl md:text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
                  {t('runtime_history.ui.title')}
                </h1>
                <div className="flex items-center gap-2.5 text-xs text-theme-text-muted mt-0.5">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping"></span>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 -ml-3"></span>
                    {t('runtime_history.ui.liveEngine')}
                  </span>
                  <span>•</span>
                  <span>
                    {kpis.totalRuns === 1
                      ? t('runtime_history.ui.executionRecordedOne')
                      : t('runtime_history.ui.executionRecordedMany', { count: kpis.totalRuns })}
                  </span>
                  {useDemoData && (
                    <>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-medium text-[11px]">
                        <Sparkles size={11} /> {t('runtime_history.ui.samplePreviewActive')}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Time Range Selector & Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Time range segmented pills */}
            <div className="inline-flex items-center bg-black/40 p-1 rounded-xl border border-white/[0.08] shadow-inner">
              {[
                { id: '24h', label: '24H' },
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: '90d', label: '90D' },
                { id: '1y', label: '1Y' },
                { id: 'all', label: 'ALL' },
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setTimeRange(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                    timeRange === tab.id
                      ? 'bg-amber-500 text-black shadow-md shadow-amber-500/25 scale-[1.02]'
                      : 'text-theme-text-muted hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* View Mode Selector */}
            <div className="inline-flex items-center bg-black/40 p-1 rounded-xl border border-white/[0.08]">
              <button
                onClick={() => setViewTab("overview")}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-all ${
                  viewTab === "overview" ? 'bg-white/15 text-white shadow' : 'text-theme-text-muted hover:text-white'
                }`}
                title={t('runtime_history.ui.unifiedDashboard')}
              >
                <SlidersHorizontal size={13} />
                <span className="hidden sm:inline">{t('runtime_history.ui.dashboard')}</span>
              </button>
              <button
                onClick={() => setViewTab("charts")}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-all ${
                  viewTab === "charts" ? 'bg-white/15 text-white shadow' : 'text-theme-text-muted hover:text-white'
                }`}
                title={t('runtime_history.ui.chartsOnly')}
              >
                <BarChart2 size={13} />
                <span className="hidden sm:inline">{t('runtime_history.ui.analytics')}</span>
              </button>
              <button
                onClick={() => setViewTab("table")}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-all ${
                  viewTab === "table" ? 'bg-white/15 text-white shadow' : 'text-theme-text-muted hover:text-white'
                }`}
                title={t('runtime_history.ui.executionLogTable')}
              >
                <ListIcon size={13} />
                <span className="hidden sm:inline">{t('runtime_history.ui.logs')}</span>
              </button>
            </div>

            {/* Live Auto-Refresh Toggle */}
            <button
              onClick={() => {
                setIsLivePolling(!isLivePolling);
                if (!isLivePolling) showSuccess(t('runtime_history.ui.liveRefreshEnabled'));
                else showInfo(t('runtime_history.ui.liveRefreshPaused'));
              }}
              className={`p-2 rounded-xl border transition-all text-xs flex items-center gap-1.5 ${
                isLivePolling
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                  : 'bg-black/30 border-white/[0.08] text-theme-text-muted hover:text-white hover:border-white/20'
              }`}
              title={isLivePolling ? t('runtime_history.ui.liveRefreshing') : t('runtime_history.ui.enableLiveRefresh')}
            >
              <RefreshCw size={15} className={isLivePolling ? "animate-spin text-emerald-400" : ""} style={{ animationDuration: '3s' }} />
              <span className="hidden xl:inline text-[11px] font-medium">{t('runtime_history.ui.live')}</span>
            </button>

            {/* Manual Refresh */}
            <button
              onClick={() => fetchAllData(false)}
              disabled={refreshing}
              className="p-2 rounded-xl bg-black/30 border border-white/[0.08] text-theme-text-muted hover:text-white hover:border-white/20 transition-all disabled:opacity-50"
              title={t('runtime_history.ui.refreshData')}
            >
              <RefreshCw size={15} className={refreshing ? "animate-spin text-amber-400" : ""} />
            </button>

            {/* Export Dropdown / Buttons */}
            <div className="relative group">
              <button
                className="px-3 py-2 rounded-xl bg-black/30 border border-white/[0.08] text-theme-text-muted hover:text-white hover:border-white/20 transition-all text-xs font-medium flex items-center gap-1.5"
              >
                <Download size={14} />
                <span className="hidden sm:inline">{t('runtime_history.ui.export')}</span>
                <ChevronDown size={12} className="opacity-60" />
              </button>
              <div className="absolute right-0 mt-1 w-36 bg-[#1a1c23] border border-white/10 rounded-xl shadow-2xl p-1 hidden group-hover:block z-50 animate-fadeIn">
                <button
                  onClick={exportToCsv}
                  className="w-full text-left px-3 py-1.5 text-xs text-theme-text hover:bg-white/10 rounded-lg flex items-center gap-2 transition-colors"
                >
                  <File size={13} className="text-amber-400" /> {t('runtime_history.ui.csvTable')}
                </button>
                <button
                  onClick={exportToJson}
                  className="w-full text-left px-3 py-1.5 text-xs text-theme-text hover:bg-white/10 rounded-lg flex items-center gap-2 transition-colors"
                >
                  <Terminal size={13} className="text-sky-400" /> {t('runtime_history.ui.jsonDump')}
                </button>
              </div>
            </div>

            {/* Prune / Maintenance Button */}
            <button
              onClick={() => setShowPruneModal(true)}
              className="p-2 rounded-xl bg-black/30 border border-white/[0.08] text-theme-text-muted hover:text-red-400 hover:border-red-500/30 transition-all"
              title={t('runtime_history.ui.cleanHistory')}
            >
              <Trash2 size={15} />
            </button>

            {/* Demo Data Toggle (for previewing full dashboard anytime) */}
            <button
              onClick={() => {
                const nextState = !useDemoData;
                setUseDemoData(nextState);
                if (nextState) showInfo(t('runtime_history.ui.samplePreviewEnabled'));
                else showSuccess(t('runtime_history.ui.liveDatabaseEnabled'));
              }}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-medium transition-all flex items-center gap-1.5 ${
                useDemoData
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-black/20 border-white/[0.06] text-theme-text-muted/70 hover:text-theme-text'
              }`}
              title={t('runtime_history.ui.toggleSampleRuns')}
            >
              <Sparkles size={12} />
              <span>{useDemoData ? t('runtime_history.ui.sampleOn') : t('runtime_history.ui.demo')}</span>
            </button>
          </div>
        </div>

        {/* Demo Data Banner when active */}
        {useDemoData && (
          <div className="mt-4 pt-3 border-t border-white/[0.06] flex items-center justify-between text-xs text-amber-300/90 bg-amber-500/[0.06] -mx-5 -mb-5 px-5 py-2.5">
            <div className="flex items-center gap-2">
              <Sparkles size={14} className="text-amber-400 shrink-0" />
              <span>
                <strong>{t('runtime_history.ui.samplePreviewTitle')}</strong> {t('runtime_history.ui.samplePreviewDescription')}
              </span>
            </div>
            <button
              onClick={() => setUseDemoData(false)}
              className="underline hover:text-white font-medium shrink-0 ml-4"
            >
              {t('runtime_history.ui.useRealDatabase', { count: history.length })}
            </button>
          </div>
        )}
      </div>

      {/* 6 TRACEARR KPI HERO CARDS */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
        {/* Card 1: Total Runs */}
        <div
          onClick={() => {
            setStatusFilter("all");
            setAssetFilter("all");
            setModeFilter("all");
            setSearchQuery("");
            setSortBy("date_desc");
            setCurrentPage(0);
            scrollToTable();
          }}
          className={`bg-theme-card/80 backdrop-blur-md rounded-2xl border p-4 flex flex-col justify-between transition-all group shadow-md relative overflow-hidden cursor-pointer hover:scale-[1.02] active:scale-[0.99] ${
            statusFilter === "all" && assetFilter === "all" && modeFilter === "all" && !searchQuery
              ? "border-amber-500/50 shadow-amber-500/10 ring-1 ring-amber-500/30"
              : "border-white/[0.07] hover:border-amber-500/40"
          }`}
          title={t('runtime_history.kpis.resetFilters')}
        >
          <div className="flex justify-between items-start mb-2">
            <div>
              <span className="text-[11px] font-semibold text-theme-text-muted uppercase tracking-wider block">{t('runtime_history.kpis.totalRuns')}</span>
              <span className="text-[9px] text-amber-400 font-medium opacity-0 group-hover:opacity-100 transition-opacity">
                {t('runtime_history.kpis.clickToViewAll')}
              </span>
            </div>
            <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 group-hover:scale-110 transition-transform">
              <Activity size={15} />
            </div>
          </div>
          <div className="my-1">
            <div className="text-2xl lg:text-3xl font-bold tracking-tight text-white">{kpis.totalRuns.toLocaleString()}</div>
            <div className="text-[11px] text-theme-text-muted mt-0.5 flex items-center gap-1.5">
              <span className="text-emerald-400 font-medium">{kpis.successRuns} {t('runtime_history.kpis.ok')}</span>
              <span>•</span>
              <span className={kpis.failedRuns > 0 ? "text-rose-400 font-medium" : "text-theme-text-muted"}>
                {kpis.failedRuns} {t('runtime_history.kpis.errorsAbbr')}
              </span>
            </div>
          </div>
          <div className="w-full bg-white/5 h-1 rounded-full overflow-hidden mt-2">
            <div
              className="bg-gradient-to-r from-amber-500 to-emerald-400 h-full rounded-full transition-all duration-500"
              style={{ width: `${kpis.totalRuns > 0 ? Math.min(100, (kpis.successRuns / kpis.totalRuns) * 100) : 0}%` }}
            ></div>
          </div>
        </div>

        {/* Card 2: Success Rate */}
        <div
          onClick={() => {
            setStatusFilter(prev => prev === "success" ? "all" : "success");
            setCurrentPage(0);
            scrollToTable();
          }}
          className={`bg-theme-card/80 backdrop-blur-md rounded-2xl border p-4 flex flex-col justify-between transition-all group shadow-md relative overflow-hidden cursor-pointer hover:scale-[1.02] active:scale-[0.99] ${
            statusFilter === "success"
              ? "border-emerald-500 ring-2 ring-emerald-500/60 bg-emerald-500/10 shadow-emerald-500/15"
              : "border-white/[0.07] hover:border-emerald-500/40"
          }`}
          title={t('runtime_history.kpis.toggleSuccessFilter')}
        >
          <div className="flex justify-between items-start mb-2">
            <div>
              <span className="text-[11px] font-semibold text-theme-text-muted uppercase tracking-wider block">{t('runtime_history.kpis.successRate')}</span>
              <span className={`text-[9px] font-medium transition-opacity ${statusFilter === "success" ? "text-emerald-300 opacity-100" : "text-emerald-400 opacity-0 group-hover:opacity-100"}`}>
                {statusFilter === "success" ? `✓ ${t('runtime_history.kpis.filterActive')}` : t('runtime_history.kpis.clickToFilter')}
              </span>
            </div>
            <div className={`p-1.5 rounded-lg transition-transform group-hover:scale-110 ${statusFilter === "success" ? "bg-emerald-500 text-black" : "bg-emerald-500/10 text-emerald-400"}`}>
              <ShieldCheck size={15} />
            </div>
          </div>
          <div className="my-1">
            <div className="text-2xl lg:text-3xl font-bold tracking-tight text-white flex items-baseline gap-1">
              {kpis.successRate}%
            </div>
            <div className="text-[11px] mt-0.5 font-medium flex items-center gap-1">
              <span className={kpis.successRate >= 95 ? "text-emerald-400" : (kpis.successRate >= 80 ? "text-amber-400" : "text-rose-400")}>
                {statusFilter === "success" ? t('runtime_history.kpis.showingSuccessfulRuns') : (kpis.successRate >= 95 ? t('runtime_history.kpis.optimalHealth') : (kpis.successRate >= 80 ? t('runtime_history.kpis.attentionNeeded') : t('runtime_history.kpis.degraded')))}
              </span>
            </div>
          </div>
          <div className="w-full bg-white/5 h-1 rounded-full overflow-hidden mt-2">
            <div
              className={`h-full rounded-full transition-all duration-500 ${kpis.successRate >= 95 ? 'bg-emerald-400' : (kpis.successRate >= 80 ? 'bg-amber-400' : 'bg-rose-400')}`}
              style={{ width: `${kpis.successRate}%` }}
            ></div>
          </div>
        </div>

        {/* Card 3: Total Assets Created */}
        <div
          onClick={() => {
            if (assetFilter === "with_assets") {
              setAssetFilter("all");
              setSortBy("date_desc");
            } else {
              setAssetFilter("with_assets");
              setSortBy("assets_desc");
            }
            setCurrentPage(0);
            scrollToTable();
          }}
          className={`bg-theme-card/80 backdrop-blur-md rounded-2xl border p-4 flex flex-col justify-between transition-all group shadow-md relative overflow-hidden cursor-pointer hover:scale-[1.02] active:scale-[0.99] ${
            assetFilter === "with_assets"
              ? "border-blue-500 ring-2 ring-blue-500/60 bg-blue-500/10 shadow-blue-500/15"
              : "border-white/[0.07] hover:border-blue-500/40"
          }`}
          title={t('runtime_history.kpis.filterRunsByAssets')}
        >
          <div className="flex justify-between items-start mb-2">
            <div>
              <span className="text-[11px] font-semibold text-theme-text-muted uppercase tracking-wider block">{t('runtime_history.kpis.assetsCreated')}</span>
              <span className={`text-[9px] font-medium transition-opacity ${assetFilter === "with_assets" ? "text-blue-300 opacity-100" : "text-blue-400 opacity-0 group-hover:opacity-100"}`}>
                {assetFilter === "with_assets" ? `✓ ${t('runtime_history.kpis.filterActive')}` : t('runtime_history.kpis.clickToFilter')}
              </span>
            </div>
            <div className={`p-1.5 rounded-lg transition-transform group-hover:scale-110 ${assetFilter === "with_assets" ? "bg-blue-500 text-black" : "bg-blue-500/10 text-blue-400"}`}>
              <Image size={15} />
            </div>
          </div>
          <div className="my-1">
            <div className="text-2xl lg:text-3xl font-bold tracking-tight text-white">{kpis.totalAssets.toLocaleString()}</div>
            <div className="text-[11px] text-theme-text-muted mt-0.5 truncate">
              {kpis.posters}P · {kpis.titlecards}T · {kpis.seasons}S · {kpis.backgrounds}B{kpis.collections > 0 ? ` · ${kpis.collections}C` : ''}
            </div>
          </div>
          <div className="w-full bg-white/5 h-1 rounded-full overflow-hidden mt-2 flex">
            <div style={{ width: `${(kpis.posters / Math.max(kpis.totalAssets, 1)) * 100}%` }} className="bg-blue-400 h-full"></div>
            <div style={{ width: `${(kpis.titlecards / Math.max(kpis.totalAssets, 1)) * 100}%` }} className="bg-purple-400 h-full"></div>
            <div style={{ width: `${(kpis.seasons / Math.max(kpis.totalAssets, 1)) * 100}%` }} className="bg-emerald-400 h-full"></div>
            <div style={{ width: `${(kpis.backgrounds / Math.max(kpis.totalAssets, 1)) * 100}%` }} className="bg-gray-400 h-full"></div>
            {kpis.collections > 0 && (
              <div style={{ width: `${(kpis.collections / Math.max(kpis.totalAssets, 1)) * 100}%` }} className="bg-amber-400 h-full"></div>
            )}
          </div>
        </div>

        {/* Card 4: Avg Run Duration */}
        <div
          onClick={() => {
            setSortBy(prev => prev === "duration_desc" ? "date_desc" : "duration_desc");
            setCurrentPage(0);
            scrollToTable();
          }}
          className={`bg-theme-card/80 backdrop-blur-md rounded-2xl border p-4 flex flex-col justify-between transition-all group shadow-md relative overflow-hidden cursor-pointer hover:scale-[1.02] active:scale-[0.99] ${
            sortBy === "duration_desc"
              ? "border-purple-500 ring-2 ring-purple-500/60 bg-purple-500/10 shadow-purple-500/15"
              : "border-white/[0.07] hover:border-purple-500/40"
          }`}
          title={t('runtime_history.kpis.sortByDuration')}
        >
          <div className="flex justify-between items-start mb-2">
            <div>
              <span className="text-[11px] font-semibold text-theme-text-muted uppercase tracking-wider block">{t('runtime_history.kpis.avgDuration')}</span>
              <span className={`text-[9px] font-medium transition-opacity ${sortBy === "duration_desc" ? "text-purple-300 opacity-100" : "text-purple-400 opacity-0 group-hover:opacity-100"}`}>
                {sortBy === "duration_desc" ? `✓ ${t('runtime_history.kpis.sortedLongest')}` : t('runtime_history.kpis.clickToSort')}
              </span>
            </div>
            <div className={`p-1.5 rounded-lg transition-transform group-hover:scale-110 ${sortBy === "duration_desc" ? "bg-purple-500 text-black" : "bg-purple-500/10 text-purple-400"}`}>
              <Clock size={15} />
            </div>
          </div>
          <div className="my-1">
            <div className="text-2xl lg:text-3xl font-bold tracking-tight text-white font-mono">{kpis.avgDurationFormatted}</div>
            <div className="text-[11px] text-theme-text-muted mt-0.5">
              {t('runtime_history.kpis.minMaxDuration', { min: formatDuration(kpis.minDurationSec), max: formatDuration(kpis.maxDurationSec) })}
            </div>
          </div>
          <div className="w-full bg-white/5 h-1 rounded-full overflow-hidden mt-2">
            <div
              className="bg-purple-400 h-full rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(15, (kpis.avgDurationSec / Math.max(kpis.maxDurationSec, 1)) * 100))}%` }}
            ></div>
          </div>
        </div>

        {/* Card 5: Space Saved / Storage Footprint */}
        <div
          onClick={() => navigate("/asset-overview")}
          className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-4 flex flex-col justify-between hover:border-cyan-500/40 transition-all group shadow-md relative overflow-hidden cursor-pointer hover:scale-[1.02] active:scale-[0.99]"
          title={t('runtime_history.kpis.assetStorageOverview')}
        >
          <div className="flex justify-between items-start mb-2">
            <div>
              <span className="text-[11px] font-semibold text-theme-text-muted uppercase tracking-wider block">{t('runtime_history.kpis.storageFootprint')}</span>
              <span className="text-[9px] text-cyan-400 font-medium opacity-0 group-hover:opacity-100 transition-opacity">
                {t('runtime_history.kpis.openOverview')} →
              </span>
            </div>
            <div className="p-1.5 rounded-lg bg-cyan-500/10 text-cyan-400 group-hover:scale-110 transition-transform">
              <HardDrive size={15} />
            </div>
          </div>
          <div className="my-1">
            <div className="text-2xl lg:text-3xl font-bold tracking-tight text-white">
              {assetStats?.stats?.total_size ? formatBytes(assetStats.stats.total_size) : kpis.totalSpaceSaved}
            </div>
            <div className="text-[11px] text-theme-text-muted mt-0.5 flex items-center justify-between">
              <span>{t('runtime_history.kpis.cleanupFreed', { value: kpis.totalSpaceSaved })}</span>
            </div>
          </div>
          <div className="w-full bg-white/5 h-1 rounded-full overflow-hidden mt-2">
            <div className="bg-cyan-400 h-full rounded-full w-3/4"></div>
          </div>
        </div>

        {/* Card 6: System Errors */}
        <div
          onClick={() => {
            setStatusFilter(prev => prev === "errors" ? "all" : "errors");
            setCurrentPage(0);
            scrollToTable();
          }}
          className={`bg-theme-card/80 backdrop-blur-md rounded-2xl border p-4 flex flex-col justify-between transition-all group shadow-md relative overflow-hidden cursor-pointer hover:scale-[1.02] active:scale-[0.99] ${
            statusFilter === "errors"
              ? "border-rose-500 ring-2 ring-rose-500/60 bg-rose-500/10 shadow-rose-500/15"
              : "border-white/[0.07] hover:border-rose-500/40"
          }`}
          title={t('runtime_history.kpis.toggleErrorFilter')}
        >
          <div className="flex justify-between items-start mb-2">
            <div>
              <span className="text-[11px] font-semibold text-theme-text-muted uppercase tracking-wider block">{t('runtime_history.kpis.errorsAlerts')}</span>
              <span className={`text-[9px] font-medium transition-opacity ${statusFilter === "errors" ? "text-rose-300 opacity-100" : "text-rose-400 opacity-0 group-hover:opacity-100"}`}>
                {statusFilter === "errors" ? `✓ ${t('runtime_history.kpis.filterActive')}` : t('runtime_history.kpis.clickToFilter')}
              </span>
            </div>
            <div className={`p-1.5 rounded-lg transition-transform group-hover:scale-110 ${statusFilter === "errors" ? "bg-rose-500 text-black" : (kpis.totalErrors > 0 ? 'bg-rose-500/20 text-rose-400' : 'bg-emerald-500/10 text-emerald-400')}`}>
              <AlertTriangle size={15} />
            </div>
          </div>
          <div className="my-1">
            <div className={`text-2xl lg:text-3xl font-bold tracking-tight ${kpis.totalErrors > 0 ? 'text-rose-400' : 'text-white'}`}>
              {kpis.totalErrors}
            </div>
            <div className="text-[11px] text-theme-text-muted mt-0.5 flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${kpis.totalErrors > 0 ? 'bg-rose-500' : 'bg-emerald-400'}`}></span>
              <span>{statusFilter === "errors" ? t('runtime_history.kpis.showingErrorsOnly') : (kpis.totalErrors === 0 ? t('runtime_history.kpis.cleanExecutions') : t('runtime_history.kpis.exceptionsCaught'))}</span>
            </div>
          </div>
          <div className="w-full bg-white/5 h-1 rounded-full overflow-hidden mt-2">
            <div
              className={`h-full rounded-full transition-all duration-500 ${kpis.totalErrors > 0 ? 'bg-rose-500' : 'bg-emerald-400'}`}
              style={{ width: `${kpis.totalErrors > 0 ? Math.min(100, kpis.totalErrors * 10) : 100}%` }}
            ></div>
          </div>
        </div>
      </div>

      {/* CHARTS GRID (Visible in 'overview' and 'charts' tabs) */}
      {(viewTab === "overview" || viewTab === "charts") && (
        <div className="space-y-6">

          {/* Helpful Range Prompt when DB has runs outside selected range */}
          {rawDataset.length > 0 && timeFilteredHistory.length === 0 && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-amber-200">
              <div className="flex items-center gap-2.5">
                <AlertCircle size={18} className="text-amber-400 shrink-0" />
                <span>{t('runtime_history.ui.noRunsInRange', { count: rawDataset.length, range: timeRange })}</span>
              </div>
              <button
                onClick={() => setTimeRange("all")}
                className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-black font-bold rounded-xl transition-all shrink-0 flex items-center gap-1.5 shadow-md"
              >
                <Calendar size={13} /> {t('runtime_history.ui.switchAllTime')}
              </button>
            </div>
          )}

          {/* MAIN ROW: EXECUTION TIME BENCHMARK + ASSET GENERATION VELOCITY */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

            {/* CHART 1: EXECUTION DURATION TREND */}
            <div className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-5 shadow-lg relative flex flex-col justify-between">
              <div className="flex justify-between items-center mb-4 pb-3 border-b border-white/[0.06]">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2">
                    <Clock size={17} className="text-amber-400" />
                    <span>{t('runtime_history.ui.runDurationTrend')}</span>
                  </h3>
                  <p className="text-xs text-theme-text-muted mt-0.5">{t('runtime_history.ui.executionTrendDescription')}</p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono text-[11px]">
                    {t('runtime_history.ui.averageValue', { value: kpis.avgDurationFormatted })}
                  </span>
                </div>
              </div>

              {/* Interactive SVG Chart for Duration */}
              <div className="h-64 w-full relative">
                {chartTrends.length > 0 ? (
                  <PerformanceAreaChart
                    data={chartTrends}
                    avgSec={kpis.avgDurationSec}
                    onSelectRun={handleOpenDetail}
                  />
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-xs text-theme-text-muted italic gap-2 py-4">
                    <Clock size={28} className="opacity-30" />
                    <span>{t('runtime_history.ui.noRunTelemetryForRange', { range: timeRange })}</span>
                    {rawDataset.length > 0 && (
                      <button
                        onClick={() => setTimeRange("all")}
                        className="mt-1 px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[11px] font-medium not-italic transition-all flex items-center gap-1.5"
                      >
                        <Calendar size={12} /> {t('runtime_history.ui.showAllTimeRuns', { count: rawDataset.length })}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* CHART 2: ASSET GENERATION THROUGHPUT */}
            <div className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-5 shadow-lg relative flex flex-col justify-between">
              <div className="flex justify-between items-center mb-4 pb-3 border-b border-white/[0.06]">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2">
                    <TrendingUp size={17} className="text-emerald-400" />
                    <span>{t('runtime_history.ui.assetCreationVelocity')}</span>
                  </h3>
                  <p className="text-xs text-theme-text-muted mt-0.5">
                    {t(chartTrends[0]?.isBucket ? 'runtime_history.ui.assetsPerDay' : 'runtime_history.ui.assetsPerRun')}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-mono text-[11px]">
                    {t('runtime_history.ui.totalAssets', { count: kpis.totalAssets.toLocaleString() })}
                  </span>
                </div>
              </div>

              {/* Interactive SVG Bar Chart for Assets */}
              <div className="h-64 w-full relative">
                {chartTrends.length > 0 ? (
                  <AssetVolumeBarChart
                    data={chartTrends}
                    onSelectRun={handleOpenDetail}
                  />
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-xs text-theme-text-muted italic gap-2 py-4">
                    <Image size={28} className="opacity-30" />
                    <span>{t('runtime_history.ui.noAssetDataForRange', { range: timeRange })}</span>
                    {rawDataset.length > 0 && (
                      <button
                        onClick={() => setTimeRange("all")}
                        className="mt-1 px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-medium not-italic transition-all flex items-center gap-1.5"
                      >
                        <Calendar size={12} /> {t('runtime_history.ui.showAllTimeRuns', { count: rawDataset.length })}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

          </div>

          {/* SECOND ROW: ASSET TYPES DONUT + METADATA SOURCES + STORAGE METERS */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">

            {/* CHART 3: ASSET CATEGORY DONUT */}
            <div
              className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-5 shadow-lg flex flex-col justify-between hover:border-blue-500/30 transition-all cursor-pointer group"
              onClick={() => navigate("/gallery")}
            >
              <div className="flex justify-between items-start mb-2">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2 group-hover:text-blue-400 transition-colors">
                    <PieChart size={17} className="text-blue-400" />
                    <span>{t('runtime_history.ui.assetComposition')}</span>
                    <ChevronRight size={14} className="opacity-0 group-hover:opacity-100 transition-opacity" />
                  </h3>
                  <p className="text-xs text-theme-text-muted mt-0.5">{t('runtime_history.ui.assetCompositionDescription')}</p>
                </div>
              </div>

              <div className="my-auto py-2">
                <AssetDonutChart
                  posters={kpis.posters}
                  titlecards={kpis.titlecards}
                  seasons={kpis.seasons}
                  backgrounds={kpis.backgrounds}
                  collections={kpis.collections}
                  total={kpis.totalAssets}
                />
              </div>

              <div className="pt-3 border-t border-white/[0.06] text-center">
                <span className="text-[11px] text-theme-text-muted group-hover:text-white transition-colors">
                  {t('runtime_history.ui.openGalleryAssets')} →
                </span>
              </div>
            </div>

            {/* CHART 4: PROVIDER METADATA REQUESTS */}
            <div className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-5 shadow-lg flex flex-col justify-between">
              <div className="flex justify-between items-start mb-2">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2">
                    <Globe size={17} className="text-sky-400" />
                    <span>{t('runtime_history.ui.metadataProviders')}</span>
                  </h3>
                  <p className="text-xs text-theme-text-muted mt-0.5">{t('runtime_history.ui.metadataProvidersDescription')}</p>
                </div>
              </div>

              <div className="h-52 w-full my-auto">
                <ProviderStackVisualizer data={providerStats} />
              </div>

              <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-theme-text-muted px-1">
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: THEME.tmdb }}></span>TMDB</span>
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: THEME.tvdb }}></span>TVDB</span>
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: THEME.fanart }}></span>Fanart</span>
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: THEME.other }}></span>{t('runtime_history.ui.otherProvider')}</span>
              </div>
            </div>

            {/* CHART 5: LIBRARY STORAGE FOOTPRINT */}
            <div
              className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-5 shadow-lg flex flex-col justify-between hover:border-cyan-500/30 transition-all cursor-pointer group"
              onClick={() => navigate("/asset-overview")}
            >
              <div className="flex justify-between items-start mb-2">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2 group-hover:text-cyan-400 transition-colors">
                    <HardDrive size={17} className="text-cyan-400" />
                    <span>{t('runtime_history.ui.libraryStorage')}</span>
                    <ChevronRight size={14} className="opacity-0 group-hover:opacity-100 transition-opacity" />
                  </h3>
                  <p className="text-xs text-theme-text-muted mt-0.5">{t('runtime_history.ui.libraryStorageDescription')}</p>
                </div>
              </div>

              <div className="h-52 overflow-y-auto pr-1 my-auto custom-scrollbar space-y-3">
                {folderData.length > 0 ? (
                  folderData.map((f, i) => {
                    const maxFolderSize = folderData[0]?.size || 1;
                    const pct = Math.max(5, Math.min(100, (f.size / maxFolderSize) * 100));
                    return (
                      <div key={i} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-white truncate max-w-[150px]">{f.label}</span>
                          <span className="font-mono text-[11px] text-theme-text-muted">{f.displayValue}</span>
                        </div>
                        <div className="w-full bg-white/[0.06] h-2 rounded-full overflow-hidden">
                          <div
                            className="bg-gradient-to-r from-blue-500 to-cyan-400 h-full rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          ></div>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-xs text-theme-text-muted italic gap-1">
                    <HardDrive size={24} className="opacity-30" />
                    <span>{t('runtime_history.ui.noLibraryStorage')}</span>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-white/[0.06] text-center">
                <span className="text-[11px] text-theme-text-muted group-hover:text-white transition-colors">
                  {t('runtime_history.ui.inspectAssetOverview')} →
                </span>
              </div>
            </div>

          </div>

          {/* THIRD ROW: OVERLAY ENGINE & MEDIA EXPORTS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

            <section className="lg:col-span-2 border-y border-theme py-5" aria-label={t('runtime_history.ui.overlayDatabases')}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h3 className="text-base font-semibold text-theme-text flex items-center gap-2">
                  <Database size={17} className="text-emerald-400" /> {t('runtime_history.ui.overlayDatabases')}
                </h3>
                <a href="#overlay-database-records" className="ml-auto inline-flex items-center gap-2 text-xs text-theme-primary hover:text-theme-text">
                  <Eye size={14} /> {t('runtime_history.ui.browseRecords')}
                </a>
                {overlayDatabaseStats && !overlayDatabaseError && (
                  <span className="text-xs text-theme-muted font-mono">
                    {formatBytes(overlayDatabaseStats.reduce((total, database) => total + database.size_bytes + database.wal_bytes, 0))}
                  </span>
                )}
              </div>
              {overlayDatabaseError ? (
                <p role="status" className="text-sm text-amber-400">{overlayDatabaseError}</p>
              ) : overlayDatabaseStats ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {overlayDatabaseStats.map(database => {
                    const dbDisplayName = t(`runtime_history.dbBrowser.databases.${database.filename}`, { defaultValue: database.name });
                    return (
                      <div
                        key={database.filename}
                        className="min-w-0 rounded-xl border border-white/[0.07] bg-black/25 p-4 flex flex-col justify-between gap-3"
                      >
                        <div>
                          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
                            <h4 className="text-sm font-semibold text-theme-text">{dbDisplayName}</h4>
                            <span className="font-mono text-xs text-theme-muted">{formatBytes(database.size_bytes + database.wal_bytes)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mb-3">
                            <span className="text-xs text-theme-muted font-mono break-all">{database.filename}</span>
                            {database.exists && database.tables?.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleBrowseDatabase(database.filename, database.tables[0].name)}
                                className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] font-medium text-theme-text hover:border-theme-primary hover:text-theme-primary transition-colors shrink-0"
                              >
                                <Eye size={11} /> {t('runtime_history.ui.browseTable')}
                              </button>
                            )}
                          </div>
                          {database.error ? (
                            <p className="text-xs text-amber-400 break-words">{database.error}</p>
                          ) : !database.exists ? (
                            <p className="text-xs text-theme-muted">{t('runtime_history.ui.notCreatedYet')}</p>
                          ) : (
                            <div className="space-y-2.5">
                              {database.tables.map(table => {
                                const tableKey = database.filename === 'imdb_dataset.db' && table.name === 'episodes' ? 'imdb_episodes' : table.name;
                                const tableLabel = t(`runtime_history.dbBrowser.tables.${tableKey}`, { defaultValue: table.name.replaceAll('_', ' ') });
                                return (
                                  <div key={table.name}>
                                    <button
                                      type="button"
                                      onClick={() => handleBrowseDatabase(database.filename, table.name)}
                                      className="w-full flex justify-between items-baseline gap-3 text-xs text-left rounded-md px-1.5 py-0.5 -mx-1.5 hover:bg-white/[0.05] hover:text-theme-primary transition-colors group"
                                    >
                                      <span className="text-theme-text group-hover:text-theme-primary break-all">{tableLabel}</span>
                                      <span className="font-mono font-semibold tabular-nums text-theme-text shrink-0">{table.records.toLocaleString()}</span>
                                    </button>
                                    {(table.valid !== undefined || table.shows !== undefined || ['status', 'server_type', 'asset_type', 'category', 'type', 'mode'].some(g => table[g])) && (
                                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-theme-muted mt-0.5">
                                        {table.valid !== undefined && <span>{t('runtime_history.ui.validExpiredCounts', { valid: table.valid.toLocaleString(), expired: table.expired.toLocaleString() })}</span>}
                                        {table.shows !== undefined && <span>{t('runtime_history.ui.showsCount', { count: table.shows.toLocaleString() })}</span>}
                                        {['status', 'server_type', 'asset_type', 'category', 'type', 'mode'].map(group => table[group] && (
                                          <span key={group} className="break-words">
                                            {Object.entries(table[group]).map(([label, count]) => `${label || 'unknown'}: ${count.toLocaleString()}`).join(' / ')}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                        {database.exists && !database.error && (
                          <div className="pt-2 border-t border-white/[0.06] space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="text-theme-muted">{t('runtime_history.ui.totalRecords')}</span>
                              <span className="font-mono font-semibold text-theme-text">{database.total_records.toLocaleString()}</span>
                            </div>
                            {database.wal_bytes > 0 && <div className="text-[11px] text-theme-muted">{t('runtime_history.ui.walSize', { value: formatBytes(database.wal_bytes) })}</div>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : <p role="status" className="text-sm text-theme-muted">{t('runtime_history.ui.loadingDatabaseStats')}</p>}
            </section>

            <OverlayDatabaseBrowser databases={overlayDatabaseStats} selectedTarget={selectedDbTarget} />

            {/* Overlay Cache Resources */}
            <div
              className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-5 shadow-lg flex flex-col justify-between hover:border-amber-500/30 transition-all cursor-pointer group"
              onClick={() => navigate("/assets-manager")}
            >
              <div className="flex justify-between items-center mb-3">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2 group-hover:text-amber-400 transition-colors">
                    <FileType size={17} className="text-amber-400" />
                    <span>{t('runtime_history.ui.overlayEngineAssets')}</span>
                    <ChevronRight size={14} className="opacity-0 group-hover:opacity-100 transition-opacity" />
                  </h3>
                  <p className="text-xs text-theme-text-muted mt-0.5">{t('runtime_history.ui.overlayAssetsDescription')}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 my-2">
                {overlayStats.map((stat, i) => (
                  <div key={i} className="bg-black/30 p-3.5 rounded-xl border border-white/[0.06] flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="p-2 rounded-lg bg-amber-500/10 text-amber-400">
                        {stat.type === 'font' ? <FileType size={18} /> : <FileImage size={18} />}
                      </div>
                      <div>
                        <div className="text-xs font-semibold text-white">{stat.labelKey ? t(stat.labelKey) : stat.label}</div>
                        <div className="text-[10px] text-theme-text-muted">{formatBytes(stat.size)}</div>
                      </div>
                    </div>
                    <div className="text-xl font-bold font-mono text-white">{stat.value}</div>
                  </div>
                ))}
                {overlayStats.length === 0 && (
                  <div className="col-span-2 text-center text-xs text-theme-text-muted py-4">{t('runtime_history.ui.noOverlayAssets')}</div>
                )}
              </div>

              <div className="pt-2 text-center">
                <span className="text-[11px] text-theme-text-muted group-hover:text-white transition-colors">
                  {t('runtime_history.ui.manageOverlayAssets')} →
                </span>
              </div>
            </div>

            {/* Media Server Export Telemetry */}
            <div className="bg-theme-card/80 backdrop-blur-md rounded-2xl border border-white/[0.07] p-5 shadow-lg flex flex-col justify-between">
              <div className="flex justify-between items-center mb-3">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2">
                    <Database size={17} className="text-emerald-400" />
                    <span>{t('runtime_history.ui.mediaServerExportTelemetry')}</span>
                  </h3>
                  <p className="text-xs text-theme-text-muted mt-0.5">{t('runtime_history.ui.mediaServerExportDescription')}</p>
                </div>
              </div>

              {exportStats ? (
                <div className="grid grid-cols-3 gap-3 my-2">
                  <div className="bg-black/30 p-3 rounded-xl border border-white/[0.06] text-center">
                    <div className="text-lg font-bold font-mono text-amber-400">{exportStats.total_runs || 0}</div>
                    <div className="text-[10px] text-theme-text-muted uppercase tracking-wider mt-0.5">{t('runtime_history.ui.totalExports')}</div>
                  </div>
                  <div className="bg-black/30 p-3 rounded-xl border border-white/[0.06] text-center">
                    <div className="text-lg font-bold font-mono text-blue-400">{(exportStats.total_library_records || 0).toLocaleString()}</div>
                    <div className="text-[10px] text-theme-text-muted uppercase tracking-wider mt-0.5">{t('runtime_history.ui.libraryRecords')}</div>
                  </div>
                  <div className="bg-black/30 p-3 rounded-xl border border-white/[0.06] text-center">
                    <div className="text-lg font-bold font-mono text-emerald-400">{(exportStats.total_episode_records || 0).toLocaleString()}</div>
                    <div className="text-[10px] text-theme-text-muted uppercase tracking-wider mt-0.5">{t('runtime_history.ui.episodes')}</div>
                  </div>
                </div>
              ) : (
                <div className="text-center text-xs text-theme-text-muted py-6">
                  {t('runtime_history.ui.noExportStats')}
                </div>
              )}

              <div className="pt-2 text-center">
                <span className="text-[11px] text-theme-text-muted">
                  {t('runtime_history.ui.latestExport')}: {exportStats?.latest_run ? new Date(exportStats.latest_run).toLocaleString() : t('runtime_history.ui.never')}
                </span>
              </div>
            </div>

          </div>

        </div>
      )}

      {/* EXECUTION LOG TABLE (Visible in 'overview' and 'table' tabs) */}
      {(viewTab === "overview" || viewTab === "table") && (
        <div ref={tableSectionRef} className="bg-theme-card/85 backdrop-blur-md rounded-2xl border border-white/[0.08] shadow-xl overflow-hidden space-y-0">

          {/* Table Header Controls */}
          <div className="p-4 border-b border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-3 bg-black/20">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <ListIcon size={17} className="text-amber-400" />
                <span>{t('runtime_history.ui.executionRecords')}</span>
              </h3>
              <span className="px-2 py-0.5 text-xs rounded-full bg-white/10 text-white font-mono font-medium">
                {tableEntries.length}
              </span>
            </div>

            {/* Search & Mode Filters */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Search Bar */}
              <div className="relative min-w-[200px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-theme-text-muted pointer-events-none" />
                <input
                  type="text"
                  placeholder={t('runtime_history.ui.searchRunsPlaceholder')}
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(0);
                  }}
                  className="w-full bg-black/40 border border-white/[0.08] rounded-xl pl-9 pr-3 py-1.5 text-xs text-white placeholder-theme-text-muted focus:outline-none focus:border-amber-500/50 transition-colors"
                />
                {searchQuery && (
                  <button onClick={() => setSearchQuery("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-text-muted hover:text-white">
                    <X size={12} />
                  </button>
                )}
              </div>

              {/* Mode Filter */}
              <select
                value={modeFilter}
                onChange={(e) => {
                  setModeFilter(e.target.value);
                  setCurrentPage(0);
                }}
                className="bg-black/40 border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500/50"
              >
                <option value="all">{t('runtime_history.ui.allModes')}</option>
                {availableModes.map(modeOption => (
                  <option key={modeOption} value={modeOption}>
                    {t(`runtime_history.ui.${modeOption === 'dynamic_overlays' ? 'dynamicOverlays' : modeOption}`, { defaultValue: modeOption })}
                  </option>
                ))}
              </select>

              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(0);
                }}
                className="bg-black/40 border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500/50"
              >
                <option value="all">{t('runtime_history.ui.allStatuses')}</option>
                <option value="success">{t('runtime_history.ui.successOnly')}</option>
                <option value="errors">{t('runtime_history.ui.withErrors')}</option>
              </select>

              {/* Assets Filter */}
              <select
                value={assetFilter}
                onChange={(e) => {
                  setAssetFilter(e.target.value);
                  setCurrentPage(0);
                }}
                className="bg-black/40 border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500/50"
              >
                <option value="all">{t('runtime_history.ui.allAssetCounts')}</option>
                <option value="with_assets">{t('runtime_history.ui.createdAssetsFilter')}</option>
                <option value="no_assets">{t('runtime_history.ui.zeroAssetsFilter')}</option>
              </select>

              {/* Sort By */}
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value);
                  setCurrentPage(0);
                }}
                className="bg-black/40 border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500/50"
              >
                <option value="date_desc">{t('runtime_history.ui.newestFirst')}</option>
                <option value="date_asc">{t('runtime_history.ui.oldestFirst')}</option>
                <option value="duration_desc">{t('runtime_history.ui.longestDuration')}</option>
                <option value="duration_asc">{t('runtime_history.ui.shortestDuration')}</option>
                <option value="assets_desc">{t('runtime_history.ui.mostAssets')}</option>
                <option value="errors_desc">{t('runtime_history.ui.mostErrors')}</option>
              </select>

              {/* Page size */}
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(0);
                }}
                className="bg-black/40 border border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-theme-text-muted focus:outline-none"
              >
                <option value={10}>{t('runtime_history.ui.perPage', { count: 10 })}</option>
                <option value={15}>{t('runtime_history.ui.perPage', { count: 15 })}</option>
                <option value={25}>{t('runtime_history.ui.perPage', { count: 25 })}</option>
                <option value={50}>{t('runtime_history.ui.perPage', { count: 50 })}</option>
              </select>
            </div>
          </div>

          {/* Active Filter Pills Bar */}
          {(statusFilter !== "all" || assetFilter !== "all" || modeFilter !== "all" || searchQuery || sortBy !== "date_desc") && (
            <div className="px-4 py-2 bg-amber-500/5 border-b border-white/[0.06] flex flex-wrap items-center gap-2 text-xs">
              <span className="text-theme-text-muted text-[11px] font-semibold uppercase">{t('runtime_history.ui.activeFilters')}</span>
              {statusFilter !== "all" && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px]">
                  {t('runtime_history.ui.statusFilterLabel')} {t(statusFilter === "success" ? 'runtime_history.ui.successOnly' : 'runtime_history.ui.withErrors')}
                  <button onClick={() => setStatusFilter("all")} className="hover:text-white"><X size={11} /></button>
                </span>
              )}
              {assetFilter !== "all" && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[11px]">
                  {t('runtime_history.ui.assetsFilterLabel')} {t(assetFilter === "with_assets" ? 'runtime_history.ui.createdAssetsFilter' : 'runtime_history.ui.zeroAssetsFilter')}
                  <button onClick={() => setAssetFilter("all")} className="hover:text-white"><X size={11} /></button>
                </span>
              )}
              {modeFilter !== "all" && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[11px]">
                  {t('runtime_history.ui.modeFilterLabel')} {t(`runtime_history.ui.${modeFilter === 'dynamic_overlays' ? 'dynamicOverlays' : modeFilter}`, { defaultValue: modeFilter })}
                  <button onClick={() => setModeFilter("all")} className="hover:text-white"><X size={11} /></button>
                </span>
              )}
              {searchQuery && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 text-white border border-white/20 text-[11px]">
                  {t('runtime_history.ui.searchFilterLabel')} "{searchQuery}"
                  <button onClick={() => setSearchQuery("")} className="hover:text-rose-400"><X size={11} /></button>
                </span>
              )}
              {sortBy !== "date_desc" && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px]">
                  {t('runtime_history.ui.sortFilterLabel')} {t(sortBy === 'duration_desc' ? 'runtime_history.ui.longestDuration' : sortBy === 'assets_desc' ? 'runtime_history.ui.mostAssets' : `runtime_history.ui.${sortBy}`, { defaultValue: sortBy })}
                  <button onClick={() => setSortBy("date_desc")} className="hover:text-white"><X size={11} /></button>
                </span>
              )}
              <button
                onClick={() => {
                  setStatusFilter("all");
                  setAssetFilter("all");
                  setModeFilter("all");
                  setSearchQuery("");
                  setSortBy("date_desc");
                }}
                className="text-[11px] text-amber-400 hover:text-amber-300 underline font-medium ml-auto"
              >
                {t('runtime_history.ui.clearAllFilters')}
              </button>
            </div>
          )}

          {/* Table Container */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-black/30 border-b border-white/[0.06] text-theme-text-muted uppercase tracking-wider text-[10px] font-semibold">
                  <th className="px-4 py-3 w-10 text-center">{t('runtime_history.ui.status')}</th>
                  <th className="px-4 py-3">{t('runtime_history.ui.runIdMode')}</th>
                  <th className="px-4 py-3">{t('runtime_history.ui.startTime')}</th>
                  <th className="px-4 py-3">{t('runtime_history.ui.duration')}</th>
                  <th className="px-4 py-3 text-right">{t('runtime_history.ui.assetsCreated')}</th>
                  <th className="px-4 py-3 text-center">{t('runtime_history.ui.breakdown')}</th>
                  <th className="px-4 py-3 text-center">{t('runtime_history.ui.errors')}</th>
                  <th className="px-4 py-3">{t('runtime_history.ui.logFile')}</th>
                  <th className="px-4 py-3 text-right">{t('runtime_history.ui.action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {paginatedEntries.length > 0 ? (
                  paginatedEntries.map((entry) => {
                    const hasError = (entry.errors || 0) > 0;
                    const modeStyle = MODE_STYLES[entry.mode?.toLowerCase()] || MODE_STYLES.default;
                    const relativeTime = formatRelativeTime(entry.start_time || entry.timestamp);
                    const dateObj = parseRuntimeDate(entry.start_time || entry.timestamp);
                    const formattedDate = dateObj ? dateObj.toLocaleString() : (entry.start_time || entry.timestamp || '-');

                    return (
                      <tr
                        key={entry.id}
                        onClick={() => handleOpenDetail(entry)}
                        className="hover:bg-white/[0.04] transition-colors cursor-pointer group"
                      >
                        {/* Status Icon */}
                        <td className="px-4 py-3 text-center">
                          {hasError ? (
                            <span className="inline-flex p-1 rounded-full bg-rose-500/15 text-rose-400" title={t('runtime_history.ui.errorCount', { count: entry.errors })}>
                              <AlertCircle size={14} />
                            </span>
                          ) : (
                            <span className="inline-flex p-1 rounded-full bg-emerald-500/15 text-emerald-400" title={t('runtime_history.ui.completedCleanly')}>
                              <CheckCircle2 size={14} />
                            </span>
                          )}
                        </td>

                        {/* Run ID & Mode */}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-white font-bold text-xs">#{entry.id}</span>
                            <span className={`px-2 py-0.5 rounded-md text-[10px] uppercase font-semibold border ${modeStyle.bg} ${modeStyle.text} ${modeStyle.border}`}>
                              {entry.mode || 'normal'}
                            </span>
                          </div>
                        </td>

                        {/* Start Time */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-medium text-white">{relativeTime}</div>
                          <div className="text-[10px] text-theme-text-muted font-mono">{formattedDate}</div>
                        </td>

                        {/* Duration */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-mono text-white font-medium">
                            <Clock size={12} className="text-theme-text-muted" />
                            {entry.runtime_formatted || formatDuration(entry.runtime_seconds)}
                          </div>
                        </td>

                        {/* Assets Created */}
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <span className={`font-mono font-bold text-sm ${entry.total_images > 0 ? 'text-emerald-400' : 'text-theme-text-muted'}`}>
                            {entry.total_images || 0}
                          </span>
                        </td>

                        {/* Breakdown preview */}
                        <td className="px-4 py-3 text-center whitespace-nowrap">
                          <span className="text-[10px] font-mono text-theme-text-muted bg-black/25 px-2 py-0.5 rounded-md border border-white/[0.04]">
                            {entry.posters || 0}P · {entry.titlecards || 0}T · {entry.seasons || 0}S · {entry.backgrounds || 0}B{(entry.collections || 0) > 0 ? ` · ${entry.collections}C` : ''}
                          </span>
                        </td>

                        {/* Errors */}
                        <td className="px-4 py-3 text-center whitespace-nowrap">
                          {hasError ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                              {entry.errors}
                            </span>
                          ) : (
                            <span className="text-emerald-400/80 font-mono text-xs">0</span>
                          )}
                        </td>

                        {/* Log File */}
                        <td className="px-4 py-3 max-w-[180px] truncate" title={entry.log_file}>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] text-theme-text-muted truncate">
                              {entry.log_file ? entry.log_file.split(/[\/\\]/).pop() : '-'}
                            </span>
                            {entry.log_file && (
                              <button
                                onClick={(e) => handleCopyLog(entry.log_file, e)}
                                className="opacity-0 group-hover:opacity-100 p-1 hover:text-white transition-opacity text-theme-text-muted"
                                title={t('runtime_history.ui.copyLogPath')}
                              >
                                {copiedLogId === entry.log_file ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                              </button>
                            )}
                          </div>
                        </td>

                        {/* Action: Inspect */}
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenDetail(entry);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-amber-500 hover:text-black transition-all text-xs font-medium inline-flex items-center gap-1 text-white border border-white/[0.08]"
                          >
                            <Eye size={12} />
                            <span>{t('runtime_history.ui.inspect')}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-theme-text-muted italic">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <ListIcon size={28} className="opacity-30" />
                        <span>{t('runtime_history.ui.noRecordsMatch')}</span>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Table Footer with Pagination */}
          <div className="p-3.5 bg-black/25 border-t border-white/[0.06] flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-theme-text-muted">
            <div>
              {t('runtime_history.ui.showingRuns', { from: tableEntries.length === 0 ? 0 : currentPage * pageSize + 1, to: Math.min((currentPage + 1) * pageSize, tableEntries.length), count: tableEntries.length })}
            </div>
            <div className="flex items-center gap-2">
              <button
                disabled={currentPage === 0}
                onClick={() => setCurrentPage(p => Math.max(0, p - 1))}
                className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/[0.08] hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent text-white transition-colors"
              >
                {t('runtime_history.ui.previous')}
              </button>
              <span className="font-mono px-2 text-white">
                {t('runtime_history.ui.pageOf', { page: currentPage + 1, pages: Math.max(1, Math.ceil(tableEntries.length / pageSize)) })}
              </span>
              <button
                disabled={(currentPage + 1) * pageSize >= tableEntries.length}
                onClick={() => setCurrentPage(p => p + 1)}
                className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/[0.08] hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent text-white transition-colors"
              >
                {t('runtime_history.ui.next')}
              </button>
            </div>
          </div>

        </div>
      )}

      {/* TRACEARR RUN DETAIL INSPECTOR MODAL */}
      {showDetailModal && selectedEntry && (
        <div
          className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn"
          onClick={() => setShowDetailModal(false)}
        >
          <div
            className="app-dialog-panel bg-[#181a20] border border-white/10 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-white/[0.08] bg-black/30 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-xl ${(selectedEntry.errors || 0) > 0 ? 'bg-rose-500/20 text-rose-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                  {(selectedEntry.errors || 0) > 0 ? <AlertCircle size={20} /> : <CheckCircle2 size={20} />}
                </div>
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-lg font-bold text-white">{t('runtime_history.ui.executionNumber', { id: selectedEntry.id })}</h2>
                    {(() => {
                      const modalModeStyle = MODE_STYLES[selectedEntry.mode?.toLowerCase()] || MODE_STYLES.default;
                      return (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] uppercase font-bold border ${modalModeStyle.bg} ${modalModeStyle.border} ${modalModeStyle.text}`}>
                          {selectedEntry.mode || 'normal'}
                        </span>
                      );
                    })()}
                    <span className={`px-2 py-0.5 rounded-md text-[10px] uppercase font-bold border ${(selectedEntry.errors || 0) > 0 ? 'bg-rose-500/15 border-rose-500/30 text-rose-400' : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'}`}>
                      {(selectedEntry.errors || 0) > 0 ? t('runtime_history.ui.errorCount', { count: selectedEntry.errors }) : t('runtime_history.ui.success')}
                    </span>
                  </div>
                  <div className="text-xs text-theme-text-muted mt-0.5 font-mono">
                    {(parseRuntimeDate(selectedEntry.start_time || selectedEntry.timestamp) || new Date()).toLocaleString()} • {t('runtime_history.ui.durationValue', { value: selectedEntry.runtime_formatted || formatDuration(selectedEntry.runtime_seconds) })}
                  </div>
                </div>
              </div>

              {/* Close Button */}
              <button
                onClick={() => setShowDetailModal(false)}
                className="p-2 rounded-xl text-theme-text-muted hover:text-white hover:bg-white/10 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Tabs */}
            <div className="px-6 border-b border-white/[0.08] bg-black/15 flex gap-4 text-xs">
              <button
                onClick={() => setActiveModalTab("telemetry")}
                className={`py-3 font-semibold border-b-2 transition-colors flex items-center gap-2 ${
                  activeModalTab === "telemetry"
                    ? 'border-amber-500 text-amber-400'
                    : 'border-transparent text-theme-text-muted hover:text-white'
                }`}
              >
                <Activity size={14} /> {t('runtime_history.ui.telemetryDiagnostics')}
              </button>
              <button
                onClick={() => setActiveModalTab("assets")}
                className={`py-3 font-semibold border-b-2 transition-colors flex items-center gap-2 ${
                  activeModalTab === "assets"
                    ? 'border-amber-500 text-amber-400'
                    : 'border-transparent text-theme-text-muted hover:text-white'
                }`}
              >
                <Image size={14} /> {t('runtime_history.ui.createdAssetsCount', { count: loadingRunAssets ? (selectedEntry.total_images || 0) : runAssets.length })}
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 custom-scrollbar">

              {activeModalTab === "telemetry" && (
                <>
                  {/* Top 4 stat tiles */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    <div className="bg-black/30 p-3.5 rounded-xl border border-white/[0.06]">
                      <div className="text-[11px] text-theme-text-muted uppercase font-semibold">{t('runtime_history.ui.totalRuntime')}</div>
                      <div className="text-xl font-bold font-mono text-amber-400 mt-1">
                        {selectedEntry.runtime_formatted || formatDuration(selectedEntry.runtime_seconds)}
                      </div>
                      <div className="text-[10px] text-theme-text-muted mt-0.5">{t('runtime_history.ui.secondsTotal', { count: selectedEntry.runtime_seconds || 0 })}</div>
                    </div>

                    <div className="bg-black/30 p-3.5 rounded-xl border border-white/[0.06]">
                      <div className="text-[11px] text-theme-text-muted uppercase font-semibold">{t('runtime_history.ui.imagesCreated')}</div>
                      <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
                        {selectedEntry.total_images || 0}
                      </div>
                      <div className="text-[10px] text-theme-text-muted mt-0.5">{t('runtime_history.ui.postersCardsSeasons')}</div>
                    </div>

                    <div className="bg-black/30 p-3.5 rounded-xl border border-white/[0.06]">
                      <div className="text-[11px] text-theme-text-muted uppercase font-semibold">{t('runtime_history.ui.exceptions')}</div>
                      <div className={`text-xl font-bold font-mono mt-1 ${(selectedEntry.errors || 0) > 0 ? 'text-rose-400' : 'text-gray-400'}`}>
                        {selectedEntry.errors || 0}
                      </div>
                      <div className="text-[10px] text-theme-text-muted mt-0.5">{t('runtime_history.ui.reportedErrorCount')}</div>
                    </div>

                    <div className="bg-black/30 p-3.5 rounded-xl border border-white/[0.06]">
                      <div className="text-[11px] text-theme-text-muted uppercase font-semibold">{t('runtime_history.ui.spaceSaved')}</div>
                      <div className="text-xl font-bold font-mono text-sky-400 mt-1">
                        {formatSpaceSaved(selectedEntry.space_saved)}
                      </div>
                      <div className="text-[10px] text-theme-text-muted mt-0.5">{t('runtime_history.ui.imageCompressionGains')}</div>
                    </div>
                  </div>

                  {/* Asset Format Breakdown Grid */}
                  <div>
                    <h4 className="text-xs font-bold text-theme-text-muted uppercase tracking-wider mb-3">{t('runtime_history.ui.assetFormatBreakdown')}</h4>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      {[
                        { label: t('runtime_history.ui.posters'), value: selectedEntry.posters || 0, color: 'text-blue-400', icon: Image },
                        { label: t('runtime_history.ui.titleCards'), value: selectedEntry.titlecards || 0, color: 'text-purple-400', icon: Layers },
                        { label: t('runtime_history.ui.seasons'), value: selectedEntry.seasons || 0, color: 'text-emerald-400', icon: Folder },
                        { label: t('runtime_history.ui.backgrounds'), value: selectedEntry.backgrounds || 0, color: 'text-gray-300', icon: Box },
                        { label: t('runtime_history.ui.collections'), value: selectedEntry.collections || 0, color: 'text-amber-400', icon: FileImage },
                      ].map((item, i) => (
                        <div key={i} className="bg-black/30 p-3 rounded-xl border border-white/[0.06] flex items-center justify-between">
                          <div>
                            <div className="text-[10px] text-theme-text-muted uppercase font-semibold">{item.label}</div>
                            <div className={`text-lg font-bold font-mono mt-0.5 ${item.color}`}>{item.value}</div>
                          </div>
                          <item.icon size={18} className="opacity-30" />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Telemetry Tags */}
                  <div>
                    <h4 className="text-xs font-bold text-theme-text-muted uppercase tracking-wider mb-3">{t('runtime_history.ui.advancedEngineTelemetry')}</h4>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 text-xs">
                      <div className="bg-black/30 p-2.5 rounded-xl border border-white/[0.06] flex justify-between gap-2">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.fallbacksTriggered')}</span>
                        <span className="font-mono font-bold text-white">{selectedEntry.fallbacks || 0}</span>
                      </div>
                      <div className="bg-black/30 p-2.5 rounded-xl border border-white/[0.06] flex justify-between gap-2">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.textlessPosters')}</span>
                        <span className="font-mono font-bold text-white">{selectedEntry.textless || 0}</span>
                      </div>
                      <div className="bg-black/30 p-2.5 rounded-xl border border-white/[0.06] flex justify-between gap-2">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.truncated')}</span>
                        <span className="font-mono font-bold text-white">{selectedEntry.truncated || 0}</span>
                      </div>
                      <div className="bg-black/30 p-2.5 rounded-xl border border-white/[0.06] flex justify-between gap-2">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.tbaEpisodesSkipped')}</span>
                        <span className="font-mono font-bold text-white">{selectedEntry.tba_skipped || 0}</span>
                      </div>
                      <div className="bg-black/30 p-2.5 rounded-xl border border-white/[0.06] flex justify-between gap-2">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.japChineseSkipped')}</span>
                        <span className="font-mono font-bold text-white">{selectedEntry.jap_chines_skipped || 0}</span>
                      </div>
                      <div className="bg-black/30 p-2.5 rounded-xl border border-white/[0.06] flex justify-between gap-2">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.clearedItems')}</span>
                        <span className="font-mono font-bold text-white">{selectedEntry.images_cleared || 0}</span>
                      </div>
                      <div className="bg-black/30 p-2.5 rounded-xl border border-white/[0.06] flex justify-between gap-2">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.foldersCleared')}</span>
                        <span className="font-mono font-bold text-white">{selectedEntry.folders_cleared || 0}</span>
                      </div>
                    </div>
                  </div>

                  {/* System & Logs */}
                  <div className="bg-black/30 rounded-xl border border-white/[0.06] p-4 space-y-2 text-xs">
                    <h4 className="font-bold text-theme-text-muted uppercase tracking-wider text-[11px] mb-2">{t('runtime_history.ui.environmentLogDetails')}</h4>
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.engineVersion')}</span>
                        <span className="font-mono text-white font-medium">{selectedEntry.script_version || t('runtime_history.ui.unknown')}</span>
                      </div>
                      <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.imageMagickLibrary')}</span>
                        <span className="font-mono text-white font-medium">{selectedEntry.im_version || t('runtime_history.ui.unknown')}</span>
                      </div>
                      <div className="flex items-center justify-between py-1">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.executionLogFile')}</span>
                        <div className="flex items-center gap-2 max-w-[450px]">
                          <span className="font-mono text-white truncate text-[11px]">{selectedEntry.log_file || t('runtime_history.ui.unknown')}</span>
                          {selectedEntry.log_file && (
                            <button
                              onClick={() => handleCopyLog(selectedEntry.log_file)}
                              className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white transition-colors text-[10px] flex items-center gap-1 shrink-0"
                            >
                              <Copy size={11} /> {t('runtime_history.ui.copy')}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {activeModalTab === "assets" && (
                <div>
                  {loadingRunAssets ? (
                    <div className="flex justify-center p-12">
                      <Loader2 size={28} className="animate-spin text-amber-400" />
                    </div>
                  ) : runAssets.length > 0 ? (
                    <div className="space-y-2.5">
                      <div className="text-xs text-theme-text-muted mb-2">
                        {t('runtime_history.ui.displayingAssetChoices', { count: runAssets.length })}
                      </div>
                      <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden bg-black/30">
                        {runAssets.map((asset, idx) => {
                          const isLandscape = /episode|title\s*card|background|backdrop|fanart/i.test(asset.Type || "");
                          const thumbFrameClass = isLandscape ? "w-24 aspect-video" : "w-10 h-14";
                          const rawDownloadSource = typeof asset.DownloadSource === "string" ? asset.DownloadSource.trim() : "";
                          const isDirectMediaServerUrl = /\/library\/metadata\/|\/Items\/[^/]+\/Images\//i.test(rawDownloadSource);
                          const previewSrc =
                            asset.thumbnail_url ||
                            (asset.poster_url ? `/api/thumbnail?path=${encodeURIComponent(asset.poster_url)}` : "") ||
                            (rawDownloadSource.startsWith("https://") && !isDirectMediaServerUrl ? rawDownloadSource : "");
                          return (
                          <div key={idx} className="p-3 flex items-center justify-between hover:bg-white/[0.03] transition-colors text-xs gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              {previewSrc ? (
                                <img
                                  src={previewSrc}
                                  alt={asset.Title || t('runtime_history.ui.asset')}
                                  className={`${thumbFrameClass} rounded-md object-cover border border-white/10 shadow-md bg-black/40 flex-shrink-0`}
                                  loading="lazy"
                                  decoding="async"
                                  onError={(e) => {
                                    e.target.style.display = 'none';
                                    if (e.target.nextElementSibling) e.target.nextElementSibling.style.display = 'flex';
                                  }}
                                />
                              ) : null}
                              <div
                                className={`${thumbFrameClass} items-center justify-center rounded-md bg-blue-500/10 text-blue-400 flex-shrink-0 ${
                                  previewSrc ? 'hidden' : 'flex'
                                }`}
                              >
                                <Image size={18} />
                              </div>
                              <div className="min-w-0">
                                <div className="font-bold text-white text-sm truncate max-w-md">{asset.Title || t('runtime_history.ui.untitled')}</div>
                                <div className="text-[11px] text-theme-text-muted flex flex-wrap items-center gap-2 mt-0.5">
                                  <span>{asset.LibraryName || asset.Rootfolder}</span>
                                  <span>•</span>
                                  <span className="capitalize">{asset.Type || "poster"}</span>
                                  {asset.DownloadSource && (
                                    <>
                                      <span>•</span>
                                      {asset.DownloadSource.startsWith('http') ? (
                                        <a
                                          href={asset.DownloadSource}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-amber-400 hover:text-amber-300 font-medium truncate max-w-xs hover:underline"
                                          title={asset.DownloadSource}
                                        >
                                          {t('runtime_history.ui.sourceLink')}
                                        </a>
                                      ) : (
                                        <span className="text-amber-400 font-medium truncate max-w-xs">{asset.DownloadSource}</span>
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="text-right flex-shrink-0">
                              <span className="font-mono text-[10px] text-theme-text-muted">
                                {(parseRuntimeDate(asset.display_timestamp || asset.created_at || asset.updated_at)?.toLocaleString()) || asset.display_timestamp || asset.created_at || asset.updated_at}
                              </span>
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-theme-text-muted italic space-y-3">
                      <Image size={32} className="mx-auto opacity-30" />
                      <div>{t('runtime_history.ui.noImageRecordsForRun')}</div>
                      <div className="text-xs text-theme-text-muted/70">
                        {t('runtime_history.ui.totalImagesGenerated', { count: selectedEntry.total_images || 0 })}
                      </div>
                      <div className="pt-2 not-italic">
                        <button
                          onClick={() => handleOpenDetail(selectedEntry, true)}
                          className="px-3.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-medium transition-colors inline-flex items-center gap-1.5"
                        >
                          <RefreshCw size={12} /> {t('runtime_history.ui.retryExtendedWindow')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

            </div>
          </div>
        </div>
      )}

      {/* PRUNE / HISTORY CLEANUP MODAL */}
      {showPruneModal && (
        <div
          className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn"
          onClick={() => setShowPruneModal(false)}
        >
          <div
            className="app-dialog-panel bg-[#181a20] border border-white/10 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30">
                <Trash2 size={20} />
              </div>
              <h3 className="text-base font-bold text-white">{t('runtime_history.ui.cleanRuntimeHistory')}</h3>
            </div>

            <p className="text-xs text-theme-text-muted leading-relaxed">
              {t('runtime_history.ui.pruneDescription')}
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white">{t('runtime_history.ui.retentionPeriod')}</label>
              <select
                value={pruneDays}
                onChange={(e) => setPruneDays(Number(e.target.value))}
                className="w-full bg-black/40 border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500/50"
              >
                <option value={30}>{t('runtime_history.ui.keepDays', { count: 30 })}</option>
                <option value={60}>{t('runtime_history.ui.keepDays', { count: 60 })}</option>
                <option value={90}>{t('runtime_history.ui.keepDays', { count: 90 })}</option>
                <option value={180}>{t('runtime_history.ui.keepDays', { count: 180 })}</option>
                <option value={365}>{t('runtime_history.ui.keepYear')}</option>
              </select>
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-white/[0.06]">
              <button
                onClick={() => setShowPruneModal(false)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-medium transition-colors"
              >
                {t('runtime_history.ui.cancel')}
              </button>
              <button
                disabled={isPruning}
                onClick={handlePruneHistory}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold shadow-lg shadow-rose-500/25 transition-all flex items-center gap-1.5 disabled:opacity-50"
              >
                {isPruning ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                <span>{t('runtime_history.ui.pruneRecords')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

// --- SUB-COMPONENTS: HIGH-PERFORMANCE SVG VISUALIZERS ---

/**
 * Interactive SVG Area / Column Performance Chart
 */
const PerformanceAreaChart = ({ data, avgSec, onSelectRun }) => {
  const { t } = useTranslation();
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const containerRef = useRef(null);

  if (!data || data.length === 0) return null;

  const maxVal = Math.max(...data.map(d => d.runtimeSec), avgSec, 60);

  return (
    <div
      ref={containerRef}
      className="w-full h-full relative select-none flex flex-col justify-between"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      {/* Background Grid Lines & Average Benchmark Line */}
      <div className="absolute inset-0 pointer-events-none flex flex-col justify-between pb-6 pl-8">
        {[1, 0.75, 0.5, 0.25, 0].map((ratio, i) => (
          <div key={i} className="w-full border-b border-white/[0.04] relative">
            <span className="absolute -left-8 -top-2 text-[9px] font-mono text-theme-text-muted/60">
              {formatDuration(Math.round(maxVal * ratio))}
            </span>
          </div>
        ))}

        {/* Benchmark Dashed Line for Average */}
        {avgSec > 0 && (
          <div
            className="absolute left-8 right-0 border-b border-dashed border-amber-500/60 pointer-events-none z-10"
            style={{ bottom: `${Math.max(10, Math.min(95, (avgSec / maxVal) * 100))}%` }}
          >
            <span className="absolute -top-3.5 right-2 text-[9px] font-mono text-amber-400 bg-black/60 px-1 rounded">
              {t('runtime_history.ui.averageValue', { value: formatDuration(avgSec) })}
            </span>
          </div>
        )}
      </div>

      {/* Columns Container */}
      <div className={`flex items-end ${data.length > 50 ? 'gap-[2px]' : data.length > 25 ? 'gap-1' : 'gap-1.5'} w-full h-full pb-6 pl-8 pt-2 z-20`}>
        {data.map((d, i) => {
          const heightPct = Math.max(4, (d.runtimeSec / maxVal) * 100);
          const isHovered = hoveredIdx === i;
          const isError = (d.errors || 0) > 0;
          const barColor = isError ? THEME.red : THEME.gold;

          return (
            <div
              key={i}
              className="flex-1 min-w-0 h-full flex flex-col justify-end group relative cursor-pointer transition-opacity duration-150"
              style={{ opacity: hoveredIdx !== null && !isHovered ? 0.35 : 1 }}
              onMouseEnter={() => setHoveredIdx(i)}
              onClick={() => onSelectRun(d.raw)}
            >
              <div className="w-full flex items-end justify-center h-full">
                <div
                  className="w-full rounded-t-sm transition-all duration-300"
                  style={{
                    height: `${heightPct}%`,
                    backgroundColor: barColor,
                    boxShadow: isHovered ? `0 0 12px ${barColor}` : 'none'
                  }}
                ></div>
              </div>

              {/* Floating Tooltip */}
              {isHovered && (
                <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 pointer-events-none whitespace-nowrap bg-[#12141a] border border-white/20 p-2.5 rounded-xl shadow-2xl text-[11px]">
                  <div className="font-bold text-white flex items-center justify-between gap-3 border-b border-white/10 pb-1 mb-1.5">
                    <span>{d.isBucket ? (d.fullDate || d.shortDate) : t('runtime_history.ui.runNumber', { id: d.id })}</span>
                    <span className="text-[10px] text-theme-text-muted">{d.isBucket ? t('runtime_history.ui.runsCount', { count: d.runCount }) : d.shortDate}</span>
                  </div>
                  <div className="space-y-1 font-mono">
                    <div className="flex justify-between gap-3">
                      <span className="text-theme-text-muted">{d.isBucket ? t('runtime_history.ui.averageDuration') : t('runtime_history.ui.duration')}</span>
                      <span className="text-amber-400 font-bold">{d.runtimeFormatted}</span>
                    </div>
                    {d.isBucket && d.maxSec > 0 && (
                      <div className="flex justify-between gap-3">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.peakRun')}</span>
                        <span className="text-amber-300/80 font-medium">{d.maxFormatted || formatDuration(d.maxSec)}</span>
                      </div>
                    )}
                    <div className="flex justify-between gap-3">
                      <span className="text-theme-text-muted">{t('runtime_history.ui.totalAssetsLabel')}</span>
                      <span className="text-emerald-400 font-bold">{d.assets}</span>
                    </div>
                    {!d.isBucket && (
                      <div className="flex justify-between gap-3">
                        <span className="text-theme-text-muted">{t('runtime_history.ui.modeFilterLabel')}</span>
                        <span className="text-white capitalize">{d.mode}</span>
                      </div>
                    )}
                    {d.errors > 0 && (
                      <div className="flex justify-between gap-3 text-rose-400 font-bold">
                        <span>{t('runtime_history.ui.errors')}:</span>
                        <span>{d.errors}</span>
                      </div>
                    )}
                  </div>
                  <div className="text-[9px] text-theme-text-muted mt-1 text-center italic">
                    {d.isBucket ? t('runtime_history.ui.inspectLatestRunHint') : t('runtime_history.ui.inspectRunHint')}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Date Labels */}
      <div className="absolute bottom-1 left-8 right-0 flex justify-between text-[9px] font-mono text-theme-text-muted px-1 pointer-events-none">
        <span>{data[0]?.shortDate}</span>
        <span>{data[Math.floor(data.length / 2)]?.shortDate}</span>
        <span>{data[data.length - 1]?.shortDate}</span>
      </div>
    </div>
  );
};

/**
 * Interactive SVG Bar Chart for Asset Volume
 */
const AssetVolumeBarChart = ({ data, onSelectRun }) => {
  const { t } = useTranslation();
  const [hoveredIdx, setHoveredIdx] = useState(null);

  if (!data || data.length === 0) return null;

  const maxVal = Math.max(...data.map(d => d.assets), 10);

  return (
    <div
      className="w-full h-full relative select-none flex flex-col justify-between"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      <div className="absolute inset-0 pointer-events-none flex flex-col justify-between pb-6 pl-8">
        {[1, 0.75, 0.5, 0.25, 0].map((ratio, i) => (
          <div key={i} className="w-full border-b border-white/[0.04] relative">
            <span className="absolute -left-8 -top-2 text-[9px] font-mono text-theme-text-muted/60">
              {Math.round(maxVal * ratio)}
            </span>
          </div>
        ))}
      </div>

      <div className={`flex items-end ${data.length > 50 ? 'gap-[2px]' : data.length > 25 ? 'gap-1' : 'gap-1.5'} w-full h-full pb-6 pl-8 pt-2 z-20`}>
        {data.map((d, i) => {
          const heightPct = Math.max(4, (d.assets / maxVal) * 100);
          const isHovered = hoveredIdx === i;

          return (
            <div
              key={i}
              className="flex-1 min-w-0 h-full flex flex-col justify-end group relative cursor-pointer transition-opacity duration-150"
              style={{ opacity: hoveredIdx !== null && !isHovered ? 0.35 : 1 }}
              onMouseEnter={() => setHoveredIdx(i)}
              onClick={() => onSelectRun(d.raw)}
            >
              <div className="w-full flex items-end justify-center h-full">
                <div
                  className="w-full rounded-t-sm transition-all duration-300 bg-gradient-to-t from-emerald-500/60 to-emerald-400"
                  style={{
                    height: `${heightPct}%`,
                    boxShadow: isHovered ? `0 0 12px ${THEME.green}` : 'none'
                  }}
                ></div>
              </div>

              {/* Floating Tooltip */}
              {isHovered && (
                <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 pointer-events-none whitespace-nowrap bg-[#12141a] border border-white/20 p-2.5 rounded-xl shadow-2xl text-[11px]">
                  <div className="font-bold text-white flex items-center justify-between gap-3 border-b border-white/10 pb-1 mb-1.5">
                    <span>{d.isBucket ? (d.fullDate || d.shortDate) : t('runtime_history.ui.runNumber', { id: d.id })}</span>
                    <span className="text-[10px] text-theme-text-muted">{d.isBucket ? t('runtime_history.ui.runsCount', { count: d.runCount }) : d.shortDate}</span>
                  </div>
                  <div className="space-y-1 font-mono">
                    <div className="flex justify-between gap-3">
                      <span className="text-theme-text-muted">{t('runtime_history.ui.totalGenerated')}</span>
                      <span className="text-emerald-400 font-bold">{t('runtime_history.ui.imagesCount', { count: d.assets })}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-theme-text-muted">
                      <span>{t('runtime_history.ui.posters')}:</span>
                      <span className="text-white">{d.posters ?? d.raw?.posters ?? 0}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-theme-text-muted">
                      <span>{t('runtime_history.ui.titleCards')}:</span>
                      <span className="text-white">{d.titlecards ?? d.raw?.titlecards ?? 0}</span>
                    </div>
                    {((d.seasons || d.raw?.seasons || 0) > 0 || (d.backgrounds || d.raw?.backgrounds || 0) > 0) && (
                      <div className="flex justify-between gap-3 text-theme-text-muted">
                        <span>{t('runtime_history.ui.seasonsBackdrops')}:</span>
                        <span className="text-white">{(d.seasons || d.raw?.seasons || 0) + (d.backgrounds || d.raw?.backgrounds || 0)}</span>
                      </div>
                    )}
                    {(d.collections || d.raw?.collections || 0) > 0 && (
                      <div className="flex justify-between gap-3 text-theme-text-muted">
                        <span>{t('runtime_history.ui.collections')}:</span>
                        <span className="text-white">{d.collections || d.raw?.collections || 0}</span>
                      </div>
                    )}
                  </div>
                  <div className="text-[9px] text-theme-text-muted mt-1 text-center italic">
                    {d.isBucket ? t('runtime_history.ui.inspectLatestRunHint') : t('runtime_history.ui.inspectRunHint')}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="absolute bottom-1 left-8 right-0 flex justify-between text-[9px] font-mono text-theme-text-muted px-1 pointer-events-none">
        <span>{data[0]?.shortDate}</span>
        <span>{data[Math.floor(data.length / 2)]?.shortDate}</span>
        <span>{data[data.length - 1]?.shortDate}</span>
      </div>
    </div>
  );
};

/**
 * Circular SVG Donut Chart for Asset Distribution
 */
const AssetDonutChart = ({ posters = 0, titlecards = 0, seasons = 0, backgrounds = 0, collections = 0, total = 0 }) => {
  const { t } = useTranslation();
  const slices = [
    { label: t('runtime_history.ui.posters'), count: posters, color: THEME.blue },
    { label: t('runtime_history.ui.titleCards'), count: titlecards, color: THEME.purple },
    { label: t('runtime_history.ui.seasons'), count: seasons, color: THEME.teal },
    { label: t('runtime_history.ui.backgrounds'), count: backgrounds, color: THEME.gray },
    ...(collections > 0 ? [{ label: t('runtime_history.ui.collections'), count: collections, color: THEME.gold }] : []),
  ];

  const grandTotal = Math.max(posters + titlecards + seasons + backgrounds + collections, total, 1);
  let cumulative = 0;

  // Arc path generator
  const getCoordinatesForPercent = (percent) => {
    const x = Math.cos(2 * Math.PI * percent);
    const y = Math.sin(2 * Math.PI * percent);
    return [x, y];
  };

  return (
    <div className="flex items-center justify-between gap-4 w-full">
      {/* SVG Donut */}
      <div className="relative w-36 h-36 shrink-0">
        <svg viewBox="-1.2 -1.2 2.4 2.4" className="w-full h-full -rotate-90 transform">
          {slices.map((slice, i) => {
            if (slice.count <= 0) return null;
            const slicePercent = slice.count / grandTotal;
            const startPercent = cumulative;
            cumulative += slicePercent;
            const endPercent = cumulative;

            const [startX, startY] = getCoordinatesForPercent(startPercent);
            const [endX, endY] = getCoordinatesForPercent(endPercent);
            const largeArcFlag = slicePercent > 0.5 ? 1 : 0;

            const pathData = [
              `M ${startX} ${startY}`,
              `A 1 1 0 ${largeArcFlag} 1 ${endX} ${endY}`,
              `L ${endX * 0.65} ${endY * 0.65}`,
              `A 0.65 0.65 0 ${largeArcFlag} 0 ${startX * 0.65} ${startY * 0.65}`,
              'Z'
            ].join(' ');

            return (
              <path
                key={i}
                d={pathData}
                fill={slice.color}
                className="hover:opacity-85 transition-opacity cursor-pointer"
              />
            );
          })}
        </svg>

        {/* Center Text */}
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="text-xl font-bold font-mono text-white">{total.toLocaleString()}</span>
          <span className="text-[9px] uppercase tracking-wider text-theme-text-muted">{t('runtime_history.ui.totalLabel')}</span>
        </div>
      </div>

      {/* Legend */}
      <div className="space-y-1.5 flex-1 text-xs">
        {slices.map((slice, i) => {
          const pct = ((slice.count / grandTotal) * 100).toFixed(0);
          return (
            <div key={i} className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: slice.color }}></span>
                <span className="text-theme-text-muted">{slice.label}</span>
              </div>
              <div className="font-mono text-white font-medium">
                {slice.count} <span className="text-[10px] text-theme-text-muted font-normal">({pct}%)</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/**
 * Metadata Provider Request Visualizer
 */
const ProviderStackVisualizer = ({ data }) => {
  const { t } = useTranslation();
  const [hoveredIdx, setHoveredIdx] = useState(null);

  if (!data || data.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-xs text-theme-text-muted italic gap-1">
        <Globe size={24} className="opacity-30" />
        <span>{t('runtime_history.ui.noProviderTelemetry')}</span>
      </div>
    );
  }

  const maxTotal = Math.max(...data.map(d => (
    getSafeValue(d, "TMDB") + getSafeValue(d, "TVDB") + getSafeValue(d, "Fanart") + getSafeValue(d, "Other")
  )), 1);

  return (
    <div
      className="w-full h-full relative select-none flex flex-col justify-between"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      <div className="absolute inset-0 pointer-events-none flex flex-col justify-between pb-6 pl-8">
        {[1, 0.5, 0].map((ratio, i) => (
          <div key={i} className="w-full border-b border-white/[0.04] relative">
            <span className="absolute -left-8 -top-2 text-[9px] font-mono text-theme-text-muted/60">
              {Math.round(maxTotal * ratio)}
            </span>
          </div>
        ))}
      </div>

      <div className="flex items-end gap-1 w-full h-full pb-6 pl-8 pt-2 z-20">
        {data.map((d, i) => {
          const valTmdb = getSafeValue(d, "TMDB");
          const valTvdb = getSafeValue(d, "TVDB");
          const valFanart = getSafeValue(d, "Fanart");
          const valOther = getSafeValue(d, "Other");
          const total = valTmdb + valTvdb + valFanart + valOther;
          const isHovered = hoveredIdx === i;

          return (
            <div
              key={i}
              className="flex-1 h-full flex flex-col justify-end group relative transition-opacity duration-150"
              style={{ opacity: hoveredIdx !== null && !isHovered ? 0.35 : 1 }}
              onMouseEnter={() => setHoveredIdx(i)}
            >
              <div className="w-full h-full flex flex-col-reverse relative z-10">
                {valTmdb > 0 && <div style={{ height: `${(valTmdb / maxTotal) * 100}%`, backgroundColor: THEME.tmdb }} className="w-full"></div>}
                {valTvdb > 0 && <div style={{ height: `${(valTvdb / maxTotal) * 100}%`, backgroundColor: THEME.tvdb }} className="w-full"></div>}
                {valFanart > 0 && <div style={{ height: `${(valFanart / maxTotal) * 100}%`, backgroundColor: THEME.fanart }} className="w-full"></div>}
                {valOther > 0 && <div style={{ height: `${(valOther / maxTotal) * 100}%`, backgroundColor: THEME.other }} className="w-full"></div>}
              </div>

              {isHovered && total > 0 && (
                <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 pointer-events-none whitespace-nowrap bg-[#12141a] border border-white/20 p-2.5 rounded-xl shadow-2xl text-[11px]">
                  <div className="font-bold text-white border-b border-white/10 pb-1 mb-1.5">{d.date || 'Daily'}</div>
                  <div className="space-y-1 font-mono">
                    <div className="flex justify-between gap-3 text-cyan-400"><span>TMDB:</span><span>{valTmdb}</span></div>
                    <div className="flex justify-between gap-3 text-emerald-400"><span>TVDB:</span><span>{valTvdb}</span></div>
                    <div className="flex justify-between gap-3 text-sky-400"><span>Fanart:</span><span>{valFanart}</span></div>
                    <div className="flex justify-between gap-3 text-purple-400"><span>{t('runtime_history.ui.otherProvider')}:</span><span>{valOther}</span></div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="absolute bottom-1 left-8 right-0 flex justify-between text-[9px] font-mono text-theme-text-muted px-1 pointer-events-none">
        <span>{data[0]?.date}</span>
        <span>{data[data.length - 1]?.date}</span>
      </div>
    </div>
  );
};