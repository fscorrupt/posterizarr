import React from "react";
import { Link } from "react-router-dom";

/**
 * Reusable TimePlanner-inspired Workspace Template Kit for Posterizarr views.
 *
 * Both layout styles are built in:
 * - `<WorkspaceGrid cols={3}>` for balanced multi-card cockpits (e.g. Dashboard)
 * - `<WorkspaceSplit primary={...} sidebar={...}>` for asymmetric Planner/tool views (e.g. Scheduler)
 *
 * ```jsx
 * <WorkspaceShell>
 *   <WorkspaceControlBar
 *     icon={Activity}
 *     title="Page Title"
 *     meta={<>Status pills / key facts</>}
 *     actions={<WorkspaceActionButton variant="primary">Run</WorkspaceActionButton>}
 *     footer={<>Optional secondary strip (e.g. background tasks)</>}
 *   />
 *   <WorkspaceGrid cols={3}>
 *     <WorkspaceCard title="Card 1" icon={Layers}>...</WorkspaceCard>
 *   </WorkspaceGrid>
 * </WorkspaceShell>
 * ```
 *
 * Styling rule: `--theme-primary` is a hex CSS custom property, so avoid Tailwind
 * `/opacity` modifiers on `theme-primary` (use solid `bg-theme-primary`,
 * `border-theme-primary`, `text-theme-primary`, or `hover:opacity-90`).
 */

const SIDEBAR_GRID_CLASSES = {
  "340px": "xl:grid-cols-[minmax(0,1fr)_340px]",
  "360px": "xl:grid-cols-[minmax(0,1fr)_360px]",
  "380px": "xl:grid-cols-[minmax(0,1fr)_380px]",
};

const GRID_COL_CLASSES = {
  1: "grid-cols-1",
  2: "grid-cols-1 md:grid-cols-2",
  3: "grid-cols-1 md:grid-cols-2 xl:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
};

const ACTION_VARIANT_CLASSES = {
  primary: "bg-theme-primary text-white border border-theme-primary hover:opacity-90 font-semibold",
  success: "bg-green-600 hover:bg-green-700 text-white border border-green-600 font-semibold",
  default: "bg-theme-bg hover:bg-theme-hover text-theme-text border border-theme hover:border-theme-primary font-medium",
  ghost: "bg-transparent hover:bg-theme-hover text-theme-muted hover:text-theme-text border border-transparent font-medium",
};

export function WorkspaceShell({ children, className = "" }) {
  return (
    <div className={`workspace-page space-y-3.5 pb-8 ${className}`}>
      {children}
    </div>
  );
}

export function WorkspaceControlBar({
  icon: Icon,
  title,
  subtitle,
  meta,
  actions,
  topBanner,
  footer,
  className = "",
}) {
  return (
    <section
      className={`bg-theme-card rounded-xl border border-theme shadow-sm ${className}`}
    >
      {topBanner && (
        <div className="rounded-t-xl overflow-hidden">{topBanner}</div>
      )}
      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {Icon && (
              <span className="p-1.5 rounded-lg bg-theme-hover border border-theme text-theme-primary shrink-0">
                <Icon className="w-4 h-4" />
              </span>
            )}
            <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-bold text-theme-text leading-tight truncate">
                {title}
              </h1>
              {subtitle && (
                <span className="text-xs text-theme-muted">{subtitle}</span>
              )}
            </div>
          </div>
          {meta && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {meta}
            </div>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {actions}
          </div>
        )}
      </div>
      {footer && (
        <div className="border-t border-theme bg-theme-bg/40 px-3.5 py-2 rounded-b-xl">
          {footer}
        </div>
      )}
    </section>
  );
}

export function WorkspaceGrid({ cols = 3, children, className = "" }) {
  const gridColsClass = GRID_COL_CLASSES[cols] || GRID_COL_CLASSES[3];
  return (
    <div className={`grid ${gridColsClass} gap-3.5 items-stretch ${className}`}>
      {children}
    </div>
  );
}

export function WorkspaceSplit({
  primary,
  sidebar,
  sidebarWidth = "360px",
  className = "",
}) {
  if (!sidebar) {
    return <div className={`space-y-4 min-w-0 ${className}`}>{primary}</div>;
  }

  const gridColsClass =
    SIDEBAR_GRID_CLASSES[sidebarWidth] || SIDEBAR_GRID_CLASSES["360px"];

  return (
    <div className={`grid grid-cols-1 ${gridColsClass} gap-4 items-start ${className}`}>
      <div className="min-w-0 space-y-4">{primary}</div>
      <aside className="min-w-0 space-y-4">{sidebar}</aside>
    </div>
  );
}

