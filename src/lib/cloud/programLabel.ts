import type { SessionProgram } from '../engine/types';

/**
 * How a program is written wherever a person reads it. Two programs can have
 * the same name, and one of them can be gone by the time this is read, so the
 * short name, which no two share, is always there: a name alone could be
 * taken for the other one. The whole id stands in where no short name is
 * known: a part of it can be the same in two. Only for reading: a session goes by `id`.
 */
export function programLabel({ id, name, short }: SessionProgram): string {
  return `${name || 'Unnamed program'} (${short || `ID ${id}`})`;
}
