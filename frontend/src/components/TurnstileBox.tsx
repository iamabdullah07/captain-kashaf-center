import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { TURNSTILE_SITE_KEY } from '../lib/api';
import { useTheme } from '../lib/theme';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: (errorCode?: string) => void;
          theme?: 'light' | 'dark' | 'auto';
        }
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

interface TurnstileBoxProps {
  onToken: (token: string) => void;
  resetTrigger?: number;
}

const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const SCRIPT_LOAD_TIMEOUT_MS = 12000;

let scriptPromise: Promise<boolean> | null = null;

function loadTurnstileScript(): Promise<boolean> {
  if (window.turnstile) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!ok) {
        scriptPromise = null;
      }
      resolve(ok);
    };

    const timer = window.setTimeout(() => {
      finish(Boolean(window.turnstile));
    }, SCRIPT_LOAD_TIMEOUT_MS);

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile"]'
    );
    if (existing) {
      if (existing.dataset.turnstileStatus === 'error') {
        existing.remove();
      } else {
        existing.addEventListener('load', () => finish(Boolean(window.turnstile)), { once: true });
        existing.addEventListener(
          'error',
          () => {
            existing.dataset.turnstileStatus = 'error';
            finish(false);
          },
          { once: true }
        );
        return;
      }
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const loaded = Boolean(window.turnstile);
      script.dataset.turnstileStatus = loaded ? 'loaded' : 'error';
      finish(loaded);
    };
    script.onerror = () => {
      script.dataset.turnstileStatus = 'error';
      finish(false);
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

/** Renders the Cloudflare Turnstile verification widget with visible fallback messaging on config or load errors. */
export function TurnstileBox({ onToken, resetTrigger = 0 }: TurnstileBoxProps) {
  const { isDark } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  const [fallbackMessage, setFallbackMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) {
      console.warn(
        '[Turnstile] VITE_TURNSTILE_SITE_KEY is not configured; Turnstile security check cannot render.'
      );
      onTokenRef.current('');
      setFallbackMessage(
        'Security check failed to load: Turnstile site key is missing. Please refresh or contact support.'
      );
      return;
    }

    let cancelled = false;
    setFallbackMessage(null);

    loadTurnstileScript().then((loaded) => {
      if (cancelled) return;
      if (!loaded || !window.turnstile || !containerRef.current) {
        console.warn(
          '[Turnstile] Failed to load Cloudflare Turnstile script from challenges.cloudflare.com.'
        );
        onTokenRef.current('');
        setFallbackMessage(
          'Security check failed to load. Please refresh, disable any script blocker, or contact support.'
        );
        return;
      }

      try {
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: isDark ? 'dark' : 'light',
          callback: (token) => {
            setFallbackMessage(null);
            onTokenRef.current(token);
          },
          'expired-callback': () => onTokenRef.current(''),
          'error-callback': (errorCode) => {
            console.warn('[Turnstile] Widget error:', errorCode ?? 'unknown');
            onTokenRef.current('');
            setFallbackMessage(
              'Security check failed to verify this domain. Please refresh or contact support.'
            );
          },
        });
      } catch (err) {
        console.warn('[Turnstile] Failed to render widget:', err);
        onTokenRef.current('');
        setFallbackMessage('Security check failed to load. Please refresh or contact support.');
      }
    });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore cleanup errors if widget DOM was already detached
        }
        widgetIdRef.current = null;
      }
    };
  }, [isDark]);

  useEffect(() => {
    if (resetTrigger > 0 && widgetIdRef.current && window.turnstile) {
      onTokenRef.current('');
      setFallbackMessage(null);
      window.turnstile.reset(widgetIdRef.current);
    }
  }, [resetTrigger]);

  return (
    <>
      {fallbackMessage && (
        <div
          role="alert"
          className="rounded-xl ck-gold-tint px-3.5 py-2.5 text-xs flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-[#D9A441] dark:text-[#E8B94F] shrink-0 mt-0.5" />
          <span>{fallbackMessage}</span>
        </div>
      )}
      {TURNSTILE_SITE_KEY && (
        <div
          ref={containerRef}
          className={fallbackMessage ? 'hidden' : 'min-h-[65px] flex items-center'}
        />
      )}
    </>
  );
}
