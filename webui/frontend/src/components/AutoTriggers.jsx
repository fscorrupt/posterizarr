import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Zap,
  Activity,
  Tv,
  Film,
  CheckCircle,
  AlertCircle,
  ExternalLink,
  Code,
  Terminal,
  Settings,
  FileCode,
  Info,
  Copy,
  Check,
  Download,
  Globe,
} from "lucide-react";
import {
  WorkspaceActionButton,
  WorkspaceCard,
  WorkspaceControlBar,
  WorkspaceShell,
} from "./workspace";

// Helper function to handle robust copying to clipboard (with fallback)
const robustCopy = (code, id, setCopiedCodeState) => {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopiedCodeState(id);
        setTimeout(() => setCopiedCodeState(null), 2000);
      })
      .catch((err) => {
        console.error("Failed to copy with navigator.clipboard", err);
      });
  } else {
    let textArea;
    try {
      textArea = document.createElement("textarea");
      textArea.value = code;
      textArea.style.position = "fixed";
      textArea.style.top = 0;
      textArea.style.left = 0;
      textArea.style.width = "2em";
      textArea.style.height = "2em";
      textArea.style.padding = 0;
      textArea.style.border = "none";
      textArea.style.outline = "none";
      textArea.style.boxShadow = "none";
      textArea.style.background = "transparent";

      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();

      const successful = document.execCommand("copy");
      if (successful) {
        setCopiedCodeState(id);
        setTimeout(() => setCopiedCodeState(null), 2000);
      }
    } catch (err) {
      console.error("Fallback copy exception", err);
    } finally {
      if (textArea) {
        document.body.removeChild(textArea);
      }
    }
  }
};

// Helper function to render step title with optional download button
const StepTitle = ({ step, onDownload }) => {
  // Safe check for title string
  const titleStr = step?.title?.toString() || "";
  const showDownloadButton = titleStr.includes("Download the Trigger Script");

  return (
    <div className="flex items-center justify-between mb-1.5 gap-2">
      <h3 className="text-xs sm:text-sm font-semibold text-theme-text break-words leading-tight flex-1">
        {titleStr}
      </h3>
      <div className="flex items-center gap-2">
        {showDownloadButton && onDownload && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDownload();
            }}
            className="px-2.5 py-1 bg-theme-primary hover:opacity-90 text-white rounded-md transition-opacity flex items-center gap-1.5 text-xs font-medium flex-shrink-0"
            title="Download script"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Download</span>
          </button>
        )}
      </div>
    </div>
  );
};

