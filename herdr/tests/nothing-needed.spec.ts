import { beforeEach, expect, test } from 'bun:test'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { EMPTY_SESSION_STATUS } from '../../core/domain/status-limits'
import { endTurn, startTurn, turnEnded, turnStarted } from '../../core/runtime/session-turns'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import type { Dialog, Session } from '../../types'
import { goTo, LEAD, now, pathOf, reread, startedAfresh, terminalOf, toTab, WORKER } from './agents'
import { AGENT, NOW } from './fixtures'
import { allOf, openPanel, sessionFiles, setExtraTerminals } from './gpui-stand-in'

beforeEach(startedAfresh)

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
  presence: { ...base.presence, turnsStarted: 1, turnsApplied: 1, isDelegate: false, lastReplyAt: NOW - 60_000 },
}

const TURN_OVER = turnEnded(turnStarted(startTurn(CLEAR), NOW - 60_000), NOW - 5000)

type Saved = { session: Session; openDialog?: Dialog['kind'] }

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

async function leadPageWith(lead: Saved, workers: (typeof WORKER)[] = []): Promise<string> {
  const panel = await openPanel()
  save(LEAD, lead)
  for (const worker of workers) save(worker, { session: CLEAR })
  setExtraTerminals([LEAD, ...workers].map(a => terminalOf(a)))
  await goTo(panel, LEAD)
  await reread(panel)
  toTab(panel, 'overview')
  panel.paint()
  await panel.settle()

  return allOf(panel.paint())
    .flatMap(n => (n.text ? [n.text] : []))
    .join('\n')
}

const PROMISE = 'Nothing needs you now.'

test("a session's page says that nothing needs the person, and not once it runs another session", async () => {
  expect(await leadPageWith({ session: CLEAR })).toContain(PROMISE)
  const withWorker = await leadPageWith({ session: CLEAR }, [WORKER])
  expect(withWorker).toContain('Publish')
  expect(withWorker).not.toContain(PROMISE)
})

const NOT_CLEAR: Record<string, Saved> = {
  'an open permission prompt': { session: CLEAR, openDialog: 'permission' },
  'a turn just saved as ended': { session: TURN_OVER },
  'a reply its inbox has not read yet': { session: endTurn(CLAUDE_CODE, TURN_OVER, 'Delete the old table?', false) },
}

for (const [name, saved] of Object.entries(NOT_CLEAR))
  test(`a session's page leaves that out with ${name}`, async () => {
    const page = await leadPageWith(saved)
    expect(page).toContain('Publish')
    expect(page).not.toContain(PROMISE)
  })
