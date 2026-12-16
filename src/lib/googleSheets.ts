'use client';

import { GoogleAuthProvider, reauthenticateWithPopup, reauthenticateWithRedirect } from 'firebase/auth';
import { firebaseConfig, getFirebase } from './firebase';

/**
 * drive.file: the app can open only the files the user picks in Google Picker.
 * It is a non-sensitive scope, so no Google app verification is needed.
 */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_API_KEY || firebaseConfig.apiKey || '';
/** Google Cloud project number; for a Firebase project it equals messagingSenderId. */
const APP_ID = process.env.NEXT_PUBLIC_GOOGLE_APP_ID || firebaseConfig.messagingSenderId || '';
const TOKEN_KEY = 'khata:google-token';

export type SheetsErrorCode = 'no-firebase' | 'popup' | 'mismatch' | 'auth' | 'forbidden' | 'network';

export class SheetsError extends Error {
  constructor(public code: SheetsErrorCode, message?: string) {
    super(message ?? code);
  }
}

export function sheetsErrorText(e: unknown) {
  const code = e instanceof SheetsError ? e.code : 'network';
  switch (code) {
    case 'no-firebase':
      return 'Google Sheets import needs Firebase to be set up.';
    case 'popup':
      return 'The Google permission window couldn’t open. Allow pop-ups and try again.';
    case 'mismatch':
      return 'Choose the same Google account you signed in with.';
    case 'auth':
      return 'Google permission wasn’t given. Please try again.';
    case 'forbidden':
      return 'No permission to read this sheet, or the Google Sheets API is off.';
    default:
      return 'Couldn’t load from Google Sheets. Check your connection and try again.';
  }
}

/* ---------------- Access token ---------------- */

export function saveGoogleToken(accessToken: string) {
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ value: accessToken, exp: Date.now() + 55 * 60_000 }));
}
export function clearGoogleToken() {
  sessionStorage.removeItem(TOKEN_KEY);
}
function cachedToken(): string | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null') as { value: string; exp: number } | null;
    return t && t.exp > Date.now() ? t.value : null;
  } catch {
    return null;
  }
}

/** Returns a Google access token with Drive file access. Opens a Google popup only when needed. */
export async function getGoogleToken(): Promise<string> {
  const cached = cachedToken();
  if (cached) return cached;
  const fb = getFirebase();
  const user = fb?.auth.currentUser;
  if (!fb || !user) throw new SheetsError('no-firebase');
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_FILE_SCOPE);
  if (user.email) provider.setCustomParameters({ login_hint: user.email });
  try {
    const res = await reauthenticateWithPopup(user, provider);
    const token = GoogleAuthProvider.credentialFromResult(res)?.accessToken;
    if (!token) throw new SheetsError('auth');
    saveGoogleToken(token);
    return token;
  } catch (e) {
    if (e instanceof SheetsError) throw e;
    const code = (e as { code?: string }).code ?? '';
    if (code === 'auth/user-mismatch') throw new SheetsError('mismatch');
    if (code === 'auth/popup-blocked') {
      // Popups blocked: go to Google in this tab; the token is saved on return
      // and the user taps "Import from Google Sheets" once more.
      await reauthenticateWithRedirect(user, provider);
      throw new SheetsError('auth', 'cancelled');
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') throw new SheetsError('auth', 'cancelled');
    throw new SheetsError('auth');
  }
}

/* ---------------- Google Picker ---------------- */

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    gapi?: any;
    google?: any;
  }
}

let pickerReady: Promise<void> | null = null;
function loadPicker() {
  if (pickerReady) return pickerReady;
  pickerReady = new Promise<void>((resolve, reject) => {
    const done = () => window.gapi.load('picker', { callback: () => resolve(), onerror: reject });
    if (window.gapi) return done();
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.async = true;
    s.onload = done;
    s.onerror = () => {
      pickerReady = null;
      reject(new SheetsError('network'));
    };
    document.head.appendChild(s);
  });
  return pickerReady;
}

export type PickedSheet = { id: string; name: string };

/** Opens Google Picker showing the user's spreadsheets. Resolves null if they cancel. */
export async function pickSpreadsheet(token: string): Promise<PickedSheet | null> {
  await loadPicker();
  const g = window.google.picker;
  return new Promise((resolve) => {
    const view = new g.DocsView(g.ViewId.SPREADSHEETS).setMode(g.DocsViewMode.LIST).setIncludeFolders(true);
    const picker = new g.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(API_KEY)
      .setAppId(APP_ID)
      .setLocale('en')
      .setTitle('Pick your Google Sheet')
      .setCallback((data: any) => {
        if (data.action === g.Action.PICKED) {
          const d = data.docs[0];
          resolve({ id: d.id, name: d.name });
        } else if (data.action === g.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();
    picker.setVisible(true);
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* ---------------- Sheets API ---------------- */

async function gfetch<T>(url: string, token: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new SheetsError('network');
  }
  if (res.status === 401) {
    clearGoogleToken();
    throw new SheetsError('auth');
  }
  if (res.status === 403 || res.status === 404) throw new SheetsError('forbidden');
  if (!res.ok) throw new SheetsError('network');
  return res.json() as Promise<T>;
}

export type SheetValues = (string | number | boolean | null)[][];

/** Reads every tab of a spreadsheet. Numbers stay numbers; dates come as the sheet shows them. */
export async function readSpreadsheet(token: string, id: string): Promise<{ title: string; values: SheetValues }[]> {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;
  const meta = await gfetch<{ sheets?: { properties: { title: string } }[] }>(
    `${base}?fields=sheets.properties.title`,
    token,
  );
  const titles = (meta.sheets ?? []).map((s) => s.properties.title);
  if (!titles.length) return [];
  const params = new URLSearchParams({
    valueRenderOption: 'UNFORMATTED_VALUE',
    // Real date cells come as serial numbers, so the year Sheets stored is kept.
    dateTimeRenderOption: 'SERIAL_NUMBER',
    majorDimension: 'ROWS',
  });
  for (const t of titles) params.append('ranges', `'${t.replace(/'/g, "''")}'`);
  const data = await gfetch<{ valueRanges?: { values?: SheetValues }[] }>(
    `${base}/values:batchGet?${params.toString()}`,
    token,
  );
  return (data.valueRanges ?? []).map((v, i) => ({ title: titles[i] ?? '', values: v.values ?? [] }));
}
