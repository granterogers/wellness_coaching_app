/**
 * Moves through the app on the stage the way a person would: a finger glides to what it taps and
 * presses, words are typed at a human pace, pages scroll gently. Everything is measured in the
 * stage's own pixels, so the finger lands on the real element.
 */
import type { FrameLocator, Locator, Page } from '@playwright/test';

type Stage = {
  caption(chapter: string, headline: string, sub?: string): Promise<void>;
  hideCaption(): Promise<void>;
  load(src: string): Promise<void>;
  unveil(): void;
  veil(): void;
  fingerTo(x: number, y: number): void;
  fingerDown(x: number, y: number): void;
  fingerUp(): void;
  fingerHide(): void;
  card(brand: string, title: string, subtitle: string): Promise<void>;
  uncard(): Promise<void>;
};
declare global {
  interface Window {
    stage: Stage;
  }
}

export class Director {
  readonly app: FrameLocator;

  constructor(
    readonly page: Page,
    readonly origin: string,
  ) {
    this.app = page.frameLocator('#app');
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

  async card(brand: string, title: string, subtitle: string): Promise<void> {
    await this.page.evaluate(([b, t, s]) => window.stage.card(b, t, s), [brand, title, subtitle] as const);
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
  async point(target: Locator, dwell = 500): Promise<void> {
    await this.inView(target);
    const { x, y } = await this.centre(target);
    await this.page.evaluate(
      ([px, py]) => {
        window.stage.fingerTo(px, py);
      },
      [x, y] as const,
    );
    await this.wait(700 + dwell);
  }

  /** Glides to the target, presses it and lets go, as a tap. */
  async tap(
    target: Locator,
    { dwell = 250, after = 700 }: { dwell?: number; after?: number } = {},
  ): Promise<void> {
    await this.point(target, dwell);
    const { x, y } = await this.centre(target);
    await this.page.evaluate(
      ([px, py]) => {
        window.stage.fingerDown(px, py);
      },
      [x, y] as const,
    );
    await this.wait(110);
    await target.click({ timeout: 10_000 });
    await this.page.evaluate(() => {
      window.stage.fingerUp();
    });
    await this.wait(after);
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
    await this.wait(300);
  }

  /** Scrolls the app's page smoothly so the target sits about a third of the way down. */
  async inView(target: Locator): Promise<void> {
    await target.waitFor({ state: 'attached', timeout: 15_000 });
    const moved = await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const h = window.innerHeight;
      if (r.top >= 70 && r.bottom <= h - 110) return false;
      window.scrollBy({ top: r.top - h * 0.32, behavior: 'smooth' });
      return true;
    });
    if (moved) await this.wait(900);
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
