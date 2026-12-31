import { mock } from 'claude-code/testing'
import type { Engine, Mounted, MountPointerEvent } from 'claude-code/testing'
import { SIGHT_POST_MS } from '../hooks/mod/mod-pane-sight'
import { reportedTokens } from './session-script'
import { w } from './hooks-world'

export const BAND = {
  component: 'AbovePrompt' as const,
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 16,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 15 },
    view: {},
  },
}

export const PANE = {
  plugin: 'inbox',
  surface: 'terminal' as const,
  component: 'Pane' as const,
  requestId: 'inbox',
  props: {
    title: 'Inbox',
    isFocused: true,
    bodyColumns: 80,
    placement: 'dock' as const,
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
}

export async function selectRow(
  pane: { find(q: { key: string }): Promise<unknown>; press(q: { key: string }): Promise<unknown> },
  id: string,
) {
  const expanded = { key: `collapse-${id}` }
  if (await pane.find(expanded)) return
  await pane.press({ key: `title-${id}` })
  if (!(await pane.find(expanded))) throw new Error(`Row ${id} did not open`)
}

export const CLICK_REGION_COLUMNS = 200

export async function click(
  pane: Pick<Mounted<'desktop'>, 'pointer' | 'resize'>,
  at: Omit<MountPointerEvent, 'type' | 'button'>,
) {
  await pane.resize({ columns: CLICK_REGION_COLUMNS, rows: Math.ceil(at.y) + 1, ...(at.in ? { in: at.in } : {}) })
  await pane.pointer({ ...at, type: 'down', button: 'left' })
  await pane.pointer({ ...at, type: 'up', button: 'left' })
}

export async function watchFor(
  pane: Pick<Mounted<'desktop'>, 'post'>,
  clock: Pick<ReturnType<typeof mock.clock>, 'advance'>,
  ms: number,
) {
  for (let left = ms; left > 0; left -= SIGHT_POST_MS) {
    await clock.advance(Math.min(left, SIGHT_POST_MS))
    await pane.post({ isInSight: true }, { in: 'sight' })
  }
}

export async function openTitle(pane: Pick<Mounted, 'findAll'>) {
  const client = (await pane.findAll({ type: 'Client' })).find(c => (c.key ?? '').startsWith('collapse-'))
  return client?.props.props as { title: string; after: string } | undefined
}

export async function leaveAndReturn(
  pane: Pick<Mounted, 'press'>,
  clock: Pick<ReturnType<typeof mock.clock>, 'advance' | 'settle'>,
  tab: 'needsYou' | 'findings' | 'prs',
) {
  await clock.advance(1)
  await pane.press({ key: tab === 'findings' ? 'tab-needsYou' : 'tab-findings' })
  await clock.settle()
  await pane.press({ key: `tab-${tab}` })
  await clock.settle()
}

export async function replyField(pane: Pick<Mounted, 'findAll'>, id: string) {
  return (await pane.findAll({ type: 'Input' })).find(e => e.key?.startsWith(`type-${id}-`))
}

export async function replyKey(pane: Pick<Mounted, 'findAll'>, id: string) {
  const key = (await replyField(pane, id))?.key
  if (!key) throw new Error(`no reply field on ${id}`)
  return key
}

function sidebarReports(): Record<string, string | null>[] {
  return w.ran
    .filter(argv => argv.slice(0, 3).join(' ') === 'herdr pane report-metadata')
    .map(argv => {
      const tokens = reportedTokens(argv)
      if (tokens.inbox === undefined) throw new Error('The pane report neither set nor cleared the inbox token')
      return tokens
    })
}

export function sidebarLines(): string[] {
  return sidebarReports().map(tokens => tokens.inbox ?? '')
}

export function sidebarTokens(): Record<string, string | null> {
  const report = sidebarReports().at(-1)
  if (!report) throw new Error('No pane report')
  return report
}

export const NO_COUNTS = {
  'inbox-stop': null,
  'inbox-focus': null,
  'inbox-needs-you': null,
  'inbox-findings': null,
  'inbox-prs': null,
}

export const SAVED_SESSION = {
  savedAt: 900_000,
  ledger: {
    items: [
      {
        id: 'i1',
        kind: 'question',
        label: '1',
        ask: 'Use Node or Python?',
        options: ['Node', 'Python'],
        rec: 'Node',
        helps: [],
        turn: 1,
        at: 900_000,
      },
    ],
    closed: [],
    findings: [],
    closedFindings: [],
    prs: [],
    nextId: 2,
    turn: 1,
    personTurns: [],
    batchTurn: 1,
  },
}

export const childrenOf = (stored: Map<string, string>) => {
  const saved = stored.get('s:session-1')
  if (!saved) throw new Error('Session 1 was not saved')
  const children: {
    kind: string
    name: string
    endedAt: number | null
    lastActivityAt: number | null
    delegateState: string | null
  }[] = JSON.parse(saved).ledger.overview?.children ?? []

  return children
}

export const notice = (id: string, status: string) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n<summary>Done</summary>\n</task-notification>`

export async function openPermissionDialog($: Engine, use: string, input: Record<string, string>) {
  w.toolVerdict = 'ask'
  await $.tool.check({ tool: 'Bash', input, tool_use_id: use } as never)
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
}

export function failTurn($: Engine, text: string, turnId: string) {
  w.transcriptRows = [{ role: 'assistant', text, toolUses: [] }]
  return $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId, reason: 'error' })
}

export function promptIn($: Engine, sessionId: string, text = 'go on') {
  w.sessionId = sessionId
  return $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
}
