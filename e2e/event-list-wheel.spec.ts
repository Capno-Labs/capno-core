import { expect, test } from './fixtures';

/**
 * One turn of the wheel is enough: while the event list is following the
 * case, on the way back to it and after an event fires, the instructor's
 * hand wins at once and the list stays where it was put.
 *
 * A real turn, sent to the browser, and nothing here sets the position: a
 * test that did would stop what it is looking for. In desktop browsers, as a
 * tablet has no wheel.
 */
test.use({ viewport: { width: 1440, height: 700 }, contextOptions: { reducedMotion: 'no-preference' } });

const LIST = '[data-flow-list]';

for (const how of ['back from Now', 'after Fire'] as const) {
  for (const [when, turn] of [
    ['as the list goes', -900],
    ['as the list goes', -40],
    ['once it is still', -900],
  ] as const) {
    test(`${how}, the wheel turned ${-turn} up ${when}: the list goes where it is turned and stays`, async ({ page }) => {
      await page.goto('/faculty/run/laryngospasm-lma');
      await page.locator('[data-tour="start"]').click();
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
      await page.getByRole('tab', { name: 'All events', exact: true }).click();
      const list = page.locator(LIST);
      await list.hover();
      await page.waitForTimeout(500);
      const at = await list.evaluate(
        async (el, [how, when]) => {
          const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
          const tab = (name: string) => [...document.querySelectorAll<HTMLElement>('[role=tab]')].find((t) => t.textContent!.trim() === name)!.click();
          const n = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
          const fire = async (times: number, then: number) => {
            for (let i = 1; i <= times; i++) {
              n();
              await wait(i < times ? 470 : then);
            }
          };
          let from = 0;
          if (how === 'back from Now') {
            tab('Now');
            await wait(470);
            await fire(6, 1200);
            tab('All events');
          } else {
            await fire(4, 2900);
            from = el.scrollTop;
            n();
          }
          for (const until = performance.now() + 4000; Math.abs(el.scrollTop - from) < 1; ) {
            if (performance.now() > until) return null;
            await new Promise(requestAnimationFrame);
          }
          if (when === 'once it is still') await wait(1000);
          return { from, top: el.scrollTop };
        },
        [how, when] as const,
      );
      expect(at, 'the list went to the event that fired').not.toBeNull();
      // What came of the turn, told if it fails: what was under the pointer,
      // each turn the page heard, and each place the list then took.
      const box = (await list.boundingBox())!;
      const pointer = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await list.evaluate((el, { x, y }) => {
        const name = (on: EventTarget | null) => {
          const node = on as HTMLElement | null;
          return node ? `${node.tagName} ${el.contains(node) ? 'in the list' : 'outside the list'}: ${(node.textContent ?? '').trim().slice(0, 40)}` : 'nothing';
        };
        const told: string[] = [`under the pointer: ${name(document.elementFromPoint(x, y))}`, `at ${el.scrollTop} of ${el.scrollHeight - el.clientHeight}`];
        (window as unknown as { told: string[] }).told = told;
        const from = performance.now();
        const at = () => `${Math.round(performance.now() - from)} ms`;
        window.addEventListener('wheel', (e) => told.push(`${at()}: wheel ${e.deltaY} on ${name(e.target)}, list at ${el.scrollTop}`), { capture: true, passive: true });
        let last = el.scrollTop;
        let high = el.scrollHeight;
        const look = () => {
          if (el.scrollTop !== last || el.scrollHeight !== high) told.push(`${at()}: list at ${el.scrollTop}, ${el.scrollHeight} high`);
          last = el.scrollTop;
          high = el.scrollHeight;
          requestAnimationFrame(look);
        };
        look();
      }, pointer);
      const told = () => page.evaluate(() => (window as unknown as { told: string[] }).told.join('\n'));
      // What the instructor reads after the turn keeps its place on the
      // screen from then on, through the put-away of the last card.
      await page.mouse.wheel(0, turn);
      await page.waitForTimeout(600);
      const reading = () =>
        list.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const cards = [...el.querySelectorAll<HTMLElement>('[data-flow-card]')];
          const card = cards.find((c) => c.dataset.read) ?? cards.find((c) => c.getBoundingClientRect().top > box.top + 1)!;
          card.dataset.read = 'yes';
          return { top: el.scrollTop, card: card.getBoundingClientRect().top };
        });
      const put = await reading();
      if (Math.abs(put.top - at!.top) < 3) {
        // Is it this turn that was lost, or does the list not turn at all?
        await page.mouse.wheel(0, turn);
        await page.waitForTimeout(600);
        throw new Error(`the first turn did not move the list; a second was sent\n${await told()}`);
      }
      if (turn === -900) expect(put.top, await told()).toBeLessThan(3);
      else expect(put.top, await told()).toBeLessThan(at!.top - 10);
      await page.waitForTimeout(2600);
      const after = await reading();
      if (turn === -900) expect(after.top, await told()).toBeLessThan(3);
      else expect(Math.abs(after.card - put.card), await told()).toBeLessThan(3);
    });
  }
}
