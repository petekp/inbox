import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import type { Timer } from 'claude-code'
import type { Dialog, Session, SessionStatus } from '../../types'
import type { Run } from '../../core/domain/gh'
import {
  CLEARED_TOKENS,
  delegatesInHerdr,
  herdrCheckGate,
  HERDR_CHECK_MS,
  herdrReporter,
  herdrTarget,
  herdrTokens,
  pressFolder,
} from '../../core/remote/herdr'
import type { HerdrAgent, HerdrTarget } from '../../core/remote/herdr'
import type { EnvelopeSource } from '../../core/remote/herdr-envelope'
import { PRESS_LABEL } from '../../core/remote/herdr-labels'
import {
  followPresses,
  isPublishedHere,
  PRESS_POLL_MS,
  pressDrainer,
  publishedSession,
  unpublishSession,
} from '../../core/remote/herdr-app'
import type { ApplyPress, PressFiles, PublishFiles } from '../../core/remote/herdr-app'
import { isNotTakingPresses } from '../../core/remote/press-reads'
import { hasHerdrMod, herdrPanelOpener, noHerdrModText } from '../../core/remote/herdr-open'
import type { HerdrOpened } from '../../core/remote/herdr-open'
import type { ModFiles } from '../../core/remote/herdr-install'
import { answerHerdrAsk, answeringOf, askHerdrAgain, herdrAskOf, isHerdrAskOpen } from '../../core/remote/herdr-ask'
import type { HerdrAsk } from '../../core/remote/herdr-ask'
import { startInHerdrApp } from '../../core/remote/herdr-start'
import type { SweepFiles } from '../../core/remote/herdr-sweep'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { mod } from './mod-state'
import { sessionView } from '../../core/view/session-view'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { NO_HOLDS } from '../../core/view/timing'
import { SETTLED_MS } from '../../core/view/timing'

/** The drawn conversation, as a report reads it when its turn comes. `root` is the folder its opens resolve against. */
type DrawnForHerdr = {
  remoteHistoryAfter?: number
  receipts?: EnvelopeSource['receipts']
  viewers?: EnvelopeSource['viewers']
  id: string
  root: string
  session: Session
  dialogs: readonly Dialog[]
  isUnread: boolean
  isSendHeld: boolean
  pressesReadAt?: number
}

/**
 * The engine calls the mod's Herdr code needs. `env` reads `HERDR_PANE_ID`, `HC_TERMINAL_ID`, `HERDR_APP_HOME`,
 * `HOME`, `INBOX_PARENT` and `INBOX_ROLE`, in that order, because the engine takes only a literal name. `stat` follows a link and says whether the
 * path is one. `spawn` streams a command's output, and the stream's `return` ends the command. `pluginRoot` is the
 * mod's install folder, which holds the Herdr mod at `herdr/mods/inbox`.
 */
export type HerdrCalls = {
  run: Run
  env: () => Promise<readonly (string | undefined)[]>
  write: (path: string, text: string) => Promise<void>
  read: (path: string) => Promise<string>
  list: (folder: string) => Promise<readonly { name: string; kind: string }[]>
  stat: (path: string) => Promise<{ kind: 'file' | 'dir' | 'other'; isLink: boolean }>
  spawn: (argv: string[], options: { cwd: string }) => AsyncIterator<{ text: string }, unknown>
  now: () => Promise<number>
  after: (ms: number, fn: () => void) => void
  every: (ms: number, fn: () => void) => Timer
  log: (text: string) => void
  pluginRoot: string
}

const FILE_TIMEOUT_MS = 5000

/** The `session.end` reasons that end the process. `clear` and `resume` go on in it under another conversation. */
const EXIT_REASONS: ReadonlySet<string> = new Set(['logout', 'prompt_input_exit', 'other'])

export const isExitReason = (reason: string) => EXIT_REASONS.has(reason)

/** Set once the process is exiting, so a report already running does not publish the session again. */
let isExiting = false

