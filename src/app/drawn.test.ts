import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { act } from '@testing-library/react';
import { adopting, arrival, discard, DRAWN_ATTR, replayTyping, routerReady, sendHeld } from './drawn';

function page(drawn: boolean, gate?: 'on' | 'off') {
  const html = document.createElement('html');
  if (gate) html.setAttribute('data-prerender', gate);
  const root = document.createElement('div');
  if (drawn) {
    root.setAttribute(DRAWN_ATTR, '');
    root.innerHTML = '<main class="screen join"><h1>Welcome</h1></main>';
  }
  return { html, root };
}

describe('a page drawn ahead', () => {
  it('is adopted only where the saved-theme script found it right for this device', () => {
    const on = page(true, 'on');
    expect(arrival(on.root, on.html)).toBe('adopt');
    const off = page(true, 'off');
    expect(arrival(off.root, off.html)).toBe('discard');
    // No word from the script (it didn't run): not adopted.
    const unsure = page(true);
    expect(arrival(unsure.root, unsure.html)).toBe('discard');
    // Every other page arrives empty, whatever the script said.
    const empty = page(false, 'on');
    expect(arrival(empty.root, empty.html)).toBe('empty');
  });

  it('is not adopted once given up on as never loading, and is marked while it is being taken over', () => {
    const failed = page(true, 'on');
    failed.root.setAttribute(DRAWN_ATTR, 'failed');
    expect(arrival(failed.root, failed.html)).toBe('discard');
    const { root } = page(true, 'on');
    adopting(root);
    expect(root.getAttribute(DRAWN_ATTR)).toBe('adopting');
  });

  it('is emptied and unmarked when it is not adopted, so the app draws into a clean root', () => {
    const { root } = page(true, 'off');
    discard(root);
    expect(root.childNodes).toHaveLength(0);
    expect(root.hasAttribute(DRAWN_ATTR)).toBe(false);
  });
});

describe('waiting for the router', () => {
  it('settles at once when the first route is ready', async () => {
    const subscribe = vi.fn(() => () => undefined);
    await routerReady({ state: { initialized: true }, subscribe });
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('otherwise settles once it has loaded what the route needs, and stops listening', async () => {
    let listener: ((state: { initialized: boolean }) => void) | undefined;
    const stop = vi.fn();
    const ready = routerReady({
      state: { initialized: false },
      subscribe: (l) => {
        listener = l;
        return stop;
      },
    });
    let settled = false;
    void ready.then(() => {
      settled = true;
    });
    listener?.({ initialized: false });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    listener?.({ initialized: true });
    await ready;
    expect(settled).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
  });
});

describe('typing before the app takes the page over', () => {
  let root: Root | undefined;
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.innerHTML = '';
  });

  /** A controlled field and an untouched one, drawn on the "server", then adopted. */
  async function adopt(typed: { email?: string }) {
    const seen: string[] = [];
    const other = vi.fn();
    function Form() {
      const [email, setEmail] = useState('');
      return createElement(
        'form',
        null,
        createElement('input', {
          type: 'email',
          value: email,
          onChange: (e: { target: HTMLInputElement }) => {
            seen.push(e.target.value);
            setEmail(e.target.value);
          },
        }),
        createElement('input', { type: 'text', name: 'other', value: '', onChange: other }),
        createElement('output', null, email),
      );
    }
    const container = document.createElement('div');
    container.setAttribute(DRAWN_ATTR, '');
    container.innerHTML = renderToString(createElement(Form));
    document.body.append(container);
    const field = container.querySelector<HTMLInputElement>('input[type=email]');
    if (!field) throw new Error('no field');
    if (typed.email !== undefined) field.value = typed.email;
    await act(async () => {
      root = hydrateRoot(container, createElement(Form));
      await Promise.resolve();
    });
    return { container, field, seen, other };
  }

  it('reaches the app as typing would, and the field keeps it', async () => {
    const { container, field, seen, other } = await adopt({ email: 'ana@example.com' });
    // React adopted the field as it stood, without hearing about the typing.
    expect(seen).toEqual([]);
    act(() => {
      replayTyping(container);
    });
    expect(seen).toEqual(['ana@example.com']);
    expect(field.value).toBe('ana@example.com');
    expect(container.querySelector('output')).toHaveTextContent('ana@example.com');
    // A field nobody typed in is left alone.
    expect(other).not.toHaveBeenCalled();
  });

  it('changes nothing when nothing was typed', async () => {
    const { container, seen, other } = await adopt({});
    act(() => {
      replayTyping(container);
    });
    expect(seen).toEqual([]);
    expect(other).not.toHaveBeenCalled();
  });
});

describe('a submit pressed before the app took the page over', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  function held(mark: boolean) {
    const root = document.createElement('div');
    root.innerHTML =
      `<form${mark ? ' data-held' : ''}><input name="email">` +
      `<button type="submit"${mark ? ' aria-busy="true"' : ''}>Send</button></form>`;
    document.body.append(root);
    const form = root.querySelector('form');
    if (!form) throw new Error('no form');
    const sent = vi.fn((event: Event) => {
      event.preventDefault();
    });
    form.addEventListener('submit', sent);
    return { root, form, sent };
  }

  it('is sent once, on the next task (once the app has what was typed), and the button is the app’s again', () => {
    vi.useFakeTimers();
    const { root, form, sent } = held(true);
    sendHeld(root);
    expect(form.hasAttribute('data-held')).toBe(false);
    expect(form.querySelector('button')?.hasAttribute('aria-busy')).toBe(false);
    expect(sent).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(sent).toHaveBeenCalledOnce();
    // Never twice.
    sendHeld(root);
    vi.runAllTimers();
    expect(sent).toHaveBeenCalledOnce();
  });

  it('sends nothing when nothing was held, or when the form has gone by then', () => {
    vi.useFakeTimers();
    const quiet = held(false);
    sendHeld(quiet.root);
    vi.runAllTimers();
    expect(quiet.sent).not.toHaveBeenCalled();
    const gone = held(true);
    sendHeld(gone.root);
    gone.form.remove();
    vi.runAllTimers();
    expect(gone.sent).not.toHaveBeenCalled();
  });
});
