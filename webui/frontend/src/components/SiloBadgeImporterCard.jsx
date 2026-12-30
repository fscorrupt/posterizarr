import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Download, RefreshCw, CheckCircle2, Image as ImageIcon } from "lucide-react";

export default function SiloBadgeImporterCard({ siloOverlays, onImported }) {
  const { t } = useTranslation();
  const images = Array.isArray(siloOverlays?.images) ? siloOverlays.images : [];
  const [selected, setSelected] = useState([]);
  const [overwrite, setOverwrite] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    setSelected(images.map((img) => img.ref));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images.map((i) => i.ref).join("|")]);

  if (!siloOverlays?.active || images.length === 0) return null;

  const allSelected = selected.length === images.length && images.length > 0;

  const toggleRef = (ref) => {
    setSelected((prev) =>
      prev.includes(ref) ? prev.filter((item) => item !== ref) : [...prev, ref]
    );
  };

  const handleImport = async () => {
    if (selected.length === 0) return;
    setImporting(true);
    setNotice(null);
    try {
      const resp = await fetch("/api/dynamic-overlays/silo-overlays/import-badges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refs: selected, overwrite }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setNotice({
          ok: true,
          text: t("dynamicOverlays.siloBadgeImporter.done", {
            imported: data.imported_count || 0,
            skipped: data.skipped_count || 0,
            defaultValue: `Imported ${data.imported_count || 0} badge(s) (${data.skipped_count || 0} skipped).`,
          }),
        });
        if (typeof onImported === "function") onImported(data);
      } else {
        setNotice({
          ok: false,
          text: data.detail || data.error || t("dynamicOverlays.siloBadgeImporter.failed", "Import failed."),
        });
      }
    } catch (err) {
      setNotice({
        ok: false,
        text: err?.message || t("dynamicOverlays.siloBadgeImporter.failed", "Import failed."),
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="bg-theme-card border border-theme rounded-xl p-5 shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-400 shrink-0">
            <ImageIcon className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-theme-text">
              {t("dynamicOverlays.siloBadgeImporter.title", "Import Custom Badges from Silo")}
            </h3>
            <p className="text-xs text-theme-muted mt-0.5">
              {t(
                "dynamicOverlays.siloBadgeImporter.description",
                "Downloads selected Silo badge icons into Overlayfiles/dynamic_overlays/images/silo/ for use in Visual Studio."
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelected(allSelected ? [] : images.map((img) => img.ref))}
            className="px-3 py-1.5 rounded-lg border border-theme bg-theme-card hover:bg-theme-hover text-xs font-medium text-theme-text"
          >
            {allSelected
              ? t("dynamicOverlays.siloBadgeImporter.deselectAll", "Deselect All")
              : t("dynamicOverlays.siloBadgeImporter.selectAll", "Select All")}
          </button>
          <button
            type="button"
            disabled={importing || selected.length === 0}
            onClick={handleImport}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-50"
          >
            {importing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {t("dynamicOverlays.siloBadgeImporter.importButton", {
              count: selected.length,
              defaultValue: `Import (${selected.length})`,
            })}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
        {images.map((img) => {
          const isChecked = selected.includes(img.ref);
          return (
            <label
              key={img.ref}
              className={`cursor-pointer p-2.5 rounded-lg border flex flex-col items-center gap-2 transition-colors ${
                isChecked
                  ? "border-sky-500/60 bg-sky-500/10"
                  : "border-theme bg-theme-hover/30 hover:bg-theme-hover/60"
              }`}
            >
              <div className="w-full flex items-center justify-between gap-1">
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleRef(img.ref)}
                  className="accent-sky-500"
                />
                {img.width && img.height && (
                  <span className="text-[10px] text-theme-muted font-mono">
                    {img.width}×{img.height}
                  </span>
                )}
              </div>
              <div className="h-10 flex items-center justify-center w-full bg-black/25 rounded px-1.5">
                <img
                  src={img.preview_url}
                  alt={img.name}
                  className="max-h-8 w-auto object-contain"
                />
              </div>
              <span className="text-[11px] font-medium text-theme-text truncate w-full text-center" title={img.name}>
                {img.name}
              </span>
            </label>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-theme/40">
        <label className="flex items-center gap-2 text-xs text-theme-muted cursor-pointer">
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(e) => setOverwrite(e.target.checked)}
            className="accent-sky-500"
          />
          {t("dynamicOverlays.siloBadgeImporter.overwrite", "Overwrite existing files with the same name")}
        </label>
        {notice && (
          <span
            className={`text-xs flex items-center gap-1.5 ${
              notice.ok ? "text-emerald-400" : "text-red-400"
            }`}
          >
            {notice.ok && <CheckCircle2 className="w-3.5 h-3.5" />}
            {notice.text}
          </span>
        )}
      </div>
    </div>
  );
}
