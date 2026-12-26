import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { buildInviteEmail, escapeHtml, firstName, joinUrl } from './invite_email.ts';

const APP = 'https://app.grantrogerswellness.com';

Deno.test('the join link carries the address in the fragment, encoded', () => {
  assertEquals(joinUrl(APP, 'ana+tag@example.com'), `${APP}/join#email=ana%2Btag%40example.com`);
  assertEquals(joinUrl(`${APP}/`, 'a@b.co'), `${APP}/join#email=a%40b.co`);
});

Deno.test('greets by first name', () => {
  assertEquals(firstName('  Nia   Okafor '), 'Nia');
  assertEquals(firstName('Cher'), 'Cher');
});

Deno.test('English email: subject, greeting, link, iPhone step and code step', () => {
  const m = buildInviteEmail({ locale: 'en', fullName: 'Ana Hughes', email: 'ana@example.com', appUrl: APP });
  assertEquals(m.subject, 'Your invitation from Grant Rogers Wellness');
  assert(m.text.startsWith('Hi Ana,'));
  assertStringIncludes(m.text, `${APP}/join#email=ana%40example.com`);
  assertStringIncludes(m.text, 'Home Screen');
  assertStringIncludes(m.text, '6-digit code');
  assertStringIncludes(m.html, '<html lang="en">');
  assertStringIncludes(m.html, `href="${APP}/join#email=ana%40example.com"`);
});

Deno.test('Spanish email uses tú and the Spanish greeting', () => {
  const m = buildInviteEmail({
    locale: 'es',
    fullName: 'Lucía Pérez',
    email: 'lucia@example.com',
    appUrl: APP,
  });
  assertEquals(m.subject, 'Tu invitación de Grant Rogers Wellness');
  assert(m.text.startsWith('Hola, Lucía:'));
  assertStringIncludes(m.text, 'te enviaremos un código de 6 dígitos');
  assertStringIncludes(m.html, '<html lang="es">');
  assert(!/\busted\b/i.test(m.text), 'no usted');
});

Deno.test('a name with markup is escaped in the HTML', () => {
  const m = buildInviteEmail({
    locale: 'en',
    fullName: '<img src=x onerror=alert(1)>',
    email: 'x@example.com',
    appUrl: APP,
  });
  assert(!m.html.includes('<img'), m.html);
  assertStringIncludes(m.html, '&lt;img');
  assertEquals(escapeHtml(`"'&<>`), '&quot;&#39;&amp;&lt;&gt;');
});

Deno.test('copy never guilts, and both languages have the same parts', () => {
  for (const locale of ['en', 'es'] as const) {
    const m = buildInviteEmail({ locale, fullName: 'Sam', email: 's@example.com', appUrl: APP });
    assertEquals(m.text.split('\n').length, 12, locale);
    assert(!/!/.test(m.text), `${locale}: no exclamation marks`);
  }
});

Deno.test('neither language names the coach outside the brand (DECISIONS 2026-12-25)', () => {
  for (const locale of ['en', 'es'] as const) {
    const m = buildInviteEmail({ locale, fullName: 'Ana Hughes', email: 'ana@example.com', appUrl: APP });
    for (const part of [m.subject, m.text, m.html])
      assert(!/\bGrant\b(?! Rogers)/.test(part), `${locale}: ${part}`);
  }
});
