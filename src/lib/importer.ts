'use client';

import { toLatinDigits, todayISO } from './format';

const MONTHS_BN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
import type { NewEntry } from './types';

type Cell = string | number | boolean | Date | null | undefined;
type Row = Cell[];

const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const HEADERS = {
  date: ['তারিখ', 'date', 'day', 'দিন'],
  name: ['পণ্য', 'পণ্যের নাম', 'নাম', 'বিবরণ', 'আইটেম', 'product', 'item', 'name', 'description', 'particular'],
  qty: ['পরিমাণ', 'সংখ্যা', 'পিস', 'qty', 'quantity', 'pcs', 'piece', 'unit'],
  price: ['দাম', 'মূল্য', 'রেট', 'একক', 'price', 'rate', 'unit price'],
  total: ['মোট', 'টাকা', 'total', 'amount', 'subtotal'],
} as const;
type Field = keyof typeof HEADERS;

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
export function toISODate(c: Cell, allowSerial = false): string | null {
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
  return null;
}

function monthIndex(word: string) {
  const en = EN_MONTHS.findIndex((x) => word.startsWith(x));
  if (en >= 0) return en + 1;
  const b = MONTHS_BN.findIndex((x) => word.startsWith(x.slice(0, 3)));
  return b >= 0 ? b + 1 : 0;
}

function findHeader(rows: Row[]) {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const cols: Partial<Record<Field, number>> = {};
    rows[r].forEach((cell, i) => {
      const v = norm(cell);
      if (!v) return;
      (Object.keys(HEADERS) as Field[]).forEach((f) => {
        if (cols[f] === undefined && HEADERS[f].some((h) => v === h || v.startsWith(h))) cols[f] = i;
      });
    });
    if (cols.name !== undefined && (cols.price !== undefined || cols.total !== undefined)) {
      return { row: r, cols };
    }
  }
  return null;
}

/** Reads rows of one sheet into entries. Handles a date column or date heading rows. */
export function rowsToEntries(rows: Row[]): NewEntry[] {
  const header = findHeader(rows);
  const cols = header?.cols ?? { date: 0, name: 1, qty: 2, price: 3, total: 4 };
  const start = header ? header.row + 1 : 0;
  const out: NewEntry[] = [];
  let currentDate: string | null = null;

  for (let r = start; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => c == null || String(c).trim() === '')) continue;

    const dateCell = cols.date !== undefined ? toISODate(row[cols.date], true) : null;
    const nameRaw = cols.name !== undefined ? row[cols.name] : null;
    const name = nameRaw == null ? '' : String(nameRaw).trim();

    // A row that is only a date (e.g. a highlighted "16 December" row) sets the date for the rows below.
    const filled = row.filter((c) => c != null && String(c).trim() !== '');
    if (filled.length === 1) {
      // no serial numbers here: a lone 45000 is more likely a total than a date
      const d = toISODate(filled[0]);
      if (d) {
        currentDate = d;
        continue;
      }
    }
    if (dateCell) currentDate = dateCell;
    if (!name || toISODate(name) || /^(মোট|total|সর্বমোট|grand total)/i.test(name)) continue;

    let qty = cols.qty !== undefined ? toNumber(row[cols.qty]) : null;
    let price = cols.price !== undefined ? toNumber(row[cols.price]) : null;
    const total = cols.total !== undefined ? toNumber(row[cols.total]) : null;
    if (!qty || qty <= 0) qty = 1;
    if (price == null && total != null) price = total / qty;
    if (price == null || price < 0) continue;

    const p = Math.round(price * 100) / 100;
    out.push({
      date: currentDate ?? todayISO(),
      values: { name, qty: String(qty) },
      qty,
      price: p,
      priceMode: 'unit',
      total: Math.round(p * qty * 100) / 100,
    });
  }
  return out;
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

/** Every tab of a Google Sheet into ledger entries. */
export function sheetsToEntries(tabs: Row[][]): NewEntry[] {
  return tabs.flatMap((rows) => rowsToEntries(rows));
}

/** Entries not already in the ledger (same date, product, qty and price), so a re-import adds no duplicates. */
export function onlyNew(incoming: NewEntry[], existing: NewEntry[]) {
  const key = (e: NewEntry) =>
    `${e.date}|${(e.values.name ?? '').trim().toLowerCase()}|${e.qty}|${e.total}`;
  const counts = new Map<string, number>();
  for (const e of existing) counts.set(key(e), (counts.get(key(e)) ?? 0) + 1);
  return incoming.filter((e) => {
    const n = counts.get(key(e)) ?? 0;
    if (n > 0) {
      counts.set(key(e), n - 1);
      return false;
    }
    return true;
  });
}

/** Reads an .xlsx or .csv file (every sheet) into ledger entries. */
export async function readLedgerFile(file: File): Promise<NewEntry[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || file.type === 'text/csv') {
    const text = (await file.text()).replace(/^﻿/, '');
    return rowsToEntries(parseCsv(text));
  }
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const sheets = await readXlsxFile(file);
  return sheets.flatMap((s) => rowsToEntries(s.data as Row[]));
}
