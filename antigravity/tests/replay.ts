import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import type { Tracker, TurnEvent } from '../src/hook-events'

export const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8'))

export const fixtureText = (name: string): string => readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8')

export const payloadsOf = (name: string): Record<string, unknown>[] =>
  fixture<{ payloads: Record<string, unknown>[] }>(name).payloads

export function summary(e: TurnEvent): string {
  const id = e.session.slice(0, 4)
  switch (e.kind) {
    case 'prompt':
      return `${id} prompt ${e.text.split(' ')[0]}`
    case 'tool':
      return `${id} tool ${e.toolCall.name}`
    case 'child-activity':
      return `${id} child ${e.child.slice(0, 4)} ${e.hook}${e.hook === 'Stop' && e.fullyIdle === false ? ' paused' : ''}`
    case 'left':
      return `${id} left for ${e.next.slice(0, 4)}`
    case 'turn-end':
      return `${id} turn-end ${e.terminationReason}`
    default:
      return `${id} ${e.kind}`
  }
}

export function replay(payloads: Record<string, unknown>[], start: Tracker = NO_TRACKER, startRunning = false) {
  let tracker = start
  let isTurnRunning = startRunning
  const events: TurnEvent[] = []
  for (const payload of payloads) {
    const { isStartedByAgy = false, ...sent } = payload
    const hook = parseHook(JSON.stringify(sent))
    if (hook.kind === 'unreadable') throw new Error(`unreadable fixture payload: ${hook.why}`)
    const r = turnEvents(tracker, hook, { isTurnRunning, isStartedByAgy: isStartedByAgy === true })
    tracker = r.tracker
    for (const e of r.events) {
      if (e.kind === 'turn-start') isTurnRunning = true
      if (e.kind === 'turn-end' || e.kind === 'turn-cut-off' || e.kind === 'left') isTurnRunning = false
    }
    events.push(...r.events)
  }

  return { tracker, events, isTurnRunning }
}
