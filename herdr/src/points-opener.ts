import type { PageFollowed } from './follow'
import type { PaneSteps } from './paint-steps'
import type { PointPictures } from './point-pictures'
import { pointsLinks, type PointsLink } from './points-link'
import type { ReducedMotion } from './reduced-motion'
import type { SessionPage } from './session-page'

type Overlays = {
  openOverlay(spec: {
    mod: string
    kind: 'dialog'
    width: number
    height: number
    frame: 'none'
    props: Record<string, unknown>
  }): string
  closeOverlay(id: string): unknown
}

type OpenerPane = {
  readonly steps: PaneSteps
  readonly reducedMotion: ReducedMotion
  /** The page the pane shows next, and what runs on its session's terminal. */
  readonly shownNext: { page: SessionPage; followed: PageFollowed }
}

type Open = { name: string; overlay: string; id: string; link: PointsLink }

let opened = 0

/** Opens and closes the window of a question's points as the pane's page has them open. It covers all of Herdr's window. */
export class PointsOpener {
  private open: Open | null = null

  constructor(
    private readonly herdr: Overlays,
    private readonly pictures: PointPictures,
    private readonly pane: OpenerPane,
  ) {}

  get isOpen(): boolean {
    return this.open !== null
  }

  /** Opens or closes the window as the pane's page has it, and has an open one draw what changed. */
  follow(): void {
    const { page, followed } = this.pane.shownNext
    const isOver = followed.is === 'ended' || followed.is === 'gone'
    if (isOver && page.ui.pointsPage) page.ui = { ...page.ui, pointsPage: null }
    const id = page.ui.pointsPage?.id ?? null
    const { open } = this
    const isSame = open !== null && open.id === id && open.link.page === page
    if (isSame) return open.link.changed()
    this.close()
    if (id !== null) this.show(page, id)
  }

  /** Follows the page once a draw of the pane ended, since Herdr opens nothing during a draw. */
  turned(cx: { timer: { after(ms: number, run: () => void): unknown } }): void {
    const isDue = this.isOpen || Boolean(this.pane.shownNext.page.ui.pointsPage)
    if (isDue) cx.timer.after(0, () => this.follow())
  }

  /** Has an open window draw what a read of the session brought. */
  read(): void {
    this.open?.link.changed()
  }

  close(): void {
    const { open } = this
    this.open = null
    const isStillOpen = open !== null && pointsLinks.delete(open.name)
    if (isStillOpen) this.herdr.closeOverlay(open.overlay)
  }

  private show(page: SessionPage, id: string): void {
    const { steps, reducedMotion } = this.pane
    opened += 1
    const name = `points ${opened}`
    const link: PointsLink = {
      page,
      pictures: this.pictures,
      isMotionReduced: () => reducedMotion.isOn,
      run: (cx, act) => steps.inRow(cx, act),
      changed: () => undefined,
      closed: () => steps.hand(cx => page.apply([{ type: 'leave-points' }], cx)),
    }
    pointsLinks.set(name, link)
    const props = { points: name }
    const overlay = this.herdr.openOverlay({ mod: 'inbox', kind: 'dialog', width: 1, height: 1, frame: 'none', props })
    this.open = { name, overlay, id, link }
  }
}
