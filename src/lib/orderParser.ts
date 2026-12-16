import { toLatinDigits } from './format';
import type { FieldDef, PriceMode } from './types';

/** One item read from a pasted order message. */
export type ParsedOrder = {
  /** value per field id (only the user's current fields) */
  values: Record<string, string>;
  qty: number;
  price: number;
  priceMode: PriceMode;
  total: number;
  /** "label: value" lines that fit no field, e.g. ফোন, ঠিকানা */
  extras: { label: string; value: string }[];
  /** no price or total was found */
  noPrice: boolean;
};

type Draft = {
  values: Record<string, string>;
  extras: { label: string; value: string }[];
  qty?: number;
  price?: number;
  total?: number;
  /** keys already filled, a repeat starts the next order */
  seen: Set<string>;
  /** holds product, quantity or price info (not only customer details) */
  item: boolean;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s।.:：\-–—•]+$/u, '')
    .replace(/^[\s\-–—•]+/u, '')
    .trim();

/** Words that mean the same thing in order messages. */
const GROUPS = {
  name: ['পণ্য', 'পণ্যের নাম', 'প্রোডাক্ট', 'প্রোডাক্টের নাম', 'প্রডাক্ট', 'আইটেম', 'মাল', 'product', 'product name', 'item', 'item name', 'products'],
  qty: ['পরিমাণ', 'পিস', 'কয় পিস', 'কত পিস', 'সংখ্যা', 'qty', 'quantity', 'pcs', 'pieces', 'piece', 'quantity (pcs)'],
  price: ['দাম', 'মূল্য', 'রেট', 'একক দাম', 'প্রতি পিস', 'প্রতি পিসের দাম', 'price', 'rate', 'unit price', 'per piece'],
  total: ['মোট', 'মোট দাম', 'মোট টাকা', 'টোটাল', 'বিল', 'total', 'amount', 'total price', 'grand total', 'subtotal', 'sub total'],
};

/** Labels a user may give their own fields, and what messages call them. */
const SAME = [
  ['সাইজ', 'size', 'মাপ'],
  ['রং', 'রঙ', 'কালার', 'color', 'colour'],
  ['কাস্টমার', 'কাস্টমারের নাম', 'ক্রেতা', 'ক্রেতার নাম', 'customer', 'customer name', 'নাম', 'name'],
  ['ফোন', 'মোবাইল', 'ফোন নম্বর', 'মোবাইল নম্বর', 'নম্বর', 'phone', 'mobile', 'contact', 'number'],
  ['ঠিকানা', 'address', 'ডেলিভারি ঠিকানা', 'delivery address'],
  ['ডেলিভারি চার্জ', 'ডেলিভারি', 'delivery charge', 'delivery', 'shipping'],
  ['নোট', 'note', 'notes', 'মন্তব্য', 'comment'],
  ['অর্ডার নম্বর', 'অর্ডার নং', 'order id', 'order no', 'order number', 'অর্ডার আইডি', 'order no.', 'order #'],
];

const inGroup = (key: string, g: readonly string[]) => g.includes(key);

const cleanNumbers = (s: string) => toLatinDigits(s).replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

const firstNumber = (s: string) => {
  const m = cleanNumbers(s).match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : undefined;
};

const KV = /^\s*(?:[-•*▪►✅🔹👉]\s*)?([^:：\n]{1,32}?)\s*[:：]\s*(.+?)\s*$/u;

function matchField(key: string, fields: FieldDef[]): FieldDef | undefined {
  const direct = fields.find((f) => norm(f.label) === key);
  if (direct) return direct;
  const group = SAME.find((g) => inGroup(key, g));
  return group ? fields.find((f) => inGroup(norm(f.label), group)) : undefined;
}

const LIST_MARK = /^\s*(?:[-–•*▪►✅🔹👉📦🛒]+\s*|\d{1,2}\s*[.)।]\s+)/u;

