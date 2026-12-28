/**
 * The quote of the day (DECISIONS 2026-12-28, launch): short lines in the coach's voice, shown as the
 * installed app opens for the first time each day. Every line is ours, so none needs a source; the
 * coach approves the set before a release carries it. Pure data and a pure pick, kept out of the
 * first load (the launch screen imports it when a quote is due).
 */
export interface Quote {
  en: string;
  es: string;
}

export const QUOTES: readonly Quote[] = [
  {
    en: 'Wherever you are today is a fine place to begin.',
    es: 'Estés donde estés hoy, es un buen lugar para empezar.',
  },
  {
    en: 'Your breath is always here. Start there.',
    es: 'Tu respiración siempre está aquí. Empieza por ella.',
  },
  {
    en: 'Rest is part of the practice, not a break from it.',
    es: 'Descansar es parte de la práctica, no algo aparte.',
  },
  {
    en: 'Come back to your body. It’s a good place to be.',
    es: 'Vuelve a tu cuerpo. Es un buen lugar donde estar.',
  },
  {
    en: 'Progress is quiet. Trust it anyway.',
    es: 'El progreso es silencioso. Confía en él de todos modos.',
  },
  {
    en: 'Five minutes of presence beats an hour of rushing.',
    es: 'Cinco minutos de presencia valen más que una hora de prisa.',
  },
  {
    en: 'Noticing how you feel is already a practice.',
    es: 'Darte cuenta de cómo te sientes ya es practicar.',
  },
  { en: 'Speak to yourself kindly. You’re listening.', es: 'Háblate con cariño. Te estás escuchando.' },
  {
    en: 'Strength grows in the pauses between efforts.',
    es: 'La fuerza crece en las pausas entre esfuerzo y esfuerzo.',
  },
  { en: 'Slow down. You’re not behind.', es: 'Ve más despacio. No llegas tarde a nada.' },
  {
    en: 'A long, soft breath out tells your body it’s safe.',
    es: 'Una exhalación larga y suave le dice a tu cuerpo que está a salvo.',
  },
  { en: 'Little by little, the practice becomes yours.', es: 'Poco a poco, la práctica se vuelve tuya.' },
  { en: 'Today doesn’t have to be perfect to be good.', es: 'Hoy no tiene que ser perfecto para ser bueno.' },
  { en: 'Move a little. Feel a little more.', es: 'Muévete un poco. Siente un poco más.' },
  { en: 'Your body keeps every kindness you give it.', es: 'Tu cuerpo guarda cada gesto amable que le das.' },
  { en: 'Begin again, as many times as it takes.', es: 'Vuelve a empezar, tantas veces como haga falta.' },
  { en: 'Stillness isn’t doing nothing. It’s listening.', es: 'La quietud no es pasividad: es escuchar.' },
  {
    en: 'Any moment can be a fresh start. This one too.',
    es: 'Cualquier momento puede ser un nuevo comienzo. Este también.',
  },
  {
    en: 'Let your shoulders drop. Unclench your jaw. There.',
    es: 'Deja caer los hombros. Suelta la mandíbula. Así.',
  },
  {
    en: 'A little, often, beats a lot, now and then.',
    es: 'Poco y a menudo vale más que mucho de vez en cuando.',
  },
  {
    en: 'Feelings come and go. You can let them pass through.',
    es: 'Las emociones vienen y van. Puedes dejarlas pasar.',
  },
  {
    en: 'Every practice counts, especially the short ones.',
    es: 'Cada práctica cuenta, sobre todo las cortas.',
  },
  {
    en: 'Look up for a moment. Let your eyes rest on something far away.',
    es: 'Levanta la vista un momento. Descansa los ojos en algo lejano.',
  },
  {
    en: 'Your body does so much for you. Thank it today.',
    es: 'Tu cuerpo hace mucho por ti. Dale las gracias hoy.',
  },
  { en: 'Calm is a skill. You’re learning it.', es: 'La calma es una habilidad. La estás aprendiendo.' },
  {
    en: 'Pause before you push. Your body will tell you how far.',
    es: 'Haz una pausa antes de esforzarte. Tu cuerpo te dirá hasta dónde.',
  },
  {
    en: 'There’s no wrong way to arrive in the present.',
    es: 'No hay una forma equivocada de llegar al presente.',
  },
  {
    en: 'A good day can start with a single breath.',
    es: 'Un buen día puede empezar con una sola respiración.',
  },
  { en: 'Gentle isn’t weak. Gentle lasts.', es: 'La suavidad no es debilidad. La suavidad perdura.' },
  { en: 'You’re here. That was the hardest part.', es: 'Ya estás aquí. Eso era lo más difícil.' },
];

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** A step through the list that visits every quote once before any comes back (coprime to `n`). */
export function strideFor(n: number): number {
  let step = 7;
  while (gcd(step, n) !== 1) step += 1;
  return step;
}

/**
 * The quote for a local date (`YYYY-MM-DD`): the same all day, everywhere, and a different one the
 * next day. Days step through the list by a stride, so neighbouring lines in the source don't follow
 * each other, and every quote comes round once in `quotes.length` days.
 */
export function quoteFor(day: string, quotes: readonly Quote[] = QUOTES): Quote {
  const m = DAY.exec(day);
  if (!m || quotes.length === 0) throw new RangeError(`quoteFor: ${day}`);
  const days = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY);
  const n = quotes.length;
  const index = (((days * strideFor(n)) % n) + n) % n;
  return quotes[index] as Quote;
}
