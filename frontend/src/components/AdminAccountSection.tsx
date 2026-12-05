import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  Laptop,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  adminApi,
  isAdminUnauthorizedError,
  MIN_ADMIN_PASSWORD_LENGTH,
  type AdminSessionSummary,
  type EmailChangeStatusResponse,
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
function maskEmailDisplay(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '*****';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const prefix = local.slice(0, local.length > 2 ? 2 : 1);
  return `${prefix}*****@${domain}`;
}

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

  // Change Owner Email state
  const [emailStatus, setEmailStatus] = useState<EmailChangeStatusResponse | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [otpStep, setOtpStep] = useState<'request' | 'verify' | 'done'>('request');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [revokeOthersOnEmail, setRevokeOthersOnEmail] = useState(false);
  const [emailChangeResult, setEmailChangeResult] = useState<{
    maskedEmail: string;
    revokedOtherSessions: boolean;
  } | null>(null);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  const loadEmailStatus = useCallback(async () => {
    try {
      const res = await adminApi.emailChangeStatus();
      setEmailStatus(res);
      if (res.resendCooldownRemaining > 0) {
        setResendCooldown(res.resendCooldownRemaining);
      }
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
      }
    }
  }, [onSessionExpired]);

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
    void loadEmailStatus();
  }, [loadSessions, loadEmailStatus, refreshNonce]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const handleRequestEmailOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    onError(null);
    onNotice(null);
    setSendingOtp(true);
    try {
      const res = await adminApi.requestEmailChangeOtp(newEmail.trim(), emailPassword);
      setOtpStep('verify');
      setOtpDigits(['', '', '', '', '', '']);
      setResendCooldown(res.resendCooldownSeconds || 60);
      onNotice(
        res.emailSent
          ? `6-digit verification code sent to ${res.maskedCurrentEmail}.`
          : `OTP generated for ${res.maskedCurrentEmail} (email provider not configured).`
      );
      window.setTimeout(() => otpRefs.current[0]?.focus(), 50);
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to send verification code.');
      await loadEmailStatus();
    } finally {
      setSendingOtp(false);
    }
  };

  const handleOtpDigitChange = (index: number, raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '');
    if (digitsOnly.length > 1) {
      const next = [...otpDigits];
      for (let i = 0; i < 6 && index + i < 6; i++) {
        next[index + i] = digitsOnly[i] ?? '';
      }
      setOtpDigits(next);
      const focusIdx = Math.min(5, index + digitsOnly.length);
      otpRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[index] = digitsOnly;
    setOtpDigits(next);
    if (digitsOnly && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleVerifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    onNotice(null);
    const code = otpDigits.join('');
    if (!/^\d{6}$/.test(code)) {
      onError('Please enter all 6 digits of the verification code.');
      return;
    }
    setVerifyingOtp(true);
    try {
      const res = await adminApi.verifyEmailChangeOtp(code, revokeOthersOnEmail);
      setEmailChangeResult({
        maskedEmail: res.maskedEmail,
        revokedOtherSessions: res.revokedOtherSessions,
      });
      setOtpStep('done');
      setNewEmail('');
      setEmailPassword('');
      setOtpDigits(['', '', '', '', '', '']);
      onNotice(res.message);
      await Promise.all([loadEmailStatus(), loadSessions()]);
    } catch (err) {
      if (isAdminUnauthorizedError(err)) {
        onSessionExpired();
        return;
      }
      onError(err instanceof Error ? err.message : 'Failed to verify OTP.');
    } finally {
      setVerifyingOtp(false);
    }
  };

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
      {/* Left column: Change Password + Change Owner Email */}
      <div className="lg:col-span-5 space-y-5">
      {/* Change Password */}
      <form
        onSubmit={handleChangePassword}
        className="rc-card p-6 space-y-4"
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

      {/* Change Owner Email */}
      <div className="rc-card p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--rc-gold-soft)] border border-[var(--rc-gold-border)] text-[var(--rc-gold)] flex items-center justify-center shrink-0">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-editorial text-xl font-medium text-[var(--rc-text)]">
              Change Owner Email
            </h3>
            <p className="text-xs text-[var(--rc-text-muted)] font-mono">
              Current: {emailStatus?.maskedEmail ?? maskEmailDisplay(ownerEmail)}
            </p>
          </div>
        </div>

        {emailStatus && !emailStatus.canChange && emailStatus.nextAllowedAt && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2">
            <Clock className="w-4 h-4 text-[var(--rc-gold)] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[var(--rc-text)]">7-day change limit active</p>
              <p className="text-[var(--rc-text-muted)] mt-0.5">
                Next allowed change:{' '}
                <span className="font-mono text-[var(--rc-text)]">
                  {new Date(emailStatus.nextAllowedAt).toLocaleString()}
                </span>
              </p>
            </div>
          </div>
        )}

        {otpStep === 'request' && (
          <form onSubmit={handleRequestEmailOtp} className="space-y-3.5">
            <div className="space-y-1.5">
              <label htmlFor="acc-new-email" className="block text-xs font-semibold text-[var(--rc-text-muted)]">
                New Owner Email
              </label>
              <input
                id="acc-new-email"
                type="email"
                required
                autoComplete="off"
                disabled={emailStatus ? !emailStatus.canChange : false}
                placeholder="new-owner@example.com"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="ck-input rc-input w-full px-3.5 py-2.5 text-sm disabled:opacity-50"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="acc-email-pw" className="block text-xs font-semibold text-[var(--rc-text-muted)]">
                Current Password
              </label>
              <PasswordInput
                id="acc-email-pw"
                required
                disabled={emailStatus ? !emailStatus.canChange : false}
                autoComplete="off"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                className="rc-input disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={sendingOtp || (emailStatus ? !emailStatus.canChange : false) || resendCooldown > 0}
              className="rc-btn-gold w-full py-3 px-4 rounded-xl text-sm cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {sendingOtp
                ? 'Sending 6-Digit OTP...'
                : resendCooldown > 0
                ? `Wait ${resendCooldown}s to Send OTP`
                : 'Send OTP to Current Email'}
            </button>
          </form>
        )}

        {otpStep === 'verify' && (
          <form onSubmit={handleVerifyEmailOtp} className="space-y-4">
            <p className="text-xs text-[var(--rc-text-muted)]">
              Enter the 6-digit code sent to{' '}
              <span className="font-mono text-[var(--rc-text)]">{emailStatus?.maskedEmail}</span>.
              Code expires in 10 minutes.
            </p>

            <div className="grid grid-cols-6 gap-2" aria-label="6-digit OTP input">
              {otpDigits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    otpRefs.current[idx] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  aria-label={`OTP digit ${idx + 1}`}
                  value={digit}
                  onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                  className="ck-input rc-input w-full text-center font-mono text-lg font-bold py-2.5 px-1 border-[var(--rc-gold-border)] focus:border-[var(--rc-gold)]"
                />
              ))}
            </div>

            <label className="flex items-center gap-2 text-xs text-[var(--rc-text-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={revokeOthersOnEmail}
                onChange={(e) => setRevokeOthersOnEmail(e.target.checked)}
                className="w-4 h-4 rounded accent-[#D9A441] cursor-pointer"
              />
              <span>Sign out all other devices after updating email</span>
            </label>

            <button
              type="submit"
              disabled={verifyingOtp || otpDigits.join('').length !== 6}
              className="rc-btn-gold w-full py-3 px-4 rounded-xl text-sm cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {verifyingOtp ? 'Verifying OTP...' : 'Verify & Update Email'}
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={() => {
                  setOtpStep('request');
                  setOtpDigits(['', '', '', '', '', '']);
                }}
                className="text-[var(--rc-text-muted)] hover:text-[var(--rc-text)] underline cursor-pointer"
              >
                Change email / back
              </button>
              <button
                type="button"
                disabled={sendingOtp || resendCooldown > 0}
                onClick={() => void handleRequestEmailOtp()}
                className="text-[var(--rc-gold)] hover:underline font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
              </button>
            </div>
          </form>
        )}

        {otpStep === 'done' && emailChangeResult && (
          <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs">
            <div className="flex items-center gap-2 text-emerald-300 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Owner email updated to {emailChangeResult.maskedEmail}</span>
            </div>
            <p className="text-[var(--rc-text-muted)]">
              A security notice has been sent to your previous email address.
            </p>
            {!emailChangeResult.revokedOtherSessions && sessions.length > 1 && (
              <button
                type="button"
                onClick={() => setConfirmRevokeAll('others')}
                className="rc-btn-ghost px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
              >
                Sign Out Other Devices
              </button>
            )}
          </div>
        )}
      </div>
      </div>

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
