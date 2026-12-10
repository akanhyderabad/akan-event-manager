'use client';
import { useEffect, useRef, useState } from 'react';
import type { SaleCoupon } from '@/lib/ticket-sales-types';

const scopeNames = { standing: 'Standing tickets', tables: 'Tables & Sofa Lounge', both: 'Standing + Tables & Sofa Lounge' };
const blank = () => ({ code: '', type: 'percentage' as SaleCoupon['type'], value: '', scope: 'both' as SaleCoupon['scope'], expiry: '', active: true, revision: 0 });
const indiaTime = (time: number) => new Date(time).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
async function request(coupon?: SaleCoupon) {
  const response = await fetch('/api/ticket-sales/coupons', coupon ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(coupon) } : { cache: 'no-store' });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.message || 'Could not save coupons.');
  return result;
}
export function TicketCoupons() {
  const [coupons, setCoupons] = useState<SaleCoupon[]>([]);
  const [form, setForm] = useState(blank);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false);
  const editor = useRef<HTMLElement>(null);
  useEffect(() => {
    let cancelled = false;
    void request().then(d => { if (!cancelled) setCoupons(d.coupons); }).catch(e => { if (!cancelled) setMessage(e.message); }).finally(() => { if (!cancelled) setLoading(false); });
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);
  async function save(coupon: SaleCoupon, reset: boolean) {
    if (inFlight.current) return;
    inFlight.current = true; setSaving(true); setMessage('');
    try {
      const result = await request(coupon);
      setCoupons(current => [result.coupon, ...current.filter(c => c.code !== result.coupon.code)]);
      setMessage(`${result.coupon.code} saved. ${result.coupon.active ? 'Guests can apply it until its expiry.' : 'The code is disabled for new bookings.'}`);
      if (reset) setForm(blank());
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not save this coupon.'); }
    finally { inFlight.current = false; setSaving(false); setNow(Date.now()); }
  }
  function edit(coupon: SaleCoupon) {
    setForm({ ...coupon, value: String(coupon.value / 100), expiry: new Date(coupon.expiresAt + 19800000).toISOString().slice(0, 16) });
    setMessage(''); editor.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  return <div className="sale-coupons">
    <section ref={editor} className="sale-coupon-editor">
      <h2>{form.revision ? `Edit ${form.code}` : 'Create a discount coupon'}</h2>
      <p>One code per booking. A fixed amount is deducted once from the eligible packages. Standing includes both General Standing and Fan Pit.</p>
      <form onSubmit={e => { e.preventDefault(); void save({ code: form.code, type: form.type, value: Math.round(Number(form.value) * 100), scope: form.scope, expiresAt: Date.parse(`${form.expiry}:00+05:30`), active: form.active, revision: form.revision }, true); }}>
        <div className="sale-fields">
          <label>Coupon code<input required minLength={3} maxLength={32} pattern={'[A-Za-z0-9][A-Za-z0-9_\\-]{2,31}'} autoCapitalize="characters" autoComplete="off" value={form.code} disabled={saving || form.revision > 0} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="e.g. AKAN10" /></label>
          <label>Applies to<select value={form.scope} disabled={saving} onChange={e => setForm({ ...form, scope: e.target.value as SaleCoupon['scope'] })}>{Object.entries(scopeNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
          <label>Discount type<select value={form.type} disabled={saving} onChange={e => setForm({ ...form, type: e.target.value as SaleCoupon['type'], value: '' })}><option value="percentage">Percentage (%)</option><option value="fixed">Fixed amount (₹ per booking)</option></select></label>
          <label>{form.type === 'percentage' ? 'Discount percentage' : 'Discount amount (₹)'}<input required type="number" step="0.01" min={form.type === 'percentage' ? '0.01' : '1'} max={form.type === 'percentage' ? '100' : '1000000'} disabled={saving} value={form.value} onChange={e => setForm({ ...form, value: e.target.value })} /></label>
          <label>Expiry date & time (India time)<input required type="datetime-local" disabled={saving} value={form.expiry} onChange={e => setForm({ ...form, expiry: e.target.value })} /></label>
        </div>
        <label className="check"><input type="checkbox" disabled={saving} checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} /> Enable this coupon</label>
        <p>Discounts apply before any added tax and cannot exceed the eligible package total. The final payable amount must be at least ₹1. Existing payment orders keep their agreed discount.</p>
        <div className="sale-inline"><button className="primary" disabled={saving}>{saving ? 'Saving…' : form.revision ? 'Save coupon changes' : 'Create coupon'}</button>{form.revision > 0 && <button type="button" disabled={saving} onClick={() => { setForm(blank()); setMessage(''); }}>Cancel editing</button>}</div>
      </form>
      {message && <p className="sale-message" role="status">{message}</p>}
    </section>
    <section><h2>Discount coupons</h2><p>Codes are reusable until expiry or until disabled. Share the code with guests; it is not displayed publicly.</p>
      {loading ? <p>Loading coupons…</p> : !coupons.length ? <p>No coupons created yet.</p> : <div className="sale-table-wrap"><table><thead><tr><th>Code</th><th>Discount</th><th>Applies to</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead><tbody>{coupons.map(c => <tr key={c.code}><td><strong>{c.code}</strong></td><td>{c.type === 'percentage' ? `${c.value / 100}%` : `₹${(c.value / 100).toLocaleString('en-IN')} per booking`}</td><td>{scopeNames[c.scope]}</td><td>{indiaTime(c.expiresAt)}</td><td>{!c.active ? 'Disabled' : c.expiresAt <= now ? 'Expired' : 'Active'}</td><td><div className="sale-inline"><button disabled={saving} onClick={() => edit(c)}>Edit</button>{c.active && <button disabled={saving} onClick={() => void save({ ...c, active: false }, form.code === c.code)}>Disable</button>}</div></td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}
