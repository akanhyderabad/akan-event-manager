# History cover voucher details

History's **View** opens `WalletDetailsDialog` for the row's `wallet_txn_id` on
desktop and mobile. It fetches the current wallet using the existing authenticated,
private/no-store lookup and displays its stable cover ID, canonical redemption QR,
expiry, loaded cover and current spendable balance. Opening the dialog sends no
WhatsApp message and leaves history filters intact; **Show wallet transactions**
retains the previous filter action. No PIN field is displayed to staff.

Host/manager/entry staff can download the existing PDF/PNG or explicitly resend
the PDF through the existing WhatsApp endpoint. Other history roles retain
read-only details. Expired/inactive wallets cannot be resent; existing server
authorization, wallet-status and PIN checks remain authoritative. Double clicks
are guarded, a 30-second send timeout reports an uncertain outcome, and further
attempts require staff to confirm they checked Interakt. Provider acceptance is
never described as confirmed delivery. PDF resends automatically include the
server-held PIN in the guest's WhatsApp message. PINs are excluded from staff API
responses, PDFs, images, QR payloads, signed URLs and audit logs.

New wallets store an AES-256-GCM encrypted delivery copy alongside the existing
bcrypt verification hash. `wallet_delivery_pins` is an additive table; ciphertext
is authenticated to the canonical wallet ID. The separate 32-byte key lives in
`data/wallet-pin.key` with owner-only permissions. It is created atomically on
first use and must persist with shared data. A missing key after encrypted records
exist, corrupted ciphertext or a hash mismatch fails closed without replacing
the wallet's PIN. No key or ciphertext is exposed through config/wallet APIs.

The owner authorized replacing unrecoverable legacy PINs on the first explicit
PDF resend. Only that wallet's PIN hash is changed, its encrypted delivery copy
is saved, and `wallet_pin_replaced_for_delivery` is audited in one immediate
transaction. The old PIN stops working as soon as the resend is prepared, even
if Interakt subsequently fails. Retrying after failure/uncertainty reuses the same
replacement; concurrent resends cannot generate different active PINs. Existing
lockouts, failure counters, balances, payments, cover IDs and expiry are preserved.
Redemption rechecks the PIN hash after bcrypt and inside its balance transaction
so an in-flight old-PIN request cannot redeem after replacement.

Issue Cover and offline ticket issuance also hide the PIN and omit it from staff
responses. Existing IMAGE templates are unchanged; PIN delivery requires the PDF
template. Production uses `cover_issued`. Its existing four-variable contract is
retained using `Cover ID (PIN: digits)`, so no Interakt template edit is required.

Validate `wallet-pin-delivery`, `wallet-voucher`, `wallet-qr-codes`, `wallet-refunds`
and `wallet-collections` test suites plus the dashboard production build. Tests
use synthetic guests, disposable SQLite and mocked Interakt. Never send a live
message, create a live wallet or replace a live guest PIN just for verification.


Deploy only the dashboard application. Back up SQLite before the additive schema
change, and privately back up `wallet-pin.key` whenever present. Preserve both
across releases. An isolated build/test directory must use its own data/key,
never production's. Rollback changes only the dashboard code pointer, never the
database or PIN hashes; retain the additive table and key. Earlier code may expose
new issue PINs and cannot automatically resend saved PINs, so prefer a forward fix.
