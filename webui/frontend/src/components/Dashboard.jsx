import React, { useState, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import {
  Play,
  Square,
  AlertCircle,
  CheckCircle,
  Clock,
  Trash2,
  AlertTriangle,
  Zap,
  Activity,
  ExternalLink,
  Settings,
  Wifi,
  Eye,
  Edit3,
  X,
  GripVertical,
  Cpu,
  Server,
  Terminal,
  ArrowRight,
  CalendarClock,
  Rocket,
  Layers,
  Sparkles,
  TestTube,
  BookOpen,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDashboardLoading } from "../context/DashboardLoadingContext";
import RuntimeStats from "./RuntimeStats";
import DangerZone from "./DangerZone";
import RecentAssets from "./RecentAssets";
import { useToast } from "../context/ToastContext";
import ConfirmDialog from "./ConfirmDialog";
import { getUpcomingSchedules } from "../utils/timeUtils";
import {
  canonicalizeMode,
  formatDurationShort,
  formatIntervalShort,
} from "../utils/schedulerTimeline";
import { MODE_ACCENTS } from "./SchedulerTimeline";
import {
  WorkspaceShell,
  WorkspaceControlBar,
  WorkspaceGrid,
  WorkspaceCard,
  WorkspaceActionButton,
} from "./workspace";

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
  const [dynamicOverlaysStatus, setDynamicOverlaysStatus] = useState({
    enabled: false,
    dryRun: false,
  });
  const [wsConnected, setWsConnected] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [allLogs, setAllLogs] = useState([]);
  const [runtimeStatsRefreshTrigger, setRuntimeStatsRefreshTrigger] = useState(0);
  const wsRef = useRef(null);
  const wsConnectingRef = useRef(false);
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

  const connectDashboardWebSocket = async () => {
    if (wsRef.current || wsConnectingRef.current) return;
    wsConnectingRef.current = true;
    try {
      const logFile = status.current_mode ? getLogFileForMode(status.current_mode) : "Scriptlog.log";
      let wsUrl = getWebSocketURL(logFile);
      try {
        const tokenRes = await fetch(`${API_URL}/auth/ws-token`, { method: "POST" });
        if (tokenRes.status === 401) {
          setWsConnected(false);
          return;
        }
        if (tokenRes.ok) {
          const tokenData = await tokenRes.json();
          if (tokenData.auth_required && tokenData.token) {
            wsUrl += `&token=${encodeURIComponent(tokenData.token)}`;
          }
        }
      } catch (e) {}
      if (wsRef.current) return;
      const ws = new WebSocket(wsUrl);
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
    finally { wsConnectingRef.current = false; }
  };

  const disconnectDashboardWebSocket = () => {
    if (reconnectTimeoutRef.current) { clearTimeout(reconnectTimeoutRef.current); reconnectTimeoutRef.current = null; }
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; setWsConnected(false); }
  };

  const fetchDynamicOverlaysStatus = async () => {
    try {
      const response = await fetch(`${API_URL}/dynamic-overlays/settings`);
      if (!response.ok) return;
      const data = await response.json();
      const s = data?.settings || data;
      setDynamicOverlaysStatus({
        enabled: Boolean(s?.enabled),
        dryRun: Boolean(s?.change_detection_dry_run),
      });
    } catch {
      // Non-critical status banner
    }
  };

  useEffect(() => {
    startLoading("dashboard");
    fetchDashboardData(false);
    fetchVersion(true);
    fetchDynamicOverlaysStatus();
    const statusInterval = setInterval(() => { fetchStatus(true); fetchSchedulerStatus(true); fetchSystemInfo(true); }, 3000);
    const versionInterval = setInterval(() => fetchVersion(true, true), 24 * 60 * 60 * 1000);
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        setRuntimeStatsRefreshTrigger((prev) => prev + 1);
        fetchStatus(true); fetchSchedulerStatus(true); fetchSystemInfo(true); fetchDynamicOverlaysStatus();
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
      <WorkspaceCard
        icon={Rocket}
        title={t("dashboard.gettingStarted.title")}
        subtitle={t("dashboard.gettingStarted.subtitle")}
        className="border-theme-primary"
        actions={
          <>
            <WorkspaceActionButton
              onClick={() => window.dispatchEvent(new Event("openOnboarding"))}
            >
              <Rocket className="w-3.5 h-3.5 text-theme-primary" />
              <span>{t("dashboard.gettingStarted.setupWizard")}</span>
            </WorkspaceActionButton>
            <WorkspaceActionButton
              href="https://fscorrupt.github.io/posterizarr/quickstart/"
              target="_blank"
              rel="noopener noreferrer"
            >
              <BookOpen className="w-3.5 h-3.5 text-theme-primary" />
              <span>{t("dashboard.gettingStarted.quickstartLink")}</span>
              <ExternalLink className="w-3 h-3 text-theme-muted" />
            </WorkspaceActionButton>
            <WorkspaceActionButton
              onClick={dismissGettingStarted}
              variant="ghost"
              iconOnly
              aria-label={t("dashboard.gettingStarted.dismiss")}
              title={t("dashboard.gettingStarted.dismiss")}
            >
              <X className="w-3.5 h-3.5" />
            </WorkspaceActionButton>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          {steps.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.step}
                to={item.to}
                className="group flex flex-col justify-between p-3 rounded-lg bg-theme-bg hover:bg-theme-hover border border-theme hover:border-theme-primary transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="p-1.5 rounded-md bg-theme-hover border border-theme text-theme-primary">
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-theme-card border border-theme text-theme-muted">
                      {t("dashboard.gettingStarted.stepLabel", { number: item.step })}
                    </span>
                  </div>
                  <h3 className="text-xs font-semibold text-theme-text group-hover:text-theme-primary transition-colors">
                    {item.title}
                  </h3>
                  <p className="text-[11px] text-theme-muted mt-1 leading-relaxed">
                    {item.description}
                  </p>
                </div>
                <div className="mt-2.5 pt-2 border-t border-theme/60 flex items-center justify-between text-[11px] font-semibold text-theme-primary">
                  <span>{item.cta}</span>
                  <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </Link>
            );
          })}
        </div>

        {schedulerStatus.enabled && (
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-200/90">
            <div className="flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{t("dashboard.gettingStarted.schedulerWarning")}</span>
            </div>
            <Link
              to="/scheduler"
              className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:text-amber-200 shrink-0"
            >
              <span>{t("dashboard.gettingStarted.manageScheduler")}</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        )}
      </WorkspaceCard>
    );
  };

  const renderBackgroundTasksStrip = () => {
    if (!Array.isArray(schedulerStatus.background_monitors)) return null;
    const allMonitors = schedulerStatus.background_monitors;
    const activeUserMonitors = allMonitors.filter(
      (m) => m.category === "monitor" && (m.enabled || m.running)
    );
    const activeSystemTasks = allMonitors.filter(
      (m) => m.category === "system" && (m.enabled || m.running)
    );
    const totalActive = activeUserMonitors.length + activeSystemTasks.length;
    if (totalActive === 0) return null;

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

    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-widest text-theme-muted shrink-0 mr-1">
            {t("dashboard.controlDeck.backgroundTasks", "Background Tasks")}
          </span>
          {[...activeUserMonitors, ...activeSystemTasks].map((mon) => {
            const shortName = t(
              `schedulerSettings.backgroundMonitors.items.${mon.id}.shortName`,
              t(`schedulerSettings.backgroundMonitors.items.${mon.id}.name`, mon.id)
            );
            const est = formatEstTime(mon.next_run);
            const intervalText = formatIntervalShort(mon.interval_minutes);
            const isSystem = mon.category === "system";
            const badgeText = mon.running
              ? t("dashboard.controlDeck.running", "Running")
              : est
              ? `~${est}`
              : mon.schedule_type === "continuous"
              ? t("schedulerSettings.backgroundMonitors.continuous", "Continuous")
              : intervalText;
            const tooltip = [
              shortName,
              intervalText ||
                (mon.schedule_type === "continuous"
                  ? t("schedulerSettings.backgroundMonitors.continuous", "Continuous")
                  : null),
              est ? `~${est}` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <Link
                key={mon.id}
                to={mon.config_path || "/scheduler#background-monitors"}
                title={tooltip}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-theme-bg hover:bg-theme-hover border border-theme hover:border-cyan-500/40 text-[11px] transition-colors"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    mon.running
                      ? "bg-green-400 animate-pulse"
                      : isSystem
                      ? "bg-emerald-400"
                      : "bg-cyan-400"
                  }`}
                />
                <span className="text-theme-text font-medium">{shortName}</span>
                {badgeText && (
                  <span className="font-mono text-[10px] text-theme-muted">
                    {badgeText}
                  </span>
                )}
              </Link>
            );
          })}
        </div>

        <Link
          to="/scheduler#background-monitors"
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 transition-colors shrink-0"
        >
          <span>
            {t("dashboard.controlDeck.activeMonitors", {
              count: totalActive,
              defaultValue: "{{count}} active",
            })}
          </span>
          <ArrowRight className="w-3 h-3" />
        </Link>
      </div>
    );
  };

  const renderControlBar = () => {
    const versionValue = version.local || version.remote;
    const topBanner =
      showDangerZone || status.running ? (
        <>
          {showDangerZone && (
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
          {status.running && (
            <div className="bg-orange-500/10 border-b border-orange-500/20 px-3.5 py-2 flex items-center gap-2.5">
              <span className="p-1 bg-orange-500/20 rounded-md animate-pulse shrink-0">
                <Zap className="w-3.5 h-3.5 text-orange-400" />
              </span>
              <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                <span className="font-semibold text-orange-200 whitespace-nowrap">
                  {t("dashboard.banners.executionInProgress")}
                </span>
                <span className="text-orange-200/75">
                  {t("dashboard.banners.reviewLogs")}
                </span>
              </div>
            </div>
          )}
        </>
      ) : null;

    const metaPills = (
      <>
        <span
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium ${
            status.running
              ? "bg-green-500/10 border-green-500/30 text-green-300"
              : "bg-theme-bg border-theme text-theme-muted"
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              status.running ? "bg-green-400 animate-pulse" : "bg-zinc-500"
            }`}
          />
          <span className="font-semibold">
            {status.running
              ? t("dashboard.controlDeck.running")
              : t("dashboard.controlDeck.idle")}
          </span>
          {status.running && status.current_mode && (
            <span className="font-mono capitalize text-green-200">
              · {status.current_mode}
            </span>
          )}
          {status.running && status.pid && (
            <span className="font-mono text-green-200/75">
              · PID {status.pid}
            </span>
          )}
        </span>

        <Link
          to="/config"
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] transition-colors ${
            status.config_exists
              ? "bg-theme-bg border-theme hover:border-theme-primary text-theme-muted hover:text-theme-text"
              : "bg-red-500/10 border-red-500/30 text-red-300"
          }`}
        >
          {status.config_exists ? (
            <CheckCircle className="w-3 h-3 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />
          )}
          <span>{t("dashboard.controlDeck.config")}:</span>
          <span
            className={
              status.config_exists
                ? "text-emerald-400 font-medium"
                : "text-red-300 font-medium"
            }
          >
            {status.config_exists
              ? t("dashboard.controlDeck.loaded")
              : t("dashboard.controlDeck.missing")}
          </span>
        </Link>

        {versionValue && (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-[11px] font-mono text-theme-primary font-semibold">
            <span>v{versionValue}</span>
            {version.is_update_available && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse"
                title={t("dashboard.updateAvailable")}
              />
            )}
          </span>
        )}
      </>
    );

    const actionButtons = (
      <>
        {!status.running && (
          <WorkspaceActionButton to="/run-modes" variant="primary">
            <Play className="w-3.5 h-3.5" />
            <span>{t("dashboard.runScript")}</span>
          </WorkspaceActionButton>
        )}
        <WorkspaceActionButton to="/scheduler">
          <CalendarClock className="w-3.5 h-3.5 text-blue-400" />
          <span className="hidden sm:inline">{t("dashboard.controlDeck.scheduler")}</span>
        </WorkspaceActionButton>
        <WorkspaceActionButton to="/config">
          <Settings className="w-3.5 h-3.5 text-theme-muted" />
          <span className="hidden md:inline">{t("dashboard.controlDeck.config")}</span>
        </WorkspaceActionButton>
        <WorkspaceActionButton
          onClick={() => setShowCardsModal(true)}
          iconOnly
          title={t("dashboard.customize")}
          aria-label={t("dashboard.customize")}
        >
          <Edit3 className="w-3.5 h-3.5" />
        </WorkspaceActionButton>
      </>
    );

    return (
      <WorkspaceControlBar
        topBanner={topBanner}
        icon={Activity}
        title={t("dashboard.title")}
        meta={metaPills}
        actions={actionButtons}
        footer={renderBackgroundTasksStrip()}
      />
    );
  };

  const renderUpcomingScheduleCard = () => {
    const upcoming =
      schedulerStatus.enabled && schedulerStatus.schedules?.length > 0
        ? getUpcomingSchedules(schedulerStatus.schedules, schedulerStatus.active_jobs)
        : [];

    const formatRun = (date) =>
      new Date(date).toLocaleString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: schedulerStatus.timezone || undefined,
      });

    const formatDay = (date) =>
      new Date(date).toLocaleDateString([], {
        weekday: "short",
        timeZone: schedulerStatus.timezone || undefined,
      });

    const statusBadge = schedulerStatus.enabled ? (
      <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-blue-300 text-[10px] font-semibold">
        {schedulerStatus.running
          ? t("dashboard.controlDeck.active")
          : t("dashboard.controlDeck.standby")}
      </span>
    ) : (
      <span className="px-1.5 py-0.5 rounded bg-theme-hover border border-theme text-theme-muted text-[10px] font-medium">
        {t("dashboard.controlDeck.disabled")}
      </span>
    );

    return (
      <WorkspaceCard
        icon={CalendarClock}
        iconClassName="text-blue-400"
        title={t("dashboard.controlDeck.scheduler")}
        badge={statusBadge}
        className="h-full"
        actions={
          <WorkspaceActionButton to="/scheduler" variant="ghost">
            <span>{t("dashboard.openPlanner", "Planner")}</span>
            <ArrowRight className="w-3 h-3" />
          </WorkspaceActionButton>
        }
        footer={
          schedulerStatus.enabled && upcoming.length > 0 ? (
            <Link
              to="/scheduler"
              className="flex items-center justify-between gap-2 hover:text-blue-400 transition-colors"
            >
              <span>
                {upcoming.length} {t("dashboard.controlDeck.upcoming").toLowerCase()}
              </span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          ) : null
        }
      >
        {!schedulerStatus.enabled || schedulerStatus.schedules?.length === 0 ? (
          <div className="flex items-center justify-between gap-2 py-2 text-xs text-theme-muted">
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {t("dashboard.controlDeck.noSchedules")}
            </span>
            <Link to="/scheduler" className="text-theme-primary font-medium hover:underline">
              {t("dashboard.configureNow", "Configure")}
            </Link>
          </div>
        ) : upcoming.length === 0 ? (
          <p className="text-xs text-theme-muted py-1">
            {t("dashboard.controlDeck.noUpcomingRuns")}
          </p>
        ) : (
          <div className="space-y-1.5" role="region" aria-label={t("dashboard.controlDeck.scheduler")}>
            {upcoming.slice(0, 4).map(({ schedule, index, nextRun }, position) => {
              const label =
                schedule.description ||
                t(`schedulerSettings.modes.${schedule.mode || "normal"}`);
              const modeKey = canonicalizeMode(schedule.mode || "normal");
              const accent = MODE_ACCENTS[modeKey] || MODE_ACCENTS.normal;
              const rawAvg = schedulerStatus.mode_metrics?.[modeKey]?.avg_duration_seconds;
              const avgDur = formatDurationShort(rawAvg > 0 ? rawAvg : null);

              return (
                <Link
                  key={index}
                  to="/scheduler"
                  title={`${formatDay(nextRun)} ${formatRun(nextRun)} - ${label}`}
                  className={`flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg bg-theme-bg border border-l-4 border-theme hover:border-theme-primary transition-colors ${accent.borderL}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-11 shrink-0 leading-tight">
                      <div
                        className={`font-mono tabular-nums text-xs ${
                          position === 0
                            ? "font-bold text-theme-text"
                            : "font-medium text-theme-muted"
                        }`}
                      >
                        {formatRun(nextRun)}
                      </div>
                      <div className="text-[10px] text-theme-muted">
                        {formatDay(nextRun)}
                      </div>
                    </div>
                    <span
                      className={`text-xs truncate ${
                        position === 0
                          ? "font-semibold text-theme-text"
                          : "font-medium text-theme-muted"
                      }`}
                    >
                      {label}
                    </span>
                  </div>
                  {avgDur && (
                    <span className="shrink-0 font-mono text-[10px] text-theme-muted">
                      Ø {avgDur}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </WorkspaceCard>
    );
  };

  const renderSystemCard = () => {
    const unknownText = t("dashboard.controlDeck.unknown");
    const memPct = Number(systemInfo.memory_percent || 0);
    const barColor =
      memPct > 90
        ? "bg-red-500"
        : memPct > 75
        ? "bg-orange-500"
        : "bg-purple-500";

    return (
      <WorkspaceCard
        icon={Server}
        iconClassName="text-purple-400"
        title={t("dashboard.controlDeck.systemInfo")}
        className="h-full"
        subtitle={
          systemInfo.os_version && systemInfo.os_version !== unknownText
            ? `${systemInfo.platform} · ${systemInfo.os_version}`
            : systemInfo.platform
        }
        badge={
          systemInfo.is_docker ? (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-500/15 text-blue-300 border border-blue-500/30">
              {t("dashboard.controlDeck.docker")}
            </span>
          ) : null
        }
        footer={
          <div className="flex items-center justify-between gap-2">
            <span>
              {version.local || version.remote
                ? `${t("dashboard.controlDeck.versionAbbr")} v${version.local || version.remote}`
                : t("dashboard.controlDeck.config")}
            </span>
            <Link
              to="/config"
              className="inline-flex items-center gap-1 text-theme-primary font-semibold hover:underline"
            >
              <span>
                {status.config_exists
                  ? t("dashboard.controlDeck.editConfig")
                  : t("dashboard.controlDeck.createConfig")}
              </span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        }
      >
        <div className="space-y-2.5">
          {/* CPU Tile */}
          <div className="bg-theme-bg border border-theme rounded-lg px-2.5 py-2 space-y-1">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-theme-muted font-semibold">
              <span>{t("dashboard.controlDeck.cpu")}</span>
              <span className="font-mono text-theme-text">
                {systemInfo.cpu_cores} {t("dashboard.controlDeck.cores")}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-theme-text min-w-0">
              <Cpu className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              <span className="truncate" title={systemInfo.cpu_model}>
                {systemInfo.cpu_model || t("dashboard.controlDeck.genericCpu")}
              </span>
            </div>
          </div>

          {/* Memory Tile */}
          <div className="bg-theme-bg border border-theme rounded-lg px-2.5 py-2 space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[10px]">
              <span className="uppercase tracking-wider text-theme-muted font-semibold">
                {t("dashboard.controlDeck.memory")}
              </span>
              <span
                className={`font-mono font-bold ${
                  memPct > 80 ? "text-red-400" : "text-theme-primary"
                }`}
              >
                {memPct.toFixed(1)}%
              </span>
            </div>
            <div className="h-1.5 w-full bg-theme-hover rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-700 ${barColor}`}
                style={{ width: `${Math.min(100, Math.max(0, memPct))}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-theme-muted">
              <span>
                {systemInfo.used_memory} / {systemInfo.total_memory}
              </span>
              <span>
                {systemInfo.free_memory} {t("dashboard.controlDeck.free")}
              </span>
            </div>
          </div>
        </div>
      </WorkspaceCard>
    );
  };

  const renderLogFeedCard = () => {
    const activeLogName = status.current_mode
      ? getLogFileForMode(status.current_mode)
      : status.active_log || t("dashboard.noActiveLog");
    const hasLogLines = Boolean(status.running && allLogs && allLogs.length > 0);

    return (
      <WorkspaceCard
        key="logViewer"
        icon={Terminal}
        title={t("dashboard.liveLogFeed")}
        padding="none"
        badge={
          <div className="flex items-center gap-1.5">
            {wsConnected && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-green-500/10 border border-green-500/30 rounded text-[10px] font-semibold text-green-400">
                <span className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse" />
                <Wifi className="w-3 h-3" />
                <span>{t("dashboard.live")}</span>
              </span>
            )}
            {hasLogLines && (
              <span className="px-1.5 py-0.5 rounded bg-theme-hover border border-theme font-mono text-[10px] text-theme-muted hidden sm:inline">
                {activeLogName} · {allLogs.length}
              </span>
            )}
          </div>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                const next = !autoScroll;
                setAutoScroll(next);
                userHasScrolled.current = false;
                if (next && logContainerRef.current) {
                  setTimeout(() => {
                    if (logContainerRef.current) {
                      logContainerRef.current.scrollTop =
                        logContainerRef.current.scrollHeight;
                    }
                  }, 100);
                }
              }}
              className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                autoScroll
                  ? "bg-theme-primary text-white border-theme-primary"
                  : "bg-theme-bg text-theme-muted border-theme hover:text-theme-text"
              }`}
              title={
                autoScroll
                  ? t("dashboard.autoScrollEnabled")
                  : t("dashboard.autoScrollDisabled")
              }
            >
              {t("dashboard.autoScroll")}
            </button>
            <WorkspaceActionButton to="/logs" variant="ghost">
              <span>{t("dashboard.viewFullLogs")}</span>
              <ArrowRight className="w-3 h-3" />
            </WorkspaceActionButton>
          </>
        }
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-theme-muted">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3 h-3" />
              {t("dashboard.autoRefresh")}: {wsConnected ? t("dashboard.live") : "1.5s"}
            </span>
            <span className="font-mono text-[10px]">
              {t("dashboard.lastEntries", { count: 25 })} · {activeLogName}
            </span>
          </div>
        }
      >
        {hasLogLines ? (
          <div
            ref={logContainerRef}
            className="bg-black font-mono text-[11px] leading-relaxed max-h-80 overflow-y-auto border-y border-theme/40"
          >
            {allLogs.map((line, index) => {
              const parsed = parseLogLine(line);
              if (parsed.raw === null) return null;
              if (parsed.raw) {
                return (
                  <div
                    key={`log-${index}`}
                    className="px-3 py-1 hover:bg-gray-900/60 transition-colors border-l-2 border-transparent hover:border-theme-primary"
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
                  className="px-3 py-1 hover:bg-gray-900/60 transition-colors flex items-center gap-2 border-l-2 border-transparent hover:border-theme-primary"
                >
                  <span style={{ color: "#6b7280" }} className="text-[10px] shrink-0">
                    [{parsed.timestamp}]
                  </span>
                  <LogLevel level={parsed.level} />
                  <span style={{ color: "#4b5563" }} className="text-[10px] shrink-0">
                    |L.{parsed.lineNum}|
                  </span>
                  <span style={{ color: logColor }}>{parsed.message}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="px-4 py-4 bg-theme-bg/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="p-1.5 rounded-lg bg-theme-card border border-theme text-theme-muted shrink-0">
                <Terminal className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-theme-text">
                  {t("dashboard.noLogs")}
                </p>
                <p className="text-[11px] text-theme-muted">
                  {status.running
                    ? t("dashboard.waitingForLogs")
                    : t("dashboard.startRunToSeeLogs")}
                </p>
              </div>
            </div>
            <WorkspaceActionButton to="/logs">
              <span>{t("dashboard.viewFullLogs")}</span>
              <ArrowRight className="w-3 h-3" />
            </WorkspaceActionButton>
          </div>
        )}
      </WorkspaceCard>
    );
  };

  const renderOperationalRow = () => {
    const opsCards = [];
    if (visibleCards.statusCards) {
      opsCards.push(<div key="ops-scheduler" className="min-w-0 h-full">{renderUpcomingScheduleCard()}</div>);
    }
    if (visibleCards.runtimeStats) {
      opsCards.push(
        <div key="ops-runtime" className="min-w-0 h-full">
          <RuntimeStats
            refreshTrigger={runtimeStatsRefreshTrigger}
            onHasDataChange={setHasRuntimeHistory}
          />
        </div>
      );
    }
    if (visibleCards.statusCards) {
      opsCards.push(<div key="ops-system" className="min-w-0 h-full">{renderSystemCard()}</div>);
    }
    if (opsCards.length === 0) return null;

    return (
      <WorkspaceGrid key="operationalRow" cols={Math.min(3, opsCards.length)}>
        {opsCards}
      </WorkspaceGrid>
    );
  };

  const renderOrderedSections = () => {
    const sections = [];
    let opsInserted = false;

    cardOrder.forEach((key) => {
      if (key === "statusCards" || key === "runtimeStats") {
        if (!opsInserted) {
          opsInserted = true;
          const row = renderOperationalRow();
          if (row) sections.push(row);
        }
      } else if (key === "recentAssets" && visibleCards.recentAssets) {
        sections.push(
          <RecentAssets
            key="recentAssets"
            refreshTrigger={runtimeStatsRefreshTrigger}
            onHasAssetsChange={setHasRecentAssets}
          />
        );
      } else if (key === "logViewer" && visibleCards.logViewer) {
        sections.push(renderLogFeedCard());
      }
    });

    return sections;
  };

  return (
    <WorkspaceShell>
      {visibleCards.statusCards ? (
        renderControlBar()
      ) : (
        <WorkspaceControlBar
          topBanner={
            showDangerZone ? (
              <DangerZone
                compact
                embedded
                status={status}
                loading={loading}
                onStatusUpdate={fetchStatus}
                onSuccess={showSuccess}
                onError={showError}
              />
            ) : null
          }
          icon={Activity}
          title={t("dashboard.title")}
          actions={
            <>
              {!status.running && (
                <WorkspaceActionButton to="/run-modes" variant="primary">
                  <Play className="w-3.5 h-3.5" />
                  <span>{t("dashboard.runScript")}</span>
                </WorkspaceActionButton>
              )}
              <WorkspaceActionButton
                onClick={() => setShowCardsModal(true)}
                iconOnly
                title={t("dashboard.customize")}
                aria-label={t("dashboard.customize")}
              >
                <Edit3 className="w-3.5 h-3.5" />
              </WorkspaceActionButton>
            </>
          }
        />
      )}

      {dynamicOverlaysStatus.enabled && dynamicOverlaysStatus.dryRun && (
        <div className="rounded-xl bg-amber-900/20 border border-amber-500/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-amber-300">
                {t("dashboard.dynamicOverlaysDryRunTitle")}
              </h3>
              <p className="text-xs text-amber-200/80 mt-0.5">
                {t("dashboard.dynamicOverlaysDryRunDesc")}
              </p>
            </div>
          </div>
          <Link
            to="/dynamic-overlays"
            className="px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 text-amber-200 border border-amber-500/30 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>{t("dashboard.openDynamicOverlays")}</span>
          </Link>
        </div>
      )}

      {status.already_running_detected && (
        <div className="rounded-xl bg-yellow-900/20 border border-yellow-500/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-5 h-5 text-yellow-500 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-yellow-400">
                {t("dashboard.alreadyRunning")}
              </h3>
              <p className="text-xs text-yellow-200/80 mt-0.5">
                {t("dashboard.alreadyRunningDesc")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDeleteConfirm(true)}
            disabled={loading}
            className="px-3 py-1.5 bg-yellow-600/20 hover:bg-yellow-600/30 text-yellow-300 border border-yellow-600/30 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t("dashboard.deleteRunningFile")}</span>
          </button>
        </div>
      )}

      {showGettingStarted && renderGettingStartedCard()}

      {renderOrderedSections()}

      <ConfirmDialog
        isOpen={deleteConfirm}
        onClose={() => setDeleteConfirm(false)}
        onConfirm={deleteRunningFile}
        title={t("dashboard.deleteConfirmTitle")}
        message={t("dashboard.deleteConfirmMessage")}
        confirmText={t("common.delete")}
        type="warning"
      />

      {showCardsModal && (
        <div
          className="app-dialog-backdrop fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={() => setShowCardsModal(false)}
        >
          <div
            className="app-dialog-panel bg-theme-card rounded-xl border border-theme shadow-2xl max-w-md w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-theme flex justify-between items-center bg-theme-bg">
              <h3 className="text-sm font-bold text-theme-text flex items-center gap-2">
                <Eye className="w-4 h-4 text-theme-primary" />
                <span>{t("dashboard.customize")}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowCardsModal(false)}
                className="p-1 rounded-lg text-theme-muted hover:text-theme-text hover:bg-theme-hover transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2">
              {cardOrder.map((key, idx) => (
                <div
                  key={key}
                  draggable
                  onDragStart={(e) => handleDragStart(e, idx)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDragEnd={handleDragEnd}
                  className={`p-2.5 rounded-lg border border-theme bg-theme-bg flex items-center justify-between hover:border-theme-primary transition-colors cursor-move ${
                    draggedItem === idx ? "opacity-50" : ""
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <GripVertical className="w-4 h-4 text-theme-muted" />
                    <span className="text-xs font-medium text-theme-text">
                      {cardLabels[key]}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={visibleCards[key]}
                    onChange={() => toggleCardVisibility(key)}
                    className="w-4 h-4 accent-theme-primary rounded cursor-pointer"
                  />
                </div>
              ))}
            </div>
            <div className="px-4 py-3 border-t border-theme bg-theme-bg flex justify-end">
              <button
                type="button"
                onClick={() => setShowCardsModal(false)}
                className="px-4 py-1.5 bg-theme-primary text-white rounded-lg text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                {t("common.done")}
              </button>
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
export default Dashboard;