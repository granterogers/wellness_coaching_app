import type { Study, Daypart, TimerKind } from '@/shared/guide';
import { BREATH_START, type PracticeDraft } from '@/shared/library';
import type { PracticeType } from '@/shared/practice';
import type { IllustrationName } from '@/ui/illustrations';

/**
 * A starter set of techniques (the coach's choice, 2026-12-25: "Draft a starter set"; "You draft, I
 * approve"), drafted from published research for the coach to review. Nothing here reaches a client:
 * the coach opens one as a new practice, checks and changes every part, and saves it as their own.
 * Every study was checked against PubMed's own record (title and abstract) on 2026-12-26
 * (DECISIONS 2026-12-26, "A starter set of techniques").
 */
export type StarterTechnique = {
  key: string;
  type: PracticeType;
  titleEn: string;
  titleEs: string;
  durationMin: number;
  instructionsEn: string;
  instructionsEs: string;
  benefitsEn: string;
  benefitsEs: string;
  illustration: IllustrationName | null;
  daypart: Daypart | null;
  timer: TimerKind | null;
  breathPattern: [number, number, number, number] | null;
  research: Study[];
};

export const STARTER: readonly StarterTechnique[] = [
  // Breathwork
  {
    key: 'box-breathing',
    type: 'breathwork',
    titleEn: 'Box breathing',
    titleEs: 'Respiración cuadrada',
    durationMin: 4,
    instructionsEn: [
      '1. Sit comfortably with your back upright and your shoulders soft. Close your eyes or rest your gaze on the floor.',
      '2. Breathe in through your nose for a count of 4.',
      '3. Hold gently for 4.',
      '4. Breathe out slowly for 4.',
      '5. Hold, empty, for 4.',
      '6. Keep going for a few minutes, following the pacer.',
      '7. If you feel light-headed or short of breath, skip the holds or shorten the counts. If you are pregnant or have a heart or lung condition, check with your doctor before practising breath holds.',
    ].join('\n'),
    instructionsEs: [
      '1. Siéntate cómodamente con la espalda recta y los hombros relajados. Cierra los ojos o deja la mirada en el suelo.',
      '2. Inhala por la nariz contando hasta 4.',
      '3. Retén el aire con suavidad durante 4.',
      '4. Exhala despacio durante 4.',
      '5. Con los pulmones vacíos, espera durante 4.',
      '6. Sigue así unos minutos, al ritmo de la guía.',
      '7. Si te mareas o te falta el aire, sáltate las pausas o acorta la cuenta. Si estás embarazada o tienes una afección cardíaca o pulmonar, consulta con tu médico antes de practicar retenciones.',
    ].join('\n'),
    benefitsEn:
      'Box breathing gives a busy mind something steady to follow. Small studies suggest it may ease stress and anxiety in the moment.',
    benefitsEs:
      'La respiración cuadrada le da a una mente inquieta algo estable que seguir. Algunos estudios pequeños sugieren que puede aliviar el estrés y la ansiedad en el momento.',
    illustration: 'box-breathing',
    daypart: null,
    timer: 'breath',
    breathPattern: [4, 4, 4, 4],
    research: [
      {
        title: 'Brief structured respiration practices enhance mood and reduce physiological arousal',
        url: 'https://pubmed.ncbi.nlm.nih.gov/36630953/',
      },
      {
        title:
          'Systematic Review of Randomised Controlled Trials Evaluating Box Breathing for Stress, Autonomic, and Clinical Outcomes',
        url: 'https://pubmed.ncbi.nlm.nih.gov/42768274/',
      },
      {
        title:
          'Simply breathing anxiety away? A pilot, just-in-time ecological momentary intervention study of one-minute cyclic sighing versus box breathing as tools for acute anxiety reduction and attention promotion in real life',
        url: 'https://pubmed.ncbi.nlm.nih.gov/42002307/',
      },
    ],
  },
  {
    key: 'slow-breathing',
    type: 'breathwork',
    titleEn: 'Slow breathing (six breaths a minute)',
    titleEs: 'Respiración lenta (seis respiraciones por minuto)',
    durationMin: 10,
    instructionsEn: [
      '1. Sit or lie comfortably and let your hands rest.',
      '2. Breathe in softly through your nose for 5 seconds, letting your belly rise.',
      '3. Breathe out gently for 5 seconds, without pushing.',
      '4. Follow the pacer: that makes about six breaths a minute.',
      '5. Keep each breath light and easy, never forced.',
      '6. If you feel light-headed or short of air, breathe normally for a moment and rejoin when you are ready.',
    ].join('\n'),
    instructionsEs: [
      '1. Siéntate o túmbate cómodamente y deja las manos en reposo.',
      '2. Inhala suavemente por la nariz durante 5 segundos, dejando que el abdomen se eleve.',
      '3. Exhala con calma durante 5 segundos, sin empujar.',
      '4. Sigue la guía: así harás unas seis respiraciones por minuto.',
      '5. Que cada respiración sea ligera y fácil, nunca forzada.',
      '6. Si te mareas o sientes que te falta el aire, respira con normalidad un momento y vuelve cuando quieras.',
    ].join('\n'),
    benefitsEn:
      'Slowing your breath to about six a minute can help your body settle. Studies show it raises heart rate variability, a sign of the body’s rest-and-recover system at work, and a review links it with feeling calmer and more relaxed.',
    benefitsEs:
      'Bajar el ritmo a unas seis respiraciones por minuto puede ayudar a que tu cuerpo se calme. Los estudios muestran que aumenta la variabilidad de la frecuencia cardíaca, una señal de que el sistema de descanso y recuperación está activo, y una revisión la relaciona con sentir más calma y relajación.',
    illustration: 'breath-wave',
    daypart: null,
    timer: 'breath',
    breathPattern: [5, 0, 5, 0],
    research: [
      {
        title:
          'Effects of voluntary slow breathing on heart rate and heart rate variability: A systematic review and a meta-analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/35623448/',
      },
      {
        title:
          'How Breath-Control Can Change Your Life: A Systematic Review on Psycho-Physiological Correlates of Slow Breathing',
        url: 'https://pubmed.ncbi.nlm.nih.gov/30245619/',
      },
    ],
  },
  {
    key: 'belly-breathing',
    type: 'breathwork',
    titleEn: 'Belly breathing',
    titleEs: 'Respiración abdominal',
    durationMin: 5,
    instructionsEn: [
      '1. Lie on your back with your knees bent, or sit comfortably.',
      '2. Rest one hand on your chest and the other on your belly.',
      '3. Breathe in through your nose for about 4 seconds. Let the hand on your belly rise while the hand on your chest stays fairly still.',
      '4. Breathe out slowly for about 6 seconds and feel your belly fall.',
      '5. Keep it relaxed: there is no need to breathe deeply.',
      '6. If you feel dizzy, return to your normal breath for a few moments.',
    ].join('\n'),
    instructionsEs: [
      '1. Túmbate boca arriba con las rodillas dobladas, o siéntate cómodamente.',
      '2. Apoya una mano en el pecho y la otra en el abdomen.',
      '3. Inhala por la nariz durante unos 4 segundos. Deja que la mano del abdomen suba mientras la del pecho apenas se mueve.',
      '4. Exhala despacio durante unos 6 segundos y siente cómo baja el abdomen.',
      '5. Hazlo sin esfuerzo: no hace falta respirar hondo.',
      '6. Si te mareas, vuelve a tu respiración normal unos instantes.',
    ].join('\n'),
    benefitsEn:
      'Breathing low into the belly is a simple way to slow down. Studies suggest regular practice may ease stress, and in one eight-week trial it was linked with better focus and lower levels of cortisol, a stress hormone.',
    benefitsEs:
      'Respirar llevando el aire hacia el abdomen es una forma sencilla de bajar el ritmo. Los estudios sugieren que practicarla con regularidad puede aliviar el estrés, y en un ensayo de ocho semanas se asoció con mejor concentración y niveles más bajos de cortisol, una hormona del estrés.',
    illustration: 'belly-breath',
    daypart: null,
    timer: 'breath',
    breathPattern: [4, 0, 6, 0],
    research: [
      {
        title:
          'The Effect of Diaphragmatic Breathing on Attention, Negative Affect and Stress in Healthy Adults',
        url: 'https://pubmed.ncbi.nlm.nih.gov/28626434/',
      },
      {
        title:
          'Effectiveness of diaphragmatic breathing for reducing physiological and psychological stress in adults: a quantitative systematic review',
        url: 'https://pubmed.ncbi.nlm.nih.gov/31436595/',
      },
    ],
  },
  {
    key: 'cyclic-sighing',
    type: 'breathwork',
    titleEn: 'Cyclic sighing',
    titleEs: 'Suspiro cíclico',
    durationMin: 5,
    instructionsEn: [
      '1. Sit or lie comfortably.',
      '2. Breathe in through your nose until your lungs feel comfortably full.',
      '3. Without breathing out, take a second, shorter sip of air through your nose to top up.',
      '4. Breathe out slowly and fully through your mouth, letting the out-breath last longer than both in-breaths together.',
      '5. Repeat at an easy pace for about 5 minutes.',
      '6. In a stressful moment, even a minute may help.',
      '7. If you feel light-headed, pause and breathe normally.',
    ].join('\n'),
    instructionsEs: [
      '1. Siéntate o túmbate cómodamente.',
      '2. Inhala por la nariz hasta sentir los pulmones cómodamente llenos.',
      '3. Sin soltar el aire, toma por la nariz un segundo sorbo de aire, más corto, para completar.',
      '4. Exhala por la boca, despacio y del todo, de modo que la exhalación dure más que las dos inhalaciones juntas.',
      '5. Repite a un ritmo cómodo durante unos 5 minutos.',
      '6. En un momento de estrés, incluso un minuto puede ayudarte.',
      '7. Si te mareas, haz una pausa y respira con normalidad.',
    ].join('\n'),
    benefitsEn:
      'Cyclic sighing pairs a double in-breath with a long, slow out-breath. In a month-long trial, five minutes a day lifted mood and slowed breathing more than the same time spent in mindfulness meditation, and a small study found that a minute of it eased anxiety in stressful moments.',
    benefitsEs:
      'El suspiro cíclico combina una doble inhalación con una exhalación larga y lenta. En un ensayo de un mes, cinco minutos al día mejoraron el ánimo y ralentizaron la respiración más que el mismo tiempo de meditación de atención plena, y un estudio pequeño observó que un minuto bastaba para aliviar la ansiedad en momentos de estrés.',
    illustration: 'seated',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title: 'Brief structured respiration practices enhance mood and reduce physiological arousal',
        url: 'https://pubmed.ncbi.nlm.nih.gov/36630953/',
      },
      {
        title:
          'Simply breathing anxiety away? A pilot, just-in-time ecological momentary intervention study of one-minute cyclic sighing versus box breathing as tools for acute anxiety reduction and attention promotion in real life',
        url: 'https://pubmed.ncbi.nlm.nih.gov/42002307/',
      },
    ],
  },

  // Meditation
  {
    key: 'yoga-nidra',
    type: 'meditation',
    titleEn: 'Yoga Nidra body scan (deep rest)',
    titleEs: 'Yoga Nidra: recorrido por el cuerpo (descanso profundo)',
    durationMin: 15,
    instructionsEn: [
      '1. Lie on your back somewhere warm, with a pillow under your head or knees if that helps. A blanket keeps you cosy.',
      '2. Let your eyes close and take a few slow breaths.',
      '3. Choose a simple intention, such as ‘I am at ease’, and say it silently to yourself.',
      '4. Move your attention slowly through your body: right hand, arm, shoulder, side, leg and foot; then the left side; then your back, the front of your body and your face.',
      '5. Simply notice each part. There is nothing to change or fix.',
      '6. Rest in the stillness for a few breaths. If you drift off, that’s fine.',
      '7. To finish, repeat your intention, wiggle your fingers and toes, and roll onto your side before sitting up slowly.',
    ].join('\n'),
    instructionsEs: [
      '1. Túmbate boca arriba en un lugar cálido, con una almohada bajo la cabeza o las rodillas si te resulta más cómodo. Una manta te ayudará a estar a gusto.',
      '2. Cierra los ojos y haz unas cuantas respiraciones lentas.',
      '3. Elige una intención sencilla, como «Estoy en calma», y repítela en silencio.',
      '4. Lleva la atención poco a poco por tu cuerpo: mano derecha, brazo, hombro, costado, pierna y pie; luego el lado izquierdo; después la espalda, la parte delantera del cuerpo y la cara.',
      '5. Solo observa cada zona. No hay nada que cambiar ni arreglar.',
      '6. Descansa en la quietud unas cuantas respiraciones. Si te duermes, no pasa nada.',
      '7. Para terminar, repite tu intención, mueve los dedos de las manos y los pies, y gira hacia un lado antes de incorporarte despacio.',
    ].join('\n'),
    benefitsEn:
      'Yoga Nidra is a guided rest, lying down, that moves your attention through the body. Studies suggest regular practice may ease stress and anxiety, though much of the research so far is early and of mixed quality.',
    benefitsEs:
      'El Yoga Nidra es un descanso guiado, tumbado, que va llevando la atención por el cuerpo. Los estudios sugieren que practicarlo con regularidad puede aliviar el estrés y la ansiedad, aunque buena parte de la investigación es todavía inicial y de calidad desigual.',
    illustration: 'lying-rest',
    daypart: 'night',
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'Effects of Yoga Nidra on Stress, Anxiety, and Depression: A Systematic Review and Meta-Analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/41327816/',
      },
      {
        title:
          'The Effects of an Online Yoga Nidra Meditation on Subjective Well-Being and Diurnal Salivary Cortisol: A Randomised Controlled Trial',
        url: 'https://pubmed.ncbi.nlm.nih.gov/40373021/',
      },
    ],
  },
  {
    key: 'mindfulness-of-breath',
    type: 'meditation',
    titleEn: 'Mindfulness of breath',
    titleEs: 'Atención plena a la respiración',
    durationMin: 10,
    instructionsEn: [
      '1. Sit comfortably with your back upright but not stiff, and let your hands rest.',
      '2. Close your eyes or lower your gaze.',
      '3. Notice your breath where you feel it most: at the nose, the chest or the belly.',
      '4. Don’t change it; just feel each breath come and go.',
      '5. When your mind wanders, as minds do, notice where it went and gently bring it back to the breath.',
      '6. Each return is the practice, so be kind to yourself.',
      '7. To finish, take one fuller breath and notice how you feel.',
    ].join('\n'),
    instructionsEs: [
      '1. Siéntate cómodamente, con la espalda recta pero sin tensión, y deja las manos en reposo.',
      '2. Cierra los ojos o baja la mirada.',
      '3. Nota la respiración allí donde más la sientas: en la nariz, el pecho o el abdomen.',
      '4. No la cambies; solo siente cómo entra y sale el aire.',
      '5. Cuando tu mente se distraiga, como hacen todas las mentes, fíjate adónde se fue y vuelve con suavidad a la respiración.',
      '6. Cada vez que vuelves, estás practicando, así que trátate con cariño.',
      '7. Para terminar, haz una respiración algo más amplia y nota cómo te sientes.',
    ].join('\n'),
    benefitsEn:
      'Mindfulness trains your attention to rest in the present. Reviews of mindfulness programmes found they may ease anxiety, low mood and stress, with small to moderate benefits.',
    benefitsEs:
      'La atención plena entrena tu atención para quedarse en el presente. Las revisiones de programas de atención plena indican que puede aliviar la ansiedad, el ánimo bajo y el estrés, con beneficios de pequeños a moderados.',
    illustration: 'seated',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'Meditation programs for psychological stress and well-being: a systematic review and meta-analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/24395196/',
      },
      {
        title: 'Mindfulness-based stress reduction for healthy individuals: A meta-analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/25818837/',
      },
    ],
  },
  {
    key: 'loving-kindness',
    type: 'meditation',
    titleEn: 'Loving-kindness meditation',
    titleEs: 'Meditación de bondad amorosa',
    durationMin: 10,
    instructionsEn: [
      '1. Sit comfortably and take a few easy breaths.',
      '2. Bring to mind someone you find it easy to care for. Picture them and silently offer them a few kind wishes: ‘May you be well. May you be happy. May you be at ease.’',
      '3. Turn the same wishes towards yourself: ‘May I be well. May I be happy. May I be at ease.’',
      '4. Widen the circle: someone you hardly know, then someone you find difficult if that feels all right, and finally all people everywhere.',
      '5. If kindness towards yourself feels hard at first, that’s common. Stay with the person you find easiest, and come back to yourself later.',
      '6. To finish, rest for a few breaths and notice any warmth.',
    ].join('\n'),
    instructionsEs: [
      '1. Siéntate cómodamente y haz unas cuantas respiraciones tranquilas.',
      '2. Piensa en alguien a quien te resulte fácil querer. Imagínalo y, en silencio, ofrécele algunos buenos deseos: «Que estés bien. Que seas feliz. Que vivas en calma».',
      '3. Dirige esos mismos deseos hacia ti: «Que yo esté bien. Que yo sea feliz. Que yo viva en calma».',
      '4. Amplía el círculo: alguien a quien apenas conoces, después alguien con quien te cuesta, si te parece bien, y por último todas las personas.',
      '5. Si al principio te cuesta ser amable contigo, es algo muy común. Quédate con la persona que te resulte más fácil y vuelve a ti más adelante.',
      '6. Para terminar, descansa unas cuantas respiraciones y nota si aparece algo de calidez.',
    ].join('\n'),
    benefitsEn:
      'Loving-kindness meditation gently grows warmth towards yourself and others. Reviews suggest it can increase positive emotions and self-compassion, and may ease low mood.',
    benefitsEs:
      'La meditación de bondad amorosa cultiva con suavidad la calidez hacia ti y hacia los demás. Las revisiones sugieren que puede aumentar las emociones positivas y la autocompasión, y que podría aliviar el ánimo bajo.',
    illustration: 'seated',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title: 'The effect of loving-kindness meditation on positive emotions: a meta-analytic review',
        url: 'https://pubmed.ncbi.nlm.nih.gov/26579061/',
      },
      {
        title:
          'Effect of kindness-based meditation on health and well-being: a systematic review and meta-analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/24979314/',
      },
    ],
  },

  // Mantra
  {
    key: 'so-hum',
    type: 'mantra',
    titleEn: 'So Hum mantra',
    titleEs: 'Mantra So Hum',
    durationMin: 10,
    instructionsEn: [
      '1. Sit comfortably and let your breath find its own easy rhythm.',
      '2. As you breathe in, silently hear the sound ‘So’.',
      '3. As you breathe out, silently hear ‘Hum’.',
      '4. Let the sounds follow your breath; there’s no need to slow it or deepen it.',
      '5. When thoughts arrive, let them pass and return to ‘So… Hum’.',
      '6. To finish, let the mantra go and sit quietly for a few breaths before opening your eyes.',
    ].join('\n'),
    instructionsEs: [
      '1. Siéntate cómodamente y deja que la respiración encuentre su propio ritmo.',
      '2. Al inhalar, escucha en silencio el sonido «So».',
      '3. Al exhalar, escucha en silencio «Hum».',
      '4. Deja que los sonidos sigan a tu respiración; no hace falta hacerla más lenta ni más profunda.',
      '5. Cuando lleguen pensamientos, déjalos pasar y vuelve a «So… Hum».',
      '6. Para terminar, suelta el mantra y quédate en silencio unas cuantas respiraciones antes de abrir los ojos.',
    ].join('\n'),
    benefitsEn:
      'So Hum is a traditional Sanskrit mantra, often translated as ‘I am that’, that moves with the breath. A review suggests mantra-based meditation may bring small to moderate easing of stress, anxiety and low mood.',
    benefitsEs:
      'So Hum es un mantra tradicional en sánscrito, que suele traducirse como «yo soy eso», y que acompaña a la respiración. Una revisión sugiere que la meditación con mantras puede aliviar de forma leve a moderada el estrés, la ansiedad y el ánimo bajo.',
    illustration: 'seated',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'Effectiveness of Mantra-Based Meditation on Mental Health: A Systematic Review and Meta-Analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/35329068/',
      },
    ],
  },
  {
    key: 'japa-mala-round',
    type: 'mantra',
    titleEn: 'Japa mala round',
    titleEs: 'Una vuelta de japa mala',
    durationMin: 15,
    instructionsEn: [
      '1. Choose a short word or phrase that feels meaningful to you, such as ‘peace’ or ‘So Hum’.',
      '2. Hold the mala in one hand, draped over your middle finger. Start at the bead next to the larger guru bead.',
      '3. Say your mantra once, aloud, in a whisper or silently, then use your thumb to move on to the next bead.',
      '4. Carry on bead by bead around the mala: 108 repetitions in all.',
      '5. When you reach the guru bead, pause. For another round, turn the mala and go back the other way rather than crossing it.',
      '6. Sit quietly for a moment before you carry on with your day.',
      '7. No mala? Count on your fingers, or simply repeat the mantra until the timer ends.',
    ].join('\n'),
    instructionsEs: [
      '1. Elige una palabra o frase corta que tenga sentido para ti, como «paz» o «So Hum».',
      '2. Sostén el mala con una mano, apoyado sobre el dedo medio. Empieza por la cuenta que está junto a la cuenta gurú, la más grande.',
      '3. Di tu mantra una vez, en voz alta, en un susurro o en silencio, y pasa a la siguiente cuenta con el pulgar.',
      '4. Sigue cuenta a cuenta alrededor del mala: 108 repeticiones en total.',
      '5. Al llegar a la cuenta gurú, haz una pausa. Si quieres otra vuelta, gira el mala y recórrelo en sentido contrario, sin pasar por encima de ella.',
      '6. Quédate en silencio un momento antes de seguir con tu día.',
      '7. ¿No tienes mala? Cuenta con los dedos o, simplemente, repite el mantra hasta que termine el temporizador.',
    ].join('\n'),
    benefitsEn:
      'Moving through the beads gives your hands and your attention a gentle anchor. A review suggests mantra-based meditation may bring small to moderate easing of stress, anxiety and low mood.',
    benefitsEs:
      'Pasar las cuentas da a tus manos y a tu atención un ancla suave. Una revisión sugiere que la meditación con mantras puede aliviar de forma leve a moderada el estrés, la ansiedad y el ánimo bajo.',
    illustration: 'mala',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'Effectiveness of Mantra-Based Meditation on Mental Health: A Systematic Review and Meta-Analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/35329068/',
      },
    ],
  },

  // Yoga
  {
    key: 'cat-cow-childs-pose',
    type: 'yoga',
    titleEn: 'Cat-cow and child’s pose',
    titleEs: 'Gato-vaca y postura del niño',
    durationMin: 8,
    instructionsEn: [
      '1. Come onto your hands and knees, hands under your shoulders and knees under your hips. Pad your knees with a folded blanket if you like.',
      '2. Cow: as you breathe in, let your belly soften towards the floor and lift your chest and gaze a little.',
      '3. Cat: as you breathe out, round your back towards the ceiling and let your head drop gently.',
      '4. Flow slowly between the two for 8 to 10 breaths, moving only as far as is comfortable.',
      '5. Child’s pose: bring your big toes together, knees as wide as feels good, and sit your hips back towards your heels. Rest your forehead on the floor or a cushion, arms forward or by your sides.',
      '6. Stay for 1 to 2 minutes, breathing into your back.',
      '7. Move gently and stop if anything hurts. With a back, knee or hip injury, or in pregnancy, check with your doctor or a qualified teacher first.',
    ].join('\n'),
    instructionsEs: [
      '1. Ponte a cuatro patas, con las manos bajo los hombros y las rodillas bajo las caderas. Si quieres, pon una manta doblada bajo las rodillas.',
      '2. Vaca: al inhalar, deja que el abdomen baje suavemente hacia el suelo y eleva un poco el pecho y la mirada.',
      '3. Gato: al exhalar, redondea la espalda hacia el techo y deja caer la cabeza con suavidad.',
      '4. Alterna despacio entre las dos durante 8 a 10 respiraciones, sin pasar de lo que te resulte cómodo.',
      '5. Postura del niño: junta los dedos gordos de los pies, separa las rodillas lo que te resulte agradable y lleva las caderas hacia los talones. Apoya la frente en el suelo o en un cojín, con los brazos hacia delante o junto al cuerpo.',
      '6. Quédate de 1 a 2 minutos, llevando la respiración hacia la espalda.',
      '7. Muévete con suavidad y para si algo te duele. Si tienes una lesión de espalda, rodilla o cadera, o estás embarazada, consulta antes con tu médico o con un profesor cualificado.',
    ].join('\n'),
    benefitsEn:
      'Two gentle shapes that first move the spine and then let it rest. A large review suggests a regular yoga practice may ease ongoing low back pain a little and slightly improve how you feel day to day.',
    benefitsEs:
      'Dos posturas suaves que primero movilizan la columna y luego la dejan descansar. Una revisión amplia sugiere que practicar yoga con regularidad puede aliviar un poco el dolor lumbar persistente y mejorar ligeramente cómo te sientes en el día a día.',
    illustration: 'cat-cow',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title: 'Yoga for chronic non-specific low back pain',
        url: 'https://pubmed.ncbi.nlm.nih.gov/36398843/',
      },
    ],
  },

  // Mobility
  {
    key: 'neck-shoulder-release',
    type: 'mobility',
    titleEn: 'Neck and shoulder release',
    titleEs: 'Cuello y hombros sueltos',
    durationMin: 5,
    instructionsEn: [
      '1. Sit tall on a chair, feet flat on the floor and shoulders relaxed.',
      '2. Slowly tip your right ear towards your right shoulder until you feel a gentle stretch on the left side of your neck. Hold for about 30 seconds, breathing easily. Repeat on the other side.',
      '3. Gently lower your chin towards your chest and hold for about 30 seconds.',
      '4. Turn your head slowly to look over one shoulder, then the other, a few times each way.',
      '5. Roll your shoulders back and down five times.',
      '6. Keep every movement slow and comfortable: a stretch should never hurt.',
      '7. If you feel pain, tingling, numbness or dizziness, stop. With a neck injury, check with your doctor or physiotherapist first.',
    ].join('\n'),
    instructionsEs: [
      '1. Siéntate en una silla con la espalda recta, los pies apoyados en el suelo y los hombros relajados.',
      '2. Inclina despacio la oreja derecha hacia el hombro derecho hasta notar un estiramiento suave en el lado izquierdo del cuello. Mantén unos 30 segundos, respirando con calma. Repite hacia el otro lado.',
      '3. Baja la barbilla con suavidad hacia el pecho y mantén unos 30 segundos.',
      '4. Gira la cabeza despacio para mirar por encima de un hombro y luego del otro, varias veces hacia cada lado.',
      '5. Haz cinco círculos con los hombros, hacia atrás y hacia abajo.',
      '6. Que cada movimiento sea lento y cómodo: un estiramiento nunca debe doler.',
      '7. Si notas dolor, hormigueo, entumecimiento o mareo, para. Si tienes una lesión de cuello, consulta antes con tu médico o fisioterapeuta.',
    ].join('\n'),
    benefitsEn:
      'A few minutes of gentle stretches that fit easily into a working day. In one trial, office workers with ongoing neck pain who stretched like this twice a day, five days a week, for four weeks had less pain and found their necks worked better.',
    benefitsEs:
      'Unos minutos de estiramientos suaves que caben fácilmente en tu jornada. En un ensayo, personas que trabajaban en oficina y tenían dolor de cuello persistente notaron menos dolor y mejor movilidad tras estirar así dos veces al día, cinco días a la semana, durante cuatro semanas.',
    illustration: 'neck-stretch',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'The effectiveness of a neck and shoulder stretching exercise program among office workers with neck pain: a randomized controlled trial',
        url: 'https://pubmed.ncbi.nlm.nih.gov/25780258/',
      },
    ],
  },
  {
    key: 'brisk-walk',
    type: 'mobility',
    titleEn: 'Brisk walk',
    titleEs: 'Caminata a paso ligero',
    durationMin: 20,
    instructionsEn: [
      '1. Wear comfortable shoes and choose a route that feels safe.',
      '2. Start at an easy pace for a few minutes to warm up.',
      '3. Pick up the pace until you’re breathing a little faster and feel warm, but can still talk in full sentences.',
      '4. Keep this up for 10 to 15 minutes, letting your arms swing naturally.',
      '5. Slow down for the last few minutes to cool down.',
      '6. If you have a heart condition or are new to exercise, check with your doctor first.',
    ].join('\n'),
    instructionsEs: [
      '1. Ponte un calzado cómodo y elige un recorrido que te dé seguridad.',
      '2. Empieza a un ritmo suave durante unos minutos para entrar en calor.',
      '3. Aumenta el ritmo hasta que respires un poco más rápido y notes calor, pero puedas seguir hablando con frases completas.',
      '4. Mantén ese ritmo de 10 a 15 minutos, dejando que los brazos se balanceen con naturalidad.',
      '5. Baja el ritmo en los últimos minutos para volver a la calma.',
      '6. Si tienes una afección cardíaca o estás empezando a hacer ejercicio, consulta antes con tu médico.',
    ].join('\n'),
    benefitsEn:
      'Walking at a brisk pace is one of the simplest ways to move more. Reviews suggest regular walking may improve fitness and help lower blood pressure a little, and walking groups have been linked with better mood.',
    benefitsEs:
      'Caminar a paso ligero es una de las formas más sencillas de moverte más. Las revisiones sugieren que caminar con regularidad puede mejorar tu forma física y ayudar a bajar un poco la tensión arterial, y los grupos de caminata se han asociado con un mejor estado de ánimo.',
    illustration: 'walking',
    daypart: 'day',
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'The effect of walking on risk factors for cardiovascular disease: an updated systematic review and meta-analysis of randomised control trials',
        url: 'https://pubmed.ncbi.nlm.nih.gov/25579505/',
      },
      {
        title:
          'Is there evidence that walking groups have health benefits? A systematic review and meta-analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/25601182/',
      },
    ],
  },

  // Stretching
  {
    key: 'low-lunge-hip-flexor',
    type: 'stretching',
    titleEn: 'Low lunge hip-flexor stretch',
    titleEs: 'Estiramiento de cadera en zancada baja',
    durationMin: 5,
    instructionsEn: [
      '1. Kneel on a soft surface, then step your right foot forward so your front knee sits over your ankle. Pad the back knee if you like.',
      '2. Tuck your tailbone slightly and gently squeeze the buttock on your back-leg side.',
      '3. Shift your hips forward a little until you feel a stretch at the front of your left hip and thigh. Keep your back long rather than arched.',
      '4. Rest your hands on your front knee or on blocks, and hold for about 30 seconds, breathing slowly.',
      '5. Switch sides. Do each side twice.',
      '6. Ease off if you feel pain in your knee or lower back. With a hip or knee injury, check with your doctor or physiotherapist first.',
    ].join('\n'),
    instructionsEs: [
      '1. Arrodíllate sobre una superficie blanda y adelanta el pie derecho, de modo que la rodilla delantera quede sobre el tobillo. Si quieres, pon algo blando bajo la rodilla de atrás.',
      '2. Mete ligeramente la pelvis y aprieta con suavidad el glúteo del lado de la pierna de atrás.',
      '3. Lleva la cadera un poco hacia delante hasta notar un estiramiento en la parte delantera de la cadera y el muslo izquierdos. Mantén la espalda larga, sin arquearla.',
      '4. Apoya las manos en la rodilla delantera o sobre unos bloques y mantén unos 30 segundos, respirando despacio.',
      '5. Cambia de lado. Haz cada lado dos veces.',
      '6. Afloja si notas dolor en la rodilla o en la zona lumbar. Si tienes una lesión de cadera o rodilla, consulta antes con tu médico o fisioterapeuta.',
    ].join('\n'),
    benefitsEn:
      'Long hours of sitting can leave the front of the hips feeling tight, and this stretch reaches right there. A review found that regular static stretching can gradually increase how far a joint can move.',
    benefitsEs:
      'Pasar muchas horas en una silla puede dejar tensa la parte delantera de la cadera, y este estiramiento llega justo ahí. Una revisión encontró que estirar de forma estática con regularidad puede aumentar poco a poco la amplitud de movimiento de una articulación.',
    illustration: 'low-lunge',
    daypart: null,
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'Chronic effects of stretching on range of motion with consideration of potential moderating variables: A systematic review with meta-analysis',
        url: 'https://pubmed.ncbi.nlm.nih.gov/37301370/',
      },
    ],
  },

  // Strength
  {
    key: 'wall-sit',
    type: 'strength',
    titleEn: 'Wall sit',
    titleEs: 'Sentadilla isométrica en la pared',
    durationMin: 12,
    instructionsEn: [
      '1. Stand with your back flat against a wall, feet hip-width apart and about two foot-lengths out from the wall.',
      '2. Slide down until your knees are bent, no lower than a right angle, with your knees over your ankles.',
      '3. Hold, breathing steadily the whole time. Never hold your breath.',
      '4. Start with 30 to 60 seconds. Over the weeks, build up to 4 holds of 2 minutes, with 1 to 2 minutes’ rest in between.',
      '5. Slide back up the wall to stand.',
      '6. Pick a height you can hold with good form: a higher sit is easier.',
      '7. If you have high blood pressure, a heart condition or knee pain, check with your doctor before starting.',
    ].join('\n'),
    instructionsEs: [
      '1. Ponte de pie con la espalda apoyada en una pared, los pies separados al ancho de las caderas y los talones a unos dos largos de pie de la pared.',
      '2. Deslízate hacia abajo hasta doblar las rodillas, sin bajar de un ángulo recto, con las rodillas sobre los tobillos.',
      '3. Mantén la posición respirando con calma todo el tiempo. No retengas nunca la respiración.',
      '4. Empieza con 30 a 60 segundos. Con las semanas, llega poco a poco a 4 series de 2 minutos, con 1 a 2 minutos de descanso entre ellas.',
      '5. Sube deslizándote por la pared hasta quedar de pie.',
      '6. Elige una altura que puedas mantener con buena postura: cuanto más arriba, más fácil.',
      '7. Si tienes la tensión alta, una afección cardíaca o dolor de rodilla, consulta con tu médico antes de empezar.',
    ].join('\n'),
    benefitsEn:
      'A wall sit asks your legs to hold still and work, with no equipment needed. A large review found that isometric exercise, with the wall sit among the most effective, may help lower resting blood pressure when practised a few times a week.',
    benefitsEs:
      'En la sentadilla isométrica tus piernas trabajan sin moverse, y no necesitas ningún material. Una amplia revisión observó que el ejercicio isométrico, con esta sentadilla entre los más eficaces, puede ayudar a bajar la tensión arterial en reposo si se practica unas cuantas veces por semana.',
    illustration: 'wall-sit',
    daypart: 'day',
    timer: 'countdown',
    breathPattern: null,
    research: [
      {
        title:
          'Exercise training and resting blood pressure: a large-scale pairwise and network meta-analysis of randomised controlled trials',
        url: 'https://pubmed.ncbi.nlm.nih.gov/37491419/',
      },
    ],
  },
];

/** A starter technique as a new practice's draft: the coach's own, not a template, no recording. */
export function starterDraft(s: StarterTechnique): PracticeDraft {
  return {
    type: s.type,
    titleEn: s.titleEn,
    titleEs: s.titleEs,
    instructionsEn: s.instructionsEn,
    instructionsEs: s.instructionsEs,
    duration: String(s.durationMin),
    mediaUrl: '',
    isTemplate: false,
    illustration: s.illustration ?? '',
    daypart: s.daypart ?? '',
    timer: s.timer ?? '',
    breath: s.breathPattern
      ? [
          String(s.breathPattern[0]),
          String(s.breathPattern[1]),
          String(s.breathPattern[2]),
          String(s.breathPattern[3]),
        ]
      : BREATH_START,
    benefitsEn: s.benefitsEn,
    benefitsEs: s.benefitsEs,
    research: s.research.map((r) => ({ ...r })),
    audioPath: null,
    videoPath: null,
  };
}

export function starterByKey(key: string | null): StarterTechnique | undefined {
  return key === null ? undefined : STARTER.find((s) => s.key === key);
}
