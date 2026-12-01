import React, { useState, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import {
  Play,
  Square,
  RefreshCw,
  AlertCircle,
  CheckCircle,
  Clock,
  Trash2,
  AlertTriangle,
  Zap,
  Activity,
  ExternalLink,
  FileText,
  Settings,
  Wifi,
  Eye,
  EyeOff,
  Edit3,
  X,
  GripVertical,
  Cpu,
  HardDrive,
  Server,
  Globe,
  Terminal,
  ArrowRight,
  Monitor,
  CalendarClock,
  Code2,
  Rocket,
  Layers,
  Sparkles,
  TestTube,
  BookOpen
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDashboardLoading } from "../context/DashboardLoadingContext";
import RuntimeStats from "./RuntimeStats";
import DangerZone from "./DangerZone";
import RecentAssets from "./RecentAssets";
import Notification from "./Notification";
import { useToast } from "../context/ToastContext";
import ConfirmDialog from "./ConfirmDialog";
import { formatDateTimeInTimezone, getUpcomingSchedules } from "../utils/timeUtils";
import {
  canonicalizeMode,
  formatDurationShort,
  formatIntervalShort,
} from "../utils/schedulerTimeline";
import WorkspaceHeader from "./WorkspaceHeader";

const API_URL = "/api";
const isDev = import.meta.env.DEV;

const getLogFileForMode = (mode) => {
  const safeMode = (mode || "").toLowerCase();
  const logMapping = {
    testing: "Testinglog.log",
    manual: "Manuallog.log",
    normal: "Scriptlog.log",
    backup: "Scriptlog.log",
    syncjelly: "Scriptlog.log",
    syncemby: "Scriptlog.log",
    reset: "Scriptlog.log",
    scheduled: "Scriptlog.log",
    tautulli: "Scriptlog.log",
    arr: "Scriptlog.log",
    webhook: "Scriptlog.log"
  };
  return logMapping[safeMode] || "Scriptlog.log";
};

const getWebSocketURL = (logFile) => {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const baseURL = isDev
    ? `ws://localhost:3000/ws/logs`
    : `${protocol}//${window.location.host}/ws/logs`;
  return `${baseURL}?log_file=${encodeURIComponent(logFile)}`;
};

let cachedStatus = null;
let cachedVersion = null;

function Dashboard() {
  const { t } = useTranslation();
  const { showSuccess, showError, showInfo } = useToast();
  const { startLoading, finishLoading } = useDashboardLoading();
  const [status, setStatus] = useState(
    cachedStatus || {
      running: false,
      last_logs: [],
      script_exists: false,
      config_exists: false,
      pid: null,
      current_mode: null,
      active_log: null,
      already_running_detected: false,
      running_file_exists: false,
      start_time: null,
    }
  );
  const [loading, setLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [version, setVersion] = useState(
    cachedVersion || { local: null, remote: null }
  );
  const [schedulerStatus, setSchedulerStatus] = useState({
    enabled: false,
    running: false,
    is_executing: false,
    schedules: [],
    active_jobs: [],
    next_run: null,
    timezone: null,
    background_monitors: [],
    mode_metrics: {},
  });
  const [systemInfo, setSystemInfo] = useState({
    platform: "...",
    os_version: "...",
    cpu_model: "...",
    cpu_cores: 0,
    memory_percent: 0,
    total_memory: "...",
    used_memory: "...",
    free_memory: "...",
    is_docker: false,
  });

  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [allLogs, setAllLogs] = useState([]);
  const [runtimeStatsRefreshTrigger, setRuntimeStatsRefreshTrigger] = useState(0);
  const wsRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const logContainerRef = useRef(null);
  const userHasScrolled = useRef(false);
  const lastScrollTop = useRef(0);
  const previousRunningState = useRef(null);

  const [showCardsModal, setShowCardsModal] = useState(false);
  const [visibleCards, setVisibleCards] = useState(() => {
    const saved = localStorage.getItem("dashboard_visible_cards");
    return saved
      ? JSON.parse(saved)
      : {
          statusCards: true,
          runtimeStats: true,
          recentAssets: true,
          logViewer: true,
        };
  });

  const [hideScrollbars, setHideScrollbars] = useState(() => {
    const saved = localStorage.getItem("hide_scrollbars");
    return saved ? JSON.parse(saved) : false;
  });

  const [cardOrder, setCardOrder] = useState(() => {
    const saved = localStorage.getItem("dashboard_card_order");
    return saved
      ? JSON.parse(saved)
      : ["statusCards", "recentAssets", "runtimeStats", "logViewer"];
  });

  const [draggedItem, setDraggedItem] = useState(null);
  const [hasRuntimeHistory, setHasRuntimeHistory] = useState(null);
  const [hasRecentAssets, setHasRecentAssets] = useState(null);
  const [gettingStartedDismissed, setGettingStartedDismissed] = useState(() => {
    try {
      return localStorage.getItem("dashboard_getting_started_dismissed") === "true";
    } catch {
      return false;
    }
  });
  const hasInitiallyLoaded = useRef(false);

  const fetchDashboardData = async (silent = false) => {
    if (!silent) setIsRefreshing(true);
    try {
      const response = await fetch(`${API_URL}/dashboard/all?include_version=false`);
      const data = await response.json();
      if (data.success) {
        if (data.status) {
          cachedStatus = data.status;
          setStatus(data.status);
          if (data.status.last_logs?.length > 0) setAllLogs(data.status.last_logs);
        }
        if (data.version) {
          cachedVersion = data.version;
          setVersion(data.version);
        }
        if (data.scheduler_status?.success) {
          setSchedulerStatus({
            enabled: data.scheduler_status.enabled || false,
            running: data.scheduler_status.running || false,
            is_executing: data.scheduler_status.is_executing || false,
            schedules: data.scheduler_status.schedules || [],
            active_jobs: data.scheduler_status.active_jobs || [],
            next_run: data.scheduler_status.next_run || null,
            timezone: data.scheduler_status.timezone || null,
            background_monitors: data.scheduler_status.background_monitors || [],
            mode_metrics: data.scheduler_status.mode_metrics || {},
          });
        }
        if (data.system_info) {
          setSystemInfo({
            platform: data.system_info.platform || t("dashboard.controlDeck.unknown"),
            os_version: data.system_info.os_version || t("dashboard.controlDeck.unknown"),
            cpu_model: data.system_info.cpu_model || t("dashboard.controlDeck.unknown"),
            cpu_cores: data.system_info.cpu_cores || 0,
            memory_percent: data.system_info.memory_percent || 0,
            total_memory: data.system_info.total_memory || t("dashboard.controlDeck.unknown"),
            used_memory: data.system_info.used_memory || t("dashboard.controlDeck.unknown"),
            free_memory: data.system_info.free_memory || t("dashboard.controlDeck.unknown"),
            is_docker: data.system_info.is_docker || false,
          });
        }
      }
      if (!hasInitiallyLoaded.current) {
        hasInitiallyLoaded.current = true;
        finishLoading("dashboard");
      }
    } catch (error) {
      console.error("Error fetching dashboard data:", error);
      if (!hasInitiallyLoaded.current) {
        hasInitiallyLoaded.current = true;
        finishLoading("dashboard");
      }
    } finally {
      if (!silent) setTimeout(() => setIsRefreshing(false), 500);
    }
  };

  const fetchStatus = async (silent = false) => {
      try {
        const response = await fetch(`${API_URL}/status`);
        const data = await response.json();
        cachedStatus = data;
        setStatus(data);
        if (data.last_logs?.length > 0) setAllLogs(data.last_logs);
      } catch (error) { console.error(error); }
  };
  const fetchSchedulerStatus = async () => {
      try {
          const res = await fetch(`${API_URL}/scheduler/status`);
          const data = await res.json();
          if (data.success) setSchedulerStatus(data);
      } catch(e) {}
  };
  const fetchSystemInfo = async () => {
      try {
          const res = await fetch(`${API_URL}/system-info`);
          const data = await res.json();
          setSystemInfo(data);
      } catch(e){}
  };
  const fetchVersion = async (silent, force) => {
    try {
        const res = await fetch(`${API_URL}/version`);
        if(res.ok) {
            const data = await res.json();
          cachedVersion = { local: data.local, remote: data.remote, is_update_available: data.is_update_available };
          setVersion(cachedVersion);
        }
    } catch(e){}
  }

  const connectDashboardWebSocket = () => {
    if (wsRef.current) return;
    try {
      const logFile = status.current_mode ? getLogFileForMode(status.current_mode) : "Scriptlog.log";
      const ws = new WebSocket(getWebSocketURL(logFile));
      wsRef.current = ws;
      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "log") {
            setAllLogs((prev) => [...prev, data.content]);
            setStatus((prev) => ({ ...prev, last_logs: [...prev.last_logs.slice(-24), data.content] }));
          } else if (data.type === "log_file_changed") {
            setAllLogs([]);
            disconnectDashboardWebSocket();
            setTimeout(() => connectDashboardWebSocket(), 300);
          } else if (data.type === "ping") {
            try {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "pong" }));
              }
            } catch (e) {}
          }
        } catch (e) {}
      };
      ws.onerror = () => setWsConnected(false);
      ws.onclose = () => {
        setWsConnected(false);
        wsRef.current = null;
        reconnectTimeoutRef.current = setTimeout(() => {
          if (status.running && !document.hidden) connectDashboardWebSocket();
        }, 3000);
      };
    } catch (e) { setWsConnected(false); wsRef.current = null; }
  };

  const disconnectDashboardWebSocket = () => {
    if (reconnectTimeoutRef.current) { clearTimeout(reconnectTimeoutRef.current); reconnectTimeoutRef.current = null; }
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; setWsConnected(false); }
  };

  useEffect(() => {
    startLoading("dashboard");
    fetchDashboardData(false);
    fetchVersion(true);
    const statusInterval = setInterval(() => { fetchStatus(true); fetchSchedulerStatus(true); fetchSystemInfo(true); }, 3000);
    const versionInterval = setInterval(() => fetchVersion(true, true), 24 * 60 * 60 * 1000);
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        setRuntimeStatsRefreshTrigger((prev) => prev + 1);
        fetchStatus(true); fetchSchedulerStatus(true); fetchSystemInfo(true);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      clearInterval(statusInterval); clearInterval(versionInterval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      disconnectDashboardWebSocket();
    };
  }, [startLoading]);

  useEffect(() => {
    if (document.hidden) return;
    if (status.running && !wsRef.current) connectDashboardWebSocket();
    else if (!status.running && wsRef.current) disconnectDashboardWebSocket();
    if (previousRunningState.current === true && status.running === false) setRuntimeStatsRefreshTrigger((prev) => prev + 1);
    previousRunningState.current = status.running;
  }, [status.running]);

  useEffect(() => {
    if (document.hidden || !status.running || !status.current_mode) return;
    if (wsRef.current) {
      disconnectDashboardWebSocket();
      setTimeout(() => { if (!document.hidden && status.running) connectDashboardWebSocket(); }, 300);
    }
  }, [status.current_mode]);

  useEffect(() => {
    if (!autoScroll || !logContainerRef.current) return;
    requestAnimationFrame(() => {
        if(logContainerRef.current) logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    });
  }, [allLogs, autoScroll]);

  useEffect(() => {
    const logContainer = logContainerRef.current;
    if (!logContainer) return;

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = logContainer;
      const currentScrollTop = scrollTop;
      const isAtBottom = scrollHeight - scrollTop - clientHeight < 20;

      if (currentScrollTop < lastScrollTop.current - 5) {
        userHasScrolled.current = true;
        if (autoScroll) setAutoScroll(false);
      }
      if (isAtBottom && !autoScroll) {
        setAutoScroll(true);
        userHasScrolled.current = false;
      }
      lastScrollTop.current = currentScrollTop;
    };

    logContainer.addEventListener("scroll", handleScroll);
    return () => logContainer.removeEventListener("scroll", handleScroll);
  }, [autoScroll]);

  const deleteRunningFile = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/running-file`, { method: "DELETE" });
      const data = await response.json();
      if (data.success) showSuccess(data.message);
      else showError(data.message);
      fetchStatus();
    } catch (error) { showError(error.message); } finally { setLoading(false); }
  };

  const saveVisibilitySettings = (settings) => {
    setVisibleCards(settings);
    localStorage.setItem("dashboard_visible_cards", JSON.stringify(settings));
  };
  const toggleCardVisibility = (cardKey) => saveVisibilitySettings({ ...visibleCards, [cardKey]: !visibleCards[cardKey] });
  const toggleScrollbarVisibility = () => {
    const newValue = !hideScrollbars;
    setHideScrollbars(newValue);
    localStorage.setItem("hide_scrollbars", JSON.stringify(newValue));
    window.dispatchEvent(new Event("scrollbarToggle"));
  };
  const saveCardOrder = (order) => {
    setCardOrder(order);
    localStorage.setItem("dashboard_card_order", JSON.stringify(order));
  };
  const handleDragStart = (e, index) => { setDraggedItem(index); e.dataTransfer.effectAllowed = "move"; };
  const handleDragOver = (e, index) => {
    e.preventDefault();
    if (draggedItem === null || draggedItem === index) return;
    const newOrder = [...cardOrder];
    const draggedCard = newOrder[draggedItem];
    newOrder.splice(draggedItem, 1);
    newOrder.splice(index, 0, draggedCard);
    setDraggedItem(index);
    setCardOrder(newOrder);
  };
  const handleDragEnd = () => setDraggedItem(null);

  const dismissGettingStarted = () => {
    setGettingStartedDismissed(true);
    try {
      localStorage.setItem("dashboard_getting_started_dismissed", "true");
    } catch {
      // Ignore storage errors
    }
  };

  const cardLabels = {
    statusCards: t("dashboard.cards.systemControlDeck"),
    runtimeStats: t("dashboard.runtimeStats"),
    recentAssets: t("dashboard.recentAssets"),
    logViewer: t("dashboard.liveLogFeed"),
  };

  const parseLogLine = (line) => {
    const cleanedLine = line.replace(/\x00/g, "").trim();
    if (!cleanedLine) return { raw: null };
    const logPattern = /^\[([^\]]+)\]\s*\[([^\]]+)\]\s*\|L\.(\d+)\s*\|\s*(.*)$/;
    const match = cleanedLine.match(logPattern);
    if (match) return { timestamp: match[1], level: match[2].trim(), lineNum: match[3], message: match[4] };
    return { raw: cleanedLine };
  };

  const LogLevel = ({ level }) => {
    const levelLower = (level || "").toLowerCase().trim();
    const colors = {
      error: "#f87171",
      warning: "#fbbf24",
      warn: "#fbbf24",
      info: "#22d3ee",
      success: "#4ade80",
      debug: "#c084fc",
      default: "#9ca3af",
    };
    const color = colors[levelLower] || colors.default;
    return <span style={{ color: color, fontWeight: "bold" }}>[{level}]</span>;
  };

  const getLogColor = (level) => {
    const levelLower = (level || "").toLowerCase().trim();
    const colors = {
      error: "#f87171",
      warning: "#fbbf24",
      warn: "#fbbf24",
      info: "#22d3ee",
      success: "#4ade80",
      debug: "#c084fc",
      default: "#d1d5db",
    };
    return colors[levelLower] || colors.default;
  };

  const hasRunningFile = Boolean(
    status.running_file_exists || status.already_running_detected
  );
  const showDangerZone = Boolean(status.running || hasRunningFile);
  const firstVisibleCard = cardOrder.find((key) => visibleCards[key]);
  const embedDangerZoneInDeck =
    showDangerZone && firstVisibleCard === "statusCards";

  const showGettingStarted =
    Boolean(status.config_exists) &&
    !status.running &&
    !gettingStartedDismissed &&
    hasRuntimeHistory === false &&
    hasRecentAssets !== true;

  const renderGettingStartedCard = () => {
    const steps = [
      {
        step: "1",
        to: "/blueprints",
        icon: Layers,
        title: t("dashboard.gettingStarted.steps.style.title"),
        description: t("dashboard.gettingStarted.steps.style.description"),
        cta: t("dashboard.gettingStarted.steps.style.cta"),
      },
      {
        step: "2",
        to: "/dynamic-overlays",
        icon: Sparkles,
        title: t("dashboard.gettingStarted.steps.overlays.title"),
        description: t("dashboard.gettingStarted.steps.overlays.description"),
        cta: t("dashboard.gettingStarted.steps.overlays.cta"),
      },
      {
        step: "3",
        to: "/run-modes?open=testing",
        icon: TestTube,
        title: t("dashboard.gettingStarted.steps.test.title"),
        description: t("dashboard.gettingStarted.steps.test.description"),
        cta: t("dashboard.gettingStarted.steps.test.cta"),
      },
      {
        step: "4",
        to: "/run-modes",
        icon: Play,
        title: t("dashboard.gettingStarted.steps.run.title"),
        description: t("dashboard.gettingStarted.steps.run.description"),
        cta: t("dashboard.gettingStarted.steps.run.cta"),
      },
    ];

    return (
      <div className="bg-theme-card rounded-3xl p-5 sm:p-6 border border-theme-primary/30 shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-theme-primary/15 text-theme-primary shrink-0">
              <Rocket className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-theme-text">
                {t("dashboard.gettingStarted.title")}
              </h2>
              <p className="text-xs sm:text-sm text-theme-muted mt-0.5">
                {t("dashboard.gettingStarted.subtitle")}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-end sm:self-start shrink-0">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event("openOnboarding"))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-theme-hover hover:bg-theme-primary/15 text-theme-text border border-theme hover:border-theme-primary/40 transition-colors"
            >
              <Rocket className="w-3.5 h-3.5 text-theme-primary" />
              <span>{t("dashboard.gettingStarted.setupWizard")}</span>
            </button>
            <a
              href="https://fscorrupt.github.io/posterizarr/quickstart/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-theme-hover hover:bg-theme-primary/15 text-theme-text border border-theme hover:border-theme-primary/40 transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5 text-theme-primary" />
              <span>{t("dashboard.gettingStarted.quickstartLink")}</span>
              <ExternalLink className="w-3 h-3 text-theme-muted" />
            </a>
            <button
              type="button"
              onClick={dismissGettingStarted}
              aria-label={t("dashboard.gettingStarted.dismiss")}
              title={t("dashboard.gettingStarted.dismiss")}
              className="p-1.5 rounded-lg text-theme-muted hover:text-theme-text hover:bg-theme-hover transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {steps.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.step}
                to={item.to}
                className="group flex flex-col justify-between p-4 rounded-2xl bg-theme-hover/40 hover:bg-theme-hover border border-theme hover:border-theme-primary/50 transition-all"
              >
                <div>
                  <div className="flex items-center justify-between mb-2.5">
                    <div className="p-2 rounded-lg bg-theme-primary/10 text-theme-primary">
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-theme-card border border-theme text-theme-muted">
                      {t("dashboard.gettingStarted.stepLabel", { number: item.step })}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-theme-text group-hover:text-theme-primary transition-colors">
                    {item.title}
                  </h3>
                  <p className="text-xs text-theme-muted mt-1 leading-relaxed">
                    {item.description}
                  </p>
                </div>
                <div className="mt-3 pt-2.5 border-t border-theme/50 flex items-center justify-between text-xs font-semibold text-theme-primary">
                  <span>{item.cta}</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </Link>
            );
          })}
        </div>

        {schedulerStatus.enabled && (
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200/90">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{t("dashboard.gettingStarted.schedulerWarning")}</span>
            </div>
            <Link
              to="/scheduler"
              className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:text-amber-200 shrink-0"
            >
              <span>{t("dashboard.gettingStarted.manageScheduler")}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}
      </div>
    );
  };

  const renderControlDeck = () => {
    if (!visibleCards.statusCards) return null;

    return (
      <div
        key="statusCards"
        className="bg-theme-card rounded-3xl border border-theme shadow-lg overflow-hidden"
      >
        {embedDangerZoneInDeck && (
          <DangerZone
            compact
            embedded
            status={status}
            loading={loading}
            onStatusUpdate={fetchStatus}
            onSuccess={showSuccess}
            onError={showError}
          />
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(15rem,1.5fr)_minmax(0,1.3fr)_minmax(0,1fr)] md:divide-x divide-theme">

        {/* SECTION 1: SCRIPT ENGINE */}
        <div className="flex-1 p-6 relative group hover:bg-theme-hover/20 transition-colors">
          <div className="flex items-start justify-between mb-4">
             <div className="flex flex-col">
                <span className="text-[10px] font-bold uppercase tracking-widest text-theme-muted mb-1">{t("dashboard.controlDeck.engineStatus")}</span>
                <span className={`text-2xl font-black tracking-tight ${status.running ? "text-green-400" : "text-theme-text"}`}>
                  {status.running ? t("dashboard.controlDeck.running") : t("dashboard.controlDeck.stopped")}
                </span>
             </div>
             <div className={`p-2 rounded-xl ${status.running ? "bg-green-500/10" : "bg-theme-hover"}`}>
                {status.running ? (
                    <Activity className="w-6 h-6 text-green-400 animate-pulse" />
                ) : (
                    <Square className="w-6 h-6 text-theme-muted" />
                )}
             </div>
          </div>
          <div className="space-y-2">
             <div className="flex items-center justify-between text-xs">
                 <span className="text-theme-muted">{t("dashboard.controlDeck.mode")}</span>
                 <span className={`font-mono px-2 py-0.5 rounded border ${status.running ? "bg-green-500/10 border-green-500/30 text-green-300" : "bg-theme-hover border-theme text-theme-muted"} capitalize`}>
                    {status.running ? status.current_mode : t("dashboard.controlDeck.idle")}
                 </span>
             </div>
             <div className="flex items-center justify-between text-xs">
                 <span className="text-theme-muted">{t("dashboard.controlDeck.pid")}</span>
                 <span className="font-mono text-theme-text opacity-70">{status.pid || "-"}</span>
             </div>
          </div>
        </div>

        {/* SECTION 2: SCHEDULER */}
        <div className="min-w-0 p-6 relative group hover:bg-theme-hover/20 transition-colors border-t lg:border-t-0 border-theme">
          <div className="flex items-start justify-between mb-4">
              {/* Clickable Header for Redirection */}
              <Link to="/scheduler" className="flex flex-col group/link">
                <span className="text-[10px] font-bold uppercase tracking-widest text-theme-muted mb-1 group-hover/link:text-theme-primary transition-colors">
                    {t("dashboard.controlDeck.scheduler")}
                </span>
                <div className="flex items-center gap-1">
                    <span className={`text-xl font-bold tracking-tight ${schedulerStatus.enabled ? "text-blue-400" : "text-theme-muted"}`}>
                        {schedulerStatus.enabled ? (schedulerStatus.running ? t("dashboard.controlDeck.active") : t("dashboard.controlDeck.standby")) : t("dashboard.controlDeck.disabled")}
                    </span>
                    <ExternalLink className="w-3 h-3 text-theme-muted opacity-0 group-hover/link:opacity-100 transition-opacity" />
                </div>
              </Link>
              <div className={`p-2 rounded-lg ${schedulerStatus.enabled ? "bg-blue-500/10" : "bg-theme-hover"}`}>
                <CalendarClock className={`w-6 h-6 ${schedulerStatus.enabled ? "text-blue-400" : "text-theme-muted"}`} />
              </div>
          </div>

          <div className="mt-auto">
              {schedulerStatus.enabled && schedulerStatus.schedules?.length > 0 ? (() => {
                const upcoming = getUpcomingSchedules(schedulerStatus.schedules, schedulerStatus.active_jobs);
                const formatRun = (date) => new Date(date).toLocaleString([], {
                  hour: '2-digit', minute: '2-digit', hour12: false, timeZone: schedulerStatus.timezone || undefined,
                });
                const formatDay = (date) => new Date(date).toLocaleDateString([], {
                  weekday: 'short', timeZone: schedulerStatus.timezone || undefined,
                });
                return (
                    <div className="min-w-0 space-y-3" role="region" aria-label={t("dashboard.controlDeck.scheduler")}>
                      <div className="text-[11px] text-theme-muted">{t("dashboard.controlDeck.nextRun")}</div>
                      {upcoming.length === 0 && <p className="text-sm text-theme-muted">{t("dashboard.controlDeck.noUpcomingRuns")}</p>}
                      <div className="space-y-2.5">
                          {upcoming.slice(0, 3).map(({ schedule, index, nextRun }, position) => {
                            const label = schedule.description || t(`schedulerSettings.modes.${schedule.mode || 'normal'}`);
                            const modeKey = canonicalizeMode(schedule.mode || "normal");
                            const avgDur = formatDurationShort(
                              schedulerStatus.mode_metrics?.[modeKey]?.avg_duration_seconds
                            );
                            return (
                              <Link key={index} to="/scheduler" className={`grid grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-3 border-l-2 pl-3 hover:text-blue-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 ${position === 0 ? 'border-blue-400' : 'border-theme'}`} title={`${formatDay(nextRun)} ${formatRun(nextRun)} - ${label}`}>
                                <span className="flex flex-col gap-0.5">
                                  <span className={`font-mono tabular-nums ${position === 0 ? 'text-base font-semibold text-blue-300' : 'text-xs text-theme-muted'}`}>{formatRun(nextRun)}</span>
                                  <span className="text-[10px] text-theme-muted">{formatDay(nextRun)}</span>
                                </span>
                                <span className="min-w-0 flex items-baseline justify-between gap-1.5">
                                  <span className={`min-w-0 break-words leading-4 ${position === 0 ? 'text-sm font-medium text-theme-text' : 'text-xs text-theme-muted'}`}>{label}</span>
                                  {avgDur && (
                                    <span className="shrink-0 text-[10px] font-mono text-theme-muted/80" title={t("schedulerSettings.timeline.avgDuration", "Avg")}>
                                      Ø {avgDur}
                                    </span>
                                  )}
                                </span>
                              </Link>
                            );
                          })}
                      </div>
                      <Link to="/scheduler" className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-theme-muted hover:text-blue-400">
                        <span>{upcoming.length} {t("dashboard.controlDeck.upcoming").toLowerCase()}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-label={t("dashboard.controlDeck.scheduler")} />
                      </Link>
                    </div>
                );
              })() : (
                <div className="flex items-center gap-2 text-xs text-theme-muted opacity-60">
                    <AlertCircle className="w-3 h-3" /> {t("dashboard.controlDeck.noSchedules")}
                </div>
              )}

              {/* Read-Only Background Monitors Summary (visible even if Scheduler is disabled) */}
              {Array.isArray(schedulerStatus.background_monitors) && schedulerStatus.background_monitors.length > 0 && (() => {
                const allMonitors = schedulerStatus.background_monitors;
                const activeUserMonitors = allMonitors.filter(
                  (m) => m.category === "monitor" && (m.enabled || m.running)
                );
                const activeSystemTasks = allMonitors.filter(
                  (m) => m.category === "system" && (m.enabled || m.running)
                );
                const formatEstTime = (iso) => {
                  if (!iso) return null;
                  try {
                    const d = new Date(iso);
                    if (Number.isNaN(d.getTime())) return null;
                    return d.toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                      timeZone: schedulerStatus.timezone || undefined,
                    });
                  } catch {
                    return null;
                  }
                };
                const totalActive = activeUserMonitors.length + activeSystemTasks.length;

                return (
                  <div className="border-t border-theme/60 pt-2.5 mt-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] uppercase tracking-wider font-bold text-theme-muted">
                      <span>{t("dashboard.controlDeck.backgroundTasks", "Background Tasks")}</span>
                      <Link to="/scheduler#background-monitors" className="text-cyan-400 hover:text-cyan-300 font-semibold">
                        {t("dashboard.controlDeck.activeMonitors", { count: totalActive, defaultValue: "{{count}} active" })}
                      </Link>
                    </div>

                    {activeUserMonitors.length > 0 ? (
                      <div className="space-y-1">
                        {activeUserMonitors.map((mon) => {
                          const shortName = t(
                            `schedulerSettings.backgroundMonitors.items.${mon.id}.shortName`,
                            t(`schedulerSettings.backgroundMonitors.items.${mon.id}.name`, mon.id)
                          );
                          const est = formatEstTime(mon.next_run);
                          const intervalText = formatIntervalShort(mon.interval_minutes);
                          return (
                            <Link
                              key={mon.id}
                              to={mon.config_path || "/scheduler"}
                              className="flex items-center justify-between gap-2 text-[11px] py-0.5 px-1.5 -mx-1.5 rounded hover:bg-theme-hover/60 transition-colors"
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    mon.running ? "bg-green-400 animate-pulse" : "bg-cyan-400"
                                  }`}
                                />
                                <span className="text-theme-text truncate">{shortName}</span>
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-theme-muted">
                                {mon.running
                                  ? t("dashboard.controlDeck.running", "Running")
                                  : [intervalText, est ? `~${est}` : null].filter(Boolean).join(" · ")}
                              </span>
                            </Link>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-[11px] text-theme-muted/70">
                        {t("dashboard.controlDeck.noUserMonitorsActive", "No user monitors active")}
                      </div>
                    )}

                    {activeSystemTasks.length > 0 && (
                      <Link
                        to="/scheduler#background-monitors"
                        className="inline-flex items-center gap-1 text-[10px] text-theme-muted hover:text-cyan-300 transition-colors pt-0.5"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/80" />
                        <span>
                          {t("dashboard.controlDeck.systemTasksActive", {
                            count: activeSystemTasks.length,
                            defaultValue: "+{{count}} system tasks active",
                          })}
                        </span>
                      </Link>
                    )}
                  </div>
                );
              })()}
          </div>
        </div>

        {/* SECTION 3: SYSTEM */}
        <div className="min-w-0 p-6 relative group hover:bg-theme-hover/20 transition-colors border-t lg:border-t-0 border-theme">
           <div className="flex items-start justify-between mb-3">
              <div className="flex flex-col gap-1">
                 <span className="text-[10px] font-bold uppercase tracking-widest text-theme-muted">{t("dashboard.controlDeck.systemInfo")}</span>
                 <div>
                    <div className="flex items-center gap-2">
                        <span className="text-base font-bold text-theme-text">{systemInfo.platform}</span>
                        {systemInfo.is_docker && (
                           <span className="px-1.5 py-[1px] rounded-[3px] text-[9px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">{t("dashboard.controlDeck.docker")}</span>
                        )}
                    </div>
                    {systemInfo.os_version && systemInfo.os_version !== t("dashboard.controlDeck.unknown") && (
                       <div className="text-[10px] text-theme-muted truncate max-w-[180px]" title={systemInfo.os_version}>
                          {systemInfo.os_version}
                       </div>
                    )}
                 </div>
              </div>
              <Server className="w-6 h-6 text-purple-400 opacity-60" />
           </div>
           <div className="space-y-3 mt-4">
              <div className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between text-[10px] text-theme-muted uppercase tracking-wider font-semibold">
                      <span>{t("dashboard.controlDeck.cpu")}</span>
                      <span>{systemInfo.cpu_cores} {t("dashboard.controlDeck.cores")}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-theme-text/90">
                      <Cpu className="w-3.5 h-3.5 text-purple-400" />
                      <span className="truncate" title={systemInfo.cpu_model}>{systemInfo.cpu_model || t("dashboard.controlDeck.genericCpu")}</span>
                  </div>
              </div>
              <div className="pt-2 border-t border-theme/50">
                  <div className="flex justify-between items-end text-[10px] mb-1.5">
                      <div className="flex flex-col">
                          <span className="text-[10px] text-theme-muted uppercase tracking-wider font-semibold mb-0.5">{t("dashboard.controlDeck.memory")}</span>
                          <span className="font-mono text-theme-text opacity-90">
                              {systemInfo.used_memory} / {systemInfo.total_memory}
                          </span>
                      </div>
                      <div className="flex flex-col items-end">
                         <span className={systemInfo.memory_percent > 80 ? "text-red-400 font-bold" : "text-theme-primary font-bold"}>{systemInfo.memory_percent.toFixed(1)}%</span>
                         <span className="text-[9px] text-theme-muted">{systemInfo.free_memory} {t("dashboard.controlDeck.free")}</span>
                      </div>
                  </div>
                  <div className="h-1.5 w-full bg-theme-hover rounded-full overflow-hidden relative">
                      <div
                        className={`h-full rounded-full transition-all duration-1000 ${systemInfo.memory_percent > 90 ? "bg-red-500" : systemInfo.memory_percent > 75 ? "bg-orange-500" : "bg-purple-500"}`}
                        style={{width: `${systemInfo.memory_percent}%`}}
                      ></div>
                  </div>
              </div>
           </div>
        </div>

        {/* SECTION 4: CONFIG */}
        <div className="flex-1 p-6 relative group hover:bg-theme-hover/20 transition-colors border-t lg:border-t-0 border-theme">
           <div className="flex items-start justify-between mb-4">
              <div className="flex flex-col">
                 <span className="text-[10px] font-bold uppercase tracking-widest text-theme-muted mb-1">{t("dashboard.controlDeck.config")}</span>
                 <div className="flex items-center gap-2">
                    {status.config_exists ? (
                        <div className="flex items-center gap-1.5 text-green-400">
                           <CheckCircle className="w-4 h-4" />
                           <span className="font-bold text-sm">{t("dashboard.controlDeck.loaded")}</span>
                        </div>
                    ) : (
                        <div className="flex items-center gap-1.5 text-red-400">
                           <AlertCircle className="w-4 h-4" />
                           <span className="font-bold text-sm">{t("dashboard.controlDeck.missing")}</span>
                        </div>
                    )}
                 </div>
              </div>
              <div className="p-2 rounded-xl bg-theme-hover">
                 <FileText className="w-6 h-6 text-theme-muted" />
              </div>
           </div>
           <div className="mt-auto space-y-3">
              {(version.local || version.remote) && (
                  <div className="flex items-center justify-between p-2 rounded bg-theme-hover/50 border border-theme">
                     <span className="text-xs text-theme-muted">{t("dashboard.controlDeck.versionAbbr")}</span>
                     <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-theme-primary">v{version.local || version.remote}</span>
                        {version.is_update_available && (
                           <span className="flex h-2 w-2 rounded-full bg-green-400 animate-pulse" title={t("dashboard.updateAvailable")}></span>
                        )}
                     </div>
                  </div>
              )}
              {status.config_exists ? (
                  <Link to="/config" className="flex items-center justify-center w-full gap-2 py-1.5 rounded text-xs font-bold text-theme-primary hover:bg-theme-primary/10 transition-colors border border-transparent hover:border-theme-primary/20">
                     {t("dashboard.controlDeck.editConfig")} <ArrowRight className="w-3 h-3" />
                  </Link>
              ) : (
                  <Link to="/config" className="flex items-center justify-center w-full gap-2 py-1.5 rounded text-xs font-bold text-white bg-theme-primary hover:bg-theme-primary/90 transition-colors">
                     {t("dashboard.controlDeck.createConfig")}
                  </Link>
              )}
           </div>
        </div>
        </div>
        {status.running && (
          <div className="relative bg-gradient-to-r from-orange-500/10 to-red-500/10 border-t border-orange-500/20 px-5 py-3 flex items-center gap-3">
            <div className="absolute top-0 left-0 w-1 h-full bg-orange-500"></div>
            <div className="p-1.5 bg-orange-500/20 rounded-lg animate-pulse flex-shrink-0">
              <Zap className="w-4 h-4 text-orange-400" />
            </div>
            <div className="min-w-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h3 className="text-sm font-semibold text-orange-100 whitespace-nowrap">
                {t("dashboard.banners.executionInProgress")}
              </h3>
              <p className="text-xs text-orange-200/75">
                {t("dashboard.banners.reviewLogs")}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderDashboardCards = () => {
    const cardComponents = {
      statusCards: renderControlDeck(),
      runtimeStats: visibleCards.runtimeStats && (
        <RuntimeStats
          key="runtimeStats"
          refreshTrigger={runtimeStatsRefreshTrigger}
          onHasDataChange={setHasRuntimeHistory}
        />
      ),
      recentAssets: visibleCards.recentAssets && (
        <RecentAssets
          key="recentAssets"
          refreshTrigger={runtimeStatsRefreshTrigger}
          onHasAssetsChange={setHasRecentAssets}
        />
      ),
      logViewer: visibleCards.logViewer && (
        <div
          key="logViewer"
          className="bg-theme-card rounded-xl p-6 border border-theme hover:border-theme-primary/50 transition-all shadow-sm"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex-1">
              <div className="flex items-center gap-3">
                <h2 className="text-xl font-semibold text-theme-text flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-theme-primary/10">
                    <FileText className="w-5 h-5 text-theme-primary" />
                  </div>
                  {t("dashboard.liveLogFeed")}
                </h2>
                {wsConnected && (
                  <span className="flex items-center gap-1.5 px-2 py-1 bg-green-500/10 border border-green-500/30 rounded text-xs text-green-400">
                    <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
                    <Wifi className="w-3 h-3" />
                    Live
                  </span>
                )}
              </div>
              {status.running && status.active_log && allLogs.length > 0 && (
                <p
                  className="text-xs text-theme-muted mt-2"
                  style={{ marginLeft: "calc(2.25rem + 0.75rem)" }}
                >
                  {t("dashboard.readingFrom")}:{" "}
                  <span className="font-mono text-theme-primary">
                    {status.current_mode
                      ? getLogFileForMode(status.current_mode)
                      : status.active_log}
                  </span>
                  <span className="ml-3 text-xs text-theme-muted/70">
                    ({allLogs.length} {t("dashboard.linesLoaded")})
                  </span>
                </p>
              )}
            </div>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 cursor-pointer">
                <span className="text-sm font-medium text-theme-text">
                  {t("dashboard.autoScroll")}
                </span>
                <button
                  onClick={() => {
                    const newAutoScrollState = !autoScroll;
                    setAutoScroll(newAutoScrollState);
                    userHasScrolled.current = false;
                    if (newAutoScrollState && logContainerRef.current) {
                      setTimeout(() => {
                        if (logContainerRef.current) {
                          logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
                        }
                      }, 100);
                    }
                  }}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    autoScroll ? "bg-theme-primary" : "bg-theme-hover"
                  }`}
                  title={autoScroll ? t("dashboard.autoScrollEnabled") : t("dashboard.autoScrollDisabled")}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      autoScroll ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </label>
            </div>
          </div>
          <div className="bg-black rounded-lg overflow-hidden border-2 border-theme shadow-sm">
            {status.running && allLogs && allLogs.length > 0 ? (
              <div
                ref={logContainerRef}
                className="font-mono text-[11px] leading-relaxed max-h-96 overflow-y-auto"
              >
                {allLogs.map((line, index) => {
                  const parsed = parseLogLine(line);
                  if (parsed.raw === null) return null;
                  if (parsed.raw) {
                    return (
                      <div
                        key={`log-${index}`}
                        className="px-3 py-1.5 hover:bg-gray-900/50 transition-colors border-l-2 border-transparent hover:border-theme-primary/50"
                        style={{ color: "#9ca3af" }}
                      >
                        {parsed.raw}
                      </div>
                    );
                  }
                  const logColor = getLogColor(parsed.level);
                  return (
                    <div
                      key={`log-${index}`}
                      className="px-3 py-1.5 hover:bg-gray-900/50 transition-colors flex items-center gap-2 border-l-2 border-transparent hover:border-theme-primary/50"
                    >
                      <span style={{ color: "#6b7280" }} className="text-[10px]">[{parsed.timestamp}]</span>
                      <LogLevel level={parsed.level} />
                      <span style={{ color: "#4b5563" }} className="text-[10px]">|L.{parsed.lineNum}|</span>
                      <span style={{ color: logColor }}>{parsed.message}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="px-4 py-12 text-center">
                <FileText className="w-12 h-12 text-gray-600 mx-auto mb-3" />
                <p className="text-gray-500 text-sm font-medium">{t("dashboard.noLogs")}</p>
                <p className="text-gray-600 text-xs mt-1">
                  {status.running ? t("dashboard.waitingForLogs") : t("dashboard.startRunToSeeLogs")}
                </p>
              </div>
            )}
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-gray-600">
            <span className="flex items-center gap-2">
              <Clock className="w-3 h-3" />
              {t("dashboard.autoRefresh")}: {wsConnected ? t("dashboard.live") : "1.5s"}
            </span>
            <span className="text-gray-500">
              {t("dashboard.lastEntries", { count: 25 })} • {status.current_mode ? getLogFileForMode(status.current_mode) : status.active_log || t("dashboard.noActiveLog")}
            </span>
          </div>
        </div>
      )
    };

    return cardOrder.map((key) => cardComponents[key]).filter(Boolean);
  };

  return (
     <div className="workspace-page space-y-6 pb-12">
      <WorkspaceHeader icon={Activity} title={t("dashboard.title")} subtitle={<>{t("dashboard.status")}: <span className={status.running ? "text-green-400" : "text-theme-text"}>{status.running ? t("dashboard.controlDeck.active") : t("dashboard.controlDeck.idle")}</span></>}>
                {!status.running && (
               <Link to="/run-modes" className="workspace-command">
                 <Play className="w-4 h-4" />
                      <span>{t("dashboard.runScript")}</span>
                   </Link>
                )}
             <button onClick={() => setShowCardsModal(true)} className="workspace-icon-button" title={t("dashboard.customize")} aria-label={t("dashboard.customize")}>
               <Edit3 className="w-4 h-4" />
                </button>
      </WorkspaceHeader>
      {status.already_running_detected && (
        <div className="rounded-2xl bg-yellow-900/20 border border-yellow-500/30 p-5 flex items-start gap-4 backdrop-blur-sm animate-in fade-in slide-in-from-top-2">
           <AlertTriangle className="w-6 h-6 text-yellow-500 flex-shrink-0" />
           <div className="flex-1">
              <h3 className="text-base font-bold text-yellow-400 mb-1">{t("dashboard.alreadyRunning")}</h3>
              <p className="text-sm text-yellow-200/80 mb-3">{t("dashboard.alreadyRunningDesc")}</p>
              <button onClick={() => setDeleteConfirm(true)} disabled={loading} className="px-4 py-2 bg-yellow-600/20 hover:bg-yellow-600/30 text-yellow-400 border border-yellow-600/30 rounded-lg text-sm font-medium transition-colors flex items-center gap-2">
                 <Trash2 className="w-4 h-4" /> {t("dashboard.deleteRunningFile")}
              </button>
           </div>
        </div>
      )}
      {showDangerZone && !embedDangerZoneInDeck && (
        <DangerZone
          compact
          status={status}
          loading={loading}
          onStatusUpdate={fetchStatus}
          onSuccess={showSuccess}
          onError={showError}
        />
      )}
      {showGettingStarted && renderGettingStartedCard()}
      {renderDashboardCards()}
      <ConfirmDialog isOpen={deleteConfirm} onClose={() => setDeleteConfirm(false)} onConfirm={deleteRunningFile} title={t("dashboard.deleteConfirmTitle")} message={t("dashboard.deleteConfirmMessage")} confirmText={t("common.delete")} type="warning" />
      {showCardsModal && (
        <div className="app-dialog-backdrop fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <div className="app-dialog-panel bg-theme-card rounded-2xl border border-theme shadow-2xl max-w-md w-full overflow-hidden">
            <div className="p-5 border-b border-theme flex justify-between items-center bg-theme-hover/30">
               <h3 className="font-bold text-theme-text flex items-center gap-2"><Eye className="w-5 h-5 text-theme-primary" /> {t("dashboard.customize")}</h3>
               <button onClick={() => setShowCardsModal(false)}><X className="w-5 h-5 text-theme-muted hover:text-theme-text" /></button>
            </div>
            <div className="p-5 space-y-2">
               {cardOrder.map((key, idx) => (
                  <div key={key} draggable onDragStart={(e) => handleDragStart(e, idx)} onDragOver={(e) => handleDragOver(e, idx)} onDragEnd={handleDragEnd} className={`p-3 rounded-xl border border-theme bg-theme-card flex items-center justify-between hover:border-theme-primary/50 transition-all cursor-move ${draggedItem === idx ? "opacity-50" : ""}`}>
                     <div className="flex items-center gap-3"><GripVertical className="w-5 h-5 text-theme-muted" /><span className="font-medium text-theme-text">{cardLabels[key]}</span></div>
                     <input type="checkbox" checked={visibleCards[key]} onChange={() => toggleCardVisibility(key)} className="w-5 h-5 accent-theme-primary rounded cursor-pointer" />
                  </div>
               ))}
            </div>
            <div className="p-5 border-t border-theme bg-theme-hover/30 flex justify-end">
               <button onClick={() => setShowCardsModal(false)} className="px-5 py-2 bg-theme-primary text-white rounded-lg font-medium hover:bg-theme-primary/90 transition-colors">{t("common.done")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default Dashboard;