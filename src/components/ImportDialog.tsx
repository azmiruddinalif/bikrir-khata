'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { firebaseEnabled } from '@/lib/firebase';
import { plural } from '@/lib/format';
import { getGoogleToken, pickSpreadsheet, readSpreadsheet, SheetsError, sheetsErrorText } from '@/lib/googleSheets';
import { onlyNew, readLedgerFile, sheetsToEntries } from '@/lib/importer';
import { importEntries, updateProfile } from '@/lib/store';
import type { Entry, FieldDef, ImportSource, NewEntry } from '@/lib/types';
import { SheetIcon, UploadIcon } from './icons';

export type ImportState =
  | { phase: 'choose' }
  | { phase: 'working'; text: string }
  | { phase: 'preview'; source: ImportSource; label: string; rows: NewEntry[]; skipped: number }
  | { phase: 'empty'; source: ImportSource; label: string; reason: 'no-rows' | 'all-exist' }
  | { phase: 'error'; text: string; source: ImportSource };

/** All import logic. Kept outside the dialog so a button can start Google Sheets in the same click. */
export function useImporter(uid: string, existing: Entry[], fields?: FieldDef[]) {
  const [state, setState] = useState<ImportState>({ phase: 'choose' });
  const existingRef = useRef(existing);
  existingRef.current = existing;

  const settle = useCallback((source: ImportSource, label: string, parsed: NewEntry[]) => {
    if (!parsed.length) {
      setState({ phase: 'empty', source, label, reason: 'no-rows' });
      return;
    }
    const fresh = onlyNew(parsed, existingRef.current);
    if (!fresh.length) {
      setState({ phase: 'empty', source, label, reason: 'all-exist' });
      return;
    }
    setState({ phase: 'preview', source, label, rows: fresh, skipped: parsed.length - fresh.length });
  }, []);

  /** Returns false when the user cancelled before anything was picked. */
  const fromSheets = useCallback(async (): Promise<boolean> => {
    setState({ phase: 'working', text: 'Asking Google for permission…' });
    try {
      const token = await getGoogleToken();
      setState({ phase: 'working', text: 'Pick your Google Sheet…' });
      const picked = await pickSpreadsheet(token);
      if (!picked) {
        setState({ phase: 'choose' });
        return false;
      }
      setState({ phase: 'working', text: `Reading “${picked.name}”…` });
      const tabs = await readSpreadsheet(token, picked.id);
      settle('sheets', picked.name, sheetsToEntries(tabs));
      return true;
    } catch (e) {
      if (e instanceof SheetsError && e.message === 'cancelled') {
        setState({ phase: 'choose' });
        return false;
      }
      setState({ phase: 'error', source: 'sheets', text: sheetsErrorText(e) });
      return true;
    }
  }, [settle]);

  const fromFile = useCallback(
    async (file: File) => {
      setState({ phase: 'working', text: `Reading “${file.name}”…` });
      try {
        settle('excel', file.name, await readLedgerFile(file));
      } catch {
        setState({ phase: 'error', source: 'excel', text: 'Couldn’t read that file. Choose an .xlsx or .csv file.' });
      }
    },
    [settle],
  );

  const confirm = useCallback(async () => {
    if (state.phase !== 'preview') return false;
    const { rows, source } = state;
    setState({ phase: 'working', text: `Adding ${plural(rows.length, 'entry', 'entries')}…` });
    try {
      await importEntries(uid, rows, source, fields);
      setState({ phase: 'choose' });
      return true;
    } catch {
      setState({ phase: 'error', source, text: 'Import failed. Please try again.' });
      return false;
    }
  }, [state, uid, fields]);

  const reset = useCallback(() => setState({ phase: 'choose' }), []);

  return { state, fromSheets, fromFile, confirm, reset };
}

type Importer = ReturnType<typeof useImporter>;

/**
 * onboarding: the first-login step (skip = start an empty ledger).
 * otherwise: opened from the dashboard's Google Sheets button, with a close button.
 */
