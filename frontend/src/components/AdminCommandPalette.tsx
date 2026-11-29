import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  CornerDownLeft,
  ExternalLink,
  FileText,
  Film,
  Flag,
  FolderOpen,
  HardDrive,
  Home,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Moon,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  Sun,
  UserCog,
  X,
} from 'lucide-react';
import { adminApi, API_BASE_URL, type AdminFileItem } from '../lib/api';
import { formatBytes } from '../lib/fileCheck';

export type AdminTabId =
  | 'overview'
  | 'files'
  | 'reports'
  | 'logs'
  | 'gemini'
  | 'settings'
  | 'account';

interface AdminCommandPaletteProps {
  open: boolean;
  onClose: () => void;
  activeTab: AdminTabId;
  onSelectTab: (tab: AdminTabId) => void;
  onRefresh: () => void;
  onRunCleanup: () => void;
  autoRefreshEnabled: boolean;
  onToggleAutoRefresh: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  onGoHome: () => void;
  onInspectFile?: (item: AdminFileItem) => void;
}

const TAB_COMMANDS: Array<{
  id: AdminTabId;
  label: string;
  hint: string;
  icon: typeof BarChart3;
}> = [
  { id: 'overview', label: 'Overview & Analytics', hint: 'Storage telemetry, trends & top items', icon: BarChart3 },
  { id: 'files', label: 'Files & Links', hint: 'Manage uploaded assets & QR destinations', icon: FolderOpen },
  { id: 'reports', label: 'Abuse Reports', hint: 'Moderation queue & takedowns', icon: Flag },
  { id: 'logs', label: 'Cleanup & Login Logs', hint: 'R2 reclamation & auth audit trail', icon: ScrollText },
  { id: 'gemini', label: 'Gemini AI Keys', hint: 'API key rotation pool & limits', icon: KeyRound },
  { id: 'settings', label: 'Cleanup Settings', hint: 'Thresholds, retention & dry-run preview', icon: Settings },
  { id: 'account', label: 'Account & Sessions', hint: 'Password & active admin sessions', icon: UserCog },
];

function getTypeIcon(type: string) {
  if (type === 'document') return FileText;
  if (type === 'image') return ImageIcon;
  if (type === 'video') return Film;
  return Link2;
}

