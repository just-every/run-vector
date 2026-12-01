ALTER TABLE vector_integration_sources ADD COLUMN authenticated_failure_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vector_integration_sources ADD COLUMN latest_failure_code TEXT;

CREATE INDEX vector_source_receipts_received ON vector_source_receipts(source_id,received_at);
