-- Preserve the most recent failed attempt separately from the settled slot.
ALTER TABLE recurring_issue_series ADD COLUMN failed_slot TEXT;
