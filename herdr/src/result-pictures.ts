import type { GoalResultView } from '../../core/view/goal-result-view'
import type { SessionView } from '../../core/view/session-view'
import type { Block } from './blocks'
import type { PictureShown, PointPictures } from './point-pictures'
import { ReadGate, type ReadContext } from './reads'

type Pictures = Pick<PointPictures, 'shownOf' | 'isDue' | 'copy'>

/** The page whose goal made something, and the machine its session runs on, null for this computer. */
type ResultPage = { view: SessionView | null; machine: string | null }

const COPY = 'copy'

/** Copies the picture of what a met goal made, so the look can draw it, and draws once the copy is there. */
export class ResultPictures {
  private readonly copies = new ReadGate()

  constructor(private readonly pictures: Pictures | null) {}

  /** Starts a copy of the picture on `page` when the look has none. */
  check<C extends { notify(): void }>({ view, machine }: ResultPage, cx: ReadContext<C>, now: number): void {
    const { pictures } = this
    const result = view?.statusPage.goal?.result ?? null
    if (pictures === null || !result?.picture) return
    const { path } = result.picture
    if (!pictures.isDue(path, machine, now, result.givenAt)) return
    this.copies.run(`${COPY} ${path}`, true, cx, async copyCx => {
      await pictures.copy(path, machine, result.givenAt)
      copyCx.notify()
    })
  }

  /**
   * `blocks` with the copy of the result's picture, or with its button alone when the file can't be drawn.
   */
  drawnIn(blocks: Block[], machine: string | null): Block[] {
    return blocks.map(b => {
      if (b.kind !== 'result' || b.picture === null) return b
      const shown = this.shownOf(b, b.picture.path, machine)
      if (shown === null) return b

      return { ...b, picture: 'path' in shown ? { ...b.picture, copy: shown.path } : null }
    })
  }

  private shownOf({ givenAt }: Pick<GoalResultView, 'givenAt'>, path: string, machine: string | null): PictureShown {
    return this.pictures?.shownOf(path, machine, givenAt) ?? null
  }
}
