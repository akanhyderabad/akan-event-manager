'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { extractTicketToken } from '@/lib/ticket-qr';

/** Opening a ticket is read-only; staff confirm the arriving guest count separately. */
export function TicketQrScanner({ onDetected, onClose }: { onDetected: (token: string) => void; onClose: () => void }) {
  const id = `ticket-reader-${useId().replace(/:/g, '')}`;
  const dialog = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(true);
  const [manual, setManual] = useState('');
  const [retry, setRetry] = useState(0);
  const onDetectedRef = useRef(onDetected);
  const closeRef = useRef(onClose);
  const delivered = useRef(false);
  const shutdown = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => { onDetectedRef.current = onDetected; closeRef.current = onClose; }, [onDetected, onClose]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key !== 'Tab') return;
      const elements = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input') || []);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); document.body.style.overflow = overflow; previous?.focus(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let running = false;
    let stopping: Promise<void> | null = null;
    let scanner: import('html5-qrcode').Html5Qrcode | null = null;
    const stop = () => {
      if (stopping) return stopping;
      if (!scanner || !running) return Promise.resolve();
      running = false;
      stopping = scanner.stop().catch(() => {}).then(() => { try { scanner?.clear(); } catch {} });
      return stopping;
    };
    const previousShutdown = shutdown.current;
    const start = (async () => {
      try {
        await previousShutdown;
        if (cancelled) return;
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (cancelled) return;
        scanner = new Html5Qrcode(id, { verbose: false, formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
        await scanner.start({ facingMode: 'environment' }, {
          fps: 10,
          qrbox: (width, height) => { const size = Math.floor(Math.min(width, height) * .8); return { width: size, height: size }; },
        }, decoded => {
          if (cancelled || delivered.current) return;
          const token = extractTicketToken(decoded);
          if (!token) { setError('This is not an AKAN admission ticket QR. Use the QR on the booking PDF.'); return; }
          delivered.current = true;
          void stop().then(() => { if (!cancelled) onDetectedRef.current(token); });
        }, () => {});
        running = true;
        // Closing while permission/start is pending must still release the camera.
        if (cancelled || delivered.current) await stop();
        if (!cancelled) setStarting(false);
      } catch (e) {
        if (cancelled) return;
        const message = e instanceof Error ? e.message : String(e);
        setError(/permission|denied|notallowed/i.test(message)
          ? 'Camera access is blocked. Allow camera access in your browser settings and retry, or paste the QR link below.'
          : 'The camera could not start. Retry on a phone with camera access, or paste the QR link below.');
        setStarting(false);
      }
    })();
    return () => { cancelled = true; shutdown.current = start.then(stop); };
  }, [id, retry]);

  function lookup() {
    const token = extractTicketToken(manual);
    if (!token) { setError('Paste the full AKAN admission QR link or its 64-character ticket code.'); return; }
    if (delivered.current) return;
    delivered.current = true;
    onDetectedRef.current(token);
  }
  return <div className="ticket-scan-backdrop">
    <div ref={dialog} className="ticket-scan-dialog" role="dialog" aria-modal="true" aria-labelledby="ticket-scan-title">
      <div className="ticket-scan-heading"><h2 id="ticket-scan-title">Scan booking QR</h2><button type="button" onClick={onClose} aria-label="Close scanner">Close</button></div>
      <p>Point your camera at the QR on the guest’s admission ticket PDF.</p>
      <div id={id} className="ticket-scan-camera" />
      {starting && <p role="status">Starting camera…</p>}
      {error && <p role="alert" className="sale-message">{error}</p>}
      {!starting && error && <button type="button" onClick={() => { setError(''); setStarting(true); setRetry(value => value + 1); }}>Retry camera</button>}
      <form onSubmit={event => { event.preventDefault(); lookup(); }}>
        <label htmlFor={`${id}-manual`}>Or paste the QR link<input id={`${id}-manual`} value={manual} onChange={event => setManual(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        <button className="primary" disabled={!manual.trim()}>Open booking</button>
      </form>
      <p>Scanning opens the booking. Confirm the number of arriving guests before check-in.</p>
    </div>
  </div>;
}