let logReport: (text: string) => void = () => undefined
const reportToHerdr = herdrReporter(text => logReport(text))
const isHerdrCheckDue = herdrCheckGate()

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The engine has no call that moves or removes a file, so those run `mv` and `rm`. A `mv` whose file is gone fails. */
function herdrFiles(calls: HerdrCalls): PublishFiles & PressFiles & ModFiles & SweepFiles {
  const runOrThrow = async (argv: string[]) => {
    const r = await calls.run(argv, { cwd: '/', timeoutMs: FILE_TIMEOUT_MS })
    if (r.code !== 0) throw new Error(`${argv[0]} exited ${r.code}: ${r.stderr.trim()}`)
  }

  return {
    write: calls.write,
    read: calls.read,
    list: folder =>
      calls.list(folder).then(
        found => found.filter(e => e.kind === 'file' || e.kind === 'dir').map(e => e.name),
        async (err: unknown) => {
          const isGone = (await calls.stat(folder).catch(() => null)) === null
          throw isGone ? Object.assign(new Error(`${folder} is gone`), { code: 'ENOENT' }) : err
        },
      ),
    move: (from, to) => runOrThrow(['mv', '-f', '--', from, to]),
    remove: path => runOrThrow(['rm', '-f', '--', path]),
    removeFolder: path => runOrThrow(['rm', '-rf', '--', path]),
    makeFolder: path => runOrThrow(['mkdir', '-p', '--', path]),
    kind: path =>
      calls.stat(path).then(
        s => (s.isLink ? 'link' : s.kind === 'dir' ? 'folder' : s.kind),
        () => null,
      ),
  }
}

const openCalls = (calls: HerdrCalls) => ({
  run: calls.run,
  isFile: (path: string) => calls.stat(path).then(s => s.kind === 'file'),
})

/**
 * The Herdr app terminal the mod runs in, once `targetOf` has read the environment, with whether its app home holds the
 * inbox mod. Null outside an app terminal. `targetOf` runs at turn-on and on every publish, so a press can tell at once
 * whether the Herdr look can open.
 */
let appTerminal: { target: Extract<HerdrTarget, { kind: 'terminal' }>; hasMod: boolean } | null | undefined
let home: string | undefined
const openHerdrPanel = herdrPanelOpener()

export async function currentTarget(calls: HerdrCalls) {
  const [HERDR_PANE_ID, HC_TERMINAL_ID, HERDR_APP_HOME, HOME] = await calls.env()

  return { target: herdrTarget({ HERDR_PANE_ID, HC_TERMINAL_ID, HERDR_APP_HOME, HOME }), HOME }
}

async function targetOf(calls: HerdrCalls) {
  const { target, HOME } = await currentTarget(calls)
  home = HOME
  appTerminal =
    target?.kind === 'terminal' ? { target, hasMod: await hasHerdrMod(openCalls(calls).isFile, target) } : null

  return target
}

/**
 * In a Herdr app terminal, opens the Herdr look as `herdrPanelOpener` says, and logs why when it does not show. It
 * returns null outside an app terminal, or before the mod has read its environment, and the result itself when the app
 * home has no inbox mod, so in both cases the mod's own open keeps its first await.
 */
export function openInHerdr(calls: HerdrCalls): Promise<HerdrOpened> | HerdrOpened | null {
  if (!appTerminal) return null
  const logged = (opened: HerdrOpened) => {
    if (!opened.isShown) calls.log(opened.text)
    return opened
  }
  if (!appTerminal.hasMod) return logged({ isShown: false, text: noHerdrModText(appTerminal.target) })

  return openHerdrPanel(openCalls(calls), appTerminal.target).then(logged)
}

/**
 * `openInHerdr` for `/inbox`, which can wait before its pane opens. It first reads again whether the app home holds the
 * inbox mod, so a mod another session or app installed since the last read opens.
 */
export async function openInHerdrAfterModCheck(calls: HerdrCalls): Promise<HerdrOpened | null> {
  await readHasMod(calls)

  return openInHerdr(calls)
}

/**
 * In a Herdr app terminal, keeps the inbox's mod in the app current with the one this install holds, and removes the
 * published sessions no live terminal can show, as `startInHerdrApp` says. The mod runs it as it turns on. A failed
 * install or update shows as a banner until the next turn-on, and `redraw` runs when that banner changes.
 */
