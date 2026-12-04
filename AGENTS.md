# Vector: agent instructions

Vector is a Run Edit Run seed at just-every/run-vector with the run site run-vector.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
List new Markdown in `docs/site.json` as a page or GitHub-only file.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Vector

Vector is a self-hosted issue tracker on TanStack Start and Hono with D1 and
private R2 files. Read [CONTRACT.md](CONTRACT.md), [implementation claims](docs/CLAIMS.md)
and [verification](docs/VERIFICATION.md) for the affected flow.

- Setup takes `FIRST_OWNER_EMAIL`, `FIRST_OWNER_NAME`, `WORKSPACE_NAME`,
  `WORKSPACE_TIMEZONE`, `DEFAULT_TEAM_NAME` and `DEFAULT_TEAM_PREFIX`.
  In the private answers file, `company.name` and `company.timeZone` prefill
  workspace fields. Only the approved support email or website goes on the
  public lobby. `company.offers` seeds staff projects and `company.about`
  supplies their private context. Omitted offers start with Delivery planning.
- Preserve the stable workspace, team and issue identities and the last Owner.
  Check current session, Origin where applicable, role and team visibility in
  each private handler. Keep credentials and private company input server-side.
- [Agent access](docs/agents.md) lists the declared tools and scopes. Keep
  `agent-surface.json` aligned with native authorization and run `rer verify`
  when the door changes. Stage source edits before `pnpm sources:lock` and
  run `pnpm sources:check` afterward.
- Keep D1/R2 backups with compatible source. Restore into empty resources,
  require fresh owner sign-in, re-enter excluded secrets and review held external
  effects before enabling them. See [archive custody](docs/ARCHIVES.md) and
  [owner-account deployment](DEPLOY.md).
- Keep Vector's fonts and public brand in `public/fonts/` and
  `src/core/app/site/brand/`. See [brand guidance](docs/BRAND.md).

Lander-Regenerate: node scripts/contract-docs.mjs write
