/**
 * Moves through the app on the stage the way a person would: a finger glides to what it taps and
 * presses, words are typed at a human pace, pages scroll gently. Everything is measured in the
 * stage's own pixels, so the finger lands on the real element.
 */
import type { FrameLocator, Locator, Page } from '@playwright/test';
import { moment, type Cue, type Word } from './narration.ts';

type Stage = {
  caption(chapter: string, headline: string, sub?: string): Promise<void>;
  hideCaption(): Promise<void>;
  load(src: string): Promise<void>;
  unveil(): void;
  veil(): void;
  fingerTo(x: number, y: number, ms?: number): void;
  fingerDown(x: number, y: number): void;
  fingerUp(): void;
  fingerHide(): void;
  card(brand: string, title: string, subtitle: string, credit?: string): Promise<void>;
  glow(x: number, y: number, w: number, h: number, r: number): void;
  unglow(): void;
  keep(band: [number, number] | null): void;
  subtitles(cues: Cue[], lead: number): void;
  notify(title: string, body: string): void;
  unnotify(): void;
  uncard(): Promise<void>;
};
declare global {
  interface Window {
    stage: Stage;
  }
}

export class Director {
  readonly app: FrameLocator;
  /** The scene's words and when its narration starts (ms, Date.now), for `when`. */
  private words: Word[] = [];
  private speechAt = 0;
  /** Whether any scene is in the AI voice: the closing card says so. */
  aiVoice = false;

  constructor(
    readonly page: Page,
    readonly origin: string,
  ) {
    this.app = page.frameLocator('#app');
  }

  /** Called as each scene begins: its words, and how long after now its narration starts. */
  beginScene(words: Word[], leadSeconds: number): void {
    this.words = words;
    this.speechAt = Date.now() + leadSeconds * 1000;
  }

  /** Waits until the narration reaches a phrase of the scene's line (at once if it already has). */
  async when(phrase: string, offset = 0): Promise<void> {
    const at = this.speechAt + (moment(this.words, phrase) + offset) * 1000;
    const left = at - Date.now();
    if (left > 0) await this.wait(left);
  }

  /** Lights the target with a warm glow, dimming the rest of the screen. */
  async glow(target: Locator, { pad = 6, radius }: { pad?: number; radius?: number } = {}): Promise<void> {
    await this.inView(target);
    await target.waitFor({ state: 'visible', timeout: 15_000 });
    const box = await target.boundingBox();
    if (!box) throw new Error('The target has no box.');
    const scale = await this.page.evaluate(() => {
      const el = document.querySelector('.device');
      return el ? el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth : 1;
    });
    const r =
      radius ??
      (await target.evaluate((el) => Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12)) *
        scale +
        pad * scale;
    const p = pad * scale;
    // A part taller than the window is lit only where it shows, never over what lies below it.
    const frame = await this.page.locator('#app').boundingBox();
    const top = Math.max(box.y - p, frame ? frame.y + 2 : -Infinity);
    const bottom = Math.min(box.y + box.height + p, frame ? frame.y + frame.height - 2 : Infinity);
    await this.page.evaluate(
      ([x, y, w, h, rr]) => {
        window.stage.glow(x, y, w, h, rr);
      },
      [box.x - p, top, box.width + 2 * p, Math.max(0, bottom - top), r] as const,
    );
  }

  /**
   * Touches nobody sees, every 2 s, on an element in the app while it's there: for a sheet that
   * closes itself when left alone (the feel sheet) while the narration takes longer than a person
   * would. `false` stops them.
   */
  async keepOpen(selector: string | false): Promise<void> {
    await this.app.locator('body').evaluate((_, sel) => {
      const w = window as unknown as { __keepOpen?: number };
      clearInterval(w.__keepOpen);
      if (sel) {
        w.__keepOpen = window.setInterval(() => {
          document.querySelector(sel)?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        }, 2000);
      }
    }, selector);
  }

  /** Keeps the subtitles clear of the target without lighting it; null lets them go back. */
  async keep(target: Locator | null): Promise<void> {
    let band: [number, number] | null = null;
    if (target) {
      await target.waitFor({ state: 'visible', timeout: 15_000 });
      const box = await target.boundingBox();
      if (!box) throw new Error('The target has no box.');
      band = [box.y, box.y + box.height];
    }
    await this.page.evaluate((b) => {
      window.stage.keep(b);
    }, band);
  }

  async unglow(): Promise<void> {
    await this.page.evaluate(() => {
      window.stage.unglow();
    });
  }

  async notify(title: string, body: string): Promise<void> {
    await this.page.evaluate(
      ([t, b]) => {
        window.stage.notify(t, b);
      },
      [title, body] as const,
    );
  }

  async unnotify(): Promise<void> {
    await this.page.evaluate(() => {
      window.stage.unnotify();
    });
  }

  wait(ms: number): Promise<void> {
    return this.page.waitForTimeout(ms);
  }

  async caption(chapter: string, headline: string, sub = ''): Promise<void> {
    await this.page.evaluate(([c, h, s]) => window.stage.caption(c, h, s), [chapter, headline, sub] as const);
  }

  async hideCaption(): Promise<void> {
    await this.page.evaluate(() => window.stage.hideCaption());
  }

  async card(brand: string, title: string, subtitle: string, credit = ''): Promise<void> {
    await this.page.evaluate(([b, t, s, c]) => window.stage.card(b, t, s, c), [
      brand,
      title,
      subtitle,
      credit,
    ] as const);
  }

  async uncard(): Promise<void> {
    await this.page.evaluate(() => window.stage.uncard());
  }

