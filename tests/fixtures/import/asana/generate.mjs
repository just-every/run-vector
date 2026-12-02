import { writeFileSync } from 'node:fs';

const root = new URL('./', import.meta.url);
const write = (file, body) => writeFileSync(new URL(file, root), body);
const ref = (gid, resource_type, name) => ({ gid: String(gid), resource_type, ...(name && { name }) });
const workspace = ref(1209100000000001, 'workspace', 'Kestrel Works');
const people = Array.from({ length: 62 }, (_, i) => {
  const first = ['Nora', 'Sofía', 'Ren', 'Amara', 'Henrik', 'Yuna', 'Omar', 'Inés', 'Mei', 'Noor', 'Dario', 'Léa'][i % 12];
  const last = ['Kestrel', 'Valdez', 'Okafor', 'Ito', 'Rossi', 'Haddad'][Math.floor(i / 12)];
  return { ...ref(1209200000000001 + i, 'user', first + ' ' + last), email: i ?
    first.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() + '.' + last.toLowerCase() + '@example.com' : 'nora.kestrel@example.com' };
});
const compact = ({ email, ...person }) => person;
const teamNames = ['Platform Engineering', 'Product Design', 'Customer Experience', 'Reliability', 'Developer Tools', 'Strategy'];
const teams = teamNames.map((name, i) => ({
  ...ref(1209300000000001 + i, 'team', name), organization: workspace,
  visibility: i === 5 ? 'secret' : 'public',
  members: [people[0], ...people.slice(1 + i * 10, 11 + i * 10)].map(compact),
}));
const names = ['Search rollout', 'Mobile onboarding', 'Support handoff', 'Incident readiness', 'SDK updates', 'Billing controls', 'API cleanup 2025', 'Strategy draft'];
const projects = names.map((name, i) => ({
  ...ref(1209400000000001 + i, 'project', name), workspace,
  team: ref(teams[i === 7 ? 5 : i % 5].gid, 'team', teams[i === 7 ? 5 : i % 5].name),
  owner: compact(people[1 + i]), members: [compact(people[0]), compact(people[1 + i])],
  archived: i === 6, completed: i === 6, default_access_level: 'editor', followers: [], privacy_setting: i === 7 ? 'private' : 'public_to_workspace',
  notes: i === 6 ? 'Archived after the API clients migrated.\nHistorical work stays linked.' : 'Delivery notes for ' + name,
  created_at: '2026-05-09T14:15:00.000Z', modified_at: '2026-10-15T12:00:00.000Z',
  start_on: '2026-05-11', due_on: '2026-10-15', completed_at: i === 6 ? '2026-09-30T16:00:00.000Z' : null,
}));
const compactProject = i => ref(projects[i].gid, 'project', projects[i].name);
const taskRef = i => ref(1209500000000001 + i, 'task');
const track = ['検索 — café 🚲', 'Preserve open envelope', 'Verify client cutover', 'Retire stale routing keys', 'Readiness review'];
const tasks = Array.from({ length: 360 }, (_, i) => {
  const project = i < 5 ? [0, 0, 6, 1, 2][i] : i % 7;
  const name = i < 5 ? track[i] : ['Evaluate', 'Ship', 'Review', 'Measure'][i % 4] + ' ' +
    ['API retries', 'redirect coverage', 'search facets', 'release trace', 'screen reader copy', 'latency budget'][i % 6] + ' ' + (i + 1);
  const completed = i === 2 || i >= 5 && i % 4 === 0;
  const assignee = i === 3 ? null : people[1 + i % 57];
  const section = ref(1209700000000001 + project * 2 + Number(completed), 'section', completed ? 'Done' : 'In progress');
  const stories = i % 3 === 0 ? [{
    ...ref(1209600000000001 + i, 'story'), resource_subtype: 'comment_added',
    created_by: compact(people[i === 0 ? 60 : 2 + i % 56]), created_at: '2026-05-12T13:00:00.000Z',
    text: i === 0 ? 'Reviewed with QA — demain à 09 h.\nKeep both locales.' : 'QA reviewed the acceptance notes for item ' + (i + 1) + '.',
    is_edited: false,
  }] : [];
  return {
    ...taskRef(i), name, resource_subtype: 'default_task', workspace,
    notes: i === 0 ? 'Résumé — 確認事項 🚲\n\n' + 'Keep the Unicode evidence and this line through migration.\n'.repeat(230) :
      i === 1 ? 'A subtask with an explicit blocker.\n"Quotes" and a second line.' : 'Acceptance details for ' + name + '.',
    created_at: i === 0 ? '2026-05-11T23:40:00+05:30' : '2026-05-11T13:00:00.000Z',
    modified_at: '2026-05-13T09:00:00.000Z', completed,
    completed_at: completed ? '2026-05-13T08:10:00.000Z' : null,
    start_on: i === 0 ? '2026-05-12' : null,
    due_on: i < 4 ? '2026-05-21' : null, due_at: i === 4 ? '2026-05-21T08:30:00.000Z' : null,
    assignee: assignee ? compact(assignee) : null,
    projects: i === 4 ? [compactProject(project), compactProject(1)] : [compactProject(project)],
    memberships: [{ project: compactProject(project), section }, ...(i === 4 ? [{ project: compactProject(1), section: ref(1209700000000003, 'section', 'In progress') }] : [])],
    parent: i === 1 ? taskRef(0) : null,
    dependencies: i === 1 ? [taskRef(0)] : i === 4 ? [taskRef(999)] : [],
    followers: i === 0 ? [people[1], people[2], people[60]].map(compact) :
      i % 5 === 0 ? [compact(people[2 + i % 56])] : [],
    stories: i === 0 ? [...stories, { ...ref(1209610000000001, 'story'), resource_subtype: 'assigned',
      created_by: compact(people[0]), created_at: '2026-05-11T21:00:00.000Z', text: 'Assigned to Sofía.' }] : stories,
    attachments: i === 0 ? [{ ...ref(1209800000000001, 'attachment', 'Switchover notes.pdf'),
      resource_subtype: 'asana', host: 'asana', created_at: '2026-05-12T13:05:00.000Z' }] : [],
    permalink_url: 'https://app.asana.com/0/' + projects[project].gid + '/' + taskRef(i).gid,
    tags: i === 3 ? [ref(1209810000000001, 'tag', 'needs verification')] : [],
  };
});
const secretTask = {
  ...tasks[5], ...taskRef(360), name: 'Draft strategy: restricted',
  projects: [compactProject(7)], memberships: [], stories: [], followers: [compact(people[60])],
  permalink_url: 'https://app.asana.com/0/' + projects[7].gid + '/' + taskRef(360).gid,
};
const membershipRows = people.map((user, i) => ({
  ...ref(1209900000000001 + i, 'workspace_membership'), user: compact(user), workspace, is_view_only: false,
  is_active: i !== 60, is_admin: i <= 1, is_guest: i === 61,
}));
write('resources.jsonl', [...tasks.slice(0, 20), ...teams, ...tasks.slice(20), secretTask, tasks[4]].map(row => JSON.stringify(row)).join('\n') + '\n');
write('projects.json', JSON.stringify({ data: projects, next_page: null, vector_workspace_editable: projects.slice(0, 7).map(project => project.gid) }, null, 2) + '\n');
write('memberships.json', JSON.stringify({ data: membershipRows, next_page: null,
  // The fixture's independently confirmed company roster, excluding the guest
  // and former member. Asana's is_active flag alone also includes invitees.
  vector_confirmed_joined: people.slice(0, 60).map((person, i) => ({
    membership_gid: membershipRows[i].gid, user_gid: person.gid, email: person.email,
  })) }, null, 2) + '\n');
