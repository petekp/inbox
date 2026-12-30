import { createHash } from 'node:crypto'
import type { OtherMachine } from '../../core/domain/other-machine'
import { localEffects } from '../../core/domain/help-steps'
import { isPicture } from '../../core/domain/point-pictures'
import { ANSWER_POINTS } from '../../core/view/action-plan'
import type { RowView } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import type { PointAnswer, Session } from '../../types'
import type { Result } from '../app.contract'
import { pointsSourceOf } from '../points-source'
import type { PointsSource } from '../points-source'
import { deviceButton, deviceEffectsOf, NO_VIEWER_FILE } from './device-effects'
import type { AllowedAction, ViewIdentity } from './row-view'

type Points = Result<'loadInbox'>['points']
type PointsSession = Points['sessions'][number]
export type PointsRow = Points['rows'][number]
type Button = Result<'loadInbox'>['asks'][number]['actions'][number]

/** The command of the button that opens the page of a question's points, which the client does itself. */
export const OPENS_POINTS = 'points'

export const NO_POINTS: Points = { sessions: [], rows: [] }

/** Whether a host that lists `remoteActions` takes the answers of the page of a question's points. */
export const hasPointsPage = (remoteActions: readonly string[]): boolean => remoteActions.includes('answer-points')

/** Whether `row` has the button to the page of its points, for a host that lists `remoteActions`. */
export const canAnswerPoints = (row: Pick<RowView, 'state' | 'item'>, remoteActions: readonly string[]): boolean =>
  row.state.is === 'open' && row.item?.points !== undefined && hasPointsPage(remoteActions)

export const answerPointsButton = (id: string, emphasis: 'primary' | 'normal'): Button => ({
  key: `points:${id}`,
  ...ANSWER_POINTS,
  emphasis,
  primary: emphasis === 'primary',
  out: false,
  disabled: false,
  input: false,
  opensFile: false,
  ...NO_VIEWER_FILE,
  reason: '',
  command: OPENS_POINTS,
  icon: '',
  pendingText: '',
})

type PointsInput = {
  state: Session
  view: SessionView
  binding: ViewIdentity
  actions: readonly string[]
  versions: ReadonlyMap<string, string>
  allowed: Map<string, AllowedAction>
  otherMachine: OtherMachine | null
  /** The questions with words or answers on a device that shows this page. */
  drafted: readonly string[]
}

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Each picture that the points of `source` show, or that an answer to one was given to. */
function pictureKeys({ items, closed, lastActions }: PointsSource, binding: ViewIdentity): Map<string, string> {
  const points = [...items, ...closed.flatMap(({ item }) => item ?? [])].flatMap(item => item.points ?? [])
  const answers = Object.values(lastActions).flatMap((last): PointAnswer[] =>
    [last.points, ...(last.earlierSends ?? []).map(send => send.points)].flatMap(sent => Object.values(sent ?? {})),
  )
  const previews = [
    ...points.flatMap(({ preview, beforePreview, answer }) => [preview, beforePreview, answer?.on.preview]),
    ...answers.map(({ on }) => on.preview),
  ]
  const paths = new Set(previews.flatMap(preview => (preview && isPicture(preview) ? [preview] : [])))

  return new Map([...paths].map(path => [sha256([binding, 'point-picture', path]), path]))
}

/** The question `row` of the page's lists, with the keys of its Send and of the buttons beside its points. */
function pointsRow(row: RowView, { binding, versions, allowed }: PointsInput): PointsRow {
  const { id } = row
  const version = versions.get(id) ?? ''
  const isOpen = row.state.is === 'open'
  const key = isOpen ? sha256([binding, version, id, 'answer-points']) : ''
  if (isOpen) allowed.set(key, { press: { action: 'answer-points', id, answers: {} }, disabled: false })
  const opens = (isOpen ? (row.item?.points ?? []) : []).flatMap(({ name }) => {
    const press = { action: 'open-point' as const, id, name }
    const effects = deviceEffectsOf(localEffects(row, press))
    if (effects === null) return []
    const openKey = sha256([binding, version, press])
    allowed.set(openKey, { press, disabled: false, localEffects: effects })

    return [{ name, key: openKey, ...deviceButton(effects) }]
  })

  return { row: id, session: '', id, version, key, opens }
}

/**
 * The questions with points of one session, for a client that draws their page, and the paths of their pictures by key.
 * `finalizeSessionSnapshot` names the session.
 */
export function projectPoints(input: PointsInput): { points: Points; pictures: Map<string, string> } {
  const source = hasPointsPage(input.actions) ? pointsSourceOf(input.state, input.otherMachine, input.drafted) : null
  if (source === null) return { points: NO_POINTS, pictures: new Map() }
  const pictures = pictureKeys(source, input.binding)
  const text = JSON.stringify(source)
  const session: PointsSession = {
    session: '',
    version: sha256(text),
    source: text,
    pictures: [...pictures].map(([key, path]) => ({ key, path })),
  }
  const rows = input.view.needsYou.questions.filter(row => row.item?.points !== undefined)

  return { points: { sessions: [session], rows: rows.map(row => pointsRow(row, input)) }, pictures }
}

/** `points` with each session and row that has no session yet in `session`, and with no Send in one that is read only. */
export const pointsOf = (points: Points, session: string, isReadOnly: boolean): Points => ({
  sessions: points.sessions.map(s => (s.session === '' ? { ...s, session } : s)),
  rows: points.rows.map(row => ({ ...row, session: row.session || session, key: isReadOnly ? '' : row.key })),
})

/** The points of several lists on one page, with each session once. */
export function joinedPoints(...lists: readonly Points[]): Points {
  const sessions = new Map(lists.flatMap(({ sessions }) => sessions.map(s => [s.session, s] as const)))
  const rows = new Map(lists.flatMap(({ rows }) => rows.map(r => [r.row, r] as const)))

  return { sessions: [...sessions.values()], rows: [...rows.values()] }
}
