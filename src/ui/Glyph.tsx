import type { ReactNode } from 'react';
import type { Mood, PracticeType } from '@/shared/practice';

/**
 * Line glyphs in the website's breath-pacer / body-scan style: 24-unit grid, 1.25 px stroke, round
 * caps and joins, currentColor, no fills. Decorative by default (the visible text names the thing);
 * pass `label` when a glyph stands alone.
 */

const PRACTICE: Record<PracticeType, ReactNode> = {
  // Standing figure, arms raised: a simple tree pose.
  yoga: (
    <>
      <circle cx="12" cy="4.5" r="1.75" />
      <path d="M12 7.5v7.5M7 3.5l5 6 5-6M12 15l-2.5 6M12 15l3.5-1.5-1.5-3" />
    </>
  ),
  // Seated figure, hands resting on knees.
  meditation: (
    <>
      <circle cx="12" cy="5.5" r="1.75" />
      <path d="M12 8.5v5.5M12 10.5c-2.5 1-4 2.6-4.5 5M12 10.5c2.5 1 4 2.6 4.5 5M4.5 19c2.5-2.8 12.5-2.8 15 0" />
    </>
  ),
  // The breath pacer: an inner ring inside a wider, opening ring.
  breathwork: (
    <>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 4a8 8 0 1 1-7.5 5.2" />
    </>
  ),
  // A voice and the sound travelling outwards.
  mantra: (
    <>
      <circle cx="6.5" cy="12" r="1.75" />
      <path d="M11 8.5a5 5 0 0 1 0 7M14.5 6a8.5 8.5 0 0 1 0 12M18 3.5a12 12 0 0 1 0 17" />
    </>
  ),
  // A joint turning: a circle of motion around a centre.
  mobility: (
    <>
      <circle cx="12" cy="12" r="1.75" />
      <path d="M19 12a7 7 0 1 1-2.05-4.95M17 4.5v2.6h-2.6" />
    </>
  ),
  // Side bend: a long arc of the body reaching over.
  stretching: (
    <>
      <circle cx="15.5" cy="4.5" r="1.75" />
      <path d="M14.5 7.5c-3 3-3.5 7-2.5 13.5M14.5 7.5c2.5.5 4.5 2.5 5.5 5.5M12.2 14L8 16.5M12 21h-3" />
    </>
  ),
  // A kettlebell.
  strength: (
    <>
      <path d="M9 9.5V8a3 3 0 0 1 6 0v1.5" />
      <circle cx="12" cy="15" r="5.5" />
    </>
  ),
};

/** Mood as a sun over the horizon: lower to higher, never a face (no emoji look). */
function moodGlyph(mood: Mood): ReactNode {
  const horizon = 17;
  const sunY = { 1: 18.5, 2: 16, 3: 13, 4: 10, 5: 7.5 }[mood];
  const r = 3.25;
  // Clip the sun at the horizon by drawing only the part above it.
  const dy = horizon - sunY;
  const sun =
    dy >= r ? (
      <circle cx="12" cy={sunY} r={r} />
    ) : (
      (() => {
        const half = Math.sqrt(Math.max(0, r * r - dy * dy));
        const large = dy > 0 ? 1 : 0;
        return <path d={`M${12 - half} ${horizon}A${r} ${r} 0 ${large} 1 ${12 + half} ${horizon}`} />;
      })()
    );
  return (
    <>
      <path d={`M3 ${horizon}h18`} />
      {sun}
      {mood === 5 && <path d="M12 2v1.5M6.5 4.5l1 1M17.5 4.5l-1 1M4 9.5h1.5M20 9.5h-1.5" />}
      {mood <= 2 && <path d="M7 20.5h10" />}
    </>
  );
}

interface Props {
  label?: string;
  className?: string;
}

function Svg({ label, className, children }: Props & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`glyph ${className ?? ''}`.trim()}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true, focusable: false })}
    >
      {children}
    </svg>
  );
}

export function PracticeGlyph({ type, ...props }: Props & { type: PracticeType }) {
  return <Svg {...props}>{PRACTICE[type]}</Svg>;
}

export function MoodGlyph({ mood, ...props }: Props & { mood: Mood }) {
  return <Svg {...props}>{moodGlyph(mood)}</Svg>;
}

