import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from '@playwright/test';
import { localCliProof } from '@runeditrun/rer/adapter-auth';
import { signInAs, readDevKey } from '../../vendor/base/operator-auth/dev/sign-in-as.mjs';
import { harborlight as source } from '../fixtures/import/linear/harborlight.mjs';

// Run against a fresh Harborlight setup on the loopback port used for the rehearsal.
const origin = 'http://127.0.0.1:18447';
const teamPrefixes = Object.fromEntries(source.teams.map(team => [team.key, 'V' + team.key]));
const folder = resolve('.rer/local/harborlight-rehearsal-' + Date.now());
await mkdir(folder, { recursive: true, mode: 0o700 });
const paths = name => join(folder, name);
const save = (name, value) => writeFile(paths(name), value, { mode: 0o600, flag: 'wx' });
const vars = await readFile('.dev.vars', 'utf8');
const secret = /^SESSION_SECRET=["']?([^"'\r\n]+)["']?$/m.exec(vars)?.[1];
assert.ok(secret);
const session = await fetch(origin + '/auth/local/cli-session', {
  method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/json', 'x-rer-local-cli': localCliProof(secret) },
  body: JSON.stringify({ returnTo: '/app' }),
});
assert.equal(session.status, 303);
const cookie = session.headers.getSetCookie()[0].split(';')[0];
await save('session', cookie);
async function call(path, method = 'GET', payload, auth = cookie, status = 200) {
  const response = await fetch(origin + '/api' + path, { method, headers: { Origin: origin, Cookie: auth, 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload) });
  const value = await response.json();
  if (response.status !== status) throw Error(method + ' ' + path + ' returned ' + response.status + ' ' + value.error);
  return value;
}
const setup = await call('/setup');
if (!setup.completed) await call('/setup/complete', 'POST', { confirmed: true });
const settings = await call('/settings');
const ownerId = settings.operatorId;
assert.equal(settings.workspace.name, 'Harborlight Systems');
const admin = () => call('/settings/administration');
const defaultTeam = (await admin()).teams.find(team => team.name === 'Engineering');
assert.ok(defaultTeam);
if (defaultTeam.identifierPrefix !== teamPrefixes.ENG)
  await call('/settings/teams/' + defaultTeam.id, 'PATCH', { identifierPrefix: teamPrefixes.ENG });
for (const team of source.teams.slice(1)) {
  if (!(await admin()).teams.some(current => current.identifierPrefix === teamPrefixes[team.key]))
    await call('/settings/teams', 'POST', { name: team.name, identifierPrefix: teamPrefixes[team.key], isPrivate: team.key === 'OPS' });
}
for (const team of (await admin()).teams) {
  for (const [category, name] of [['unstarted', 'Todo'], ['started', 'In Progress'], ['completed', 'Done']]) {
    const status = team.statuses.find(row => row.category === category);
    if (status.name !== name) await call('/settings/teams/' + team.id + '/statuses/' + status.id, 'PATCH', { name });
  }
  if (!team.statuses.some(status => status.name === 'In Review'))
    await call('/settings/teams/' + team.id + '/statuses', 'POST', { name: 'In Review', category: 'started' });
}
for (const name of source.labels) {
  if (!(await admin()).labels.some(label => label.name === name))
    await call('/settings/labels', 'POST', { name, color: '#234567' });
}
for (const name of source.projects) {
  if (!(await admin()).projects.some(project => project.name === name))
    await call('/settings/projects', 'POST', { name, leadOperatorId: ownerId });
}

