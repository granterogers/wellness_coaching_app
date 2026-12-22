import type { Page } from '@playwright/test';
import { TEST_USER_ID } from './session';

// A fake of the browser's push machinery for e2e tests (there is no push service in a test):
// Notification, the service worker registration and its PushManager.

export const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/e2e-device';
/** The test builds' public key (package.json build:e2e, ci.yml). */
const VAPID = 'BJcAdNKqtZL1HRPXH_LmMSVlIPrl5h0yHsMNTMWZR_7epw1GXgEOw5PzfcbdlcjIiWZR1ya8YEI1fA6M8-_Av9o';

export interface FakeOptions {
  permission?: NotificationPermission;
  /** What the browser answers when asked ('pending': the prompt stays open, unanswered). */
  answer?: NotificationPermission | 'pending';
  subscribed?: boolean;
  /** No PushManager: a browser without web push. */
  noPush?: boolean;
  /** Running as the installed app (iPhone's push needs it). */
  standalone?: boolean;
  /** The existing subscription was made with another (rotated) key. */
  oldKey?: boolean;
  /** Who turned the existing subscription on here: the signed-in person (default), someone else, or unknown. */
  owner?: 'me' | 'other' | 'none';
}

/**
 * Fakes Notification, the service worker registration and its PushManager; records what was done
 * (in the page, and in the returned list, which survives a reload).
 */
export async function fakePush(page: Page, options: FakeOptions = {}): Promise<string[]> {
  const records: string[] = [];
  await page.exposeFunction('__pushRecord', (entry: string) => {
    records.push(entry);
  });
  await page.addInitScript(
    ({ permission, answer, subscribed, noPush, standalone, endpoint, oldKey, vapid, ownerId }) => {
      const seen: string[] = [];
      const log = {
        push(entry: string) {
          seen.push(entry);
          void (window as unknown as { __pushRecord: (e: string) => Promise<void> }).__pushRecord(entry);
        },
      };
      Object.assign(window, { __push: seen });
      // Set once per page session (sign-out clears session storage, so it is set again after it).
      if (ownerId !== null && sessionStorage.getItem('e2e-push-owner-set') === null) {
        sessionStorage.setItem('e2e-push-owner-set', '1');
        localStorage.setItem('grw-push-owner', ownerId);
      }
      let state: NotificationPermission = permission;
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: {
          get permission() {
            return state;
          },
          requestPermission: (): Promise<NotificationPermission> => {
            if (answer === 'pending') {
              log.push('asked');
              return new Promise(() => undefined);
            }
            log.push('asked');
            state = answer;
            return Promise.resolve(answer);
          },
        },
      });
      if (standalone) Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
      if (noPush) {
        Reflect.deleteProperty(window, 'PushManager');
        return;
      }
      if (!('PushManager' in window))
        Object.defineProperty(window, 'PushManager', { configurable: true, value: {} });
      const bytes = (n: number, v: number) => new Uint8Array(n).fill(v).buffer;
      let current: object | null = null;
      const keyBytes = (text: string) =>
        Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;
      const subscription = (key: ArrayBuffer, at = endpoint) => ({
        endpoint: at,
        options: { userVisibleOnly: true, applicationServerKey: key },
        getKey: (name: string) => (name === 'p256dh' ? bytes(65, 4) : bytes(16, 7)),
        unsubscribe: () => {
          log.push('unsubscribed');
          current = null;
          return Promise.resolve(true);
        },
      });
      // A subscription made with an old key has its own address (a new one gets ENDPOINT).
      if (subscribed)
        current = oldKey ? subscription(bytes(65, 9), `${endpoint}-old`) : subscription(keyBytes(vapid));
      // The browser renewing the subscription (a new address) or dropping it, as the service worker sees.
      Object.assign(window, {
        __pushRenew: (at: string) => {
          current = subscription(keyBytes(vapid), at);
        },
        __pushDrop: () => {
          current = null;
        },
      });
      const registration = {
        active: {},
        pushManager: {
          getSubscription: () => Promise.resolve(current),
          subscribe: (opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
            log.push(`subscribed ${opts.userVisibleOnly} ${opts.applicationServerKey.byteLength}`);
            current = subscription(opts.applicationServerKey.slice().buffer);
            return Promise.resolve(current);
          },
        },
      };
      Object.defineProperty(navigator.serviceWorker, 'getRegistration', {
        configurable: true,
        value: () => Promise.resolve(registration),
      });
    },
    {
      permission: options.permission ?? 'default',
      answer: options.answer ?? 'granted',
      subscribed: options.subscribed ?? false,
      noPush: options.noPush ?? false,
      standalone: options.standalone ?? true,
      endpoint: ENDPOINT,
      oldKey: options.oldKey ?? false,
      vapid: VAPID,
      ownerId:
        options.subscribed && (options.owner ?? 'me') !== 'none'
          ? options.owner === 'other'
            ? '00000000-0000-4000-8000-0000000000aa'
            : TEST_USER_ID
          : null,
    },
  );
  return records;
}

export const pushLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { __push: string[] }).__push);
