import { localEffects } from '../../core/domain/help-steps'
import type { PointsPage, PointsSend, PointView } from '../../core/view/points-page'
import { feedbackTone } from '../../core/view/feedback'
import type { RowView } from '../../core/view/rows'
import { button, spansOf } from './blocks'
import type { Block, Button } from './blocks'
import { SECTION_GAP, CONTROL_GAP } from './paint-theme'
import type { PointBlock, PointButton, PointPicture } from './points-block'
import { pointFieldId } from './points-place'

/** What the page has of a point's picture: its copy, or why there is none. */
export type PictureShown = PointPicture | { problem: string }

/** What a question's page is drawn from. `unfolded` holds the ids of the pictures shown enlarged. */
type PointsScreen = {
  row: RowView
  unfolded: readonly string[]
  pictureOf: (path: string) => PictureShown
}

export const pointBlockId = (id: string, name: string): string => `says ${pointFieldId(id, name)}`

const changeText = (change: PointView['change']): string | null =>
  change && (change.before.text === null ? change.label : `${change.label}. Before: ${change.before.text}`)

/** What the last press on the point's open button did, as its host saved it. */
const openedLine = ({ open }: PointView, { feedback }: RowView): PointBlock['feedback'] =>
  open?.note && feedback ? { text: open.note, tone: feedbackTone(feedback) } : null

const shows = (label: string, v: PointView): PointButton['shows'] => {
  if (label === 'OK') return v.mark !== 'ok' ? null : v.isSent ? 'sentOk' : 'ok'
  return v.field === null ? null : 'openField'
}

function pointButtons(v: PointView, fieldId: string, row: RowView): PointButton[] {
  const answers = v.buttons.map(({ label, isOn, event }): PointButton => {
    const isOk = label === 'OK'
    const name = isOk && isOn ? '✓ OK' : label

    return {
      ...button(`${fieldId} ${label}`, name, isOk ? 'normal' : 'quiet', { is: 'points', event }),
      shows: shows(label, v),
    }
  })
  if (!v.open) return answers
  const { label, press, isOut } = v.open
  const does = { is: 'press', press, effects: localEffects(row, press), kind: 'local' } as const

  return [...answers, { ...button(`${fieldId} open`, label, 'quiet', does), isOut, shows: null }]
}

function pictureOf(v: PointView, fieldId: string, screen: PointsScreen): Pick<PointBlock, 'picture' | 'noPicture'> {
  if (v.picture === null) return { picture: null, noPicture: v.noPicture }
  const shown = screen.pictureOf(v.picture)
  if ('problem' in shown) return { picture: null, noPicture: `No picture: ${shown.problem}` }
  const id = `picture ${fieldId}`
  const isEnlarged = screen.unfolded.includes(id)
  const label = `${isEnlarged ? 'Shrink' : 'Enlarge'} the picture of ${v.name}`

  return {
    picture: {
      ...shown,
      isEnlarged,
      turn: button(id, label, 'quiet', { is: 'view', change: { toggleFold: id } }),
    },
    noPicture: null,
  }
}

/** A point, then its comment: the open field, else the comment as text, which the two share a place for. */
function pointBlocks(v: PointView, page: PointsPage, screen: PointsScreen): Block[] {
  const fieldId = pointFieldId(page.id, v.name)
  const point: PointBlock = {
    kind: 'point',
    id: pointBlockId(page.id, v.name),
    number: v.number,
    name: v.name,
    text: v.text,
    ...spansOf(v.text),
    change: changeText(v.change),
    ...pictureOf(v, fieldId, screen),
    buttons: pointButtons(v, fieldId, screen.row),
    fieldId,
    hasComment: v.mark === 'comment',
    hint: v.hint,
    feedback: openedLine(v, screen.row),
    gapAbove: SECTION_GAP,
  }
  if (v.field !== null) {
    const field = { rowId: fieldId, buttons: [] }
    return [point, { kind: 'field', id: fieldId, field, isAtEdge: false, gapAbove: CONTROL_GAP, keepsInView: true }]
  }
  if (!v.comment) return [point]
  const event = { type: 'point-field', name: v.name } as const
  const opensField = button(`${fieldId} edit`, `Edit your comment on ${v.name}`, 'quiet', { is: 'points', event })

  return [
    point,
    { kind: 'pointComment', id: fieldId, text: v.comment, isSent: v.isSent, opensField, gapAbove: CONTROL_GAP },
  ]
}

const sendButton = (id: string, send: PointsSend, isMain: boolean): Button =>
  send.press === null
    ? { ...button(id, send.label, 'normal'), isOut: true }
    : button(id, send.label, isMain ? 'primary' : 'normal', {
        is: 'press',
        press: send.press,
        effects: [],
        kind: null,
      })

/** The page of a question's points: the question, each point with its comment, then the buttons that send. */
export function pointsBlocks(page: PointsPage, screen: PointsScreen): Block[] {
  const { id, title, points, send, allGood, okRest, note } = page
  const buttons = [
    sendButton(`${id} send points`, send, true),
    ...(allGood ? [sendButton(`${id} all good`, allGood, false)] : []),
    ...(okRest ? [button(`${id} ok the rest`, okRest.label, 'quiet', { is: 'points', event: okRest.event })] : []),
  ]

  return [
    { kind: 'pointsTitle', id: `points title ${id}`, text: title },
    ...points.flatMap(v => pointBlocks(v, page, screen)),
    { kind: 'pointsEnd', id: `points end ${id}`, buttons, note, gapAbove: SECTION_GAP },
  ]
}
