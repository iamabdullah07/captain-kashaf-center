import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  ArrowUpRightSquare,
  BarChart3,
  CheckCircle2,
  ExternalLink,
  Flag,
  HardDrive,
  Minus,
  MousePointerClick,
  QrCode,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Upload,
} from 'lucide-react';
import {
  API_BASE_URL,
  type AdminAnalyticsResponse,
  type AnalyticsRange,
} from '../lib/api';
import { formatBytes } from '../lib/fileCheck';
import { useTheme } from '../lib/theme';

interface AdminAnalyticsSectionProps {
  range: AnalyticsRange;
  onRangeChange: (range: AnalyticsRange) => void;
  data: AdminAnalyticsResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  storageLimitBytes?: number;
  triggerPct?: number;
  onNavigateFiles?: () => void;
}

const TYPE_COLORS_LIGHT: Record<string, string> = {
  image: '#1E3A8A',
  document: '#D9A441',
  video: '#0284C7',
  link: '#10B981',
};

const TYPE_COLORS_DARK: Record<string, string> = {
  image: '#93B4FF',
  document: '#FFD682',
  video: '#38BDF8',
  link: '#34D399',
};

const TYPE_LABELS: Record<string, string> = {
  image: 'Images',
  document: 'Documents',
  video: 'Videos',
  link: 'Links',
};

const REPORT_STATUS_CARDS: Array<{
  key: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  label: string;
  accentClass: string;
}> = [
  { key: 'open', label: 'Open', accentClass: 'text-amber-600 dark:text-[#FFD682]' },
  { key: 'reviewing', label: 'Reviewing', accentClass: 'text-sky-600 dark:text-[#CCDCFF]' },
  { key: 'resolved', label: 'Resolved', accentClass: 'text-emerald-600 dark:text-[#34D399]' },
  { key: 'dismissed', label: 'Dismissed', accentClass: 'text-[var(--rc-text-muted)]' },
];

export function formatShortDate(dateKey: string): string {
  if (!dateKey || dateKey.length < 10) return dateKey;
  return dateKey.slice(5);
}

export function formatDeltaText(deltaPct: number | null, previous: number, current: number): string {
  if (deltaPct === null) {
    return previous === 0 && current > 0 ? 'New activity vs prev period' : 'No prior period data';
  }
  const sign = deltaPct > 0 ? '+' : '';
  return `${sign}${deltaPct}% vs prev period`;
}

