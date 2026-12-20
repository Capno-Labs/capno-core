/**
 * Which tab a key moves to, for a row of tabs (`Tabs.tsx`). Pure (no DOM), so
 * the rule is testable in Node; the component asks here on every key press.
 *
 * The keys are the ones a row of tabs is expected to answer to: Left and
 * Right step to the neighbouring tab and wrap round at the ends, Home and
 * End go to the first and the last. Anything else is not a tab key and
 * returns null, so the key is left for whatever else is listening (the run
 * screen's N and / shortcuts among them).
 */
export function tabForKey<T extends string>(key: string, ids: readonly T[], current: T): T | null {
  if (ids.length === 0) return null;
  const at = ids.indexOf(current);
  switch (key) {
    case 'ArrowRight':
      // From a tab that is not in the row (it was taken away), start at the first.
      return ids[at < 0 ? 0 : (at + 1) % ids.length];
    case 'ArrowLeft':
      return ids[at < 0 ? ids.length - 1 : (at - 1 + ids.length) % ids.length];
    case 'Home':
      return ids[0];
    case 'End':
      return ids[ids.length - 1];
    default:
      return null;
  }
}

/**
 * The tab that takes the Tab key: the chosen one, so a row of tabs is one
 * stop on the way through the page however many tabs it has. With nothing
 * chosen that is in the row, the first tab is the stop, so the row can
 * always be reached.
 */
export function tabStop<T extends string>(ids: readonly T[], current: T): T | null {
  if (ids.length === 0) return null;
  return ids.includes(current) ? current : ids[0];
}