export async function startInHerdr(calls: HerdrCalls, redraw: () => unknown): Promise<void> {
  askHost = { calls, redraw }
  const target = await targetOf(calls)
  if (target?.kind !== 'terminal') return
  const result = await startInHerdrApp(
    calls.run,
    herdrFiles(calls),
    target,
    bundledMod(calls),
    await calls.now(),
    calls.log,
  )
  const failure = result?.is === 'failed' ? result.text : null
  if (failure !== mod.herdrModFailure) {
    mod.herdrModFailure = failure
    redraw()
  }
  if (result?.is === 'ask' && target.appHome) showAsk(herdrAskOf(target.appHome, home, null))
  await readHasMod(calls)
}

const bundledMod = (calls: HerdrCalls) => `${calls.pluginRoot}/herdr/mods/inbox`

/** The calls the install question runs its presses with, and the pane's redraw, from the turn-on. */
let askHost: { calls: HerdrCalls; redraw: () => unknown } | null = null
let askCheck: Timer | null = null

/**
 * Shows the install question in `ask` and redraws the pane. While it asks, it checks every `PRESS_POLL_MS` whether
 * another session answered it, and an answer's result leaves after `SETTLED_MS`.
 */
function showAsk(ask: HerdrAsk | null) {
  mod.herdrAsk = ask
  askCheck?.cancel()
  askCheck = null
  if (!askHost) return
  const { calls, redraw } = askHost
  const isShown = () => mod.herdrAsk === ask
  if (ask?.is === 'asking') {
    const files = herdrFiles(calls)
    askCheck = calls.every(PRESS_POLL_MS, () => {
      void isHerdrAskOpen(files, ask).then(async isOpen => {
        if (isOpen || !isShown()) return
        await readHasMod(calls)
        if (isShown()) showAsk(null)
      })
    })
  }
  if (ask?.is === 'answered') calls.after(SETTLED_MS, () => isShown() && showAsk(null))
  redraw()
}

/** Answers the install question with Install or Don't install, and shows the result on its banner. */
export async function pressHerdrAsk(isYes: boolean): Promise<void> {
  const ask = mod.herdrAsk
  if (!askHost || ask?.is !== 'asking') return
  const { calls } = askHost
  showAsk(answeringOf(ask, isYes))
  const now = await calls.now()
  const answered = await answerHerdrAsk(herdrFiles(calls), ask, bundledMod(calls), isYes, now, 'Run /inbox herdr')
  mod.herdrModFailure = answered.failure
  showAsk(answered.ask)
  await readHasMod(calls)
}

/** Reads again whether the app home holds the inbox mod, since another session or app may have installed it. */
async function readHasMod(calls: HerdrCalls) {
  if (appTerminal) appTerminal.hasMod = await hasHerdrMod(openCalls(calls).isFile, appTerminal.target)
}

/** For `/inbox herdr`: shows the install question again with `show`, even after a no, or says why it cannot. */
export async function askHerdrModAgain(calls: HerdrCalls, show: () => Promise<unknown>): Promise<string> {
  const target = await targetOf(calls)
  const appHome = target?.kind === 'terminal' ? (target.appHome ?? null) : null
  const ask = await askHerdrAgain(herdrFiles(calls), appHome, home)
  if (typeof ask === 'string') return ask
  askHost ??= { calls, redraw: () => undefined }
  showAsk(ask)
  await show()

  return 'Showing the question about the inbox mod for Herdr in the inbox.'
}

/**
 * Reports the drawn conversation to the Herdr pane or app terminal the session runs in. In an app terminal, each
 * report's turn first publishes the session for the Herdr look, so the files land in the order of the changes. The
 * labels name the session only once its file is written. With `endingId`, the report removes that conversation's file
 * while it clears every token and label. With `isExit` too, the process is about to exit, so the report does not wait for
 * a send already running and no later report publishes the session again.
 */
