import type { TicketReceipt } from './ticket-sales';

export function normalizePhone(value: string): string {
  const phone = value.replace(/[\s()-]/g, '');
  return /^\d{10}$/.test(phone) ? `+91${phone}` : phone;
}

const terminalStatuses = new Set(['confirmed', 'attention', 'refunded']);
const unsettledStatuses = new Set(['creating', 'pending', 'expired']);

export function reconcileTicketReceipt(previous: TicketReceipt | null, incoming: TicketReceipt): TicketReceipt {
  if (!previous || previous.id !== incoming.id) return incoming;
  // Polling and payment verification can finish out of order.
  if (previous.status === 'refunded' && incoming.status !== 'refunded') return previous;
  if (terminalStatuses.has(previous.status) && unsettledStatuses.has(incoming.status)) return previous;
  return incoming;
}

export async function prepareTicketPayment(
  checkout: { token: string; expiresAt: number },
  dependencies: {
    loadGateway: () => Promise<void>;
    readStatus: (token: string) => Promise<TicketReceipt>;
    now?: () => number;
  },
): Promise<TicketReceipt> {
  await dependencies.loadGateway();
  // A prior attempt may be confirmed while the payment gateway is loading.
  const receipt = await dependencies.readStatus(checkout.token);
  if (receipt.status === 'pending' && checkout.expiresAt <= (dependencies.now ?? Date.now)()) {
    throw new Error('Your booking hold expired. Please check its status before starting again.');
  }
  return receipt;
}
