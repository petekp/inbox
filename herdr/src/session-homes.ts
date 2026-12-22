import { REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import type { SessionKey } from '../../core/domain/session-tree'
import type { Place } from './place'
import { PressQueue } from './press-queue'

export type PlaceFactory = (machine: string | null, labelledHome?: string | null) => Place

/** Names a session and the app home it is read under, for one page and one press queue. */
export type HomeKey = string

/**
 * Two terminals on another machine can run one session id under two app homes, and those are two sessions. This
 * computer reads every session from Herdr's own app home, whatever home a terminal's label names.
 */
const homeKeyOf = (key: SessionKey, machine: string | null, appHome: string | null): HomeKey =>
  machine === null ? key : `${key} ${appHome ?? ''}`

/** Where each session is read and pressed, and its one press queue, for each app home it is read under. */
export class SessionHomes {
  private readonly places = new Map<string, Place>()
  private readonly queues = new Map<HomeKey, PressQueue>()

  /** `hasPage` is whether the pane keeps the session's page, whose press ids its queue answers. */
  constructor(
    private readonly placeOn: PlaceFactory,
    private readonly hasPage: (homeKey: HomeKey) => boolean,
  ) {}

  of(
    key: SessionKey,
    machine: string | null,
    appHome: string | null,
  ): { homeKey: HomeKey; place: Place; queue: PressQueue } {
    const homeKey = homeKeyOf(key, machine, appHome)
    const place = this.placeFor(machine, appHome)
    let queue = this.queues.get(homeKey)
    if (!queue) {
      queue = new PressQueue(place.io)
      this.queues.set(homeKey, queue)
    }
    return { homeKey, place, queue }
  }

  private placeFor(machine: string | null, appHome: string | null): Place {
    const placeKey = `${machine ?? ''}\0${appHome ?? ''}`
    let place = this.places.get(placeKey)
    if (!place) {
      place = this.placeOn(machine, appHome)
      this.places.set(placeKey, place)
    }
    return place
  }

  /** Drops the queue of each session not `listed` once its page is gone and its presses ended or expired. */
  dropClosed(listed: ReadonlySet<HomeKey>): void {
    for (const [homeKey, queue] of this.queues) {
      const isKept = listed.has(homeKey) || this.hasPage(homeKey) || queue.holdsPressSince(REMOTE_PRESS_EXPIRY_MS)
      if (!isKept) this.queues.delete(homeKey)
    }
  }
}
