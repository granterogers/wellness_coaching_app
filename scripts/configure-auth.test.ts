import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  desiredAuthConfig,
  diffConfig,
  flagValue,
  loadTemplates,
  loadRepoTemplates,
  redact,
  run,
  scrub,
  TEMPLATE_DIR,
  UsageError,
  type RunDeps,
} from './configure-auth.ts';

const base = {
  siteUrl: 'https://app.grantrogerswellness.com/',
  smtpSender: 'noreply@mail.grantrogerswellness.com',
};

describe('configure-auth', () => {
  it('encodes the brief’s auth rules', () => {
    expect(desiredAuthConfig(base)).toMatchObject({
      disable_signup: true,
      mailer_otp_length: 6,
      mailer_otp_exp: 600,
      rate_limit_email_sent: 60,
      mfa_totp_enroll_enabled: true,
      mfa_totp_verify_enabled: true,
      site_url: 'https://app.grantrogerswellness.com',
      uri_allow_list: 'https://app.grantrogerswellness.com/**',
      smtp_host: 'smtp.resend.com',
      smtp_port: '465',
    });
  });

  it('adds templates and preview redirects', () => {
    const c = desiredAuthConfig({
      ...base,
      extraRedirects: ['https://*.wellness.pages.dev/**'],
      templates: { magic_link: { subject: 'Your code', content: '<p>{{ .Token }}</p>' } },
    });
    expect(c.uri_allow_list).toBe('https://app.grantrogerswellness.com/**,https://*.wellness.pages.dev/**');
    expect(c.mailer_subjects_magic_link).toBe('Your code');
    expect(c.mailer_templates_magic_link_content).toBe('<p>{{ .Token }}</p>');
  });

  it('reports drift but never compares or prints secrets', () => {
    const desired = desiredAuthConfig({ ...base, smtpPassword: 're_secret' });
    const actual = { ...desired, mailer_otp_length: 8, smtp_pass: 'hash' };
    expect(diffConfig(desired, actual)).toEqual(['mailer_otp_length: 8 → 6']);
    expect(JSON.stringify(redact(desired))).not.toContain('re_secret');
  });

  it('treats a missing field as drift', () => {
    const desired = desiredAuthConfig(base);
    const actual: Record<string, unknown> = { ...desired };
    delete actual.disable_signup;
    expect(diffConfig(desired, actual)).toEqual(['disable_signup: undefined → true']);
  });
});

const REF = 'abcdefghijklmnopqrst';
const TOKEN = 'sbp_test_token_value_123';
const KEY = 're_test_key_value_456';
const SITE = 'https://app.grantrogerswellness.com';

interface Call {
  url: string;
  method: string;
  body?: string;
}

function harness(
  opts: {
    env?: Record<string, string | undefined>;
    actual?: Record<string, unknown>;
    status?: number;
    message?: string;
  } = {},
) {
  const calls: Call[] = [];
  const lines: string[] = [];
  let stored: Record<string, unknown> = opts.actual ?? {};
  const deps: RunDeps = {
    env: {
      SUPABASE_ACCESS_TOKEN: TOKEN,
      RESEND_API_KEY: KEY,
      SUPABASE_PROJECT_REF_STAGING: REF,
      SUPABASE_PROJECT_REF_PRODUCTION: REF,
      ...opts.env,
    },
    templateDir: '/nonexistent-templates',
    log: (l) => lines.push(l),
    fetch: (url, init) => {
      calls.push({ url, method: init?.method ?? 'GET', ...(init?.body ? { body: init.body } : {}) });
      if (init?.method === 'PATCH') {
        if (opts.status) {
          return Promise.resolve({
            ok: false,
            status: opts.status,
            json: () => Promise.resolve({ message: opts.message }),
          });
        }
        stored = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(stored) });
    },
  };
  const out = () => lines.join('\n');
  return { deps, calls, lines, out };
}

