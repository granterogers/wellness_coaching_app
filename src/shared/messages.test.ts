import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MESSAGE_MAX,
  byDay,
  entryKey,
  latestUnread,
  markedRead,
  messageBody,
  messageFromRow,
  messageLength,
  openUnread,
  threadView,
  unreadFrom,
  type Message,
  type MessageSender,
} from './messages';

const msg = (id: string, sender: MessageSender, createdAt: string, over: Partial<Message> = {}): Message => ({
  id,
  sender,
  body: `message ${id}`,
  createdAt,
  readAt: null,
  writeId: null,
  replyTo: null,
  ...over,
});

describe('a draft (DECISIONS 2026-12-30)', () => {
  it('is sent trimmed', () => {
    expect(messageBody('  Thank you!\n')).toBe('Thank you!');
  });

  it('is never sent empty or only spaces', () => {
    expect(messageBody('')).toBeNull();
    expect(messageBody(' \n\t ')).toBeNull();
  });

  it('counts characters as the database does, not UTF-16 units', () => {
    expect(messageLength('ñ🌿')).toBe(2);
    expect(messageLength('  hola  ')).toBe(4);
    // 2000 characters of four bytes each fit; one more doesn't.
    expect(messageBody('🌿'.repeat(MESSAGE_MAX))).toBe('🌿'.repeat(MESSAGE_MAX));
    expect(messageBody('🌿'.repeat(MESSAGE_MAX + 1))).toBeNull();
  });

  it('may be any text up to the limit (property)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 2100, unit: 'grapheme' }), (text) => {
        const body = messageBody(text);
        if (body === null) {
          expect(text.trim() === '' || messageLength(text) > MESSAGE_MAX).toBe(true);
        } else {
          expect(body).toBe(text.trim());
          expect(messageLength(body)).toBeLessThanOrEqual(MESSAGE_MAX);
          expect(body).toMatch(/\S/);
        }
      }),
    );
  });
});

