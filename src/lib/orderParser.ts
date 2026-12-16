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
  /** the ledger has a Product field but the message named no product */
  noProduct: boolean;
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
  const product = fields.find((f) => f.id === 'name');
  const orders = parseContactOrders(text, fields) ?? parseItems(text, fields);
  return orders.map((o) => ({ ...o, noProduct: Boolean(product && !(o.values[product.id] ?? '').trim()) }));
}

/* ---------- Courier-style notes: name / address / phone / "Due 870 tk" ---------- */

const PHONE_LINE =
  /^(?:(?:phone|mobile|cell|contact|ফোন|মোবাইল|নম্বর|নাম্বার)\s*(?:no\.?|নং)?\s*[:：=-]?\s*)?((?:\+?88)?01[3-9]\d{2}[-\s]?\d{3}[-\s]?\d{3})\s*$/iu;
const AMOUNT_LINE =
  /^(?:(?:due|cod|c\.o\.d|total|bill|amount|payable|collectable|collect|cash|price|tk|taka|bdt|মোট|বাকি|দাম|টাকা|বিল|কালেক্ট|ক্যাশ)\s*)+[:：=-]?\s*(?:৳|tk\.?|টাকা)?\s*(\d+(?:\.\d+)?)\s*(?:৳|tk\.?|taka|bdt|টাকা|\/-)?\s*(?:only|মাত্র)?\s*$|^(?:৳|tk\.?)?\s*(\d+(?:\.\d+)?)\s*(?:৳|tk\.?|taka|bdt|টাকা|\/-)\s*(?:due|cod|only|মাত্র|বাকি)?\s*$/iu;
const ADDRESS_WORDS =
  /(বাজার|রোড|সড়ক|বাড়ি|বাসা|বিল্ডিং|তলা|ফ্ল্যাট|গ্রাম|থানা|উপজেলা|জেলা|পোস্ট|মোড়|লেন|ব্লক|সেক্টর|হাউজ|কলোনি|মহল্লা|ঢাকা|চট্টগ্রাম|বরিশাল|খুলনা|রাজশাহী|সিলেট|রংপুর|ময়মনসিংহ|কুমিল্লা|গাজীপুর|নারায়ণগঞ্জ|\b(?:road|rd|house|flat|floor|block|sector|lane|village|thana|upazila|district|bazar|market|street|avenue|dhaka|chittagong|chattogram|barishal|barisal|khulna|rajshahi|sylhet|rangpur|mymensingh|comilla|cumilla|gazipur|narayanganj)\b)/iu;
const ITEM_MARK = /(?<=^|[\s\d])[x×]\s*\d|\d\s*(?:pcs|pc|pieces|piece|পিস|টি|টা|সেট)(?=[\s,.;:)]|$)/iu;

const isAddress = (l: string) => ADDRESS_WORDS.test(l) || (l.match(/[,،]/g)?.length ?? 0) >= 2;
const isPhone = (l: string) => PHONE_LINE.test(cleanNumbers(l));

/**
 * "সুমি / ঠিকানা / 01312767258 / Due 870 tk": a delivery note with no item lines.
 * Returns null when the text doesn't look like one, so the item parser takes over.
 */
function parseContactOrders(text: string, fields: FieldDef[]): ParsedOrder[] | null {
  const blocks = text
    .replace(/\r/g, '')
    .split(/\n\s*\n/)
    .map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length);
  const all = blocks.flat();
  if (!all.length || all.length > 12) return null;
  if (all.some((l) => KV.test(l) && !isPhone(l) && !AMOUNT_LINE.test(cleanNumbers(l)))) return null;
  if (all.some((l) => ITEM_MARK.test(cleanNumbers(l)))) return null;
  const phones = all.filter(isPhone).length;
  if (!phones && !all.some(isAddress)) return null;

  // Several notes pasted together: a block with a phone starts a new note once the current one has one.
  const groups: string[][] = [];
  let cur: string[] = [];
  let curPhone = false;
  for (const b of blocks) {
    const hasPhone = b.some(isPhone);
    if (phones > 1 && hasPhone && curPhone) {
      groups.push(cur);
      cur = [];
      curPhone = false;
    }
    cur.push(...b);
    curPhone ||= hasPhone;
  }
  if (cur.length) groups.push(cur);

  const customerF = matchField('customer', fields);
  const addressF = matchField('address', fields);
  const phoneF = matchField('phone', fields);
  const productF = fields.find((f) => f.id === 'name');
  const qtyF = fields.find((f) => f.isQty);

  return groups.map((lines) => {
    let customer = '';
    let phone = '';
    let amount: number | undefined;
    const address: string[] = [];
    const other: string[] = [];
    for (const l of lines) {
      const latin = cleanNumbers(l);
      const p = latin.match(PHONE_LINE);
      const a = latin.match(AMOUNT_LINE);
      if (p && !phone) phone = p[1].replace(/[-\s]/g, '');
      else if (a && amount === undefined) amount = Number(a[1] ?? a[2]);
      else if (isAddress(l)) address.push(l);
      else if (!customer && !/\d/.test(latin) && l.split(/\s+/).length <= 5) customer = l;
      else other.push(l);
    }
    const values: Record<string, string> = {};
    const extras: { label: string; value: string }[] = [];
    const put = (f: FieldDef | undefined, label: string, v: string) => {
      if (!v) return;
      if (f) values[f.id] = v;
      else extras.push({ label, value: v });
    };
    put(customerF, 'Customer name', customer);
    put(addressF, 'Address', address.join(', '));
    put(phoneF, 'Phone', phone);
    // Anything else (e.g. "Cotton saree") is most likely what was ordered.
    if (productF && other.length) values[productF.id] = other.join(' · ');
    else if (other.length) extras.push({ label: 'Note', value: other.join(' · ') });
    if (qtyF) values[qtyF.id] = '1';
    return {
      values,
      qty: 1,
      price: amount ?? 0,
      priceMode: 'total' as PriceMode,
      total: amount ?? 0,
      extras,
      noPrice: amount === undefined,
      noProduct: false,
    };
  });
}

/* ---------- Item messages: "কটন থ্রি-পিস 2 পিস 1250 টাকা", "Product: …" ---------- */

function parseItems(text: string, fields: FieldDef[]): ParsedOrder[] {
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
    return { values, qty, price, priceMode, total: Math.round(total * 100) / 100, extras, noPrice, noProduct: false };
  });
}
