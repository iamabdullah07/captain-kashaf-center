import { useCallback, useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import {
  adminApi,
  isAdminUnauthorizedError,
  type CleanupLogItem,
  type LoginAttemptItem,
} from '../lib/api';
import { formatBytes } from '../lib/fileCheck';

interface AdminLogsSectionProps {
  refreshNonce: number;
  onError: (msg: string | null) => void;
  onSessionExpired: () => void;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const formulaGuarded = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(formulaGuarded)) {
    return `"${formulaGuarded.replace(/"/g, '""')}"`;
  }
  return formulaGuarded;
}

function downloadCsvFile(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function describeCleanupRow(log: CleanupLogItem): string {
  const triggerText =
    log.trigger === 'daily'
      ? 'Scheduled daily safety-net run'
      : log.trigger === 'upload'
      ? 'Automatic pre-upload threshold run'
      : 'Manual owner-triggered cleanup';
  if (log.files_deleted === 0) {
    return `${triggerText} — storage already under target (0 files removed)`;
  }
  return `${triggerText} — removed ${log.files_deleted} oldest file(s), freed ${formatBytes(log.bytes_freed)}`;
}

function describeLoginRow(attempt: LoginAttemptItem): string {
  return attempt.success
    ? 'Successful owner dashboard sign-in'
    : 'Rejected sign-in attempt (invalid credentials)';
}

/** Searchable, paginated Cleanup & Login Logs with CSV export and plain-language descriptions. */
export function AdminLogsSection({
  refreshNonce,
  onError,
  onSessionExpired,
}: AdminLogsSectionProps) {
  const [cleanupQ, setCleanupQ] = useState('');
  const [debouncedCleanupQ, setDebouncedCleanupQ] = useState('');
  const [triggerFilter, setTriggerFilter] = useState('');
  const [cleanupPage, setCleanupPage] = useState(1);
  const [cleanupItems, setCleanupItems] = useState<CleanupLogItem[]>([]);
  const [cleanupTotal, setCleanupTotal] = useState(0);
  const [cleanupLoading, setCleanupLoading] = useState(true);

  const [loginQ, setLoginQ] = useState('');
  const [debouncedLoginQ, setDebouncedLoginQ] = useState('');
  const [successFilter, setSuccessFilter] = useState('');
  const [loginPage, setLoginPage] = useState(1);
  const [loginItems, setLoginItems] = useState<LoginAttemptItem[]>([]);
  const [loginTotal, setLoginTotal] = useState(0);
  const [loginLoading, setLoginLoading] = useState(true);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedCleanupQ(cleanupQ.trim());
      setCleanupPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [cleanupQ]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedLoginQ(loginQ.trim());
      setLoginPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [loginQ]);

  const loadCleanupLogs = useCallback(async () => {
    setCleanupLoading(true);
    try {
      const res = await adminApi.cleanupLogs({
        trigger: triggerFilter || undefined,
        q: debouncedCleanupQ || undefined,
        page: cleanupPage,
        pageSize: 15,
      });
      setCleanupItems(res.items);
      setCleanupTotal(res.total);
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to load cleanup logs.');
    } finally {
      setCleanupLoading(false);
    }
  }, [triggerFilter, debouncedCleanupQ, cleanupPage, onError, onSessionExpired]);

  const loadLoginLogs = useCallback(async () => {
    setLoginLoading(true);
    try {
      const res = await adminApi.loginLogs({
        success: successFilter,
        q: debouncedLoginQ || undefined,
        page: loginPage,
        pageSize: 15,
      });
      setLoginItems(res.items);
      setLoginTotal(res.total);
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to load login logs.');
    } finally {
      setLoginLoading(false);
    }
  }, [successFilter, debouncedLoginQ, loginPage, onError, onSessionExpired]);

  useEffect(() => {
    void loadCleanupLogs();
  }, [loadCleanupLogs, refreshNonce]);

  useEffect(() => {
    void loadLoginLogs();
  }, [loadLoginLogs, refreshNonce]);

  const handleExportCleanupCsv = () => {
    downloadCsvFile(
      `cleanup-logs-page-${cleanupPage}.csv`,
      ['ID', 'Timestamp (ISO)', 'Trigger', 'Files Deleted', 'Bytes Freed', 'Total After (Bytes)', 'Summary'],
      cleanupItems.map((log) => [
        log.id,
        new Date(log.run_time).toISOString(),
        log.trigger,
        log.files_deleted,
        log.bytes_freed,
        log.total_after,
        describeCleanupRow(log),
      ])
    );
  };

  const handleExportLoginCsv = () => {
    downloadCsvFile(
      `login-attempts-page-${loginPage}.csv`,
      ['ID', 'Timestamp (ISO)', 'IP Address', 'Outcome', 'Description'],
      loginItems.map((item) => [
        item.id,
        new Date(item.time).toISOString(),
        item.ip,
        item.success ? 'Success' : 'Failed',
        describeLoginRow(item),
      ])
    );
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {/* Storage Cleanup Runs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-[#0A1832] text-sm">Storage Cleanup Runs</h3>
            <p className="text-[11px] text-slate-500">Automated and manual R2 space reclamation history</p>
          </div>
          <button
            type="button"
            disabled={cleanupItems.length === 0}
            onClick={handleExportCleanupCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-[#0A1832] text-xs font-bold text-[#0A1832] cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5 text-[#D9A441]" />
            Export CSV
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={cleanupQ}
              onChange={(e) => setCleanupQ(e.target.value)}
              aria-label="Search cleanup logs"
              placeholder="Search trigger, ID, count..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#0A1832]"
            />
          </div>
          <select
            aria-label="Filter cleanup logs by trigger"
            value={triggerFilter}
            onChange={(e) => {
              setTriggerFilter(e.target.value);
              setCleanupPage(1);
            }}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs bg-white"
          >
            <option value="">All Triggers</option>
            <option value="daily">Daily Cron</option>
            <option value="upload">Pre-Upload</option>
            <option value="manual">Manual</option>
          </select>
        </div>

        <div className="space-y-2.5 text-xs">
          {cleanupLoading && cleanupItems.length === 0 ? (
            <div className="space-y-2 animate-pulse">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 bg-slate-100 rounded-xl" />
              ))}
            </div>
          ) : cleanupItems.length === 0 ? (
            <p className="text-slate-400 py-8 text-center">No matching cleanup runs logged.</p>
          ) : (
            cleanupItems.map((log) => (
              <div
                key={log.id}
                className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2.5"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-[#0A1832]">{describeCleanupRow(log)}</div>
                  <div className="text-slate-400">
                    Run #{log.id} &middot; {new Date(log.run_time).toLocaleString()}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-bold text-emerald-700">-{formatBytes(log.bytes_freed)}</div>
                  <div className="text-slate-400">After: {formatBytes(log.total_after)}</div>
                </div>
              </div>
            ))
          )}
        </div>

        {cleanupTotal > 15 && (
          <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
            <span>
              Page {cleanupPage} of {Math.ceil(cleanupTotal / 15)} ({cleanupTotal} runs)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={cleanupPage <= 1 || cleanupLoading}
                onClick={() => setCleanupPage((p) => p - 1)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={cleanupPage * 15 >= cleanupTotal || cleanupLoading}
                onClick={() => setCleanupPage((p) => p + 1)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Admin Login Attempts */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-[#0A1832] text-sm">Admin Login Attempts</h3>
            <p className="text-[11px] text-slate-500">Audit log of successful and failed sign-in attempts</p>
          </div>
          <button
            type="button"
            disabled={loginItems.length === 0}
            onClick={handleExportLoginCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-[#0A1832] text-xs font-bold text-[#0A1832] cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5 text-[#D9A441]" />
            Export CSV
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={loginQ}
              onChange={(e) => setLoginQ(e.target.value)}
              aria-label="Search login attempts by IP"
              placeholder="Search by IP or log ID..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#0A1832]"
            />
          </div>
          <select
            aria-label="Filter login attempts by outcome"
            value={successFilter}
            onChange={(e) => {
              setSuccessFilter(e.target.value);
              setLoginPage(1);
            }}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs bg-white"
          >
            <option value="">All Outcomes</option>
            <option value="1">Successful</option>
            <option value="0">Failed</option>
          </select>
        </div>

        <div className="space-y-2.5 text-xs">
          {loginLoading && loginItems.length === 0 ? (
            <div className="space-y-2 animate-pulse">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 bg-slate-100 rounded-xl" />
              ))}
            </div>
          ) : loginItems.length === 0 ? (
            <p className="text-slate-400 py-8 text-center">No matching login attempts recorded.</p>
          ) : (
            loginItems.map((attempt) => (
              <div
                key={attempt.id}
                className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2.5"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-[#0A1832]">{describeLoginRow(attempt)}</div>
                  <div className="text-slate-400 font-mono">
                    {attempt.ip} &middot; {new Date(attempt.time).toLocaleString()}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full font-bold shrink-0 ${
                    attempt.success
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {attempt.success ? 'Success' : 'Failed'}
                </span>
              </div>
            ))
          )}
        </div>

        {loginTotal > 15 && (
          <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
            <span>
              Page {loginPage} of {Math.ceil(loginTotal / 15)} ({loginTotal} events)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={loginPage <= 1 || loginLoading}
                onClick={() => setLoginPage((p) => p - 1)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={loginPage * 15 >= loginTotal || loginLoading}
                onClick={() => setLoginPage((p) => p + 1)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
