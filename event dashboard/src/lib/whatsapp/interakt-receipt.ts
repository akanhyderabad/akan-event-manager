import { createHmac, timingSafeEqual } from 'crypto';
import type { ReceiptState } from './wallet-delivery-state';

export function verifyInteraktSignature(raw: Buffer, signature: string | null, secret: string) {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

const types: Record<string, ReceiptState> = {
  message_api_sent: 'sent', message_api_delivered: 'delivered', message_api_read: 'read', message_api_failed: 'failed',
};
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function parseInteraktReceipt(payload: unknown) {
  const body = object(payload);
  const state = typeof body.type === 'string' && Object.hasOwn(types, body.type) ? types[body.type] : null;
  const message = object(object(body.data).message);
  if (!state || typeof message.id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,200}$/.test(message.id)) return null;
  const callback = object(object(message.meta_data).source_data).callback_data;
  const attemptId = typeof callback === 'string' ? /^wallet_pass_attempt:([a-f0-9-]{36})$/i.exec(callback)?.[1] : undefined;
  // Unknown codes remain visible, but free-text error messages could echo a PIN.
  const code = String(message.channel_error_code ?? '');
  return { messageId: message.id, attemptId, state, errorCode: /^\d{1,10}$/.test(code) ? code : null };
}
