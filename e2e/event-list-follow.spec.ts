import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The event list follows the case (`useListFollow`): the event that fired
 * last and the next one stay in view while finished cards are put away two
 * seconds after they were fired or marked, and the list keeps still once
 * the instructor has moved it.
 *
 * What went wrong here went wrong within a few hundredths of a second, so
 * the presses are timed in the page and not from the test.
 */
test.use({ viewport: { width: 1440, height: 700 } });

interface Tools {
  n: () => void;
  tab: (name: string) => void;
  wait: (ms: number) => Promise<void>;
  /** Until the page has drawn itself this many times: on a slow machine a wait can be over before it has once. */
  drawn: (times: number) => Promise<void>;
  /** Until the list has not moved for most of a second. */
  rest: () => Promise<void>;
  list: HTMLElement;
  seen: (state: string) => boolean | null;
}
declare global {
  interface Window {
    run: Tools;
  }
}

/** Presses of N closer than this are taken for one. */
const APART = 470;
/** Longer than a card is held open, and the glide after it. */
const OVER = 2700;

async function open(page: Page) {
  await page.goto('/faculty/run/laryngospasm-lma');
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await page.getByRole('tab', { name: 'All events', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Show all', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('[data-flow-list]')!;
    const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
    window.run = {
      list,
      wait,
      drawn: async (times) => {
        for (let i = 0; i < times; i++) await new Promise(requestAnimationFrame);
      },
      n: () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })),
      tab: (name) => [...document.querySelectorAll<HTMLElement>('[role=tab]')].find((t) => t.textContent!.trim() === name)!.click(),
      rest: async () => {
        for (let was = -1, still = 0; still < 8; was = list.scrollTop) {
          await wait(100);
          still = list.scrollTop === was ? still + 1 : 0;
        }
      },
      seen: (state) => {
        const card = [...list.querySelectorAll(`[data-flow-state="${state}"]`)].at(-1);
        if (!card) return null;
        const box = list.getBoundingClientRect();
        const { top, bottom } = card.getBoundingClientRect();
        return top >= box.top - 1 && bottom <= box.bottom + 1;
      },
    };
  });
  await page.waitForTimeout(500);
}

// The case's first three events have nothing to mark: all three go to the
// Done line, one after the other. The sixth has, and stays to be marked.
for (const [fires, looked, waits] of [
  [3, 'next', [1000, 1700, 1800, 1900, 2000]],
  [6, 'watching', [1000, 1500, 1800, 2000]],
] as const) {
  for (const back of waits) {
    test(`${fires} events fired behind a tab, and back ${back} ms after the last: the ${looked} card is in view at rest`, async ({ page }) => {
      await open(page);
      const seen = await page.evaluate(
        async ([fires, looked, back, apart, over]) => {
          const { n, tab, wait, rest, seen } = window.run;
          tab('Now');
          await wait(apart);
          for (let i = 1; i <= fires; i++) {
            n();
            await wait(i < fires ? apart : back);
          }
          tab('All events');
          await wait(over);
          await rest();
          return seen(looked);
        },
        [fires, looked, back, APART, OVER] as const,
      );
      expect(seen).toBe(true);
    });
  }
}

test('left while cards are still to be put away, the list has the next event in view on the way back', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([apart, over]) => {
      const { n, tab, wait, rest, seen } = window.run;
      for (let i = 0; i < 5; i++) {
        n();
        await wait(apart);
      }
      tab('Now');
      await wait(over);
      tab('All events');
      await rest();
      return seen('next');
    },
    [APART, OVER] as const,
  );
  expect(seen).toBe(true);
});

test('an event with nothing to mark does not push the next one out of view while its card is held', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([apart, over]) => {
      const { n, wait, seen } = window.run;
      for (let i = 0; i < 4; i++) {
        n();
        await wait(apart);
      }
      await wait(over);
      n();
      // Before its card is put away, and after.
      await wait(1200);
      const held = seen('next');
      await wait(over);
      return [held, seen('next')];
    },
    [APART, OVER] as const,
  );
  expect(seen).toEqual([true, true]);
});

