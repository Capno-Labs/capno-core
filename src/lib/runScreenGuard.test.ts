import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { useControllerStore } from './store/controllerStore';

/**
 * Run-screen guards. The faculty run screen is the controller store's
 * actions laid out as controls, and nothing else in the test suite draws
 * it (vitest has no page). So a change that moves a panel could leave an
 * action with no control and fail nothing. These tests read the screen's
 * source instead: every action the store exposes must still be taken from
 * the store, and used, by something the run page really draws.
 *
 * "Really draws" is followed from the run page down. A component counts
 * once the page, or a component the page draws, names it in code that runs:
 * a panel that is still in the folder but no longer drawn does not count,
 * and neither does a handler that is still written but that no button calls.
 * Only what is found in `src/components/controller/` and in the run page
 * itself counts as a control of this screen.
 *
 * The page hands some of its pieces to the screen (`RunCockpit`) as nodes,
 * for the screen to put in its places. Naming a piece is where the follow
 * above stops, so the last test here reads the screen itself: each place
 * it offers a host must be drawn, once.
 */

const SRC = join(__dirname, '..');
const CONTROLLER_DIR = join(SRC, 'components', 'controller');
const RUN_PAGE = join(SRC, 'app', '(studio)', 'faculty', 'run', '[scenarioId]', 'page.tsx');
const MONITOR = join(SRC, 'components', 'monitor', 'MonitorDisplay.tsx');
const COCKPIT = join(CONTROLLER_DIR, 'RunCockpit.tsx');

/**
 * What the screen takes from its host that is not a place for a piece of
 * the host's. Each says why. A new one goes here with its reason; a new
 * place does not, and is counted.
 */
const NOT_A_PLACE: Record<string, string> = {
  framed: 'says whether the host gives the screen its frame; it draws nothing',
};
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

const rel = (path: string, root = SRC) => relative(root, path).split(sep).join('/');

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

/** `<Name …>` or `<Name … />`: the identifier is the tag being drawn. */
function isTag(id: ts.Identifier): boolean {
  const parent = id.parent;
  return (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)) && parent.tagName === id;
}

