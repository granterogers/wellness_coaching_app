/**
 * Applies the auth settings from brief §5 to a hosted Supabase project via the Management API,
 * so prod and staging match supabase/config.jsonc.
 *
 *   tsx scripts/configure-auth.ts --project <ref> --site-url <url>            # dry run (default)
 *   tsx scripts/configure-auth.ts --project <ref> --site-url <url> --check    # exit 1 on drift
 *   tsx scripts/configure-auth.ts --project <ref> --site-url <url> --apply    # PATCH
 *
 * Env: SUPABASE_ACCESS_TOKEN (required for --check/--apply), RESEND_API_KEY (SMTP password,
 * --apply only), SMTP_SENDER (default noreply@mail.grantrogerswellness.com).
 * Templates are read from supabase/templates/*.html when present.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AuthOptions {
  siteUrl: string;
  extraRedirects?: string[];
  smtpSender: string;
  smtpPassword?: string;
  templates?: Partial<Record<'magic_link' | 'confirmation' | 'invite', { subject: string; content: string }>>;
}

export type AuthConfig = Record<string, string | number | boolean>;

/** Fields whose values are secrets: never printed, never compared. */
export const SECRET_FIELDS = new Set(['smtp_pass']);

export function desiredAuthConfig(o: AuthOptions): AuthConfig {
  const site = o.siteUrl.replace(/\/$/, '');
  const config: AuthConfig = {
    disable_signup: true,
    external_email_enabled: true,
    mailer_autoconfirm: false,
    mailer_otp_length: 6,
    mailer_otp_exp: 600,
    rate_limit_email_sent: 60,
    site_url: site,
    uri_allow_list: [`${site}/**`, ...(o.extraRedirects ?? [])].join(','),
    mfa_totp_enroll_enabled: true,
    mfa_totp_verify_enabled: true,
    smtp_admin_email: o.smtpSender,
    smtp_sender_name: 'Grant Rogers Wellness',
    smtp_host: 'smtp.resend.com',
    smtp_port: '465',
    smtp_user: 'resend',
    smtp_max_frequency: 60,
  };
  if (o.smtpPassword) config.smtp_pass = o.smtpPassword;
  for (const [kind, t] of Object.entries(o.templates ?? {})) {
    config[`mailer_subjects_${kind}`] = t.subject;
    config[`mailer_templates_${kind}_content`] = t.content;
  }
  return config;
}

function asText(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

export function diffConfig(desired: AuthConfig, actual: Record<string, unknown>): string[] {
  return Object.entries(desired)
    .filter(([k]) => !SECRET_FIELDS.has(k))
    .filter(([k, v]) => asText(actual[k]) !== String(v))
    .map(([k, v]) =>
      k.includes('template') ? `${k}: differs` : `${k}: ${JSON.stringify(actual[k])} → ${JSON.stringify(v)}`,
    );
}

export function redact(config: AuthConfig): AuthConfig {
  return Object.fromEntries(
    Object.entries(config).map(([k, v]) => [
      k,
      SECRET_FIELDS.has(k)
        ? '***'
        : typeof v === 'string' && v.length > 80
          ? `${v.slice(0, 40)}… (${v.length} chars)`
          : v,
    ]),
  );
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function loadTemplates(dir: string): AuthOptions['templates'] {
  const out: NonNullable<AuthOptions['templates']> = {};
  for (const kind of ['magic_link', 'confirmation', 'invite'] as const) {
    const file = join(dir, `${kind}.html`);
    if (!existsSync(file)) continue;
    const content = readFileSync(file, 'utf8');
    const subject = /<title>([^<]+)<\/title>/.exec(content)?.[1]?.trim() ?? 'Your Grant Rogers Wellness code';
    out[kind] = { subject, content };
  }
  return out;
}

async function main(): Promise<void> {
  const project = arg('project') ?? process.env.SUPABASE_PROJECT_REF;
  const siteUrl = arg('site-url');
  if (!project || !siteUrl) throw new Error('Usage: --project <ref> --site-url <url> [--check|--apply]');
  const mode = process.argv.includes('--apply')
    ? 'apply'
    : process.argv.includes('--check')
      ? 'check'
      : 'dry-run';
  const desired = desiredAuthConfig({
    siteUrl,
    extraRedirects: (arg('redirects') ?? '').split(',').filter(Boolean),
    smtpSender: process.env.SMTP_SENDER ?? 'noreply@mail.grantrogerswellness.com',
    ...(mode === 'apply' && process.env.RESEND_API_KEY ? { smtpPassword: process.env.RESEND_API_KEY } : {}),
    templates: loadTemplates(join(process.cwd(), 'supabase/templates')),
  });
  if (mode === 'dry-run') {
    console.log(JSON.stringify(redact(desired), null, 2));
    return;
  }
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error('SUPABASE_ACCESS_TOKEN is required');
  if (mode === 'apply' && !desired.smtp_pass) throw new Error('RESEND_API_KEY is required for --apply');
  const url = `https://api.supabase.com/v1/projects/${project}/config/auth`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  if (mode === 'apply') {
    const res = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify(desired) });
    if (!res.ok) throw new Error(`PATCH failed: HTTP ${res.status} ${await res.text()}`);
    console.log(`Applied auth config to ${project}.`);
  }
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GET failed: HTTP ${res.status}`);
  const drift = diffConfig(desired, (await res.json()) as Record<string, unknown>);
  if (drift.length) {
    console.error(`✗ auth config drift on ${project}:\n  - ${drift.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(`✓ auth config on ${project} matches`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
