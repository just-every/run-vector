import { env } from 'cloudflare:workers'
import { applyD1Migrations } from 'cloudflare:test'
import { expect, inject, it } from 'vitest'
import { openIssueSync, signalIssueSync } from '../../src/core/app/issue-sync.server'
import { bindings, origin, request, signIn } from './base-auth-fixture'

it('[SYNC-001 BASE-ACCESS-002] an open socket scopes issue revisions and honors a replaced identity provider pin', async () => {
  await applyD1Migrations(env.DB, inject('migrations'))
  expect((await request('/health')).status).toBe(200)
  const cookie = await signIn()
  const team = (await env.DB.prepare('SELECT id FROM teams').first<{ id: string }>())!
  const issue = await request('/api/intake', 'POST', { teamId: team.id, title: 'Visible issue' }, cookie)
  expect(issue.status).toBe(201)
  const { id } = await issue.json() as { id: string }
  const foreignWorkspace = '01K00000000000000000000110'
  const foreignTeam = '01K00000000000000000000111'
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at)
      SELECT ?,'Other workspace',timezone,created_at,updated_at FROM workspace_settings LIMIT 1`).bind(foreignWorkspace),
    env.DB.prepare(`INSERT INTO teams(id,workspace_id,name,identifier_prefix,created_at,updated_at)
      SELECT ?,?,'Other team','OTH',created_at,updated_at FROM teams LIMIT 1`).bind(foreignTeam, foreignWorkspace),
    env.DB.prepare(`UPDATE oa_sessions SET kind='oidc'`),
    env.DB.prepare(`UPDATE oa_auth_settings SET idp_sign_in=1,generation=1 WHERE singleton=1`),
    env.DB.prepare(`INSERT INTO oa_provider_sessions(session_id,issuer,subject,generation)
      SELECT id,'https://identity.example.test','operator',1 FROM oa_sessions`),
    env.DB.prepare(`INSERT INTO oa_provider_session_pins(session_id,provider_id,issuer,client_id,linked_at)
      SELECT id,'fixture','https://identity.example.test','vector',1 FROM oa_sessions`),
    env.DB.prepare(`INSERT INTO oa_identity_providers(provider_id,preset,status,issuer,client_id,jwks_uri,
      authorization_endpoint,token_endpoint,algorithms,token_auth_method,response_iss,linked_at)
      VALUES ('fixture','custom','linked','https://identity.example.test','vector','https://identity.example.test/jwks',
      'https://identity.example.test/authorize','https://identity.example.test/token','["RS256"]','none',0,1)`),
  ])
  const upgrade = () => openIssueSync(new Request(origin + '/api/issue-sync', {
    headers: { Host: new URL(origin).host, Origin: origin, Upgrade: 'websocket', Cookie: cookie },
  }), bindings)
  const response = await upgrade()
  expect(response.status).toBe(101)
  const socket = response.webSocket!
  try {
    const messages: unknown[] = []
    socket.addEventListener('message', event => { messages.push(event.data) })
    const closed = new Promise<number>(resolve => socket.addEventListener('close', event => resolve(event.code), { once: true }))
    socket.accept()
    await expect.poll(() => messages.length).toBe(1)

    await env.DB.prepare('INSERT INTO issue_sync_revisions VALUES (?,1)').bind(foreignTeam).run()
    await signalIssueSync(bindings)
    await env.DB.prepare('UPDATE issues SET title=? WHERE id=?').bind('Visible update', id).run()
    await signalIssueSync(bindings)
    await expect.poll(() => messages).toEqual(['refresh', 'refresh'])

    await env.DB.prepare('UPDATE oa_identity_providers SET linked_at=2 WHERE provider_id=?').bind('fixture').run()
    await env.DB.prepare('UPDATE issues SET title=? WHERE id=?').bind('Update after provider change', id).run()
    expect((await upgrade()).status).toBe(401)
    await signalIssueSync(bindings)
    expect(await closed).toBe(1008)
    expect(messages).toEqual(['refresh', 'refresh'])
  } finally {
    socket.close()
  }
})
