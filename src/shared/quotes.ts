/**
 * The fact of the day (DECISIONS 2026-12-28, launch): one short finding from published research,
 * shown as the installed app opens for the first time each day, with its source beneath it. The coach
 * asked for facts, not sayings ("two minutes of breathing is shown to…"). Each line says no more than
 * its study found, keeps the study's own numbers, and says "linked with" where the study only
 * observed; each was checked against the paper (`url`, a DOI). Encouraging findings only: no risk of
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
    en: 'In a 2023 trial, five minutes a day of long-exhale breathing lifted mood more than meditation did.',
    es: 'En un ensayo de 2023, cinco minutos al día de respirar con exhalación larga mejoraron el ánimo más que meditar.',
    source: 'Balban et al., 2023',
    url: 'https://doi.org/10.1016/j.xcrm.2022.100895',
  },
  {
    en: 'Across 12\u00a0trials and 785\u00a0adults, breathwork was linked with lower stress than in control groups.',
    es: 'En 12\u00a0ensayos con 785\u00a0adultos, la respiración consciente se asoció con menos estrés que en los grupos de control.',
    source: 'Fincham et al., 2023',
    url: 'https://doi.org/10.1038/s41598-022-27247-y',
  },
  {
    en: 'Across 223\u00a0studies, slow breathing raised heart rate variability, a sign of the body’s rest mode.',
    es: 'En 223\u00a0estudios, respirar despacio aumentó la variabilidad de la frecuencia cardiaca, señal de que el cuerpo descansa.',
    source: 'Laborde et al., 2022',
    url: 'https://doi.org/10.1016/j.neubiorev.2022.104711',
  },
  {
    en: 'A review of 15\u00a0studies linked breathing under 10\u00a0times a minute with feeling calmer and more alert.',
    es: 'Una revisión de 15\u00a0estudios asoció respirar menos de 10\u00a0veces por minuto con más calma y más lucidez.',
    source: 'Zaccaro et al., 2018',
    url: 'https://doi.org/10.3389/fnhum.2018.00353',
  },
  {
    en: 'In a 2001 study, reciting a mantra or the rosary slowed breathing to about six breaths a minute.',
    es: 'En un estudio de 2001, recitar un mantra o el rosario ralentizó la respiración a unas seis por minuto.',
    source: 'Bernardi et al., 2001',
    url: 'https://doi.org/10.1136/bmj.323.7327.1446',
  },
  {
    en: 'Across trials, mantra meditation brought small-to-moderate reductions in stress and anxiety.',
    es: 'En varios ensayos, la meditación con mantras redujo el estrés y la ansiedad de forma leve a moderada.',
    source: 'Álvarez-Pérez et al., 2022',
    url: 'https://doi.org/10.3390/ijerph19063380',
  },
  {
    en: 'Across 47\u00a0trials, mindfulness programmes eased anxiety and low mood by a small-to-moderate amount.',
    es: 'En 47\u00a0ensayos, los programas de atención plena aliviaron la ansiedad y el ánimo bajo de forma leve a moderada.',
    source: 'Goyal et al., 2014',
    url: 'https://doi.org/10.1001/jamainternmed.2013.13018',
  },
  {
    en: 'In a 2019 trial, 13\u00a0minutes’ meditation a day for 8\u00a0weeks improved mood and attention in beginners.',
    es: 'En un ensayo de 2019, meditar 13\u00a0minutos al día durante 8\u00a0semanas mejoró el ánimo y la atención de principiantes.',
    source: 'Basso et al., 2019',
    url: 'https://doi.org/10.1016/j.bbr.2018.08.023',
  },
  {
    en: 'Minds wandered in nearly half of the moments sampled, and people felt less happy when they did.',
    es: 'La mente divagó en casi la mitad de los momentos estudiados, y la gente se sentía menos feliz al divagar.',
    source: 'Killingsworth & Gilbert, 2010',
    url: 'https://doi.org/10.1126/science.1192439',
  },
  {
    en: 'Across 24\u00a0studies, loving-kindness meditation increased everyday positive emotions.',
    es: 'En 24\u00a0estudios, la meditación de bondad amorosa aumentó las emociones positivas del día a día.',
    source: 'Zeng et al., 2015',
    url: 'https://doi.org/10.3389/fpsyg.2015.01693',
  },
  {
    en: 'Across 22\u00a0trials in over-60s, yoga improved balance, flexibility, leg strength and sleep quality.',
    es: 'En 22\u00a0ensayos con mayores de 60\u00a0años, el yoga mejoró equilibrio, flexibilidad, fuerza de piernas y calidad del sueño.',
    source: 'Sivaramakrishnan et al., 2019',
    url: 'https://doi.org/10.1186/s12966-019-0789-2',
  },
  {
    en: 'Across 42\u00a0trials, yoga was linked with lower cortisol and resting heart rate than other activities.',
    es: 'En 42\u00a0ensayos, el yoga se asoció con menos cortisol y un pulso en reposo más bajo que otras actividades.',
    source: 'Pascoe et al., 2017',
    url: 'https://doi.org/10.1016/j.psyneuen.2017.08.008',
  },
  {
    en: 'Across 11\u00a0trials, strength training improved range of motion about as much as stretching did.',
    es: 'En 11\u00a0ensayos, entrenar la fuerza mejoró la amplitud de movimiento tanto como estirar.',
    source: 'Afonso et al., 2021',
    url: 'https://doi.org/10.3390/healthcare9040427',
  },
  {
    en: 'A 2018 review linked 5\u00a0or\u00a0more\u00a0minutes of stretching a week, on 5\u00a0or\u00a0more\u00a0days, with more flexibility.',
    es: 'Una revisión de 2018 asoció 5\u00a0minutos o más de estiramiento a la semana, en 5\u00a0días o más, con más flexibilidad.',
    source: 'Thomas et al., 2018',
    url: 'https://doi.org/10.1055/s-0044-101146',
  },
  {
    en: 'Across 33\u00a0trials, strength training was linked with fewer depressive symptoms, whatever the amount.',
    es: 'En 33\u00a0ensayos, entrenar la fuerza se asoció con menos síntomas depresivos, fuera cual fuera la cantidad.',
    source: 'Gordon et al., 2018',
    url: 'https://doi.org/10.1001/jamapsychiatry.2018.0572',
  },
  {
    en: 'Across 21\u00a0studies, lighter weights built as much muscle as heavy ones when sets went to failure.',
    es: 'En 21\u00a0estudios, los pesos ligeros desarrollaron tanto músculo como los pesados al llevar las series al fallo.',
    source: 'Schoenfeld et al., 2017',
    url: 'https://doi.org/10.1519/JSC.0000000000002200',
  },
  {
    en: 'In a review of 13\u00a0trials, regular strength training improved sleep quality.',
    es: 'En una revisión de 13\u00a0ensayos, entrenar la fuerza con regularidad mejoró la calidad del sueño.',
    source: 'Kovacevic et al., 2018',
    url: 'https://doi.org/10.1016/j.smrv.2017.07.002',
  },
  {
    en: 'In studies of 38,000\u00a0workers, switching off from work after hours was linked with better sleep.',
    es: 'En estudios con 38.000\u00a0trabajadores, desconectar del trabajo en el tiempo libre se asoció con dormir mejor.',
    source: 'Wendsche & Lohmann-Haislah, 2017',
    url: 'https://doi.org/10.3389/fpsyg.2016.02072',
  },
  {
    en: 'In a 2014 Stanford study, walking raised scores on a creative-thinking test for 81%\u00a0of participants.',
    es: 'En un estudio de Stanford de 2014, caminar mejoró el resultado en una prueba de creatividad del 81%\u00a0de las personas.',
    source: 'Oppezzo & Schwartz, 2014',
    url: 'https://doi.org/10.1037/a0036577',
  },
  {
    en: 'Across 1,039\u00a0trials, physical activity eased symptoms of depression and anxiety by a medium amount.',
    es: 'En 1039\u00a0ensayos, la actividad física alivió de forma moderada los síntomas de depresión y ansiedad.',
    source: 'Singh et al., 2023',
    url: 'https://doi.org/10.1136/bjsports-2022-106195',
  },
  {
    en: 'A review for the US activity guidelines linked bouts of activity under 10\u00a0minutes with better health.',
    es: 'Una revisión para las guías de Estados Unidos asoció los ratos de actividad de menos de 10\u00a0minutos con mejor salud.',
    source: 'Jakicic et al., 2019',
    url: 'https://doi.org/10.1249/MSS.0000000000001933',
  },
  {
    en: 'After a short night, a 10-\u2060minute afternoon nap improved alertness at once, for up to 2.5\u00a0hours.',
    es: 'Tras una noche corta, una siesta de 10\u00a0minutos por la tarde mejoró el estado de alerta al momento, hasta 2,5\u00a0horas.',
    source: 'Brooks & Lack, 2006',
    url: 'https://doi.org/10.1093/sleep/29.6.831',
  },
  {
    en: 'Across 66\u00a0studies, regular exercise brought moderate benefits for sleep quality.',
    es: 'En 66\u00a0estudios, el ejercicio regular mejoró de forma moderada la calidad del sueño.',
    source: 'Kredlow et al., 2015',
    url: 'https://doi.org/10.1007/s10865-015-9617-6',
  },
  {
    en: 'In a 2018 study, a 5-\u2060minute to-do list at bedtime led to faster sleep than listing tasks already done.',
    es: 'En un estudio de 2018, anotar 5\u00a0minutos las tareas pendientes al acostarse llevó a dormirse antes que anotar las hechas.',
    source: 'Scullin et al., 2018',
    url: 'https://doi.org/10.1037/xge0000374',
  },
  {
    en: 'Across 20\u00a0trials, gratitude exercises gave a small lift in wellbeing compared with neutral tasks.',
    es: 'En 20\u00a0ensayos, los ejercicios de gratitud mejoraron un poco el bienestar frente a tareas neutras.',
    source: 'Davis et al., 2016',
    url: 'https://doi.org/10.1037/cou0000107',
  },
  {
    en: 'In a 2007 brain-scan study, naming a feeling dampened the amygdala’s response to upsetting images.',
    es: 'En un estudio de 2007 con resonancia magnética, nombrar una emoción calmó la amígdala ante imágenes desagradables.',
    source: 'Lieberman et al., 2007',
    url: 'https://doi.org/10.1111/j.1467-9280.2007.01916.x',
  },
  {
    en: '120\u00a0minutes or more a week in nature, in one visit or several, was linked with better health and wellbeing.',
    es: 'Pasar 120\u00a0minutos o más a la semana en la naturaleza, en una visita o varias, se asoció con más salud y bienestar.',
    source: 'White et al., 2019',
    url: 'https://doi.org/10.1038/s41598-019-44097-3',
  },
  {
    en: 'In a 2019 study, time in nature lowered the stress hormone cortisol most efficiently at 20–\u206030\u00a0minutes.',
    es: 'En un estudio de 2019, estar en la naturaleza bajó el cortisol, hormona del estrés, con más eficacia a los 20-\u206030\u00a0minutos.',
    source: 'Hunter et al., 2019',
    url: 'https://doi.org/10.3389/fpsyg.2019.00722',
  },
  {
    en: 'In a 2015 trial, a 90-\u2060minute walk in nature reduced rumination, while a city walk did not.',
    es: 'En un ensayo de 2015, un paseo de 90\u00a0minutos por la naturaleza redujo la rumiación; uno por la ciudad, no.',
    source: 'Bratman et al., 2015',
    url: 'https://doi.org/10.1073/pnas.1510459112',
  },
  {
    en: 'Across 22\u00a0study samples, micro-breaks of up to 10\u00a0minutes boosted energy and eased fatigue.',
    es: 'En 22\u00a0muestras de estudio, las micropausas de hasta 10\u00a0minutos aumentaron la energía y redujeron el cansancio.',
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
