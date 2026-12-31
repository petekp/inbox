import { record } from './client-view'
import type { Args, Result } from './app.contract.d.ts'

type Request = (path: string, init: RequestInit) => Promise<unknown>

let viewing: { session: string; since: number } | null = null

/** The visit to `session`'s page, which starts when the app first asks for it. */
export function visitTo(session: string): { since: number } {
  if (viewing?.session !== session) viewing = { session, since: 0 }
  return viewing
}

/** When the visit to `session`'s page started by the helper's clock, or 0 when another page shows. */
export const shownSince = (session: string): number => (viewing?.session === session ? viewing.since : 0)

type Viewer = {
  session: string
  id: string
  generation: number
  sequence: number
  active: boolean
  tab: string
  startedAt: number
  shownRows: string[]
  seenAt: number
}
let activeViewer: Viewer | null = null
let viewerId = ''
/** The id of this client, which the helper keeps its lists by, from the first load on. */
export const ownViewerId = (): string =>
  (viewerId ||= `viewer-${Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')}`)
let generation = 0
export const viewerFor = (session: string) => (activeViewer?.session === session ? activeViewer : null)

/** Tells the helper what this device shows and holds, and that it left the page it showed before. */
export async function heartbeat(
  [session, active, tab, replies, drafted, shownRows, seenAt, clientNow, listActive]: Args<'heartbeat'>,
  request: Request,
): Promise<Result<'heartbeat'>> {
  const hostTab = tab === 'status' ? 'overview' : tab === 'asks' || tab === 'sessions' ? 'needsYou' : tab
  const previous = activeViewer
  const leaving = previous && (previous.session !== session || previous.tab !== hostTab || !active)
  if (leaving) {
    activeViewer = null
    if (viewing?.session === previous.session && (!active || previous.session !== session)) viewing = null
    previous.sequence += 1
    await request('/api/viewer', {
      method: 'POST',
      body: JSON.stringify({
        session: previous.session,
        id: previous.id,
        generation: previous.generation,
        sequence: previous.sequence,
        active: false,
        replies: [],
        drafted: [],
        shownRows: previous.shownRows,
        seenAt: previous.seenAt,
        tab: previous.tab,
        listActive: false,
        visibleForMs: Math.max(0, clientNow - previous.startedAt),
      }),
    }).catch(() => undefined)
  }
  if (!active) {
    const prev = previous?.session === session ? previous : null
    return {
      enabled: true,
      generation: prev?.generation ?? 0,
      sequence: prev?.sequence ?? 0,
      expiresAt: 0,
      hostNow: clientNow,
      released: true,
    }
  }
  let viewer = viewerFor(session)
  if (!viewer) {
    viewer = {
      session,
      id: ownViewerId(),
      generation: 0,
      sequence: 0,
      active: false,
      tab: hostTab,
      startedAt: clientNow,
      shownRows: [],
      seenAt: 0,
    }
    activeViewer = viewer
  }
  if (active && !viewer.active) {
    viewer.generation = ++generation
    viewer.startedAt = clientNow
  }
  viewer.active = active
  viewer.tab = hostTab
  viewer.shownRows = hostTab === 'overview' ? shownRows : []
  viewer.seenAt = seenAt
  viewer.sequence += 1
  const result = await request('/api/viewer', {
    method: 'POST',
    body: JSON.stringify({
      session,
      id: viewer.id,
      generation: viewer.generation,
      sequence: viewer.sequence,
      active,
      replies,
      drafted,
      tab: hostTab,
      shownRows: viewer.shownRows,
      seenAt,
      visibleForMs: Math.max(0, clientNow - viewer.startedAt),
      listActive,
    }),
  })
  if (
    !record(result) ||
    typeof result.enabled !== 'boolean' ||
    typeof result.released !== 'boolean' ||
    !['generation', 'sequence', 'expiresAt', 'hostNow'].every(k => typeof result[k] === 'number')
  )
    throw new Error('The viewer acknowledgment could not be read.')
  if (
    result.enabled &&
    result.generation === viewer.generation &&
    (result.released || Number(result.expiresAt) <= Number(result.hostNow))
  )
    viewer.active = false
  return {
    enabled: result.enabled,
    generation: Number(result.generation),
    sequence: Number(result.sequence),
    expiresAt: Number(result.expiresAt),
    hostNow: Number(result.hostNow),
    released: result.released,
  }
}