  /** Signs the app in or out by its stored session, as the e2e helpers do (same origin as the stage). */
  async storage(entries: Record<string, string | null>): Promise<void> {
    await this.page.evaluate((e) => {
      for (const [k, v] of Object.entries(e)) {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      }
    }, entries);
  }

  /** As if the app's window were new (closed and opened again): its session storage starts empty. */
  async newWindow(): Promise<void> {
    await this.page.evaluate(() => {
      sessionStorage.clear();
    });
  }

  /** Opens a path in the app behind a soft veil, waits for it to settle, then shows it. */
  async open(path: string, ready?: (app: FrameLocator) => Locator, settle = 900): Promise<void> {
    await this.page.evaluate((src) => window.stage.load(src), `${this.origin}${path}`);
    if (ready) await ready(this.app).first().waitFor({ state: 'visible', timeout: 15_000 });
    await this.wait(settle);
    await this.page.evaluate(() => {
      window.stage.unveil();
    });
    await this.wait(450);
  }

  private async centre(target: Locator): Promise<{ x: number; y: number }> {
    await target.waitFor({ state: 'visible', timeout: 15_000 });
    const box = await target.boundingBox();
    if (!box) throw new Error('The target has no box.');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  /** Glides the finger to the target without pressing. */
  async point(target: Locator, dwell = 500, glide = 700): Promise<void> {
    await this.inView(target);
    const { x, y } = await this.centre(target);
    await this.page.evaluate(
      ([px, py, ms]) => {
        window.stage.fingerTo(px, py, ms);
      },
      [x, y, glide - 60] as const,
    );
    await this.wait(glide + dwell);
  }

  /** Glides to the target, presses it and lets go, as a tap. */
  async tap(
    target: Locator,
    {
      dwell = 250,
      after = 700,
      through = false,
      glide = 700,
    }: { dwell?: number; after?: number; through?: boolean; glide?: number } = {},
  ): Promise<void> {
    await this.point(target, dwell, glide);
    const { x, y } = await this.centre(target);
    await this.page.evaluate(
      ([px, py]) => {
        window.stage.fingerDown(px, py);
      },
      [x, y] as const,
    );
    await this.wait(110);
    // `through`: a tap on the dimmed page over the target, as a person closes a sheet.
    await target.click({ timeout: 10_000, force: through });
    await this.page.evaluate(() => {
      window.stage.fingerUp();
    });
    await this.wait(after);
  }

  /**
   * Taps a button that opens the computer's file picker, and picks `file` there, as a person
   * choosing a recording or a clip would (the picker itself isn't filmed).
   */
  async choose(
    target: Locator,
    file: string | { name: string; mimeType: string; buffer: Buffer },
    opts: { dwell?: number; after?: number } = {},
  ): Promise<void> {
    const chooser = this.page.waitForEvent('filechooser', { timeout: 15_000 });
    await this.tap(target, opts);
    await (await chooser).setFiles(file);
  }

  /** Types into a field at a calm pace, after tapping it. */
  async type(target: Locator, text: string, delay = 70): Promise<void> {
    await this.tap(target, { after: 250 });
    await target.pressSequentially(text, { delay });
    await this.wait(350);
  }

  async fingerAway(): Promise<void> {
    await this.page.evaluate(() => {
      window.stage.fingerHide();
    });
    // The real pointer goes too, so nothing it last touched stays lit as if hovered.
    await this.page.mouse.move(1, 1);
    await this.wait(300);
  }

  /** Scrolls the app's page smoothly so the target sits about a third of the way down. */
  async inView(target: Locator): Promise<void> {
    await target.waitFor({ state: 'attached', timeout: 15_000 });
    const moved = await target.evaluate((el) => {
      // A sheet stays put over the page: scrolling would only move what's behind it.
      if (el.closest('[role="dialog"]')) return false;
      // So does anything fixed (the tab bar): scrolling would only move the page under it.
      for (let a: Element | null = el; a; a = a.parentElement) {
        if (['fixed', 'sticky'].includes(getComputedStyle(a).position)) return false;
      }
      const r = el.getBoundingClientRect();
      const h = window.innerHeight;
      if (r.top >= 70 && r.bottom <= h - 110) return false;
      window.scrollBy({ top: r.top - h * 0.32, behavior: 'smooth' });
      return true;
    });
    if (moved) await this.settle(target, 500);
  }

  /** Waits at least `ms`, then until the target has stopped moving (a smooth scroll ending). */
  private async settle(target: Locator, ms: number): Promise<void> {
    await this.wait(ms);
    let last = Number.NaN;
    for (let i = 0; i < 25; i++) {
      const y = (await target.boundingBox())?.y ?? 0;
      if (Math.abs(y - last) < 0.5) break;
      last = y;
      await this.wait(80);
    }
  }

  /**
   * Scrolls the target into the middle of whatever scrolls it (a sheet too), smoothly, and waits
   * until it has stopped moving (at least `ms`), so a glow measured next lands on it.
   */
  async reveal(target: Locator, ms = 300): Promise<void> {
    await target.waitFor({ state: 'visible', timeout: 15_000 });
    await target.evaluate((el) => {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    await this.settle(target, ms);
  }

  /** Scrolls the app's page by a distance, smoothly. */
  async scroll(by: number, ms = 1200): Promise<void> {
    await this.app.locator('body').evaluate((_, d) => {
      window.scrollBy({ top: d, behavior: 'smooth' });
    }, by);
    await this.wait(ms);
  }

  async scrollTop(): Promise<void> {
    await this.app.locator('body').evaluate(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    await this.wait(900);
  }
}
