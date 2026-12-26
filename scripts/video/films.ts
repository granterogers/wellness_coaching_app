/**
 * The guide films, scene by scene: what is said (`say`) and what happens on screen meanwhile
 * (`act`). Each scene lasts as long as its narration, whoever reads it, so the words can change
 * freely: re-render and the film follows. Scene ids name the recordings that replace the computer
 * voice (scripts/video/README.md).
 */
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseScripts } from '../voice/gemini.ts';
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
  /** Words on screen as they're spoken (the portrait film's subtitles). */
  subtitles?: boolean;
};

const BRAND = 'Grant Rogers Wellness';

/** The client guide's words: scripts/voice/scripts.json, the script the AI voice reads. */
const SCRIPT = parseScripts(
  JSON.parse(readFileSync(join(import.meta.dirname, '../voice/scripts.json'), 'utf8')),
)['client-guide'];
function say(id: string): string {
  const line = SCRIPT?.lines.find((l) => l.id === id);
  if (!line) throw new Error(`scripts.json's client guide has no line "${id}".`);
  return line.text;
}

/**
 * The client guide, portrait and full screen, as it looks on the client's own phone: subtitles as
 * the voice speaks, and a warm glow on each part of the screen as it's named. Each scene's words
 * are a line of scripts.json; `d.when(...)` waits for a phrase in it.
 */
