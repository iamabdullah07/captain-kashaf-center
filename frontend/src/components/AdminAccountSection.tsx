import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Laptop, LogOut, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import {
  adminApi,
  isAdminUnauthorizedError,
  MIN_ADMIN_PASSWORD_LENGTH,
  type AdminSessionSummary,
} from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';
import { PasswordInput } from './PasswordInput';

interface AdminAccountSectionProps {
  ownerEmail: string;
  refreshNonce: number;
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
  onSessionExpired: () => void;
}

/** Owner Account & Sessions tab: password change and active session management. */
export function AdminAccountSection({
  ownerEmail,
  refreshNonce,
  onNotice,
  onError,
  onSessionExpired,
}: AdminAccountSectionProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [revokeOthers, setRevokeOthers] = useState(true);
  const [changingPassword, setChangingPassword] = useState(false);

  const [sessions, setSessions] = useState<AdminSessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState<'everywhere' | 'others' | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await adminApi.sessions();
      setSessions(res.sessions);
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to load active sessions.');
    } finally {
      setLoadingSessions(false);
    }
  }, [onError, onSessionExpired]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions, refreshNonce]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    onNotice(null);

    if (newPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
      onError(`New password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      onError('New passwords do not match.');
      return;
    }

    setChangingPassword(true);
    try {
      const res = await adminApi.changePassword(currentPassword, newPassword, revokeOthers);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotice(res.message);
      await loadSessions();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleRevokeSingle = async (session: AdminSessionSummary) => {
    onError(null);
    onNotice(null);
    try {
      const res = await adminApi.revokeSession(session.sessionId);
      if (res.revokedCurrent) {
        onSessionExpired();
        return;
      }
      onNotice(`Session "${session.label}" signed out.`);
      await loadSessions();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Could not revoke session.');
    }
  };

  const handleConfirmRevokeAll = async () => {
    if (!confirmRevokeAll) return;
    setRevoking(true);
    onError(null);
    onNotice(null);
    try {
      const keepCurrent = confirmRevokeAll === 'others';
      const res = await adminApi.revokeAllSessions(keepCurrent);
      setConfirmRevokeAll(null);
      if (res.signedOutCurrent) {
        onSessionExpired();
        return;
      }
      onNotice(`Signed out ${res.revokedCount} other session(s).`);
      await loadSessions();
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to revoke sessions.');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Change Password */}
      <form
        onSubmit={handleChangePassword}
        className="lg:col-span-5 rc-card p-6 space-y-4"
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--rc-gold-soft)] border border-[var(--rc-gold-border)] text-[var(--rc-gold)] flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-editorial text-xl font-medium text-[var(--rc-text)]">
              Change Owner Password
            </h3>
            <p className="text-xs text-[var(--rc-text-muted)] font-mono">{ownerEmail}</p>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="acc-current-pw" className="block text-xs font-semibold text-[var(--rc-text-muted)]">
            Current Password
          </label>
          <PasswordInput
            id="acc-current-pw"
            required
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="rc-input"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="acc-new-pw" className="block text-xs font-semibold text-[var(--rc-text-muted)]">
            New Password (min {MIN_ADMIN_PASSWORD_LENGTH} characters)
          </label>
          <PasswordInput
            id="acc-new-pw"
            required
            minLength={MIN_ADMIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="rc-input"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="acc-confirm-pw" className="block text-xs font-semibold text-[var(--rc-text-muted)]">
            Confirm New Password
          </label>
          <PasswordInput
            id="acc-confirm-pw"
            required
            minLength={MIN_ADMIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="rc-input"
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--rc-text-muted)] cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={revokeOthers}
            onChange={(e) => setRevokeOthers(e.target.checked)}
            className="w-4 h-4 rounded accent-[#D9A441] cursor-pointer"
          />
          <span>Sign out all other devices after changing password</span>
        </label>

        <button
          type="submit"
          disabled={changingPassword}
          className="rc-btn-gold w-full py-3 px-4 rounded-xl text-sm cursor-pointer"
        >
          {changingPassword ? 'Updating Password...' : 'Update Owner Password'}
        </button>
      </form>

      {/* Active Sessions */}
      <div className="lg:col-span-7 rc-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--rc-surface-high)] border border-[var(--rc-border)] text-[var(--rc-gold)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-editorial text-xl font-medium text-[var(--rc-text)]">
                Active Admin Sessions
              </h3>
              <p className="text-xs text-[var(--rc-text-muted)]">
                Review active sessions and revoke access immediately if needed.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingSessions}
              onClick={() => void loadSessions()}
              title="Refresh sessions"
              aria-label="Refresh active sessions"
              className="rc-btn-ghost p-2 rounded-xl cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              disabled={sessions.length <= 1}
              onClick={() => setConfirmRevokeAll('others')}
              className="rc-btn-ghost px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
            >
              Sign Out Other Devices
            </button>
            <button
              type="button"
              disabled={sessions.length === 0}
              onClick={() => setConfirmRevokeAll('everywhere')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              <LogOut className="w-3.5 h-3.5" />
              Log Out Everywhere
            </button>
          </div>
        </div>

        <div className="space-y-2.5 text-xs">
          {loadingSessions && sessions.length === 0 ? (
            <div className="space-y-2 animate-pulse">
              {[1, 2].map((n) => (
                <div key={n} className="h-16 bg-[var(--rc-surface-high)] rounded-xl" />
              ))}
            </div>
          ) : sessions.length === 0 ? (
            <p className="text-[var(--rc-text-muted)] py-8 text-center">No active sessions found.</p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.sessionId}
                className="border border-[var(--rc-border)] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 bg-[var(--rc-surface-low)] hover:border-[var(--rc-border-strong)] transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[var(--rc-surface-high)] flex items-center justify-center text-[var(--rc-gold)] shrink-0">
                    <Laptop className="w-4 h-4" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-[var(--rc-text)] text-sm">{s.label}</span>
                      {s.isCurrent && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-emerald-700 dark:text-[#34D399] font-mono text-[10px] font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-current" />
                          Current Session
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-[var(--rc-text-muted)]">
                      Last active: {new Date(s.lastSeenAt).toLocaleString()} &middot; Expires:{' '}
                      {new Date(s.expiresAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleRevokeSingle(s)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-[#FFB4AB] hover:bg-rose-500/20 text-xs font-semibold cursor-pointer transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Revoke
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmRevokeAll)}
        title={
          confirmRevokeAll === 'everywhere'
            ? 'Log Out of Every Session?'
            : 'Sign Out All Other Sessions?'
        }
        description={
          confirmRevokeAll === 'everywhere'
            ? 'This revokes all active admin sessions including this browser. You will need to sign in again immediately.'
            : 'All other active browser sessions will be signed out immediately while keeping this session active.'
        }
        confirmLabel={confirmRevokeAll === 'everywhere' ? 'Log Out Everywhere' : 'Sign Out Others'}
        loading={revoking}
        onConfirm={() => void handleConfirmRevokeAll()}
        onCancel={() => setConfirmRevokeAll(null)}
      />
    </div>
  );
}