/** "কটন থ্রি-পিস 2 পিস 1250 টাকা", "Saree x2 = 2400", "1. ওড়না - 450" */
function parseFreeLine(raw: string) {
  let s = ' ' + cleanNumbers(raw).replace(LIST_MARK, '') + ' ';
  const take = (re: RegExp) => {
    const m = s.match(re);
    if (!m) return undefined;
    s = s.replace(m[0], ' ');
    return Number(m[1]);
  };
  const total =
    take(/(?:মোট|টোটাল|total)\s*[:=]?\s*(?:৳|tk\.?|টাকা)?\s*(\d+(?:\.\d+)?)/iu) ??
    take(/=\s*(?:৳|tk\.?)?\s*(\d+(?:\.\d+)?)/iu);
  let qty =
    take(/(?<=^|[\s\d(])[x×✕*]\s*(\d+)(?![\d.])/iu) ??
    take(/(\d+)\s*(?:pcs|pc|pieces|piece|ps|পিস|টি|টা|খানা|সেট|জোড়া|জোড়া)(?=[\s,.;:)/]|$)/iu) ??
    take(/(?:qty|পরিমাণ)\s*[:=]?\s*(\d+)/iu);
  let price =
    take(/(?:৳|tk\.?|taka|টাকা|দাম|রেট|price|rate|@)\s*[:=]?\s*(\d+(?:\.\d+)?)/iu) ??
    take(/(\d+(?:\.\d+)?)\s*(?:৳|tk\.?|taka|টাকা|\/-|bdt)/iu);

  // Bare numbers left over: "ওড়না 2 450" → 2 pieces, 450 each.
  const bare = [...s.matchAll(/(?<![\p{L}\p{M}\d.\-/])(\d+(?:\.\d+)?)(?![\p{L}\p{M}\d])/gu)];
  const used: string[] = [];
  const nums = bare.map((m) => Number(m[1]));
  if (qty === undefined && price === undefined && total === undefined) {
    if (nums.length >= 2 && Number.isInteger(nums[0]) && nums[0] > 0 && nums[0] < 1000) {
      qty = nums[0];
      price = nums[nums.length - 1];
      used.push(bare[0][0], bare[bare.length - 1][0]);
    } else if (nums.length >= 1) {
      price = nums[nums.length - 1];
      used.push(bare[bare.length - 1][0]);
    }
  } else if (price === undefined && total === undefined && nums.length) {
    price = nums[nums.length - 1];
    used.push(bare[bare.length - 1][0]);
  } else if (qty === undefined && nums.length && Number.isInteger(nums[0]) && nums[0] > 0 && nums[0] < 1000) {
    qty = nums[0];
    used.push(bare[0][0]);
  }
  for (const u of used) s = s.replace(new RegExp(`(?<![\\d.])${u.replace('.', '\\.')}(?![\\d.])`), ' ');

  const name = s
    .replace(/৳|(?:tk|taka|bdt|টাকা)(?=[\s.,]|$)|\/-/giu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—,:;|/=+*•.()]+|[\s\-–—,:;|/=+*•.(]+$/gu, '')
    .trim();
  return { name, qty, price, total };
}

const isPrice = (k: string) => inGroup(k, GROUPS.price) || /^দাম|price/.test(k);
const isTotal = (k: string) => inGroup(k, GROUPS.total) || /^মোট|total/.test(k);

/**
 * Read a pasted order message (Telegram, Facebook, a website's order mail…) into items.
 * Customer lines (নাম, ফোন, ঠিকানা) are shared by every item in the same message.
 */
