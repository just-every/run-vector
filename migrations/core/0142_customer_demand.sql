CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  name TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('enterprise','growth','starter')),
  annual_revenue INTEGER NOT NULL CHECK (annual_revenue BETWEEN 0 AND 1000000000000),
  created_at TEXT NOT NULL
);
CREATE INDEX customers_workspace_name_idx ON customers(workspace_id, name, id);

CREATE TABLE issue_customer_requests (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  actor_operator_id TEXT NOT NULL REFERENCES operators(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX issue_customer_requests_issue_customer_idx ON issue_customer_requests(issue_id, customer_id);

CREATE TRIGGER issue_customer_requests_list_insert AFTER INSERT ON issue_customer_requests BEGIN
  UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;
CREATE TRIGGER issue_customer_requests_list_update AFTER UPDATE OF issue_id, customer_id ON issue_customer_requests BEGIN
  UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;
CREATE TRIGGER issue_customer_requests_list_delete AFTER DELETE ON issue_customer_requests BEGIN
  UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;
CREATE TRIGGER customers_list_update AFTER UPDATE OF tier, annual_revenue ON customers BEGIN
  UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;
