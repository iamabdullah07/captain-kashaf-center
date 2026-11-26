import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Clock,
  FileText,
  Film,
  Flag,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Link2,
  LogOut,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  Settings,
  UserCog,
} from 'lucide-react';
import { AdminAccountSection } from '../components/AdminAccountSection';
import { AdminAnalyticsSection } from '../components/AdminAnalyticsSection';
import { AdminCleanupSettingsSection } from '../components/AdminCleanupSettingsSection';
import { AdminFilesSection } from '../components/AdminFilesSection';
import { AdminGeminiSettings } from '../components/AdminGeminiSettings';
import { AdminLogsSection } from '../components/AdminLogsSection';
import { AdminReportsSection } from '../components/AdminReportsSection';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  adminApi,
  isAdminUnauthorizedError,
  type AdminAnalyticsResponse,
  type AdminStatsResponse,
  type AnalyticsRange,
} from '../lib/api';
import { formatBytes } from '../lib/fileCheck';

interface AdminDashboardProps {
  ownerEmail: string;
  onLoggedOut: () => void;
}

type DashboardTab =
  | 'overview'
  | 'files'
  | 'reports'
  | 'logs'
  | 'gemini'
  | 'settings'
  | 'account';

const AUTO_REFRESH_MS = 60_000;

function DashboardHeaderSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 animate-pulse" aria-busy="true">
      <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 h-44 space-y-3">
        <div className="h-4 w-40 bg-slate-200 rounded" />
        <div className="h-3 w-full bg-slate-100 rounded-full" />
        <div className="h-3 w-56 bg-slate-100 rounded" />
        <div className="h-9 w-full bg-slate-100 rounded-xl" />
      </div>
      <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="bg-white rounded-2xl border border-slate-200 p-4 h-32 space-y-4">
            <div className="h-4 w-4 bg-slate-200 rounded" />
            <div className="h-7 w-12 bg-slate-200 rounded" />
            <div className="h-3 w-16 bg-slate-100 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminDashboard({ ownerEmail, onLoggedOut }: AdminDashboardProps) {
  const [tab, setTab] = useState<DashboardTab>('overview');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [stats, setStats] = useState<AdminStatsResponse | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRange>('30d');
  const [analyticsData, setAnalyticsData] = useState<AdminAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [confirmCleanupOpen, setConfirmCleanupOpen] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);

  const analyticsReqRef = useRef(0);

  const loadStats = useCallback(async () => {
    try {
      const s = await adminApi.stats();
      setStats(s);
      setLastUpdated(Date.now());
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onLoggedOut();
        return;
      }
      throw err;
    }
  }, [onLoggedOut]);

  const loadAnalytics = useCallback(
    async (range: AnalyticsRange) => {
      const seq = ++analyticsReqRef.current;
      setAnalyticsLoading(true);
      setAnalyticsError(null);
      try {
        const res = await adminApi.analytics(range);
        if (seq !== analyticsReqRef.current) return;
        setAnalyticsData(res);
      } catch (err) {
        if (seq !== analyticsReqRef.current) return;
        if (isAdminUnauthorizedError(err)) {
          onLoggedOut();
          return;
        }
        setAnalyticsError(err instanceof Error ? err.message : 'Failed to load analytics.');
      } finally {
        if (seq === analyticsReqRef.current) {
          setAnalyticsLoading(false);
        }
      }
    },
    [onLoggedOut]
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([loadStats(), loadAnalytics(analyticsRange)]);
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onLoggedOut();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [loadStats, loadAnalytics, analyticsRange, onLoggedOut]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // 60-second pausable auto-refresh
  useEffect(() => {
    if (!autoRefreshEnabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void refreshAll();
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [autoRefreshEnabled, refreshAll]);

  const handleRangeChange = (nextRange: AnalyticsRange) => {
    setAnalyticsRange(nextRange);
    void loadAnalytics(nextRange);
  };

  const handleLogout = async () => {
    await adminApi.logout().catch(() => {});
    onLoggedOut();
  };

  const handleManualCleanup = async () => {
    setRunningCleanup(true);
    setNotice(null);
    setError(null);
    try {
      const res = await adminApi.runCleanup();
      setConfirmCleanupOpen(false);
      setNotice(
        `Cleanup finished: ${res.filesDeleted} file(s) removed, ${formatBytes(res.bytesFreed)} freed.`
      );
      await refreshAll();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onLoggedOut();
        return;
      }
      setError(err instanceof Error ? err.message : 'Cleanup failed.');
    } finally {
      setRunningCleanup(false);
    }
  };

  const pct = stats?.percentUsed ?? 0;
  const barColor =
    pct >= (stats?.triggerPct ?? 80)
      ? 'bg-rose-500'
      : pct >= 70
      ? 'bg-[#D9A441]'
      : 'bg-emerald-500';

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Top Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div>
          <h1 className="text-xl font-extrabold text-[#0A1832]">Owner Admin Dashboard</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-0.5">
            <span>Signed in as {ownerEmail}</span>
            {lastUpdated && (
              <span className="inline-flex items-center gap-1 text-slate-400">
                <Clock className="w-3 h-3" />
                Last updated {new Date(lastUpdated).toLocaleTimeString()}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefreshEnabled((v) => !v)}
            aria-pressed={autoRefreshEnabled}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition ${
              autoRefreshEnabled
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            {autoRefreshEnabled ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            Auto-Refresh (60s): {autoRefreshEnabled ? 'On' : 'Paused'}
          </button>

          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-[#0A1832] hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0A1832] text-white text-xs font-bold hover:bg-[#13294B] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 text-[#D9A441]" />
            Logout
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-sm"
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-3 text-sm"
        >
          {error}
        </div>
      )}

      {/* Storage Usage & Quick Stats */}
      {!stats && loading ? (
        <DashboardHeaderSkeleton />
      ) : (
        stats && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-[#0A1832]">
                  <HardDrive className="w-4 h-4 text-[#D9A441]" />
                  <span>R2 Storage Usage</span>
                </div>
                <span className="text-sm font-extrabold text-[#0A1832]">
                  {formatBytes(stats.totalBytes)} / 10 GB ({pct}%)
                </span>
              </div>

              <div className="h-3 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full ${barColor} transition-all`}
                  style={{ width: `${Math.min(100, pct)}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  Auto-cleanup: <strong>{stats.triggerPct}%</strong> &rarr;{' '}
                  <strong>{stats.targetPct}%</strong>
                </span>
                <span>
                  Oldest file:{' '}
                  {stats.oldestActiveFileDate
                    ? new Date(stats.oldestActiveFileDate).toLocaleDateString()
                    : 'None'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setConfirmCleanupOpen(true)}
                disabled={runningCleanup}
                className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:border-[#0A1832] text-xs font-bold text-[#0A1832] transition cursor-pointer disabled:opacity-50"
              >
                {runningCleanup ? 'Running Cleanup...' : 'Run Storage Cleanup Now'}
              </button>
            </div>

            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'Images', count: stats.countsByType.image ?? 0, icon: ImageIcon },
                { label: 'Documents', count: stats.countsByType.document ?? 0, icon: FileText },
                { label: 'Videos', count: stats.countsByType.video ?? 0, icon: Film },
                { label: 'Links', count: stats.countsByType.link ?? 0, icon: Link2 },
                { label: 'Open Reports', count: stats.unresolvedReportsCount, icon: Flag },
              ].map(({ label, count, icon: Icon }) => (
                <div
                  key={label}
                  className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col justify-between shadow-xs"
                >
                  <Icon className="w-4 h-4 text-[#D9A441]" />
                  <div className="mt-3">
                    <div className="text-2xl font-extrabold text-[#0A1832]">{count}</div>
                    <div className="text-xs text-slate-500">{label}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      )}

      {/* Navigation Tabs */}
      <nav aria-label="Admin sections" className="flex flex-wrap gap-2">
        {(
          [
            { id: 'overview', label: 'Overview', icon: BarChart3 },
            { id: 'files', label: 'Files & Links', icon: FolderOpen },
            {
              id: 'reports',
              label: 'Abuse Reports',
              icon: Flag,
              badge: stats?.unresolvedReportsCount ?? 0,
            },
            { id: 'logs', label: 'Cleanup & Login Logs', icon: ScrollText },
            { id: 'gemini', label: 'Gemini AI Keys', icon: KeyRound },
            { id: 'settings', label: 'Cleanup Settings', icon: Settings },
            { id: 'account', label: 'Account & Sessions', icon: UserCog },
          ] as Array<{
            id: DashboardTab;
            label: string;
            icon: typeof BarChart3;
            badge?: number;
          }>
        ).map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
              tab === id
                ? 'bg-[#0A1832] text-[#D9A441]'
                : 'bg-white border border-slate-200 text-slate-600 hover:text-[#0A1832]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
            {badge !== undefined && badge > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                  tab === id ? 'bg-[#D9A441] text-[#0A1832]' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* Tab Content */}
      {tab === 'overview' && (
        <AdminAnalyticsSection
          range={analyticsRange}
          onRangeChange={handleRangeChange}
          data={analyticsData}
          loading={analyticsLoading}
          error={analyticsError}
          onRetry={() => void loadAnalytics(analyticsRange)}
        />
      )}

      {tab === 'files' && (
        <AdminFilesSection
          refreshNonce={refreshNonce}
          onNotice={setNotice}
          onError={setError}
          onStatsChanged={() => void refreshAll()}
          onSessionExpired={onLoggedOut}
        />
      )}

      {tab === 'reports' && (
        <AdminReportsSection
          refreshNonce={refreshNonce}
          onNotice={setNotice}
          onError={setError}
          onReportsChanged={() => void refreshAll()}
          onSessionExpired={onLoggedOut}
        />
      )}

      {tab === 'logs' && (
        <AdminLogsSection
          refreshNonce={refreshNonce}
          onError={setError}
          onSessionExpired={onLoggedOut}
        />
      )}

      {tab === 'gemini' && (
        <AdminGeminiSettings
          onNotice={setNotice}
          onError={setError}
          onSessionExpired={onLoggedOut}
        />
      )}

      {tab === 'settings' && (
        <AdminCleanupSettingsSection
          stats={stats}
          onNotice={setNotice}
          onError={setError}
          onChanged={() => void refreshAll()}
          onSessionExpired={onLoggedOut}
        />
      )}

      {tab === 'account' && (
        <AdminAccountSection
          ownerEmail={ownerEmail}
          refreshNonce={refreshNonce}
          onNotice={setNotice}
          onError={setError}
          onSessionExpired={onLoggedOut}
        />
      )}

      <ConfirmDialog
        open={confirmCleanupOpen}
        title="Run Storage Cleanup Now?"
        description="This will immediately delete the oldest active files from R2 until usage drops to your target threshold."
        confirmLabel="Run Cleanup Now"
        loading={runningCleanup}
        onConfirm={() => void handleManualCleanup()}
        onCancel={() => setConfirmCleanupOpen(false)}
      />
    </main>
  );
}
