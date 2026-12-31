import { demoSession } from '../../core/view/demo'
import type { Point, Session } from '../../types'

const RULES = [
  ['One reading size', 'Each screen has one size for the words a person reads, and one for the rest.'],
  ['Quiet edges', 'A card has no border until a finger or the pointer is on it.'],
  ['A place for each thing', 'A button keeps its place while the screen changes around it.'],
  ['Motion follows the hand', 'What moves starts where the finger is and keeps its speed when the finger lifts.'],
  ['One color for done', 'Green means done, and nothing else is green.'],
  ['Words before marks', 'A mark never stands alone where a word fits.'],
  ['Nothing waits in silence', 'A press shows what it did in the first frame after it.'],
] as const

/** Asks the first question about seven rules, one by one, with the pictures at `pictures` in turn. */
export function askInPoints(state: Session, pictures: readonly string[]): void {
  const question = state.ledger.items.find(item => item.kind === 'question')
  if (!question) throw new Error('The fixture has no question.')
  const points = RULES.map(([name, text], i): Point => {
    const preview = pictures[i]
    const before = i === 2 ? pictures[pictures.length - 1] : undefined

    return {
      ...{ name, text },
      ...(preview ? { preview } : {}),
      ...(before ? { beforePreview: before } : {}),
      ...(i === 3 ? { opens: 'https://example.com/motion' } : {}),
    }
  })
  Object.assign(question, {
    ...{ ask: 'Approve the seven rules for the new screens?', context: 'Each rule has a picture of one screen.' },
    ...{ options: [], rec: null, recReason: undefined, isDesignChoice: undefined, points },
    ...{ optionDescriptions: undefined, optionPreviews: undefined, previewPage: undefined },
  })
}

export function fixtureSession(now: number): Session {
  const sample = demoSession(now, 'Claude')
  const findings = new Set([...sample.ledger.findings, ...sample.ledger.closedFindings].map(row => row.id))
  const state: Session = JSON.parse(
    JSON.stringify(sample).replace(/"d(\d+)"/g, (_match, number: string) =>
      JSON.stringify(`${findings.has(`d${number}`) ? 'f' : 'i'}${number}`),
    ),
  )
  const question = state.ledger.items.find(item => item.kind === 'question')!
  question.options = ['Pinch', 'Flick', 'Tap', 'Voice', 'Gaze', 'Automatic']
  question.optionDescriptions = {
    ...question.optionDescriptions,
    Tap: 'Tap the frame.',
    Voice: 'Say **dismiss**.',
    Gaze: 'Look away.',
    Automatic: 'Wait for the glance to expire.',
  }
  const task = state.ledger.items.find(item => item.id === 'i14')!
  task.helps.push({ kind: 'link', url: 'https://example.com/inbox-check', name: 'pairing guide' })
  for (const view of Object.values(state.prViews.views)) view.fetchedAt ??= now
  return state
}
