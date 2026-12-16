'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import FieldsForm from '@/components/FieldsForm';
import ImportDialog, { useImporter } from '@/components/ImportDialog';
import { Brand, CheckIcon, DownloadIcon, SheetIcon, TrashIcon, UploadIcon } from '@/components/icons';
import { firebaseEnabled } from '@/lib/firebase';
import { dateLabel, money, monthName, nf, plural, todayISO, weekday } from '@/lib/format';
import { addEntry, removeEntries, removeEntry, signOutUser, updateProfile, watchEntries, watchProfile } from '@/lib/store';
import { DEFAULT_FIELDS, displayFields, FIELDS_VERSION, sourceOf, upgradeFields, type Entry, type FieldDef, type PriceMode, type Profile } from '@/lib/types';
import { useAuth } from '@/lib/useAuth';

type Toast = { text: string; error?: boolean } | null;

const cell = (f: FieldDef, v: string | undefined) => {
  if (v === undefined || v === '') return '—';
  return f.type === 'number' ? nf(Number(v)) : v;
};

export default function Dashboard() {
  const user = useAuth();
  const router = useRouter();

  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [today, setToday] = useState(todayISO);
  const [toast, setToast] = useState<Toast>(null);
  const [sheetsOpen, setSheetsOpen] = useState(false);

  const fields: FieldDef[] = displayFields(profile?.fields ?? DEFAULT_FIELDS);
  const priceMode: PriceMode = profile?.priceMode ?? 'unit';
  const importer = useImporter(user?.uid ?? '', entries ?? [], fields);

  useEffect(() => {
    if (user === null) router.replace('/');
  }, [user, router]);

  useEffect(() => {
    if (!user) return;
    const offE = watchEntries(
      user.uid,
      (list, pending) => {
        setEntries(list);
        setSaving(pending);
      },
      () => setToast({ text: 'Couldn’t load your ledger. Refresh the page.', error: true }),
    );
    const offP = watchProfile(user.uid, setProfile);
    return () => {
      offE();
      offP();
    };
  }, [user]);

  // Ledgers saved before the customer/address defaults get them once.
  useEffect(() => {
    if (!user || !profile?.fields || (profile.fieldsVersion ?? 1) >= FIELDS_VERSION) return;
    updateProfile(user.uid, { fields: upgradeFields(profile.fields), fieldsVersion: FIELDS_VERSION });
  }, [user, profile]);

  // Keep "today" right if the tab stays open past midnight.
  useEffect(() => {
    const t = setInterval(() => setToday(todayISO()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  /** Day sections open or closed (null: the top day and today are open). */
  const [openDays, setOpenDays] = useState<Set<string> | null>(null);
  /** Rows ticked for deleting together. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    // Forget ticks on rows that are gone.
    if (!entries || !selected.size) return;
    const ids = new Set(entries.map((e) => e.id));
    if ([...selected].some((id) => !ids.has(id))) setSelected(new Set([...selected].filter((id) => ids.has(id))));
  }, [entries, selected]);
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  };

  /** How the ledger is ordered: by date (newest or oldest first) or in the order rows were added. */
  const [order, setOrder] = useState<'newest' | 'oldest' | 'added'>('newest');
  useEffect(() => {
    const saved = localStorage.getItem('khata:order');
    if (saved === 'oldest' || saved === 'added' || saved === 'newest') setOrder(saved);
  }, []);
  const changeOrder = (o: typeof order) => {
    setOrder(o);
    localStorage.setItem('khata:order', o);
  };

  const days = useMemo(() => {
    if (!entries) return [];
    const byDate = new Map<string, Entry[]>();
    for (const e of entries) {
      const list = byDate.get(e.date) ?? [];
      list.push(e);
      byDate.set(e.date, list);
    }
    const groups = [...byDate.entries()].map(([d, list]) => ({
      date: d,
      rows: list.sort((a, b) => a.createdAt - b.createdAt),
      total: list.reduce((s, e) => s + e.total, 0),
    }));
    if (order === 'added') return groups.sort((a, b) => a.rows[0].createdAt - b.rows[0].createdAt);
    return groups.sort((a, b) => (a.date < b.date ? 1 : -1) * (order === 'oldest' ? -1 : 1));
  }, [entries, order]);

  const stats = useMemo(() => {
    const list = entries ?? [];
    const sum = (f: (e: Entry) => boolean) => list.filter(f).reduce((s, e) => s + e.total, 0);
    const month = (e: Entry) => e.date.slice(0, 7) === today.slice(0, 7);
    // Latest sale up to today; future-dated entries (usually a typo) don't count as "last".
    const past = list.filter((e) => e.date <= today).map((e) => e.date).sort();
    return {
      todayTotal: sum((e) => e.date === today),
      todayCount: list.filter((e) => e.date === today).length,
      monthTotal: sum(month),
      monthCount: list.filter(month).length,
      allTotal: sum(() => true),
      allCount: list.length,
      lastDate: past[past.length - 1],
      futureCount: list.filter((e) => e.date > today).length,
    };
  }, [entries, today]);

  const suggestions = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const f of fields) {
      if (f.type !== 'text') continue;
      out[f.id] = [...new Set((entries ?? []).map((e) => e.values[f.id]).filter(Boolean))].slice(0, 200);
    }
    return out;
  }, [entries, fields]);

  if (!user || entries === null || profile === undefined) {
    return (
      <div className="loading-screen" role="status">
        <span className="spinner" aria-hidden="true" />
        Loading…
      </div>
    );
  }

  const firstText = fields.find((f) => f.type === 'text');
  const showSource = entries.some((e) => e.source);
  const showUnitCol = priceMode === 'unit' || entries.some((e) => e.priceMode === 'unit');

  const onDelete = (e: Entry) => {
    const label = (firstText && e.values[firstText.id]) || 'this entry';
    if (window.confirm(`Delete "${label}"? This can’t be undone.`)) removeEntry(user.uid, e.id);
  };

  const selectedTotal = entries.filter((e) => selected.has(e.id)).reduce((s, e) => s + e.total, 0);
  const deleteSelected = async () => {
    const n = selected.size;
    if (!n || !window.confirm(`Delete ${plural(n, 'entry', 'entries')}? This can’t be undone.`)) return;
    setDeleting(true);
    try {
      await removeEntries(user.uid, [...selected]);
      setSelected(new Set());
      setToast({ text: `Deleted ${plural(n, 'entry', 'entries')}` });
    } catch {
      setToast({ text: 'Couldn’t delete. Check your connection and try again.', error: true });
    } finally {
      setDeleting(false);
    }
  };

  const downloadCsv = () => {
    const q = (s: string) => '"' + s.replace(/"/g, '""') + '"';
    const sorted = days.flatMap((d) => d.rows);
    const head = ['Date', 'Source', ...fields.map((f) => f.label), 'Unit price', 'Total'].map(q).join(',');
    const rows = sorted.map((e) =>
      [
        q(dateLabel(e.date)),
        q(sourceOf(e.source)?.label ?? ''),
        ...fields.map((f) => q(e.values[f.id] ?? '')),
        e.priceMode === 'unit' ? e.price : '',
        e.total,
      ].join(','),
    );
    const blob = new Blob(['﻿' + [head, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sales-${today}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const downloadXlsx = async () => {
    try {
      const { downloadExcel } = await import('@/lib/exportExcel');
      await downloadExcel(days, fields, `sales-${today}.xlsx`);
    } catch (err) {
      console.error(err);
      setToast({ text: 'Couldn’t make the Excel file. Try CSV instead.', error: true });
    }
  };

  /** Day sections open or closed. Until the user toggles, the top day and today are open. */
  const isOpen = (date: string) =>
    openDays ? openDays.has(date) : date === today || date === days[0]?.date;
  const toggleDay = (date: string) => {
    const next = new Set(openDays ?? days.filter((d) => isOpen(d.date)).map((d) => d.date));
    if (next.has(date)) next.delete(date);
    else next.add(date);
    setOpenDays(next);
  };
  const allOpen = days.length > 0 && days.every((d) => isOpen(d.date));

  const logout = async () => {
    await signOutUser();
    router.replace('/');
  };

  const showBanner = profile?.onboarded && profile.importedCount > 0 && !profile.bannerDismissed;
  const onboarding = profile === null || !profile.onboarded;

  const openSheets = () => {
    setSheetsOpen(true);
    // Called in the click itself so the Google permission popup is not blocked.
    importer.fromSheets().then((picked) => {
      if (!picked) setSheetsOpen(false);
    });
  };
  const closeSheets = () => {
    setSheetsOpen(false);
    importer.reset();
  };

  const colCount = fields.length + (showUnitCol ? 2 : 1) + (showSource ? 1 : 0);

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar-inner">
          <Brand />
          <div className="topbar-right">
            <span className={saving ? 'save-state save-state--pending' : 'save-state'} role="status">
              {saving ? (
                <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} aria-hidden="true" />
              ) : (
                <CheckIcon />
              )}
              {saving ? 'Saving…' : 'All changes saved'}
            </span>
            <span className="user">
              <span className="avatar" aria-hidden="true">
                {user.photoURL ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={user.photoURL} alt="" referrerPolicy="no-referrer" />
                ) : (
                  user.name.trim().charAt(0).toUpperCase() || 'U'
                )}
              </span>
              <span className="user-name" title={user.email ?? undefined}>
                {user.name}
              </span>
            </span>
            <button type="button" className="logout" onClick={logout}>
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="main">
        <h1>Daily sales</h1>
        <p className="print-title">
          {user.name} · {dateLabel(today)}
        </p>

        {showBanner && (
          <div className="banner">
            <span className="banner-text">
              <UploadIcon />
              {profile.importSource === 'sheets'
                ? `${plural(profile.importedCount, 'entry', 'entries')} imported from your Google Sheet. See them by date below.`
                : 'Your Excel records were imported. See them by date below.'}
            </span>
            <button type="button" onClick={() => updateProfile(user.uid, { bannerDismissed: true })}>
              Got it
            </button>
          </div>
        )}

        <div className="stats">
          <div className="stat stat--primary">
            <div className="stat-label">Today’s sales</div>
            <div className="stat-value">{money(stats.todayTotal)}</div>
            <div className="stat-sub">
              {stats.todayCount
                ? plural(stats.todayCount, 'entry', 'entries') + ' today'
                : stats.lastDate
                  ? `No sales yet today · last on ${dateLabel(stats.lastDate)}`
                  : 'No sales yet today'}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">This month</div>
            <div className="stat-value">{money(stats.monthTotal)}</div>
            <div className="stat-sub">
              {monthName(today)} · {plural(stats.monthCount, 'entry', 'entries')}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">All time</div>
            <div className="stat-value">{money(stats.allTotal)}</div>
            <div className="stat-sub">
              {plural(stats.allCount, 'entry', 'entries')}
              {stats.futureCount > 0 && (
                <span className="stat-warn"> · {plural(stats.futureCount, 'entry', 'entries')} dated in the future</span>
              )}
            </div>
          </div>
        </div>

        <FieldsForm
          today={today}
          fields={fields}
          priceMode={priceMode}
          suggestions={suggestions}
          onAdd={(e) => {
            addEntry(user.uid, e);
            setToast({ text: 'Entry added' });
          }}
          onAddMany={(list) => {
            list.forEach((e, i) => addEntry(user.uid, e, i));
            setToast({ text: `${plural(list.length, 'entry', 'entries')} added` });
          }}
          onFieldsChange={(next) => updateProfile(user.uid, { fields: next, fieldsVersion: FIELDS_VERSION })}
          source={profile?.lastSource ?? ''}
          onSourceChange={(id) => updateProfile(user.uid, { lastSource: id })}
          onPriceModeChange={(mode) => updateProfile(user.uid, { priceMode: mode })}
          onError={(text) => setToast({ text, error: true })}
        />
        {toast && (
          <div role="status" className={toast.error ? 'toast toast--error' : 'toast'}>
            {toast.text}
          </div>
        )}

        <div className="list-head">
          <div className="list-title">
            <h2>Sales by date</h2>
            <div className="seg seg--order" role="group" aria-label="Order">
              {(
                [
                  ['newest', 'Newest'],
                  ['oldest', 'Oldest'],
                  ['added', 'As added'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={order === k} className={order === k ? 'on' : ''} onClick={() => changeOrder(k)}>
                  {label}
                </button>
              ))}
            </div>
            {days.length > 1 && (
              <button
                type="button"
                className="mini-btn mini-btn--quiet expand-all"
                onClick={() => setOpenDays(allOpen ? new Set() : new Set(days.map((d) => d.date)))}
              >
                {allOpen ? 'Collapse all' : 'Expand all'}
              </button>
            )}
          </div>
          <div className="actions">
            {firebaseEnabled && (
              <button type="button" className="outline-btn sheets-btn" onClick={openSheets}>
                <SheetIcon color="#FFFFFF" />
                Import from Sheets
              </button>
            )}
            <button type="button" className="outline-btn" onClick={downloadXlsx} disabled={!entries.length} title="One sheet per date">
              <DownloadIcon />
              Excel
            </button>
            <button type="button" className="outline-btn" onClick={downloadCsv} disabled={!entries.length}>
              <DownloadIcon />
              CSV
            </button>
            <button type="button" className="outline-btn" onClick={() => window.print()} disabled={!entries.length}>
              <DownloadIcon />
              PDF
            </button>
          </div>
        </div>

        {selected.size > 0 && (
          <div className="bulk-bar" role="region" aria-label="Selected entries">
            <span>
              <strong>{plural(selected.size, 'entry', 'entries')}</strong> selected · {money(selectedTotal)}
            </span>
            <div className="bulk-actions">
              {selected.size < entries.length && (
                <button type="button" className="mini-btn mini-btn--quiet" onClick={() => setSelected(new Set(entries.map((e) => e.id)))}>
                  Select all {entries.length}
                </button>
              )}
              <button type="button" className="mini-btn mini-btn--quiet" onClick={() => setSelected(new Set())}>
                Clear
              </button>
              <button type="button" className="bulk-del" onClick={deleteSelected} disabled={deleting}>
                {deleting ? 'Deleting…' : `Delete ${selected.size}`}
              </button>
            </div>
          </div>
        )}

        {days.length === 0 && <div className="empty">No sales yet. Add your first one above, or paste an order message.</div>}

        {days.map((day) => {
          const isToday = day.date === today;
          // Only the columns this day has data in (e.g. just the sheet's columns for imported days).
          const used = fields.filter((f) =>
            day.rows.some((e) => (f.isQty ? e.qty !== 1 : (e.values[f.id] ?? '').trim() !== '')),
          );
          const dayFields = used.length ? used : fields;
          const dayCols = colCount - fields.length + dayFields.length;
          const dayIds = day.rows.map((e) => e.id);
          const dayTicked = dayIds.filter((id) => selected.has(id)).length;
          return (
            <section
              key={day.date}
              className={`day${isToday ? ' day--today' : ''}${isOpen(day.date) ? ' day--open' : ' day--closed'}`}
              aria-label={dateLabel(day.date)}
            >
              <div
                className="day-band"
                role="button"
                tabIndex={0}
                aria-expanded={isOpen(day.date)}
                aria-controls={`day-${day.date}`}
                onClick={() => toggleDay(day.date)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    toggleDay(day.date);
                  }
                }}
              >
                <div className="day-title">
                  <svg className="day-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                  <h3>{dateLabel(day.date)}</h3>
                  <span className="day-weekday">{weekday(day.date)}</span>
                  {isToday && <span className="today-pill">Today</span>}
                </div>
                <div className="day-sum">
                  {plural(day.rows.length, 'entry', 'entries')} · Day total <strong>{money(day.total)}</strong>
                </div>
              </div>
              {isOpen(day.date) && (
              <div className="table-wrap" id={`day-${day.date}`}>
                <table className="t" style={{ minWidth: Math.max(520, 56 + 56 + dayCols * 130) }}>
                  <colgroup>
                    <col style={{ width: 76 }} />
                    {dayFields.map((f) => (
                      <col key={f.id} style={f.type === 'number' ? { width: '12%' } : undefined} />
                    ))}
                    {showSource && <col style={{ width: 120 }} />}
                    {showUnitCol && <col style={{ width: '15%' }} />}
                    <col style={{ width: '16%' }} />
                    <col className="col-action" style={{ width: 60 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col" className="col-pick">
                        <label className="pick">
                          <input
                            type="checkbox"
                            aria-label={`Select all entries on ${dateLabel(day.date)}`}
                            checked={dayTicked === dayIds.length}
                            ref={(el) => {
                              if (el) el.indeterminate = dayTicked > 0 && dayTicked < dayIds.length;
                            }}
                            onChange={(ev) => toggle(dayIds, ev.target.checked)}
                          />
                          <span>#</span>
                        </label>
                      </th>
                      {dayFields.map((f) => (
                        <th key={f.id} scope="col">
                          {f.label}
                        </th>
                      ))}
                      {showSource && <th scope="col">Source</th>}
                      {showUnitCol && <th scope="col">Unit price</th>}
                      <th scope="col">Total</th>
                      <th scope="col" className="col-action">
                        <span className="sr-only">Delete</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {day.rows.map((e, i) => (
                      <tr key={e.id} className={selected.has(e.id) ? 'row--picked' : undefined}>
                        <td className="col-pick">
                          <label className="pick">
                            <input
                              type="checkbox"
                              aria-label={`Select entry ${i + 1}`}
                              checked={selected.has(e.id)}
                              onChange={(ev) => toggle([e.id], ev.target.checked)}
                            />
                            <span>{i + 1}</span>
                          </label>
                        </td>
                        {dayFields.map((f) =>
                          f.id === firstText?.id ? (
                            <th key={f.id} scope="row">
                              {cell(f, e.values[f.id])}
                            </th>
                          ) : (
                            <td key={f.id}>{cell(f, e.values[f.id])}</td>
                          ),
                        )}
                        {showSource && (
                          <td>
                            {sourceOf(e.source) ? (
                              <span className="src-pill" style={{ '--c': sourceOf(e.source)!.color } as CSSProperties}>
                                <i aria-hidden="true" />
                                {sourceOf(e.source)!.label}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                        )}
                        {showUnitCol && <td>{e.priceMode === 'unit' ? money(e.price) : '—'}</td>}
                        <td className="strong">{money(e.total)}</td>
                        <td className="col-action">
                          <button type="button" className="del-btn" aria-label="Delete this entry" onClick={() => onDelete(e)}>
                            <TrashIcon />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </section>
          );
        })}
      </main>

      {onboarding ? (
        <ImportDialog uid={user.uid} importer={importer} onboarding />
      ) : sheetsOpen ? (
        <ImportDialog uid={user.uid} importer={importer} onboarding={false} onClose={closeSheets} />
      ) : null}
    </div>
  );
}
