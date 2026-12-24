/**
 * Applies the auth settings from brief §5 to a hosted Supabase project via the Management API,
 * so staging and production follow the same invite-only rules as local supabase/config.jsonc.
 *
 *   tsx scripts/configure-auth.ts --target staging --project <ref> --site-url <url>            # dry run
 *   tsx scripts/configure-auth.ts --target production --project <ref> --site-url <url> --check # exit 1 on drift
 *   tsx scripts/configure-auth.ts --target production --project <ref> --site-url <url> --apply # PATCH
 *
 * --redirects <url,url> adds extra redirect URLs (e.g. preview deploys) and is refused for
 * production, so PR preview builds can never receive production auth redirects.
 *
 * --project must equal SUPABASE_PROJECT_REF_STAGING or SUPABASE_PROJECT_REF_PRODUCTION (per --target),
 * so a copied ref can't apply staging settings to production.
 *
 * Env: SUPABASE_ACCESS_TOKEN (required for --check/--apply), RESEND_API_KEY (SMTP password,
 * --apply only), SMTP_SENDER (default noreply@mail.grantrogerswellness.com).
 * Templates are read from supabase/templates/*.html (resolved from this file, not the cwd): a deploy
 * needs all three (magic_link, confirmation, invite), and the two sign-in emails must carry
 * {{ .Token }} and no link, so clients get the 6-digit code.
 * Neither secret is ever printed: dry runs omit the SMTP password and errors are scrubbed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AuthOptions {
  siteUrl: string;
  extraRedirects?: string[];
  smtpSender: string;
  smtpPassword?: string;
  templates?: Partial<Record<TemplateKind, { subject: string; content: string }>>;
}

type TemplateKind = 'magic_link' | 'confirmation' | 'invite';
export type AuthConfig = Record<string, string | number | boolean>;
export type Target = 'staging' | 'production';

/** Fields whose values are secrets: never printed, never compared. */
export const SECRET_FIELDS = new Set(['smtp_pass']);

export function desiredAuthConfig(o: AuthOptions): AuthConfig {
  const site = o.siteUrl.replace(/\/$/, '');
  const config: AuthConfig = {
    disable_signup: true,
    external_email_enabled: true,
    external_phone_enabled: false,
    external_anonymous_users_enabled: false,
    security_manual_linking_enabled: false,
    // Irrelevant while sign-ups are off: invite-client creates users already confirmed.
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

/** Replaces every occurrence of each secret with *** and caps the length. */
export function scrub(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('***');
  return out.length > 300 ? `${out.slice(0, 300)}…` : out;
}

export class UsageError extends Error {}

/** The value after --name; refuses a missing value or another flag in its place. */
export function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  if (argv.lastIndexOf(`--${name}`) !== i) throw new UsageError(`--${name} given more than once`);
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new UsageError(`--${name} needs a value`);
  return v;
}

const PROJECT_REF = /^[a-z]{20}$/;
/** A wildcard only as one leading `*.` label on a fixed domain, and `/**` only at the end. */
const REDIRECT =
  /^(https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+|http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?)(\/[A-Za-z0-9._~-]+)*(\/\*\*)?$/;
/** Each target's project ref must come from its own env variable, so a ref and a target can't be mixed up. */
export const REF_ENV: Record<Target, string> = {
  staging: 'SUPABASE_PROJECT_REF_STAGING',
  production: 'SUPABASE_PROJECT_REF_PRODUCTION',
};

function isLocalhost(u: URL): boolean {
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
}

export function checkSiteUrl(raw: string, target: Target): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UsageError(`--site-url is not a URL: ${raw}`);
  }
  if (u.protocol !== 'https:' && !(target === 'staging' && isLocalhost(u))) {
    throw new UsageError('--site-url must be https (http://localhost is allowed for staging only)');
  }
  return raw;
}

export function checkRedirects(list: string[], target: Target): string[] {
  if (list.length && target === 'production') {
    throw new UsageError(
      '--redirects is refused for production (preview builds must not get prod redirects)',
    );
  }
  for (const r of list) {
    if (!REDIRECT.test(r)) {
      throw new UsageError(
        `--redirects entry must be https://[*.]host.domain[/path][/**] (or http://localhost): ${r}`,
      );
    }
  }
  return list;
}

const TEMPLATE_KINDS = ['magic_link', 'confirmation', 'invite'] as const;

export const TEMPLATE_DIR =
  join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'templates') + sep;

export function loadTemplates(dir: string): NonNullable<AuthOptions['templates']> {
  const out: NonNullable<AuthOptions['templates']> = {};
  for (const kind of TEMPLATE_KINDS) {
    const file = `${dir.replace(/\/$/, '')}/${kind}.html`;
    if (!existsSync(file)) continue;
    const content = readFileSync(file, 'utf8');
    if (kind === 'magic_link' && !/\{\{\s*\.Token\s*\}\}/.test(content)) {
      throw new Error(
        'supabase/templates/magic_link.html must contain {{ .Token }} (clients sign in with the code)',
      );
    }
    const subject = /<title>([^<]+)<\/title>/.exec(content)?.[1]?.trim() ?? 'Your Grant Rogers Wellness code';
    out[kind] = { subject, content };
  }
  return out;
}

