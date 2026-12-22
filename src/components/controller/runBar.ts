/**
 * Where the page scrolls, the run screen's bar sticks at the top of the
 * window (`data-run-bar`) and covers what is scrolled under it. Brings an
 * element that starts under the bar, or above the window, to just below
 * the bar, and says whether the page moved. In a fitted window the page
 * does not scroll and nothing starts under the bar.
 */
export function bringBelowBar(el: HTMLElement): boolean {
  const bar = document.querySelector('[data-run-bar]');
  const by = el.getBoundingClientRect().top - (bar?.getBoundingClientRect().bottom ?? 0) - 8;
  if (by >= -8) return false;
  const was = window.scrollY;
  window.scrollBy({ top: by, behavior: 'instant' });
  return window.scrollY !== was;
}