/** An identifier that is a name being given or a key, not a value being read. */
function isNameOnly(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === id;
  if (ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) return parent.name === id;
  if (ts.isBindingElement(parent)) return parent.name === id || parent.propertyName === id;
  if (
    ts.isVariableDeclaration(parent) ||
    ts.isParameter(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isFunctionExpression(parent) ||
    ts.isClassDeclaration(parent) ||
    ts.isMethodDeclaration(parent)
  ) {
    return parent.name === id;
  }
  // `<div>`: a tag of the page's own, not a name in this file.
  if (isTag(id) || (ts.isJsxClosingElement(parent) && parent.tagName === id)) return /^[a-z]/.test(id.text);
  return ts.isPropertySignature(parent) || ts.isMethodSignature(parent) || ts.isTypeReferenceNode(parent);
}

/** `const f = …` and `function f` written inside `root`, by name. */
function localsIn(root: ts.Node): Map<string, ts.Node[]> {
  const found = new Map<string, ts.Node[]>();
  const visit = (node: ts.Node) => {
    const local =
      node !== root &&
      ((ts.isVariableDeclaration(node) && node.initializer !== undefined) || ts.isFunctionDeclaration(node));
    if (local && node.name && ts.isIdentifier(node.name)) {
      found.set(node.name.text, [...(found.get(node.name.text) ?? []), node]);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

/**
 * The locals of `root` that nothing running reads: a handler whose button
 * was taken away, and whatever only such a handler called. Lint and the
 * type check pass a local that is never read, so this is the only place
 * that notices one.
 */
function deadLocals(root: ts.Node): Set<ts.Node> {
  const locals = localsIn(root);
  const declared = new Set([...locals.values()].flat());
  const dead = new Set<ts.Node>();
  for (;;) {
    const read = new Set<string>();
    const within: ts.Node[] = [];
    const visit = (node: ts.Node) => {
      if (dead.has(node)) return;
      if (ts.isIdentifier(node) && !isNameOnly(node)) {
        // A function that calls itself is not thereby called.
        const own = locals.get(node.text);
        if (own && !own.some((decl) => within.includes(decl))) read.add(node.text);
      }
      const entered = declared.has(node);
      if (entered) within.push(node);
      ts.forEachChild(node, visit);
      if (entered) within.pop();
    };
    visit(root);
    let more = false;
    for (const [name, decls] of locals) {
      if (read.has(name)) continue;
      for (const decl of decls) {
        if (!dead.has(decl)) more = true;
        dead.add(decl);
      }
    }
    if (!more) return dead;
  }
}

/**
 * The store's fields that `root` takes from the store **and goes on to
 * use**. Read from the syntax tree, so a name in a comment or in the text
 * of a button does not count, and neither does an action that is taken
 * out of the store and then left unused, or used only inside `dead`.
 *
 * It knows the ways this codebase takes from the store:
 *   const { start, pause: hold } = useControllerStore();
 *   const setVital = useControllerStore((s) => s.setVital);
 *   const store = useControllerStore();  store.addNote(...)
 *   useControllerStore.getState().teardown()
 */
function storeFieldsUsed(root: ts.Node, dead: Set<ts.Node>): Set<string> {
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
  bind(root);

  const read = (node: ts.Node) => {
    if (dead.has(node)) return;
    if (ts.isPropertyAccessExpression(node)) {
      const from = node.expression;
      if ((ts.isIdentifier(from) && whole.has(from.text)) || isGetState(from)) used.add(node.name.text);
    }
    if (ts.isIdentifier(node) && locals.has(node.text) && !isNameOnly(node)) used.add(locals.get(node.text)!);
    ts.forEachChild(node, read);
  };
  read(root);
  return used;
}

/** One source file: what it brings in, what it declares at the top, what it hands out. */
interface Module {
  path: string;
  /** A local name → the file and the export it was imported from. */
  imports: Map<string, { path: string; name: string }>;
  /** Top-level functions, classes and constants, by name. */
  tops: Map<string, ts.Node>;
  /** An exported name → the top-level name behind it. */
  exports: Map<string, string>;
}

function readModule(path: string, source: string, resolve: (spec: string) => string | null): Module {
  const found: Module = { path, imports: new Map(), tops: new Map(), exports: new Map() };
  const has = (node: ts.Node, kind: ts.SyntaxKind) =>
    ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
  for (const statement of parse(source, path).statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const from = ts.isStringLiteral(statement.moduleSpecifier) ? resolve(statement.moduleSpecifier.text) : null;
      if (!clause || clause.isTypeOnly || !from) continue;
      if (clause.name) found.imports.set(clause.name.text, { path: from, name: 'default' });
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const element of clause.namedBindings.elements) {
          if (element.isTypeOnly) continue;
          found.imports.set(element.name.text, { path: from, name: (element.propertyName ?? element.name).text });
        }
      }
    } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const name = statement.name?.text ?? 'default';
      found.tops.set(name, statement);
      if (has(statement, ts.SyntaxKind.ExportKeyword)) {
        found.exports.set(has(statement, ts.SyntaxKind.DefaultKeyword) ? 'default' : name, name);
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        found.tops.set(declaration.name.text, declaration);
        if (has(statement, ts.SyntaxKind.ExportKeyword)) found.exports.set(declaration.name.text, declaration.name.text);
      }
    } else if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      found.exports.set('default', statement.expression.text);
    } else if (
      ts.isExportDeclaration(statement) &&
      !statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        found.exports.set(element.name.text, (element.propertyName ?? element.name).text);
      }
    }
  }
  return found;
}

/** What a page really draws, followed from its default export down. */
interface Screen {
  /** Every file with something the page draws or calls in it. */
  files: Set<string>;
  /** The files among them with a component that is drawn (the page's own included). */
  drawn: Set<string>;
  /** A file → the store's fields its running code uses. */
  uses: Map<string, Set<string>>;
  /** How many places draw an export, counted along the tree from the page. */
  places: (path: string, name: string) => number;
}

