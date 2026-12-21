import { describe, expect, it } from 'vitest';
import {
  clampRampSec,
  criticalOnlyAtStart,
  CONTROL_GROUPS,
  DEFAULT_RUN_LAYOUT,
  keepsChoices,
  loadRunLayout,
  MAX_RAMP_SEC,
  parseRunLayout,
  readRunLayout,
  toggleControlGroup,
  RUN_LAYOUT_KEY,
  writeRunLayout,
} from './runLayout';

/** Minimal in-memory stand-in for localStorage. */
function storage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const stored = (value: unknown) => storage({ [RUN_LAYOUT_KEY]: JSON.stringify(value) });

describe('the run screen layout that is remembered', () => {
  it('starts from the screen as it has always opened', () => {
    expect(readRunLayout(storage())).toEqual({ rampSec: 3, criticalOnly: null, openControls: [] });
    expect(DEFAULT_RUN_LAYOUT).toEqual({ rampSec: 3, criticalOnly: null, openControls: [] });
  });

  it('is kept under a versioned key of its own', () => {
    expect(RUN_LAYOUT_KEY).toBe('capno:run-layout:v1');
  });

  it('reads back what was written', () => {
    const s = storage();
    writeRunLayout({ rampSec: 30, criticalOnly: false, openControls: ['alarms'] }, s);
    expect(readRunLayout(s)).toEqual({ rampSec: 30, criticalOnly: false, openControls: ['alarms'] });
  });

  it('changes one thing and keeps the rest', () => {
    const s = storage();
    writeRunLayout({ rampSec: 10 }, s);
    writeRunLayout({ openControls: ['leads'] }, s);
    expect(writeRunLayout({ criticalOnly: true }, s)).toEqual({ rampSec: 10, criticalOnly: true, openControls: ['leads'] });
    expect(readRunLayout(s)).toEqual({ rampSec: 10, criticalOnly: true, openControls: ['leads'] });
  });

  it('hands back a copy, never the defaults themselves', () => {
    const layout = readRunLayout(storage());
    layout.rampSec = 60;
    expect(readRunLayout(storage()).rampSec).toBe(3);
    expect(DEFAULT_RUN_LAYOUT.rampSec).toBe(3);
  });

  describe('what does not fit', () => {
    it('falls back to the defaults when it is not a layout at all', () => {
      for (const raw of [null, '', 'not json', '{', 'null', '3', '"log"', '[]', 'true']) {
        expect(parseRunLayout(raw)).toEqual(DEFAULT_RUN_LAYOUT);
      }
    });

    it('falls back one field at a time, keeping the fields that fit', () => {
      expect(readRunLayout(stored({ rampSec: 'fast', criticalOnly: false, openControls: ['rhythm'] }))).toEqual({
        rampSec: 3,
        criticalOnly: false,
        openControls: ['rhythm'],
      });
      expect(readRunLayout(stored({ rampSec: 60, criticalOnly: 'yes', openControls: 'rhythm' }))).toEqual({
        rampSec: 60,
        criticalOnly: null,
        openControls: [],
      });
    });

    it('takes a missing field as its default', () => {
      expect(readRunLayout(stored({}))).toEqual(DEFAULT_RUN_LAYOUT);
      expect(readRunLayout(stored({ criticalOnly: false }))).toEqual({ rampSec: 3, criticalOnly: false, openControls: [] });
    });

    it('refuses a ramp that could not have been chosen', () => {
      for (const rampSec of [-1, 2.5, MAX_RAMP_SEC + 1, Number.MAX_SAFE_INTEGER, null]) {
        expect(readRunLayout(stored({ rampSec })).rampSec).toBe(3);
      }
      expect(readRunLayout(stored({ rampSec: 0 })).rampSec).toBe(0);
      expect(readRunLayout(stored({ rampSec: MAX_RAMP_SEC })).rampSec).toBe(MAX_RAMP_SEC);
    });

    it('drops anything else that was stored beside it', () => {
      const s = stored({ rampSec: 10, title: 'a case', vitals: { hr: 40 } });
      expect(readRunLayout(s)).toEqual({ rampSec: 10, criticalOnly: null, openControls: [] });
      writeRunLayout({ criticalOnly: true }, s);
      expect(JSON.parse(s.data.get(RUN_LAYOUT_KEY)!)).toEqual({ rampSec: 10, criticalOnly: true, openControls: [] });
    });

    it('never stores a value that does not fit', () => {
      const s = storage();
      writeRunLayout({ rampSec: 99_999, criticalOnly: 'yes' as never }, s);
      expect(readRunLayout(s)).toEqual(DEFAULT_RUN_LAYOUT);
    });

    it('keeps the open groups it knows, in the card’s order and once each, and drops the rest', () => {
      expect(readRunLayout(stored({ openControls: ['leads', 'rhythm', 'pulse', 7, 'rhythm', null] })).openControls).toEqual([
        'rhythm',
        'leads',
      ]);
      expect(readRunLayout(stored({ rampSec: 10, openControls: { rhythm: true } }))).toEqual({
        rampSec: 10,
        criticalOnly: null,
       
        openControls: [],
      });
    });

    it('reads a layout kept while the screen had a dock, and drops the dock’s tab', () => {
      // Until 2026-12-21 the screen kept the tab of a dock it no longer has.
      const s = stored({ rampSec: 10, criticalOnly: false, dockTab: 'log', openControls: ['rhythm'] });
      expect(readRunLayout(s)).toEqual({ rampSec: 10, criticalOnly: false, openControls: ['rhythm'] });
      writeRunLayout({ rampSec: 20 }, s);
      expect(JSON.parse(s.data.get(RUN_LAYOUT_KEY)!)).toEqual({ rampSec: 20, criticalOnly: false, openControls: ['rhythm'] });
    });
  });

  it('gives the defaults where there is no storage to read', () => {
    // Node has no browser storage (or an empty one): the screen still opens.
    expect(loadRunLayout()).toEqual(DEFAULT_RUN_LAYOUT);
  });
});

