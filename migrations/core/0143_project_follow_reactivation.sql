-- Reactivation resumes automatic following at the current subscription clock.
-- Keep the roster identity and join date, and leave independent follows alone.
CREATE TRIGGER project_follow_reactivation AFTER UPDATE OF suspended_at ON operators
WHEN OLD.suspended_at IS NOT NULL AND NEW.suspended_at IS NULL AND NEW.removed_at IS NULL
BEGIN
  UPDATE project_members
  SET start_revision=(SELECT revision FROM subscription_clock WHERE id=1)
  WHERE operator_id=NEW.id;
END;
