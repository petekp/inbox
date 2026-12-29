import { expect, test } from 'bun:test'

import { flattenConversation } from '../../core/domain/conversation'
import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import type { Tracker } from '../src/hook-events'
import { applyTurnEvent } from '../src/session'
import { emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { conversationTurns, isTurnStartedByAgy, lastReply, readTranscript } from '../src/transcript'
import { fixtureText } from './replay'

type RecordedHookLine = {
  t: number
  argv: string
  payload: Record<string, unknown>
  ppid: number
}

const ROOT_ID = '225f360c-4caa-420b-92f2-4b418c9c46dd'
const CHILD_ID = '14735fa8-8b22-4aea-ac48-375d603f9814'
const CLEAR_ID = 'e2f26ee4-3fb3-4d37-a27f-0b79be6409b3'

function recordedHooks(): RecordedHookLine[] {
  const combined = ['rec-hooks-1.jsonl', 'rec-hooks-2.jsonl', 'rec-hooks-3.jsonl'].map(fixtureText).join('')

  return combined
    .trimEnd()
    .split('\n')
    .map(line => JSON.parse(line) as RecordedHookLine)
}

function timedSteps(name: string) {
  return fixtureText(name)
    .trimEnd()
    .split('\n')
    .map(line => {
      const raw = JSON.parse(line) as { created_at: string }
      const parsed = readTranscript(line)
      if (parsed.unreadable !== 0 || parsed.steps.length !== 1) throw new Error(`bad fixture line in ${name}`)
      const [step] = parsed.steps
      if (!step) throw new Error(`missing step in ${name}`)
      return { at: Date.parse(raw.created_at), step }
    })
}

const rootTranscript = timedSteps('rec-transcript-root.jsonl')
const clearTranscript = timedSteps('rec-transcript-clear.jsonl')

function stepsAt(sessionId: string, at: number) {
  const source = sessionId === ROOT_ID ? rootTranscript : sessionId === CLEAR_ID ? clearTranscript : []

  return source.filter(entry => entry.at <= at).map(entry => entry.step)
}

test('replaying the full 12-11 recording ends every completed turn with its reply, including the subagent turn', () => {
  const hooks = recordedHooks()
  const sessions = new Map<string, AgyState>()
  const stateOf = (id: string) => sessions.get(id) ?? emptyAgyState(id)
  let tracker: Tracker = NO_TRACKER
  let lastPpid: number | null = null
  let runningAfterChildStop: boolean | null = null

  for (let i = 0; i < hooks.length; i += 1) {
    const line = hooks[i]
    if (!line || line.argv === 'approve') continue
    if (lastPpid !== null && line.ppid !== lastPpid) tracker = NO_TRACKER
    lastPpid = line.ppid

    const parsed = parseHook(JSON.stringify(line.payload))
    if (parsed.kind === 'unreadable') throw new Error(`unreadable hook at line ${i + 1}: ${parsed.why}`)
    const before = stateOf(parsed.rootConversationId)
    const steps = stepsAt(parsed.rootConversationId, line.t)
    const isTurnFirst = parsed.kind === 'PreInvocation' && parsed.invocationNum === 0
    const isRoot = parsed.conversationId === parsed.rootConversationId
    const turned = turnEvents(tracker, parsed, {
      isTurnRunning: before.presence.isTurnRunning,
      isStartedByAgy: isRoot && isTurnFirst && isTurnStartedByAgy(steps, parsed.initialNumSteps, before.turnStartStep),
    })
    tracker = turned.tracker

    for (const event of turned.events) {
      const current = stateOf(event.session)
      const reply = event.kind === 'turn-end' ? lastReply(steps, current.turnStartStep) : ''
      const applied = applyTurnEvent(current, event, { now: line.t, isOpen: false, reply })
      sessions.set(event.session, applied.state)
    }

    const isChildStopLine = parsed.kind === 'Stop' && parsed.conversationId === CHILD_ID
    if (isChildStopLine) runningAfterChildStop = stateOf(ROOT_ID).presence.isTurnRunning
  }

  expect(runningAfterChildStop).toBe(false)

  const root = stateOf(ROOT_ID)
  expect(root.presence.isTurnRunning).toBe(false)
  expect(root.root).toBe('/work/recws')
  expect(root.pending.map(p => p.ex.reply)).toEqual([
    'done',
    'hello world',
    'planned',
    'blue',
    'You skipped.',
    'Season: summer\nPet: a parrot',
    'Started a subagent to list the files in this folder. Waiting for its report.',
    'The subagent found the following file in this folder:\n\n- [notes.txt](file:///work/recws/notes.txt) (12 bytes)\n\nNo other files or subdirectories were found.',
    'resumed',
  ])

  expect(root.pending[0]?.ex.activity).toEqual([])
  expect(root.pending[1]?.ex.activity).toEqual(['edited /work/recws/notes.txt', 'ran: cat notes.txt'])
  expect(root.hostTasks).toEqual([
    { id: '1', text: 'step one', status: 'done' },
    { id: '2', text: 'step two', status: 'done' },
    { id: '3', text: 'step three', status: 'done' },
  ])
  expect(root.pending[3]?.ex.activity[0]).toBe(
    'asked the user in a dialog: "Which color do you prefer?" (options: red / blue); answer: blue',
  )
  expect(root.pending[4]?.ex.activity[0]).toBe(
    'asked the user in a dialog: "Which fruit do you prefer?" (options: apple / pear); the user dismissed it without answering',
  )
  expect(root.pending[5]?.ex.activity[0]).toBe(
    'asked the user in a dialog: "Which season do you prefer?" (options: summer / winter); "Which pet do you prefer?" (options: cat / dog); answer: summer; a parrot',
  )
  expect(root.pending[6]?.ex.activity).toEqual(['started agent: Directory Lister'])

  const child = root.ledger.overview?.children.find(c => c.ref === CHILD_ID)
  expect(child?.name).toBe('Directory Lister')
  expect(child?.endedAt).toBeGreaterThan(0)

  const cleared = stateOf(CLEAR_ID)
  expect(cleared.presence.isTurnRunning).toBe(false)
  expect(cleared.pending.map(p => p.ex.reply)).toEqual(['fresh'])
})

test('catch-up conversationTurns on the recorded root transcript keeps agy SYSTEM steps and skips SYSTEM_SDK', () => {
  const parsed = readTranscript(fixtureText('rec-transcript-root.jsonl'))
  expect(parsed.unreadable).toBe(0)
  const flat = flattenConversation(conversationTurns(parsed.steps))
  expect(flat).not.toContain('recorder note at session start')
  expect(flat).not.toContain('mcp_inbox_inbox_record')
  expect(flat).not.toContain('Duration: 22s')
  expect(flat).not.toContain('A1: summer')
  expect(flat).toContain('answer: blue')
  expect(flat).toContain('answer: summer; a parrot')
  expect(flat).toContain('Agent agy: [Message]')
  expect(flat).toContain('Files and directories in `/work/recws`')
  expect(flat).toContain('All your subagents and background tasks have been stopped due to server restart')
})