describe('the vitals card’s folded groups', () => {
  it('are all folded until the instructor opens one', () => {
    expect(DEFAULT_RUN_LAYOUT.openControls).toEqual([]);
  });

  it('open and close one at a time, in the card’s order, and are kept as they are left', () => {
    const s = storage();
    let open = toggleControlGroup([], 'twitch');
    open = toggleControlGroup(open, 'rhythm');
    expect(open).toEqual(['rhythm', 'twitch']);
    writeRunLayout({ openControls: open }, s);
    expect(readRunLayout(s).openControls).toEqual(['rhythm', 'twitch']);
    open = toggleControlGroup(open, 'twitch');
    expect(open).toEqual(['rhythm']);
    expect(writeRunLayout({ openControls: open }, s)).toEqual({ ...DEFAULT_RUN_LAYOUT, openControls: ['rhythm'] });
  });

  it('name every group the card folds, never the sliders', () => {
    expect(CONTROL_GROUPS).toEqual(['rhythm', 'ecg', 'capno', 'machine', 'alarms', 'twitch', 'leads']);
  });

  it('hand back a copy, never the defaults’ own list', () => {
    const layout = readRunLayout(storage());
    layout.openControls.push('rhythm');
    expect(DEFAULT_RUN_LAYOUT.openControls).toEqual([]);
    expect(readRunLayout(storage()).openControls).toEqual([]);
  });
});

describe('the ramp as it is kept', () => {
  it('is whole seconds between none and the longest allowed', () => {
    expect(clampRampSec(0)).toBe(0);
    expect(clampRampSec(3)).toBe(3);
    expect(clampRampSec(12.4)).toBe(12);
    expect(clampRampSec(-5)).toBe(0);
    expect(clampRampSec(MAX_RAMP_SEC + 60)).toBe(MAX_RAMP_SEC);
  });

  it('falls back to the default for what is not a number', () => {
    expect(clampRampSec(Number.NaN)).toBe(3);
    expect(clampRampSec(Number.POSITIVE_INFINITY)).toBe(3);
  });
});

describe('which choices are kept', () => {
  it('keeps what is chosen once the case has started', () => {
    expect(keepsChoices('running')).toBe(true);
    expect(keepsChoices('paused')).toBe(true);
    expect(keepsChoices('ended')).toBe(true);
  });

  it('keeps nothing chosen before the start, or between Reset and the next start', () => {
    // Reset puts the session back to idle: the same answer covers both.
    expect(keepsChoices('idle')).toBe(false);
  });

});

describe('when a case first runs', () => {
  it('trims the Flow to the critical actions unless the instructor has said otherwise', () => {
    expect(criticalOnlyAtStart(DEFAULT_RUN_LAYOUT)).toBe(true);
    expect(criticalOnlyAtStart({ ...DEFAULT_RUN_LAYOUT, criticalOnly: true })).toBe(true);
    expect(criticalOnlyAtStart({ ...DEFAULT_RUN_LAYOUT, criticalOnly: false })).toBe(false);
  });
});
