import { GOAL_RESULT_ID } from '../../core/domain/goal-result'
import type { GoalResultView } from '../../core/view/goal-result-view'
import { resultPictureFit } from '../../core/view/goal-result-view'
import { ActionButton, inputOf, keyClass } from './row-actions'
import { lineMotion } from './tab-line-steps'
import { outOn } from './tab-press'
import { resultPictureSrc } from './tab-result-picture'
import { resultMotion } from './tab-status-steps'
import type { ResultLine } from './tab-status-steps'
import { errorOf, pressRow } from './tab-ui'

type OpenButton = { label: string; isOut: boolean; run: (by: 'key' | 'click') => void }

/** The button as it draws now. It reads what it does while its press is on its way. */
function openButton({ key }: GoalResultView): OpenButton {
  const isOnItsWay = outOn(GOAL_RESULT_ID) !== null

  return {
    label: isOnItsWay ? (key.outLabel ?? key.label) : key.label,
    isOut: isOnItsWay || key.isOut === true,
    run: by => pressRow({ action: 'open-result', id: GOAL_RESULT_ID }, by, { pending: null, kind: key.kind }),
  }
}

/** The whole picture, which takes the press, with the button on its corner. Its box has its size before the picture is there. */
function Picture({
  picture,
  src,
  open,
}: {
  picture: NonNullable<GoalResultView['picture']>
  src: string | undefined
  open: OpenButton
}) {
  const fit = resultPictureFit(picture, Infinity).picture

  return (
    <button
      type="button"
      class="result-picture"
      disabled={open.isOut}
      onClick={e => open.run(inputOf(e))}
      style={{ '--art-width': `${fit.width}px`, '--art-shape': `${picture.width} / ${picture.height}` }}
    >
      <span class="result-art">{src === undefined ? null : <img src={src} alt="" />}</span>
      <span class="result-open">
        <span class={`${keyClass('primary')}${open.isOut ? ' out' : ''}`}>
          <span class="key-label">{open.label}</span>
        </span>
      </span>
    </button>
  )
}

/** What a met goal made, under its bar: its picture, or the button alone when there is none to draw. */
export function ResultView({ line: { id, result } }: { line: ResultLine }) {
  const { picture, givenAt, key } = result
  const src = picture && resultPictureSrc(givenAt)
  const open = openButton(result)
  const error = errorOf(GOAL_RESULT_ID)
  const note = error === null ? result.note : ({ text: error, tone: 'error' } as const)

  return (
    <div class="goal-result" {...lineMotion(resultMotion(id))}>
      {picture === null || src === null ? (
        <ActionButton action={{ ...open, emphasis: key.emphasis }} />
      ) : (
        <Picture picture={picture} src={src} open={open} />
      )}
      {note === null ? null : <p class={note.tone === 'error' ? 'tone-error' : 'muted'}>{note.text}</p>}
    </div>
  )
}
