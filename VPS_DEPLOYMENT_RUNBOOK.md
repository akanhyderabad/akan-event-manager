# VPS Deployment Runbook — events.akanhyd.com (recorded topology)

For the New Year ticketing release, follow the additional setup and
rollback notes in [NEW_YEAR_TICKETING.md](NEW_YEAR_TICKETING.md). Deploy both apps
with sales closed, back up SQLite before the additive migration, and verify
Razorpay capture/webhook delivery before opening sales. Code rollback must not
strand outstanding paid ticket orders or overwrite the shared database.

> This document records the deployment verified by SSH on **2026-06-29**.
> Documentation reviewed against repository source on **2026-10-11**; the server was
> not re-inspected during that review. Verify current units, paths, routing, and runtime
> before deploying. See [AGENTS.md](AGENTS.md) and [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md).
> It supersedes the earlier planning draft (which proposed a single unified app on PM2
> port 5002 — that plan was NOT followed). The real deployment uses **two separate
> Next.js apps managed by systemd** behind OpenLiteSpeed.

## 1) Server

### Public SEO release — 21 November 2026

The public and dashboard units, ports, vendored Node runtime and live event feed
were rechecked through Hostinger's VPS console. The public homepage update was
built and tested in isolation, then published to
`/home/events.akanhyd.com/public-app/releases/seo-20261121`.
`public-app/current` now points to that release. Before this deployment, public
`current` was a regular directory; it was preserved in
`public-app/releases/before-seo-20261121` as the rollback target. Do not assume
all other `current` paths are symlinks without inspecting them.

This release applies a focused patch to the existing server source, which had
differences from the local checkout. It is not tied to a new Git commit. Existing
server configuration and dependencies were preserved; `ASSET_PREFIX=/_publicapp`
was retained. Dashboard code, database, units, routing and the unrelated corporate
service were not modified. Both event services were active after publication.

Public TypeScript, targeted ESLint and production build checks passed locally
and on the VPS. The isolated preview and live homepage served HTTP 200, contained
the confirmed event in their initial HTML, and used the correct asset prefix.
The live event detail page and mobile layout were checked without submitting a
reservation. The temporary preview service on port 3202 was stopped.

To roll back this public-only release, atomically repoint `public-app/current` to
the preserved `before-seo-20261121` release and restart `events-public.service`.
Do not restore or modify the dashboard database. Recheck homepage, assets and
public-to-dashboard requests after rollback.

- Host: `89.116.21.19` (Hostinger), hostname `srv1527568.hstgr.cloud`
- OS: AlmaLinux 9 (kernel 5.14)
- Access: `ssh root@89.116.21.19` (key: local `~/.ssh/id_rsa`)
- Web server: OpenLiteSpeed (ports 80 / 443)
- Control panel: CyberPanel (port 8090), OLS admin (7080)
- Site user: `event5757`, domain home: `/home/events.akanhyd.com`
- Process manager for events apps: **systemd** (NOT PM2)
- Unrelated: PM2 runs `akan-backend` on `127.0.0.1:5001` (corporate site) — DO NOT TOUCH.

## 2) The two apps

| | Public events page | Admin dashboard |
|---|---|---|
| systemd unit | `events-public.service` | `events-akanhyd.service` |
| Port (loopback) | `127.0.0.1:3201` | `127.0.0.1:3200` |
| App dir (`current` symlink) | `/home/events.akanhyd.com/public-app/current` | `/home/events.akanhyd.com/app/current` |
| Framework | Next.js 16.2.6 | Next.js 15.0.3 (the "eventcover" dashboard) |
| Node runtime | `/home/events.akanhyd.com/node/bin/node` (v20.20.2, vendored) | same |
| Start command | `next start -p 3201 -H 127.0.0.1` | `next start -p 3200 -H 127.0.0.1` |
| Boot | enabled, `Restart=always` | enabled, `Restart=always` |

Unit files live at `/etc/systemd/system/events-public.service` and
`/etc/systemd/system/events-akanhyd.service`. Both run as `User=event5757`,
`NODE_ENV=production`.

## 3) Routing — OpenLiteSpeed vhost

File: `/usr/local/lsws/conf/vhosts/events.akanhyd.com/vhost.conf`

Two proxy back-ends:
- `events-public-node`    → `127.0.0.1:3201`
- `events-dashboard-node` → `127.0.0.1:3200`

Path-prefix routing (most-specific prefix wins):

| Path | Routes to |
|---|---|
| `/` | public (3201) |
| `/admin` | dashboard (3200) |
| `/login` | dashboard (3200) |
| `/_next` | dashboard (3200) |
| `/_publicapp` | public (3201) — public app's static assets |
| `/api/dashboard` | public (3201) |
| `/api`, `/api/bookings` | dashboard (3200) |

TLS: Let's Encrypt — `/etc/letsencrypt/live/events.akanhyd.com/{privkey,fullchain}.pem`.

## 4) How one domain serves two Next apps (critical)

Both apps would collide on `/_next`. Resolved via env:

- Public app `.env.local`:
  - `ASSET_PREFIX=/_publicapp` → public assets served under `/_publicapp`, leaving `/_next` to the dashboard.
  - `DASHBOARD_API_BASE=http://127.0.0.1:3200` and `NEXT_PUBLIC_DASHBOARD_API_BASE=http://127.0.0.1:3200`
    → the public app's `/api/dashboard/*` proxy forwards server-to-server to the dashboard.

If `ASSET_PREFIX` is ever lost, the public page's CSS/JS will 404 (served by the wrong app).

## 5) Releases & data

- Release layout: each app has a `current` symlink to the live build + a `shared/` dir.
- SQLite DB: `/home/events.akanhyd.com/shared/data/eventcover.db` (WAL mode),
  symlinked into the dashboard release as `data/` so it persists across redeploys.
- Shared env: `/home/events.akanhyd.com/shared/env/.env.local`
  (Brevo SMTP, reservation webhook to `https://34.47.149.174/...`, `PUBLIC_BASE_URL=https://events.akanhyd.com`).
- NOTE: deployed `current` dirs are built artifacts, **not git checkouts** — there is no
  commit hash on the server tying running code to source. Track releases another way.

## 6) Env config reference

Shared (`shared/env/.env.local`) — also copied into the dashboard app:
```
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<approved SMTP username>
SMTP_PASS=<secret>
SMTP_FROM=events@akanhyd.com
SMTP_FROM_NAME=Akan Hyderabad
ADMIN_BOOKING_EMAIL=akanhyd.dev@gmail.com
PUBLIC_RESERVATION_WEBHOOK_URL=https://34.47.149.174/api/reservations/webhook/reservego
PUBLIC_RESERVATION_WEBHOOK_TOKEN=<secret>
PUBLIC_BASE_URL=https://events.akanhyd.com
NEXT_PUBLIC_BASE_URL=https://events.akanhyd.com
```
Public app (`public-app/current/.env.local`):
```
DASHBOARD_API_BASE=http://127.0.0.1:3200
NEXT_PUBLIC_DASHBOARD_API_BASE=http://127.0.0.1:3200
ASSET_PREFIX=/_publicapp
```

## 7) Operations

Status / logs:
```
systemctl status events-public.service events-akanhyd.service
journalctl -u events-public.service  -n 100 --no-pager
journalctl -u events-akanhyd.service -n 100 --no-pager
```
Restart after a config/env change:
```
systemctl restart events-public.service     # public page (3201)
systemctl restart events-akanhyd.service     # dashboard  (3200)
```
Reload OLS after a vhost change:
```
/usr/local/lsws/bin/lswsctrl reload
```
Liveness checks:
```
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3201/        # public  -> 200
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3200/admin   # admin   -> 307 (login redirect)
curl -sk -o /dev/null -w "%{http_code}\n" https://events.akanhyd.com/  # via OLS -> 200
```

