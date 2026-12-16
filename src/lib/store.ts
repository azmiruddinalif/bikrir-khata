'use client';

import {
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { demoMode, getFirebase } from './firebase';
import { clearGoogleToken, DRIVE_FILE_SCOPE, saveGoogleToken } from './googleSheets';
import { FIELDS_VERSION, normalizeEntry } from './types';
import type { AppUser, Entry, FieldDef, ImportSource, NewEntry, Profile } from './types';

/* ------------------------------------------------------------------ */
/* Demo mode: same API, stored in localStorage. Used when no Firebase  */
/* config is set so the app works out of the box.                     */
/* ------------------------------------------------------------------ */

const DEMO_USER = 'khata:demo:user';
const demoKey = (uid: string, what: 'entries' | 'profile') => `khata:demo:${uid}:${what}`;
const listeners = new Set<() => void>();

function demoRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function demoWrite(key: string, value: unknown) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
  listeners.forEach((l) => l());
}
function demoSubscribe(run: () => void) {
  run();
  listeners.add(run);
  const onStorage = () => run();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(run);
    window.removeEventListener('storage', onStorage);
  };
}
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

let redirectChecked = false;

export function watchAuth(cb: (user: AppUser | null) => void): () => void {
  const fb = getFirebase();
  if (fb) {
    // Coming back from signInWithRedirect (used when popups are blocked): keep the Drive token.
    if (!redirectChecked) {
      redirectChecked = true;
      getRedirectResult(fb.auth)
        .then((res) => {
          const token = res && GoogleAuthProvider.credentialFromResult(res)?.accessToken;
          if (token) saveGoogleToken(token);
        })
        .catch(console.error);
    }
    return onAuthStateChanged(fb.auth, (u) =>
      cb(
        u
          ? {
              uid: u.uid,
              name: u.displayName || u.email || 'User',
              email: u.email,
              photoURL: u.photoURL,
            }
          : null,
      ),
    );
  }
  if (!demoMode) {
    cb(null);
    return () => {};
  }
  return demoSubscribe(() => cb(demoRead<AppUser | null>(DEMO_USER, null)));
}

export async function signInWithGoogle() {
  const fb = getFirebase();
  if (!fb) {
    if (!demoMode) throw Object.assign(new Error('Firebase is not configured'), { code: 'app/no-config' });
    demoWrite(DEMO_USER, { uid: 'demo', name: 'Demo user', email: null, photoURL: null });
    return;
  }
  const provider = new GoogleAuthProvider();
  // Asked at login so "Import from Google Sheets" works without a second popup.
  provider.addScope(DRIVE_FILE_SCOPE);
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const res = await signInWithPopup(fb.auth, provider);
    const token = GoogleAuthProvider.credentialFromResult(res)?.accessToken;
    if (token) saveGoogleToken(token);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(fb.auth, provider);
      return;
    }
    throw err;
  }
}

export async function signOutUser() {
  clearGoogleToken();
  const fb = getFirebase();
  if (fb) await signOut(fb.auth);
  else demoWrite(DEMO_USER, null);
}

/* ------------------------------------------------------------------ */
/* Profile (users/{uid})                                               */
/* ------------------------------------------------------------------ */

export function watchProfile(uid: string, cb: (p: Profile | null) => void): () => void {
  const fb = getFirebase();
  if (fb) {
    return onSnapshot(doc(fb.db, 'users', uid), (snap) =>
      cb(snap.exists() ? (snap.data() as Profile) : null),
    );
  }
  return demoSubscribe(() => cb(demoRead<Profile | null>(demoKey(uid, 'profile'), null)));
}

export async function updateProfile(uid: string, patch: Partial<Profile>) {
  const fb = getFirebase();
  if (fb) {
    await setDoc(doc(fb.db, 'users', uid), patch, { merge: true });
    return;
  }
  const cur = demoRead<Profile>(demoKey(uid, 'profile'), {
    onboarded: false,
    importedCount: 0,
    bannerDismissed: false,
  });
  demoWrite(demoKey(uid, 'profile'), { ...cur, ...patch });
}

