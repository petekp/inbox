import { expect, test } from 'bun:test'

import { ReadRound } from '../src/read-round'

function round() {
  const timers: (() => void)[] = []
  let draws = 0
  const cx = {
    notify: () => {
      draws += 1
    },
    timer: {
      after: (_ms: number, fn: (cx: never) => void) => {
        timers.push(() => fn(cx as never))
        return { cancel() {} }
      },
      every: () => null,
    },
  }
  return { round: new ReadRound(cx), timers, draws: () => draws }
}

test('the changes of a round draw once, as it ends', () => {
  const r = round()
  for (let i = 0; i < 5; i += 1) r.round.changed()
  expect(r.draws()).toBe(0)
  r.round.draw()
  for (const timer of r.timers) timer()
  expect([r.timers.length, r.draws()]).toEqual([1, 1])
})

test('a long round draws what it has after a wait, and the rest as it ends', () => {
  const r = round()
  r.round.changed()
  r.timers[0]?.()
  expect(r.draws()).toBe(1)
  r.round.changed()
  r.round.draw()
  expect(r.draws()).toBe(2)
})

test('a round that changes nothing draws nothing', () => {
  const r = round()
  r.round.draw()
  expect(r.draws()).toBe(0)
})
