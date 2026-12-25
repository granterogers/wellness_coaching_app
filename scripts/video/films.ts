/**
 * The guide films, scene by scene: what is said (`say`) and what happens on screen meanwhile
 * (`act`). Each scene lasts as long as its narration, whoever reads it, so the words can change
 * freely: re-render and the film follows. Scene ids name the recordings that replace the computer
 * voice (scripts/video/README.md).
 */
import type { Page } from '@playwright/test';
import type { Director } from './director';
import type { Device } from './stage';
import { setupClient, signedOut } from './demo/client';
import { coachFilm } from './coach-film';

export type Scene = {
  id: string;
  say?: string;
  act: (d: Director, timing: { seconds: number }) => Promise<void>;
};

export type Film = {
  name: string;
  device: Device;
  setup: (page: Page, lang: string) => Promise<void>;
  scenes: Scene[];
};

const BRAND = 'Grant Rogers Wellness';

const client: Film = {
  name: 'client',
  device: 'phone',
  setup: setupClient,
  scenes: [
    {
      id: '01-welcome',
      say: 'Welcome to Grant Rogers Wellness. In the next few minutes, you’ll see how the app works, from your first sign-in to your daily practice.',
      act: async (d, { seconds }) => {
        await d.storage(signedOut());
        await d.card(BRAND, 'Your guide to the app', 'For clients');
        await d.wait(seconds * 1000 + 600);
        await d.open('/join', (app) => app.getByRole('textbox', { name: 'Email' }), 1200);
        await d.uncard();
      },
    },
    {
      id: '02-sign-in',
      say: 'Grant sends your invitation by email. Open the app, enter the email address it came to, and tap “Send me a code”.',
      act: async (d) => {
        await d.caption('01 · Signing in', 'One code. No passwords.', 'Your invitation comes by email.');
        await d.wait(1200);
        await d.type(d.app.getByRole('textbox', { name: 'Email' }), 'ana@example.com', 60);
        await d.tap(d.app.getByRole('button', { name: 'Send me a code' }), { after: 400 });
      },
    },
    {
      id: '03-code',
      say: 'A six-digit code arrives in your inbox. Type it in, and you’re signed in. There’s nothing to remember.',
      act: async (d) => {
        await d.wait(1600);
        const code = d.app.getByRole('textbox', { name: '6-digit code' });
        await d.type(code, '482913', 160);
        await d.app.getByRole('button', { name: 'Let’s begin' }).waitFor({ timeout: 15_000 });
        await d.fingerAway();
      },
    },
    {
      id: '04-about-you',
      say: 'The first time you sign in, Grant welcomes you with a few short questions. Tell Grant what you’d like to be called, and choose a time for your daily reminder.',
      act: async (d) => {
        await d.caption('02 · Getting started', 'A warm welcome.', 'About two minutes, once.');
        await d.wait(2200);
        await d.tap(d.app.getByRole('button', { name: 'Let’s begin' }), { after: 900 });
        const name = d.app.getByRole('textbox', { name: 'Your name' });
        await name.fill('');
        await d.type(name, 'Ana', 110);
        await d.point(d.app.getByLabel('Daily reminder'), 900);
        await d.tap(d.app.getByRole('button', { name: 'Continue' }));
      },
    },
    {
      id: '05-consent',
      say: 'Next, your health information. Grant can only coach you with what you choose to share, and you can change your mind at any time.',
      act: async (d) => {
        await d.wait(1500);
        await d.tap(d.app.getByRole('checkbox', { name: /using my health information/ }), { after: 500 });
        await d.tap(d.app.getByRole('checkbox', { name: /voice notes/ }), { after: 600 });
        await d.tap(d.app.getByRole('button', { name: 'Continue' }));
      },
    },
    {
      id: '06-safety',
      say: 'A few safety questions help Grant keep every practice right for you. Then you’re ready to begin.',
      act: async (d) => {
        const ask = (q: RegExp) => d.app.getByRole('group', { name: q });
        await d.tap(ask(/injury/).getByText('No', { exact: true }), { after: 300 });
        await d.tap(ask(/health condition/).getByText('No', { exact: true }), { after: 300 });
        await d.tap(ask(/pregnant/).getByText('No', { exact: true }), { after: 300 });
        await d.tap(d.app.getByRole('button', { name: 'I understand' }), { after: 900 });
        const later = d.app.getByRole('button', { name: 'Not now' });
        if (await later.isVisible()) await d.tap(later, { after: 600 });
        await d.fingerAway();
      },
    },
    {
      id: '07-today',
      say: 'This is Today, your home in the app. The ring is your day, and each point on it is one of today’s practices.',
      act: async (d) => {
        await d.caption('03 · Today', 'Your day, as a ring.', 'Each point is a practice.');
        await d.app.locator('.today-orbit').waitFor();
        await d.wait(1500);
        await d.point(d.app.locator('.today-orbit'), 1600);
        await d.fingerAway();
      },
    },
    {
      id: '08-tick',
      say: 'When you’ve done a practice, simply tap it. Its point lights up, and the ring begins to fill. Then, if you like, tell Grant how it felt. One tap is enough.',
      act: async (d) => {
        await d.wait(600);
        await d.tap(d.app.locator('.practice', { hasText: 'Box breathing' }), { after: 1400 });
        await d.caption('03 · Today', 'How did it feel?', 'One tap is enough.');
        await d.tap(d.app.getByRole('button', { name: 'Light' }), { dwell: 700, after: 1400 });
        await d.fingerAway();
      },
    },
    {
      id: '10-how-to',
      say: 'You can add a note, or a voice message, whenever you like. To see how a practice is done, tap the three dots beside it, and mark it as done from there.',
      act: async (d) => {
        await d.tap(d.app.getByRole('button', { name: 'About Sun salutation' }), { after: 1600 });
        await d.tap(d.app.getByRole('button', { name: 'Mark as done' }), { after: 1500 });
        const close = d.app.getByRole('button', { name: 'Close' });
        if (await close.first().isVisible()) await d.tap(close.first(), { after: 800 });
      },
    },
    {
      id: '11-supplements',
      say: 'Below your practices you’ll find any supplements Grant recommends, with the amount and the best time to take them. Tick them off the same way.',
      act: async (d) => {
        await d.caption('04 · Supplements', 'The right amount, at the right time.', 'Recommended by Grant.');
        await d.wait(600);
        await d.inView(d.app.locator('.supplements'));
        await d.wait(1200);
        await d.tap(d.app.locator('.supplement-item', { hasText: 'Vitamin D3' }).locator('button').first(), {
          after: 1200,
        });
        await d.fingerAway();
      },
    },
    {
      id: '12-points',
      say: 'Every practice earns points, and steady days build a streak. There’s no pressure, just a quiet record of how far you’ve come.',
      act: async (d) => {
        const thanks = d.app.getByRole('button', { name: 'Thanks' });
        if (await thanks.isVisible()) {
          await d.point(d.app.locator('.milestone'), 900);
          await d.tap(thanks, { after: 700 });
        }
        await d.scrollTop();
        await d.point(d.app.locator('.today-points'), 1400);
        await d.fingerAway();
      },
    },
    {
      id: '13-week',
      say: 'Week shows your last seven days as rings, with Monday at the centre. At the end of the week, you can leave Grant a short reflection.',
      act: async (d) => {
        await d.caption('05 · Week', 'Seven days, seven rings.', 'And a moment to reflect.');
        await d.tap(d.app.getByRole('link', { name: 'Week' }), { after: 2200 });
        await d.fingerAway();
        await d.scroll(520, 1800);
        await d.scroll(520, 1800);
      },
    },
    {
      id: '14-sessions',
      say: 'Sessions lists your coaching calls, with a link to join when it’s time. You can book a new session whenever it suits you.',
      act: async (d) => {
        await d.caption('06 · Sessions', 'Your coaching calls.', 'Join, add to your calendar, or book.');
        await d.tap(d.app.getByRole('link', { name: 'Sessions' }), { after: 1800 });
        await d.point(d.app.getByRole('link', { name: /Book another session/ }), 1500);
        await d.fingerAway();
      },
    },
    {
      id: '15-me',
      say: 'In Me, you set your reminder time, your language and your time zone, and choose light or dark mode. Your privacy is here too: you can download your data, or delete your account, at any time.',
      act: async (d) => {
        await d.caption('07 · Me', 'Make it yours.', 'Settings and privacy.');
        await d.tap(d.app.getByRole('link', { name: 'Me' }), { after: 1500 });
        await d.inView(d.app.getByText('Appearance').first());
        await d.tap(d.app.locator('label', { hasText: /^Dark$/ }), { after: 1800 });
        await d.tap(d.app.locator('label', { hasText: /^Light$/ }), { after: 1000 });
        await d.fingerAway();
        await d.scroll(600, 1600);
        await d.scroll(700, 1600);
      },
    },
    {
      id: '16-close',
      say: 'That’s everything you need. Practise gently, and Grant will be with you along the way.',
      act: async (d, { seconds }) => {
        await d.hideCaption();
        await d.card(BRAND, 'Rest is practice too.', 'See you in the app');
        await d.wait(seconds * 1000 + 2500);
      },
    },
  ],
};

export const films: Record<string, Film> = { client, coach: coachFilm };
