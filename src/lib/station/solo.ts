import { SESSION_MODES, type SessionMode } from '../rules/protocol';

/**
 * The link of a solo run: one learner works a case alone, on their own
 * device, on the page at `/solo/<case id>`. The link names the case and,
 * for a case that coaches, how much; it carries no key, because the run it
 * opens is hosted by the page that opens it and reaches nothing else.
 */

/** The address of a solo run of a case. The coaching level rides in it
 *  only when it is not `practice`, which is what a run coaches at when
 *  nothing is said. */
export function soloUrl(origin: string, scenarioId: string, mode?: SessionMode): string {
  const base = `${origin}/solo/${encodeURIComponent(scenarioId)}`;
  return mode && mode !== 'practice' ? `${base}?coaching=${mode}` : base;
}

/** How much a solo link asks its run to coach. Undefined when it does not
 *  say, or says something that is not a level. */
export function soloCoaching(search: string): SessionMode | undefined {
  const asked = new URLSearchParams(search).get('coaching');
  return SESSION_MODES.find((mode) => mode === asked);
}