/** UI glyphs for instructions (same line style). */
const UI = {
  // iOS Share: a tray with an arrow leaving it upwards.
  share: <path d="M12 3.5v10M8.5 7 12 3.5 15.5 7M8 10.5H6.5v9h11v-9H16" />,
  // Add to Home Screen: a rounded square with a plus.
  add: (
    <>
      <rect x="4.5" y="4.5" width="15" height="15" rx="3.5" />
      <path d="M12 8.5v7M8.5 12h7" />
    </>
  ),
  // Home Screen: a phone outline with an app tile.
  home: (
    <>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <rect x="9.5" y="7.5" width="5" height="5" rx="1.25" />
    </>
  ),
  // A list that opens: a chevron pointing down.
  chevron: <path d="M7 10l5 5 5-5" />,
  // Tabs. Today: a day ring with its point.
  today: (
    <>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="4.5" r="1.5" />
    </>
  ),
  // Week: concentric rings (the week orbit).
  week: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" />
    </>
  ),
  // Progress: three orbits from 12 o'clock, each reaching further round than the one inside it,
  // the outer one's point where it has got to (Today's ring, Week's rings, then the long view).
  progress: (
    <>
      <path d="M12 9a3 3 0 0 1 3 3" />
      <path d="M12 6.25a5.75 5.75 0 0 1 0 11.5" />
      <path d="M12 3.5a8.5 8.5 0 1 1-8.5 8.5" />
      <circle cx="3.5" cy="12" r="1.5" />
    </>
  ),
  // Sessions: a calendar page.
  sessions: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2.5" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  // Me: a person.
  me: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c1.2-3.6 3.8-5.5 7-5.5s5.8 1.9 7 5.5" />
    </>
  ),
  // A voice note: a microphone on its stand.
  mic: (
    <>
      <rect x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v3" />
    </>
  ),
  // A video note: a camera body with its lens, and the viewfinder's wedge.
  video: (
    <>
      <rect x="3.5" y="6.5" width="12" height="11" rx="2.5" />
      <path d="m15.5 10.5 5-3v9l-5-3" />
    </>
  ),
  // Flip: two arrows chasing round, for switching the camera.
  flip: (
    <>
      <path d="M5.5 10a7 7 0 0 1 12.2-3.2M18.5 14a7 7 0 0 1-12.2 3.2" />
      <path d="M18 3.5v3.6h-3.6M6 20.5v-3.6h3.6" />
    </>
  ),
  // Grip: two columns of three points, for a row that can be dragged.
  grip: (
    <>
      <circle cx="9" cy="6.5" r="1.25" />
      <circle cx="15" cy="6.5" r="1.25" />
      <circle cx="9" cy="12" r="1.25" />
      <circle cx="15" cy="12" r="1.25" />
      <circle cx="9" cy="17.5" r="1.25" />
      <circle cx="15" cy="17.5" r="1.25" />
    </>
  ),
  // Capsule: a supplement, tilted, its two halves parted by a line.
  capsule: (
    <g transform="rotate(-40 12 12)">
      <rect x="4" y="8.25" width="16" height="7.5" rx="3.75" />
      <path d="M12 8.25v7.5" />
    </g>
  ),
  // More: three points in a row, for a practice's details.
  more: (
    <>
      <circle cx="6" cy="12" r="1.25" />
      <circle cx="12" cy="12" r="1.25" />
      <circle cx="18" cy="12" r="1.25" />
    </>
  ),
  // Daytime: a sun, a disc with short rays.
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </>
  ),
  // Night-time: a crescent moon.
  moon: <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" />,
  // Play: a triangle, for a recording.
  play: <path d="M8.5 5.5v13l10-6.5z" />,
  // Try again: a turn back round to the start.
  retry: <path d="M18.5 12a6.5 6.5 0 1 1-1.9-4.6M17 3.8v3.6h-3.6" />,
  // Pause: two bars.
  pause: <path d="M9 6v12M15 6v12" />,
  // Stop: a rounded square, drawn as a line like the rest.
  stop: <rect x="7" y="7" width="10" height="10" rx="2" />,
} satisfies Record<string, ReactNode>;

export type UiGlyphName = keyof typeof UI;

export function UiGlyph({ name, ...props }: Props & { name: UiGlyphName }) {
  return <Svg {...props}>{UI[name]}</Svg>;
}
