import { Icon, inputOf } from './row-actions'
import { deliveryLabel, DOT, NEEDS_YOU_GROUPS, resumeLabel, waitingCount, shortAgo } from '../../core/view/rows'
import { foldLabel } from '../../core/view/closed-fold'
import { asksStop, groupEmptyText, isResumable, resumeOf, stopBanner } from '../../core/view/banners'
import { ago } from '../../core/domain/text'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { emptyTab, noOpenPrsText } from '../../core/view/empty-tab'
import { entryId } from '../../core/view/action-plan'
import { FINDING_GROUPS } from '../../core/view/help'
import type { FoldKind } from '../../types'
import type { TabView as View } from './core'
import { TAB_CONFIG } from './tab-config'
import { drawnRows, tabState } from './tab-state'
import type { Entry, Key, Lists } from './tab-state'
import { clickFold, toggleFold } from './tab-fold-all'
import { outOn } from './tab-press'
import { dispatch, pressRow } from './tab-ui'
import { Banner, ResultMarkView, GroupTitle, EmptyState } from './tab-parts'
import { Entries } from './tab-list'
import { lineMotion } from './tab-line-steps'
import { prBlockMotion } from './tab-pr-steps'
import type { DrawnPrs } from './tab-pr-steps'
import { prMarkId } from '../../core/view/pr-rows'
import { closedLineMotion, earlierMotion, NO_FOLD, staying } from './tab-closed-steps'
import type { DrawnFold, DrawnFolds } from './tab-closed-steps'

type NeedsYouGroup = (typeof NEEDS_YOU_GROUPS)[number]

function ItemGroup({
  group,
  entries,
  fold,
  now,
}: {
  group: NeedsYouGroup
  entries: Entry[]
  fold: DrawnFold
  now: number
}) {
  const { kind, title, mark } = group
  const rest = staying(entries)
  const rows = rest.flatMap(x => ('row' in x ? [x.row] : []))

  return (
    <section>
      <GroupTitle title={title} count={waitingCount(rows.map(r => r.view))} mark={mark} />
      <Entries entries={entries} now={now} />
      <GroupEnd group={kind} empty={groupEmpty(title, rest)} fold={fold} now={now} />
    </section>
  )
}

type GroupEmpty = { text: string; isLeaving: boolean }

/**
 * An empty note, and whether it leaves: it stays in its place, fading out, until the first rows it stood for, drawn
 * under the motion keys `arriving`, have waited `LEAVE_FADE_MS` to arrive, and then its space closes as theirs opens.
 */
function emptyNote(text: string, arriving: string[]): GroupEmpty | null {
  const now = Date.now()
  const isArriving = arriving.every(key => {
    const track = drawnRows.get(key)?.track
    return track?.state === 'entering' && now - track.since < LEAVE_FADE_MS
  })

  return arriving.length === 0 || isArriving ? { text, isLeaving: arriving.length > 0 } : null
}

const groupEmpty = (title: string, rest: Entry[]) => emptyNote(groupEmptyText(title), rest.map(entryId))

/**
 * A group's empty note and Closed fold, and its Closed list while `stepFolds` draws it, with each line's own motion and
 * the Show earlier button's.
 */