export async function publishToHerdr(
  calls: HerdrCalls,
  endingId: string | null,
  drawn: () => Promise<DrawnForHerdr>,
  isExit = false,
): Promise<boolean> {
  const files = herdrFiles(calls)
  const logFailure = (err: unknown) => calls.log(`Herdr publish failed: ${message(err)}`)
  logReport = calls.log
  if (isExit) isExiting = true
  let removal: Promise<unknown> = Promise.resolve()

  const isTaken = await reportToHerdr(
    calls.run,
    async () => {
      if (endingId !== null) {
        const { target } = await currentTarget(calls)
        if (!target) return null
        const appHome = target.kind === 'terminal' ? target.appHome : null
        if (appHome) removal = unpublishSession(files, appHome, endingId).catch(logFailure)

        return { target, tokens: CLEARED_TOKENS, session: null }
      }
      const target = await targetOf(calls)
      if (!target) return null
      const appHome = target.kind === 'terminal' ? target.appHome : null
      const [
        { id, root, session, dialogs, isUnread, isSendHeld, receipts, viewers, remoteHistoryAfter, ...read },
        now,
      ] = await Promise.all([drawn(), calls.now()])
      if (isExiting) return null
      const isPublished =
        target.kind === 'terminal' &&
        (await publishedSession(
          files,
          appHome,
          {
            receipts,
            viewers,
            remoteProtocol: 2,
            remoteActions: REMOTE_ACTIONS,
            remoteHistoryAfter,
            host: 'claude-code',
            agent: CLAUDE_CODE.agent,
            sessionId: id,
            terminal: target.terminal,
            writtenAt: now,
            projectFolder: root,
            isFetchingPrs: session.prViews.isFetching,
            isReadFailed: isUnread,
            isSendHeld,
            isNotTakingPresses: isNotTakingPresses(read.pressesReadAt, now),
            ...(dialogs[0] && { openDialog: dialogs[0].kind, openDialogText: dialogs[0].text }),
            ...(mod.version ? { version: mod.version, isNextBuild: mod.isNextBuild } : {}),
          },
          session,
          calls.log,
        ))
      if (isExiting) {
        if (appHome) await unpublishSession(files, appHome, id).catch(logFailure)

        return null
      }
      const view = sessionView(session, now, SETTLED_MS, NO_HOLDS, {}, false, {
        ...NO_SYNC_INPUTS,
        isReadFailed: isUnread,
      })
      const tokens = herdrTokens(session.ledger, session.stop, view, dialogs)

      return { target, tokens, session: isPublished ? id : null }
    },
    calls.after,
    isExit,
  )
  await removal

  return isTaken
}

/** The value of `inbox.press` in one line of `hc events` output about `terminal`, or null when the line has none. */
function wakeLabelIn(line: string, terminal: string): string | null {
  try {
    const event = JSON.parse(line) as { params?: { type?: string; terminal?: string; data?: { labels?: unknown } } }
    const params = event.params
    const labels = params?.type === 'labels' && params.terminal === terminal ? params.data?.labels : null
    const value = labels && typeof labels === 'object' ? (labels as Record<string, unknown>)[PRESS_LABEL] : null

    return typeof value === 'string' && value ? value : null
  } catch {
    return null
  }
}

/**
 * In a Herdr app terminal, applies the presses the Herdr look writes for the conversation `sessionId` names, while its
 * published file names this terminal. After writing a press file, the look sets the `inbox.press` label on the
 * terminal. The mod follows the terminal's label changes with `hc events`, and reads the press folder at once, when
 * `hc events` first prints, when the label changes, and every `PRESS_POLL_MS`, in case it missed one. Before the mod
 * has a conversation, as when the engine gives no session id at a reload's start, it reads no folder. `read` runs
 * after each read. Resolves with how to stop. Outside an app terminal it does nothing.
 */
