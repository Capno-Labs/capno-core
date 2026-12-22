import { expect, test } from './fixtures';

/**
 * One turn of the wheel is enough: while the event list is following the
 * case, on the way back to it and after an event fires, the instructor's
 * hand wins at once and the list stays where it was put.
 *
 * A card that is put away has the browser move the list, to keep what is in
 * view where it is, and WebKit then drops a turn it has not drawn yet. So no
 * card is put away while the wheel turns (the last test here). A single turn
 * that reaches the page in the very frame of the put-away is still dropped,
 * and none is made then once the list is still.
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
            await fire(6, 2300);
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
          if (when === 'once it is still') await wait(3200);
          return { from, top: el.scrollTop };
        },
        [how, when] as const,
      );
      expect(at, 'the list went to the event that fired').not.toBeNull();
      // Where the list is, and where on the screen the next event's card is.
      const reading = () =>
        list.evaluate((el) => ({ top: el.scrollTop, card: el.querySelector('[data-flow-state="next"]')!.getBoundingClientRect().top }));
      const before = await reading();
      // One turn and no other. Waited for: the CI runner takes most of a
      // second to draw what a turn did, and a turn that is lost never comes.
      await page.mouse.wheel(0, turn);
      const there = async () => {
        const { top, card } = await reading();
        // To the very top, or as far as it was turned: when a card above is
        // put away the list is less far down, and what is read stays.
        return turn === -900 ? top : Math.abs(card - before.card + turn);
      };
      await expect.poll(there, { timeout: 10_000, intervals: [50] }).toBeLessThan(3);
      // And it stays there, through the put-away of the last card.
      await page.waitForTimeout(2600);
      expect(await there()).toBeLessThan(3);
    });
  }
}

test('a finished card is not put away while the wheel turns, and is once it has been still', async ({ page }) => {
  await page.goto('/faculty/run/laryngospasm-lma');
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await page.getByRole('tab', { name: 'All events', exact: true }).click();
  const sinceTurn = await page.locator(LIST).evaluate(async (el) => {
    const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
    const n = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    for (let i = 1; i <= 4; i++) {
      n();
      await wait(i < 4 ? 470 : 2900);
    }
    // The one that fires is held open for 2 s, and then goes to the Done line.
    const id = el.querySelector<HTMLElement>('[data-flow-state="next"]')!.dataset.flowCard!;
    const open = () => {
      const card = el.querySelector(`[data-flow-card="${id}"]`);
      return card !== null && !card.closest('[data-flow-done-group]');
    };
    n();
    let turnedAt = 0;
    for (let i = 0; i < 2; i++) {
      await wait(900);
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true }));
      turnedAt = performance.now();
    }
    for (const until = turnedAt + 8000; open() && performance.now() < until; ) await wait(10);
    return open() ? null : performance.now() - turnedAt;
  });
  expect(sinceTurn, 'the card was put away in the end').not.toBeNull();
  expect(sinceTurn!).toBeGreaterThan(950);
});
