import { beforeEach, expect, test } from 'bun:test'
import { EMPTY_SESSION_STATUS } from '../../core/domain/status-limits'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import { PR_FRESH_MS, PR_HIDDEN_FRESH_MS } from '../../core/view/sync-state'
import { pressFile } from '../../core/remote/herdr-press-file'
import { PRS_HIDDEN_REFRESH_MS, PRS_REFRESH_MS } from '../../core/domain/pr-fetch'
import type { Dialog, PrView, Session } from '../../types'
import {
  folderOf,
  goTo,
  HERE,
  later,
  LEAD,
  now,
  pathOf,
  reread,
  SAME_ID,
  startedAfresh,
  terminalOf,
  toTab,
  WORKER,
} from './agents'
import type { Panel } from './agents'
import { AGENT, NOW } from './fixtures'
import { allOf, openPanel, sessionFiles, setExtraTerminals, writtenFiles } from './gpui-stand-in'

beforeEach(startedAfresh)

const REF = 'acme/visor#31'

const base = emptySession()
const CLEAR: Session = {
  ...base,
  ledger: {
    ...base.ledger,
    overview: {
      ...EMPTY_SESSION_STATUS,
      goal: { text: 'Publish', setAt: 1, metAt: null, was: null, isAwaitingMilestones: false, source: 'inferred' },
      milestones: [{ id: 'm1', name: 'Ship it', status: 'queued', text: '', was: null, changedAt: 1, closedAt: null }],
    },
  },
  presence: { ...base.presence, turnsStarted: 1, turnsApplied: 1, lastReplyAt: NOW - 60_000 },
}

const present = (changes: Partial<Session['presence']>): Session => ({
  ...CLEAR,
  presence: { ...CLEAR.presence, ...changes },
})

const PR = {
  ref: REF,
  number: 31,
  title: 'Sync fix',
  url: `https://github.com/acme/visor/pull/31`,
  state: 'OPEN',
  mergeable: 'MERGEABLE',
  isYours: true,
  wasSeenOpen: true,
  checks: [],
  threads: [],
  fetchedAt: NOW - 1000,
  error: null,
} as unknown as PrView

const withPr = (view: Partial<PrView> | null, changes: Partial<Session['prViews']> = {}): Session => ({
  ...CLEAR,
  ledger: { ...CLEAR.ledger, prs: [REF] },
  prViews: { ...CLEAR.prViews, views: view === null ? {} : { [REF]: { ...PR, ...view } }, ...changes },
})

type Saved = { session: Session; openDialog?: Dialog['kind'] }

const FAILURE = { kind: 'error', at: NOW, text: 'no network' } as const

const NOT_CLEAR: Record<string, Saved & { inWorker?: Saved }> = {
  'an open permission prompt': { session: CLEAR, openDialog: 'permission' },
  'a turn cut off': { session: present({ activeTurn: { turn: 1, runner: null, at: NOW - 50_000, isLost: true } }) },
  'a PR with a conflict': { session: withPr({ mergeable: 'CONFLICTING' }) },
  'a PR no fetch has read': { session: withPr(null) },
  'a PR read too long ago': {
    session: withPr({ fetchedAt: NOW - PR_FRESH_MS }),
    inWorker: { session: withPr({ fetchedAt: NOW - PR_HIDDEN_FRESH_MS }) },
  },
  'a PR whose last read failed': { session: withPr({ fetchedAt: NOW - PRS_REFRESH_MS }, { failure: FAILURE }) },
  'gh signed out': { session: withPr({}, { isGhSignedOut: true }) },
  'an inbox update that failed': { session: present({ ledgerState: 'failed', failedAttempts: 2, turnsApplied: 0 }) },
  'an inbox update still to run': { session: present({ ledgerState: 'behind', turnsApplied: 0 }) },
  'a Status update that failed': {
    session: { ...CLEAR, overviewFailure: { at: NOW - 1000, cause: 'no-answer', answer: null } },
  },
}

