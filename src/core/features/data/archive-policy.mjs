// Member suspension metadata and lifecycle receipts are portable domain history; credentials remain excluded.
// Team hierarchy, inheritance choices and materialized workflow identities are portable domain state.
// Restore retains these values without reconciling statuses or granting parent membership.
// Automation configuration, monthly usage and once receipts are portable. Restored rules require an explicit fresh save; historical intents never replay.
// Slack mapped roots and source receipts are portable history; restored mappings and deliveries stay permanently held.
// Release note drafts, exact human revisions, source identities and accountable owners are portable domain history.
// Actor names and mail remain in native identity custody; notes retain opaque references.
// Human edits and issue-title text follow DATA-011's existing free-text boundary.
// Restore never generates notes, publishes releases or schedules delivery from that history.
// SLA targets, clock snapshots, terminal stops and occurrence receipts are portable domain state.
// Direct project edges and Inbox receipts are portable domain data. Restore
// retains them without deriving edges from issues or replaying lead notices.
// Document mentions, followers, Inbox history and consumed revision receipts are portable domain data.
// Restore retains history without scanning text, scheduling channels or replaying deliveries.
// Report schedules and safe receipts are portable; credentials, active claims
// and digest checkpoints remain installation state, so restore never replays exports.
// Issue templates are portable content; created issues survive template deletion.
// Custom field definitions and options are portable team configuration; issue values stay in issues.custom_fields_json.
// Document issue references retain live and removed backlinks as portable domain data.
// Webhook event selections and team filters are portable configuration. Restored
// event history remains held and destination secrets still require re-entry.
// Comment description anchors are portable domain data; deletion clears their retained quotes.
// Initiative channel bindings are portable domain configuration, like vector_channel_bindings.
// Initiative destination approvals and scoped binding custody are portable domain configuration; approvals name
// provider identities, never credentials, and a restored Discord copy still needs its webhook re-entered.
// Destination credentials remain excluded in vector_integration_secret_keys and require re-entry.
// OAuth registrations and member consent are installation credentials; restore requires fresh registration and consent.
// Documents, revisions, comments and issue specifications are portable domain data, retained with their parent identities.
// The verified Slack team ID is portable installation identity, never a credential; restored installations still require credential re-entry.
// Slack event receipts are portable identifier-only replay history; secrets and member links remain excluded.
// 0100 changes only the subscription capture trigger; inventory columns and portable event history stay unchanged.
// issue_reactions retains description/comment targets, emoji, actor and creation time as portable domain data.
// operators.role retains the Viewer grant; invitation grants remain excluded credentials.
// issue_deletions.team_id is retained receipt access state; older unscoped receipts remain Owner-only.
// teams.cycles_enabled is portable feature configuration; disabled teams retain cycle history and schedules.
// teams.is_private is portable domain access state, restored with its memberships.
// Domain identities and history stay portable; authentication is established at the destination.
// Triage rotations and consumed creation receipts are portable domain state.
// Scheduling never reconstructs notices from restored receipts.
export const portabilityPolicy = {
 product: 'just-every/vector-projects',
 excludeTables: ['rer_first_run', 'vector_company_setup', 'automation_rule_restore_holds', 'leadership_digest_restore_holds', 'issue_sla_restore_holds', 'vector_report_export_rows', 'agent_door_state', 'agent_door_agents', 'agent_door_audit', 'agent_door_calls', 'agent_door_approvals', 'agent_door_reviews', 'agent_door_events', 'agent_door_usage', 'agent_door_replay_aliases', 'agent_door_relay', 'agent_door_retired_refs', 'agent_door_installer_grants', 'oa_owner_mailboxes', 'oa_local_mail_authority', 'bs_settings', 'bs_overrides', 'bs_logo', 'bs_team', 'bs_audit', 'bs_assert', 'bs_retired', 'vector_oauth_apps', 'vector_oauth_codes', 'vector_oauth_grants', 'calendar_feed_tokens', 'subissue_progress_events', 'operator_sessions', 'magic_links', 'local_mail_outbox', 'access_rate_limits', 'notification_development_mail', 'vector_restore_status', 'vector_restore_operator_grants', 'vector_restore_mail_holds', 'notification_channel_restore_holds', 'integration_tokens', 'vector_integration_secret_keys', 'vector_webhook_restore_holds', 'vector_integration_authority_guard', 'vector_http_bootstrap', 'vector_http_restore', 'vector_slack_member_links', 'vector_slack_request_keys', 'vector_invitation_roles'],
 includeTables: ['oa_operators'],
 // Vector's restore commit holds staff until fresh destination approval.
 restoredStaffAdmission: /** @type {const} */ ('seed'),
 replaceableTables: ['search_index_state', 'issue_list_revision', 'subscription_clock'],
 derivedTables: ['search_issues', 'search_projects', 'search_views'],
 secretColumns: { leadership_digest_receipts: ['claim_token'], vector_report_exports: ['claim'], team_email_intake: ['event_verification_key'], notification_digest_batches: ['claim_token'], notification_deliveries: ['claim_token'], ik_jobs: ['lease_token'], integration_deliveries: ['claim'] },
 buckets: { FILES: {} },
 requiredConfiguration: ['FIRST_OWNER_EMAIL', 'SESSION_SECRET', 'APP_ORIGIN', 'MAIL_MODE', 'MAIL_FROM'],
};

// Older archives name the retired setup credential. Match that inventory only;
// keep the original manifest intact because both archive digests authenticate it.
export function archiveImportPolicy(manifest) {
 const names=manifest?.requiredConfiguration,current=portabilityPolicy.requiredConfiguration;
 if(Array.isArray(names)&&names.length===current.length+1&&names.includes('SETUP_TOKEN')&&
  JSON.stringify(names.filter(name=>name!=='SETUP_TOKEN'))===JSON.stringify(current)) {
  return {...portabilityPolicy,requiredConfiguration:[...names]};
 }
 return portabilityPolicy;
}
