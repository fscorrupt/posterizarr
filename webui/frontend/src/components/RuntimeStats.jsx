import React, { useState, useEffect, useRef } from "react";
import {
  Clock,
  RefreshCw,
  Loader2,
  Image,
  AlertTriangle,
  ArrowRight,
  Check,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDashboardLoading } from "../context/DashboardLoadingContext";
import {
  WorkspaceCard,
  WorkspaceMetricTile,
  WorkspaceActionButton,
} from "./workspace";

const API_URL = "/api";

let cachedRuntimeStats = null;

function RuntimeStats({ refreshTrigger = 0, onHasDataChange }) {
  const { t } = useTranslation();
  const { startLoading, finishLoading } = useDashboardLoading();
  const hasInitiallyLoaded = useRef(false);
  const [runtimeStats, setRuntimeStats] = useState(
    cachedRuntimeStats || {
      runtime: null,
      total_images: 0,
      posters: 0,
      seasons: 0,
      backgrounds: 0,
      titlecards: 0,
      collections: 0,
      errors: 0,
      tba_skipped: 0,
      jap_chines_skipped: 0,
      notification_sent: false,
      uptime_kuma: null,
      images_cleared: 0,
      folders_cleared: 0,
      space_saved: null,
      script_version: null,
      im_version: null,
      start_time: null,
      end_time: null,
      mode: null,
      timestamp: null,
      source: null,
      fallbacks: 0,
      textless: 0,
      truncated: 0,
      text: 0,
    }
  );
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [migrationStatus, setMigrationStatus] = useState(null);

  const fetchMigrationStatus = async () => {
    try {
      const response = await fetch(
        `${API_URL}/runtime-history/migration-status`
      );
      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setMigrationStatus(data);
        }
      }
    } catch (error) {
      console.debug("Could not fetch migration status:", error);
    }
  };

  const fetchRuntimeStats = async (silent = false) => {
    if (!silent) {
      setRefreshing(true);
    }

    try {
      const response = await fetch(`${API_URL}/runtime-stats`);
      if (!response.ok) {
        console.error("Failed to fetch runtime stats:", response.status);
        if (!hasInitiallyLoaded.current) {
          hasInitiallyLoaded.current = true;
          finishLoading("runtime-stats");
        }
        return;
      }
      const data = await response.json();
      onHasDataChange?.(data.runtime !== null);

      if (!hasInitiallyLoaded.current) {
        hasInitiallyLoaded.current = true;
        finishLoading("runtime-stats");
      }

      if (data.success) {
        cachedRuntimeStats = data;
        setRuntimeStats(data);
      } else {
        cachedRuntimeStats = data;
        setRuntimeStats(data);
      }
    } catch (error) {
      console.error("Error fetching runtime stats:", error);
      if (!hasInitiallyLoaded.current) {
        hasInitiallyLoaded.current = true;
        finishLoading("runtime-stats");
      }
    } finally {
      setLoading(false);
      if (!silent) {
        setTimeout(() => {
          setRefreshing(false);
        }, 500);
      }
    }
  };

  useEffect(() => {
    startLoading("runtime-stats");

    if (cachedRuntimeStats) {
      setRuntimeStats(cachedRuntimeStats);
      onHasDataChange?.(cachedRuntimeStats.runtime !== null);
      setLoading(false);
      if (!hasInitiallyLoaded.current) {
        hasInitiallyLoaded.current = true;
        finishLoading("runtime-stats");
      }
    } else {
      fetchRuntimeStats(true);
    }

    fetchMigrationStatus();

    const interval = setInterval(() => {
      fetchRuntimeStats(true);
    }, 30 * 1000);

    return () => {
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (refreshTrigger > 0) {
      fetchRuntimeStats(true);
    }
  }, [refreshTrigger]);

  if (loading) {
    return (
      <WorkspaceCard icon={Clock} title={t("dashboard.runtimeStats")} className="h-full">
        <div className="flex items-center justify-center py-6">
          <Loader2 className="w-5 h-5 animate-spin text-theme-primary" />
        </div>
      </WorkspaceCard>
    );
  }

  const hasData = runtimeStats.runtime !== null;

  if (!hasData) {
    return null;
  }

  const formattedStartTime = runtimeStats.start_time
    ? new Date(runtimeStats.start_time).toLocaleString("sv-SE").replace("T", " ").slice(5, 16)
    : null;

  const assetBreakdown = [
    { key: "posters", label: t("assets.posters"), value: runtimeStats.posters, dot: "bg-green-400" },
    { key: "seasons", label: t("assets.seasons"), value: runtimeStats.seasons, dot: "bg-orange-400" },
    { key: "titlecards", label: t("assets.titleCards"), value: runtimeStats.titlecards, dot: "bg-cyan-400" },
    { key: "backgrounds", label: t("assets.backgrounds"), value: runtimeStats.backgrounds, dot: "bg-purple-400" },
    ...(runtimeStats.collections > 0
      ? [{ key: "collections", label: t("assets.collections"), value: runtimeStats.collections, dot: "bg-yellow-400" }]
      : []),
  ];

  const qualityChips = [
    { key: "fallbacks", label: t("runtimeStats.fallbacks"), value: runtimeStats.fallbacks || 0, activeClass: "text-amber-400" },
    { key: "textless", label: t("runtimeStats.textless"), value: runtimeStats.textless || 0, activeClass: "text-indigo-400" },
    { key: "truncated", label: t("runtimeStats.truncated"), value: runtimeStats.truncated || 0, activeClass: "text-pink-400" },
    { key: "text", label: t("runtimeStats.text"), value: runtimeStats.text || 0, activeClass: "text-teal-400" },
    { key: "tba", label: t("runtimeStats.tbaSkipped"), value: runtimeStats.tba_skipped || 0, activeClass: "text-slate-300" },
    { key: "jap_chn", label: t("runtimeStats.japChinesSkipped"), value: runtimeStats.jap_chines_skipped || 0, activeClass: "text-slate-300" },
  ];

  const hasCleanupStats =
    (runtimeStats.images_cleared || 0) > 0 ||
    (runtimeStats.folders_cleared || 0) > 0 ||
    (runtimeStats.space_saved && runtimeStats.space_saved !== "0");

  const hasErrors = (runtimeStats.errors || 0) > 0;

  return (
    <WorkspaceCard
      icon={Clock}
      title={t("dashboard.runtimeStats")}
      className="h-full"
      badge={
        runtimeStats.mode ? (
          <span className="px-1.5 py-0.5 rounded bg-theme-hover border border-theme text-[10px] font-mono text-theme-text capitalize">
            {runtimeStats.mode}
          </span>
        ) : null
      }
      actions={
        <>
          <WorkspaceActionButton
            onClick={() => fetchRuntimeStats()}
            disabled={refreshing}
            iconOnly
            title={t("runtimeStats.refreshTooltip")}
            aria-label={t("common.refresh")}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-theme-primary ${
                refreshing ? "animate-spin" : ""
              }`}
            />
          </WorkspaceActionButton>
          <WorkspaceActionButton to="/runtime-history" variant="ghost">
            <span>{t("dashboard.openHistory", "History")}</span>
            <ArrowRight className="w-3 h-3" />
          </WorkspaceActionButton>
        </>
      }
      footer={
        runtimeStats.script_version || runtimeStats.im_version ? (
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
            {runtimeStats.script_version && (
              <span>
                {t("runtimeStats.scriptVersion")}:{" "}
                <strong className="text-theme-primary font-semibold">
                  {runtimeStats.script_version}
                </strong>
              </span>
            )}
            {runtimeStats.im_version && (
              <span>
                {t("runtimeStats.imVersion")}:{" "}
                <strong className="text-theme-text font-semibold">
                  {runtimeStats.im_version}
                </strong>
              </span>
            )}
          </div>
        ) : null
      }
    >
      <div className="space-y-2.5">
        {/* Hero 2-Col KPI Row */}
        <div className="grid grid-cols-2 gap-2">
          <WorkspaceMetricTile
            label={t("runtimeStats.executionTime")}
            value={runtimeStats.runtime}
            valueClassName="text-theme-primary"
            icon={Clock}
            iconClassName="text-purple-400"
            subtext={formattedStartTime ? `${t("dashboard.lastRun")}: ${formattedStartTime}` : null}
          />
          <WorkspaceMetricTile
            label={t("runtimeStats.totalImages")}
            value={runtimeStats.total_images ?? 0}
            icon={hasErrors ? AlertTriangle : Image}
            iconClassName={hasErrors ? "text-red-400" : "text-blue-400"}
            subtext={
              <span className={hasErrors ? "text-red-400 font-semibold" : "text-emerald-400"}>
                {runtimeStats.errors ?? 0} Errors
              </span>
            }
          />
        </div>

        {/* Asset Breakdown Matrix */}
        <div className="grid grid-cols-2 gap-1.5">
          {assetBreakdown.map((item) => (
            <div
              key={item.key}
              className="bg-theme-bg border border-theme rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs min-w-0"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${item.dot}`} />
                <span className="text-theme-muted truncate text-[11px]">
                  {item.label}
                </span>
              </span>
              <span className="font-mono font-semibold tabular-nums text-theme-text shrink-0">
                {item.value ?? 0}
              </span>
            </div>
          ))}
        </div>

        {/* Quality & Skipped Chips */}
        <div className="flex flex-wrap gap-1.5">
          {qualityChips.map((chip) => {
            const count = chip.value;
            return (
              <span
                key={chip.key}
                className="px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-[11px] inline-flex items-center gap-1.5"
              >
                <span className="text-theme-muted">{chip.label}</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    count > 0 ? chip.activeClass : "text-theme-muted"
                  }`}
                >
                  {count}
                </span>
              </span>
            );
          })}
        </div>

        {/* Notification & Cleanup Strip */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 border-t border-theme/60 text-[11px]">
          <span className="inline-flex items-center gap-1 text-theme-muted">
            {runtimeStats.notification_sent ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <X className="w-3 h-3 text-theme-muted/70" />
            )}
            <span>{t("runtimeStats.notificationSent")}</span>
          </span>

          <span className="inline-flex items-center gap-1 text-theme-muted">
            {runtimeStats.uptime_kuma ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <X className="w-3 h-3 text-theme-muted/70" />
            )}
            <span>Uptime Kuma</span>
          </span>

          {hasCleanupStats && (
            <span className="font-mono text-[10px] text-emerald-400 ml-auto">
              {runtimeStats.images_cleared || 0} img · {runtimeStats.folders_cleared || 0} dir
              {runtimeStats.space_saved && runtimeStats.space_saved !== "0"
                ? ` · ${runtimeStats.space_saved}`
                : ""}
            </span>
          )}
        </div>
      </div>
    </WorkspaceCard>
  );
}

export default RuntimeStats;