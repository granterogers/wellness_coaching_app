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
import { installed, offersInstall, photoFile, setupClient, signedOut } from './demo/client';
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

/**
 * Back to the top at once, as the next tab comes in: the page keeps its scroll from tab to tab, and
 * the tab's own fade hides the jump.
 */
const toTop = (d: Director) =>
  d.app.locator('body').evaluate(() => {
    window.scrollTo(0, 0);
  });

/** A tab in the tab bar, by the start of its name (Sessions is "Sessions New messages" while one waits). */
const tab = (d: Director, name: string) =>
  d.app.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: new RegExp(`^${name}`) });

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
        // Ana's Android phone, in the browser, which offers to install the app (onboarding's last step).
        await d.storage({ ...signedOut(), ...offersInstall() });
        await d.card(BRAND, 'Small steps, every day.', 'Your guide to the app');
        await d.when('how to use the app', 0.6);
        await d.open('/join', (app) => app.getByRole('textbox', { name: 'Email' }), 600);
        await d.uncard();
      },
    },
    {
      id: '02-sign-in',
      say: say('02-sign-in'),
      act: async (d) => {
        // The sign-in card fills the lower half: the words go above it.
        await d.keep(d.app.locator('form.join-step'));
        await d.when('enter your email', -0.4);
        await d.type(d.app.getByRole('textbox', { name: 'Email' }), 'ana@example.com', 35);
        await d.when('tap Send me a code', -0.3);
        await d.tap(d.app.getByRole('button', { name: 'Send me a code' }), { dwell: 120, after: 500 });
        const code = d.app.getByRole('textbox', { name: '6-digit code' });
        await d.when('type the six-digit code', -0.3);
        await d.glow(code);
        await d.wait(700);
        await d.unglow();
        await d.type(code, '482913', 55);
        await d.app.getByRole('button', { name: 'Let’s begin' }).waitFor({ timeout: 15_000 });
        await d.keep(null);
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
        await d.when('a reminder time', -0.3);
        await d.glow(d.app.getByLabel('Daily reminder'));
        // The rest of joining, briskly: the consents, three safety questions, then in.
        const quick = { glide: 160, dwell: 0, after: 40 };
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
        await d.app.getByRole('button', { name: 'Install the app' }).waitFor({ timeout: 5000 });
        await d.fingerAway();
      },
    },
    {
      id: '03-install',
      say: say('03-install'),
      act: async (d) => {
        // Last, the app on the Home Screen: the browser's own offer, one tap.
        const install = d.app.getByRole('button', { name: 'Install the app' });
        await d.when('add the app', -0.3);
        await d.glow(d.app.getByRole('heading', { name: 'Add the app to your Home Screen' }), { pad: 4 });
        await d.tap(install, { dwell: 150, after: 300 });
        await d.unglow();
        const installedTitle = d.app.getByRole('heading', { name: 'The app is on your device' });
        await installedTitle.waitFor({ timeout: 5000 });
        await d.glow(installedTitle, { pad: 4 });
        await d.wait(900);
        await d.unglow();
        await d.tap(d.app.getByRole('button', { name: 'Continue' }), { dwell: 100, after: 300 });
        await d.fingerAway();
      },
    },
    {
      id: '04-launch',
      say: say('04-launch'),
      act: async (d) => {
        // The next morning's first open of the app: the fact of the day under the logo.
        await d.storage(installed());
        await d.newWindow();
        await d.open('/today', (app) => app.locator('#launch .launch-cite'), 200);
        await d.keep(d.app.locator('#launch .launch-words'));
        await d.when('fact of the day', -0.2);
        await d.glow(d.app.locator('#launch .launch-words'), { pad: 10, radius: 36 });
        await d.when('Tap to carry on', -0.3);
        await d.unglow();
        await d.tap(d.app.locator('#launch .launch-mark'), { dwell: 150, after: 900, through: true });
        await d.keep(null);
        await d.fingerAway();
      },
    },
    {
      id: '05-today',
      say: say('05-today'),
      act: async (d) => {
        await d.app.locator('.today-orbit').waitFor();
        await d.when('The ring');
        await d.glow(d.app.locator('.today-orbit'), { pad: 4 });
        await d.when('each dot', -0.1);
        await d.glow(d.app.locator('.today-list'), { pad: 4 });
        await d.when('one practice', 0.8);
        await d.unglow();
      },
    },
    {
      id: '06-practice',
      say: say('06-practice'),
      act: async (d) => {
        await d.when('Tap a practice', -0.4);
        await d.tap(d.app.locator('.practice-open', { hasText: 'Box breathing' }), {
          dwell: 250,
          after: 700,
        });
        const sheet = d.app.getByRole('dialog', { name: 'Box breathing' });
        await d.when('how to do it', -0.2);
        await d.glow(sheet.getByRole('region', { name: 'How to practise' }), { pad: 8 });
        await d.when('why it helps', -0.2);
        await d.unglow();
        const why = sheet.locator('.guide-why .sheet-body');
        await d.reveal(why);
        await d.glow(why, { pad: 8 });
        await d.when('the research', -0.2);
        await d.unglow();
        const studies = sheet.locator('.guide-studies');
        await d.reveal(studies);
        await d.glow(studies, { pad: 8 });
        await d.wait(800);
        await d.unglow();
        const close = sheet.getByRole('button', { name: 'Close' }).last();
        await d.reveal(close);
        await d.tap(close, { dwell: 100, after: 500 });
        await d.fingerAway();
      },
    },
    {
      id: '07-start',
      say: say('07-start'),
      act: async (d) => {
        await d.when('Press Start', -0.4);
        await d.tap(d.app.getByRole('button', { name: 'Start Box breathing' }), { dwell: 200, after: 500 });
        await d.fingerAway();
        const sheet = d.app.getByRole('dialog', { name: 'Box breathing' });
        await d.when('breathing guide', -0.3);
        await d.glow(sheet.getByRole('region', { name: 'Breathing guide' }), { pad: 6 });
        await d.when('through it', 0.6);
        await d.unglow();
        const close = sheet.getByRole('button', { name: 'Close' }).last();
        await d.reveal(close);
        await d.tap(close, { dwell: 100, after: 400 });
        await d.fingerAway();
      },
    },
    {
      id: '07-watch',
      say: say('07-watch'),
      act: async (d) => {
        await d.when('Some practices', -0.2);
        await d.tap(d.app.locator('.practice-open', { hasText: 'Hip and spine mobility' }), {
          dwell: 200,
          after: 600,
        });
        const sheet = d.app.getByRole('dialog', { name: 'Hip and spine mobility' });
        const watch = sheet.getByRole('button', { name: 'Watch how: Hip and spine mobility' });
        await d.reveal(watch);
        await d.when('Tap Watch how', -0.3);
        await d.tap(watch, { dwell: 150, after: 200 });
        await d.fingerAway();
        // It downloads once (the row's ring fills), then plays in the sheet, kept on the phone.
        const video = sheet.locator('video.guide-video-player');
        await video.waitFor({ timeout: 10_000 });
        await d.reveal(video);
        await d.glow(video, { pad: 6 });
        await d.wait(1300);
        await d.unglow();
        const close = sheet.getByRole('button', { name: 'Close' }).last();
        await d.reveal(close);
        await d.tap(close, { dwell: 100, after: 400 });
        await d.fingerAway();
      },
    },
    {
      id: '08-tick',
      say: say('08-tick'),
      act: async (d) => {
        await d.when('tap the round tick', -0.4);
        await d.tap(d.app.getByRole('button', { name: 'Done: Box breathing' }), { dwell: 200, after: 200 });
        await d.keepOpen('.sheet-inner');
        await d.fingerAway();
        await d.when('The dot lights up', -0.1);
        await d.glow(d.app.locator('.today-orbit'), { pad: 4 });
        await d.when('ring fills', 0.9);
        await d.unglow();
      },
    },
    {
      id: '09-feel',
      say: say('09-feel'),
      act: async (d) => {
        const sheet = d.app.getByRole('dialog');
        await d.when('choose how you feel', -0.2);
        await d.glow(sheet.locator('.moods'), { pad: 8 });
        // Pointed at, not tapped yet: a mood on its own saves and closes the sheet, so the notes
        // come first and the mood last.
        await d.point(sheet.getByRole('button', { name: 'Steady' }), 200);
        await d.when('sees it', 0.5);
        await d.unglow();
        await d.fingerAway();
      },
    },
    {
      id: '10-voice',
      say: say('10-voice'),
      act: async (d) => {
        const sheet = d.app.getByRole('dialog');
        await d.when('add a note', -0.2);
        await d.glow(sheet.getByRole('button', { name: 'Add a note' }));
        await d.when('record a voice note', -0.3);
        await d.unglow();
        await d.tap(sheet.getByRole('button', { name: 'Record a voice note' }), { dwell: 120, after: 400 });
        const allow = d.app.getByRole('button', { name: 'Use the microphone' });
        const asked = await allow.waitFor({ timeout: 3000 }).then(
          () => true,
          () => false,
        );
        if (asked) await d.tap(allow, { dwell: 100, after: 300 });
        const send = sheet.getByRole('button', { name: 'Send', exact: true });
        await send.waitFor({ timeout: 5000 });
        await d.when('tap Send', -0.2);
        await d.tap(send, { dwell: 120, after: 400 });
        await d.fingerAway();
      },
    },
    {
      id: '11-video',
      say: say('11-video'),
      act: async (d) => {
        const sheet = d.app.getByRole('dialog');
        await d.when('show your coach', -0.4);
        await d.tap(sheet.getByRole('button', { name: 'Record a video' }), { dwell: 120, after: 400 });
        // Asked once: video notes have their own consent.
        const agree = sheet.getByRole('button', { name: 'I agree, open the camera' });
        await d.glow(sheet.locator('.voice-why'), { pad: 8 });
        await d.wait(600);
        await d.when('record a short video', 0.4);
        await d.unglow();
        await d.tap(agree, { dwell: 100, after: 500 });
        const start = sheet.getByRole('button', { name: 'Start recording' });
        await d.tap(start, { dwell: 100, after: 200 });
        await d.fingerAway();
        await d.glow(sheet.locator('.video-live'), { pad: 4 });
        await d.wait(900);
        await d.unglow();
        await d.tap(sheet.getByRole('button', { name: 'Send', exact: true }), { dwell: 100, after: 500 });
        await d.keepOpen(false);
        // Done: the feeling, one tap, saves it and closes the sheet.
        await d.tap(sheet.getByRole('button', { name: 'Steady' }), { dwell: 80, after: 600 });
        await d.fingerAway();
      },
    },
    {
      id: '12-supplements',
      say: say('12-supplements'),
      act: async (d) => {
        await d.when('listed below', -0.4);
        await d.glow(d.app.locator('.supplements'), { pad: 4 });
        await d.when('Tap the square', -0.3);
        await d.unglow();
        await d.tap(d.app.locator('.supplement', { hasText: 'Vitamin D3' }).locator('.supplement-tick'), {
          dwell: 150,
          after: 500,
        });
        await d.fingerAway();
      },
    },
    {
      id: '13-streak',
      say: say('13-streak'),
      act: async (d) => {
        const milestone = d.app.locator('.milestone');
        await d.when('Every tick earns points', -0.2);
        if (await milestone.isVisible()) {
          await d.when('build a streak', -0.3);
          await d.glow(milestone, { pad: 6 });
          await d.when('Showing up');
          await d.unglow();
          await d.tap(d.app.getByRole('button', { name: 'Thanks' }), { dwell: 120, after: 400 });
          await d.fingerAway();
        }
        await d.scrollTop();
        await d.glow(d.app.locator('.today-points'), { pad: 10 });
        await d.when('what counts', 0.4);
        await d.unglow();
      },
    },
    {
      id: '14-rest',
      say: say('14-rest'),
      act: async (d) => {
        await d.when('Tap Take a rest day', -0.4);
        await d.tap(d.app.getByRole('button', { name: 'Take a rest day' }), { dwell: 150, after: 500 });
        await d.fingerAway();
        await d.when('Rest is practice too', -0.2);
        await d.glow(d.app.locator('.today-rest'), { pad: 6 });
      },
    },
    {
      id: '15-reminders',
      say: say('15-reminders'),
      act: async (d) => {
        await d.unglow();
        await d.tap(d.app.getByRole('button', { name: 'Back to practice' }), { dwell: 100, after: 400 });
        await d.fingerAway();
        await d.scrollTop();
        await d.when('A reminder', -0.3);
        await d.notify('A gentle reminder', 'Your 3 practices for today are waiting, whenever suits you.');
        await d.when('only on days');
        await d.wait(1100);
        await d.unnotify();
        // Week next: open it before its line starts.
        await d.tap(tab(d, 'Week'), { dwell: 120, after: 300 });
        await d.fingerAway();
      },
    },
    {
      id: '16-week',
      say: say('16-week'),
      act: async (d) => {
        await d.when('last seven days', -0.3);
        await d.glow(d.app.locator('svg.orbit-week'), { pad: 6 });
        await d.when('At the end of the week', -0.3);
        await d.unglow();
        const field = d.app.getByRole('textbox', { name: 'Your reflection' });
        await d.inView(field);
        await d.when('a few words', -0.2);
        await d.type(field, 'Calmer than last week.', 25);
        // The coach's weekly questions, under it in the same form: a point of five, a few words.
        const questions = d.app.getByRole('group', { name: 'Your coach’s questions' });
        const sleep = questions.getByRole('group', { name: 'How well did you sleep this week?' });
        await d.when('answer your coach’s questions', -0.3);
        await d.tap(sleep.locator('label.checkin-point').nth(3), { dwell: 100, after: 200 });
        await d.tap(d.app.getByRole('button', { name: 'Save reflection' }), { dwell: 100, after: 400 });
        await d.tap(tab(d, 'Progress'), { dwell: 100, after: 0 });
        await toTop(d);
        await d.wait(300);
        await d.fingerAway();
      },
    },
    {
      id: '16-progress',
      say: say('16-progress'),
      act: async (d) => {
        // Early in the month: the month just ended leads, then the weeks, the feelings, the reflections.
        const month = d.app.locator('.progress-month');
        await month.waitFor();
        await d.when('sums up', -0.3);
        await d.glow(month, { pad: 6 });
        await d.when('your weeks', -0.2);
        await d.unglow();
        const weeks = d.app.locator('section.progress-section').first();
        await d.inView(weeks);
        await d.glow(weeks, { pad: 6 });
        await d.when('how you’ve felt', -0.2);
        await d.unglow();
        const feelings = d.app.locator('section.progress-feelings');
        await d.inView(feelings);
        await d.glow(feelings, { pad: 6 });
        await d.when('your reflections', -0.2);
        await d.unglow();
        const reflections = d.app.locator('section.progress-section').filter({ hasText: 'Your reflections' });
        await d.inView(reflections);
        await d.glow(reflections, { pad: 6 });
        await d.wait(300);
        await d.unglow();
      },
    },
    {
      id: '17-messages',
      say: say('17-messages'),
      act: async (d) => {
        await d.when('a dot shows on Sessions', -0.3);
        await d.glow(tab(d, 'Sessions'), { pad: 4 });
        await d.when('Tap it', -0.3);
        await d.unglow();
        await d.tap(tab(d, 'Sessions'), { dwell: 120, after: 0 });
        await toTop(d);
        await d.wait(400);
        await d.when('then Messages', -0.3);
        await d.tap(d.app.locator('a.sessions-messages'), { dwell: 120, after: 500 });
        await d.fingerAway();
        const reply = d.app.locator('li.message').last();
        await reply.waitFor();
        await d.when('read and reply', -0.3);
        await d.glow(reply, { pad: 6 });
        await d.when('and reply', 0.1);
        await d.glow(d.app.getByRole('textbox', { name: 'Message to your coach' }), { pad: 6 });
        await d.wait(700);
        await d.unglow();
        await d.tap(tab(d, 'Sessions'), { dwell: 100, after: 0 });
        await toTop(d);
        await d.wait(300);
        await d.fingerAway();
      },
    },
    {
      id: '17-sessions',
      say: say('17-sessions'),
      act: async (d) => {
        const join = d.app.getByRole('link', { name: 'Join session' });
        await d.when('Tap Join session', -0.2);
        if (await join.first().isVisible()) await d.glow(join.first());
        await d.when('add calls to your calendar', -0.2);
        await d.glow(d.app.getByText('Add to calendar', { exact: true }).first());
        await d.when('book another', -0.2);
        // Further down: a fresh glow once it's in view, not one sliding over the page as it scrolls.
        await d.unglow();
        await d.glow(d.app.getByRole('link', { name: /^Book another session/ }));
        await d.wait(900);
        await d.unglow();
        await d.tap(tab(d, 'Me'), { dwell: 100, after: 0 });
        await toTop(d);
        await d.wait(300);
        await d.fingerAway();
      },
    },
    {
      id: '18-me',
      say: say('18-me'),
      act: async (d) => {
        // Her photo, from the phone's library (the picker is the phone's, so it isn't filmed).
        await d.when('add a photo', -0.6);
        const chooser = d.page.waitForEvent('filechooser');
        await d.tap(d.app.getByRole('button', { name: 'Add a photo' }), { dwell: 120, after: 50 });
        await (await chooser).setFiles(photoFile());
        await d.app.getByRole('button', { name: 'Change photo' }).waitFor({ timeout: 10_000 });
        await d.glow(d.app.locator('.me-profile'), { pad: 6 });
        await d.fingerAway();
        await d.wait(500);
        await d.when('reminder time', -0.2);
        await d.glow(d.app.getByLabel('Daily reminder'));
        await d.wait(400);
        await d.when('language', -0.1);
        await d.glow(d.app.locator('.me-row', { has: d.app.getByRole('group', { name: 'Language' }) }));
        await d.wait(400);
        await d.when('theme', 0.1);
        await d.unglow();
        await d.tap(d.app.locator('label', { hasText: /^Dark$/ }), { dwell: 100, after: 600 });
        await d.tap(d.app.locator('label', { hasText: /^Light$/ }), { dwell: 100, after: 200 });
        await d.fingerAway();
        await d.when('download your data', -0.5);
        await d.glow(d.app.getByRole('button', { name: 'Download my data' }));
        await d.wait(900);
        await d.unglow();
      },
    },
    {
      id: '19-close',
      say: say('19-close'),
      act: async (d, { seconds }) => {
        await d.when('That’s it');
        await d.card(BRAND, 'Small steps, every day.', 'See you in the app', d.aiVoice ? 'Voice: AI' : '');
        await d.wait(seconds * 1000 + 2000);
      },
    },
  ],
};

export const films: Record<string, Film> = { client, coach: coachFilm };