/**
 * Follows a page down through what it names in code that runs: the
 * components it draws, the helpers it calls, and theirs in turn. An import
 * that is never used is not followed, and neither is anything named only
 * inside a local that nothing reads.
 *
 * Only files under `components/` and `app/` are followed (hooks and the
 * engine draw nothing). It knows named and default imports and exports,
 * the `@/` alias and relative paths, which is every way this codebase
 * brings a component in. A component brought in some other way would not
 * be found, and the test that every file of the controller folder is drawn
 * would then fail and say so.
 */
function follow(page: string, read: (path: string) => string | null, root = SRC): Screen {
  const modules = new Map<string, Module | null>();
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? join(root, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null;
    if (base === null) return null;
    const found = ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((tail) => base + tail).find((path) => read(path) !== null);
    return found !== undefined && /^(components|app)\//.test(rel(found, root)) ? found : null;
  };
  const load = (path: string): Module | null => {
    if (!modules.has(path)) {
      const source = read(path);
      modules.set(path, source === null ? null : readModule(path, source, (spec) => resolve(path, spec)));
    }
    return modules.get(path) ?? null;
  };

  const key = (path: string, name: string) => `${path}#${name}`;
  const reached = new Set<string>();
  const files = new Set<string>();
  const drawn = new Set<string>([page]);
  const uses = new Map<string, Set<string>>();
  /** A reached declaration → what it draws as a tag, and how many times. */
  const draws = new Map<string, Map<string, number>>();

  const reach = (at: Module, name: string): string | null => {
    const node = at.tops.get(name);
    if (!node) return null;
    const self = key(at.path, name);
    if (reached.has(self)) return self;
    reached.add(self);
    files.add(at.path);

    const dead = deadLocals(node);
    const fields = uses.get(at.path) ?? new Set<string>();
    for (const field of storeFieldsUsed(node, dead)) fields.add(field);
    uses.set(at.path, fields);

    const tags = new Map<string, number>();
    draws.set(self, tags);
    const visit = (child: ts.Node) => {
      if (dead.has(child)) return;
      if (ts.isIdentifier(child) && !isNameOnly(child)) {
        let to: string | null = null;
        if (at.tops.has(child.text)) {
          to = reach(at, child.text);
        } else {
          const from = at.imports.get(child.text);
          const other = from ? load(from.path) : null;
          const local = other && from ? other.exports.get(from.name) : undefined;
          if (other && local !== undefined) to = reach(other, local);
        }
        if (to !== null && isTag(child)) {
          tags.set(to, (tags.get(to) ?? 0) + 1);
          drawn.add(to.slice(0, to.lastIndexOf('#')));
        }
      }
      ts.forEachChild(child, visit);
    };
    visit(node);
    return self;
  };

  const entry = load(page);
  const top = entry?.exports.get('default');
  const start = entry && top !== undefined ? reach(entry, top) : null;

  const places = (path: string, name: string): number => {
    const of = key(path, load(path)?.exports.get(name) ?? name);
    const trail = new Set<string>();
    const under = (unit: string): number => {
      if (trail.has(unit)) return 0;
      trail.add(unit);
      let count = 0;
      for (const [to, times] of draws.get(unit) ?? []) count += times * ((to === of ? 1 : 0) + under(to));
      trail.delete(unit);
      return count;
    };
    return start === null ? 0 : under(start);
  };

  return { files, drawn, uses, places };
}

/**
 * The places a part offers its host, and how many times the part draws
 * each. A place is a member of the part's props that takes a node
 * (`ReactNode`); it is drawn where the part writes `{name}` among what it
 * returns. Naming it in a condition, or handing it to an attribute, puts
 * nothing on the screen and does not count. Members of any other type
 * come back as `others`.
 *
 * It knows the one way this codebase takes props: named in the function's
 * first parameter (`({ top, side: rail })`). A part that took them another
 * way would be read as drawing none, and the test below would say so.
 */
