import type { ItemType, ReportStatus } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

export type AnalyticsRange = '7d' | '30d' | '90d';

export function parseAnalyticsRange(raw: string | undefined): { range: AnalyticsRange; days: number } {
  if (raw === '7d') return { range: '7d', days: 7 };
  if (raw === '90d') return { range: '90d', days: 90 };
  return { range: '30d', days: 30 };
}

function toUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function utcDayStartMs(dateKey: string): number {
  return Date.parse(`${dateKey}T00:00:00.000Z`);
}

function computeDeltaPct(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

/**
 * Increments privacy-friendly item access counters and daily aggregates (no IP or PII stored).
 */
export async function recordItemAccess(
  db: D1Database,
  id: string,
  knownType?: ItemType,
  now = Date.now()
): Promise<void> {
  const row = await db
    .prepare(
      `UPDATE links_files
       SET access_count = access_count + 1, last_accessed_at = ?
       WHERE id = ? COLLATE NOCASE AND status = 'active'
       RETURNING type`
    )
    .bind(now, id)
    .first<{ type: ItemType }>();

  const itemType = row?.type ?? knownType;
  if (!row || !itemType) return;

  const usageDate = toUtcDateKey(now);
  await db
    .prepare(
      `INSERT INTO daily_access_stats (usage_date, item_type, hits)
       VALUES (?, ?, 1)
       ON CONFLICT(usage_date, item_type) DO UPDATE SET hits = hits + 1`
    )
    .bind(usageDate, itemType)
    .run();
}

/**
 * Records today's R2 storage snapshot for historical storage-over-time charting.
 */
export async function recordDailyStorageSnapshot(
  db: D1Database,
  totalBytes: number,
  now = Date.now()
): Promise<void> {
  const usageDate = toUtcDateKey(now);
  await db
    .prepare(
      `INSERT INTO daily_storage_snapshots (usage_date, total_bytes, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(usage_date) DO UPDATE SET
         total_bytes = excluded.total_bytes,
         updated_at = excluded.updated_at`
    )
    .bind(usageDate, Math.max(0, totalBytes), now)
    .run();
}

export async function buildAdminAnalytics(
  db: D1Database,
  rawRange: string | undefined,
  now = Date.now()
) {
  const { range, days } = parseAnalyticsRange(rawRange);
  const todayKey = toUtcDateKey(now);
  const todayStart = utcDayStartMs(todayKey);

  const dateKeys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    dateKeys.push(toUtcDateKey(todayStart - i * DAY_MS));
  }

  const startDateKey = dateKeys[0];
  const startMs = utcDayStartMs(startDateKey);
  const prevStartDateKey = toUtcDateKey(startMs - days * DAY_MS);
  const prevStartMs = utcDayStartMs(prevStartDateKey);

  const [
    uploadsRows,
    storageByTypeRows,
    storageStatsRow,
    baseStorageRow,
    addedStorageRows,
    snapshotRows,
    scansRows,
    reportsRows,
    reportsStatusRows,
    loginRows,
    topLargestRows,
    topAccessedRows,
    uploadPeriodRow,
    scanPeriodRow,
    reportPeriodRow,
    storagePeriodRow,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS usage_date,
                type,
                COUNT(*) AS cnt
         FROM links_files
         WHERE created_at >= ?
         GROUP BY usage_date, type`
      )
      .bind(startMs)
      .all<{ usage_date: string; type: ItemType; cnt: number }>(),

    db
      .prepare(
        `SELECT type,
                COALESCE(SUM(size_bytes), 0) AS bytes,
                COUNT(*) AS cnt
         FROM links_files
         WHERE status = 'active'
         GROUP BY type`
      )
      .all<{ type: ItemType; bytes: number; cnt: number }>(),

    db
      .prepare('SELECT total_bytes FROM storage_stats WHERE id = 1')
      .first<{ total_bytes: number }>(),

    db
      .prepare(
        `SELECT COALESCE(SUM(size_bytes), 0) AS base_bytes
         FROM links_files
         WHERE status = 'active' AND created_at < ?`
      )
      .bind(startMs)
      .first<{ base_bytes: number }>(),

    db
      .prepare(
        `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS usage_date,
                COALESCE(SUM(size_bytes), 0) AS added_bytes
         FROM links_files
         WHERE status = 'active' AND created_at >= ?
         GROUP BY usage_date`
      )
      .bind(startMs)
      .all<{ usage_date: string; added_bytes: number }>(),

    db
      .prepare(
        `SELECT usage_date, total_bytes
         FROM daily_storage_snapshots
         WHERE usage_date >= ?`
      )
      .bind(startDateKey)
      .all<{ usage_date: string; total_bytes: number }>(),

    db
      .prepare(
        `SELECT usage_date, item_type, hits
         FROM daily_access_stats
         WHERE usage_date >= ?`
      )
      .bind(startDateKey)
      .all<{ usage_date: string; item_type: ItemType; hits: number }>(),

    db
      .prepare(
        `SELECT strftime('%Y-%m-%d', time / 1000, 'unixepoch') AS usage_date,
                status,
                COUNT(*) AS cnt
         FROM reports
         WHERE time >= ?
         GROUP BY usage_date, status`
      )
      .bind(startMs)
      .all<{ usage_date: string; status: ReportStatus; cnt: number }>(),

    db
      .prepare('SELECT status, COUNT(*) AS cnt FROM reports GROUP BY status')
      .all<{ status: ReportStatus; cnt: number }>(),

    db
      .prepare(
        `SELECT strftime('%Y-%m-%d', time / 1000, 'unixepoch') AS usage_date,
                SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) AS ok_cnt,
                SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) AS fail_cnt
         FROM login_attempts
         WHERE time >= ?
         GROUP BY usage_date`
      )
      .bind(startMs)
      .all<{ usage_date: string; ok_cnt: number; fail_cnt: number }>(),

    db
      .prepare(
        `SELECT id, type, original_name, size_bytes, access_count, created_at
         FROM links_files
         WHERE status = 'active' AND size_bytes > 0
         ORDER BY size_bytes DESC, created_at DESC
         LIMIT 10`
      )
      .all<{
        id: string;
        type: ItemType;
        original_name: string | null;
        size_bytes: number;
        access_count: number;
        created_at: number;
      }>(),

    db
      .prepare(
        `SELECT id, type, original_name, target_url, size_bytes, access_count, last_accessed_at, created_at
         FROM links_files
         WHERE status = 'active' AND access_count > 0
         ORDER BY access_count DESC, created_at DESC
         LIMIT 10`
      )
      .all<{
        id: string;
        type: ItemType;
        original_name: string | null;
        target_url: string | null;
        size_bytes: number;
        access_count: number;
        last_accessed_at: number | null;
        created_at: number;
      }>(),

    db
      .prepare(
        `SELECT
           SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS curr,
           SUM(CASE WHEN created_at >= ? AND created_at < ? THEN 1 ELSE 0 END) AS prev
         FROM links_files
         WHERE created_at >= ?`
      )
      .bind(startMs, prevStartMs, startMs, prevStartMs)
      .first<{ curr: number | null; prev: number | null }>(),

    db
      .prepare(
        `SELECT
           SUM(CASE WHEN usage_date >= ? THEN hits ELSE 0 END) AS curr,
           SUM(CASE WHEN usage_date >= ? AND usage_date < ? THEN hits ELSE 0 END) AS prev
         FROM daily_access_stats
         WHERE usage_date >= ?`
      )
      .bind(startDateKey, prevStartDateKey, startDateKey, prevStartDateKey)
      .first<{ curr: number | null; prev: number | null }>(),

    db
      .prepare(
        `SELECT
           SUM(CASE WHEN time >= ? THEN 1 ELSE 0 END) AS curr,
           SUM(CASE WHEN time >= ? AND time < ? THEN 1 ELSE 0 END) AS prev
         FROM reports
         WHERE time >= ?`
      )
      .bind(startMs, prevStartMs, startMs, prevStartMs)
      .first<{ curr: number | null; prev: number | null }>(),

    db
      .prepare(
        `SELECT
           SUM(CASE WHEN created_at >= ? THEN size_bytes ELSE 0 END) AS curr,
           SUM(CASE WHEN created_at >= ? AND created_at < ? THEN size_bytes ELSE 0 END) AS prev
         FROM links_files
         WHERE status = 'active' AND created_at >= ?`
      )
      .bind(startMs, prevStartMs, startMs, prevStartMs)
      .first<{ curr: number | null; prev: number | null }>(),
  ]);

  // Bucket lookups
  const uploadMap = new Map<string, { image: number; document: number; video: number; link: number }>();
  for (const r of uploadsRows.results ?? []) {
    const entry = uploadMap.get(r.usage_date) ?? { image: 0, document: 0, video: 0, link: 0 };
    entry[r.type] = (entry[r.type] ?? 0) + r.cnt;
    uploadMap.set(r.usage_date, entry);
  }

  const addedBytesMap = new Map<string, number>();
  for (const r of addedStorageRows.results ?? []) {
    addedBytesMap.set(r.usage_date, r.added_bytes);
  }

  const snapshotMap = new Map<string, number>();
  for (const r of snapshotRows.results ?? []) {
    snapshotMap.set(r.usage_date, r.total_bytes);
  }

  const scansMap = new Map<string, { image: number; document: number; video: number; link: number }>();
  for (const r of scansRows.results ?? []) {
    const entry = scansMap.get(r.usage_date) ?? { image: 0, document: 0, video: 0, link: 0 };
    entry[r.item_type] = (entry[r.item_type] ?? 0) + r.hits;
    scansMap.set(r.usage_date, entry);
  }

  const reportsMap = new Map<string, { open: number; reviewing: number; resolved: number; dismissed: number }>();
  for (const r of reportsRows.results ?? []) {
    const entry = reportsMap.get(r.usage_date) ?? { open: 0, reviewing: 0, resolved: 0, dismissed: 0 };
    entry[r.status] = (entry[r.status] ?? 0) + r.cnt;
    reportsMap.set(r.usage_date, entry);
  }

  const loginMap = new Map<string, { success: number; failed: number }>();
  for (const r of loginRows.results ?? []) {
    loginMap.set(r.usage_date, { success: r.ok_cnt ?? 0, failed: r.fail_cnt ?? 0 });
  }

  let runningStorage = baseStorageRow?.base_bytes ?? 0;
  const currentTotalBytes = storageStatsRow?.total_bytes ?? 0;

  const uploadsSeries = [];
  const storageSeries = [];
  const scansSeries = [];
  const reportsSeries = [];
  const loginsSeries = [];

  for (let idx = 0; idx < dateKeys.length; idx++) {
    const date = dateKeys[idx];

    const u = uploadMap.get(date) ?? { image: 0, document: 0, video: 0, link: 0 };
    uploadsSeries.push({
      date,
      image: u.image,
      document: u.document,
      video: u.video,
      link: u.link,
      total: u.image + u.document + u.video + u.link,
    });

    runningStorage += addedBytesMap.get(date) ?? 0;
    const snap = snapshotMap.get(date);
    const isToday = idx === dateKeys.length - 1;
    const dayBytes = isToday ? currentTotalBytes : snap !== undefined ? snap : runningStorage;
    storageSeries.push({
      date,
      totalBytes: dayBytes,
      totalMb: Number((dayBytes / (1024 * 1024)).toFixed(2)),
    });

    const s = scansMap.get(date) ?? { image: 0, document: 0, video: 0, link: 0 };
    scansSeries.push({
      date,
      image: s.image,
      document: s.document,
      video: s.video,
      link: s.link,
      total: s.image + s.document + s.video + s.link,
    });

    const rep = reportsMap.get(date) ?? { open: 0, reviewing: 0, resolved: 0, dismissed: 0 };
    reportsSeries.push({
      date,
      open: rep.open,
      reviewing: rep.reviewing,
      resolved: rep.resolved,
      dismissed: rep.dismissed,
      total: rep.open + rep.reviewing + rep.resolved + rep.dismissed,
    });

    const lg = loginMap.get(date) ?? { success: 0, failed: 0 };
    loginsSeries.push({
      date,
      success: lg.success,
      failed: lg.failed,
    });
  }

  const storageByTypeMap = new Map<ItemType, { bytes: number; count: number }>([
    ['image', { bytes: 0, count: 0 }],
    ['document', { bytes: 0, count: 0 }],
    ['video', { bytes: 0, count: 0 }],
    ['link', { bytes: 0, count: 0 }],
  ]);
  for (const r of storageByTypeRows.results ?? []) {
    storageByTypeMap.set(r.type, { bytes: r.bytes ?? 0, count: r.cnt ?? 0 });
  }
  const storageByType = (['image', 'document', 'video', 'link'] as ItemType[]).map((type) => {
    const val = storageByTypeMap.get(type)!;
    return { type, bytes: val.bytes, count: val.count };
  });

  const reportsByStatus: Record<ReportStatus, number> = {
    open: 0,
    reviewing: 0,
    resolved: 0,
    dismissed: 0,
  };
  for (const r of reportsStatusRows.results ?? []) {
    reportsByStatus[r.status] = r.cnt ?? 0;
  }

  const uploadsCurrent = uploadPeriodRow?.curr ?? 0;
  const uploadsPrevious = uploadPeriodRow?.prev ?? 0;
  const scansCurrent = scanPeriodRow?.curr ?? 0;
  const scansPrevious = scanPeriodRow?.prev ?? 0;
  const reportsCurrent = reportPeriodRow?.curr ?? 0;
  const reportsPrevious = reportPeriodRow?.prev ?? 0;
  const storageAddedCurrent = storagePeriodRow?.curr ?? 0;
  const storageAddedPrevious = storagePeriodRow?.prev ?? 0;

  return {
    range,
    days,
    summary: {
      uploadsCurrent,
      uploadsPrevious,
      uploadsDeltaPct: computeDeltaPct(uploadsCurrent, uploadsPrevious),
      scansCurrent,
      scansPrevious,
      scansDeltaPct: computeDeltaPct(scansCurrent, scansPrevious),
      reportsCurrent,
      reportsPrevious,
      reportsDeltaPct: computeDeltaPct(reportsCurrent, reportsPrevious),
      storageUsedBytes: currentTotalBytes,
      storageAddedCurrent,
      storageAddedPrevious,
      storageDeltaPct: computeDeltaPct(storageAddedCurrent, storageAddedPrevious),
    },
    uploadsSeries,
    storageSeries,
    storageByType,
    scansSeries,
    reportsSeries,
    reportsByStatus,
    loginsSeries,
    topLargest: topLargestRows.results ?? [],
    topAccessed: topAccessedRows.results ?? [],
  };
}
