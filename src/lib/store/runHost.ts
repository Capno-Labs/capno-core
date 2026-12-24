import type { NameLocks } from '../station/device';
import type { AssessmentRecord } from '../engine/types';
import type { KeptRun } from './keptRun';

/**
 * Which page hosts a run. A browser copies what a tab keeps into a tab that
 * is duplicated from it, so two pages can hold one run. The one that hosts
 * it holds a lock in the run's name for as long as it does; a page that
 * finds it held hosts nothing, until somebody there moves the run to it.
 *
 * The lock decides, whatever is said on the line between the two: the page
 * that gives the run up lets it go only once the other has the run in its
 * own tab, and the other hosts only once it holds it. A page that dies, or
 * an answer that does not come, leaves the run where it was.
 *
 * A browser without locks (an old one, or a page not served over HTTPS)
 * cannot tell: both pages host, as before.
 */

/** What goes with a run besides its inputs: the instructor's own. */
export interface Handed {
  run: KeptRun;
  ratings: AssessmentRecord | null;
  said: string[];
  script: string[];
}

type Word =
  | { t: 'ask'; id: string }
  | { t: 'run'; id: string; handed: Handed }
  /** There is nothing to give: it has ended. */
  | { t: 'over'; id: string }
  | { t: 'got'; id: string }
  | { t: 'cannot'; id: string };

export interface Line {
  send: (word: Word) => void;
  /** Hear the others on it, until what this gives back is called. */
  hear: (heard: (word: Word) => void) => () => void;
  close: () => void;
}

export const runName = (run: Pick<KeptRun, 'sessionId' | 'displayTag'>): string => `${run.sessionId}:${run.displayTag ?? ''}`;

/** How long a page waits for the page before it to let the run go. */
export const RUN_WAIT_MS = 1000;
/** How long a page that asks waits for an answer, and then for the lock. */
export const ANSWER_MS = 3000;
/** How long a page that has handed the run over waits to hear it arrived. */
export const ARRIVED_MS = 5000;

/** Hold a run's name. Gives back how to let it go, or null: another page has it. */
export function holdRun(locks: NameLocks, name: string, waitMs: number): Promise<(() => void) | null> {
  return new Promise((resolve) => {
    const wait = new AbortController();
    const timer = waitMs > 0 ? setTimeout(() => wait.abort(), waitMs) : undefined;
    locks
      .request(`capno-run:${name}`, waitMs > 0 ? { signal: wait.signal } : { ifAvailable: true }, (lock) => {
        clearTimeout(timer);
        if (lock === null) return void resolve(null);
        return new Promise<void>((letGo) => resolve(() => letGo()));
      })
      .catch(() => resolve(null));
  });
}

/** The line two pages with one run speak on. */
export function runLine(name: string): Line {
  const channel = new BroadcastChannel(`capno-run:${name}`);
  const handlers = new Set<(word: Word) => void>();
  channel.onmessage = (event: MessageEvent<Word>) => {
    for (const heard of [...handlers]) heard(event.data);
  };
  return {
    send: (word) => channel.postMessage(word),
    hear: (heard) => {
      handlers.add(heard);
      return () => void handlers.delete(heard);
    },
    close: () => channel.close(),
  };
}

/**
 * The hosting page's side. `lend` stops hosting and gives the run, or null
 * when it has ended; `gone` is told that the other page has it, and lets the
 * lock go; `back` that it did not arrive, and hosts it again.
 */
export function lendRun(line: Line, { lend, gone, back }: { lend: () => Handed | null; gone: () => void; back: () => void }): () => void {
  let lent: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;
  const settle = (then: () => void) => {
    if (lent) clearTimeout(lent.timer);
    lent = null;
    then();
  };
  const stop = line.hear((word) => {
    if (word.t === 'ask' && !lent) {
      const handed = lend();
      if (!handed) return line.send({ t: 'over', id: word.id });
      lent = { id: word.id, timer: setTimeout(() => settle(back), ARRIVED_MS) };
      line.send({ t: 'run', id: word.id, handed });
    } else if (lent?.id === word.id) {
      if (word.t === 'got') settle(gone);
      if (word.t === 'cannot') settle(back);
    }
  });
  return () => {
    if (lent) clearTimeout(lent.timer);
    stop();
  };
}

export type Taken =
  | { ok: true; letGo: () => void }
  /** `over`: it has ended. `free`: no page hosts it now. `no-room`: this
   *  tab could not keep it. `no-answer`: the page that hosts it did not give
   *  it up, and still has it. */
  | { ok: false; why: 'over' | 'free' | 'no-room' | 'no-answer' };

/** The other page's side: ask for the run, `keep` it in this tab, hold it. */
export async function takeRun(locks: NameLocks, name: string, line: Line, id: string, keep: (handed: Handed) => boolean | Promise<boolean>): Promise<Taken> {
  const free = await holdRun(locks, name, 0);
  if (free) {
    free();
    return { ok: false, why: 'free' };
  }
  const answer = await new Promise<Word | null>((resolve) => {
    const done = (word: Word | null) => {
      clearTimeout(timer);
      stop();
      resolve(word);
    };
    const timer = setTimeout(() => done(null), ANSWER_MS);
    const stop = line.hear((word) => {
      if (word.id === id && (word.t === 'run' || word.t === 'over')) done(word);
    });
    line.send({ t: 'ask', id });
  });
  if (answer?.t === 'over') return { ok: false, why: 'over' };
  if (answer?.t !== 'run') return { ok: false, why: 'no-answer' };
  if (!(await keep(answer.handed))) {
    line.send({ t: 'cannot', id });
    return { ok: false, why: 'no-room' };
  }
  line.send({ t: 'got', id });
  const letGo = await holdRun(locks, name, ANSWER_MS);
  return letGo ? { ok: true, letGo } : { ok: false, why: 'no-answer' };
}
