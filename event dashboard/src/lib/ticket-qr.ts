/** Parse only issued admission QR formats; a scan never navigates to an arbitrary URL. */
export function extractTicketToken(text: string): string | null {
  const raw = text.trim();
  if (/^[a-f0-9]{64}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    if (url.origin !== 'https://events.akanhyd.com' || url.username || url.password ||
        url.pathname !== '/admin/ticket-sales' || url.searchParams.getAll('ticket').length !== 1) return null;
    const token = url.searchParams.get('ticket') || '';
    return /^[a-f0-9]{64}$/.test(token) ? token : null;
  } catch { return null; }
}