function GroupEnd({
  group,
  empty,
  fold: { total, lines, earlier },
  now,
}: {
  group: FoldKind
  empty: GroupEmpty | null
  fold: DrawnFold
  now: number
}) {
  const closed = lines ?? []
  const isUnfolded = tabState.ui.unfolded.includes(group)
  const isListed = lines !== null && (total > 0 || closed.length > 0)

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
              <div class="entry" key={`closed-${d.id}`} {...lineMotion(closedLineMotion(d.id))}>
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
          {(earlier ?? []).map(e => (
            <div key="earlier" class="earlier-line" {...lineMotion(earlierMotion(group))}>
              <button type="button" class="earlier" onClick={() => dispatch([{ type: 'earlier', fold: group }])}>
                {e.label}
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  )
}

/**
 * The PRs tab's Closed fold, after every PR. While the tab draws no PR, a note leads it, so the tab never reads empty,
 * and it fades out in its place as the first PR arrives, as a group's empty note does.
 */
export function PrClosed({ v, prs, fold, now }: { v: View; prs: DrawnPrs; fold: DrawnFold; now: number }) {
  if (fold.total === 0) return null
  const blockKeys = prs.blocks.map(b => prBlockMotion(prMarkId(b.pr.ref)))

  return (
    <section>
      <GroupEnd group="pr" empty={emptyNote(noOpenPrsText(v.isFetchingPrs), blockKeys)} fold={fold} now={now} />
    </section>
  )
}

/** What the Asks tab says about the hooks the inbox has not heard from. The tab bar's line says why Codex is not running them. */
function notHeardText(v: View): [string, string?] | null {
  if (v.heard === 'heard' || v.hooksTrust) return null
  if (v.heard === 'none') return ['The inbox starts with your next message.']

  return [`Items from ${TAB_CONFIG.agent}’s replies are missing.`, 'The inbox has not heard from this chat’s hooks.']
}

function StopBannerSection({ v, now }: { v: View; now: number }) {
  const stop = asksStop(v.source?.session.stop ?? null)
  if (!stop) return null
  const resume = resumeOf(stop, v.lastActions, v.turns.turnsStarted, v.source?.session.sent)
  const canResume = v.supportsResume === true && isResumable(stop)
  const keys: Key[] | undefined = canResume
    ? [
        {
          label: resumeLabel(resume.isSent),
          emphasis: 'primary',
          isOut: resume.isSent,
          run: by => pressRow({ action: 'resume', id: 'session' }, by),
        },
      ]
    : undefined
  const under = resume.failure ? (
    <div class="outcome tone-error">Not sent: {resume.failure}</div>
  ) : resume.isUnconfirmed ? (
    <div class="outcome muted">{deliveryLabel('unconfirmed', resumeLabel(false))}</div>
  ) : (
    <div class="muted">
      {DOT}
      {ago(now - stop.at)}
    </div>
  )

  return (
    <section>
      <Banner banner={stopBanner(stop, TAB_CONFIG.client, canResume)} keys={keys} under={under} />
    </section>
  )
}

type TabProps = { v: View; lists: Lists; folds: DrawnFolds; now: number }

const foldOf = (folds: DrawnFolds, kind: FoldKind): DrawnFold => folds[kind] ?? NO_FOLD

export function NeedsYou({ v, lists, folds, now }: TabProps) {
  const closedCount = NEEDS_YOU_GROUPS.reduce((n, g) => n + foldOf(folds, g.kind).total, 0)
  const notHeard = notHeardText(v)
  const hasStop = asksStop(v.source?.session.stop ?? null) !== null
  const empty = emptyTab(v, {
    tab: 'needsYou',
    agent: TAB_CONFIG.agent,
    drawn: NEEDS_YOU_GROUPS.reduce((n, g) => n + lists[g.list].length, 0) + closedCount,
    hasBlocker: hasStop,
    hostText: notHeard ? { title: notHeard[0], hint: notHeard[1] ?? null } : null,
  })
  if (empty) return <EmptyState empty={empty} />

  return (
    <main>
      <StopBannerSection v={v} now={now} />
      {notHeard ? (
        <section>
          <div class="group-title unmarked">
            {notHeard[0]}
            {notHeard[1] ? <div class="muted">{notHeard[1]}</div> : null}
          </div>
        </section>
      ) : null}
      {NEEDS_YOU_GROUPS.map(g => (
        <ItemGroup group={g} entries={lists[g.list]} fold={foldOf(folds, g.kind)} now={now} />
      ))}
    </main>
  )
}

export function Findings({ v, lists, folds, now }: TabProps) {
  const closedCount = (Object.keys(FINDING_GROUPS) as FoldKind[]).reduce((n, kind) => n + foldOf(folds, kind).total, 0)
  const empty = emptyTab(v, {
    tab: 'findings',
    agent: TAB_CONFIG.agent,
    drawn: lists.findings.length + closedCount,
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
            <GroupEnd group={g.kind} empty={groupEmpty(g.title, rest)} fold={foldOf(folds, g.kind)} now={now} />
          </section>
        )
      })}
    </main>
  )
}
