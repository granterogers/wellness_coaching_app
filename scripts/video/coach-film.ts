/**
 * The coach's guide film (desktop, 1920 × 1080): signing in, the client list, inviting, a client's
 * page, their programme, the library (a practice's guide, recording and demo video), bookings,
 * email updates and usage. The scene format is the client film's (films.ts); each scene's words are
 * a line of the `coach-guide` script in scripts/voice/scripts.json, the one the AI voice reads, and
 * `d.when(...)` waits for a phrase of it (coach-film.test.ts checks every phrase is there, in order).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FrameLocator, Locator } from '@playwright/test';
import { parseScripts } from '../voice/gemini.ts';
import type { Director } from './director';
import type { Film } from './films';
import { DEMO_CLIENT_ID, demoClip, setupCoach, signedIn } from './demo/coach';

const BRAND = 'Grant Rogers Wellness';
const CLIENT = `/coach/clients/${DEMO_CLIENT_ID}`;
/** Mei Chen, who hasn't given consent for health data. */
const MEI = '/coach/clients/5d2b9c84-7f1a-4e3b-9c65-2a8d4f7e1b09';
const BODY_SCAN = '/coach/library/b1e2c3d4-0004-4a00-8000-00000000a004';

/** The coach guide's words: scripts/voice/scripts.json, the script the AI voice reads. */
const SCRIPT = parseScripts(
  JSON.parse(readFileSync(join(import.meta.dirname, '../voice/scripts.json'), 'utf8')),
)['coach-guide'];
function say(id: string): string {
  const line = SCRIPT?.lines.find((l) => l.id === id);
  if (!line) throw new Error(`scripts.json's coach guide has no line "${id}".`);
  return line.text;
}

/**
 * Opens a coach page. The film signs in once, in its second scene; a scene filmed on its own
 * (`--only`) is signed in here instead (the same session the sign-in leaves).
 */
async function go(d: Director, path: string, ready: (app: FrameLocator) => Locator): Promise<void> {
  await d.page.evaluate((entries) => {
    for (const [k, v] of Object.entries(entries))
      if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
  }, signedIn());
  await d.open(path, ready, 900);
}

/** Opens `path` unless `target` is already on screen: a scene filmed on its own starts there. */
async function from(d: Director, path: string, target: Locator): Promise<void> {
  if (!(await target.isVisible())) await go(d, path, () => target);
}

/** A part of a page: the section (or region) its heading names. */
function part(d: Director, heading: string | RegExp): Locator {
  return d.app
    .locator('section, [role="region"], fieldset')
    .filter({ has: d.app.getByRole('heading', { name: heading }) })
    .first();
}

/** A tab in the coach bar. */
const nav = (d: Director, name: string) =>
  d.app.getByRole('navigation', { name: 'Coach' }).getByRole('link', { name, exact: true });

const quick = { dwell: 120, after: 350 };

