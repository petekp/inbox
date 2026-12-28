import type { Child, DelegateState, SessionStatus } from '../../types'
import { childActive, childEnded, subjectTouched, withChild } from './status-children'
import type { HerdrAgent } from '../remote/herdr'
import { clipLabel } from './text'

/** How long a child's newer activity waits before it is saved again. The page shows ages in whole minutes. */
const ACTIVITY_SAVE_MS = 30_000

/** The longest name a child keeps. Each look cuts it to one line. */
const NAME_CHARS = 80

/** The child starts at `at`, named by the first line of `name`. */
export function childStarted(
  o: SessionStatus | null,
  { ref, kind, name }: Pick<Child, 'ref' | 'kind' | 'name'>,
  at: number,
  delegateState: DelegateState | null = null,
  isSameWork = false,
): SessionStatus {
  return withChild(
    o,
    { ref, kind, name: childName(name), startedAt: at, endedAt: null, lastActivityAt: at, delegateState },
    at,
    isSameWork,
  )
}

/** The child with `ref` takes the first line of `name` as its name. */
export function childRenamed(o: SessionStatus | null, ref: string, name: string): SessionStatus | null {
  const named = childName(name)
  const known = o?.children.find(c => c.ref === ref)
  if (!o || !known || known.name === named) return o

  return { ...o, children: o.children.map(c => (c === known ? { ...c, name: named } : c)) }
}

/** The first line of `text`, cut to `NAME_CHARS`. */
function childName(text: string): string {
  return clipLabel(text.trim().split('\n')[0] ?? '', NAME_CHARS)
}

/**
 * A delegate's Herdr name in words, split at each `-` and `_`, and where two or more lowercase letters meet a capital
 * and a lowercase letter, so `pdf-layout` reads "pdf layout" and `pdfLayout` reads "pdf Layout". Capitals stay as
 * written, so `macOS-port` reads "macOS port" and `iOSApp` stays as it is, as does `pdfx2`.
 */
export function nameInWords(name: string): string {
  const words = name
    .replace(/([a-z]{2,})(?=[A-Z][a-z])/g, '$1 ')
    .split(/[-_\s]+/)
    .filter(Boolean)

  return words.join(' ') || name
}

/**
 * The child with `ref` did something at `at`. Its saved time moves only once it is `ACTIVITY_SAVE_MS` old, so most of
 * a child's calls change nothing and a host writes nothing for them.
 */
export function childWorked(o: SessionStatus | null, ref: string, at: number): SessionStatus | null {
  const saved = o?.children.find(c => c.ref === ref)?.lastActivityAt ?? null
  const isSavedRecently = saved !== null && at - saved < ACTIVITY_SAVE_MS

  return isSavedRecently ? o : childActive(o, ref, at)
}

/** Every running child that `isEnded` names ended at `at`. */
function childrenEnded(o: SessionStatus | null, isEnded: (c: Child) => boolean, at: number): SessionStatus | null {
  const isEnding = (c: Child) => c.endedAt === null && isEnded(c)
  if (!o?.children.some(isEnding)) return o

  return { ...o, children: o.children.map(c => (isEnding(c) ? { ...c, endedAt: at } : c)) }
}

/** What a task notification says: the ids it names, and whether the task ended. */
type TaskNotice = { ids: string[]; hasEnded: boolean }

