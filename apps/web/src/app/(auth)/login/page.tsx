'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, LogIn, ShieldCheck } from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { getFirebaseClientAuth, signInWithGoogle } from '@/shared/lib/firebase-client';
import { Button } from '@/shared/ui/Button';
import { ErrorBanner } from '@/shared/ui/FeedbackPrimitives';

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

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithGoogle();
      router.replace('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-indigo-600 dark:text-indigo-400">
          <ShieldCheck className="h-3.5 w-3.5" />
          Firebase Authentication
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Sign in to Meridian DataOps
        </h1>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Authenticate with Google to obtain a verified ID token for protected Next.js{' '}
          <code className="font-mono text-xs">/api/v1/*</code> routes and tenant-scoped workspaces.
        </p>
      </div>

      {error && <ErrorBanner message={error} />}

      <Button
        variant="primary"
        className="h-10 w-full"
        disabled={signingIn}
        onClick={handleGoogleSignIn}
      >
        <LogIn className="h-4 w-4" />
        {signingIn ? 'Opening Google Sign-In…' : 'Continue with Google'}
      </Button>

      <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
        <Link
          href="/overview"
          className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to System Readiness Overview
        </Link>
      </div>
    </div>
  );
}