function save(agent: typeof LEAD, { session, openDialog }: Saved) {
  const terminal = agent.address.replace(/^.*\//, '')
  const envelope = herdrEnvelope(
    {
      host: 'claude-code',
      agent: AGENT,
      sessionId: agent.id,
      writtenAt: now(),
      remoteActions: REMOTE_ACTIONS,
      terminal,
    },
    session,
  )
  const dialog = openDialog && { openDialog, openDialogText: 'npm publish' }
  sessionFiles.set(pathOf(agent), JSON.stringify({ ...envelope, ...dialog }))
}

const textOn = (panel: Panel): string =>
  allOf(panel.paint())
    .flatMap(n => (n.text ? [n.text] : []))
    .join('\n')

async function leadPanelWith(lead: Saved, worker: Saved): Promise<Panel> {
  const panel = await openPanel()
  save(LEAD, lead)
  save(WORKER, worker)
  for (const other of [SAME_ID, HERE]) save(other, { session: CLEAR })
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  await goTo(panel, LEAD)
  await reread(panel)
  toTab(panel, 'overview')
  panel.paint()
  await panel.settle()

  return panel
}

const leadPageWith = async (lead: Saved, worker: Saved): Promise<string> => textOn(await leadPanelWith(lead, worker))

const PROMISE = 'Nothing needs you now.'

test("a coordinator's page says that nothing needs the person once its own session and its worker's say so", async () => {
  const withMerged = { session: withPr({ state: 'MERGED', fetchedAt: NOW - 10 * PR_FRESH_MS }) }

  expect(await leadPageWith({ session: CLEAR }, { session: CLEAR })).toContain(PROMISE)
  expect(await leadPageWith({ session: withPr({}) }, withMerged)).toContain(PROMISE)
})

for (const [name, saved] of Object.entries(NOT_CLEAR))
  test(`a coordinator's page leaves that out with ${name}, in its own session or its worker's`, async () => {
    for (const [lead, worker] of [
      [saved, { session: CLEAR }],
      [{ session: CLEAR }, saved.inWorker ?? saved],
    ] as const) {
      const page = await leadPageWith(lead, worker)
      expect(page).toContain('Publish')
      expect(page).not.toContain(PROMISE)
    }
  })

test("a worker's open PR counts while its reads come as often as a hidden session's, and no longer once they stop", async () => {
  const beforeReadEnds = { session: withPr({ fetchedAt: NOW - PRS_HIDDEN_REFRESH_MS }, { isFetching: true }) }
  const panel = await leadPanelWith({ session: CLEAR }, beforeReadEnds)
  expect(textOn(panel)).toContain(PROMISE)

  for (const ms of [PR_HIDDEN_FRESH_MS - PRS_HIDDEN_REFRESH_MS, 3_000]) {
    later(ms)
    await reread(panel)
    panel.paint()
  }
  expect(textOn(panel)).not.toContain(PROMISE)
})

test("while a coordinator's Status shows, a worker's host hears so once the worker's open PR is due for a read", async () => {
  const panel = await leadPanelWith({ session: CLEAR }, { session: withPr({ fetchedAt: NOW }) })
  const reports = () =>
    writtenFiles.flatMap(({ on, path, text }) => {
      const read = `${on} ${path}`.startsWith(`${folderOf(WORKER)}/`) ? pressFile(text) : null
      return read?.ok ? [read.file] : []
    })
  const checkAfter = async (ms: number) => {
    later(ms)
    await panel.panel.checkLook()
  }
  await checkAfter(NOW + PRS_HIDDEN_REFRESH_MS - 1_000 - now())
  expect(reports()).toEqual([])

  toTab(panel, 'needsYou')
  panel.paint()
  await checkAfter(1_000)
  expect(reports()).toEqual([])

  toTab(panel, 'overview')
  panel.paint()
  await checkAfter(1_000)
  expect(reports()).toMatchObject([{ statusShown: { isOnCoordinatorPage: true } }])
})
