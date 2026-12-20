import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_LIBRARY } from '../rules/builtin';
import { libraryItemSchema } from '../rules/case';
import { LABEL_BLACK, LABEL_WHITE, labelFill, nameOnBar, nameStyle, STRIPE_PX } from './label';

/**
 * How a syringe's label is drawn. The colours in the first tests are made
 * up, and say nothing about a drug; the last tests take the app's own
 * library and its two themes as they are.
 */

/** A hex colour as its three parts, 0 to 255. */
const parts = (hex: string): [number, number, number] => {
  const six = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1, 7);
  return [0, 2, 4].map((at) => parseInt(six.slice(at, at + 2), 16)) as [number, number, number];
};
/** How light a colour is, as WCAG 2 counts it (relative luminance). */
const luminance = ([r, g, b]: [number, number, number]) => {
  const linear = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};
/** The contrast of two colours, as WCAG 2 counts it: 1 for none, 21 for black on white. */
const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};

describe('a label’s band', () => {
  it('is its colour and nothing else for a syringe with no marking, as it always was', () => {
    expect(labelFill({ color: '#123abc' })).toBe('#123abc');
    expect(labelFill({ color: '#123abc', marking: undefined })).toBe('#123abc');
  });

  it('is its colour under diagonal white stripes for a striped one, the stripes wide enough to be seen in the band', () => {
    expect(labelFill({ color: '#123abc', marking: 'stripes' })).toBe('repeating-linear-gradient(135deg, #123abc 0 3px, #ffffff 3px 6px)');
    expect(STRIPE_PX).toBe(3);
    expect(LABEL_WHITE).toBe('#ffffff');
  });

  it('is its plain colour for a name on the bar: the bar is behind the name, not across the colour', () => {
    expect(labelFill({ color: '#123abc', marking: 'bar' })).toBe('#123abc');
  });

  it('builds stripes around a plain hex colour only: nothing else a view carries as a colour is written into a longer style', () => {
    for (const odd of ['red', 'rgb(1 2 3)', '#12', '#123abc); background: url(x', 'url(https://example.invalid/x.png)', '']) {
      expect(labelFill({ color: odd, marking: 'stripes' }), odd).toBe(odd);
    }
    expect(labelFill({ color: '#abc', marking: 'stripes' })).toContain('#abc 0 3px');
  });
});

describe('a name on its label', () => {
  it('is white on a black bar where the syringe is marked so, and has no style of its own otherwise', () => {
    expect(nameOnBar({ marking: 'bar' })).toBe(true);
    expect(nameStyle({ marking: 'bar' })).toEqual({ background: '#000000', color: '#ffffff' });
    for (const marking of [undefined, 'stripes'] as const) {
      expect(nameOnBar({ marking })).toBe(false);
      expect(nameStyle({ marking })).toBeUndefined();
    }
  });

  it('is easy to read on the bar: white on black is as far apart as two colours get', () => {
    expect(contrast(parts(LABEL_WHITE), parts(LABEL_BLACK))).toBeCloseTo(21, 5);
  });

  it('is easy to read off the bar in both of the app’s themes: the page’s own ink on a tile’s panel, never on a label’s colour', () => {
    // A tile's name is `ink` and its strength `muted`, on `panel-2`; the dose panel's are the same on `panel`.
    const css = readFileSync(join(__dirname, '..', '..', 'app', 'globals.css'), 'utf8');
    const darkAt = css.indexOf('\n:root {');
    const lightAt = css.indexOf("\n[data-theme='light'] {");
    expect(darkAt).toBeGreaterThan(0);
    expect(lightAt).toBeGreaterThan(darkAt);
    const token = (block: string, name: string): [number, number, number] => {
      const found = new RegExp(`--${name}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)`).exec(block);
      if (!found) throw new Error(`--${name} not found`);
      return [Number(found[1]), Number(found[2]), Number(found[3])];
    };
    for (const theme of [css.slice(darkAt, lightAt), css.slice(lightAt)]) {
      for (const panel of ['panel', 'panel-2']) {
        // WCAG 2 AA for small text is 4.5 to 1.
        expect(contrast(token(theme, 'ink'), token(theme, panel))).toBeGreaterThan(7);
        expect(contrast(token(theme, 'muted'), token(theme, panel))).toBeGreaterThan(4.5);
      }
    }
  });
});

describe('the labels of the app’s own library', () => {
  const syringes = Object.values(BUILT_IN_LIBRARY).flatMap((raw) => Object.entries(libraryItemSchema.parse(raw).medications).flatMap(([id, m]) => (m.syringe ? [{ id, ...m.syringe }] : [])));

  it('are each a colour the band can be filled with and striped over', () => {
    expect(syringes.length).toBeGreaterThan(20);
    for (const syringe of syringes) {
      expect(syringe.color, syringe.id).toMatch(/^#[0-9a-f]{6}$/);
      const fill = labelFill(syringe);
      if (syringe.marking === 'stripes') expect(fill, syringe.id).toBe(`repeating-linear-gradient(135deg, ${syringe.color} 0 3px, #ffffff 3px 6px)`);
      else expect(fill, syringe.id).toBe(syringe.color);
    }
  });

  it('show their stripes: no striped label is white, where white stripes would not be seen', () => {
    const striped = syringes.filter((syringe) => syringe.marking === 'stripes');
    expect(striped.length).toBeGreaterThan(0);
    // Not a text contrast: a pattern only has to be told from its ground. The palest class colour, the yellow, is 1.3 to 1 against white and would not show them.
    for (const syringe of striped) expect(contrast(parts(syringe.color), parts(LABEL_WHITE)), syringe.id).toBeGreaterThan(1.5);
  });
});
