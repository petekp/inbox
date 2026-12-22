import { HELP_COPY, helpKeys, MARK_LEGEND } from '../../core/view/help'
import type { SessionKey } from '../../core/domain/session-tree'
import type { Block, StatusLine } from './blocks'
import type { FooterSummary } from './scope'

/** The pane's ways to pick which sessions it shows, by the label the pane gives each, with what each shows. */
type ScopeHelp = { label: string; shows: string }

/**
 * The Group, session and All lines Help shows, one for each the pane offers now. The session's own tabs are a Session
 * tab, or the This session button on its own Group page.
 */
export function scopeHelpOf(footer: FooterSummary, focusedKey: SessionKey | null): ScopeHelp[] {
  const hasGroup = footer.groupRootKey !== null
  const isOwnGroup = hasGroup && focusedKey !== null && footer.groupRootKey === focusedKey
  const sessionLabel = footer.showSessionTab ? 'Session' : isOwnGroup ? 'This session' : null
  return [
    ...(hasGroup ? [{ label: 'Group', shows: 'The asks of every session under this one' }] : []),
    ...(sessionLabel === null ? [] : [{ label: sessionLabel, shows: "This session's own tabs" }]),
    ...(footer.showAllTab
      ? [{ label: 'All', shows: hasGroup ? 'Adds the sessions outside the group' : 'The asks of every session' }]
      : []),
  ]
}

/**
 * The Help page, the same over every tab: the keys the look takes, the Group, session and All tabs the pane offers,
 * then every mark with what it means. Which inbox build the host runs, when the host says, sits at the right end of
 * the Keys title.
 */
export function helpBlocks(version: string | null, scopes: ScopeHelp[] = []): Block[] {
  const keys = helpKeys('herdr')
  const heading = (id: string, text: string, aside?: string): Block => ({
    kind: 'heading',
    id,
    text,
    count: null,
    mark: null,
    buttons: [],
    isLabel: false,
    ...(aside === undefined ? {} : { aside }),
  })
  const scopeIdOf = (s: ScopeHelp) => `scope ${s.label}`
  const keyIdOf = (k: (typeof keys)[number]) => `key ${k.keys}`
  const markIdOf = (m: (typeof MARK_LEGEND)[number]) => `mark ${m.mark}`
  const keysColumn = { lines: [...keys.map(keyIdOf), ...MARK_LEGEND.map(markIdOf)], fitsNames: false }
  const sessionsColumn = { lines: scopes.map(scopeIdOf), fitsNames: true }
  type HelpColumn = NonNullable<StatusLine['helpColumn']>
  const line = (id: string, name: string, does: string, helpColumn: HelpColumn): Block => ({
    kind: 'status',
    id,
    depth: 0,
    mark: null,
    name,
    isBold: true,
    nameLevel: 'plain',
    stall: null,
    does,
    under: [],
    buttons: [],
    helpColumn,
  })

  return [
    heading('help keys', HELP_COPY.keys, version ?? undefined),
    ...keys.map(k => line(keyIdOf(k), k.keys, k.does, keysColumn)),
    ...(scopes.length === 0
      ? []
      : [
          heading('help sessions', 'Sessions'),
          ...scopes.map(s => line(scopeIdOf(s), s.label, s.shows, sessionsColumn)),
        ]),
    heading('help indicators', HELP_COPY.indicators),
    ...MARK_LEGEND.map((m): Block => ({
      kind: 'status',
      id: markIdOf(m),
      depth: 0,
      mark: { text: m.mark, tone: m.tone, isRunning: m.isRunning },
      name: '',
      isBold: false,
      nameLevel: 'plain',
      stall: null,
      does: m.words,
      under: [],
      buttons: [],
      helpColumn: keysColumn,
    })),
  ]
}
