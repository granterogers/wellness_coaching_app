import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { switchLanguage } from '@/i18n';
import { MOODS, PRACTICE_TINT, PRACTICE_TYPES } from '@/shared/practice';
import { Button } from '@/ui/Button';
import { MoodGlyph, PracticeGlyph } from '@/ui/Glyph';
import { OrbitDay, OrbitWeek, type OrbitDayData } from '@/ui/Orbit';
import { orbitLabel } from '@/client/orbitLabel';
import { PracticeCard } from '@/ui/PracticeCard';
import { Segmented } from '@/ui/Segmented';
import { EmptyState, ErrorState, OfflineBadge, Skeleton } from '@/ui/States';
import { TextField } from '@/ui/TextField';

/**
 * /styleguide: every component in every state, light and dark side by side, in the current language
 * (?lang=es). Lazy-loaded; never in the client's initial bundle. Used by the design critic and the
 * visual baselines.
 */

const SWATCHES = [
  'bg',
  'bg-alt',
  'surface',
  'surface-raised',
  'ink',
  'muted',
  'rule',
  'rule-strong',
  'accent',
  'on-accent',
  'accent-fill',
  'warm',
  'on-warm',
  'focus',
  'night',
  'night-ink',
  'night-muted',
] as const;

const p = (...done: boolean[]): OrbitDayData => ({
  practices: done.map((d, i) => ({ id: String(i), done: d })),
});
const WEEK: OrbitDayData[] = [
  p(true, true),
  p(true, false, true),
  { practices: [], rest: true },
  // Thursday: one practice partly done, half lit.
  {
    practices: [
      { id: '0', done: true },
      { id: '1', done: true, partial: true },
      { id: '2', done: false },
    ],
  },
  p(false, false),
  p(),
  { practices: [], rest: true },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-rule pt-6">
      <h2 className="font-display text-prompt">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <p className="font-mono text-label uppercase text-muted">{label}</p>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

function Matrix() {
  const { t } = useTranslation();
  const [mood, setMood] = useState<(typeof MOODS)[number]>(3);
  const [theme, setTheme] = useState<'light' | 'dark' | 'device'>('device');
  const [done, setDone] = useState(false);
  return (
    <div className="grid gap-8">
      <Section title={t('styleguide.palette')}>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {SWATCHES.map((s) => (
            <div key={s} className="grid content-start gap-1">
              <span
                className="block h-12 rounded-control border border-rule"
                style={{ background: `var(--color-${s})` }}
              />
              <span className="font-mono text-label text-muted">{s}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('styleguide.tints')}>
        <div className="grid gap-2">
          {PRACTICE_TYPES.map((type) => (
            <div
              key={type}
              className="flex items-center gap-3 rounded-control px-4 py-3"
              style={{ background: `var(--tint-${PRACTICE_TINT[type]})` }}
            >
              <PracticeGlyph type={type} />
              <span className="flex-1">{t(`practice.${type}`)}</span>
              <span className="font-mono text-label">{`tint-${PRACTICE_TINT[type]}`}</span>
            </div>
          ))}
          <p className="text-caption text-muted">{t('styleguide.heather')}</p>
        </div>
      </Section>

      <Section title={t('styleguide.type')}>
        <p className="font-display text-display">{t('styleguide.greeting')}</p>
        <p className="font-display text-title">{t('styleguide.sampleTitle')}</p>
        <p className="font-display text-prompt">{t('styleguide.samplePrompt')}</p>
        <p className="text-body">{t('styleguide.sampleBody')}</p>
        <p className="text-secondary text-muted">{t('styleguide.sampleSecondary')}</p>
        <p className="text-caption text-muted">{t('ui.codeHint')}</p>
        <p className="font-mono text-label uppercase tabular">{t('styleguide.sampleLabel')}</p>
      </Section>

      <Section title={t('styleguide.glyphs')}>
        <div className="flex flex-wrap gap-4">
          {PRACTICE_TYPES.map((type) => (
            <PracticeGlyph key={type} type={type} label={t(`practice.${type}`)} />
          ))}
        </div>
        <Segmented
          label={t('styleguide.mood')}
          value={String(mood)}
          onChange={(v) => {
            setMood(Number(v) as (typeof MOODS)[number]);
          }}
          className="mood-group"
          segmentClassName="segment grid content-start justify-items-center gap-1 px-0 py-2"
          options={MOODS.map((m) => ({
            value: String(m),
            label: (
              <>
                <MoodGlyph mood={m} />
                <span className="text-caption">{t(`mood.${String(m)}`)}</span>
              </>
            ),
          }))}
        />
      </Section>

      <Section title={t('styleguide.orbit')}>
        <div className="flex flex-wrap items-center gap-6">
          <OrbitDay day={p(true, false, false)} label={t('ui.orbitDay', { done: 1, count: 3 })} />
          <OrbitDay
            day={{
              practices: [
                { id: '0', done: true },
                { id: '1', done: true, partial: true },
                { id: '2', done: false },
              ],
            }}
            label={orbitLabel(t, 'day', 2, 1, 3)}
          />
          {/* A practice not yet done before one partly done: the half lit is the half ending at
              its own point, so nothing lights beside the point before it. */}
          <OrbitDay
            day={{
              practices: [
                { id: '0', done: false },
                { id: '1', done: true, partial: true },
                { id: '2', done: false },
              ],
            }}
            label={orbitLabel(t, 'day', 1, 1, 3)}
          />
          <OrbitDay day={p(true, true, true)} label={t('ui.orbitDay', { done: 3, count: 3 })} />
          <OrbitDay day={{ practices: [], rest: true }} label={t('ui.restDay')} />
        </div>
        {/* Week's grid marks a practice's day in the same shapes: lit, half lit, open, to come, rest. */}
        <div className="flex flex-wrap items-center gap-4">
          {(['done', 'partial', 'open', 'ahead', 'rest'] as const).map((cell) => (
            <span key={cell} className="week-mark" data-cell={cell}>
              <span className="sr-only">{t(`week.cell.${cell}`)}</span>
            </span>
          ))}
        </div>
        <OrbitWeek days={WEEK} todayIndex={3} label={orbitLabel(t, 'week', 6, 1, 10)} />
      </Section>

      <Section title={t('styleguide.buttons')}>
        {(['primary', 'secondary', 'quiet'] as const).map((variant) => (
          <Row key={variant} label={t(`styleguide.${variant}`)}>
            <Button variant={variant}>{t('ui.start')}</Button>
            <Button variant={variant} force="hover">
              {t('styleguide.hover')}
            </Button>
            <Button variant={variant} force="pressed">
              {t('styleguide.pressed')}
            </Button>
            <Button variant={variant} force="focus">
              {t('styleguide.focus')}
            </Button>
            <Button variant={variant} disabled>
              {t('styleguide.disabled')}
            </Button>
            <Button variant={variant} loading>
              {t('styleguide.loading')}
            </Button>
          </Row>
        ))}
        <Segmented
          label={t('ui.theme')}
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: t('ui.themeLight') },
            { value: 'dark', label: t('ui.themeDark') },
            { value: 'device', label: t('ui.themeDevice') },
          ]}
        />
      </Section>

      <Section title={t('styleguide.fields')}>
        <TextField
          label={t('ui.codeLabel')}
          hint={t('ui.codeHint')}
          inputMode="numeric"
          autoComplete="one-time-code"
        />
        <TextField label={t('styleguide.focus')} force="focus" defaultValue="482" />
        <TextField label={t('styleguide.error')} error={t('ui.codeError')} defaultValue="123456" />
        <TextField label={t('styleguide.disabled')} disabled defaultValue="000000" />
      </Section>

      <Section title={t('styleguide.checkboxes')}>
        {[false, true].map((ticked) => (
          <Row key={String(ticked)} label={t(ticked ? 'styleguide.ticked' : 'styleguide.default')}>
            {([undefined, 'hover', 'pressed', 'focus', 'disabled'] as const).map((state) => (
              <label key={state ?? 'default'} className="me-switch">
                <input
                  type="checkbox"
                  defaultChecked={ticked}
                  disabled={state === 'disabled'}
                  data-force={state === 'disabled' ? undefined : state}
                />
                <span>{t(`styleguide.${state ?? 'default'}`)}</span>
              </label>
            ))}
          </Row>
        ))}
      </Section>

      <Section title={t('styleguide.practices')}>
        <PracticeCard
          type="breathwork"
          title={t('practice.breathwork')}
          start={{
            label: t('today.start'),
            name: t('today.startNamed', { title: t('practice.breathwork') }),
            onStart: () => undefined,
          }}
          tickLabel={t('today.tick', { title: t('practice.breathwork') })}
          detail={t('ui.minutes', { count: 5 })}
          done={done}
          onToggle={() => {
            setDone((d) => !d);
          }}
        />
        <PracticeCard
          type="yoga"
          title={t('practice.yoga')}
          tickLabel={t('today.tick', { title: t('practice.yoga') })}
          detail={t('ui.minutes', { count: 20 })}
          done
        />
        {/* Partly done: its point half lit, as on the orbit, and its line says it in words. */}
        <PracticeCard
          type="breathwork"
          title={t('practice.breathwork')}
          tickLabel={t('today.tick', { title: t('practice.breathwork') })}
          detail={`${t('ui.minutes', { count: 5 })} · ${t('today.partly')}`}
          done
          partial
        />
        <PracticeCard
          type="mantra"
          title={t('practice.mantra')}
          tickLabel={t('today.tick', { title: t('practice.mantra') })}
          detail={t('ui.minutes', { count: 10 })}
          done={false}
          force="hover"
        />
        <PracticeCard
          type="mobility"
          title={t('practice.mobility')}
          tickLabel={t('today.tick', { title: t('practice.mobility') })}
          detail={t('ui.minutes', { count: 8 })}
          done={false}
          force="pressed"
        />
        <PracticeCard
          type="meditation"
          title={t('practice.meditation')}
          daypart={{ kind: 'night', label: t('today.daypart.night') }}
          tickLabel={t('today.tick', { title: t('practice.meditation') })}
          detail={t('ui.minutes', { count: 15 })}
          done={false}
          force="focus"
        />
        <PracticeCard
          type="stretching"
          title={t('practice.stretching')}
          tickLabel={t('today.tick', { title: t('practice.stretching') })}
          detail={t('ui.minutes', { count: 1 })}
          done
          queued
          queuedLabel={t('ui.queued')}
        />
        <PracticeCard
          type="strength"
          title={t('practice.strength')}
          tickLabel={t('today.tick', { title: t('practice.strength') })}
          detail={t('ui.minutes', { count: 30 })}
          done={false}
          disabled
        />
      </Section>

      <Section title={t('styleguide.states')}>
        <Skeleton label={t('ui.loading')} />
        <EmptyState title={t('today.empty')} body={t('ui.emptyBody')} />
        <ErrorState
          title={t('ui.errorTitle')}
          body={t('ui.errorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => {
            // Styleguide only: the real screens pass their query's refetch.
          }}
        />
        <OfflineBadge label={t('ui.offline')} />
      </Section>
    </div>
  );
}

export default function Styleguide() {
  const { t, i18n } = useTranslation();
  return (
    <main className="grid gap-6 py-8">
      <header className="grid gap-3 px-5">
        <h1 className="font-display text-title">{t('styleguide.title')}</h1>
        <p className="text-secondary text-muted">{t('styleguide.intro')}</p>
        <Segmented
          label={t('styleguide.language')}
          value={i18n.language === 'es' ? 'es' : 'en'}
          onChange={(lng) => {
            switchLanguage(lng);
          }}
          options={[
            { value: 'en', label: 'English' },
            { value: 'es', label: 'Español' },
          ]}
        />
      </header>
      <div className="grid lg:grid-cols-2">
        {(['light', 'dark'] as const).map((theme) => (
          <div
            key={theme}
            data-theme={theme}
            className="bg-bg px-5 py-8 text-ink"
            data-testid={`styleguide-${theme}`}
          >
            <p className="mb-6 font-mono text-label uppercase text-muted">{t(`styleguide.${theme}`)}</p>
            <Matrix />
          </div>
        ))}
      </div>
    </main>
  );
}
