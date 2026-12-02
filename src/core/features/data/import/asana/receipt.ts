import { gid } from './source';
import { ImportError } from '../types';

export type Diagnostic = { entity: string; id: string; reason: string; field?: string };
type Count = { in: number; carried: number; notCarried: number; reused: number };
export type Receipt = {
  counts: Record<string, Count>;
  omitted: Diagnostic[];
  fieldDifferences: Diagnostic[];
  destinationDefaults: Diagnostic[];
};

export function reconciliation() {
  const receipt: Receipt = { counts: Object.create(null), omitted: [], fieldDifferences: [], destinationDefaults: [] };
  let entries = 0;
  const count = (entity: string) => receipt.counts[entity] ??= { in: 0, carried: 0, notCarried: 0, reused: 0 };
  return {
    receipt,
    record(entity: string, id: string, reason?: string, reused = false) {
      if (++entries > 16000) throw new ImportError(413, 'asana_record_limit', 'The export exceeds 16,000 records and relationships.');
      const totals = count(entity);
      totals.in++;
      if (reason) {
        totals.notCarried++;
        receipt.omitted.push({ entity, id, reason });
      } else {
        totals.carried++;
        if (reused) totals.reused++;
      }
    },
    difference(entity: string, id: string, field: string, reason: string) {
      receipt.fieldDifferences.push({ entity, id, field, reason });
    },
    defaults(entity: string, id: string, field: string, reason: string) {
      receipt.destinationDefaults.push({ entity, id, field, reason });
    },
    missing(entity: string, row: Record<string, unknown> & { gid: string }, fields: string) {
      for (const field of fields.split(' '))
        if (!(field in row)) receipt.fieldDifferences.push({ entity, id: row.gid, field, reason: 'field_not_exported' });
    },
    unknown(entity: string, id: string, value: Record<string, unknown>, known: string, omittedParent?: string) {
      const fields = new Set(known.split(' '));
      for (const [field, content] of Object.entries(value)) {
        if (fields.has(field) || content == null || content === '') continue;
        if (Array.isArray(content)) {
          for (const [index, entry] of content.entries())
            this.record(entity + '.' + field, id + ':' + field + ':' + (gid(entry) ?? index + 1),
              omittedParent ?? 'field_has_no_supported_mapping');
        } else if (!omittedParent) {
          receipt.fieldDifferences.push({ entity, id, field, reason: 'field_has_no_supported_mapping' });
        }
      }
    },
  };
}
export type Reconciliation = ReturnType<typeof reconciliation>;
