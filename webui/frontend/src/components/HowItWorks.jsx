import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import AutoTriggers from "./AutoTriggers";
import {
  Image,
  Sparkles,
  Upload,
  Database,
  Zap,
  CheckCircle,
  ChevronRight,
  FileImage,
  Globe,
  Server,
  RefreshCw,
  Shield,
  Palette,
  Film,
  Tv,
  Layout,
  ArrowRight,
  ExternalLink,
  Webhook,
  FileCode,
  Radio,
  Layers,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  WorkspaceCard,
  WorkspaceControlBar,
  WorkspaceShell,
} from "./workspace";

function HowItWorks() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSection = searchParams.get("tab") === "auto-triggers" ? "auto-triggers" : "overview";
  const setActiveSection = (tab) => {
    setSearchParams(tab === "overview" ? {} : { tab });
  };
  const [expandedStep, setExpandedStep] = useState(null);
  const [integrationMethod, setIntegrationMethod] = useState("webhook"); // 'webhook' or 'script'

  const workflowSteps = [
    {
      id: 1,
      title: t("howItWorks.steps.libraryScanning.title"),
      icon: Database,
      description: t("howItWorks.steps.libraryScanning.description"),
      details: t("howItWorks.steps.libraryScanning.details", {
        returnObjects: true,
      }),
    },
    {
      id: 2,
      title: t("howItWorks.steps.artworkDiscovery.title"),
      icon: Globe,
      description: t("howItWorks.steps.artworkDiscovery.description"),
      details: t("howItWorks.steps.artworkDiscovery.details", {
        returnObjects: true,
      }),
    },
    {
      id: 3,
      title: t("howItWorks.steps.imageProcessing.title"),
      icon: Sparkles,
      description: t("howItWorks.steps.imageProcessing.description"),
      details: t("howItWorks.steps.imageProcessing.details", {
        returnObjects: true,
      }),
    },
    {
      id: 4,
      title: t("howItWorks.steps.assetOrganization.title"),
      icon: Layers,
      description: t("howItWorks.steps.assetOrganization.description"),
      details: t("howItWorks.steps.assetOrganization.details", {
        returnObjects: true,
      }),
    },
    {
      id: 5,
      title: t("howItWorks.steps.mediaServerUpload.title"),
      icon: Upload,
      description: t("howItWorks.steps.mediaServerUpload.description"),
      details: t("howItWorks.steps.mediaServerUpload.details", {
        returnObjects: true,
      }),
    },
  ];

  const supportedTypes = [
    {
      icon: FileImage,
      title: t("howItWorks.assetTypes.posters.title"),
      description: t("howItWorks.assetTypes.posters.description"),
    },
    {
      icon: Image,
      title: t("howItWorks.assetTypes.backgrounds.title"),
      description: t("howItWorks.assetTypes.backgrounds.description"),
    },
    {
      icon: Tv,
      title: t("howItWorks.assetTypes.seasons.title"),
      description: t("howItWorks.assetTypes.seasons.description"),
    },
    {
      icon: Film,
      title: t("howItWorks.assetTypes.titleCards.title"),
      description: t("howItWorks.assetTypes.titleCards.description"),
    },
    {
      icon: Layout,
      title: t("howItWorks.assetTypes.squareArt.title"),
      description: t("howItWorks.assetTypes.squareArt.description"),
    },
  ];

  const keyFeatures = [
    {
      icon: Zap,
      title: t("howItWorks.features.multiSource.title"),
      text: t("howItWorks.features.multiSource.text"),
    },
    {
      icon: Palette,
      title: t("howItWorks.features.customOverlays.title"),
      text: t("howItWorks.features.customOverlays.text"),
    },
    {
      icon: Shield,
      title: t("howItWorks.features.smartFiltering.title"),
      text: t("howItWorks.features.smartFiltering.text"),
    },
    {
      icon: RefreshCw,
      title: t("howItWorks.features.autoSync.title"),
      text: t("howItWorks.features.autoSync.text"),
    },
    {
      icon: Layout,
      title: t("howItWorks.features.kometaCompatible.title"),
      text: t("howItWorks.features.kometaCompatible.text"),
    },
    {
      icon: Server,
      title: t("howItWorks.features.crossPlatform.title"),
      text: t("howItWorks.features.crossPlatform.text"),
    },
  ];

  return (
    <WorkspaceShell>
      {/* Header */}
      <WorkspaceControlBar
        icon={Zap}
        title={t("howItWorks.header.title")}
        meta={
          <div className="inline-flex items-center rounded-md border border-theme bg-theme-bg p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => setActiveSection("overview")}
              className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                activeSection === "overview"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <span>{t("howItWorks.tabs.overview", "Overview")}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("auto-triggers")}
              className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                activeSection === "auto-triggers"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{t("nav.autoTriggers")}</span>
            </button>
          </div>
        }
      />

      {activeSection === "auto-triggers" ? (
        <AutoTriggers embedded />
      ) : (
      <>

      {/* Workflow Steps */}
      <WorkspaceCard padding="sm" className="space-y-3">
        <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
          <Zap className="w-4 h-4 text-theme-primary" />
          {t("howItWorks.workflow.title")}
        </h2>

        <div className="space-y-2">
          {workflowSteps.map((step) => {
            const Icon = step.icon;
            const isExpanded = expandedStep === step.id;

            return (
              <div
                key={step.id}
                className="bg-theme-bg border border-theme rounded-lg p-3 transition-colors cursor-pointer hover:border-theme-primary"
                onClick={() => setExpandedStep(isExpanded ? null : step.id)}
              >
                <div className="flex items-start gap-3">
                  {/* Step Number & Icon */}
                  <div className="w-8 h-8 rounded-md bg-theme-card border border-theme flex items-center justify-center shrink-0 relative">
                    <Icon className="w-4 h-4 text-theme-primary" />
                    <span className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-theme-primary rounded-full flex items-center justify-center text-[10px] font-bold text-white">
                      {step.id}
                    </span>
                  </div>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <h3 className="text-xs sm:text-sm font-semibold text-theme-text break-words">
                        {step.title}
                      </h3>
                      <ChevronRight
                        className={`w-4 h-4 text-theme-muted transition-transform duration-200 flex-shrink-0 ${
                          isExpanded ? "rotate-90" : ""
                        }`}
                      />
                    </div>
                    <p className="text-theme-muted text-xs break-words">
                      {step.description}
                    </p>

                    {/* Expandable Details */}
                    {isExpanded && (
                      <div className="space-y-1.5 pt-2.5 mt-2.5 border-t border-theme">
                        {step.details.map((detail, idx) => (
                          <div
                            key={idx}
                            className="flex items-start gap-2 text-xs text-theme-text"
                          >
                            <CheckCircle className="w-3.5 h-3.5 flex-shrink-0 text-theme-primary mt-0.5" />
                            <span className="break-words">{detail}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </WorkspaceCard>

      {/* Supported Asset Types */}
      <WorkspaceCard padding="sm" className="space-y-3">
        <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
          <Image className="w-4 h-4 text-theme-primary" />
          {t("howItWorks.assetTypes.title")}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {supportedTypes.map((type, index) => {
            const Icon = type.icon;
            return (
              <div
                key={index}
                className="bg-theme-bg border border-theme rounded-lg p-3 hover:border-theme-primary transition-colors"
              >
                <div className="w-8 h-8 rounded-md bg-theme-card border border-theme flex items-center justify-center mb-2">
                  <Icon className="w-4 h-4 text-theme-primary" />
                </div>
                <h3 className="font-semibold text-theme-text mb-1 text-xs">
                  {type.title}
                </h3>
                <p className="text-[11px] text-theme-muted">{type.description}</p>
              </div>
            );
          })}
        </div>
      </WorkspaceCard>

      {/* Key Features Grid */}
      <WorkspaceCard padding="sm" className="space-y-3">
        <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
          <Sparkles className="w-4 h-4 text-theme-primary" />
          {t("howItWorks.features.title")}
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {keyFeatures.map((feature, index) => {
            const Icon = feature.icon;
            return (
              <div
                key={index}
                className="bg-theme-bg border border-theme rounded-lg p-3 hover:border-theme-primary transition-colors"
              >
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-md bg-theme-card border border-theme flex items-center justify-center flex-shrink-0">
                    <Icon className="w-4 h-4 text-theme-primary" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-theme-text mb-0.5 text-xs">
                      {feature.title}
                    </h3>
                    <p className="text-[11px] text-theme-muted">{feature.text}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </WorkspaceCard>

      {/* Media Server Plugins & Real-Time Sync */}
      <WorkspaceCard padding="sm" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-theme">
          <div>
            <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2">
              <Server className="w-4 h-4 text-theme-primary" />
              {t("howItWorks.plugins.title", "Media Server Plugins & Real-Time Sync")}
            </h2>
            <p className="text-xs text-theme-muted mt-0.5">
              {t("howItWorks.plugins.subtitle", "Direct middleware plugins for Jellyfin and Emby that map local assets and listen for real-time WebSocket updates.")}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 w-fit">
            <Radio className="w-3 h-3 animate-pulse" />
            Live WebSocket
          </span>
        </div>

        {/* Plugin Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Jellyfin Card */}
          <div className="bg-theme-bg border border-theme rounded-lg p-3.5 flex flex-col justify-between hover:border-theme-primary transition-colors">
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
                    <Server className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-theme-text">
                      {t("howItWorks.plugins.jellyfin.title", "Posterizarr for Jellyfin")}
                    </h3>
                    <span className="text-[11px] text-theme-muted font-mono">
                      {t("howItWorks.plugins.jellyfin.tag", "Jellyfin 10.11 / 12.0 (.NET 9 & 10)")}
                    </span>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-theme-card text-theme-primary border border-theme-primary shrink-0">
                  {t("howItWorks.plugins.jellyfin.badge", "Official Plugin")}
                </span>
              </div>

              <p className="text-xs text-theme-muted leading-relaxed">
                {t("howItWorks.plugins.jellyfin.description", "Acts as a local asset proxy for Jellyfin. Automatically maps posters, backgrounds, season posters, and titlecards from your shared /assets folder to library items.")}
              </p>

              <div className="space-y-1.5 pt-2 border-t border-theme">
                {t("howItWorks.plugins.jellyfin.features", { returnObjects: true })?.map((feat, i) => (
                  <div key={i} className="flex items-start gap-2 text-xs text-theme-text">
                    <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3">
              <a
                href="https://fscorrupt.github.io/posterizarr/jellyfin_plugin/"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-theme-primary hover:opacity-90 text-white rounded-md text-xs font-medium transition-opacity"
              >
                <span>{t("howItWorks.plugins.jellyfin.button", "Jellyfin Plugin Docs")}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {/* Emby Card */}
          <div className="bg-theme-bg border border-theme rounded-lg p-3.5 flex flex-col justify-between hover:border-theme-primary transition-colors">
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-green-500/10 border border-green-500/30 flex items-center justify-center text-green-400 shrink-0">
                    <Server className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-theme-text">
                      {t("howItWorks.plugins.emby.title", "Posterizarr for Emby")}
                    </h3>
                    <span className="text-[11px] text-theme-muted font-mono">
                      {t("howItWorks.plugins.emby.tag", "Emby Server (.NET 8)")}
                    </span>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-theme-card text-theme-primary border border-theme-primary shrink-0">
                  {t("howItWorks.plugins.emby.badge", "Official Plugin")}
                </span>
              </div>

              <p className="text-xs text-theme-muted leading-relaxed">
                {t("howItWorks.plugins.emby.description", "Ported middleware for Emby Server. Provides local asset mapping, scheduled background sync tasks, and instantaneous artwork updates via WebSockets.")}
              </p>

              <div className="space-y-1.5 pt-2 border-t border-theme">
                {t("howItWorks.plugins.emby.features", { returnObjects: true })?.map((feat, i) => (
                  <div key={i} className="flex items-start gap-2 text-xs text-theme-text">
                    <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3">
              <a
                href="https://fscorrupt.github.io/posterizarr/emby_plugin/"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-theme-primary hover:opacity-90 text-white rounded-md text-xs font-medium transition-opacity"
              >
                <span>{t("howItWorks.plugins.emby.button", "Emby Plugin Docs")}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>

        {/* Real-Time WebSocket Architecture Callout */}
        <div className="bg-theme-bg border border-theme rounded-lg p-3.5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-theme pb-2">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400" />
              <h3 className="font-semibold text-theme-text text-xs sm:text-sm">
                {t("howItWorks.plugins.realtimeBridge.title", "How Real-Time WebSocket Sync Works")}
              </h3>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/30 w-fit">
              {t("howItWorks.plugins.realtimeBridge.badge", "Instant Push Bridge")}
            </span>
          </div>

          <p className="text-xs text-theme-muted">
            {t("howItWorks.plugins.realtimeBridge.description", "Posterizarr provides an active event stream so Jellyfin and Emby stay synchronized immediately without waiting for daily scheduled tasks or manual triggers:")}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="p-2.5 rounded-md bg-theme-card border border-theme space-y-1">
              <div className="font-semibold text-theme-primary flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-theme-primary text-white flex items-center justify-center text-[10px] font-bold">1</span>
                Asset Action
              </div>
              <p className="text-[11px] text-theme-muted leading-relaxed">
                {t("howItWorks.plugins.realtimeBridge.step1", "Save or overlay-process any poster, background, season, or titlecard in Posterizarr WebUI.")}
              </p>
            </div>

            <div className="p-2.5 rounded-md bg-theme-card border border-theme space-y-1">
              <div className="font-semibold text-theme-primary flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-theme-primary text-white flex items-center justify-center text-[10px] font-bold">2</span>
                WebSocket Broadcast
              </div>
              <p className="text-[11px] text-theme-muted leading-relaxed">
                {t("howItWorks.plugins.realtimeBridge.step2", "Posterizarr dispatches an asset_updated payload over WebSocket (/ws/events).")}
              </p>
            </div>

            <div className="p-2.5 rounded-md bg-theme-card border border-theme space-y-1">
              <div className="font-semibold text-theme-primary flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-theme-primary text-white flex items-center justify-center text-[10px] font-bold">3</span>
                Security Validation
              </div>
              <p className="text-[11px] text-theme-muted leading-relaxed">
                {t("howItWorks.plugins.realtimeBridge.step3", "Plugin authenticates via X-API-Key HTTP header and validates paths against directory traversal (CWE-22).")}
              </p>
            </div>

            <div className="p-2.5 rounded-md bg-theme-card border border-theme space-y-1">
              <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-emerald-500/20 flex items-center justify-center text-[10px] font-bold">4</span>
                Instant Media Refresh
              </div>
              <p className="text-[11px] text-theme-muted leading-relaxed">
                {t("howItWorks.plugins.realtimeBridge.step4", "The plugin updates the target Movie, Series, Season, or Episode immediately and caches its hash.")}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2 text-xs text-theme-muted bg-theme-card p-2.5 rounded-md border border-theme">
            <Shield className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
            <span>
              {t("howItWorks.plugins.realtimeBridge.note", "Independent Operation: Even if Posterizarr is configured with Plex enabled and Jellyfin/Emby disabled, the plugins monitor the shared /assets folder via WebSocket and update artwork seamlessly.")}
            </span>
          </div>
        </div>
      </WorkspaceCard>

      {/* Getting Started CTA */}
      <WorkspaceCard padding="sm" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-theme">
          <div>
            <h2 className="text-sm font-semibold text-theme-text">
              {t("howItWorks.cta.title")}
            </h2>
            <p className="text-xs text-theme-muted">
              {t("howItWorks.cta.selectMethod")}
            </p>
          </div>

          <div className="inline-flex items-center rounded-md border border-theme bg-theme-bg p-0.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setIntegrationMethod("webhook")}
              className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors ${
                integrationMethod === "webhook"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <Webhook className="w-3.5 h-3.5" />
              <span>{t("howItWorks.integration.webhook")}</span>
            </button>

            <button
              type="button"
              onClick={() => setIntegrationMethod("script")}
              className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors ${
                integrationMethod === "script"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <FileCode className="w-3.5 h-3.5" />
              <span>{t("howItWorks.integration.script")}</span>
            </button>
          </div>
        </div>

        {/* Dynamic CTA Content */}
        <div className="space-y-2.5">
          <p className="text-xs text-theme-muted">
            {integrationMethod === "webhook"
              ? t("howItWorks.integration.webhookDesc")
              : t("howItWorks.integration.scriptDesc")}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {integrationMethod === "webhook" ? (
              <>
                <a
                  href="https://fscorrupt.github.io/posterizarr/modes#sonarrradarr-mode-native-webhook"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-1.5 bg-theme-primary hover:opacity-90 text-white rounded-md text-xs font-medium transition-opacity flex items-center gap-1.5"
                >
                  {t("howItWorks.cta.setupSonarrRadarr")}
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
                <a
                  href="https://fscorrupt.github.io/posterizarr/modes#tautulli-mode-native-webhook"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-1.5 bg-theme-bg hover:bg-theme-hover text-theme-text rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 border border-theme hover:border-theme-primary"
                >
                  {t("howItWorks.cta.setupTautulli")}
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </>
            ) : (
              <>
                <a
                  href="https://fscorrupt.github.io/posterizarr/modes#sonarrradarr-mode-docker"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-1.5 bg-theme-primary hover:opacity-90 text-white rounded-md text-xs font-medium transition-opacity flex items-center gap-1.5"
                >
                  {t("howItWorks.cta.setupArrScript")}
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
                <a
                  href="https://fscorrupt.github.io/posterizarr/modes#tautulli-mode-docker"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-1.5 bg-theme-bg hover:bg-theme-hover text-theme-text rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 border border-theme hover:border-theme-primary"
                >
                  {t("howItWorks.cta.setupTautulliDocker")}
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
                <a
                  href="https://fscorrupt.github.io/posterizarr/modes#tautulli-mode-windows"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-1.5 bg-theme-bg hover:bg-theme-hover text-theme-text rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 border border-theme hover:border-theme-primary"
                >
                  {t("howItWorks.cta.setupTautulliWin")}
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </>
            )}
          </div>
        </div>
      </WorkspaceCard>

      {/* Technical Details */}
      <WorkspaceCard padding="sm" className="space-y-3">
        <h3 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
          <Server className="w-4 h-4 text-theme-primary" />
          {t("howItWorks.technical.title")}
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <div className="flex items-start gap-2">
              <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
              <span
                className="text-theme-text"
                dangerouslySetInnerHTML={{
                  __html: t("howItWorks.technical.smartCaching"),
                }}
              />
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
              <span
                className="text-theme-text"
                dangerouslySetInnerHTML={{
                  __html: t("howItWorks.technical.hashValidation"),
                }}
              />
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
              <span
                className="text-theme-text"
                dangerouslySetInnerHTML={{
                  __html: t("howItWorks.technical.rtlSupport"),
                }}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-start gap-2">
              <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
              <span
                className="text-theme-text"
                dangerouslySetInnerHTML={{
                  __html: t("howItWorks.technical.backupMode"),
                }}
              />
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
              <span
                className="text-theme-text"
                dangerouslySetInnerHTML={{
                  __html: t("howItWorks.technical.automatedCleanup"),
                }}
              />
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
              <span
                className="text-theme-text"
                dangerouslySetInnerHTML={{
                  __html: t("howItWorks.technical.multipleTriggers"),
                }}
              />
            </div>
          </div>
        </div>
      </WorkspaceCard>
      </>
      )}
    </WorkspaceShell>
  );
}

export default HowItWorks;