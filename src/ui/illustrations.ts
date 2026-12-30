/**
 * The practices' line drawings (DECISIONS 2026-12-26), by the name the coach picks in the library.
 * The glyph style at a larger size: a 96-unit square, round caps and joins, currentColor, no
 * fills. Each is a list of shapes: a path's `d`, or a circle as [cx, cy, r]. A name the app doesn't
 * know draws nothing, so an older app never breaks on a newer drawing.
 */
export type Shape = string | readonly [number, number, number];

export const ILLUSTRATIONS = {
  // Cross-legged, hands on the knees.
  seated: [
    [48, 20, 6],
    'M48 27v24',
    'M48 33c-7 3-13 9-17 19M48 33c7 3 13 9 17 19',
    'M20 62c9-9 47-9 56 0M28 64c8 6 32 6 40 0',
  ],
  // Lying on the back, arms by the sides, the breath rising (Yoga Nidra, body scan).
  'lying-rest': [
    [18, 50, 6],
    'M25 51h40l18 1',
    'M30 54l20 3',
    'M34 40c4-4 8-4 12 0M52 40c4-4 8-4 12 0',
    'M8 60h80',
  ],
  // Lying down, a hand on the belly, the breath as waves above it.
  'belly-breath': [
    [18, 50, 6],
    'M25 51h40l18 1',
    'M29 52l9-6 8 3',
    'M40 36c3-3 6-3 9 0s6 3 9 0M40 28c3-3 6-3 9 0s6 3 9 0',
    'M8 60h80',
  ],
  // The box: in, hold, out, hold, clockwise.
  'box-breathing': [
    'M30 24h36a6 6 0 0 1 6 6v36a6 6 0 0 1-6 6H30a6 6 0 0 1-6-6V30a6 6 0 0 1 6-6z',
    'M45 20l5 4-5 4M76 45l-4 5-4-5M51 76l-5-4 5-4M20 51l4-5 4 5',
    [24, 24, 2.5],
  ],
  // An even wave: breathing in and out at the same slow pace.
  'breath-wave': ['M8 48c8-22 18-22 26 0s18 22 26 0 18-22 26 0', 'M8 72h80'],
  // On hands and knees, the back rounded.
  'cat-cow': [[20, 59, 5], 'M24 56l2-4', 'M26 52c8-14 32-14 40 0', 'M28 54l-2 22M66 52v24h16', 'M12 76h76'],
  // Kneeling, folded forward, arms long on the floor.
  'childs-pose': [[26, 66, 5], 'M68 62c-10-12-30-12-38 2', 'M30 72H10M68 62l-6 12h22', 'M6 76h82'],
  // A forearm plank: one straight line from head to heels.
  plank: [[16, 46, 5], 'M22 49l56 13', 'M25 51v19h14', 'M78 62l4 8', 'M8 72h82'],
  // Back against the wall, knees at right angles.
  'wall-sit': ['M76 12v70', [68, 24, 5], 'M68 30v24H44v26h-6', 'M68 36l-14 15', 'M20 82h56'],
  // Shoulders down, hips lifted, feet flat.
  'glute-bridge': [[16, 68, 5], 'M22 68l28-18 16-4 6 26', 'M22 72h18', 'M8 74h80'],
  // Hips back and down, arms forward.
  squat: [[52, 20, 6], 'M51 27L40 53l20 5-6 22h10', 'M48 33l22 4', 'M24 82h56'],
  // A gentle tilt, one hand resting over the head.
  'neck-stretch': [
    [55, 24, 7],
    'M50 30l-3 10v36',
    'M30 46q17-7 34 0',
    'M30 46l-4 26',
    'M64 46c10-12 7-28-6-30',
    'M34 84h28',
  ],
  // A low lunge: back knee down, hips forward.
  'low-lunge': [[47, 20, 6], 'M47 27l-2 25', 'M45 52l19 2v22h8M45 52L30 74H12', 'M46 34l16 16', 'M8 76h80'],
  // Standing, folded forward, arms hanging.
  'forward-fold': [[40, 68, 5], 'M54 34c-12 2-17 12-15 28', 'M54 34v46h10', 'M40 58l3 22', 'M24 82h52'],
  // A string of mala beads.
  mala: [
    ...Array.from({ length: 12 }, (_, i): readonly [number, number, number] => {
      const a = (i / 12) * 2 * Math.PI + Math.PI / 12;
      return [
        Math.round((48 + 22 * Math.sin(a)) * 10) / 10,
        Math.round((40 - 22 * Math.cos(a)) * 10) / 10,
        3,
      ];
    }),
    'M48 62v14M44 84l4-8 4 8',
  ],
  // Walking, arms swinging.
  walking: [
    [50, 16, 5],
    'M50 22l-2 26',
    'M50 28l-10 14M50 28l10 12',
    'M48 48l-10 24-6 8M48 48l10 18 4 14',
    'M20 82h60',
  ],
  // Lying with the legs resting up the wall.
  'legs-up-wall': ['M76 12v64', [16, 68, 5], 'M22 69h44l4-48', 'M28 72l12 3', 'M8 76h68'],
  // Standing tall, arms reaching up.
  'standing-reach': [
    [48, 20, 5],
    'M48 26v32',
    'M48 58l-6 24M48 58l6 24',
    'M48 35L32 12M48 35l16-23',
    'M24 84h48',
  ],
} as const satisfies Record<string, readonly Shape[]>;

export type IllustrationName = keyof typeof ILLUSTRATIONS;

export function isIllustration(name: string | null | undefined): name is IllustrationName {
  return typeof name === 'string' && Object.hasOwn(ILLUSTRATIONS, name);
}

/**
 * The drawings lying along the ground, wider than tall: framed in a 96 × 48 band (from this many
 * units down) where a whole one is shown on its own, so the sheet has no empty square round them.
 * Every shape stays inside its band (tested).
 */
export const WIDE_FRAMES: Partial<Record<IllustrationName, number>> = {
  'lying-rest': 24,
  'belly-breath': 19,
  'breath-wave': 25,
  'cat-cow': 35,
  'childs-pose': 41,
  plank: 32,
  'glute-bridge': 36,
};
