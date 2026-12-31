CREATE TABLE IF NOT EXISTS live_orders (
 id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, quote TEXT NOT NULL,
 subtotal INTEGER NOT NULL, shipping INTEGER NOT NULL,
 status TEXT NOT NULL, session_id TEXT UNIQUE,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS live_processed_events (
 event_id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES live_orders(id),
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
