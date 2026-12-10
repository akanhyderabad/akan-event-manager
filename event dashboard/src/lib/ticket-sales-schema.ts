import type Database from 'better-sqlite3';
import { defaultSaleConfig } from './ticket-sales-types';

export function initTicketSalesSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticket_sale_config (id TEXT PRIMARY KEY, config_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ticket_sale_orders (
      id TEXT PRIMARY KEY, access_token TEXT NOT NULL UNIQUE, event_id TEXT NOT NULL,
      request_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
      name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL,
      lines_json TEXT NOT NULL, snapshot_json TEXT NOT NULL,
      subtotal_paise INTEGER NOT NULL, tax_paise INTEGER NOT NULL, total_paise INTEGER NOT NULL, pax INTEGER NOT NULL,
      status TEXT NOT NULL, gateway_order_id TEXT UNIQUE, gateway_payment_id TEXT UNIQUE,
      key_id TEXT NOT NULL, mode TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      paid_at INTEGER, checked_in_pax INTEGER NOT NULL DEFAULT 0, refund_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_sale_orders_status ON ticket_sale_orders(status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_ticket_sale_orders_event ON ticket_sale_orders(event_id, created_at);
    CREATE TABLE IF NOT EXISTS ticket_sale_checkins (
      request_id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES ticket_sale_orders(id),
      pax INTEGER NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ticket_sale_whatsapp (
      order_id TEXT PRIMARY KEY REFERENCES ticket_sale_orders(id),
      state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      actor TEXT NOT NULL, message_id TEXT, error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_sale_whatsapp_state ON ticket_sale_whatsapp(state, updated_at);
    CREATE TABLE IF NOT EXISTS ticket_sale_rate_limits (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, reset_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ticket_web_analytics_meta (id INTEGER PRIMARY KEY CHECK(id = 1), started_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ticket_web_visits (
      visit_id TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY (visit_id, page, kind)
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_web_visits_time ON ticket_web_visits(created_at);
    CREATE INDEX IF NOT EXISTS idx_ticket_orders_analytics ON ticket_sale_orders(mode, paid_at);
    CREATE TABLE IF NOT EXISTS ticket_sale_coupons (
      code TEXT PRIMARY KEY, type TEXT NOT NULL, value INTEGER NOT NULL, scope TEXT NOT NULL,
      expires_at INTEGER NOT NULL, active INTEGER NOT NULL, revision INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ticket_sale_discounts (
      order_id TEXT PRIMARY KEY REFERENCES ticket_sale_orders(id),
      code TEXT NOT NULL REFERENCES ticket_sale_coupons(code),
      amount_paise INTEGER NOT NULL, snapshot_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_sale_discounts_code ON ticket_sale_discounts(code);
  `);
  db.prepare('INSERT OR IGNORE INTO ticket_web_analytics_meta (id, started_at) VALUES (1, ?)').run(Date.now());
  db.prepare('INSERT OR IGNORE INTO ticket_sale_config (id, config_json) VALUES (?, ?)')
    .run('new-year-2026', JSON.stringify(defaultSaleConfig()));
}
