import { addDays } from '../cycle-schedule/calendar';
import { workspaceDateStart } from './browse-access';
import { parseFilterExpression, weekdays, type FilterExpression } from './filter-expression';

// Imports preserve offsets that SQLite's timestamp parser may reject. For
// those values, subtract the offset from the local timestamp as a modifier.
const updatedInstant = `COALESCE(julianday(i.updated_at), julianday(
  substr(i.updated_at, 1, length(i.updated_at) - 6),
  CASE substr(i.updated_at, -6, 1)
    WHEN '+' THEN '-' || substr(i.updated_at, -5)
    WHEN '-' THEN '+' || substr(i.updated_at, -5)
  END
))`;

/** Only whitelisted syntax is compiled; every operand value is bound. */
export function filterExpressionSql(source: string, blockedSql: string, today: string, timezone: string) {
  const expression = parseFilterExpression(source), values: string[] = [];
  function compile(node: FilterExpression): string {
    if (node.kind === 'priority') { values.push(node.value); return 'i.priority=?'; }
    if (node.kind === 'blocked') return `(${blockedSql})`;
    if (node.kind === 'due-before-next') {
      const weekday = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7;
      values.push(addDays(today, 7 - weekday + weekdays.indexOf(node.weekday)));
      return '(i.due_date IS NOT NULL AND i.due_date<?)';
    }
    if (node.kind === 'updated-in-last') {
      values.push(
        workspaceDateStart(addDays(today, 1 - node.days), timezone),
        workspaceDateStart(addDays(today, 1), timezone),
      );
      return `((${updatedInstant}>=julianday(?) AND ${updatedInstant}<julianday(?)) IS TRUE)`;
    }
    if (node.kind === 'not') return `(NOT ${compile(node.child)})`;
    return `(${compile(node.left)} ${node.kind === 'and' ? 'AND' : 'OR'} ${compile(node.right)})`;
  }
  return { sql: expression ? compile(expression) : '', values };
}
