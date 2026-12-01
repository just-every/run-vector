CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  name TEXT NOT NULL,
  owner_operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK(status IN ('Active', 'Trial', 'Churned')),
  tier TEXT NOT NULL CHECK(tier IN ('Enterprise', 'Growth', 'Starter')),
  employee_count INTEGER CHECK(employee_count >= 0),
  annual_revenue_usd INTEGER CHECK(annual_revenue_usd >= 0),
  contacts_json TEXT NOT NULL CHECK(json_type(contacts_json) = 'array'),
  version INTEGER NOT NULL CHECK(version > 0),
  UNIQUE(workspace_id, id)
);

CREATE INDEX customers_workspace_name ON customers(workspace_id, name COLLATE NOCASE, id);

CREATE TABLE customer_domains (
  workspace_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  domain TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY(workspace_id, domain),
  FOREIGN KEY(workspace_id, customer_id) REFERENCES customers(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX customer_domains_customer ON customer_domains(workspace_id, customer_id, domain);

CREATE TABLE customer_activity (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  actor_operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
  version INTEGER NOT NULL CHECK(version > 0),
  occurred_at TEXT NOT NULL,
  changes_json TEXT NOT NULL CHECK(json_type(changes_json) = 'array'),
  UNIQUE(customer_id, version)
);