const args = (...extra: string[]) => [
  '--target',
  'production',
  '--project',
  REF,
  '--site-url',
  SITE,
  ...extra,
];

describe('configure-auth run()', () => {
  it('pins the full invite-only config (no field added or dropped silently)', () => {
    expect(desiredAuthConfig(base)).toEqual({
      disable_signup: true,
      external_email_enabled: true,
      external_phone_enabled: false,
      external_anonymous_users_enabled: false,
      security_manual_linking_enabled: false,
      mailer_autoconfirm: false,
      mailer_otp_length: 6,
      mailer_otp_exp: 600,
      rate_limit_email_sent: 60,
      site_url: SITE,
      uri_allow_list: `${SITE}/**`,
      mfa_totp_enroll_enabled: true,
      mfa_totp_verify_enabled: true,
      smtp_admin_email: 'noreply@mail.grantrogerswellness.com',
      smtp_sender_name: 'Grant Rogers Wellness',
      smtp_host: 'smtp.resend.com',
      smtp_port: '465',
      smtp_user: 'resend',
      smtp_max_frequency: 60,
    });
    expect(desiredAuthConfig(base)).not.toHaveProperty('smtp_pass');
  });

  it('dry run makes no request and never prints the token or the SMTP key', async () => {
    const h = harness();
    expect(await run(args(), h.deps)).toBe(0);
    expect(h.calls).toEqual([]);
    expect(h.out()).not.toContain(TOKEN);
    expect(h.out()).not.toContain(KEY);
    expect(h.out()).not.toContain('smtp_pass');
  });

  it.each([
    [['--target', 'production', '--project', REF, '--site-url', '--apply'], '--site-url needs a value'],
    [['--target', 'production', '--project', '--site-url', SITE], '--project needs a value'],
    [['--target', 'production', '--project', REF, '--site-url'], '--site-url needs a value'],
    [['--project', REF, '--site-url', SITE], '--target staging|production is required'],
    [['--target', 'production', '--project', 'abc/../x', '--site-url', SITE], 'does not match'],
    [args('--site-url', SITE), 'given more than once'],
    [['--target', 'production', '--project', REF, '--site-url', 'not a url'], 'not a URL'],
    [['--target', 'production', '--project', REF, '--site-url', 'http://app.example.com'], 'must be https'],
    [['--target', 'production', '--project', REF, '--site-url', 'http://localhost:5173'], 'must be https'],
    [args('--redirects', 'https://*.wellness.pages.dev/**'), 'refused for production'],
    [
      ['--target', 'staging', '--project', REF, '--site-url', SITE, '--redirects', 'javascript:alert(1)'],
      '--redirects entry must be https://',
    ],
  ])('refuses bad arguments before any request: %j', async (argv, message) => {
    const h = harness();
    expect(await run(argv, h.deps)).toBe(2);
    expect(h.calls).toEqual([]);
    expect(h.out()).toContain(message);
  });

  it('ties --project to the target\u2019s own ref variable', async () => {
    const prod = 'zyxwvutsrqponmlkjihg';
    const mixed = harness({ env: { SUPABASE_PROJECT_REF_PRODUCTION: prod } });
    const toProd = ['--target', 'staging', '--project', prod, '--site-url', SITE, '--apply'];
    expect(await run(toProd, mixed.deps)).toBe(2);
    expect(mixed.calls).toEqual([]);
    expect(mixed.out()).toContain('does not match SUPABASE_PROJECT_REF_STAGING');

    const unset = harness({ env: { SUPABASE_PROJECT_REF_PRODUCTION: undefined } });
    expect(await run(args(), unset.deps)).toBe(2);
    expect(unset.out()).toContain('SUPABASE_PROJECT_REF_PRODUCTION must be set');

    const bad = harness({ env: { SUPABASE_PROJECT_REF_PRODUCTION: 'abc/../x' } });
    const argv = ['--target', 'production', '--project', 'abc/../x', '--site-url', SITE];
    expect(await run(argv, bad.deps)).toBe(2);
    expect(bad.out()).toContain('20-letter project ref');
  });

  it.each([
    'https://**',
    'https://*',
    'https://*.dev/**',
    'https://a.*.example.com',
    'https://x.example.com/**/y',
  ])('refuses an over-broad staging redirect: %s', async (redirect) => {
    const h = harness();
    const argv = ['--target', 'staging', '--project', REF, '--site-url', SITE, '--redirects', redirect];
    expect(await run(argv, h.deps)).toBe(2);
    expect(h.calls).toEqual([]);
  });

  it('allows preview redirects and localhost for staging only', async () => {
    const h = harness();
    const argv = [
      '--target',
      'staging',
      '--project',
      REF,
      '--site-url',
      'http://localhost:5173',
      '--redirects',
      'https://*.wellness.pages.dev/**',
    ];
    expect(await run(argv, h.deps)).toBe(0);
    expect(h.out()).toContain('http://localhost:5173/**,https://*.wellness.pages.dev/**');
  });

  it('--apply refuses to run without the SMTP key or the token', async () => {
    const noKey = harness({ env: { RESEND_API_KEY: undefined } });
    expect(await run(args('--apply'), noKey.deps)).toBe(2);
    expect(noKey.calls).toEqual([]);
    expect(noKey.out()).toContain('RESEND_API_KEY is required');
    const noToken = harness({ env: { SUPABASE_ACCESS_TOKEN: undefined } });
    expect(await run(args('--check'), noToken.deps)).toBe(2);
    expect(noToken.calls).toEqual([]);
  });

  it('--apply PATCHes then verifies, sending the key only in the request body', async () => {
    const h = harness();
    expect(await run(args('--apply'), h.deps)).toBe(0);
    expect(h.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `PATCH https://api.supabase.com/v1/projects/${REF}/config/auth`,
      `GET https://api.supabase.com/v1/projects/${REF}/config/auth`,
    ]);
    expect(JSON.parse(h.calls[0]?.body ?? '{}')).toMatchObject({ smtp_pass: KEY, disable_signup: true });
    expect(h.out()).toContain('matches');
    expect(h.out()).not.toContain(KEY);
    expect(h.out()).not.toContain(TOKEN);
  });

  it('--check exits 1 on drift and never sends a PATCH or the key', async () => {
    const actual = { ...desiredAuthConfig(base), disable_signup: false };
    const h = harness({ actual });
    expect(await run(args('--check'), h.deps)).toBe(1);
    expect(h.calls.map((c) => c.method)).toEqual(['GET']);
    expect(h.out()).toContain('disable_signup: false → true');
    expect(h.out()).not.toContain(KEY);
  });

  it('a failed PATCH prints only the status and a scrubbed message', async () => {
    const h = harness({ status: 400, message: `bad smtp_pass ${KEY} for token ${TOKEN}` });
    expect(await run(args('--apply'), h.deps)).toBe(1);
    expect(h.out()).toContain('PATCH failed: HTTP 400');
    expect(h.out()).not.toContain(KEY);
    expect(h.out()).not.toContain(TOKEN);
  });

  it('scrub caps long messages', () => {
    expect(scrub('x'.repeat(500), [])).toHaveLength(301);
    expect(scrub('a re_secret b', ['re_secret'])).toBe('a *** b');
  });

  it('flagValue rejects a flag in place of a value', () => {
    expect(() => flagValue(['--site-url', '--apply'], 'site-url')).toThrow(UsageError);
    expect(flagValue(['--site-url', SITE], 'site-url')).toBe(SITE);
    expect(flagValue([], 'site-url')).toBeUndefined();
  });

  it('loadTemplates requires {{ .Token }} in the magic-link template', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-'));
    writeFileSync(
      join(dir, 'magic_link.html'),
      '<title>Your code</title><a href="{{ .ConfirmationURL }}">link</a>',
    );
    expect(() => loadTemplates(dir)).toThrow('{{ .Token }}');
    writeFileSync(join(dir, 'magic_link.html'), '<title>Your code</title><p>{{ .Token }}</p>');
    expect(loadTemplates(dir).magic_link?.subject).toBe('Your code');
    writeFileSync(join(dir, 'magic_link.html'), '<title>Your code</title><p>{{.Token}}</p>');
    expect(loadTemplates(dir).magic_link?.content).toContain('{{.Token}}');
    rmSync(dir, { recursive: true, force: true });
    expect(TEMPLATE_DIR.endsWith('/supabase/templates/')).toBe(true);
  });

  it("the repository's templates are all there, send the code, and speak both languages", () => {
    const templates = loadRepoTemplates();
    for (const kind of ['magic_link', 'confirmation', 'invite'] as const) {
      const t = templates[kind];
      expect(t?.subject).toMatch(/ · /);
      expect(t?.content).toContain('<div lang="en">');
      expect(t?.content).toContain('<div lang="es">');
      expect(t?.content).not.toContain('ConfirmationURL');
    }
    expect(templates.magic_link?.subject).toBe('Your sign-in code · Tu código de acceso');
    expect(templates.magic_link?.content).toContain('{{ .Token }}');
    expect(templates.confirmation?.content).toContain('{{ .Token }}');
    expect(templates.invite?.content).toContain('href="{{ .SiteURL }}/join"');
  });

  it('a deploy refuses to run without the repository templates', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-'));
    expect(() => loadRepoTemplates(dir)).toThrow('missing magic_link.html, confirmation.html, invite.html');
    writeFileSync(join(dir, 'magic_link.html'), '<title>Code</title><p>{{ .Token }}</p>');
    writeFileSync(join(dir, 'invite.html'), '<title>Invite</title><p>Hi</p>');
    writeFileSync(
      join(dir, 'confirmation.html'),
      '<title>Code</title><a href="{{ .ConfirmationURL }}">x</a>',
    );
    expect(() => loadRepoTemplates(dir)).toThrow('confirmation.html must contain {{ .Token }}');
    rmSync(dir, { recursive: true, force: true });
  });

  it("a real run applies the repository's templates (no template directory given)", async () => {
    const deps: RunDeps = { ...harness().deps };
    delete deps.templateDir;
    const lines: string[] = [];
    expect(await run(args(), { ...deps, log: (l) => lines.push(l) })).toBe(0);
    const config = JSON.parse(lines.join('\n')) as Record<string, string>;
    expect(config.mailer_subjects_magic_link).toBe('Your sign-in code · Tu código de acceso');
    expect(Object.keys(config)).toEqual(
      expect.arrayContaining([
        'mailer_templates_magic_link_content',
        'mailer_templates_confirmation_content',
        'mailer_templates_invite_content',
      ]),
    );
  });

  it('a sign-in email that also carries a link is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-'));
    writeFileSync(
      join(dir, 'magic_link.html'),
      '<title>Code</title><p>{{ .Token }}</p><a href="{{ .ConfirmationURL }}">x</a>',
    );
    writeFileSync(join(dir, 'confirmation.html'), '<title>Code</title><p>{{ .Token }}</p>');
    writeFileSync(join(dir, 'invite.html'), '<title>Invite</title><p>Hi</p>');
    expect(() => loadRepoTemplates(dir)).toThrow('magic_link.html must send the code, not a link');
    rmSync(dir, { recursive: true, force: true });
  });

  it('local Supabase uses the same subjects as the deploy (each template’s title)', () => {
    const config = readFileSync(join(dirname(TEMPLATE_DIR), 'config.jsonc'), 'utf8');
    for (const [kind, t] of Object.entries(loadRepoTemplates())) {
      const local = new RegExp(
        `"${kind}": \\{\\s*"subject": "([^"]+)",\\s*"content_path": "\\./supabase/templates/${kind}\\.html"`,
      ).exec(config);
      expect(local?.[1]).toBe(t.subject);
    }
  });
});
