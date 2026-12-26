'use client';

import { useEffect, useState } from 'react';
import {
  kindsFree,
  MOST_HEADING,
  MOST_HEADINGS,
  MOST_SAID_WORDS,
  MOST_UNDER_HEADING,
  newStepId,
  said,
  saidWaitedFor,
  steps,
  stepWaitedFor,
  withHeading,
  withHeadingKind,
  withHeadingWords,
  withOffered,
  withoutHeading,
  withoutLoose,
  withoutSaid,
  withoutStep,
  withSaid,
  withSaidWords,
  withStep,
  type BroughtSaid,
  type Draft,
  type Heading,
  type SaidKind,
  type Topic,
} from '@/lib/rules/case';
import { SectionCard } from './sections/SectionHead';

/** A field the format does not take empty, said where the field is. */
function Needs({ what }: { what: string }) {
  return (
    <span className="mt-1 block text-xs text-warn" data-needs-words>
      {what}
    </span>
  );
}

/** Said where a new thing cannot be named because the case's library items cannot be read. */
function Waits({ what }: { what: string }) {
  return (
    <p className="text-xs text-warn" role="status" data-add-waits>
      The library items this case names cannot be read, so {what} cannot be added yet. Put right what “Do they run” says of the
      library; what you have typed here is kept.
    </p>
  );
}

/**
 * The learner-station form's card for the steps a learner reports with one
 * press: the case's own, each with its words, and those a library item
 * brings, which are shown and left alone.
 *
 * The form ships empty: no step and no example of one is written here, in
 * a placeholder or anywhere else. Every edit is one of the functions in
 * `src/lib/rules/case/said.ts`, made to `draft` and handed to `onChange`.
 * `brought` is what the case's library items bring (`broughtSaid`): it does
 * not change as a step is typed, so the list stays put while one is half
 * written and the case whole cannot be read.
 */
export function StepsCard({ draft, brought, onChange }: { draft: Draft; brought: BroughtSaid | undefined; onChange: (draft: Draft) => void }) {
  const { readable, steps: listed } = steps(draft, brought);
  const [label, setLabel] = useState('');
  const known = brought !== undefined;
  const add = () => {
    const id = newStepId(label, draft, brought);
    if (id === null || !readable || label.trim() === '') return;
    onChange(withStep(draft, id, label.trim()));
    setLabel('');
  };

  return (
    <SectionCard
      title="Steps learners report"
      hint="What learners report with one press at the station, in the order the station shows them. A step’s words are its button, and how the log names it."
    >
      {!readable && (
        <p className="text-sm text-warn" role="status" data-steps-unreadable>
          This case’s steps are written in the case file in a way this form does not read. They are left exactly as they are; change
          them under “Advanced: the case file”.
        </p>
      )}
      {listed.length === 0 ? (
        readable && (
          <p className="text-sm text-ink-2" data-testid="no-steps">
            {known ? 'This case has no steps yet.' : 'This case has no steps of its own yet.'}
          </p>
        )
      ) : (
        <ul className="space-y-2" data-testid="steps">
          {listed.map((step) =>
            !step.mine ? (
              <li key={step.id} className="rounded-ctl bg-panel-2 p-3" data-step={step.id} data-mine="false">
                <p className="text-sm font-semibold text-ink">{step.label}</p>
                <p className="text-xs text-muted">From the library</p>
              </li>
            ) : step.written ? (
              <li key={step.id} className="rounded-ctl bg-panel-2 p-3" data-step={step.id} data-mine="true" data-step-written>
                <p className="text-sm text-ink-2">
                  The step <code className="font-mono text-ink">{step.id}</code> is written in the case file in a way this form does not
                  read. It is left exactly as it is.
                </p>
              </li>
            ) : (
              <li key={step.id} className="space-y-1 rounded-ctl bg-panel-2 p-3" data-step={step.id} data-mine="true">
                <div className="flex flex-wrap items-start gap-2">
                  <label className="block min-w-0 flex-1 text-xs text-ink-2">
                    The step
                    <input
                      className="input mt-1"
                      data-field="label"
                      value={step.label}
                      maxLength={MOST_SAID_WORDS}
                      aria-invalid={step.label.trim() === ''}
                      onChange={(e) => onChange(withStep(draft, step.id, e.target.value))}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => onChange(withoutStep(draft, step.id))}
                    aria-label={`Remove the step: ${step.label}`}
                  >
                    Remove
                  </button>
                </div>
                {step.label.trim() === '' && <Needs what="The step needs its words before the rules can run." />}
                {step.inPlaceOf !== undefined && (
                  <p className="text-xs text-warn" data-in-place-of>
                    This stands in place of the library’s step “{step.inPlaceOf}”. Remove this one to have the library’s back.
                  </p>
                )}
                {stepWaitedFor(draft, step.id, brought) && (
                  <p className="text-xs text-ink-2" data-waited-for>
                    Something in this case waits for this step to be reported. Removing it stops the rules running until that is
                    changed.
                  </p>
                )}
              </li>
            ),
          )}
        </ul>
      )}

      {readable && (
        <form
          className="space-y-2 rounded-ctl bg-panel-2 p-3"
          data-testid="add-step"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <p className="label">Add a step</p>
          <label className="block text-xs text-ink-2">
            The step, as its button reads
            <input className="input mt-1" value={label} maxLength={MOST_SAID_WORDS} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <button type="submit" className="btn-secondary btn-sm" disabled={!known || label.trim() === ''}>
            Add the step
          </button>
          {!known && <Waits what="a new step" />}
        </form>
      )}
    </SectionCard>
  );
}

