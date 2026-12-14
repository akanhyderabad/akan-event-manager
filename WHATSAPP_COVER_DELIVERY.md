# Cover voucher delivery receipts and images

Prepared 14 December 2026. This change is not a claim of improved production
success rates; production delivery and template setup must be verified first.
Only the dashboard application changes. Admission-ticket sending is unchanged.

## Behavior

- Automatic cover sends and the shared History/Issue Cover resend control use
  `WALLET_PASS_FORMAT`. Staff resends no longer force PDF.
- Both PDF and image attachments are prepared before the Interakt API request.
  New image URLs end in `.png` and serve the saved PNG bytes on GET/HEAD, with
  matching content type/length. Rendering does not occur during provider fetch.
- Images use a black QR with a four-module quiet zone and the canonical wallet
  transaction ID. The visible short reference is labelled Cover ID, not PIN.
- The four-variable image voucher template includes the server-held PIN in the
  guest message only. No PIN appears in the attachment, staff response, URL or
  delivery history. Legacy wallets replace their unrecoverable PIN once, as
  already authorized; future sends retain that encrypted PIN.
- A 60-second resend cooldown and 120-second in-flight lease remain. Polling,
  callbacks and summaries never send messages. There is no blind automatic retry
  or automatic PDF-to-image fallback that could create duplicate messages.

## Interakt setup

Keep the existing PDF configuration until the image template is approved.
In Interakt, submit a separate template such as `cover_issued_image` with an
**IMAGE** header, no buttons, and four body variables in this exact order:

1. Guest name
2. Cover amount (formatted INR number, without a currency symbol)
3. Cover ID with labelled PIN, e.g. `12345 (PIN: 012345)` (synthetic example)
4. Expiry date/time in IST

Suggested template body:

```text
Hi {{1}}, your cover at Akan Hyderabad is ready.
Cover amount: ₹{{2}}
Cover ID and PIN: {{3}}
Valid until: {{4}}
Show the attached QR voucher to redeem your cover. Keep your voucher and PIN private.
```

After approval, save its actual codename and language in Settings → WhatsApp:
`WALLET_PASS_VOUCHER_TEMPLATE` and `WALLET_PASS_VOUCHER_TEMPLATE_LANG`, then select
Image (`WALLET_PASS_FORMAT=image`). Do not reuse the existing DOCUMENT template
`cover_issued` for an IMAGE header. An approval cannot be inferred from a name.
Empty image-voucher configuration preserves the older two/three-variable
`WALLET_PASS_TEMPLATE` contract, which does not include a PIN. Switching from
PDF through Settings requires the new image template name.

Subscribe Interakt's API message Sent, Delivered, Read and Failed webhooks to:

`https://events.akanhyd.com/api/whatsapp/interakt/webhook`

Configure the same secret in Interakt and `INTERAKT_WEBHOOK_SECRET` using the
host-only WhatsApp Settings page. This is separate from the API key. It is
masked on readback and in config audit records. Webhook availability depends on
the Interakt plan; verify in Developer Settings.

The endpoint verifies `Interakt-Signature: sha256=<hex HMAC-SHA256>` over the
exact raw request body, with a 256 KB request limit. It performs only local DB
work, acknowledging unrelated events without storing their content. It matches
`data.message.id` and/or the attempt UUID sent in `callbackData`, returned by
Interakt in `data.message.meta_data.source_data.callback_data`. It stores no
raw message, recipient details, template body, media URL, PIN or free-text
provider error. Only numeric provider error codes are retained.

Source contracts:
- https://www.interakt.shop/resource-center/interakts-webhooks-for-customer-messages-sent-template-status/
- https://www.interakt.shop/resource-center/how-to-send-whatsapp-templates-using-apis-webhooks/

## Delivery status and measurement

Per-voucher status distinguishes accepted, sent, delivered, read and failed.
Accepted/sent are never represented as delivered. Receipt state is independent
of submission state, so a fast webhook is not overwritten by the send response.
Duplicate/late events cannot undo read/delivered, and an earlier attempt cannot
overwrite a later retry. A failed event shows its numeric error code to staff;
use Interakt Error Details for the full explanation.

The host-only `/api/settings/whatsapp/cover-delivery` summary shows seven days of
first attempts, by PDF/image, including delivered/read, failed and awaiting
confirmation. Attempts made before this update and resends are excluded from
this baseline. Without callbacks, unconfirmed sends remain pending, not failed
or successful. Compare confirmed delivery after a consistent observation period;
a change in attachment format cannot guarantee delivery to every recipient.

## Storage and release

`initWalletDeliverySchema` in the normal DB initialization adds two tables:
`wallet_whatsapp_attempts` (attempt/receipt history) and `wallet_image_media`
(disposable image snapshots, tokens stored as SHA-256 hashes). Current legacy
submission rows are copied additively without dispatching anything. Neither
wallet balances nor existing PIN storage are migrated by this change.

Before activation, back up the persistent SQLite DB and preserve its data link,
env configuration and wallet-pin.key. Build/test with a disposable DB and
`TICKET_WHATSAPP_WORKER=0`; do not copy customer records into development.
Production remains the existing dashboard systemd service on loopback port 3200
behind OpenLiteSpeed. No public app, framework or dependency changes are needed.
Verify the new webhook route is routed to the dashboard through the existing
`/api` vhost rule. On the live build, verify GET and HEAD of an authorized
synthetic attachment and one explicitly approved test send/receipt before
switching the default image format. Do not issue real wallets solely for testing.

If rolling back, restore PDF selection first. Keep both additive tables and the
persistent database/key. Old code cannot serve the new prepared `.png` URLs,
so rollback can interrupt attachments still being fetched; check pending sends
before rollback. Do not restore an older database over new wallet activity.

## Validation

Run with the repository's Node 20 runtime from `event dashboard/`:

```sh
node --test scripts/wallet-voucher.test.cjs scripts/wallet-pin-delivery.test.cjs scripts/wallet-image.test.cjs scripts/wallet-qr-codes.test.cjs scripts/wallet-refunds.test.cjs
```

Coverage includes synthetic Interakt requests, real disposable SQLite/PIN
crypto, image preparation/GET/HEAD, secret masking, webhook authentication/body
limits, out-of-order/racing callbacks, retry isolation, migration preservation,
first-send statistics and QR decoding at full and compressed phone sizes.
No external message is sent by these tests.