const sqlFolder = resolve('.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
const candidates = (await readdir(sqlFolder)).filter(file => file.endsWith('.sqlite'));
const dbs = candidates.map(file => new DatabaseSync(join(sqlFolder, file), { readOnly: true }));
const db = dbs.find(handle => handle.prepare("SELECT 1 FROM sqlite_master WHERE name='issues'").get());
assert.ok(db);
const census = tables => Object.fromEntries(tables.map(table => [table, db.prepare('SELECT count(*) AS n FROM ' + table).get().n]));
const effects = ['notifications', 'notification_candidates', 'notification_deliveries', 'rer_mail_development_outbox', 'oa_tokens', 'vector_webhook_events', 'integration_deliveries'];
const outBefore = census(effects);
const products = ['operators', 'team_members', 'issues', 'issue_comments', 'issue_links', 'issue_followers', 'issue_dependencies',
  'issue_relations', 'issue_parents', 'issue_labels', 'issue_files', 'audit_records', 'ik_jobs'];
const base = census(products);
await save('team-prefixes.json', JSON.stringify(teamPrefixes));
await save('linear-users.json', JSON.stringify(source.roster));
await save('linear-issues.csv', source.csv);
await save('linear-api.json', JSON.stringify(source.api));
const run = promisify(execFile);
const durations = {};
async function cli(stage, ...args) {
  const start = performance.now();
  const result = await run(process.execPath, ['scripts/data/import-issues.mjs', stage, '--origin', origin, '--session-file', paths('session'), ...args],
    { timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
  durations[stage] = [...(durations[stage] ?? []), Math.round(performance.now() - start)];
  return JSON.parse(result.stdout);
}
const rosterPreview = await cli('roster-preview', '--file', paths('linear-users.json'), '--mapping', paths('team-prefixes.json'), '--review', paths('roster-review.json'));
assert.deepEqual(census(products), base);
const roster = await cli('roster-apply', '--review', paths('roster-review.json'), '--yes');
assert.equal(roster.created, 47);
assert.deepEqual(roster.people, rosterPreview.people);
assert.deepEqual(roster.teamMemberships, rosterPreview.teamMemberships);
const issueOptions = ['--file', paths('linear-issues.csv'), '--api-file', paths('linear-api.json'), '--format', 'linear-api-json', '--source', 'harborlight'];
const afterRoster = census(products);
const preview = await cli('preview', ...issueOptions, '--review', paths('issue-review.json'));
if (!preview.ready) throw Error('Issue preview errors: ' + JSON.stringify(preview.errors));
assert.equal(preview.rows, 241);
assert.deepEqual(census(products), afterRoster);
const applied = await cli('apply', '--review', paths('issue-review.json'), '--yes');
assert.equal(applied.state, 'completed');
const report = await cli('report', '--run', applied.id, '--csv', paths('reconciliation.csv'));
const committed = census(products);
const snapshots = () => products.map(table => JSON.stringify(db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()));
const committedRows = snapshots();
const repeatedRoster = await cli('roster-apply', '--review', paths('roster-review.json'), '--yes');
const repeatedIssues = await cli('apply', '--review', paths('issue-review.json'), '--yes');
assert.equal(repeatedRoster.created, 0);
assert.equal(repeatedIssues.id, applied.id);
assert.deepEqual(snapshots(), committedRows);
assert.deepEqual(census(effects), outBefore);
console.log(JSON.stringify({ durations, batches: applied.batchesTotal }));
const carried = table => committed[table] - base[table];
assert.equal(report.aliasCollisions.length, 0);
assert.equal(carried('operators') + 1, roster.people.carried);
assert.equal(committed.team_members, roster.teamMemberships.carried);
assert.equal(carried('issues'), 240);
const sample = ['ENG-1', 'OPS-1', 'CXS-1', 'ENG-2', 'ENG-80'];
const checked = [];
const key = await readDevKey(process.cwd());
const guestSession = await signInAs({ origin, key, as: source.people[3].email });
const followerSession = await signInAs({ origin, key, as: source.people[1].email });
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
try {
  const ownerBrowser = await browser.newContext();
  const ownerDevSession = await signInAs({ origin, key });
  await ownerBrowser.addCookies(ownerDevSession.cookies.map(data => ({ ...data, url: origin })));
  const ownerPage = await ownerBrowser.newPage();
  const customerBrowser = await browser.newContext();
  await customerBrowser.addCookies(guestSession.cookies.map(data => ({ ...data, url: origin })));
  const customerPage = await customerBrowser.newPage();
  for (const sourceId of sample) {
    const row = source.rows.find(r => r.ID === sourceId);
    const identifier = report.mapping.find(entry => entry.sourceId === sourceId && entry.identifier).identifier;
    const issuePath = '/issues/' + identifier;
    const apiIssue = source.api.issues.find(issue => issue.identifier === sourceId);
    const detail = await call(issuePath);
    assert.equal((await call('/issues/' + sourceId)).identifier, identifier);
    const expected = {
      title: row.Title, description: row.Description, status: row.Status.toLowerCase(),
      priority: row.Priority === 'No priority' ? 'none' : row.Priority.toLowerCase(),
      estimate: row.Estimate ? Number(row.Estimate) : null, labels: row.Labels ? row.Labels.split(', ').sort() : [],
      createdAt: row.Created, updatedAt: row.Updated, archivedAt: row.Archived || null, dueDate: row['Due Date'] || null,
      project: row.Project || null, team: row.Team, assignee: row.Assignee || null,
      sourceId, parent: row['Parent issue'] || null,
    };
    const normalize = value => ({
      title: value.title, description: value.description, status: value.status.name.toLowerCase(),
      priority: value.priority, estimate: value.estimate, labels: value.labels.map(label => label.name).sort(),
      createdAt: value.createdAt, updatedAt: value.updatedAt, archivedAt: value.archivedAt, dueDate: value.dueDate,
      project: value.project?.name ?? null, team: value.team.name, assignee: value.assignee?.name.replace(/ \(Guest\)$/, '') ?? null,
      sourceId: value.importedFrom.sourceId,
      parent: report.mapping.find(entry => entry.identifier && entry.identifier === value.parent?.identifier)?.sourceId ?? null,
    });
    const actual = normalize(detail);
    assert.deepEqual(Object.keys(expected).filter(key => JSON.stringify(actual[key]) !== JSON.stringify(expected[key])), [], 'Owner field mismatch for ' + sourceId);
    const discussion = await call(issuePath + '/discussion');
    for (const comment of apiIssue.comments.nodes) {
      assert.ok(discussion.comments.some(candidate => candidate.body === comment.body && candidate.createdAt === comment.createdAt && candidate.actor === comment.user.displayName),
        'Comment mismatch for ' + sourceId);
    }
    const pageUrl = origin + '/app/issues/' + identifier;
    await ownerPage.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await ownerPage.getByRole('heading', { name: row.Title, exact: true }).waitFor({ timeout: 45_000 });
    const guestVisible = row.Team === 'Engineering';
    if (guestVisible) {
      const guest = await call(issuePath, 'GET', undefined, guestSession.header);
      assert.ok(JSON.stringify(normalize(guest)) === JSON.stringify(expected), 'Guest field mismatch for ' + sourceId);
      await customerPage.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await customerPage.getByRole('heading', { name: row.Title, exact: true }).waitFor({ timeout: 45_000 });
    } else await call(issuePath, 'GET', undefined, guestSession.header, 404);
    checked.push({ sourceId, identifier, guestVisible });
  }
  const archived = checked.find(item => item.sourceId === 'CXS-1');
  assert.ok((await call('/issues/' + archived.identifier)).archivedAt);
  const followed = checked[0].identifier;
  assert.equal((await call('/issues/' + followed + '/subscription', 'GET', undefined, followerSession.header)).following, true);
} finally {
  await browser.close();
}
assert.deepEqual(census(effects), outBefore);
const entity = (input, moved) => [input, moved, input - moved];
const counts = {
  people: entity(roster.people.in, roster.people.carried),
  teamMemberships: entity(roster.teamMemberships.in, roster.teamMemberships.carried),
  teams: entity(source.teams.length, (await admin()).teams.length),
  projects: entity(source.projects.length, (await admin()).projects.length),
  labels: entity(source.labels.length, (await admin()).labels.length),
  issues: entity(report.totals.rowsRead, report.totals.issuesWritten),
  assignees: entity(source.csvRows.filter(row => row.Assignee).length, db.prepare('SELECT count(assignee_operator_id) n FROM issues').get().n),
  archived: entity(source.csvRows.filter(row => row.Archived).length, db.prepare('SELECT count(*) n FROM issues WHERE archived_at IS NOT NULL').get().n),
  comments: entity(source.api.issues.reduce((sum, issue) => sum + issue.comments.nodes.length, 0), carried('issue_comments')),
  attachments: entity(source.api.issues.reduce((sum, issue) => sum + issue.attachments.nodes.length, 0), carried('issue_links') - report.effects.counts.duplicates.written),
  followers: entity(source.api.issues.reduce((sum, issue) => sum + issue.subscribers.nodes.length, 0), carried('issue_followers')),
  parents: entity(source.csvRows.filter(row => row['Parent issue']).length, carried('issue_parents')),
  labelAssignments: entity(source.csvRows.reduce((sum, row) => sum + (row.Labels ? row.Labels.split(', ').length : 0), 0), carried('issue_labels')),
  related: entity(source.api.issues.flatMap(issue => issue.relations.nodes).filter(relation => relation.type === 'related').length, carried('issue_relations')),
  blocks: entity(source.api.issues.flatMap(issue => issue.relations.nodes).filter(relation => relation.type === 'blocks').length, carried('issue_dependencies')),
  duplicateLinks: entity(source.api.issues.flatMap(issue => issue.relations.nodes).filter(relation => relation.type === 'duplicate').length, report.effects.counts.duplicates.written),
};
counts.duplicateDecisions = entity(counts.duplicateLinks[0], db.prepare('SELECT count(*) n FROM issue_duplicates').get().n);
const omitted = code => report.omitted.filter(item => item.code === code).reduce((sum, item) => sum + item.count, 0);
const duplicateRows = new Set(report.omitted.filter(item => item.code === 'duplicate_source_row').flatMap(item => item.rows));
const repeats = report.mapping.filter(item => duplicateRows.has(item.row)).map(item => source.rows.find(row => row.ID === item.sourceId));
const expectedOmissions = {
  people: roster.rows.filter(row => !row.carried && row.reason).length,
  teamMemberships: roster.memberships.filter(row => !row.carried && row.reason).length,
  issues: repeats.length, assignees: repeats.filter(row => row.Assignee).length + omitted('unresolved_assignee'),
  archived: repeats.filter(row => row.Archived).length, parents: repeats.filter(row => row['Parent issue']).length,
  labelAssignments: repeats.reduce((sum, row) => sum + (row.Labels ? row.Labels.split(', ').length : 0), 0),
  attachments: omitted('linear_private_attachment'), followers: omitted('unresolved_subscriber'),
  related: report.omitted.filter(item => item.code === 'relation_outside_run' && item.field === 'api related').reduce((n, item) => n + item.count, 0),
  duplicateDecisions: omitted('linear_duplicate_link_only'),
};
for (const [name, [input, moved]] of Object.entries(counts))
  assert.equal(moved + (expectedOmissions[name] ?? 0), input, 'Unreconciled ' + name);
console.log(JSON.stringify({ counts, durations, checked, outboundDelta: 0, aliasCollisions: report.aliasCollisions.length,
  omissions: Object.fromEntries([...new Set(report.omitted.map(item => item.code))].map(code => [code, report.omitted.filter(item => item.code === code).reduce((sum, item) => sum + item.count, 0)])),
  batches: applied.batchesTotal }, null, 2));
for (const handle of dbs) handle.close();
