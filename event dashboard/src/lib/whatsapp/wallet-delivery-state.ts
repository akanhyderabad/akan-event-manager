import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'crypto';

const COOLDOWN_MS = 60_000;
const SEND_LEASE_MS = 120_000;
type SendState = 'sending' | 'accepted' | 'uncertain' | 'failed';
interface SendRow { txn_id: string; attempt_id: string; state: SendState; started_at: number; finished_at: number | null; message_id: string | null }
export type ReceiptState = 'sent' | 'failed' | 'delivered' | 'read';
interface AttemptRow extends SendRow { format: string | null; receipt_state: ReceiptState | null; receipt_at: number | null; error_code: string | null }

export function initWalletDeliverySchema(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS wallet_whatsapp_sends (
    txn_id TEXT PRIMARY KEY REFERENCES wallets(txn_id), attempt_id TEXT NOT NULL,
    state TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, message_id TEXT
  );
  CREATE TABLE IF NOT EXISTS wallet_voucher_media (
    token_hash TEXT PRIMARY KEY, txn_id TEXT NOT NULL REFERENCES wallets(txn_id),
    expires_at INTEGER NOT NULL, pdf BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_wallet_voucher_media_expiry ON wallet_voucher_media(expires_at);
  CREATE TABLE IF NOT EXISTS wallet_image_media (
    token_hash TEXT PRIMARY KEY, txn_id TEXT NOT NULL REFERENCES wallets(txn_id),
    expires_at INTEGER NOT NULL, png BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_wallet_image_media_expiry ON wallet_image_media(expires_at);
  CREATE TABLE IF NOT EXISTS wallet_whatsapp_attempts (
    attempt_id TEXT PRIMARY KEY, txn_id TEXT NOT NULL REFERENCES wallets(txn_id),
    state TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, message_id TEXT,
    format TEXT, receipt_state TEXT, receipt_at INTEGER, error_code TEXT, is_first INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_wallet_attempt_message ON wallet_whatsapp_attempts(message_id);
  CREATE INDEX IF NOT EXISTS idx_wallet_attempt_txn ON wallet_whatsapp_attempts(txn_id, started_at);
  INSERT OR IGNORE INTO wallet_whatsapp_attempts (attempt_id,txn_id,state,started_at,finished_at,message_id)
    SELECT attempt_id,txn_id,state,started_at,finished_at,message_id FROM wallet_whatsapp_sends;`);
}

export function walletDeliveryStatus(db: Database.Database, txnId: string, now = Date.now()) {
  let row = db.prepare('SELECT * FROM wallet_whatsapp_sends WHERE txn_id = ?').get(txnId) as SendRow | undefined;
  if (!row) {
    // Preserve the latest acceptance across upgrade, without resending old wallets.
    const audit = db.prepare(`SELECT timestamp, action FROM audit_log WHERE entity_type = 'wallet' AND entity_id = ?
      AND action IN ('wallet_pass_whatsapp_sent', 'wallet_pass_whatsapp_failed') ORDER BY timestamp DESC, id DESC LIMIT 1`)
      .get(txnId) as { timestamp: number; action: string } | undefined;
    if (audit) row = { txn_id: txnId, attempt_id: '', state: audit.action.endsWith('_sent') ? 'accepted' : 'uncertain',
      started_at: audit.timestamp, finished_at: audit.timestamp, message_id: null };
  }
  const state = row?.state === 'sending' && row.started_at + SEND_LEASE_MS <= now ? 'uncertain' : row?.state || 'not_sent';
  const retryAt = !row ? 0 : state === 'sending' ? row.started_at + SEND_LEASE_MS : (row.finished_at || row.started_at) + COOLDOWN_MS;
  const attempt = row && db.prepare('SELECT receipt_state,receipt_at,error_code FROM wallet_whatsapp_attempts WHERE attempt_id=?')
    .get(row.attempt_id) as Pick<AttemptRow, 'receipt_state' | 'receipt_at' | 'error_code'> | undefined;
  return { state: attempt?.receipt_state || state, lastAttemptAt: row?.started_at || null, retryAt, canRetry: now >= retryAt,
    receiptAt: attempt?.receipt_at || null, errorCode: attempt?.error_code || null };
}

export function claimWalletSend(db: Database.Database, txnId: string, now = Date.now(), format?: 'image' | 'pdf') {
  return db.transaction(() => {
    const status = walletDeliveryStatus(db, txnId, now);
    if (!status.canRetry) return { claimed: false as const, status };
    const attemptId = randomUUID();
    db.prepare(`INSERT INTO wallet_whatsapp_sends (txn_id,attempt_id,state,started_at) VALUES (?,?,'sending',?)
      ON CONFLICT(txn_id) DO UPDATE SET attempt_id=excluded.attempt_id,state='sending',started_at=excluded.started_at,finished_at=NULL,message_id=NULL`)
      .run(txnId, attemptId, now);
    db.prepare("INSERT INTO wallet_whatsapp_attempts (attempt_id,txn_id,state,started_at,format,is_first) VALUES (?,?,'sending',?,?,?)")
      .run(attemptId, txnId, now, format || null, status.state === 'not_sent' ? 1 : 0);
    return { claimed: true as const, attemptId };
  }).immediate();
}

export function finishWalletSend(db: Database.Database, txnId: string, attemptId: string, state: Exclude<SendState, 'sending'>, messageId?: string) {
  db.transaction(() => {
    const now = Date.now();
    db.prepare(`UPDATE wallet_whatsapp_sends SET state=?,finished_at=?,message_id=? WHERE txn_id=? AND attempt_id=?`)
      .run(state, now, messageId || null, txnId, attemptId);
    // Receipt fields are separate: a fast webhook must survive the send response.
    db.prepare(`UPDATE wallet_whatsapp_attempts SET state=?,finished_at=?,message_id=COALESCE(message_id,?) WHERE txn_id=? AND attempt_id=?`)
      .run(state, now, messageId || null, txnId, attemptId);
  })();
}

/** Only called after signature verification. Never persist provider bodies, PINs or customer details. */
export function recordWalletReceipt(db: Database.Database, receipt: {
  messageId: string; attemptId?: string; state: ReceiptState; errorCode: string | null;
}, now = Date.now()) {
  return db.transaction(() => {
    const row = (receipt.attemptId
      ? db.prepare('SELECT * FROM wallet_whatsapp_attempts WHERE attempt_id=?').get(receipt.attemptId)
      : db.prepare('SELECT * FROM wallet_whatsapp_attempts WHERE message_id=?').get(receipt.messageId)) as AttemptRow | undefined;
    if (!row || (row.message_id && row.message_id !== receipt.messageId)) return false;
    // Out-of-order and repeated events cannot undo a confirmed delivery/read.
    const rank = { sent: 1, failed: 2, delivered: 3, read: 4 };
    if (row.receipt_state && rank[row.receipt_state] >= rank[receipt.state]) return true;
    db.prepare(`UPDATE wallet_whatsapp_attempts SET message_id=?,receipt_state=?,receipt_at=?,error_code=? WHERE attempt_id=?`)
      .run(receipt.messageId, receipt.state, now, receipt.state === 'failed' ? receipt.errorCode : null, row.attempt_id);
    return true;
  }).immediate();
}

/** Only genuinely new, tracked first attempts; migrated sends and resends are excluded. */
export function walletDeliverySummary(db: Database.Database, now = Date.now()) {
  const since = now - 7 * 24 * 60 * 60 * 1000;
  const rows = db.prepare(`SELECT format, COUNT(*) total,
    SUM(CASE WHEN receipt_state IN ('delivered','read') THEN 1 ELSE 0 END) delivered,
    SUM(CASE WHEN receipt_state='failed' OR (receipt_state IS NULL AND state='failed') THEN 1 ELSE 0 END) failed
    FROM wallet_whatsapp_attempts WHERE is_first=1 AND started_at>=? GROUP BY format`).all(since) as
    { format: string; total: number; delivered: number; failed: number }[];
  return { since, formats: rows.map(row => ({ ...row, pending: row.total - row.delivered - row.failed })) };
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Store exactly the PDF bytes the provider will fetch. No PIN or signed URL is retained. */
export function storeVoucherMedia(db: Database.Database, token: string, txnId: string, expiresAt: number, pdf: Uint8Array) {
  if (pdf.length > 5_000_000 || Buffer.from(pdf.subarray(0, 5)).toString() !== '%PDF-') throw new Error('Invalid voucher PDF.');
  db.transaction(() => {
    // These are disposable attachment snapshots, never financial/guest records.
    db.prepare('DELETE FROM wallet_voucher_media WHERE expires_at <= ?').run(Date.now());
    db.prepare('INSERT INTO wallet_voucher_media (token_hash,txn_id,expires_at,pdf) VALUES (?,?,?,?)')
      .run(tokenHash(token), txnId, expiresAt, Buffer.from(pdf));
  })();
}

export function readVoucherMedia(db: Database.Database, token: string, txnId: string) {
  const row = db.prepare('SELECT pdf FROM wallet_voucher_media WHERE token_hash=? AND txn_id=? AND expires_at>?')
    .get(tokenHash(token), txnId, Date.now()) as { pdf: Buffer } | undefined;
  return row?.pdf || null;
}

export function storeImageMedia(db: Database.Database, token: string, txnId: string, expiresAt: number, png: Buffer) {
  if (png.length > 5_000_000 || !png.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('Invalid voucher image.');
  db.transaction(() => {
    db.prepare('DELETE FROM wallet_image_media WHERE expires_at<=?').run(Date.now());
    db.prepare('INSERT INTO wallet_image_media (token_hash,txn_id,expires_at,png) VALUES (?,?,?,?)')
      .run(tokenHash(token), txnId, expiresAt, png);
  })();
}

export function readImageMedia(db: Database.Database, token: string, txnId: string) {
  const row = db.prepare('SELECT png FROM wallet_image_media WHERE token_hash=? AND txn_id=? AND expires_at>?')
    .get(tokenHash(token), txnId, Date.now()) as { png: Buffer } | undefined;
  return row?.png || null;
}
