import { expect, test } from '@playwright/test';
import { attentionFlags, summaryFromRow, type FlagKind, type SummaryRow } from '../../src/shared/flags';
import { isoDayOfWeek } from '../../src/shared/time';
import { readAs } from './backend';

// Brief §7: every attention flag has a seeded example. Reads the seeded coach's roster from the real
// view (as the coach, at AAL2) and works the flags out as the app does.
const COACH = { id: '11111111-1111-4111-8111-000000000001', email: 'coach@example.test' };

test('the seed shows every attention flag on the roster', async () => {
  const rows = await readAs<SummaryRow[]>('coach_client_summary?select=*', COACH.id, COACH.email, 'aal2');
  const now = new Date();
  const byName = new Map(rows.map((r) => [r.full_name ?? '', attentionFlags(summaryFromRow(r), now)]));
  const tomas = rows.find((r) => r.full_name === 'Tomás Ortega');
  if (!tomas) throw new Error('Tomás is not in the seed');
  // The low-week flag is only checked from Wednesday, in the client's own week.
  const weekShows = isoDayOfWeek(summaryFromRow(tomas).today) >= 3;
  const expected: [string, FlagKind][] = [
    ['Sam Invited', 'invite'],
    ['Lucía Martín', 'voice'],
    ['Priya Naik', 'health'],
    ['Mei Chen', 'consent'],
    ['Tomás Ortega', 'inactive'],
    ['Tomás Ortega', 'mood'],
  ];
  if (weekShows) expected.push(['Tomás Ortega', 'week']);
  for (const [name, flag] of expected) expect(byName.get(name), `${name}: ${flag}`).toContain(flag);
});

test('a coach without two-factor sees no roster', async () => {
  expect(
    await readAs<SummaryRow[]>('coach_client_summary?select=client_id', COACH.id, COACH.email, 'aal1'),
  ).toEqual([]);
});
