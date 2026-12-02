import React, { useState, useEffect } from "react";
import {
    Play,
    Trash2,
    RefreshCw,
    AlertCircle,
    CheckCircle2,
    Clock,
    FileImage,
    Link as LinkIcon,
    List,
    ChevronLeft,
    ChevronRight,
    Square,
    CheckSquare,
    HelpCircle,
    Search,
    X,
    ArrowRight,
    Loader2
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useToast } from "../context/ToastContext";
import ConfirmDialog from "./ConfirmDialog";
import {
    WorkspaceShell,
    WorkspaceControlBar,
    WorkspaceCard,
    WorkspaceTabs,
    WorkspaceActionButton
} from "./workspace";

const ITEMS_PER_PAGE = 50;

const QueueView = () => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(false);
    const [selectedItems, setSelectedItems] = useState(new Set());
    const [currentPage, setCurrentPage] = useState(1);
    const [isPosterizarrRunning, setIsPosterizarrRunning] = useState(false);
    const [showHelp, setShowHelp] = useState(false);
    const [statusFilter, setStatusFilter] = useState("all");
    const [searchQuery, setSearchQuery] = useState("");

    useEffect(() => {
        const checkStatus = async () => {
            try {
                const response = await fetch("/api/status");
                if (response.ok) {
                    const data = await response.json();
                    setIsPosterizarrRunning(data.running || false);
                }
            } catch (error) {
                console.error("Error checking status:", error);
            }
        };

        checkStatus();
        const interval = setInterval(checkStatus, 3000); // Poll every 3 seconds
        return () => clearInterval(interval);
    }, []);

    // Confirm Dialog State
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [confirmConfig, setConfirmConfig] = useState({
        title: "",
        message: "",
        action: () => { }
    });

    const fetchQueue = async () => {
        try {
            const response = await fetch("/api/queue");
            if (response.ok) {
                const data = await response.json();
                setItems(data);

                // Clear selection if items are gone, or keep valid ones
                setSelectedItems(prev => {
                    const newSet = new Set();
                    data.forEach(item => {
                        if (prev.has(item.id)) newSet.add(item.id);
                    });
                    return newSet;
                });
            }
        } catch (error) {
            console.error("Failed to fetch queue:", error);
        } finally {
            setLoading(false);
        }
    };

    const prevProcessingRef = React.useRef(false);

    useEffect(() => {
        fetchQueue();
        const interval = setInterval(() => {
            fetchQueue();

            if (prevProcessingRef.current === true && processing === false) {
                // The queue just finished! Trigger the refresh once.
                window.dispatchEvent(new Event("assetReplaced"));
            }
            prevProcessingRef.current = processing;
        }, 5000);
        return () => clearInterval(interval);
    }, [processing]);

    const handleRunQueue = async () => {
        setProcessing(true);
        try {
            const payload = selectedItems.size > 0
                ? { item_ids: Array.from(selectedItems) }
                : null;

            const response = await fetch("/api/queue/run", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            if (response.ok) {
                showToast(t("queue.executionStarted"), "success");
                setSelectedItems(new Set());
                fetchQueue();
            } else {
                const data = await response.json();
                showToast(data.detail || t("queue.startFailed"), "error");
            }
        } catch (error) {
            showToast(t("queue.errorStarting"), "error");
        } finally {
            setProcessing(false);
        }
    };

    const confirmClearQueue = () => {
        setConfirmConfig({
            title: t("queue.clearQueue"),
            message: t("queue.confirmClear"),
            action: performClearQueue
        });
        setConfirmOpen(true);
    };

    const performClearQueue = async () => {
        try {
            const response = await fetch("/api/queue/clear", { method: "POST" });
            if (response.ok) {
                showToast(t("queue.cleared"), "success");
                setSelectedItems(new Set());
                fetchQueue();
            } else {
                showToast(t("queue.clearFailed"), "error");
            }
        } catch (error) {
            showToast(t("queue.errorClearing"), "error");
        }
    };

    const handleDeleteItem = async (id) => {
        try {
            const response = await fetch(`/api/queue/${id}`, { method: "DELETE" });
            if (response.ok) {
                showToast(t("queue.itemRemoved"), "success");
                setItems(prev => prev.filter(item => item.id !== id));
                setSelectedItems(prev => {
                    const next = new Set(prev);
                    next.delete(id);
                    return next;
                });
            } else {
                showToast(t("queue.removeFailed"), "error");
            }
        } catch (error) {
            showToast(t("queue.errorRemoving"), "error");
        }
    }

    const confirmDeleteSelected = () => {
        if (selectedItems.size === 0) return;
        setConfirmConfig({
            title: "Delete Selected",
            message: `Are you sure you want to delete ${selectedItems.size} items?`,
            action: performDeleteSelected
        });
        setConfirmOpen(true);
    };

    const performDeleteSelected = async () => {
        try {
            const response = await fetch("/api/queue/delete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ item_ids: Array.from(selectedItems) })
            });

            if (response.ok) {
                showToast(t("queue.deleteSelectedSuccess", { count: selectedItems.size }), "success");
                setSelectedItems(new Set());
                fetchQueue();
            } else {
                showToast(t("queue.deleteSelectedFailed"), "error");
            }
        } catch (error) {
            showToast(t("queue.deleteSelectedError"), "error");
        }
    };

    // --- Filter & Pagination Logic ---
    const statusCounts = items.reduce(
        (acc, item) => {
            const st = (item.status || "pending").toLowerCase();
            if (st === "completed") acc.completed += 1;
            else if (st === "processing") acc.processing += 1;
            else if (st === "failed") acc.failed += 1;
            else acc.pending += 1;
            return acc;
        },
        { pending: 0, processing: 0, completed: 0, failed: 0 }
    );

    const filteredItems = items.filter((item) => {
        const st = (item.status || "pending").toLowerCase();
        const normalizedSt = ["completed", "processing", "failed"].includes(st) ? st : "pending";
        if (statusFilter !== "all" && normalizedSt !== statusFilter) return false;
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            const haystack = [
                item.asset_path,
                item.source_type,
                item.overlay_params?.title_text,
                item.overlay_params?.episode_title,
                item.overlay_params?.folder_name,
            ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
            if (!haystack.includes(q)) return false;
        }
        return true;
    });

    const totalPages = Math.ceil(filteredItems.length / ITEMS_PER_PAGE);
    const safePage = totalPages > 0 ? Math.min(currentPage, totalPages) : 1;
    const paginatedItems = filteredItems.slice(
        (safePage - 1) * ITEMS_PER_PAGE,
        safePage * ITEMS_PER_PAGE
    );

    const handlePageChange = (newPage) => {
        if (newPage >= 1 && newPage <= totalPages) {
            setCurrentPage(newPage);
        }
    };

    // --- Selection Logic ---
    const toggleSelect = (id) => {
        setSelectedItems(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const allFilteredSelected =
        filteredItems.length > 0 && filteredItems.every(i => selectedItems.has(i.id));

    const toggleSelectAll = () => {
        if (allFilteredSelected) {
            setSelectedItems(prev => {
                const next = new Set(prev);
                filteredItems.forEach(i => next.delete(i.id));
                return next;
            });
        } else {
            setSelectedItems(prev => {
                const next = new Set(prev);
                filteredItems.forEach(i => next.add(i.id));
                return next;
            });
        }
    };

    const getStatusIcon = (status) => {
        switch (status) {
            case "completed": return <CheckCircle2 className="w-3.5 h-3.5 text-green-400 shrink-0" />;
            case "processing": return <RefreshCw className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />;
            case "failed": return <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />;
            default: return <Clock className="w-3.5 h-3.5 text-theme-muted shrink-0" />;
        }
    };

    const filterTabs = [
        { id: "all", label: t("common.all", "All"), count: items.length },
        ...(statusCounts.pending > 0 ? [{ id: "pending", label: "Pending", count: statusCounts.pending }] : []),
        ...(statusCounts.processing > 0 ? [{ id: "processing", label: "Processing", count: statusCounts.processing }] : []),
        ...(statusCounts.completed > 0 ? [{ id: "completed", label: "Completed", count: statusCounts.completed }] : []),
        ...(statusCounts.failed > 0 ? [{ id: "failed", label: "Failed", count: statusCounts.failed }] : []),
    ];

    return (
        <WorkspaceShell>
            {/* Confirm Dialog */}
            <ConfirmDialog
                isOpen={confirmOpen}
                onClose={() => setConfirmOpen(false)}
                onConfirm={confirmConfig.action}
                title={confirmConfig.title}
                message={confirmConfig.message}
                confirmText={t("confirmDialog.confirm")}
                type="danger"
            />

            {/* Top Control Bar */}
            <WorkspaceControlBar
                icon={List}
                title={t("queue.title")}
                meta={
                    <>
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-[11px] font-mono text-theme-text">
                            <span>{items.length}</span>
                        </span>
                        {statusCounts.pending > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-theme-bg border border-theme text-[11px] text-theme-muted">
                                <Clock className="w-3 h-3" />
                                <span className="font-mono">{statusCounts.pending}</span>
                            </span>
                        )}
                        {statusCounts.processing > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/10 border border-blue-500/30 text-[11px] text-blue-300">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span className="font-mono">{statusCounts.processing}</span>
                            </span>
                        )}
                        {statusCounts.completed > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300">
                                <CheckCircle2 className="w-3 h-3" />
                                <span className="font-mono">{statusCounts.completed}</span>
                            </span>
                        )}
                        {statusCounts.failed > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-500/10 border border-red-500/30 text-[11px] text-red-300">
                                <AlertCircle className="w-3 h-3" />
                                <span className="font-mono">{statusCounts.failed}</span>
                            </span>
                        )}
                        {selectedItems.size > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-theme-hover border border-theme-primary text-[11px] font-semibold text-theme-primary">
                                <span className="font-mono">{selectedItems.size} selected</span>
                            </span>
                        )}
                        {isPosterizarrRunning && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-green-500/10 border border-green-500/30 text-[11px] font-semibold text-green-300">
                                <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
                                <span>{t("dashboard.controlDeck.running", "RUNNING")}</span>
                            </span>
                        )}
                    </>
                }
                actions={
                    <>
                        <WorkspaceActionButton
                            onClick={() => setShowHelp(v => !v)}
                            iconOnly
                            title={t("queue.howTo.title")}
                            aria-label={t("queue.howTo.title")}
                        >
                            <HelpCircle className={`w-3.5 h-3.5 ${showHelp ? "text-theme-primary" : "text-theme-muted"}`} />
                        </WorkspaceActionButton>

                        <WorkspaceActionButton
                            onClick={fetchQueue}
                            iconOnly
                            title={t("queue.refresh")}
                            aria-label={t("queue.refresh")}
                        >
                            <RefreshCw className="w-3.5 h-3.5 text-theme-muted" />
                        </WorkspaceActionButton>

                        {selectedItems.size > 0 ? (
                            <button
                                type="button"
                                onClick={confirmDeleteSelected}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-medium transition-colors"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete ({selectedItems.size})</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={confirmClearQueue}
                                disabled={items.length === 0}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{t("queue.clearQueue")}</span>
                            </button>
                        )}

                        <WorkspaceActionButton
                            onClick={handleRunQueue}
                            variant="primary"
                            disabled={
                                processing ||
                                isPosterizarrRunning ||
                                items.length === 0 ||
                                (selectedItems.size === 0 && items.every(i => i.status === 'completed')) ||
                                (selectedItems.size > 0 && Array.from(selectedItems).some(id => items.find(i => i.id === id)?.status === 'completed'))
                            }
                            title={selectedItems.size > 0 && Array.from(selectedItems).some(id => items.find(i => i.id === id)?.status === 'completed') ? "Cannot run completed items" : ""}
                        >
                            {processing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                            <span>
                                {processing
                                    ? t("queue.running")
                                    : (selectedItems.size > 0 ? `Run Selected (${selectedItems.size})` : t("queue.runQueue"))
                                }
                            </span>
                        </WorkspaceActionButton>
                    </>
                }
                footer={
                    showHelp ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 py-1">
                            {[
                                { n: "1", text: t("queue.howTo.step1") },
                                { n: "2", text: t("queue.howTo.step2") },
                                { n: "3", text: t("queue.howTo.step3") },
                                { n: "4", text: t("queue.howTo.step4") },
                            ].map((step) => (
                                <div key={step.n} className="flex items-center gap-2 text-xs text-theme-muted">
                                    <span className="w-5 h-5 rounded-md bg-theme-card border border-theme text-[11px] font-mono font-bold text-theme-primary flex items-center justify-center shrink-0">
                                        {step.n}
                                    </span>
                                    <span className="leading-snug">{step.text}</span>
                                </div>
                            ))}
                        </div>
                    ) : null
                }
            />

            {/* Main Queue Table Card */}
            <WorkspaceCard
                padding="none"
                footer={
                    filteredItems.length > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] text-theme-muted font-medium">
                                Showing{" "}
                                <span className="text-theme-text font-mono tabular-nums">
                                    {(safePage - 1) * ITEMS_PER_PAGE + 1}-{Math.min(safePage * ITEMS_PER_PAGE, filteredItems.length)}
                                </span>{" "}
                                of{" "}
                                <span className="text-theme-text font-mono tabular-nums">
                                    {filteredItems.length}
                                </span>
                            </div>

                            {totalPages > 1 && (
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => handlePageChange(safePage - 1)}
                                        disabled={safePage === 1}
                                        className="p-1 rounded-md hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <ChevronLeft className="w-3.5 h-3.5 text-theme-text" />
                                    </button>
                                    <span className="text-[11px] font-mono tabular-nums px-1.5 text-theme-muted">
                                        {safePage} / {totalPages}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => handlePageChange(safePage + 1)}
                                        disabled={safePage === totalPages}
                                        className="p-1 rounded-md hover:bg-theme-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <ChevronRight className="w-3.5 h-3.5 text-theme-text" />
                                    </button>
                                </div>
                            )}
                        </div>
                    ) : null
                }
            >
                {/* Filter & Search Bar inside Card */}
                {items.length > 0 && (
                    <div className="px-3.5 py-2 border-b border-theme/70 bg-theme-bg/35 flex flex-wrap items-center justify-between gap-2">
                        <WorkspaceTabs
                            tabs={filterTabs}
                            activeId={statusFilter}
                            onChange={(id) => {
                                setStatusFilter(id);
                                setCurrentPage(1);
                            }}
                        />

                        <div className="relative w-full sm:w-56">
                            <Search className="w-3.5 h-3.5 text-theme-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => {
                                    setSearchQuery(e.target.value);
                                    setCurrentPage(1);
                                }}
                                placeholder={t("common.search", "Search") + "..."}
                                className="w-full pl-8 pr-7 py-1 bg-theme-bg border border-theme rounded-lg text-xs text-theme-text placeholder-theme-muted focus:outline-none focus:border-theme-primary"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchQuery("");
                                        setCurrentPage(1);
                                    }}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-theme-muted hover:text-theme-text"
                                >
                                    <X className="w-3 h-3" />
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {loading ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center text-theme-muted">
                        <RefreshCw className="w-6 h-6 animate-spin mb-2 text-theme-primary" />
                        <p className="text-xs">{t("queue.loading")}</p>
                    </div>
                ) : items.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-10 px-4 text-center text-theme-muted">
                        <div className="w-10 h-10 bg-theme-bg border border-theme rounded-lg flex items-center justify-center mb-2.5">
                            <List className="w-5 h-5 opacity-60" />
                        </div>
                        <p className="text-sm font-semibold text-theme-text">{t("queue.emptyTitle")}</p>
                        <p className="text-xs mt-1 max-w-md mx-auto">
                            {t("queue.emptyDescription")}
                        </p>
                        <div className="mt-3">
                            <WorkspaceActionButton to="/run-modes" variant="primary">
                                <span>{t("nav.runModes")}</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                            </WorkspaceActionButton>
                        </div>
                    </div>
                ) : filteredItems.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-10 px-4 text-center text-theme-muted">
                        <Search className="w-6 h-6 opacity-30 mb-2" />
                        <p className="text-xs">{t("plexExport.noResults", "No matching items found")}</p>
                        <button
                            type="button"
                            onClick={() => {
                                setStatusFilter("all");
                                setSearchQuery("");
                                setCurrentPage(1);
                            }}
                            className="mt-2 text-xs text-theme-primary hover:underline"
                        >
                            {t("common.clear", "Clear")}
                        </button>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left">
                            <thead>
                                <tr className="bg-theme-bg/50 border-b border-theme">
                                    <th className="px-3 py-2 w-10">
                                        <button
                                            type="button"
                                            onClick={toggleSelectAll}
                                            className="flex items-center justify-center text-theme-muted hover:text-theme-primary"
                                        >
                                            {allFilteredSelected ? (
                                                <CheckSquare className="w-4 h-4 text-theme-primary" />
                                            ) : (
                                                <Square className="w-4 h-4" />
                                            )}
                                        </button>
                                    </th>
                                    <th className="px-3 py-2 font-semibold text-theme-muted text-[10px] uppercase tracking-wider w-[110px]">
                                        {t("queue.status")}
                                    </th>
                                    <th className="px-3 py-2 font-semibold text-theme-muted text-[10px] uppercase tracking-wider w-[95px]">
                                        {t("queue.type")}
                                    </th>
                                    <th className="px-3 py-2 font-semibold text-theme-muted text-[10px] uppercase tracking-wider w-[125px]">
                                        {t("queue.assetType")}
                                    </th>
                                    <th className="px-3 py-2 font-semibold text-theme-muted text-[10px] uppercase tracking-wider">
                                        {t("queue.assetPath")}
                                    </th>
                                    <th className="px-3 py-2 font-semibold text-theme-muted text-[10px] uppercase tracking-wider">
                                        {t("queue.details")}
                                    </th>
                                    <th className="px-3 py-2 font-semibold text-theme-muted text-[10px] uppercase tracking-wider text-right w-14">
                                        {t("queue.actions")}
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-theme/50 text-xs">
                                {paginatedItems.map((item) => {
                                    const assetType = item.overlay_params?.asset_type?.toLowerCase() ||
                                        (item.overlay_params?.season_number ? "season" :
                                            (item.overlay_params?.episode_number ? "titlecard" : "poster"));

                                    const getAssetTypeStyles = (type) => {
                                        switch (type) {
                                            case 'titlecard': return "bg-purple-500/10 text-purple-400 border-purple-500/20";
                                            case 'season': return "bg-green-500/10 text-green-400 border-green-500/20";
                                            case 'background': return "bg-orange-500/10 text-orange-400 border-orange-500/20";
                                            default: return "bg-blue-500/10 text-blue-400 border-blue-500/20";
                                        }
                                    };

                                    const isSelected = selectedItems.has(item.id);

                                    return (
                                        <tr
                                            key={item.id}
                                            className={`group transition-colors cursor-pointer ${isSelected ? 'bg-theme-hover' : 'hover:bg-theme-hover/50'}`}
                                            onClick={() => toggleSelect(item.id)}
                                        >
                                            <td className="px-3 py-2">
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); toggleSelect(item.id); }}
                                                    className="flex items-center justify-center text-theme-muted hover:text-theme-primary"
                                                >
                                                    {isSelected ? <CheckSquare className="w-4 h-4 text-theme-primary" /> : <Square className="w-4 h-4 opacity-50" />}
                                                </button>
                                            </td>
                                            <td className="px-3 py-2">
                                                <div className="flex items-center gap-1.5">
                                                    {getStatusIcon(item.status)}
                                                    <span className="capitalize text-xs font-medium text-theme-text">{item.status}</span>
                                                </div>
                                                {item.error_message && (
                                                    <p className="text-[11px] text-red-400 mt-0.5 max-w-[180px] truncate" title={item.error_message}>
                                                        {item.error_message}
                                                    </p>
                                                )}
                                            </td>
                                            <td className="px-3 py-2">
                                                <div className="flex items-center gap-1.5 text-xs">
                                                    {item.source_type === 'url' ? (
                                                        <a
                                                            href={item.source_data}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="flex items-center gap-1.5 hover:text-theme-primary hover:underline transition-colors group/link"
                                                            title={item.source_data}
                                                            onClick={(e) => e.stopPropagation()}
                                                        >
                                                            <LinkIcon className="w-3.5 h-3.5 text-theme-muted group-hover/link:text-theme-primary shrink-0" />
                                                            <span className="capitalize text-theme-muted group-hover/link:text-theme-primary">{item.source_type}</span>
                                                        </a>
                                                    ) : (
                                                        <>
                                                            <FileImage className="w-3.5 h-3.5 text-theme-muted shrink-0" />
                                                            <span className="text-theme-muted">{item.source_type === 'episode_title' ? t("dynamicOverlays.episodeTitles.title") : item.source_type}</span>
                                                        </>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-3 py-2">
                                                <span className={`text-[11px] px-2 py-0.5 rounded-md border font-medium capitalize inline-flex w-fit items-center gap-1.5 ${getAssetTypeStyles(assetType)}`}>
                                                    <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70" />
                                                    {assetType === 'titlecard' ? 'Title Card' : assetType}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2">
                                                <span className="font-mono text-[11px] bg-theme-bg border border-theme px-1.5 py-0.5 rounded text-theme-text block max-w-[280px] truncate" title={item.asset_path}>
                                                    {item.asset_path}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2 text-xs text-theme-muted">
                                                <div className="flex flex-col gap-0.5">
                                                    <span className="text-theme-text font-medium truncate max-w-[240px]">
                                                        {item.overlay_params?.episode_title || item.overlay_params?.title_text || (
                                                            item.overlay_params?.season_number ? `${t("queue.seasonLabel")} ${item.overlay_params.season_number}` : "-"
                                                        )}
                                                    </span>

                                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                                        {item.overlay_params?.folder_name && (
                                                            <span className="truncate max-w-[180px]" title={item.overlay_params.folder_name}>
                                                                {item.overlay_params.folder_name.split(' {')[0]}
                                                            </span>
                                                        )}

                                                        {item.overlay_params?.season_number && (
                                                            <span className="font-mono text-theme-muted">
                                                                {(() => {
                                                                    const seasonStr = String(item.overlay_params.season_number);
                                                                    const seasonDigits = seasonStr.match(/\d+/);
                                                                    const sNum = seasonDigits ? seasonDigits[0] : seasonStr;
                                                                    return (
                                                                        <>
                                                                            S{sNum.padStart(2, '0')}
                                                                            {item.overlay_params?.episode_number && `E${String(item.overlay_params.episode_number).padStart(2, '0')}`}
                                                                        </>
                                                                    );
                                                                })()}
                                                            </span>
                                                        )}

                                                        {item.overlay_params?.process_with_overlays && (
                                                            <span className="bg-cyan-500/10 text-cyan-300 px-1.5 py-0.5 rounded border border-cyan-500/25 text-[10px]">
                                                                {t("queue.overlays")}
                                                            </span>
                                                        )}

                                                        {item.created_at && (
                                                            <span className="text-[10px] text-theme-muted/80">
                                                                {new Date(item.created_at.replace(' ', 'T') + 'Z').toLocaleString()}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-3 py-2 text-right">
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); handleDeleteItem(item.id); }}
                                                    className="p-1.5 text-theme-muted hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors opacity-60 group-hover:opacity-100"
                                                    title={t("queue.removeFromQueue")}
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </WorkspaceCard>
        </WorkspaceShell>
    );
};

export default QueueView;
