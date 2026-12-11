# Cover-voucher delivery reliability

## Investigation — 11 December 2026

Production API audit entries recorded 156 accepted sends for 73 wallets. Initial
submissions completed in under a second in the sampled records, while repeated
manual sends sometimes happened within two seconds. The sampled voucher HTTP
requests returned 200 with PDF content; fresh probes completed in 0.05–0.17 seconds.
Meta fetched some attachments several minutes after submission. Interakt showed
error 131053 (unable to upload media) on affected cover messages, despite API
acceptance. The account was healthy and `cover_issued` was approved. No customer
identifiers, signed URLs, PINs or API credentials are included in this report.

This is evidence of a post-acceptance attachment failure, not evidence that a
Razorpay payment or cover wallet failed. The changes below improve attachment
serving and duplicate protection; actual WhatsApp delivery needs a recipient-
approved test. They cannot guarantee resolution of provider-side error 131053.

## Changes

- Generate and validate the PDF before sending the existing Interakt document
  template. Serve immutable PDF bytes at a signed URL ending in `.pdf`, with
  explicit GET/HEAD, PDF MIME type, size and filename. Remote logo fetches have
  a three-second timeout and retain the existing fallback.
- `wallet_voucher_media` stores attachment bytes keyed by a SHA-256 token hash,
  wallet ID and 24-hour expiry. Plaintext URLs and PINs are not stored in this
  cache. Expired snapshots are pruned on the next prepared attachment. Legacy
  non-suffixed links still render using the existing signature/expiry checks.
- Every public media request still verifies the token purpose, expiry and active
  wallet. Revoked/expired wallets cannot retrieve attachments. The PDF contains
  no PIN; the existing server-only PIN delivery remains in the WhatsApp body.
- `wallet_whatsapp_sends` keeps the latest attempt per wallet. An atomic SQLite
  claim prevents overlapping automatic/manual sends across server instances.
  Completed attempts have a 60-second cooldown; a 120-second abandoned lease
  becomes uncertain and requires a deliberate staff retry. There are no
  automatic retries of accepted or uncertain sends.
- GET `/api/whatsapp/wallet-pass/[txnId]` returns only submission state and timing
  for host/manager/entry roles. It never sends a message. POST applies the same
  roles and returns 429 with Retry-After during the cooldown.
- Issue Cover and History show the same persisted status, last attempt and
  cooldown. Before another copy, staff acknowledge checking Interakt. Refresh
  only reads status. Existing send audits are respected after the upgrade.

## Release requirements

Dashboard only; no package, environment, template or public-app changes. Keep
public port 3201 and its existing release unchanged. Build with the ticket
WhatsApp worker disabled and disposable data; production retains its worker
configuration and shared database, signing secrets, and wallet-pin.key.

Take a consistent SQLite backup plus the existing PIN key before initializing
the two additive tables. Do not reset, copy over or restore the live financial
database as part of deployment. Existing wallets, balances, payments and PIN
hashes are unaffected by schema initialization. New PDFs add about 27 KB per
send until their expiry cleanup.

Rollback: old code ignores the additive tables and can use existing legacy
links. However it cannot serve new `.pdf` snapshot URLs. Once new sends occur,
retain the compatible media route/state reader if rolling back other changes;
a blind full rollback can break pending attachment fetches. Before any new
send, a failed health check can safely revert the release pointer only. Never
restore the database or PIN key to an older copy during code rollback.

## Validation

The isolated dashboard production build and 71 relevant regression checks
passed locally on Node 20. Tests cover cross-connection send exclusion, cooldowns,
uncertain outcomes, late attempt completion, read-only authenticated status,
prepared PDF GET/HEAD, legacy links, missing/expired snapshots, revoked wallets,
preparation failure before PIN replacement, PIN confidentiality, wallet
collections/refunds, QR contracts, and default event selection. Interakt is
mocked in tests; no real messages are sent.

Provider acceptance is not delivery. Actual Delivered/Read/Error Details must
still be checked in Interakt; this release does not configure delivery webhooks.
A consented real delivery test remains pending.

## Production status

Deployed 11 December 2026 at 22:12 IST from
`c279c95d42512a39f4e1c0f21fa2f8abd63d18b1`. Server build, 71 tests, live health
checks and the authenticated History panel passed. Details and backup locations
are in the deployment runbook. The previously observed provider media failure
still needs a consented real-message check; do not treat this release as proof
of delivery or trigger bulk retries.