export async function listenForHerdrPresses(
  calls: HerdrCalls,
  sessionId: () => string,
  apply: ApplyPress,
  read?: () => void,
): Promise<() => void> {
  const target = await targetOf(calls)
  const appHome = target?.kind === 'terminal' ? target.appHome : null
  if (target?.kind !== 'terminal' || !appHome) return () => undefined
  const { terminal } = target
  const drain = pressDrainer(
    herdrFiles(calls),
    id => isPublishedHere(calls.read, appHome, id, 'claude-code', terminal),
    apply,
    calls.log,
  )

  return followPresses(
    found => {
      const id = sessionId()
      const hasConversation = id !== ''
      return hasConversation ? drain(pressFolder(appHome, id), id, found) : Promise.resolve()
    },
    wake => followWakeLabel(calls, target, wake),
    (ms, fn) => {
      const timer = calls.every(ms, fn)
      return () => timer.cancel()
    },
    calls.log,
    read,
  )
}

/**
 * Follows the terminal's `inbox.press` label with `hc events`, and calls `wake` each time it changes. An `hc` that does
 * not start, or ends before it prints, as one without `events` does, gives way to the next. When every `hc` has ended,
 * the mod follows again after `PRESS_POLL_MS`. It runs in `/`, because a worktree cleanup refuses a folder while a
 * process runs in it.
 */
function followWakeLabel(calls: HerdrCalls, target: { terminal: string; hc: readonly string[] }, wake: () => void) {
  let isStopped = false
  let events: AsyncIterator<{ text: string }, unknown> | null = null
  let lastWake: string | null = null

  const followWith = async (hc: string): Promise<boolean> => {
    let hasPrinted = false
    let pending = ''
    try {
      const stream = calls.spawn([hc, 'events', '--terminal', target.terminal], { cwd: '/' })
      events = stream
      for (let piece = await stream.next(); !piece.done; piece = await stream.next()) {
        if (!hasPrinted) wake()
        hasPrinted = true
        const lines = (pending + piece.value.text).split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          const value = wakeLabelIn(line, target.terminal)
          if (value && value !== lastWake) wake()
          if (value) lastWake = value
        }
      }
    } catch (err) {
      calls.log(`Herdr presses: ${hc} events failed: ${message(err)}`)
    }

    return hasPrinted
  }
  const follow = async () => {
    for (const hc of target.hc) if (isStopped || (await followWith(hc))) break
    if (!isStopped) calls.after(PRESS_POLL_MS, () => void follow())
  }
  void follow()

  return () => {
    isStopped = true
    void events?.return?.()
  }
}

/** What the delegate check reads and changes, for the conversation drawn when it was built. */
type DelegateCalls = {
  run: Run
  now: () => Promise<number>
  ownerId: string
  overview: () => Promise<SessionStatus | null>
  /** Whether the pane still shows the Status, outside the sample. */
  isStatusShown: () => Promise<boolean>
  settle: (agents: ReadonlyMap<string, HerdrAgent>, at: number) => Promise<unknown>
}

/** What Herdr shows about the agents of the session `o` holds, asked as `delegatesInHerdr` says. */
export async function delegatesAsked(calls: HerdrCalls, o: SessionStatus | null) {
  return delegatesInHerdr(o, calls.run, (await currentTarget(calls)).target)
}

export async function checkDelegates(calls: DelegateCalls, herdr: HerdrCalls) {
  if (!isHerdrCheckDue(calls.ownerId, await calls.now())) return
  const agents = await delegatesAsked(herdr, await calls.overview())
  if (agents) await calls.settle(agents, await calls.now())
}

/**
 * Asks Herdr about the running delegates each `HERDR_CHECK_MS` while the Status shows, and once as it starts to
 * show, so a delegate's row follows Herdr while this session waits. The first tick after the Status stops showing
 * stops the timer, which `state` holds between calls.
 */
export function followDelegates(
  isShown: boolean,
  state: { herdrCheckTimer: Timer | null },
  herdr: HerdrCalls,
  delegateCalls: () => DelegateCalls,
) {
  const stop = () => {
    state.herdrCheckTimer?.cancel()
    state.herdrCheckTimer = null
  }
  if (!isShown) return stop()
  void checkDelegates(delegateCalls(), herdr).catch(() => undefined)
  state.herdrCheckTimer ??= herdr.every(HERDR_CHECK_MS, () => {
    const calls = delegateCalls()
    void calls
      .isStatusShown()
      .then(isStillShown => (isStillShown ? checkDelegates(calls, herdr) : stop()))
      .catch(() => undefined)
  })
}
