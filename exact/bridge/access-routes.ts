import { createHash } from 'node:crypto'
import { HELPER_HEADER } from '../wire-schema'
import { isCodeKnown, MAX_DEVICES, PAIR_CODE, tradeCode, type Trade } from './access-codes'
import { ENTER_SCRIPT, enteredPage, notSavedPage, openAgainPage, pairPage, unreadablePage } from './access-pages'
import {
  checkSender,
  COOKIE,
  isFromAnotherPage,
  isFromBrowser,
  UNREADABLE_REFUSAL,
  type Entrance,
  type Refusal,
} from './caller'
import { localOrigins, origin } from './connection-settings'
import { deviceName } from './device-name'
import type { AccessKind } from './devices'
import { UnreadablePathError } from './private-files'

const COOKIE_SECONDS = 400 * 24 * 60 * 60
const CODE_PATH = '/api/code/'
const NOT_SAVED = 'Inbox could not save this device’s access. The helper’s log on the Mac says why.'

type Problem = { status: number; error: string; code?: string }

export const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  Response.json(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      [HELPER_HEADER]: '1',
      ...extraHeaders,
    },
  })

const PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
const ENTER_SCRIPT_HASH = createHash('sha256').update(ENTER_SCRIPT).digest('base64')

const html = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-security-policy': PAGE_POLICY,
      'content-type': 'text/html; charset=utf-8',
      'referrer-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  })

export const refusalResponse = ({ page, status, error, code }: Refusal) =>
  page === null ? json({ error, code }, status) : html(page, status)

function problemOf(trade: Exclude<Trade, { state: 'done' }>): Problem {
  if (trade.state === 'full')
    return {
      status: 403,
      error: `Inbox already has ${MAX_DEVICES} paired devices. Remove one with “bun run devices” on the Mac that runs Inbox, then enter the code again.`,
    }
  if (trade.state === 'ended')
    return {
      status: 403,
      error: 'That code has ended. Run “bun run pair” again on the Mac that runs Inbox, then enter the new code.',
    }
  const tries = trade.triesLeft === 1 ? '1 try' : `${trade.triesLeft} tries`
  return { status: 403, error: `That code did not match. ${tries} left.` }
}

async function tradeSafely(kind: AccessKind, code: string, name: string): Promise<Trade | Problem> {
  try {
    return await tradeCode(kind, code, name)
  } catch (error) {
    console.error('A device’s access could not be saved:', error instanceof Error ? error.message : String(error))
    return error instanceof UnreadablePathError ? UNREADABLE_REFUSAL : { status: 500, error: NOT_SAVED }
  }
}

const typedCode = async (request: Request) => new URLSearchParams(await request.text()).get('code') ?? ''
const isSecure = (entrance: Entrance) => entrance === 'private' && origin.startsWith('https:')

const enterWith = (key: string, entrance: Entrance) =>
  html(enteredPage(), 200, {
    'content-security-policy': `${PAGE_POLICY}; script-src 'sha256-${ENTER_SCRIPT_HASH}'`,
    'set-cookie': `${COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_SECONDS}${isSecure(entrance) ? '; Secure' : ''}`,
  })

/**
 * Trades the code `bun run open` made for this browser's own key, kept as a cookie. The page that posts the code is a
 * file, so the post comes from another site and the code is its only proof. The answer is a page and no redirect:
 * a browser leaves a SameSite=Strict cookie out of a redirect that began on another site.
 */
async function openBrowser(request: Request): Promise<Response> {
  const name = deviceName(request.headers.get('user-agent') ?? '', true)
  const trade = await tradeSafely('open', await typedCode(request), name)
  if ('status' in trade) return html(trade.code === undefined ? notSavedPage() : unreadablePage(), trade.status)
  return trade.state === 'done' ? enterWith(trade.key, 'local') : html(openAgainPage(), 403)
}

/** Trades the code `bun run pair` made for a key: as a cookie for a browser, and in the answer for the iPhone app. */
async function pairDevice(request: Request, entrance: Entrance): Promise<Response> {
  const isBrowser = isFromBrowser(request)
  const refuse = ({ status, error, code }: Problem) =>
    isBrowser ? html(pairPage(error), status) : json({ error, code }, status)

  const code = (await typedCode(request)).replace(/\s/g, '')
  if (!PAIR_CODE.test(code)) return refuse({ status: 400, error: 'Enter the 8 digits of the code.' })
  const trade = await tradeSafely('pair', code, deviceName(request.headers.get('user-agent') ?? '', isBrowser))
  if ('status' in trade) return refuse(trade)
  if (trade.state !== 'done') return refuse(problemOf(trade))
  return isBrowser ? enterWith(trade.key, entrance) : json({ key: trade.key })
}

/** The answer of the routes a device calls before it has a key, or null for any other route. */
export async function accessRoute(request: Request, entrance: Entrance | null): Promise<Response | null> {
  if (entrance === null) return null
  const { pathname } = new URL(request.url)
  const isLocal = entrance === 'local'
  if (isLocal && request.method === 'POST' && pathname === '/open') return openBrowser(request)

  const isCodeQuestion = isLocal && request.method === 'GET' && pathname.startsWith(CODE_PATH)
  if (isCodeQuestion && !isFromAnotherPage(request))
    return json({ isKnown: await isCodeKnown(pathname.slice(CODE_PATH.length)) })

  const canPairHere = !isLocal || localOrigins.has(origin)
  const isPairing = request.method === 'POST' && pathname === '/pair' && canPairHere
  if (!isPairing) return null
  const refusal = checkSender(request, entrance)
  return refusal === null ? pairDevice(request, entrance) : refusalResponse(refusal)
}
