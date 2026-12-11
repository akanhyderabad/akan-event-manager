# History cover voucher details

History's **View** opens `WalletDetailsDialog` for the row's `wallet_txn_id` on
desktop and mobile. It fetches the current wallet using the existing authenticated,
private/no-store lookup and displays its stable cover ID, canonical redemption QR,
expiry, loaded cover and current spendable balance. Opening the dialog sends no
WhatsApp message and leaves history filters intact; **Show wallet transactions**
retains the previous filter action. Closing clears the dialog and any entered PIN.

Host/manager/entry staff can download the existing PDF/PNG or explicitly resend
the PDF through the existing WhatsApp endpoint. Other history roles retain
read-only details. Expired/inactive wallets cannot be resent; existing server
authorization, wallet-status and PIN checks remain authoritative. Double clicks
are guarded, a 30-second send timeout reports an uncertain outcome, and further
attempts require staff to confirm they checked Interakt. Provider acceptance is
never described as confirmed delivery. Historical PINs cannot be recovered from
their hashes: staff may optionally enter a known original PIN, which the sender
verifies before including it in the message. No PIN is persisted or reset.

No schema, credential, template or public-app change is needed. Validate with
the wallet-voucher and wallet-qr-codes test suites and the dashboard build; the
History desktop/mobile flow was checked using a temporary synthetic browser
fixture with mocked sending/downloads, including failure/retry, role restrictions,
expiry, duplicate-click protection and PIN leading zeroes. No live message was sent.


Deploy only the dashboard application. Preserve its existing shared data and environment. Rollback changes only the dashboard release pointer; no data restore is needed.
