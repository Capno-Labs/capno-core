import { describe, expect, it } from 'vitest';
import {
  DEVICE_KEY,
  deviceId,
  keepNextSeq,
  keepWaitingInputs,
  nextSeq,
  readStationLink,
  SEQ_KEY,
  stationKeyName,
  waitingInputs,
  type TabStorage,
} from './device';
import { stationSecret, stationUrl } from './line';
import { stationMessageSchema } from './wire';

/** A tab's storage, as a plain map. */
function tab(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  const storage: TabStorage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
  };
  return { storage, kept };
}

/** Storage a browser refuses. */
const blocked: TabStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};

const secret = stationSecret(Uint8Array.from({ length: 32 }, (_, i) => i * 7));
const other = stationSecret(Uint8Array.from({ length: 32 }, (_, i) => i * 11 + 3));
const validCode = (code: string) => /^[A-Z0-9]{4}$/.test(code);
const parts = (url: string) => {
  const parsed = new URL(url);
  return { search: parsed.search, hash: parsed.hash };
};

describe('a station’s link', () => {
  it('gives the code and the secret, and the secret is kept for the tab', () => {
    const { storage, kept } = tab();
    const { search, hash } = parts(stationUrl('https://sim.example', 'AB12', secret));
    expect(readStationLink(search, hash, storage, validCode)).toEqual({ code: 'AB12', secret, fromLink: true });
    expect(kept.get('capno:station-key:v1:AB12')).toBe(secret);
  });

  it('is found again after a reload, once the secret is out of the address bar', () => {
    const { storage } = tab();
    const { search, hash } = parts(stationUrl('https://sim.example', 'AB12', secret));
    readStationLink(search, hash, storage, validCode);
    expect(readStationLink(search, '', storage, validCode)).toEqual({ code: 'AB12', secret, fromLink: false });
  });

  it('with a new secret replaces the one kept', () => {
    const { storage } = tab();
    readStationLink('?code=AB12', `#k=${secret}`, storage, validCode);
    expect(readStationLink('?code=AB12', `#k=${other}`, storage, validCode)?.secret).toBe(other);
    expect(readStationLink('?code=AB12', '', storage, validCode)?.secret).toBe(other);
  });

  it('keeps one session’s secret apart from another’s', () => {
    const { storage } = tab();
    readStationLink('?code=AB12', `#k=${secret}`, storage, validCode);
    expect(readStationLink('?code=CD34', '', storage, validCode)).toBeNull();
  });

  it('reads the code in capitals, as the line does', () => {
    const { storage } = tab();
    expect(readStationLink('?code=ab12', `#k=${secret}`, storage, validCode)?.code).toBe('AB12');
    expect(stationKeyName('ab12')).toBe('capno:station-key:v1:AB12');
  });

  it('is nothing without a code, without a secret, or with something that is not one', () => {
    const { storage, kept } = tab();
    expect(readStationLink('', `#k=${secret}`, storage, validCode)).toBeNull();
    expect(readStationLink('?code=TOOLONG', `#k=${secret}`, storage, validCode)).toBeNull();
    expect(readStationLink('?code=AB12', '', storage, validCode)).toBeNull();
    expect(readStationLink('?code=AB12', '#k=short', storage, validCode)).toBeNull();
    expect(readStationLink('?code=AB12', `#key=${secret}`, storage, validCode)).toBeNull();
    expect(kept.size).toBe(0);
  });

  it('does not take what is kept for a secret unless it is one', () => {
    const { storage } = tab({ 'capno:station-key:v1:AB12': 'not a secret' });
    expect(readStationLink('?code=AB12', '', storage, validCode)).toBeNull();
  });

  it('still opens where the browser refuses storage, until the page is reloaded', () => {
    for (const storage of [blocked, null]) {
      expect(readStationLink('?code=AB12', `#k=${secret}`, storage, validCode)).toEqual({ code: 'AB12', secret, fromLink: true });
      expect(readStationLink('?code=AB12', '', storage, validCode)).toBeNull();
    }
  });
});

