import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { canonicalJson, sha256 } from '../../../../../../vendor/base/import-kit/src/d1/index';
import { ImportError } from '../types';

const bytesLimit = 4 * 1024 * 1024;
const file = z.string().min(4).max(Math.ceil(bytesLimit / 3) * 4);
export const asanaInput = z.object({
  resources: file,
  projects: file,
  memberships: file,
}).strict();
export type AsanaInput = z.infer<typeof asanaInput>;
export const asanaApply = asanaInput.extend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  acknowledgeOmissions: z.boolean(),
  effectiveAt: z.iso.datetime(),
});

export const asanaRequestBytes = 2 * Math.ceil(bytesLimit / 3) * 4 + 512;
const gidPattern = /^[1-9][0-9]{0,39}$/;
export type AsanaRecord = Record<string, unknown>;
export type SourceRecord = AsanaRecord & { gid: string; resource_type: string };
export class AsanaFileError extends ImportError {
  constructor(label: string, reason: string, row?: number) {
    super(400, 'invalid_asana_file', label + ' ' + reason, { file: label, ...(row ? { row } : {}) });
  }
}
export const object = (value: unknown): AsanaRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as AsanaRecord : undefined;
export const gid = (value: unknown): string | undefined => {
  const id = object(value)?.gid;
  return typeof id === 'string' && gidPattern.test(id) ? id : undefined;
};
export const list = (row: AsanaRecord, key: string): unknown[] => {
  const value = row[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new AsanaFileError(key, 'must be an array.');
  return value;
};

function decode(base64: string, label: string): Buffer {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.toString('base64') !== base64) throw new AsanaFileError(label, 'is not valid base64.');
  return bytes;
}
async function resourceBytes(bytes: Buffer): Promise<Uint8Array> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > bytesLimit) {
        await reader.cancel();
        throw new ImportError(413, 'asana_file_limit', 'The expanded resource export exceeds 4 MiB.');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new AsanaFileError('resources', 'has an invalid gzip stream.');
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
function utf8(bytes: Uint8Array, label: string) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new AsanaFileError(label, 'must be valid UTF-8.'); }
}
function json(text: string, label: string, row?: number): unknown {
  try { return JSON.parse(text); }
  catch { throw new AsanaFileError(label, 'has invalid JSON.', row); }
}
function record(value: unknown, label: string, row: number, type?: string): SourceRecord {
  const entry = object(value);
  if (!entry || !gid(entry) || typeof entry.resource_type !== 'string' || !/^[a-z_]{1,50}$/.test(entry.resource_type) ||
    (type && entry.resource_type !== type))
    throw new AsanaFileError(label, 'has a record without a valid GID or resource type.', row);
  return entry as SourceRecord;
}
function collection(bytes: Buffer, label: string, type: string) {
  const payload = object(json(utf8(bytes, label), label));
  if (!payload || !Array.isArray(payload.data) || payload.next_page)
    throw new AsanaFileError(label, 'must contain all pages in a single Asana data array.');
  return payload.data.map((entry, index) => record(entry, label, index + 1, type));
}
function requireConsistentDuplicates(rows: SourceRecord[], label: string) {
  const first = new Map<string, SourceRecord>();
  for (const [index, row] of rows.entries()) {
    const key = row.resource_type + ':' + row.gid;
    const previous = first.get(key);
    if (!previous) first.set(key, row);
    else if (canonicalJson(previous) !== canonicalJson(row))
      throw new AsanaFileError(label, 'has conflicting versions of source GID ' + row.gid + '.', index + 1);
  }
}
export async function readAsanaFiles(input: AsanaInput) {
  const resources = await resourceBytes(decode(input.resources, 'resources'));
  const projects = decode(input.projects, 'projects');
  const memberships = decode(input.memberships, 'memberships');
  if (resources.byteLength + projects.byteLength + memberships.byteLength > bytesLimit)
    throw new ImportError(413, 'asana_file_limit', 'Combined expanded files exceed 4 MiB.');
  const rows = utf8(resources, 'resources').split('\n').flatMap((line, index) =>
    line.trim() ? [record(json(line, 'resources', index + 1), 'resources', index + 1)] : []);
  const projectRows = collection(projects, 'projects', 'project');
  const memberRows = collection(memberships, 'memberships', 'workspace_membership');
  const workspace = gid(memberRows[0]?.workspace);
  if (!workspace || memberRows.some(row => gid(row.workspace) !== workspace) ||
      projectRows.some(row => gid(row.workspace) !== workspace) ||
      rows.some(row => row.resource_type === 'task' && gid(row.workspace) !== workspace ||
        row.resource_type === 'team' && gid(row.organization) !== workspace))
    throw new AsanaFileError('export', 'must identify one workspace consistently across the three files.');
  if (rows.length + projectRows.length + memberRows.length > 4000)
    throw new ImportError(413, 'asana_record_limit', 'The export exceeds 4,000 top-level records.');
  requireConsistentDuplicates(rows, 'resources');
  requireConsistentDuplicates(projectRows, 'projects');
  requireConsistentDuplicates(memberRows, 'memberships');
  return { workspace, rows, projectRows, memberRows, digest: sha256([resources, projects, memberships].map(bytes => sha256(bytes)).join(':')) };
}
