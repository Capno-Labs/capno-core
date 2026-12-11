import type { Assessment } from '../engine/types';

/**
 * Blank rating scales to start from. They are shapes, not instruments: the
 * level names are plain words and there are no rows. A program's own tool
 * (or a published one it is licensed to use) is typed in over one of these.
 */
export interface BlankScale {
  id: string;
  name: string;
  about: string;
  make: () => Assessment;
}

export const BLANK_SCALES: BlankScale[] = [
  {
    id: 'checklist',
    name: 'Checklist',
    about: 'Each row is done or not done.',
    make: () => ({
      levels: [
        { id: 'done', label: 'Done' },
        { id: 'not-done', label: 'Not done' },
      ],
      notApplicable: 'Not applicable',
      rows: [],
    }),
  },
  {
    id: 'three',
    name: 'Three levels',
    about: 'Each row has three levels, with room to describe each.',
    make: () => ({
      levels: [
        { id: 'met', label: 'Met' },
        { id: 'partly', label: 'Partly met' },
        { id: 'not-met', label: 'Not met' },
      ],
      rows: [],
    }),
  },
  {
    id: 'four',
    name: 'Four levels',
    about: 'A numbered scale from 4 down to 1, with "not observed".',
    make: () => ({
      levels: [
        { id: 'l4', label: '4', value: 4 },
        { id: 'l3', label: '3', value: 3 },
        { id: 'l2', label: '2', value: 2 },
        { id: 'l1', label: '1', value: 1 },
      ],
      notApplicable: 'Not observed',
      rows: [],
    }),
  },
];
