/**
 * The coach's guide film (desktop): the roster, inviting, a client's page, their programme, the
 * library, bookings and usage. The scene format is the client film's (films.ts).
 */
import type { Film } from './films';
import { DEMO_CLIENT_ID, setupCoach } from './demo/coach';

const BRAND = 'Grant Rogers Wellness';
const CLIENT = `/coach/clients/${DEMO_CLIENT_ID}`;

export const coachFilm: Film = {
  name: 'coach',
  device: 'desktop',
  setup: setupCoach,
  scenes: [
    {
      id: '01-welcome',
      say: 'Welcome to the coach’s side of Grant Rogers Wellness. Here’s how you’ll look after your clients, from a first invitation to their programme and sessions.',
      act: async (d, { seconds }) => {
        await d.card(BRAND, 'Your guide to the app', 'For the coach');
        await d.wait(seconds * 1000 + 600);
        await d.open('/coach', (app) => app.getByText('Ana Ruiz'), 1500);
        await d.uncard();
      },
    },
    {
      id: '02-roster',
      say: 'This is your client list. Whoever needs you most comes first, with the reason in plain words: a voice note to hear, a dip in mood, or a quiet week.',
      act: async (d) => {
        await d.caption('01 · Clients', 'Who needs you, first.');
        await d.wait(1200);
        await d.point(d.app.getByText('Voice note to hear').first(), 1200);
        await d.point(d.app.getByText('Mood dropping').first(), 1200);
        await d.point(d.app.getByText('Low week').first(), 900);
        await d.fingerAway();
      },
    },
    {
      id: '03-figures',
      say: 'Each row shows where they are in their programme, their last two weeks of practice, how they’ve been feeling, when they were last active, and your next session together.',
      act: async (d) => {
        const ana = d.app.getByRole('row').filter({ hasText: 'Ana Ruiz' }).first();
        await d.point(ana.getByRole('cell').nth(1), 900);
        await d.point(ana.getByRole('cell').nth(2), 1100);
        await d.point(ana.getByRole('cell').nth(3), 1100);
        await d.point(ana.getByRole('cell').nth(5), 900);
        await d.fingerAway();
      },
    },
    {
      id: '04-members',
      say: 'Clients who keep using the app after your coaching ends are listed apart, as app members, with past clients below them.',
      act: async (d) => {
        await d.caption('01 · Clients', 'App members and past clients.');
        await d.inView(d.app.getByText('App members', { exact: true }));
        await d.wait(800);
        await d.point(d.app.getByText('App members', { exact: true }), 1500);
        await d.point(d.app.getByText('Past clients', { exact: true }), 900);
        await d.fingerAway();
      },
    },
    {
      id: '05-invite',
      say: 'To invite someone new, enter their name and email, choose their language, and tap Invite. They’ll receive an email, and sign in with a code.',
      act: async (d) => {
        await d.caption('02 · Inviting', 'A new client, in seconds.');
        await d.type(d.app.getByRole('textbox', { name: 'Name' }), 'Leo Fischer', 70);
        await d.type(d.app.getByRole('textbox', { name: 'Email' }), 'leo@example.com', 50);
        await d.point(d.app.getByText('English', { exact: true }).first(), 400);
        await d.tap(d.app.getByRole('button', { name: 'Invite' }), { after: 1600 });
        await d.fingerAway();
      },
    },
    {
      id: '06-client',
      say: 'Open a client by tapping their name. At the top, you’ll see their status, their programme, and anything that needs your attention.',
      act: async (d) => {
        await d.scrollTop();
        await d.caption('03 · A client’s page', 'Everything about Ana, in one place.');
        await d.tap(d.app.getByRole('link', { name: 'Ana Ruiz' }).first(), { after: 1800 });
        await d.point(d.app.getByText('Needs attention').first(), 1200);
        await d.fingerAway();
      },
    },
    {
      id: '07-charts',
      say: 'The practice grid shows twelve weeks at a glance. Beneath it, how they’ve been feeling over time, and how each practice is going.',
      act: async (d) => {
        await d.point(d.app.getByText('Practice, last 12 weeks').first(), 1500);
        await d.scroll(330, 1600);
        await d.point(d.app.getByText('Each practice, last 28 days').first(), 1200);
        await d.fingerAway();
      },
    },
    {
      id: '08-shared',
      say: 'Further down is everything they’ve shared: how each practice felt, their notes, weekly reflections and voice notes. Play a voice note, then mark it as heard.',
      act: async (d) => {
        await d.caption('03 · A client’s page', 'What they shared.');
        await d.inView(d.app.getByText('What they shared').first());
        await d.wait(900);
        await d.tap(d.app.getByRole('button', { name: 'Play' }).first(), { after: 2000 });
        await d.tap(d.app.getByRole('button', { name: 'Mark heard' }).first(), { after: 1200 });
        await d.fingerAway();
      },
    },
    {
      id: '09-notes',
      say: 'On the right are their health answers, their sessions, and your private notes. Only you can ever see these.',
      act: async (d) => {
        await d.scrollTop();
        await d.point(d.app.getByText('Health information').first(), 1000);
        await d.inView(d.app.getByRole('textbox', { name: 'New note' }));
        await d.type(
          d.app.getByRole('textbox', { name: 'New note' }),
          'Ask how the new evening routine is going.',
          45,
        );
        await d.tap(d.app.getByRole('button', { name: 'Save note' }), { after: 1200 });
        await d.fingerAway();
      },
    },
    {
      id: '10-sessions',
      say: 'Calendly bookings appear here on their own. You can also add a session by hand, and keep a note from each one.',
      act: async (d) => {
        await d.caption('04 · Sessions', 'Booked, joined, remembered.');
        await d.inView(d.app.getByRole('button', { name: 'Add a session' }));
        await d.point(d.app.getByRole('button', { name: 'Add a session' }), 1300);
        await d.point(d.app.getByText('Coming up', { exact: true }).first(), 1300);
        await d.fingerAway();
      },
    },
    {
      id: '11-coaching',
      say: 'Under Coaching, you can pause or end your work together, or make them an app member, so they keep using the app once your sessions finish.',
      act: async (d) => {
        await d.caption('04 · Coaching', 'Pause, end, or keep the app.');
        await d.inView(d.app.getByRole('button', { name: 'Make app member' }));
        await d.point(d.app.getByRole('button', { name: 'Pause coaching' }), 900);
        await d.point(d.app.getByRole('button', { name: 'Make app member' }), 1300);
        await d.point(d.app.getByRole('button', { name: 'End coaching' }), 800);
        await d.fingerAway();
      },
    },
    {
      id: '12-programme',
      say: 'Their programme lists each practice, how often, and at what time of day. Edit one, and the change starts tomorrow, so everything they’ve already done stays as it was.',
      act: async (d) => {
        await d.caption('05 · Programme', 'Shape their practice.');
        await d.open(
          `${CLIENT}/programme`,
          (app) => app.getByRole('button', { name: 'Edit Sun salutation' }),
          1200,
        );
        await d.wait(900);
        await d.tap(d.app.getByRole('button', { name: 'Edit Sun salutation' }), { after: 1200 });
        const when = d.app.getByLabel('Time of day').first();
        await d.point(when, 500);
        const options = await when.locator('option').allTextContents();
        const pick = options.find((o) => /afternoon/i.test(o)) ?? options[1];
        if (pick) await when.selectOption({ label: pick });
        await d.wait(700);
        await d.tap(d.app.getByRole('button', { name: 'Save', exact: true }), { after: 1600 });
        await d.fingerAway();
      },
    },
    {
      id: '13-add',
      say: 'Add a practice from your library at any time, supplements included, each with your own words on how to do it.',
      act: async (d) => {
        await d.point(d.app.getByRole('button', { name: 'Add a practice' }).first(), 1600);
        await d.fingerAway();
      },
    },
    {
      id: '14-library',
      say: 'Your library holds every practice and supplement you use, written in English and Spanish, ready for any programme.',
      act: async (d) => {
        await d.caption('06 · Library', 'Every practice, ready to use.');
        await d.tap(d.app.getByRole('link', { name: 'Library' }).first(), { after: 1800 });
        await d.fingerAway();
        await d.scroll(400, 1800);
        await d.scrollTop();
      },
    },
    {
      id: '15-bookings',
      say: 'Bookings connects your Calendly account. New bookings find their client on their own, and anything that doesn’t match waits here for you.',
      act: async (d) => {
        await d.caption('07 · Bookings', 'Calendly, connected.');
        await d.tap(d.app.getByRole('link', { name: 'Bookings' }).first(), { after: 2200 });
        await d.fingerAway();
      },
    },
    {
      id: '16-usage',
      say: 'And Usage shows how much of each free plan the app is using, so you can see at a glance that everything stays free.',
      act: async (d) => {
        await d.caption('08 · Usage', 'Free, and staying free.');
        await d.tap(d.app.getByRole('link', { name: 'Usage' }).first(), { after: 2200 });
        await d.fingerAway();
      },
    },
    {
      id: '17-close',
      say: 'That’s the coach’s side. Your clients practise, and you see just what you need, when you need it.',
      act: async (d, { seconds }) => {
        await d.hideCaption();
        await d.card(BRAND, 'Coaching, made calm.', 'See you in the app');
        await d.wait(seconds * 1000 + 2500);
      },
    },
  ],
};
