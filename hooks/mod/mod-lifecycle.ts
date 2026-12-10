import type { SessionEndReason } from 'claude-code'

import { PR_POLL_MS } from '../../core/domain/pr-fetch'
import { forgetStored } from './mod-delivery'
import { redraw } from './mod-drawn'
import { recordsFolder } from './mod-engine-calls'
import { isExitReason, listenForHerdrPresses, startInHerdr } from './mod-herdr'
import { loadConversation } from './mod-load'
import type { Mod } from './mod-ports'
import { pollPrs } from './mod-prs'
import { followLocalPresses } from './mod-local-presses'
import { herdrPress, localPress } from './mod-publish'
import { replaceDrawn } from './mod-session-write'
import { AWAY_MS, conversation, DESKTOP_APP_ENTRYPOINTS, withoutRowActions } from './mod-sessions'
import { mod, resetTurn, sessionState } from './mod-state'
import { leaveUi } from './mod-ui-loop'
import { upgradeState } from './mod-upgrade'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { cleared } from '../../core/runtime/session-turns'
import { agentTools, type AgentTool } from '../../core/runtime/tools'

async function tick(m: Mod) {
  const now = await m.clock.now()
  const [away, { presence }] = await Promise.all([m.atoms.away.read(), m.atoms.session.read()])
  if (away.isAway) {
    await m.atoms.away.update(a => ({ ...a, minute: Math.floor(now / 60_000) }))
  } else if (!presence.isTurnRunning && away.lastActiveAt > 0 && now - away.lastActiveAt > AWAY_MS) {
    await m.atoms.away.update(a => ({ ...a, isAway: true, minute: Math.floor(now / 60_000) }))
  }
}

export function registerInboxCommand(m: Mod) {
  return m.setup.registerCommand().catch(() => undefined)
}

/**
 * Whether the guard Claude Code loads on Team and Enterprise sign-ins is on, from the engine's plugin list. The guard
 * skips a user mod's `classic.*` hooks and adds a notice to the transcript for each skip, which Claude reads too.
 */
export function isGuardOn(plugins: readonly { name: string; state: string }[] | undefined): boolean {
  return plugins?.some(p => p.name === 'cc-plugin-sec-default' && p.state !== 'disabled') ?? false
}

/**
 * Whether the desktop app started this process. Claude Code sets `CLAUDE_CODE_CHILD_SESSION` for every command it
 * runs and the app leaves it out, so a `claude -p` run from a desktop session inherits the entrypoint but not this.
 */
async function isStartedByDesktopApp(m: Mod) {
  const [entrypoint, childSession] = await m.setup.launchEnv()

  return DESKTOP_APP_ENTRYPOINTS.includes(entrypoint ?? '') && childSession === undefined
}

export function ensureOn(m: Mod): Promise<void> {
  return mod.turningOn ?? (mod.isOn ? Promise.resolve() : turnOn(m))
}

function turnOn(m: Mod): Promise<void> {
  return (mod.turningOn ??= initializeInbox(m).finally(() => {
    mod.turningOn = null
  }))
}

async function readVersion(m: Mod) {
  try {
    const manifest: unknown = JSON.parse(await m.setup.manifest())
    const stated = (manifest as { version?: unknown } | null)?.version
    mod.version = typeof stated === 'string' ? stated : null
  } catch {
    mod.version = null
  }
  mod.isNextBuild = await m.setup.isNextBuild().catch(() => false)
  mod.statusRecordsFolder = mod.isNextBuild ? await recordsFolder(m.commands).catch(() => null) : null
}

/**
 * The name the transcript shows for each inbox tool. Claude Code 2.1.333 and later read it. Earlier engines drop
 * every ToolSpec field except name, description, inputSchema and isDeferred. The model reads the tool's name, not its
 * title.
 */
const TOOL_TITLES: Record<AgentTool, string> = {
  record: 'Record an item',
  close: 'Close an item',
  order_prs: 'Rank PRs',
}