/** Command Palette (Cmd/Ctrl+K) for fast navigation, console actions, and live file lookup. */
export function AdminCommandPalette({
  open,
  onClose,
  activeTab,
  onSelectTab,
  onRefresh,
  onRunCleanup,
  autoRefreshEnabled,
  onToggleAutoRefresh,
  isDark,
  onToggleTheme,
  onLogout,
  onGoHome,
  onInspectFile,
}: AdminCommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [fileMatches, setFileMatches] = useState<AdminFileItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setFileMatches([]);
      setSearching(false);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setFileMatches([]);
      setSearching(false);
      return;
    }

    const seq = ++reqSeqRef.current;
    setSearching(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await adminApi.files({ q: trimmed, pageSize: 6 });
        if (seq === reqSeqRef.current) {
          setFileMatches(res.items);
        }
      } catch {
        if (seq === reqSeqRef.current) {
          setFileMatches([]);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setSearching(false);
        }
      }
    }, 220);

    return () => window.clearTimeout(t);
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const qLower = query.trim().toLowerCase();
  const filteredTabs = TAB_COMMANDS.filter(
    (item) =>
      !qLower ||
      item.label.toLowerCase().includes(qLower) ||
      item.hint.toLowerCase().includes(qLower)
  );

  const actionCommands = [
    {
      id: 'cleanup',
      label: 'Run Storage Cleanup Now',
      hint: 'Evict oldest files down to target %',
      icon: HardDrive,
      run: () => {
        onClose();
        onRunCleanup();
      },
    },
    {
      id: 'refresh',
      label: 'Refresh Dashboard Metrics',
      hint: 'Reload stats, charts, and active tab data',
      icon: RefreshCw,
      run: () => {
        onClose();
        onRefresh();
      },
    },
    {
      id: 'autorefresh',
      label: autoRefreshEnabled ? 'Pause Auto-Refresh (60s)' : 'Resume Auto-Refresh (60s)',
      hint: 'Toggle background telemetry polling',
      icon: autoRefreshEnabled ? Pause : Play,
      run: () => {
        onToggleAutoRefresh();
        onClose();
      },
    },
    {
      id: 'theme',
      label: isDark ? 'Switch to Royal Light Theme' : 'Switch to Midnight Navy Theme',
      hint: 'Toggle console color mode',
      icon: isDark ? Sun : Moon,
      run: () => {
        onToggleTheme();
        onClose();
      },
    },
    {
      id: 'home',
      label: 'Open Public QR Workspace',
      hint: 'Navigate to main QR generator site',
      icon: Home,
      run: () => {
        onClose();
        onGoHome();
      },
    },
    {
      id: 'logout',
      label: 'Sign Out of Admin Console',
      hint: 'End current admin browser session',
      icon: LogOut,
      run: () => {
        onClose();
        onLogout();
      },
    },
  ].filter(
    (act) =>
      !qLower ||
      act.label.toLowerCase().includes(qLower) ||
      act.hint.toLowerCase().includes(qLower)
  );

  return (
    <div
      className="fixed inset-0 z-[110] flex items-start justify-center pt-[10vh] px-4 bg-[#050B1A]/70 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Admin command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl border border-[var(--rc-border-strong)] bg-[var(--rc-surface-low)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--rc-border)] bg-[var(--rc-surface)]">
          <Search className="w-4 h-4 text-[var(--rc-gold-bright)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to section, run action, or search file ID / name..."
            className="w-full bg-transparent text-sm text-[var(--rc-text)] placeholder:text-[var(--rc-text-muted)] focus:outline-none"
          />
          {searching && <Loader2 className="w-4 h-4 animate-spin text-[var(--rc-gold-bright)] shrink-0" />}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search palette"
            className="p-1 rounded-lg text-[var(--rc-text-muted)] hover:text-[var(--rc-text)] hover:bg-[var(--rc-surface-high)] transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[60vh] overflow-y-auto p-2.5 space-y-3">
          {/* Live File Matches */}
          {query.trim().length >= 2 && (
            <div>
              <div className="px-2.5 py-1 rc-label-caps text-[var(--rc-text-muted)]">
                Matching Files &amp; Links
              </div>
              {fileMatches.length === 0 && !searching ? (
                <div className="px-3 py-2 text-xs text-[var(--rc-text-muted)]">
                  No matching items for &ldquo;{query.trim()}&rdquo;.
                </div>
              ) : (
                <div className="space-y-1">
                  {fileMatches.map((item) => {
                    const Icon = getTypeIcon(item.type);
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-[var(--rc-surface-high)] transition"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            if (onInspectFile) {
                              onInspectFile(item);
                            } else {
                              onSelectTab('files');
                            }
                          }}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="w-8 h-8 rounded-lg bg-[var(--rc-surface-highest)] flex items-center justify-center text-[var(--rc-gold-bright)] shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--rc-text)] truncate">
                              {item.original_name || item.target_url || item.id}
                            </div>
                            <div className="font-mono text-[11px] text-[var(--rc-text-muted)] flex items-center gap-2">
                              <span className="text-[var(--rc-gold)]">{item.id}</span>
                              <span>&middot;</span>
                              <span className="capitalize">{item.type}</span>
                              {item.size_bytes > 0 && (
                                <>
                                  <span>&middot;</span>
                                  <span>{formatBytes(item.size_bytes)}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>
                        <a
                          href={`${API_BASE_URL}/f/${encodeURIComponent(item.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${item.id}`}
                          className="p-1.5 rounded-lg text-[var(--rc-text-muted)] hover:text-[var(--rc-gold)] hover:bg-[var(--rc-surface)] transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Console Sections */}
          {filteredTabs.length > 0 && (
            <div>
              <div className="px-2.5 py-1 rc-label-caps text-[var(--rc-text-muted)]">
                Navigation Sections
              </div>
              <div className="space-y-0.5">
                {filteredTabs.map(({ id, label, hint, icon: Icon }) => {
                  const isActive = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        onSelectTab(id);
                        onClose();
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition cursor-pointer ${
                        isActive
                          ? 'bg-[var(--rc-gold-soft)] text-[var(--rc-gold)]'
                          : 'hover:bg-[var(--rc-surface-high)] text-[var(--rc-text)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0 text-[var(--rc-gold-bright)]" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{label}</div>
                          <div className="text-[11px] text-[var(--rc-text-muted)] truncate">{hint}</div>
                        </div>
                      </div>
                      <CornerDownLeft className="w-3.5 h-3.5 text-[var(--rc-text-muted)] shrink-0 opacity-60" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Actions */}
          {actionCommands.length > 0 && (
            <div>
              <div className="px-2.5 py-1 rc-label-caps text-[var(--rc-text-muted)]">
                Quick Actions
              </div>
              <div className="space-y-0.5">
                {actionCommands.map(({ id, label, hint, icon: Icon, run }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={run}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left hover:bg-[var(--rc-surface-high)] text-[var(--rc-text)] transition cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 text-[var(--rc-text-variant)]" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{label}</div>
                        <div className="text-[11px] text-[var(--rc-text-muted)] truncate">{hint}</div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-[var(--rc-border)] bg-[var(--rc-surface)] flex items-center justify-between text-[11px] font-mono text-[var(--rc-text-muted)]">
          <span>Type 2+ chars to search files &amp; links</span>
          <span>ESC to close</span>
        </div>
      </div>
    </div>
  );
}
