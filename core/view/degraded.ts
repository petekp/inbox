import { AGENT_NAMES } from '../domain/client-features'
import { sessionDisplayName, type SessionKey, type SessionSummary } from '../domain/session-tree'
import { clipLabel } from '../domain/text'

/**
 * Why a look cannot use a session's file. `too-large`: over the size Herdr reads. `newer`: in a format from a newer
 * inbox. `damaged`: its content is not a session. `read-failed`: reading it failed for another reason. `unsupported`:
 * no look reads it from this computer.
 */
export type UnreadableCause = 'too-large' | 'newer' | 'damaged' | 'read-failed' | 'unsupported'

/**
 * Why a scoped look cannot read a listed session even though its host answered. `missing`: no published file was found
 * once the new-session grace window passed or after a prior read. `no-identity`: no valid `inbox.session` label.
 * `unverified-agent`: foreground process does not match the reported agent. `unsupported-agent`: agent not supported
 * yet. `unsupported-host`: remote host needs its own Inbox connection.
 */
export type ScopedUnavailableCause =
  'missing' | 'no-identity' | 'unverified-agent' | 'unsupported-agent' | 'unsupported-host'

/**
 * A source whose sessions the view may show out of date. `unreachable`: its host does not answer. Any other cause: the
 * host answers, but the look cannot use a session's file or read that session. `why` is the technical reason, which no
 * look draws.
 */
export type DegradedSource = {
  provider: string
  host: string
  cause: 'unreachable' | UnreadableCause | ScopedUnavailableCause
  why: string
  since: number
  affectedSessionKeys: SessionKey[]
}

/** A degraded source as a view holds it, with the sessions in its scope that the source affects. */
export type ScopedDegradedSource = DegradedSource & { sessions: { name: string; agent: string }[] }

const OWN_INBOX_AGENTS: readonly string[] = [AGENT_NAMES['claude-code'], AGENT_NAMES.omp]

/** Whether `/inbox here` opens the agent's own inbox in its terminal. The Codex CLI and Antigravity have none there. */
export const opensOwnInbox = (agent: string | null): boolean => agent !== null && OWN_INBOX_AGENTS.includes(agent)

/** What a person types in Claude Code's or omp's terminal to open that agent's own inbox. */
export const OPEN_HERE_COMMAND = '/inbox here'

export const HERDR_SIZE_TEXT = 'Herdr can only read files up to 1\u00a0MB'
export const TRIMMED_NOTE = 'This session is too large to show in full, so its older closed items are left out.'
export const WINDOWS_TEXT = 'Reading an inbox on a Windows machine from another machine is not supported yet.'
export const UPDATE_PANEL_TEXT = 'Update the inbox on this computer, then start an agent in Herdr to update this panel.'

const NAMES_SHOWN = 3
const NAME_MAX = 40

function namesText(names: readonly string[]): string {
  const quoted = names.map(name => `"${clipLabel(name, NAME_MAX)}"`)
  const shown = quoted.length > NAMES_SHOWN ? quoted.slice(0, NAMES_SHOWN - 1) : quoted
  const hidden = quoted.length - shown.length
  const parts = hidden > 0 ? [...shown, `${hidden} more`] : shown
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.join('')
}

function openThereText(isOne: boolean, canOpen: boolean): string {
  if (canOpen)
    return isOne
      ? `In its terminal, type "${OPEN_HERE_COMMAND}" to open it there.`
      : `In each terminal, type "${OPEN_HERE_COMMAND}" to open it there.`
  return isOne ? 'To see what its agent needs, read its terminal.' : 'To see what each agent needs, read its terminal.'
}

type NoticeText = { lead: string; body: string }

/** A notice, with an `id` that stays the same while its cause and its step do, whichever sessions it names. */
type Notice = NoticeText & { id: string }

type NoticeSurface = 'herdr' | 'exact'

const MAY_MISS_ROWS = 'This page may be missing its latest rows.'
const EXACT_SIZE_TEXT = 'Inbox only reads session files up to 1\u00a0MB'
const UPDATE_HELPER_TEXT = 'Update and restart the Inbox helper on your Mac.'

const UNREADABLE_NOTICES: Record<
  UnreadableCause,
  (o: { names: string; isOne: boolean; canOpen: boolean; surface: NoticeSurface }) => NoticeText