/* ------------------------------------------------------------------ */
/* Entries (users/{uid}/entries/{id})                                  */
/* ------------------------------------------------------------------ */

export function watchEntries(
  uid: string,
  cb: (entries: Entry[], saving: boolean) => void,
  onError?: (e: Error) => void,
): () => void {
  const fb = getFirebase();
  if (fb) {
    return onSnapshot(
      collection(fb.db, 'users', uid, 'entries'),
      { includeMetadataChanges: true },
      (snap) => {
        const list = snap.docs.map((d) => normalizeEntry(d.id, d.data()));
        cb(list, snap.metadata.hasPendingWrites);
      },
      (e) => onError?.(e),
    );
  }
  return demoSubscribe(() =>
    cb(
      demoRead<Entry[]>(demoKey(uid, 'entries'), []).map((e) =>
        normalizeEntry(e.id, e as unknown as Record<string, unknown>),
      ),
      false,
    ),
  );
}

/** `order` keeps several items added at once in the order they were pasted. */
export async function addEntry(uid: string, e: NewEntry, order = 0) {
  const data = { ...e, createdAt: Date.now() + order };
  const fb = getFirebase();
  if (fb) {
    // Not awaited on purpose: the offline cache shows it at once and syncs later.
    addDoc(collection(fb.db, 'users', uid, 'entries'), data).catch(console.error);
    return;
  }
  const list = demoRead<Entry[]>(demoKey(uid, 'entries'), []);
  demoWrite(demoKey(uid, 'entries'), [...list, { id: newId(), ...data }]);
}

export async function removeEntry(uid: string, id: string) {
  const fb = getFirebase();
  if (fb) {
    deleteDoc(doc(fb.db, 'users', uid, 'entries', id)).catch(console.error);
    return;
  }
  const list = demoRead<Entry[]>(demoKey(uid, 'entries'), []);
  demoWrite(
    demoKey(uid, 'entries'),
    list.filter((x) => x.id !== id),
  );
}

/** Deletes several entries at once. */
export async function removeEntries(uid: string, ids: string[]) {
  const fb = getFirebase();
  if (fb) {
    for (let i = 0; i < ids.length; i += 450) {
      const batch = writeBatch(fb.db);
      for (const id of ids.slice(i, i + 450)) batch.delete(doc(fb.db, 'users', uid, 'entries', id));
      await batch.commit();
    }
    return;
  }
  const drop = new Set(ids);
  const list = demoRead<Entry[]>(demoKey(uid, 'entries'), []);
  demoWrite(
    demoKey(uid, 'entries'),
    list.filter((x) => !drop.has(x.id)),
  );
}

/** Bulk import from the user's old Excel file, then mark onboarding done. */
/**
 * Imports always fill the default "Product" and "Quantity" columns.
 * If the user removed either, put it back so the imported values show.
 */
export async function importEntries(
  uid: string,
  entries: NewEntry[],
  source: ImportSource = 'excel',
  fields?: FieldDef[],
) {
  // The sheet's columns become the ledger's fields.
  if (fields) await updateProfile(uid, { fields, fieldsVersion: FIELDS_VERSION });
  const base = Date.now();
  const rows = entries.map((e, i) => ({ ...e, createdAt: base + i }));
  const fb = getFirebase();
  if (fb) {
    for (let i = 0; i < rows.length; i += 450) {
      const batch = writeBatch(fb.db);
      for (const r of rows.slice(i, i + 450)) {
        batch.set(doc(collection(fb.db, 'users', uid, 'entries')), r);
      }
      await batch.commit();
    }
  } else {
    const list = demoRead<Entry[]>(demoKey(uid, 'entries'), []);
    demoWrite(demoKey(uid, 'entries'), [...list, ...rows.map((r) => ({ id: newId(), ...r }))]);
  }
  await updateProfile(uid, {
    onboarded: true,
    importedCount: rows.length,
    importSource: source,
    bannerDismissed: rows.length === 0,
  });
}