## 8) Safe release procedure (per app)

A push to `origin/main` does not deploy these services. No GitHub Actions deployment workflow is checked in. Deploy only within an explicitly authorized production task.

### Preflight and backup

1. Confirm the intended full source commit and which apps changed. Changes to shared reservation/payment/tracking contracts require coordinated verification of both apps.
2. Inspect the current systemd units with `systemctl cat events-public.service events-akanhyd.service`, their working directories, Node version, `readlink -f` results for each `current` and dashboard `data`, and the OLS vhost. Record existing release targets for rollback. Do not assume a relative symlink depth from this document.
3. Take a consistent SQLite backup using SQLite's backup API or the CLI `.backup` command into a private backup location, then check the backup with `PRAGMA integrity_check`. Do not copy only the live `.db` while WAL writes are active. Preserve env/config and any other persistent state discovered during preflight; never put backups or credentials in Git.
4. Review `src/lib/db.ts` schema initialization/migrations against the existing DB. Starting new dashboard code can migrate data immediately. Validate on a private staging copy first; confirm whether old code remains compatible with the migrated schema.
5. Review public Meta production/test guards and dashboard test-event settings before production. Document any unresolved release blockers; a successful compile is not payment/QR/integration verification.

### Prepare releases without replacing the running version

1. Create a fresh release directory for each changed app under its existing app parent. Keep the old release. Copy that app's source and lockfile, excluding `.env*`, `data`, local `node_modules`, and build caches from the developer machine; restore only approved server configuration separately.
2. Install with `npm ci` on the target Linux runtime or an equivalent build environment. Native `better-sqlite3` must match the deployed OS/Node ABI. Do not transfer macOS binaries.
3. Before building the public app, provide `ASSET_PREFIX=/_publicapp` and its approved upstream/env. Build both changed apps with `npm run build` from their own directories. Public fonts may require outbound access during build. A runtime-only prefix change cannot repair assets already built with the wrong prefix.
4. Build/test the dashboard with a disposable staging database. Do not attach the live DB during checks that initialize schema or execute business code. Before activation, link the new dashboard release's `data` using the **absolute** target `/home/events.akanhyd.com/shared/data` and verify it resolves correctly. Do not copy an empty local DB into shared storage.
5. Restore the approved runtime `.env.local`/configuration for each release without printing secrets. Preserve signing configuration and verify permissions for `event5757` on persistent data and env. Record the full source commit in a `REVISION` file in each release and retain the build/check results.

### Activate and verify

1. Replace each `current` symlink atomically using a temporary sibling symlink and an OS-appropriate atomic rename. Reconfirm the unit's working directory follows `current`. Coordinate the two releases if API contracts require it.
2. Restart only the changed app's systemd service(s). Restarting Node does not require an OLS reload unless the vhost itself changed. Check status and logs without disclosing guest data, tokens, or secrets.
3. Run the liveness checks in section 7 with normal TLS verification for the public URL (`curl -s`, without `-k`). Then verify actual public JS/CSS URLs under `/_publicapp`, dashboard assets under `/_next`, `/api/dashboard/*` proxy responses, login, event list/detail, and relevant pass-download routes.
4. Perform approved smoke checks for changed workflows using synthetic records/test gateway settings: free and paid reservations, wallet/PIN checks, QR scan, redemption/top-up and repeat verification, and notifications. Do not create real charges or guest messages without authorization.
5. Record deployed commit(s), release directory targets, operator/time, backup location, and verification result in the operational release log. Existing deployments without a `REVISION` file must not be assumed to match GitHub.

### Rollback

Repoint affected `current` symlinks atomically to the previously recorded release targets, restart matching services, and repeat health/asset/proxy checks. Keep shared DB and environment in place. Code rollback does **not** undo schema changes: use a reviewed forward fix or a separately authorized restore plan if old code is incompatible. Restoring a pre-release DB can discard bookings/payments made since the backup; never do it automatically. Preserve failed releases/logs for investigation and remove old releases only after retention and rollback needs are satisfied.

## 9) Guardrails

- Do NOT touch PM2 `akan-backend` or port 5001 (corporate site).
- Events apps are systemd-managed — never start them under PM2.
- Keep ports loopback-only (`-H 127.0.0.1`); public traffic must go through OLS.
- Preserve `shared/data/eventcover.db` on every redeploy — it is the live database.
- Rotate the secrets in section 6 if they have ever been committed to git.

## 10) SEO release recorded 28 November 2026

The public app was deployed to `public-app/releases/seo-20261128-final`; `current`
pointed to it at that release. This was a focused patch over the live `seo-20261121` release, preserving
server-only differences and existing environment. No Git commit identifies this
release yet; its `REVISION` explicitly records that limitation. Intermediate
`seo-20261128` is retained. Pre-task rollback target is `seo-20261121`.

Only `events-public.service` was restarted. Dashboard code/service and corporate
port 5001 were untouched. A consistent SQLite backup (integrity check `ok`) is in
`/root/akan-seo-backups/20261128/eventcover.db`; do not restore it for code rollback.
Final build log: `/root/akan-seo-backups/20261128/public-final-build.log`.
Four event SEO regression tests and the full target-runtime build passed. Public
HTTP validation includes index, THREEORY detail, sitemap and poster. The temporary
loopback preview `events-seo-preview-20261128.service` was stopped before the final
build. Check its inactive status when closing the release.

THREEORY 29 November description was updated through the existing admin editor:
entry 20:30 IST, performance 21:00 IST, as confirmed by the owner. The schedule
start remains 21:00; no ticket, payment or notification settings were changed.


## 11) New Year ticketing release — 5 December 2026

Both event applications were deployed from source commit
`342f9fcea2c8220158961909be548fd7d13c1efb`, layered onto the existing server
releases so server-specific source, dependency lockfiles and environment values
were preserved. That release used these directories:

| Application | Release directory | Pre-release rollback target |
|---|---|---|
| Public | `/home/events.akanhyd.com/public-app/releases/nye-20261205-342f9fc` | `/home/events.akanhyd.com/public-app/releases/seo-20261128-final` |
| Dashboard | `/home/events.akanhyd.com/app/releases/nye-20261205-342f9fc` | `/home/events.akanhyd.com/app/releases/20261028-b29b9c6` |

The corresponding `current` symlinks were pointed to these releases. The dashboard
was activated before the public app. Existing systemd services, loopback ports,
OpenLiteSpeed routing and public `ASSET_PREFIX=/_publicapp` were retained. The
unrelated corporate application was not changed.

Consistent private SQLite backups, including a fresh pre-activation backup, and
release records are retained under
`/root/akan-nye-backups/20261205-342f9fc`. Backup integrity checks passed. On a
private database copy, the additive ticketing migration was applied twice;
hashes of every pre-existing table's row contents remained unchanged. Builds
and preview checks used isolated data. The active dashboard's `data` is linked
to the existing absolute `/home/events.akanhyd.com/shared/data` directory.
Production customer records and existing payment, messaging and signing settings
were preserved; disposable preview configuration was not copied into production.

Both production builds and 21 ticketing/checkout regression tests passed on the
server. The server release record timestamps deployment at
`2026-12-05T14:20:37+05:30` (IST). Final checks confirmed both event services active,
temporary preview services inactive and loopback preview ports 3203/3202 closed.
The live database quick check returned `ok`; the hash of all existing config-table
rows was unchanged, and the New Year order count was zero. The public catalog
returned HTTP 200 over HTTPS with normal TLS verification. Live browser
verification confirmed the New Year promotion page and its booking panel. This
release did not execute a live payment or verify Razorpay capture/webhook delivery
with a real transaction. Independent external HTTPS checks also passed: homepage
and New Year page returned 200 with the banner, title and canonical URL; the live
catalog exposed eight products with sales closed; all 13 unique JS/CSS/image
assets returned 200; sitemap and the Christmas event page returned 200. Admin
pages redirected to login and the staff API rejected unauthenticated access with
401.

