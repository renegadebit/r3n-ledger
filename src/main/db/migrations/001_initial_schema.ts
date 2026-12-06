import type { Migration } from '../migrate'

/**
 * Initial schema.
 *
 * Conventions:
 * - Monetary values: INTEGER minor units (pennies for GBP) in *_minor columns,
 *   with a currency column wherever an amount can exist independently.
 * - Percentages: INTEGER basis points (*_bp), 10000 = 100%.
 * - Dates: TEXT 'YYYY-MM-DD'. Timestamps: TEXT ISO-8601 UTC.
 * - Booleans: INTEGER 0/1.
 * - Signed amounts: positive = money in (income/refund), negative = money out.
 */
export const migration001: Migration = {
  version: 1,
  name: 'initial_schema',
  up: `
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,              -- JSON-encoded
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE businesses (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL COLLATE NOCASE UNIQUE,
  description TEXT,
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE categories (
  id                   INTEGER PRIMARY KEY,
  parent_id            INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
  name                 TEXT NOT NULL,
  kind                 TEXT NOT NULL CHECK (kind IN ('income','expense','non_business')),
  sa_category          TEXT,              -- optional Self Assessment mapping code
  default_allowable_bp INTEGER NOT NULL DEFAULT 10000 CHECK (default_allowable_bp BETWEEN 0 AND 10000),
  description          TEXT,
  is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  sort_order           INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Names unique among siblings (COALESCE makes top-level names unique too).
CREATE UNIQUE INDEX ux_categories_parent_name ON categories (COALESCE(parent_id, 0), name COLLATE NOCASE);

CREATE TABLE import_profiles (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL COLLATE NOCASE UNIQUE,
  institution TEXT,
  file_type   TEXT NOT NULL CHECK (file_type IN ('csv','xlsx')),
  config      TEXT NOT NULL,              -- JSON: column mapping, date format, amount mode...
  is_builtin  INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0,1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE accounts (
  id                        INTEGER PRIMARY KEY,
  name                      TEXT NOT NULL COLLATE NOCASE UNIQUE,
  institution               TEXT,
  account_type              TEXT NOT NULL DEFAULT 'current'
                              CHECK (account_type IN ('current','savings','credit_card','cash','payment_processor','loan','other')),
  currency                  TEXT NOT NULL DEFAULT 'GBP',
  account_identifier        TEXT,         -- e.g. last 4 digits; never full numbers
  default_business_id       INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
  default_import_profile_id INTEGER REFERENCES import_profiles(id) ON DELETE SET NULL,
  opening_balance_minor     INTEGER NOT NULL DEFAULT 0,
  opening_balance_date      TEXT,
  is_active                 INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  notes                     TEXT,
  created_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE merchants (
  id                  INTEGER PRIMARY KEY,
  name                TEXT NOT NULL COLLATE NOCASE UNIQUE,  -- normalised display name
  default_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  default_business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
  notes               TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE merchant_aliases (
  id          INTEGER PRIMARY KEY,
  merchant_id INTEGER NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  alias       TEXT NOT NULL COLLATE NOCASE UNIQUE,  -- raw counterparty / description text
  source      TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','rule','import')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_merchant_aliases_merchant ON merchant_aliases (merchant_id);

CREATE TABLE rules (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  description     TEXT,
  priority        INTEGER NOT NULL DEFAULT 100,  -- lower number runs first
  match_mode      TEXT NOT NULL DEFAULT 'all' CHECK (match_mode IN ('all','any')),
  is_enabled      INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0,1)),
  stop_processing INTEGER NOT NULL DEFAULT 1 CHECK (stop_processing IN (0,1)),
  match_count     INTEGER NOT NULL DEFAULT 0,
  last_matched_at TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_rules_priority ON rules (is_enabled, priority, id);

CREATE TABLE rule_conditions (
  id             INTEGER PRIMARY KEY,
  rule_id        INTEGER NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  field          TEXT NOT NULL CHECK (field IN ('merchant','description','reference','counterparty','account','direction','type','amount','abs_amount','bank_category')),
  operator       TEXT NOT NULL CHECK (operator IN ('equals','not_equals','contains','not_contains','starts_with','ends_with','regex','gt','gte','lt','lte','between')),
  value          TEXT NOT NULL,             -- text, or integer minor units for amount fields
  value2         TEXT,                      -- upper bound for 'between'
  case_sensitive INTEGER NOT NULL DEFAULT 0 CHECK (case_sensitive IN (0,1)),
  sort_order     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_rule_conditions_rule ON rule_conditions (rule_id);

CREATE TABLE rule_actions (
  id         INTEGER PRIMARY KEY,
  rule_id    INTEGER NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  action     TEXT NOT NULL CHECK (action IN ('set_category','set_business','set_merchant','set_allowable','set_treatment','flag_review')),
  value      TEXT,                          -- category id, business id, merchant name, bp, treatment...
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_rule_actions_rule ON rule_actions (rule_id);

CREATE TABLE imports (
  id              INTEGER PRIMARY KEY,
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  profile_id      INTEGER REFERENCES import_profiles(id) ON DELETE SET NULL,
  file_name       TEXT NOT NULL,
  file_hash       TEXT NOT NULL,            -- SHA-256 of file bytes
  file_size       INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','rolled_back')),
  row_count       INTEGER NOT NULL DEFAULT 0,
  imported_count  INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  skipped_count   INTEGER NOT NULL DEFAULT 0,
  date_from       TEXT,
  date_to         TEXT,
  options         TEXT,                     -- JSON snapshot of the mapping used
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  rolled_back_at  TEXT
);
CREATE INDEX ix_imports_account ON imports (account_id, created_at);

CREATE TABLE transactions (
  id                     INTEGER PRIMARY KEY,
  account_id             INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  import_id              INTEGER REFERENCES imports(id) ON DELETE RESTRICT,
  import_row             INTEGER,           -- row number in the source file
  source                 TEXT NOT NULL DEFAULT 'import' CHECK (source IN ('import','manual')),
  date                   TEXT NOT NULL,
  amount_minor           INTEGER NOT NULL,  -- signed: + in, - out
  currency               TEXT NOT NULL DEFAULT 'GBP',
  balance_minor          INTEGER,           -- running balance from the statement, if provided
  original_description   TEXT NOT NULL,     -- never modified after import
  reference              TEXT,
  counterparty           TEXT,
  transaction_type       TEXT,              -- bank-supplied type, e.g. CONTACTLESS
  bank_category          TEXT,              -- bank-supplied spending category
  merchant_id            INTEGER REFERENCES merchants(id) ON DELETE SET NULL,
  business_id            INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
  category_id            INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  allowable_bp           INTEGER CHECK (allowable_bp IS NULL OR allowable_bp BETWEEN 0 AND 10000), -- NULL = category default
  treatment              TEXT NOT NULL DEFAULT 'normal' CHECK (treatment IN ('normal','personal','transfer','excluded')),
  status                 TEXT NOT NULL DEFAULT 'uncategorised' CHECK (status IN ('uncategorised','auto','flagged','reviewed')),
  categorised_by_rule_id INTEGER REFERENCES rules(id) ON DELETE SET NULL,
  refund_of_id           INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  notes                  TEXT,
  raw_data               TEXT,              -- JSON of the original imported row
  dedupe_key             TEXT,              -- normalised fingerprint for duplicate detection
  dedupe_seq             INTEGER NOT NULL DEFAULT 0, -- occurrence index of identical fingerprints
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_transactions_date ON transactions (date);
CREATE INDEX ix_transactions_account_date ON transactions (account_id, date);
CREATE INDEX ix_transactions_import ON transactions (import_id);
CREATE INDEX ix_transactions_category ON transactions (category_id);
CREATE INDEX ix_transactions_business ON transactions (business_id);
CREATE INDEX ix_transactions_merchant ON transactions (merchant_id);
CREATE INDEX ix_transactions_status ON transactions (status, date);
CREATE INDEX ix_transactions_rule ON transactions (categorised_by_rule_id);
-- Identical genuine transactions get increasing dedupe_seq, so overlapping
-- statement exports can never insert the same occurrence twice.
CREATE UNIQUE INDEX ux_transactions_dedupe ON transactions (account_id, dedupe_key, dedupe_seq) WHERE dedupe_key IS NOT NULL;

-- Splits and shared allocations. When a transaction has allocations they replace
-- its own business/category/allowable values for reporting; amounts must sum to
-- the transaction amount (enforced in the service layer).
CREATE TABLE transaction_allocations (
  id             INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount_minor   INTEGER NOT NULL,
  business_id    INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
  category_id    INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  allowable_bp   INTEGER CHECK (allowable_bp IS NULL OR allowable_bp BETWEEN 0 AND 10000),
  treatment      TEXT NOT NULL DEFAULT 'normal' CHECK (treatment IN ('normal','personal','transfer','excluded')),
  notes          TEXT,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_allocations_transaction ON transaction_allocations (transaction_id);
CREATE INDEX ix_allocations_category ON transaction_allocations (category_id);
CREATE INDEX ix_allocations_business ON transaction_allocations (business_id);

-- Amounts not represented by bank statements: gross sales before processor fees,
-- processing fees, cash income/expenses, year-end corrections.
CREATE TABLE adjustments (
  id                     INTEGER PRIMARY KEY,
  date                   TEXT NOT NULL,
  amount_minor           INTEGER NOT NULL,  -- signed: + income, - expense
  currency               TEXT NOT NULL DEFAULT 'GBP',
  kind                   TEXT NOT NULL CHECK (kind IN ('gross_sales','processing_fee','cash_income','cash_expense','correction','other')),
  description            TEXT NOT NULL,
  business_id            INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
  category_id            INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  allowable_bp           INTEGER CHECK (allowable_bp IS NULL OR allowable_bp BETWEEN 0 AND 10000),
  related_transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  notes                  TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_adjustments_date ON adjustments (date);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL,                -- 'transaction', 'rule', 'account', ...
  entity_id   INTEGER,
  action      TEXT NOT NULL,                -- 'create', 'update', 'delete', 'rule_apply', 'import', 'rollback'...
  source      TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user','rule','import','system')),
  rule_id     INTEGER,                      -- no FK: history must survive rule deletion
  changes     TEXT,                         -- JSON {field: [before, after]}
  batch_id    TEXT,                         -- groups entries from one bulk operation
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_audit_entity ON audit_log (entity_type, entity_id, created_at);
CREATE INDEX ix_audit_batch ON audit_log (batch_id);
`
}