export const coachFilm: Film = {
  name: 'coach',
  device: 'desktop',
  subtitles: true,
  setup: setupCoach,
  scenes: [
    {
      id: '01-welcome',
      say: say('01-welcome'),
      act: async (d) => {
        await d.card(BRAND, 'Your guide to the app', 'For the coach');
        await d.when('step by step', 0.8);
        await d.open('/join?next=coach', (app) => app.getByRole('textbox', { name: 'Email' }), 600);
        await d.uncard();
      },
    },
    {
      id: '02-sign-in',
      say: say('02-sign-in'),
      act: async (d) => {
        await d.caption('Signing in', 'Two steps, kept safe.');
        await d.when('email code', -0.3);
        await d.type(d.app.getByRole('textbox', { name: 'Email' }), 'coach@example.com', 22);
        await d.tap(d.app.getByRole('button', { name: 'Send me a code' }), quick);
        await d.type(d.app.getByRole('textbox', { name: '6-digit code' }), '482913', 40);
        const totp = d.app.getByRole('textbox', { name: '6-digit code' });
        await d.app
          .getByRole('heading', { name: 'Enter your authenticator code' })
          .waitFor({ timeout: 15_000 });
        await d.fingerAway();
        await d.when('six-digit code from your authenticator', -0.2);
        await d.glow(totp, { pad: 10 });
        await d.wait(900);
        await d.unglow();
        await d.type(totp, '715226', 45);
        await d.app.getByRole('heading', { level: 1, name: 'Clients' }).waitFor({ timeout: 15_000 });
        await d.fingerAway();
      },
    },
    {
      id: '03-roster',
      say: say('03-roster'),
      act: async (d) => {
        await go(d, '/coach', (app) => app.getByRole('link', { name: 'Ana Ruiz' }));
        await d.caption('01 · Clients', 'Who needs you, first.');
        await d.when('Whoever needs you most', -0.2);
        await d.glow(d.app.getByRole('table').first().getByRole('rowgroup').last(), { pad: 4, radius: 18 });
        await d.when('a voice or video note', -0.2);
        await d.glow(d.app.getByText('Voice or video note waiting').first());
        await d.when('a mood dropping', -0.2);
        await d.glow(d.app.getByText('Mood dropping').first());
        await d.when('a low week', -0.2);
        await d.glow(d.app.getByText('Low week').first());
        await d.when('no activity', -0.2);
        await d.glow(d.app.getByText('No activity').first());
        await d.when('few days', 0.6);
        await d.unglow();
      },
    },
    {
      id: '04-figures',
      say: say('04-figures'),
      act: async (d) => {
        await from(d, '/coach', d.app.getByRole('link', { name: 'Ana Ruiz' }).first());
        const ana = d.app.getByRole('row').filter({ hasText: 'Ana Ruiz' }).first();
        const cell = (n: number) => ana.getByRole('cell').nth(n);
        await d.when('the day of their programme', -0.2);
        await d.glow(cell(1));
        await d.when('last two weeks of practice', -0.2);
        await d.glow(cell(2));
        await d.when('and feeling', -0.2);
        await d.glow(cell(3));
        await d.when('last active', -0.3);
        await d.glow(cell(4));
        await d.when('next session', -0.3);
        await d.glow(cell(5));
        await d.when('together', 0.6);
        await d.unglow();
      },
    },
    {
      id: '05-members',
      say: say('05-members'),
      act: async (d) => {
        await from(d, '/coach', d.app.getByRole('link', { name: 'Ana Ruiz' }).first());
        await d.caption('01 · Clients', 'App members and past clients.');
        const members = d.app.getByRole('table', { name: /keep the app/ });
        await d.when('listed apart', -0.6);
        await d.glow(members, { pad: 6, radius: 22 });
        await d.when('Past clients', -0.2);
        await d.glow(d.app.getByRole('table', { name: /coaching has ended/ }), { pad: 6, radius: 22 });
        await d.when('read-only', 0.6);
        await d.unglow();
      },
    },
    {
      id: '06-invite',
      say: say('06-invite'),
      act: async (d) => {
        await from(d, '/coach', d.app.getByRole('link', { name: 'Ana Ruiz' }).first());
        await d.caption('02 · Inviting', 'A new client, in seconds.');
        const form = part(d, 'Invite a client');
        await d.inView(form);
        await d.when('enter their name', -0.3);
        await d.type(d.app.getByRole('textbox', { name: 'Name' }), 'Leo Fischer', 55);
        await d.type(d.app.getByRole('textbox', { name: 'Email' }), 'leo@example.com', 40);
        await d.when('choose their language', -0.3);
        await d.point(d.app.getByRole('radio', { name: 'English' }), 300);
        await d.when('click Invite', -0.3);
        await d.tap(d.app.getByRole('button', { name: 'Invite', exact: true }), { dwell: 150, after: 600 });
        await d.fingerAway();
        await d.when('show as invited', -0.6);
        await d.scrollTop();
        await d.glow(d.app.getByRole('row').filter({ hasText: 'Leo Fischer' }).first(), { pad: 2 });
        await d.when('show as invited', 1.2);
        await d.unglow();
      },
    },
    {
      id: '07-client',
      say: say('07-client'),
      act: async (d) => {
        await d.caption('03 · A client’s page', 'Everything about Ana, in one place.');
        const ana = d.app.getByRole('link', { name: 'Ana Ruiz' }).first();
        await from(d, '/coach', ana);
        await d.when('Click a name', -0.2);
        await d.tap(ana, { dwell: 150, after: 900 });
        await d.fingerAway();
        await d.when('their photo', -0.2);
        await d.glow(d.app.locator('main .avatar').first(), { pad: 6, radius: 40 });
        await d.when('their status', -0.2);
        await d.glow(d.app.getByRole('region', { name: 'About this client' }), { pad: 8 });
        await d.when('needs your attention', 0.6);
        await d.unglow();
      },
    },
    {
      id: '08-charts',
      say: say('08-charts'),
      act: async (d) => {
        await from(d, CLIENT, part(d, /^Practice, last/));
        await d.when('The practice grid', -0.2);
        await d.glow(part(d, /^Practice, last/), { pad: 2 });
        await d.when('how they’ve been feeling', -0.3);
        await d.glow(part(d, 'Feeling'), { pad: 2 });
        await d.when('programme changes marked', -0.2);
        await d.glow(d.app.getByRole('list', { name: 'Programme changes' }), { pad: 6 });
        await d.when('how each practice', -0.2);
        await d.glow(part(d, /^Each practice/), { pad: 2 });
        await d.when('is going', 0.6);
        await d.unglow();
      },
    },
    {
      id: '09-shared',
      say: say('09-shared'),
      act: async (d) => {
        const feed = part(d, 'What they shared');
        await from(d, CLIENT, feed);
        await d.when('everything they’ve shared', -0.4);
        await d.inView(feed.getByText('Calmer than last week').first());
        await d.glow(feed.getByRole('listitem').first(), { pad: 6 });
        await d.when('Play a voice note', -0.3);
        await d.unglow();
        await d.tap(feed.getByRole('button', { name: 'Play' }).first(), { dwell: 150, after: 400 });
        await d.when('click Mark heard', -0.3);
        await d.tap(feed.getByRole('button', { name: 'Mark heard' }).first(), { dwell: 150, after: 500 });
        await d.fingerAway();
      },
    },
    {
      id: '10-video',
      say: say('10-video'),
      act: async (d) => {
        await from(d, CLIENT, part(d, 'What they shared'));
        const feed = part(d, 'What they shared');
        await d.when('Click Watch', -0.3);
        await d.tap(feed.getByRole('button', { name: 'Watch' }).first(), { dwell: 150, after: 300 });
        await d.fingerAway();
        await d.glow(feed.locator('video').first(), { pad: 6 });
        await d.when('then Mark seen', -0.4);
        await d.unglow();
        await d.tap(feed.getByRole('button', { name: 'Mark seen' }).first(), { dwell: 150, after: 400 });
        await d.fingerAway();
        await d.when('kept for thirty days', -0.3);
        await d.glow(feed.getByText(/^Kept until/).first());
        await d.when('then deleted', 0.6);
        await d.unglow();
      },
    },
    {
      id: '10-reply',
      say: say('10-reply'),
      act: async (d) => {
        const feed = part(d, 'What they shared');
        await from(d, CLIENT, feed);
        const reply = feed.getByRole('button', { name: 'Reply to this voice note' }).first();
        await d.inView(reply);
        await d.when('Click Reply', -0.3);
        await d.tap(reply, { dwell: 150, after: 500 });
        await d.fingerAway();
        // The reply is written in Messages, beside the feed: the note it answers named above the box.
        const messages = part(d, 'Messages');
        const box = messages.getByRole('textbox', { name: /^Message to/ });
        await d.inView(box);
        await d.type(box, 'Lovely to hear. Keep it slow.', 30);
        await d.tap(messages.getByRole('button', { name: 'Send', exact: true }), quick);
        await d.fingerAway();
        await d.when('your written thread', -0.3);
        await d.glow(messages, { pad: 4 });
        await d.when('read it', 0.6);
        await d.unglow();
      },
    },
    {
      id: '11-consent',
      say: say('11-consent'),
      act: async (d) => {
        await d.caption('03 · A client’s page', 'What they choose to share.');
        await go(d, MEI, (app) => app.getByText('Nothing to show'));
        await d.when('Clients choose', -0.2);
        await d.glow(d.app.getByText('No health-data consent').first());
        await d.when('stay private', -0.6);
        await d.glow(d.app.locator('main .state').filter({ hasText: 'Nothing to show' }).first(), {
          pad: 10,
        });
        await d.when('says why', 0.6);
        await d.unglow();
      },
    },
    {
      id: '12-notes',
      say: say('12-notes'),
      act: async (d) => {
        await d.caption('03 · A client’s page', 'For your eyes only.');
        await go(d, CLIENT, (app) => app.getByRole('heading', { name: 'Health information' }));
        await d.when('health answers', -0.3);
        await d.glow(part(d, 'Health information'), { pad: 2 });
        await d.when('changes marked', -0.2);
        await d.glow(d.app.getByText('No · was Yes').first());
        await d.when('private notes', -0.3);
        await d.unglow();
        const note = d.app.getByRole('textbox', { name: 'New note' });
        await d.type(note, 'Ask how hip circles feel after the run.', 32);
        await d.tap(d.app.getByRole('button', { name: 'Save note' }), quick);
        await d.fingerAway();
        await d.when('Only you', -0.2);
        await d.glow(part(d, 'Private notes'), { pad: 2 });
        await d.when('see these', 0.6);
        await d.unglow();
      },
    },
    {
      id: '13-points',
      say: say('13-points'),
      act: async (d) => {
        await from(d, CLIENT, part(d, 'Points and streak'));
        await d.when('how their streak works', -0.4);
        await d.glow(part(d, 'Points and streak'), { pad: 2 });
        await d.when('how many rest days', -0.3);
        await d.glow(part(d, 'Rest days'), { pad: 2 });
        await d.when('each week', 0.6);
        await d.unglow();
      },
    },
    {
      id: '14-sessions',
      say: say('14-sessions'),
      act: async (d) => {
        await d.caption('04 · Sessions', 'Booked, joined, remembered.');
        const sessions = part(d, 'Sessions');
        await from(d, CLIENT, sessions);
        await d.when('Sessions lists', -0.2);
        await d.glow(sessions, { pad: 2 });
        await d.when('Calendly bookings', -0.2);
        await d.glow(sessions.getByText('Booked in Calendly').first());
        await d.when('Click Add a session', -0.3);
        await d.unglow();
        await d.tap(sessions.getByRole('button', { name: 'Add a session' }), { dwell: 150, after: 900 });
        await d.fingerAway();
        const discard = sessions.getByRole('button', { name: 'Don’t add' });
        await d.when('keep a private note', -0.6);
        if (await discard.isVisible()) await d.tap(discard, quick);
        await d.fingerAway();
        await d.glow(sessions.getByText(/^Knee much better/).first());
        await d.when('each one', 0.6);
        await d.unglow();
      },
    },
    {
      id: '14-checkin',
      say: say('14-checkin'),
      act: async (d) => {
        const checkin = part(d, 'Weekly questions');
        await from(d, CLIENT, checkin);
        await d.inView(checkin);
        await d.when('Weekly questions', -0.3);
        await d.glow(checkin, { pad: 2 });
        await d.when('Click Add a question', -0.3);
        await d.unglow();
        await d.tap(checkin.getByRole('button', { name: 'Add a question' }), quick);
        await d.when('start from a suggestion', -0.2);
        await d.tap(
          checkin.getByRole('group', { name: 'Start from' }).getByRole('button', { name: 'Energy' }),
          quick,
        );
        await d.when('and save', -0.3);
        await d.tap(checkin.getByRole('button', { name: 'Save question' }), quick);
        await d.fingerAway();
        await d.when('Their answers', -0.2);
        await d.glow(checkin.locator('.checkin-trend').first(), { pad: 8 });
        await d.when('week by week', -0.2);
        await d.glow(checkin.locator('.checkin-answers').first(), { pad: 8 });
        await d.wait(900);
        await d.unglow();
      },
    },
    {
      id: '15-brief',
      say: say('15-brief'),
      act: async (d) => {
        await from(d, CLIENT, d.app.getByRole('link', { name: 'Pre-session brief' }));
        await d.scrollTop();
        await d.when('open the pre-session brief', -0.2);
        await d.tap(d.app.getByRole('link', { name: 'Pre-session brief' }), { dwell: 150, after: 900 });
        await d.fingerAway();
        await d.when('last two weeks', -0.3);
        await d.glow(part(d, 'Last two weeks'), { pad: 8 });
        await d.when('worth asking about', -0.3);
        await d.glow(part(d, 'Worth asking about'), { pad: 8 });
        await d.when('your notes', -0.2);
        await d.glow(part(d, 'Your notes'), { pad: 8 });
        await d.when('Print it', -0.2);
        await d.unglow();
        await d.scrollTop();
        await d.point(d.app.getByRole('button', { name: 'Print' }), 400);
        await d.fingerAway();
      },
    },
    {
      id: '16-coaching',
      say: say('16-coaching'),
      act: async (d) => {
        await from(d, `${CLIENT}/brief`, d.app.getByRole('link', { name: 'Back to their page' }));
        await d.caption('04 · Coaching', 'Pause, end, or keep the app.');
        await d.tap(d.app.getByRole('link', { name: 'Back to their page' }), { dwell: 100, after: 700 });
        await d.fingerAway();
        const coaching = part(d, 'Coaching');
        await d.when('Under Coaching', -0.2);
        await d.glow(coaching, { pad: 2 });
        await d.when('pause or end', -0.2);
        await d.point(coaching.getByRole('button', { name: 'Pause coaching' }), 300);
        await d.point(coaching.getByRole('button', { name: 'End coaching' }), 300);
        await d.when('make them an app member', -0.3);
        await d.point(coaching.getByRole('button', { name: 'Make app member' }), 300);
        await d.when('sessions finish', 0.6);
        await d.unglow();
        await d.fingerAway();
      },
    },
    {
      id: '17-programme',
      say: say('17-programme'),
      act: async (d) => {
        await d.caption('05 · Programme', 'Shape their practice.');
        await from(d, CLIENT, d.app.getByRole('link', { name: 'Programme', exact: true }));
        await d.scrollTop();
        await d.when('Click Programme', -0.3);
        await d.tap(d.app.getByRole('link', { name: 'Programme', exact: true }), { dwell: 150, after: 900 });
        await d.fingerAway();
        const live = d.app.getByRole('region', { name: 'Calm and strong' });
        await d.when('Each practice shows', -0.2);
        await d.glow(live.getByRole('list').first(), { pad: 6 });
        await d.when('Edit one', -0.3);
        await d.unglow();
        await d.tap(d.app.getByRole('button', { name: 'Edit Sun salutation' }), quick);
        const when = d.app.getByLabel('Time of day').first();
        await d.point(when, 200);
        const options = await when.locator('option').allTextContents();
        const pick = options.find((o) => /afternoon/i.test(o)) ?? options[1];
        if (pick) await when.selectOption({ label: pick });
        await d.wait(400);
        await d.when('starts tomorrow', -0.4);
        await d.tap(live.getByRole('button', { name: 'Save', exact: true }), quick);
        await d.fingerAway();
        await d.glow(d.app.getByText(/^Sun salutation changes from/).first());
        await d.when('stay as they were', 0.6);
        await d.unglow();
      },
    },
    {
      id: '18-add',
      say: say('18-add'),
      act: async (d) => {
        await from(d, `${CLIENT}/programme`, d.app.getByRole('button', { name: 'Add a practice' }));
        const live = d.app.getByRole('region', { name: 'Calm and strong' });
        await d.when('Click Add a practice', -0.3);
        await d.tap(live.getByRole('button', { name: 'Add a practice' }), quick);
        const practice = live.getByLabel('Practice', { exact: true });
        await d.when('choose one from your library', -0.2);
        await d.point(practice, 200);
        const options = await practice.locator('option').allTextContents();
        const mantra = options.find((o) => o.startsWith('Morning mantra'));
        if (mantra) await practice.selectOption({ label: mantra });
        await d.when('how often', -0.2);
        await d.point(live.getByLabel('How often').first(), 300);
        const tod = live.getByLabel('Time of day').first();
        await d.point(tod, 200);
        const times = await tod.locator('option').allTextContents();
        const morning = times.find((o) => /morning/i.test(o));
        if (morning) await tod.selectOption({ label: morning });
        await d.when('straight away', -0.8);
        await d.tap(live.getByRole('button', { name: 'Add', exact: true }), quick);
        await d.fingerAway();
        await d.glow(live.getByRole('listitem').filter({ hasText: 'Morning mantra' }).first(), { pad: 4 });
        await d.when('straight away', 0.8);
        await d.unglow();
      },
    },
    {
      id: '19-supplements',
      say: say('19-supplements'),
      act: async (d) => {
        const supplements = d.app.getByRole('region', { name: 'Supplements' });
        await from(d, `${CLIENT}/programme`, supplements);
        await d.when('Supplements have their own list', -0.2);
        await d.glow(supplements, { pad: 8 });
        await d.when('amount', -0.2);
        await d.glow(supplements.getByRole('listitem').first(), { pad: 6 });
        await d.when('how many days', -0.3);
        await d.glow(supplements.getByText(/^Taken/).first());
        await d.when('this week', 0.6);
        await d.unglow();
      },
    },
    {
      id: '20-next',
      say: say('20-next'),
      act: async (d) => {
        await from(d, `${CLIENT}/programme`, d.app.getByRole('button', { name: 'Write the next programme' }));
        await d.when('To plan what comes next', 0.2);
        await d.tap(d.app.getByRole('button', { name: 'Write the next programme' }), {
          dwell: 100,
          after: 250,
        });
        // The new programme's title has the focus already.
        await d.app
          .getByRole('textbox', { name: 'Title' })
          .last()
          .pressSequentially('Spring reset', { delay: 30 });
        await d.tap(d.app.getByRole('button', { name: 'Create draft' }), { dwell: 100, after: 400 });
        await d.fingerAway();
        await d.when('stays a draft', -0.3);
        await d.glow(d.app.getByRole('region', { name: 'Spring reset' }), { pad: 8 });
        await d.when('click Start this programme', -0.3);
        await d.glow(d.app.getByRole('button', { name: 'Start this programme' }));
        await d.wait(1500);
        await d.unglow();
      },
    },
    {
      id: '21-library',
      say: say('21-library'),
      act: async (d) => {
        await d.caption('06 · Library', 'Every practice, ready to use.');
        await from(d, '/coach', nav(d, 'Library'));
        await d.scrollTop();
        await d.tap(nav(d, 'Library'), { dwell: 120, after: 800 });
        await d.fingerAway();
        await d.when('in English and Spanish', -0.3);
        await d.glow(d.app.getByRole('region', { name: 'Yoga' }), { pad: 6 });
        await d.when('starter techniques', -0.3);
        await d.glow(d.app.getByRole('link', { name: 'Starter techniques' }));
        await d.when('supplements in their own list', -0.2);
        await d.glow(d.app.getByRole('link', { name: 'Supplements', exact: true }));
        await d.when('own list', 0.6);
        await d.unglow();
      },
    },
    {
      id: '22-practice',
      say: say('22-practice'),
      act: async (d) => {
        await d.caption('06 · Library', 'A practice, with its guide.');
        await from(d, '/coach/library', d.app.getByRole('link', { name: 'Body scan' }));
        await d.when('Open a practice', -0.3);
        await d.tap(d.app.getByRole('link', { name: 'Body scan' }), { dwell: 150, after: 900 });
        await d.fingerAway();
        await d.app.getByRole('button', { name: 'Save practice' }).waitFor();
        await d.when('English and Spanish', -0.4);
        await d.glow(d.app.getByRole('group', { name: 'English' }), { pad: 6 });
        await d.glow(d.app.getByRole('group', { name: 'Español' }), { pad: 6 });
        await d.when('why it helps', -0.2);
        await d.glow(d.app.getByLabel('Why it helps').first(), { pad: 6 });
        await d.when('choose a drawing', -0.3);
        await d.glow(d.app.getByRole('group', { name: 'Drawing' }), { pad: 6 });
        await d.when('best time of day', -0.3);
        await d.glow(d.app.getByRole('group', { name: 'Best time of day' }), { pad: 6 });
        await d.when('a timer', -0.2);
        await d.glow(d.app.getByRole('group', { name: 'Timer' }), { pad: 6 });
        await d.when('the studies', -0.3);
        await d.glow(d.app.getByRole('group', { name: 'Studies' }), { pad: 6 });
        await d.when('behind it', 0.6);
        await d.unglow();
      },
    },
    {
      id: '23-recording',
      say: say('23-recording'),
      act: async (d) => {
        const recording = d.app.getByRole('group', { name: 'Recording' });
        await from(d, BODY_SCAN, recording);
        await d.when('To add a recording', -0.3);
        await d.glow(recording, { pad: 6 });
        await d.when('choose an MP3', -0.3);
        await d.unglow();
        await d.point(recording.getByRole('button', { name: 'Choose a recording' }), 300);
        // Recorded here instead: the microphone (asked once), Record, Stop, then keep the take.
        await d.when('click Record here', -0.3);
        await d.tap(recording.getByRole('button', { name: 'Record here' }), quick);
        const panel = recording.locator('section.library-record');
        // The browser asks for the microphone the first time only: whichever comes first.
        const allow = panel.getByRole('button', { name: 'Use the microphone' });
        const start = panel.getByRole('button', { name: 'Record', exact: true });
        await allow.or(start).first().waitFor({ timeout: 10_000 });
        if (await allow.isVisible()) await d.tap(allow, quick);
        await d.tap(start, { dwell: 150, after: 200 });
        await d.fingerAway();
        await d.glow(panel, { pad: 6 });
        await d.wait(1600);
        await d.tap(panel.getByRole('button', { name: 'Stop', exact: true }), quick);
        const keep = panel.getByRole('button', { name: 'Keep this take' });
        await keep.waitFor({ timeout: 20_000 });
        await d.wait(200);
        await d.unglow();
        await d.tap(keep, quick);
        await d.fingerAway();
        await d.when('listens along', -0.6);
        await d.glow(recording.getByText(/^New: /).first());
        await d.wait(600);
        await d.unglow();
      },
    },
    {
      id: '24-video',
      say: say('24-video'),
      act: async (d) => {
        const video = d.app.getByRole('group', { name: 'Demo video' });
        await from(d, BODY_SCAN, video);
        await d.when('demo video too', -0.4);
        await d.glow(video, { pad: 6 });
        await d.when('Click Add a demo video', -0.3);
        await d.unglow();
        await d.choose(video.getByRole('button', { name: 'Add a demo video' }), demoClip(), quick);
        await d.fingerAway();
        await d.when('makes it smaller', -0.4);
        await d.glow(video, { pad: 6 });
        await video
          .getByText(/^New: /)
          .first()
          .waitFor({ timeout: 90_000 });
        await d.wait(600);
        await d.when('click Save practice', -0.4);
        await d.unglow();
        await d.tap(d.app.getByRole('button', { name: 'Save practice' }), { dwell: 150, after: 400 });
        await d.fingerAway();
        const saved = d.app.getByText(/Practice “Body scan” saved/).first();
        await saved.waitFor({ timeout: 20_000 });
        await d.glow(saved, { pad: 8 });
        await d.wait(700);
        await d.unglow();
      },
    },
    {
      id: '25-bookings',
      say: say('25-bookings'),
      act: async (d) => {
        await d.caption('07 · Bookings', 'Calendly, connected.');
        await from(d, '/coach', nav(d, 'Bookings'));
        await d.scrollTop();
        await d.tap(nav(d, 'Bookings'), { dwell: 120, after: 800 });
        await d.fingerAway();
        await d.when('paste your Calendly link', -0.3);
        await d.glow(d.app.getByRole('region', { name: 'Your booking link' }), { pad: 6 });
        await d.when('land in each client’s sessions', -0.3);
        await d.glow(d.app.getByText(/^Connected\./).first());
        await d.when('don’t match a client', -0.3);
        await d.glow(d.app.getByRole('region', { name: 'Bookings to match' }), { pad: 6 });
        await d.when('wait here for you', 0.8);
        await d.unglow();
      },
    },
    {
      id: '26-email',
      say: say('26-email'),
      act: async (d) => {
        await d.caption('08 · Notifications', 'News of your clients, by email.');
        await from(d, '/coach', nav(d, 'Notifications'));
        await d.tap(nav(d, 'Notifications'), { dwell: 120, after: 800 });
        await d.fingerAway();
        const where = d.app.getByRole('region', { name: 'Where to send them' });
        await d.when('choose where they go', -0.3);
        await d.type(where.getByRole('textbox', { name: 'Another address' }), 'hello@example.com', 40);
        await d.tap(where.getByRole('button', { name: 'Send a code' }), quick);
        await d.when('six-digit code', -0.2);
        const code = where.getByRole('textbox', { name: 'Code from the email' });
        await d.type(code, '640218', 60);
        await d.tap(where.getByRole('button', { name: 'Confirm' }), quick);
        await d.fingerAway();
        await d.when('a typo', -0.2);
        await d.glow(where, { pad: 6 });
        await d.when('to a stranger', 0.6);
        await d.unglow();
      },
    },
    {
      id: '27-email-what',
      say: say('27-email-what'),
      act: async (d) => {
        await from(d, '/coach/notifications', d.app.getByRole('region', { name: 'What to send' }));
        const what = d.app.getByRole('region', { name: 'What to send' });
        await d.when('a daily summary', -0.3);
        await d.tap(what.getByRole('checkbox', { name: 'A daily summary of your clients' }), quick);
        await d.when('a time that suits you', -0.3);
        await d.glow(what.getByRole('textbox', { name: 'Send it at' }), { pad: 6 });
        await d.when('an alert', -0.3);
        await d.unglow();
        await d.tap(what.getByRole('checkbox', { name: 'When a client signs in for the first time' }), quick);
        await d.tap(what.getByRole('checkbox', { name: 'When a client finishes setting up' }), quick);
        await d.when('sends you a message', -0.3);
        await d.tap(what.getByRole('checkbox', { name: 'When a client sends you a message' }), quick);
        await d.when('Click Save', -0.3);
        await d.tap(what.getByRole('button', { name: 'Save', exact: true }), quick);
        await d.fingerAway();
      },
    },
    {
      id: '28-test',
      say: say('28-test'),
      act: async (d) => {
        await from(d, '/coach/notifications', d.app.getByRole('region', { name: 'Check it works' }));
        const check = d.app.getByRole('region', { name: 'Check it works' });
        await d.when('click Send a test email', -0.3);
        await d.tap(check.getByRole('button', { name: 'Send a test email' }), quick);
        await d.fingerAway();
        await d.glow(check, { pad: 6 });
        await d.when('first names and counts', -0.4);
        await d.glow(d.app.getByText(/^The emails hold first names/).first(), { pad: 6 });
        await d.when('health answers', 0.8);
        await d.unglow();
      },
    },
    {
      id: '29-usage',
      say: say('29-usage'),
      act: async (d) => {
        await d.caption('09 · Usage', 'Free, and staying free.');
        await from(d, '/coach', nav(d, 'Usage'));
        await d.scrollTop();
        await d.tap(nav(d, 'Usage'), { dwell: 120, after: 800 });
        await d.fingerAway();
        // Each figure: its term and the lines that follow it.
        const figure = (term: string) =>
          d.app
            .locator('div, li')
            .filter({ has: d.app.getByRole('term').filter({ hasText: term }) })
            .last();
        await d.when('the database', -0.2);
        await d.glow(figure('Database'), { pad: 8 });
        await d.when('file storage', -0.2);
        await d.glow(figure('File storage'), { pad: 8 });
        await d.when('demo videos', -0.2);
        await d.glow(figure('Demo videos'), { pad: 8 });
        // Downloads, emails and server tasks follow each other quickly: one scroll brings all three
        // into view, so no glow is left behind by a scroll under it.
        const downloads = figure('Downloads this month');
        await d.when('this month’s downloads', -0.6);
        await d.unglow();
        await downloads.evaluate((el) => {
          window.scrollBy({ top: el.getBoundingClientRect().top - 90, behavior: 'smooth' });
        });
        await d.wait(700);
        await d.glow(downloads, { pad: 8 });
        await d.when('emails', -0.2);
        await d.glow(figure('Invite emails today'), { pad: 8 });
        await d.when('server tasks', -0.2);
        await d.glow(figure('Server tasks this month'), { pad: 8 });
        await d.when('server tasks', 1.4);
        await d.unglow();
      },
    },
    {
      id: '30-close',
      say: say('30-close'),
      act: async (d, { seconds }) => {
        await d.when('That’s the coach’s side', 0.4);
        await d.hideCaption();
        await d.card(BRAND, 'Coaching, made calm.', 'See you in the app', d.aiVoice ? 'Voice: AI' : '');
        await d.wait(seconds * 1000 + 2000);
      },
    },
  ],
};