describe('the thread on the screen', () => {
  const a = msg('a', 'coach', '2026-12-29T09:00:00Z');
  const b = msg('b', 'client', '2026-12-29T10:00:00Z', { writeId: 'w1' });

  it('is oldest first, whatever order the server sent', () => {
    expect(threadView([b, a], [], 'client').map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('breaks a tie in time by id, so every device agrees', () => {
    const c = msg('c', 'client', '2026-12-29T09:00:00Z');
    expect(threadView([c, a], [], 'client').map((m) => m.id)).toEqual(['a', 'c']);
    expect(threadView([a, c], [], 'client').map((m) => m.id)).toEqual(['a', 'c']);
  });

  it('adds what waits on the device after the server’s, marked as waiting', () => {
    const view = threadView(
      [a],
      [
        { id: 'w2', body: 'First', sentAt: '2026-12-29T08:00:00Z' },
        { id: 'w3', body: 'Second', sentAt: '2026-12-29T08:01:00Z' },
      ],
      'client',
    );
    expect(view.map((m) => [m.id, m.waiting, m.sender])).toEqual([
      ['a', false, 'coach'],
      ['w2', true, 'client'],
      ['w3', true, 'client'],
    ]);
    expect(view[1]?.body).toBe('First');
  });

  it('shows a message once when the server already has it', () => {
    const view = threadView([a, b], [{ id: 'w1', body: b.body, sentAt: b.createdAt }], 'client');
    expect(view.map((m) => [m.id, m.waiting])).toEqual([
      ['a', false],
      ['b', false],
    ]);
  });

  it('never loses or repeats a message (property)', () => {
    const ids = fc.uniqueArray(fc.uuid(), { maxLength: 8 });
    fc.assert(
      fc.property(ids, ids, fc.integer({ min: 0, max: 8 }), (serverIds, waitingIds, overlap) => {
        const landed = waitingIds.slice(0, overlap);
        const server = [
          ...serverIds.map((id, i) => msg(id, i % 2 ? 'coach' : 'client', `2026-12-29T09:0${i}:00Z`)),
          ...landed.map((w, i) => msg(`s-${w}`, 'client', `2026-12-29T10:0${i}:00Z`, { writeId: w })),
        ];
        const waiting = waitingIds.map((id) => ({ id, body: 'x', sentAt: '2026-12-29T08:00:00Z' }));
        const view = threadView(server, waiting, 'client');
        expect(view).toHaveLength(server.length + waitingIds.length - landed.length);
        expect(new Set(view.map((m) => m.id)).size).toBe(view.length);
        // Everything the server has comes first, in time order.
        const times = view.filter((m) => !m.waiting).map((m) => Date.parse(m.createdAt));
        expect(times).toEqual([...times].sort((x, y) => x - y));
        expect(view.findIndex((m) => m.waiting)).toBe(view.some((m) => m.waiting) ? server.length : -1);
      }),
    );
  });
});

describe('unread', () => {
  const thread = [
    msg('a', 'coach', '2026-12-29T09:00:00Z', { readAt: '2026-12-29T09:30:00Z' }),
    msg('b', 'coach', '2026-12-29T11:00:00Z'),
    msg('c', 'client', '2026-12-29T12:00:00Z'),
    msg('d', 'coach', '2026-12-29T10:00:00Z'),
  ];

  it('is what the other side wrote and the reader hasn’t read', () => {
    expect(unreadFrom(thread, 'coach').map((m) => m.id)).toEqual(['b', 'd']);
    expect(unreadFrom(thread, 'client').map((m) => m.id)).toEqual(['c']);
  });

  it('knows when the latest unread message was written', () => {
    expect(latestUnread(thread, 'coach')).toBe('2026-12-29T11:00:00Z');
    expect(latestUnread(thread, 'client')).toBe('2026-12-29T12:00:00Z');
    expect(latestUnread(thread.slice(0, 1), 'coach')).toBeNull();
  });

  it('marks read only the other side’s, up to the time given, keeping earlier read times', () => {
    const at = '2026-12-29T13:00:00Z';
    const read = markedRead(thread, 'coach', '2026-12-29T10:30:00Z', at);
    expect(read.map((m) => [m.id, m.readAt])).toEqual([
      ['a', '2026-12-29T09:30:00Z'],
      ['b', null],
      ['c', null],
      ['d', at],
    ]);
    expect(unreadFrom(markedRead(thread, 'coach', '2026-12-29T11:00:00Z', at), 'coach')).toEqual([]);
  });
});

describe('days', () => {
  it('groups by the reader’s own date, oldest first', () => {
    const thread = [
      msg('a', 'coach', '2026-12-29T22:30:00Z'),
      msg('b', 'client', '2026-12-29T23:30:00Z'),
      msg('c', 'coach', '2026-12-30T09:00:00Z'),
    ];
    expect(byDay(thread, 'Europe/London').map((d) => [d.day, d.entries.map((m) => m.id)])).toEqual([
      ['2026-12-29', ['a', 'b']],
      ['2026-12-30', ['c']],
    ]);
    // An hour ahead, 23:30 UTC is already the next day.
    expect(byDay(thread, 'Europe/Madrid').map((d) => [d.day, d.entries.map((m) => m.id)])).toEqual([
      ['2026-12-29', ['a']],
      ['2026-12-30', ['b', 'c']],
    ]);
    expect(byDay([], 'Europe/London')).toEqual([]);
  });
});

describe('rows', () => {
  it('reads a row, with what it answers', () => {
    expect(
      messageFromRow({
        id: 'm',
        sender: 'coach',
        body: 'Lovely',
        created_at: '2026-12-29T09:00:00Z',
        read_at: null,
        client_generated_id: 'w',
        reply_to_voice_note: 7,
        reply_to_reflection: null,
      }),
    ).toEqual({
      id: 'm',
      sender: 'coach',
      body: 'Lovely',
      createdAt: '2026-12-29T09:00:00Z',
      readAt: null,
      writeId: 'w',
      replyTo: { kind: 'voice', id: 7 },
    });
    expect(
      messageFromRow({
        id: 'n',
        sender: 'coach',
        body: 'Thanks',
        created_at: '2026-12-29T09:00:00Z',
        read_at: '2026-12-29T10:00:00Z',
        reply_to_reflection: 3,
      })?.replyTo,
    ).toEqual({ kind: 'reflection', id: 3 });
    expect(
      messageFromRow({ id: 'o', sender: 'client', body: 'Hi', created_at: 'x', read_at: null })?.writeId,
    ).toBeNull();
  });

  it('leaves out a row from a sender the app doesn’t know', () => {
    expect(
      messageFromRow({
        id: 'm',
        sender: 'robot' as MessageSender,
        body: 'x',
        created_at: '2026-12-29T09:00:00Z',
        read_at: null,
      }),
    ).toBeNull();
  });
});

describe('openUnread: the Sessions tab’s dot', () => {
  const row = (status: string, count: unknown) => ({ status, unread: [{ count }] });

  it('adds the coach’s unread messages of open coaching', () => {
    expect(openUnread([row('active', 2)])).toBe(2);
    expect(openUnread([row('paused', 1), row('invited', 3)])).toBe(4);
  });

  it('leaves out an ended thread (read-only: its messages could never be read) and a withdrawn invite', () => {
    expect(openUnread([row('ended', 4)])).toBe(0);
    expect(openUnread([row('active', 1), row('ended', 4), row('withdrawn', 2)])).toBe(1);
  });

  it('counts anything malformed as none', () => {
    expect(openUnread([])).toBe(0);
    expect(openUnread([{ status: 'active' }])).toBe(0);
    expect(openUnread([{ status: 'active', unread: [] }])).toBe(0);
    expect(openUnread([row('active', -1), row('active', 1.5), row('active', '2'), row('active', null)])).toBe(
      0,
    );
    expect(openUnread([{ status: 7, unread: [{ count: 2 }] }, { unread: [{ count: 2 }] }])).toBe(0);
  });

  it('is never more than the open rows’ counts (property)', () => {
    const status = fc.constantFrom('invited', 'active', 'paused', 'ended', 'withdrawn');
    fc.assert(
      fc.property(fc.array(fc.record({ status, n: fc.nat({ max: 50 }) })), (rows) => {
        const want = rows
          .filter((r) => ['invited', 'active', 'paused'].includes(r.status))
          .reduce((sum, r) => sum + r.n, 0);
        expect(openUnread(rows.map((r) => row(r.status, r.n)))).toBe(want);
      }),
    );
  });
});

describe('entryKey: a message keeps its place on screen', () => {
  it('is the write id once the server has a message still shown as waiting', () => {
    const waiting = threadView([], [{ id: 'w1', body: 'Hi', sentAt: '2026-12-30T10:00:00Z' }], 'client');
    const landed = threadView(
      [
        {
          id: 'server-1',
          sender: 'client',
          body: 'Hi',
          createdAt: '2026-12-30T10:00:01Z',
          readAt: null,
          writeId: 'w1',
          replyTo: null,
        },
      ],
      [{ id: 'w1', body: 'Hi', sentAt: '2026-12-30T10:00:00Z' }],
      'client',
    );
    expect(waiting.map(entryKey)).toEqual(['w1']);
    expect(landed.map(entryKey)).toEqual(['w1']);
  });

  it('is the id of a message with no write id', () => {
    const [m] = threadView(
      [
        {
          id: 's',
          sender: 'coach',
          body: 'x',
          createdAt: '2026-12-30T10:00:00Z',
          readAt: null,
          writeId: null,
          replyTo: null,
        },
      ],
      [],
      'client',
    );
    expect(entryKey(m as Message)).toBe('s');
  });
});

describe('the note a reply names (embedded with the row)', () => {
  const base = {
    id: 'n1',
    sender: 'coach' as const,
    body: 'Lovely',
    created_at: '2026-12-15T21:00:00Z',
    read_at: null,
    reply_to_voice_note: 7,
  };
  it('carries its kind and when, where the reader sees the note', () => {
    expect(
      messageFromRow({ ...base, note: { mime_type: 'video/mp4', created_at: '2026-12-15T20:10:00Z' } })
        ?.replyTo,
    ).toEqual({ kind: 'voice', id: 7, video: true, at: '2026-12-15T20:10:00Z' });
    expect(
      messageFromRow({ ...base, note: { mime_type: 'audio/webm', created_at: '2026-12-15T20:10:00Z' } })
        ?.replyTo,
    ).toEqual({ kind: 'voice', id: 7, video: false, at: '2026-12-15T20:10:00Z' });
  });
  it('names only the note, unnamed, when the reader can’t see it or it isn’t well formed', () => {
    for (const note of [null, {}, { mime_type: 3, created_at: 'x' }, { mime_type: 'audio/mp4' }]) {
      expect(messageFromRow({ ...base, note })?.replyTo).toEqual({ kind: 'voice', id: 7 });
    }
  });
});
