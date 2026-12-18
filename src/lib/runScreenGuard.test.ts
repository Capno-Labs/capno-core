import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { useControllerStore } from './store/controllerStore';

/**
 * Run-screen guards. The faculty run screen is the controller store's
 * actions laid out as controls, and nothing else in the test suite draws
 * it (vitest has no page). So a change that moves a panel could leave an
 * action with no control and fail nothing. These tests read the screen's
 * source instead: every action the store exposes must still be taken from
 * the store, and used, by a component of the screen.
 *
 * The screen is `src/components/controller/` and the run page.
 */

const SRC = join(__dirname, '..');
const CONTROLLER_DIR = join(SRC, 'components', 'controller');
const RUN_PAGE = join(SRC, 'app', '(studio)', 'faculty', 'run', '[scenarioId]', 'page.tsx');
const STORE_HOOK = 'useControllerStore';

/**
 * Actions the store has that this screen has no control for, on purpose.
 * Each says why. An action that gains a control comes off this list (a
 * test below fails until it does); an action that loses its control does
 * not go on it without a reason a reader would accept.
 */
const NOT_ON_THIS_SCREEN: Record<string, string> = {
  // The cases that come with the app run a scripted patient, which takes no
  // signal: there is nothing here to send one to. A host whose cases run a
  // patient of its own kind draws that patient's panel, and signals it
  // from there (see `PatientView` in controllerStore.ts).
  signalPatient: 'the scripted patient takes no signals',
  // Nothing is ever held on the app's own cases: a scripted patient owns no
  // vitals, so a slider sets a number and never holds one. A host whose
  // patient computes its own numbers shows what is held, and the release,
  // in the same panel of its own.
  releaseVital: 'the scripted patient holds no vitals',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const rel = (path: string) => relative(SRC, path).split(sep).join('/');

const parse = (source: string, name = 'screen.tsx') =>
  ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

/** `useControllerStore(...)`. */
function isStoreCall(node: ts.Node): node is ts.CallExpression {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === STORE_HOOK;
}

/** `useControllerStore.getState()`. */
function isGetState(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'getState' &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === STORE_HOOK
  );
}

/** `(s) => s.field`: the field a selector picks. */
function selected(node: ts.Expression): string | null {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return null;
  const param = node.parameters[0]?.name;
  if (node.parameters.length !== 1 || !param || !ts.isIdentifier(param)) return null;
  const body = node.body;
  if (!ts.isPropertyAccessExpression(body) || !ts.isIdentifier(body.expression)) return null;
  return body.expression.text === param.text ? body.name.text : null;
}

/** An identifier that is a name being given or a key, not a value being read. */
function isNameOnly(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === id;
  if (ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) return parent.name === id;
  if (ts.isVariableDeclaration(parent) || ts.isParameter(parent)) return parent.name === id;
  return ts.isBindingElement(parent) || ts.isPropertySignature(parent) || ts.isMethodSignature(parent);
}

/**
 * The store's fields a source file takes from the store **and goes on to
 * use**. Read from the syntax tree, so a name in a comment or in the text
 * of a button does not count, and neither does an action that is taken
 * out of the store and then left unused (lint does not catch that here).
 *
 * It knows the ways this codebase takes from the store:
 *   const { start, pause: hold } = useControllerStore();
 *   const setVital = useControllerStore((s) => s.setVital);
 *   const store = useControllerStore();  store.addNote(...)
 *   useControllerStore.getState().teardown()
 */
function storeFieldsUsed(source: string): Set<string> {
  const file = parse(source);
  /** A local name → the store field it stands for. */
  const locals = new Map<string, string>();
  /** Names the whole store is bound to. */
  const whole = new Set<string>();
  const used = new Set<string>();

  const bind = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const init = node.initializer;
      const wholeStore =
        (isStoreCall(init) && init.arguments.length === 0) ||
        isGetState(init) ||
        (ts.isIdentifier(init) && whole.has(init.text));
      if (wholeStore && ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          const field =
            element.propertyName && ts.isIdentifier(element.propertyName) ? element.propertyName.text : element.name.text;
          locals.set(element.name.text, field);
        }
      } else if (wholeStore && ts.isIdentifier(node.name)) {
        whole.add(node.name.text);
      } else if (isStoreCall(init) && init.arguments.length === 1 && ts.isIdentifier(node.name)) {
        const field = selected(init.arguments[0]);
        if (field) locals.set(node.name.text, field);
      }
    }
    ts.forEachChild(node, bind);
  };
  bind(file);

  const read = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const from = node.expression;
      if ((ts.isIdentifier(from) && whole.has(from.text)) || isGetState(from)) used.add(node.name.text);
    }
    if (ts.isIdentifier(node) && locals.has(node.text) && !isNameOnly(node)) used.add(locals.get(node.text)!);
    ts.forEachChild(node, read);
  };
  read(file);
  return used;
}

