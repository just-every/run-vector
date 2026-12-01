-- FIELD-001: retain existing single-select definitions and add optional number units.
ALTER TABLE custom_field_definitions ADD COLUMN unit TEXT
  CHECK (unit IS NULL OR (type = 'number' AND length(trim(unit)) BETWEEN 1 AND 40));
