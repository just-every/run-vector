import assert from 'node:assert/strict';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';

const [archive, identifier] = process.argv.slice(2);
if (!archive || !/^FLEET-[1-9]\d*$/.test(identifier ?? '')) {
  console.error('Usage: node examples/atlas-robotics/check-archive.mjs ARCHIVE FLEET-1');
  process.exit(2);
}

// The native reader checks the complete archive, including its closing hashes.
// Keep just the rows needed for the receipt, even when issues include large files.
const definitions = new Map(), options = new Map(), statuses = new Map();
let issue;
for await (const record of fileRecords(archive)) {
  if (record.kind !== 'part') continue;
  for (const item of record.items) {
    if (item.kind !== 'row') continue;
    const { row, table } = item;
    if (table === 'issues' && row.identifier === identifier) issue = row;
    if (table === 'custom_field_definitions' && row.name === 'Robot platform') definitions.set(row.team_id, row.id);
    if (table === 'custom_field_options' && row.name === 'Atlas Lift 2') options.set(row.field_id, row.id);
    if (table === 'workflow_statuses' && row.category === 'backlog') {
      const first = statuses.get(row.team_id);
      if (!first || row.position < first.position) statuses.set(row.team_id, row);
    }
  }
}

assert.ok(issue, 'Expected issue is absent from the archive.');
const fieldId = definitions.get(issue.team_id);
const optionId = options.get(fieldId);
assert.ok(optionId && JSON.parse(issue.custom_fields_json)[fieldId] === optionId,
  'The issue archive does not select Atlas Lift 2 for Robot platform.');
const backlog = statuses.get(issue.team_id);
assert.ok(backlog?.name === 'Needs bench reproduction' && backlog.id === issue.status_id,
  'The archived issue must use Needs bench reproduction, the team’s default Backlog status.');
console.log(`${identifier} has Robot platform = Atlas Lift 2 and Needs bench reproduction in the verified archive.`);
