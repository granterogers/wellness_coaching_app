// The invite email (brief §5): branded, in the client's language, linking to /join with the
// address in the URL fragment so it never reaches a server log. British English; neutral Spanish
// with tú. Colours are the light theme's (src/styles/tokens.css): email clients cannot read CSS
// variables, so they are copied here.

export type Locale = 'en' | 'es';

export interface InviteEmail {
  subject: string;
  html: string;
  text: string;
}

const COLOURS = {
  bg: '#ecede4',
  surface: '#f4f2ea',
  ink: '#1f2a24',
  muted: '#56615a',
  accent: '#3f5f4a',
  onAccent: '#f4f2ea',
  rule: '#cdd2c2',
};

const COPY = {
  en: {
    subject: 'Your invitation from Grant Rogers Wellness',
    greeting: (name: string) => `Hi ${name},`,
    intro:
      "Grant has invited you to the Grant Rogers Wellness app. It's where you'll find your daily practices and your sessions.",
    button: 'Open your invitation',
    iphone: 'On an iPhone, open the link in Safari and add the app to your Home Screen first.',
    signIn: "Then sign in with this email address and we'll send you a 6-digit code.",
    ignore: 'Not expecting this? You can ignore this email; nothing happens unless you sign in.',
    linkLabel: 'Or copy this link:',
  },
  es: {
    subject: 'Tu invitación de Grant Rogers Wellness',
    greeting: (name: string) => `Hola, ${name}:`,
    intro:
      'Grant te ha invitado a la app de Grant Rogers Wellness. Ahí encontrarás tus prácticas diarias y tus sesiones.',
    button: 'Abrir tu invitación',
    iphone: 'En un iPhone, abre el enlace en Safari y añade primero la app a tu pantalla de inicio.',
    signIn: 'Después, inicia sesión con este correo y te enviaremos un código de 6 dígitos.',
    ignore: '¿No esperabas este mensaje? Puedes ignorarlo; no pasa nada a menos que inicies sesión.',
    linkLabel: 'O copia este enlace:',
  },
} as const;

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The first word of the name the coach entered, or the whole (trimmed) name. */
export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? fullName.trim();
}

/** `${appUrl}/join#email=…`; the fragment stays in the browser. */
export function joinUrl(appUrl: string, email: string): string {
  return `${appUrl.replace(/\/+$/, '')}/join#email=${encodeURIComponent(email)}`;
}

export function buildInviteEmail(opts: {
  locale: Locale;
  fullName: string;
  email: string;
  appUrl: string;
}): InviteEmail {
  const c = COPY[opts.locale];
  const name = firstName(opts.fullName);
  const link = joinUrl(opts.appUrl, opts.email);
  const text = [
    c.greeting(name),
    '',
    c.intro,
    '',
    `${c.button}: ${link}`,
    '',
    c.iphone,
    c.signIn,
    '',
    c.ignore,
    '',
    'Grant Rogers Wellness',
  ].join('\n');

  const p = (body: string, colour = COLOURS.ink) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${colour}">${body}</p>`;
  const href = escapeHtml(link);
  const html = `<!doctype html>
<html lang="${opts.locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${escapeHtml(c.subject)}</title></head>
<body style="margin:0;padding:0;background:${COLOURS.bg}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.bg}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:${COLOURS.surface};border:1px solid ${COLOURS.rule};border-radius:12px">
<tr><td style="padding:32px 28px;font-family:'Hanken Grotesk',Helvetica,Arial,sans-serif">
<p style="margin:0 0 24px;font-family:Newsreader,Georgia,serif;font-size:20px;line-height:28px;color:${COLOURS.accent}">Grant Rogers Wellness</p>
${p(escapeHtml(c.greeting(name)))}
${p(escapeHtml(c.intro))}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr>
<td style="border-radius:8px;background:${COLOURS.accent}"><a href="${href}" style="display:inline-block;padding:12px 20px;font-size:16px;line-height:24px;font-weight:600;color:${COLOURS.onAccent};text-decoration:none;border-radius:8px">${escapeHtml(c.button)}</a></td>
</tr></table>
${p(`${escapeHtml(c.iphone)} ${escapeHtml(c.signIn)}`)}
${p(escapeHtml(c.ignore), COLOURS.muted)}
<p style="margin:0;font-size:13px;line-height:20px;color:${COLOURS.muted}">${escapeHtml(c.linkLabel)}<br><a href="${href}" style="color:${COLOURS.accent};word-break:break-all">${href}</a></p>
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  return { subject: c.subject, html, text };
}
