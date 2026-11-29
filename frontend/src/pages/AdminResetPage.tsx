import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, KeyRound } from 'lucide-react';
import { adminApi, MIN_ADMIN_PASSWORD_LENGTH } from '../lib/api';
import { PasswordInput } from '../components/PasswordInput';

export function AdminResetPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError('Missing password reset token.');
      return;
    }
    if (newPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
      setError(`New password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await adminApi.reset(token, newPassword);
      setDoneMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="rc-shell min-h-[calc(100vh-140px)] flex items-center justify-center px-4 py-12">
      <div className="rc-card max-w-md w-full p-7">
        <div className="flex items-center gap-3.5 mb-5">
          <div className="w-10 h-10 rounded-xl bg-[#0A1832] dark:bg-[var(--rc-gold-soft)] border border-[var(--rc-gold-border)] text-[#FFD682] flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <span className="rc-label-caps text-[10px] text-[var(--rc-gold)] block">
              One-Time Recovery
            </span>
            <h1 className="font-editorial text-xl font-medium text-[var(--rc-text)]">
              Set New Owner Password
            </h1>
          </div>
        </div>

        {doneMessage ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 bg-emerald-500/12 border border-emerald-500/30 text-emerald-800 dark:text-[#34D399] rounded-xl p-3 text-sm">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{doneMessage}</span>
            </div>
            <Link
              to="/admin"
              className="rc-btn-gold block w-full text-center py-2.5 px-4 rounded-xl text-sm"
            >
              Go to Admin Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="bg-rose-500/12 border border-rose-500/30 text-rose-700 dark:text-[#FFB4AB] rounded-xl p-3 text-xs">
                {error}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[var(--rc-text-muted)] mb-1.5">
                New Password (minimum {MIN_ADMIN_PASSWORD_LENGTH} characters)
              </label>
              <PasswordInput
                required
                minLength={MIN_ADMIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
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
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="rc-input"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="rc-btn-gold w-full py-3 px-4 rounded-xl text-sm cursor-pointer"
            >
              {submitting ? 'Updating...' : 'Save New Password'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
