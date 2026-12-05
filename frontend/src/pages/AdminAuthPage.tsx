import { useEffect, useState } from 'react';
import { KeyRound, Loader2, Lock, Mail, ShieldAlert } from 'lucide-react';
import { adminApi, MIN_ADMIN_PASSWORD_LENGTH, TURNSTILE_SITE_KEY } from '../lib/api';
import { PasswordInput } from '../components/PasswordInput';
import { TurnstileBox } from '../components/TurnstileBox';
import { AdminDashboard } from './AdminDashboard';

export function AdminAuthPage() {
  const [checking, setChecking] = useState(true);
  const [authenticatedEmail, setAuthenticatedEmail] = useState<string | null>(null);
  const [initialized, setInitialized] = useState<boolean>(true);
  const [mode, setMode] = useState<'auth' | 'forgot'>('auth');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [forgotSecurityCode, setForgotSecurityCode] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const loadState = async () => {
    setChecking(true);
    try {
      const me = await adminApi.me();
      if (me.authenticated) {
        setAuthenticatedEmail(me.email);
        setChecking(false);
        return;
      }
    } catch {
      // Not logged in
    }

    try {
      const boot = await adminApi.bootstrap();
      setInitialized(boot.initialized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach admin backend.');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    loadState();
  }, []);

  if (checking) {
    return (
      <div className="rc-shell min-h-[75vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 text-[var(--rc-gold-bright)] animate-spin" />
        <span className="font-mono text-xs text-[var(--rc-text-muted)]">
          Verifying admin session...
        </span>
      </div>
    );
  }

  if (authenticatedEmail) {
    return (
      <AdminDashboard
        ownerEmail={authenticatedEmail}
        onLoggedOut={() => {
          setAuthenticatedEmail(null);
          setPassword('');
          loadState();
        }}
      />
    );
  }

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setError('Please complete the Turnstile verification check.');
      return;
    }

    if (!initialized) {
      if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
        setError(
          `Owner password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters (a passphrase is recommended).`
        );
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (!initialized) {
        const res = await adminApi.signup(email, password, turnstileToken);
        setAuthenticatedEmail(res.email);
      } else {
        const res = await adminApi.login(email, password, turnstileToken);
        setAuthenticatedEmail(res.email);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
      setTurnstileReset((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setError('Please complete the Turnstile verification check.');
      return;
    }
    if (forgotNewPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
      setError(`New password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await adminApi.forgotByCode(
        email.trim(),
        forgotSecurityCode,
        forgotNewPassword,
        turnstileToken
      );
      setInfo(res.message);
      setForgotSecurityCode('');
      setForgotNewPassword('');
      setForgotConfirmPassword('');
      setTurnstileReset((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
      setTurnstileReset((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="rc-shell min-h-[calc(100vh-140px)] flex items-center justify-center px-4 py-12">
      <div className="rc-card max-w-md w-full p-7 relative overflow-hidden">
        <div className="absolute -top-20 -right-20 w-44 h-44 rounded-full bg-[var(--rc-gold-soft)] blur-3xl pointer-events-none" />

        <div className="relative z-10">
          <div className="flex items-center gap-3.5 mb-6">
            <div className="w-11 h-11 rounded-xl bg-[#0A1832] dark:bg-[var(--rc-gold-soft)] border border-[var(--rc-gold-border)] text-[#FFD682] flex items-center justify-center shrink-0">
              {mode === 'forgot' ? <Mail className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <div>
              <span className="rc-label-caps text-[10px] text-[var(--rc-gold)] block">
                Private Control Console
              </span>
              <h1 className="font-editorial text-2xl font-medium text-[var(--rc-text)] leading-tight">
                {mode === 'forgot'
                  ? 'Reset Owner Password'
                  : initialized
                  ? 'Owner Admin Sign In'
                  : 'One-Time Owner Setup'}
              </h1>
            </div>
          </div>

          {!initialized && mode === 'auth' && (
            <div className="mb-4 bg-amber-500/12 border border-amber-500/30 rounded-xl p-3 text-xs text-amber-800 dark:text-[#FFD682] flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                First-time setup: enter the designated owner email and choose a strong password (minimum
                {` ${MIN_ADMIN_PASSWORD_LENGTH} `}characters). Sign-up locks permanently after this account is created.
              </span>
            </div>
          )}

          {error && (
            <div className="mb-4 bg-rose-500/12 border border-rose-500/30 text-rose-700 dark:text-[#FFB4AB] rounded-xl p-3 text-xs font-medium">
              {error}
            </div>
          )}

          {info && (
            <div className="mb-4 bg-emerald-500/12 border border-emerald-500/30 text-emerald-800 dark:text-[#34D399] rounded-xl p-3 text-xs font-medium">
              {info}
            </div>
          )}

          {mode === 'auth' ? (
            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                  Owner Email
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@example.com"
                  className="rc-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                  Password {!initialized && `(min ${MIN_ADMIN_PASSWORD_LENGTH} characters)`}
                </label>
                <PasswordInput
                  required
                  minLength={initialized ? 1 : MIN_ADMIN_PASSWORD_LENGTH}
                  autoComplete={initialized ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="rc-input"
                />
              </div>

              {!initialized && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                    Confirm Password
                  </label>
                  <PasswordInput
                    required
                    minLength={MIN_ADMIN_PASSWORD_LENGTH}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="rc-input"
                  />
                </div>
              )}

              <TurnstileBox onToken={setTurnstileToken} resetTrigger={turnstileReset} />

              <button
                type="submit"
                disabled={submitting}
                className="rc-btn-gold w-full py-3 px-4 rounded-xl text-sm cursor-pointer"
              >
                {submitting
                  ? 'Verifying...'
                  : initialized
                  ? 'Sign In to Dashboard'
                  : 'Create Owner Account'}
              </button>

              {initialized && (
                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setInfo(null);
                      setMode('forgot');
                      setTurnstileReset((n) => n + 1);
                    }}
                    className="text-xs font-semibold text-[var(--rc-text-muted)] hover:text-[var(--rc-gold)] cursor-pointer transition"
                  >
                    Forgot password?
                  </button>
                </div>
              )}
            </form>
          ) : (
            <form onSubmit={handleForgotSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                  Owner Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@example.com"
                  className="ck-input rc-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                  12-Character Security Code
                </label>
                <PasswordInput
                  required
                  autoComplete="off"
                  placeholder="XXXX-XXXX-XXXX"
                  value={forgotSecurityCode}
                  onChange={(e) => setForgotSecurityCode(e.target.value)}
                  className="rc-input font-mono uppercase tracking-wider"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                  New Password (min {MIN_ADMIN_PASSWORD_LENGTH} characters)
                </label>
                <PasswordInput
                  required
                  minLength={MIN_ADMIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                  value={forgotNewPassword}
                  onChange={(e) => setForgotNewPassword(e.target.value)}
                  className="rc-input"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                  Confirm New Password
                </label>
                <PasswordInput
                  required
                  minLength={MIN_ADMIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                  value={forgotConfirmPassword}
                  onChange={(e) => setForgotConfirmPassword(e.target.value)}
                  className="rc-input"
                />
              </div>

              <TurnstileBox onToken={setTurnstileToken} resetTrigger={turnstileReset} />

              <button
                type="submit"
                disabled={submitting}
                className="rc-btn-gold w-full py-3 px-4 rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                {submitting ? 'Resetting Password...' : 'Reset Password with Security Code'}
              </button>

              <p className="text-[11px] text-[var(--rc-text-muted)] text-center leading-relaxed">
                No Security Code generated yet? Recovery requires direct Cloudflare Wrangler CLI access to D1.
              </p>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setInfo(null);
                    setMode('auth');
                    setTurnstileReset((n) => n + 1);
                  }}
                  className="text-xs font-semibold text-[var(--rc-text-muted)] hover:text-[var(--rc-gold)] cursor-pointer transition"
                >
                  Back to Sign In
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
