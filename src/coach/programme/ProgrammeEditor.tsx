import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { formatLocale } from '@/i18n';
import type { ScheduleItem } from '@/shared/cadence';
import { titleIn, type Practice } from '@/shared/library';
import { PRACTICE_TINT } from '@/shared/practice';
import {
  editorItems,
  emptyItem,
  isStarted,
  startBlock,
  itemDraftOf,
  latestToday,
  newItemFrom,
  nextSortOrder,
  reorder,
} from '@/shared/programme';
import { addDays, type LocalDate } from '@/shared/time';
import { Button } from '@/ui/Button';
import { PracticeGlyph, UiGlyph } from '@/ui/Glyph';
import { EmptyState, ErrorState, OfflineBadge, Skeleton } from '@/ui/States';
import { usePractices } from '../library/data';
import { useRoster } from '../roster/data';
import {
  useAddItem,
  useDeleteDraft,
  useEndItem,
  useProgrammes,
  useReorder,
  useReviseItem,
  useStartProgramme,
  type EditorProgramme,
} from './data';
import { DetailsForm } from './DetailsForm';
import { cadenceText, dayText, failureText } from './format';
import { ItemForm } from './ItemForm';

/** Everything a section needs about the client and the moment. */
type Context = {
  clientId: string;
  name: string;
  /** The client's own date now. */
  clientToday: LocalDate;
  /** The database's "today": the latest date on earth. */
  latest: LocalDate;
  editable: boolean;
  practices: readonly Practice[];
  items: readonly ScheduleItem[];
  live: EditorProgramme | undefined;
  /** Says what just happened, in the page's live region. */
  announce: (text: string) => void;
};

/**
 * One client's programmes, for the coach (brief §10): the live one and any drafts, each with its
 * practices in the client's order (drag, or Move up and down), how often and when; a change to a
 * practice that has started applies from tomorrow (a new version), and taking one out stops it
 * after today. A draft starts when the coach says so, ending the live programme. Past programmes
 * are listed. For an ended link everything is read-only.
 */
const ignore = () => undefined;

