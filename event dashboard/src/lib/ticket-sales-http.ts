import { NextResponse } from 'next/server';
import { getSession } from './auth';
import { getUser } from './users';
import { canAccessPageId } from './permissions';
import { SaleError } from './ticket-sales';

export const saleJson = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });
export function saleFailure(error: unknown) {
  return saleJson({ ok: false, message: error instanceof SaleError ? error.message : 'Unable to complete this request. Please try again.' }, error instanceof SaleError ? error.status : 500);
}
export async function saleStaff() {
  const session = await getSession();
  if (!session) throw new SaleError('Please sign in.', 401);
  const user = getUser(session.sub);
  if (!user?.active || !canAccessPageId(user.role, user.permissions, 'ticket-sales')) throw new SaleError('Ticket sales access required.', 403);
  return session;
}