An independent external HTTPS check also passed for the homepage banner, New Year
page, catalog, all 13 unique page assets, sitemap and an existing Christmas event
page. Unauthenticated staff-page access redirected to login and the staff API
returned 401. Post-verification service logs contained no matched application
errors. The private release record includes source hashes and these results.

At that release, the campaign was published with **sales closed** (`published: true`,
`salesOpen: false`, revision 2). The public page and homepage banner became visible;
checkout was blocked on the server. Before opening sales, complete or confirm
the linked live event dated 31 December, end time, final prices and tax treatment,
package inclusions, entry/age terms, cancellation policy and support phone.
Verify matching live Razorpay settings, automatic capture and signed
`payment.captured` webhook delivery. Do not change shared Razorpay settings merely
to remove a preview label or copy test settings into the live database.

For code rollback, atomically restore each `current` symlink to the respective
pre-release target above and restart only the corresponding event service.
Keep shared data and configuration in place; never restore a pre-release database
as part of routine code rollback. While no New Year payments exist, the added
tables can remain alongside the older code. Once checkout or payments begin,
reconcile outstanding orders and preserve the new webhook fulfilment handler
before rolling back dashboard code.


## 12) Guest pricing and layout guide release — 5 December 2026

Source `d682d60` adds the owner-supplied
`AKAN-NYE-Guest-Pricing-and-Layout.pdf` to the New Year experience. Both production
builds and all 27 ticketing/checkout tests passed on the VPS. The release was
staged over the first New Year release, preserving existing server source,
lockfiles and environment values.

Both guide releases were activated and healthy at **14:56:11 IST on
5 December 2026** (`2026-12-05T14:56:11+05:30`). At that activation, both `current`
links pointed to the guide release directories below. The campaign was revision 3,
tax inclusive, published and sales closed. The existing shared-settings hash was unchanged,
the New Year order count was zero, and the live database quick check returned
`ok`. Both event services are active and their logs contained no matched
application errors after activation. Independent HTTPS checks passed with normal
TLS verification: the New Year page includes the new layout, guest-guide PDF,
beverage packages and tax-inclusive notice; all 16 phased/fixed price points match
the PDF; all 14 referenced page assets load. The live PDF exactly matches the
owner's original SHA-256, and the layout image matches the reviewed asset.
Homepage promotion, sitemap, an existing Christmas event, login redirects and
unauthenticated staff-API rejection also passed. Browser verification confirmed
the new venue layout and the closed-sales booking panel.

Loopback production health checks must send `Host: events.akanhyd.com` and
`X-Forwarded-Proto: https`. An initial check omitted these headers and received
the expected HTTP 308 canonical/HTTPS redirect, causing automatic code rollback.
The check headers were corrected and activation repeated without an application
code change or database restore.

| Application | New release directory | Pre-update rollback target |
|---|---|---|
| Public | `/home/events.akanhyd.com/public-app/releases/nye-20261205-guide-d682d60` | `/home/events.akanhyd.com/public-app/releases/nye-20261205-342f9fc` |
| Dashboard | `/home/events.akanhyd.com/app/releases/nye-20261205-guide-d682d60` | `/home/events.akanhyd.com/app/releases/nye-20261205-342f9fc` |

The update corrects the artist spelling to **Ram Miryala**, adds the guest layout
and PDF guide, labels the Sofa Lounge and table areas, exposes the saved price
phases, and displays the document's Gold, Silver and IMFL beverage packages,
service limits and exclusions. All listed prices remain unchanged and include
taxes. The source document does not establish unlimited service, food inclusions,
an event end time, age restrictions or a cancellation policy; none is inferred.

No new database schema is introduced by this update. The explicit reviewed
config command changed only the approved guest-facing fields through
`saveSaleConfig`, with a private backup and audit. The campaign became revision 3,
`published: true`, `salesOpen: false`, and `taxMode: inclusive`. Existing shared
settings, saved prices, inventory, staff policies and order snapshots were
preserved. The command's dry run checked saved prices against the PDF before
application; it refuses open sales, a stale revision or mismatching prices.

Private release/database backup records are under
`/root/akan-nye-backups/20261205-guide-d682d60`; the private campaign-config backup
is under `/home/events.akanhyd.com/shared/deployment-backups/guide-d682d60`.
The live shared database remains at
`/home/events.akanhyd.com/shared/data/eventcover.db`. No live payment or customer
message was part of this deployment, and sales remained closed pending the remaining
linked-event, end-time, entry/cancellation policy, support and payment/webhook
launch requirements.

For code rollback, atomically point both `current` links to their respective
`nye-20261205-342f9fc` targets above and restart the corresponding event services.
Preserve shared data and all existing orders. Do not restore a database backup
for a code rollback. If the reviewed campaign fields need correction, use a
separate validated config update against the current revision; do not blindly
replace the saved campaign with its older backup.


## 13) AKAN logo and live ticket sales — 5 December 2026

The public logo release and New Year sales launch were verified in production at
**17:17 IST on 5 December 2026**. Source
`bafc121c91055e6895efbefd88d06a4340a53f81` replaces the text-only header brand with
the existing AKAN SVG and adjusts desktop/mobile sizing. Only
`akan-events-app/components/NewYearBooking.tsx` and
`akan-events-app/app/new-year-2026/new-year.css` changed in the application source;
both were checked against the previous public release.

| Application | Active release directory | Rollback for this update |
|---|---|---|
| Public | `/home/events.akanhyd.com/public-app/releases/nye-20261205-logo-bafc121` | `/home/events.akanhyd.com/public-app/releases/nye-20261205-guide-d682d60` |
| Dashboard | `/home/events.akanhyd.com/app/releases/nye-20261205-guide-d682d60` | Unchanged by this update |

The public build passed on Node 20 with the server's native Linux dependencies.
The server lockfile was preserved; its difference from the source lockfile was
limited to libc platform metadata. Existing environment values, including
`ASSET_PREFIX=/_publicapp`, and the dashboard upstream were preserved. No schema
change was introduced.

Normal-TLS HTTPS verification passed for the live page HTML, the exact existing
logo SVG, all 11 referenced page assets, the homepage and the ticket catalog.
Browser checks passed on desktop and at a 390-pixel mobile viewport: the logo
rendered at 80 pixels high on mobile, with no horizontal overflow. Selecting a
₹4,999 ticket produced the correct review total.

The production campaign was **revision 7**, `published: true`, `salesOpen: true`,
with Razorpay in **live** mode. The user confirmed 31 December 2026, **21:00–22:00
IST**, minimum age **21+**, non-refundable guest cancellations, and support
**+91 96496 52222**. Saved package prices remain tax inclusive; customers pay the
full booking amount.

A hidden live event named **NYE Revelry — Ram Miryala Live** was created through
the actual `createEvent` domain function inside a transaction, with a private
backup. Its legacy entry and cover charges are zero and disabled. It has
`is_public: false` and `access_mode: phone_list` with an empty invite list. The
separate public by-slug endpoint returned 404, so it has no public legacy
reservation page. The event was linked to the campaign through the authenticated
admin UI; paid customer bookings use `/new-year-2026`. This setup does not rely on
visibility alone to block the legacy public RSVP submission route.

Private operational records:

- `/root/akan-nye-backups/20261205-logo-bafc121/release.json`
- `/root/akan-nye-backups/20261205-logo-bafc121/build.log`
- `/root/akan-nye-backups/20261205-hidden-event/before-hidden-event-1796471091547.db`
- `/root/akan-nye-backups/20261205-sales-launch/launch-verified.json`

The New Year order count was **zero at verification**. No real payment or customer
notification was made during these checks. **Full payment capture and Razorpay
webhook fulfilment were not exercised by this verification**; page/catalog,
selection and review checks do not establish successful end-to-end payment.

