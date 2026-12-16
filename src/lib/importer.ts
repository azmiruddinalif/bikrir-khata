'use client';

import { toLatinDigits, todayISO } from './format';

const MONTHS_BN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
import type { Entry, FieldDef, NewEntry } from './types';

type Cell = string | number | boolean | Date | null | undefined;
type Row = Cell[];

const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Header words that give a column a special role. Every other column is kept as it is. */
const ROLE_WORDS = {
  date: ['তারিখ', 'date', 'day', 'দিন', 'order date'],
  qty: ['পরিমাণ', 'সংখ্যা', 'পিস', 'qty', 'quantity', 'pcs', 'piece', 'pieces'],
  price: ['দাম', 'মূল্য', 'রেট', 'একক দাম', 'price', 'rate', 'unit price', 'per piece'],
  total: ['মোট', 'টাকা', 'total', 'amount', 'subtotal', 'sub total', 'due', 'cod', 'bill', 'বিল', 'বাকি', 'taka', 'tk', 'payable', 'collect', 'collectable', 'cash'],
} as const;
type Role = keyof typeof ROLE_WORDS;

const norm = (c: Cell) =>
  c == null ? '' : toLatinDigits(String(c)).trim().toLowerCase().replace(/\s+/g, ' ');

function toNumber(c: Cell): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? c : null;
  if (c == null || typeof c === 'boolean' || c instanceof Date) return null;
  const s = toLatinDigits(String(c)).replace(/[৳,\s]|tk|taka|টাকা/gi, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};

/** Turns any date-looking cell into YYYY-MM-DD, or null. */
export function toISODate(c: Cell, allowSerial = false, year?: number): string | null {
  if (c instanceof Date) {
    if (isNaN(c.getTime())) return null;
    // xlsx dates arrive as UTC midnight
    return iso(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
  }
  if (typeof c === 'number') {
    if (allowSerial && c > 30000 && c < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c) * 86400000);
      return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    return null;
  }
  if (typeof c !== 'string') return null;
  const s = toLatinDigits(c).trim().toLowerCase();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  // DD/MM/YYYY as used in Bangladesh; MM/DD/YYYY only when the day can't be a month.
  if (m) return +m[2] > 12 && +m[1] <= 12 ? iso(+m[3], +m[1], +m[2]) : iso(+m[3], +m[2], +m[1]);
  // "16 December 2026", "16 ডিসেম্বর ২০২৬", "16-Dec-26"
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]+([^\s\-/.,\d]+)[\s\-/.,]+(\d{2,4})/);
  if (m) {
    const mon = monthIndex(m[2]);
    if (mon) return iso(+m[3], mon, +m[1]);
  }
  // "December 16, 2026"
  m = s.match(/^([^\s\d,]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) {
    const mon = monthIndex(m[1]);
    if (mon) return iso(+m[3], mon, +m[2]);
  }
  if (year) {
    // No year written: "21 Nov", "21November", "22Nov", "21-Nov", "Nov 21", "21/11"
    m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]*([^\s\-/.,\d]{3,})\.?$/);
    if (m) {
      const mon = monthIndex(m[2]);
      if (mon) return iso(year, mon, +m[1]);
    }
    m = s.match(/^([^\s\-/.,\d]{3,})[\s\-/.,]*(\d{1,2})(?:st|nd|rd|th)?$/);
    if (m) {
      const mon = monthIndex(m[1]);
      if (mon) return iso(year, mon, +m[2]);
    }
    m = s.match(/^(\d{1,2})[/.](\d{1,2})$/);
    if (m) return iso(year, +m[2], +m[1]);
  }
  return null;
}

function monthIndex(word: string) {
  const en = EN_MONTHS.findIndex((x) => word.startsWith(x));
  if (en >= 0) return en + 1;
  const b = MONTHS_BN.findIndex((x) => word.startsWith(x.slice(0, 3)));
  return b >= 0 ? b + 1 : 0;
}

/** One sheet column that becomes a ledger field. */
export type ImportColumn = { label: string; isQty?: boolean };

/** Rows of a sheet with values keyed by the column's label, plus the columns in sheet order. */
export type ImportResult = { columns: ImportColumn[]; rows: NewEntry[] };

const filledCells = (row: Row) => (row ?? []).filter((c) => c != null && String(c).trim() !== '');
const isTextCell = (c: Cell) => typeof c === 'string' && c.trim() !== '' && toNumber(c) == null && !toISODate(c);

function roleOf(label: string): Role | null {
  const v = norm(label);
  for (const r of ['date', 'qty', 'price', 'total'] as Role[]) {
    if ((ROLE_WORDS[r] as readonly string[]).some((w) => v === w || v.startsWith(w + ' ') || v.endsWith(' ' + w)))
      return r;
  }
  return null;
}