function placesDrawn(source: string, propsName: string, partName: string): { places: Map<string, number>; others: string[] } {
  const file = parse(source);
  const props = file.statements.find(
    (statement): statement is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(statement) && statement.name.text === propsName,
  );
  const part = file.statements.find(
    (statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === partName,
  );
  const places = new Map<string, number>();
  const others: string[] = [];
  if (!props || !part) return { places, others };

  for (const member of props.members) {
    if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) continue;
    const type = member.type;
    const node = type !== undefined && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === 'ReactNode';
    if (node) places.set(member.name.text, 0);
    else others.push(member.name.text);
  }

  /** The name a place goes by inside the part → the place. */
  const named = new Map<string, string>();
  const taken = part.parameters[0]?.name;
  if (taken && ts.isObjectBindingPattern(taken)) {
    for (const element of taken.elements) {
      if (!ts.isIdentifier(element.name)) continue;
      const from = element.propertyName && ts.isIdentifier(element.propertyName) ? element.propertyName.text : element.name.text;
      if (places.has(from)) named.set(element.name.text, from);
    }
  }

  const dead = deadLocals(part);
  const visit = (node: ts.Node) => {
    if (dead.has(node)) return;
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && node.expression && ts.isIdentifier(node.expression)) {
      const place = named.get(node.expression.text);
      if (place !== undefined) places.set(place, (places.get(place) ?? 0) + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(part);
  return { places, others };
}

/** The files on disk. */
const onDisk = (path: string) => (existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : null);

/** A made-up screen for the tests of the scan: `app/page.tsx` and whatever it brings in. */
function madeUp(files: Record<string, string>): Screen & { used: string[] } {
  const root = join(sep, 'made-up');
  const sources = new Map(Object.entries(files).map(([name, source]) => [join(root, name), source]));
  const screen = follow(join(root, 'app', 'page.tsx'), (path) => sources.get(path) ?? null, root);
  const used = [...new Set([...screen.uses.values()].flatMap((fields) => [...fields]))].sort();
  return {
    ...screen,
    used,
    places: (name, exported) => screen.places(join(root, name), exported),
    files: new Set([...screen.files].map((path) => rel(path, root))),
    drawn: new Set([...screen.drawn].map((path) => rel(path, root))),
  };
}

const screen = follow(RUN_PAGE, onDisk);
/** The files whose controls are this screen's: the controller folder and the run page. */
const ours = [...screen.files].filter((path) => path === RUN_PAGE || path.startsWith(CONTROLLER_DIR + sep)).sort();

/** Everything the store exposes that is called, not read. */
const actions = Object.entries(useControllerStore.getState())
  .filter(([, value]) => typeof value === 'function')
  .map(([name]) => name)
  .sort();

describe('the scan itself', () => {
  it('counts an action that is taken from the store and used, however it is taken', () => {
    const { used } = madeUp({
      'app/page.tsx': `
        export default function Sample() {
          const { snapshot, start, pause: hold } = useControllerStore();
          const cycleNibp = useControllerStore((s) => s.cycleNibp);
          const store = useControllerStore();
          const { addNote } = store;
          return (
            <button onClick={start} onDoubleClick={() => { hold(); cycleNibp(); store.setPhase('p'); }}>
              {snapshot ? addNote('n') : useControllerStore.getState().teardown()}
            </button>
          );
        }`,
    });
    expect(used).toEqual(['addNote', 'cycleNibp', 'pause', 'setPhase', 'snapshot', 'start', 'teardown'].sort());
  });

  it('does not count an action that is taken and never used, or only named in words', () => {
    const { used } = madeUp({
      'app/page.tsx': `
        export default function Sample() {
          // reset would go here; markAction too.
          const { reset, start } = useControllerStore();
          const setVital = useControllerStore((s) => s.setVital);
          const labels = { reset: 'Reset', setVital: 'Set' };
          return <button reset="no" title="reset, setVital and markAction" onClick={start}>reset {labels.reset}</button>;
        }`,
    });
    expect(used).toEqual(['start']);
  });

  it('does not count an action whose only use is in a handler that nothing calls', () => {
    // The End button was taken away and its handler left behind.
    const { used } = madeUp({
      'app/page.tsx': `
        export default function Sample() {
          const { start, pause, reset, endAndArchive } = useControllerStore();
          const handleStart = () => start();
          const handleEnd = () => {
            const id = endAndArchive();
            if (id) tidy();
          };
          const tidy = () => reset();
          function again() {
            pause();
            again();
          }
          return <button onClick={handleStart}>Start</button>;
        }`,
    });
    expect(used).toEqual(['start']);
  });

  it('counts a handler that is called through another', () => {
    const { used } = madeUp({
      'app/page.tsx': `
        export default function Sample() {
          const { reset, endAndArchive } = useControllerStore();
          const tidy = () => reset();
          const handleEnd = () => {
            endAndArchive();
            tidy();
          };
          return <button onClick={handleEnd}>End</button>;
        }`,
    });
    expect(used).toEqual(['endAndArchive', 'reset']);
  });

  it('does not count an action in a panel the page no longer draws', () => {
    const page = (body: string) => `
      import { Kept, Gone } from '@/components/panels';
      import { Band } from '../components/Band';
      export default function Sample() {
        return <main>${body}</main>;
      }`;
    const others = {
      'components/panels.tsx': `
        import { Row } from './Row';
        export function Kept() {
          const { addNote } = useControllerStore();
          return <Row onAdd={addNote} />;
        }
        export function Gone() {
          const { setPreBrief } = useControllerStore();
          return <button onClick={() => setPreBrief(true)}>Brief</button>;
        }
        function Spare() {
          const { reset } = useControllerStore();
          return <button onClick={reset}>Reset</button>;
        }`,
      'components/Row.tsx': `
        export const Row = ({ onAdd }) => {
          const cycleNibp = useControllerStore((s) => s.cycleNibp);
          return <button onClick={onAdd} onDoubleClick={cycleNibp}>Add</button>;
        };`,
      'components/Band.tsx': `
        export function Band() {
          const { setRulesLevel } = useControllerStore();
          return <button onClick={() => setRulesLevel('off')}>Rules</button>;
        }`,
    };

    // Imported, and one of the three drawn: the other two do not count,
    // though one of them shares a file with the panel that is drawn.
    const partly = madeUp({ 'app/page.tsx': page('<Kept />'), ...others });
    expect(partly.used).toEqual(['addNote', 'cycleNibp']);
    expect([...partly.files].sort()).toEqual(['app/page.tsx', 'components/Row.tsx', 'components/panels.tsx']);

    const all = madeUp({ 'app/page.tsx': page('<Kept /><Gone /><Band />'), ...others });
    expect(all.used).toEqual(['addNote', 'cycleNibp', 'setPreBrief', 'setRulesLevel']);
    expect(all.files.has('components/Band.tsx')).toBe(true);
  });

  it('tells a file with a component that is drawn from one that only lends a helper', () => {
    const { files, drawn } = madeUp({
      'app/page.tsx': `
        import { Shown } from '@/components/Shown';
        import { linkFor, LinkButton } from '@/components/Link';
        export default function Sample() {
          return <Shown href={linkFor('a')} />;
        }`,
      'components/Shown.tsx': `export function Shown({ href }) { return <a href={href}>Open</a>; }`,
      'components/Link.tsx': `
        export const linkFor = (code) => '/join/' + code;
        export function LinkButton() {
          const { start } = useControllerStore();
          return <button onClick={start}>Start</button>;
        }`,
    });
    expect([...files].sort()).toEqual(['app/page.tsx', 'components/Link.tsx', 'components/Shown.tsx']);
    expect([...drawn].sort()).toEqual(['app/page.tsx', 'components/Shown.tsx']);
  });

  it('counts every place a component is drawn, through the components between', () => {
    const { places } = madeUp({
      'app/page.tsx': `
        import { Frame as Wide, Frame } from '@/components/Frame';
        import { Monitor } from '@/components/Monitor';
        export default function Sample() {
          return <><Wide /><Frame /><Monitor /></>;
        }`,
      'components/Frame.tsx': `
        import { Monitor as Screen } from './Monitor';
        export function Frame() {
          return <div><Screen /></div>;
        }`,
      'components/Monitor.tsx': `export function Monitor() { return <canvas />; }`,
    });
    // Once by the page, and once in each of the two frames.
    expect(places('components/Monitor.tsx', 'Monitor')).toBe(3);
    expect(places('components/Frame.tsx', 'Frame')).toBe(2);
  });

  it('counts each place a part draws, and tells a place from anything else it takes', () => {
    const { places, others } = placesDrawn(
      `
      export interface SampleProps {
        top?: ReactNode;
        side?: ReactNode;
        twice?: ReactNode;
        asTitle?: ReactNode;
        onlyAsked?: ReactNode;
        leftBehind?: ReactNode;
        notTaken?: ReactNode;
        wide?: boolean;
        pair?: { label: string; node: ReactNode };
      }
      export function Sample({ top = 'Top', side: rail, twice, asTitle, onlyAsked, leftBehind, wide, pair }: SampleProps) {
        const spare = () => <i>{leftBehind}</i>;
        return (
          <main title={asTitle}>
            {top}
            <div>{rail}{twice}{twice}</div>
            {onlyAsked && wide ? <b /> : null}
            {pair && pair.label}
          </main>
        );
      }`,
      'SampleProps',
      'Sample',
    );
    expect(Object.fromEntries(places)).toEqual({
      top: 1,
      side: 1,
      twice: 2,
      asTitle: 0,
      onlyAsked: 0,
      leftBehind: 0,
      notTaken: 0,
    });
    expect(others).toEqual(['wide', 'pair']);
    // A part or props it cannot find are no places, not a pass.
    expect(placesDrawn('export function Sample() { return null; }', 'SampleProps', 'Sample').places.size).toBe(0);
  });

  it('reads the screen and the store', () => {
    // A guard that found nothing to check would pass for the wrong reason.
    expect(ours.length).toBeGreaterThan(15);
    expect(ours).toContain(RUN_PAGE);
    expect(actions.length).toBeGreaterThan(30);
    for (const known of ['start', 'pause', 'endAndArchive', 'setVital', 'triggerEvent', 'markAction']) {
      expect(actions).toContain(known);
    }
  });
});

describe('the faculty run screen', () => {
  const usedBy = new Map<string, string[]>();
  for (const path of ours) {
    for (const field of screen.uses.get(path) ?? []) usedBy.set(field, [...(usedBy.get(field) ?? []), rel(path)]);
  }

  it('draws every component in the controller folder', () => {
    // A file listed here holds a component the run page no longer draws,
    // so its controls are no longer on the screen. Draw it again, or
    // delete it; if another screen needs it, it belongs in another folder.
    const components = sourceFiles(CONTROLLER_DIR).filter((path) => path.endsWith('.tsx'));
    expect(components.length).toBeGreaterThan(15);
    expect(components.filter((path) => !screen.drawn.has(path)).map((path) => rel(path))).toEqual([]);
  });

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
    // Places are counted along the tree, so a frame that holds the monitor
    // and is itself drawn twice (once per width, say) counts as two. They
    // are places in the source: write the monitor once, outside any branch.
    expect(screen.places(MONITOR, 'MonitorDisplay')).toBe(1);
  });

  it('draws each place it offers a host, once', () => {
    // The page hands the screen its own pieces as nodes (the band before
    // the start, the co-pilot, the tour): the tests above count such a
    // piece as drawn once the page names it. Whether the screen then puts
    // it anywhere is read here. A place listed below is one the screen
    // takes and does not draw (0), so whatever a host hands it is off the
    // screen; or draws more than once. Draw it once, or take the place
    // out of `RunCockpitProps`.
    expect(screen.drawn.has(COCKPIT), 'the run page draws RunCockpit').toBe(true);
    const { places, others } = placesDrawn(readFileSync(COCKPIT, 'utf8'), 'RunCockpitProps', 'RunCockpit');
    // A guard that found no places would pass for the wrong reason.
    expect(places.size).toBeGreaterThan(3);
    expect([...places].filter(([, times]) => times !== 1)).toEqual([]);
    // What is not a place is listed, with its reason.
    expect(others.sort()).toEqual(Object.keys(NOT_A_PLACE).sort());
    for (const [name, why] of Object.entries(NOT_A_PLACE)) expect(why.length, `${name} needs its reason`).toBeGreaterThan(10);
  });
});
