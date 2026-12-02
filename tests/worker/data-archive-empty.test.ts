import { env } from 'cloudflare:workers';
import { applyD1Migrations } from 'cloudflare:test';
import { expect, inject, it } from 'vitest';
import { readArchive } from '@runeditrun/rer/modules/portability';
import { createVectorArchive } from '../../src/core/features/data/archive-service.mjs';
import { request } from './base-auth-fixture';

it('[DATA-005 SETUP-001] restoring an archive taken before owner claim leaves the installation unclaimed', async () => {
  const target = env as unknown as { ARCHIVE_TARGET_DB: D1Database; ARCHIVE_TARGET_FILES: R2Bucket };
  const migrations = inject('migrations');
  await applyD1Migrations(env.DB, migrations);
  await applyD1Migrations(target.ARCHIVE_TARGET_DB, migrations);
  const source = await createVectorArchive({ db: env.DB, files: env.FILES });
  const destination = await createVectorArchive({ db: target.ARCHIVE_TARGET_DB, files: target.ARCHIVE_TARGET_FILES });
  const exported = await source.exports.create();
  while ((await source.exports.advance(exported, { maxParts: 16 })).phase === 'building') {}
  const records = [];
  for await (const record of readArchive(await source.exports.download(exported))) records.push(record);
  await source.exports.abort(exported);
  // readArchive verifies that exactly one manifest and closing record exist.
  const imported = await destination.imports.create(records.find(record => record.kind === 'manifest')!);
  for (const part of records.filter(record => record.kind === 'part')) await destination.imports.uploadPart(imported, part.index, part);
  const { contentHash, archiveHash } = records.find(record => record.kind === 'closing')!;
  expect((await destination.imports.finalize(imported, { contentHash, archiveHash })).phase).toBe('complete');

  const restored = { DB: target.ARCHIVE_TARGET_DB, SETUP_TOKEN: crypto.randomUUID() };
  const state = await request('/setup/state', 'GET', undefined, '', restored);
  expect(state.status).toBe(200);
  expect(await state.json()).toEqual({ state: 'unclaimed' });
  const lobby = await request('/', 'GET', undefined, '', restored);
  expect(lobby.status).toBe(200);
  expect(await lobby.text()).toMatch(/href="\/setup"/);
});
