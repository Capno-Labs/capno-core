import type { Drug } from './tablet';

/**
 * How a syringe's label is drawn on a learner station, apart from drawing
 * it. No React and no browser API in here.
 *
 * A label is a band of the colour its case gives the syringe, beside the
 * drug's name. A case may give it one marking besides
 * (`SYRINGE_MARKINGS`, `src/lib/rules/case/view.ts`): diagonal white
 * stripes across the colour, or the name on a black bar. Both are there
 * to be seen at a glance, as the colour is: nothing a learner can press
 * or send depends on either, and no rule reads them.
 *
 * No words are ever written on the colour itself, so no colour a case
 * picks can make a name hard to read. A name is in the page's own ink on
 * the page's own panel, or in white on the black bar.
 */

/** The white of a label's stripes, and of a name on the bar. */
export const LABEL_WHITE = '#ffffff';
/** The bar's black. Both are the label's own inks, the same in the light
 *  theme and the dark one, as a printed label is the same in any room. */
export const LABEL_BLACK = '#000000';
/** How wide the stripes are across, in px: three of the colour, three of
 *  white. The band on a tile is ten wide, so both are seen in it. */
export const STRIPE_PX = 3;

/** A colour as a case may write one: a hex colour and nothing else. */
const HEX = /^#[0-9a-fA-F]{3,8}$/;

/**
 * What a label's band is filled with: its colour, or its colour under
 * diagonal white stripes. It is a style and never a class, because the
 * colour is the case's data.
 *
 * A view is something that arrived. The stripes are only ever built
 * around a plain hex colour, so nothing a view carries as a colour is
 * written into a longer style than the one it already was.
 */
export function labelFill(drug: Pick<Drug, 'color' | 'marking'>): string {
  if (drug.marking !== 'stripes' || !HEX.test(drug.color)) return drug.color;
  return `repeating-linear-gradient(135deg, ${drug.color} 0 ${STRIPE_PX}px, ${LABEL_WHITE} ${STRIPE_PX}px ${2 * STRIPE_PX}px)`;
}

/** Whether a drug's name is drawn in white on a black bar. */
export const nameOnBar = (drug: Pick<Drug, 'marking'>): boolean => drug.marking === 'bar';

/** The style of a name on the bar, and no style at all for any other. */
export function nameStyle(drug: Pick<Drug, 'marking'>): { background: string; color: string } | undefined {
  return nameOnBar(drug) ? { background: LABEL_BLACK, color: LABEL_WHITE } : undefined;
}
