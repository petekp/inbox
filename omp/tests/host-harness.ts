import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseStatus } from '../../core/domain/status'
import { STATUS_SYSTEM } from '../../core/domain/status-prompt'
import { answersNextGoal } from '../../core/domain/status-next-goal'
import { isUnattended, sessionIdOf, type OmpContext } from '../src/host-context'
import type { HostDeps } from '../src/host'

type Handler = (event: any, ctx: any) => unknown

export const MODEL_ANSWER = ['NEW: decide | 1 | Use Node or Python? | Node / Python | Node'].join('\n')

type Model = { id: string; name: string; provider: string; identity: { family?: string; revision?: string } }
export const sonnet: Model = {
  id: 'claude-sonnet-4-5',
  name: 'Claude Sonnet 4.5',
  provider: 'anthropic',
  identity: { family: 'sonnet', revision: '4.5.0' },
}
export const retiredSonnet: Model = {
  id: 'claude-3-5-sonnet-20240620',
  name: 'Claude Sonnet 3.5',
  provider: 'anthropic',
  identity: { family: 'sonnet', revision: '3.5.0' },
}
export const smol: Model = { id: 'gpt-mini', name: 'GPT Mini', provider: 'openai', identity: {} }
export const onDevice: Model = { id: 'on-device', name: 'Apple On-Device', provider: 'apple', identity: {} }

type World = {
  dir: string
  clock: number
  handlers: Map<string, Handler>
  active: Map<Handler, OmpContext>
  tools: Map<string, any>
  commands: Map<string, any>
  sent: { text: string; options: unknown }[]
  hidden: { content: string; options: unknown }[]
  timers: { fn: () => void; ms: number }[]
  notices: string[]
  completions: { model: Model; system: string[]; prompt: string }[]
  background: Promise<unknown>[]
  models: Model[]
  providersWithoutSignIn: string[]
  smolModel: Model | undefined
  inboxRoleModel: Model | undefined
  reply: string | Error
  statusReply: string | Error
  statusHold: Promise<void> | null
  statusCompletions: { model: Model; system: string[]; prompt: string }[]
  isIdle: boolean
  onGit: (() => Promise<void>) | null
  execResults: Map<string, { code: number; stdout?: string; stderr?: string; killed?: boolean } | Error>
  execCalls: { command: string; args: string[] }[]
  gitFolders: (string | null)[]
  copied: string[]
  agentKind: 'main' | 'sub' | undefined
  hasUI: boolean
  branch: unknown[]
  activeTools: string[]
  sendAnswer: (() => Promise<void>) | null
  editorText: string
}

export let w: World

let giveUpAt = 0

const withNextGoal = (text: string, prompt: string) => {
  const answer = parseStatus(text)
  const isNextGoalMissing = prompt.includes('<next-goal>') && answer !== null && !answersNextGoal(answer)

  return isNextGoalMissing ? `${text}\nGOAL: -` : text
}

export function startWorld() {
  giveUpAt = Date.now() + 50_000
  w = {
    dir: mkdtempSync(join(tmpdir(), 'inbox-omp-host-')),
    clock: 1_000_000,
    handlers: new Map(),
    active: new Map(),
    tools: new Map(),
    commands: new Map(),
    sent: [],
    hidden: [],
    timers: [],
    notices: [],
    completions: [],
    background: [],
    models: [smol, sonnet],
    providersWithoutSignIn: [],
    smolModel: smol,
    inboxRoleModel: undefined,
    reply: MODEL_ANSWER,
    statusReply: 'UNCHANGED',
    statusHold: null,
    statusCompletions: [],
    isIdle: false,
    execResults: new Map(),
    onGit: null,
    execCalls: [],
    gitFolders: [],
    copied: [],
    agentKind: 'main',
    hasUI: true,
    branch: [],
    activeTools: ['read', 'bash', 'record', 'close', 'order_prs', 'set_milestones'],
    sendAnswer: null,
    editorText: '',
  }
}

export function isPending(isReady: () => boolean) {
  if (isReady()) return false
  if (Date.now() > giveUpAt) throw new Error(`still false 50 s into the test: ${isReady}`)

  return true
}

export async function endWorld() {
  try {
    for (const [stop, ctx] of w.active) await stop({ type: 'session_shutdown' }, ctx)
    await settle()
  } finally {
    rmSync(w.dir, { recursive: true, force: true })
  }
}

