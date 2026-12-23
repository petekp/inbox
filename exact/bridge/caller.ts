import { expectedUser, localOrigins, origin, port } from './connection-settings'
import { finishOpening, isBrowserKey } from './browser-keys'
import { accessPage, enteredPage, linkedPage, notSavedPage, openAgainPage } from './access-pages'

/** Which address a request came to: the helper's own on this Mac, or the private one Tailscale Serve forwards. */
type Entrance = 'local' | 'private'

type CallerCheck = { ok: true; origin: string } | { ok: false; error: string; page: string | null }

const COOKIE = `inbox-${port}`
const COOKIE_SECONDS = 400 * 24 * 60 * 60
const DEVICE_REFUSAL = 'This device cannot access this Inbox.'
const BROWSER_REFUSAL =
  'This browser has no access to Inbox, or its access ended. On your Mac, run “bun run open” in Inbox’s exact folder.'

const hostOf = (address: string) => new URL(address).host
const localHosts = new Set([...localOrigins].map(hostOf))
const privateHost = hostOf(origin)
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'tailscale-user-login']

/** The entrance the request's Host names, or null for any other Host and for a forwarded request with a local one. */
export function entranceOf(request: Request): Entrance | null {
  const host = request.headers.get('host')?.toLowerCase() ?? ''
  if (localHosts.has(host)) return PROXY_HEADERS.some(name => request.headers.has(name)) ? null : 'local'
  return host === privateHost ? 'private' : null
}

/** Whether a page Inbox did not serve made the request. A page on another port of the same host reads as `same-site`. */
function isFromAnotherPage(request: Request): boolean {
  const from = request.headers.get('origin')
  const isKnownOrigin = from === null || from === origin || localOrigins.has(from)
  const site = request.headers.get('sec-fetch-site')
  const isOwnOrTyped = site === null || site === 'same-origin' || site === 'none'
  return !isKnownOrigin || !isOwnOrTyped
}

/** Whether any cookie of Inbox's name holds a saved key. A page on another port can add one of the same name. */
async function hasBrowserKey(request: Request): Promise<boolean> {
  const prefix = `${COOKIE}=`
  const cookies = (request.headers.get('cookie') ?? '').split(/;\s*/).filter(part => part.startsWith(prefix))
  const isSaved = await Promise.all(cookies.map(part => isBrowserKey(part.slice(prefix.length)).catch(() => false)))
  return isSaved.includes(true)
}

const isOwnerLogin = (request: Request) =>
  expectedUser !== '' && request.headers.get('tailscale-user-login') === expectedUser

const isPageLoad = (request: Request) =>
  request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html')

/** Whether the caller at `entrance` may use Inbox. Every route but `openBrowser` asks this one function. */
export async function checkCaller(request: Request, entrance: Entrance | null): Promise<CallerCheck> {
  const refused = { ok: false as const, error: DEVICE_REFUSAL, page: null }
  if (entrance === null) return refused
  if (isFromAnotherPage(request)) return { ...refused, page: isPageLoad(request) ? linkedPage() : null }
  if (entrance === 'private') return isOwnerLogin(request) ? { ok: true, origin } : refused
  if (await hasBrowserKey(request)) return { ok: true, origin: `http://${request.headers.get('host')?.toLowerCase()}` }
  return { ok: false, error: BROWSER_REFUSAL, page: isPageLoad(request) ? accessPage() : null }
}

const html = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      'content-type': 'text/html; charset=utf-8',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  })

export const accessRefusedPage = (page: string) => html(page, 403)

/**
 * Trades the code `bun run open` made for this browser's own key, kept as a cookie. The page that posts the code is a
 * file, so the post comes from another site and the code is its only proof. The answer is a page and no redirect:
 * a browser leaves a SameSite=Strict cookie out of a redirect that began on another site.
 */
export async function openBrowser(request: Request): Promise<Response> {
  const code = new URLSearchParams(await request.text()).get('code') ?? ''
  let key: string | null
  try {
    key = await finishOpening(code)
  } catch (error) {
    console.error('A browser’s access could not be saved:', error instanceof Error ? error.message : String(error))
    return html(notSavedPage(), 500)
  }
  if (key === null) return html(openAgainPage(), 403)
  return html(enteredPage(), 200, {
    'set-cookie': `${COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_SECONDS}`,
  })
}
