import { env } from 'cloudflare:workers';
import { reset } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { request } from './base-auth-fixture';
import { provePopulatedUpgrade } from './populated-upgrade';
import { sampleBindings } from './sample-auth-fixture';
import { proveViewerRoleUpgrade } from './viewer-role-upgrade';

async function checkAuthAndImportUpgrade() {await provePopulatedUpgrade('0038_identity_providers.sql',{
 added:[
  'table oa_auth_audit','table oa_auth_settings','table oa_credentials','table oa_domain_rules','table oa_identity_provider_health','table oa_identity_providers',
  'table oa_logout_events','table oa_oidc_limits','table oa_oidc_transactions','table oa_provider_session_pins','table oa_provider_sessions','table oa_setup_links','table oa_step_up_challenges',
  'index oa_oidc_transactions_expiry','index oa_provider_session_identity','index oa_step_up_session',
  'trigger oa_first_setup_provider_setting','trigger oa_native_claim_closes_provider_setup',
  'table ik_d1_erasure_journal','table ik_d1_erasure_tally','table ik_d1_retirements','index ik_d1_erasure_journal_time',
  'trigger ik_d1_erasure_journal_delete','trigger ik_d1_erasure_journal_insert','trigger ik_d1_erasure_journal_update','trigger ik_d1_retirement_delete','trigger ik_d1_retirement_insert','trigger ik_d1_retirement_update',
  'table ik_d1_reversal_fences','index ik_d1_history_source','index ik_provenance_job','index ik_provenance_source','index ik_sources_job',
 ],until:'0044_import_reversal_fence.sql',removed:[],changed:['trigger ik_d1_stream_revision_update'],signIn:'after',
},['cycles','issues','issue_comments','issue_files','evidence_revisions','operators','oa_sessions','oa_tokens','integration_tokens']);
 expect(await env.DB.prepare("SELECT count(*) n FROM teams WHERE parent_team_id IS NOT NULL OR workflow_inherited<>0 OR permissions_inherited<>0 OR hierarchy_version<>1").first<number>("n")).toBe(0);
 expect(await env.DB.prepare("SELECT count(*) n FROM workflow_statuses WHERE inherited_from IS NOT NULL").first<number>("n")).toBe(0);
}

async function checkProjectFieldsUpgrade() {
  await proveViewerRoleUpgrade();
  await provePopulatedUpgrade('0062_project_fields.sql',{
    until:'0062_project_fields.sql',preserveAfter:'0134_slack_threads.sql',
    added:['table project_labels','index project_labels_label_idx','trigger project_dates_insert','trigger project_dates_update','trigger project_label_admission','trigger project_label_update_admission','trigger project_label_usage'],
    changed:['table projects','table labels'],removed:[],
  },['projects','labels'],undefined,async()=>{
    // Native release data written at the real previous schema has no owner
    // field. The forward migration must preserve that uncertainty and scope.
    await env.DB.prepare(`INSERT INTO releases(id,workspace_id,team_id,name,target_date,status,description,version,created_at,updated_at)
      SELECT '01K00000000000000000000926',t.workspace_id,i.team_id,'synthetic-vector-9226','2027-01-01','planned','synthetic-vector-9227',3,'2026-10-01','2026-10-01' FROM issues i JOIN teams t ON t.id=i.team_id LIMIT 1`).run();
    await env.DB.prepare(`INSERT INTO release_issues(release_id,issue_id) SELECT '01K00000000000000000000926',id FROM issues LIMIT 1`).run();
  });
  expect(await env.DB.prepare("SELECT owner_operator_id FROM releases WHERE id='01K00000000000000000000926'").first('owner_operator_id')).toBeNull();
}

async function checkProjectDependenciesUpgrade() {
  await provePopulatedUpgrade('0126_project_dependencies.sql',{
    until:'0126_project_dependencies.sql',
    added:['table project_dependencies','index project_dependencies_blocking_idx','trigger project_dependency_insert','trigger project_dependency_immutable','table project_notifications','index project_notifications_recipient_order'],
    changed:[],removed:[],
  },['projects','issues']);
  for(const table of ['project_dependencies','project_notifications'])
    expect(await env.DB.prepare('SELECT count(*) n FROM '+table).first<number>('n')).toBe(0);
}

