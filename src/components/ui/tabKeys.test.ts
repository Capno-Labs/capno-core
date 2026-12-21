import { describe, expect, it } from 'vitest';
import { tabForKey, tabStop } from './tabKeys';

const TABS = ['notes', 'log', 'results', 'patient'] as const;

describe('the keys a row of tabs answers to', () => {
  it('steps right and left, one tab at a time', () => {
    expect(tabForKey('ArrowRight', TABS, 'notes')).toBe('log');
    expect(tabForKey('ArrowRight', TABS, 'log')).toBe('results');
    expect(tabForKey('ArrowLeft', TABS, 'results')).toBe('log');
  });

  it('wraps round at both ends', () => {
    expect(tabForKey('ArrowRight', TABS, 'patient')).toBe('notes');
    expect(tabForKey('ArrowLeft', TABS, 'notes')).toBe('patient');
  });

  it('goes to the first and the last on Home and End', () => {
    expect(tabForKey('Home', TABS, 'results')).toBe('notes');
    expect(tabForKey('End', TABS, 'log')).toBe('patient');
  });

  it('leaves every other key alone', () => {
    // The run screen's own shortcuts, and the keys that press a button.
    for (const key of ['n', 'N', '/', ' ', 'Enter', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown']) {
      expect(tabForKey(key, TABS, 'log')).toBeNull();
    }
  });

  it('stays put in a row of one', () => {
    expect(tabForKey('ArrowRight', ['only'], 'only')).toBe('only');
    expect(tabForKey('ArrowLeft', ['only'], 'only')).toBe('only');
  });

  it('starts from an end when the chosen tab is not in the row', () => {
    expect(tabForKey('ArrowRight', TABS, 'gone' as (typeof TABS)[number])).toBe('notes');
    expect(tabForKey('ArrowLeft', TABS, 'gone' as (typeof TABS)[number])).toBe('patient');
  });

  it('has nothing to move to in an empty row', () => {
    expect(tabForKey('ArrowRight', [], 'log')).toBeNull();
    expect(tabStop([], 'log')).toBeNull();
  });
});

describe('the one tab stop of a row', () => {
  it('is the chosen tab', () => {
    expect(tabStop(TABS, 'results')).toBe('results');
  });

  it('is the first tab when the chosen one is not in the row', () => {
    // A row can lose the chosen tab (the run screen's Controls leave its
    // row on a wide window): the row must still be reachable.
    expect(tabStop(['log', 'results', 'patient'], 'notes')).toBe('log');
  });
});