To roll back the logo change, atomically restore only the public `current` link
to the guide release above and restart the public event service. Preserve the
dashboard, shared database, campaign configuration and all orders. A public code
rollback does not close ticket sales; use the authenticated campaign settings if
sales must be paused. Never restore the pre-event database backup as a routine
code rollback after bookings may have started.


## 14) Standing-ticket clarity update (5 December 2026)

Source `2070ba9f3791d1ccf6613b33cc65d06533d1a89e` labels Fan Pit and
General Standing as standing-only, with no seating or tables. The standing
section, booking category, cards, review and venue guide repeat the distinction.
Stag/Couple categories, guest counts, all price phases and capacity stay intact.

The saved catalog names must be updated explicitly through `saveSaleConfig`;
changing source defaults alone does not rename the existing campaign. Apply only
the four ticket names and the standing-ticket sentence in inclusions, with a
fresh revision and private backup. Preserve open sales and verify every other
config field, shared setting and existing order snapshot is unchanged. New
orders use the clearer names; existing receipts and QR passes retain their
original order snapshots. The original uploaded guest-guide PDF remains intact.

Local TypeScript, targeted ESLint and all 17 existing ticketing/guest-details
checks passed using the project's Node 20 runtime. Both production builds and
the same 17 checks passed on Linux. Preserve the existing Linux dependencies;
when copying releases, anchor the application data exclusion to `/data` so it
does not exclude nested package data directories.

Both services now use release `nye-20261205-standing-2070ba9` under their
respective `/home/events.akanhyd.com/public-app/releases/` and
`/home/events.akanhyd.com/app/releases/` directories. The dashboard build used a
private staging database, then its `data` directory was replaced with an
absolute link to `/home/events.akanhyd.com/shared/data` before activation. The
staging copy remains under `data.build-backup`; it is not served. Existing
environment settings and public asset routing were preserved.

The catalog rename was rehearsed against the staging database, then applied to
the shared production database through the actual `saveSaleConfig` and audit
functions in an immediate transaction. Production is now **revision 8**, with
sales open and Razorpay in **live** mode. Assertions verified that all other
campaign fields, global settings and existing order snapshots were unchanged.

Live checks passed for both services, the homepage, the ticket catalog, the New
Year page and all 11 referenced public assets over normal TLS. Browser checks
confirmed the four new names and standing-only badges on desktop and at 390
pixels, with no horizontal overflow. Table cards retain their seating details.
The browser already held a customer booking, so this release's live check did
not reset that booking or submit another order. Payment capture and webhook
fulfilment were not exercised.

Private operational records:

- `/root/akan-nye-backups/20261205-standing-2070ba9/release.json`
- `/root/akan-nye-backups/20261205-standing-2070ba9/build2.log`
- `/root/akan-nye-backups/20261205-standing-2070ba9/before-release.db`
- `/root/akan-nye-backups/20261205-standing-2070ba9/config-before-1796472403703.json`

For a code rollback, restore the public `current` link to
`nye-20261205-logo-bafc121` and the dashboard `current` link to
`nye-20261205-guide-d682d60`, then restart only their respective services.
Preserve the shared live database and all orders. The clearer saved catalog
names remain compatible with the prior code; do not restore a database backup
as a routine code rollback.


## 15) Show current ticket prices only (5 December 2026)

Source `ca1c7ab37c67ecdffa83538a3a3c4813fde83ffc` removes the public
"View ticket prices by release" comparison, its component and its unused styles.
The page displays current ticket and table prices; it no longer renders the
Phase 1 and Phase 2 comparison. Admin phase configuration, catalog APIs,
checkout prices and the original downloadable guest-guide PDF are unchanged.

Only the public service was deployed, to
`/home/events.akanhyd.com/public-app/releases/nye-20261205-current-prices-ca1c7ab`.
The previous public release is `nye-20261205-standing-2070ba9`. The dashboard
remains on that standing-label release. No database, campaign or environment
setting was changed; the existing Linux dependencies and public asset prefix
were preserved.

TypeScript and targeted ESLint passed locally and on the server, and the public
production build passed. Normal-TLS checks verified the homepage, ticket catalog,
New Year page and all 11 referenced public assets. The rendered page text and
browser both confirmed the comparison was absent, current prices were unchanged
and sales remained open in live mode. No order, payment or notification was
submitted. Operational records are in
`/root/akan-nye-backups/20261205-current-prices-ca1c7ab/release.json` and `build.log`.

Rollback requires only restoring the public `current` link to the previous
standing-label release and restarting `events-public.service`. Preserve the
dashboard, shared database and all bookings.


## 16) Guest guide v8 update (6 December 2026)

Source `18c38560d49c58f3e6f53ec82998330a209a8c33` updates the public page,
selection/review package information and saved campaign inclusions from the
owner's `AKAN-NYE-Guest-Pricing-and-Layout-v8.pdf`. Every package includes unlimited
food: 3 vegetarian starters, 3 non-vegetarian starters, main course and desserts.
The IMFL, Gold and Silver brand lists and Barman Special note match v8. The
original layout image extracted from the PDF clearly labels Fan Pit Standing
and General Standing. Both the versioned and existing unversioned guest-guide
download URLs serve the exact v8 PDF.

Current Early Bird and fixed table/sofa prices match the PDF and were preserved.
Later phases are unannounced in v8; the public Phase 1/2 comparison stays absent.
The guest-guide review helper now validates only confirmed Early Bird and fixed
prices, without changing the staff-managed future tiers. Existing order
snapshots retain their original details.

Both event services use `nye-20261206-guide-v8-18c3856` under their respective
`/home/events.akanhyd.com/public-app/releases/` and
`/home/events.akanhyd.com/app/releases/` directories. Releases preserve the
existing Linux dependencies, environment settings and public asset prefix.
The dashboard build used a private database copy; before activation, its `data`
directory became an absolute link to `/home/events.akanhyd.com/shared/data`.
The staging copy was moved into the private backup directory.

An inclusions-only update was rehearsed against a private database copy and then
applied through the actual `saveSaleConfig` and audit functions in an immediate
transaction. Production advanced from revision 8 to **9**. Assertions verified
that all other campaign fields, prices, capacity, shared settings and existing
order snapshots stayed unchanged. Sales remain open, the active tier is Early
Bird, and Razorpay remains in **live** mode.

TypeScript and targeted public ESLint passed, both production builds passed,
and all 17 existing ticketing/guest-details checks passed locally and on Linux.
Normal-TLS checks verified the homepage, New Year page, ticket catalog, all 11
referenced public assets, both PDF URLs and the new layout image. Desktop and
390px browser checks confirmed the updated food, beverages, current prices,
standing labels and floor plan, with no horizontal overflow. The browser held
an existing booking, which was preserved. No order, payment or notification was
submitted; payment capture and webhook fulfilment were not exercised.

Private records are in
`/root/akan-nye-backups/20261206-guide-v8-18c3856/`, including `release.json`,
both build logs, `eventcover-before.db`, `live-config-result.json`, the rehearsed
maintenance script and `config-before-1796555866980.json`.

Verified SHA-256 values:

- Both guest-guide PDFs: `40ef0eeb83b41c7cd02796ed54715416ede13ab5d1657bc9b1baee8e6aeb40f9`
- Layout image: `a4ae2f25dec792d9b86d39170bc793bea54fd4fa95a47f5c406a748649b342bd`

For code rollback, restore the public `current` link to
`nye-20261205-current-prices-ca1c7ab` and the dashboard link to
`nye-20261205-standing-2070ba9`, then restart their respective event services.
Preserve the shared live database and all bookings. The new saved inclusions
remain compatible with the previous code; do not restore a database backup as
a routine code rollback.

### Admission ticket WhatsApp release checklist

