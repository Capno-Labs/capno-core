/** What of a `sessions` row says what happened and what was made of it since.
 *  The rest is about the row (its links, its program), or never changes. */
const SAID = ['scenario_snapshot', 'sim_snapshot', 'score', 'history', 'learner_names', 'session_code'] as const;

/** The same words for the same content: a database gives keys back in an
 *  order of its own. */
function inOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inOrder);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, v]) => [key, inOrder(v)]),
  );
}

/** cyrb53: short, to be kept on the device. It tells copies apart; it is not
 *  proof against somebody who wants two to look alike. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(b >>> 0).toString(36)}-${(a >>> 0).toString(36)}-${text.length.toString(36)}`;
}

/** Of a row as it is sent, or as it was read. */
export function printOfRow(row: Record<string, unknown>): string {
  const said = SAID.map((key) => row[key] ?? null);
  return hash(JSON.stringify(inOrder(JSON.parse(JSON.stringify([...said, Date.parse(String(row.ended_at))])))));
}