> = {
  newer: ({ names, isOne, surface }) =>
    surface === 'exact'
      ? {
          lead: `The Inbox helper on your Mac is too old to read the ${isOne ? 'inbox' : 'inboxes'} for ${names}.`,
          body: `${MAY_MISS_ROWS} ${UPDATE_HELPER_TEXT}`,
        }
      : {
          lead: `This panel is too old to read the ${isOne ? 'inbox' : 'inboxes'} for ${names}.`,
          body: `${MAY_MISS_ROWS} ${UPDATE_PANEL_TEXT}`,
        },
  'too-large': ({ names, isOne, canOpen, surface }) => ({
    lead: isOne
      ? `The inbox for ${names} is too large to show here.`
      : `The inboxes for ${names} are too large to show here.`,
    body: `${surface === 'exact' ? EXACT_SIZE_TEXT : HERDR_SIZE_TEXT}, so this page may be missing its latest rows. ${openThereText(isOne, canOpen)}`,
  }),
  damaged: ({ names, isOne }) => ({
    lead: isOne ? `The inbox file for ${names} is damaged.` : `The inbox files for ${names} are damaged.`,
    body: `${MAY_MISS_ROWS} ${
      isOne
        ? 'Send its agent a message, and it writes a new file after it replies.'
        : 'Send each agent a message, and it writes a new file after it replies.'
    }`,
  }),
  'read-failed': ({ names, isOne, canOpen, surface }) => ({
    lead:
      surface === 'exact'
        ? `Couldn't read the ${isOne ? 'inbox' : 'inboxes'} for ${names}.`
        : `Herdr couldn't read the ${isOne ? 'inbox' : 'inboxes'} for ${names}.`,
    body: `${MAY_MISS_ROWS} It keeps trying. ${openThereText(isOne, canOpen)}`,
  }),
  unsupported: ({ names, isOne, canOpen, surface }) => ({
    lead:
      surface === 'exact'
        ? `Can't read the ${isOne ? 'inbox' : 'inboxes'} for ${names} from this Mac.`
        : `Herdr can't read the ${isOne ? 'inbox' : 'inboxes'} for ${names} from this computer.`,
    body: `${WINDOWS_TEXT} ${openThereText(isOne, canOpen)}`,
  }),
}

const SCOPED_UNAVAILABLE_NOTICES: Record<
  ScopedUnavailableCause,
  (o: { names: string; isOne: boolean; canOpen: boolean; surface: NoticeSurface }) => NoticeText
> = {
  missing: ({ names, isOne, canOpen }) => ({
    lead: isOne ? `No inbox file was found for ${names}.` : `No inbox files were found for ${names}.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`,
  }),
  'no-identity': ({ names, isOne, canOpen }) => ({
    lead: isOne
      ? `${names} hasn't published a valid Inbox identity.`
      : `${names} haven't published valid Inbox identities.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`,
  }),
  'unverified-agent': ({ names, isOne, canOpen }) => ({
    lead: isOne
      ? `Couldn't verify that the agent in ${names} is running.`
      : `Couldn't verify that the agents in ${names} are running.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`,
  }),
  'unsupported-agent': ({ names, isOne }) => ({
    lead: isOne
      ? `${names} runs an agent that Inbox doesn't support yet.`
      : `${names} run agents that Inbox doesn't support yet.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, false)}`,
  }),
  'unsupported-host': ({ names, isOne, canOpen }) => ({
    lead: isOne
      ? `Can't read the inbox for ${names} on this remote host.`
      : `Can't read the inboxes for ${names} on this remote host.`,
    body: `This remote host needs its own Inbox connection. ${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`,
  }),
}

type NonUnreachableCause = UnreadableCause | ScopedUnavailableCause

const ALL_NOTICES: Record<
  NonUnreachableCause,
  (o: { names: string; isOne: boolean; canOpen: boolean; surface: NoticeSurface }) => NoticeText
> = {
  ...UNREADABLE_NOTICES,
  ...SCOPED_UNAVAILABLE_NOTICES,
}

const CAUSES = Object.keys(ALL_NOTICES) as NonUnreachableCause[]

