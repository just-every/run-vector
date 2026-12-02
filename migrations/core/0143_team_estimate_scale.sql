ALTER TABLE teams ADD COLUMN estimate_scale TEXT NOT NULL DEFAULT 'points'
  CHECK (estimate_scale IN ('points', 'fibonacci', 'exponential', 'tshirt'));
