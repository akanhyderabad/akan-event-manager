# New Year paid ticketing

Promotes **NYE Revelry / Ram Miriyala Live, 31 December 2026 at 9 PM IST**,
welcoming 2027, with **full payment at booking**. This change is local; it does
not deploy or open production sales.

## Setup and operation

- Public: `/new-year-2026`, plus a homepage banner when published.
- Staff: Events → **New Year Ticket Sales**, `/admin/ticket-sales`.
- Payments: existing Settings → Razorpay. Secret keys stay on the dashboard.
- Default state: unpublished, sales closed. Select the live 31 December event,
  confirm prices, tax treatment/rate, inclusions, entry/age terms, cancellation
  policy, support phone and end time before opening sales.

Initial draft rates/inventory came from the **main Ram Miryala sheet**, read on
5 December 2026. This is an initial snapshot, not an automatic Sheets sync:
<https://docs.google.com/spreadsheets/d/1z99HesmpRR5PxF3npkm230r-kWvoldagz5_ZgpWtUTA/edit#gid=742601826>.

| Package | Early bird | Phase 1 | Phase 2 | Package inventory | Guests/package |
|---|---:|---:|---:|---|---:|
| Fan Pit Stag | ₹4,999 | ₹5,999 | ₹6,999 | 10 / 32 / 38 | 1 |
| Fan Pit Couple | ₹8,999 | ₹9,999 | ₹11,999 | 10 / 24 / 26 | 2 |
| Standing Stag | ₹3,999 | ₹4,999 | ₹5,999 | 20 / 64 / 76 | 1 |
| Standing Couple | ₹6,999 | ₹8,999 | ₹9,999 | 10 / 48 / 62 | 2 |
| A Table | ₹99,000 fixed | — | — | 18 | 8 (4 chairs) |
| A Sofa | ₹1,19,000 fixed | — | — | 3 | 10 |
| B Table | ₹69,000 fixed | — | — | 16 | 6 (3 chairs) |
| C Table | ₹39,000 fixed | — | — | 20 | 4 (2 chairs) |

Initial total capacity: **950 guests**. Staff change the active ticket phase
manually. Table prices are independent of phases. Sold-out bands never silently
advance to a more expensive price. Prices and inventory are editable in admin;
paid orders retain their original amounts, categories, inclusions and terms.

## Customer purchase flow

The event page opens a two-step booking panel: choose ticket/table quantities,
then review the total and enter one contact for the group. Plus/minus controls
show package capacity, with the total and next action fixed at the bottom on
mobile and desktop. Back and Close preserve the cart and contact details.
Terms are available inside the panel. Indian ten-digit numbers receive +91;
other numbers require an explicit country code.

Only the final Pay action creates a payment order. Saved bookings are recovered
before allowing a new checkout; a status failure preserves the existing order.
Payment status is checked after the Razorpay script loads and before reopening
payment, and older pending responses cannot replace a confirmed/refunded state.
The booking panel yields focus to Razorpay and resumes on dismissal.

Public checkout regression checks: `node --test scripts/ticket-checkout.test.cjs`
from `akan-events-app`. These inject synthetic status/gateway functions and make
no external payment requests.

## Razorpay launch requirements

1. Configure matching **test** keys and a webhook secret in existing settings.
2. Register `https://events.akanhyd.com/api/payments/webhook` (or the public
   staging equivalent) for `payment.captured`. Localhost cannot receive webhooks.
3. Test success, failure, abandoned checkout and confirmation after the browser
   closes. Automated tests use a fake gateway, not a real Razorpay account.
4. Configure matching **live** keys, live webhook registration and secret.
   Confirm automatic capture in Razorpay, then publish/open sales. Finish pending
   orders before rotating their payment keys.

The server calculates the full total in integer paise. Exclusive tax is rounded
once per order; no extra gateway fee is added. An immediate SQLite transaction
holds inventory for up to 15 minutes (never later than event start). Repeated
request keys reuse the order. A changed price/policy requires a fresh quote.
Test and live inventory and totals are separate.

Browser verification checks the stored order ID, signature, gateway payment ID,
captured status, INR currency and exact amount. The signed webhook uses the same
atomic, idempotent fulfilment. Late captures are confirmed only if capacity is
still available and the event remains valid. Otherwise the paid order is marked
**attention**, money stays in collections, and no pass is issued; staff arrange
a refund with the guest.

## Tickets, check-in and refunds

Confirmation provides a downloadable QR PDF. The browser saves the last booking
reference for recovery. This feature does not send automatic email or WhatsApp
ticket notifications; the existing cover-voucher template is not used for
admission tickets. Tickets do not load cover wallets. Package inclusions and any
redeemable cover must be confirmed separately; an internal F&B settlement split
does not establish customer wallet entitlement.

The admin page shows collected/refunded/net amounts, confirmed guests, pending
orders and paid orders needing attention. Staff can download a guest’s pass
again from the booking details if it is lost. Test transactions are labelled and
excluded from live totals. Search by guest name, phone, reference or status.

A phone camera opens the QR's authenticated ticket-sales page. The random
256-bit token grants receipt/PDF access, not check-in authority. Staff can check
in part of a group without exceeding booked capacity. Repeated check-in requests
reuse an idempotency key. Entry opens four hours before the start and closes at
the configured end. Test tickets cannot admit guests.

Staff may record a **full refund already paid**, with method, reference, reason
and staff identity. It invalidates the pass, releases inventory and adjusts
totals exactly once. It is allowed only before any guest has checked in. It does
not send a Razorpay refund. Partial refunds are not supported for these orders.
Refunds made outside the portal must also be recorded here to void the pass.

## Implementation and validation

- Dashboard: `src/lib/ticket-sales*.ts`, `/api/ticket-sales/*`, and the existing
  signed `/api/payments/webhook` endpoint.
- Public proxies forward only catalog, checkout, verify, status and pass routes,
  never staff actions. Staff authorization checks active users and page access.
- `src/lib/db.ts` runs the additive migration: campaign configuration, orders,
  check-ins and rate-limit tables. Existing wallet/reservation/payment records
  are not reinterpreted or credited.
- Run `node --test scripts/ticket-sales.test.cjs` and the existing regression
  suite from the dashboard using its compatible Node runtime. Fixtures use
  disposable SQLite and synthetic keys, with all Razorpay calls mocked.
- Build both applications. Temporary builds with dependencies symlinked outside
  the public app can use `next build --webpack`.

## Deployment and rollback

Follow the existing Hostinger/OpenLiteSpeed/systemd runbook. Deploy both apps
together, preserving live source differences and the shared data directory.
Back up SQLite consistently before migration. Retain the public production
`ASSET_PREFIX=/_publicapp`. Existing `/`, `/admin`, `/api` and `/api/dashboard`
routing covers all new paths; no new host is required.

Close sales before rollback. Preserve the new tables and paid records; never
restore an older database automatically. Older dashboard code cannot fulfil
ticket-sale webhooks, so reconcile outstanding payments before rollback or keep
the new callback handler running. Legacy cover/reservation APIs remain intact.