async function initializeInbox(m: Mod) {
  // A hot reload keeps state an older build wrote. Draws start once isOn is set, and they read the current shape.
  await Promise.all([upgradeState(m), readVersion(m)])
  mod.isOn = true
  mod.toolsRefused = false
  const refused = () => {
    mod.toolsRefused = true
  }
  await Promise.all([
    registerInboxCommand(m),
    ...agentTools(CLAUDE_CODE).map(tool =>
      m.setup.registerTool({ ...tool, title: TOOL_TITLES[tool.name] }).catch(refused),
    ),
  ])
  // A pane kept across a hot reload is already drawn.
  if (mod.toolsRefused) await redraw(m)
  for (const interval of mod.intervals) interval.cancel()
  mod.intervals = [
    m.clock.every(60_000, () => {
      void tick(m)
    }),
    m.clock.every(PR_POLL_MS, () => {
      void pollPrs(m)
    }),
  ]
  await loadConversation(m, await m.conversation.id(), 'mod-start')
  void startInHerdr(m.herdr, () => redraw(m))
  mod.stopHerdrPresses?.()
  mod.stopHerdrPresses = await listenForHerdrPresses(
    m.herdr,
    () => conversation.id,
    (id, f) => herdrPress(m, id, f),
  )
  mod.stopLocalPresses?.()
  mod.stopLocalPresses = followLocalPresses(
    m,
    () => conversation.id,
    (id, f) => localPress(m, id, f),
    () => m.publishStatus(),
  )
  // After loadConversation, which brings saved state up to date. A band or pane drawn while the mod was off read no
  // state, so no state write draws it again.
  m.pane.redrawAll()
  await m.sendUi(['read'])
  await redraw(m)
}

/** Turns the mod on in a session that draws: an interactive one, or one the desktop app started. */
export async function sessionStarted(m: Mod, isInteractive: boolean) {
  // The desktop app runs its sessions headless and attaches to them, before or after this start. Only tools
  // registered during this hook are sure to be offered on the first prompt, so a session the app started turns on
  // here too. -p, the SDK and VS Code draw nothing, so the mod stays off there.
  const isDesktop = (await m.setup.surfaces()).includes('desktop') || (await isStartedByDesktopApp(m))
  if (isInteractive || isDesktop) await turnOn(m)
}

/** The session ends its conversation: at exit, and at /clear, /resume and /branch, which go on with another. */
export async function sessionEnded(m: Mod, reason: SessionEndReason) {
  sessionState.endReason = reason
  sessionState.loadRevision++
  sessionState.stopGeneration++
  sessionState.resuming = null
  sessionState.isSendHeld = false
  if (mod.isOn) {
    await Promise.all([
      // A sign-in stop stays for the next process, which uses the same login.
      replaceDrawn(m, s => (s.stop && s.stop.kind !== 'sign-in' ? { ...s, stop: null } : s)),
      m.atoms.dialogs.update(() => []),
      m.atoms.demo.update(() => null),
      m.atoms.demoRecording.update(() => false),
      m.publishStatus(true, isExitReason(reason)),
    ])
  }
  // /clear, /resume and /branch (which reports resume) go on in this process with another conversation.
  if (mod.isOn && (reason === 'clear' || reason === 'resume')) {
    sessionState.isConversationLoading = true
    conversation.generation += 1
    await Promise.all([
      replaceDrawn(m, s => {
        const empty = cleared(s)

        return {
          ...empty,
          lastActions: withoutRowActions(s.lastActions),
          sent: [],
          heldRows: [],
          presence: { ...empty.presence, isUpdating: false },
        }
      }),
      leaveUi(m),
      m.atoms.away.update(a => ({ ...a, isAway: false })),
    ])
    resetTurn()
    sessionState.shellCommand = null
    forgetStored()
  }
}
