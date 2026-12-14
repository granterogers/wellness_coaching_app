/**
 * Prints Actions minutes used this month (GitHub enhanced billing API) to the job summary and
 * sets `over_budget=true` above the pause threshold (docs/PLAN.md). Never fails the job: if the
 * API is unavailable it says so and reports `over_budget=false`.
 */
import { appendFileSync } from 'node:fs';

export const PAUSE_FULL_LANE_AT = 1600;

interface UsageItem {
  date?: string;
  product?: string;
  unitType?: string;
  quantity?: number;
}

export function minutesThisMonth(items: UsageItem[], now: Date): number {
  const month = now.toISOString().slice(0, 7);
  return items
    .filter(
      (i) =>
        i.product?.toLowerCase() === 'actions' &&
        /minute/i.test(i.unitType ?? '') &&
        i.date?.startsWith(month),
    )
    .reduce((sum, i) => sum + (i.quantity ?? 0), 0);
}

async function main(): Promise<void> {
  const out = (k: string, v: string) => {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
  };
  const summary = (line: string) => {
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  const token = process.env.BILLING_TOKEN;
  const owner = process.env.OWNER;
  if (!token || !owner) {
    summary('**Actions minutes this month:** unavailable (no BILLING_TOKEN secret yet).');
    out('minutes', 'unknown');
    out('over_budget', 'false');
    return;
  }
  const now = new Date();
  const url = `https://api.github.com/users/${owner}/settings/billing/usage?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`;
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2026-03-10',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { usageItems?: UsageItem[] };
    const minutes = Math.round(minutesThisMonth(body.usageItems ?? [], now));
    const over = minutes > PAUSE_FULL_LANE_AT;
    summary(
      `**Actions minutes this month:** ${minutes} / 2,000 (full lane pauses above ${PAUSE_FULL_LANE_AT})${over ? ' ⚠️ over' : ''}`,
    );
    out('minutes', String(minutes));
    out('over_budget', String(over));
  } catch (e) {
    summary(`**Actions minutes this month:** unavailable (${(e as Error).message}).`);
    out('minutes', 'unknown');
    out('over_budget', 'false');
  }
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) void main();