/** The header row: the first row (of the top 15) with two or more text cells. */
function findHeaderRow(rows: Row[]) {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const row = rows[r] ?? [];
    const text = row.filter(isTextCell).length;
    if (text >= 2 && text >= filledCells(row).length * 0.6) return r;
  }
  return -1;
}

const colName = (i: number) => 'Column ' + (i < 26 ? String.fromCharCode(65 + i) : i + 1);

/** A cell as the sheet shows it. Phone numbers that lost their leading 0 get it back. */
function cellText(c: Cell): string {
  if (c == null) return '';
  if (c instanceof Date) return toISODate(c) ?? '';
  const t = String(c).trim();
  return /^1[3-9]\d{8}$/.test(t) ? '0' + t : t;
}

/**
 * Reads one sheet just as it is: each column keeps its header name. Date, quantity and
 * price/amount columns are recognised; a row that is only a date sets the date for the rows below.
 */
export function rowsToImport(rows: Row[], tabTitle = ''): ImportResult {
  // Dates written without a year ("21 Nov") take it from the tab name ("November 2026"),
  // else from the last full date above, else this year (last year if that would be in the future).
  const titleYear = Number(toLatinDigits(tabTitle).match(/\b(19|20)\d{2}\b/)?.[0]) || 0;
  let lastYear = titleYear;
  const thisYear = Number(todayISO().slice(0, 4));
  const readDate = (c: Cell, serial: boolean) => {
    const full = toISODate(c, serial);
    if (full) {
      lastYear = Number(full.slice(0, 4));
      return full;
    }
    const y = lastYear || thisYear;
    const d = toISODate(c, false, y);
    if (d && !lastYear && d > todayISO()) return toISODate(c, false, y - 1);
    return d;
  };
  const h = findHeaderRow(rows);
  const width = Math.max(0, ...rows.map((r) => (r ? r.length : 0)));
  const labels: string[] = [];
  for (let i = 0; i < width; i++) {
    const raw = h >= 0 ? cellText(rows[h]?.[i]).replace(/\s+/g, ' ').trim() : '';
    labels.push(raw || colName(i));
  }
  const body = rows.slice(h + 1);
  const used = (i: number) => body.some((r) => r && r[i] != null && String(r[i]).trim() !== '');

  const role: (Role | null)[] = labels.map((l, i) => (h >= 0 && rows[h]?.[i] != null ? roleOf(l) : null));
  // Without a date header, a column where most cells are dates is the date column.
  if (!role.includes('date')) {
    for (let i = 0; i < width; i++) {
      const vals = body.map((r) => r?.[i]).filter((c) => c != null && String(c).trim() !== '');
      if (vals.length >= 2 && vals.filter((c) => toISODate(c, true, thisYear)).length >= vals.length * 0.7) {
        role[i] = 'date';
        break;
      }
    }
  }
  const dateCol = role.indexOf('date');
  const qtyCol = role.indexOf('qty');
  const priceCol = role.indexOf('price');
  const totalCol = role.indexOf('total');

  const fieldCols: number[] = [];
  for (let i = 0; i < width; i++) {
    if (i === dateCol || i === priceCol || i === totalCol) continue;
    if (used(i) || (h >= 0 && cellText(rows[h]?.[i]))) fieldCols.push(i);
  }
  const columns: ImportColumn[] = fieldCols.map((i) => (i === qtyCol ? { label: labels[i], isQty: true } : { label: labels[i] }));
  // A price column with words in it ("Paid") also shows as a column, so those words aren't lost.
  for (const i of [priceCol, totalCol])
    if (i >= 0 && body.some((r) => r && cellText(r[i]) && toNumber(r[i]) == null)) columns.push({ label: labels[i] });

  const out: NewEntry[] = [];
  let currentDate: string | null = null;
  for (const row of body) {
    const filled = filledCells(row);
    if (!filled.length) continue;
    // A row that is only a date (e.g. a highlighted "16 December" row).
    if (filled.length === 1) {
      // A lone number is a date only in the date column (else it's more likely a total).
      const at = (row ?? []).findIndex((c) => c != null && String(c).trim() !== '');
      const d = readDate(filled[0], at === dateCol || (dateCol < 0 && at === 0));
      if (d) {
        currentDate = d;
        continue;
      }
    }
    const first = norm(filled[0]);
    if (/^(মোট|সর্বমোট|total|grand total|sub ?total)\b/.test(first) && filled.length <= 3) continue;
    let rowDate: string | null = null;
    if (dateCol >= 0) {
      rowDate = readDate(row[dateCol], true);
      if (rowDate) currentDate = rowDate;
    }
    const values: Record<string, string> = {};
    for (const i of fieldCols) {
      const v = cellText(row[i]);
      if (v) values[labels[i]] = v;
    }
    const q = qtyCol >= 0 ? toNumber(row[qtyCol]) : null;
    const qty = q && q > 0 ? q : 1;
    const unit = priceCol >= 0 ? toNumber(row[priceCol]) : null;
    const total = totalCol >= 0 ? toNumber(row[totalCol]) : null;
    if (!Object.keys(values).length && unit == null && total == null) continue;
    if (qtyCol >= 0) values[labels[qtyCol]] = String(qty);

    const round = (n: number) => Math.round(n * 100) / 100;
    let entry: NewEntry;
    // Words in a price column ("Paid", "Free") are kept as they are.
    for (const i of [priceCol, totalCol]) {
      if (i < 0) continue;
      const v = cellText(row[i]);
      if (v && toNumber(row[i]) == null) values[labels[i]] = v;
    }
    if (unit != null && qtyCol >= 0) {
      entry = { date: '', values, qty, price: round(unit), priceMode: 'unit', total: round(total ?? unit * qty) };
    } else {
      const t = total ?? unit ?? 0;
      entry = { date: '', values, qty, price: round(t), priceMode: 'total', total: round(t) };
    }
    entry.date = rowDate ?? currentDate ?? todayISO();
    out.push(entry);
  }
  return { columns, rows: out };
}

