import { expectedUser, localOrigins, origin, port } from './connection-settings'
import { hashOf, isDevice } from './devices'
import { accessPage, linkedPage, pairPage, unreadablePage } from './access-pages'
import { UnreadablePathError } from './private-files'

/** Which address a request came to: the helper's own on this Mac, or the private one Tailscale Serve forwards. */
export type Entrance = 'local' | 'private'

export type Refusal = { ok: false; status: number; error: string; code?: string; page: string | null }
/** `isPaired` asks again whether the device that made the request still has its key. */
type CallerCheck = { ok: true; origin: string; isPaired: () => Promise<boolean> } | Refusal

export const COOKIE = `inbox-${port}`
const DEVICE_REFUSAL = 'This device cannot access this Inbox.'
const LOCAL_BROWSER_REFUSAL =
  'This browser has no access to Inbox, or its access ended. On your Mac, run “bun run open” in Inbox’s exact folder.'
const PRIVATE_BROWSER_REFUSAL = 'This browser is not paired. Reload the page to pair it.'
const APP_REFUSAL =
  'This version of Inbox can’t be paired. Install the newest Inbox app on this iPhone, then run “bun run pair” on the Mac that runs Inbox.'
export const UNREADABLE_REFUSAL = {
  status: 503,
  error: 'Inbox can’t read its paired devices. Run “bun run devices” on the Mac that runs Inbox.',
  code: 'keys-unreadable',
}

const hostOf = (address: string) => new URL(address).host
const localHosts = new Set([...localOrigins].map(hostOf))
const privateHost = hostOf(origin)
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'tailscale-user-login']
const ARTIFACT_PATH = /^\/api\/artifacts\/[a-f0-9]{64}$/
const PREVIEW_FILE_PATH = /^\/api\/previews\/[a-f0-9]{64}\//
const PREVIEW_TAB_PATH = /^\/preview\/(?:open|[a-f0-9]{64}(?:\/file)?)$/
export const ICON_PATH = '/assets/icon.png'

/** The entrance the request's Host names, or null for any other Host and for a forwarded request with a local one. */
export function entranceOf(request: Request): Entrance | null {
  const host = request.headers.get('host')?.toLowerCase() ?? ''
  if (localHosts.has(host)) return PROXY_HEADERS.some(name => request.headers.has(name)) ? null : 'local'
  return host === privateHost ? 'private' : null
}

/**
 * Whether the request is for a file a row opened, whose address holds that file's token. The page that asks is sealed, so
 * a browser sends no cookie with it, calls it another site, and gives its origin as `null` or not at all.
 */
export const isPreviewFile = (request: Request) =>
  request.method === 'GET' && PREVIEW_FILE_PATH.test(new URL(request.url).pathname)

/** Whether a browser is loading a preview's own tab. Safari says such a tab comes from another site, even from Inbox. */
const isPreviewTabLoad = (request: Request) =>
  request.method === 'GET' &&
  request.headers.get('sec-fetch-mode') === 'navigate' &&
  request.headers.get('sec-fetch-dest') === 'document' &&
  PREVIEW_TAB_PATH.test(new URL(request.url).pathname)

/** Whether a page Inbox did not serve made the request. A page on another port of the same host reads as `same-site`. */
export function isFromAnotherPage(request: Request): boolean {
  const from = request.headers.get('origin')
  const isKnownOrigin = from === null || from === origin || localOrigins.has(from)
  if (isPreviewFile(request)) return !isKnownOrigin && from !== 'null'
  const site = request.headers.get('sec-fetch-site')
  const isOwnOrTyped = site === null || site === 'same-origin' || site === 'none' || isPreviewTabLoad(request)
  return !isKnownOrigin || !isOwnOrTyped
}

const BROWSER_HEADERS = ['origin', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest']

/** Whether a browser sent the request. The iPhone app sends none of these, and a page cannot take them out. */
export const isFromBrowser = (request: Request) => BROWSER_HEADERS.some(name => request.headers.has(name))

const isOwnerLogin = (request: Request) =>
  expectedUser !== '' && request.headers.get('tailscale-user-login') === expectedUser

const isPageLoad = (request: Request) =>
  request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html')

/** Every key the request brings. A page on another port can add a cookie of Inbox's name, so there may be several. */
function keysOf(request: Request): string[] {
  const prefix = `${COOKIE}=`
  const cookies = (request.headers.get('cookie') ?? '').split(/;\s*/).filter(part => part.startsWith(prefix))
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  return [...cookies.map(part => part.slice(prefix.length)), ...(bearer === undefined ? [] : [bearer])]
}

type KeyState = { is: 'paired'; device: string } | { is: 'not-paired' | 'unreadable' }

async function keyStateOf(request: Request): Promise<KeyState> {
  let state: KeyState = { is: 'not-paired' }
  for (const device of keysOf(request).map(hashOf))
    try {
      if (await isDevice(device)) return { is: 'paired', device }
    } catch (error) {
      if (!(error instanceof UnreadablePathError)) throw error
      state = { is: 'unreadable' }
    }
  return state
}

/** What a caller may load from the private address with no key: an opened file, and the icon Safari fetches alone. */
const isKeyless = (request: Request) => {
  if (request.method !== 'GET') return false
  const { pathname } = new URL(request.url)
  return pathname === ICON_PATH || ARTIFACT_PATH.test(pathname)
}

const refusedDevice = (page: string | null = null): Refusal => ({ ok: false, status: 403, error: DEVICE_REFUSAL, page })

/** The refusal of a request that names no known host, comes from another page, or lacks the owner's login. */
export function checkSender(request: Request, entrance: Entrance | null): Refusal | null {
  if (entrance === null) return refusedDevice()
  if (isFromAnotherPage(request)) return refusedDevice(isPageLoad(request) ? linkedPage() : null)
  return entrance === 'private' && !isOwnerLogin(request) ? refusedDevice() : null
}

/** Whether the caller at `entrance` may use Inbox. Every route that gives or asks for no key itself asks this. */
export async function checkCaller(request: Request, entrance: Entrance | null): Promise<CallerCheck> {
  const refusal = checkSender(request, entrance)
  if (refusal !== null) return refusal
  const isPrivate = entrance === 'private'
  const ownOrigin = isPrivate ? origin : `http://${request.headers.get('host')?.toLowerCase()}`
  if (isPreviewFile(request) || (isPrivate && isKeyless(request)))
    return { ok: true, origin: ownOrigin, isPaired: async () => false }

  const keyState = await keyStateOf(request)
  if (keyState.is === 'paired')
    return { ok: true, origin: ownOrigin, isPaired: () => isDevice(keyState.device).catch(() => false) }
  if (keyState.is === 'unreadable')
    return { ok: false, ...UNREADABLE_REFUSAL, page: isPageLoad(request) ? unreadablePage() : null }
  const browserRefusal = isPrivate ? PRIVATE_BROWSER_REFUSAL : LOCAL_BROWSER_REFUSAL
  const page = isPrivate ? pairPage() : accessPage()
  return {
    ok: false,
    status: 403,
    error: isFromBrowser(request) ? browserRefusal : APP_REFUSAL,
    code: 'not-paired',
    page: isPageLoad(request) ? page : null,
  }
}
