'use client';

import { Fragment, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { money, toLatinDigits } from '@/lib/format';
import type { ParsedOrder } from '@/lib/orderParser';
import { lineTotal, LOCKED_FIELDS, SOURCES, type FieldDef, type NewEntry, type PriceMode } from '@/lib/types';
import { PlusIcon, XIcon } from './icons';
import OrderPaste from './OrderPaste';

const PLACEHOLDERS: Record<string, string> = {
  name: 'e.g. Cotton three-piece',
  customer: 'e.g. Rahima Khatun',
  address: 'House, road, area, city',
};
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const num = (s: string) => Number(toLatinDigits(s).replace(/,/g, '')) || 0;

type Props = {
  today: string;
  fields: FieldDef[];
  priceMode: PriceMode;
  /** past values per field id, for suggestions */
  suggestions: Record<string, string[]>;
  onAdd: (e: NewEntry) => void;
  onAddMany: (e: NewEntry[]) => void;
  onFieldsChange: (fields: FieldDef[]) => void;
  onPriceModeChange: (mode: PriceMode) => void;
  onError: (text: string) => void;
  /** last picked order source, saved in the user's profile */
  source: string;
  onSourceChange: (id: string) => void;
};

/** "3 days ago", or a warning for a future date (a typo in the year is easy to miss). */
function dateHint(date: string, today: string): { text: string; warn?: boolean } | null {
  if (!date) return { text: 'Pick a date', warn: true };
  if (date > today) return { text: 'This date is in the future. Check the year.', warn: true };
  if (date === today) return null;
  const days = Math.round((new Date(today + 'T00:00:00').getTime() - new Date(date + 'T00:00:00').getTime()) / 86_400_000);
  if (days > 365) return { text: `${Math.floor(days / 365)} year${days >= 730 ? 's' : ''} ago. Is that right?`, warn: true };
  return { text: days === 1 ? 'Yesterday' : `${days} days ago` };
}

/** The "New sale" card: type a sale, or paste an order message. Date and price are always there. */
export default function FieldsForm({
  today,
  fields,
  priceMode,
  suggestions,
  onAdd,
  onAddMany,
  onFieldsChange,
  onPriceModeChange,
  onError,
  source,
  onSourceChange,
}: Props) {
  const [date, setDate] = useState(today);
  const [values, setValues] = useState<Record<string, string>>({});
  const [price, setPrice] = useState('');
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<'manual' | 'paste'>('manual');
  const [pasteText, setPasteText] = useState('');
  const [flash, setFlash] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLElement>(null);

  const qtyField = fields.find((f) => f.isQty);
  const qty = qtyField ? num(values[qtyField.id] ?? '1') : 1;
  const total = lineTotal(num(price), qty, priceMode);
  const hint = dateHint(date, today);
  const badDate = !date || date > today;

  // A new quantity field starts at 1.
  useEffect(() => {
    if (qtyField && values[qtyField.id] === undefined) setValues((v) => ({ ...v, [qtyField.id]: '1' }));
  }, [qtyField, values]);

  // The last order source stays picked (saved with the ledger): orders in a row usually come from the same place.
  const pickSource = (id: string) => onSourceChange(id === source ? '' : id);
  const withSource = (e: NewEntry): NewEntry => (source ? { ...e, source } : e);

  // Ctrl+V anywhere on the page (outside a text box) reads the copied order message.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('[role="dialog"]')) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim()) return;
      e.preventDefault();
      setPasteText(text);
      setTab('paste');
      boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const guardDate = () => {
    if (!badDate) return true;
    onError(date ? 'That date is in the future. Fix the date first.' : 'Pick a date first.');
    document.getElementById('f-date')?.focus();
    return false;
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!guardDate()) return;
    // The product is the one field a sale needs (or any field, if the user removed Product).
    const productField = fields.find((f) => f.id === 'name');
    const missing = productField
      ? !(values[productField.id] ?? '').trim()
      : fields.some((f) => !f.isQty) && !fields.some((f) => !f.isQty && (values[f.id] ?? '').trim());
    if (missing) {
      onError(productField ? 'Enter the product' : 'Fill in at least one field');
      document.getElementById(`f-${productField?.id ?? fields[0]?.id}`)?.focus();
      return;
    }
    if (price.trim() === '' || num(price) < 0) {
      onError('Enter a price');
      priceRef.current?.focus();
      return;
    }
    if (qtyField && qty < 1) {
      onError(`${qtyField.label} must be at least 1`);
      return;
    }
    const clean: Record<string, string> = {};
    for (const f of fields) {
      const v = (values[f.id] ?? '').trim();
      if (v) clean[f.id] = f.type === 'number' ? String(num(v)) : v;
    }
    onAdd(withSource({ date, values: clean, qty, price: num(price), priceMode, total }));
    setValues(qtyField ? { [qtyField.id]: '1' } : {});
    setPrice('');
    firstRef.current?.focus();
  };

  const editParsed = (o: ParsedOrder) => {
    // Details with no field yet (e.g. Phone) get a field, so nothing from the paste is lost.
    const vals = { ...o.values };
    const added: FieldDef[] = [];
    for (const e of o.extras) {
      const label = e.label.trim();
      const same = [...fields, ...added].find((f) => f.label.trim().toLowerCase() === label.toLowerCase());
      if (same) {
        if (!vals[same.id]) vals[same.id] = e.value;
        continue;
      }
      const f: FieldDef = { id: 'f_' + Math.random().toString(36).slice(2, 9), label, type: 'text' };
      added.push(f);
      vals[f.id] = e.value;
    }
    if (added.length) onFieldsChange([...fields, ...added]);
    setValues(vals);
    setPrice(o.noPrice ? '' : String(o.price));
    if (!o.noPrice && o.priceMode !== priceMode) onPriceModeChange(o.priceMode);
    setTab('manual');
    setFlash(true);
    setTimeout(() => setFlash(false), 1300);
    setTimeout(() => {
      const product = document.getElementById('f-name') as HTMLInputElement | null;
      if (o.noProduct && product) product.focus();
      else if (o.noPrice) priceRef.current?.focus();
      else (document.querySelector('.form-foot .add-btn, form .add-btn') as HTMLButtonElement | null)?.focus() ??
        firstRef.current?.focus();
    }, 60);
  };

  const addParsed = (list: ParsedOrder[]) => {
    if (!guardDate()) return false;
    onAddMany(
      list.map((o) =>
        withSource({ date, values: o.values, qty: o.qty, price: o.price, priceMode: o.priceMode, total: o.total }),
      ),
    );
    return true;
  };

  const createField = (label: string) => {
    onFieldsChange([...fields, { id: 'f_' + Math.random().toString(36).slice(2, 9), label, type: 'text' }]);
  };

  const removeField = (f: FieldDef) => {
    if (window.confirm(`Remove the "${f.label}" field? Past entries keep their data; the column is just hidden.`)) {
      onFieldsChange(fields.filter((x) => x.id !== f.id));
    }
  };

  const priceBlock = (
    <div className="field field--price">
      <div className="field-head">
        <label htmlFor="f-price">Price</label>
        <div className="seg" role="group" aria-label="Price is">
          <button type="button" aria-pressed={priceMode === 'unit'} onClick={() => onPriceModeChange('unit')}>
            Per piece
          </button>
          <button type="button" aria-pressed={priceMode === 'total'} onClick={() => onPriceModeChange('total')}>
            Total
          </button>
        </div>
      </div>
      <div className="money-input">
        <span aria-hidden="true">৳</span>
        <input
          ref={priceRef}
          id="f-price"
          type="number"
          min={0}
          step="any"
          inputMode="decimal"
          placeholder="0"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </div>
    </div>
  );

  return (
    <section ref={boxRef} className={flash ? 'entry-form entry-form--flash' : 'entry-form'} aria-labelledby="entry-title">
      <div className="form-head">
        <h2 id="entry-title">New sale</h2>
        <div className="tabs" role="tablist" aria-label="How to add">
          <button type="button" role="tab" aria-selected={tab === 'manual'} onClick={() => setTab('manual')}>
            Type it
          </button>
          <button type="button" role="tab" aria-selected={tab === 'paste'} onClick={() => setTab('paste')}>
            Paste order
            {pasteText.trim() && tab !== 'paste' && <span className="tab-dot" aria-label="A pasted message is waiting" />}
          </button>
        </div>
      </div>

      <div className="form-meta">
        <div className="field field--date-top">
          <label htmlFor="f-date">Date</label>
          <div className="date-row">
            <input
              id="f-date"
              type="date"
              value={date}
              max={today}
              aria-invalid={badDate}
              aria-describedby={hint ? 'f-date-hint' : undefined}
              className={hint?.warn ? 'input--warn' : undefined}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          {hint && (
            <span id="f-date-hint" className={hint.warn ? 'date-hint date-hint--warn' : 'date-hint'}>
              {hint.text}
            </span>
          )}
        </div>

        <div className="sources" role="group" aria-labelledby="src-label">
          <span id="src-label" className="sources-label">
            Order from <span className="optional">(optional)</span>
          </span>
          <div className="chips-row">
            {SOURCES.map((s) => (
              <button
                key={s.id}
                type="button"
                className="src-chip"
                aria-pressed={source === s.id}
                style={{ '--c': s.color } as CSSProperties}
                onClick={() => pickSource(s.id)}
              >
                <i aria-hidden="true" />
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tab === 'paste' ? (
        <OrderPaste
          text={pasteText}
          setText={setPasteText}
          fields={fields}
          onEdit={editParsed}
          onAddAll={addParsed}
          onCreateField={createField}
          onError={onError}
        />
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="fields">
            {fields.map((f, i) => (
              <Fragment key={f.id}>
              <div className={`field ${f.type === 'number' ? 'field--num' : 'field--text'}${f.id === 'address' ? ' field--wide' : ''}`}>
                <div className="field-head">
                  <label htmlFor={`f-${f.id}`}>{f.label}</label>
                  {!LOCKED_FIELDS.includes(f.id) && (
                    <button type="button" className="field-x" aria-label={`Remove the ${f.label} field`} title="Remove field" onClick={() => removeField(f)}>
                      <XIcon size={12} />
                    </button>
                  )}
                </div>
                <input
                  ref={i === 0 ? firstRef : undefined}
                  id={`f-${f.id}`}
                  type={f.type === 'number' ? 'number' : 'text'}
                  inputMode={f.type === 'number' ? 'decimal' : undefined}
                  min={f.isQty ? 1 : undefined}
                  step="any"
                  autoComplete="off"
                  list={f.type === 'text' && suggestions[f.id]?.length ? `dl-${f.id}` : undefined}
                  placeholder={PLACEHOLDERS[f.id] ?? (f.type === 'text' ? f.label : '')}
                  value={values[f.id] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
                />
                {f.type === 'text' && suggestions[f.id]?.length ? (
                  <datalist id={`dl-${f.id}`}>
                    {suggestions[f.id].map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                ) : null}
              </div>
              {f.isQty && priceBlock}
              </Fragment>
            ))}

            {!qtyField && priceBlock}
          </div>

          {adding ? (
            <NewFieldBox
              hasQty={Boolean(qtyField)}
              taken={fields.map((f) => f.label)}
              onCancel={() => setAdding(false)}
              onSave={(f) => {
                onFieldsChange([...fields, f]);
                setAdding(false);
              }}
            />
          ) : (
            <button type="button" className="add-field" onClick={() => setAdding(true)}>
              <PlusIcon size={14} color="currentColor" />
              Add field
              <span className="add-field-eg">size, color, phone…</span>
            </button>
          )}

          <div className="form-foot">
            <p className="hint">
              {priceMode === 'unit' && qtyField
                ? `Total = price × ${qtyField.label.toLowerCase()}. `
                : priceMode === 'unit'
                  ? 'Price is per piece. '
                  : 'Price is the total for this sale. '}
              <span className="hint-paste">
                Got an order message? Copy it and press <kbd>{isMac() ? '⌘' : 'Ctrl'}</kbd>+<kbd>V</kbd> anywhere here.
              </span>
            </p>
            <div className="foot-total" aria-live="polite">
              <span>Total</span>
              <strong>{money(total)}</strong>
            </div>
            <button type="submit" className="add-btn">
              <PlusIcon size={18} />
              Add sale
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Inline box for one new field: name, kind, and whether it counts pieces. */
function NewFieldBox({
  hasQty,
  taken,
  onSave,
  onCancel,
}: {
  hasQty: boolean;
  taken: string[];
  onSave: (f: FieldDef) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState<'text' | 'number'>('text');
  const [isQty, setIsQty] = useState(false);
  const [err, setErr] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);

  const save = () => {
    const l = label.trim();
    if (!l) return setErr('Give the field a name');
    if (taken.some((t) => t.trim().toLowerCase() === l.toLowerCase())) return setErr('You already have a field with this name');
    onSave({
      id: 'f_' + Math.random().toString(36).slice(2, 9),
      label: l,
      type,
      ...(type === 'number' && isQty && !hasQty ? { isQty: true } : {}),
    });
  };

  return (
    <div
      className="new-field"
      role="group"
      aria-label="New field"
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
        } else if (e.key === 'Escape') onCancel();
      }}
    >
      <label htmlFor="nf-label" className="sr-only">
        Field name
      </label>
      <input
        ref={ref}
        id="nf-label"
        type="text"
        placeholder="Field name, e.g. Size"
        value={label}
        onChange={(e) => {
          setLabel(e.target.value);
          setErr('');
        }}
      />
      <div className="seg" role="group" aria-label="Field type">
        <button type="button" aria-pressed={type === 'text'} onClick={() => setType('text')}>
          Text
        </button>
        <button type="button" aria-pressed={type === 'number'} onClick={() => setType('number')}>
          Number
        </button>
      </div>
      {type === 'number' && !hasQty && (
        <label className="check">
          <input type="checkbox" checked={isQty} onChange={(e) => setIsQty(e.target.checked)} />
          Counts pieces
        </label>
      )}
      <div className="new-field-actions">
        <button type="button" className="nf-save" onClick={save}>
          Add
        </button>
        <button type="button" className="nf-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {err && (
        <span className="nf-err" role="alert">
          {err}
        </span>
      )}
    </div>
  );
}
