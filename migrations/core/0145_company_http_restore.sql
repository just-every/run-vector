-- Capture company starter projects and the one installer audit in new bootstrap
-- transactions. An existing pristine bootstrap had no projects or installer audit.
ALTER TABLE vector_http_bootstrap ADD COLUMN projects_snapshot TEXT NOT NULL DEFAULT '[]';
ALTER TABLE vector_http_bootstrap ADD COLUMN company_setup_audit_id TEXT;

-- Use all native project fields, so even a write that preserves updated_at
-- cannot be overwritten by a restore. The snapshot is destination-only.
CREATE VIEW vector_http_bootstrap_projects_current AS
 SELECT json_group_array(json_array(id,workspace_id,name,description,lead_operator_id,
  target_date,lifecycle,color,icon,archived_at,created_at,updated_at,start_date,priority)) AS snapshot
 FROM (SELECT * FROM projects ORDER BY id);

-- The existing reservation and final publication triggers both use this view.
DROP VIEW vector_http_restore_eligible;
CREATE VIEW vector_http_restore_eligible AS
 SELECT r.id FROM vector_http_restore r
 JOIN operators product ON product.id=r.actor_id AND product.removed_at IS NULL AND product.role='owner'
 JOIN vector_http_bootstrap b ON b.id=1
 JOIN vector_http_bootstrap_current c ON c.snapshot=b.snapshot
 JOIN vector_http_bootstrap_projects_current p ON p.snapshot=b.projects_snapshot
 JOIN vector_auth_operators m ON m.operator_id=r.actor_id AND m.auth_id=r.auth_id
 JOIN oa_operators a ON a.id=r.auth_id AND a.status='active' AND a.version=r.operator_version
 JOIN oa_sessions s ON s.id=r.session_id AND s.operator_id=a.id AND s.operator_version=a.version
 JOIN oa_tokens t ON t.id=r.source_token_id AND t.id=s.source_token_id AND t.operator_id=a.id AND t.operator_version=a.version
 WHERE s.kind='native' AND s.revoked_at IS NULL
 AND s.expires_at>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)
 AND t.kind='magic' AND t.consumed_at IS NOT NULL AND t.revoked_at IS NULL AND t.issuer_id IS NULL
 AND (SELECT count(*) FROM oa_sessions)=1 AND (SELECT count(*) FROM oa_tokens)=1
 AND NOT EXISTS(SELECT 1 FROM oa_external_identities)
 AND NOT EXISTS(SELECT 1 FROM oa_dev_credentials)
 AND NOT EXISTS(SELECT 1 FROM oa_invitation_cancellations)
 AND NOT EXISTS(SELECT 1 FROM operator_sessions)
 AND NOT EXISTS(SELECT 1 FROM magic_links)
 AND NOT EXISTS(SELECT 1 FROM vector_restore_status)
 AND NOT EXISTS(SELECT 1 FROM vector_restore_operator_grants)
 AND NOT EXISTS(SELECT 1 FROM integration_tokens)
 AND NOT EXISTS(SELECT 1 FROM vector_integration_secret_keys);

-- Keep the existing audit exceptions and admit only the installer audit ID
-- recorded by the same bootstrap transaction, with its original provenance.
DROP VIEW vector_http_restore_audit_pristine;
CREATE VIEW vector_http_restore_audit_pristine AS SELECT 1 AS admitted
WHERE NOT EXISTS(SELECT 1 FROM audit_records a WHERE NOT (
 EXISTS(SELECT 1 FROM operators o JOIN workspace_installation i ON i.setup_operator_id=o.id
  WHERE a.id='joined:'||o.id AND a.action='operator.joined' AND a.subject_id=o.id
  AND a.actor_reference='person:'||o.id AND a.actor_kind='person' AND a.actor_operator_id=o.id
  AND a.workspace_id=o.workspace_id AND a.created_at=o.created_at)
 OR EXISTS(SELECT 1 FROM oa_sessions s JOIN vector_auth_operators m ON m.auth_id=s.operator_id
  JOIN operators o ON o.id=m.operator_id JOIN workspace_installation i ON i.setup_operator_id=o.id
  WHERE a.id='signin:'||s.id AND a.action='auth.signed_in' AND a.subject_id='auth:'||s.operator_id
  AND a.actor_reference='auth:'||s.operator_id AND a.actor_kind='person' AND a.actor_operator_id=o.id
  AND a.workspace_id=o.workspace_id AND a.created_at=strftime('%Y-%m-%dT%H:%M:%fZ',s.created_at/1000.0,'unixepoch'))
 OR EXISTS(SELECT 1 FROM operators o JOIN workspace_installation i ON i.setup_operator_id=o.id
  WHERE a.id='archive:'||a.subject_id AND a.action='archive.import.started'
  AND a.actor_operator_id=o.id AND a.actor_reference='person:'||o.id
  AND a.actor_kind='person' AND a.workspace_id=o.workspace_id)
 OR EXISTS(SELECT 1 FROM vector_http_bootstrap b
  JOIN vector_company_setup c ON c.workspace_id=a.workspace_id
  JOIN workspace_bootstrap w ON w.id=1 AND w.workspace_id=c.workspace_id
  WHERE b.id=1 AND a.id=b.company_setup_audit_id AND a.action='workspace.company_setup'
  AND a.subject_id=c.workspace_id AND a.subject_identifier=c.workspace_id
  AND a.actor_kind='automation' AND a.actor_reference='automation:installer' AND a.actor_operator_id IS NULL
  AND a.created_at=w.created_at AND a.updated_at=w.created_at)
));
