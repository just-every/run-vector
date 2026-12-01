import { createHash } from 'node:crypto';
import { PortabilityError, canonicalJson } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';

const importReceipt = 'archive.import.completed';

// Base validates the inventory, ordered records, and each object's bytes before
// these summaries are compared. Chunk boundaries and transfer timestamps can vary.
async function summarize(path) {
  let manifest;
  const tables = new Map();
  const audit = new Map();
  for await (const record of fileRecords(path)) {
    if (record.kind === 'manifest') {
      manifest = record;
      for (const table of manifest.tables) {
        if (table.name !== 'audit_records') {
          tables.set(table.name, { count: table.count, hash: createHash('sha256') });
        }
      }
    }
    if (record.kind !== 'part') continue;
    for (const item of record.items) {
      if (item.kind !== 'row') continue;
      if (item.table === 'audit_records') {
        const { id, action, actor_kind, actor_reference, subject_id, subject_identifier } = item.row;
        if (typeof id !== 'string' || audit.has(id)) throw new ComparisonError('Invalid audit identity.');
        audit.set(id, {
          hash: createHash('sha256').update(canonicalJson({ row: item.row, rowid: item.rowid })).digest('hex'),
          restore: action === importReceipt && actor_kind === 'automation'
            && actor_reference === `automation:${importReceipt}`
            && typeof subject_id === 'string' && subject_id === subject_identifier
            && id === `archive-complete:${subject_id}`,
        });
      } else {
        tables.get(item.table).hash.update(canonicalJson(item) + '\n');
      }
    }
  }
  const { exportedAt, partCount, tables: inventoryTables, ...metadata } = manifest;
  const inventory = canonicalJson({
    ...metadata,
    // Dedicated audit comparison below accounts for the one restore receipt.
    tables: inventoryTables.map(({ count, ...table }) =>
      table.name === 'audit_records' ? table : { ...table, count }),
  });
  for (const table of tables.values()) table.hash = table.hash.digest('hex');
  return { inventory, tables, audit, files: manifest.objects.length };
}

class ComparisonError extends Error {}

async function compare(sourcePath, restoredPath) {
  const source = await summarize(sourcePath);
  const restored = await summarize(restoredPath);
  if (source.inventory !== restored.inventory) {
    throw new ComparisonError('Archive metadata differs.');
  }
  for (const [name, before] of source.tables) {
    if (before.hash !== restored.tables.get(name).hash) throw new ComparisonError('Portable table contents differ.');
  }
  for (const [id, entry] of source.audit) {
    if (restored.audit.get(id)?.hash !== entry.hash) throw new ComparisonError('Historical audit records differ.');
    restored.audit.delete(id);
  }
  if (restored.audit.size !== 1 || !restored.audit.values().next().value.restore) {
    throw new ComparisonError('Destination must add exactly one restore audit receipt.');
  }
  const rows = [...source.tables.values()].reduce((total, table) => total + table.count, source.audit.size);
  console.log(`Archives match. Tables=${source.tables.size + 1}, rows=${rows}, files=${source.files}, new restore receipts=${restored.audit.size}.`);
}

const paths = process.argv.slice(2);
if (paths.length !== 2) {
  console.error('Usage: node scripts/data/compare-archives.mjs SOURCE_ARCHIVE RESTORED_ARCHIVE');
  process.exitCode = 2;
} else {
  try {
    await compare(...paths);
  } catch (error) {
    // Parser errors can include archive values, and filesystem errors include paths.
    const reason = error instanceof ComparisonError ? error.message
      : error instanceof PortabilityError ? 'Archive validation failed.' : 'Could not read and verify the archive files.';
    console.error(`Archive comparison failed: ${reason}`);
    process.exitCode = 1;
  }
}
