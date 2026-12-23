'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2, LogIn } from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { getFirebaseClientAuth, signInWithGoogle } from '@/shared/lib/firebase-client';
import { Button } from '@/shared/ui/Button';
import { ErrorBanner } from '@/shared/ui/FeedbackPrimitives';

function toFriendlyAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : '';
  const lower = raw.toLowerCase();
  if (lower.includes('disabled') || lower.includes('suspended') || lower.includes('inactive')) {
    return 'Your account is currently disabled. Please contact your administrator.';
  }
  if (lower.includes('network') || lower.includes('timeout')) {
    return 'Unable to reach the sign-in service. Check your connection and try again.';
  }
  if (lower.includes('popup-closed') || lower.includes('cancelled')) {
    return 'Sign-in was cancelled before completing.';
  }
  return 'We could not sign you in. Please verify your account and try again.';
}

export default function LoginPage() {
  const router = useRouter();
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(getFirebaseClientAuth(), (user) => {
      if (user) {
        router.replace('/dashboard');
      }
    });
    return () => unsub();
  }, [router]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithGoogle();
      router.replace('/dashboard');
    } catch (err) {
      setError(toFriendlyAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="space-y-7">
      <div className="space-y-2 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Welcome back
        </h1>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Sign in to manage your data pipelines.
        </p>
      </div>

      {error && (
        <div role="alert" aria-live="polite">
          <ErrorBanner message={error} />
        </div>
      )}

      <Button
        variant="primary"
        className="h-11 w-full justify-center gap-2 text-sm font-medium"
        disabled={signingIn}
        onClick={handleSignIn}
        aria-busy={signingIn}
      >
        {signingIn ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Signing in…
          </>
        ) : (
          <>
            <LogIn className="h-4 w-4" aria-hidden="true" />
            Continue with SSO
          </>
        )}
      </Button>

      <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
        <Link
          href="/overview"
          className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          System Overview
        </Link>
      </div>
    </div>
  );
}
