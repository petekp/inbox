import { Icon, inputOf } from './row-actions'
import {
  closedShown,
  NEEDS_YOU_GROUPS,
  closedTotal,
  earlierLabel,
  foldLabel,
  waitingCount,
  shortAgo,
} from '../../core/view/rows'
import { groupEmptyText } from '../../core/view/banners'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { emptyTab, noOpenPrsText } from '../../core/view/empty-tab'
import { entryId, settledIn } from '../../core/view/action-plan'
import { FINDING_GROUPS } from '../../core/view/help'
import { closedLineView } from '../../core/view/closed-line'
import { drawnPrIds } from '../../core/view/pr-closed'
import type { ClosedLineView } from '../../core/view/closed-line'
import type { Finding, FoldKind } from '../../types'
import type { TabView as View } from './core'
import { closingFolds, drawnRows, tabState } from './tab-state'
import type { Entry, Lists } from './tab-state'
import { clickFold, toggleFold } from './tab-fold-all'
import { outOn } from './tab-press'
import { dispatch, pressRow } from './tab-ui'
import { ResultMarkView, GroupTitle, EmptyState } from './tab-parts'
import { Entries } from './tab-list'
import { lineMotion } from './tab-line-steps'
import { prClosedMotion } from './tab-pr-steps'
import type { DrawnPrs } from './tab-pr-steps'

type NeedsYouGroup = (typeof NEEDS_YOU_GROUPS)[number]

function itemsClosed(v: View, group: NeedsYouGroup, entries: Entry[]): ClosedLineView[] {
  const closed = v.needsYou.closed[group.list]

  return closedShown(closed, settledInPlace(entries), tabState.ui.closedAll.includes(group.kind)).map(d =>
    closedLineView(d),
  )
}

function ItemGroup({ v, group, entries, now }: { v: View; group: NeedsYouGroup; entries: Entry[]; now: number }) {
  const { kind, title, mark } = group
  const rest = staying(entries)
  const closed = itemsClosed(v, group, entries)
  const rows = rest.flatMap(x => ('row' in x ? [x.row] : []))

  return (
    <section>
      <GroupTitle title={title} count={waitingCount(rows.map(r => r.view))} mark={mark} />
      <Entries entries={entries} now={now} />
      <GroupEnd
        group={kind}
        empty={groupEmpty(title, rest)}
        closed={closed}
        total={closedTotal(v.needsYou.closed[group.list], settledInPlace(entries))}
        now={now}
      />
    </section>
  )
}

function staying(entries: Entry[]): Entry[] {
  return entries.filter(x => drawnRows.get(entryId(x))?.track.state !== 'leaving')
}

/** The settled rows that stay in place. A row that leaves is in its Closed fold from the draw its leave starts. */
const settledInPlace = (entries: Entry[]): Set<string> => settledIn(staying(entries))

type GroupEmpty = { text: string; isLeaving: boolean }

/**
 * A group's empty note, and whether it leaves: it stays in its place, fading out, until the group's first rows have
 * waited `LEAVE_FADE_MS` to arrive, and then its space closes as theirs opens.
 */
function groupEmpty(title: string, rest: Entry[]): GroupEmpty | null {
  const now = Date.now()
  const isArriving = rest.every(x => {
    const track = drawnRows.get(entryId(x))?.track
    return track?.state === 'entering' && now - track.since < LEAVE_FADE_MS
  })

  return rest.length === 0 || isArriving ? { text: groupEmptyText(title), isLeaving: rest.length > 0 } : null
}

