/** A column in the user's ledger (e.g. Product, Size, Color). Date and price are always there. */
export type FieldDef = {
  id: string;
  label: string;
  type: 'text' | 'number';
  /** this number field is the piece count: total = price × this */
  isQty?: boolean;
};

/** Is the price typed per piece (total = price × quantity) or as the line total? */
export type PriceMode = 'unit' | 'total';

export const DEFAULT_FIELDS: FieldDef[] = [
  { id: 'customer', label: 'Customer name', type: 'text' },
  { id: 'name', label: 'Product', type: 'text' },
  { id: 'qty', label: 'Quantity', type: 'number', isQty: true },
  { id: 'address', label: 'Address', type: 'text' },
];

/** Bump when DEFAULT_FIELDS gains fields that saved ledgers should get once. */
export const FIELDS_VERSION = 3;

/** Every sale needs these two, so they can't be removed. */
export const LOCKED_FIELDS = ['name', 'qty'];

/**
 * Bring a saved ledger up to the defaults: Customer name, Product, Quantity first and
 * Address after the user's own fields. A field the user already made for customer or
 * address is reused, so old values keep showing.
 */
export function upgradeFields(fields: FieldDef[]): FieldDef[] {
  const find = (id: string, labels: string[]) =>
    fields.find((f) => f.id === id || labels.includes(f.label.trim().toLowerCase()));
  const customer =
    find('customer', ['customer name', 'customer', 'কাস্টমার', 'কাস্টমারের নাম', 'ক্রেতা', 'ক্রেতার নাম']) ?? DEFAULT_FIELDS[0];
  const address = find('address', ['address', 'ঠিকানা', 'delivery address']) ?? DEFAULT_FIELDS[3];
  const product = fields.find((f) => f.id === 'name') ?? DEFAULT_FIELDS[1];
  const qty = fields.find((f) => f.id === 'qty') ?? fields.find((f) => f.isQty) ?? DEFAULT_FIELDS[2];
  const core = [customer, product, qty];
  const rest = fields.filter((f) => !core.includes(f) && f !== address).map((f) => (f.isQty ? { ...f, isQty: undefined } : f));
  return [...core, ...rest, address].map((f) => {
    const { isQty, ...plain } = f;
    return isQty ? f : (plain as FieldDef);
  });
}

export type Entry = {
  id: string;
  /** YYYY-MM-DD in local time */
  date: string;
  /** value per field id */
  values: Record<string, string>;
  /** piece count used for the total (1 when there is no quantity field) */
  qty: number;
  /** the price the user typed */
  price: number;
  priceMode: PriceMode;
  total: number;
  /** where the order came from, one of SOURCES ids */
  source?: string;
  /** ms since epoch, keeps rows in the order they were typed */
  createdAt: number;
};

export type NewEntry = Omit<Entry, 'id' | 'createdAt'>;

export type ImportSource = 'excel' | 'sheets';

export type Profile = {
  /** the first-login import step has been done or skipped */
  onboarded: boolean;
  importedCount: number;
  importSource?: ImportSource;
  bannerDismissed: boolean;
  fields?: FieldDef[];
  /** FIELDS_VERSION the saved fields were last upgraded to */
  fieldsVersion?: number;
  priceMode?: PriceMode;
  /** the order source picked last, kept between devices */
  lastSource?: string;
};

export type AppUser = {
  uid: string;
  name: string;
  email: string | null;
  photoURL: string | null;
};

/** Older entries were { name, qty, price }; bring any stored shape to the current one. */
export function normalizeEntry(id: string, raw: Record<string, unknown>): Entry {
  const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || d);
  const values: Record<string, string> =
    raw.values && typeof raw.values === 'object' ? { ...(raw.values as Record<string, string>) } : {};
  if (typeof raw.name === 'string' && values.name === undefined) values.name = raw.name;
  if (raw.qty !== undefined && values.qty === undefined) values.qty = String(raw.qty);
  const qty = num(raw.qty, 1) || 1;
  const price = num(raw.price);
  const priceMode: PriceMode = raw.priceMode === 'total' ? 'total' : 'unit';
  const total = raw.total !== undefined ? num(raw.total) : priceMode === 'unit' ? qty * price : price;
  return {
    id,
    date: String(raw.date ?? ''),
    values,
    qty,
    price,
    priceMode,
    total,
    createdAt: num(raw.createdAt),
    ...(typeof raw.source === 'string' && raw.source ? { source: raw.source } : {}),
  };
}

/** Line total for what the user typed. */
export function lineTotal(price: number, qty: number, mode: PriceMode) {
  return mode === 'unit' ? price * (qty || 1) : price;
}

/** Where orders come from. Colors only tint a small dot. */
export const SOURCES = [
  { id: 'telegram', label: 'Telegram', color: '#229ED9' },
  { id: 'facebook', label: 'Facebook', color: '#1877F2' },
  { id: 'whatsapp', label: 'WhatsApp', color: '#1FA855' },
  { id: 'website', label: 'Website', color: '#7A4FD6' },
  { id: 'shop', label: 'In store', color: '#B7791F' },
  { id: 'other', label: 'Other', color: '#6B7280' },
] as const;

export const sourceOf = (id?: string) => SOURCES.find((s) => s.id === id);

/** Ledgers made before the app was in English keep Bangla names for the two default fields. */
const OLD_DEFAULT_LABELS: Record<string, string> = { 'পণ্যের নাম': 'Product', 'পরিমাণ': 'Quantity' };
export const displayFields = (fields: FieldDef[]) =>
  fields.map((f) => (OLD_DEFAULT_LABELS[f.label] && (f.id === 'name' || f.id === 'qty') ? { ...f, label: OLD_DEFAULT_LABELS[f.label] } : f));
