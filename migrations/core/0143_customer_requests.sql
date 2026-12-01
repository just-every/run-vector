CREATE TABLE customer_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  issue_id TEXT REFERENCES issues(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  words TEXT NOT NULL CHECK(length(trim(words)) > 0),
  contact_name TEXT,
  contact_email TEXT,
  source_url TEXT,
  author_operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version > 0),
  CHECK ((issue_id IS NULL) <> (project_id IS NULL)),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES customers(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX customer_requests_customer ON customer_requests(workspace_id, customer_id, created_at);
CREATE INDEX customer_requests_issue ON customer_requests(issue_id);
CREATE INDEX customer_requests_project ON customer_requests(project_id);

CREATE TABLE customer_request_events (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES customer_requests(id) ON DELETE CASCADE,
  issue_id TEXT,
  project_id TEXT,
  actor_operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('added', 'moved')),
  occurred_at TEXT NOT NULL,
  CHECK ((issue_id IS NULL) <> (project_id IS NULL))
);

CREATE INDEX customer_request_events_request ON customer_request_events(request_id, occurred_at);
