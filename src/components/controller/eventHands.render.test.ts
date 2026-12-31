import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimulationEngine } from '@/lib/engine/engine';
import { NO_STANDING, type EventStanding } from '@/lib/engine/flow';
import type { Scenario } from '@/lib/engine/types';
import { useControllerStore } from '@/lib/store/controllerStore';
import bundled from '@/scenarios/induction-hypotension.json';
import { FlowPanel } from './FlowPanel';
import { nextEventOf, nowViewOf } from './nextEvent';
import { NextBar } from './NextBar';
import { RunSheet } from './RunSheet';
import { ScriptLine } from './ScriptPanel';

/**
 * What the instructor's screens print of an event the patient will not
 * take, drawn with the real parts. Such a row keeps its name, its word
 * ("In the patient") and the learner actions to mark. It prints nothing
 * its author wrote about firing it or what it would set, no promise of a
 * note in the log (the session refuses it before it logs anything), and no
 * "Not fired" at the end. An event that only writes to the log, and an
 * instructor's own event, read as they always have.
 *
 * Found by the independent review, with a host's list of refused events.
 * The standing here is made up for the test: this app ships no patient
 * that computes its own numbers.
 */
const scenario = bundled as unknown as Scenario;
const REFUSED = 'worsening-hypotension';
/** With a learner action to mark on it, as a host's case has on such rows. */
const ACTION = scenario.expectedActions.find((a) => a.id === 'recognize-hypotension')!;
const refused = { ...scenario.events.find((e) => e.id === REFUSED)!, actionIds: [ACTION.id] };
const LOG_ONLY = { id: 'note-only', label: 'A note for the record', category: 'other' as const, effects: [], description: 'Written to the log and nothing else.' };
const played: Scenario = { ...scenario, events: [...scenario.events.map((e) => (e.id === REFUSED ? refused : e)), LOG_ONLY] };

const initial = useControllerStore.getInitialState();
const before = { ...initial };
afterEach(() => void Object.assign(initial, before));

