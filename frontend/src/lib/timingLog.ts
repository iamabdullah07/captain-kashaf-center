/**
 * Lightweight timing-log helper used by the fast-PDF-open flow.
 * Write to console.table so the numbers are easy to scan in DevTools.
 *
 * Usage:
 *   const t = createTimingLog();
 *   t.mark('reading file');
 *   // …work…
 *   t.mark('inspecting PDF');
 *   // …work…
 *   t.report();
 */
export interface TimingEntry {
  step: string;
  /** Wall-clock time this step started (ms since page load) */
  startMs: number;
  /** Duration of this step in ms (undefined while it is still running) */
  durationMs?: number;
}

export interface TimingLog {
  mark(step: string): void;
  report(): TimingEntry[];
}

export function createTimingLog(label = 'PDF open timing'): TimingLog {
  const entries: TimingEntry[] = [];

  return {
    mark(step: string) {
      const now = performance.now();
      if (entries.length > 0) {
        const prev = entries[entries.length - 1];
        if (prev.durationMs === undefined) {
          prev.durationMs = now - prev.startMs;
        }
      }
      entries.push({ step, startMs: now });
    },
    report() {
      const now = performance.now();
      if (entries.length > 0) {
        const last = entries[entries.length - 1];
        if (last.durationMs === undefined) last.durationMs = now - last.startMs;
      }
      const totalMs = entries.length > 0 ? now - entries[0].startMs : 0;
      // Print a human-readable table
      const rows = entries.map((e) => ({
        step: e.step,
        'start (ms)': Math.round(e.startMs),
        'duration (ms)': e.durationMs !== undefined ? Math.round(e.durationMs) : '…',
      }));
      console.groupCollapsed(`[CK] ${label} — total ${Math.round(totalMs)} ms`);
      console.table(rows);
      console.groupEnd();
      return entries;
    },
  };
}