export const pi = () => {
  let stop: Handler | undefined
  return {
    on: (name: string, handler: Handler) => {
      if (name === 'session_shutdown') stop = handler
      const startsSession = name === 'session_start' || name === 'session_switch' || name === 'session_branch'
      if (!startsSession && name !== 'session_shutdown') {
        w.handlers.set(name, handler)
        return
      }
      w.handlers.set(name, (event: unknown, ctx: OmpContext) => {
        if (stop && startsSession && !isUnattended(ctx)) w.active.set(stop, ctx)
        if (stop && name === 'session_shutdown') {
          const active = w.active.get(stop)
          if (active && sessionIdOf(active) === sessionIdOf(ctx)) w.active.delete(stop)
        }
        return handler(event, ctx)
      })
    },
    events: {
      on: (channel: string, handler: Handler) => {
        w.handlers.set(channel, handler)
        return () => w.handlers.delete(channel)
      },
    },
    registerTool: (tool: any) => w.tools.set(tool.name, tool),
    registerCommand: (name: string, command: any) => w.commands.set(name, command),
    getCommands: () => [...w.commands.keys()].map(name => ({ name, source: 'extension' })),
    sendMessage: (message: { content: string }, options: unknown) => {
      w.hidden.push({ content: message.content, options })
    },
    sendUserMessage: (text: string, options: unknown) => {
      w.sent.push({ text, options })

      return w.sendAnswer?.()
    },
    exec: async (command: string, args: string[], options?: { cwd?: string }) => {
      w.execCalls.push({ command, args })
      if (command === 'git') w.gitFolders.push(options?.cwd ?? null)
      if (command === 'git') await w.onGit?.()
      const result = w.execResults.get(command) ?? { code: 0 }
      if (result instanceof Error) throw result

      return { stdout: '', stderr: '', killed: false, ...result }
    },
    getActiveTools: () => w.activeTools,
    setActiveTools: async (names: string[]) => {
      w.activeTools = names
    },
  } as never
}

export const makeCtx = (id = 's1') =>
  ({
    sessionManager: { getSessionId: () => id, getBranch: () => w.branch },
    cwd: '/work',
    hasUI: w.hasUI,
    isIdle: () => w.isIdle,
    setTimeout: (fn: () => void, ms: number) => w.timers.push({ fn, ms }),
    models: {
      list: () => w.models,
      resolve: (spec: string) => (spec === '@smol' ? w.smolModel : spec === '@inbox' ? w.inboxRoleModel : undefined),
    },
    modelRegistry: {
      getApiKey: async () => 'key',
      authStorage: {
        keys: {
          source: (provider: string) =>
            w.providersWithoutSignIn.includes(provider) ? undefined : { kind: 'env', concrete: true },
          keyless: () => false,
        },
      },
    },
    ui: {
      notify: (message: string) => w.notices.push(message),
      getEditorText: () => w.editorText,
      setEditorText: (text: string) => {
        w.editorText = text
      },
    },
    ...(w.agentKind ? { agent: { kind: w.agentKind } } : {}),
  }) as never

export const deps = (): HostDeps => ({
  stateDir: () => w.dir,
  now: () => (w.clock += 10),
  newId: (() => {
    let n = 0
    return () => `id${++n}`
  })(),
  settleWindowMs: 1000,
  home: '/home/me',
  isNextBuild: false,
  comparePage: '/omp/dist/compare-page.html',
  complete: async (model, context) => {
    const isStatusCall = context.systemPrompt?.[0] === STATUS_SYSTEM
    const call = {
      model: model as never,
      system: context.systemPrompt ?? [],
      prompt: String((context.messages[0] as { content: unknown }).content),
    }
    ;(isStatusCall ? w.statusCompletions : w.completions).push(call)
    if (isStatusCall) await w.statusHold
    const answer = isStatusCall ? w.statusReply : w.reply
    if (answer instanceof Error) throw answer
    const text = isStatusCall ? withNextGoal(answer, call.prompt) : answer

    return { stopReason: 'stop', content: [{ type: 'text', text }] } as never
  },
  copy: async text => {
    w.copied.push(text)

    return null
  },
  background: work => {
    w.background.push(work.catch(() => undefined))
  },
  after: () => undefined,
  isUsageLimit: async (_status, message) => /usage limit/i.test(message),
  herdrTarget: null,
})

export const settle = async () => {
  for (let seen = 0; seen < w.background.length;) {
    seen = w.background.length
    await Promise.all(w.background)
  }
}

export const state = (id = 's1') => JSON.parse(readFileSync(join(w.dir, 'sessions', `${id}.json`), 'utf8'))
export const call = (name: string, event: unknown, ctx: unknown = makeCtx()) => w.handlers.get(name)!(event, ctx)
export const record = (args: Record<string, unknown>, ctx: unknown = makeCtx()) =>
  w.tools.get('record').execute('call', args, undefined, undefined, ctx)
export const prompt = (text: string, ctx: unknown = makeCtx()) =>
  call('before_agent_start', { type: 'before_agent_start', prompt: text, systemPrompt: ['base'] }, ctx) as Promise<any>
export const endAgent = (text: string, extra: Record<string, unknown> = {}, ctx: unknown = makeCtx()) =>
  call(
    'agent_end',
    { type: 'agent_end', messages: [{ role: 'assistant', content: [{ type: 'text', text }] }], ...extra },
    ctx,
  )

export const theme = {
  isLight: false,
  bold: (s: string) => s,
  inverse: (s: string) => s,
  underline: (s: string) => s,
  fg: (_color: string, s: string) => s,
}

export function tuiCtx() {
  const widgets: { key: string; content: unknown; options: unknown }[] = []
  const components: any[] = []
  const renders = { count: 0 }
  const base = makeCtx() as any
  const ctx = {
    ...base,
    mode: 'tui',
    setInterval: () => 0,
    clearTimer: () => {},
    ui: {
      ...base.ui,
      setWidget: (key: string, content: unknown, options: unknown) => widgets.push({ key, content, options }),
      custom: (factory: any) =>
        new Promise(resolve => {
          const tui = { requestRender: () => renders.count++, terminal: { rows: 40 } }
          Promise.resolve(factory(tui, theme, {}, resolve)).then(component => components.push(component))
        }),
    },
  }

  return { ctx, widgets, components, renders }
}
