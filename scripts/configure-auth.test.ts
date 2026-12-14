import { describe, expect, it } from 'vitest';
import { desiredAuthConfig, diffConfig, redact } from './configure-auth.ts';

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
