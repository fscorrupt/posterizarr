import React, { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Bell,
  Tag,
  CalendarClock,
  Globe,
  Trash2,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
} from "lucide-react";

const DEFAULT_LIB_ENTRY = {
  enabled: false,
  target_languages: [],
  notify_enabled: false,
  label_enabled: false,
  label_text: "Updated-{LANG}",
  label_expiry_days: 14,
  date_created_bump_enabled: false,
};

function ToggleSwitch({ checked, onChange, disabled, ariaLabel }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
        checked ? "bg-theme-primary" : "bg-theme-hover border-theme"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
          checked ? "translate-x-4" : "translate-x-0"
        }`}
      />
    </button>
  );
}

export default function LanguageUpgradeSettingsCard({
  featureSettings,
  libraries = [],
  onUpdateSettings,
  disabled = false,
}) {
  const { t } = useTranslation();
  const masterEnabled = Boolean(featureSettings?.language_upgrade_enabled);
  const libConfigs =
    featureSettings?.language_upgrade_libraries &&
    typeof featureSettings.language_upgrade_libraries === "object"
      ? featureSettings.language_upgrade_libraries
      : {};
  const latestLibsRef = useRef(libConfigs);
  useEffect(() => {
    latestLibsRef.current = libConfigs;
  }, [libConfigs]);

  const allLibraries = Array.from(
    new Set([...(Array.isArray(libraries) ? libraries : []), ...Object.keys(libConfigs)])
  )
    .filter((name) => typeof name === "string" && name.trim())
    .sort();

  const [langDrafts, setLangDrafts] = useState({});
  const [labelDrafts, setLabelDrafts] = useState({});
  const [expiryDrafts, setExpiryDrafts] = useState({});
  const [showStatus, setShowStatus] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [cleanupNotice, setCleanupNotice] = useState("");
  const [statusData, setStatusData] = useState({ events: [], active_labels: [] });

  useEffect(() => {
    const nextLangs = {};
    const nextLabels = {};
    const nextExpiry = {};
    allLibraries.forEach((lib) => {
      const cfg = libConfigs[lib] || DEFAULT_LIB_ENTRY;
      nextLangs[lib] = Array.isArray(cfg.target_languages) ? cfg.target_languages.join(", ") : "";
      nextLabels[lib] = cfg.label_text || "Updated-{LANG}";
      nextExpiry[lib] = String(cfg.label_expiry_days ?? 14);
    });
    setLangDrafts(nextLangs);
    setLabelDrafts(nextLabels);
    setExpiryDrafts(nextExpiry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featureSettings?.language_upgrade_libraries, libraries.join("|")]);

  const getLibEntry = (lib) => ({
    ...DEFAULT_LIB_ENTRY,
    ...((latestLibsRef.current || {})[lib] || {}),
  });

  const updateLib = (lib, patch) => {
    const baseLibs = latestLibsRef.current || {};
    const nextLibs = {
      ...baseLibs,
      [lib]: {
        ...getLibEntry(lib),
        ...patch,
      },
    };
    latestLibsRef.current = nextLibs;
    onUpdateSettings({ language_upgrade_libraries: nextLibs });
  };

  const commitLanguages = (lib) => {
    const raw = langDrafts[lib] || "";
    const parsed = Array.from(
      new Set(
        raw
          .split(/[,;\s]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      )
    );
    updateLib(lib, { target_languages: parsed });
  };

  const commitLabel = (lib) => {
    const val = (labelDrafts[lib] || "").trim() || "Updated-{LANG}";
    updateLib(lib, { label_text: val });
  };

  const commitExpiry = (lib) => {
    const parsed = Math.max(0, Math.min(365, parseInt(expiryDrafts[lib], 10) || 0));
    setExpiryDrafts((prev) => ({ ...prev, [lib]: String(parsed) }));
    updateLib(lib, { label_expiry_days: parsed });
  };

  const fetchStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const resp = await fetch("/api/dynamic-overlays/language-upgrades/status");
      if (resp.ok) {
        const data = await resp.json();
        setStatusData({
          events: Array.isArray(data.events) ? data.events : [],
          active_labels: Array.isArray(data.active_labels) ? data.active_labels : [],
        });
      }
    } catch {
      // ignore transient network errors
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const handleCleanup = async () => {
    setCleaningUp(true);
    setCleanupNotice("");
    try {
      const resp = await fetch("/api/dynamic-overlays/language-upgrades/cleanup", {
        method: "POST",
      });
      if (resp.ok) {
        const data = await resp.json();
        setCleanupNotice(
          t("dynamicOverlays.languageUpgrades.cleanupDone", {
            count: data.removed || 0,
            defaultValue: `Removed ${data.removed || 0} expired label(s).`,
          })
        );
        fetchStatus();
      }
    } finally {
      setCleaningUp(false);
    }
  };

  return (
    <div
      id="overlay-setting-language_upgrade_enabled"
      className="p-4 rounded-xl border bg-theme-hover/40 border-theme flex flex-col gap-4"
    >
      {/* Header & Master Toggle */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-bold text-theme-text flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-theme-primary" />
            {t("dynamicOverlays.languageUpgrades.title", "Target Language Upgrade Actions")}
          </div>
          <div className="text-[11px] text-theme-muted mt-1 leading-relaxed">
            {t(
              "dynamicOverlays.languageUpgrades.description",
              "Optionally trigger notifications, media server labels/tags, or Jellyfin/Emby DateCreated bumps per library when a target audio language is newly added."
            )}
          </div>
        </div>
        <ToggleSwitch
          checked={masterEnabled}
          disabled={disabled}
          ariaLabel={t("dynamicOverlays.languageUpgrades.title", "Target Language Upgrade Actions")}
          onChange={() => onUpdateSettings({ language_upgrade_enabled: !masterEnabled })}
        />
      </div>

      {masterEnabled && (
        <div className="flex flex-col gap-3 pt-2 border-t border-theme/40">
          {allLibraries.length === 0 ? (
            <div className="text-[11px] text-theme-muted italic">
              {t(
                "dynamicOverlays.languageUpgrades.noLibraries",
                "No libraries detected yet. Configure libraries in the Visual Studio tab or run a scan first."
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {allLibraries.map((lib) => {
                const entry = getLibEntry(lib);
                return (
                  <div
                    key={lib}
                    className={`p-3 rounded-lg border transition-colors ${
                      entry.enabled
                        ? "bg-theme-card border-theme-primary/40"
                        : "bg-theme-card/50 border-theme"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-semibold text-theme-text">{lib}</span>
                      <ToggleSwitch
                        checked={entry.enabled}
                        disabled={disabled}
                        ariaLabel={`${lib} language upgrade toggle`}
                        onChange={() => updateLib(lib, { enabled: !entry.enabled })}
                      />
                    </div>

                    {entry.enabled && (
                      <div className="mt-3 pt-3 border-t border-theme/40 flex flex-col gap-3">
                        {/* Target languages input */}
                        <div className="flex flex-col gap-1">
                          <label className="text-[11px] font-medium text-theme-muted">
                            {t(
                              "dynamicOverlays.languageUpgrades.targetLanguagesLabel",
                              "Target languages (ISO codes, e.g. de, en, fr)"
                            )}
                          </label>
                          <input
                            type="text"
                            value={langDrafts[lib] ?? ""}
                            onChange={(e) =>
                              setLangDrafts((prev) => ({ ...prev, [lib]: e.target.value }))
                            }
                            onBlur={() => commitLanguages(lib)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.currentTarget.blur();
                              }
                            }}
                            placeholder="de"
                            className="w-full sm:w-64 px-2.5 py-1.5 rounded-lg border border-theme bg-theme-bg text-xs text-theme-text focus:outline-none focus:border-theme-primary"
                          />
                        </div>

                        {/* Individual action toggles */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                          {/* Action 1: Notification */}
                          <div className="p-2.5 rounded-lg border border-theme bg-theme-hover/30 flex items-start justify-between gap-2">
                            <div>
                              <div className="text-[11px] font-semibold text-theme-text flex items-center gap-1">
                                <Bell className="w-3 h-3 text-theme-muted" />
                                {t("dynamicOverlays.languageUpgrades.notifyTitle", "Notification")}
                              </div>
                              <div className="text-[10px] text-theme-muted mt-0.5">
                                {t(
                                  "dynamicOverlays.languageUpgrades.notifyDesc",
                                  "Grouped Discord / Apprise alert."
                                )}
                              </div>
                            </div>
                            <ToggleSwitch
                              checked={entry.notify_enabled}
                              disabled={disabled}
                              ariaLabel={`${lib} language upgrade notification`}
                              onChange={() =>
                                updateLib(lib, { notify_enabled: !entry.notify_enabled })
                              }
                            />
                          </div>

                          {/* Action 2: Label / Tag */}
                          <div className="p-2.5 rounded-lg border border-theme bg-theme-hover/30 flex flex-col gap-2">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-[11px] font-semibold text-theme-text flex items-center gap-1">
                                  <Tag className="w-3 h-3 text-theme-muted" />
                                  {t("dynamicOverlays.languageUpgrades.labelTitle", "Label / Tag")}
                                </div>
                                <div className="text-[10px] text-theme-muted mt-0.5">
                                  {t(
                                    "dynamicOverlays.languageUpgrades.labelDesc",
                                    "Plex, Jellyfin & Emby. Supports {LANG}."
                                  )}
                                </div>
                              </div>
                              <ToggleSwitch
                                checked={entry.label_enabled}
                                disabled={disabled}
                                ariaLabel={`${lib} language upgrade label`}
                                onChange={() =>
                                  updateLib(lib, { label_enabled: !entry.label_enabled })
                                }
                              />
                            </div>
                            {entry.label_enabled && (
                              <div className="flex items-center gap-2 pt-1.5 border-t border-theme/30">
                                <input
                                  type="text"
                                  value={labelDrafts[lib] ?? "Updated-{LANG}"}
                                  onChange={(e) =>
                                    setLabelDrafts((prev) => ({ ...prev, [lib]: e.target.value }))
                                  }
                                  onBlur={() => commitLabel(lib)}
                                  placeholder="Updated-{LANG}"
                                  className="min-w-0 flex-1 px-2 py-1 rounded border border-theme bg-theme-bg text-[11px] text-theme-text focus:outline-none focus:border-theme-primary"
                                />
                                <div className="flex items-center gap-1 shrink-0">
                                  <input
                                    type="number"
                                    min={0}
                                    max={365}
                                    value={expiryDrafts[lib] ?? "14"}
                                    onChange={(e) =>
                                      setExpiryDrafts((prev) => ({
                                        ...prev,
                                        [lib]: e.target.value,
                                      }))
                                    }
                                    onBlur={() => commitExpiry(lib)}
                                    className="w-12 px-1.5 py-1 rounded border border-theme bg-theme-bg text-[11px] text-theme-text focus:outline-none focus:border-theme-primary"
                                    title={t(
                                      "dynamicOverlays.languageUpgrades.expiryTitle",
                                      "Expiry in days (0 = never)"
                                    )}
                                  />
                                  <span className="text-[10px] text-theme-muted">
                                    {t("dynamicOverlays.languageUpgrades.daysShort", "d")}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Action 3: DateCreated Bump */}
                          <div className="p-2.5 rounded-lg border border-theme bg-theme-hover/30 flex items-start justify-between gap-2">
                            <div>
                              <div className="text-[11px] font-semibold text-theme-text flex items-center gap-1">
                                <CalendarClock className="w-3 h-3 text-theme-muted" />
                                {t(
                                  "dynamicOverlays.languageUpgrades.dateBumpTitle",
                                  "Bump DateCreated"
                                )}
                              </div>
                              <div className="text-[10px] text-theme-muted mt-0.5">
                                {t(
                                  "dynamicOverlays.languageUpgrades.dateBumpDesc",
                                  "Jellyfin / Emby only. Moves item to Recently Added."
                                )}
                              </div>
                            </div>
                            <ToggleSwitch
                              checked={entry.date_created_bump_enabled}
                              disabled={disabled}
                              ariaLabel={`${lib} bump DateCreated`}
                              onChange={() =>
                                updateLib(lib, {
                                  date_created_bump_enabled: !entry.date_created_bump_enabled,
                                })
                              }
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Footer: Status Drawer & Expired Label Cleanup */}
          <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-theme/40">
            <button
              type="button"
              onClick={() => {
                const next = !showStatus;
                setShowStatus(next);
                if (next) fetchStatus();
              }}
              className="text-[11px] font-medium text-theme-primary hover:underline flex items-center gap-1"
            >
              {showStatus ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
              {t(
                "dynamicOverlays.languageUpgrades.viewActivity",
                "View Recent Upgrades & Active Labels"
              )}
            </button>

            <div className="flex items-center gap-2">
              {cleanupNotice && (
                <span className="text-[11px] text-emerald-500 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {cleanupNotice}
                </span>
              )}
              <button
                type="button"
                disabled={cleaningUp}
                onClick={handleCleanup}
                className="px-2.5 py-1 rounded-lg border border-theme bg-theme-card hover:bg-theme-hover text-[11px] font-medium text-theme-text flex items-center gap-1.5 disabled:opacity-50"
              >
                {cleaningUp ? (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                ) : (
                  <Trash2 className="w-3 h-3 text-theme-muted" />
                )}
                {t("dynamicOverlays.languageUpgrades.cleanupButton", "Clean Up Expired Labels")}
              </button>
            </div>
          </div>

          {showStatus && (
            <div className="p-3 rounded-lg border border-theme bg-theme-card text-[11px] flex flex-col gap-2">
              {statusLoading ? (
                <div className="text-theme-muted flex items-center gap-1.5">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  {t("common.loading", "Loading...")}
                </div>
              ) : statusData.events.length === 0 && statusData.active_labels.length === 0 ? (
                <div className="text-theme-muted italic">
                  {t(
                    "dynamicOverlays.languageUpgrades.noActivity",
                    "No target-language upgrades or active labels recorded yet."
                  )}
                </div>
              ) : (
                <>
                  {statusData.active_labels.length > 0 && (
                    <div>
                      <div className="font-semibold text-theme-text mb-1">
                        {t("dynamicOverlays.languageUpgrades.activeLabelsHeading", "Active Labels")} (
                        {statusData.active_labels.length})
                      </div>
                      <div className="flex flex-col gap-1 max-h-36 overflow-y-auto">
                        {statusData.active_labels.slice(0, 20).map((lbl) => (
                          <div
                            key={lbl.id}
                            className="flex items-center justify-between gap-2 text-theme-muted"
                          >
                            <span className="truncate text-theme-text">
                              {lbl.title} ({String(lbl.server_type || "").toUpperCase()})
                            </span>
                            <span className="shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded bg-theme-hover border border-theme">
                              {lbl.label_text}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {statusData.events.length > 0 && (
                    <div className={statusData.active_labels.length > 0 ? "pt-2 border-t border-theme/40" : ""}>
                      <div className="font-semibold text-theme-text mb-1">
                        {t("dynamicOverlays.languageUpgrades.recentEventsHeading", "Recent Upgrades")} (
                        {statusData.events.length})
                      </div>
                      <div className="flex flex-col gap-1 max-h-36 overflow-y-auto">
                        {statusData.events.slice(0, 20).map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-center justify-between gap-2 text-theme-muted"
                          >
                            <span className="truncate text-theme-text">
                              {ev.title} ({ev.library_name})
                            </span>
                            <span className="shrink-0 text-[10px]">
                              {String(ev.old_languages || "").toUpperCase()} →{" "}
                              {String(ev.new_languages || "").toUpperCase()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
