'use client';

import { dateLabel } from './format';
import { sourceOf, type Entry, type FieldDef } from './types';

type Day = { date: string; rows: Entry[]; total: number };

const BAD = /[\\/?*[\]:]/g;

/** "21 Nov 2026", unique and within Excel's 31-character sheet-name limit. */
function sheetName(date: string, taken: Set<string>) {
  const [y, m, d] = date.split('-').map(Number);
  const mon = new Date(Date.UTC(y, m - 1, d)).toLocaleString('en', { month: 'short', timeZone: 'UTC' });
  let name = `${d} ${mon} ${y}`.replace(BAD, ' ').slice(0, 31);
  for (let i = 2; taken.has(name); i++) name = `${d} ${mon} ${y} (${i})`.slice(0, 31);
  taken.add(name);
  return name;
}

/**
 * The ledger as an Excel file: an "All sales" sheet, then one sheet per date.
 * Every row carries its date; each sheet has only the columns that date has data in.
 */
export async function downloadExcel(days: Day[], fields: FieldDef[], fileName: string) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const head = (v: string) => ({ value: v, fontWeight: 'bold' as const, backgroundColor: '#E4F1EE' });
  const bold = (v: string | number) =>
    typeof v === 'number'
      ? { value: v, type: Number, fontWeight: 'bold' as const, format: '#,##0.##' }
      : { value: v, fontWeight: 'bold' as const };
  const num = (v: number) => ({ value: v, type: Number, format: '#,##0.##' });

  const build = (title: string, rows: Entry[]) => {
    const used = fields.filter((f) => rows.some((e) => (f.isQty ? e.qty !== 1 : (e.values[f.id] ?? '').trim() !== '')));
    const cols = used.length ? used : fields;
    const withSource = rows.some((e) => e.source);
    const withUnit = rows.some((e) => e.priceMode === 'unit');
    const header = [
      head('Date'),
      ...cols.map((f) => head(f.label)),
      ...(withSource ? [head('Source')] : []),
      ...(withUnit ? [head('Unit price')] : []),
      head('Total'),
    ];
    const data = rows.map((e) => [
      { value: dateLabel(e.date) },
      ...cols.map((f) => {
        const v = f.isQty ? String(e.qty) : (e.values[f.id] ?? '');
        return f.type === 'number' && v !== '' && !isNaN(Number(v)) ? num(Number(v)) : { value: v };
      }),
      ...(withSource ? [{ value: sourceOf(e.source)?.label ?? '' }] : []),
      ...(withUnit ? [e.priceMode === 'unit' ? num(e.price) : { value: '' }] : []),
      num(e.total),
    ]);
    const sum = rows.reduce((s, e) => s + e.total, 0);
    const blanks = header.length - 2;
    const footer = [bold('Total'), ...Array.from({ length: blanks }, () => null), bold(sum)];
    return {
      sheet: title,
      data: [header, ...data, footer],
      columns: [{ width: 18 }, ...cols.map((f) => ({ width: f.type === 'number' ? 10 : 22 })), ...(withSource ? [{ width: 12 }] : []), ...(withUnit ? [{ width: 12 }] : []), { width: 12 }],
      stickyRowsCount: 1,
    };
  };

  const taken = new Set<string>(['All sales']);
  const all = days.flatMap((d) => d.rows);
  const sheets = [build('All sales', all), ...days.map((d) => build(sheetName(d.date, taken), d.rows))];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await writeXlsxFile(sheets as any, { fontFamily: 'Calibri', fontSize: 11 }).toFile(fileName);
}