export function ProgrammeEditor() {
  const { clientId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const roster = useRoster();
  const programmes = useProgrammes(clientId);
  const practices = usePractices();
  const heading = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState('');
  const entry = roster.data && [...roster.data.current, ...roster.data.past].find((e) => e.id === clientId);
  const queries = [roster, programmes, practices];
  const pending = queries.some((q) => q.isPending);
  const failed = queries.find((q) => q.isError);
  useEffect(() => {
    heading.current?.focus();
  }, [clientId, pending]);

  let body: ReactNode;
  if (pending)
    body = queries.some((q) => q.isPending && q.fetchStatus === 'paused') ? (
      <EmptyState title={t('coach.programme.offlineTitle')} body={t('coach.programme.offlineBody')} />
    ) : (
      <Skeleton lines={4} label={t('coach.programme.loading')} />
    );
  else if (failed)
    body = (
      <ErrorState
        title={t('coach.programme.errorTitle')}
        body={t('coach.programme.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={() => {
          for (const q of queries) if (q.isError) void q.refetch();
        }}
      />
    );
  else if (entry === undefined || !programmes.data || !practices.data)
    body = <EmptyState title={t('coach.client.notFoundTitle')} body={t('coach.client.notFoundBody')} />;
  else {
    const status = entry.summary.status;
    const all = programmes.data.programmes;
    const live = all.find((p) => p.status === 'active');
    const drafts = all.filter((p) => p.status === 'draft');
    const past = all.filter((p) => p.status === 'ended').reverse();
    const ctx: Context = {
      clientId,
      name: entry.name ?? t('coach.programme.theClient'),
      clientToday: entry.summary.today,
      latest: latestToday(new Date()),
      editable: status === 'invited' || status === 'active' || status === 'paused',
      practices: practices.data,
      items: programmes.data.items,
      live,
      announce: (text) => {
        // Cleared first, so the same words twice are announced twice.
        setSaid('');
        requestAnimationFrame(() => {
          setSaid(text);
        });
      },
    };
    const locale = formatLocale(i18n.language);
    body = (
      <>
        {queries.some((q) => q.fetchStatus === 'paused') && (
          <OfflineBadge label={t('coach.programme.offlineTitle')} />
        )}
        {!ctx.editable && <p className="client-sub">{t('coach.programme.readOnly')}</p>}
        {live ? (
          <ProgrammeSection key={live.id} programme={live} ctx={ctx} />
        ) : (
          drafts.length === 0 && (
            <EmptyState
              title={t('coach.programme.noneTitle')}
              body={t('coach.programme.noneBody', { name: ctx.name })}
            />
          )
        )}
        {drafts.map((d) => (
          <ProgrammeSection key={d.id} programme={d} ctx={ctx} />
        ))}
        {ctx.editable && drafts.length === 0 && <NewDraft ctx={ctx} />}
        {past.length > 0 && (
          <details className="programme-past">
            <summary>{t('coach.programme.past', { count: past.length })}</summary>
            <ul>
              {past.map((p) => (
                <li key={p.id}>
                  <span>{p.title}</span>{' '}
                  <span className="client-sub">
                    {t('coach.programme.dates', {
                      from: dayText(locale, p.startsOn),
                      to: dayText(locale, p.endsOn),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </>
    );
  }

  return (
    <main className="coach-main programme">
      <Link to={`/coach/clients/${clientId}`} className="client-back">
        {entry?.name ? t('coach.programme.backTo', { name: entry.name }) : t('coach.client.back')}
      </Link>
      <h1 ref={heading} tabIndex={-1} className="font-display text-title">
        {entry?.name ? t('coach.programme.title', { name: entry.name }) : t('coach.programme.titlePlain')}
      </h1>
      <p className="programme-said" role="status">
        {said}
      </p>
      {body}
    </main>
  );
}

/** Starts the next programme: its title and dates, as a draft only the coach sees. */
function NewDraft({ ctx }: { ctx: Context }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!open)
    return (
      <Button
        ref={button}
        variant="secondary"
        className="programme-new"
        onClick={() => {
          setOpen(true);
        }}
      >
        {ctx.live ? t('coach.programme.newNext') : t('coach.programme.newFirst')}
      </Button>
    );
  return (
    <section className="programme-section" aria-label={t('coach.programme.newLabel')}>
      <DetailsForm
        clientId={ctx.clientId}
        programme={null}
        clientToday={ctx.clientToday}
        latest={ctx.latest}
        onDone={(title) => {
          setOpen(false);
          if (title !== null) ctx.announce(t('coach.programme.said.created', { title }));
        }}
      />
    </section>
  );
}

function ProgrammeSection({ programme, ctx }: { programme: EditorProgramme; ctx: Context }) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const headingId = useId();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const items = editorItems(ctx.items, programme, ctx.latest);
  const addFrom = newItemFrom(programme, ctx.clientToday);
  const add = useAddItem(ctx.clientId);
  const [newId, setNewId] = useState(() => crypto.randomUUID());
  const isDraft = programme.status === 'draft';
  // A button to focus once it is back on the page (the form it replaced is closing).
  const returnTo = useRef<React.RefObject<HTMLButtonElement | null> | null>(null);
  useEffect(() => {
    const el = returnTo.current?.current;
    if (el) {
      el.focus();
      returnTo.current = null;
    }
  });
  const back = (to: React.RefObject<HTMLButtonElement | null>) => {
    returnTo.current = to;
  };

  return (
    <section className="programme-section" aria-labelledby={headingId}>
      <div className="programme-head">
        <h2 id={headingId} className="programme-name">
          {programme.title}
        </h2>
        <span className="programme-kind">
          {t(isDraft ? 'coach.programme.draft' : 'coach.programme.live')}
        </span>
        <p className="client-sub programme-dates">
          {t('coach.programme.dates', {
            from: dayText(locale, programme.startsOn),
            to: dayText(locale, programme.endsOn),
          })}
        </p>
        {ctx.editable && !editing && (
          <Button
            ref={editButton}
            variant="quiet"
            onClick={() => {
              setEditing(true);
            }}
          >
            {t('coach.programme.editDetails')}
          </Button>
        )}
      </div>
      {editing && (
        <DetailsForm
          clientId={ctx.clientId}
          programme={programme}
          clientToday={ctx.clientToday}
          latest={ctx.latest}
          onDone={(title) => {
            setEditing(false);
            if (title !== null) ctx.announce(t('coach.programme.said.details', { title }));
            back(editButton);
          }}
        />
      )}
      <ItemList programme={programme} items={items} ctx={ctx} />
      {ctx.editable &&
        addFrom !== null &&
        (adding ? (
          <div className="programme-adding">
            <h3 className="programme-name">{t('coach.programme.addTitle')}</h3>
            <ItemForm
              initial={emptyItem()}
              practices={ctx.practices}
              note={
                isDraft
                  ? t('coach.programme.noteDraft')
                  : addFrom === ctx.clientToday
                    ? t('coach.programme.noteToday')
                    : t('coach.programme.noteFrom', { day: dayText(locale, addFrom) })
              }
              saving={add.isPending}
              failure={failureText(add.error, t)}
              submitLabel={t('coach.programme.add')}
              onCancel={() => {
                add.reset();
                setAdding(false);
                back(addButton);
              }}
              onSubmit={(row) => {
                // The promise, not mutate's callbacks: it settles after the refetch, even if
                // what started it has been replaced by then.
                void add
                  .mutateAsync({
                    id: newId,
                    programmeId: programme.id,
                    row,
                    sortOrder: nextSortOrder(items),
                    validFrom: addFrom,
                  })
                  .then(() => {
                    const practice = ctx.practices.find((p) => p.id === row.practice_id);
                    ctx.announce(
                      t('coach.programme.said.added', {
                        title: practice ? titleIn(practice, i18n.language) : '',
                      }),
                    );
                    setNewId(crypto.randomUUID());
                    setAdding(false);
                    back(addButton);
                  }, ignore);
              }}
            />
          </div>
        ) : (
          <Button
            ref={addButton}
            variant="secondary"
            className="programme-add"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('coach.programme.addPractice')}
          </Button>
        ))}
      {isDraft && ctx.editable && <DraftActions programme={programme} itemCount={items.length} ctx={ctx} />}
    </section>
  );
}

function ItemList({
  programme,
  items,
  ctx,
}: {
  programme: EditorProgramme;
  items: ScheduleItem[];
  ctx: Context;
}) {
  const { t, i18n } = useTranslation();
  const move = useReorder(ctx.clientId);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // A button to focus once it is on the page (after a write, the refetch may bring it).
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    const key = wanted.current;
    const el = key === null ? undefined : buttons.current.get(key);
    if (el) {
      el.focus();
      wanted.current = null;
    }
  });
  const focusLater = (key: string) => {
    wanted.current = key;
    const el = buttons.current.get(key);
    if (el) {
      el.focus();
      wanted.current = null;
    }
  };
  const titleOf = (item: ScheduleItem) => {
    const p = ctx.practices.find((x) => x.id === item.practiceId);
    return p ? titleIn(p, i18n.language) : t('coach.programme.unknownPractice');
  };
  const moveTo = (from: number, to: number, focusKey?: string) => {
    const { updates } = reorder(items, from, to);
    if (updates.length === 0) return;
    const item = items[from];
    void move.mutateAsync({ programmeId: programme.id, updates }).then(() => {
      if (item)
        ctx.announce(
          t('coach.programme.said.moved', { title: titleOf(item), place: to + 1, count: items.length }),
        );
    }, ignore);
    if (focusKey && item) {
      // At the top or bottom the button pressed is disabled there: the other one keeps focus.
      const way =
        to === 0 ? 'down' : to === items.length - 1 ? 'up' : focusKey.endsWith(':up') ? 'up' : 'down';
      focusLater(`${item.id}:${way}`);
    }
  };

  if (items.length === 0) return <p className="client-sub programme-empty">{t('coach.programme.noItems')}</p>;
  return (
    <>
      <ol className="programme-items">
        {items.map((item, index) => (
          <ItemRowView
            key={item.id}
            item={item}
            index={index}
            count={items.length}
            title={titleOf(item)}
            programme={programme}
            ctx={ctx}
            dropTarget={over === index && dragging !== null && dragging !== item.id}
            buttons={buttons}
            neighbour={(items[index + 1] ?? items[index - 1])?.id ?? null}
            focusLater={focusLater}
            onMove={(to, key) => {
              moveTo(index, to, key);
            }}
            drag={{
              onDragStart: (e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', item.id);
                setDragging(item.id);
              },
              onDragOver: (e) => {
                if (dragging === null) return;
                e.preventDefault();
                setOver(index);
              },
              onDrop: (e) => {
                e.preventDefault();
                const from = items.findIndex((i) => i.id === dragging);
                setDragging(null);
                setOver(null);
                if (from >= 0) moveTo(from, index);
              },
              onDragEnd: () => {
                setDragging(null);
                setOver(null);
              },
            }}
          />
        ))}
      </ol>
      <p className="field-error" role="alert">
        {failureText(move.error, t)}
      </p>
    </>
  );
}

type DragHandlers = Pick<
  React.LiHTMLAttributes<HTMLLIElement>,
  'onDragStart' | 'onDragOver' | 'onDrop' | 'onDragEnd'
>;

function ItemRowView({
  item,
  index,
  count,
  title,
  programme,
  ctx,
  dropTarget,
  buttons,
  neighbour,
  focusLater,
  onMove,
  drag,
}: {
  item: ScheduleItem;
  index: number;
  count: number;
  title: string;
  programme: EditorProgramme;
  ctx: Context;
  dropTarget: boolean;
  buttons: React.RefObject<Map<string, HTMLButtonElement>>;
  /** The row whose edit button takes focus if this one goes. */
  neighbour: string | null;
  focusLater: (key: string) => void;
  onMove: (to: number, focusKey: string) => void;
  drag: DragHandlers;
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const [mode, setMode] = useState<'view' | 'edit' | 'remove'>('view');
  const revise = useReviseItem(ctx.clientId);
  const [newId, setNewId] = useState(() => crypto.randomUUID());
  const end = useEndItem(ctx.clientId);
  const editButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const askId = useId();
  const practice = ctx.practices.find((p) => p.id === item.practiceId);
  const started = isStarted(item, programme, ctx.latest);
  // A change or removal of a started item applies from the day after the latest date on earth,
  // which can be two of the client's days ahead in the west: the editor names the date.
  const nextDay = dayText(locale, addDays(ctx.latest, 1));
  const when: string[] = [cadenceText(item, t, locale), t(`today.timeOfDay.${item.timeOfDay}`)];
  if (programme.status !== 'draft' && item.validFrom > ctx.clientToday)
    when.push(t('coach.programme.from', { day: dayText(locale, item.validFrom) }));
  if (item.validTo !== null) when.push(t('coach.programme.until', { day: dayText(locale, item.validTo) }));
  const ref = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) buttons.current.set(key, el);
    else buttons.current.delete(key);
  };
  useEffect(() => {
    if (mode === 'remove') keepButton.current?.focus();
  }, [mode]);
  const toView = () => {
    setMode('view');
    requestAnimationFrame(() => editButton.current?.focus());
  };

  return (
    <li
      className="programme-item"
      data-drop={dropTarget || undefined}
      draggable={ctx.editable && mode === 'view'}
      {...(ctx.editable && mode === 'view' ? drag : {})}
    >
      <div className="programme-item-row">
        {ctx.editable && <UiGlyph name="grip" className="programme-grip" />}
        <span className="programme-tint" data-tint={practice ? PRACTICE_TINT[practice.type] : undefined}>
          {practice && <PracticeGlyph type={practice.type} />}
        </span>
        <span className="programme-item-text">
          <span className="programme-item-title">{title}</span>
          <span className="programme-item-when">{when.join(' · ')}</span>
        </span>
        {ctx.editable && mode === 'view' && (
          <span className="programme-item-actions">
            <Button
              ref={ref(`${item.id}:up`)}
              variant="quiet"
              disabled={index === 0}
              aria-label={t('coach.programme.moveUp', { title })}
              onClick={() => {
                onMove(index - 1, `${item.id}:up`);
              }}
            >
              {t('coach.programme.up')}
            </Button>
            <Button
              ref={ref(`${item.id}:down`)}
              variant="quiet"
              disabled={index === count - 1}
              aria-label={t('coach.programme.moveDown', { title })}
              onClick={() => {
                onMove(index + 1, `${item.id}:down`);
              }}
            >
              {t('coach.programme.down')}
            </Button>
            <Button
              ref={(el) => {
                editButton.current = el;
                ref(`${item.id}:edit`)(el);
              }}
              variant="quiet"
              aria-label={t('coach.programme.editItem', { title })}
              onClick={() => {
                revise.reset();
                setMode('edit');
              }}
            >
              {t('coach.programme.edit')}
            </Button>
            <Button
              variant="quiet"
              aria-label={t('coach.programme.removeItem', { title })}
              onClick={() => {
                end.reset();
                setMode('remove');
              }}
            >
              {t('coach.programme.remove')}
            </Button>
          </span>
        )}
      </div>
      {mode === 'edit' && (
        <ItemForm
          initial={itemDraftOf(item)}
          practices={ctx.practices}
          note={
            started ? t('coach.programme.noteStarted', { day: nextDay }) : t('coach.programme.noteNotStarted')
          }
          saving={revise.isPending}
          failure={failureText(revise.error, t)}
          submitLabel={t('coach.programme.save')}
          onCancel={toView}
          onSubmit={(row) => {
            void revise.mutateAsync({ id: item.id, newId, row }).then((id) => {
              ctx.announce(
                started
                  ? t('coach.programme.said.changedFrom', { title, day: nextDay })
                  : t('coach.programme.said.changed', { title }),
              );
              setNewId(crypto.randomUUID());
              setMode('view');
              // A started item's change is a new version, which replaces this row.
              focusLater(`${id}:edit`);
            }, ignore);
          }}
        />
      )}
      {mode === 'remove' && (
        <div className="programme-actions" role="group" aria-labelledby={askId}>
          <span id={askId}>
            {started
              ? t('coach.programme.removeStarted', { title, day: nextDay })
              : t('coach.programme.removeAsk', { title })}
          </span>
          <Button ref={keepButton} variant="secondary" onClick={toView} disabled={end.isPending}>
            {t('coach.programme.keep')}
          </Button>
          <Button
            variant="quiet"
            loading={end.isPending}
            onClick={() => {
              void end.mutateAsync(item.id).then(() => {
                ctx.announce(t('coach.programme.said.removed', { title }));
                if (neighbour !== null) focusLater(`${neighbour}:edit`);
              }, ignore);
            }}
          >
            {t('coach.programme.removeYes')}
          </Button>
          <p className="field-error" role="alert">
            {failureText(end.error, t)}
          </p>
        </div>
      )}
    </li>
  );
}

/** Starting a draft (it replaces the live programme) and deleting it. */
function DraftActions({
  programme,
  itemCount,
  ctx,
}: {
  programme: EditorProgramme;
  itemCount: number;
  ctx: Context;
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const [asking, setAsking] = useState<'start' | 'delete' | null>(null);
  const start = useStartProgramme(ctx.clientId);
  const remove = useDeleteDraft(ctx.clientId);
  const keep = useRef<HTMLButtonElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const askId = useId();
  const block = startBlock(programme, itemCount, ctx.clientToday, ctx.latest);
  useEffect(() => {
    if (asking !== null) keep.current?.focus();
  }, [asking]);
  const cancel = () => {
    const to = asking === 'start' ? startButton : deleteButton;
    setAsking(null);
    requestAnimationFrame(() => to.current?.focus());
  };

  const startText = [
    ctx.live
      ? t('coach.programme.startEnds', { live: ctx.live.title, title: programme.title })
      : t('coach.programme.startFirst', { title: programme.title, name: ctx.name }),
    programme.startsOn > ctx.clientToday
      ? t('coach.programme.startGap', { day: dayText(locale, programme.startsOn), name: ctx.name })
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="programme-draft-actions">
      {asking === null && (
        <>
          <Button
            ref={startButton}
            disabled={block !== null}
            aria-describedby={block !== null ? `${askId}-why` : undefined}
            onClick={() => {
              start.reset();
              setAsking('start');
            }}
          >
            {t('coach.programme.start')}
          </Button>
          <Button
            ref={deleteButton}
            variant="quiet"
            onClick={() => {
              remove.reset();
              setAsking('delete');
            }}
          >
            {t('coach.programme.deleteDraft')}
          </Button>
          {block !== null && (
            <p id={`${askId}-why`} className="field-hint programme-wide">
              {block === 'over'
                ? t('coach.programme.startOver')
                : block === 'startPast'
                  ? t('coach.programme.startPast')
                  : t('coach.programme.startEmpty')}
            </p>
          )}
        </>
      )}
      {asking === 'start' && (
        <div className="programme-actions" role="group" aria-labelledby={askId}>
          <span id={askId}>{startText}</span>
          <Button ref={keep} variant="secondary" onClick={cancel} disabled={start.isPending}>
            {t('coach.programme.keepEditing')}
          </Button>
          <Button
            loading={start.isPending}
            onClick={() => {
              void start.mutateAsync(programme.id).then(() => {
                ctx.announce(t('coach.programme.said.started', { title: programme.title }));
              }, ignore);
            }}
          >
            {t('coach.programme.startYes')}
          </Button>
          <p className="field-error" role="alert">
            {failureText(start.error, t)}
          </p>
        </div>
      )}
      {asking === 'delete' && (
        <div className="programme-actions" role="group" aria-labelledby={askId}>
          <span id={askId}>{t('coach.programme.deleteAsk', { title: programme.title })}</span>
          <Button ref={keep} variant="secondary" onClick={cancel} disabled={remove.isPending}>
            {t('coach.programme.keepIt')}
          </Button>
          <Button
            variant="quiet"
            loading={remove.isPending}
            onClick={() => {
              void remove.mutateAsync(programme.id).then(() => {
                ctx.announce(t('coach.programme.said.deleted', { title: programme.title }));
              }, ignore);
            }}
          >
            {t('coach.programme.deleteYes')}
          </Button>
          <p className="field-error" role="alert">
            {failureText(remove.error, t)}
          </p>
        </div>
      )}
    </div>
  );
}
