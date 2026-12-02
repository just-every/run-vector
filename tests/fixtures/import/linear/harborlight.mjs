import { generateLinearWorkspace, linearColumns } from './generate.mjs';

const uuid = (group, index) => `00000000-0000-4${group.toString(16).padStart(3, '0')}-8000-${index.toString(16).padStart(12, '0')}`;
const createdAt = '2024-08-20T13:00:00.000Z';
const teams = [
  { key: 'ENG', name: 'Engineering', cycles: [] },
  { key: 'OPS', name: 'Operations', cycles: [] },
  { key: 'CXS', name: 'Customer Success', cycles: [] },
];
const names = [
  'Lina Ortiz', 'Maya Chen', 'Ava Søndergaard', 'Ren Ito', 'Mina El-Sayed', 'Oren Vale', 'Quinn Park', 'Harborlight Bot',
  ...['Anika', 'Ari', 'Bea', 'Dario', 'Dev', 'Emi', 'Imani', 'Jo', 'Kai', 'Leah', 'Mika', 'Nell', 'Ravi', 'Sana']
    .flatMap(first => ['Hale', 'Reyes', 'Shaw'].map(last => `${first} ${last}`)),
];
const connection = nodes => ({ nodes, pageInfo: { hasNextPage: false, endCursor: nodes.length ? String(nodes.length) : null } });
const people = names.map((name, index) => {
  const active = index !== 5 && index !== 6;
  const team = teams[index < 4 ? 0 : index % teams.length];
  return {
    id: uuid(1, index + 1), name,
    email: name.toLowerCase().normalize('NFD').replace(/\p{Mark}/gu, '').replace('ø', 'o').replaceAll(' ', '.') + '@example.com',
    active, owner: index === 0, admin: index === 1, guest: index === 3, app: index === 7,
    disableReason: index === 5 ? 'suspended' : index === 6 ? 'pending invite' : null, createdAt,
    archivedAt: index === 5 ? '2025-02-16T12:00:00.000Z' : null,
    teamMemberships: connection((index === 0 ? teams : [team]).map((target, offset) => ({
      id: uuid(2, offset ? names.length + offset : index + 1), owner: index === 0, createdAt,
      team: { key: target.key, private: target.key === 'OPS', visibility: target.key === 'OPS' ? 'private' : 'public' },
    }))),
  };
});
const labels = ['Customer', 'Bug'];
const projects = ['Beacon rollout', 'Console refresh'];
const { rows, api } = generateLinearWorkspace({ issues: 240, seed: 20261202, duplicates: 4, teams,
  people: names, labels, projects });
for (const [index, row] of rows.entries()) {
  const team = teams[index % teams.length].key;
  const active = people.filter(person => person.active && !person.app && person.teamMemberships.nodes[0].team.key === team);
  const issue = api.issues[index];
  row.Assignee = index % 5 ? active[index % active.length].name : '';
  if (row.Project) row['Project ID'] = uuid(3, projects.indexOf(row.Project) + 1);
  issue.team = { visibility: team === 'OPS' ? 'private' : 'public' };
  issue.subscribers = { nodes: index % 4 ? [] : active.slice(0, 2).map(({ id, email }) => ({ id, email })) };
}

Object.assign(rows[0], {
  Title: 'Réparer le résumé — 東京 🌊', Description: 'Customer said "try again", then retried.\n\n' + 'Validation trace — 東京\n'.repeat(420),
  Status: 'In Progress', Assignee: 'Maya Chen', Estimate: '3', Priority: 'High', Project: projects[0], 'Project ID': uuid(3, 1),
  Labels: 'Customer, Bug', Created: '2025-01-02T09:17:11.000+05:30', Updated: '2025-01-03T23:58:12.000-08:00', 'Due Date': '2025-03-01',
});
api.issues[0].comments.nodes = [{ body: 'Το ανέφερα — works after retry.\n\n**Confirmed.**', createdAt: '2025-01-03T22:20:01.000-08:00', user: { displayName: 'Maya Chen', name: 'Maya Chen' } }];
api.issues[0].attachments.nodes = [
  { title: 'Customer runbook', url: 'https://docs.example.com/harborlight/runbook' },
  { title: 'Private screenshot', url: 'https://uploads.linear.app/00000000-0000-4000-8000-000000000001/board.png' },
];
api.issues[0].relations.nodes = [{ type: 'related', relatedIssue: { identifier: 'ENG-9999' } }]; // Deleted issue absent from the export.
api.issues[0].subscribers.nodes.push({ id: people[5].id, email: people[5].email }); // Suspended subscriber.
api.issues[1].subscribers.nodes.push({ id: people[3].id, email: people[3].email }); // Guest without Operations access.
Object.assign(rows[2], { Status: 'Done', Completed: rows[2].Updated, Archived: '2025-06-01T18:10:00.000Z' });
rows[3]['Parent issue'] = rows[0].ID;
api.issues[3].parent = { identifier: rows[0].ID };
rows[4].Assignee = 'Departed Former Teammate';
rows[5].Initiatives = 'Renewal readiness';
rows[5]['Project Milestone'] = 'Customer pilot';
rows[5]['Project Milestone ID'] = uuid(4, 1);

const csvCell = value => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
const csvRows = [...rows, rows[3]];
const csv = [linearColumns.join(','), ...csvRows.map(row => linearColumns.map(header => csvCell(row[header])).join(','))].join('\r\n') + '\r\n';
const roster = { data: { users: connection(people) } };
export const harborlight = { rows, csvRows, csv, api: { format: 'vector-linear-api-v1', ...api }, roster, people, teams, labels, projects };
