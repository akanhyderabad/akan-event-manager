import type Database from 'better-sqlite3';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import { generatePin, hashPin, verifyPin } from './crypto';

const UNAVAILABLE = 'Secure PIN delivery is unavailable. Contact the host before retrying.';

export function initWalletPinDeliverySchema(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS wallet_delivery_pins (
    txn_id TEXT PRIMARY KEY REFERENCES wallets(txn_id),
    encrypted_pin TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`);
}

// Separate from the database and config API. Keep this owner-only file alongside
// the persistent DB across releases/backups; never regenerate a missing key once
// encrypted PINs exist. Atomic linking makes first use safe across processes.
function deliveryKey(db: Database.Database, mayCreate: boolean): Buffer {
  const filename = path.join(process.cwd(), 'data', 'wallet-pin.key');
  if (!fs.existsSync(filename)) {
    if (!mayCreate || db.prepare('SELECT 1 FROM wallet_delivery_pins LIMIT 1').get()) throw new Error(UNAVAILABLE);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    const temporary = `${filename}.${randomBytes(12).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(temporary, randomBytes(32), { flag: 'wx', mode: 0o600 });
      try { fs.linkSync(temporary, filename); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  const info = fs.lstatSync(filename);
  if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error(UNAVAILABLE);
  const key = fs.readFileSync(filename);
  if (key.length !== 32) throw new Error(UNAVAILABLE);
  return key;
}

export function protectWalletPin(db: Database.Database, txnId: string, pin: string): string {
  if (!/^\d{4,8}$/.test(pin)) throw new Error(UNAVAILABLE);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deliveryKey(db, true), iv);
  cipher.setAAD(Buffer.from(`akan-wallet-pin:v1:${txnId}`));
  const encrypted = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

function revealWalletPin(db: Database.Database, txnId: string, envelope: string): string {
  try {
    const parts = envelope.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') throw new Error(UNAVAILABLE);
    const decipher = createDecipheriv('aes-256-gcm', deliveryKey(db, false), Buffer.from(parts[1], 'base64url'));
    decipher.setAAD(Buffer.from(`akan-wallet-pin:v1:${txnId}`));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    const pin = Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
    if (!/^\d{4,8}$/.test(pin)) throw new Error(UNAVAILABLE);
    return pin;
  } catch { throw new Error(UNAVAILABLE); }
}

export function saveWalletDeliveryPin(db: Database.Database, txnId: string, envelope: string) {
  db.prepare('INSERT INTO wallet_delivery_pins (txn_id, encrypted_pin, created_at) VALUES (?, ?, ?)')
    .run(txnId, envelope, Date.now());
}

interface PinWallet {
  pin_hash: string;
  status: string;
  expires_at: number | null;
  pin_locked_until: number | null;
}

function activeWallet(db: Database.Database, txnId: string): PinWallet {
  const wallet = db.prepare('SELECT pin_hash, status, expires_at, pin_locked_until FROM wallets WHERE txn_id = ?').get(txnId) as PinWallet | undefined;
  if (!wallet || wallet.status !== 'active' || (wallet.expires_at && wallet.expires_at <= Date.now())) {
    throw new Error('This wallet is no longer active. A voucher cannot be sent.');
  }
  if (wallet.pin_locked_until && wallet.pin_locked_until > Date.now()) {
    throw new Error('PIN verification is temporarily locked. Please try again in five minutes.');
  }
  return wallet;
}

/** Server-only. Never return this result from an API, PDF, log or staff screen. */
export async function walletPinForDelivery(db: Database.Database, txnId: string, actor: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const wallet = activeWallet(db, txnId);
    const saved = db.prepare('SELECT encrypted_pin FROM wallet_delivery_pins WHERE txn_id = ?').get(txnId) as { encrypted_pin: string } | undefined;
    if (saved) {
      const pin = revealWalletPin(db, txnId, saved.encrypted_pin);
      if (!await verifyPin(pin, wallet.pin_hash)) throw new Error(UNAVAILABLE);
      if (activeWallet(db, txnId).pin_hash !== wallet.pin_hash) continue;
      return { pin, pinHash: wallet.pin_hash };
    }

    // Only legacy wallets need replacement. Persist once BEFORE contacting the
    // provider: failed/uncertain sends and concurrent retries reuse this same PIN.
    let pin = generatePin(6);
    while (await verifyPin(pin, wallet.pin_hash)) pin = generatePin(6);
    const pinHash = await hashPin(pin);
    const envelope = protectWalletPin(db, txnId, pin);
    const savedNow = db.transaction(() => {
      const fresh = activeWallet(db, txnId);
      if (fresh.pin_hash !== wallet.pin_hash || db.prepare('SELECT 1 FROM wallet_delivery_pins WHERE txn_id = ?').get(txnId)) return false;
      db.prepare('UPDATE wallets SET pin_hash = ? WHERE txn_id = ?').run(pinHash, txnId);
      saveWalletDeliveryPin(db, txnId, envelope);
      db.prepare('INSERT INTO audit_log (timestamp, actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)')
        .run(Date.now(), actor, 'wallet_pin_replaced_for_delivery', 'wallet', txnId, JSON.stringify({ reason: 'legacy_pin_unavailable' }));
      return true;
    }).immediate();
    if (savedNow) return { pin, pinHash };
  }
  throw new Error('Wallet changed while preparing its PIN. Please retry.');
}

/** Recheck after asynchronous work, without revealing credentials to callers. */
export function assertWalletPinCurrent(db: Database.Database, txnId: string, pinHash: string) {
  if (activeWallet(db, txnId).pin_hash !== pinHash) throw new Error('Wallet changed. Please retry.');
}
