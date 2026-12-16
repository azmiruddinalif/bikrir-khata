'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { money, nf, plural } from '@/lib/format';
import { parseOrders, type ParsedOrder } from '@/lib/orderParser';
import type { FieldDef } from '@/lib/types';
import { PasteIcon, PlusIcon, XIcon } from './icons';

type Props = {
  text: string;
  setText: (t: string) => void;
  fields: FieldDef[];
  /** open one item in the form to check or finish it */
  onEdit: (o: ParsedOrder) => void;
  /** false when nothing was added (e.g. the date needs fixing) */
  onAddAll: (orders: ParsedOrder[]) => boolean;
  /** make a new text field for a detail that fit nowhere (phone, address…) */
  onCreateField: (label: string) => void;
  onError: (text: string) => void;
};

const PLACEHOLDER = `Paste an order from Telegram, Facebook, WhatsApp or your website. For example:
Cotton three-piece 2 pcs 1250 tk
Georgette orna x1 = 900`;

/** "Paste order" tab: paste an order, check what was read, add it in one go. */
export default function OrderPaste({ text, setText, fields, onEdit, onAddAll, onCreateField, onError }: Props) {
  const orders = useMemo(() => parseOrders(text, fields), [text, fields]);
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  /** product typed in the preview for messages that named none (delivery notes) */
  const [typed, setTyped] = useState<Record<number, string>>({});
  const boxRef = useRef<HTMLTextAreaElement>(null);
  /** text arrived by pasting (not typing): one order then goes straight into the form */
  const pasted = useRef(Boolean(text));

  useEffect(() => {
    if (!pasted.current || !text.trim()) return;
    pasted.current = false;
    if (orders.length === 1) {
      onEdit(orders[0]);
      setText('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders]);

  useEffect(() => {
    setHidden(new Set());
    setTyped({});
  }, [text]);
  useEffect(() => {
    if (!text) boxRef.current?.focus();
  }, [text]);

  const productField = fields.find((f) => f.id === 'name');
  const customerField =
    fields.find((f) => f.id === 'customer') ?? fields.find((f) => /customer|কাস্টমার|ক্রেতা/i.test(f.label));
  const withTyped = (o: ParsedOrder, i: number): ParsedOrder => {
    const p = (typed[i] ?? '').trim();
    return o.noProduct && p && productField ? { ...o, values: { ...o.values, [productField.id]: p } } : o;
  };
  const visible = orders.map((o, i) => ({ o: withTyped(o, i), i, needsProduct: o.noProduct })).filter((x) => !hidden.has(x.i));
  const missingProduct = (x: (typeof visible)[number]) => x.needsProduct && !(typed[x.i] ?? '').trim();
  const ready = visible.filter((x) => !x.o.noPrice && !missingProduct(x));
  const sum = ready.reduce((s, x) => s + x.o.total, 0);

  const titleField = fields.find((f) => f.id === 'name') ?? fields.find((f) => f.type === 'text');
  const detailFields = fields.filter((f) => f.id !== titleField?.id && !f.isQty);

  const extras = useMemo(() => {
    const seen = new Map<string, string>();
    for (const { o } of visible) for (const e of o.extras) if (!seen.has(e.label)) seen.set(e.label, e.value);
    return [...seen.entries()];
  }, [visible]);

  const fromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t.trim()) {
        pasted.current = true;
        setText(t);
      }
      else onError('Your clipboard is empty. Copy the order message first.');
    } catch {
      boxRef.current?.focus();
      onError('Click the box and press Ctrl+V (on a phone, long-press and tap Paste).');
    }
  };

  return (
    <div className="paste">
      <div className="paste-box">
        <label htmlFor="paste-text" className="sr-only">
          Order message
        </label>
        <textarea
          id="paste-text"
          ref={boxRef}
          rows={text ? Math.min(8, Math.max(3, text.split('\n').length)) : 3}
          placeholder={PLACEHOLDER}
          value={text}
          onPaste={() => (pasted.current = true)}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="paste-tools">
          <button type="button" className="mini-btn" onClick={fromClipboard}>
            <PasteIcon size={16} />
            Paste from clipboard
          </button>
          {text && (
            <button type="button" className="mini-btn mini-btn--quiet" onClick={() => setText('')}>
              Clear
            </button>
          )}
        </div>
      </div>

      {text.trim() !== '' &&
        (visible.length === 0 && hidden.size > 0 ? (
          <div className="paste-done" role="status">
            All items added.{' '}
            <button type="button" className="mini-btn mini-btn--quiet" onClick={() => setText('')}>
              Paste another order
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="paste-empty" role="status">
            Couldn’t find a product or price in this message. Check that it has the item and its price, or use
            &quot;Type it&quot; instead.
          </div>
        ) : (
          <div className="paste-result">
            <div className="paste-head" role="status">
              {hidden.size > 0 && ready.length === 0
                ? `Add a price to the ${plural(visible.length, 'item')} left`
                : visible.some(missingProduct)
                  ? `Found ${plural(visible.length, 'order')}. Type what was ordered, then add.`
                  : `Found ${plural(visible.length, 'item')}. Check them, then add.`}
            </div>
            <ul className="po-list">
              {visible.map(({ o, i, needsProduct }) => {
                const who = customerField ? o.values[customerField.id] : '';
                const title = needsProduct
                  ? who || 'New order'
                  : (titleField && o.values[titleField.id]) || 'Unnamed item';
                const details = detailFields
                  .filter((f) => o.values[f.id] && !(needsProduct && f.id === customerField?.id))
                  .map((f) => `${f.label}: ${o.values[f.id]}`);
                const warn = o.noPrice || (needsProduct && !(typed[i] ?? '').trim());
                return (
                  <li key={i} className={warn ? 'po po--warn' : 'po'}>
                    <div className="po-main">
                      <div className="po-title">{title}</div>
                      {needsProduct && (
                        <input
                          className="po-product"
                          aria-label={`Product for ${title}`}
                          placeholder="What did they order? e.g. Cotton saree"
                          value={typed[i] ?? ''}
                          autoFocus={i === visible[0]?.i}
                          onChange={(e) => setTyped({ ...typed, [i]: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              (document.querySelector('.paste-foot .add-btn') as HTMLButtonElement | null)?.click();
                            }
                          }}
                        />
                      )}
                      <div className="po-meta">
                        {!o.noPrice &&
                          (o.priceMode === 'unit'
                            ? `${nf(o.qty)} × ${money(o.price)}`
                            : `${nf(o.qty)} pcs, total price`)}
                        {details.length > 0 && (
                          <span className="po-details">
                            {!o.noPrice && ' · '}
                            {details.join(' · ')}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="po-total">{o.noPrice ? <span className="po-flag">No price found</span> : money(o.total)}</div>
                    <div className="po-actions">
                      <button
                        type="button"
                        className="po-edit"
                        onClick={() => {
                          setHidden(new Set(hidden).add(i));
                          onEdit(o);
                        }}
                      >
                        {o.noPrice ? 'Add price' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        className="po-x"
                        aria-label={`Remove "${title}"`}
                        title="Remove"
                        onClick={() => setHidden(new Set(hidden).add(i))}
                      >
                        <XIcon size={16} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {extras.length > 0 && (
              <div className="paste-extras">
                <span className="paste-extras-label">These details didn’t fit a field. Tap one to keep it as a new field:</span>
                <div className="chips">
                  {extras.map(([label, value]) => (
                    <button key={label} type="button" className="chip-add" onClick={() => onCreateField(label)}>
                      <PlusIcon size={14} color="currentColor" />
                      <span>
                        {label}: <em>{value.length > 28 ? value.slice(0, 27) + '…' : value}</em>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {ready.length > 0 && (
            <div className="paste-foot">
              <div className="paste-sum">
                Total <strong>{money(sum)}</strong>
                {ready.length < visible.length && (
                  <span className="paste-note"> · {plural(visible.length - ready.length, 'item')} without a product or price will wait</span>
                )}
              </div>
              <button
                type="button"
                className="add-btn"
                disabled={!ready.length}
                onClick={() => {
                  if (!onAddAll(ready.map((x) => x.o))) return;
                  // Keep the items that still need a price; clear the box when nothing is left.
                  if (ready.length === visible.length) setText('');
                  else setHidden(new Set([...hidden, ...ready.map((x) => x.i)]));
                }}
              >
                <PlusIcon />
                {ready.length > 1 ? `Add all ${ready.length}` : 'Add sale'}
              </button>
            </div>
            )}
          </div>
        ))}
    </div>
  );
}