test('an event fired far down the list stays in view, and once the instructor scrolls away a mark does not take the list back', async ({ page }) => {
  await open(page);
  const at = await page.evaluate(async (over) => {
    const { list, wait, rest } = window.run;
    const id = [...list.querySelectorAll<HTMLElement>('[data-flow-card]')][8].dataset.flowCard;
    const card = () => list.querySelector<HTMLElement>(`[data-flow-card="${id}"]`)!;
    const inView = () => {
      const box = list.getBoundingClientRect();
      const { top, bottom } = card().getBoundingClientRect();
      return top >= box.top - 1 && bottom <= box.bottom + 1;
    };
    card().querySelector('button')!.click();
    await wait(1200);
    const followed = inView();
    await wait(over);
    const stayed = inView();
    list.scrollTop = 150;
    await rest();
    // What is being read there: it must not move on the screen.
    const box = list.getBoundingClientRect();
    const read = [...list.querySelectorAll('[data-flow-card]')].find((c) => c.getBoundingClientRect().top > box.top + 60)!;
    const before = read.getBoundingClientRect().top;
    card().querySelector<HTMLElement>('button[aria-label$=": Observed"]')!.click();
    await wait(over);
    return { followed, stayed, moved: Math.abs(read.getBoundingClientRect().top - before) };
  }, OVER);
  expect(at).toMatchObject({ followed: true, stayed: true });
  expect(at.moved).toBeLessThan(3);
});

for (const [what, act] of [
  ['scrolled', () => window.run.list.scrollTo({ top: 0 })],
  ['opened Show all', () => [...document.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Show all')!.click()],
  [
    'opened the Done line',
    () => {
      window.run.list.scrollTop = 0;
      window.run.list.querySelector<HTMLElement>('[data-flow-done-group] > button')!.click();
    },
  ],
] as const) {
  test(`once the instructor has ${what} after a fire, the list keeps still when the fired card is put away`, async ({ page }) => {
    await open(page);
    await page.evaluate(
      async ([apart, over]) => {
        const { n, wait, drawn } = window.run;
        for (let i = 0; i < 4; i++) {
          n();
          await wait(apart);
        }
        await wait(over);
        n();
        await wait(900);
        await drawn(3);
      },
      [APART, OVER] as const,
    );
    await page.evaluate(act);
    const places = await page.evaluate(async (over) => {
      const { list, wait } = window.run;
      await wait(400);
      const places = [list.scrollTop];
      await wait(over);
      return [...places, list.scrollTop];
    }, OVER);
    expect(Math.abs(places[0] - places[1])).toBeLessThan(3);
  });
}

// Seven events fired and then the last: some cards are held open, some are
// on their way to the Done line, and the list is following the last one
// when Review is pressed.
for (const from of ['Patient', 'All events']) {
  for (const pressed of [450, 1000, 1600, 1850, 1950, 2100]) {
    test(`Review pressed on ${from} ${pressed} ms after the last event: the first event left is in view at rest, and stays where the instructor puts the list`, async ({ page }) => {
      await open(page);
      const at = await page.evaluate(
        async ([from, pressed, apart, over]) => {
          const { list, n, tab, wait, rest, drawn } = window.run;
          for (let i = 0; i < 7; i++) {
            n();
            await wait(apart);
          }
          const cards = [...list.querySelectorAll<HTMLElement>('[data-flow-card]')];
          cards.at(-1)!.querySelector('button')!.click();
          tab(from);
          await wait(pressed);
          document.querySelector<HTMLElement>('[data-review-events]')!.click();
          const inView = () => {
            const box = list.getBoundingClientRect();
            const { top, bottom } = list.querySelector('[data-flow-state="upcoming"]')!.getBoundingClientRect();
            return top >= box.top - 1 && bottom <= box.bottom + 1;
          };
          await wait(300);
          await drawn(4);
          const soon = inView();
          await wait(over);
          await rest();
          const later = inView();
          list.scrollTop = 30;
          await wait(over);
          return { soon, later, put: list.scrollTop };
        },
        [from, pressed, APART, OVER] as const,
      );
      expect(at).toEqual({ soon: true, later: true, put: 30 });
    });
  }
}

/** Where on the screen the last card with actions to mark has its first Observed button. */
const OBSERVED = '[data-flow-state="watching"] button[aria-label$=": Observed"]';

test('a card put away above the one being marked does not move it on the screen, nor bring Fire under the finger', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([apart, over, observed]) => {
      const { list, n, wait, rest } = window.run;
      for (let i = 0; i < 4; i++) {
        n();
        await wait(apart);
      }
      await wait(over);
      n();
      await wait(1000);
      n();
      await wait(700);
      await rest();
      // Every frame from here through the put-aways of both.
      const button = [...list.querySelectorAll<HTMLElement>(observed)].at(-1)!;
      const at = button.getBoundingClientRect();
      const tops: number[] = [];
      let fire = 0;
      for (const until = performance.now() + over; performance.now() < until; ) {
        await new Promise(requestAnimationFrame);
        tops.push(button.getBoundingClientRect().top);
        const under = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
        if (under?.closest('[data-flow-state="next"]')) fire += 1;
      }
      return { fire, moved: Math.max(...tops.map((top) => Math.abs(top - at.top))) };
    },
    [APART, OVER, OBSERVED] as const,
  );
  expect(seen.fire).toBe(0);
  expect(seen.moved).toBeLessThan(3);
});