describe('a station’s name', () => {
  const counting = (bytes: Uint8Array) => bytes.map((_, i) => i * 5);

  it('is made once and is the same for as long as the tab is open', () => {
    const { storage, kept } = tab();
    const made = deviceId(storage, counting);
    expect(made).toMatch(/^station-[a-z0-9]{16}$/);
    expect(kept.get(DEVICE_KEY)).toBe(made);
    expect(deviceId(storage, () => new Uint8Array(16).fill(9))).toBe(made);
  });

  it('is one the line carries', () => {
    const made = deviceId(tab().storage, counting);
    expect(stationMessageSchema.safeParse({ t: 'hello', device: made }).success).toBe(true);
  });

  it('differs between tabs', () => {
    const one = deviceId(tab().storage, (bytes) => bytes.fill(1));
    const two = deviceId(tab().storage, (bytes) => bytes.fill(2));
    expect(one).not.toBe(two);
  });

  it('is made afresh when what is kept is not a name', () => {
    const { storage } = tab({ [DEVICE_KEY]: 'someone else' });
    expect(deviceId(storage, counting)).toMatch(/^station-[a-z0-9]{16}$/);
  });

  it('is still made where the browser refuses storage', () => {
    expect(deviceId(blocked, counting)).toMatch(/^station-[a-z0-9]{16}$/);
    expect(deviceId(null, counting)).toMatch(/^station-[a-z0-9]{16}$/);
  });
});

describe('the number of a station’s next message', () => {
  it('is 1 until one is kept, and then what was kept', () => {
    const { storage, kept } = tab();
    expect(nextSeq(storage)).toBe(1);
    keepNextSeq(storage, 14);
    expect(kept.get(SEQ_KEY)).toBe('14');
    expect(nextSeq(storage)).toBe(14);
  });

  it('is 1 when what is kept is not a number a message can have', () => {
    for (const value of ['', 'abc', '0', '-2', '1.5', 'Infinity']) {
      expect(nextSeq(tab({ [SEQ_KEY]: value }).storage)).toBe(1);
    }
  });

  it('is 1 where the browser refuses storage', () => {
    keepNextSeq(blocked, 5);
    expect(nextSeq(blocked)).toBe(1);
    expect(nextSeq(null)).toBe(1);
  });
});

describe('what a station had sent and not had acknowledged', () => {
  const press = (seq: number) => ({ t: 'input' as const, device: 'station-one', seq, actions: [{ type: 'call_help' }] });

  it('is kept by session, and read back as it was', () => {
    const { storage, kept } = tab();
    keepWaitingInputs(storage, 'ab2c', [press(3), press(4)]);
    expect([...kept.keys()]).toEqual(['capno:station-queue:v1:AB2C']);
    expect(waitingInputs(storage, 'AB2C')).toEqual([press(3), press(4)]);
    expect(waitingInputs(storage, 'ZZ99')).toEqual([]);
    keepWaitingInputs(storage, 'AB2C', []);
    expect(waitingInputs(storage, 'AB2C')).toEqual([]);
  });

  it('is nothing where nothing was kept, storage is refused, or what is there is not messages', () => {
    expect(waitingInputs(null, 'AB2C')).toEqual([]);
    expect(waitingInputs(blocked, 'AB2C')).toEqual([]);
    expect(() => keepWaitingInputs(blocked, 'AB2C', [press(1)])).not.toThrow();
    for (const junk of ['not json', '{}', '"text"', JSON.stringify([{ t: 'hello', device: 'x' }, { t: 'input', device: 'x', seq: 0, actions: [{}] }, null])]) {
      const { storage } = tab({ 'capno:station-queue:v1:AB2C': junk });
      expect(waitingInputs(storage, 'AB2C'), junk).toEqual([]);
    }
  });
});
