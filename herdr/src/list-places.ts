import { shownTabs, type ShownTab } from '../../core/view/tabs'
import type { HomeKey } from './session-homes'

/** How many sessions keep where their tabs were scrolled. */
export const SCROLLED_SESSIONS = 8

/** Names a list whose scroll position the look keeps: All, Help, or a list of a session's page. */
export type ListPlace = string

/** A list of a session's page: a tab, or the projects that its empty Asks, Finds and PRs share. */
export type PageList = ShownTab | 'projects'

const PAGE_LISTS: readonly PageList[] = [...shownTabs().map(t => t.id), 'projects']
const placeIn = (slot: number, list: PageList): ListPlace => `${slot} ${list}`

/** Every place there is. gpui-kit makes a scroll handle only in a view's `init`, so sessions share a set number. */
export const LIST_PLACES: readonly ListPlace[] = [
  'all',
  'help',
  ...Array.from({ length: SCROLLED_SESSIONS }, (_, slot) => PAGE_LISTS.map(list => placeIn(slot, list))).flat(),
]

/** Which places each session's lists use. A session past the limit takes those of the one shown longest ago. */
export class SessionPlaces {
  /** The session in each slot, and the slots from the one used last to the one used longest ago. */
  private readonly homes: (HomeKey | null)[] = Array.from({ length: SCROLLED_SESSIONS }, () => null)
  private slots: number[] = this.homes.map((_, slot) => slot)

  /** The place of `list` of a session, and the places to scroll back to their tops, which another session used. */
  of(homeKey: HomeKey, list: PageList): { place: ListPlace; taken: ListPlace[] } {
    const own = this.homes.indexOf(homeKey)
    const slot = own >= 0 ? own : (this.slots.at(-1) ?? 0)
    this.homes[slot] = homeKey
    this.slots = [slot, ...this.slots.filter(s => s !== slot)]

    return { place: placeIn(slot, list), taken: own >= 0 ? [] : this.placesIn(slot) }
  }

  /** Every place of a session's lists. */
  allOf(homeKey: HomeKey): ListPlace[] {
    return PAGE_LISTS.map(list => this.of(homeKey, list).place)
  }

  private placesIn(slot: number): ListPlace[] {
    return PAGE_LISTS.map(list => placeIn(slot, list))
  }
}
