/** The native Boolean grammar is deliberately closed: SQL never consumes tokens. */
export const expressionLimit = 1000;
export const expressionDepth = 8;
export const priorities = ['urgent', 'high', 'medium', 'low', 'none'] as const;
export type Priority = typeof priorities[number];
export const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export type Weekday = typeof weekdays[number];
export const recentDaysLimit = 365;
export const relativeDateExamples = ['due before next Friday', 'updated in the last 7 days'] as const;
export type FilterExpression =
  | { kind: 'priority'; value: Priority }
  | { kind: 'blocked' }
  | { kind: 'due-before-next'; weekday: Weekday }
  | { kind: 'updated-in-last'; days: number }
  | { kind: 'not'; child: FilterExpression }
  | { kind: 'and' | 'or'; left: FilterExpression; right: FilterExpression };

export function parseFilterExpression(source: string): FilterExpression | null {
  if (source.length > expressionLimit) throw new Error('Filter expression is too long.');
  if (!source.trim()) return null;
  const tokens = source.match(/[A-Za-z0-9]+|\S/g) ?? [];
  if (tokens.length > 96) throw new Error('Filter expression has too many terms.');
  let position = 0, nodes = 0;
  const peek = () => tokens[position]?.toLowerCase();
  const take = (word: string) => {
    if (peek() !== word) return false;
    position++;
    return true;
  };
  const node = (value: FilterExpression): FilterExpression => {
    if (++nodes > 48) throw new Error('Filter expression has too many terms.');
    return value;
  };
  function atom(depth: number): FilterExpression {
    if (depth > expressionDepth) throw new Error('Filter expression is nested too deeply.');
    if (take('not')) return node({ kind: 'not', child: atom(depth + 1) });
    if (take('(')) {
      const inner = either(depth + 1);
      if (!take(')')) throw new Error('Close each filter group with a parenthesis.');
      return inner;
    }
    if (take('blocked')) return node({ kind: 'blocked' });
    if (take('priority') && take('=')) {
      const value = peek();
      if (priorities.includes(value as Priority)) {
        position++;
        return node({ kind: 'priority', value: value as Priority });
      }
    }
    if (take('due') && take('before') && take('next')) {
      const weekday = peek() as Weekday;
      if (weekdays.includes(weekday)) {
        position++;
        return node({ kind: 'due-before-next', weekday });
      }
    }
    if (take('updated') && take('in') && take('the') && take('last')) {
      const count = peek() ?? '';
      const days = Number(count);
      if (!/^[1-9][0-9]*$/.test(count) || days > recentDaysLimit)
        throw new Error(`Enter a whole number of days from 1 to ${recentDaysLimit}.`);
      position++;
      if (take(days === 1 ? 'day' : 'days')) return node({ kind: 'updated-in-last', days });
      throw new Error('Use “updated in the last 1 day” or “updated in the last 7 days”.');
    }
    throw new Error(`Use priority (such as priority=high), blocked, “${relativeDateExamples[0]}” or “${relativeDateExamples[1]}” with AND, OR and NOT.`);
  }
  function both(depth: number): FilterExpression {
    let left = atom(depth);
    while (take('and')) left = node({ kind: 'and', left, right: atom(depth) });
    return left;
  }
  function either(depth: number): FilterExpression {
    let left = both(depth);
    while (take('or')) left = node({ kind: 'or', left, right: both(depth) });
    return left;
  }
  const result = either(0);
  if (position !== tokens.length) throw new Error('Unsupported term or missing AND or OR in filter expression.');
  // Count structural depth too, including a long chain without parentheses.
  function check(value: FilterExpression, depth: number) {
    if (depth > expressionDepth) throw new Error('Filter expression is nested too deeply.');
    if (value.kind === 'not') check(value.child, depth + 1);
    if (value.kind === 'and' || value.kind === 'or') {
      check(value.left, depth + 1); check(value.right, depth + 1);
    }
  }
  check(result, 0);
  return result;
}

export function formatFilterExpression(value: FilterExpression): string {
  if (value.kind === 'priority') return `priority=${value.value}`;
  if (value.kind === 'blocked') return 'blocked';
  if (value.kind === 'due-before-next')
    return `due before next ${value.weekday[0].toUpperCase()}${value.weekday.slice(1)}`;
  if (value.kind === 'updated-in-last')
    return `updated in the last ${value.days} ${value.days === 1 ? 'day' : 'days'}`;
  if (value.kind === 'not') return `NOT ${formatFilterExpression(value.child)}`;
  return `(${formatFilterExpression(value.left)} ${value.kind.toUpperCase()} ${formatFilterExpression(value.right)})`;
}
