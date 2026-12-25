'use client';

import { useRef, useState } from 'react';
import type { Scenario } from '@/lib/engine/types';
import {
  describe,
  MOST_OTHER_ANSWERS,
  newQuestionId,
  questions,
  speakers,
  waitedFor,
  withAnswer,
  withoutAnswer,
  withoutQuestion,
  withQuestion,
  withSpeaker,
  type Brought,
  type CaseFile,
  type Choice,
  type Draft,
  type Question,
  type Speaker,
} from '@/lib/rules/case';
import { SectionCard } from './sections/SectionHead';

/** The longest a question or an answer can be (the format's `words`). */
const MOST_WORDS = 400;

/**
 * The learner-station form's card for what learners can ask and what they
 * are told: the case's own questions, each with its answer and who gives
 * it, and those a library item brings, which are shown and left alone.
 *
 * The form ships empty: no question, no answer and no example of either is
 * written here, in a placeholder or anywhere else. Every edit is one of the
 * functions in `src/lib/rules/case/findings.ts`, made to `draft` and handed
 * to `onChange`. `brought` is what the case's library items bring
 * (`broughtBy`): it does not change as a question is typed, so the list
 * stays put while one is half written and the case whole cannot be read.
 * `file` is the case whole when it stands, used only to say a condition in
 * words; the last one that stood is kept for that.
 */
export function QuestionsCard({
  scenario,
  draft,
  brought,
  file,
  offered,
  onChange,
}: {
  scenario: Scenario;
  draft: Draft;
  brought: Brought | undefined;
  file: CaseFile | undefined;
  /** What an answer can wait on: the form's simple criteria. */
  offered: Choice[];
  onChange: (draft: Draft) => void;
}) {
  const asked = questions(draft, brought);
  const who = speakers(draft, brought, scenario);
  // A condition is said in the words of the case whole: the last that could be read.
  const read = useRef(file);
  if (file) read.current = file;
  const words = file ?? read.current;
  const [label, setLabel] = useState('');
  const [tell, setTell] = useState('');

  // While what the library brings is not known, a new question is not
  // named: it could take the place of one of the library's. What is typed stays.
  const readable = brought !== undefined;
  const add = () => {
    const id = newQuestionId(label, draft, brought);
    if (id === null) return;
    onChange(withQuestion(draft, id, { label: label.trim(), tell: tell.trim() }));
    setLabel('');
    setTell('');
  };

  /** Give an answer to someone: one of the scenario's cast is written into the case's first. */
  const speakerPicked = (picked: string): { draft: Draft; speaker: string | undefined } => {
    if (picked === '') return { draft, speaker: undefined };
    const person = who.find((s) => s.id === picked);
    return { draft: person?.fromScene ? withSpeaker(draft, person) : draft, speaker: picked };
  };

  return (
    <SectionCard
      title="Questions and answers"
      hint="What learners can ask for at the station, and what they are told, in the order the station shows them. An answer with nobody named is shown as an answer; with someone named it is shown and logged as that person’s line, under their name, which learners see."
    >
      {asked.length === 0 ? (
        <p className="text-sm text-ink-2" data-testid="no-questions">
          {readable ? 'This case has no questions yet.' : 'This case has no questions of its own yet.'}
        </p>
      ) : (
        <ul className="space-y-2" data-testid="questions">
          {asked.map((question) =>
            question.mine ? (
              <OwnQuestion
                key={question.id}
                question={question}
                who={who}
                file={words}
                scenario={scenario}
                waitedFor={waitedFor(draft, question.id, brought)}
                offered={offered}
                onLabel={(to) => onChange(withQuestion(draft, question.id, { label: to }))}
                onTell={(to) => onChange(withQuestion(draft, question.id, { tell: to }))}
                onSpeaker={(picked) => {
                  const { draft: named, speaker } = speakerPicked(picked);
                  onChange(withQuestion(named, question.id, { speaker }));
                }}
                onRemove={() => onChange(withoutQuestion(draft, question.id))}
                onOther={(criterion) => onChange(withAnswer(draft, question.id, undefined, { when: criterion }))}
                onOtherTell={(at, to) => onChange(withAnswer(draft, question.id, at, { tell: to }))}
                onOtherSpeaker={(at, picked) => {
                  const { draft: named, speaker } = speakerPicked(picked);
                  onChange(withAnswer(named, question.id, at, { speaker }));
                }}
                onOtherRemove={(at) => onChange(withoutAnswer(draft, question.id, at))}
              />
            ) : (
              <li key={question.id} className="rounded-ctl bg-panel-2 p-3" data-question={question.id} data-mine="false">
                <p className="text-sm font-semibold text-ink">{question.label}</p>
                <p className="text-xs text-ink-2">
                  {nameOf(who, question.speaker) ? `${nameOf(who, question.speaker)} says: ` : 'Told: '}
                  {question.tell}
                </p>
                {question.instead.length > 0 && (
                  <p className="text-xs text-ink-2">
                    And {question.instead.length === 1 ? 'one other answer' : `${question.instead.length} other answers`} while
                    something is so.
                  </p>
                )}
                <p className="text-xs text-muted">From the library</p>
              </li>
            ),
          )}
        </ul>
      )}

      <form
        className="space-y-2 rounded-ctl bg-panel-2 p-3"
        data-testid="add-question"
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim() !== '' && tell.trim() !== '') add();
        }}
      >
        <p className="label">Add a question</p>
        <label className="block text-xs text-ink-2">
          The question, as its button reads
          <input className="input mt-1" value={label} maxLength={MOST_WORDS} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="block text-xs text-ink-2">
          What learners are told
          <textarea className="input mt-1 min-h-[4rem]" value={tell} maxLength={MOST_WORDS} onChange={(e) => setTell(e.target.value)} />
        </label>
        <button type="submit" className="btn-secondary btn-sm" disabled={!readable || label.trim() === '' || tell.trim() === ''}>
          Add the question
        </button>
        {!readable && (
          <p className="text-xs text-warn" role="status" data-testid="add-question-waits">
            The library items this case names cannot be read, so a new question cannot be added yet. Put right what “Do they
            run” says of the library; what you have typed here is kept.
          </p>
        )}
      </form>
    </SectionCard>
  );
}

