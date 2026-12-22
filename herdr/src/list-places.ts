import { shownTabs } from '../../core/view/tabs'
import type { LookTab } from './draw'
import type { HomeKey } from './session-homes'

/** How many sessions keep where their tabs were scrolled. */
export const SCROLLED_SESSIONS = 8

/** Names a list whose scroll position the look keeps: All, Help, or one tab of a session. */
export type ListPlace = string

const TABS: readonly LookTab[] = ['group', ...shownTabs().map(t => t.id)]
const placeIn = (slot: number, tab: LookTab): ListPlace => `${slot} ${tab}`

/** Every place there is. gpui-kit makes a scroll handle only in a view's `init`, so sessions share a set number. */
export const LIST_PLACES: readonly ListPlace[] = [
  'all',
  'help',
  ...Array.from({ length: SCROLLED_SESSIONS }, (_, slot) => TABS.map(tab => placeIn(slot, tab))).flat(),
]

/** Which places each session's tabs use. A session past the limit takes those of the one shown longest ago. */
export class SessionPlaces {
  /** The session in each slot, and the slots from the one used last to the one used longest ago. */
  private readonly homes: (HomeKey | null)[] = Array.from({ length: SCROLLED_SESSIONS }, () => null)
  private slots: number[] = this.homes.map((_, slot) => slot)

  /** The place of `tab` of a session, and the places to scroll back to their tops, which another session used. */
  of(homeKey: HomeKey, tab: LookTab): { place: ListPlace; taken: ListPlace[] } {
    const own = this.homes.indexOf(homeKey)
    const slot = own >= 0 ? own : (this.slots.at(-1) ?? 0)
    this.homes[slot] = homeKey
    this.slots = [slot, ...this.slots.filter(s => s !== slot)]

    return { place: placeIn(slot, tab), taken: own >= 0 ? [] : this.placesIn(slot) }
  }

  /** Every place of a session's tabs. */
  allOf(homeKey: HomeKey): ListPlace[] {
    return TABS.map(tab => this.of(homeKey, tab).place)
  }

  private placesIn(slot: number): ListPlace[] {
    return TABS.map(tab => placeIn(slot, tab))
  }
}