export function WorkspaceCard({
  id,
  icon: Icon,
  iconClassName = "text-theme-primary",
  title,
  subtitle,
  badge,
  actions,
  footer,
  padding = "default",
  className = "",
  children,
}) {
  const hasHeader = Boolean(title || badge || actions || subtitle);
  const bodyFlushCorners =
    padding === "none"
      ? `${!hasHeader ? "[&>*:first-child]:rounded-t-xl " : ""}${
          !footer ? "[&>*:last-child]:rounded-b-xl" : ""
        }`
      : "";

  return (
    <section
      id={id}
      className={`bg-theme-card rounded-xl border border-theme shadow-sm flex flex-col ${className}`}
    >
      {hasHeader && (
        <div className="px-3.5 py-2.5 border-b border-theme/70 bg-theme-bg/35 rounded-t-xl flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              {Icon && <Icon className={`w-3.5 h-3.5 shrink-0 ${iconClassName}`} />}
              {title && (
                <h2 className="text-xs sm:text-sm font-semibold text-theme-text truncate">
                  {title}
                </h2>
              )}
              {badge}
            </div>
            {subtitle && (
              <p className="text-[11px] text-theme-muted truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0 max-w-full">
              {actions}
            </div>
          )}
        </div>
      )}
      <div className={`flex-1 ${padding === "none" ? bodyFlushCorners : "p-3.5"}`}>
        {children}
      </div>
      {footer && (
        <div className="px-3.5 py-2 border-t border-theme/60 bg-theme-bg/25 rounded-b-xl text-[11px] text-theme-muted shrink-0">
          {footer}
        </div>
      )}
    </section>
  );
}

export function WorkspaceMetricTile({
  label,
  value,
  subtext,
  valueClassName = "text-theme-text",
  icon: Icon,
  iconClassName = "text-theme-muted",
  className = "",
}) {
  return (
    <div
      className={`bg-theme-bg border border-theme rounded-lg px-2.5 py-2 min-w-0 ${className}`}
    >
      <div className="flex items-center justify-between gap-1.5 mb-0.5">
        <span className="text-[10px] uppercase tracking-wider text-theme-muted font-semibold truncate">
          {label}
        </span>
        {Icon && <Icon className={`w-3.5 h-3.5 shrink-0 ${iconClassName}`} />}
      </div>
      <div
        className={`text-sm sm:text-base font-bold font-mono tabular-nums truncate ${valueClassName}`}
      >
        {value}
      </div>
      {subtext && (
        <div className="text-[10px] text-theme-muted truncate mt-0.5">
          {subtext}
        </div>
      )}
    </div>
  );
}

export function WorkspaceTabs({ tabs = [], activeId, onChange, className = "" }) {
  return (
    <div
      className={`inline-flex items-center p-0.5 rounded-lg bg-theme-bg border border-theme gap-0.5 max-w-full overflow-x-auto scrollbar-none ${className}`}
      role="tablist"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        const hasCount = tab.count !== undefined && tab.count !== null;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange?.(tab.id)}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              isActive
                ? "bg-theme-primary text-white shadow-sm"
                : "text-theme-muted hover:text-theme-text hover:bg-theme-hover"
            }`}
          >
            <span>{tab.label}</span>
            {hasCount && (
              <span
                className={`text-[10px] font-mono tabular-nums px-1 rounded ${
                  isActive ? "bg-white/20 text-white" : "text-theme-muted"
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function WorkspaceActionButton({
  to,
  href,
  onClick,
  variant = "default",
  iconOnly = false,
  disabled = false,
  title,
  className = "",
  children,
  ...rest
}) {
  const variantClass =
    ACTION_VARIANT_CLASSES[variant] || ACTION_VARIANT_CLASSES.default;
  const sizeClass = iconOnly ? "p-1.5" : "px-2.5 py-1.5";
  const classes = `rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-not-allowed ${variantClass} ${sizeClass} ${className}`;

  if (to) {
    return (
      <Link to={to} title={title} className={classes} {...rest}>
        {children}
      </Link>
    );
  }

  if (href) {
    return (
      <a href={href} title={title} className={classes} {...rest}>
        {children}
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={classes}
      {...rest}
    >
      {children}
    </button>
  );
}