const nameOf = (who: Speaker[], id: string | undefined) => (id === undefined ? undefined : (who.find((s) => s.id === id)?.name ?? id));

/** One of the case's own questions, with everything about it that can be changed. */
function OwnQuestion({
  question,
  who,
  file,
  scenario,
  waitedFor: waited,
  offered,
  onLabel,
  onTell,
  onSpeaker,
  onRemove,
  onOther,
  onOtherTell,
  onOtherSpeaker,
  onOtherRemove,
}: {
  question: Question;
  who: Speaker[];
  file: CaseFile | undefined;
  scenario: Scenario;
  /** Something in the case waits for this question to be asked. */
  waitedFor: boolean;
  offered: Choice[];
  onLabel: (to: string) => void;
  onTell: (to: string) => void;
  onSpeaker: (picked: string) => void;
  onRemove: () => void;
  onOther: (criterion: Choice['criterion']) => void;
  onOtherTell: (at: number, to: string) => void;
  onOtherSpeaker: (at: number, picked: string) => void;
  onOtherRemove: (at: number) => void;
}) {
  return (
    <li className="space-y-2 rounded-ctl bg-panel-2 p-3" data-question={question.id} data-mine="true">
      <div className="flex flex-wrap items-start gap-2">
        <label className="block min-w-0 flex-1 text-xs text-ink-2">
          The question
          <input
            className="input mt-1"
            data-field="label"
            value={question.label}
            maxLength={MOST_WORDS}
            aria-invalid={question.label.trim() === ''}
            onChange={(e) => onLabel(e.target.value)}
          />
        </label>
        <button type="button" className="btn-ghost btn-sm" onClick={onRemove} aria-label={`Remove the question: ${question.label}`}>
          Remove
        </button>
      </div>
      {question.label.trim() === '' && <Needs what="The question needs its words before the rules can run." />}
      {question.inPlaceOf !== undefined && (
        <p className="text-xs text-warn" data-in-place-of>
          This stands in place of the library’s question “{question.inPlaceOf}”, which learners are not offered while this one is
          here. Remove this one to have the library’s back.
        </p>
      )}
      {waited && (
        <p className="text-xs text-ink-2" data-waited-for>
          Something in this case waits for this question to be asked. Removing it stops the rules running until that is changed.
        </p>
      )}
      <Answer
        heading="What learners are told"
        tell={question.tell}
        speaker={question.speaker}
        who={who}
        onTell={onTell}
        onSpeaker={onSpeaker}
      />
      {question.instead.map((other, at) => (
        <div key={at} className="space-y-1 border-t border-line pt-2" data-other-answer={at}>
          <div className="flex flex-wrap items-start gap-2">
            <p className="min-w-0 flex-1 text-xs text-ink-2">
              {at === 0 ? 'Told instead while' : 'Or, when that is not so, while'}{' '}
              <span className="font-semibold text-ink">
                {other.when && file ? describe(other.when, file, scenario) : 'something written in the case file is so'}
              </span>
            </p>
            <button type="button" className="btn-ghost btn-sm" onClick={() => onOtherRemove(at)}>
              Remove this answer
            </button>
          </div>
          <Answer
            heading="What learners are told then"
            tell={other.tell}
            speaker={other.speaker}
            who={who}
            onTell={(to) => onOtherTell(at, to)}
            onSpeaker={(picked) => onOtherSpeaker(at, picked)}
          />
        </div>
      ))}
      {question.instead.length < MOST_OTHER_ANSWERS && (
        <select
          className="input w-auto max-w-[18rem] py-1.5 text-xs"
          aria-label="Add another answer, told while"
          value=""
          disabled={offered.length === 0}
          onChange={(e) => {
            const picked = offered[Number(e.target.value)];
            if (e.target.value !== '' && picked) onOther(picked.criterion);
          }}
        >
          <option value="">{offered.length === 0 ? 'Finish what is unfinished first' : 'Add another answer, told while…'}</option>
          {[...new Set(offered.map((choice) => choice.group))].map((group) => (
            <optgroup key={group} label={group}>
              {offered.map((choice, index) =>
                choice.group === group ? (
                  <option key={index} value={index}>
                    {choice.label}
                  </option>
                ) : null,
              )}
            </optgroup>
          ))}
        </select>
      )}
    </li>
  );
}