/** How many times a file draws `<Name …>`. */
function drawn(source: string, name: string): number {
  let count = 0;
  const visit = (node: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText() === name) count++;
    ts.forEachChild(node, visit);
  };
  visit(parse(source));
  return count;
}

const screen = [...sourceFiles(CONTROLLER_DIR), RUN_PAGE].map((path) => ({
  file: rel(path),
  source: readFileSync(path, 'utf8'),
}));

/** Everything the store exposes that is called, not read. */
const actions = Object.entries(useControllerStore.getState())
  .filter(([, value]) => typeof value === 'function')
  .map(([name]) => name)
  .sort();

describe('the scan itself', () => {
  it('counts an action that is taken from the store and used, however it is taken', () => {
    const sample = `
      function Sample() {
        const { snapshot, start, pause: hold } = useControllerStore();
        const cycleNibp = useControllerStore((s) => s.cycleNibp);
        const store = useControllerStore();
        const { addNote } = store;
        return (
          <button onClick={start} onDoubleClick={() => { hold(); cycleNibp(); store.setPhase('p'); }}>
            {snapshot ? addNote('n') : useControllerStore.getState().teardown()}
          </button>
        );
      }`;
    expect([...storeFieldsUsed(sample)].sort()).toEqual(
      ['addNote', 'cycleNibp', 'pause', 'setPhase', 'snapshot', 'start', 'teardown'].sort(),
    );
  });

  it('does not count an action that is taken and never used, or only named in words', () => {
    const sample = `
      function Sample() {
        // reset would go here; markAction too.
        const { reset, start } = useControllerStore();
        const setVital = useControllerStore((s) => s.setVital);
        const labels = { reset: 'Reset', setVital: 'Set' };
        return <button reset="no" title="reset, setVital and markAction" onClick={start}>reset {labels.reset}</button>;
      }`;
    expect([...storeFieldsUsed(sample)]).toEqual(['start']);
  });

  it('reads the screen and the store', () => {
    // A guard that found nothing to check would pass for the wrong reason.
    expect(screen.length).toBeGreaterThan(15);
    expect(screen.map((s) => s.file)).toContain('app/(studio)/faculty/run/[scenarioId]/page.tsx');
    expect(actions.length).toBeGreaterThan(30);
    for (const known of ['start', 'pause', 'endAndArchive', 'setVital', 'triggerEvent', 'markAction']) {
      expect(actions).toContain(known);
    }
  });
});

describe('the faculty run screen', () => {
  const usedBy = new Map<string, string[]>();
  for (const { file, source } of screen) {
    for (const field of storeFieldsUsed(source)) usedBy.set(field, [...(usedBy.get(field) ?? []), file]);
  }

  it('has a control for every action the controller store exposes', () => {
    // An action listed here was on the screen and is not any more. Put its
    // control back; or, if it is meant to have none, add it to
    // NOT_ON_THIS_SCREEN above with the reason.
    const dropped = actions.filter((action) => !usedBy.has(action) && !(action in NOT_ON_THIS_SCREEN));
    expect(dropped).toEqual([]);
  });

  it('keeps the list of actions left off the screen honest', () => {
    for (const [action, why] of Object.entries(NOT_ON_THIS_SCREEN)) {
      expect(actions, `${action} is no longer an action of the store: take it off the list`).toContain(action);
      expect(usedBy.get(action) ?? [], `${action} has a control now: take it off the list`).toEqual([]);
      expect(why.length, `${action} needs its reason`).toBeGreaterThan(10);
    }
  });

  it('draws the monitor once', () => {
    // A second MonitorDisplay would start a second heartbeat clock, and the
    // two would drift: the preview is one instance, moved about by layout.
    const places = screen.flatMap(({ file, source }) => Array(drawn(source, 'MonitorDisplay')).fill(file));
    expect(places).toEqual(['app/(studio)/faculty/run/[scenarioId]/page.tsx']);
  });
});
