import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  adminApi,
  API_BASE_URL,
  isAdminUnauthorizedError,
  type AdminReportItem,
  type AdminReportStatus,
} from '../lib/api';
import { buildQrPayload, collectMergedHorizontalRuns, matrixFromQrData } from '../lib/qrEngine';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminReportsSectionProps {
  refreshNonce: number;
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
  onReportsChanged: () => void;
  onSessionExpired: () => void;
}

const STATUS_BADGE: Record<AdminReportStatus, string> = {
  open: 'bg-rose-500/15 text-rose-600 dark:text-[#FFB4AB] border-rose-500/25',
  reviewing: 'bg-[var(--rc-tertiary-soft)] text-[var(--rc-tertiary)] border-sky-500/25',
  resolved: 'bg-emerald-500/15 text-emerald-700 dark:text-[#34D399] border-emerald-500/25',
  dismissed: 'bg-[var(--rc-surface-high)] text-[var(--rc-text-muted)] border-[var(--rc-border)]',
};

const STATUS_DOT: Record<AdminReportStatus, string> = {
  open: 'bg-rose-500 dark:bg-[#FFB4AB]',
  reviewing: 'bg-sky-500 dark:bg-[#CCDCFF]',
  resolved: 'bg-emerald-500 dark:bg-[#34D399]',
  dismissed: 'bg-[var(--rc-text-muted)]',
};

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const formulaGuarded = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(formulaGuarded)) {
    return `"${formulaGuarded.replace(/"/g, '""')}"`;
  }
  return formulaGuarded;
}