/** How a kind of statement is named to an author, and how a rule that waits for one reads it. */
const KINDS: Record<SaidKind, { name: string; read: string }> = {
  recognise: { name: 'Naming the problem', read: 'recognised' },
  differential: { name: 'What it could be', read: 'considered' },
  plan: { name: 'The plan', read: 'planned' },
  reassess: { name: 'Looking again', read: 'reassessed' },
};

/** What tells one of the case's own headings from the others between draws: its kind, which a station has once. */
const keysOf = (headings: Heading[]): string[] => {
  const seen = new Set<string>();
  return headings.map((heading) => {
    const key = heading.readable && heading.kind !== undefined && !seen.has(heading.kind) ? heading.kind : `at-${heading.at}`;
    seen.add(key);
    return key;
  });
};

/**
 * The learner-station form's card for call-outs: what learners can say that
 * the case looks for. A station shows them under headings, one for each
 * kind of statement; under each is a list of things to say, and what is
 * logged is the heading and the thing said.
 *
 * It ships empty, like the rest of the form: no heading, no thing to say,
 * no kind picked. The library items' headings are shown and left alone; a
 * case adds headings of the kinds they leave. Every edit is one of the
 * functions in `src/lib/rules/case/said.ts`.
 */
export function SaidCard({ draft, brought, onChange }: { draft: Draft; brought: BroughtSaid | undefined; onChange: (draft: Draft) => void }) {
  const shown = said(draft, brought);
  const known = brought !== undefined;
  const mine = shown.headings.filter((heading) => heading.mine);
  const keys = keysOf(mine);
  const free = kindsFree(draft, brought);
  // What is typed for a new thing under each of the case's headings, by the heading's key.
  const [typed, setTyped] = useState<Record<string, string>>({});
  // What was typed under a heading goes with the heading: one that is gone (removed here, or by an undo or the
  // case file) takes it along, so it never turns up under another heading that later has the same kind.
  const there = keys.join('|');
  useEffect(() => {
    const live = new Set(there === '' ? [] : there.split('|'));
    setTyped((had) => (Object.keys(had).every((key) => live.has(key)) ? had : Object.fromEntries(Object.entries(had).filter(([key]) => live.has(key)))));
  }, [there]);
  const [kind, setKind] = useState<SaidKind | ''>('');
  const [heading, setHeading] = useState('');
  const [first, setFirst] = useState('');
  // A kind picked for a new heading and since taken is no longer the pick.
  const picked = kind !== '' && free.includes(kind) ? kind : '';
  const room = shown.readable && mine.length < MOST_HEADINGS && free.length > 0;

  const addHeading = () => {
    if (picked === '' || heading.trim() === '' || first.trim() === '') return;
    const next = withHeading(draft, brought, picked, heading, first);
    if (next === draft) return;
    onChange(next);
    setKind('');
    setHeading('');
    setFirst('');
  };

  /** Every thing to say the case has words for, its own or a library item's, to offer under another heading. */
  const all: Topic[] = [];
  for (const group of shown.headings) for (const topic of group.topics) if (topic.known && !all.some((t) => t.id === topic.id)) all.push(topic);
  for (const topic of shown.loose) all.push(topic);

  return (
    <SectionCard
      title="Call-outs: what learners can say"
      hint="What learners can say at the station that the case looks for. The station shows a heading for each kind of statement, with the things to say under it; the log reads the heading, then the thing said. A kind has one heading."
    >
      {!shown.readable && (
        <p className="text-sm text-warn" role="status" data-said-unreadable>
          What this case writes for learners to say is in the case file in a way this form does not read. It is left exactly as it
          is; change it under “Advanced: the case file”.
        </p>
      )}
      {shown.headings.length === 0 && shown.readable && (
        <p className="text-sm text-ink-2" data-testid="no-said">
          {known ? 'This case has nothing for learners to say yet.' : 'This case has nothing of its own for learners to say yet.'}
        </p>
      )}
      {shown.headings.length > 0 && (
        <ul className="space-y-2" data-testid="said">
          {shown.headings.map((group, index) => {
            if (!group.mine) {
              return (
                <li key={`library-${index}`} className="rounded-ctl bg-panel-2 p-3" data-heading-kind={group.kind} data-mine="false">
                  <p className="text-sm font-semibold text-ink">{group.heading}</p>
                  <p className="text-xs text-ink-2">{group.topics.map((topic) => topic.label || topic.id).join(' · ')}</p>
                  <p className="text-xs text-muted">
                    {group.kind ? `${KINDS[group.kind].name} · ` : ''}From the library
                  </p>
                </li>
              );
            }
            const key = keys[mine.indexOf(group)];
            if (!group.readable || group.kind === undefined || group.at === undefined || !shown.readable) {
              return (
                <li key={key} className="rounded-ctl bg-panel-2 p-3" data-heading-at={group.at} data-mine="true" data-heading-written>
                  <p className="text-sm text-ink-2">
                    {group.heading !== '' ? `The heading “${group.heading}”` : 'A heading'} is written in the case file in a way this
                    form does not read. It is left exactly as it is.
                  </p>
                </li>
              );
            }
            return (
              <OwnHeading
                key={key}
                group={group}
                at={group.at}
                kind={group.kind}
                draft={draft}
                brought={brought}
                all={all}
                typed={typed[key] ?? ''}
                onTyped={(words) => setTyped((had) => ({ ...had, [key]: words }))}
                onKind={(to) => {
                  const next = withHeadingKind(draft, brought, group.at!, to);
                  if (next === draft) return;
                  // What was typed under this heading goes with it to its new kind.
                  setTyped(({ [key]: words, ...rest }) => (words === undefined ? rest : { ...rest, [to]: words }));
                  onChange(next);
                }}
                onChange={onChange}
              />
            );
          })}
        </ul>
      )}

      {shown.loose.length > 0 && shown.readable && (
        <div className="space-y-1 rounded-ctl bg-panel-2 p-3" data-said-loose>
          <p className="label">Written in this case and under no heading</p>
          <p className="text-xs text-ink-2">
            Learners are not offered these. Offer one under a heading of this case’s above, or take its words out.
          </p>
          <ul className="space-y-1">
            {shown.loose.map((topic) => (
              <li key={topic.id} className="flex flex-wrap items-center gap-2 text-sm text-ink" data-loose={topic.id}>
                <span className="min-w-0 flex-1">{topic.written ? <code className="font-mono">{topic.id}</code> : topic.label || topic.id}</span>
                {saidWaitedFor(draft, topic.id) && (
                  <span className="text-xs text-ink-2" data-waited-for>
                    Something in this case waits for it.
                  </span>
                )}
                {!topic.written && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => onChange(withoutLoose(draft, brought, topic.id))}
                    aria-label={`Take out the words: ${topic.label}`}
                  >
                    Take out
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {shown.readable &&
        (room ? (
          <form
            className="space-y-2 rounded-ctl bg-panel-2 p-3"
            data-testid="add-heading"
            onSubmit={(e) => {
              e.preventDefault();
              addHeading();
            }}
          >
            <p className="label">Add a heading</p>
            <label className="block text-xs text-ink-2">
              What kind of statement it is
              <select className="input mt-1 w-auto max-w-[18rem] py-1.5 text-xs" data-field="kind" value={picked} onChange={(e) => setKind(e.target.value as SaidKind | '')}>
                <option value="">Pick one…</option>
                {free.map((k) => (
                  <option key={k} value={k}>
                    {KINDS[k].name} (a rule reads it as {KINDS[k].read})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-ink-2">
              The heading, read as the start of the sentence
              <input className="input mt-1" data-field="heading" value={heading} maxLength={MOST_HEADING} onChange={(e) => setHeading(e.target.value)} />
            </label>
            <label className="block text-xs text-ink-2">
              The first thing to say under it
              <input className="input mt-1" data-field="first" value={first} maxLength={MOST_SAID_WORDS} onChange={(e) => setFirst(e.target.value)} />
            </label>
            <button type="submit" className="btn-secondary btn-sm" disabled={!known || picked === '' || heading.trim() === '' || first.trim() === ''}>
              Add the heading
            </button>
            {!known && <Waits what="a new heading" />}
          </form>
        ) : (
          <p className="text-xs text-ink-2" data-said-full>
            Every kind of statement has its heading, so there is no other heading to add.
          </p>
        ))}
    </SectionCard>
  );
}

/** One of the case's own headings, with everything about it that can be changed. */
function OwnHeading({
  group,
  at,
  kind,
  draft,
  brought,
  all,
  typed,
  onTyped,
  onKind,
  onChange,
}: {
  group: Heading;
  at: number;
  kind: SaidKind;
  draft: Draft;
  brought: BroughtSaid | undefined;
  all: Topic[];
  typed: string;
  onTyped: (words: string) => void;
  onKind: (to: SaidKind) => void;
  onChange: (draft: Draft) => void;
}) {
  const known = brought !== undefined;
  const kinds = [kind, ...kindsFree(draft, brought, at).filter((k) => k !== kind)];
  const full = group.topics.length >= MOST_UNDER_HEADING;
  const others = all.filter((topic) => !group.topics.some((t) => t.id === topic.id));
  const name = group.heading.trim() === '' ? 'this heading' : `“${group.heading}”`;
  const add = () => {
    if (typed.trim() === '') return;
    const next = withSaid(draft, brought, at, typed);
    if (next === draft) return;
    onChange(next);
    onTyped('');
  };

  return (
    <li className="space-y-2 rounded-ctl bg-panel-2 p-3" data-heading-kind={kind} data-heading-at={at} data-mine="true">
      <div className="flex flex-wrap items-start gap-2">
        <label className="block min-w-0 flex-1 text-xs text-ink-2">
          The heading
          <input
            className="input mt-1"
            data-field="heading"
            value={group.heading}
            maxLength={MOST_HEADING}
            aria-invalid={group.heading.trim() === ''}
            onChange={(e) => onChange(withHeadingWords(draft, at, e.target.value))}
          />
        </label>
        <label className="block text-xs text-ink-2">
          Kind of statement
          <select className="input mt-1 w-auto max-w-[16rem] py-1.5 text-xs" data-field="kind" value={kind} onChange={(e) => onKind(e.target.value as SaidKind)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {KINDS[k].name} (a rule reads it as {KINDS[k].read})
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-ghost btn-sm" onClick={() => onChange(withoutHeading(draft, brought, at))} aria-label={`Remove the heading ${name} and what is under it`}>
          Remove the heading
        </button>
      </div>
      {group.heading.trim() === '' && <Needs what="The heading needs its words before the rules can run." />}
      {group.topics.length === 0 && <Needs what="A heading needs at least one thing to say under it before the rules can run." />}

      <ul className="space-y-1.5" data-said-under>
        {group.topics.map((topic) => {
          const last = group.topics.length <= 1;
          const waited = saidWaitedFor(draft, topic.id, kind);
          return (
            <li key={topic.id} className="space-y-1 border-t border-line pt-2" data-said={topic.id} data-mine={topic.mine ? 'true' : 'false'}>
              <div className="flex flex-wrap items-start gap-2">
                {topic.mine && !topic.written ? (
                  <label className="block min-w-0 flex-1 text-xs text-ink-2">
                    A thing to say
                    <input
                      className="input mt-1"
                      data-field="words"
                      value={topic.label}
                      maxLength={MOST_SAID_WORDS}
                      aria-invalid={topic.label.trim() === ''}
                      onChange={(e) => onChange(withSaidWords(draft, topic.id, e.target.value))}
                    />
                  </label>
                ) : (
                  <p className="min-w-0 flex-1 text-sm text-ink">
                    {topic.written ? (
                      <>
                        <code className="font-mono">{topic.id}</code>
                        <span className="block text-xs text-ink-2">Its words are written in the case file in a way this form does not read, and are left as they are.</span>
                      </>
                    ) : topic.known ? (
                      <>
                        {topic.label}
                        <span className="block text-xs text-muted">Its words are the library’s</span>
                      </>
                    ) : (
                      <>
                        <code className="font-mono">{topic.id}</code>
                        <span className="block text-xs text-warn" data-said-unknown>
                          Neither this case nor its library has words for this, so the rules do not run. Take it off, or write its
                          words in the case file.
                        </span>
                      </>
                    )}
                  </p>
                )}
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={last}
                  onClick={() => onChange(withoutSaid(draft, brought, at, topic.id))}
                  aria-label={`Remove from ${name}: ${topic.label || topic.id}`}
                >
                  Remove
                </button>
              </div>
              {topic.mine && !topic.written && topic.label.trim() === '' && <Needs what="A thing to say needs its words before the rules can run." />}
              {topic.inPlaceOf !== undefined && (
                <p className="text-xs text-warn" data-in-place-of>
                  These words stand in place of the library’s “{topic.inPlaceOf}” wherever it is offered.
                </p>
              )}
              {waited && (
                <p className="text-xs text-ink-2" data-waited-for>
                  Something in this case waits for this to be said. Taken off, that is never met, or the rules stop running until it is
                  changed.
                </p>
              )}
              {last && (
                <p className="text-xs text-ink-2" data-said-last>
                  A heading keeps at least one thing to say. To take this off, remove the heading.
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {full ? (
        <p className="text-xs text-ink-2" data-said-most>
          A heading holds {MOST_UNDER_HEADING} things to say and no more.
        </p>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2 border-t border-line pt-2"
          data-add-said
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <label className="block min-w-0 flex-1 text-xs text-ink-2">
            Add a thing to say under {name}
            <input className="input mt-1" data-field="new-words" value={typed} maxLength={MOST_SAID_WORDS} onChange={(e) => onTyped(e.target.value)} />
          </label>
          <button type="submit" className="btn-secondary btn-sm" disabled={!known || typed.trim() === ''}>
            Add it
          </button>
          {others.length > 0 && (
            <select
              className="input w-auto max-w-[16rem] py-1.5 text-xs"
              aria-label={`Offer under ${name} something this case already has words for`}
              data-field="offer"
              value=""
              onChange={(e) => {
                if (e.target.value !== '') onChange(withOffered(draft, brought, at, e.target.value));
              }}
            >
              <option value="">Or offer one the case already has…</option>
              {others.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.label || topic.id}
                </option>
              ))}
            </select>
          )}
          {!known && <Waits what="a new thing to say" />}
        </form>
      )}
    </li>
  );
}
