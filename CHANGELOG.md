# Changelog

## 0.5.5 — 2026-12-27

- Open a prerequisite from an issue in a saved view, and **Back to saved view** now returns you to the issue you started from. This also works after you follow several links. Before, the first link moved you to the general issue list.
- Filters you set for the moment stay in place while an issue is open, also when you use the browser's Back. Reloading the page brings back the saved settings, as before.
- The saved list refreshes after you change an issue you opened from it.
- On a phone, a saved board opens on a column with matching work until you choose a column yourself.
- Links outside a saved view work as before. No new migrations. The rer pin remains 0.2.245. Back up and keep your existing deployment state when updating.

To go back, serve v0.5.4 again on the same data and settings. Projects, issues, links and saved views stay. In v0.5.4 a linked prerequisite closes to the general issue list, so reopen the saved view yourself from **Saved views**. Reload tabs left open across either switch.

## 0.5.4 — 2026-12-27

- Relationships show which prerequisites are still open, with each linked issue's owner and status. Current names the unresolved dependency.
- My work explains when filters hide an assignment or a bookmarked issue has moved to another owner. Resetting a saved Created or Subscribed view keeps its personal scope.
- The [release handoff guide](docs/guide/work.md#hand-off-a-release-check) walks two teammates through assignment, resolution and reopening.
- No new migrations. The rer pin remains 0.2.245. Back up and keep your existing deployment state when updating.

To go back, serve v0.5.3 again on the same data and settings. Issues, links, assignments and saved views stay. The open blocker counts, linked owners and statuses, and the filter hints go away until you return to v0.5.4. Reload tabs left open across either switch.

## 0.5.3 — 2026-12-12

- Business can check the current installation owner after setup. Restores preserve token revocations and exclude installer grants and local mail proofs.
- Native Open signs the owner into preview and demo with rer 0.2.245. Local archive checks read the database and files without starting the restore coordinator.
- Refresh the shared Base agent door. The [agent guide](docs/agents.md) lists the scoped MCP tools for workspace access, search, issues, intake and retained title events.
- Set up a fresh workspace with its public support contact and private delivery projects from its offers. The signed-in wordmarks and title show the installed company name. Existing installations can deploy with their existing data and settings.
- Use the inherited [agent instructions](AGENTS.md) to set up, adapt, verify and take later releases into a company checkout.
- This release also includes reviewed Asana move-in and estimate scales per team. Back up before upgrading and apply migrations 0142–0149 in order. [Release metadata](RELEASE.json) lists each migration and its buyer steps.

## 0.5.2 — 2026-12-02

- **The company's name in the signed-in app.** The sidebar and narrow-bar wordmarks, every page's browser title, the Business link name and the sign-in page now read the name `rer setup` saves in `src/branding.json`, which sign-in already used. Before, `src/ext/config.ts` held its own `Vector`, so a company set up with its own name still saw Vector on every signed-in screen. A long name wraps in the sidebar and fits the narrow bar at 390 px; dev and demo keep their suffix. The sign-in page's credit still says Powered by Vector.
- **Agent connection before a company is linked.** A Business token is refused until a signed policy binds the Business, as rer 0.2.153 and later check (agent-door copy refreshed to Base 44603ff0).
- **A first deploy with no mail settings.** `rer deploy` with no mail provider, sender or key chosen no longer stops at `Missing MAIL_FROM`. From a computer connected to a Run Edit Run Business it asks the Business for its relay sender, and sign-in mail goes through the relay to the Business owner; from any other computer it deploys with mail off (`MAIL_PROVIDER=none`) and prints the `rer signin` command. A chosen provider, and the key a checkout already holds, are kept as before.
- No migrations; pinned rer moves from 0.2.134 to 0.2.160.

## 0.5.1 — 2026-11-30

- **Relay mail with no edit.** `rer deploy` with `mail.sender`'s `MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and `MAIL_API_KEY` deploys a Worker that sends sign-in, invitation and notification mail through Run Edit Run's relay. Before, the owner deploy wrote `MAIL_PROVIDER=sendgrid` and no relay URL, so the owner's sign-in answered 503. `MAIL_PROVIDER=resend` is passed through too.
- Each deploy writes the provider and relay URL as Worker vars, so a deploy with mail settings turns on mail after a mail-off install. Once the checkout holds a mail key, `.rer/deploy/mail-provider.json` records its provider: a deploy that leaves the provider out keeps it, and one naming another provider, `none` included, is refused before anything is written. DEPLOY.md gives the steps to change provider.
- No migrations; rer stays 0.2.134.

## 0.5.0 — 2026-11-27

**Back up first.** Locally: stop your development process by PID, `rer export --output exports/vector.rer`. Hosted: take a backup with the authenticated Base transfer client and validate recovery in isolated empty resources. Then pull v0.5.0, `pnpm install --frozen-lockfile`, and `rer setup` locally or `rer deploy` hosted with the existing environment and custody files; the 67 new migrations (0075_workspace_roles.sql through 0141_business_retired.sql) apply in filename order.

- **Mail off.** `MAIL_PROVIDER=none` needs no sender or key and sends nothing; the owner signs in with `rer signin` from the deployment checkout. An existing mail configuration is unchanged. Pinned rer moves from 0.2.77 to 0.2.134.
- **Roles and teams.** Owner, Admin, Member, Viewer and Guest roles, team membership and permissions, private teams, sub-teams, member suspension and reactivation, guest invitations, team join requests and a workspace audit.
- **Work.** Initiatives, documents with mentions and issue references, dashboards, project templates and dependencies, issue templates, reactions and start dates, custom fields, resolution SLAs, automation rules and release notes.
- **Integrations.** Notification channels with Slack threads and initiative bindings, email intake, GitHub automation, commits and deployments, webhook subscriptions, OAuth apps, error-tracker connections, calendar feeds, report export schedules, leadership digests and import aliases.
- **The agent door.** One MCP door with Business settings and people, agent activity, the authenticated handshake and early revocation refusal.
- Migrations: 0075_workspace_roles.sql, 0076_team_membership.sql, 0077_team_permissions.sql, 0078_project_slack_channels.sql, 0079_workspace_audit.sql, 0080_guest_invitations.sql, 0081_notification_channels.sql, 0082_email_intake.sql, 0083_issue_references.sql, 0084_label_creation_permission.sql, 0085_team_creation_permission.sql, 0086_team_join_requests.sql, 0087_github_automation.sql, 0088_github_commits.sql, 0089_github_deployments.sql, 0090_releases.sql, 0091_subject_subscriptions.sql, 0092_initiatives.sql, 0093_calendar_feeds.sql, 0094_dashboards.sql, 0095_project_templates.sql, 0096_private_teams.sql, 0097_viewer_roles.sql, 0098_issue_reactions.sql, 0099_email_provider_events.sql, 0100_subscription_category_transitions.sql, 0101_slack_event_receipts.sql, 0102_slack_installation_team.sql, 0103_documents.sql, 0104_initiative_channel_bindings.sql, 0105_initiative_destination_approvals.sql, 0106_oauth_apps.sql, 0107_issue_start_date.sql, 0108_error_connections.sql, 0109_import_aliases.sql, 0110_alias_prefix_owner_choice.sql, 0111_import_alias_source_ids.sql, 0112_document_issue_references.sql, 0113_description_thread_anchors.sql, 0114_agent_door.sql, 0115_business_settings.sql, 0116_business_people.sql, 0117_agent_activity.sql, 0118_dependency_key_sealing.sql, 0119_webhook_subscriptions.sql, 0120_comment_webhook_author_labels.sql, 0121_triage_responsibility.sql, 0122_document_mentions.sql, 0123_report_export_schedules.sql, 0124_team_cycles_enabled.sql, 0125_issue_templates.sql, 0126_project_dependencies.sql, 0127_custom_field_definitions.sql, 0128_resolution_slas.sql, 0129_sla_restore_holds.sql, 0130_sla_label_start.sql, 0131_sla_import_admission.sql, 0132_sla_team_archive.sql, 0133_release_notes.sql, 0134_slack_threads.sql, 0135_automation_rules.sql, 0136_leadership_digests.sql, 0137_leadership_restore_holds.sql, 0138_member_suspension.sql, 0139_sub_teams.sql, 0140_agent_door_relay_upgrade.sql, 0141_business_retired.sql.

## 0.4.1 — 2026-10-21

- Backups restore into an installation whose database Run Edit Run Platform migrated. Platform's runner records each migration in its own `rer_migrations` ledger, which Wrangler cannot read; `rer import` (and `rer export`) ran `wrangler d1 migrations apply` regardless, which re-applied every migration and stopped at "Preparing archive schema" with `table workspace_settings already exists`. A local transfer now reads the migration ledger first: on a Platform-migrated database it leaves migrations to Platform's runner, refuses with `migration_ledger:unapplied:<file>` (or `migration_ledger:multiple`) unless every migration file is already applied, and never runs Wrangler; other databases are prepared by Wrangler as before. The listed version's backups and this version's own restore with every archived row, cell and file intact into Platform-migrated and native installations. Uses rer 0.2.77; recorded Base copies are unchanged.
- Slack and Discord channel notifications (SLACK-003): teams, projects and saved views post new triage items, new issues and status changes to a bound Slack channel or Discord webhook through the native outbound ledger, with visible failures and no repeats; a team or project can create its own Slack channel. Messages carry identifier, title, readable actor and status change, never description or comment bodies.
- Personal Slack direct messages (SLACK-004): a member links the Slack account found for their own sign-in email, then turns on direct messages for assignments and mentions, with Assign to me, Change status and Open actions on signed requests. Unlinking, member removal or removing the Slack credential stops every message.
- TanStack Start is patched for GHSA-qx66-fv34-fjm8.
- Apply migrations **0073–0074** after unchanged 0001–0072. 0073 adds channel destinations and bindings and replaces the native webhook trigger with the same events for existing webhook destinations; 0074 adds member Slack links and request replay keys, which archives exclude. Preserve additive schema and delivery ledgers on compatible-source rollback. RELEASE.json lists each migration's steps.
- Upgrade locally: stop your development process by PID, `rer export --output exports/vector.rer`, pull the release, `rer install`, `rer dev`. Hosted: take a backup with the authenticated Base transfer client below, pull, and `rer deploy` with the existing environment and custody files. Validate backup recovery in isolated empty resources before changing traffic.

Known issues and limits:

- Roles, private teams, guests and most external provider integrations remain incomplete; CONTRACT.md is the full target and records each clause's current status. Every admitted operator currently has owner authority. Slack app installation through its manifest, Events API, @Vector issue creation, Admin mapping of members and Microsoft Teams are not available; Slack and Discord credentials never travel in backups and need re-entry, and Slack members re-link, after a restore. Posted Slack or Discord messages cannot be recalled by local erasure.
- Local `rer setup` and `rer dev` still migrate with Wrangler. A local database carrying Platform's migration ledger is supported for backup and restore only, not for local development.
- Linear and Jira imports remain documented-format, synthetic-only; no actual owner export is claimed, and there is no Asana importer. Managed relay delivery and broad capacity are not proven here.
- Milestone grouping, calendar feeds, complete public milestone API operations and Jira/Linear milestone mapping remain future work.
- The deferral input uses the browser's time zone. Daily reporting preserves only observed aggregate history; days before measurement remain unknown.
- `rer export` refuses a hosted origin, and `wrangler d1 export` cannot read Vector's FTS5 tables. Use the authenticated Base transfer client shown in the 0.3.0 backup instructions, retaining the owner's cookie privately.

Product screenshot: `docs/retained-verification/ui/1440-app.png`.

## 0.4.0 — 2026-10-20

- The current intake assessment, Created/Subscribed/Activity work tabs and credential custody are recorded complete. Future agent-triage, private-team, mobile-app and provider obligations remain under their owning clauses.
- Backups from the previously listed Vector version restore through `rer import` with every archived cell and attachment byte retained, including destinations carrying Platform's migration ledger. Uses rer 0.2.74 and refreshed, recorded Base source.
- Hosted deploy can retire its unused bootstrap session: `POST /auth/signout` now returns the native Base **204** with an empty body. Session revocation and the browser sign-out action are unchanged; HTTP clients should accept success without requiring the former JSON wrapper.
- Personal time zones and working hours; light, dark and system appearance; automatic issue closing and archiving; project colors and emoji; daily aggregate cycle/project reports and final project snapshots.
- Reopened discussion threads notify participants who still follow the issue, with a dedicated preference.
- Project milestones: create, edit, reorder, complete and reopen dated milestones; assign issues and track progress. Project moves clear incompatible assignments, and milestone deletion preserves issues. Copy, Undo, bulk changes and native archives preserve milestone membership.
- Apply migrations **0065–0072** after unchanged 0001–0064. These add preferences, housekeeping and report history; 0068 copies every notification mute/candidate while widening its event types, 0069 lets a refused HTTP restore settle safely, and 0071 widens notification event kinds while copying all mute and pending-candidate rows. Migration 0072 adds milestones and nullable issue assignments; existing issues start without a milestone. Keep milestone data on compatible-source rollback. No historical daily facts are invented. Preserve additive schema, permanent history and terminal effect ledgers on compatible-source rollback. RELEASE.json lists each migration's steps.
- Upgrade locally: stop your development process by PID, `rer export --output exports/vector.rer`, pull the release, `rer install`, `rer dev`. Hosted: take a backup with the authenticated Base transfer client below, pull, and `rer deploy` with the existing environment and custody files. Validate backup recovery in isolated empty resources before changing traffic.

Known issues and limits:

- Roles, private teams, guests and external provider integrations remain incomplete; CONTRACT.md is the full target and records each clause's current status. Every admitted operator currently has owner authority.
- Linear and Jira imports remain documented-format, synthetic-only; no actual owner export is claimed, and there is no Asana importer. Managed relay delivery and broad capacity are not proven here.
- Milestone grouping, calendar feeds, complete public milestone API operations and Jira/Linear milestone mapping remain future work.
- The deferral input uses the browser's time zone. Daily reporting preserves only observed aggregate history; days before measurement remain unknown.
- `rer export` refuses a hosted origin, and `wrangler d1 export` cannot read Vector's FTS5 tables. Use the authenticated Base transfer client shown in the 0.3.0 backup instructions, retaining the owner's cookie privately.

Product screenshot: `docs/retained-verification/ui/1440-app.png`.

## 0.3.0 — 2026-10-19

What an owner gets:

- Writing and follow-up: structured issue descriptions with checklists and a description history you can compare and restore; comment threads with replies, resolve and reopen, and author-only editing; notifications for followers and deferrers; snoozes and personal reminders (Remind me); ten-second Undo of issue changes.
- Planning: ordered sub-issues with automatic parent progress; related issues, kept apart from blocking dependencies; copy an issue from the issue menu, the command palette or the API, optionally with its sub-issues and links; a shared manual order on lists and boards; per-person workload for a cycle or due-date window; project start date, priority, labels and health with its reason ("Urgent work is unassigned: VEC-3"); opt-in automatic cycle membership; automatic team cycle schedules that keep the next cycles ready.
- Current and My work: every Current filter and attention reason, with expired deferrals back in Needs decision; My work Created, Subscribed and Activity tabs; keyboard selection, property editing and palette commands.
- Intake: register a signal source and paste its secret webhook URL into a tool's POST action (Zapier, Make and UptimeRobot steps on the page), or use a signed sender; editable intake defaults for source reports.
- Move in: Plane CSV, Shortcut CSV and Huly JSON files through the same reviewed, staged import as Linear and Jira; Linear and Jira imports carry related issues.
- Mail: Managed hosting sends sign-in, invitation, assignment and mention mail through the Run Edit Run relay with no mail key; own-account hosting uses SendGrid. Sign-in prefills a valid `login_hint`.
- Start and docs: the one-line start `npx -y @runeditrun/rer dev just-every/run-vector`; the contract at `/contract` on the run site; rer 0.2.62.
- One plain catalogue sentence: "Track issues, plan projects, and keep software delivery moving."
- Checked before release (independent gate on `3208cd6`): the whole loop locally at 1440 and 390 and on own-account hosting with real email. A source report landed in Needs decision, was deferred and returned on time (and sooner when new evidence arrived), was declined or accepted with a reason and routed into Now; Current, My work, Board, saved views, Inbox, project health, cycle rollover, Command-K search, related issues, issue copies, cycle schedules and a Plane import all worked. On hosting, an invited teammate signed in from the emailed link (390), received the assignment email, and the owner received the mention email (DMARC pass, no comment text in the mail). A populated v0.2.0 install upgraded with its data. A hosted backup held hosted-only issues, comments and file bytes, and after removal and a fresh deploy it restored with everything intact (locally; see Known issues).

Not in this release:

- CONTRACT.md is the full Linear/Jira-class target; its Status table reads 93 done, 66 partial and 95 missing of 254 clauses (published: 81 done, 23 partial). Roles, private teams and guests, single sign-on, the audit view, GitHub/GitLab/Slack/Teams integrations, initiatives and roadmaps, reporting, mobile apps, real-time collaboration and coding agents are partial or missing.
- Homepage claims still ahead of the code: "alternative to Linear, Jira and Asana" is positioning only. There is no Asana importer, and the Linear and Jira importers are documented-format, synthetic-only (no real export has been supplied). Local invitations send no email; invite by email on a hosted installation.
- Not exercised by this release's gate: Managed relay delivery, a hosted upgrade from v0.2.0 (the upgrade was proven locally), hosted Cron timing beyond the minute schedule, and capacity.

Known issues:

- Restoring a backup into a hosted installation created with `rer deploy` is refused with `restore_bootstrap_not_pristine`: rer's owner claim leaves a second session, and Vector's restore admission requires exactly one. Restore a hosted archive locally with `rer import --input FILE --yes`.
- `rer export` refuses a hosted origin and `wrangler d1 export` refuses Vector's database (FTS5 search tables). Back up a hosted installation with Base's transfer client (below).
- The deferral return time is entered in your browser's time zone, while cycle times use the workspace time zone.
- v0.2.0's pinned rer 0.2.22 can stop `rer dev` with "Could not check local process ownership in time" on a busy computer; run it again.
- Automatic cycles are named by start date plus a short code, for example "Cycle 2026-11-02 · D68MS7".

Back up first: locally, stop dev and run `rer export --output exports/vector.jsonl`. For a hosted installation, put the owner's one `__Host-operator_session=VALUE` cookie in a mode-600 file and run `node node_modules/@runeditrun/rer/modules/portability/cli.mjs export --origin https://YOUR-ORIGIN --session-file /ABSOLUTE/PRIVATE/FILE --out /ABSOLUTE/exports/vector-hosted.jsonl` from the deploying checkout.

Migrations `0050` to `0064` apply in order after unchanged `0001`–`0049`: import steps, notification reason trigger, description history, follower events (0053 rebuilds two notification tables by copy, keeping every row), follow-ups and their indexes, comment threads, activity index, automatic cycle membership, sub-issue progress, workload, manual order, project fields, related issues and cycle schedules. RELEASE.json lists each one's upgrade step.

Upgrading: locally, stop dev, back up, pull, then run `rer install` and `rer dev`. Hosted installations made with `rer deploy`: back up, then `git pull --ff-only` and `rer deploy`.

Screenshot: `docs/retained-verification/ui/1440-app.png` (an issue in the app at 1440 px).

## 0.2.0 — 2026-10-16

### Upgrading from 0.1.0

- This is a breaking upgrade: the canonical local state path, toolchain requirements and meaning of the deployment command changed. Back up matching source, D1 records and R2 files; retain applied SQL, owner customizations and permanent ledgers. Apply migrations **0012–0049** in order after unchanged 0001–0011. Every migration and its buyer steps are listed in RELEASE.json.
- **Local data:** the legacy-state guard refuses `.wrangler/vector-dev`. Stop the runtime and follow [Local recovery](docs/LOCAL-RECOVERY.md) before setup: preserve a complete backup, then move `.wrangler/vector-dev` to `.wrangler/state` without overwriting an existing destination. v0.1.0 local checkouts contain sample data owned by `sarah@vector.test`; preserve that owner in `FIRST_OWNER_EMAIL`. If a failed first start wrote a guessed owner into `.dev.vars`, correct that setting using the recovery guide while retaining the other private values. v0.1.0's local `/signin` could fail to load a dynamically imported module; that historical failure is no reason to reset retained records or files.
- **Hosted controller installations:** follow [Hosted upgrade](docs/HOSTED-UPGRADE.md) and run `pnpm artifact:deploy` with the reviewed plan and existing resource identities. `pnpm run deploy` now invokes `rer deploy`, whose owner-account path targets `vector-projects-<environment>` resources. Using it does not update an old controller deployment. Validate backups and the existing installation's upgrade before changing traffic.
- **Destructive migration 0046:** every pending identity-dependency approval is deleted because it lacks attempt fencing. Owners must renew those approvals after upgrading. Established links remain. Migration 0045 adds identity-dependency ledgers; 0047 adds durable import-number reservations and never rewinds the prefix high-water mark; 0048 adds owner sign-in grant storage; 0049 repairs local step-up mail capture without adding a captured-mail UI or proving hosted delivery.
- Roll back only to source compatible with the retained schema and custody/erasure guards. Preserve terminal mail/webhook outcomes, imported originals and retirement journals, cycle snapshots, reminder receipts, identifier reservations and unresolved file custody. Validate any matching-source backup recovery in isolated resources first.

### Work, browsing and decisions

- Add Settings administration for teams, workflows, labels, projects and manual cycles, plus issue label and cycle commitment editing. Durable prefix reservations and team issue history keep consumed identifiers unavailable after failed writes or a released prefix (0013). Issue details also edit estimate, due date, expected outcome and customer impact through version-checked field updates; the due-date editor retains its draft after the operator's own update.
- Add daily issue lists with filtering, derived sorting, grouping, paging and parent filters; atomic bulk edits; parent authoring; saved list/board layouts; and separate per-operator controls for Issues, Board, Current, My work and Projects (0015–0017). The workflow board selects the sole team automatically, requires a choice when several teams exist, and supports keyboard status changes and a labelled phone column selector. Board requests use bounded status-grouped pages with complete SQL status totals; grouped paging orders the group key before sort and stable identity.
- Index issue identifiers and searchable text, comments, evidence, projects, labels and accessible saved views in the source transaction. Exact primary identifiers remain available during an index failure; other search failures remain visibly unavailable. Migration 0018 replaces derived rowid mappings with stable source IDs; pre-0018 readers are incompatible. Palette entries open accessible saved views directly.
- Retain the newest successful writing-editor and saved-view receipts across immediate reopening and older background responses; genuine stale conflicts preserve drafts. Mutation receipts update headings and import progress immediately. Document navigation closes outgoing private reads, and sign-out drains coordinated reads before revocation with visible retry on failure. Private attachment downloads keep live updates running.
- Improve keyboard focus and scrolling for boards and parent editing, long saved-view headings, triage selects and decision sheets, mention names and chips, relative times and narrow Inbox identifiers. History names changed fields with old and new values. Projects opens on the portfolio, project administration lives on each detail page, and Settings links directly to its sections.
- Add automatic scheduled cycle closure, default rollover, durable missing-next failures and immutable snapshots (0031). Cycle details show frozen scope; project history retains project-at-close facts. Identifier-only membership history and guards survive later edits and compatible-source rollback. Local proof does not establish hosted Cron timing.
- Add confirmed, version-checked native issue deletion and duplicate decisions with canonical repointing and undo (0033). Erase dependent content and import custody atomically while retaining anonymous replay identities, identifier-only history and durable pending file keys. Expanded live/erased source keys preserve independent custody; concurrent dependent mutations refuse with 409. Attachment cleanup checks settled writers and actual storage absence, with visible pending/failed receipts and scheduled recovery. Historical receiver envelopes and operator-entered reconciliation codes are erased while terminal protocol outcomes and attempt history remain.

### Collaboration and reminders

- Add private Inbox follows, stable-ID mention autocomplete, issue/event mutes, read/mark-all and a live unread count (0014). Assignments, direct mentions, followed comments, exact deferral returns and last-blocker changes deduplicate by recipient and event while respecting each cause's mute.
- Add optional assignment/direct-mention email through Base transactional mail with recipient preferences, minimal issue metadata, immediate submission and at most three attempts within 24 hours for definite rejection or rate limit. Accepted, development and uncertain outcomes never automatically replay; erasure and authority checks apply before submission.
- Add a persisted daily reminder clock in workspace time, defaulting to 09:00 (0032). Minute Cron creates Inbox-only due-today and first-overdue reminders with atomic deduplication, late/DST catchup and mutes. Preserve global delivered receipts, per-operator suppression history and identifier-only feature/time audits through deletion, rollback and archive restore. Hosted Cron delivery remains unproven.

### Imports, archives and erasure

- Add reviewed mapped CSV/JSON and Linear workspace CSV imports through native Base import-kit in Settings and the terminal. Runs preview once and publish up to 4,000 source rows in staged atomic batches, with exact progress, restart/resume, durable source identity, reconciliation reports/CSV and guarded whole-run rollback (0025–0026, 0035–0037). Later native work refuses rollback without writes; detached issues from personal-data erasure are explained and reported. Optional owner-produced Linear API-file enrichment adds original-author/time comments, safe HTTPS links and in-run blocks/duplicate relations.
- Add Jira Cloud All Fields CSV preflight, explicit mappings, complete omission review, in-run parents/Blocks/Duplicate relations, imported comments and searchable old keys. Optional named HTTPS attachment links are off by default and never fetched. Jira reuses staged-import storage without another migration. Linear and Jira remain documented-format, synthetic-only profiles: generator evidence covers 2,000 Linear issues and 300 Jira issues; no actual owner export has been supplied. There is no Asana importer or Jira service integration.
- Fix hosted Unicode import failures caused by D1's two-byte batch request encoding: SQL wire strings use lossless ASCII escapes and retained plans load in pages. A durable run's receipt and progress row publish together. Migration 0047 reserves complete reviewed issue-number ranges; older conflicting runs require reviewed rollback and a new preview, while existing issues and consumed numbers remain.
- Add local portable archives, original-file round trips, destination access/effect review, FTS rebuild and historical-delivery quarantine (0022–0023). Authenticated HTTP restore admits only a proven pristine bootstrap, atomically retires its exact native session/link, serializes storage settlement through the declared coordinator and requires fresh historical-owner sign-in after commit (0034). Repeating a committed create after a lost reply returns the same session's staging job. Stop local runtime before archive operations; local Worker HTTP proof does not establish hosted HTTPS acceptance.
- Add counts-only preview and confirmed imported-person erasure (DATA-011). One D1 batch retires identifying imported records, originals, report cells, comments and development mail across applied or pending runs; already-published issues remain and a pending run can finish without erased entries. Current members require operator removal first. Base retirement journals and reversal fences (0043–0044) survive rollback and archives; a supplied later erasure journal refuses a pre-erasure restore.
- Remove the unsupported `import.completed.v1` extension declaration; it had no shipped emitter. Preserve existing source/replay and deletion identities, and never replay historical notification or integration effects after import, erasure or restore.

### Runtime, access and deployment

- Adopt the public rer lifecycle, exact recorded Base selections and root setup manifest; retire replaced lifecycle wrappers and copied Base tests. Share private settings across browser setup, terminal setup and Vite, use canonical local state, and retain explicit legacy recovery. Source packing, trigger-aware SQL safety, bounded private-file operations, safe artifact custody and offline operations checks remain explicit.
- Development enters as the configured owner through private `RER_OPEN`, including legacy `--login`; there is no dev badge, toolbar, captured-mail inbox/outbox page or printed sign-in link. Open the owner entry before selecting a teammate in the same browser; signed-out entry is available. Preview serves production output with its ready address. Production build refuses development markers and embedded installation archives; the private dev key, settings, archives and runtime state stay off the public port.
- Fresh configured owners review `/setup` before the app; existing configured installations retain completion (0029–0030). The installed Lobby recognizes the persisted owner claim. Local invitations state that no email was sent and explain teammate entry; hosted invitations request step-up in place. The invitation-cancellation ledger is retained (0012); cancellation routes are not enabled.
- Add native signed owner claim and optional owner editor with permanent claim admission (0024). Adopt Base identity-provider, domain/step-up, provider-control and dependency-setup ledgers (0038–0042), then identity-dependency attempt fencing (0045–0046). `rer signin` provides hosted owner recovery using the deploying checkout's Cloudflare credentials (0048). Production requires configured email or an approved Auth SSO dependency; owner-account deployment has no setup-token claim. Remove remote installation from the browser installer and normalize display-name senders to their mailbox for sign-in preflight. Deployment removal empties owned attachments and removes resources in one confirmed operation.
- Keep owner-account `rer deploy` separate from the reviewed artifact controller. Add installer, README and slow-start journeys, shard push verification and retain the slow journeys on release tags and nightly. Remove redundant foundation/removal harnesses; the admin journey verifies persisted workspace time. CLAUDE.md delegates to AGENTS.md.
- Refuse legacy local state with a visible recovery guide before preparing private settings. A configured hosted owner without a setup token sees Sign in on the first landing request, before any health probe or bootstrap request.

### Integrations, brand and acceptance limits

- Add scoped native Base API tokens with transactional authority and safe usage/revocation, signed source ingestion with atomic issue/evidence/replay publication, and signed GitHub PR links without provider tokens or API enrichment (0027–0028). No bearer admission to documents, private files, deletion or administration is added. Restore excludes credentials and quarantines historical effects.
- Add durable outbound webhook histories with accepted/rejected/uncertain states and finite retries. Dispatch requires an enforcing deployment-owned `INTEGRATION_EGRESS` service binding. Test-double loopback transport proof rejects private-address and redirecting destinations; source adoption does not provision hosted egress and no live delivery is claimed.
- Adopt Base's native RER mail adapter for Managed sign-in, invitations and notifications. Managed Configure supplies its relay settings and private credential without a customer provider account; Free/Assisted choices and owner-account SendGrid deployment remain. Local setup requires no provider credential and hosted Configure refuses local-only mail. Retries respect `Retry-After`; failed authentication delivery revokes the issued link. **Managed-relay-shaped hosted acceptance is BLOCKED by Base patch `gr-base-162` and is not proven.** Provider-mail and source proofs establish no hosted relay sign-in, invitation delivery or DMARC claim.
- Carry the approved brand through the public homepage, repository-backed `/docs`, authentication/setup/error documents and app styling, with shared drawings and self-hosted brand fonts. Preserve approved homepage and Run page copy/assets. The 12 October owner decision lists Linear, Jira and Asana in `seed.json` and the approved positioning line; it does not promise feature parity or broaden importer evidence. This supersedes the earlier 8 October empty-replacements position for the listing only.
- Final toolchain pins: **rer 0.2.22, Node 22.20.0, pnpm 10.12.4**.

## 0.1.0 — 2026-10-07

Initial public source for Vector, a deployable, self-hosted issue tracker. Includes email authentication, first-owner workspace setup, operator invitations/removal, Current and My work, issue intake and triage, projects, dependencies, comments, private files, activity history and timezone settings.

Ships Cloudflare artifact preparation, setup/deploy/health commands, source integrity locks and local verification. Existing immutable migrations and behavioral assertions are preserved. Diagnostic reports are generated into ignored output directories.

Portable application export/restore and wider product, capacity and provider-delivery acceptance remain incomplete; see the [contract status](CONTRACT.md). This release requires explicit owner, mail and session configuration for production authentication; retain D1/R2 backups and applied migration history when updating.