function downloadReportsCsv(reports: AdminReportItem[]) {
  const headers = ['Report ID', 'File ID', 'Status', 'Item Status', 'Reason', 'Target', 'Owner Notes', 'Reported At (ISO)'];
  const rows = reports.map((r) => [
    r.id,
    r.file_id,
    r.status,
    r.item_status ?? '',
    r.reason,
    r.original_name || r.target_url || '',
    r.notes ?? '',
    new Date(r.time).toISOString(),
  ]);
  const csv = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'abuse-reports-audit.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Abuse Reports triage panel with status workflow, SLA alerts, bulk review, and investigation drawer. */
export function AdminReportsSection({
  refreshNonce,
  onNotice,
  onError,
  onReportsChanged,
  onSessionExpired,
}: AdminReportsSectionProps) {
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [reports, setReports] = useState<AdminReportItem[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [countsByStatus, setCountsByStatus] = useState<Record<AdminReportStatus, number>>({
    open: 0,
    reviewing: 0,
    resolved: 0,
    dismissed: 0,
  });

  const [notesDraft, setNotesDraft] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<AdminReportItem | null>(null);
  const [drawerReport, setDrawerReport] = useState<AdminReportItem | null>(null);
  const [selectedReportIds, setSelectedReportIds] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [slaDismissed, setSlaDismissed] = useState(false);
  const [copiedFileId, setCopiedFileId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!drawerReport) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerReport(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerReport]);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.reports({
        status: statusFilter || undefined,
        q: debouncedQ || undefined,
        page,
        pageSize: 20,
      });
      setReports(res.reports);
      setTotal(res.total);
      setPageSize(res.pageSize);
      setCountsByStatus(res.countsByStatus);
      setSelectedReportIds(new Set());
      setNotesDraft((prev) => {
        const next = { ...prev };
        for (const rep of res.reports) {
          if (next[rep.id] === undefined) {
            next[rep.id] = rep.notes ?? '';
          }
        }
        return next;
      });
      setDrawerReport((prev) => {
        if (!prev) return null;
        return res.reports.find((r) => r.id === prev.id) ?? prev;
      });
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to load abuse reports.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, debouncedQ, page, onError, onSessionExpired]);

  useEffect(() => {
    void loadReports();
  }, [loadReports, refreshNonce]);

  const handleUpdateReport = async (
    rep: AdminReportItem,
    payload: {
      status?: AdminReportStatus;
      notes?: string | null;
      takedownAction?: 'none' | 'block' | 'delete';
    },
    successMsg: string
  ) => {
    setBusyId(rep.id);
    onError(null);
    onNotice(null);
    try {
      const res = await adminApi.updateReport(rep.id, payload);
      if (res.report && drawerReport?.id === rep.id) {
        setDrawerReport(res.report);
      }
      onNotice(successMsg);
      await loadReports();
      onReportsChanged();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Could not update report.');
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkMarkReview = async () => {
    const targets = reports.filter((r) => selectedReportIds.has(r.id) && r.status === 'open');
    if (targets.length === 0) {
      onNotice('Select at least one Open report to mark as Reviewing.');
      return;
    }
    setBulkBusy(true);
    onError(null);
    onNotice(null);
    try {
      for (const rep of targets) {
        await adminApi.updateReport(rep.id, {
          status: 'reviewing',
          notes: notesDraft[rep.id] ?? rep.notes ?? '',
        });
      }
      onNotice(`Moved ${targets.length} report(s) to Reviewing.`);
      await loadReports();
      onReportsChanged();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Bulk update failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const staleOpenReports = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return reports.filter((r) => r.status === 'open' && r.time < cutoff);
  }, [reports]);

  const drawerQr = useMemo(() => {
    if (!drawerReport) return null;
    try {
      const url = `${API_BASE_URL}/f/${encodeURIComponent(drawerReport.file_id)}`;
      const built = buildQrPayload(url, { errorCorrection: 'M' });
      const matrix = matrixFromQrData(built.qr);
      const qz = 3;
      const totalModules = matrix.length + qz * 2;
      const pathData = collectMergedHorizontalRuns(matrix)
        .map(({ row, col, len }) => `M${col + qz},${row + qz}h${len}v1h-${len}z`)
        .join('');
      return { url, totalModules, pathData };
    } catch {
      return null;
    }
  }, [drawerReport]);

  const handleCopyFileLink = async (fileId: string) => {
    const url = `${API_BASE_URL}/f/${encodeURIComponent(fileId)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedFileId(fileId);
      window.setTimeout(() => setCopiedFileId((c) => (c === fileId ? null : c)), 1500);
    } catch {
      // ignore clipboard error
    }
  };

  const allSelected = reports.length > 0 && reports.every((r) => selectedReportIds.has(r.id));

  return (
    <div className="space-y-5">
      {/* Real SLA Banner (shown only when actual open reports are >24h old) */}
      {staleOpenReports.length > 0 && !slaDismissed && (
        <div className="rc-card p-4 border-amber-500/35 bg-gradient-to-r from-[var(--rc-surface-high)] via-[var(--rc-surface)] to-[var(--rc-surface-high)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--rc-gold-soft)] border border-[var(--rc-gold-border)] text-[var(--rc-gold)] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[var(--rc-gold)]">
                Open reports waiting more than 24 hours: {staleOpenReports.length}
              </p>
              <p className="text-xs text-[var(--rc-text-muted)]">
                Review oldest open reports promptly to block abusive destinations or clear false flags.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-center">
            <button
              type="button"
              onClick={() => {
                setStatusFilter('open');
                setPage(1);
                setDrawerReport(staleOpenReports[0]);
              }}
              className="rc-btn-gold px-3.5 py-2 rounded-xl text-xs cursor-pointer"
            >
              Investigate &rarr;
            </button>
            <button
              type="button"
              onClick={() => setSlaDismissed(true)}
              aria-label="Dismiss SLA alert"
              className="p-1.5 rounded-lg text-[var(--rc-text-muted)] hover:text-[var(--rc-text)] hover:bg-[var(--rc-surface-high)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Moderation Command Filter Bar */}
      <div className="rc-card p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['', 'All'],
              ['open', `Open (${countsByStatus.open})`],
              ['reviewing', `Reviewing (${countsByStatus.reviewing})`],
              ['resolved', `Resolved (${countsByStatus.resolved})`],
              ['dismissed', `Dismissed (${countsByStatus.dismissed})`],
            ] as Array<[string, string]>
          ).map(([val, label]) => (
            <button
              key={val || 'all'}
              type="button"
              onClick={() => {
                setStatusFilter(val);
                setPage(1);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                statusFilter === val
                  ? 'rc-btn-gold'
                  : 'bg-[var(--rc-surface-high)] text-[var(--rc-text-muted)] hover:text-[var(--rc-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full lg:w-auto">
          <div className="relative flex-1 lg:w-72">
            <Search className="w-4 h-4 text-[var(--rc-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Search abuse reports"
              placeholder="Search ID, reason, notes..."
              className="rc-input w-full h-9 pl-9 pr-3 text-xs sm:text-sm"
            />
          </div>
          <button
            type="button"
            disabled={reports.length === 0}
            onClick={() => downloadReportsCsv(reports)}
            title="Export visible reports CSV"
            aria-label="Export reports CSV"
            className="rc-btn-ghost h-9 px-3 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
            <span className="hidden sm:inline">Export</span>
          </button>
        </div>
      </div>

      {/* Reports Content */}
      {loading && reports.length === 0 ? (
        <div className="rc-card-low p-6 space-y-3 animate-pulse">
          <div className="h-7 w-44 bg-[var(--rc-surface-highest)] rounded-lg" />
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-16 bg-[var(--rc-surface-high)] rounded-xl" />
          ))}
        </div>
      ) : reports.length === 0 ? (
        <div className="rc-card-low py-16 px-6 text-center flex flex-col items-center justify-center relative overflow-hidden">
          <div className="relative mb-5">
            <div className="w-20 h-20 rounded-full bg-[var(--rc-surface)] border border-[var(--rc-border)] flex items-center justify-center shadow-lg">
              <div className="w-14 h-14 rounded-full bg-[var(--rc-surface-high)] flex items-center justify-center text-[var(--rc-gold)]">
                <ShieldCheck className="w-8 h-8" />
              </div>
            </div>
          </div>
          <h3 className="font-editorial text-2xl font-medium text-[var(--rc-text)] max-w-lg">
            No abuse reports match the current filter.
          </h3>
          <p className="text-xs sm:text-[13px] text-[var(--rc-text-muted)] max-w-md mt-2 leading-relaxed">
            Incoming public abuse flags and moderation reviews for hosted files and short links appear here.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full max-w-xl mt-7 text-left">
            <div className="p-3.5 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)]">
              <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                Open Queue
              </span>
              <span className="font-editorial text-2xl font-medium text-[var(--rc-gold)]">
                {countsByStatus.open}
              </span>
            </div>
            <div className="p-3.5 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)]">
              <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                In Review
              </span>
              <span className="font-editorial text-2xl font-medium text-[var(--rc-text)]">
                {countsByStatus.reviewing}
              </span>
            </div>
            <div className="p-3.5 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)]">
              <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                Resolved Total
              </span>
              <span className="font-editorial text-2xl font-medium text-emerald-600 dark:text-[#34D399]">
                {countsByStatus.resolved}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="rc-card-low overflow-hidden">
          {/* Queue Header Bar */}
          <div className="px-5 py-3.5 bg-[var(--rc-surface)] border-b border-[var(--rc-border)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-[var(--rc-text-muted)]">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => {
                    if (allSelected) setSelectedReportIds(new Set());
                    else setSelectedReportIds(new Set(reports.map((r) => r.id)));
                  }}
                  className="w-4 h-4 rounded accent-[#D9A441] cursor-pointer"
                />
                <span className="font-semibold text-[var(--rc-text)] text-sm">Incident Queue</span>
              </label>
              <span className="px-2.5 py-0.5 rounded-full font-mono text-[11px] bg-[var(--rc-gold-soft)] text-[var(--rc-gold)] font-semibold">
                {countsByStatus.open + countsByStatus.reviewing} Pending
              </span>
            </div>

            {selectedReportIds.size > 0 && (
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-[var(--rc-text-muted)]">
                  {selectedReportIds.size} selected:
                </span>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkMarkReview()}
                  className="rc-btn-ghost px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {bulkBusy ? 'Updating...' : 'Review Selected'}
                </button>
              </div>
            )}
          </div>

          <div className="divide-y divide-[var(--rc-border)]">
            {reports.map((rep) => {
              const isBusy = busyId === rep.id;
              const currentNotes = notesDraft[rep.id] ?? rep.notes ?? '';
              const isSelected = selectedReportIds.has(rep.id);
              return (
                <div
                  key={rep.id}
                  className={`p-4 sm:p-5 space-y-3 transition-colors ${
                    isSelected ? 'bg-[var(--rc-gold-soft)]/40' : 'hover:bg-[var(--rc-surface-high)]/45'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        aria-label={`Select report ${rep.id}`}
                        checked={isSelected}
                        onChange={() => {
                          setSelectedReportIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(rep.id)) next.delete(rep.id);
                            else next.add(rep.id);
                            return next;
                          });
                        }}
                        className="mt-1 w-4 h-4 rounded accent-[#D9A441] cursor-pointer shrink-0"
                      />

                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-[var(--rc-gold)]">
                            #{rep.id} &middot; {rep.file_id}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                            {new Date(rep.time).toLocaleString()}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border capitalize ${STATUS_BADGE[rep.status]}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT[rep.status]}`} />
                            {rep.status}
                          </span>
                          {rep.item_status && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[var(--rc-surface-high)] text-[var(--rc-text-muted)] border border-[var(--rc-border)]">
                              Item: {rep.item_status}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium text-[var(--rc-text)]">{rep.reason}</p>
                        {(rep.original_name || rep.target_url) && (
                          <p className="text-xs font-mono text-[var(--rc-text-muted)] truncate max-w-2xl">
                            Target: {rep.original_name || rep.target_url}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDrawerReport(rep)}
                        className="rc-btn-ghost inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
                        Inspect
                      </button>

                      <a
                        href={`${API_BASE_URL}/f/${encodeURIComponent(rep.file_id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open reported target"
                        aria-label={`Open reported item ${rep.file_id}`}
                        className="rc-btn-ghost inline-flex items-center p-1.5 rounded-lg"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>

                      <select
                        aria-label={`Status for report ${rep.id}`}
                        value={rep.status}
                        disabled={isBusy}
                        onChange={(e) =>
                          void handleUpdateReport(
                            rep,
                            { status: e.target.value as AdminReportStatus, notes: currentNotes },
                            `Report #${rep.id} moved to ${e.target.value}.`
                          )
                        }
                        className="rc-input px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        <option value="open">Open</option>
                        <option value="reviewing">Reviewing</option>
                        <option value="resolved">Resolved</option>
                        <option value="dismissed">Dismissed</option>
                      </select>

                      {rep.item_status && rep.item_status === 'active' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleUpdateReport(
                              rep,
                              { takedownAction: 'block', status: 'resolved', notes: currentNotes },
                              `Item ${rep.file_id} blocked and report #${rep.id} resolved.`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 transition"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Block Item
                        </button>
                      )}

                      {rep.item_status && rep.item_status !== 'removed' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setDeleteConfirm(rep)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Item
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Owner Notes */}
                  <div className="flex flex-col sm:flex-row gap-2 pl-7">
                    <input
                      type="text"
                      value={currentNotes}
                      maxLength={1000}
                      onChange={(e) =>
                        setNotesDraft((prev) => ({ ...prev, [rep.id]: e.target.value }))
                      }
                      aria-label={`Review notes for report ${rep.id}`}
                      placeholder="Add owner review notes (internal only)..."
                      className="rc-input flex-1 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleUpdateReport(
                          rep,
                          { notes: currentNotes },
                          `Saved notes on report #${rep.id}.`
                        )
                      }
                      className="rc-btn-ghost inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer shrink-0"
                    >
                      <Save className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
                      Save Notes
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {total > pageSize && (
            <div className="px-5 py-3 bg-[var(--rc-surface)] border-t border-[var(--rc-border)] flex items-center justify-between text-xs font-mono text-[var(--rc-text-muted)]">
              <span>
                Page <strong className="text-[var(--rc-text)]">{page}</strong> of{' '}
                <strong className="text-[var(--rc-text)]">{Math.ceil(total / pageSize)}</strong> ({total} reports)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => p - 1)}
                  className="rc-btn-ghost px-3 py-1.5 rounded-lg cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page * pageSize >= total || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="rc-btn-ghost px-3 py-1.5 rounded-lg cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Right Slide-Over Incident Investigation Drawer */}
      {drawerReport && (
        <>
          <div
            className="fixed inset-0 z-[90] bg-[#050B1A]/60 backdrop-blur-sm"
            onClick={() => setDrawerReport(null)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`Investigate report #${drawerReport.id}`}
            className="rc-drawer fixed top-0 right-0 bottom-0 z-[100] w-full sm:w-[460px] flex flex-col justify-between overflow-y-auto"
          >
            <div className="p-5 bg-[var(--rc-surface-high)]/75 border-b border-[var(--rc-border)] flex items-center justify-between gap-3">
              <div>
                <span className="rc-label-caps text-[10px] text-[var(--rc-gold)] block">
                  High-Consequence Moderation
                </span>
                <h3 className="font-editorial text-xl font-semibold text-[var(--rc-text)]">
                  Incident Investigation &mdash; #{drawerReport.id}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDrawerReport(null)}
                aria-label="Close investigation drawer"
                className="p-2 rounded-lg text-[var(--rc-text-muted)] hover:text-[var(--rc-text)] hover:bg-[var(--rc-surface)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex-1 space-y-4">
              {/* Flagged Asset Card */}
              <div className="p-4 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] flex items-center gap-3.5">
                {drawerQr ? (
                  <div className="w-16 h-16 rounded-lg bg-white p-1.5 border border-slate-200 shrink-0">
                    <svg
                      className="w-full h-full"
                      viewBox={`0 0 ${drawerQr.totalModules} ${drawerQr.totalModules}`}
                      shapeRendering="crispEdges"
                    >
                      <rect
                        width={drawerQr.totalModules}
                        height={drawerQr.totalModules}
                        fill="#FFFFFF"
                      />
                      <path d={drawerQr.pathData} fill="#0A1832" />
                    </svg>
                  </div>
                ) : null}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                    Flagged Asset ({drawerReport.type || 'Item'})
                  </span>
                  <div className="text-sm font-semibold text-[var(--rc-text)] truncate">
                    {drawerReport.original_name || drawerReport.target_url || drawerReport.file_id}
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={`${API_BASE_URL}/f/${encodeURIComponent(drawerReport.file_id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-xs text-[var(--rc-gold)] hover:underline truncate"
                    >
                      {API_BASE_URL}/f/{drawerReport.file_id}
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyFileLink(drawerReport.file_id)}
                      className="p-1 rounded hover:bg-[var(--rc-surface-high)] text-[var(--rc-text-muted)] cursor-pointer shrink-0"
                      title="Copy target URL"
                    >
                      {copiedFileId === drawerReport.file_id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Reporter Reason */}
              <div className="p-4 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)]">
                    Reporter Submission
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border capitalize ${STATUS_BADGE[drawerReport.status]}`}
                  >
                    {drawerReport.status}
                  </span>
                </div>
                <p className="text-xs sm:text-[13px] text-[var(--rc-text)] bg-[var(--rc-surface-high)] p-3 rounded-lg leading-relaxed">
                  {drawerReport.reason}
                </p>
              </div>

              {/* Moderation Lifecycle */}
              <div className="p-4 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] space-y-3">
                <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                  Moderation Lifecycle
                </span>
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[var(--rc-text-muted)]">
                      <Clock className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
                      Submitted
                    </span>
                    <span className="font-mono text-[var(--rc-text)]">
                      {new Date(drawerReport.time).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--rc-text-muted)]">Last Updated</span>
                    <span className="font-mono text-[var(--rc-text)]">
                      {drawerReport.updated_at
                        ? new Date(drawerReport.updated_at).toLocaleString()
                        : 'Not yet updated'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--rc-text-muted)]">Target Item State</span>
                    <span className="font-mono uppercase text-[var(--rc-text)]">
                      {drawerReport.item_status || 'unknown'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Internal Notes */}
              <div className="p-4 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] space-y-2">
                <label
                  htmlFor="drawer-mod-notes"
                  className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block"
                >
                  Internal Moderation Log
                </label>
                <textarea
                  id="drawer-mod-notes"
                  rows={3}
                  maxLength={1000}
                  value={notesDraft[drawerReport.id] ?? drawerReport.notes ?? ''}
                  onChange={(e) =>
                    setNotesDraft((prev) => ({ ...prev, [drawerReport.id]: e.target.value }))
                  }
                  placeholder="Add owner investigation note..."
                  className="rc-input w-full p-3 text-xs resize-none"
                />
                <button
                  type="button"
                  disabled={busyId === drawerReport.id}
                  onClick={() =>
                    void handleUpdateReport(
                      drawerReport,
                      { notes: notesDraft[drawerReport.id] ?? drawerReport.notes ?? '' },
                      `Saved notes on report #${drawerReport.id}.`
                    )
                  }
                  className="rc-btn-ghost w-full py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
                  Save Internal Notes
                </button>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 bg-[var(--rc-surface-high)] border-t border-[var(--rc-border)] space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyId === drawerReport.id}
                  onClick={() =>
                    void handleUpdateReport(
                      drawerReport,
                      {
                        status: 'reviewing',
                        notes: notesDraft[drawerReport.id] ?? drawerReport.notes ?? '',
                      },
                      `Report #${drawerReport.id} marked Reviewing.`
                    )
                  }
                  className="rc-btn-ghost py-2 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Mark Reviewing
                </button>
                <button
                  type="button"
                  disabled={busyId === drawerReport.id}
                  onClick={() =>
                    void handleUpdateReport(
                      drawerReport,
                      {
                        status: 'dismissed',
                        notes: notesDraft[drawerReport.id] ?? drawerReport.notes ?? '',
                      },
                      `Report #${drawerReport.id} dismissed.`
                    )
                  }
                  className="rc-btn-ghost py-2 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Dismiss
                </button>
              </div>

              {drawerReport.item_status && drawerReport.item_status !== 'removed' && (
                <div className="grid grid-cols-2 gap-2">
                  {drawerReport.item_status === 'active' && (
                    <button
                      type="button"
                      disabled={busyId === drawerReport.id}
                      onClick={() =>
                        void handleUpdateReport(
                          drawerReport,
                          {
                            takedownAction: 'block',
                            status: 'resolved',
                            notes: notesDraft[drawerReport.id] ?? drawerReport.notes ?? '',
                          },
                          `Item ${drawerReport.file_id} blocked and report #${drawerReport.id} resolved.`
                        )
                      }
                      className="py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Block &amp; Resolve
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId === drawerReport.id}
                    onClick={() => setDeleteConfirm(drawerReport)}
                    className={`py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      drawerReport.item_status !== 'active' ? 'col-span-2' : ''
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete &amp; Resolve
                  </button>
                </div>
              )}
            </div>
          </aside>
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleteConfirm)}
        title={`Take Down & Delete ${deleteConfirm?.file_id ?? ''}?`}
        description="This permanently deletes the reported file from R2 storage, disables its QR short link, and marks this report as Resolved."
        confirmLabel="Delete Reported Item"
        loading={busyId !== null}
        onConfirm={() => {
          if (!deleteConfirm) return;
          const rep = deleteConfirm;
          setDeleteConfirm(null);
          void handleUpdateReport(
            rep,
            {
              takedownAction: 'delete',
              status: 'resolved',
              notes: notesDraft[rep.id] ?? rep.notes ?? '',
            },
            `Reported item ${rep.file_id} deleted and report #${rep.id} resolved.`
          );
        }}
        onCancel={() => setDeleteConfirm(null)}
      />
    </div>
  );
}