Back up the existing shared SQLite database before releasing. This change adds
only `ticket_sale_whatsapp` and its index; old orders and prices are untouched.
Build both applications and preserve the public asset prefix/proxy. Set
`TICKET_WHATSAPP_WORKER=1` only in the persistent dashboard's runtime environment,
with canonical HTTPS `PUBLIC_BASE_URL`. Keep that flag unset in builds and
preview environments. The worker uses the existing dashboard service, not a new
process manager or public cron endpoint.

Before enabling new-booking sends, verify `akan_admission_ticket` is Approved,
Utility, English (`en`), DOCUMENT header, six body variables and no buttons in
Interakt. In host Settings → WhatsApp save the template/language and enable
`AUTO_SEND_WHATSAPP_TICKET`. Never reuse the cover template. Existing bookings
remain unsent until a staff member explicitly chooses Send in Ticket Sales.
Check queued/accepted/failed states on a consented test recipient; provider
acceptance alone does not prove device delivery. No live payment is needed for
code verification, and no historical customer batch should be sent.

Rollback: disable automatic ticket delivery first; queued automatic jobs pause.
Stop the worker (remove the runtime flag and restart) before reverting the
release. Preserve the additive notification table and the current database;
never restore an old full database over later purchases. On reactivation, only
queued jobs resume; accepted, rejected and uncertain sends are not automatically
replayed. Staff should check Interakt before resending an uncertain result.


### Verified admission ticket deployment — 8 December 2026

Both apps now use `nye-20261208-ticket-whatsapp-b85e212` under their existing
release directories. Source commit:
`b85e2128626573821a5470706dfde81856605efd`.
Rollback targets are the prior `nye-20261206-guide-v8-18c3856` releases.
Both production builds and all 46 relevant regression tests passed on Node 20,
both locally and on the VPS. The local production preview also verified the
startup worker and staff retry/status screen using an isolated synthetic booking
with no messaging credential.

The approved Interakt template is `akan_admission_ticket` (Utility, `en`,
DOCUMENT, six body values, no buttons). Automatic delivery is enabled in the
live host Settings → WhatsApp. The only persisted configuration changes were
`AUTO_SEND_WHATSAPP_TICKET=1`, `TICKET_PASS_TEMPLATE=akan_admission_ticket`, and
`TICKET_PASS_TEMPLATE_LANG=en`. Existing Interakt credentials and all campaign
settings were verified unchanged. The queue was empty at activation; no
historical customer messages were sent. A real recipient delivery test has not
been performed.

The dashboard service has a new drop-in:
`/etc/systemd/system/events-akanhyd.service.d/40-ticket-whatsapp.conf`, setting
`TICKET_WHATSAPP_WORKER=1` and canonical
`PUBLIC_BASE_URL=https://events.akanhyd.com`. Both services are active, with zero
restart loops and no ticket worker errors observed. Dashboard data still links
to `/home/events.akanhyd.com/shared/data`. Database integrity passed.

Private backup and verification directory:
`/root/akan-nye-backups/20261208-ticket-whatsapp-b85e212` contains the consistent
pre-release DB, previous release pointers, both build logs, isolated build data,
and `release.json`. Activation health checks covered both loopback apps. Normal
HTTPS checks confirmed the customer page, unchanged open/live ticket catalog,
public prefixed assets and rejection of an unknown ticket PDF token.

The Hostinger console independently verified the server ED25519 fingerprint as
`SHA256:ENoF9sF4ZKdOehmkP6327gsYR9wvTFWJmJwmufg78jg`. Local key authentication
was unavailable; deployment used the already authenticated Hostinger web console.
Hostinger displayed a failed renewal payment due 9 December 2026; the owner was
notified. No billing action was taken.

### New Year Pixel, scanner and ordering release requirements

Deploy both apps using the existing Linux dependencies, public `/_publicapp`
asset prefix and shared dashboard data link. No database migration, campaign
setting or credential change is required for this release. Preserve the existing
WhatsApp worker drop-in and automatic ticket-delivery settings. The public build
ignores `NEXT_PUBLIC_META_TEST_EVENT_CODE` in production; the existing dashboard
CAPI configuration is unaffected. Verify General Standing first in cards and
checkout and the new **Scan booking QR** button. Exercise lookup with synthetic
data locally; do not check in a real guest or submit a real payment during release
checks. A code rollback uses the prior current symlinks; never restore an old DB.

### Verified Pixel, booking scanner and ticket ordering deployment — 10 December 2026

Both apps use `nye-20261210-pixel-scan-9e93e04`, activated at
`2026-12-10T10:47:40Z`, from source commit
`9e93e049d56fe7333dbf29426f13f4c1765b6bf4`. The prior release for both apps is
`nye-20261208-ticket-whatsapp-b85e212`. Both production builds and all 55 relevant
tests passed locally and on the VPS (16 public, 39 dashboard). Builds used an
isolated database and disabled the WhatsApp worker until serving the live app.

Activation verified both loopback services, the open/live catalog, General
Standing first, and the production Pixel without a test-event flag. Campaign
settings, application settings and environment files were verified unchanged.
The dashboard still links to shared persistent data. Both services were active
with zero automatic restarts after activation, and the existing
`TICKET_WHATSAPP_WORKER=1` runtime flag remains enabled.

Normal HTTPS checks returned 200 for the customer page, ticket catalog and six
referenced public assets; an unknown ticket PDF token returned 404. The public
cards show General Standing before Fan Pit. The authenticated live admin displays
**Scan booking QR**, and its camera panel opened successfully. Scanning opens a
booking for staff confirmation; it does not automatically check in the guest.
An isolated synthetic QR-link lookup passed locally, and an early check-in was
correctly rejected. Physical decoding of a printed/phone QR has not been tested.
No real payment, customer notification or guest check-in was submitted for this
release. Meta receipt of a real purchase event was not verified; NYE tracking is
browser-side and remains subject to browser blocking/storage limitations.

The private backup directory
`/root/akan-nye-backups/20261210-pixel-scan-9e93e04` contains the consistent
pre-release SQLite backup, original campaign settings, previous release pointers,
test/build logs, isolated build data, `activated` and `release.json`. No schema
or credential change was required. To roll back code, restore both `current`
symlinks to `nye-20261208-ticket-whatsapp-b85e212` and restart only the two event
services. Preserve the current shared database, bookings and WhatsApp settings.

### Verified check-in feedback deployment — 10 December 2026

The dashboard now uses `nye-20261210-checkin-feedback-fcf2a2f`, source commit
`fcf2a2f374cdc86a8b781b0f6eb40e57a42cb6f7`. The public app remains on
`nye-20261210-pixel-scan-9e93e04`. Only the dashboard service was restarted.
Rollback the dashboard `current` symlink to
`nye-20261210-pixel-scan-9e93e04` if needed; preserve shared data.

The issue reported on 10 December was an attempt before the saved admission
window: these tickets open at 17:00 IST on 31 December 2026. The server rejected
entry correctly, but its message was above the list and outside the selected
booking view. The new panel shows the exact time beside disabled controls and
keeps action results near them. Server-confirmed counts immediately update the
detail panel and list; a subsequent refresh error cannot hide a saved action.
The original window, role checks and duplicate-request protections remain.

Dashboard production builds and all 24 relevant check-in/QR tests passed locally
and on the VPS. A local synthetic booking was checked in as 0/2 → 1/2 → 2/2;
the complete booking then disabled further admission. A future ticket showed
the exact opening time with disabled controls. The authenticated production UI
was verified read-only against the reported booking, showing the same opening
message and its unchanged 0/1 count. No production guest was checked in or sent
a message during verification.

Private backup and build records:
`/root/akan-nye-backups/20261210-checkin-feedback-fcf2a2f` includes the consistent
pre-release DB, prior pointers, isolated build data, test/build logs and
`release.json`. Activation confirmed healthy services, the unchanged public
release, campaign/settings/check-in aggregates and enabled WhatsApp worker.
No schema or environment change was required.