export function parseOrders(text: string, fields: FieldDef[]): ParsedOrder[] {
  const nameField = fields.find((f) => f.id === 'name') ?? fields.find((f) => f.type === 'text');
  const qtyField = fields.find((f) => f.isQty);
  const lines = text.replace(/\r/g, '').split('\n');

  const kvDrafts: Draft[] = [];
  const freeItems: Draft[] = [];
  const nameOnly: string[] = [];
  const newDraft = (): Draft => ({ values: {}, extras: [], seen: new Set(), item: false });
  let cur = newDraft();
  const flush = () => {
    if (cur.seen.size) kvDrafts.push(cur);
    cur = newDraft();
  };

  for (const line of lines) {
    const raw = line.trim();
    if (!raw) continue;
    if (/^[-=_~*]{3,}$/.test(raw)) {
      flush();
      continue;
    }
    const kv = raw.match(KV);
    if (kv && !/^\/\//.test(kv[2]) && !/\d/.test(kv[1])) {
      const key = norm(kv[1]);
      const value = kv[2].trim();
      if (!key || !value) continue;
      // Customer "নাম" is the product name only when the user has no customer field
      // and the message has no product line of its own; decided below.
      let target: string;
      let field: FieldDef | undefined;
      if (inGroup(key, GROUPS.name)) {
        target = 'name';
      } else if (inGroup(key, GROUPS.qty)) {
        target = 'qty';
      } else if (isTotal(key)) {
        target = 'total';
      } else if (isPrice(key)) {
        target = 'price';
      } else if ((field = matchField(key, fields))) {
        target = 'f:' + field.id;
      } else {
        target = 'x:' + key;
      }
      if (cur.seen.has(target)) flush();
      cur.seen.add(target);
      if (target === 'name') {
        cur.item = true;
        if (nameField) cur.values[nameField.id] = value;
        else cur.extras.push({ label: kv[1].trim(), value });
      } else if (target === 'qty') {
        cur.item = true;
        cur.qty = firstNumber(value);
      } else if (target === 'price') {
        cur.item = true;
        cur.price = firstNumber(value);
      } else if (target === 'total') {
        cur.item = true;
        cur.total = firstNumber(value);
      } else if (field) {
        if (field.isQty) {
          cur.item = true;
          cur.qty = firstNumber(value);
        } else {
          cur.values[field.id] = field.type === 'number' ? String(firstNumber(value) ?? '') : value;
        }
      } else {
        cur.extras.push({ label: kv[1].trim().replace(/[*_]+/g, ''), value });
      }
      continue;
    }
    // Order numbers and phone numbers are details, not prices.
    const latin = cleanNumbers(raw);
    const orderNo = latin.match(/^(?:order|অর্ডার)\s*(?:no\.?|id|নং|নম্বর|number)?\s*[#:：-]?\s*#?\s*([\w-]*\d[\w-]*)\s*$/iu);
    const phone = latin.match(/^(?:\+?88)?01[3-9]\d{2}[-\s]?\d{6}$/);
    if (orderNo || phone) {
      const d = newDraft();
      d.extras.push(orderNo ? { label: 'Order no.', value: orderNo[1] } : { label: 'Phone', value: raw });
      d.seen.add('x:' + d.extras[0].label);
      kvDrafts.push(d);
      continue;
    }
    const p = parseFreeLine(raw);
    if (p.qty === undefined && p.price === undefined && p.total === undefined) {
      if (p.name) nameOnly.push(p.name);
      continue;
    }
    const d = newDraft();
    d.item = true;
    if (p.name && nameField) d.values[nameField.id] = p.name;
    d.qty = p.qty;
    d.price = p.price;
    d.total = p.total;
    freeItems.push(d);
  }
  flush();

  let items: Draft[];
  const shared = newDraft();
  const share = (from: Draft) => {
    Object.assign(shared.values, from.values);
    shared.extras.push(...from.extras);
  };
  if (freeItems.length) {
    // Customer details from every "label: value" line go on each item. A lone
    // "মোট: 2500" under several item lines is the message total, not an item.
    const nameId = nameField?.id ?? '';
    for (const d of kvDrafts) {
      const { [nameId]: _n, ...rest } = d.values;
      Object.assign(shared.values, rest);
      shared.extras.push(...d.extras);
    }
    items = [...freeItems, ...kvDrafts.filter((d) => d.item && (d.values[nameId] || d.qty || d.price))];
  } else {
    kvDrafts.filter((d) => !d.item).forEach(share);
    items = kvDrafts.filter((d) => d.item);
    if (!items.length && nameOnly.length) {
      items = nameOnly.map((n) => {
        const d = newDraft();
        if (nameField) d.values[nameField.id] = n;
        return d;
      });
    }
  }

  return items.map((d) => {
    const values = { ...shared.values, ...d.values };
    const seenExtra = new Set<string>();
    const extras = [...shared.extras, ...d.extras].filter((e) => {
      const k = norm(e.label);
      if (seenExtra.has(k)) return false;
      seenExtra.add(k);
      return true;
    });
    const qty = d.qty && d.qty > 0 ? d.qty : 1;
    if (qtyField) values[qtyField.id] = String(qty);
    let priceMode: PriceMode = 'unit';
    let price = 0;
    let total = 0;
    const noPrice = d.price === undefined && d.total === undefined;
    if (d.price !== undefined) {
      price = d.price;
      total = price * qty;
    } else if (d.total !== undefined) {
      priceMode = 'total';
      price = d.total;
      total = d.total;
    }
    return { values, qty, price, priceMode, total: Math.round(total * 100) / 100, extras, noPrice };
  });
}