// --- New Webhook Component for Arr Apps ---
function WebhookSetupContent({ type }) {
  const { t } = useTranslation();
  const [copiedCode, setCopiedCode] = useState(null);

  const webhookSteps = [
    {
        title: t("autoTriggers.webhookSetup.steps.open", { type }),
        description: t("autoTriggers.webhookSetup.steps.openDesc", { type }),
        substeps: [t("autoTriggers.webhookSetup.steps.connect"), t("autoTriggers.webhookSetup.steps.add")]
    },
    {
        title: t("autoTriggers.webhookSetup.steps.config"),
        description: t("autoTriggers.webhookSetup.steps.configDesc"),
        code: [
            { label: "Name", content: "Posterizarr" },
            { label: "On Import / On Upgrade", content: "Yes" },
            { label: "URL (Query Auth)", content: "http://YOUR_POSTERIZARR_IP:8000/api/webhook/arr?api_key=YOUR_API_KEY" },
            { label: "URL (Header Auth Alternative)", content: "http://YOUR_POSTERIZARR_IP:8000/api/webhook/arr" },
            { label: "Optional Auth Header (Bearer or X-API-Key)", content: "Authorization: Bearer YOUR_API_KEY" },
            { label: "Method", content: "POST" }
        ],
        info: t("autoTriggers.webhookSetup.steps.authInfo")
    }
  ];

  return (
    <div className="space-y-3 animate-in fade-in duration-200">
      <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg px-3 py-2 flex items-center gap-2.5 text-xs text-theme-text">
        <Zap className="w-4 h-4 text-blue-400 flex-shrink-0" />
        <span>
            <strong>{t("autoTriggers.modes.webhookRecommended")}:</strong> {t("autoTriggers.webhookSetup.recommendedNote")}
        </span>
      </div>

      <WorkspaceCard padding="sm" className="space-y-3">
        <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
            <Globe className="w-4 h-4 text-theme-primary" />
            {t("autoTriggers.setupSteps")}
        </h2>

        <div className="space-y-2.5">
            {webhookSteps.map((step, index) => (
                <div key={index} className="bg-theme-bg border border-theme rounded-lg p-3">
                    <div className="flex items-start gap-3">
                        <div className="w-7 h-7 rounded-md bg-theme-primary text-white flex items-center justify-center text-xs font-bold shrink-0">
                            {index + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                            <StepTitle step={step} />
                            <p className="text-theme-muted text-xs mb-2.5 leading-relaxed">{step.description}</p>

                            {step.substeps && (
                                <div className="space-y-1 pl-2.5 border-l-2 border-theme-primary mb-2.5">
                                    {step.substeps.map((ss, si) => (
                                        <div key={si} className="flex items-center gap-2 text-xs text-theme-text">
                                            <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0" /> {ss}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {step.info && (
                                <div className="bg-blue-500/10 border border-blue-500/30 rounded-md px-2.5 py-2 mb-2.5">
                                    <div className="flex items-start gap-2">
                                        <Info className="w-3.5 h-3.5 text-blue-400 mt-0.5 shrink-0" />
                                        <p className="text-xs text-theme-text leading-relaxed">{step.info}</p>
                                    </div>
                                </div>
                            )}

                            {step.code && (
                                <div className="space-y-2 mt-2.5 pt-2.5 border-t border-theme">
                                    {step.code.map((c, ci) => (
                                        <div key={ci} className="space-y-1">
                                            <span className="text-[10px] uppercase font-bold text-theme-muted">{c.label}</span>
                                            <div className="relative">
                                                <pre className="bg-theme-card p-2.5 pr-9 rounded border border-theme text-xs break-all text-theme-text font-mono">{c.content}</pre>
                                                <button
                                                    onClick={() => robustCopy(c.content, `web-${index}-${ci}`, setCopiedCode)}
                                                    className="absolute top-1.5 right-1.5 p-1 rounded bg-theme-bg hover:bg-theme-hover border border-theme transition-colors"
                                                    title="Copy"
                                                >
                                                    {copiedCode === `web-${index}-${ci}` ? <Check className="w-3.5 h-3.5 text-green-500"/> : <Copy className="w-3.5 h-3.5 text-theme-muted"/>}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            ))}
        </div>
      </WorkspaceCard>
    </div>
  );
}

// --- Combined Arr Content Component ---
function ArrContent({ type }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState("webhook");
  const [copiedCode, setCopiedCode] = useState(null);

  const handleCopyCode = (code, id) => {
    robustCopy(code, id, setCopiedCode);
  };

  const handleDownloadScript = () => {
    const url = "https://github.com/fscorrupt/posterizarr/blob/main/modules/ArrTrigger.sh";
    window.open(url, "_blank");
  };

  const steps = t(`autoTriggers.${type.toLowerCase()}.steps`, { returnObjects: true }) || [];

  return (
    <div className="space-y-3">
      {/* Compact Mode Selector */}
      <WorkspaceCard padding="sm" className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-theme-primary" />
            <h2 className="text-sm font-semibold text-theme-text">
              {t("autoTriggers.modes.selectIntegration")}
            </h2>
          </div>

          <div className="inline-flex items-center rounded-md border border-theme bg-theme-bg p-0.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setMode("webhook")}
              className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                mode === "webhook"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{t("autoTriggers.modes.webhook")}</span>
              <span className={`text-[9px] px-1.5 py-0.2 rounded-full uppercase font-bold ${mode === "webhook" ? "bg-white/20 text-white" : "bg-theme-card text-theme-primary border border-theme"}`}>
                {t("autoTriggers.modes.webhookRecommended")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMode("script")}
              className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                mode === "script"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>{t("autoTriggers.modes.script")}</span>
              <span className={`text-[9px] px-1.5 py-0.2 rounded-full uppercase font-bold ${mode === "script" ? "bg-white/20 text-white" : "bg-theme-card text-theme-muted border border-theme"}`}>
                {t("autoTriggers.modes.scriptLegacy")}
              </span>
            </button>
          </div>
        </div>
        <p className="text-xs text-theme-muted">
          {mode === "webhook" ? t("autoTriggers.modes.webhookDesc") : t("autoTriggers.modes.scriptDesc")}
        </p>
      </WorkspaceCard>

      {mode === "webhook" ? (
        <WebhookSetupContent type={type} />
      ) : (
        <>
            {/* Requirements Alert */}
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">
                <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
                    <div>
                        <h3 className="font-semibold text-theme-text mb-0.5 text-xs sm:text-sm">
                            {t(`autoTriggers.${type.toLowerCase()}.requirements.title`)}
                        </h3>
                        <p className="text-xs text-theme-muted">
                            {t(`autoTriggers.${type.toLowerCase()}.requirements.description`)}
                        </p>
                    </div>
                </div>
            </div>

            {/* How It Works */}
            <WorkspaceCard padding="sm" className="space-y-2.5">
                <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
                    <Info className="w-4 h-4 text-theme-primary" />
                    {t("autoTriggers.howItWorks")}
                </h2>
                <div className="space-y-1.5 text-xs text-theme-muted">
                    {t(`autoTriggers.${type.toLowerCase()}.howItWorks`, { returnObjects: true }).map(
                        (item, index) => (
                            <div key={index} className="flex items-start gap-2">
                                <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0 mt-0.5" />
                                <span className="leading-relaxed">{item}</span>
                            </div>
                        )
                    )}
                </div>
            </WorkspaceCard>

            {/* Setup Steps (Script Mode) */}
            <WorkspaceCard padding="sm" className="space-y-3">
                <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
                    <FileCode className="w-4 h-4 text-theme-primary" />
                    {t("autoTriggers.setupSteps")}
                </h2>

                <div className="space-y-2.5">
                    {steps.map((step, index) => {
                        const hasCode = step.code && step.code.length > 0;
                        return (
                            <div key={index} className="bg-theme-bg border border-theme rounded-lg p-3">
                                <div className="flex items-start gap-3">
                                    <div className="w-7 h-7 rounded-md bg-theme-primary text-white flex items-center justify-center text-xs font-bold shrink-0">
                                        {index + 1}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <StepTitle step={step} onDownload={handleDownloadScript} />
                                        <p className="text-theme-muted text-xs mb-2 break-words leading-relaxed">{step.description}</p>

                                        {step.warning && (
                                            <div className="bg-amber-500/10 border border-amber-500/30 rounded-md px-2.5 py-2 mb-2">
                                                <div className="flex items-start gap-2">
                                                    <AlertCircle className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
                                                    <p className="text-xs text-theme-text leading-relaxed">{step.warning}</p>
                                                </div>
                                            </div>
                                        )}

                                        {hasCode && (
                                            <div className="space-y-2 mt-2.5 pt-2.5 border-t border-theme">
                                                {step.code.map((codeBlock, codeIndex) => (
                                                    <div key={codeIndex} className="space-y-1">
                                                        {codeBlock.label && <p className="text-[11px] font-medium text-theme-muted">{codeBlock.label}</p>}
                                                        <div className="relative">
                                                            <pre className="bg-theme-card border border-theme rounded p-2.5 pr-9 overflow-x-auto text-xs text-theme-text font-mono">
                                                                <code className="break-all">{codeBlock.content}</code>
                                                            </pre>
                                                            <button
                                                                onClick={() => handleCopyCode(codeBlock.content, `${index}-${codeIndex}`)}
                                                                className="absolute top-1.5 right-1.5 p-1 rounded bg-theme-bg hover:bg-theme-hover border border-theme transition-colors"
                                                                title="Copy"
                                                            >
                                                                {copiedCode === `${index}-${codeIndex}` ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5 text-theme-muted" />}
                                                            </button>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {step.substeps && (
                                            <div className="space-y-1 mt-2 pl-2.5 border-l-2 border-theme-primary">
                                                {step.substeps.map((substep, subIndex) => (
                                                    <div key={subIndex} className="flex items-start gap-2">
                                                        <CheckCircle className="w-3.5 h-3.5 text-theme-primary mt-0.5 shrink-0" />
                                                        <span className="text-xs text-theme-text leading-relaxed">{substep}</span>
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

            {/* Resources (Script Mode) */}
            <WorkspaceCard padding="sm" className="space-y-2">
                <h3 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-1.5 border-b border-theme">
                    <ExternalLink className="w-4 h-4 text-theme-primary" />
                    {t("autoTriggers.resources.title")}
                </h3>
                <div className="flex flex-wrap gap-4 text-xs">
                    <a
                        href={type === "sonarr" ? "https://wiki.servarr.com/sonarr/settings#connect" : "https://wiki.servarr.com/radarr/settings#connect"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 text-theme-primary hover:underline"
                    >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {type === "sonarr" ? t("autoTriggers.resources.sonarrWiki") : t("autoTriggers.resources.radarrWiki")}
                    </a>
                    <a
                        href="https://github.com/fscorrupt/posterizarr/blob/main/modules/ArrTrigger.sh"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 text-theme-primary hover:underline"
                    >
                        <Code className="w-3.5 h-3.5" />
                        {t("autoTriggers.resources.arrTriggerScript")}
                    </a>
                </div>
            </WorkspaceCard>
        </>
      )}
    </div>
  );
}

function TautulliContent() {
  const { t } = useTranslation();
  const [mode, setMode] = useState("webhook");
  const [copiedCode, setCopiedCode] = useState(null);

  const handleCopyCode = (code, id) => {
    robustCopy(code, id, setCopiedCode);
  };

  const handleDownloadScript = () => {
    window.open("https://github.com/fscorrupt/posterizarr/blob/main/modules/trigger.py", "_blank");
  };

  const webhookSteps = t("autoTriggers.tautulli.webhook.steps", { returnObjects: true });
  const dockerSteps = t("autoTriggers.tautulli.docker.steps", { returnObjects: true });
  const windowsSteps = t("autoTriggers.tautulli.windows.steps", { returnObjects: true });

  let steps;
  if (mode === "webhook") steps = webhookSteps;
  else if (mode === "docker") steps = dockerSteps;
  else steps = windowsSteps;

  return (
    <div className="space-y-3">
      <WorkspaceCard padding="sm" className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-theme-primary" />
            <h2 className="text-sm font-semibold text-theme-text">
              {t("autoTriggers.tautulli.selectMode")}
            </h2>
          </div>
          <div className="inline-flex flex-wrap items-center rounded-md border border-theme bg-theme-bg p-0.5 self-start sm:self-auto gap-0.5">
            <button
              type="button"
              onClick={() => setMode("webhook")}
              className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                mode === "webhook"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Webhook</span>
              <span className={`text-[9px] px-1.5 rounded-full uppercase font-bold ${mode === "webhook" ? "bg-white/20 text-white" : "bg-theme-card text-theme-primary border border-theme"}`}>
                Recommended
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMode("docker")}
              className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                mode === "docker"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor"><path d="M13.983 11.078h2.119a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.119a.185.185 0 00-.185.185v1.888c0 .102.083.185.185.185m-2.954-5.43h2.118a.186.186 0 00.186-.186V3.574a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m0 2.716h2.118a.187.187 0 00.186-.186V6.29a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.887c0 .102.082.185.185.186m-2.93 0h2.12a.186.186 0 00.184-.186V6.29a.185.185 0 00-.185-.185H8.1a.185.185 0 00-.185.185v1.887c0 .102.083.185.185.186m-2.964 0h2.119a.186.186 0 00.185-.186V6.29a.185.185 0 00-.185-.185H5.136a.186.186 0 00-.186.185v1.887c0 .102.084.185.186.186m5.893 2.715h2.118a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m-2.93 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.083.185.185.185m-2.964 0h2.119a.185.185 0 00.185-.185V9.006a.185.185 0 00-.184-.186h-2.12a.186.186 0 00-.186.186v1.887c0 .102.084.185.186.185m-2.92 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.082.185.185.185M23.763 9.89c-.065-.051-.672-.51-1.954-.51-.338 0-.676.03-1.01.09-.248-1.827-1.66-2.66-1.775-2.742l-.353-.19-.23.352c-.331.498-.556 1.078-.62 1.68-.047.434-.014.87.1 1.289-.326.177-.77.34-1.486.388H.91a.9.9 0 00-.91.907c.002.864.245 1.71.705 2.455.47.774 1.155 1.41 1.98 1.844 1.02.53 2.15.794 3.29.77 5.74 0 9.956-2.64 11.963-7.476.776.01 2.463 0 3.327-1.633l.066-.186-.138-.103z" /></svg>
              <span>Docker</span>
              <span className={`text-[9px] px-1.5 rounded-full uppercase font-bold ${mode === "docker" ? "bg-white/20 text-white" : "bg-theme-card text-theme-muted border border-theme"}`}>
                Legacy
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMode("windows")}
              className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                mode === "windows"
                  ? "bg-theme-primary text-white shadow-sm"
                  : "text-theme-muted hover:text-theme-text"
              }`}
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor"><path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801" /></svg>
              <span>Windows</span>
              <span className={`text-[9px] px-1.5 rounded-full uppercase font-bold ${mode === "windows" ? "bg-white/20 text-white" : "bg-theme-card text-theme-muted border border-theme"}`}>
                Legacy
              </span>
            </button>
          </div>
        </div>
        <p className="text-xs text-theme-muted">
          {mode === "webhook"
            ? "Native webhook without custom scripts"
            : mode === "docker"
              ? t("autoTriggers.tautulli.docker.description")
              : t("autoTriggers.tautulli.windows.description")}
        </p>
      </WorkspaceCard>

      <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold text-theme-text mb-0.5 text-xs sm:text-sm">{t("autoTriggers.tautulli.requirements.title")}</h3>
            <p className="text-xs text-theme-muted">
              {mode === "webhook"
                ? t("autoTriggers.tautulli.requirements.webhook")
                : mode === "docker"
                  ? t("autoTriggers.tautulli.requirements.docker")
                  : t("autoTriggers.tautulli.requirements.windows")}
            </p>
          </div>
        </div>
      </div>

      <WorkspaceCard padding="sm" className="space-y-3">
        <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
          <FileCode className="w-4 h-4 text-theme-primary" />
          {t("autoTriggers.setupSteps")}
        </h2>
        <div className="space-y-2.5">
          {steps.map((step, index) => (
            <div key={index} className="bg-theme-bg border border-theme rounded-lg p-3">
              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-md bg-theme-primary text-white flex items-center justify-center text-xs font-bold shrink-0">
                  {index + 1}
                </div>
                <div className="flex-1 min-w-0">
                  <StepTitle step={step} onDownload={handleDownloadScript} />
                  <p className="text-theme-muted text-xs mb-2 leading-relaxed">{step.description}</p>
                  {step.substeps && (
                      <div className="space-y-1 pl-2.5 border-l-2 border-theme-primary mb-2.5">
                          {step.substeps.map((ss, si) => (
                              <div key={si} className="flex items-center gap-2 text-xs text-theme-text">
                                  <CheckCircle className="w-3.5 h-3.5 text-theme-primary flex-shrink-0" /> {ss}
                              </div>
                          ))}
                      </div>
                  )}
                  {step.info && (
                      <div className="bg-blue-500/10 border border-blue-500/30 rounded-md px-2.5 py-2 mb-2.5">
                          <div className="flex items-start gap-2">
                              <Info className="w-3.5 h-3.5 text-blue-400 mt-0.5 shrink-0" />
                              <p className="text-xs text-theme-text leading-relaxed">{step.info}</p>
                          </div>
                      </div>
                  )}
                  {step.code?.map((cb, ci) => (
                      <div key={ci} className="space-y-1 mt-2">
                          {cb.label && <p className="text-[11px] font-medium text-theme-muted">{cb.label}</p>}
                          <div className="relative">
                              <pre className="bg-theme-card border border-theme p-2.5 pr-9 rounded text-xs text-theme-text font-mono overflow-x-auto"><code className="break-all">{cb.content}</code></pre>
                              <button onClick={() => handleCopyCode(cb.content, `${index}-${ci}`)} className="absolute top-1.5 right-1.5 p-1 bg-theme-bg hover:bg-theme-hover border border-theme rounded transition-colors" title="Copy">
                                  {copiedCode === `${index}-${ci}` ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5 text-theme-muted" />}
                              </button>
                          </div>
                      </div>
                  ))}
                  {mode === "webhook" && index === 0 && (
                      <div className="space-y-2 mt-2.5 pt-2.5 border-t border-theme">
                          <div className="space-y-1">
                              <p className="text-[11px] font-medium text-theme-muted">Webhook URL (Header Auth Alternative)</p>
                              <div className="relative">
                                  <pre className="bg-theme-card border border-theme p-2.5 pr-9 rounded text-xs text-theme-text font-mono overflow-x-auto"><code className="break-all">http://YOUR_POSTERIZARR_IP:8000/api/webhook/tautulli</code></pre>
                                  <button onClick={() => handleCopyCode("http://YOUR_POSTERIZARR_IP:8000/api/webhook/tautulli", `tau-alt-url-${index}`)} className="absolute top-1.5 right-1.5 p-1 bg-theme-bg hover:bg-theme-hover border border-theme rounded transition-colors" title="Copy">
                                      {copiedCode === `tau-alt-url-${index}` ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5 text-theme-muted" />}
                                  </button>
                              </div>
                          </div>
                          <div className="space-y-1">
                              <p className="text-[11px] font-medium text-theme-muted">Custom Headers (Bearer or X-API-Key)</p>
                              <div className="relative">
                                  <pre className="bg-theme-card border border-theme p-2.5 pr-9 rounded text-xs text-theme-text font-mono overflow-x-auto"><code className="break-all">{`{"Authorization": "Bearer YOUR_API_KEY"}`}</code></pre>
                                  <button onClick={() => handleCopyCode(`{"Authorization": "Bearer YOUR_API_KEY"}`, `tau-alt-hdr-${index}`)} className="absolute top-1.5 right-1.5 p-1 bg-theme-bg hover:bg-theme-hover border border-theme rounded transition-colors" title="Copy">
                                      {copiedCode === `tau-alt-hdr-${index}` ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5 text-theme-muted" />}
                                  </button>
                              </div>
                          </div>
                      </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </WorkspaceCard>
    </div>
  );
}

// --- Tracearr Webhook Content ---
function TracearrContent() {
  const { t } = useTranslation();
  const [copiedCode, setCopiedCode] = useState(null);

  const tracearrSteps = [
    {
      title: t("autoTriggers.tracearr.steps.open"),
      description: t("autoTriggers.tracearr.steps.openDesc"),
      substeps: [
        t("autoTriggers.tracearr.steps.nav"),
        t("autoTriggers.tracearr.steps.type"),
      ],
    },
    {
      title: t("autoTriggers.tracearr.steps.config"),
      description: t("autoTriggers.tracearr.steps.configDesc"),
      code: [
        {
          label: "Webhook URL",
          content: "http://YOUR_POSTERIZARR_IP:8000/api/webhook/tracearr?api_key=YOUR_API_KEY",
        },
        {
          label: "Events",
          content: "New media added, Media upgraded",
        },
      ],
    },
    {
      title: t("autoTriggers.tracearr.steps.auth"),
      description: t("autoTriggers.webhookSetup.steps.authInfo"),
    },
  ];

  return (
    <div className="space-y-3">
      <WorkspaceCard padding="sm" className="bg-blue-500/5 border-blue-500/30">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 text-blue-400 flex-shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-theme-text">
            <p className="font-semibold">{t("autoTriggers.tracearr.noteTitle")}</p>
            <p className="text-theme-muted">{t("autoTriggers.tracearr.noteDesc")}</p>
          </div>
        </div>
      </WorkspaceCard>

      <WorkspaceCard padding="sm" className="space-y-3">
        <h2 className="text-sm font-semibold text-theme-text flex items-center gap-2 pb-2 border-b border-theme">
          <Activity className="w-4 h-4 text-theme-primary" />
          {t("autoTriggers.setupSteps")}
        </h2>
        <div className="space-y-2.5">
          {tracearrSteps.map((step, idx) => (
            <div key={idx} className="bg-theme-bg border border-theme rounded-lg p-3 space-y-2">
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-theme-primary text-white text-[11px] font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                  {idx + 1}
                </span>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <h3 className="text-xs sm:text-sm font-semibold text-theme-text">{step.title}</h3>
                  <p className="text-xs text-theme-muted">{step.description}</p>
                  {step.substeps && (
                    <ul className="list-disc list-inside text-xs text-theme-text space-y-0.5 pt-1">
                      {step.substeps.map((sub, sIdx) => (
                        <li key={sIdx}>{sub}</li>
                      ))}
                    </ul>
                  )}
                  {step.code && (
                    <div className="space-y-2 pt-1.5">
                      {step.code.map((block, cIdx) => {
                        const copyId = `tracearr-${idx}-${cIdx}`;
                        return (
                          <div key={cIdx} className="rounded-md border border-theme bg-theme-card">
                            <div className="flex items-center justify-between px-2.5 py-1 border-b border-theme">
                              <span className="text-[11px] font-medium text-theme-muted">{block.label}</span>
                              <button
                                type="button"
                                onClick={() => robustCopy(block.content, copyId, setCopiedCode)}
                                className="inline-flex items-center gap-1 text-[11px] text-theme-muted hover:text-theme-text transition-colors"
                                title={t("autoTriggers.copyCode")}
                              >
                                {copiedCode === copyId ? (
                                  <Check className="w-3.5 h-3.5 text-green-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                            <pre className="p-2.5 text-[11px] font-mono text-theme-text overflow-x-auto whitespace-pre-wrap break-all">
                              {block.content}
                            </pre>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </WorkspaceCard>
    </div>
  );
}

// --- Main AutoTriggers Component ---
function AutoTriggers({ embedded = false }) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState("tautulli");
  const [showInfo, setShowInfo] = useState(false);

  const tabs = [
    { id: "tautulli", label: "Tautulli", logo: "/tautulli2.png", description: t("autoTriggers.tabs.tautulli.description") },
    { id: "tracearr", label: "Tracearr", icon: Activity, description: t("autoTriggers.tabs.tracearr.description") },
    { id: "sonarr", label: "Sonarr", logo: "/sonarr.png", description: t("autoTriggers.tabs.sonarr.description") },
    { id: "radarr", label: "Radarr", logo: "/radarr.png", description: t("autoTriggers.tabs.radarr.description") },
  ];

  const currentTab = tabs.find((tab) => tab.id === activeTab);

  const content = (
    <>
      <WorkspaceControlBar
        icon={Zap}
        title={t("autoTriggers.header.title")}
        subtitle={currentTab?.description}
        meta={
          <div className="inline-flex items-center rounded-md border border-theme bg-theme-bg p-0.5 gap-0.5">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              const TabIcon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    isActive
                      ? "bg-theme-primary text-white shadow-sm"
                      : "text-theme-muted hover:text-theme-text"
                  }`}
                >
                  {tab.logo ? (
                    <img src={tab.logo} alt={tab.label} className="w-3.5 h-3.5 object-contain" />
                  ) : (
                    TabIcon && <TabIcon className="w-3.5 h-3.5" />
                  )}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        }
        actions={
          <WorkspaceActionButton
            onClick={() => setShowInfo((prev) => !prev)}
            variant={showInfo ? "primary" : "default"}
            title={t("autoTriggers.header.subtitle")}
          >
            <Info className="w-3.5 h-3.5" />
            <span>{t("autoTriggers.howItWorks", "Info")}</span>
          </WorkspaceActionButton>
        }
      />

      {showInfo && (
        <WorkspaceCard padding="sm" className="bg-blue-500/5 border-blue-500/30">
          <p className="text-xs font-medium text-theme-muted mb-2">{t("autoTriggers.header.subtitle")}</p>
          <ul className="space-y-1.5 text-xs text-theme-text">
            <li className="flex items-start gap-2">
              <Zap className="w-3.5 h-3.5 text-amber-500 flex-shrink-0 mt-0.5" />
              <span><strong>{t("autoTriggers.header.bullet1Title") || "How it works:"}</strong> {t("autoTriggers.header.bullet1")}</span>
            </li>
            <li className="flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 text-blue-500 flex-shrink-0 mt-0.5" />
              <span><strong>{t("autoTriggers.header.bullet2Title") || "Plex Recommendation:"}</strong> {t("autoTriggers.header.bullet2")}</span>
            </li>
            <li className="flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-cyan-500 flex-shrink-0 mt-0.5" />
              <span><strong>{t("autoTriggers.header.bullet3Title") || "Direct Upload:"}</strong> {t("autoTriggers.header.bullet3")}</span>
            </li>
          </ul>
        </WorkspaceCard>
      )}

      {/* Tab Content */}
      <div className="space-y-3">
        {activeTab === "tautulli" ? (
          <TautulliContent />
        ) : activeTab === "tracearr" ? (
          <TracearrContent />
        ) : (
          <ArrContent type={activeTab} />
        )}
      </div>
    </>
  );

  if (embedded) {
    return <div className="space-y-3">{content}</div>;
  }

  return <WorkspaceShell>{content}</WorkspaceShell>;
}

export default AutoTriggers;
