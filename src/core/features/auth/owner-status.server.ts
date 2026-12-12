import { ownerClaimStatusResponse } from '../../../../vendor/base/demo/owner-claim-status.mjs';
import { rejectedResponse } from '../../../base/rejected-response.ts';
import type { WorkerBindings } from '../../app/bindings';

// A Base owner identity alone does not establish membership in this restored workspace.
export async function ownerStatus(request: Request, env: WorkerBindings) {
  const verified = await ownerClaimStatusResponse(request, { ...env, OWNER_EMAIL: env.FIRST_OWNER_EMAIL });
  // Invalid grants are rejected before Base reads the POST body. Finish the
  // upload so the Worker transport can deliver the original refusal.
  if (!verified.ok) return rejectedResponse(request, verified);
  const headers = verified.headers;
  try {
    const claim = await verified.json() as { owner: { id: string }; email: string };
    const member = await env.DB.prepare(`SELECT o.id FROM workspace_installation i
      JOIN operators o ON i.workspace_id = o.workspace_id AND i.setup_operator_id = o.id
      JOIN vector_auth_operators link ON link.operator_id = o.id
      JOIN oa_operators auth ON link.auth_id = auth.id
      WHERE auth.id = ? AND auth.status = 'active' AND auth.email = ? COLLATE NOCASE
        AND o.email = auth.email COLLATE NOCASE AND o.role = 'owner' AND o.removed_at IS NULL
        AND (NOT EXISTS (SELECT 1 FROM vector_restore_status) OR EXISTS (
          SELECT 1 FROM vector_restore_operator_grants WHERE auth_id = auth.id
        ))`).bind(claim.owner.id, claim.email).first();
    if (!member) return Response.json({ error: 'native_owner_unavailable' }, { status: 409, headers });
    return Response.json(claim, { headers });
  } catch {
    return Response.json({ error: 'owner_verification_unavailable' }, { status: 503, headers });
  }
}
