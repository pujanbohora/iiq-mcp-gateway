/**
 * Builds SCIM filters from fixed attribute names and escaped values.
 * Callers never supply filter text, so a quote inside a name cannot change the query.
 */
export type FilterAttribute =
  | 'userName'
  | 'displayableName'
  | 'application.displayName'
  | 'attribute'
  | 'requestable'
  | 'type.name'
  | 'active'
  | 'name'
  | 'completed';

export type Condition = readonly [FilterAttribute, 'eq' | 'co' | 'gt', string | boolean | undefined];

function literal(value: string | boolean): string {
  if (typeof value === 'boolean') return String(value);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new RangeError('Control characters are not allowed in a search value');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Joins the conditions that have a value with `and`; returns undefined when there are none. */
export function buildFilter(...conditions: Condition[]): string | undefined {
  const parts = conditions.flatMap(([attr, op, value]) =>
    value === undefined ? [] : [`${attr} ${op} ${literal(value)}`],
  );
  return parts.length ? parts.join(' and ') : undefined;
}
