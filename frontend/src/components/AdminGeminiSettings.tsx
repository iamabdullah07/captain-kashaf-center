import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sliders,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  adminApi,
  extractApi,
  isAdminUnauthorizedError,
  type AdminGeminiKeySummary,
  type GeminiKeyTestResponse,
  type GeminiModelOption,
} from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminGeminiSettingsProps {
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
  onSessionExpired?: () => void;
}

type KeyFilterMode = 'all' | 'ready' | 'cooldown' | 'disabled';

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return n.toLocaleString();
}

export function AdminGeminiSettings({
  onNotice,
  onError,
  onSessionExpired,
}: AdminGeminiSettingsProps) {
  const [loading, setLoading] = useState(true);
  const [keys, setKeys] = useState<AdminGeminiKeySummary[]>([]);
  const [maxKeysLimit, setMaxKeysLimit] = useState(20);
  const [totalActive, setTotalActive] = useState(0);
  const [poolFilter, setPoolFilter] = useState<KeyFilterMode>('all');
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);

  const [newApiKey, setNewApiKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [addingKey, setAddingKey] = useState(false);

  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, GeminiKeyTestResponse>>({});
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<AdminGeminiKeySummary | null>(null);
  const [deletingKey, setDeletingKey] = useState(false);

  const [maxPdfMb, setMaxPdfMb] = useState(50);
  const [concurrency, setConcurrency] = useState(5);
  const [inlineThresholdMb, setInlineThresholdMb] = useState(4);
  const [dailyTokenBudget, setDailyTokenBudget] = useState(1_000_000);
  const [savedLimits, setSavedLimits] = useState({
    maxPdfMb: 50,
    concurrency: 5,
    inlineThresholdMb: 4,
    dailyTokenBudget: 1_000_000,
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [models, setModels] = useState<GeminiModelOption[]>([]);

  const handleApiError = useCallback(
    (err: unknown, fallbackMsg: string) => {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired?.();
        return;
      }
      onError(err instanceof Error ? err.message : fallbackMsg);
    },
    [onError, onSessionExpired]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, cfg] = await Promise.all([
        adminApi.getExtractSettings(),
        extractApi.getConfig().catch(() => null),
      ]);
      setKeys(res.keys);
      setMaxKeysLimit(res.maxKeysLimit);
      setTotalActive(res.totalConfiguredCount);
      const nextLimits = {
        maxPdfMb: res.maxPdfMb,
        concurrency: res.concurrency,
        inlineThresholdMb: res.inlineThresholdMb,
        dailyTokenBudget: res.dailyTokenBudget ?? 1_000_000,
      };
      setMaxPdfMb(nextLimits.maxPdfMb);
      setConcurrency(nextLimits.concurrency);
      setInlineThresholdMb(nextLimits.inlineThresholdMb);
      setDailyTokenBudget(nextLimits.dailyTokenBudget);
      setSavedLimits(nextLimits);
      if (cfg?.models) {
        setModels(cfg.models);
      }
    } catch (err) {
      handleApiError(err, 'Failed to load Gemini settings.');
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAddKey = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    onNotice(null);
    if (!newApiKey.trim()) return;

    setAddingKey(true);
    try {
      const res = await adminApi.addGeminiKey(newApiKey.trim(), newLabel.trim() || undefined);
      setNewApiKey('');
      setNewLabel('');
      setShowKeyInput(false);
      onNotice(`Added Gemini API key (${res.key.maskedKey}).`);
      await loadData();
    } catch (err) {
      handleApiError(err, 'Could not add API key.');
    } finally {
      setAddingKey(false);
    }
  };

  const handleTestKey = async (key: AdminGeminiKeySummary) => {
    onError(null);
    onNotice(null);
    setTestingKeyId(key.id);
    try {
      const res = await adminApi.testGeminiKey(key.id);
      setTestResults((prev) => ({ ...prev, [key.id]: res }));
      if (res.valid) {
        onNotice(`${key.label} (${key.maskedKey}): ${res.message}`);
      } else {
        onError(`${key.label} (${key.maskedKey}): ${res.message}`);
      }
    } catch (err) {
      handleApiError(err, 'Could not test Gemini key.');
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleToggleEnabled = async (key: AdminGeminiKeySummary) => {
    onError(null);
    onNotice(null);
    try {
      await adminApi.updateGeminiKey(key.id, { enabled: !key.enabled });
      onNotice(`${key.label} ${key.enabled ? 'disabled' : 'enabled'}.`);
      await loadData();
    } catch (err) {
      handleApiError(err, 'Could not update key.');
    }
  };

  const handleClearCooldown = async (key: AdminGeminiKeySummary) => {
    onError(null);
    onNotice(null);
    try {
      await adminApi.updateGeminiKey(key.id, { clearCooldown: true });
      onNotice(`Cleared cooldown for ${key.label}.`);
      await loadData();
    } catch (err) {
      handleApiError(err, 'Could not clear cooldown.');
    }
  };

  const handleConfirmDeleteKey = async () => {
    if (!confirmDeleteKey) return;
    setDeletingKey(true);
    onError(null);
    onNotice(null);
    try {
      await adminApi.deleteGeminiKey(confirmDeleteKey.id);
      onNotice(`Removed ${confirmDeleteKey.label} (${confirmDeleteKey.maskedKey}).`);
      setConfirmDeleteKey(null);
      await loadData();
    } catch (err) {
      handleApiError(err, 'Could not delete key.');
    } finally {
      setDeletingKey(false);
    }
  };

  const saveLimits = async () => {
    onError(null);
    onNotice(null);
    setSavingSettings(true);
    try {
      await adminApi.updateExtractSettings({
        maxPdfMb,
        concurrency,
        inlineThresholdMb,
        dailyTokenBudget,
      });
      onNotice('AI Extraction limits & concurrency saved.');
      await loadData();
    } catch (err) {
      handleApiError(err, 'Could not save extraction settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveLimits();
  };

  const handleCopyMaskedKey = async (key: AdminGeminiKeySummary) => {
    try {
      await navigator.clipboard.writeText(key.maskedKey);
      setCopiedKeyId(key.id);
      window.setTimeout(() => setCopiedKeyId((c) => (c === key.id ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const now = Date.now();
  const hasUnsavedLimits =
    maxPdfMb !== savedLimits.maxPdfMb ||
    concurrency !== savedLimits.concurrency ||
    inlineThresholdMb !== savedLimits.inlineThresholdMb ||
    dailyTokenBudget !== savedLimits.dailyTokenBudget;

  const { totalTokensRemaining, remainingPct, enabledKeyCount } = useMemo(() => {
    const enabled = keys.filter((k) => k.enabled);
    const totalCap = enabled.length * savedLimits.dailyTokenBudget;
    const totalUsed = enabled.reduce((sum, k) => sum + (k.tokensUsedToday ?? 0), 0);
    const rem = Math.max(0, totalCap - totalUsed);
    const pct = totalCap > 0 ? Math.round((rem / totalCap) * 100) : 0;
    return { totalTokensRemaining: rem, remainingPct: pct, enabledKeyCount: enabled.length };
  }, [keys, savedLimits.dailyTokenBudget]);

  const filteredKeys = useMemo(() => {
    return keys.filter((k) => {
      const inCooldown = k.cooldownUntil > now;
      if (poolFilter === 'ready') return k.enabled && !inCooldown;
      if (poolFilter === 'cooldown') return k.enabled && inCooldown;
      if (poolFilter === 'disabled') return !k.enabled;
      return true;
    });
  }, [keys, poolFilter, now]);

  const effectiveConcurrency = totalActive > 0 ? Math.min(concurrency, totalActive) : 0;

  return (
    <div className="space-y-5 pb-14">
      {/* Dynamic Quota Sentinel Banner (shown only if active keys exist and remaining daily quota < 15%) */}
      {enabledKeyCount > 0 && remainingPct < 15 && (
        <div className="rc-card p-4 relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-amber-500/35">
          <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-[var(--rc-gold-bright)]" />
          <div className="flex items-center gap-3 pl-2">
            <div className="w-9 h-9 rounded-lg bg-[var(--rc-gold-soft)] text-[var(--rc-gold)] flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <span className="rc-label-caps text-[10px] text-[var(--rc-gold)] block">
                Quota Sentinel Alert
              </span>
              <p className="text-sm font-medium text-[var(--rc-text)]">
                Only {remainingPct}% tokens left across active keys ({formatCompactTokens(totalTokensRemaining)} remaining)
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-[var(--rc-text-muted)] pl-2 sm:pl-0">
            Add keys or raise daily token budget
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT: Gemini API Keys Rotation Pool */}
        <div className="xl:col-span-7 rc-card p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <KeyRound className="w-5 h-5 text-[var(--rc-gold-bright)]" />
              <h3 className="font-editorial text-xl font-medium text-[var(--rc-text)]">
                Gemini API Keys Rotation Pool
              </h3>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--rc-gold-soft)] text-[var(--rc-gold)] font-mono text-xs font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--rc-gold-bright)] animate-pulse" />
                {totalActive} Active &middot; {keys.length}/{maxKeysLimit} Total
              </span>
            </div>

            <div className="flex items-center gap-2">
              <select
                aria-label="Filter Gemini keys"
                value={poolFilter}
                onChange={(e) => setPoolFilter(e.target.value as KeyFilterMode)}
                className="rc-input h-8 px-2.5 text-xs font-mono cursor-pointer"
              >
                <option value="all">All ({keys.length})</option>
                <option value="ready">Ready</option>
                <option value="cooldown">Cooldown</option>
                <option value="disabled">Disabled</option>
              </select>
              <button
                type="button"
                onClick={() => void loadData()}
                disabled={loading}
                title="Refresh keys"
                aria-label="Refresh Gemini keys"
                className="rc-btn-ghost w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Security Notice */}
          <div className="rounded-xl p-4 bg-[var(--rc-surface-low)] border border-[var(--rc-border)] flex items-start gap-3">
            <Lock className="w-5 h-5 text-[var(--rc-gold-bright)] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <span className="rc-label-caps text-[10px] text-[var(--rc-gold)] block">
                Hardware Vault Security
              </span>
              <p className="text-xs text-[var(--rc-text-muted)] leading-relaxed">
                Keys are encrypted at rest with AES-GCM, rotated round-robin across extractions, and
                automatically placed on cooldown on HTTP 429 quota errors. Raw keys are never sent back to
                the browser or printed in logs.
              </p>
            </div>
          </div>

          {/* Add Key Form */}
          <form
            onSubmit={handleAddKey}
            className="rounded-xl p-4 bg-[var(--rc-surface-high)]/70 border border-[var(--rc-border)] space-y-2.5"
          >
            <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
              Inject New Gemini Secret
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
              <div className="sm:col-span-7 relative">
                <input
                  type={showKeyInput ? 'text' : 'password'}
                  value={newApiKey}
                  onChange={(e) => setNewApiKey(e.target.value)}
                  placeholder="Paste Gemini API key (AIza...)"
                  autoComplete="off"
                  className="rc-input w-full h-10 pl-3 pr-9 text-xs sm:text-sm font-mono bg-[var(--rc-surface-lowest)]"
                />
                <button
                  type="button"
                  onClick={() => setShowKeyInput((v) => !v)}
                  aria-label={showKeyInput ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--rc-text-muted)] hover:text-[var(--rc-text)] cursor-pointer"
                >
                  {showKeyInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="sm:col-span-3">
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Label (optional)"
                  maxLength={40}
                  className="rc-input w-full h-10 px-3 text-xs sm:text-sm bg-[var(--rc-surface-lowest)]"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={addingKey || !newApiKey.trim() || keys.length >= maxKeysLimit}
                  className="rc-btn-gold w-full h-10 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </div>
          </form>

          {/* Keys List */}
          <div className="space-y-3">
            {keys.length === 0 && !loading && (
              <div className="border border-dashed border-[var(--rc-border-strong)] rounded-xl p-8 text-center text-xs text-[var(--rc-text-muted)]">
                No Gemini API keys configured yet. Add 1 to 20 keys above or configure{' '}
                <code className="text-[var(--rc-gold)]">GEMINI_API_KEYS</code> in Worker secrets.
              </div>
            )}

            {keys.length > 0 && filteredKeys.length === 0 && (
              <div className="border border-dashed border-[var(--rc-border-strong)] rounded-xl p-6 text-center text-xs text-[var(--rc-text-muted)]">
                No Gemini keys match the selected status filter.
              </div>
            )}

            {filteredKeys.map((k) => {
              const inCooldown = k.cooldownUntil > now;
              const cooldownSec = inCooldown ? Math.ceil((k.cooldownUntil - now) / 1000) : 0;
              const usedToday = k.tokensUsedToday ?? 0;
              const budget = Math.max(1, savedLimits.dailyTokenBudget);
              const usedPct = Math.min(100, (usedToday / budget) * 100);
              const safeMargin = Math.max(0, budget - usedToday);

              return (
                <div
                  key={k.id}
                  className={`rounded-xl p-4 border border-[var(--rc-border)] bg-[var(--rc-surface-low)] space-y-3 transition ${
                    !k.enabled ? 'opacity-75' : 'hover:border-[var(--rc-border-strong)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-sm font-semibold ${
                          k.enabled ? 'text-[var(--rc-text)]' : 'text-[var(--rc-text-muted)] line-through'
                        }`}
                      >
                        {k.label}
                      </span>
                      <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[var(--rc-surface-lowest)] border border-[var(--rc-border)] font-mono text-xs text-[var(--rc-gold)]">
                        <span>{k.maskedKey}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopyMaskedKey(k)}
                          title="Copy masked identifier"
                          className="text-[var(--rc-text-muted)] hover:text-[var(--rc-gold)] cursor-pointer"
                        >
                          {copiedKeyId === k.id ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-full font-mono text-[11px] bg-[var(--rc-surface-high)] text-[var(--rc-text-variant)] border border-[var(--rc-border)]">
                        {k.source === 'env' ? 'Env Secret' : 'Managed'}
                      </span>
                      {!k.enabled ? (
                        <span className="px-2.5 py-0.5 rounded-full font-mono text-[11px] font-bold bg-[var(--rc-surface-high)] text-[var(--rc-text-muted)]">
                          Disabled
                        </span>
                      ) : inCooldown ? (
                        <span className="px-2.5 py-0.5 rounded-full font-mono text-[11px] font-bold bg-[var(--rc-gold-soft)] text-[var(--rc-gold)]">
                          Cooldown ({cooldownSec}s)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-mono text-[11px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-[#34D399]">
                          <span className="w-1.5 h-1.5 rounded-full bg-current" />
                          Ready
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Metrics Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-2.5 rounded-lg bg-[var(--rc-surface-lowest)] border border-[var(--rc-border)]">
                    <div>
                      <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                        Success Extractions
                      </span>
                      <span className="font-mono text-xs font-semibold text-[var(--rc-text)]">
                        Success: {k.successCount.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                        Rate-Limit Anomalies
                      </span>
                      <span
                        className={`font-mono text-xs font-semibold ${
                          k.errorCount > 0 ? 'text-rose-600 dark:text-[#FFB4AB]' : 'text-[var(--rc-text)]'
                        }`}
                      >
                        Errors: {k.errorCount.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)] block">
                        Consumptive Load
                      </span>
                      <span className="font-mono text-xs font-semibold text-[var(--rc-gold)]">
                        Today: {usedToday.toLocaleString()} tokens ({k.requestsToday ?? 0} reqs)
                      </span>
                    </div>
                  </div>

                  {/* Token Usage Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-[var(--rc-text-muted)]">
                        {formatCompactTokens(usedToday)} of {formatCompactTokens(budget)} tokens today ({usedPct.toFixed(1)}%)
                      </span>
                      <span
                        className={
                          usedPct >= 85
                            ? 'text-rose-600 dark:text-[#FFB4AB] font-semibold'
                            : 'text-[var(--rc-gold)] font-medium'
                        }
                      >
                        {usedPct >= 95 ? 'Near Key Ceiling' : `${formatCompactTokens(safeMargin)} Safe Margin`}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[var(--rc-surface-highest)] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          usedPct >= 85 ? 'bg-rose-500' : 'bg-[var(--rc-gold-bright)]'
                        }`}
                        style={{ width: `${Math.max(usedToday > 0 ? 2 : 0, usedPct)}%` }}
                      />
                    </div>
                  </div>

                  {k.lastError && (
                    <div className="text-[11px] font-mono text-rose-600 dark:text-[#FFB4AB] flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{k.lastError}</span>
                    </div>
                  )}

                  {testResults[k.id] && (
                    <div
                      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${
                        testResults[k.id].valid
                          ? 'bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:text-[#34D399]'
                          : 'bg-rose-500/12 text-rose-700 border-rose-500/25 dark:text-[#FFB4AB]'
                      }`}
                    >
                      {testResults[k.id].valid ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {testResults[k.id].message}
                        {testResults[k.id].latencyMs ? ` (${testResults[k.id].latencyMs}ms)` : ''}
                      </span>
                    </div>
                  )}

                  {/* Footer Meta & Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--rc-border)]">
                    <div className="font-mono text-[11px] text-[var(--rc-text-muted)] flex items-center gap-2">
                      <span>
                        Created: {k.createdAt ? new Date(k.createdAt).toLocaleDateString() : 'Env'}
                      </span>
                      <span>&bull;</span>
                      <span>
                        Last used: {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        disabled={testingKeyId === k.id}
                        onClick={() => void handleTestKey(k)}
                        className="rc-btn-ghost inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer"
                      >
                        <FlaskConical className="w-3.5 h-3.5 text-[var(--rc-gold)]" />
                        {testingKeyId === k.id ? 'Testing...' : 'Test Key'}
                      </button>

                      {k.source === 'db' && (
                        <>
                          {inCooldown && (
                            <button
                              type="button"
                              onClick={() => void handleClearCooldown(k)}
                              className="px-2.5 py-1 rounded-lg bg-[var(--rc-gold-soft)] text-[var(--rc-gold)] text-xs font-semibold cursor-pointer"
                            >
                              Reset Cooldown
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleEnabled(k)}
                            className="rc-btn-ghost px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer"
                          >
                            {k.enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(k)}
                            aria-label={`Remove ${k.label}`}
                            className="p-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-[#FFB4AB] hover:bg-rose-500/15 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pool Summary Footer Strip */}
          <div className="rounded-xl px-4 py-2.5 bg-[var(--rc-surface-lowest)] border border-[var(--rc-border)] flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
            <span className="inline-flex items-center gap-2 text-[var(--rc-text)] font-semibold">
              <span className="w-2 h-2 rounded-full bg-[var(--rc-gold-bright)]" />
              Tokens left today: {formatCompactTokens(totalTokensRemaining)} &middot; Active keys: {totalActive}
            </span>
            <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)]">
              Effective Parallelism: {effectiveConcurrency}x
            </span>
          </div>
        </div>

        {/* RIGHT: Extraction Limits & Concurrency */}
        <form
          onSubmit={handleSaveSettings}
          className="xl:col-span-5 rc-card p-5 space-y-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-editorial text-xl font-medium text-[var(--rc-text)]">
                Extraction Limits &amp; Concurrency
              </h3>
              <span className="rc-label-caps text-[10px] text-[var(--rc-gold)] block mt-0.5">
                Gemini Vision &amp; Files API Runtime
              </span>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[var(--rc-surface-high)] border border-[var(--rc-border)] text-[var(--rc-text-variant)] flex items-center justify-center">
              <Sliders className="w-4 h-4" />
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--rc-text)]" htmlFor="gem-max-pdf">
                  Max PDF / ZIP Size (MB)
                </label>
                <span className="font-mono text-[11px] font-semibold text-[var(--rc-gold)]">MB</span>
              </div>
              <input
                id="gem-max-pdf"
                type="number"
                min={5}
                max={50}
                value={maxPdfMb}
                onChange={(e) => setMaxPdfMb(Number(e.target.value))}
                className="rc-input w-full h-10 px-3 text-sm font-mono bg-[var(--rc-surface-lowest)]"
              />
              <p className="text-[11px] text-[var(--rc-text-muted)]">
                Default 50 MB (allowed range: 5–50 MB).
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--rc-text)]" htmlFor="gem-concurrency">
                  Parallel File Concurrency
                </label>
                <span className="font-mono text-[11px] font-semibold text-[var(--rc-text-muted)]">
                  Threads
                </span>
              </div>
              <input
                id="gem-concurrency"
                type="number"
                min={1}
                max={20}
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
                className="rc-input w-full h-10 px-3 text-sm font-mono bg-[var(--rc-surface-lowest)]"
              />
              <p className="text-[11px] text-[var(--rc-text-muted)]">
                Default 5. Runtime concurrency is automatically capped by the number of active keys.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--rc-text)]" htmlFor="gem-inline-thresh">
                  Inline Base64 Threshold (MB)
                </label>
                <span className="font-mono text-[11px] font-semibold text-[var(--rc-gold)]">
                  MB Payload
                </span>
              </div>
              <input
                id="gem-inline-thresh"
                type="number"
                min={1}
                max={15}
                value={inlineThresholdMb}
                onChange={(e) => setInlineThresholdMb(Number(e.target.value))}
                className="rc-input w-full h-10 px-3 text-sm font-mono bg-[var(--rc-surface-lowest)]"
              />
              <p className="text-[11px] text-[var(--rc-text-muted)]">
                Files up to this size are sent inline (base64); larger files automatically stream via
                Gemini Files API.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--rc-text)]" htmlFor="gem-token-budget">
                  Daily Token Quota Budget per Key
                </label>
                <span className="font-mono text-[11px] font-semibold text-[var(--rc-text-muted)]">
                  Tokens/Day
                </span>
              </div>
              <input
                id="gem-token-budget"
                type="number"
                min={10000}
                max={100000000}
                step={10000}
                value={dailyTokenBudget}
                onChange={(e) => setDailyTokenBudget(Number(e.target.value))}
                className="rc-input w-full h-10 px-3 text-sm font-mono bg-[var(--rc-surface-lowest)]"
              />
              <p className="text-[11px] text-[var(--rc-text-muted)]">
                Default 1,000,000 tokens/day per key used to calculate the remaining quota tube.
              </p>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="rc-btn-gold w-full py-3 px-4 rounded-xl text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {savingSettings ? 'Saving...' : 'Save Extraction Settings'}
          </button>

          {/* Real Configured Model Cascade */}
          <div className="rounded-xl p-4 bg-[var(--rc-surface-low)] border border-[var(--rc-border)] space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="rc-label-caps text-[10px] text-[var(--rc-text-muted)]">
                Dynamic Router Status
              </span>
              <span className="font-mono text-[11px] text-[var(--rc-gold)] font-semibold">
                {totalActive > 0 ? `${effectiveConcurrency} Concurrent Slots` : 'No Active Keys'}
              </span>
            </div>
            {models.length > 0 ? (
              models.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2">
                  <span className="text-[var(--rc-text-muted)]">Priority #{m.priority}</span>
                  <span className="font-mono text-[var(--rc-text)]">{m.label}</span>
                </div>
              ))
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--rc-text-muted)]">Rotation Mode</span>
                <span className="font-mono text-[var(--rc-text)]">Round-Robin + 429 Cooldown</span>
              </div>
            )}
          </div>
        </form>
      </div>

      {/* Sticky Unsaved Changes Bar */}
      {hasUnsavedLimits && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 rounded-full px-5 py-2.5 bg-[var(--rc-surface-highest)]/95 backdrop-blur-xl border border-[var(--rc-gold-border)] shadow-2xl flex flex-wrap items-center gap-4 text-xs">
          <span className="font-medium text-[var(--rc-text)]">
            You have unsaved changes in Extraction Limits.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMaxPdfMb(savedLimits.maxPdfMb);
                setConcurrency(savedLimits.concurrency);
                setInlineThresholdMb(savedLimits.inlineThresholdMb);
                setDailyTokenBudget(savedLimits.dailyTokenBudget);
              }}
              className="rc-btn-ghost px-3 py-1 rounded-full text-xs font-semibold cursor-pointer"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={savingSettings}
              onClick={() => void saveLimits()}
              className="rc-btn-gold px-4 py-1.5 rounded-full text-xs cursor-pointer"
            >
              {savingSettings ? 'Saving...' : 'Save Changes Now'}
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteKey)}
        title={`Delete Gemini Key "${confirmDeleteKey?.label ?? ''}"?`}
        description={`This removes ${confirmDeleteKey?.maskedKey ?? 'this API key'} from the rotation pool immediately.`}
        confirmLabel="Remove Key"
        loading={deletingKey}
        onConfirm={() => void handleConfirmDeleteKey()}
        onCancel={() => setConfirmDeleteKey(null)}
      />
    </div>
  );
}