export default function ImportDialog({
  uid,
  importer,
  onboarding,
  onClose,
}: {
  uid: string;
  importer: Importer;
  onboarding: boolean;
  onClose?: () => void;
}) {
  const { state, fromSheets, fromFile, confirm, reset } = importer;
  const fileInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const busy = state.phase === 'working';

  useEffect(() => {
    dialog.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, [state.phase]);

  useEffect(() => {
    if (onboarding || !onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onboarding, onClose, busy]);

  const skip = () => updateProfile(uid, { onboarded: true, importedCount: 0, bannerDismissed: true });
  const close = () => (onboarding ? skip() : onClose?.());

  const sheetsBtn = (label = 'Import from Google Sheets', primary = true) =>
    firebaseEnabled ? (
      <button type="button" className={primary ? 'primary-btn' : 'ghost-btn'} onClick={() => fromSheets()} disabled={busy}>
        <SheetIcon color={primary ? '#FFFFFF' : '#0F6B5C'} />
        {label}
      </button>
    ) : null;

  const fileBtn = (label = 'Choose an Excel / CSV file', primary = false) => (
    <button
      type="button"
      className={primary ? 'primary-btn' : 'ghost-btn'}
      onClick={() => fileInput.current?.click()}
      disabled={busy}
    >
      <UploadIcon size={20} color={primary ? '#FFFFFF' : '#0F6B5C'} />
      {label}
    </button>
  );

  const retry = (source: ImportSource) =>
    source === 'sheets' ? sheetsBtn('Pick another sheet') ?? fileBtn() : fileBtn('Choose another file', true);

  const preview = state.phase === 'preview' ? state : null;
  const days = preview ? new Set(preview.rows.map((r) => r.date)).size : 0;

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !onboarding && !busy && onClose?.()}>
      <div ref={dialog} className="dialog" role="dialog" aria-modal="true" aria-labelledby="imp-title">
        <div className="dialog-head">
          <h2 id="imp-title">{onboarding ? 'Bring in your old records' : 'Import from Google Sheets'}</h2>
          {!onboarding && (
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} disabled={busy}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>

        <input
          ref={fileInput}
          type="file"
          accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          id="imp-file"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) fromFile(f);
          }}
        />

        {state.phase === 'choose' && (
          <>
            <p>
              {onboarding
                ? 'If your past sales are in Google Sheets or an Excel file, pick it. Every entry is added and sorted by date.'
                : 'Pick a sheet from your Google Drive. Entries already in your ledger won’t be added twice.'}
            </p>
            <div className="dialog-actions dialog-actions--stack">
              {sheetsBtn()}
              {fileBtn(undefined, !firebaseEnabled)}
            </div>
            {onboarding && (
              <button type="button" className="text-btn" onClick={skip}>
                Not now, start with an empty ledger
              </button>
            )}
          </>
        )}

        {state.phase === 'working' && (
          <div className="working" role="status">
            <span className="spinner" aria-hidden="true" />
            {state.text}
          </div>
        )}

        {preview && (
          <>
            <div className="file-chip">
              <strong>{preview.label}</strong>
              <span>
                Found {plural(preview.rows.length, 'new entry', 'new entries')} across {plural(days, 'day')}
                {preview.skipped > 0 && ` · ${preview.skipped} already in your ledger`}
              </span>
            </div>
            <div className="dialog-actions">
              <button type="button" className="primary-btn" onClick={async () => (await confirm()) && !onboarding && onClose?.()}>
                <UploadIcon size={20} color="#FFFFFF" />
                Import
              </button>
              <button type="button" className="ghost-btn" onClick={reset}>
                Cancel
              </button>
            </div>
          </>
        )}

        {state.phase === 'empty' && (
          <>
            <div className="no-data" role="status">
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#8A918C" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 5h16v14H4z" />
                <path d="M4 10h16M9 10v9" />
              </svg>
              <strong>No data here</strong>
              <span>
                {state.reason === 'no-rows'
                  ? `No sales rows found in “${state.label}”. Check that the ${state.source === 'sheets' ? 'sheet' : 'file'} has product, quantity and price columns.`
                  : `Every entry in “${state.label}” is already in your ledger. Nothing new to import.`}
              </span>
            </div>
            <div className="dialog-actions">
              {retry(state.source)}
              <button type="button" className="ghost-btn" onClick={close}>
                {onboarding ? 'Start with an empty ledger' : 'Close'}
              </button>
            </div>
          </>
        )}

        {state.phase === 'error' && (
          <>
            <p className="form-error" role="alert">
              {state.text}
            </p>
            <div className="dialog-actions">
              {retry(state.source)}
              <button type="button" className="ghost-btn" onClick={reset}>
                Go back
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
