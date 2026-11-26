import { useEffect, useState } from 'react';
import { Eye, Play, Save, Settings } from 'lucide-react';
import {
  adminApi,
  isAdminUnauthorizedError,
  type AdminStatsResponse,
  type CleanupPreviewResponse,
} from '../lib/api';
import { formatBytes } from '../lib/fileCheck';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminCleanupSettingsSectionProps {
  stats: AdminStatsResponse | null;
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
  onChanged: () => void;
  onSessionExpired: () => void;
}

function parseDaysField(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Cleanup thresholds, per-file-type retention settings, and dry-run cleanup preview. */
export function AdminCleanupSettingsSection({
  stats,
  onNotice,
  onError,
  onChanged,
  onSessionExpired,
}: AdminCleanupSettingsSectionProps) {
  const [triggerPct, setTriggerPct] = useState(stats?.triggerPct ?? 80);
  const [targetPct, setTargetPct] = useState(stats?.targetPct ?? 70);
  const [retentionImageDays, setRetentionImageDays] = useState<string>(
    stats?.retentionImageDays ? String(stats.retentionImageDays) : ''
  );
  const [retentionDocumentDays, setRetentionDocumentDays] = useState<string>(
    stats?.retentionDocumentDays ? String(stats.retentionDocumentDays) : ''
  );
  const [retentionVideoDays, setRetentionVideoDays] = useState<string>(
    stats?.retentionVideoDays ? String(stats.retentionVideoDays) : ''
  );
  const [retentionLinkDays, setRetentionLinkDays] = useState<string>(
    stats?.retentionLinkDays
      ? String(stats.retentionLinkDays)
      : stats?.expireLinksMonths
      ? String(stats.expireLinksMonths * 30)
      : ''
  );
  const [hydrated, setHydrated] = useState(Boolean(stats));

  const [saving, setSaving] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState<CleanupPreviewResponse | null>(null);
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);

  // Hydrate form state once when initial stats arrive without clobbering unsaved edits on auto-refresh
  useEffect(() => {
    if (!stats || hydrated) return;
    setTriggerPct(stats.triggerPct);
    setTargetPct(stats.targetPct);
    setRetentionImageDays(stats.retentionImageDays ? String(stats.retentionImageDays) : '');
    setRetentionDocumentDays(stats.retentionDocumentDays ? String(stats.retentionDocumentDays) : '');
    setRetentionVideoDays(stats.retentionVideoDays ? String(stats.retentionVideoDays) : '');
    setRetentionLinkDays(
      stats.retentionLinkDays
        ? String(stats.retentionLinkDays)
        : stats.expireLinksMonths
        ? String(stats.expireLinksMonths * 30)
        : ''
    );
    setHydrated(true);
  }, [stats, hydrated]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    onNotice(null);
    setSaving(true);
    try {
      await adminApi.updateSettings({
        triggerPct,
        targetPct,
        expireLinksMonths: null,
        retentionImageDays: parseDaysField(retentionImageDays),
        retentionDocumentDays: parseDaysField(retentionDocumentDays),
        retentionVideoDays: parseDaysField(retentionVideoDays),
        retentionLinkDays: parseDaysField(retentionLinkDays),
      });
      onNotice('Cleanup thresholds and per-type retention rules saved.');
      setPreview(null);
      onChanged();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Could not update settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleDryRunPreview = async () => {
    onError(null);
    setPreviewLoading(true);
    try {
      const res = await adminApi.cleanupPreview();
      setPreview(res);
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to run dry-run preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleRunCleanup = async () => {
    setRunningCleanup(true);
    onError(null);
    onNotice(null);
    try {
      const res = await adminApi.runCleanup();
      setConfirmRunOpen(false);
      setPreview(null);
      onNotice(
        `Cleanup finished: ${res.filesDeleted} file(s) removed, ${formatBytes(res.bytesFreed)} freed.`
      );
      onChanged();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Cleanup failed.');
    } finally {
      setRunningCleanup(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Settings Form */}
      <form
        onSubmit={handleSave}
        className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-xs"
      >
        <div className="flex items-center gap-2 font-bold text-[#0A1832]">
          <Settings className="w-4 h-4 text-[#D9A441]" />
          <span>Auto-Cleanup &amp; Retention Rules</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="trigger-pct-input" className="block text-xs font-semibold text-slate-600 mb-1">
              Trigger Threshold (%)
            </label>
            <input
              id="trigger-pct-input"
              type="number"
              min={50}
              max={90}
              value={triggerPct}
              onChange={(e) => setTriggerPct(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <p className="mt-1 text-[11px] text-slate-400">Range: 50% – 90% of 10 GB</p>
          </div>

          <div>
            <label htmlFor="target-pct-input" className="block text-xs font-semibold text-slate-600 mb-1">
              Target After Cleanup (%)
            </label>
            <input
              id="target-pct-input"
              type="number"
              min={30}
              max={85}
              value={targetPct}
              onChange={(e) => setTargetPct(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <p className="mt-1 text-[11px] text-slate-400">Must be ≥ 5% below trigger</p>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-3">
          <div>
            <h4 className="text-xs font-bold text-[#0A1832]">
              Optional Age Retention per File Type (Days)
            </h4>
            <p className="text-[11px] text-slate-500">
              Leave blank to keep items indefinitely until storage capacity triggers FIFO cleanup.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ret-image" className="block text-xs font-semibold text-slate-600 mb-1">
                Images (days)
              </label>
              <input
                id="ret-image"
                type="number"
                min={1}
                max={3650}
                placeholder="Never expire"
                value={retentionImageDays}
                onChange={(e) => setRetentionImageDays(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ret-doc" className="block text-xs font-semibold text-slate-600 mb-1">
                Documents (days)
              </label>
              <input
                id="ret-doc"
                type="number"
                min={1}
                max={3650}
                placeholder="Never expire"
                value={retentionDocumentDays}
                onChange={(e) => setRetentionDocumentDays(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ret-video" className="block text-xs font-semibold text-slate-600 mb-1">
                Videos (days)
              </label>
              <input
                id="ret-video"
                type="number"
                min={1}
                max={3650}
                placeholder="Never expire"
                value={retentionVideoDays}
                onChange={(e) => setRetentionVideoDays(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ret-link" className="block text-xs font-semibold text-slate-600 mb-1">
                Short Links (days)
              </label>
              <input
                id="ret-link"
                type="number"
                min={1}
                max={3650}
                placeholder="Never expire"
                value={retentionLinkDays}
                onChange={(e) => setRetentionLinkDays(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0A1832] hover:bg-[#13294B] text-white font-bold text-sm cursor-pointer disabled:opacity-50"
        >
          <Save className="w-4 h-4 text-[#D9A441]" />
          {saving ? 'Saving...' : 'Save Cleanup Settings'}
        </button>
      </form>

      {/* Dry-Run Preview Card */}
      <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xs self-start">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-[#0A1832] text-sm">Dry-Run Cleanup Preview</h3>
            <p className="text-[11px] text-slate-500">
              See which items match retention rules or FIFO thresholds before deleting anything.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={previewLoading}
              onClick={() => void handleDryRunPreview()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 hover:border-[#0A1832] text-xs font-bold text-[#0A1832] cursor-pointer disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5 text-[#D9A441]" />
              {previewLoading ? 'Scanning...' : 'Preview Cleanup'}
            </button>
            <button
              type="button"
              disabled={runningCleanup}
              onClick={() => setConfirmRunOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0A1832] hover:bg-[#13294B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 text-[#D9A441]" />
              Run Now
            </button>
          </div>
        </div>

        {!preview ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
            Click <strong>Preview Cleanup</strong> to simulate retention and FIFO cleanup safely without touching R2 or D1.
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div>
                <div className="text-slate-400">Would Delete</div>
                <div className="text-sm font-extrabold text-[#0A1832]">
                  {preview.totalFilesToDelete} item(s)
                </div>
              </div>
              <div>
                <div className="text-slate-400">Space Reclaimed</div>
                <div className="text-sm font-extrabold text-emerald-700">
                  {formatBytes(preview.totalBytesToFree)}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Projected Usage</div>
                <div className="text-sm font-extrabold text-[#0A1832]">
                  {formatBytes(preview.projectedTotalAfter)}
                </div>
              </div>
            </div>

            {preview.items.length === 0 ? (
              <p className="text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3 font-medium">
                No items would be deleted right now — storage is within limits and no retention rules expired.
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl px-3">
                {preview.items.map((item) => (
                  <div key={item.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-[#0A1832] mr-2">{item.id}</span>
                      <span className="text-slate-600 truncate">
                        {item.original_name || item.target_url || item.type}
                      </span>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="font-semibold text-[#0A1832]">
                        {item.size_bytes > 0 ? formatBytes(item.size_bytes) : 'Link'}
                      </span>
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-600">
                        {item.reason === 'retention_rule' ? 'Retention' : 'FIFO'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmRunOpen}
        title="Run Storage Cleanup Now?"
        description={
          preview
            ? `This will run cleanup immediately (${preview.totalFilesToDelete} item(s) matched in preview, freeing ${formatBytes(preview.totalBytesToFree)} if above target).`
            : 'This will immediately run storage cleanup down to your configured target percentage. Oldest files will be permanently deleted from R2.'
        }
        confirmLabel="Run Cleanup"
        loading={runningCleanup}
        onConfirm={() => void handleRunCleanup()}
        onCancel={() => setConfirmRunOpen(false)}
      />
    </div>
  );
}