test('marking a card above the one that fired last does not move that one on the screen', async ({ page }) => {
  await open(page);
  const moved = await page.evaluate(
    async ([apart, over, observed]) => {
      const { list, n, wait, rest } = window.run;
      for (let i = 0; i < 6; i++) {
        n();
        await wait(apart);
      }
      await wait(over);
      await rest();
      const buttons = [...list.querySelectorAll<HTMLElement>(observed)];
      const button = buttons.at(-1)!;
      buttons[0].click();
      await wait(1200);
      const from = button.getBoundingClientRect().top;
      let most = 0;
      for (const until = performance.now() + over; performance.now() < until; ) {
        await new Promise(requestAnimationFrame);
        most = Math.max(most, Math.abs(button.getBoundingClientRect().top - from));
      }
      return most;
    },
    [APART, OVER, OBSERVED] as const,
  );
  expect(moved).toBeLessThan(3);
});

// With the wheel, while the cards of the last events are still being put
// away, which sends the list on again. And by something the list hears
// nothing of (a key, a screen reader), told only by where the list goes:
// that needs the list well under way, and nothing sending it on meanwhile.
for (const [into, by, waits] of [
  [120, 'the wheel', 1200],
  [200, 'the wheel', 1200],
  [350, 'the wheel', 1200],
  [0, 'something it does not hear', OVER],
] as const) {
  test(`moved by ${by} ${into} ms into the way back from another tab, the list stays where the instructor put it`, async ({ page }) => {
    await open(page);
    const at = await page.evaluate(
      async ([into, by, waits, apart, over]) => {
        const { list, n, tab, wait, drawn } = window.run;
        tab('Now');
        await wait(apart);
        for (let i = 1; i <= 6; i++) {
          n();
          await wait(i < 6 ? apart : waits);
        }
        tab('All events');
        // Counted from when it is seen to move: on a slow machine the glide
        // has not been drawn at all by a set time.
        while (list.scrollTop < 40) await drawn(1);
        await drawn(2);
        await wait(into);
        if (by === 'the wheel') list.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }));
        list.scrollTop = 0;
        // A frame of the glide it stopped may still come.
        await wait(100);
        await drawn(2);
        const put = list.scrollTop;
        await wait(over);
        return { put, after: list.scrollTop };
      },
      [into, by, waits, APART, OVER] as const,
    );
    // Where the glide was taking it is 294 down.
    expect(at.put).toBeLessThan(150);
    expect(Math.abs(at.after - at.put)).toBeLessThan(3);
  });
}

test('the list is not sent anywhere under a finger, nor once the finger has moved it', async ({ page }) => {
  await open(page);
  const at = await page.evaluate(
    async ([apart, over]) => {
      const { list, n, wait, rest } = window.run;
      for (let i = 0; i < 4; i++) {
        n();
        await wait(apart);
      }
      await wait(over);
      await rest();
      const card = list.querySelector('[data-flow-state="next"]')!;
      const finger = (type: string, touches: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'touches', { value: Array(touches).fill({}) });
        card.dispatchEvent(e);
      };
      const from = list.scrollTop;
      // Two fingers on one card, one of them lifted: the other is still there.
      finger('touchstart', 1);
      finger('touchstart', 2);
      finger('touchend', 1);
      n();
      await wait(600);
      const under = Math.abs(list.scrollTop - from);
      finger('touchmove', 1);
      list.scrollTop = 20;
      finger('touchend', 0);
      await wait(over);
      const after = list.scrollTop;
      // Lifted: what fires is followed again.
      n();
      await wait(over);
      return { under, after, again: window.run.seen('watching') };
    },
    [APART, OVER] as const,
  );
  expect(at.under).toBeLessThan(3);
  expect(Math.abs(at.after - 20)).toBeLessThan(3);
  expect(at.again).toBe(true);
});