/**
 * The repository's own templates, all three required: without them Supabase sends its default
 * emails, and its default sign-in email is a link, not the code the app asks for.
 */
export function loadRepoTemplates(dir: string = TEMPLATE_DIR): NonNullable<AuthOptions['templates']> {
  const templates = loadTemplates(dir);
  const missing = TEMPLATE_KINDS.filter((kind) => !templates[kind]);
  if (missing.length) {
    throw new Error(`supabase/templates is missing ${missing.map((kind) => `${kind}.html`).join(', ')}`);
  }
  for (const kind of ['magic_link', 'confirmation'] as const) {
    const content = templates[kind]?.content ?? '';
    if (!/\{\{\s*\.Token\s*\}\}/.test(content)) {
      throw new Error(`supabase/templates/${kind}.html must contain {{ .Token }}`);
    }
    if (/\.(ConfirmationURL|TokenHash|RedirectTo)\b/.test(content)) {
      throw new Error(`supabase/templates/${kind}.html must send the code, not a link`);
    }
  }
  return templates;
}

export interface RunDeps {
  env: Record<string, string | undefined>;
  fetch: (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }>;
  log: (line: string) => void;
  templateDir?: string;
}

/** Returns the exit code. Every line goes through deps.log, and never contains a secret. */
export async function run(argv: string[], deps: RunDeps): Promise<number> {
  const { env, log } = deps;
  const secrets = [env.SUPABASE_ACCESS_TOKEN, env.RESEND_API_KEY];
  try {
    const target = flagValue(argv, 'target');
    if (target !== 'staging' && target !== 'production') {
      throw new UsageError('--target staging|production is required');
    }
    const project = flagValue(argv, 'project');
    const expected = env[REF_ENV[target]];
    if (!expected) throw new UsageError(`${REF_ENV[target]} must be set (the ${target} project ref)`);
    if (project && project !== expected) {
      throw new UsageError(`--project does not match ${REF_ENV[target]}: refusing to mix up targets`);
    }
    const siteUrl = flagValue(argv, 'site-url');
    if (!project || !siteUrl)
      throw new UsageError('Usage: --target <t> --project <ref> --site-url <url> [--check|--apply]');
    if (!PROJECT_REF.test(project)) throw new UsageError('--project must be a 20-letter project ref');
    const mode = argv.includes('--apply') ? 'apply' : argv.includes('--check') ? 'check' : 'dry-run';
    const smtpPassword = mode === 'apply' ? env.RESEND_API_KEY : undefined;
    const desired = desiredAuthConfig({
      siteUrl: checkSiteUrl(siteUrl, target),
      extraRedirects: checkRedirects((flagValue(argv, 'redirects') ?? '').split(',').filter(Boolean), target),
      smtpSender: env.SMTP_SENDER ?? 'noreply@mail.grantrogerswellness.com',
      ...(smtpPassword ? { smtpPassword } : {}),
      templates: deps.templateDir ? loadTemplates(deps.templateDir) : loadRepoTemplates(),
    });
    if (mode === 'dry-run') {
      log(JSON.stringify(redact(desired), null, 2));
      return 0;
    }
    const token = env.SUPABASE_ACCESS_TOKEN;
    if (!token) throw new UsageError('SUPABASE_ACCESS_TOKEN is required');
    if (mode === 'apply' && !desired.smtp_pass)
      throw new UsageError('RESEND_API_KEY is required for --apply');
    const url = `https://api.supabase.com/v1/projects/${project}/config/auth`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    if (mode === 'apply') {
      const res = await deps.fetch(url, { method: 'PATCH', headers, body: JSON.stringify(desired) });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: unknown };
        throw new Error(
          `PATCH failed: HTTP ${res.status} ${typeof body.message === 'string' ? body.message : ''}`,
        );
      }
      log(`Applied auth config to ${project}.`);
    }
    const res = await deps.fetch(url, { headers });
    if (!res.ok) throw new Error(`GET failed: HTTP ${res.status}`);
    const drift = diffConfig(desired, (await res.json()) as Record<string, unknown>);
    if (drift.length) {
      log(`✗ auth config drift on ${project}:\n  - ${drift.join('\n  - ')}`);
      return 1;
    }
    log(`✓ auth config on ${project} matches`);
    return 0;
  } catch (e) {
    log(scrub((e as Error).message, secrets));
    return e instanceof UsageError ? 2 : 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), {
    env: process.env,
    fetch: (url, init) => fetch(url, init),
    log: (line) => {
      console.log(line);
    },
  });
}
