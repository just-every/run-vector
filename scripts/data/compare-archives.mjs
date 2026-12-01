import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { PortabilityError, canonicalJson, readArchive } from '@runeditrun/rer/modules/portability';

const importReceipt = 'archive.import.completed';

// Base validates the inventory, ordered records, and each object's bytes before
// these summaries are compared. Chunk boundaries and transfer timestamps can vary.
async function summarize(path) {
  let manifest;
  const tables = new Map();
  const audit = new Map();
  for await (const record of readArchive(Readable.toWeb(createReadStream(path)))) {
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
      const text = canonicalJson(item);
      if (item.table === 'audit_records') {
        const { id, action, actor_kind, actor_reference } = item.row;
        if (typeof id !== 'string' || audit.has(id)) throw new Error('Invalid audit identity.');
        audit.set(id, {
          hash: createHash('sha256').update(canonicalJson(item.row)).digest('hex'),
          restore: action === importReceipt && actor_kind === 'automation'
            && actor_reference === `automation:${importReceipt}`,
        });
      } else {
        tables.get(item.table).hash.update(text + '\n');
      }
    }
  }
  const { product, schema, requiredConfiguration, objects, payloads } = manifest;
  const files = objects.map(({ bucket, key, size, sha256, httpMetadata, customMetadata }) =>
    ({ bucket, key, size, sha256, httpMetadata, customMetadata }));
  const inventory = canonicalJson({ product, schema, requiredConfiguration, files, payloads });
  for (const table of tables.values()) table.hash = table.hash.digest('hex');
  return { inventory, tables, audit, files: files.length };
}

async function compare(sourcePath, restoredPath) {
  const source = await summarize(sourcePath);
  const restored = await summarize(restoredPath);
  if (source.inventory !== restored.inventory) throw new Error('Archive schema, configuration requirements, or binary inventory differs.');
  for (const name of new Set([...source.tables.keys(), ...restored.tables.keys()])) {
    const before = source.tables.get(name);
    const after = restored.tables.get(name);
    if (!before || !after || before.count !== after.count || before.hash !== after.hash) {
      // Table names in a mismatched input may be private. Keep receipts count-only.
      throw new Error('Portable table contents differ.');
    }
  }
  for (const [id, entry] of source.audit) {
    if (restored.audit.get(id)?.hash !== entry.hash) throw new Error('Historical audit records differ.');
    restored.audit.delete(id);
  }
  if (restored.audit.size > 1 || [...restored.audit.values()].some(entry => !entry.restore)) {
    throw new Error('Destination contains unexpected audit records.');
  }
  console.log(`Archives match. Tables=${source.tables.size}, historical audit records=${source.audit.size}, files=${source.files}, new restore receipts=${restored.audit.size}.`);
}

const paths = process.argv.slice(2);
if (paths.length !== 2) {
  console.error('Usage: node scripts/data/compare-archives.mjs SOURCE_ARCHIVE RESTORED_ARCHIVE');
  process.exitCode = 2;
} else {
  try {
    await compare(...paths);
  } catch (error) {
    const reason = error instanceof PortabilityError ? error.code
      : error.code ? 'Could not read the archive file.' : error.message;
    console.error(`Archive comparison failed: ${reason}`);
    process.exitCode = 1;
  }
}
