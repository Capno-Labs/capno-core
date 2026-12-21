import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunCockpitProps } from '@/components/controller/RunCockpit';

/**
 * Draws the run screen to a file, as HTML, with nothing around it: no
 * shell, no page, no layout. Every place a host can fill holds a marker
 * that says the place's name.
 *
 * `run-screen-alone.spec.ts` runs this with `tsx` and shows the file in a
 * browser. It is the screen as a host with no shell would get it; the app
 * has no such page, and this is not one (nothing here is built or served).
 *
 *   npx tsx e2e/drawRunScreen.ts <file to write> [tall]
 *
 * The case is a bundled one and the markers are made-up words: a fixture.
 *
 * With `tall` the screen is drawn with more on it, as a host may have it:
 * the monitor shows the machine readings, which add a row to it, and the
 * host's pieces in the Controls and the Patient tab are panels with a
 * height of their own.
 */

/** A marker for a place: it says where it was put. */
const mark = (place: string) => React.createElement('span', { 'data-place': place }, place);
/** A marker the size of a panel. */
const panel = (place: string) => React.createElement('div', { 'data-place': place, style: { height: '12rem' } }, place);

// Every place there is. The type check fails here when the screen gains a
// place, until it is given a marker (and the test is told its name).
// `setup` is the one left out: given, the Set up tab is the one open
// before the start, over the Run tab, and a page drawn to a file cannot
// switch tabs. The Set up tab is tested in the app itself
// (`run-screen.spec.ts`).
const places = (tall: boolean): Required<Omit<RunCockpitProps, 'framed' | 'setup'>> => ({
  eyebrow: mark('eyebrow'),
  beforeControls: mark('beforeControls'),
  barEnd: mark('barEnd'),
  underBar: mark('underBar'),
  patient: tall ? panel('patient') : mark('patient'),
  overVitals: tall ? panel('overVitals') : mark('overVitals'),
  underVitals: tall ? panel('underVitals') : mark('underVitals'),
});

async function draw(file: string, tall: boolean) {
  // `tsx` turns JSX into calls on a `React` that each file is expected to
  // hold. The app's files hold none (Next compiles them another way), so
  // it is put where they will find it before any of them is loaded.
  Object.assign(globalThis, { React });
  const { RunCockpit } = await import('@/components/controller/RunCockpit');
  const { getBuiltInScenario } = await import('@/lib/scenarios');
  const { useControllerStore } = await import('@/lib/store/controllerStore');
  // What `useRouter()` reads. Outside Next there is none, and the session
  // controls ask for one; nothing here presses a button that would use it.
  const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime');
  const nowhere = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };

  const scenario = getBuiltInScenario('laryngospasm-lma');
  if (!scenario) throw new Error('The bundled case is missing.');
  useControllerStore.getState().loadScenario(scenario);
  if (tall) useControllerStore.getState().setVentShown(true);
  // Drawing to a string reads a store as it was first made, not as it
  // stands now: the loaded run is copied there.
  Object.assign(useControllerStore.getInitialState(), useControllerStore.getState());

  const html = renderToStaticMarkup(
    React.createElement(AppRouterContext.Provider, { value: nowhere }, React.createElement(RunCockpit, places(tall))),
  );
  useControllerStore.getState().teardown();

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

draw(process.argv[2] ?? '', process.argv[3] === 'tall').then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
