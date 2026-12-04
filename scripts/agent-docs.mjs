import { readFileSync, writeFileSync } from 'node:fs';

const surface = JSON.parse(readFileSync(new URL('../agent-surface.json', import.meta.url), 'utf8'));
const tools = surface.tools.map(({ name, scope, readOnly, clauses }) =>
  `| \`${name}\` | \`${scope}\` | ${readOnly ? 'Read' : 'Write'} | ${clauses.join(', ')} |`);

writeFileSync(new URL('../docs/agents.md', import.meta.url), `<!-- Generated from agent-surface.json by node scripts/agent-docs.mjs. -->
# Connect an agent to Vector

Vector's declared specialist is a ${surface.specialist}. Use \`/mcp\` on your
installation. A request without credentials receives HTTP 401 with a
resource-metadata challenge for \`/.well-known/oauth-protected-resource/mcp\`.

Connect with an authorized Business token or a scoped personal API token.
Call \`tools/list\` with the bearer credential to discover the caller's tools
and input schemas. A tool call also requires the sponsoring person's current
native access and the applicable policy and consent. Review pending actions,
pause agents and inspect the audit at \`/agents\`.

| Tool | Scope | Access | Contract clauses |
| --- | --- | --- | --- |
${tools.join('\n')}

See the [agent door guide](AGENT-DOOR.md) for policy, token and data boundaries.
`);
