import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Answer {
  error: { code?: string; message: string } | null;
  status: number;
  data?: unknown[] | null;
}
interface Call {
  table: string;
  op: 'update' | 'insert';
  body: Record<string, unknown>;
  answer: (a: Answer) => void;
}

/** Every write waits until the test answers it, so the order of answers is the test's to choose. */
const calls: Call[] = [];
const write = (table: string, op: Call['op'], body: Record<string, unknown>) =>
  new Promise<Answer>((answer) => calls.push({ table, op, body, answer }));
const from = (table: string) => ({
  update: (body: Record<string, unknown>) => ({
    eq: () => ({ select: () => write(table, 'update', body) }),
  }),
  insert: (body: Record<string, unknown>) => write(table, 'insert', body),
});
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ from }),
}));
vi.mock('@/adapters/auth', () => ({ localUserId: () => 'u1' }));

const { outcomeOf, saveMe, setConsent } = await import('./data');
const { queryClient } = await import('@/app/queryClient');
type MeData = import('./data').MeData;

const KEY = ['client', 'u1', 'me'];
const base: MeData = {
  fullName: 'Ana',
  locale: 'en',
  timezone: 'Europe/London',
  reminderTime: '08:00',
  remindersEnabled: true,
  theme: 'system',
  consents: [],
};
const shown = () => queryClient.getQueryData<MeData>(KEY);
const ok: Answer = { error: null, status: 200, data: [{ id: 'u1' }] };
const no: Answer = { error: { message: 'unavailable' }, status: 503, data: null };
const settle = () => new Promise((r) => setTimeout(r, 0));
/** The n-th write, once it has been sent. */
const sent = async (n: number) => {
  await vi.waitFor(() => {
    expect(calls.length).toBeGreaterThan(n);
  });
  return calls[n] as Call;
};

beforeEach(() => {
  calls.length = 0;
  queryClient.clear();
  queryClient.setQueryData(KEY, base);
  vi.restoreAllMocks();
});

describe('outcomeOf', () => {
  it('tells no answer, a refusal and a save apart', () => {
    expect(outcomeOf([{ error: { message: 'Failed to fetch' }, status: 0 }])).toBe('failed');
    expect(outcomeOf([ok, { error: { message: 'denied' }, status: 403 }])).toBe('refused');
    expect(outcomeOf([{ error: null, status: 200, data: [] }])).toBe('refused');
    expect(outcomeOf([ok, ok])).toBe('saved');
  });
});

describe('saveMe', () => {
  it('shows a change in the same tick, before the server answers', async () => {
    const saved = saveMe({ theme: 'dark' });
    expect(shown()?.theme).toBe('dark');
    (await sent(0)).answer(ok);
    expect(await saved).toBe('saved');
    expect(shown()?.theme).toBe('dark');
  });

  it('sends one save after another, in the order they were made, even if answers come late', async () => {
    const first = saveMe({ locale: 'es' });
    const second = saveMe({ theme: 'dark' });
    const a = await sent(0);
    await settle();
    expect(calls).toHaveLength(1);
    expect(a.body).toEqual({ locale: 'es' });
    a.answer(ok);
    const b = await sent(1);
    expect(b.body).toEqual({ theme: 'dark' });
    b.answer(ok);
    expect(await Promise.all([first, second])).toEqual(['saved', 'saved']);
  });

  it('puts back only what a refused change set, and leaves a newer change alone', async () => {
    const language = saveMe({ locale: 'es', reminderTime: '07:00' });
    const reminder = saveMe({ reminderTime: '09:00' });
    (await sent(0)).answer(no);
    expect(await language).toBe('refused');
    // The language goes back; the reminder has been changed since, so it stays as the client left it.
    expect(shown()).toMatchObject({ locale: 'en', reminderTime: '09:00' });
    (await sent(1)).answer(ok);
    expect(await reminder).toBe('saved');
    expect(shown()).toMatchObject({ locale: 'en', reminderTime: '09:00' });
  });

  it('puts the change back when there is no answer at all', async () => {
    const saved = saveMe({ remindersEnabled: false });
    expect(shown()?.remindersEnabled).toBe(false);
    (await sent(0)).answer({ error: { message: 'Failed to fetch' }, status: 0 });
    expect(await saved).toBe('failed');
    expect(shown()?.remindersEnabled).toBe(true);
  });

  it("reloads the server's view only once every save is answered", async () => {
    const reload = vi.spyOn(queryClient, 'invalidateQueries');
    const first = saveMe({ theme: 'dark' });
    const second = saveMe({ theme: 'light' });
    (await sent(0)).answer(ok);
    await first;
    expect(reload).not.toHaveBeenCalled();
    (await sent(1)).answer(ok);
    await second;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith({ queryKey: KEY });
  });

  it('reloads every screen when a new time zone was saved, even if a later save came after it', async () => {
    const reload = vi.spyOn(queryClient, 'invalidateQueries');
    const zone = saveMe({ timezone: 'Europe/Madrid' });
    const theme = saveMe({ theme: 'dark' });
    (await sent(0)).answer(ok);
    (await sent(1)).answer(ok);
    await Promise.all([zone, theme]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith({ queryKey: ['client', 'u1'] });
  });

  it('writes the time zone and the theme to their own tables in one save', async () => {
    const saved = saveMe({ timezone: 'Europe/Madrid', reminderTime: null, theme: 'dark' });
    const [a, b] = [await sent(0), await sent(1)];
    expect([a.table, a.body]).toEqual(['profiles', { timezone: 'Europe/Madrid', reminder_time: null }]);
    expect([b.table, b.body]).toEqual(['client_settings', { theme: 'dark' }]);
    a.answer(ok);
    b.answer(no);
    expect(await saved).toBe('refused');
    expect(shown()).toMatchObject({ timezone: 'Europe/London', reminderTime: '08:00', theme: 'system' });
  });
});

describe('setConsent', () => {
  it('records the event under the id it is given and shows it at once', async () => {
    const reload = vi.spyOn(queryClient, 'invalidateQueries');
    const saved = setConsent('voice_notes', true, 'id-1');
    const call = await sent(0);
    expect(call).toMatchObject({
      table: 'consents',
      op: 'insert',
      body: { user_id: 'u1', client_generated_id: 'id-1', kind: 'voice_notes', granted: true },
    });
    call.answer({ error: null, status: 201, data: null });
    expect(await saved).toBe('saved');
    expect(shown()?.consents).toEqual([expect.objectContaining({ kind: 'voice_notes', granted: true })]);
    expect(reload).toHaveBeenCalledWith({ queryKey: ['client', 'u1'] });
  });

  it('counts a second copy of the same change as saved (the first one landed)', async () => {
    const saved = setConsent('health_data', false, 'id-1');
    (await sent(0)).answer({ error: { code: '23505', message: 'duplicate key' }, status: 409 });
    expect(await saved).toBe('saved');
  });

  it("reloads after no answer, since the event may have landed; not after the server's no", async () => {
    const reload = vi.spyOn(queryClient, 'invalidateQueries');
    const lost = setConsent('health_data', false, 'id-1');
    (await sent(0)).answer({ error: { message: 'Failed to fetch' }, status: 0 });
    expect(await lost).toBe('failed');
    expect(reload).toHaveBeenCalledWith({ queryKey: ['client', 'u1'] });
    reload.mockClear();
    const refused = setConsent('health_data', false, 'id-2');
    (await sent(1)).answer({ error: { code: '42501', message: 'denied' }, status: 403 });
    expect(await refused).toBe('refused');
    expect(reload).not.toHaveBeenCalled();
    expect(shown()?.consents).toEqual([]);
  });
});
