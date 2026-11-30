import { describe, expect, it } from 'vitest';
import {
  nextVentOnVitals,
  parseDisplayPresence,
  parseVentOnVitals,
  PRESENCE_EXPIRY_MS,
  PresenceTracker,
  sameViews,
  ventShownOnVitals,
  viewFromParam,
} from './displayPresence';

describe('parseDisplayPresence', () => {
  it('accepts a well-formed presence and drops unknown views', () => {
    expect(parseDisplayPresence({ displayId: 'a1', views: ['vent', 'bogus', 'vent', 3] })).toEqual({
      displayId: 'a1',
      views: ['vent'],
    });
  });

  it('rejects anything that is not one', () => {
    expect(parseDisplayPresence(null)).toBeNull();
    expect(parseDisplayPresence('vent')).toBeNull();
    expect(parseDisplayPresence({ displayId: '', views: [] })).toBeNull();
    expect(parseDisplayPresence({ displayId: 'x'.repeat(65), views: [] })).toBeNull();
    expect(parseDisplayPresence({ displayId: 'a1', views: 'vent' })).toBeNull();
  });
});

describe('viewFromParam', () => {
  it('defaults to the vitals monitor', () => {
    expect(viewFromParam(null)).toBe('vitals');
    expect(viewFromParam('nope')).toBe('vitals');
    expect(viewFromParam('extras')).toBe('extras');
  });
});

describe('PresenceTracker', () => {
  it('unions the views other displays have open, in standard order', () => {
    const t = new PresenceTracker();
    t.record({ displayId: 'a', views: ['extras'] }, 0);
    t.record({ displayId: 'b', views: ['vent', 'vitals'] }, 0);
    expect(t.openViews()).toEqual(['vitals', 'vent', 'extras']);
  });

  it('forgets a display that stops sending, and one that says it left', () => {
    const t = new PresenceTracker();
    t.record({ displayId: 'a', views: ['vent'] }, 0);
    t.record({ displayId: 'b', views: ['extras'] }, 0);
    expect(t.prune(PRESENCE_EXPIRY_MS)).toBe(false);
    t.record({ displayId: 'b', views: ['extras'] }, PRESENCE_EXPIRY_MS);
    expect(t.prune(PRESENCE_EXPIRY_MS + 1)).toBe(true);
    expect(t.openViews()).toEqual(['extras']);
    t.record({ displayId: 'b', views: [] }, PRESENCE_EXPIRY_MS + 2);
    expect(t.openViews()).toEqual([]);
  });

  it('replaces a display’s views when it switches tab', () => {
    const t = new PresenceTracker();
    t.record({ displayId: 'a', views: ['vent'] }, 0);
    t.record({ displayId: 'a', views: ['vitals'] }, 1);
    expect(t.openViews()).toEqual(['vitals']);
  });
});

describe('vent on vitals', () => {
  it('auto hides the readings only while another display shows the vent view', () => {
    expect(ventShownOnVitals('auto', [])).toBe(true);
    expect(ventShownOnVitals('auto', ['extras'])).toBe(true);
    expect(ventShownOnVitals('auto', ['vent'])).toBe(false);
    expect(ventShownOnVitals('show', ['vent'])).toBe(true);
    expect(ventShownOnVitals('hide', [])).toBe(false);
  });

  it('parses and cycles the setting', () => {
    expect(parseVentOnVitals(null)).toBe('auto');
    expect(parseVentOnVitals('hide')).toBe('hide');
    expect(nextVentOnVitals('auto')).toBe('show');
    expect(nextVentOnVitals('show')).toBe('hide');
    expect(nextVentOnVitals('hide')).toBe('auto');
  });

  it('compares view sets ignoring order', () => {
    expect(sameViews(['vent', 'vitals'], ['vitals', 'vent'])).toBe(true);
    expect(sameViews(['vent'], ['vitals'])).toBe(false);
  });
});