/** Joins several tabs: same-named columns share a field. */
function mergeResults(list: ImportResult[]): ImportResult {
  const columns: ImportColumn[] = [];
  for (const r of list)
    for (const c of r.columns)
      if (!columns.some((x) => x.label.toLowerCase() === c.label.toLowerCase())) columns.push(c);
  return { columns, rows: list.flatMap((r) => r.rows) };
}

function parseCsv(text: string): Row[] {
  const rows: Row[] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Every tab of a Google Sheet, columns kept as they are. */
export function sheetsToImport(tabs: { title: string; values: Row[] }[]): ImportResult {
  return mergeResults(tabs.filter((t) => t.values.length).map((t) => rowsToImport(t.values, t.title)));
}

const entryKey = (e: NewEntry) => {
  const vals = Object.values(e.values)
    .map((v) => String(v).trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('|');
  return `${e.date}|${vals}|${e.total}`;
};

/** Entries not already in the ledger (same date, same details, same total), so a re-import adds no duplicates. */
export function onlyNew(incoming: NewEntry[], existing: NewEntry[]) {
  const counts = new Map<string, number>();
  for (const e of existing) counts.set(entryKey(e), (counts.get(entryKey(e)) ?? 0) + 1);
  return incoming.filter((e) => {
    const n = counts.get(entryKey(e)) ?? 0;
    if (n > 0) {
      counts.set(entryKey(e), n - 1);
      return false;
    }
    return true;
  });
}

/** Reads an .xlsx or .csv file (every sheet), columns kept as they are. */
export async function readLedgerFile(file: File): Promise<ImportResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || file.type === 'text/csv') {
    const text = (await file.text()).replace(/^﻿/, '');
    return rowsToImport(parseCsv(text));
  }
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const sheets = await readXlsxFile(file);
  return mergeResults(sheets.map((s) => rowsToImport(s.data as Row[], s.sheet)));
}

/**
 * The ledger's fields after an import: the sheet's columns, in sheet order and with their names
 * (a field with the same name is reused), then the user's other fields that already hold data.
 * Entry values are moved from column names to field ids.
 */
export function planImport(result: ImportResult, fields: FieldDef[], existing: Entry[]) {
  const sheetFields: FieldDef[] = [];
  const idOf = new Map<string, string>();
  for (const c of result.columns) {
    const same = fields.find((f) => f.label.trim().toLowerCase() === c.label.trim().toLowerCase());
    const f: FieldDef = same
      ? { ...same, ...(c.isQty ? { isQty: true } : {}) }
      : {
          id: 's_' + Math.random().toString(36).slice(2, 9),
          label: c.label,
          type: c.isQty ? 'number' : 'text',
          ...(c.isQty ? { isQty: true } : {}),
        };
    sheetFields.push(f);
    idOf.set(c.label, f.id);
  }
  const hasQty = sheetFields.some((f) => f.isQty);
  const hasData = (f: FieldDef) =>
    existing.some((e) => (f.isQty ? e.qty > 1 : (e.values?.[f.id] ?? '').trim() !== ''));
  const kept = fields
    .filter((f) => !sheetFields.some((x) => x.id === f.id) && hasData(f))
    .map((f) => (hasQty && f.isQty ? (({ isQty: _q, ...rest }) => rest)(f) : f));
  const rows = result.rows.map((e) => {
    const values: Record<string, string> = {};
    for (const [label, v] of Object.entries(e.values)) {
      const id = idOf.get(label);
      if (id) values[id] = v;
    }
    return { ...e, values };
  });
  return { fields: [...sheetFields, ...kept], rows };
}
