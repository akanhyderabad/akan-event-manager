# New Year paid ticketing

Promotes **NYE Revelry / Ram Miryala Live, 31 December 2026 at 9 PM IST**,
welcoming 2027, with **full payment at booking** when sales open. Deployed on
**5 December 2026**: the promotion page and homepage banner are live at
[events.akanhyd.com/new-year-2026](https://events.akanhyd.com/new-year-2026),
while ticket sales remain closed (`published: true`, `salesOpen: false`,
campaign revision 2). See the release record in
[VPS_DEPLOYMENT_RUNBOOK.md](VPS_DEPLOYMENT_RUNBOOK.md#11-new-year-ticketing-release--5-december-2026).

## Setup and operation

- Public: `/new-year-2026`, plus a homepage banner when published.
- Staff: Events → **New Year Ticket Sales**, `/admin/ticket-sales`.
- Payments: existing Settings → Razorpay. Secret keys stay on the dashboard.
- Default state: unpublished, sales closed. The guest pricing PDF confirms
  tax-inclusive prices and the beverage packages below. Select the live
  31 December event and confirm final prices, entry/age terms, cancellation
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
| Sofa Lounge | ₹1,19,000 fixed | — | — | 3 | 10 |
| B Table | ₹69,000 fixed | — | — | 16 | 6 (3 chairs) |
| C Table | ₹39,000 fixed | — | — | 20 | 4 (2 chairs) |

Initial total capacity: **950 guests**. Staff change the active ticket phase
manually. Table prices are independent of phases. Sold-out bands never silently
advance to a more expensive price. Prices and inventory are editable in admin;
paid orders retain their original amounts, categories, inclusions and terms.

## Guest pricing and layout update — 5 December 2026

The owner-supplied `AKAN-NYE-Guest-Pricing-and-Layout.pdf` confirms that all
prices in the table above include taxes; no additional tax is added at checkout.
It corrects the artist spelling to **Ram Miryala** and identifies these areas:

| Area | Locations | Guests/package | Chairs/package | Beverage package |
|---|---|---:|---:|---|
| Sofa Lounge | S1–S3 | 10 | Not specified | Gold |
| A Table | A1–A18 | 8 | 4 | Gold |
| B Table | B1–B16 | 6 | 3 | Silver |
| C Table | C1–C20 | 4 | 2 | Silver |
| Fan Pit / Standing | Respective floor-plan areas | 1 stag / 2 couple | Not specified | IMFL |

IMFL lists Black Dog or 100 Pipers, Smirnoff, Greater Than and Sula Red & White.
Gold lists J.W. Black Label or Chivas Regal 12 Years, Absolut, Bombay Sapphire,
and J.C Red & White or A.G Red & White. Silver lists Ballantine's Finest, Red
Label or Jameson, Absolut, Beefeater, and the same wine options as Gold.
All packages list Bacardi White Rum / Dark Rum, Rice Lager, Cider, Witbier,
cocktails, mocktails and aerated drinks. Service includes any two whiskies,
one vodka and one wine brand from the listed options, subject to availability;
the standard pour is 30 ml. Breezer, shots, Red Bull, ginger ale and tonic water
are excluded. The document does not establish unlimited service, food
inclusions, an end time, age restrictions or a cancellation policy.

New campaign defaults include these details. Existing saved campaigns are
**not overwritten on startup**. After reviewing the saved campaign, apply the
explicit maintenance command from the deployed dashboard directory:

```sh
node scripts/update-ticket-guest-details.cjs --db /home/events.akanhyd.com/shared/data/eventcover.db
```

The default command is read-only: it reports proposed fields and any differences
between saved prices and the PDF. Review that output first. The following apply
example uses revision 2; replace it with the exact revision from the reviewed
output, and supply the actual operator identity:

```sh
node scripts/update-ticket-guest-details.cjs --db /home/events.akanhyd.com/shared/data/eventcover.db --apply --expected-revision 2 --actor 'deployment:guest-pricing-review' --backup-dir /root/akan-nye-backups/guest-details-20261205
```

Apply refuses open sales, a stale revision or mismatching prices. It preserves
the linked event, publication/sales flags, staff terms, cancellation policy,
end time, support phone, tax percentage, inventory and every saved price.
Only the artist spelling (including that spelling within the introduction),
Sofa Lounge display name, tax treatment and reviewed inclusions change. A private
0600 config backup is written outside the application before the existing
`saveSaleConfig` validation/audit path updates the campaign and increments its
revision. Global settings and existing order lines, amounts and snapshots are
hash-checked inside the transaction and must remain unchanged. Repeating an
already-applied update is a no-op. Never restore the full production database to
undo this content update.

The public catalog now includes every product's saved `pricePhases` (phase ID,
label and paise price), including fixed-price tables. Only the admin-selected
active phase determines the payable checkout price. New bookings snapshot the
reviewed inclusions; existing bookings retain the terms and amounts captured
when they were created.

Verification: `node --test scripts/ticket-sales.test.cjs scripts/ticket-guest-details.test.cjs`
uses disposable SQLite and synthetic data. Coverage includes tax-inclusive
checkout totals, phase prices, read-only dry runs, explicit persisted updates,
private backups, revision/price/open-sales guards and unchanged existing order
snapshots and global settings.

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
- Public proxies forward only catalog, quote, checkout, verify, status and pass routes,
  never staff actions. Staff authorization checks active users and page access.
- `src/lib/db.ts` runs the additive migration: campaign configuration, orders,
  check-ins and rate-limit tables. Existing wallet/reservation/payment records
  are not reinterpreted or credited.
- Run `node --test scripts/ticket-sales.test.cjs` and the existing regression
  suite from the dashboard using its compatible Node runtime. Fixtures use
  disposable SQLite and synthetic keys, with all Razorpay calls mocked.
- Build both applications. Temporary builds with dependencies symlinked outside
  the public app can use `next build --webpack`.

## Discount coupons

In **New Year Ticket Sales → Discount coupons**, staff with ticket-sales access
can create, edit or disable codes. Select standing tickets (General Standing and
Fan Pit), tables/sofa lounges, or both; enter a percentage or fixed rupee amount
and an expiry date/time in India time. Codes are case-insensitive, reusable,
and limited to one per booking. Fixed discounts apply once per booking, capped
at the eligible packages' subtotal. Added tax is calculated after the discount;
the payable total must remain at least ₹1. This does not add free tickets.

Guests enter a code at **Your details → Have a discount code? → Apply**. The
server returns a quote without reserving inventory or calling Razorpay. Cart
changes require reapplication. Checkout revalidates expiry, eligibility, coupon
revision and the reviewed total before reserving stock or creating a payment
order. Once created, a payment order retains its agreed discount even if the
code later changes or expires. Payment capture still verifies the exact stored
amount, currency, order and signature. Refund records use the actual paid total.

The additive `ticket_sale_coupons` and `ticket_sale_discounts` tables store coupon
rules and immutable per-order snapshots. Prices on individual order lines remain
gross; subtract the saved discount before tax to reconcile the total. Receipts,
admin booking details and the PDF show the code and savings. Legacy bookings
have zero discount. Coupon changes are audited; codes are disabled, not deleted.
No environment variable or Interakt template change is required.

`GET/POST /api/ticket-sales/coupons` is staff-only; mutation checks same origin.
Public `POST /api/ticket-sales/quote` is rate-limited independently of checkout
and is available through the existing allowlisted dashboard proxy. No public
coupon listing is exposed. Never seed sample coupons into production.

Before release, back up SQLite and build both apps. Coupon rollback to the
immediately preceding ticket-sales release preserves stored order totals,
Razorpay verification, check-in and refunds, but hides coupon controls and
receipt discount breakdowns. Keep the additive tables; never restore old data.

Validation: dashboard ticket-sales, ticket-QR, guest-details and wallet-voucher
suites (49 checks); public checkout, marketing and coupon suites (19 checks),
both production builds and targeted public ESLint. Local browser QA covered
creation, editing, IST expiry, fixed-once and percentage totals, cart changes,
disabling and removal with synthetic data and no payment/message submission.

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

## Admin website analytics

Open **New Year Ticket Sales → Analytics** (or `/admin/ticket-sales?view=analytics`).
This report counts visits to `/` and `/new-year-2026`, New Year cart opens,
checkout details views, and verified live paid bookings. Today, 7-day, 30-day
and custom date ranges use Asia/Kolkata, with daily totals and refunded/net
amounts. Ordinary event reservation funnels remain in Event Analytics.

Traffic is first-party and independent of Meta/GA. A random in-memory page-load
ID deduplicates repeated clicks/remounts. Refreshing the browser starts a new
visit; this does not measure unique people or attributed conversion. No cookies,
contact details, access tokens, URL query strings, IPs or referrers are stored.
Local previews and test-mode ticketing do not contribute. Collection requires
the promotion to be published and Razorpay mode to be live.

`POST /api/dashboard/ticket-sales/track` proxies bounded, same-origin activity to
`POST /api/ticket-sales/track`. Only the three known activity kinds and two pages
are accepted. Requests have transient rate limits; tracking errors never block
checkout. No payment amount or booking success is accepted from the browser.
`GET /api/ticket-sales/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD` requires active
staff with ticket-sales access and returns uncached aggregates and unpaid
checkout details (maximum 366 days).

### Abandoned carts

Within **New Year Ticket Sales → Analytics**, the date filter applies to the
cart opening for anonymous visits and the latest Pay submission for contacts.

- Cart only counts New Year cart opens at least 30 minutes old with no checkout
  on that page load, even if checkout happened after midnight. A later checkout
  removes that visit from the count. Page reloads can count separately.
- The guest list uses only existing live orders created by valid Pay submissions.
  No new personal information is collected on the public site. Never subtract
  paid bookings from visits to estimate how many guests can be identified.
- Group attempts by event and phone across all dates. Ignore test attempts and
  exclude groups with an active hold, capture, refund or payment under review.
  The latest expired attempt contributes its package selection, guest count and
  discounted final total once. An order without a gateway order ID is labelled
  “Payment did not start”. Refresh to pick up new submissions or late payments.
- The list shows the submitted name, phone, email, booking ID and attempt time.
  Search runs locally. No reminders are triggered. Unpaid value is separate
  from collections and does not represent booked revenue.

This dashboard-only report reads existing order and visit rows without
changing the checkout, schema or public tracking payload.

### Payment and visit history

Paid bookings come from `ticket_sale_orders`, by `paid_at`, with confirmed or
refunded live status. Gross collections use stored final totals after discounts;
refund/net figures describe those bookings' current refund status, not cash
movement on the refund date. Pending, expired, test and unresolved attention
payments are excluded. Existing bookings are available immediately, but earlier
traffic cannot be reconstructed. The report shows the tracking start time.

Schema adds `ticket_web_visits` (unique visit/page/kind),
`ticket_web_analytics_meta` (one tracking-start timestamp) and read indexes.
Back up the shared SQLite DB before deployment, validate schema on a copy, then
release both apps. No new secrets, environment variables or dependencies are
required. Roll back code pointers only; retain these additive tables and data.

The live OpenLiteSpeed proxy can append a second, identical `Origin` header.
The public tracking proxy accepts repeated identical origins only, rejects mixed
origins, and forwards one validated origin to the dashboard. Verify tracking
through the real HTTPS domain as well as loopback when releasing changes; direct
loopback requests do not reproduce this header behavior.

## Expired booking recovery — 14 December 2026

The landing-page buttons now use the server-confirmed receipt status instead of
merely checking whether a checkout token is saved in the browser. An expired
hold with no recorded payment shows **Book now**, including the standing/table
sections and mobile booking bar. The expired receipt also has a Book now action.

Starting again rechecks the old receipt before refreshing availability and
clearing the old checkout, quantities, coupon, terms acceptance and request key.
A late confirmed payment, payment needing attention, changed status or failed
status request keeps the existing booking visible. Customers can separately
choose **Already paid? Check previous payment** before starting over. Confirmed
and refunded bookings remain accessible with their existing explicit action to
start another booking.

The page rechecks status at the hold deadline and on tab return, even after the
short payment polling window ends. A delayed pending response cannot overwrite
an expired receipt; later paid confirmations still take priority. There is no
payment, inventory or database migration in this public-app-only fix.

Regression coverage is in `scripts/ticket-checkout.test.cjs`; also run the coupon
and ticket-marketing tests. Deployment must preserve `ASSET_PREFIX=/_publicapp`.
