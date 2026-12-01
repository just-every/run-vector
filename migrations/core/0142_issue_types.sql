ALTER TABLE teams ADD COLUMN issue_types_json TEXT CHECK(issue_types_json IS NULL OR json_valid(issue_types_json));
ALTER TABLE issues ADD COLUMN issue_type TEXT CHECK(issue_type IN ('bug','feature','task','epic'));