async function checkCustomFieldUpgrade() {
  await provePopulatedUpgrade('0127_custom_field_definitions.sql', {
    until: '0127_custom_field_definitions.sql', removed: [],
    added: ['table custom_field_definitions', 'index custom_field_definitions_team_name', 'table custom_field_options', 'index custom_field_options_name', 'index custom_field_options_position'],
  }, ['issues'], async () => {
    await env.DB.prepare('UPDATE issues SET custom_fields_json=? WHERE id=(SELECT id FROM issues ORDER BY id LIMIT 1)')
      .bind(JSON.stringify({ severity: 'legacy free text', nested: [3, null, { preserve: true }] })).run()
  })
}

async function checkLeadershipDigestUpgrade() {
  await provePopulatedUpgrade('0136_leadership_digests.sql',{
    until:'0137_leadership_restore_holds.sql',
    added:['table leadership_digest_preferences','table leadership_digest_receipts','index leadership_digest_due','table leadership_digest_restore_holds','trigger leadership_digest_restore_hold','trigger leadership_digest_recipient_erased','trigger leadership_digest_restore_complete','trigger leadership_digest_restore_updated'],
    changed:[],removed:[],
  },['projects','issues','initiatives','subject_subscriptions'],async cookie=>{
    const session=await request('/api/session','GET',undefined,cookie,sampleBindings);
    const {operatorId}=await session.json() as {operatorId:string};
    const response=await request('/api/initiatives','POST',{name:'synthetic-vector-4040',ownerOperatorId:operatorId},cookie,sampleBindings);
    expect(response.status).toBe(201);const root=await response.json() as {id:string};
    expect((await request('/api/subscriptions','POST',{subjectType:'initiative',subjectId:root.id},cookie,sampleBindings)).status).toBe(201);
  });
  for(const table of ['leadership_digest_preferences','leadership_digest_receipts','leadership_digest_restore_holds'])
    expect(await env.DB.prepare('SELECT count(*) n FROM '+table).first<number>('n')).toBe(0);
}

async function checkMemberSuspensionUpgrade() {
  await provePopulatedUpgrade('0138_member_suspension.sql',{
    added:['table member_lifecycle_events','index member_lifecycle_member'],removed:[],until:'0138_member_suspension.sql',
    changed:['table operators','trigger vector_operator_auth_remove','trigger notification_channel_member_erasure','trigger subscription_operator_removed','trigger subscription_operator_suspended'],
  },['issues','issue_comments','issue_files','operators','oa_sessions'], async () => {
    await env.DB.prepare(`INSERT INTO operators(id,workspace_id,name,email,removed_at,created_at,updated_at)
      SELECT '01K00000000000000000009344',id,'Removed operator','01K00000000000000000009344'||char(64)||'removed.invalid','2026-10-01','2026-10-01','2026-10-01' FROM workspace_settings`).run();
  }, async () => {
    const legacy = await env.DB.prepare("SELECT name,removed_at,suspended_at FROM operators WHERE id='01K00000000000000000009344'").first();
    expect(legacy).toEqual({name:'Removed operator',removed_at:'2026-10-01',suspended_at:null});
  });
}

it("[BASE-OPS-002 BASE-ACCESS-002 DATA-005 DATA-011 FIELD-001 PROJ-001] populated installs keep data, access and exports across migration boundaries", { timeout: 900_000 }, async () => {
  for (const scenario of [
    checkAuthAndImportUpgrade,
    checkProjectFieldsUpgrade,
    checkProjectDependenciesUpgrade,
    checkCustomFieldUpgrade,
    checkLeadershipDigestUpgrade,
    checkMemberSuspensionUpgrade,
  ]) {
    await reset();
    await scenario();
  }
});
