import { deliveryLabel, DOT, NEEDS_YOU_GROUPS, resumeLabel, waitingCount } from '../../core/view/rows'
import { asksStop, isResumable, resumeOf, shownStopOf, stopBanner } from '../../core/view/banners'
import { ago } from '../../core/domain/text'
import { emptyTab } from '../../core/view/empty-tab'
import { shownGroups } from '../../core/view/shown-groups'
import { entryId } from '../../core/view/action-plan'
import type { TabView as View } from './core'
import { TAB_CONFIG } from './tab-config'
import { drawnRows } from './tab-state'
import type { Entry, Key, Lists } from './tab-state'
import { pressRow } from './tab-ui'
import { Banner, GroupTitle, EmptyState } from './tab-parts'
import { Entries } from './tab-list'
import { groupClass, groupMotion } from './tab-group-steps'

/** The entries that stay in their list: every entry but the rows that leave. */
const staying = (entries: Entry[]): Entry[] => entries.filter(x => drawnRows.get(entryId(x))?.track.state !== 'leaving')

type RowSectionProps = { kind: string; title: string; entries: Entry[]; now: number }

/** A group's title and rows, in a section that comes and goes as one. The title counts only the rows that stay. */
function RowSection({ kind, title, entries, now }: RowSectionProps) {
  const rows = staying(entries).flatMap(x => ('row' in x ? [x.row] : []))

  return (
    <section class={groupClass(kind)} data-motion={groupMotion(kind)}>
      <GroupTitle title={title} count={waitingCount(rows.map(r => r.view))} />
      <Entries entries={entries} now={now} />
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
  const stop = asksStop(v.source ? shownStopOf(v.source.session) : null)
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
  const hasStop = asksStop(v.source ? shownStopOf(v.source.session) : null) !== null
  const empty = emptyTab(v, {
    tab: 'needsYou',
    agent: TAB_CONFIG.agent,
    drawn: NEEDS_YOU_GROUPS.reduce((n, g) => n + lists[g.list].length, 0),
    hasBlocker: hasStop,
    hostText: notHeard ? { title: notHeard[0], hint: notHeard[1] ?? null } : null,
  })
  if (empty) return <EmptyState empty={empty} />

  return (
    <main>
      <StopBannerSection v={v} now={now} />
      {notHeard ? (
        <section>
          <div class="group-title">
            {notHeard[0]}
            {notHeard[1] ? <div class="muted">{notHeard[1]}</div> : null}
          </div>
        </section>
      ) : null}
      {shownGroups(NEEDS_YOU_GROUPS, g => lists[g.list].length).map(g => (
        <RowSection key={g.kind} kind={g.kind} title={g.title} entries={lists[g.list]} now={now} />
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

  return (
    <main>
      {shownGroups(lists.findingGroups, g => g.entries.length).map(g => (
        <RowSection key={g.kind} kind={g.kind} title={g.title} entries={g.entries} now={now} />
      ))}
    </main>
  )
}