test('a finger that moves on a card that has just fired stops the following, though the card is drawn anew under it', async ({ page }) => {
  await open(page);
  const at = await page.evaluate(
    async ([apart, over]) => {
      const { list, n, wait, rest, drawn } = window.run;
      for (let i = 0; i < 4; i++) {
        n();
        await wait(apart);
      }
      await wait(over);
      await rest();
      const card = list.querySelector('[data-flow-state="next"]')!;
      const finger = (type: string, touches: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'touches', { value: Array(touches).fill({}) });
        card.dispatchEvent(e);
      };
      finger('touchstart', 1);
      n();
      await drawn(3);
      finger('touchmove', 1);
      finger('touchend', 0);
      const from = list.scrollTop;
      await wait(over);
      return { anew: !card.isConnected, moved: Math.abs(list.scrollTop - from) };
    },
    [APART, OVER] as const,
  );
  expect(at.anew).toBe(true);
  expect(at.moved).toBeLessThan(3);
});

test.describe('where the page scrolls and the list does not', () => {
  test.use({ viewport: { width: 820, height: 620 } });
  test('a card put away above the one being read does not move it on the screen', async ({ page }) => {
    await open(page);
    const moved = await page.evaluate(
      async ([apart, over, observed]) => {
        const { list, n, tab, wait } = window.run;
        tab('Now');
        await wait(apart);
        for (let i = 0; i < 6; i++) {
          n();
          await wait(i < 5 ? apart : 300);
        }
        tab('All events');
        await wait(100);
        const button = [...list.querySelectorAll<HTMLElement>(observed)].at(-1)!;
        // At the very top of the page's view, so that no card above it is in
        // view: the browser keeps the first one it can see where it is.
        button.closest('[data-flow-card]')!.scrollIntoView({ block: 'start', behavior: 'instant' });
        await wait(100);
        const from = button.getBoundingClientRect().top;
        await wait(over);
        return Math.abs(button.getBoundingClientRect().top - from);
      },
      [APART, OVER, OBSERVED] as const,
    );
    expect(moved).toBeLessThan(3);
  });
});

for (const [touched, name] of [
  [false, 'a glide the browser drops is taken to its end at once'],
  [true, 'a glide the browser drops is not taken anywhere once the instructor has turned the wheel'],
] as const) {
  test(name, async ({ page }) => {
    await open(page);
    const at = await page.evaluate(
      async ([touched, apart, over]) => {
        const { list, n, wait, rest, seen } = window.run;
        for (let i = 0; i < 4; i++) {
          n();
          await wait(apart);
        }
        await wait(over);
        await rest();
        // WebKit does this now and then on slow frames: here, every time.
        const scrollTo = list.scrollTo.bind(list);
        let dropped = 0;
        list.scrollTo = ((to: ScrollToOptions) => {
          if (to.behavior === 'smooth') dropped += 1;
          else scrollTo(to);
        }) as typeof list.scrollTo;
        const from = list.scrollTop;
        n();
        while (dropped === 0) await wait(10);
        if (touched) list.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, bubbles: true }));
        await wait(1000);
        return { next: seen('next'), moved: Math.abs(list.scrollTop - from) > 3 };
      },
      [touched, APART, OVER] as const,
    );
    expect(at).toEqual(touched ? { next: false, moved: false } : { next: true, moved: true });
  });
}

test('moved in the very moment a card is put away, the list stays where the instructor put it', async ({ page }) => {
  // Right before the card's own two seconds are over, in the same task: the
  // browser has not said that the list was moved when the card goes.
  await page.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    window.setTimeout = ((then: () => void, ms?: number, ...rest: unknown[]) =>
      later(
        () => {
          if (ms === 2000 && document.documentElement.dataset.put === 'now') document.querySelector('[data-flow-list]')!.scrollTop = 0;
          then();
        },
        ms,
        ...rest,
      )) as typeof window.setTimeout;
  });
  await open(page);
  const at = await page.evaluate(
    async ([apart, over]) => {
      const { list, n, wait, rest } = window.run;
      for (let i = 0; i < 4; i++) {
        n();
        await wait(apart);
      }
      await wait(over);
      await rest();
      document.documentElement.dataset.put = 'now';
      n();
      await wait(1500);
      const followed = list.scrollTop > 100;
      await wait(over);
      return { followed, put: list.scrollTop };
    },
    [APART, OVER] as const,
  );
  expect(at).toEqual({ followed: true, put: 0 });
});
