import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { provePopulatedUpgrade } from './populated-upgrade'

it('[FIELD-001 DATA-005] legacy custom-field values and existing single-select definitions, options and values survive their populated upgrades and still export', async () => {
  await provePopulatedUpgrade('0127_custom_field_definitions.sql', {
    until: '0127_custom_field_definitions.sql', preserveAfter: '0141_business_retired.sql', removed: [],
    added: ['table custom_field_definitions', 'index custom_field_definitions_team_name', 'table custom_field_options', 'index custom_field_options_name', 'index custom_field_options_position'],
  }, ['issues'], async () => {
    await env.DB.prepare('UPDATE issues SET custom_fields_json=? WHERE id=(SELECT id FROM issues ORDER BY id LIMIT 1)')
      .bind(JSON.stringify({ severity: 'legacy free text', nested: [3, null, { preserve: true }], 'legacy-field': 'legacy-option' })).run()
  }, async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO custom_field_definitions(id,workspace_id,team_id,name,type,created_at,updated_at)
        SELECT 'legacy-field',t.workspace_id,t.id,'Severity','single_select',i.created_at,i.updated_at
        FROM issues i JOIN teams t ON t.id=i.team_id ORDER BY i.id LIMIT 1`),
      env.DB.prepare(`INSERT INTO custom_field_options(id,field_id,name,position,created_at,updated_at)
        SELECT 'legacy-option',id,'Major',0,created_at,updated_at FROM custom_field_definitions WHERE id='legacy-field'`),
    ])
  })
  expect(await env.DB.prepare("SELECT unit FROM custom_field_definitions WHERE id='legacy-field'").first()).toEqual({ unit: null })
}, 180_000)