/** Plain reason text for a single unreadable session, safe to display without leaking host paths. */
export function unreadableSummaryText(cause: UnreadableCause, agent: string, surface: NoticeSurface = 'exact'): string {
  const canOpen = opensOwnInbox(agent)
  switch (cause) {
    case 'newer':
      return surface === 'exact'
        ? `The Inbox helper on your Mac is too old to read this session. ${UPDATE_HELPER_TEXT}`
        : `This panel is too old to read this session. ${UPDATE_PANEL_TEXT}`
    case 'too-large':
      return `This inbox is too large to show here. ${surface === 'exact' ? EXACT_SIZE_TEXT : HERDR_SIZE_TEXT}. ${openThereText(true, canOpen)}`
    case 'damaged':
      return 'This session’s inbox file is damaged. Send its agent a message, and it writes a new file after it replies.'
    case 'read-failed':
      return `${surface === 'exact' ? "Couldn't" : "Herdr couldn't"} read this session’s inbox file. ${openThereText(true, canOpen)}`
    case 'unsupported':
      return `${WINDOWS_TEXT} ${openThereText(true, canOpen)}`
  }
}

/**
 * What a degraded view says it cannot show, one notice for each cause, and what the person can do about it. The machines
 * that do not answer share the first one. Sessions share a cause's notice when the same step opens their inbox.
 */
export function degradedNotices(sources: readonly ScopedDegradedSource[], surface: NoticeSurface = 'herdr'): Notice[] {
  const hosts = [...new Set(sources.flatMap(d => (d.cause === 'unreachable' ? [d.host] : [])))]
  const unreachable: Notice[] =
    hosts.length === 0
      ? []
      : [
          {
            id: 'unreachable',
            lead: `Can't reach ${hosts.join(', ')}.`,
            body: 'This page shows what the sessions there last published. It keeps trying.',
          },
        ]

  const unreadable = CAUSES.flatMap(cause => {
    const sessions = sources.flatMap(d => (d.cause === cause ? d.sessions : []))
    const hasOneStep = cause === 'newer' || cause === 'damaged' || cause === 'unsupported-agent'
    const byStep = hasOneStep
      ? [sessions]
      : [sessions.filter(s => opensOwnInbox(s.agent)), sessions.filter(s => !opensOwnInbox(s.agent))]
    return byStep.flatMap(([first, ...rest]) => {
      if (first === undefined) return []
      const names = namesText([first, ...rest].map(s => s.name))
      const canOpen = opensOwnInbox(first.agent)
      const id = hasOneStep ? cause : `${cause}-${canOpen ? 'own-inbox' : 'terminal'}`
      return [{ id, ...ALL_NOTICES[cause]({ names, isOne: rest.length === 0, canOpen, surface }) }]
    })
  })
  return [...unreachable, ...unreadable]
}

/** The sources that affect the view, one for each provider, host and cause, with the sessions in scope each affects. */
export function consolidateDegraded(
  explicit: readonly DegradedSource[],
  scopedSummaries: readonly SessionSummary[],
): ScopedDegradedSource[] {
  type Source = Omit<DegradedSource, 'affectedSessionKeys'> & { keys: Set<SessionKey> }
  const bySource = new Map<string, Source>()
  const add = (d: Omit<DegradedSource, 'affectedSessionKeys'>, keys: readonly SessionKey[]) => {
    const { provider, host, cause, why, since } = d
    const id = `${provider}\0${host}\0${cause}`
    const prev = bySource.get(id)
    if (!prev) {
      bySource.set(id, { provider, host, cause, why, since, keys: new Set(keys) })
      return
    }
    if (why && !prev.why) prev.why = why
    if (since > 0 && (prev.since === 0 || since < prev.since)) prev.since = since
    for (const k of keys) prev.keys.add(k)
  }

  for (const d of explicit) add(d, d.affectedSessionKeys)
  for (const s of scopedSummaries) {
    if (s.state !== 'unreachable') continue
    const why = s.unreachableWhy ?? 'Host is unreachable.'
    add({ provider: s.provider, host: s.host, cause: 'unreachable', why, since: s.unreachableSince ?? s.writtenAt }, [
      s.sessionKey,
    ])
  }

  return [...bySource.values()]
    .map(d => ({
      provider: d.provider,
      host: d.host,
      cause: d.cause,
      why: d.why,
      since: d.since,
      affectedSessionKeys: [...d.keys].sort(),
      sessions: scopedSummaries
        .filter(s => d.keys.has(s.sessionKey))
        .map(s => ({ name: sessionDisplayName(s.name), agent: s.agent })),
    }))
    .sort(
      (a, b) => a.host.localeCompare(b.host) || a.provider.localeCompare(b.provider) || a.cause.localeCompare(b.cause),
    )
}