Loopback public-app health requests must include `Host: events.akanhyd.com` and
`X-Forwarded-Proto: https`; an HTTP-only request receives the site's expected
HTTPS redirect. The first activation check omitted those headers and reverted
the dashboard automatically; the corrected check passed before the final switch.

### Discount coupons — 10 December 2026

Released coupon commit `a65cf5f3a2aa321da478bf542a44cd6c7b4d5522` in both apps.
Combined source revision `9af830f9c03897127551118d27a07fa2c33f53c3` also preserves
the already-live homepage/search changes from `fa64987`. The release was applied
as a focused patch to the existing server trees after verifying every affected
file against its reviewed base, preserving other live source and assets.

- Dashboard: `/home/events.akanhyd.com/app/releases/nye-20261210-coupons-9af830f`.
- Public: `/home/events.akanhyd.com/public-app/releases/nye-20261210-coupons-9af830f`.
- Prior dashboard: `nye-20261210-checkin-feedback-fcf2a2f`.
- Prior public: `seo-20261210-discovery-fa64987`.
- Private backups/logs: `/root/akan-nye-backups/20261210-coupons-9af830f`.

Both apps built successfully on Linux/Node 20. Dashboard regressions passed
49 checks; public checkout/marketing/coupon/search regressions passed 23.
The additive coupon schema was explicitly initialized on a private backup copy
and checked for integrity and unchanged historical amounts before activation.
Next build alone does not initialize this schema. A second consistent backup
was taken immediately before switching the two current symlinks.

After activation, both event services were active, sales remained open in live
mode, the public asset prefix was retained, and the WhatsApp worker remained
enabled. Existing configuration, campaign settings and prior order amounts
were verified unchanged. The new coupon tables were empty. Live browser checks
verified the authenticated coupon form, guest code entry and invalid-code
rejection through the public proxy, without issuing an order or sending a
message. All valid-discount payment tests used mocked Razorpay and synthetic data.
No production coupon was created.

For loopback public health checks, send `Host: events.akanhyd.com` and
`X-Forwarded-Proto: https`; otherwise the HTTPS redirect is expected.
Rollback only the two code symlinks to the prior targets and restart the event
services. Retain the shared SQLite database and additive coupon tables. Stored
payment amounts remain valid, but the preceding release omits coupon entry,
management and discount breakdowns; prefer a forward fix once coupons are used.

### Website analytics — 10 December 2026

Analytics source `92ed3e9` adds the New Year Ticket Sales Analytics tab, bounded
first-party homepage/New Year activity collection, India date filters, daily
counts and verified live booking/refund totals. The schema is additive:
`ticket_web_visits`, `ticket_web_analytics_meta` and two read indexes. New traffic
starts after release; historical paid booking totals use existing order records.

Dashboard release: `/home/events.akanhyd.com/app/releases/nye-20261210-analytics-92ed3e9`.
Initial paired release backup/logs: `/root/akan-nye-backups/20261210-analytics-92ed3e9`.
Both apps built on Linux/Node 20 and the dashboard passed 53 regression checks.
The schema was tested on a private consistent database backup before activation;
a fresh backup was taken before switching the code pointers. Existing settings,
coupons, order amounts and guest check-in counts were verified preserved.

Production-only proxy detail: OpenLiteSpeed appends an identical `Origin` header,
so Next's header value can be `https://events.akanhyd.com, https://events.akanhyd.com`.
The public route normalizes only identical copies and forwards one validated
origin, retaining cross-site and conflicting-origin rejection. Include a real
HTTPS request in tracking health checks; loopback alone does not reproduce this.
The first proxy correction `eca9523` failed this check and its public code pointer
was automatically rolled back, keeping the shared database and dashboard intact.

Final public release: `/home/events.akanhyd.com/public-app/releases/nye-20261210-analytics-6594d9c`.
Public correction backup/logs: `/root/akan-nye-backups/20261210-analytics-6594d9c`.
Its production build and all 29 public regression checks passed. The real HTTPS
tracking probe passed before activation completed. Browser verification then
recorded one homepage visit, one New Year page visit, one cart opening and one
checkout visit, all visible after refreshing the admin Analytics tab. Historical
paid booking totals stayed unchanged. No order, payment or WhatsApp message was
created during this verification. These few verification visits remain in the
traffic report.

To roll back the entire analytics feature, restore both code pointers to their
respective `nye-20261210-coupons-9af830f` releases and restart the two event services.
Keep the shared database and additive analytics tables. Prefer a forward fix for
the public tracking proxy: the earlier analytics public builds reject traffic
behind the live reverse proxy.

### Cover-voucher WhatsApp PIN — release requirements, 11 December 2026

Dashboard-only change: Issue Cover, offline-ticket issuance and full-cover
payment issuance pass their generated PIN to the existing document sender.
Manual Issue Cover retries pass the PIN held in the result screen. The sender
verifies it against the wallet hash and includes `Cover ID (PIN: digits)` in the
existing template variable. No Interakt credential/template/configuration,
database schema, public app or PDF endpoint change is required. No plaintext
PINs are saved or placed in URLs/logs; historical no-PIN resends remain supported.

Run `scripts/wallet-voucher.test.cjs`, wallet QR/refund/collection regressions and
ticket-sale/guest-detail checks, then build the dashboard with its worker disabled
and isolated data. Before activating, back up shared SQLite, preserve all signing
settings and the runtime WhatsApp worker, and compare changed source files with
the live release. Verify compiled Issue Cover sends its result PIN and the real
sender's mocked provider receives the labelled value. Do not send a real guest
message or issue a live wallet merely to test deployment. Roll back only the
dashboard code pointer if needed; keep shared balances, hashes and audit data.

Deployed source `28f9d848a227272d57c1e5d8eb0bba005d34433d` at **15:43:53 IST on
11 December 2026**. Dashboard current points to
`/home/events.akanhyd.com/app/releases/cover-pin-20261211-28f9d84`.
Rollback target is `nye-20261210-analytics-92ed3e9` under the same releases
directory. Public remains `nye-20261210-analytics-6594d9c`.

Private consistent backups, build/test logs and `release.json` are under
`/root/akan-nye-backups/20261211-cover-pin-28f9d84`. All eight changed dashboard
files matched their prior Git versions before overlay. The Linux/Node 20 build
and all 81 selected checks passed against isolated data with the worker disabled.
A fresh backup preceded activation. Health checks verified the Issue Cover page,
public app, open live ticket sales, protected sender/analytics routes, unchanged
configuration, existing wallet PIN hashes and order totals, and the enabled
runtime WhatsApp worker. Browser verification loaded the live Issue Cover page
with its event selector and collection summary. No real wallet, payment or
customer message was created for QA; Interakt delivery to a real handset was not
tested in this release. Existing approved `cover_issued` configuration is intact.

### Separate Cover collections page — 11 December 2026

Deployed dashboard source `3aaf695046e705e3b44700cbb89dba08417c1439` at
**15:58:21 IST on 11 December 2026**. The Operations menu now links to
`/admin/cover-collections`, with event selection, payment-method totals, refunds
and net receipts. Issue Cover no longer renders the collection/refund panel.
Default access remains host/manager/entry; custom staff access can grant the
separate page. Only the actual host role can record refunds. No schema or
configuration change was required.

Dashboard current: `/home/events.akanhyd.com/app/releases/cover-collections-20261211-3aaf695`.
Rollback dashboard: `cover-pin-20261211-28f9d84` under the same release directory.
Public remains `nye-20261210-analytics-6594d9c`. Consistent pre-release and
pre-activation backups, isolated build data, logs and `release.json` are under
`/root/akan-nye-backups/20261211-cover-collections-3aaf695`.

