import { emptySession } from '../core/view/session-files'
import type { Closed, Delivery, Item, LastAction, Point, PointAnswer, SentPointAnswer, Session } from '../types'
import type { OtherMachine } from '../core/domain/other-machine'

/** What the points page reads of one session, as the helper sends it to a client. */
export type PointsSource = Pick<Session, 'presence' | 'sent' | 'lastActions'> & {
  items: Item[]
  closed: Closed[]
  otherMachine: OtherMachine | null
}

/** The name a device has for the file, page or link `target` of the agent. */
type NameOf = (target: string) => string

const withoutMessage = (delivery: Delivery): Delivery =>
  'message' in delivery
    ? {
        ...delivery,
        message: '',
        ...('previous' in delivery && delivery.previous ? { previous: withoutMessages(delivery.previous) } : {}),
      }
    : delivery

/** `last` without the text of its messages and what it opened, which the page never shows. */
function withoutMessages(last: LastAction): LastAction {
  const { earlierPresses: _earlier, explanation: _explanation, result: _result, ...kept } = last

  return {
    ...kept,
    ...(last.delivery ? { delivery: withoutMessage(last.delivery) } : {}),
    ...(last.earlierSends
      ? { earlierSends: last.earlierSends.map(send => ({ ...send, delivery: withoutMessage(send.delivery) })) }
      : {}),
  }
}

function namedAnswer<A extends PointAnswer>(answer: A, nameOf: NameOf): A {
  const { on, spot } = answer

  return {
    ...answer,
    on: { ...on, ...(on.preview ? { preview: nameOf(on.preview) } : {}) },
    ...(spot?.picture ? { spot: { ...spot, picture: nameOf(spot.picture) } } : {}),
  }
}

function namedSent(answer: SentPointAnswer, nameOf: NameOf): SentPointAnswer {
  const named = namedAnswer(answer, nameOf)

  return answer.before ? { ...named, before: namedSent(answer.before, nameOf) } : named
}

const namedPoint = ({ preview, beforePreview, opens, answer, ...point }: Point, nameOf: NameOf): Point => ({
  ...point,
  ...(preview ? { preview: nameOf(preview) } : {}),
  ...(beforePreview ? { beforePreview: nameOf(beforePreview) } : {}),
  ...(opens ? { opens: nameOf(opens) } : {}),
  ...(answer ? { answer: namedSent(answer, nameOf) } : {}),
})

/** `item` with no path of the agent's computer in it. The page shows none of the parts left out. */
function namedItem(item: Item, nameOf: NameOf): Item {
  const { points, optionPreviews: _previews, previewPage: _page, optionDescriptions: _notes, ...kept } = item

  return { ...kept, helps: [], ...(points ? { points: points.map(point => namedPoint(point, nameOf)) } : {}) }
}

type Answers = LastAction['points']
const namedAnswers = (answers: Answers, nameOf: NameOf): Pick<LastAction, 'points'> =>
  answers === undefined
    ? {}
    : { points: Object.fromEntries(Object.entries(answers).map(([name, a]) => [name, namedAnswer(a, nameOf)])) }

/** `source` as a device gets it: each file, page and link has the name that `nameOf` gives it. */
export const withNames = (source: PointsSource, nameOf: NameOf): PointsSource => ({
  ...source,
  items: source.items.map(item => namedItem(item, nameOf)),
  closed: source.closed.map(({ item, ...closed }) => ({
    ...closed,
    ...(item ? { item: namedItem(item, nameOf) } : {}),
  })),
  lastActions: Object.fromEntries(
    Object.entries(source.lastActions).map(([id, last]) => {
      const sends = last.earlierSends?.map(send => ({ ...send, ...namedAnswers(send.points, nameOf) }))

      return [id, { ...last, ...namedAnswers(last.points, nameOf), ...(sends ? { earlierSends: sends } : {}) }]
    }),
  ),
})

const hasSentPoints = (last: LastAction | undefined) => last?.points !== undefined || last?.earlierSends !== undefined

/**
 * What the points page reads of session `s`, or null when no question there has points, answers to them or, in
 * `drafted`, answers that a client has not sent. It has each open question, since one that the agent asks again without
 * points turns its comments into a reply.
 */
export function pointsSourceOf(
  s: Session,
  otherMachine: OtherMachine | null,
  drafted: readonly string[],
): PointsSource | null {
  const questions = s.ledger.items.filter(item => item.kind === 'question')
  const closed = s.ledger.closed.filter(
    ({ id, item }) => item?.points !== undefined && hasSentPoints(s.lastActions[id]),
  )
  const hasPoints = questions.some(
    item => item.points !== undefined || hasSentPoints(s.lastActions[item.id]) || drafted.includes(item.id),
  )
  if (!hasPoints && closed.length === 0) return null
  const ids = new Set([...questions, ...closed].map(({ id }) => id))

  return {
    items: questions,
    closed,
    otherMachine,
    presence: s.presence,
    sent: s.sent
      .filter(({ row }) => row !== null && ids.has(row))
      .map(({ held: _held, ...send }) => ({ ...send, text: '' })),
    lastActions: Object.fromEntries(
      Object.entries(s.lastActions).flatMap(([id, last]) =>
        ids.has(id) ? [[id, withoutMessages(last)] as const] : [],
      ),
    ),
  }
}

/** The session that `source` is a part of, with nothing else in it. */
export function sessionOf({ items, closed, presence, sent, lastActions }: PointsSource): Session {
  const base = emptySession()

  return { ...base, presence, sent, lastActions, ledger: { ...base.ledger, items, closed } }
}
