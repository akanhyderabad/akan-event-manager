import { drainTicketWhatsApp } from './ticket-whatsapp';

// One timer per Node server. SQLite claims also protect multiple server processes.
const worker = globalThis as typeof globalThis & { akanTicketWorker?: ReturnType<typeof setInterval> };
export function startTicketWhatsAppWorker() {
  if (worker.akanTicketWorker) return;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try { await drainTicketWhatsApp(); }
    catch { console.error('Ticket WhatsApp queue needs attention; pending work is retained.'); }
    finally { busy = false; }
  }
  worker.akanTicketWorker = setInterval(() => { void tick(); }, 5000);
  worker.akanTicketWorker.unref();
  void tick();
}