/** The store as a server render reads it: a running session with this standing. */
function running(events: EventStanding, status: 'running' | 'ended' = 'running') {
  const engine = new SimulationEngine(played, 'TEST', { autoEvents: false });
  Object.assign(initial, {
    engine,
    snapshot: { ...engine.snapshot(), status },
    rules: { level: 'manual', byHand: false, suggestions: [], spoken: [], endedBy: null, events },
  });
}
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});
const draw = <P extends object>(part: ComponentType<P>, props: P) => {
  const errors = quiet();
  const html = renderToStaticMarkup(createElement(part, props));
  errors.mockRestore();
  return html;
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (html: string, from: string, to: string) => (html.split(from)[1] ?? '').split(to)[0];

const PATIENT: EventStanding = { ...NO_STANDING, refused: [REFUSED], computed: ['sbp', 'dbp', 'hr', 'spo2'] };
/** What must never be read on that row: its author's note, a number it would set, a promise of a log line. */
const NEVER = [refused.description!, '58/32', '58', 'note in the log', 'Not fired', 'Fire now', 'Fire'];
const scriptLine = (standing: EventStanding | undefined, onFire?: (id: string) => void, eventId = REFUSED) =>
  draw(ScriptLine, {
    cue: { id: 'line', kind: 'sim' as const, text: '', eventId },
    event: played.events.find((e) => e.id === eventId),
    fired: false,
    ticked: false,
    onTick: () => {},
    onFire,
    standing,
  });

describe('a row for a change the patient works out itself', () => {
  it('has something to leave out: the event’s own description tells the instructor to fire it', () => {
    expect(refused.description).toBeTruthy();
  });

  it('on the event list: its name and its word, its actions to mark, and none of the rest, as a title either', () => {
    running(PATIENT);
    const html = draw(FlowPanel, {});
    const card = cut(html, `data-flow-card="${REFUSED}"`, 'data-flow-card=');
    expect(text(`<div ${card}`)).toContain(refused.label);
    expect(card).toContain('data-hand="patient"');
    for (const never of NEVER) expect(text(`<div ${card}`)).not.toContain(never);
    expect(card).not.toContain(refused.description!);
    expect(card).not.toMatch(/data-fire-now|Make [^"]* the next event/);
  });

  it.each(['running', 'ended'] as const)('on the run sheet while the session is %s: no monitor line, no description, no "Not fired"', (status) => {
    running(PATIENT, status);
    const html = draw(RunSheet, { ticked: new Set<string>(), onTick: () => {} });
    const row = cut(html, `data-sheet-row="${REFUSED}"`, 'data-sheet-row=');
    expect(text(`<li ${row}`)).toContain(refused.label);
    // The learner action it carries is still there to read and mark.
    expect(text(`<li ${row}`)).toContain(ACTION.label.split(' (')[0]);
    expect(row).toContain('data-hand="patient"');
    for (const never of NEVER) expect(text(`<li ${row}`)).not.toContain(never);
    expect(row).not.toContain('data-fire-now');
  });

  it('in the script, before and after the end: the event to read, with no promise and no verdict', () => {
    for (const onFire of [() => {}, undefined]) {
      const html = scriptLine(PATIENT, onFire);
      expect(text(html)).toContain(refused.label);
      expect(html).toContain('data-hand="patient"');
      expect(html).not.toContain('data-script-fire');
      for (const never of NEVER) expect(text(html)).not.toContain(never);
    }
  });
});

describe('what is not the patient’s reads as it always has', () => {
  it('an event that only writes to the log still says so, and is fired', () => {
    running(PATIENT);
    const html = scriptLine(PATIENT, () => {}, LOG_ONLY.id);
    expect(html).toContain(`data-script-fire="${LOG_ONLY.id}"`);
    expect(text(html)).toContain('No change to the monitor (a note in the log)');
    const card = cut(draw(FlowPanel, {}), `data-flow-card="${LOG_ONLY.id}"`, 'data-flow-card=');
    expect(card).toContain('data-hand="you"');
  });

  it('the same event on a patient that takes it prints what it sets, with its control', () => {
    const takes: EventStanding = { ...NO_STANDING };
    running(takes);
    const html = scriptLine(takes, () => {});
    expect(html).toContain(`data-script-fire="${REFUSED}"`);
    expect(text(html)).toContain('58/32');
    const row = cut(draw(RunSheet, { ticked: new Set<string>(), onTick: () => {} }), `data-sheet-row="${REFUSED}"`, 'data-sheet-row=');
    expect(text(`<li ${row}`)).toContain('58/32');
  });

  it('with no rules, no word is drawn and the script fires', () => {
    const html = scriptLine(undefined, () => {});
    expect(html).not.toContain('data-hand');
    expect(html).toContain(`data-script-fire="${REFUSED}"`);
  });
});

describe('the bar, while the case acts for itself', () => {
  const others = scenario.events.filter((e) => e.id !== REFUSED).map((e) => e.id);
  const phase = scenario.phases.find((p) => p.id === refused.phaseHint)!;

  it('says an instructor’s event that belongs to a later phase is a manual one, and where it belongs', () => {
    running({ ...NO_STANDING, does: 'fires', byCase: others });
    const html = draw(NextBar, { onReview: () => {} });
    expect(html).toContain(`data-next-bar="${REFUSED}"`);
    expect(html).toContain(`data-next-manual="${phase.id}"`);
    expect(text(html)).toContain(`Manual event · ${phase.label}`);
    expect(html).toContain(`data-fire="${REFUSED}"`);
  });

  it('says "Next" as before when the rules decide nothing, and on a case run by hand', () => {
    running({ ...NO_STANDING, does: 'nothing' });
    const manual = draw(NextBar, { onReview: () => {} });
    expect(manual).not.toContain('data-next-manual');
    expect(text(manual)).toContain('Next');
    Object.assign(initial, { rules: null });
    expect(draw(NextBar, { onReview: () => {} })).not.toContain('data-next-manual');
  });
});

/**
 * Where the case has its own version of an event the patient will not
 * take, the two are one row, by the link the case's author wrote
 * (`EventStanding.copies`, `drawnAs`).
 */
describe('an event the patient will not take, and the case’s own version of it', () => {
  const VERSION = { ...refused, id: 'worsening-here', description: 'The case’s own version.', effects: [] };
  const withVersion: Scenario = { ...played, events: [...played.events, VERSION] };
  const linked: EventStanding = { ...PATIENT, copies: { [VERSION.id]: REFUSED } };
  const start = (events: EventStanding) => {
    const engine = new SimulationEngine(withVersion, 'TEST', { autoEvents: false });
    Object.assign(initial, { engine, snapshot: { ...engine.snapshot(), status: 'running' }, rules: { level: 'manual', byHand: false, suggestions: [], spoken: [], endedBy: null, events } });
  };
  const count = (html: string, attr: string) => html.split(attr).length - 1;

  it('are one row on the run sheet, the version’s, with the action to mark once', () => {
    start(linked);
    const html = draw(RunSheet, { ticked: new Set<string>(), onTick: () => {} });
    expect(count(html, `data-sheet-row="${REFUSED}"`)).toBe(0);
    expect(count(html, `data-sheet-row="${VERSION.id}"`)).toBe(1);
    const row = cut(html, `data-sheet-row="${VERSION.id}"`, 'data-sheet-row=');
    expect(row).toContain('data-hand="you"');
    expect(count(html, `data-quick="${ACTION.id}"`) + count(text(html), ACTION.label.split(' (')[0])).toBeGreaterThan(0);
    // In the place the scenario's event has in the script: before the event that follows it there.
    const next = withVersion.events[withVersion.events.findIndex((e) => e.id === REFUSED) + 1].id;
    expect(html.indexOf(`data-sheet-row="${VERSION.id}"`)).toBeLessThan(html.indexOf(`data-sheet-row="${next}"`));
  });

  it('are one card in the event list', () => {
    start(linked);
    const html = draw(FlowPanel, {});
    expect(count(html, `data-flow-card="${REFUSED}"`)).toBe(0);
    expect(count(html, `data-flow-card="${VERSION.id}"`)).toBe(1);
    // Where the sheet has it, though the case's file added it last: before the event that follows the scenario's.
    const after = withVersion.events[withVersion.events.findIndex((e) => e.id === REFUSED) + 1].id;
    expect(html.indexOf(`data-flow-card="${VERSION.id}"`)).toBeLessThan(html.lastIndexOf(`data-flow-card="${after}"`));
  });

  it('are come to in that place by the bar, and by the event list’s next card, once what is before them has fired', () => {
    const engine = new SimulationEngine(withVersion, 'TEST', { autoEvents: false });
    const at = withVersion.events.findIndex((e) => e.id === REFUSED);
    const fired = withVersion.events.slice(0, at).map((e) => e.id);
    Object.assign(initial, { engine, snapshot: { ...engine.snapshot(), status: 'running', firedEventIds: fired }, rules: { level: 'manual', byHand: false, suggestions: [], spoken: [], endedBy: null, events: linked } });
    expect(nextEventOf(engine, { firedEventIds: fired }, linked)?.id).toBe(VERSION.id);
    expect(nowViewOf(engine, { firedEventIds: fired, phaseId: engine.snapshot().phaseId }, linked).next?.id).toBe(VERSION.id);
  });

  it('without the link (a case compiled before it was kept) are two, each with its own word', () => {
    start(PATIENT);
    const html = draw(RunSheet, { ticked: new Set<string>(), onTick: () => {} });
    expect(count(html, `data-sheet-row="${REFUSED}"`)).toBe(1);
    expect(count(html, `data-sheet-row="${VERSION.id}"`)).toBe(1);
    expect(cut(html, `data-sheet-row="${REFUSED}"`, 'data-sheet-row=')).toContain('data-hand="patient"');
    expect(cut(html, `data-sheet-row="${VERSION.id}"`, 'data-sheet-row=')).toContain('data-hand="you"');
  });
});
