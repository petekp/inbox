import type { SessionKey } from '../../core/domain/session-tree'
import { appHomeOf } from './machine'
import type { Place } from './place'
import { PressQueue } from './press-queue'

export type PlaceFactory = (machine: string | null, labelledHome?: string | null) => Place

/** Names a session and the app home it is read under, for one page and one press queue. */
export type HomeKey = string

/** `labelledHome` is the app home a terminal's label last named for it, or null when none has. */
type SessionHome = { homeKey: HomeKey; labelledHome: string | null; place: Place; queue: PressQueue }

/** The app home `home` is read under, or null while neither a label nor its machine has named it. */
const knownHomeOf = ({ labelledHome, place }: SessionHome): string | null => labelledHome ?? appHomeOf(place.appHome())

/**
 * Where each session is read and pressed, and its one press queue, for each app home it is read under. Two terminals
 * on another machine can run one session id under two app homes, and those are two sessions. This computer reads every
 * session from Herdr's own app home, whatever home a terminal's label names.
 */
export class SessionHomes {
  private readonly places = new Map<string, Place>()
  /** Each session's homes, the one listed last first. */
  private readonly homes = new Map<SessionKey, SessionHome[]>()

  /** `hasPage` is whether the pane keeps the session's page, whose press ids its queue answers. */
  constructor(
    private readonly placeOn: PlaceFactory,
    private readonly hasPage: (homeKey: HomeKey) => boolean,
  ) {}

  /**
   * The home of session `key` for a terminal whose label names `appHome`. A terminal that names none is taken for the
   * home listed last, and a home no one had named yet takes the first name it gets.
   */
  of(key: SessionKey, machine: string | null, appHome: string | null): Readonly<SessionHome> {
    const label = machine === null ? null : appHome
    const homes = this.homes.get(key) ?? []
    const home =
      label === null
        ? homes[0]
        : (homes.find(h => knownHomeOf(h) === label) ?? homes.find(h => knownHomeOf(h) === null))
    const listed = home ?? this.newHome(key, machine, label)
    if (label !== null && listed.labelledHome === null) {
      listed.labelledHome = label
      listed.place = this.placeFor(machine, label)
    }
    this.homes.set(key, [listed, ...homes.filter(h => h !== listed)])
    return listed
  }

  private newHome(key: SessionKey, machine: string | null, labelledHome: string | null): SessionHome {
    const place = this.placeFor(machine, labelledHome)
    const homeKey = machine === null ? key : `${key} ${labelledHome ?? ''}`
    return { homeKey, labelledHome, place, queue: new PressQueue(place.io) }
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

  /** Drops the queue of each session not `listed` once its page is gone and it holds no live press. */
  dropClosed(listed: ReadonlySet<HomeKey>): void {
    const places = new Set<Place>()
    for (const [key, homes] of this.homes) {
      const kept = homes.filter(
        ({ homeKey, queue }) => listed.has(homeKey) || this.hasPage(homeKey) || queue.holdsLivePress(),
      )
      for (const home of kept) places.add(home.place)
      if (kept.length > 0) this.homes.set(key, kept)
      else this.homes.delete(key)
    }
    for (const [key, place] of this.places) if (!places.has(place)) this.places.delete(key)
  }
}
