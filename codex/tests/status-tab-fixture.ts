import { viewOf } from '../src/core'
import { demoState } from '../src/demo'
import type { SessionState } from '../src/state'
import { WORK_ATTRIBUTE } from '../src/tab-shown'

export const HOUR = 60 * 60_000

type Overview = NonNullable<SessionState['ledger']['overview']>

export function finished(id: string, name: string, at: number): Overview['subjects'][number] {
  return {
    id,
    name,
    status: 'done',
    text: 'finished',
    was: null,
    merged: null,
    createdAt: at,
    changedAt: at,
    closedAt: at,
    into: null,
  }
}

export function demoOverview(now: number): Overview {
  const overview = demoState(now).ledger.overview
  if (!overview) throw new Error('the demo has no Status')
  return overview
}

export function setOverview(state: SessionState, overview: Overview) {
  state.ledger = { ...state.ledger, overview }
}

export function withSecondUnderFade(overview: Overview, now: number): Overview {
  return {
    ...overview,
    subjects: [...overview.subjects, finished('s12', 'Fade curve', now - 2 * HOUR)],
    serves: { ...overview.serves, s12: 'm1' },
  }
}

export function goalOf(state: SessionState) {
  const goal = viewOf(state, Date.now()).statusPage.goal
  if (!goal) throw new Error('the Status has no goal')
  return goal
}

export async function openStatus(
  kept: object,
  settle: () => Promise<void>,
  after: (ms: number) => Promise<void>,
): Promise<() => Promise<void>> {
  Object.assign(Reflect.get(window, '__inboxKept'), { tab: 'overview', ...kept })
  await import('../src/tab')
  const { read } = await import('../src/tab-ui')
  await settle()
  await read()
  await settle()
  await after(1_000)

  return async () => {
    await read()
    await settle()
  }
}

export const workRow = (id: string) => document.querySelector<HTMLElement>(`[${WORK_ATTRIBUTE}="${id}"]`)

export const holds = (id: string) => (el: HTMLElement | null) => {
  const row = workRow(id)
  return el !== null && row !== null && el.contains(row)
}

export const foldButton = (counted: 'done' | 'more open') =>
  [...document.querySelectorAll<HTMLButtonElement>('main button')].find(b =>
    new RegExp(`^\\d+ ${counted}`).test(b.textContent ?? ''),
  )

export const movedEl = (key: string) => document.querySelector<HTMLElement>(`[data-motion="${key}"]`)

export async function waitOut(after: (ms: number) => Promise<void>, ms: number) {
  for (let t = 0; t <= ms; t += 100) await after(100)
}
