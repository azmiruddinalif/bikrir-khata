const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Number for display: 4500 -> "4,500" */
export const nf = (v: string | number) =>
  typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v;

/** ১২৩ -> 123 (pasted messages and sheets may use Bangla digits) */
export const toLatinDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

/** 4500 -> ৳4,500 */
export const money = (n: number) => '৳' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Local date as YYYY-MM-DD */
export function todayISO(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** YYYY-MM-DD shifted by whole days */
export function addDays(iso: string, days: number) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return todayISO(d);
}

/** 2026-12-16 -> 16 December 2026 */
export function dateLabel(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

export function weekday(iso: string) {
  return WEEKDAYS[new Date(iso + 'T00:00:00').getDay()];
}

/** "3 entries", "1 entry" */
export const plural = (n: number, one: string, many = one + 's') => `${nf(n)} ${n === 1 ? one : many}`;

/** 2026-12-16 -> "December 2026" */
export const monthName = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
