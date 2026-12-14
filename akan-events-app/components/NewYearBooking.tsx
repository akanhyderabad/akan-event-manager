'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TicketCatalog, TicketReceipt, TicketQuote } from '@/lib/ticket-sales';
import { couponSelectionKey, currentCouponQuote } from '@/lib/ticket-coupons';
import { displayTicketProducts } from '@/lib/ticket-sales';
import { trackWebVisit } from '@/lib/web-analytics';
import { trackTicketView, trackTicketCart, trackTicketCheckout, trackTicketPurchase } from '@/lib/ticket-marketing';
import { canRestartTicketBooking, hasExpiredUnpaidHold, normalizePhone, prepareTicketPayment, reconcileTicketReceipt } from '@/lib/ticket-checkout';
import { foodInclusions, guideForProduct, standingAreaNote, type BeveragePackageId } from '@/lib/nye-guest-guide';
import { BeverageGuide, guestGuidePath, PackageInfo, VenueGuide, VenueLayout } from '@/components/NewYearGuestGuide';

type Checkout = { token: string; orderId: string; keyId: string; amount: number; currency: string; mode: string; expiresAt: number; status: string };
type Contact = { name: string; phone: string; email: string };
type PaymentResult = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayOptions = { key: string; amount: number; currency: string; order_id: string; name: string; description: string; prefill: { name: string; contact: string; email: string }; theme: { color: string }; handler: (result: PaymentResult) => void; modal: { ondismiss: () => void }; timeout: number };
type GatewayWindow = Window & { Razorpay?: new (options: RazorpayOptions) => { open(): void } };
let scriptPromise: Promise<void> | null = null;
function loadCheckout() {
  if ((window as GatewayWindow).Razorpay) return Promise.resolve();
  if (!scriptPromise) scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    const fail = () => {
      clearTimeout(timer); script.remove(); scriptPromise = null;
      reject(new Error('Payment checkout could not load. Please check your connection and try again.'));
    };
    const timer = setTimeout(fail, 15000);
    script.onload = () => { if (!(window as GatewayWindow).Razorpay) return fail(); clearTimeout(timer); resolve(); };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return scriptPromise;
}
const money = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const storageKey = 'akan-nye-booking-v1';
async function request(action: string, body?: unknown) {
  const res = await fetch(`/api/dashboard/ticket-sales/${action}`, {
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' as const }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw Object.assign(new Error(data.message || 'We could not complete that request. Please try again.'), { restart: data.restart === true, status: res.status });
  return data;
}
function BookingTerms({ event }: { event: Pick<TicketCatalog, 'inclusions' | 'terms' | 'cancellationPolicy'> }) {
  return <details className="nye-booking-terms"><summary>Entry terms, inclusions & cancellation policy</summary>
    {[["Package inclusions", event.inclusions], ["Entry terms", event.terms], ["Cancellation & refunds", event.cancellationPolicy]].map(([title, body]) => <div key={title}><h4>{title}</h4><p>{body || 'Details will be confirmed before bookings open.'}</p></div>)}
  </details>;
}
export default function NewYearBooking({ initialCatalog }: { initialCatalog: TicketCatalog }) {
  const [catalog, setCatalog] = useState(initialCatalog);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [contact, setContact] = useState<Contact>({ name: '', phone: '', email: '' });
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(true);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof Contact | 'terms', string>>>({});
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [receipt, setReceipt] = useState<TicketReceipt | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<'tickets' | 'details'>('tickets');
  const [category, setCategory] = useState<'ticket' | 'table'>('ticket');
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [couponQuote, setCouponQuote] = useState<{ selectionKey: string; quote: TicketQuote } | null>(null);
  const [couponError, setCouponError] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);
  const couponRequest = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const activeToken = useRef<string | null>(null);
  const receiptRef = useRef<TicketReceipt | null>(null);
  const checkoutRequest = useRef<{ fingerprint: string; key: string } | null>(null);
  const viewed = useRef(false);
  const checkoutTracked = useRef('');
  const displayProducts = displayTicketProducts(catalog.products);
  const selection = catalog.products.filter(p => quantities[p.id] > 0);
  const selectedPackageIds = Array.from(new Set(selection.map(p => guideForProduct(p.id)?.packageId).filter((id): id is BeveragePackageId => !!id)));
  const subtotal = selection.reduce((n, p) => n + quantities[p.id] * p.pricePaise, 0);
  const selectionKey = couponSelectionKey(catalog, quantities);
  const appliedCoupon = currentCouponQuote(couponQuote, selectionKey, couponCode);
  const discount = appliedCoupon?.discountPaise || 0;
  const tax = appliedCoupon?.taxPaise ?? (catalog.taxMode === 'exclusive' ? Math.round(subtotal * catalog.taxPercent / 100) : 0);
  const total = appliedCoupon?.totalPaise ?? subtotal + tax;
  const guests = selection.reduce((n, p) => n + quantities[p.id] * p.pax, 0);
  const packages = selection.reduce((n, p) => n + quantities[p.id], 0);
  const unavailable = selection.some(p => quantities[p.id] > Math.min(10, p.available));
  const canProceed = catalog.salesOpen && selection.length > 0 && !unavailable && !recovering && !busy;
  const taxCaption = catalog.taxMode === 'inclusive' ? 'All taxes included.' : catalog.taxMode === 'exclusive' ? `Includes ${catalog.taxPercent}% tax.` : 'Tax treatment to be confirmed.';
  const startingPrice = Math.min(...catalog.products.map(p => p.pricePaise));
  const applyReceipt = useCallback((incoming: TicketReceipt) => {
    const current = reconcileTicketReceipt(receiptRef.current, incoming);
    receiptRef.current = current;
    setReceipt(current);
    trackTicketPurchase(current);
    return current;
  }, []);
  useEffect(() => {
    if (!viewed.current && catalog.mode === 'live') { viewed.current = true; trackTicketView(catalog); trackWebVisit('new-year', 'page_view', catalog.mode); }
  }, [catalog]);
  const refreshStatus = useCallback(async (token: string): Promise<TicketReceipt> => {
    const d = await request('status', { token });
    if (activeToken.current !== token) throw new Error('This booking is no longer active.');
    return applyReceipt(d.booking);
  }, [applyReceipt]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = localStorage.getItem(storageKey);
        if (!stored) return;
        const c = JSON.parse(stored) as Checkout;
        if (!/^[a-f0-9]{64}$/.test(c.token)) return;
        activeToken.current = c.token;
        setCheckout(c);
        try {
          const d = await request('status', { token: c.token });
          if (!cancelled) applyReceipt(d.booking);
        } catch (e) {
          if (cancelled) return;
          if (e && typeof e === 'object' && 'status' in e && e.status === 404) {
            activeToken.current = null; setCheckout(null); localStorage.removeItem(storageKey);
          } else setError('We could not check your saved booking. Open your booking to retry before making another payment.');
        }
      } catch { /* Storage can be unavailable; checkout still works in this tab. */ }
      finally { if (!cancelled) setRecovering(false); }
    })();
    return () => { cancelled = true; };
  }, [applyReceipt]);
  const receiptStatus = receipt?.status;
  const hasCheckout = !!checkout;
  const expiredHold = !!checkout && hasExpiredUnpaidHold(receipt);
  const hasCurrentBooking = !!checkout && !expiredHold;
  useEffect(() => {
    if (!checkout || recovering || (receiptStatus && ['confirmed', 'attention', 'refunded'].includes(receiptStatus))) return;
    let tries = 0;
    const timer = setInterval(() => {
      if (++tries > 45) { clearInterval(timer); return; }
      void refreshStatus(checkout.token).catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [checkout, recovering, receiptStatus, refreshStatus]);
  useEffect(() => {
    if (!checkout || recovering || (receiptStatus && ['confirmed', 'attention', 'refunded', 'expired'].includes(receiptStatus))) return;
    const token = checkout.token;
    const refresh = () => { void refreshStatus(token).catch(() => {}); };
    // The short payment poll can finish before the 15-minute hold does. Recheck
    // with the server at expiry and when the customer returns to this tab.
    const timer = Number.isFinite(checkout.expiresAt)
      ? setTimeout(refresh, Math.min(2_147_483_647, Math.max(0, checkout.expiresAt - Date.now()) + 250)) : null;
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [checkout, recovering, receiptStatus, refreshStatus]);
  useEffect(() => {
    if (!isOpen) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; trigger?.focus(); };
  }, [isOpen]);
  useEffect(() => {
    if (!isOpen || gatewayOpen) return;
    const heading = panel.current?.querySelector<HTMLElement>('[data-step-heading]');
    heading?.focus();
    panel.current?.querySelector('.nye-modal-body')?.scrollTo(0, 0);
  }, [isOpen, step, gatewayOpen, hasCheckout]);
  useEffect(() => {
    if (!isOpen || gatewayOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { if (!inFlight.current) setIsOpen(false); event.preventDefault(); return; }
      if (event.key !== 'Tab') return;
      const elements = Array.from(panel.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),summary,[tabindex="0"]') || []).filter(el => el.getClientRects().length > 0);
      const first = elements[0], last = elements.at(-1);
      if (!first || !last) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || !elements.includes(document.activeElement as HTMLElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, gatewayOpen]);
  function finishPaymentAction() { setBusy(false); inFlight.current = false; }
  async function openPayment(c: Checkout, guest: Contact) {
    const current = await prepareTicketPayment(c, { loadGateway: loadCheckout, readStatus: refreshStatus });
    if (current.status !== 'pending') { finishPaymentAction(); return; }
    const Gateway = (window as GatewayWindow).Razorpay;
    if (!Gateway) throw new Error('Payment checkout is unavailable.');
    // This clock is read after a payment action, never during render.
    // eslint-disable-next-line react-hooks/purity
    const now = Date.now();
    const widget = new Gateway({ key: c.keyId, amount: c.amount, currency: c.currency, order_id: c.orderId,
      name: 'AKAN', description: `${catalog.title} · Full payment`, prefill: { name: guest.name, contact: guest.phone, email: guest.email }, theme: { color: '#65223f' },
      timeout: Math.max(1, Math.floor((c.expiresAt - now) / 1000)),
      handler: result => {
        setGatewayOpen(false);
        void request('verify', { token: c.token, ...result }).then(d => {
          if (activeToken.current !== c.token) return;
          applyReceipt(d.booking);
          setError(d.pending ? 'Payment is being confirmed. Please check again shortly.' : '');
        }).catch(e => setError(e.message)).finally(finishPaymentAction);
      },
      modal: { ondismiss: () => { setGatewayOpen(false); finishPaymentAction(); void refreshStatus(c.token).catch(() => setError('Could not check payment status. Please check again before paying.')); } },
    });
    // Hide our dialog and suspend its focus trap while Razorpay owns focus.
    setGatewayOpen(true);
    try { widget.open(); } catch (e) { setGatewayOpen(false); throw e; }
  }
  async function book(e: React.FormEvent) {
    e.preventDefault();
    if (step !== 'details' || inFlight.current || checkout || recovering || couponBusy) return;
    if (couponCode.trim() && !appliedCoupon) { setCouponError('Apply your discount code, or clear it to continue without a discount.'); return; }
    const guest = { name: contact.name.trim(), phone: normalizePhone(contact.phone), email: contact.email.trim() };
    const errors: typeof fieldErrors = {};
    if (guest.name.length < 2) errors.name = 'Enter your full name (at least 2 characters).';
    if (!/^\+[1-9]\d{7,14}$/.test(guest.phone)) errors.phone = 'Enter a 10-digit Indian number, or include your country code.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guest.email)) errors.email = 'Enter a valid email address.';
    if (!accepted) errors.terms = 'Please accept the entry terms and cancellation policy.';
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    if (!canProceed) { setStep('tickets'); setError('Please review your ticket selection and availability.'); return; }
    inFlight.current = true; setBusy(true); setError('');
    try {
      await loadCheckout();
      const payload = { revision: catalog.revision, ...guest, acceptedTerms: accepted, items: selection.map(p => ({ productId: p.id, quantity: quantities[p.id] })), ...(appliedCoupon?.coupon ? { couponCode: appliedCoupon.coupon.code, couponRevision: appliedCoupon.coupon.revision, expectedTotalPaise: appliedCoupon.totalPaise } : {}) };
      const fingerprint = JSON.stringify(payload);
      if (checkoutRequest.current?.fingerprint !== fingerprint) checkoutRequest.current = { fingerprint, key: crypto.randomUUID() };
      const c = await request('checkout', { ...payload, requestKey: checkoutRequest.current.key }) as Checkout;
      activeToken.current = c.token;
      setCheckout(c);
      try { localStorage.setItem(storageKey, JSON.stringify(c)); } catch { /* Keep the active booking in memory. */ }
      await openPayment(c, guest);
    } catch (e) {
      if (e && typeof e === 'object' && 'restart' in e && e.restart) checkoutRequest.current = null;
      setError(e instanceof Error ? e.message : 'Checkout failed. Please try again.');
      finishPaymentAction();
      if (!activeToken.current) void request('catalog').then(d => {
        if (d.catalog.revision !== catalog.revision) { setAccepted(false); setStep('tickets'); }
        setCatalog(d.catalog);
      }).catch(() => {});
    }
  }
  async function checkPayment(resume = false) {
    if (!checkout || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const current = await refreshStatus(checkout.token);
      if (resume && current.status === 'pending') await openPayment(checkout, current);
      else finishPaymentAction();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not check payment status.'); finishPaymentAction(); }
  }
  async function newBooking() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      // Reconcile an expired hold first, in case a late payment has arrived.
      const current = checkout ? await refreshStatus(checkout.token) : null;
      if (current && !canRestartTicketBooking(receipt, current)) return;
      const d = await request('catalog');
      setCatalog(d.catalog); activeToken.current = null; receiptRef.current = null; setCheckout(null); setReceipt(null);
      clearCoupon(); setCouponCode('');
      setAccepted(false); setFieldErrors({}); setQuantities({}); setStep('tickets'); checkoutRequest.current = null; checkoutTracked.current = '';
      try { localStorage.removeItem(storageKey); } catch {}
      trackWebVisit('new-year', 'cart_open', d.catalog.mode);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not refresh availability.'); }
    finally { finishPaymentAction(); }
  }
  function chooseExperience(kind?: 'ticket' | 'table') {
    if (recovering || inFlight.current) return;
    if (kind) setCategory(kind);
    setIsOpen(true);
    if (expiredHold) { void newBooking(); return; }
    if (!checkout) trackWebVisit('new-year', 'cart_open', catalog.mode);
  }
  function clearCoupon(message = '') {
    couponRequest.current += 1; setCouponQuote(null); setCouponBusy(false); setCouponError(message);
  }
  async function applyCoupon() {
    if (inFlight.current || couponBusy || checkout || !selection.length) return;
    const code = couponCode.trim().toUpperCase();
    if (!code) { setCouponError('Enter a discount code.'); return; }
    const sequence = ++couponRequest.current;
    setCouponBusy(true); setCouponError(''); setCouponQuote(null);
    try {
      const data = await request('quote', { revision: catalog.revision, couponCode: code, items: selection.map(p => ({ productId: p.id, quantity: quantities[p.id] })) });
      if (sequence !== couponRequest.current) return;
      setCouponQuote({ selectionKey, quote: data.quote }); setCouponCode(code);
    } catch (e) {
      if (sequence === couponRequest.current) setCouponError(e instanceof Error ? e.message : 'Could not apply this code. Please try again.');
    } finally { if (sequence === couponRequest.current) setCouponBusy(false); }
  }
  function updateQuantity(id: string, delta: number) {
    if (couponCode.trim()) clearCoupon('Your selection changed. Apply the code again to update your discount.');
    setQuantities(previous => ({ ...previous, [id]: Math.max(0, (previous[id] || 0) + delta) }));
    const product = catalog.products.find(p => p.id === id);
    if (delta > 0 && product) trackTicketCart(catalog, product);
  }
  function proceed() {
    if (!canProceed) return;
    const lines = selection.map(p => ({ productId: p.id, quantity: quantities[p.id], pricePaise: p.pricePaise }));
    const fingerprint = JSON.stringify([catalog.revision, lines, tax, discount]);
    if (checkoutTracked.current !== fingerprint) { trackTicketCheckout(catalog, lines, total); checkoutTracked.current = fingerprint; }
    trackWebVisit('new-year', 'checkout_open', catalog.mode);
    setError(''); setStep('details');
  }
  const date = new Date(catalog.startsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const shortDate = new Date(catalog.startsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const bookingLabel = recovering ? 'Checking your booking…' : hasCurrentBooking ? 'View your booking' : 'Book now';
  const showSelection = !expiredHold && packages > 0;
  const visibleTotal = hasCurrentBooking ? receipt?.totalPaise ?? checkout?.amount ?? total : total;
  return <main className="nye">
    <div inert={isOpen || undefined}>
      <nav className="nye-nav"><Link href="/" className="nye-brand" aria-label="AKAN events home"><Image src="/assets/Akan logo.svg" alt="AKAN" width={96} height={147} unoptimized loading="eager" /></Link><button type="button" className="nye-text-button" disabled={recovering} onClick={() => chooseExperience()}>{hasCurrentBooking ? 'Your booking ↗' : 'Tickets & tables ↗'}</button></nav>
      {catalog.mode === 'test' && <div className="nye-test">Test booking preview · Payments and passes in test mode are not valid for entry.</div>}
      <section className="nye-hero"><div className="nye-hero-copy"><p className="nye-kicker">The final night. The first memory.</p><h1>{catalog.title}<span>{catalog.artist}</span></h1><p className="nye-intro">{catalog.description}</p><p className="nye-food-highlight"><strong>Unlimited food included</strong><span>{foodInclusions}</span></p><div className="nye-date">{date} IST<span>{catalog.venue}</span></div><button className="nye-button" disabled={recovering} onClick={() => chooseExperience()}>{bookingLabel} ↗</button><p className="nye-caption">31.12.2026 / Welcome 2027</p></div><div className="nye-poster"><Image src="/assets/new-year-2026-poster.png" width={1080} height={1350} unoptimized alt={`${catalog.artist} performing live at AKAN for NYE Revelry, 31 December 2026`} priority sizes="(max-width: 800px) 100vw, 46vw" /></div></section>
      <div className="nye-divider">LIVE MUSIC <span>✦</span> THE COUNTDOWN <span>✦</span> A NIGHT AT AKAN</div>
      <section id="tickets" className="nye-booking">
        <div className="nye-section-heading"><p className="nye-kicker">Make the night yours</p><h2>Choose your experience.</h2><p>Get close to the stage, join the crowd, or make a table your home for the night. Your section determines your beverage package.</p></div>
        <div className="nye-guide-links"><a href="#beverages">Explore food & beverages ↓</a><a href="#venue">Explore the venue ↓</a><a href={guestGuidePath} download>Download the guest guide PDF ↓</a></div>
        {catalog.taxMode === 'inclusive' && <p className="nye-tax-note">All prices include taxes.</p>}
        {(['ticket', 'table'] as const).map(kind => <div className="nye-preview-group" key={kind}>
          <h3>{kind === 'ticket' ? 'Standing Tickets · General & Fan Pit' : 'Tables & Sofa Lounge'}</h3>
          {kind === 'ticket' && <p className="nye-standing-note">{standingAreaNote}</p>}
          <div className="nye-preview-grid">{displayProducts.filter(p => p.kind === kind).map(p => <article className="nye-product" key={p.id}>
            <div className="nye-product-top"><span>{p.tier}</span>{p.available === 0 && <span>Sold out</span>}</div>
            <h4>{p.name}</h4><p>{p.pax} {p.pax === 1 ? 'guest' : 'guests'}{p.chairs !== null ? ` · ${p.chairs} chairs` : ''}</p>
            <PackageInfo productId={p.id} />
            <div className="nye-product-pricing"><div className="nye-price-row"><strong>{money(p.pricePaise)}</strong></div><span>{p.kind === 'table' ? 'Per group package' : 'Per ticket'}{catalog.taxMode === 'inclusive' ? ' · All taxes included' : ''}</span></div>
          </article>)}</div>
          {kind === 'table' && <p className="nye-caption">A, B and C tables include chairs for half the guest capacity shown.</p>}
          <div className="nye-preview-actions"><button className="nye-secondary" disabled={recovering || busy} onClick={() => chooseExperience(kind)}>{hasCurrentBooking ? 'View your booking' : expiredHold ? 'Book now →' : kind === 'ticket' ? 'Choose tickets →' : 'Choose a table or sofa →'}</button>
            {expiredHold && <button className="nye-text-button" disabled={busy} onClick={() => setIsOpen(true)}>Already paid? Check previous payment</button>}
          </div>
        </div>)}
      </section>
      <section id="beverages" className="nye-guide-section nye-beverages" aria-labelledby="nye-beverage-title">
        <div className="nye-section-heading"><p className="nye-kicker">Your NYE experience</p><h2 id="nye-beverage-title">Food & beverages.</h2><p>IMFL with Fan Pit Standing and General Standing, Gold with A Tables and the Sofa Lounge, and Silver with B and C Tables. Explore the brand selections below.</p></div>
        <BeverageGuide />
      </section>
      <VenueGuide />
      <section id="policies" className="nye-policies"><div><p className="nye-kicker">Know before you go</p><h2>The details.</h2></div><div>{[['Package inclusions', catalog.inclusions], ['Entry terms', catalog.terms], ['Cancellation & refunds', catalog.cancellationPolicy]].map(([title, body]) => <details key={title} open><summary>{title}</summary><p>{body || 'Details will be confirmed before bookings open.'}</p></details>)}{catalog.supportPhone && <p>Need a hand? <a href={`tel:${catalog.supportPhone}`}>Call AKAN {catalog.supportPhone}</a></p>}</div></section><footer className="nye-footer"><span>AKAN / HYDERABAD</span><Link href="/">All events ↗</Link></footer>
      {!isOpen && <div className="nye-mobile-book"><div><span>{hasCurrentBooking || showSelection ? 'Your booking' : 'Starting from'}</span><strong>{money(hasCurrentBooking || showSelection ? visibleTotal : Number.isFinite(startingPrice) ? startingPrice : 0)}</strong></div><button className="nye-button" disabled={recovering || busy} onClick={() => chooseExperience()}>{recovering ? 'Please wait…' : hasCurrentBooking ? 'View booking' : showSelection ? 'Continue booking' : 'Book now →'}</button></div>}
    </div>
    {isOpen && !gatewayOpen && <div className="nye-modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !inFlight.current) setIsOpen(false); }}>
      <div className="nye-modal" ref={panel} role="dialog" aria-modal="true" aria-labelledby="nye-dialog-title" aria-busy={busy}>
        <header className="nye-modal-header">
          {!checkout && step === 'details' ? <button type="button" className="nye-icon-button" aria-label="Back to tickets" disabled={busy} onClick={() => setStep('tickets')}>←</button> : <span aria-hidden="true" />}
          <div><h2 id="nye-dialog-title" tabIndex={-1} data-step-heading>{checkout ? 'Your booking' : step === 'tickets' ? 'Book your New Year' : 'Your details'}</h2><p>{checkout ? catalog.title : step === 'tickets' ? 'Step 1 of 2 · Choose tickets & tables' : 'Step 2 of 2 · Review & pay'}</p></div>
          <button type="button" className="nye-icon-button" aria-label="Close booking" disabled={busy} onClick={() => setIsOpen(false)}>×</button>
        </header>
        {checkout ? <>
          <div className="nye-modal-body"><section className="nye-receipt" aria-live="polite">
            {error && <p className="nye-alert" role="alert">{error}</p>}
            {!receipt ? <><h3>Checking your booking…</h3><p>Your booking is saved. Check its status before making another payment.</p><button className="nye-secondary" disabled={busy || recovering} onClick={() => void checkPayment()}>{busy || recovering ? 'Checking…' : 'Check booking status'}</button></> : <>
              <p className="nye-kicker">{receipt.id}</p><h3>{({ confirmed: 'You’re on the list.', attention: 'Payment received. Please contact AKAN.', refunded: 'Your booking has been refunded.', expired: 'Your booking hold has expired.', pending: 'Complete your booking.', creating: 'Preparing your booking…' } as Record<string, string>)[receipt.status]}</h3>
              <p>{receipt.name} · {receipt.pax} guests · {receipt.paidAt ? 'Paid' : 'Total'} {money(receipt.totalPaise)}{receipt.mode === 'test' ? ' · TEST' : ''}</p>
              <ul>{receipt.lines.map(l => <li key={l.productId}>{l.quantity} × {l.name}<span>{money(l.quantity * l.pricePaise)}</span></li>)}</ul>
              {receipt.coupon && <p>Discount ({receipt.coupon.code}): −{money(receipt.discountPaise || receipt.coupon.amountPaise)}</p>}
              {receipt.status === 'confirmed' && <><p>Download your QR pass and keep it private. Show it at the entrance. Your booking stays saved in this browser.</p><a className="nye-button" href={`/api/dashboard/ticket-sales/pass/${checkout.token}`} rel="noreferrer">Download QR ticket PDF ↓</a><p>{receipt.checkedInPax} of {receipt.pax} guests checked in.</p></>}
              {receipt.status === 'confirmed' && receipt.mode === 'live' && receipt.whatsapp && receipt.whatsapp.state !== 'not_sent' && <div className="nye-whatsapp-status" role="status">
                <p>{receipt.whatsapp.state === 'accepted' ? `Your ticket has been submitted for WhatsApp delivery to ${receipt.phone}.` : ['queued', 'sending'].includes(receipt.whatsapp.state) ? `Your ticket is being prepared for WhatsApp delivery to ${receipt.phone}.` : 'We could not confirm WhatsApp delivery. Your booking is confirmed—download your ticket above, or contact AKAN for help.'}</p>
                {['queued', 'sending'].includes(receipt.whatsapp.state) && <button className="nye-secondary" disabled={busy} onClick={() => void checkPayment()}>{busy ? 'Checking…' : 'Check WhatsApp status'}</button>}
              </div>}
              {receipt.status === 'attention'  && <p>Your payment arrived after availability or event validity changed. A pass has not been issued. Contact <a href={`tel:${receipt.event.supportPhone}`}>{receipt.event.supportPhone}</a> with your booking reference.</p>}
              {['pending', 'expired', 'creating'].includes(receipt.status) && <><p>{receipt.status === 'pending' ? `Your selection is held until ${new Date(receipt.expiresAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })} IST. ` : ''}Already paid? Check your payment status. Confirmation can take a little time.</p><div className="nye-status-actions"><button className="nye-secondary" disabled={busy} onClick={() => void checkPayment()}>{busy ? 'Checking…' : 'Check payment status'}</button>{receipt.status === 'pending' && <button className="nye-button" disabled={busy} onClick={() => void checkPayment(true)}>Continue payment →</button>}</div></>}
              <BookingTerms event={receipt.event} />
              {(expiredHold || ['confirmed', 'refunded'].includes(receipt.status)) && <button className={expiredHold ? 'nye-button' : 'nye-secondary'} disabled={busy} onClick={() => void newBooking()}>{expiredHold ? 'Book now →' : 'Start another booking'}</button>}
            </>}
          </section></div>
        </> : <form className="nye-modal-form" noValidate onSubmit={book}>
          <div className="nye-modal-body">
            <div className="nye-event-strip"><strong>{catalog.title}</strong><span>{shortDate} IST · {catalog.venue}</span></div>
            {error && <p className="nye-alert" role="alert">{error}</p>}
            {!catalog.salesOpen && <p className="nye-alert">Bookings are not open yet. Prices and package details may change before sales open.</p>}
            {step === 'tickets' ? <>
              <div className="nye-category-switch" aria-label="Choose an experience">{(['ticket', 'table'] as const).map(kind => <button key={kind} type="button" aria-pressed={category === kind} onClick={() => setCategory(kind)}>{kind === 'ticket' ? 'Standing tickets' : 'Tables & Sofa Lounge'}{selection.some(p => p.kind === kind) ? ` (${selection.filter(p => p.kind === kind).reduce((n, p) => n + quantities[p.id], 0)})` : ''}</button>)}</div>
              {category === 'ticket' && <p className="nye-standing-note">{standingAreaNote}</p>}
              <div className="nye-ticket-list">{displayProducts.filter(p => p.kind === category).map(p => {
                const quantity = quantities[p.id] || 0;
                return <article key={p.id} className={`nye-ticket-row${quantity ? ' selected' : ''}`}><div className="nye-ticket-info"><small>{p.tier}{p.available > 0 && p.available <= 5 ? ` · ${p.available} left` : ''}</small><h4>{p.name}</h4><p>{p.pax} {p.pax === 1 ? 'guest' : 'guests'} per {p.kind === 'ticket' ? 'ticket' : 'package'}{p.chairs !== null ? ` · ${p.chairs} chairs` : ''}</p><PackageInfo productId={p.id} /><strong>{money(p.pricePaise)}</strong>{quantity > p.available && <p className="nye-ticket-warning">Only {p.available} available. Reduce this quantity.</p>}</div>
                  {quantity ? <div className="nye-quantity" role="group" aria-label={`${p.name} quantity`}><button type="button" aria-label={`Remove one ${p.name}`} onClick={() => updateQuantity(p.id, -1)}>−</button><output aria-live="polite" aria-label={`${p.name} selected quantity`}>{quantity}</output><button type="button" aria-label={`Add one ${p.name}`} disabled={!catalog.salesOpen || quantity >= Math.min(10, p.available)} onClick={() => updateQuantity(p.id, 1)}>+</button></div> : <button type="button" className="nye-add" aria-label={`Add ${p.name}`} disabled={!catalog.salesOpen || p.available === 0} onClick={() => updateQuantity(p.id, 1)}>{p.available === 0 ? 'Sold out' : 'Add +'}</button>}
                </article>;
              })}</div>
              <p className="nye-caption">{taxCaption} Couple tickets admit 2 guests. Packages show their full guest capacity. A, B and C tables include chairs for half that capacity.</p>
              <details className="nye-package-details"><summary>Explore food, beverages & exclusions</summary><BeverageGuide /></details>
              <details className="nye-floorplan"><summary>View the numbered venue layout ↗</summary><p className="nye-caption">Numbers identify the areas on the layout. Bookings are for a package category, without selecting a specific table or sofa number.</p><VenueLayout /></details>
              <a className="nye-guide-download" href={guestGuidePath} download>Download the guest guide PDF ↓</a>
              {unavailable && <p className="nye-alert" role="alert">Availability changed. Reduce any unavailable quantities before continuing.</p>}
            </> : <>
              <section className="nye-order-review"><div><h3>Your selection · {guests} {guests === 1 ? 'guest' : 'guests'}</h3><button type="button" className="nye-text-button" disabled={busy} onClick={() => setStep('tickets')}>Edit</button></div><div className="nye-summary">{selection.map(p => <p key={p.id}><span>{quantities[p.id]} × {p.name}<span className="nye-summary-capacity">{p.pax} {p.pax === 1 ? 'guest' : 'guests'} per {p.kind === 'ticket' ? 'ticket' : 'package'}{p.chairs !== null ? ` · ${p.chairs} chairs` : ''}</span><PackageInfo productId={p.id} /></span><strong>{money(p.pricePaise * quantities[p.id])}</strong></p>)}{discount > 0 && <p className="nye-discount"><span>Discount ({appliedCoupon?.coupon?.code})</span><strong>−{money(discount)}</strong></p>}{tax > 0 && <p><span>Tax ({catalog.taxPercent}%)</span><strong>{money(tax)}</strong></p>}<p className="nye-total"><span>Total to pay</span><strong>{money(total)}</strong></p></div><p className="nye-caption">{taxCaption} Full payment at booking.</p></section>
              {selectedPackageIds.length > 0 && <details className="nye-package-details nye-review-beverages"><summary>Review your food, beverages & exclusions</summary><BeverageGuide packageIds={selectedPackageIds} /></details>}
              <div className="nye-coupon-box">
                <label htmlFor="nye-coupon">Have a discount code?</label>
                <div className="nye-coupon-controls"><input id="nye-coupon" value={couponCode} maxLength={32} autoCapitalize="characters" autoComplete="off" placeholder="Enter discount code" disabled={busy || couponBusy} aria-describedby="nye-coupon-feedback" onChange={e => { setCouponCode(e.target.value.toUpperCase()); clearCoupon(); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void applyCoupon(); } }} /><button type="button" className="nye-secondary" disabled={busy || couponBusy || !couponCode.trim()} onClick={() => void applyCoupon()}>{couponBusy ? 'Applying…' : 'Apply'}</button>{couponCode && <button type="button" className="nye-text-button" disabled={busy} onClick={() => { setCouponCode(''); clearCoupon(); }}>Remove</button>}</div>
                <div id="nye-coupon-feedback" aria-live="polite">{couponError ? <p className="nye-ticket-warning">{couponError}</p> : appliedCoupon?.coupon ? <p className="nye-coupon-success">{appliedCoupon.coupon.code} applied. You save {money(discount)}{appliedCoupon.coupon.scope === 'standing' ? ' on standing tickets' : appliedCoupon.coupon.scope === 'tables' ? ' on tables and sofa lounges' : ''}.</p> : <p>One code per booking. Apply it to see your savings before paying.</p>}</div>
              </div>
              <div className="nye-details-form"><h3>Who’s joining us?</h3><p className="nye-caption">One contact for your group. No account needed.</p>
                {([{ key: 'name', title: 'Full name', type: 'text', placeholder: 'Your full name', autocomplete: 'name', max: 100 }, { key: 'phone', title: 'WhatsApp number', type: 'tel', placeholder: '98765 43210', autocomplete: 'tel', max: 25 }, { key: 'email', title: 'Email address', type: 'email', placeholder: 'you@example.com', autocomplete: 'email', max: 200 }] as const).map(field => <label key={field.key} htmlFor={`nye-${field.key}`}>{field.title}<input id={`nye-${field.key}`} name={field.key} required disabled={busy} type={field.type} autoComplete={field.autocomplete} maxLength={field.max} placeholder={field.placeholder} value={contact[field.key]} aria-invalid={!!fieldErrors[field.key]} aria-describedby={fieldErrors[field.key] ? `nye-${field.key}-error` : field.key === 'phone' ? 'nye-phone-help' : undefined} onChange={e => { setContact({ ...contact, [field.key]: e.target.value }); setFieldErrors(previous => ({ ...previous, [field.key]: undefined })); }} />{fieldErrors[field.key] && <span className="nye-field-error" id={`nye-${field.key}-error`}>{fieldErrors[field.key]}</span>}{field.key === 'phone' && <span className="nye-caption" id="nye-phone-help">Use the WhatsApp number where you want your ticket. India (+91) by default; include the country code for other countries.</span>}</label>)}
              </div>
              <BookingTerms event={catalog} />
              <label className="nye-accept"><input type="checkbox" required disabled={busy} checked={accepted} aria-invalid={!!fieldErrors.terms} aria-describedby={fieldErrors.terms ? 'nye-terms-error' : undefined} onChange={e => { setAccepted(e.target.checked); setFieldErrors(previous => ({ ...previous, terms: undefined })); }} /><span>I accept the entry terms and cancellation policy above.</span></label>
              {fieldErrors.terms && <p className="nye-field-error" id="nye-terms-error">{fieldErrors.terms}</p>}
              <p className="nye-caption">Pay securely with Razorpay. Your QR ticket is available to download after payment confirmation.</p>
            </>}
          </div>
          <footer className="nye-modal-footer"><div aria-live="polite"><strong>{money(total)}</strong><p>{packages ? `${packages} ${packages === 1 ? 'package' : 'packages'} · ${guests} ${guests === 1 ? 'guest' : 'guests'}` : 'Choose tickets to continue'}</p>{tax > 0 && <small>Includes {money(tax)} tax</small>}</div>{step === 'tickets' ? <button key="proceed" className="nye-button" type="button" disabled={!canProceed} onClick={e => { e.preventDefault(); proceed(); }}>Proceed →</button> : <button key="pay" className="nye-button" type="submit" disabled={!canProceed || couponBusy || (!!couponCode.trim() && !appliedCoupon)}>{busy ? 'Opening payment…' : `Pay ${money(total)} →`}</button>}</footer>
        </form>}
      </div>
    </div>}
  </main>;
}
