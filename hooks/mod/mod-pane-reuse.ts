import type { RenderElement, RenderInput, SiteScroll } from 'claude-code'

import type { Mod } from './mod-ports'
import { paneState, sessionState } from './mod-state'

/** Draws the pane's tree over a position of its window: the parts that read the window, around what the drawing built. */
type PlaceTree = (scroll: SiteScroll, now: number) => RenderElement

/**
 * How long a drawing's tree stands for asks that change only where the window is. Content that changes with time,
 * such as ages and notes that come due, redraws through a state write, so this bounds only what a drawing caught by
 * chance.
 */
const REUSE_MS = 1000

const builds = new Map<RenderInput<'Pane'>['surface'], { inputs: string; at: number; place: PlaceTree }>()

/**
 * Everything the pane draws from but where its window stands: the versions of the state it reads, the engine's
 * props but the offset, and the fields outside the state that the drawing reads.
 */
export async function paneInputs(m: Pick<Mod, 'atoms'>, e: RenderInput<'Pane'>): Promise<string> {
  const versions = await m.atoms.paneVersions(e.surface === 'terminal')
  const { scroll, ...props } = e.props
  const kept = [
    paneState.listInput,
    paneState.nextPressId,
    paneState.drawsTerminal,
    paneState.isOpenUnheard,
    paneState.isOpenWaiting,
    paneState.fieldWithoutKeys,
    sessionState.isSendHeld,
    sessionState.isReadingAgain,
    sessionState.resuming,
  ]

  return JSON.stringify([versions, e.surface, e.viewport ?? null, props, scroll.bodyRows, kept])
}

/**
 * The last drawing's tree placed over the window as it stands now, when nothing else changed since that drawing.
 * The engine asks the pane again after every move through `$.ui.scroll`, as when a key steps to a row below the
 * window, so this spares building the whole tree twice for one key.
 */
export function placedAgain(e: RenderInput<'Pane'>, inputs: string, now: number): RenderElement | null {
  const built = builds.get(e.surface)
  if (built?.inputs !== inputs || now - built.at > REUSE_MS) return null

  return built.place(e.props.scroll, now)
}

export function keepBuild(e: RenderInput<'Pane'>, inputs: string, now: number, place: PlaceTree) {
  builds.set(e.surface, { inputs, at: now, place })
}
