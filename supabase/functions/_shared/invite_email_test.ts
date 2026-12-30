import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { buildInviteEmail, COLOURS, escapeHtml, firstName, guideUrl, joinUrl } from './invite_email.ts';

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
    assertEquals(m.text.split('\n').length, 14, locale);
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

Deno.test('the guide link is the app origin plus /guide, however the origin is written', () => {
  assertEquals(guideUrl(APP), `${APP}/guide`);
  assertEquals(guideUrl(`${APP}/`), `${APP}/guide`);
  assertEquals(guideUrl('https://staging.example.test'), 'https://staging.example.test/guide');
});

Deno.test('both languages link to the guide film, built from the app origin given', () => {
  const staging = 'https://staging.example.test';
  for (const locale of ['en', 'es'] as const) {
    const m = buildInviteEmail({ locale, fullName: 'Sam', email: 's@example.com', appUrl: staging });
    const guide = locale === 'es' ? `${staging}/guide?lang=es` : `${staging}/guide`;
    assertStringIncludes(m.text, guide, locale);
    assertStringIncludes(m.html, `href="${escapeHtml(guide)}"`, locale);
    // Every link in the email is on the origin given: nothing is hard-coded.
    const origins = [...m.text.matchAll(/https?:\/\/\S+/g)].map((u) => new URL(u[0]).origin);
    assertEquals(new Set(origins), new Set([staging]), locale);
    // The guide sits after the sign-in step, before the "not expecting this?" line.
    const lines = m.text.split('\n');
    const at = lines.findIndex((l) => l.includes('/guide'));
    const signIn = lines.findIndex((l) => /6-digit|6 dígitos/.test(l));
    const ignore = lines.findIndex((l) => /^(Not expecting|¿No esperabas)/.test(l));
    assert(signIn >= 0 && ignore >= 0 && signIn < at && at < ignore, `${locale}: ${m.text}`);
  }
});

Deno.test('the guide line: warm in English, and plain in Spanish that the video is in English', () => {
  const en = buildInviteEmail({ locale: 'en', fullName: 'Ana', email: 'a@example.com', appUrl: APP });
  assertStringIncludes(
    en.text,
    `shows how the app works, in under three minutes. Watch the video: ${APP}/guide`,
  );
  assertStringIncludes(en.html, `<a href="${APP}/guide" style="color:${COLOURS.accent}">Watch the video</a>`);
  const es = buildInviteEmail({ locale: 'es', fullName: 'Lucía', email: 'l@example.com', appUrl: APP });
  assertStringIncludes(es.text, 'El vídeo y sus subtítulos están en inglés.');
  assertStringIncludes(es.text, `Ver el vídeo: ${APP}/guide?lang=es`);
  assertStringIncludes(es.html, '>Ver el vídeo</a>');
});

Deno.test('in Spanish the guide opens in Spanish: /guide?lang=es', () => {
  assertEquals(guideUrl(APP, 'es'), `${APP}/guide?lang=es`);
  assertEquals(guideUrl(`${APP}/`, 'es'), `${APP}/guide?lang=es`);
  assertEquals(guideUrl(APP, 'en'), `${APP}/guide`);
  const es = buildInviteEmail({ locale: 'es', fullName: 'Lucía', email: 'l@example.com', appUrl: APP });
  assertStringIncludes(es.html, `href="${APP}/guide?lang=es"`);
  const en = buildInviteEmail({ locale: 'en', fullName: 'Ana', email: 'a@example.com', appUrl: APP });
  assert(!en.text.includes('lang='), en.text);
});
