export const RESERVATION_RESPONSE_UNAVAILABLE =
  'We could not retrieve your booking confirmation. Your reservation may already be saved. Please contact Akan before booking again.';

type ReservationConfirmation = {
  ok: true;
  reservationId: string;
  qrToken?: string;
  qrUrl?: string;
};

export async function readReservationConfirmation(response: Response): Promise<ReservationConfirmation> {
  const payload: unknown = await response.json().catch(() => null);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(RESERVATION_RESPONSE_UNAVAILABLE);
  }
  const result = payload as Record<string, unknown>;
  if (!response.ok || result.ok !== true) {
    // Only show expected validation errors; a server/proxy error may occur
    // after saving the booking and must not prompt another submission.
    throw new Error(response.status >= 400 && response.status < 500 && typeof result.message === 'string'
      ? result.message : RESERVATION_RESPONSE_UNAVAILABLE);
  }
  if (typeof result.reservationId !== 'string' || !result.reservationId.trim()) {
    throw new Error(RESERVATION_RESPONSE_UNAVAILABLE);
  }
  return result as ReservationConfirmation;
}