/** A group's empty note and Closed fold, and its Closed list while the fold is open. `motionOf` keys each line's own motion. */
function GroupEnd({
  group,
  empty,
  closed,
  total,
  now,
  motionOf,
}: {
  group: FoldKind
  empty: GroupEmpty | null
  closed: ClosedLineView[]
  total: number
  now: number
  motionOf?: (id: string) => string
}) {
  const earlier = earlierLabel(total, closed.length)
  const isUnfolded = tabState.ui.unfolded.includes(group)
  const isListed = (total > 0 || closed.length > 0) && (isUnfolded || closingFolds.has(group))

  return (
    <>
      <div class="group-end" data-motion={`end-${group}`}>
        <div class="group-end-content">
          {empty ? (
            <div class={empty.isLeaving ? 'group-empty leaving' : 'group-empty'} aria-hidden={empty.isLeaving}>
              {empty.text}
            </div>
          ) : null}
          {total > 0 ? (
            <button
              type="button"
              class="fold"
              data-fold={group}
              onClick={e => clickFold(e, isUnfolded, () => toggleFold(group))}
            >
              {foldLabel(total)}
              <Icon name={isUnfolded ? 'down' : 'right'} />
            </button>
          ) : null}
        </div>
      </div>
      {isListed ? (
        <div class="list closed-list" data-motion={`closed-${group}`}>
          {closed.map(d => {
            const { action } = d
            return (
              <div class="entry" key={`closed-${d.id}`} {...lineMotion(motionOf?.(d.id))}>
                <div class="row">
                  <ResultMarkView mark={d.mark} />
                  <div class="content tight">
                    <div class="muted">{d.title}</div>
                    <div class={d.isFailed ? 'outcome tone-error' : 'outcome'}>{d.outcome}</div>
                    {action ? (
                      <button
                        type="button"
                        disabled={outOn(d.id) !== null}
                        onClick={e => pressRow(action.press, inputOf(e))}
                      >
                        {action.label}
                      </button>
                    ) : null}
                  </div>
                  <span class="side">{shortAgo(now - d.at)}</span>
                </div>
              </div>
            )
          })}
          {earlier ? (
            <button type="button" class="earlier" onClick={() => dispatch([{ type: 'earlier', fold: group }])}>
              {earlier}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

/**
 * The PRs tab's Closed fold, after every PR, with the lines `stepPrs` drew. Its count takes in the lines still leaving,
 * so it drops once a line has left, never while the line still shows under it. While the tab draws no PR, a note leads
 * it, so the tab never reads empty.
 */
export function PrClosed({ v, prs, now }: { v: View; prs: DrawnPrs; now: number }) {
  const drawn = prs.blocks
  const leaving = (prs.closed ?? []).filter(d => drawnRows.get(prClosedMotion(d.id))?.track.state === 'leaving')
  const total = closedTotal(v.prs.closed, drawnPrIds(drawn)) + leaving.length
  if (total === 0) return null
  const hasNoPr = drawn.length === 0

  return (
    <section>
      <GroupEnd
        group="pr"
        empty={hasNoPr ? { text: noOpenPrsText(v.isFetchingPrs), isLeaving: false } : null}
        closed={prs.closed ?? []}
        total={total}
        now={now}
        motionOf={prClosedMotion}
      />
    </section>
  )
}

/** What the Asks tab says about the hooks the inbox has not heard from. The tab bar's line says why Codex is not running them. */
function notHeardText(v: View): [string, string?] | null {
  if (v.heard === 'heard' || v.hooksTrust) return null
  if (v.heard === 'none') return ['The inbox starts with your next message.']

  return ['Items from Codex’s replies are missing.', 'The inbox has not heard from this chat’s hooks.']
}

export function NeedsYou({ v, lists, now }: { v: View; lists: Lists; now: number }) {
  const closedCount = NEEDS_YOU_GROUPS.reduce((n, g) => n + itemsClosed(v, g, lists[g.list]).length, 0)
  const notHeard = notHeardText(v)
  const empty = emptyTab(v, {
    tab: 'needsYou',
    agent: 'Codex',
    drawn: NEEDS_YOU_GROUPS.reduce((n, g) => n + lists[g.list].length, 0) + closedCount,
    hasBlocker: false,
    hostText: notHeard ? { title: notHeard[0], hint: notHeard[1] ?? null } : null,
  })
  if (empty) return <EmptyState empty={empty} />

  return (
    <main>
      {notHeard ? (
        <section>
          <div class="group-title unmarked">
            {notHeard[0]}
            {notHeard[1] ? <div class="muted">{notHeard[1]}</div> : null}
          </div>
        </section>
      ) : null}
      {NEEDS_YOU_GROUPS.map(g => (
        <ItemGroup v={v} group={g} entries={lists[g.list]} now={now} />
      ))}
    </main>
  )
}

export function Findings({ v, lists, now }: { v: View; lists: Lists; now: number }) {
  const settled = settledInPlace(lists.findings)
  const closedOf = (kind: Finding['kind']) => v.findings.closed.filter(f => f.kind === kind)
  const shown = (kind: Finding['kind']) =>
    closedShown(closedOf(kind), settled, tabState.ui.closedAll.includes(kind)).map(f => closedLineView(f))
  const empty = emptyTab(v, {
    tab: 'findings',
    agent: 'Codex',
    drawn: lists.findings.length + closedTotal(v.findings.closed, settled),
    hasBlocker: false,
  })
  if (empty) return <EmptyState empty={empty} />

  return (
    <main>
      {lists.findingGroups.map(g => {
        const rest = staying(g.entries)
        const rows = rest.flatMap(x => ('row' in x ? [x.row] : []))
        return (
          <section>
            <GroupTitle title={g.title} count={waitingCount(rows.map(r => r.view))} mark={FINDING_GROUPS[g.kind]} />
            <Entries entries={g.entries} now={now} />
            <GroupEnd
              group={g.kind}
              empty={groupEmpty(g.title, rest)}
              closed={shown(g.kind)}
              total={closedTotal(closedOf(g.kind), settled)}
              now={now}
            />
          </section>
        )
      })}
    </main>
  )
}
