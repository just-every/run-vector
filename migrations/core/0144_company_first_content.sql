-- Initial setup input is installation state. The native bootstrap transaction
-- binds it to the new workspace and consumes its private project input.
CREATE TABLE vector_company_setup (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  workspace_id TEXT,
  input TEXT CHECK (input IS NULL OR json_valid(input)),
  support_email TEXT,
  support_website TEXT
);