All changed existing dashboard files matched their preceding Git versions before
overlay; new files were absent. All 24 collection, refund and page-access tests
and dashboard builds passed locally and on Linux/Node 20. Authenticated browser
checks verified the menu link, removal from Issue Cover, event switching,
selection retained after reload, Refresh and the refund panel. The selected
11 December event retained its pre-release total of INR 37,900. No live wallet,
refund, payment or guest message was created during validation. Health checks
confirmed both apps, protected collection/refund endpoints, open live ticket
sales, unchanged configuration, stored wallet PIN hashes and order totals, and
the enabled WhatsApp worker. Roll back code only; retain shared live data.

### History wallet details and voucher resend — 11 December 2026

Deployed focused dashboard source `d2cb4040daaabfed7c03523f6ca5cc2b46f62f16`
at **18:58:18 IST on 11 December 2026**. History → View now opens the existing
wallet's QR, balance, expiry, downloads and explicit WhatsApp PDF resend controls.
See [History voucher behavior](HISTORY_VOUCHER_DETAILS.md). No schema, credential,
template or public-app change was required.

Dashboard current: `/home/events.akanhyd.com/app/releases/history-voucher-20261211-d2cb404`.
Rollback: `cover-collections-20261211-3aaf695` under the same release directory.
Public remains `nye-20261210-analytics-6594d9c`. Consistent SQLite backups,
isolated build data, test/build logs and the final `release.json` are under
`/root/akan-nye-backups/20261211-history-voucher-d2cb404`.

The live History source and dependency lock matched the expected prior versions
before the two-file overlay. All 23 wallet voucher/QR checks and the production
build passed on Linux/Node 20. The first activation automatically rolled back
because its anonymous History-page check encountered the expected login redirect.
The corrected check verified the exact compiled History asset over HTTPS; the
second activation passed. Both event services are active, wallet lookup still
rejects unauthenticated requests, and the runtime WhatsApp worker remains enabled.

Authenticated browser verification opened an active wallet from History and
confirmed its QR, current balance, expiry, optional original PIN field and resend
button. No live message, wallet issuance, payment, refund or check-in was performed
for QA. Historical PINs remain unrecoverable and are never reset or persisted by
this feature. Roll back only the dashboard code pointer; retain shared live data.

### Guest-only PIN delivery on voucher resend — 11 December 2026

Deployed focused dashboard source `771a24f6c8acf60d501da6f5a0864146e278059b`
at **19:38:54 IST on 11 December 2026**. PDF voucher resends now include the PIN
automatically in the guest's WhatsApp message. History, Issue Cover and offline
ticket screens/API responses do not reveal the PIN to staff. The owner explicitly
authorized a new PIN for legacy wallets on their first resend; subsequent retries
reuse that replacement. This supersedes the optional original-PIN input described
in the preceding release. See [PIN lifecycle and delivery](HISTORY_VOUCHER_DETAILS.md).

Dashboard current: `/home/events.akanhyd.com/app/releases/private-pin-20261211-771a24f`.
Rollback code target: `history-voucher-20261211-d2cb404` under the same directory.
Public remains `nye-20261210-analytics-6594d9c`. Consistent pre-stage and
pre-activation SQLite backups, isolated build data, logs and `release.json` are
under `/root/akan-nye-backups/20261211-private-pin-771a24f`.

The additive `wallet_delivery_pins` table stores authenticated encrypted PIN
copies. Its separate 32-byte key is persisted at
`/home/events.akanhyd.com/shared/data/wallet-pin.key`, owned by the dashboard user
with mode 0600, and privately backed up in the release backup directory. Preserve
the table and original key across all deployments and backups. Never replace a
missing key if encrypted records exist. Rollback changes only the code pointer;
do not restore old PIN hashes or live database snapshots. Older code may reveal
newly issued PINs and lacks automatic saved-PIN resends, so prefer a forward fix.

All changed existing application files and the dependency lock matched the expected
prior Git versions. All 86 targeted checks and the dashboard production build
passed locally and on Linux/Node 20 using disposable data and mocked Interakt.
Activation verified both services, the public homepage, protected wallet APIs,
the exact new History asset over HTTPS, database integrity, the persistent key
backup, unchanged existing wallet PIN hashes and the enabled WhatsApp worker.
Authenticated browser verification at **19:40 IST** confirmed the active wallet
QR, balance, PDF resend button and guest-only PIN explanation, with no PIN input
or value displayed. No customer message, wallet, payment or PIN replacement was
performed for QA; real handset delivery remains untested for this release.

### Issue Cover default event — 11 December 2026

Deployed dashboard source `26a459622f60e396f558f4d29597d30bd0682edb` at
**19:46:43 IST on 11 December 2026**. Issue Cover now defaults to today's live
event in Asia/Kolkata, then the closest upcoming live date, falling back to the
most recent past live date. Valid explicit event links and existing selections
take precedence. If there are no live events, the same date rule applies to all
events. Staff may still change the selection; list order and pricing are unchanged.

Dashboard current: `/home/events.akanhyd.com/app/releases/default-event-20261211-26a4596`.
Rollback code target: `private-pin-20261211-771a24f`. Public remains
`nye-20261210-analytics-6594d9c`. Consistent SQLite backups, the private PIN-key
backup, isolated build data, logs and `release.json` are under
`/root/akan-nye-backups/20261211-default-event-26a4596`.

All seven date-selection checks and dashboard production builds passed locally
and on Linux/Node 20. Activation verified both services, public homepage,
protected wallet APIs, the exact new Issue Cover asset, database integrity,
unchanged PINs/key and the existing WhatsApp worker. Both loopback and public
event-list endpoints returned 33 events. After a delayed browser event-list load,
authenticated browser verification at **19:57 IST** confirmed 11 December was
selected by default, and manual switching to NYE and back worked. No live wallet,
payment or guest message was created. No schema/config change is required;
rollback changes the dashboard code pointer only and retains shared live data.

### Cover attachment reliability release — 11 December 2026

Dashboard source `c279c95d42512a39f4e1c0f21fa2f8abd63d18b1` was activated
at 22:12 IST (16:42 UTC) as `app/releases/voucher-media-20261211-c279c95`.
Previous dashboard: `default-event-20261211-26a4596`. Public remains
`public-app/releases/nye-20261210-analytics-6594d9c`; its service and release
were unchanged. Production still uses systemd ports 3200/3201 and shared data.

The focused source overlay matched prior live files; lockfiles did not change.
All 71 targeted tests and the dashboard build passed locally and on Linux/Node
20. Pre-stage and fresh pre-activation consistent SQLite backups, PIN key copies,
isolated build data, test/build logs and `release.json` are under:
`/root/akan-nye-backups/20261211-voucher-media-c279c95`.

The two additive tables `wallet_whatsapp_sends` and `wallet_voucher_media` were
initialized. DB integrity, existing PIN hashes, original key and ticket worker
configuration were verified after activation. Public home and event list
returned 200, anonymous wallet/status APIs remained protected, and an invalid
`.pdf` attachment returned 401. The new History panel displayed prior submission
status, last-attempt time, private-PIN copy and disabled resend until staff
confirmation. Refresh performed no send. Post-activation error scan was clear.
No customer or test messages were sent as part of this release. Actual WhatsApp
delivery validation remains pending recipient approval.

Read [attachment behavior and rollback limitations](COVER_VOUCHER_DELIVERY.md):
after new `.pdf` links have been sent, preserve the compatible media route on
rollback. Never restore the live DB or PIN key to an older snapshot.

### Public reservation confirmation fix — 12 December 2026

The public reservation endpoint previously saved the booking before generating
its email PDF. Emoji in an event title (for example a decorative heart) caused
the PDF's built-in WinAnsi font to throw, returning an empty 500 after the save.
Before advising a guest to retry an affected submission, check their existing
reservation for that event to avoid duplicate bookings.

