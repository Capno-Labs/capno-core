import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * signInWithTokenHash is the receiving end of a cross-origin sign-in link.
 * The property under test: nothing is persisted, and no sign-in listener
 * (the outbox upload) runs, unless the token belongs to the account the
 * link named.
 */

const HASH = 'd'.repeat(56);

const real = {
  auth: {
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
    setSession: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
  },
  from: vi.fn(),
};
const probe = { auth: { verifyOtp: vi.fn(), signOut: vi.fn() } };

vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => real,
  createEphemeralSupabase: () => probe,
}));

async function freshStore() {
  vi.resetModules();
  return import('./authStore');
}

beforeEach(() => {
  vi.clearAllMocks();
  real.auth.setSession.mockResolvedValue({ data: {}, error: null });
  real.from.mockReturnValue({
    select: () => ({ eq: () => ({ single: async () => ({ data: { display_name: 'Ana', role: 'faculty' }, error: null }) }) }),
  });
  probe.auth.signOut.mockResolvedValue({ error: null });
  probe.auth.verifyOtp.mockResolvedValue({
    data: {
      user: { id: 'u1', email: 'Ana@Example.org' },
      session: { access_token: 'at', refresh_token: 'rt' },
    },
    error: null,
  });
});

describe('signInWithTokenHash', () => {
  it('adopts the session only after the identity matches the link (case-insensitive)', async () => {
    const { useAuthStore, onSignedIn } = await freshStore();
    const listener = vi.fn();
    onSignedIn(listener);

    const result = await useAuthStore.getState().signInWithTokenHash(HASH, 'magiclink', 'ana@example.org');

    expect(result).toEqual({ ok: true });
    expect(probe.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: HASH, type: 'magiclink' });
    expect(real.auth.setSession).toHaveBeenCalledWith({ access_token: 'at', refresh_token: 'rt' });
    expect(useAuthStore.getState().status).toBe('signed_in');
    expect(useAuthStore.getState().user).toEqual({ id: 'u1', email: 'Ana@Example.org' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('drops a token that belongs to a different account: nothing persisted, no listener, session revoked locally', async () => {
    const { useAuthStore, onSignedIn } = await freshStore();
    const listener = vi.fn();
    onSignedIn(listener);

    // The link said "victim@…", the token is the attacker's.
    const result = await useAuthStore.getState().signInWithTokenHash(HASH, 'magiclink', 'victim@example.org');

    expect(result.ok).toBe(false);
    expect(real.auth.setSession).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).not.toBe('signed_in');
    expect(probe.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('never replaces an existing session', async () => {
    const { useAuthStore } = await freshStore();
    useAuthStore.setState({ status: 'signed_in', user: { id: 'me', email: 'me@example.org' } });

    const result = await useAuthStore.getState().signInWithTokenHash(HASH, 'magiclink', 'ana@example.org');

    expect(result.ok).toBe(false);
    expect(probe.auth.verifyOtp).not.toHaveBeenCalled();
    expect(real.auth.setSession).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe('me');
  });

  it('reports an expired or used token without persisting anything', async () => {
    probe.auth.verifyOtp.mockResolvedValue({ data: { user: null, session: null }, error: { message: 'expired' } });
    const { useAuthStore } = await freshStore();

    const result = await useAuthStore.getState().signInWithTokenHash(HASH, 'magiclink', 'ana@example.org');

    expect(result).toEqual({ ok: false, error: 'expired' });
    expect(real.auth.setSession).not.toHaveBeenCalled();
  });
});

describe('another account on the same device', () => {
  type Listener = (event: string, session: { user: { id: string; email: string } } | null) => void;
  const user = (id: string) => ({ user: { id, email: `${id}@example.org` } });
  beforeEach(() => void vi.stubGlobal('window', {}));
  afterEach(() => void vi.unstubAllGlobals());

  it('signed in from another tab: it is the one here too, with its own profile', async () => {
    let tell: Listener = () => {};
    real.auth.getSession.mockResolvedValue({ data: { session: user('ana') } });
    real.auth.onAuthStateChange.mockImplementation((listener: Listener) => void (tell = listener));
    const { useAuthStore, isCloudFaculty } = await freshStore();
    useAuthStore.getState().init();
    await vi.waitFor(() => expect(isCloudFaculty()).toBe(true));

    tell('SIGNED_IN', user('ben')); // this tab was not told that Ana signed out
    expect(useAuthStore.getState().user?.id).toBe('ben');
    expect(isCloudFaculty()).toBe(false); // not on Ana's profile
    await vi.waitFor(() => expect(isCloudFaculty()).toBe(true));
  });

  it('a profile that comes after its account has signed out is not taken for the next one', async () => {
    const answers: (() => void)[] = [];
    real.auth.signInWithPassword.mockImplementation(async ({ email }: { email: string }) => ({ data: { user: { id: email, email } }, error: null }));
    real.auth.signOut.mockResolvedValue({ error: null });
    real.from.mockReturnValue({
      select: () => ({
        eq: (_: string, id: string) => ({
          single: () =>
            new Promise((answer) => answers.push(() => answer({ data: { display_name: id, role: id === 'ana' ? 'faculty' : 'student' }, error: null }))),
        }),
      }),
    });
    const { useAuthStore, onSignedIn, isCloudFaculty } = await freshStore();
    const listener = vi.fn();
    onSignedIn(listener);
    const ana = useAuthStore.getState().signIn('ana', 'x');
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await useAuthStore.getState().signOut();
    const ben = useAuthStore.getState().signIn('ben', 'x');
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]();
    await ana;
    expect(isCloudFaculty()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    answers[1]();
    await ben;
    expect(useAuthStore.getState().profile?.displayName).toBe('ben');
  });
});