/** A field the format does not take empty, said where the field is. */
function Needs({ what }: { what: string }) {
  return (
    <span className="mt-1 block text-xs text-warn" data-needs-words>
      {what}
    </span>
  );
}

/** The words of one answer and who gives it. */
function Answer({
  heading,
  tell,
  speaker,
  who,
  onTell,
  onSpeaker,
}: {
  heading: string;
  tell: string;
  speaker: string | undefined;
  who: Speaker[];
  onTell: (to: string) => void;
  onSpeaker: (picked: string) => void;
}) {
  // Someone an answer names who is in nobody's cast is still shown, so that it can be seen and changed.
  const unknown = speaker !== undefined && !who.some((s) => s.id === speaker);
  return (
    <div className="flex flex-wrap items-start gap-2">
      <label className="block min-w-0 flex-1 text-xs text-ink-2">
        {heading}
        <textarea
          className="input mt-1 min-h-[3.5rem]"
          data-field="tell"
          value={tell}
          maxLength={MOST_WORDS}
          aria-invalid={tell.trim() === ''}
          onChange={(e) => onTell(e.target.value)}
        />
        {tell.trim() === '' && <Needs what="An answer needs its words before the rules can run." />}
      </label>
      <label className="block text-xs text-ink-2">
        Who answers
        <select className="input mt-1 w-auto max-w-[14rem] py-1.5 text-xs" value={speaker ?? ''} onChange={(e) => onSpeaker(e.target.value)}>
          <option value="">Nobody named</option>
          {unknown && <option value={speaker}>{speaker} (not in this case’s cast)</option>}
          {who.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
              {person.fromScene ? ' (from the scenario’s cast)' : ''}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
