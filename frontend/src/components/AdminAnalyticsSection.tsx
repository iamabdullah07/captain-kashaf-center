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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ExternalLink,
  Flag,
  HardDrive,
  MousePointerClick,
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

interface AdminAnalyticsSectionProps {
  range: AnalyticsRange;
  onRangeChange: (range: AnalyticsRange) => void;
  data: AdminAnalyticsResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

const TYPE_COLORS: Record<string, string> = {
  image: '#0A1832',
  document: '#D9A441',
  video: '#0284C7',
  link: '#10B981',
};

const TYPE_LABELS: Record<string, string> = {
  image: 'Images',
  document: 'Documents',
  video: 'Videos',
  link: 'Links',
};

const REPORT_STATUS_STYLES: Array<{ key: 'open' | 'reviewing' | 'resolved' | 'dismissed'; label: string; badge: string }> = [
  { key: 'open', label: 'Open', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  { key: 'reviewing', label: 'Reviewing', badge: 'bg-sky-50 text-sky-800 border-sky-200' },
  { key: 'resolved', label: 'Resolved', badge: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  { key: 'dismissed', label: 'Dismissed', badge: 'bg-slate-100 text-slate-600 border-slate-200' },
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

function DeltaPill({ deltaPct, previous, current }: { deltaPct: number | null; previous: number; current: number }) {
  const isUp = (deltaPct ?? (current > previous ? 1 : 0)) > 0;
  const isDown = (deltaPct ?? 0) < 0;
  const cls = isUp
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : isDown
    ? 'bg-rose-50 text-rose-700 border-rose-200'
    : 'bg-slate-50 text-slate-600 border-slate-200';

  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${cls}`}>
      {isUp && <ArrowUpRight className="w-3 h-3" />}
      {isDown && <ArrowDownRight className="w-3 h-3" />}
      <span>{formatDeltaText(deltaPct, previous, current)}</span>
    </span>
  );
}

function EmptyChartNotice({ message }: { message: string }) {
  return (
    <div className="h-[230px] flex flex-col items-center justify-center text-center px-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60">
      <BarChart3 className="w-7 h-7 text-slate-300 mb-2" />
      <p className="text-xs font-medium text-slate-500">{message}</p>
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Loading analytics">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="bg-white rounded-2xl border border-slate-200 p-5 h-32 space-y-3">
            <div className="h-3 w-24 bg-slate-200 rounded" />
            <div className="h-7 w-16 bg-slate-200 rounded" />
            <div className="h-4 w-32 bg-slate-100 rounded-full" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="bg-white rounded-2xl border border-slate-200 p-5 h-80 space-y-3">
            <div className="h-4 w-44 bg-slate-200 rounded" />
            <div className="h-56 w-full bg-slate-100 rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Overview & Analytics dashboard tab with Recharts visualizations, KPIs, and top-10 lists. */
export function AdminAnalyticsSection({
  range,
  onRangeChange,
  data,
  loading,
  error,
  onRetry,
}: AdminAnalyticsSectionProps) {
  const rangeLabel = range === '7d' ? 'Last 7 days' : range === '90d' ? 'Last 90 days' : 'Last 30 days';

  return (
    <div className="space-y-5">
      {/* Range Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[#D9A441]" />
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#0A1832]">
              Platform Analytics &amp; Trends
            </h2>
            <p className="text-[11px] text-slate-500">
              Aggregated daily metrics ({rangeLabel}). Scan counters store totals only without IPs or personal data.
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl" role="group" aria-label="Analytics time range">
          {(['7d', '30d', '90d'] as AnalyticsRange[]).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => onRangeChange(opt)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                range === opt
                  ? 'bg-[#0A1832] text-[#D9A441] shadow-xs'
                  : 'text-slate-600 hover:text-[#0A1832]'
              }`}
            >
              {opt.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-rose-200 text-xs font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {loading && !data && <AnalyticsSkeleton />}

      {data && (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Uploads &amp; Links ({range})</span>
                <Upload className="w-4 h-4 text-[#D9A441]" />
              </div>
              <div className="text-2xl font-extrabold text-[#0A1832]">
                {data.summary.uploadsCurrent.toLocaleString()}
              </div>
              <DeltaPill
                deltaPct={data.summary.uploadsDeltaPct}
                previous={data.summary.uploadsPrevious}
                current={data.summary.uploadsCurrent}
              />
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>QR Scans &amp; Opens ({range})</span>
                <MousePointerClick className="w-4 h-4 text-[#D9A441]" />
              </div>
              <div className="text-2xl font-extrabold text-[#0A1832]">
                {data.summary.scansCurrent.toLocaleString()}
              </div>
              <DeltaPill
                deltaPct={data.summary.scansDeltaPct}
                previous={data.summary.scansPrevious}
                current={data.summary.scansCurrent}
              />
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Storage Added ({range})</span>
                <HardDrive className="w-4 h-4 text-[#D9A441]" />
              </div>
              <div className="text-2xl font-extrabold text-[#0A1832]">
                {formatBytes(data.summary.storageAddedCurrent)}
              </div>
              <DeltaPill
                deltaPct={data.summary.storageDeltaPct}
                previous={data.summary.storageAddedPrevious}
                current={data.summary.storageAddedCurrent}
              />
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Abuse Reports ({range})</span>
                <Flag className="w-4 h-4 text-[#D9A441]" />
              </div>
              <div className="text-2xl font-extrabold text-[#0A1832]">
                {data.summary.reportsCurrent.toLocaleString()}
              </div>
              <DeltaPill
                deltaPct={data.summary.reportsDeltaPct}
                previous={data.summary.reportsPrevious}
                current={data.summary.reportsCurrent}
              />
            </div>
          </div>

          {/* Row 1: Uploads Over Time + Scans Over Time */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs min-w-0">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#0A1832]">Uploads Over Time by Type</h3>
                <span className="text-[11px] text-slate-400">{rangeLabel}</span>
              </div>
              {data.uploadsSeries.every((d) => d.total === 0) ? (
                <EmptyChartNotice message="No uploads or short links recorded in this period." />
              ) : (
                <div className="h-[230px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={230}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 230 }}
                  >
                    <AreaChart data={data.uploadsSeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area type="monotone" dataKey="image" name="Images" stackId="1" stroke={TYPE_COLORS.image} fill={TYPE_COLORS.image} fillOpacity={0.65} />
                      <Area type="monotone" dataKey="document" name="Documents" stackId="1" stroke={TYPE_COLORS.document} fill={TYPE_COLORS.document} fillOpacity={0.65} />
                      <Area type="monotone" dataKey="video" name="Videos" stackId="1" stroke={TYPE_COLORS.video} fill={TYPE_COLORS.video} fillOpacity={0.65} />
                      <Area type="monotone" dataKey="link" name="Links" stackId="1" stroke={TYPE_COLORS.link} fill={TYPE_COLORS.link} fillOpacity={0.65} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs min-w-0">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#0A1832]">QR Scans &amp; Link Opens Over Time</h3>
                <span className="text-[11px] text-slate-400">Anonymous counts</span>
              </div>
              {data.scansSeries.every((d) => d.total === 0) ? (
                <EmptyChartNotice message="No QR scans or short-link visits logged in this period yet." />
              ) : (
                <div className="h-[230px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={230}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 230 }}
                  >
                    <AreaChart data={data.scansSeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area type="monotone" dataKey="image" name="Images" stroke={TYPE_COLORS.image} fill={TYPE_COLORS.image} fillOpacity={0.25} />
                      <Area type="monotone" dataKey="document" name="Documents" stroke={TYPE_COLORS.document} fill={TYPE_COLORS.document} fillOpacity={0.25} />
                      <Area type="monotone" dataKey="video" name="Videos" stroke={TYPE_COLORS.video} fill={TYPE_COLORS.video} fillOpacity={0.25} />
                      <Area type="monotone" dataKey="link" name="Links" stroke={TYPE_COLORS.link} fill={TYPE_COLORS.link} fillOpacity={0.25} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Row 2: Storage Over Time + Storage Donut by Type */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs min-w-0">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#0A1832]">R2 Storage Usage Over Time (MB)</h3>
                <span className="text-[11px] text-slate-400">
                  Current: {formatBytes(data.summary.storageUsedBytes)}
                </span>
              </div>
              {data.storageSeries.every((d) => d.totalBytes === 0) ? (
                <EmptyChartNotice message="Storage usage is currently 0 B." />
              ) : (
                <div className="h-[230px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={230}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 230 }}
                  >
                    <AreaChart data={data.storageSeries} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip
                        formatter={(value) => [`${Number(value ?? 0).toFixed(2)} MB`, 'Stored']}
                      />
                      <Area
                        type="monotone"
                        dataKey="totalMb"
                        name="Storage (MB)"
                        stroke="#0A1832"
                        fill="#D9A441"
                        fillOpacity={0.35}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs min-w-0">
              <h3 className="text-sm font-bold text-[#0A1832]">Storage &amp; Active Items by Type</h3>
              {data.storageByType.every((s) => s.bytes === 0) ? (
                <EmptyChartNotice message="No active file bytes stored in R2 yet." />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-3">
                  <div className="h-[200px] w-full min-w-0">
                    <ResponsiveContainer
                      width="100%"
                      height={200}
                      minWidth={0}
                      initialDimension={{ width: 220, height: 200 }}
                    >
                      <PieChart>
                        <Pie
                          data={data.storageByType.filter((s) => s.bytes > 0)}
                          dataKey="bytes"
                          nameKey="type"
                          innerRadius={48}
                          outerRadius={76}
                          paddingAngle={3}
                        >
                          {data.storageByType
                            .filter((s) => s.bytes > 0)
                            .map((entry) => (
                              <Cell key={entry.type} fill={TYPE_COLORS[entry.type] ?? '#64748B'} />
                            ))}
                        </Pie>
                        <Tooltip formatter={(val) => formatBytes(Number(val ?? 0))} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-2 text-xs">
                    {data.storageByType.map((entry) => (
                      <div key={entry.type} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: TYPE_COLORS[entry.type] ?? '#64748B' }}
                          />
                          <span className="font-semibold text-[#0A1832]">
                            {TYPE_LABELS[entry.type] ?? entry.type}
                          </span>
                        </div>
                        <span className="text-slate-600 tabular-nums">
                          {formatBytes(entry.bytes)} ({entry.count})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Row 3: Abuse Reports + Login Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0A1832]">Abuse Reports Over Time &amp; Status</h3>
                <div className="flex flex-wrap gap-1.5">
                  {REPORT_STATUS_STYLES.map((st) => (
                    <span
                      key={st.key}
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${st.badge}`}
                    >
                      {st.label}: {data.reportsByStatus[st.key] ?? 0}
                    </span>
                  ))}
                </div>
              </div>
              {data.reportsSeries.every((d) => d.total === 0) ? (
                <EmptyChartNotice message="No abuse reports submitted in this period." />
              ) : (
                <div className="h-[220px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={220}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 220 }}
                  >
                    <BarChart data={data.reportsSeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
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

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs min-w-0">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#0A1832] flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-[#D9A441]" />
                  Admin Login Activity
                </h3>
                <span className="text-[11px] text-slate-400">Success vs Failed</span>
              </div>
              {data.loginsSeries.every((d) => d.success === 0 && d.failed === 0) ? (
                <EmptyChartNotice message="No admin login attempts recorded in this period." />
              ) : (
                <div className="h-[220px] w-full min-w-0">
                  <ResponsiveContainer
                    width="100%"
                    height={220}
                    minWidth={0}
                    initialDimension={{ width: 520, height: 220 }}
                  >
                    <BarChart data={data.loginsSeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="success" name="Successful" fill="#10B981" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="failed" name="Failed" fill="#E11D48" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Row 4: Top 10 Largest & Top 10 Most Accessed */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
              <h3 className="text-sm font-bold text-[#0A1832]">Top 10 Largest Active Files</h3>
              {data.topLargest.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">No active uploaded files yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {data.topLargest.map((item, idx) => (
                    <div key={item.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="w-5 text-slate-400 font-semibold">#{idx + 1}</span>
                        <a
                          href={`${API_BASE_URL}/f/${encodeURIComponent(item.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-[#0A1832] hover:underline inline-flex items-center gap-1 shrink-0"
                        >
                          {item.id}
                          <ExternalLink className="w-3 h-3 text-slate-400" />
                        </a>
                        <span className="truncate text-slate-600">
                          {item.original_name || item.type}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-bold text-[#0A1832]">{formatBytes(item.size_bytes)}</span>
                        <span className="ml-2 text-slate-400 capitalize">({item.type})</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
              <h3 className="text-sm font-bold text-[#0A1832]">Top 10 Most Accessed Items</h3>
              {data.topAccessed.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">No recorded QR scans or link opens yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {data.topAccessed.map((item, idx) => (
                    <div key={item.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="w-5 text-slate-400 font-semibold">#{idx + 1}</span>
                        <a
                          href={`${API_BASE_URL}/f/${encodeURIComponent(item.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-[#0A1832] hover:underline inline-flex items-center gap-1 shrink-0"
                        >
                          {item.id}
                          <ExternalLink className="w-3 h-3 text-slate-400" />
                        </a>
                        <span className="truncate text-slate-600">
                          {item.original_name || item.target_url || item.type}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-bold text-[#0A1832]">
                          {item.access_count.toLocaleString()} scans
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
