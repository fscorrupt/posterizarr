import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";

const clampWidth = (value, minWidth, maxWidth) =>
  Math.min(maxWidth, Math.max(minWidth, Math.round(value)));

const loadStoredWidths = (storageKey, defaultWidths, minWidths, defaultMinWidth, maxWidth) => {
  const merged = { ...defaultWidths };
  if (!storageKey || typeof window === "undefined") return merged;

  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return merged;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return merged;

    for (const key of Object.keys(defaultWidths)) {
      const val = parsed[key];
      if (typeof val === "number" && Number.isFinite(val)) {
        const minW = minWidths[key] ?? defaultMinWidth;
        merged[key] = clampWidth(val, minW, maxWidth);
      }
    }
  } catch {
    // Ignore storage read/parse failures
  }

  return merged;
};

const persistWidths = (storageKey, widths) => {
  if (!storageKey || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(widths));
  } catch {
    // Ignore storage quota/access failures
  }
};

export const useResizableColumns = (
  storageKey,
  defaultWidths,
  { minWidths = {}, defaultMinWidth = 64, maxWidth = 900 } = {}
) => {
  const [widths, setWidths] = useState(() =>
    loadStoredWidths(storageKey, defaultWidths, minWidths, defaultMinWidth, maxWidth)
  );
  const [activeColumn, setActiveColumn] = useState(null);

  const widthsRef = useRef(widths);
  const dragCleanupRef = useRef(null);

  useEffect(() => {
    widthsRef.current = widths;
  }, [widths]);

  useEffect(() => {
    return () => {
      if (dragCleanupRef.current) {
        dragCleanupRef.current();
      }
    };
  }, []);

  const startResize = useCallback(
    (columnKey, event) => {
      event.preventDefault();
      event.stopPropagation();

      if (dragCleanupRef.current) {
        dragCleanupRef.current();
      }

      const startX = event.clientX;
      const startWidth = widthsRef.current[columnKey] ?? defaultWidths[columnKey] ?? 120;
      const minW = minWidths[columnKey] ?? defaultMinWidth;

      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      setActiveColumn(columnKey);

      const handlePointerMove = (moveEvent) => {
        const delta = moveEvent.clientX - startX;
        const nextWidth = clampWidth(startWidth + delta, minW, maxWidth);
        if (widthsRef.current[columnKey] === nextWidth) return;

        const nextWidths = { ...widthsRef.current, [columnKey]: nextWidth };
        widthsRef.current = nextWidths;
        setWidths(nextWidths);
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerUp);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        dragCleanupRef.current = null;
      };

      const handlePointerUp = () => {
        cleanup();
        setActiveColumn(null);
        persistWidths(storageKey, widthsRef.current);
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerUp);
    },
    [defaultMinWidth, defaultWidths, maxWidth, minWidths, storageKey]
  );

  const resetColumn = useCallback(
    (columnKey) => {
      if (!(columnKey in defaultWidths)) return;
      const nextWidths = {
        ...widthsRef.current,
        [columnKey]: defaultWidths[columnKey],
      };
      widthsRef.current = nextWidths;
      setWidths(nextWidths);
      persistWidths(storageKey, nextWidths);
    },
    [defaultWidths, storageKey]
  );

  const resetWidths = useCallback(() => {
    const reset = { ...defaultWidths };
    widthsRef.current = reset;
    setWidths(reset);
    if (storageKey && typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors
      }
    }
  }, [defaultWidths, storageKey]);

  const columnKeys = useMemo(() => Object.keys(defaultWidths), [defaultWidths]);

  const totalWidth = useMemo(
    () => columnKeys.reduce((sum, key) => sum + (widths[key] ?? defaultWidths[key] ?? 0), 0),
    [columnKeys, defaultWidths, widths]
  );

  const isCustomized = useMemo(
    () => columnKeys.some((key) => widths[key] !== defaultWidths[key]),
    [columnKeys, defaultWidths, widths]
  );

  return {
    widths,
    activeColumn,
    totalWidth,
    isCustomized,
    startResize,
    resetColumn,
    resetWidths,
  };
};

export const ColumnResizeHandle = ({
  columnKey,
  activeColumn,
  onResizeStart,
  onResetColumn,
}) => (
  <div
    role="separator"
    aria-orientation="vertical"
    title="Drag to resize · Double-click to reset"
    onPointerDown={(e) => onResizeStart?.(columnKey, e)}
    onDoubleClick={(e) => {
      e.preventDefault();
      e.stopPropagation();
      onResetColumn?.(columnKey);
    }}
    onClick={(e) => e.stopPropagation()}
    className="group/resize absolute top-0 right-0 h-full w-2.5 -mr-1 cursor-col-resize select-none touch-none z-10 flex items-center justify-center"
  >
    <span
      className={`w-[2px] h-4/5 rounded-full transition-colors ${
        activeColumn === columnKey
          ? "bg-theme-primary opacity-100"
          : "bg-theme-border opacity-50 group-hover/resize:bg-theme-primary group-hover/resize:opacity-100"
      }`}
    />
  </div>
);
