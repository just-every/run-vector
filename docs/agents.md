<!-- Generated from agent-surface.json by node scripts/agent-docs.mjs. -->
# Connect an agent to Vector

Vector's declared specialist is a software delivery coordinator. Use `/mcp` on your
installation. A request without credentials receives HTTP 401 with a
resource-metadata challenge for `/.well-known/oauth-protected-resource/mcp`.

Connect with an authorized Business token or a scoped personal API token.
Call `tools/list` with the bearer credential to discover the caller's tools
and input schemas. A tool call also requires the sponsoring person's current
native access and the applicable policy and consent. Review pending actions,
pause agents and inspect the audit at `/agents`.

| Tool | Scope | Access | Contract clauses |
| --- | --- | --- | --- |
| `vector.ops.workspace_access` | `metadata:read` | Read | OPS-001 |
| `vector.view.issue_controls` | `issues:read` | Read | VIEW-001, OPS-001 |
| `vector.issue.activity_history` | `issues:read` | Read | ISSUE-007, ISSUE-008, OPS-001 |
| `vector.search.global_search` | `search:read` | Read | SEARCH-001, SEARCH-002, OPS-001 |
| `vector.issue.creation` | `issues:write` | Write | ISSUE-001, ISSUE-002 |
| `vector.issue.concurrent_edits` | `issues:write` | Write | ISSUE-003, ISSUE-004, ISSUE-005, ISSUE-006, ISSUE-011, ISSUE-014 |
| `vector.issue.comment` | `comments:write` | Write | ISSUE-008 |
| `vector.intake.intake_creation` | `issues:write` | Write | INTAKE-001, INTAKE-003 |
| `vector.intake.accept` | `issues:write` | Write | INTAKE-005 |
| `vector.intake.defer` | `issues:write` | Write | INTAKE-006 |
| `vector.intake.decline` | `issues:write` | Write | INTAKE-007 |
| `vector.events.list` | `events:read` | Read | BASE-AGENT-010 |

See the [agent door guide](AGENT-DOOR.md) for policy, token and data boundaries.
