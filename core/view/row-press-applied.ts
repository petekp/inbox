// A press on a row, on every row that holds the same press.

import type { Session } from '../../types'
import type { RowPress } from '../domain/presses'
import { pressesIn } from './held-pr-press'
import type { Applied } from './pr-press'
import { applyPress } from './press-reducer'
import type { PressContext } from './pressed'
import { orderPressAfter } from './unsent-merges'

type Rows = Pick<Session, 'ledger' | 'lastActions' | 'prViews' | 'presence'>

function onOneRow(s: Rows, p: RowPress, ctx: PressContext): Applied {
  const { ledger, lastActions } = s
  const r = applyPress(ledger, lastActions[p.id], p, ctx)
  if ('stale' in r) return r
  const order = orderPressAfter(s, {
    ...(p.action === 'dismiss' ? { dismissed: p.id } : {}),
    ...(r.reopenedId ? { reopened: r.reopenedId } : {}),
    now: ctx.now,
  })

  return {
    ledger: r.ledger,
    lasts: { ...order, ...(r.last ? { [p.id]: r.last } : {}) },
    drop: r.dropLast ? [p.id] : [],
    effects: r.effects,
    ...(r.reopenedId ? { reopenedId: r.reopenedId } : {}),
  }
}

/**
 * `applyPress` on the row of `p`. Cancel takes a held press back from each row it is on, as Address all is on every
 * comment it covers, so nothing of it is left to send.
 */
export function applyRowPress(s: Rows, p: RowPress, ctx: PressContext): Applied {
  const own = onOneRow(s, p, ctx)
  const [rows = []] = p.action === 'undo' ? pressesIn(s.lastActions, [p.id]) : []

  return rows
    .filter(id => id !== p.id)
    .reduce<Applied>((acc, id) => {
      if ('stale' in acc) return acc
      const r = onOneRow({ ...s, ledger: acc.ledger }, { action: 'undo', id }, ctx)

      return 'stale' in r
        ? acc
        : { ...acc, ledger: r.ledger, lasts: { ...acc.lasts, ...r.lasts }, drop: [...acc.drop, ...r.drop] }
    }, own)
}