const TAG = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`)
const ENDED = new Set(['completed', 'failed', 'killed', 'stopped'])

/** Reads Claude Code's `<task-notification>` text. Null for any other prompt. */
export function taskNotice(text: string): TaskNotice | null {
  if (!text.includes('<task-notification>')) return null
  const ids = ['task-id', 'tool-use-id'].flatMap(tag => TAG(tag).exec(text)?.[1]?.trim() || [])
  if (ids.length === 0) return null
  const status = TAG('status').exec(text)?.[1]?.trim().toLowerCase() ?? ''

  return { ids, hasEnded: ENDED.has(status) }
}

/** The child a notice names ended, or did something, at `at`. */
export function noticeApplied(o: SessionStatus | null, notice: TaskNotice, at: number): SessionStatus | null {
  const ref = notice.ids.find(id => o?.children.some(c => c.ref === id))
  if (ref === undefined) return o

  return notice.hasEnded ? childEnded(o, ref, at) : childActive(o, ref, at)
}

/** One `herdr agent` command a session ran on a delegate. */
type DelegateStep = { name: string; isPrompt: boolean; isWait: boolean; isWaitForEnd: boolean; hasTimeLimit: boolean }

const HERDR = /(?:^|[;&|\n]\s*)herdr agent (start|prompt|wait) ([A-Za-z0-9_-]+)([^;&|\n]*)/g

/**
 * The delegates a shell command starts, prompts or waits on through Herdr. Each step means the delegate's turn runs.
 * A wait's end means the turn settled, except `--until working`, which waits only until it starts, and one with
 * `--timeout`, which can return while the turn still runs.
 */
export function delegateSteps(command: string): DelegateStep[] {
  return [...command.matchAll(HERDR)].map(([, verb, name, args]) => ({
    name: name!,
    isPrompt: verb === 'prompt',
    isWait: verb === 'wait',
    isWaitForEnd: verb === 'wait' && !/--until working/.test(args ?? ''),
    hasTimeLimit: /--timeout\b/.test(args ?? ''),
  }))
}

export const delegateRef = (name: string) => `herdr:${name}`

/**
 * The delegate a step names runs from `at`. A delegate prompted again keeps its id and name, and a new run starts its age
 * over. `withChild` says when a new run keeps its link. A delegate is named by its Herdr name in words until Herdr shows its focus, and one saved under its
 * bare Herdr name takes the words when it runs again. A prompt shows it working, so it can read finished once Herdr
 * shows it ready.
 */
function delegateRunning(o: SessionStatus | null, step: DelegateStep, at: number): SessionStatus | null {
  const ref = delegateRef(step.name)
  const known = o?.children.find(c => c.ref === ref)
  const isRunning = known !== undefined && known.endedAt === null
  if (!isRunning)
    return childStarted(
      o,
      { ref, kind: 'delegate', name: known && known.name !== step.name ? known.name : nameInWords(step.name) },
      at,
      step.isPrompt ? 'working' : null,
      step.isWait,
    )
  const active = childActive(o, ref, at)

  return step.isPrompt ? delegateStateSet(active, ref, 'working') : active
}

function delegateStateSet(o: SessionStatus | null, ref: string, delegateState: DelegateState): SessionStatus | null {
  if (!o?.children.some(c => c.ref === ref && c.delegateState !== delegateState)) return o

  return { ...o, children: o.children.map(c => (c.ref === ref ? { ...c, delegateState } : c)) }
}

/** Every delegate `command` starts, prompts or waits on runs from `at`, as the command starts. */
export function delegatesStarted(o: SessionStatus | null, command: string, at: number): SessionStatus | null {
  return delegateSteps(command).reduce((x, step) => delegateRunning(x, step, at), o)
}

/**
 * Every delegate `command` waits on until its turn settles ended at `at`, once the command returned. After a wait with
 * a time limit, Herdr's next listing says whether the delegate still runs.
 */
export function delegateWaitsEnded(o: SessionStatus | null, command: string, at: number): SessionStatus | null {
  return delegateSteps(command)
    .filter(step => step.isWaitForEnd && !step.hasTimeLimit)
    .reduce((x, step) => childEnded(x, delegateRef(step.name), at), o)
}

/**
 * Whether `command` waits for a delegate's turn to end, which can take a long time. A host notes such a command's
 * delegates as it starts, so they show during the wait. It notes any other delegate command's delegates once the
 * command ran.
 */
export function waitsOnDelegate(command: string): boolean {
  return delegateSteps(command).some(step => step.isWaitForEnd)
}

/** What a delegate command changes once it ran: a wait with no time limit ends the delegates it waited on, and any other command starts its delegates. */
export function delegatesRan(o: SessionStatus | null, command: string, at: number): SessionStatus | null {
  return waitsOnDelegate(command) ? delegateWaitsEnded(o, command, at) : delegatesStarted(o, command, at)
}

/**
 * Undoes what `delegatesStarted` noted at `at` for a command that never ran. Each row it started, or started again, goes
 * back to its row in `before`, or goes away when `before` has none. A delegate that was already running keeps its row.
 */
export function delegatesTakenBack(
  o: SessionStatus | null,
  command: string,
  before: SessionStatus | null,
  at: number,
): SessionStatus | null {
  return delegateRowsTakenBack(o, delegateRefs(command), before?.children ?? [], at)
}

/** The refs of the delegates `command` starts, prompts or waits on. */
export function delegateRefs(command: string): Set<string> {
  return new Set(delegateSteps(command).map(step => delegateRef(step.name)))
}

/** `delegatesTakenBack` for the rows of `refs` alone, with `before` the rows as they were before the command. */
export function delegateRowsTakenBack(
  o: SessionStatus | null,
  refs: ReadonlySet<string>,
  before: readonly Child[],
  at: number,
): SessionStatus | null {
  const isStartedByCommand = (c: Child) => refs.has(c.ref) && c.startedAt === at
  if (!o?.children.some(isStartedByCommand)) return o
  const children = o.children.flatMap(c => {
    if (!isStartedByCommand(c)) return [c]
    const was = before.find(x => x.ref === c.ref)

    return was ? [was] : []
  })

  return { ...o, children }
}

/** Herdr shows a prompted agent working within 5 seconds. A delegate prompted closer than this to a check waits for the next one. */
const HERDR_PROMPT_SETTLE_MS = 15_000

/**
 * Whether Herdr has something to say about a delegate, so a host asks it only then: one runs, or one finished, whose own
 * inbox can still come to wait on the person or stop waiting.
 */
export function hasDelegateToFollow(o: SessionStatus | null): boolean {
  return o?.children.some(c => c.kind === 'delegate' && (c.endedAt === null || c.delegateState === 'finished')) ?? false
}

/**
 * Each running delegate after Herdr's `agents`, read at `at`, by agent name. A delegate whose session publishes a focus
 * takes it as its name. A delegate Herdr shows working or blocked takes that state. One Herdr shows ready, or no longer
 * lists, ended then. One that is ready after it worked finished, and its subject changed then, so the subject counts
 * as unseen again. A finished one keeps whether its own inbox says that nothing needs the person. Herdr's `unknown` changes nothing. An agent that is a child of the session and works or blocks,
 * with no running delegate under its name, starts one.
 */
export function delegatesSettled(
  o: SessionStatus | null,
  agents: ReadonlyMap<string, HerdrAgent>,
  at: number,
): SessionStatus | null {
  return delegatesListed(delegatesEnded(o, agents, at), agents, at)
}

const isShownWorking = (status: HerdrAgent['status'] | undefined) => status === 'working' || status === 'blocked'

/** Finished delegate `c` with what `agent`'s inbox says now. One that works again, or waits at a dialog, is not settled. */
function withNeeds(c: Child, agent: HerdrAgent): Child {
  const nothingNeeded = isShownWorking(agent.status) ? null : (agent.nothingNeeded ?? null)
  const isSame = c.nothingNeeded !== undefined && c.nothingNeeded?.until === nothingNeeded?.until

  return isSame ? c : { ...c, nothingNeeded }
}

function delegatesEnded(
  o: SessionStatus | null,
  agents: ReadonlyMap<string, HerdrAgent>,
  at: number,
): SessionStatus | null {
  if (!o) return o
  const byRef = new Map([...agents].map(([name, agent]) => [delegateRef(name), agent]))
  const settled = (running: Child): Child => {
    if (running.kind !== 'delegate') return running
    const agent = byRef.get(running.ref)
    if (running.endedAt !== null)
      return agent && running.delegateState === 'finished' ? withNeeds(running, agent) : running
    const status = agent?.status
    const focus = agent?.focus ? childName(agent.focus) : null
    const note = agent?.note ? childName(agent.note) : null
    const isRenamed = focus !== null && focus !== running.name
    const isNoted = note !== null && note !== running.summary
    const c =
      isRenamed || isNoted ? { ...running, name: focus ?? running.name, summary: note ?? running.summary } : running
    if (status === 'working' || status === 'blocked')
      return c.delegateState === status ? c : { ...c, delegateState: status }
    const isSettling = at - (c.lastActivityAt ?? c.startedAt) < HERDR_PROMPT_SETTLE_MS
    if (status === 'unknown' || isSettling) return c

    const isReady = status === 'idle' || status === 'done'
    const hasFinished = isReady && c.delegateState !== null

    const ended = { ...c, endedAt: at, delegateState: hasFinished ? ('finished' as const) : c.delegateState }

    return agent && hasFinished ? withNeeds(ended, agent) : ended
  }
  const children = o.children.map(settled)
  if (children.every((c, n) => c === o.children[n])) return o
  const finished = children.filter(
    (c, n) => c.delegateState === 'finished' && o.children[n]!.delegateState !== 'finished',
  )

  return finished.reduce((x, c) => subjectTouched(x, c.subjectId, at), { ...o, children })
}

/** Starts a delegate for each child agent that works or blocks and has no running delegate under its name. */
function delegatesListed(
  o: SessionStatus | null,
  agents: ReadonlyMap<string, HerdrAgent>,
  at: number,
): SessionStatus | null {
  return [...agents].reduce((x, [name, agent]) => {
    const ref = delegateRef(name)
    const isRunning = x?.children.some(c => c.ref === ref && c.endedAt === null) ?? false
    if (!agent.isChild || !isShownWorking(agent.status) || isRunning) return x

    return childStarted(x, { ref, kind: 'delegate', name: nameInWords(name) }, at, agent.status as DelegateState)
  }, o)
}

/**
 * Keeps a long-lived host, the mod or omp, from reading its saved session for every call a child makes. Answers true
 * when a child's activity at `at` is worth a read: the first since the host started, or `ACTIVITY_SAVE_MS` after the
 * last one it let through. Codex runs each hook in its own process, which keeps nothing between calls, so it relies on
 * `childWorked` alone.
 */
export function activityGate(): (ref: Child['ref'], at: number) => boolean {
  return onceEvery(ACTIVITY_SAVE_MS)
}

/** Answers true for a key at `at` when it is the key's first ask, or `ms` after the last one it let through. */
export function onceEvery(ms: number): (key: string, at: number) => boolean {
  const passed = new Map<string, number>()

  return (key, at) => {
    const last = passed.get(key)
    if (last !== undefined && at - last < ms) return false
    for (const [ref, time] of passed) {
      if (at - time < ms) break
      passed.delete(ref)
    }
    passed.delete(key)
    passed.set(key, at)

    return true
  }
}

/** Every running child but a delegate ended at `at`: a reload cut off the subagents and tasks the session ran. */
export function childrenCutOff(o: SessionStatus | null, at: number): SessionStatus | null {
  return childrenEnded(o, c => c.kind !== 'delegate', at)
}

/** Every running subagent the host no longer lists ended at `at`. */
export function subagentsSettled(
  o: SessionStatus | null,
  listed: ReadonlySet<string>,
  at: number,
): SessionStatus | null {
  return childrenEnded(o, c => c.kind === 'subagent' && !listed.has(c.ref), at)
}