function DeltaPill({
  deltaPct,
  previous,
  current,
}: {
  deltaPct: number | null;
  previous: number;
  current: number;
}) {
  const isUp = (deltaPct ?? (current > previous ? 1 : 0)) > 0;
  const isDown = (deltaPct ?? 0) < 0;
  const cls = isUp
    ? 'bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:text-[#34D399]'
    : isDown
    ? 'bg-rose-500/12 text-rose-700 border-rose-500/25 dark:text-[#FFB4AB]'
    : 'bg-[var(--rc-surface-high)] text-[var(--rc-text-muted)] border-[var(--rc-border)]';

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full border ${cls}`}
    >
      {isUp ? (
        <ArrowUpRight className="w-3 h-3 shrink-0" />
      ) : isDown ? (
        <ArrowDownRight className="w-3 h-3 shrink-0" />
      ) : (
        <Minus className="w-3 h-3 shrink-0" />
      )}
      <span>{formatDeltaText(deltaPct, previous, current)}</span>
    </span>
  );
}

function EmptyChartNotice({ message, positive = false }: { message: string; positive?: boolean }) {
  return (
    <div className="h-[220px] flex flex-col items-center justify-center text-center px-4 rounded-xl border border-dashed border-[var(--rc-border-strong)] bg-[var(--rc-surface-low)]/60">
      {positive ? (
        <CheckCircle2 className="w-6 h-6 text-emerald-500 dark:text-[#34D399] mb-2" />
      ) : (
        <BarChart3 className="w-6 h-6 text-[var(--rc-text-muted)] opacity-55 mb-2" />
      )}
      <p className="text-xs font-medium text-[var(--rc-text-muted)] max-w-xs">{message}</p>
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading analytics">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="rc-card p-5 h-36 space-y-4">
            <div className="h-3 w-28 bg-[var(--rc-surface-highest)] rounded" />
            <div className="h-9 w-20 bg-[var(--rc-surface-highest)] rounded" />
            <div className="h-5 w-36 bg-[var(--rc-surface-high)] rounded-full" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rc-card p-5 h-[340px] space-y-4">
          <div className="h-4 w-48 bg-[var(--rc-surface-highest)] rounded" />
          <div className="h-60 w-full bg-[var(--rc-surface-high)] rounded-xl" />
        </div>
        <div className="lg:col-span-4 rc-card p-5 h-[340px] space-y-4">
          <div className="h-4 w-40 bg-[var(--rc-surface-highest)] rounded" />
          <div className="h-60 w-full bg-[var(--rc-surface-high)] rounded-xl" />
        </div>
      </div>
    </div>
  );
}

/** Overview & Analytics dashboard tab styled with Royal Command Bento tiles and Recharts visualizations. */
export function AdminAnalyticsSection({
  range,
  onRangeChange,
  data,
  loading,
  error,
  onRetry,
  storageLimitBytes = 9.5 * 1024 * 1024 * 1024,
  triggerPct = 80,
  onNavigateFiles,
}: AdminAnalyticsSectionProps) {
  const { isDark } = useTheme();
  const rangeLabel =
    range === '7d' ? 'Last 7 days' : range === '90d' ? 'Last 90 days' : 'Last 30 days';
  const gridStroke = isDark ? 'rgba(220, 226, 248, 0.08)' : '#E2E7F0';
  const tickFill = isDark ? '#93A0BC' : '#64748B';
  const chartColors = isDark ? TYPE_COLORS_DARK : TYPE_COLORS_LIGHT;

  const tooltipStyle = isDark
    ? {
        backgroundColor: '#151B2B',
        borderColor: 'rgba(232, 185, 79, 0.3)',
        color: '#DCE2F8',
        borderRadius: '12px',
        fontSize: '12px',
        boxShadow: '0 14px 32px rgba(0,0,0,0.55)',
      }
    : {
        backgroundColor: '#FFFFFF',
        borderColor: '#E2E7F0',
        color: '#0F1B33',
        borderRadius: '12px',
        fontSize: '12px',
        boxShadow: '0 10px 24px rgba(10, 24, 50, 0.1)',
      };

  const peakScansPerDay = data
    ? data.scansSeries.reduce((max, pt) => Math.max(max, pt.total), 0)
    : 0;
  const maxAccessedCount = data
    ? data.topAccessed.reduce((max, item) => Math.max(max, item.access_count), 1)
    : 1;
  const totalLoginsSuccess = data
    ? data.loginsSeries.reduce((sum, pt) => sum + pt.success, 0)
    : 0;
  const totalLoginsFailed = data
    ? data.loginsSeries.reduce((sum, pt) => sum + pt.failed, 0)
    : 0;

  const ceilingBytes = (storageLimitBytes * triggerPct) / 100;
  const ceilingMb = ceilingBytes / (1024 * 1024);
  const maxSeriesMb = data
    ? data.storageSeries.reduce((max, pt) => Math.max(max, pt.totalMb), 0)
    : 0;
  const showCeilingLine = maxSeriesMb >= ceilingMb * 0.35;
  const safeMarginBytes = data ? Math.max(0, ceilingBytes - data.summary.storageUsedBytes) : 0;

  return (
    <div className="space-y-6">
      {/* Section Header & Segmented Timeframe */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="w-3.5 h-3.5 text-[var(--rc-gold-bright)]" />
            <span className="rc-label-caps text-[var(--rc-gold)]">Operational Intelligence</span>
            <span className="text-[var(--rc-text-muted)] opacity-50">&bull;</span>
            <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">UTC Synchronized</span>
          </div>
          <h2 className="font-editorial text-2xl sm:text-[32px] leading-tight font-medium text-[var(--rc-text)] mt-1 tracking-tight">
            Platform Analytics &amp; Trends
          </h2>
          <p className="text-xs sm:text-[13px] text-[var(--rc-text-muted)] mt-1 max-w-2xl">
            Aggregated daily metrics ({rangeLabel}). Scan counters store totals only without IPs or personal data.
          </p>
        </div>

        <div
          className="inline-flex items-center self-start md:self-auto p-1 rounded-xl rc-surface-high gap-1"
          role="group"
          aria-label="Analytics time range"
        >
          {(['7d', '30d', '90d'] as AnalyticsRange[]).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => onRangeChange(opt)}
              className={`px-4 py-1.5 rounded-lg font-mono text-xs font-bold transition cursor-pointer ${
                range === opt
                  ? 'rc-btn-gold'
                  : 'text-[var(--rc-text-muted)] hover:text-[var(--rc-text)]'
              }`}
            >
              {opt.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl p-4 border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-[#FFB4AB] flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-sm font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="rc-btn-ghost inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {loading && !data && <AnalyticsSkeleton />}

      {data && (
        <>
          {/* 4 Executive KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="rc-card p-5 flex flex-col justify-between gap-3 hover:border-[var(--rc-gold-border)] transition-colors">
              <div className="flex items-center justify-between gap-2">
                <span className="rc-label-caps text-[var(--rc-text-muted)]">
                  Uploads &amp; Links ({range})
                </span>
                <div className="w-8 h-8 rounded-lg bg-[var(--rc-surface-high)] flex items-center justify-center text-[var(--rc-gold-bright)] shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
              </div>
              <div className="font-editorial text-4xl font-normal text-[var(--rc-text)] tracking-tight tabular-nums">
                {data.summary.uploadsCurrent.toLocaleString()}
              </div>
              <div>
                <DeltaPill
                  deltaPct={data.summary.uploadsDeltaPct}
                  previous={data.summary.uploadsPrevious}
                  current={data.summary.uploadsCurrent}
                />
              </div>
            </div>

            <div className="rc-card p-5 flex flex-col justify-between gap-3 hover:border-[var(--rc-gold-border)] transition-colors">
              <div className="flex items-center justify-between gap-2">
                <span className="rc-label-caps text-[var(--rc-text-muted)]">
                  QR Scans &amp; Opens ({range})
                </span>
                <div className="w-8 h-8 rounded-lg bg-[var(--rc-surface-high)] flex items-center justify-center text-[var(--rc-tertiary)] shrink-0">
                  <MousePointerClick className="w-4 h-4" />
                </div>
              </div>
              <div className="font-editorial text-4xl font-normal text-[var(--rc-text)] tracking-tight tabular-nums">
                {data.summary.scansCurrent.toLocaleString()}
              </div>
              <div>
                <DeltaPill
                  deltaPct={data.summary.scansDeltaPct}
                  previous={data.summary.scansPrevious}
                  current={data.summary.scansCurrent}
                />
              </div>
            </div>

            <div className="rc-card p-5 flex flex-col justify-between gap-3 hover:border-[var(--rc-gold-border)] transition-colors">
              <div className="flex items-center justify-between gap-2">
                <span className="rc-label-caps text-[var(--rc-text-muted)]">
                  Storage Added ({range})
                </span>
                <div className="w-8 h-8 rounded-lg bg-[var(--rc-surface-high)] flex items-center justify-center text-[var(--rc-gold-bright)] shrink-0">
                  <HardDrive className="w-4 h-4" />
                </div>
              </div>
              <div className="font-editorial text-4xl font-normal text-[var(--rc-text)] tracking-tight tabular-nums">
                {formatBytes(data.summary.storageAddedCurrent)}
              </div>
              <div>
                <DeltaPill
                  deltaPct={data.summary.storageDeltaPct}
                  previous={data.summary.storageAddedPrevious}
                  current={data.summary.storageAddedCurrent}
                />
              </div>
            </div>

            <div className="rc-card p-5 flex flex-col justify-between gap-3 hover:border-[var(--rc-gold-border)] transition-colors">
              <div className="flex items-center justify-between gap-2">
                <span className="rc-label-caps text-[var(--rc-text-muted)]">
                  Abuse Reports ({range})
                </span>
                <div className="w-8 h-8 rounded-lg bg-[var(--rc-surface-high)] flex items-center justify-center text-[var(--rc-text-variant)] shrink-0">
                  <Flag className="w-4 h-4" />
                </div>
              </div>
              <div className="font-editorial text-4xl font-normal text-[var(--rc-text)] tracking-tight tabular-nums">
                {data.summary.reportsCurrent.toLocaleString()}
              </div>
              <div>
                <DeltaPill
                  deltaPct={data.summary.reportsDeltaPct}
                  previous={data.summary.reportsPrevious}
                  current={data.summary.reportsCurrent}
                />
              </div>
            </div>
          </div>

          {/* Row 1: 8-Col Uploads Over Time + 4-Col Storage Breakdown Donut */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8 rc-card p-5 space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)]">
                    Uploads Over Time by Type
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    {rangeLabel} ingestion volume
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[var(--rc-text-muted)]">
                  {(['document', 'image', 'video', 'link'] as const).map((t) => (
                    <span key={t} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: chartColors[t] }}
                      />
                      {TYPE_LABELS[t]}
                    </span>
                  ))}
                </div>
              </div>

              {data.uploadsSeries.every((d) => d.total === 0) ? (
                <EmptyChartNotice message="No uploads or short links recorded in this period." />
              ) : (
                <div className="h-[240px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={240}
                    minWidth={0}
                    initialDimension={{ width: 620, height: 240 }}
                  >
                    <AreaChart
                      data={data.uploadsSeries}
                      margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="rcDocGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={chartColors.document} stopOpacity={0.45} />
                          <stop offset="100%" stopColor={chartColors.document} stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="rcImgGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={chartColors.image} stopOpacity={0.35} />
                          <stop offset="100%" stopColor={chartColors.image} stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="rcVidGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={chartColors.video} stopOpacity={0.35} />
                          <stop offset="100%" stopColor={chartColors.video} stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="rcLnkGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={chartColors.link} stopOpacity={0.35} />
                          <stop offset="100%" stopColor={chartColors.link} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatShortDate}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Area
                        type="monotone"
                        dataKey="image"
                        name="Images"
                        stackId="1"
                        stroke={chartColors.image}
                        strokeWidth={2}
                        fill="url(#rcImgGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="document"
                        name="Documents"
                        stackId="1"
                        stroke={chartColors.document}
                        strokeWidth={2.5}
                        fill="url(#rcDocGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="video"
                        name="Videos"
                        stackId="1"
                        stroke={chartColors.video}
                        strokeWidth={2}
                        fill="url(#rcVidGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="link"
                        name="Links"
                        stackId="1"
                        stroke={chartColors.link}
                        strokeWidth={2}
                        fill="url(#rcLnkGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-4 rc-card p-5 flex flex-col justify-between gap-4 min-w-0">
              <div>
                <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)]">
                  Storage &amp; Active Items
                </h3>
                <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                  Breakdown by asset category
                </span>
              </div>

              {data.storageByType.every((s) => s.bytes === 0) ? (
                <EmptyChartNotice message="No active file bytes stored in R2 yet." />
              ) : (
                <>
                  <div className="relative h-[180px] w-full min-w-0 flex items-center justify-center">
                    <ResponsiveContainer
                      width="100%"
                      height={180}
                      minWidth={0}
                      initialDimension={{ width: 220, height: 180 }}
                    >
                      <PieChart>
                        <Pie
                          data={data.storageByType.filter((s) => s.bytes > 0)}
                          dataKey="bytes"
                          nameKey="type"
                          innerRadius={54}
                          outerRadius={78}
                          paddingAngle={3}
                          stroke="none"
                        >
                          {data.storageByType
                            .filter((s) => s.bytes > 0)
                            .map((entry) => (
                              <Cell
                                key={entry.type}
                                fill={chartColors[entry.type] ?? '#64748B'}
                              />
                            ))}
                        </Pie>
                        <Tooltip
                          contentStyle={tooltipStyle}
                          formatter={(val) => formatBytes(Number(val ?? 0))}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="font-editorial text-lg font-semibold text-[var(--rc-text)]">
                        {formatBytes(data.summary.storageUsedBytes)}
                      </span>
                      <span className="rc-label-caps text-[10px] text-[var(--rc-gold)]">
                        Total
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2 pt-3 border-t border-[var(--rc-border)] text-xs">
                    {data.storageByType.map((entry) => (
                      <div key={entry.type} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: chartColors[entry.type] ?? '#64748B' }}
                          />
                          <span className="font-medium text-[var(--rc-text)]">
                            {TYPE_LABELS[entry.type] ?? entry.type}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--rc-text-muted)] tabular-nums">
                          <strong className="text-[var(--rc-text)]">{formatBytes(entry.bytes)}</strong>{' '}
                          ({entry.count} {entry.count === 1 ? 'item' : 'items'})
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Row 2: 6-Col Scans Over Time + 6-Col R2 Storage Over Time */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 rc-card p-5 space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)]">
                    QR Scans &amp; Link Opens Over Time
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    Anonymous counts &bull; Zero IP logging
                  </span>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-[var(--rc-tertiary-soft)] text-[var(--rc-tertiary)] font-mono text-[11px] font-semibold">
                  Peak: {peakScansPerDay.toLocaleString()} scans/day
                </span>
              </div>

              {data.scansSeries.every((d) => d.total === 0) ? (
                <EmptyChartNotice message="No QR scans or short-link visits logged in this period yet." />
              ) : (
                <div className="h-[220px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={220}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 220 }}
                  >
                    <AreaChart
                      data={data.scansSeries}
                      margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatShortDate}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area
                        type="monotone"
                        dataKey="image"
                        name="Images"
                        stroke={chartColors.image}
                        fill={chartColors.image}
                        fillOpacity={0.2}
                      />
                      <Area
                        type="monotone"
                        dataKey="document"
                        name="Documents"
                        stroke={chartColors.document}
                        fill={chartColors.document}
                        fillOpacity={0.22}
                      />
                      <Area
                        type="monotone"
                        dataKey="video"
                        name="Videos"
                        stroke={chartColors.video}
                        fill={chartColors.video}
                        fillOpacity={0.2}
                      />
                      <Area
                        type="monotone"
                        dataKey="link"
                        name="Links"
                        stroke={chartColors.link}
                        fill={chartColors.link}
                        fillOpacity={0.2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 rc-card p-5 space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)]">
                    R2 Storage Usage Over Time (MB)
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    Current:{' '}
                    <strong className="text-[var(--rc-gold)]">
                      {formatBytes(data.summary.storageUsedBytes)}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-rose-600 dark:text-[#FFB4AB]">
                  <span className="w-3 border-t border-dashed border-current" />
                  <span>
                    {triggerPct}% Ceiling ({formatBytes(ceilingBytes)})
                  </span>
                </div>
              </div>

              {data.storageSeries.every((d) => d.totalBytes === 0) ? (
                <EmptyChartNotice message="Storage usage is currently 0 B." />
              ) : (
                <>
                  <div className="h-[195px] w-full min-w-0">
                    <ResponsiveContainer
                      width="100%"
                      height={195}
                      minWidth={0}
                      initialDimension={{ width: 520, height: 195 }}
                    >
                      <AreaChart
                        data={data.storageSeries}
                        margin={{ top: 8, right: 8, left: -10, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="rcStorageGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop
                              offset="0%"
                              stopColor={isDark ? '#FFD682' : '#D9A441'}
                              stopOpacity={0.35}
                            />
                            <stop
                              offset="100%"
                              stopColor={isDark ? '#FFD682' : '#D9A441'}
                              stopOpacity={0.02}
                            />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                        <XAxis
                          dataKey="date"
                          tickFormatter={formatShortDate}
                          tick={{ fontSize: 11, fill: tickFill }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: tickFill }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={tooltipStyle}
                          formatter={(value) => [`${Number(value ?? 0).toFixed(2)} MB`, 'Stored']}
                        />
                        {showCeilingLine && (
                          <ReferenceLine
                            y={ceilingMb}
                            stroke={isDark ? '#FFB4AB' : '#DC2626'}
                            strokeDasharray="6 4"
                          />
                        )}
                        <Area
                          type="monotone"
                          dataKey="totalMb"
                          name="Storage (MB)"
                          stroke={isDark ? '#FFD682' : '#0A1832'}
                          strokeWidth={2.5}
                          fill="url(#rcStorageGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--rc-border)] font-mono text-[11px] text-[var(--rc-text-muted)]">
                    <span>
                      Period start: {formatBytes(data.storageSeries[0]?.totalBytes ?? 0)}
                    </span>
                    <span className="text-emerald-600 dark:text-[#34D399] font-semibold">
                      Safe Margin: {formatBytes(safeMarginBytes)} Available
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Row 3: 6-Col Abuse Reports Status + 6-Col Admin Login Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 rc-card p-5 space-y-4 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)]">
                    Abuse Reports Over Time &amp; Status
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    Queue distribution &amp; moderation throughput
                  </span>
                </div>
                <Flag className="w-4 h-4 text-[var(--rc-gold-bright)]" />
              </div>

              <div className="grid grid-cols-4 gap-2.5">
                {REPORT_STATUS_CARDS.map((st) => (
                  <div
                    key={st.key}
                    className="p-2.5 rounded-xl bg-[var(--rc-surface-high)] border border-[var(--rc-border)] text-center"
                  >
                    <span className="block rc-label-caps text-[10px] text-[var(--rc-text-muted)]">
                      {st.label}
                    </span>
                    <span className={`font-mono text-base font-bold mt-0.5 block ${st.accentClass}`}>
                      {data.reportsByStatus[st.key] ?? 0}
                    </span>
                  </div>
                ))}
              </div>

              {data.reportsSeries.every((d) => d.total === 0) ? (
                <EmptyChartNotice
                  positive
                  message="No abuse reports submitted in this period."
                />
              ) : (
                <div className="h-[190px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={190}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 190 }}
                  >
                    <BarChart
                      data={data.reportsSeries}
                      margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatShortDate}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="open" name="Open" stackId="r" fill="#D9A441" />
                      <Bar dataKey="reviewing" name="Reviewing" stackId="r" fill="#0284C7" />
                      <Bar dataKey="resolved" name="Resolved" stackId="r" fill="#10B981" />
                      <Bar dataKey="dismissed" name="Dismissed" stackId="r" fill="#94A3B8" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 rc-card p-5 space-y-4 min-w-0 flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)] flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[var(--rc-gold-bright)]" />
                    Admin Login Activity
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    Success vs Failed authentication
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-[#34D399]">
                    <span className="w-2 h-2 rounded-full bg-current" />
                    Success
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-[#FFB4AB]">
                    <span className="w-2 h-2 rounded-full bg-current" />
                    Failed
                  </span>
                </div>
              </div>

              {data.loginsSeries.every((d) => d.success === 0 && d.failed === 0) ? (
                <EmptyChartNotice message="No admin login attempts recorded in this period." />
              ) : (
                <div className="h-[210px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={210}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 210 }}
                  >
                    <BarChart
                      data={data.loginsSeries}
                      margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatShortDate}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: tickFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Bar
                        dataKey="success"
                        name="Successful"
                        fill={isDark ? '#34D399' : '#10B981'}
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="failed"
                        name="Failed"
                        fill={isDark ? '#F87171' : '#E11D48'}
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--rc-border)] font-mono text-[11px] text-[var(--rc-text-muted)]">
                <span>
                  Authorized Logins:{' '}
                  <strong className="text-[var(--rc-text)]">{totalLoginsSuccess}</strong>
                </span>
                <span
                  className={
                    totalLoginsFailed === 0
                      ? 'text-emerald-600 dark:text-[#34D399] font-semibold'
                      : 'text-rose-600 dark:text-[#FFB4AB] font-semibold'
                  }
                >
                  {totalLoginsFailed} Failed Attempt{totalLoginsFailed === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          </div>

          {/* Row 4: Top 10 Largest Active Files & Top 10 Most Accessed Items */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 rc-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)]">
                    Top 10 Largest Active Files
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    Prioritized by R2 footprint
                  </span>
                </div>
                {onNavigateFiles && (
                  <button
                    type="button"
                    onClick={onNavigateFiles}
                    title="Open Files & Links"
                    aria-label="Open Files & Links"
                    className="p-1.5 rounded-lg text-[var(--rc-gold)] hover:bg-[var(--rc-surface-high)] transition cursor-pointer"
                  >
                    <ArrowUpRightSquare className="w-4 h-4" />
                  </button>
                )}
              </div>

              {data.topLargest.length === 0 ? (
                <p className="text-xs text-[var(--rc-text-muted)] py-8 text-center">
                  No active uploaded files yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] border-b border-[var(--rc-border)]">
                        <th className="py-2 pr-2">Rank</th>
                        <th className="py-2 px-2">ID</th>
                        <th className="py-2 px-2">Filename</th>
                        <th className="py-2 px-2">Size</th>
                        <th className="py-2 pl-2 text-right">Type</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--rc-border)]">
                      {data.topLargest.map((item, idx) => (
                        <tr
                          key={item.id}
                          className="hover:bg-[var(--rc-surface-high)]/50 transition-colors"
                        >
                          <td className="py-2.5 pr-2 font-mono font-bold text-[var(--rc-gold)]">
                            #{idx + 1}
                          </td>
                          <td className="py-2.5 px-2 font-mono">
                            <a
                              href={`${API_BASE_URL}/f/${encodeURIComponent(item.id)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[var(--rc-text-muted)] hover:text-[var(--rc-gold)] hover:underline inline-flex items-center gap-1"
                            >
                              {item.id}
                              <ExternalLink className="w-3 h-3 opacity-60" />
                            </a>
                          </td>
                          <td
                            className="py-2.5 px-2 text-[var(--rc-text)] truncate max-w-[175px]"
                            title={item.original_name || item.type}
                          >
                            {item.original_name || item.type}
                          </td>
                          <td className="py-2.5 px-2 font-mono font-semibold text-[var(--rc-text)] whitespace-nowrap">
                            {formatBytes(item.size_bytes)}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <span className="px-2 py-0.5 rounded-full bg-[var(--rc-gold-soft)] text-[var(--rc-gold)] font-mono text-[10px] font-semibold capitalize">
                              {item.type}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 rc-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--rc-text)]">
                    Top 10 Most Accessed Items
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                    High-frequency scan destinations
                  </span>
                </div>
                {onNavigateFiles ? (
                  <button
                    type="button"
                    onClick={onNavigateFiles}
                    title="Inspect QR Assets"
                    aria-label="Inspect QR Assets"
                    className="p-1.5 rounded-lg text-[var(--rc-text-variant)] hover:text-[var(--rc-gold)] hover:bg-[var(--rc-surface-high)] transition cursor-pointer"
                  >
                    <QrCode className="w-4 h-4" />
                  </button>
                ) : (
                  <QrCode className="w-4 h-4 text-[var(--rc-text-variant)]" />
                )}
              </div>

              {data.topAccessed.length === 0 ? (
                <p className="text-xs text-[var(--rc-text-muted)] py-8 text-center">
                  No recorded QR scans or link opens yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] border-b border-[var(--rc-border)]">
                        <th className="py-2 pr-2">Rank</th>
                        <th className="py-2 px-2">ID</th>
                        <th className="py-2 px-2">Target Asset</th>
                        <th className="py-2 pl-2 text-right">Scan Velocity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--rc-border)]">
                      {data.topAccessed.map((item, idx) => {
                        const pctBar = Math.max(
                          6,
                          Math.round((item.access_count / maxAccessedCount) * 100)
                        );
                        return (
                          <tr
                            key={item.id}
                            className="hover:bg-[var(--rc-surface-high)]/50 transition-colors"
                          >
                            <td className="py-2.5 pr-2 font-mono font-bold text-[var(--rc-tertiary)]">
                              #{idx + 1}
                            </td>
                            <td className="py-2.5 px-2 font-mono">
                              <a
                                href={`${API_BASE_URL}/f/${encodeURIComponent(item.id)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[var(--rc-text-muted)] hover:text-[var(--rc-gold)] hover:underline inline-flex items-center gap-1"
                              >
                                {item.id}
                                <ExternalLink className="w-3 h-3 opacity-60" />
                              </a>
                            </td>
                            <td
                              className="py-2.5 px-2 text-[var(--rc-text)] truncate max-w-[190px]"
                              title={item.original_name || item.target_url || item.type}
                            >
                              {item.original_name || item.target_url || item.type}
                            </td>
                            <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2">
                                <span className="font-mono font-semibold text-[var(--rc-gold)]">
                                  {item.access_count.toLocaleString()} scans
                                </span>
                                <div className="w-12 h-1.5 rounded-full bg-[var(--rc-surface-highest)] overflow-hidden hidden sm:block">
                                  <div
                                    className="h-full rounded-full bg-[var(--rc-gold-bright)]"
                                    style={{ width: `${pctBar}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
