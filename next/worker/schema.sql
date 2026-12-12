-- Routine analytics schema (Cloudflare D1 / SQLite).

CREATE TABLE IF NOT EXISTS visits (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,           -- epoch milliseconds
  path      TEXT    NOT NULL,           -- page pathname
  referrer  TEXT,                       -- document.referrer
  country   TEXT,                       -- ISO-3166 alpha-2, e.g. BD
  region    TEXT,
  city      TEXT,
  timezone  TEXT,
  device    TEXT,                       -- mobile | tablet | desktop
  os        TEXT,
  browser   TEXT,
  lang      TEXT,
  screen    TEXT,                       -- e.g. 390x844
  ip_hash   TEXT,                       -- salted SHA-256 prefix, never the raw IP
  ua        TEXT,
  is_bot    INTEGER NOT NULL DEFAULT 0,
  colo      TEXT,                       -- Cloudflare data center
  asn       INTEGER
);

CREATE INDEX IF NOT EXISTS idx_visits_ts     ON visits (ts);
CREATE INDEX IF NOT EXISTS idx_visits_window ON visits (ts, is_bot);
CREATE INDEX IF NOT EXISTS idx_visits_ip     ON visits (ip_hash, ts);
