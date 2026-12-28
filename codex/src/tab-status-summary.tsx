import { CHANGE_WORD_GAP } from '../../core/view/steps-note'
import type { NoteChange, StepsNote } from '../../core/view/steps-note'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import { WAS_LEVEL } from '../../core/view/status-page-parts'
import { Icon, inputOf, keyClass } from './row-actions'
import { clickFold, toggleStatusFold } from './tab-fold-all'
import { lineMotion } from './tab-line-steps'
import { markClassOf, MarkGlyph } from './tab-parts'
import { ChangedText, levelClass, WasText } from './tab-status-name'
import { goalHeadMotion, noteMotion, noteTextMotion, SESSION_ID } from './tab-status-steps'
import type { HeadLine, NoteText } from './tab-status-steps'
import { pressRow } from './tab-ui'

const SENT_LABEL = `✓ ${CONTINUED_LABEL}`

/** Tell the agent to continue. It keeps the width of both its labels, so it does not change size as it is pressed. */
function ContinueButton({ isSent }: { isSent: boolean }) {
  return (
    <button
      type="button"
      class={`${keyClass('primary')}${isSent ? ' out' : ''}`}
      disabled={isSent}
      onClick={e => pressRow({ action: 'resume', id: SESSION_ID }, inputOf(e))}
    >
      <span class="key-label" data-room={isSent ? CONTINUE_LABEL : SENT_LABEL}>
        {isSent ? SENT_LABEL : CONTINUE_LABEL}
      </span>
    </button>
  )
}

/** A line under the goal's text: what the goal was, the summary, Tell the agent to continue, or why that did not arrive. */
export function HeadLineView({ line }: { line: HeadLine }) {
  const motion = lineMotion(goalHeadMotion(line.id))
  if (line.id === 'continue')
    return (
      <div class="continue" {...motion}>
        <ContinueButton isSent={line.isSent} />
      </div>
    )
  if (line.id === 'failure')
    return (
      <p class={line.isError ? 'continue-failure tone-error' : 'continue-failure muted'} {...motion}>
        {line.text}
      </p>
    )
  if (line.id === 'was')
    return (
      <p class={levelClass(WAS_LEVEL)} {...motion}>
        <WasText was={line.text} />
      </p>
    )

  return (
    <p {...motion}>
      <ChangedText text={line.text} />
    </p>
  )
}

const ChangeLine = ({ mark, tone, name, word }: NoteChange) => (
  <div class="since-change">
    <span class={markClassOf(tone, false)}>
      <MarkGlyph text={mark} />
    </span>
    <div>
      {name}
      {word === null ? null : (
        <span class="muted unbroken">
          {CHANGE_WORD_GAP}
          {word}
        </span>
      )}
    </div>
  </div>
)

/** What changed while the person was away. The whole title line opens and shuts it. */
export function SinceNote({ note, isOpen, text }: { note: StepsNote; isOpen: boolean; text: NoteText[] }) {
  return (
    <div class="since" {...lineMotion(noteMotion(note.id))}>
      <div class="since-box">
        <button
          type="button"
          class="since-title"
          aria-expanded={isOpen}
          onClick={e => clickFold(e, isOpen, () => toggleStatusFold(note.foldId))}
        >
          {note.title}
          <Icon name={isOpen ? 'down' : 'right'} />
        </button>
        {text.map(l => (
          <div key={l.id} class="since-text" {...lineMotion(noteTextMotion(l.id))}>
            {l.changes.map(c => (
              <ChangeLine key={c.id} {...c} />
            ))}
            {l.decided.length === 0 ? null : (
              <div class="since-decided">
                {l.decidedTitle === null ? null : <div class="muted">{l.decidedTitle}</div>}
                {l.decided.map(({ id, text, why }) => (
                  <div key={id}>
                    {text}
                    {why === null ? null : <span class="muted"> {why}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
