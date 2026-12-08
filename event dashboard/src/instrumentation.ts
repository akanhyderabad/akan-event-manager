export async function register() {
  // Opt in only on the persistent dashboard server, never on builds or previews.
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build' && process.env.TICKET_WHATSAPP_WORKER === '1') {
    const { startTicketWhatsAppWorker } = await import('./lib/ticket-whatsapp-worker');
    startTicketWhatsAppWorker();
  }
}
