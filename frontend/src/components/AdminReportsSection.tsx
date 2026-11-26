import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  ExternalLink,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import {
  adminApi,
  API_BASE_URL,
  isAdminUnauthorizedError,
  type AdminReportItem,
  type AdminReportStatus,
} from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminReportsSectionProps {
  refreshNonce: number;
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
  onReportsChanged: () => void;
  onSessionExpired: () => void;
}

const STATUS_BADGE: Record<AdminReportStatus, string> = {
  open: 'bg-amber-50 text-amber-800 border-amber-200',
  reviewing: 'bg-sky-50 text-sky-800 border-sky-200',
  resolved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  dismissed: 'bg-slate-100 text-slate-600 border-slate-200',
};

/** Abuse Reports triage panel with workflow status, owner notes, and item takedowns. */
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

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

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
      setNotesDraft((prev) => {
        const next = { ...prev };
        for (const rep of res.reports) {
          if (next[rep.id] === undefined) {
            next[rep.id] = rep.notes ?? '';
          }
        }
        return next;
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
      await adminApi.updateReport(rep.id, payload);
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

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
      {/* Status Pills & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                statusFilter === val
                  ? 'bg-[#0A1832] text-[#D9A441]'
                  : 'bg-slate-100 text-slate-600 hover:text-[#0A1832]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search abuse reports"
            placeholder="Search ID, reason, notes..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm outline-none focus:border-[#0A1832]"
          />
        </div>
      </div>

      {/* Reports List */}
      {loading && reports.length === 0 ? (
        <div className="space-y-3 animate-pulse">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-28 bg-slate-100 rounded-xl" />
          ))}
        </div>
      ) : reports.length === 0 ? (
        <p className="text-sm text-slate-400 text-center py-10">
          No abuse reports match the current filter.
        </p>
      ) : (
        <div className="space-y-3">
          {reports.map((rep) => {
            const isBusy = busyId === rep.id;
            const currentNotes = notesDraft[rep.id] ?? rep.notes ?? '';
            return (
              <div
                key={rep.id}
                className="border border-slate-200 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-[#0A1832]">#{rep.id} &middot; {rep.file_id}</span>
                      <span className="text-slate-400">{new Date(rep.time).toLocaleString()}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border capitalize ${STATUS_BADGE[rep.status]}`}>
                        {rep.status}
                      </span>
                      {rep.item_status && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">
                          Item: {rep.item_status}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-medium text-slate-800">{rep.reason}</p>
                    {(rep.original_name || rep.target_url) && (
                      <p className="text-xs text-slate-500 truncate max-w-2xl">
                        Target: {rep.original_name || rep.target_url}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={`${API_BASE_URL}/f/${encodeURIComponent(rep.file_id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:border-[#0A1832]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Inspect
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
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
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
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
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
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Item
                      </button>
                    )}
                  </div>
                </div>

                {/* Owner Notes */}
                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <input
                    type="text"
                    value={currentNotes}
                    maxLength={1000}
                    onChange={(e) =>
                      setNotesDraft((prev) => ({ ...prev, [rep.id]: e.target.value }))
                    }
                    aria-label={`Review notes for report ${rep.id}`}
                    placeholder="Add owner review notes (internal only)..."
                    className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 outline-none focus:border-[#0A1832]"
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
                    className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:border-[#0A1832] text-xs font-bold text-[#0A1832] cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Save className="w-3.5 h-3.5 text-[#D9A441]" />
                    Save Notes
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {total > pageSize && (
        <div className="flex items-center justify-between text-xs text-slate-500 pt-2">
          <span>
            Page {page} of {Math.ceil(total / pageSize)} ({total} reports)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page * pageSize >= total || loading}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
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