The reservation PDF now renders only characters supported by its built-in font,
normalizes whitespace and wraps long names/titles/table labels. Stored text and
signed QR payloads remain unchanged. Unsupported decorative emoji are omitted
from the PDF; wholly unsupported text displays “See booking details”. This is
not full Unicode font support. Any remaining attachment-generation failure is
isolated from the saved booking; email still includes its QR link, and the
reservation response and outbound integrations continue. The public form handles
empty/invalid confirmations with guidance to contact Akan before booking again.

Deploy the focused changes in both apps, preserving the existing source outside
the commit, dependencies, shared data, wallet PIN key, environment and public
asset prefix. No schema migration, new dependency or configuration is required.
Checks: dashboard `node --test scripts/reservation-confirmation.test.cjs`, public
`node --test scripts/reservation-response.test.cjs`, both production builds, a
rendered synthetic PDF, and a read-only PDF retrieval for an existing affected
booking. Test notifications must be mocked; do not submit live test bookings.
Rollback switches both release symlinks to their prior targets and restarts the
two event services. Never restore the database to roll back this code change.

Deployment verified on 12 December 2026 from commit
`e67d77f5efac4815f0e574e13ab8b736c85f2b67`:

| App | Active release | Rollback release |
|---|---|---|
| Dashboard | `app/releases/reservation-20261212-e67d77f` | `app/releases/voucher-media-20261211-c279c95` |
| Public | `public-app/releases/reservation-20261212-e67d77f` | `public-app/releases/nye-20261210-analytics-6594d9c` |

Paths above are under `/home/events.akanhyd.com`. Consistent pre-stage and
pre-activation backups, build/test logs, PIN-key backup and `release.json` are
under `/root/akan-nye-backups/20261212-reservation-e67d77f`. Both builds and all
28 selected regression tests passed locally and on the VPS. Public component
lint retains its pre-existing 7 errors and 15 warnings; the new response helper
passes lint. The synthetic pass was rendered and checked for wrapping/overlap.

Live checks passed: public event page and new client asset return 200; an
existing affected booking's PDF and token-gated public ticket lookup return 200;
invalid pass links and anonymous wallet APIs remain protected; database
integrity, existing PIN hashes, PIN encryption key and WhatsApp worker settings
are preserved. No live reservation, payment or notification was created during
verification. The browser can still reach both booking form steps.

The initial activation was automatically rolled back because the loopback
public health check omitted the app's existing 308 canonical HTTPS redirect.
Both apps had started normally. The check was corrected to accept that local
redirect while still requiring 200 from the public HTTPS page and assets, then
activation and all checks passed. Preserve this distinction in future health
checks; do not disable canonical redirects to satisfy a probe.

### Cover delivery receipts and prepared images — 14 December 2026

See [WHATSAPP_COVER_DELIVERY.md](WHATSAPP_COVER_DELIVERY.md) for the dashboard-only
change, additive schema, image-template contract, signed Interakt delivery
webhook, activation checks and rollback limitations. Keep live PDF selection
until the separate IMAGE template is approved and delivery receipts are tested.
No production configuration or data was changed during local validation.

### Voucher delivery and expired booking holds release — 14 December 2026

Deployed source `9f42cc39785d96f986e9573ca5985ab78fa66637` at **16:22:36 IST**.
Both apps now use `releases/delivery-hold-20261214-9f42cc3` under their existing
`app/` and `public-app/` directories. Both rollback targets are
`releases/reservation-20261212-e67d77f`. Shared data, PIN key, environment, systemd
units, ports and public asset prefix are preserved. Uncommitted ReserveGo lookup
changes were excluded from the release.

Only the committed changes were overlaid after matching prior live source and
dependency files. Both production builds passed on Linux/Node 20, with **57
dashboard tests and 23 public tests** passing. Consistent pre-stage and fresh
pre-activation backups, private PIN-key/env copies, migration validation,
test/build logs and `release.json` are under
`/root/akan-nye-backups/20261214-delivery-hold-9f42cc3`.

The additive delivery migration was checked twice on a private backup before
activation. Live integrity, existing PIN hashes, all config values, runtime
WhatsApp worker settings and env files were verified after activation. The PDF
format remains selected. Connecting Interakt delivery callbacks and approving
an IMAGE-header template remain separate setup steps; this release does not
claim improved handset delivery rates.

Browser verification reproduced the expired hold before deployment, then
confirmed that Book now replaced View your booking and opened a fresh ticket
selection after deployment. The History voucher panel displays provider
acceptance separately from delivery and keeps PINs hidden. No live booking,
payment, wallet or guest message was created for verification. Public pages,
both new client assets, protected APIs and invalid media-token rejection passed;
the post-activation application error scan was clear.

The first activation safely rolled back because its image-token health check
expected 401, while the image route intentionally returns 404 for invalid links.
The check was corrected to require 404 for image links and 401 for PDF links;
the retry passed. No application code was changed for this probe correction.
Roll back code only, retaining live data/key and the additive tables. Review
the prepared-image compatibility warning above before any future rollback.

### Public WhatsApp support button — 14 December 2026

Deployed source `2d7a1db50a9fdfea2d92cf8e261f29b8846cba4e` at **18:44:18 IST**.
The public app now uses
`public-app/releases/whatsapp-support-20261214-2d7a1db` under
`/home/events.akanhyd.com`. Its rollback target is
`public-app/releases/delivery-hold-20261214-9f42cc3`. The dashboard remains on
`app/releases/delivery-hold-20261214-9f42cc3`; its service was not restarted.

The floating support link opens WhatsApp for `+91 77026 20022` with a prefilled
event/booking enquiry. It appears across the public website, clears mobile
booking bars and hides while booking or artist dialogs are open. No message is
sent until the visitor submits it in WhatsApp.

The four committed public files were overlaid after verifying prior live source
and unchanged dependencies. Local TypeScript, focused component/layout lint,
production build and desktop/mobile browser checks passed. The Linux/Node 20
production build passed before switching the public release. Live homepage,
NYE and Christmas event pages returned 200 with the correct support link and
CSS; the `/_publicapp` asset prefix was preserved. Chrome verified the rendered
NYE button, number and prefilled message. Both services are active and the
post-activation public application error scan was clear.

A consistent pre-stage SQLite backup, private PIN-key/env copies, build log and
`release.json` are under
`/root/akan-nye-backups/20261214-whatsapp-support-2d7a1db`. No schema, dependency,
environment, payment or messaging configuration changes were required. No live
booking, payment, wallet or guest message was created for verification.
Uncommitted ReserveGo changes were excluded. Roll back only the public release
symlink and restart `events-public.service`; retain live data and the PIN key.

### New Year abandoned carts — 15 December 2026

At **09:20:48 IST** the dashboard moved to
`/home/events.akanhyd.com/app/releases/abandoned-20261215-bfb73fb` from
`app/releases/delivery-hold-20261214-9f42cc3`. Source
`bfb73fbfb44881733d23efd9a7ae6d73c3dc13b2` changed four dashboard files.
The public app stayed on `public-app/releases/whatsapp-support-20261214-2d7a1db`.
Only the dashboard service restarted. Checkout, dependencies, environment,
worker settings, shared data and the PIN key were preserved. No migration
or change to guest data collection was needed.

The configured Node 20 build and all 37 ticketing tests passed with isolated
data. The pre-stage and pre-activation SQLite backups passed integrity checks.
Private backups and build logs are under
`/root/akan-nye-backups/20261215-abandoned-bfb73fb`. Both services were active,
the public home and New Year pages returned 200, and unauthenticated analytics
returned 401. Verified the deployed asset and the signed-in Abandoned carts
report at `/admin/ticket-sales?view=analytics`. No live orders, payments or
guest messages were created for testing.

To roll back, repoint `app/current` to the previous dashboard release above
and restart `events-akanhyd.service`. Retain the live database and PIN key.
