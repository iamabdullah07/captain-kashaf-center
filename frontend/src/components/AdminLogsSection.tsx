import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Download,
  Fingerprint,
  HardDrive,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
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
  onConfigureThresholds?: () => void;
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

function getTriggerLabel(trigger: string): string {
  if (trigger === 'daily') return 'Daily Cron';
  if (trigger === 'upload') return 'Pre-Upload';
  if (trigger === 'manual') return 'Manual';
  return trigger;
}

function describeLoginRow(attempt: LoginAttemptItem): string {
  if (attempt.event) return attempt.event;
  return attempt.success
    ? 'Successful owner dashboard sign-in'
    : 'Rejected sign-in attempt (invalid credentials)';
}

/** Searchable, paginated Cleanup & Login Logs with CSV export and forensic detail drawer. */
export function AdminLogsSection({
  refreshNonce,
  onError,
  onSessionExpired,
  onConfigureThresholds,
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

  const [selectedAttempt, setSelectedAttempt] = useState<LoginAttemptItem | null>(null);
  const [alertDismissed, setAlertDismissed] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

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

  useEffect(() => {
    if (!selectedAttempt) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedAttempt(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedAttempt]);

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

  const handleCopy = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(label);
      window.setTimeout(() => setCopiedField((c) => (c === label ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const pageBytesFreed = useMemo(
    () => cleanupItems.reduce((sum, item) => sum + (item.bytes_freed || 0), 0),
    [cleanupItems]
  );

  const recentFailedAttempts = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return loginItems.filter((item) => !item.success && item.time >= cutoff);
  }, [loginItems]);

  return (
    <div className="space-y-6">
      {/* Header Strip */}
      <div className="rc-card-low px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="rc-label-caps text-[var(--rc-gold)]">
              Security &amp; Storage Governance
            </span>
            <span className="text-[var(--rc-text-muted)] opacity-50">&bull;</span>
            <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
              Real-Time D1 Audit Stream
            </span>
          </div>
          <h2 className="font-editorial text-2xl font-medium text-[var(--rc-text)] mt-0.5">
            Audit Logs &amp; System Maintenance
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span className="px-3 py-1.5 rounded-lg bg-[var(--rc-surface)] border border-[var(--rc-border)] text-[var(--rc-text-muted)]">
            Cleanup Runs: <strong className="text-[var(--rc-text)]">{cleanupTotal}</strong>
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-[var(--rc-surface)] border border-[var(--rc-border)] text-[var(--rc-text-muted)]">
            Login Events: <strong className="text-[var(--rc-text)]">{loginTotal}</strong>
          </span>
        </div>
      </div>

      {/* Dual Bento Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT: Storage Cleanup Runs */}
        <section className="xl:col-span-6 rc-card-low overflow-hidden flex flex-col">
          <div className="p-5 bg-[var(--rc-surface)] border-b border-[var(--rc-border)] space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[var(--rc-surface-high)] border border-[var(--rc-border)] text-[var(--rc-gold)] flex items-center justify-center shrink-0">
                  <HardDrive className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-semibold text-[var(--rc-text)]">
                    Storage Cleanup Runs
                  </h3>
                  <p className="text-xs text-[var(--rc-text-muted)]">
                    Automated and manual R2 space reclamation history
                  </p>
                </div>
              </div>
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--rc-surface-high)] border border-[var(--rc-border)] font-mono text-[11px] text-[var(--rc-text-muted)]">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--rc-gold-bright)]" />
                Policy: <strong className="text-[var(--rc-text)]">Strict FIFO</strong>
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-3.5 h-3.5 text-[var(--rc-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={cleanupQ}
                  onChange={(e) => setCleanupQ(e.target.value)}
                  aria-label="Search cleanup logs"
                  placeholder="Search trigger, ID, count..."
                  className="rc-input w-full h-9 pl-8 pr-3 text-xs"
                />
              </div>
              <select
                aria-label="Filter cleanup logs by trigger"
                value={triggerFilter}
                onChange={(e) => {
                  setTriggerFilter(e.target.value);
                  setCleanupPage(1);
                }}
                className="rc-input h-9 px-2.5 text-xs cursor-pointer"
              >
                <option value="">All Triggers</option>
                <option value="daily">Daily Cron</option>
                <option value="upload">Pre-Upload</option>
                <option value="manual">Manual</option>
              </select>
              <button
                type="button"
                disabled={cleanupItems.length === 0}
                onClick={handleExportCleanupCsv}
                className="rc-btn-ghost h-9 px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
                Export CSV
              </button>
            </div>
          </div>

          <div className="px-5 py-2.5 bg-[var(--rc-surface-high)]/60 border-b border-[var(--rc-border)] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--rc-text-muted)]">
            <span>
              Freed (shown): <strong className="text-[var(--rc-gold)]">{formatBytes(pageBytesFreed)}</strong>
            </span>
            <span>
              Total Runs: <strong className="text-[var(--rc-text)]">{cleanupTotal}</strong>
            </span>
          </div>

          <div className="p-4 space-y-2.5 text-xs flex-1">
            {cleanupLoading && cleanupItems.length === 0 ? (
              <div className="space-y-2 animate-pulse">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-14 bg-[var(--rc-surface-high)] rounded-xl" />
                ))}
              </div>
            ) : cleanupItems.length === 0 ? (
              <div className="py-10 text-center text-[var(--rc-text-muted)]">
                No matching cleanup runs logged.
              </div>
            ) : (
              cleanupItems.map((log) => (
                <div
                  key={log.id}
                  className="p-3.5 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] hover:border-[var(--rc-border-strong)] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-[var(--rc-text)]">
                        {new Date(log.run_time).toLocaleString()}
                      </span>
                      <span className="px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold bg-[var(--rc-gold-soft)] text-[var(--rc-gold)]">
                        {getTriggerLabel(log.trigger)}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--rc-text-muted)]">
                        Run #{log.id}
                      </span>
                    </div>
                    <p className="text-[var(--rc-text-muted)]">{describeCleanupRow(log)}</p>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 font-mono">
                    <span className="font-bold text-emerald-600 dark:text-[#34D399]">
                      -{formatBytes(log.bytes_freed)}
                    </span>
                    <span className="text-[11px] text-[var(--rc-text-muted)]">
                      After: {formatBytes(log.total_after)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-5 py-3 bg-[var(--rc-surface)] border-t border-[var(--rc-border)] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--rc-text-muted)]">
            {cleanupTotal > 15 ? (
              <>
                <span>
                  Page <strong className="text-[var(--rc-text)]">{cleanupPage}</strong> of{' '}
                  <strong className="text-[var(--rc-text)]">{Math.ceil(cleanupTotal / 15)}</strong> ({cleanupTotal} runs)
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={cleanupPage <= 1 || cleanupLoading}
                    onClick={() => setCleanupPage((p) => p - 1)}
                    className="rc-btn-ghost px-2.5 py-1 rounded-lg cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={cleanupPage * 15 >= cleanupTotal || cleanupLoading}
                    onClick={() => setCleanupPage((p) => p + 1)}
                    className="rc-btn-ghost px-2.5 py-1 rounded-lg cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </>
            ) : (
              <span>Showing {cleanupItems.length} of {cleanupTotal} recorded sweeps</span>
            )}

            {onConfigureThresholds && (
              <button
                type="button"
                onClick={onConfigureThresholds}
                className="inline-flex items-center gap-1 text-[var(--rc-gold)] hover:underline font-semibold cursor-pointer"
              >
                Configure Thresholds
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </section>

        {/* RIGHT: Admin Login Attempts */}
        <section className="xl:col-span-6 rc-card-low overflow-hidden flex flex-col">
          <div className="p-5 bg-[var(--rc-surface)] border-b border-[var(--rc-border)] space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[var(--rc-surface-high)] border border-[var(--rc-border)] text-[var(--rc-tertiary)] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-semibold text-[var(--rc-text)]">
                    Admin Login Attempts
                  </h3>
                  <p className="text-xs text-[var(--rc-text-muted)]">
                    Audit log of successful and failed sign-in attempts
                  </p>
                </div>
              </div>
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--rc-surface-high)] border border-[var(--rc-border)] font-mono text-[11px] text-[var(--rc-text-muted)]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                PBKDF2 + Rate Limit
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-3.5 h-3.5 text-[var(--rc-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={loginQ}
                  onChange={(e) => setLoginQ(e.target.value)}
                  aria-label="Search login attempts by IP"
                  placeholder="Search by IP or log ID..."
                  className="rc-input w-full h-9 pl-8 pr-3 text-xs"
                />
              </div>
              <select
                aria-label="Filter login attempts by outcome"
                value={successFilter}
                onChange={(e) => {
                  setSuccessFilter(e.target.value);
                  setLoginPage(1);
                }}
                className="rc-input h-9 px-2.5 text-xs cursor-pointer"
              >
                <option value="">All Outcomes</option>
                <option value="1">Successful</option>
                <option value="0">Failed</option>
              </select>
              <button
                type="button"
                disabled={loginItems.length === 0}
                onClick={handleExportLoginCsv}
                className="rc-btn-ghost h-9 px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
                Export CSV
              </button>
            </div>
          </div>

          {/* Dynamic Security Alert Banner (only shown if failed attempts happened in last 24h) */}
          {recentFailedAttempts.length > 0 && !alertDismissed && (
            <div className="mx-4 mt-4 p-3.5 rounded-xl bg-rose-500/12 border border-rose-500/30 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-[#FFB4AB] shrink-0" />
                <div className="min-w-0 text-xs">
                  <p className="font-semibold text-rose-700 dark:text-[#FFB4AB] truncate">
                    {recentFailedAttempts.length} failed sign-in attempt
                    {recentFailedAttempts.length === 1 ? '' : 's'} in the last 24 hours
                  </p>
                  <p className="font-mono text-[11px] text-[var(--rc-text-muted)] truncate">
                    Latest IP: {recentFailedAttempts[0].ip}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedAttempt(recentFailedAttempts[0])}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  Inspect
                </button>
                <button
                  type="button"
                  onClick={() => setAlertDismissed(true)}
                  aria-label="Dismiss login warning"
                  className="p-1 rounded-lg text-[var(--rc-text-muted)] hover:text-[var(--rc-text)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="p-4 space-y-2.5 text-xs flex-1">
            {loginLoading && loginItems.length === 0 ? (
              <div className="space-y-2 animate-pulse">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-14 bg-[var(--rc-surface-high)] rounded-xl" />
                ))}
              </div>
            ) : loginItems.length === 0 ? (
              <div className="py-10 text-center text-[var(--rc-text-muted)]">
                No matching login attempts recorded.
              </div>
            ) : (
              loginItems.map((attempt) => (
                <button
                  key={attempt.id}
                  type="button"
                  onClick={() => setSelectedAttempt(attempt)}
                  className="w-full text-left p-3.5 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] hover:border-[var(--rc-gold-border)] hover:bg-[var(--rc-surface-high)]/60 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 cursor-pointer"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                        attempt.success
                          ? 'bg-emerald-500/12 text-emerald-600 dark:text-[#34D399]'
                          : 'bg-rose-500/12 text-rose-600 dark:text-[#FFB4AB]'
                      }`}
                    >
                      {attempt.success ? (
                        <ShieldCheck className="w-4 h-4" />
                      ) : (
                        <ShieldAlert className="w-4 h-4" />
                      )}
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-[var(--rc-text)]">
                        {describeLoginRow(attempt)}
                      </div>
                      <div className="font-mono text-[11px] text-[var(--rc-text-muted)] flex flex-wrap items-center gap-2">
                        <span className={attempt.success ? 'text-[var(--rc-text)]' : 'text-rose-600 dark:text-[#FFB4AB]'}>
                          {attempt.ip}
                        </span>
                        <span>&bull;</span>
                        <span>{new Date(attempt.time).toLocaleString()}</span>
                        <span>&bull;</span>
                        <span>Log #{attempt.id}</span>
                      </div>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold uppercase shrink-0 self-start sm:self-center ${
                      attempt.success
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#34D399]'
                        : 'bg-rose-500/15 text-rose-700 dark:text-[#FFB4AB]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        attempt.success ? 'bg-emerald-500 dark:bg-[#34D399]' : 'bg-rose-500 dark:bg-[#FFB4AB]'
                      }`}
                    />
                    {attempt.success ? 'Success' : 'Failed'}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="px-5 py-3 bg-[var(--rc-surface)] border-t border-[var(--rc-border)] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--rc-text-muted)]">
            {loginTotal > 15 ? (
              <>
                <span>
                  Page <strong className="text-[var(--rc-text)]">{loginPage}</strong> of{' '}
                  <strong className="text-[var(--rc-text)]">{Math.ceil(loginTotal / 15)}</strong> ({loginTotal} events)
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={loginPage <= 1 || loginLoading}
                    onClick={() => setLoginPage((p) => p - 1)}
                    className="rc-btn-ghost px-2.5 py-1 rounded-lg cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={loginPage * 15 >= loginTotal || loginLoading}
                    onClick={() => setLoginPage((p) => p + 1)}
                    className="rc-btn-ghost px-2.5 py-1 rounded-lg cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </>
            ) : (
              <span>Click any event row for audit details</span>
            )}
          </div>
        </section>
      </div>

      {/* Right Glass Slide-Over Audit Detail Drawer (Strictly Real Backend Fields) */}
      {selectedAttempt && (
        <>
          <div
            className="fixed inset-0 z-[90] bg-[#050B1A]/60 backdrop-blur-sm"
            onClick={() => setSelectedAttempt(null)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`Inspect login attempt #${selectedAttempt.id}`}
            className="rc-drawer fixed top-0 right-0 bottom-0 z-[100] w-full sm:w-[440px] flex flex-col justify-between overflow-y-auto"
          >
            <div className="p-5 bg-[var(--rc-surface-high)]/75 border-b border-[var(--rc-border)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Fingerprint className="w-5 h-5 text-[var(--rc-gold)]" />
                <div>
                  <h3 className="text-sm font-bold text-[var(--rc-text)]">
                    Login Event Detail
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    D1 Authentication Audit Record
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAttempt(null)}
                aria-label="Close audit detail drawer"
                className="p-2 rounded-lg text-[var(--rc-text-muted)] hover:text-[var(--rc-text)] hover:bg-[var(--rc-surface)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex-1 space-y-4 text-xs">
              <div className="p-4 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold uppercase ${
                      selectedAttempt.success
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#34D399]'
                        : 'bg-rose-500/15 text-rose-700 dark:text-[#FFB4AB]'
                    }`}
                  >
                    {selectedAttempt.success ? 'Success' : 'Failed'}
                  </span>
                  <span className="font-mono text-[var(--rc-text-muted)]">
                    Record #{selectedAttempt.id}
                  </span>
                </div>
                <p className="text-sm font-semibold text-[var(--rc-text)]">
                  {describeLoginRow(selectedAttempt)}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] space-y-3">
                <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                  Recorded Telemetry
                </span>
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--rc-text-muted)]">Client IP</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-[var(--rc-gold)]">
                        {selectedAttempt.ip}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('ip', selectedAttempt.ip)}
                        className="p-1 rounded hover:bg-[var(--rc-surface-high)] text-[var(--rc-text-muted)] cursor-pointer"
                        title="Copy IP"
                      >
                        {copiedField === 'ip' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--rc-text-muted)]">Local Time</span>
                    <span className="font-mono text-[var(--rc-text)]">
                      {new Date(selectedAttempt.time).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--rc-text-muted)]">UTC Timestamp</span>
                    <span className="font-mono text-[var(--rc-text)]">
                      {new Date(selectedAttempt.time).toISOString()}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[var(--rc-surface)] border border-[var(--rc-border)] space-y-1.5">
                <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                  Security Context
                </span>
                <p className="text-[var(--rc-text-muted)] leading-relaxed">
                  {selectedAttempt.success
                    ? 'Verified via Turnstile + constant-time PBKDF2 hash validation and signed HttpOnly session cookie.'
                    : 'Attempt failed credential check and incremented the per-IP rate-limit window (5 failures / 15 min lockout).'}
                </p>
              </div>
            </div>

            <div className="p-4 bg-[var(--rc-surface-high)] border-t border-[var(--rc-border)]">
              <button
                type="button"
                onClick={() => setSelectedAttempt(null)}
                className="rc-btn-ghost w-full py-2.5 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Close Detail
              </button>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
