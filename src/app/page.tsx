'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Brand, CheckIcon } from '@/components/icons';
import { demoMode, firebaseEnabled } from '@/lib/firebase';
import { signInWithGoogle } from '@/lib/store';
import { useAuth } from '@/lib/useAuth';

const TICK = <CheckIcon size={22} />;

export default function LoginPage() {
  const user = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user) router.replace('/dashboard');
  }, [user, router]);

  const login = async () => {
    setError('');
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setError('Couldn’t sign in. Check your connection and try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (user) {
    return (
      <div className="loading-screen" role="status">
        <span className="spinner" aria-hidden="true" />
        Loading…
      </div>
    );
  }

  return (
    <div className="login">
      <div className="login-inner">
        <div className="login-intro">
          <Brand large />
          <h1>Every day’s sales, in one place</h1>
          <p>No more typing into Excel. Paste an order or type the product, quantity and price. The totals add themselves up.</p>
          <ul className="ticks">
            <li>{TICK}Each new day gets its own highlighted section</li>
            <li>{TICK}Bring in your old Excel or Google Sheets records</li>
            <li>{TICK}Everything auto-saves. Download as CSV or PDF</li>
          </ul>
        </div>
        <div className="login-card">
          <h2>Sign in</h2>
          <p>Sign in with your Google account in one click. No extra password to remember.</p>
          <button
            type="button"
            className="google-btn"
            onClick={login}
            disabled={busy || user === undefined || (!firebaseEnabled && !demoMode)}
          >
            <span className="google-g" aria-hidden="true">G</span>
            {busy ? 'Signing in…' : 'Continue with Google'}
          </button>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <p className="small">
            The first time you sign in, you can bring in your old records. They’re sorted by date for you.
          </p>
          {!firebaseEnabled && !demoMode && (
            <p className="demo-note" role="alert">
              Google sign-in needs Firebase: add your Firebase config to <code>.env.local</code>.
            </p>
          )}
          {demoMode && <p className="demo-note">Demo mode: data is saved in this browser only.</p>}
        </div>
      </div>
    </div>
  );
}