const client: Film = {
  name: 'client',
  device: 'portrait',
  subtitles: true,
  setup: setupClient,
  scenes: [
    {
      id: '01-hello',
      say: say('01-hello'),
      act: async (d) => {
        await d.storage(signedOut());
        await d.card(BRAND, 'Small steps, every day.', 'Your guide to the app');
        await d.when('show you how');
        await d.open('/join', (app) => app.getByRole('textbox', { name: 'Email' }), 600);
        await d.uncard();
      },
    },
    {
      id: '02-sign-in',
      say: say('02-sign-in'),
      act: async (d) => {
        await d.when('Pop in your email', -0.4);
        await d.type(d.app.getByRole('textbox', { name: 'Email' }), 'ana@example.com', 35);
        await d.tap(d.app.getByRole('button', { name: 'Send me a code' }), { dwell: 120, after: 500 });
        const code = d.app.getByRole('textbox', { name: '6-digit code' });
        await d.glow(code);
        await d.when('No passwords');
        await d.unglow();
        await d.type(code, '482913', 55);
        await d.app.getByRole('button', { name: 'Let’s begin' }).waitFor({ timeout: 15_000 });
        await d.fingerAway();
      },
    },
    {
      id: '03-welcome',
      say: say('03-welcome'),
      act: async (d) => {
        await d.tap(d.app.getByRole('button', { name: 'Let’s begin' }), { dwell: 150, after: 600 });
        const name = d.app.getByRole('textbox', { name: 'Your name' });
        await name.fill('');
        await d.when('quick questions');
        await d.type(name, 'Ana', 80);
        await d.when('nudge', -0.3);
        await d.glow(d.app.getByLabel('Daily reminder'));
        // The rest of joining, briskly: the consents, three safety questions, then in.
        const quick = { glide: 240, dwell: 20, after: 110 };
        await d.tap(d.app.getByRole('button', { name: 'Continue' }), quick);
        await d.unglow();
        await d.tap(d.app.getByRole('checkbox', { name: /using my health information/ }), quick);
        await d.tap(d.app.getByRole('checkbox', { name: /voice notes/ }), quick);
        await d.tap(d.app.getByRole('button', { name: 'Continue' }), { ...quick, after: 300 });
        const ask = (q: RegExp) => d.app.getByRole('group', { name: q });
        await d.tap(ask(/injury/).getByText('No', { exact: true }), quick);
        await d.tap(ask(/health condition/).getByText('No', { exact: true }), quick);
        await d.tap(ask(/pregnant/).getByText('No', { exact: true }), quick);
        await d.tap(d.app.getByRole('button', { name: 'I understand' }), { ...quick, after: 350 });
        const later = d.app.getByRole('button', { name: 'Not now' });
        if (await later.isVisible()) await d.tap(later, { ...quick, after: 250 });
        await d.fingerAway();
      },
    },
    {
      id: '04-today',
      say: say('04-today'),
      act: async (d) => {
        await d.app.locator('.today-orbit').waitFor();
        await d.when('That ring');
        await d.glow(d.app.locator('.today-orbit'), { pad: 4 });
        await d.when('every dot');
        await d.glow(d.app.locator('.today-list'), { pad: 4 });
        await d.when('Light them up');
        await d.unglow();
      },
    },
    {
      id: '05-practice',
      say: say('05-practice'),
      act: async (d) => {
        await d.when('Tap the three', -0.3);
        await d.tap(d.app.locator('.practice-open', { hasText: 'Box breathing' }), {
          dwell: 300,
          after: 600,
        });
        await d.when('box breathing');
        await d.glow(d.app.getByRole('dialog').getByText(/Breathe in for four/), { pad: 6 });
        await d.when('Simple');
        await d.unglow();
        const close = d.app.getByRole('dialog').getByRole('button', { name: 'Close' });
        await d.when('settle you', 0.4);
        await d.tap(close.first(), { dwell: 100, after: 400 });
        await d.fingerAway();
      },
    },
    {
      id: '06-tick',
      say: say('06-tick'),
      act: async (d) => {
        await d.when('Tap it', -0.5);
        await d.tap(d.app.locator('.practice', { hasText: 'Box breathing' }).locator('.practice-tick'), {
          dwell: 200,
          after: 200,
        });
        await d.keepOpen('.sheet-inner');
        await d.fingerAway();
        await d.when('The dot lights up');
        await d.glow(d.app.locator('.today-orbit'), { pad: 4 });
        await d.when('the ring fills');
        await d.when('feels great');
        await d.unglow();
      },
    },
    {
      id: '07-feel',
      say: say('07-feel'),
      act: async (d) => {
        const sheet = d.app.getByRole('dialog');
        await d.when('how did that feel');
        await d.glow(sheet.getByRole('button', { name: 'Heavy' }).locator('..'), { pad: 8 });
        await d.when('One tap');
        // Pointed at, not tapped yet: a mood on its own saves and closes the sheet, and the voice
        // note comes first (a mood picked while recording waits for it).
        await d.point(sheet.getByRole('button', { name: 'Steady' }), 200);
        await d.when('not just what you did');
        await d.unglow();
        await d.fingerAway();
      },
    },
    {
      id: '08-voice',
      say: say('08-voice'),
      act: async (d) => {
        const sheet = d.app.getByRole('dialog');
        await d.when('Add a note', -0.2);
        await d.glow(sheet.getByRole('button', { name: 'Add a note' }));
        await d.when('record a quick voice note', -0.2);
        await d.unglow();
        await d.tap(sheet.getByRole('button', { name: 'Record a voice note' }), { dwell: 150, after: 500 });
        const allow = d.app.getByRole('button', { name: 'Use the microphone' });
        const asked = await allow.waitFor({ timeout: 3000 }).then(
          () => true,
          () => false,
        );
        if (asked) await d.tap(allow, { dwell: 120, after: 300 });
        await d.app.getByRole('button', { name: 'Send', exact: true }).waitFor({ timeout: 5000 });
        await d.keepOpen(false);
        await d.fingerAway();
        await d.when('not happy today');
        await d.tap(sheet.getByRole('button', { name: 'Steady' }), { dwell: 120, after: 300 });
        await d.when('genuinely useful', -0.4);
        await d.tap(d.app.getByRole('button', { name: 'Send', exact: true }), { dwell: 120, after: 500 });
        // Done: a tap on the dimmed page above closes the sheet, saving the feeling with the note.
        await d.tap(d.app.locator('.today-orbit'), { dwell: 80, after: 600, through: true });
        await d.fingerAway();
      },
    },
    {
      id: '09-supplements',
      say: say('09-supplements'),
      act: async (d) => {
        await d.when('listed underneath', -0.3);
        await d.glow(d.app.locator('.supplements'), { pad: 4 });
        await d.when('Tick them off', -0.2);
        await d.unglow();
        await d.tap(d.app.locator('.supplement', { hasText: 'Vitamin D3' }).locator('.supplement-tick'), {
          dwell: 150,
          after: 500,
        });
        await d.fingerAway();
      },
    },
    {
      id: '10-streak',
      say: say('10-streak'),
      act: async (d) => {
        const milestone = d.app.locator('.milestone');
        await d.when('Every tick earns points', -0.2);
        if (await milestone.isVisible()) {
          await d.when('becomes a streak', -0.3);
          await d.glow(milestone, { pad: 6 });
          await d.when('not about being perfect');
          await d.unglow();
          await d.tap(d.app.getByRole('button', { name: 'Thanks' }), { dwell: 120, after: 400 });
          await d.fingerAway();
        }
        await d.scrollTop();
        await d.glow(d.app.locator('.today-points'), { pad: 10 });
        await d.when('most days', 0.4);
        await d.unglow();
      },
    },
    {
      id: '11-rest',
      say: say('11-rest'),
      act: async (d) => {
        await d.when('Take a rest day', -0.4);
        await d.tap(d.app.getByRole('button', { name: 'Take a rest day' }), { dwell: 150, after: 500 });
        await d.fingerAway();
        await d.when('Rest is practice too', -0.2);
        await d.glow(d.app.locator('.today-rest'), { pad: 6 });
      },
    },
    {
      id: '12-reminders',
      say: say('12-reminders'),
      act: async (d) => {
        await d.unglow();
        await d.tap(d.app.getByRole('button', { name: 'Back to practice' }), { dwell: 100, after: 400 });
        await d.fingerAway();
        await d.when('gentle reminder', -0.3);
        await d.subsTop(false);
        await d.notify('A gentle reminder', 'Your 3 practices for today are waiting, whenever suits you.');
        await d.when('only on days');
        await d.wait(1600);
        await d.unnotify();
      },
    },
    {
      id: '13-week',
      say: say('13-week'),
      act: async (d) => {
        await d.tap(d.app.getByRole('link', { name: 'Week' }), { dwell: 120, after: 900 });
        await d.fingerAway();
        await d.when('ring by ring', -0.3);
        await d.glow(d.app.locator('svg.orbit-week'), { pad: 6 });
        await d.when('jot down', -0.6);
        await d.unglow();
        const field = d.app.getByRole('textbox', { name: 'Your reflection' });
        await d.inView(field);
        await d.when('jot down');
        await d.type(field, 'Calmer than last week. Mornings work best.', 28);
        await d.tap(d.app.getByRole('button', { name: 'Save reflection' }), { dwell: 120, after: 500 });
        await d.fingerAway();
      },
    },
    {
      id: '14-sessions',
      say: say('14-sessions'),
      act: async (d) => {
        await d.tap(d.app.getByRole('link', { name: 'Sessions' }), { dwell: 120, after: 800 });
        await d.fingerAway();
        const join = d.app.getByRole('link', { name: 'Join session' });
        await d.when('Join with one tap', -0.2);
        if (await join.first().isVisible()) await d.glow(join.first());
        await d.when('add them to your calendar', -0.2);
        await d.glow(d.app.getByText('Add to calendar', { exact: true }).first());
        await d.when('book a new one', -0.2);
        await d.glow(d.app.getByRole('link', { name: /^Book another session/ }));
        await d.when('suits you', 0.6);
        await d.unglow();
      },
    },
    {
      id: '15-me',
      say: say('15-me'),
      act: async (d) => {
        await d.tap(d.app.getByRole('link', { name: 'Me' }), { dwell: 120, after: 800 });
        await d.fingerAway();
        await d.when('reminder time', -0.2);
        await d.glow(d.app.getByLabel('Daily reminder'));
        await d.when('language', -0.1);
        await d.glow(d.app.getByRole('group', { name: 'Language' }));
        await d.when('light or dark mode', -0.3);
        await d.unglow();
        await d.tap(d.app.locator('label', { hasText: /^Dark$/ }), { dwell: 100, after: 900 });
        await d.tap(d.app.locator('label', { hasText: /^Light$/ }), { dwell: 100, after: 300 });
        await d.fingerAway();
        await d.when('Download your data', -0.5);
        await d.glow(d.app.getByRole('button', { name: 'Download my data' }));
        await d.when('any time', 0.5);
        await d.unglow();
      },
    },
    {
      id: '16-close',
      say: say('16-close'),
      act: async (d, { seconds }) => {
        await d.when('Small steps');
        await d.card(BRAND, 'Light up your first dot.', 'See you in the app', d.aiVoice ? 'Voice: AI' : '');
        await d.wait(seconds * 1000 + 2000);
      },
    },
  ],
};

export const films: Record<string, Film> = { client, coach: coachFilm };
