import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Ban,
  Check,
  Copy,
  ExternalLink,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  adminApi,
  API_BASE_URL,
  isAdminUnauthorizedError,
  type AdminFileItem,
} from '../lib/api';
import { formatBytes } from '../lib/fileCheck';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminFilesSectionProps {
  refreshNonce: number;
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
  onStatsChanged: () => void;
  onSessionExpired: () => void;
}

type SortByOption = 'created_at' | 'size_bytes' | 'access_count' | 'type' | 'status';

/** Paginated, sortable, date-filterable Files & Links table with bulk delete, copy link, and preview. */
export function AdminFilesSection({
  refreshNonce,
  onNotice,
  onError,
  onStatsChanged,
  onSessionExpired,
}: AdminFilesSectionProps) {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<SortByOption>('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<AdminFileItem[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [confirmState, setConfirmState] = useState<
    | { mode: 'single'; id: string }
    | { mode: 'bulk'; ids: string[] }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  const requestSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadFiles = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const res = await adminApi.files({
        q: debouncedQ || undefined,
        type: typeFilter || undefined,
        status: statusFilter || undefined,
        sortBy,
        sortDir,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page,
      });
      if (seq !== requestSeqRef.current) return;
      setItems(res.items);
      setTotal(res.total);
      setPageSize(res.pageSize);
      setSelectedIds(new Set());
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to load files.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedQ, typeFilter, statusFilter, sortBy, sortDir, dateFrom, dateTo, page, onError, onSessionExpired]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, refreshNonce]);

  const toggleSort = (col: SortByOption) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedQ('');
    setTypeFilter('');
    setStatusFilter('');
    setDateFrom('');
    setDateTo('');
    setSortBy('created_at');
    setSortDir('desc');
    setPage(1);
  };

  const allOnPageSelected = items.length > 0 && items.every((item) => selectedIds.has(item.id));

  const toggleSelectAll = () => {
    if (allOnPageSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopyLink = async (id: string) => {
    const shortUrl = `${API_BASE_URL}/f/${id}`;
    try {
      await navigator.clipboard.writeText(shortUrl);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
    } catch {
      onError(`Copy failed. Short URL: ${shortUrl}`);
    }
  };

  const handleToggleBlock = async (id: string, currentStatus: string) => {
    onError(null);
    onNotice(null);
    const action = currentStatus === 'blocked' ? 'unblock' : 'block';
    try {
      await adminApi.blockItem(id, action);
      onNotice(`Item ${id} ${action === 'block' ? 'blocked' : 'unblocked'}.`);
      await loadFiles();
      onStatsChanged();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmState) return;
    setDeleting(true);
    onError(null);
    onNotice(null);
    try {
      if (confirmState.mode === 'single') {
        await adminApi.deleteFile(confirmState.id);
        onNotice(`Item ${confirmState.id} deleted permanently.`);
      } else {
        const res = await adminApi.bulkDeleteFiles(confirmState.ids);
        onNotice(
          `Deleted ${res.deletedCount} item(s), freeing ${formatBytes(res.bytesFreed)}.`
        );
      }
      setConfirmState(null);
      await loadFiles();
      onStatsChanged();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
      {/* Filters & Sorting Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
        <div className="lg:col-span-4 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search files and links"
            placeholder="Search by ID, filename, or URL..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm outline-none focus:border-[#0A1832]"
          />
        </div>

        <select
          aria-label="Filter by type"
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value);
            setPage(1);
          }}
          className="lg:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
        >
          <option value="">All Types</option>
          <option value="image">Image</option>
          <option value="document">Document</option>
          <option value="video">Video</option>
          <option value="link">Link</option>
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="lg:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
        >
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="removed">Removed</option>
          <option value="blocked">Blocked</option>
        </select>

        <input
          type="date"
          aria-label="Filter start date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setPage(1);
          }}
          className="lg:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
        />

        <div className="lg:col-span-2 flex gap-1.5">
          <input
            type="date"
            aria-label="Filter end date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
          />
          <button
            type="button"
            onClick={resetFilters}
            title="Reset all filters"
            aria-label="Reset filters"
            className="px-2.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="bg-[#0A1832] text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            <strong>{selectedIds.size}</strong> item(s) selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setConfirmState({ mode: 'bulk', ids: Array.from(selectedIds) })}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 font-bold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Selected
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs sm:text-sm border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2.5 pr-2 w-8">
                <input
                  type="checkbox"
                  aria-label="Select all items on page"
                  checked={allOnPageSelected}
                  onChange={toggleSelectAll}
                  className="rounded border-slate-300 accent-[#0A1832] cursor-pointer"
                />
              </th>
              <th className="py-2.5 pr-3 font-semibold">ID</th>
              <th className="py-2.5 pr-3 font-semibold">
                <button
                  type="button"
                  onClick={() => toggleSort('type')}
                  className="inline-flex items-center gap-1 hover:text-[#0A1832] cursor-pointer"
                >
                  Type
                  <ArrowUpDown className="w-3 h-3" />
                </button>
              </th>
              <th className="py-2.5 pr-3 font-semibold">Name / Target</th>
              <th className="py-2.5 pr-3 font-semibold">
                <button
                  type="button"
                  onClick={() => toggleSort('size_bytes')}
                  className="inline-flex items-center gap-1 hover:text-[#0A1832] cursor-pointer"
                >
                  Size
                  <ArrowUpDown className="w-3 h-3" />
                </button>
              </th>
              <th className="py-2.5 pr-3 font-semibold">
                <button
                  type="button"
                  onClick={() => toggleSort('access_count')}
                  className="inline-flex items-center gap-1 hover:text-[#0A1832] cursor-pointer"
                >
                  Scans
                  <ArrowUpDown className="w-3 h-3" />
                </button>
              </th>
              <th className="py-2.5 pr-3 font-semibold">
                <button
                  type="button"
                  onClick={() => toggleSort('created_at')}
                  className="inline-flex items-center gap-1 hover:text-[#0A1832] cursor-pointer"
                >
                  Created
                  <ArrowUpDown className="w-3 h-3" />
                </button>
              </th>
              <th className="py-2.5 pr-3 font-semibold">
                <button
                  type="button"
                  onClick={() => toggleSort('status')}
                  className="inline-flex items-center gap-1 hover:text-[#0A1832] cursor-pointer"
                >
                  Status
                  <ArrowUpDown className="w-3 h-3" />
                </button>
              </th>
              <th className="py-2.5 font-semibold text-right">Actions</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              [1, 2, 3, 4, 5].map((n) => (
                <tr key={n} className="animate-pulse">
                  <td colSpan={9} className="py-3">
                    <div className="h-5 bg-slate-100 rounded w-full" />
                  </td>
                </tr>
              ))
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-slate-400">
                  No matching files or links found.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const shortUrl = `${API_BASE_URL}/f/${encodeURIComponent(item.id)}`;
                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-2">
                      <input
                        type="checkbox"
                        aria-label={`Select item ${item.id}`}
                        checked={selectedIds.has(item.id)}
                        onChange={() => toggleOne(item.id)}
                        className="rounded border-slate-300 accent-[#0A1832] cursor-pointer"
                      />
                    </td>
                    <td className="py-3 pr-3 font-mono text-xs text-[#0A1832]">{item.id}</td>
                    <td className="py-3 pr-3 capitalize">{item.type}</td>
                    <td className="py-3 pr-3 max-w-[240px] truncate text-slate-600" title={item.original_name || item.target_url || ''}>
                      {item.original_name || item.target_url || '-'}
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap">
                      {item.size_bytes > 0 ? formatBytes(item.size_bytes) : '-'}
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap font-semibold text-[#0A1832]">
                      {(item.access_count ?? 0).toLocaleString()}
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap text-slate-500">
                      {new Date(item.created_at).toLocaleString()}
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          item.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700'
                            : item.status === 'blocked'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="py-3 text-right whitespace-nowrap space-x-1">
                      <a
                        href={shortUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open / Preview"
                        aria-label={`Preview item ${item.id}`}
                        className="inline-flex items-center p-1.5 rounded-lg border border-slate-200 hover:border-[#0A1832] text-slate-600 hover:text-[#0A1832]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopyLink(item.id)}
                        title="Copy short URL"
                        aria-label={`Copy short URL for ${item.id}`}
                        className="inline-flex items-center p-1.5 rounded-lg border border-slate-200 hover:border-[#0A1832] text-slate-600 hover:text-[#0A1832] cursor-pointer"
                      >
                        {copiedId === item.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {item.status !== 'removed' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleBlock(item.id, item.status)}
                          title={item.status === 'blocked' ? 'Unblock' : 'Block'}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 hover:border-amber-400 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          <Ban className="w-3 h-3" />
                          {item.status === 'blocked' ? 'Unblock' : 'Block'}
                        </button>
                      )}
                      {item.status !== 'removed' && (
                        <button
                          type="button"
                          onClick={() => setConfirmState({ mode: 'single', id: item.id })}
                          title="Delete permanently"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {total > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-2">
          <span>
            Page {page} of {Math.ceil(total / pageSize)} ({total.toLocaleString()} items)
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
        open={Boolean(confirmState)}
        title={
          confirmState?.mode === 'bulk'
            ? `Delete ${confirmState.ids.length} Selected Item(s)?`
            : `Delete Item ${confirmState?.id ?? ''}?`
        }
        description="This permanently removes the file from R2 storage (if applicable) and disables the QR short link. This action cannot be undone."
        confirmLabel="Delete Permanently"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
