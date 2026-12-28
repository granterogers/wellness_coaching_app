/**
 * The fact of the day (DECISIONS 2026-12-28, launch): one short finding from published research,
 * shown as the installed app opens for the first time each day, with its source beneath it. The coach
 * asked for facts, not sayings ("two minutes of breathing is shown to…"), in plain words: what to do
 * and how it helps, with few numbers. Each line says no more than its study found, and "linked with"
 * where the study only observed; each was checked against the paper (`url`, a DOI). Encouraging findings only: no risk of
 * death, nothing about what goes wrong without a habit. The coach approves the set before a release
 * carries it. Pure data and a pure pick, kept out of the first load.
 */
export interface Quote {
  en: string;
  es: string;
  /** Shown under the line: first author (et al.) and year. */
  source: string;
  /** The paper, for whoever checks the line (not shown). */
  url: string;
}

export const QUOTES: readonly Quote[] = [
  {
    en: 'Five minutes of slow breathing, with long out-breaths, can lift your mood.',
    es: 'Cinco minutos de respiración lenta, con exhalaciones largas, pueden mejorar tu ánimo.',
    source: 'Balban et al., 2023',
    url: 'https://doi.org/10.1016/j.xcrm.2022.100895',
  },
  {
    en: 'Simple breathing practice lowers stress, research shows.',
    es: 'Practicar la respiración reduce el estrés, según la investigación.',
    source: 'Fincham et al., 2023',
    url: 'https://doi.org/10.1038/s41598-022-27247-y',
  },
  {
    en: 'Slow breathing shifts your body into its rest mode.',
    es: 'Respirar despacio lleva al cuerpo a su modo de descanso.',
    source: 'Laborde et al., 2022',
    url: 'https://doi.org/10.1016/j.neubiorev.2022.104711',
  },
  {
    en: 'Breathing slowly can leave you calmer and more alert.',
    es: 'Respirar despacio puede darte más calma y más lucidez.',
    source: 'Zaccaro et al., 2018',
    url: 'https://doi.org/10.3389/fnhum.2018.00353',
  },
  {
    en: 'Reciting a mantra slows your breathing to a calm, steady rhythm.',
    es: 'Recitar un mantra ralentiza la respiración hasta un ritmo tranquilo y constante.',
    source: 'Bernardi et al., 2001',
    url: 'https://doi.org/10.1136/bmj.323.7327.1446',
  },
  {
    en: 'Mantra meditation eases stress and anxiety, studies show.',
    es: 'La meditación con mantras alivia el estrés y la ansiedad, según los estudios.',
    source: 'Álvarez-Pérez et al., 2022',
    url: 'https://doi.org/10.3390/ijerph19063380',
  },
  {
    en: 'Mindfulness practice eases anxiety and low mood.',
    es: 'La atención plena alivia la ansiedad y el ánimo bajo.',
    source: 'Goyal et al., 2014',
    url: 'https://doi.org/10.1001/jamainternmed.2013.13018',
  },
  {
    en: 'Thirteen minutes of meditation a day for eight weeks lifted mood and sharpened attention.',
    es: 'Meditar trece minutos al día durante ocho semanas mejoró el ánimo y la atención.',
    source: 'Basso et al., 2019',
    url: 'https://doi.org/10.1016/j.bbr.2018.08.023',
  },
  {
    en: 'We’re happiest when our mind stays with what we’re doing.',
    es: 'Somos más felices cuando la mente está en lo que hacemos.',
    source: 'Killingsworth & Gilbert, 2010',
    url: 'https://doi.org/10.1126/science.1192439',
  },
  {
    en: 'Loving-kindness meditation brings more positive emotions to everyday life.',
    es: 'La meditación de bondad amorosa aumenta las emociones positivas del día a día.',
    source: 'Zeng et al., 2015',
    url: 'https://doi.org/10.3389/fpsyg.2015.01693',
  },
  {
    en: 'For older adults, yoga improves balance, strength and sleep.',
    es: 'En las personas mayores, el yoga mejora el equilibrio, la fuerza y el sueño.',
    source: 'Sivaramakrishnan et al., 2019',
    url: 'https://doi.org/10.1186/s12966-019-0789-2',
  },
  {
    en: 'Yoga is linked with lower stress hormones and a calmer heart.',
    es: 'El yoga se asocia con menos hormonas del estrés y un corazón más tranquilo.',
    source: 'Pascoe et al., 2017',
    url: 'https://doi.org/10.1016/j.psyneuen.2017.08.008',
  },
  {
    en: 'Strength training improves flexibility about as well as stretching.',
    es: 'Entrenar la fuerza mejora la flexibilidad tanto como estirar.',
    source: 'Afonso et al., 2021',
    url: 'https://doi.org/10.3390/healthcare9040427',
  },
  {
    en: 'Stretching on most days, even briefly, is linked with more flexibility.',
    es: 'Estirar casi todos los días, aunque sea poco, se asocia con más flexibilidad.',
    source: 'Thomas et al., 2018',
    url: 'https://doi.org/10.1055/s-0044-101146',
  },
  {
    en: 'Strength training is linked with a brighter mood, whatever the amount.',
    es: 'Entrenar la fuerza se asocia con mejor ánimo, sea cual sea la cantidad.',
    source: 'Gordon et al., 2018',
    url: 'https://doi.org/10.1001/jamapsychiatry.2018.0572',
  },
  {
    en: 'Lighter weights build muscle as well as heavy ones, if you work until tired.',
    es: 'Los pesos ligeros desarrollan músculo igual que los pesados si entrenas hasta cansarte.',
    source: 'Schoenfeld et al., 2017',
    url: 'https://doi.org/10.1519/JSC.0000000000002200',
  },
  {
    en: 'Regular strength training helps you sleep better.',
    es: 'Entrenar la fuerza con regularidad ayuda a dormir mejor.',
    source: 'Kovacevic et al., 2018',
    url: 'https://doi.org/10.1016/j.smrv.2017.07.002',
  },
  {
    en: 'Switching off from work in the evening is linked with better sleep.',
    es: 'Desconectar del trabajo al acabar el día se asocia con dormir mejor.',
    source: 'Wendsche & Lohmann-Haislah, 2017',
    url: 'https://doi.org/10.3389/fpsyg.2016.02072',
  },
  {
    en: 'A walk can spark more creative ideas.',
    es: 'Caminar puede despertar ideas más creativas.',
    source: 'Oppezzo & Schwartz, 2014',
    url: 'https://doi.org/10.1037/a0036577',
  },
  {
    en: 'Physical activity eases anxiety and low mood, across a huge body of research.',
    es: 'La actividad física alivia la ansiedad y el ánimo bajo, según una gran cantidad de estudios.',
    source: 'Singh et al., 2023',
    url: 'https://doi.org/10.1136/bjsports-2022-106195',
  },
  {
    en: 'Even short bursts of activity are linked with better health.',
    es: 'Incluso los ratos cortos de actividad se asocian con mejor salud.',
    source: 'Jakicic et al., 2019',
    url: 'https://doi.org/10.1249/MSS.0000000000001933',
  },
  {
    en: 'After a short night, a ten-minute nap can keep you more alert for a couple of hours.',
    es: 'Tras una noche corta, una siesta de diez minutos te despeja durante un par de horas.',
    source: 'Brooks & Lack, 2006',
    url: 'https://doi.org/10.1093/sleep/29.6.831',
  },
  {
    en: 'Regular exercise helps you sleep better.',
    es: 'Hacer ejercicio con regularidad ayuda a dormir mejor.',
    source: 'Kredlow et al., 2015',
    url: 'https://doi.org/10.1007/s10865-015-9617-6',
  },
  {
    en: 'Writing tomorrow’s to-do list at bedtime helped people fall asleep faster than listing what they’d done.',
    es: 'Apuntar las tareas de mañana al acostarse ayudó a dormirse antes que apuntar lo ya hecho.',
    source: 'Scullin et al., 2018',
    url: 'https://doi.org/10.1037/xge0000374',
  },
  {
    en: 'A little gratitude practice gives your wellbeing a gentle lift.',
    es: 'Practicar un poco la gratitud mejora suavemente el bienestar.',
    source: 'Davis et al., 2016',
    url: 'https://doi.org/10.1037/cou0000107',
  },
  {
    en: 'Putting a feeling into words calms the brain’s alarm response.',
    es: 'Poner nombre a una emoción calma la respuesta de alarma del cerebro.',
    source: 'Lieberman et al., 2007',
    url: 'https://doi.org/10.1111/j.1467-9280.2007.01916.x',
  },
  {
    en: 'Two hours a week in nature is linked with better health and wellbeing.',
    es: 'Dos horas a la semana en la naturaleza se asocian con más salud y bienestar.',
    source: 'White et al., 2019',
    url: 'https://doi.org/10.1038/s41598-019-44097-3',
  },
  {
    en: 'Twenty to thirty minutes in nature lowers your stress hormone.',
    es: 'Entre veinte y treinta minutos en la naturaleza bajan la hormona del estrés.',
    source: 'Hunter et al., 2019',
    url: 'https://doi.org/10.3389/fpsyg.2019.00722',
  },
  {
    en: 'A walk in nature quiets looping, worried thoughts, where a city walk did not.',
    es: 'Un paseo por la naturaleza calma los pensamientos que dan vueltas; uno por la ciudad, no.',
    source: 'Bratman et al., 2015',
    url: 'https://doi.org/10.1073/pnas.1510459112',
  },
  {
    en: 'Short breaks of a few minutes boost energy and ease tiredness.',
    es: 'Las pausas cortas de unos minutos dan energía y reducen el cansancio.',
    source: 'Albulescu et al., 2022',
    url: 'https://doi.org/10.1371/journal.pone.0272460',
  },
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
