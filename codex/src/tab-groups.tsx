import { deliveryLabel, DOT, NEEDS_YOU_GROUPS, resumeLabel, waitingCount } from '../../core/view/rows'
import { asksStop, groupEmptyText, isResumable, resumeOf, stopBanner } from '../../core/view/banners'
import { ago } from '../../core/domain/text'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { emptyTab } from '../../core/view/empty-tab'
import { entryId } from '../../core/view/action-plan'
import { FINDING_GROUPS } from '../../core/view/help'
import type { TabView as View } from './core'
import { TAB_CONFIG } from './tab-config'
import { drawnRows } from './tab-state'
import type { Entry, Key, Lists } from './tab-state'
import { pressRow } from './tab-ui'
import { Banner, GroupTitle, EmptyState } from './tab-parts'
import { Entries } from './tab-list'

type NeedsYouGroup = (typeof NEEDS_YOU_GROUPS)[number]

/** The entries that stay in their list: every entry but the rows that leave. */
const staying = (entries: Entry[]): Entry[] => entries.filter(x => drawnRows.get(entryId(x))?.track.state !== 'leaving')

/** Whether the tab's last rows are leaving, so its empty state takes the place of every group once they have gone. */
const isEmptying = (groups: Entry[][]): boolean => groups.every(entries => staying(entries).length === 0)

type ItemGroupProps = { group: NeedsYouGroup; entries: Entry[]; isTabEmptying: boolean; now: number }

function ItemGroup({ group, entries, isTabEmptying, now }: ItemGroupProps) {
  const { kind, title, mark } = group
  const rest = staying(entries)
  const rows = rest.flatMap(x => ('row' in x ? [x.row] : []))

  return (
    <section>
      <GroupTitle title={title} count={waitingCount(rows.map(r => r.view))} mark={mark} />
      <Entries entries={entries} now={now} />
      <GroupEnd group={kind} empty={groupEmpty(title, entries, isTabEmptying)} />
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

/** A group's empty note, or null while its last rows leave a tab whose empty state would replace the note at once. */
function groupEmpty(title: string, entries: Entry[], isTabEmptying: boolean): GroupEmpty | null {
  const isGoingWithTab = isTabEmptying && entries.length > 0

  return isGoingWithTab ? null : emptyNote(groupEmptyText(title), staying(entries).map(entryId))
}

/** A group's empty note, in a space that grows and shrinks with it. */
function GroupEnd({ group, empty }: { group: string; empty: GroupEmpty | null }) {
  return (
    <div class="group-end" data-motion={`end-${group}`}>
      <div class="group-end-content">
        {empty ? (
          <div class={empty.isLeaving ? 'group-empty leaving' : 'group-empty'} aria-hidden={empty.isLeaving}>
            {empty.text}
          </div>
        ) : null}
      </div>
    </div>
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

type TabProps = { v: View; lists: Lists; now: number }

export function NeedsYou({ v, lists, now }: TabProps) {
  const notHeard = notHeardText(v)
  const hasStop = asksStop(v.source?.session.stop ?? null) !== null
  const empty = emptyTab(v, {
    tab: 'needsYou',
    agent: TAB_CONFIG.agent,
    drawn: NEEDS_YOU_GROUPS.reduce((n, g) => n + lists[g.list].length, 0),
    hasBlocker: hasStop,
    hostText: notHeard ? { title: notHeard[0], hint: notHeard[1] ?? null } : null,
  })
  if (empty) return <EmptyState empty={empty} />
  const isTabEmptying = !hasStop && isEmptying(NEEDS_YOU_GROUPS.map(g => lists[g.list]))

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
        <ItemGroup group={g} entries={lists[g.list]} isTabEmptying={isTabEmptying} now={now} />
      ))}
    </main>
  )
}

export function Findings({ v, lists, now }: TabProps) {
  const empty = emptyTab(v, {
    tab: 'findings',
    agent: TAB_CONFIG.agent,
    drawn: lists.findings.length,
    hasBlocker: false,
  })
  if (empty) return <EmptyState empty={empty} />
  const isTabEmptying = isEmptying(lists.findingGroups.map(g => g.entries))

  return (
    <main>
      {lists.findingGroups.map(g => {
        const rest = staying(g.entries)
        const rows = rest.flatMap(x => ('row' in x ? [x.row] : []))
        return (
          <section>
            <GroupTitle title={g.title} count={waitingCount(rows.map(r => r.view))} mark={FINDING_GROUPS[g.kind]} />
            <Entries entries={g.entries} now={now} />
            <GroupEnd group={g.kind} empty={groupEmpty(g.title, g.entries, isTabEmptying)} />
          </section>
        )
      })}
    </main>
  )
}
