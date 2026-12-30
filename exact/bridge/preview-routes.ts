import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { json } from './access-routes'
import { downloadOf } from './artifacts'
import { filePressOf } from './local-actions'
import { kindOf, readAgentFile, viewerType } from './preview-files'
import { besideFile, endPreview, openPreview, previewAt, type Opener, type Preview } from './previews'
import { framePage, optionPage, picturePage, TAB_SCRIPT, tabPage, tabProblemPage, textPage } from './preview-html'

const TAB = /^\/preview\/([a-f0-9]{64})(\/note|\/file)?$/
const FILE = /^\/api\/previews\/([a-f0-9]{64})\/(frame|option|files\/(.*))$/
const BESIDE_USES = new Set(['image', 'font', 'style', 'script', 'video', 'audio', 'track'])
const ENDED = 'This page has closed. Open it again from its row in Inbox.'
const BLOCKED = 'The browser did not open it. Allow pop-ups for Inbox, then try again.'
/** The oldest Chrome checked to close WebRTC for a page with `Connection-Allowlist`. */
const CHROME_THAT_CLOSES_WEBRTC = 159
/** The files beside a page that stay off where its script can send out what they hold. */
const OFF_WHERE_SENT = { types: /^text\/javascript/, words: 'script files' }
const TAB_ARRIVAL_MS = 5000
const OPENING_KEPT_MS = 60_000

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

/** Whether a page's script can send out what it reads: over WebRTC, which the iPhone app and a new Chrome close. */
const canSendOut = ({ isInApp }: Preview, request: Request) =>
  !isInApp &&
  Number(/\bChrome\/(\d+)/.exec(request.headers.get('user-agent') ?? '')?.[1] ?? 0) < CHROME_THAT_CLOSES_WEBRTC

/** Every answer that shows a file or part of one. A policy starts from nothing allowed, and `policy` adds to it. */
export function answer(
  body: string | Blob,
  {
    type = 'text/html; charset=utf-8',
    policy = 'sandbox',
    status = 200,
    headers = {},
  }: {
    type?: string
    policy?: string
    status?: number
    headers?: Record<string, string>
  } = {},
): Response {
  return new Response(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'connection-allowlist': '(response-origin)',
      'content-security-policy': `default-src 'none'; base-uri 'none'; form-action 'none'; ${policy}`,
      'content-type': type,
      'permissions-policy':
        'accelerometer=(), camera=(), clipboard-read=(), clipboard-write=(), display-capture=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=(), web-share=()',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-dns-prefetch-control': 'off',
      ...headers,
    },
  })
}

const refused = () => answer(ENDED, { type: 'text/plain; charset=utf-8', status: 404 })

const tab = (body: string, policy: string, status = 200) =>
  answer(body, {
    status,
    policy: `script-src ${sha256(TAB_SCRIPT)}; style-src 'unsafe-inline'; frame-ancestors 'none'; ${policy}`,
    headers: { 'cross-origin-opener-policy': 'same-origin' },
  })
const problem = (title: string, words: string, status: number) => tab(tabProblemPage(title, words), '', status)

/** The name of the file a tab shows, or why it shows none. */
type TabResult = { name: string; error: string }
type Opening = {
  hasArrived: boolean
  arrived: Promise<void>
  arrive: () => void
  ended: Promise<TabResult>
  end: (result: TabResult) => void
}
/** What each tab a row opened came to, which the row then reports. */
const openings = new Map<string, Opening>()

function openingOf(id: string): Opening {
  const known = openings.get(id)
  if (known) return known
  let arrive = () => {}
  let end = (_result: TabResult) => {}
  const arrived = new Promise<void>(resolve => (arrive = resolve))
  const ended = new Promise<TabResult>(resolve => (end = resolve))
  const opening: Opening = { hasArrived: false, arrived, arrive, ended, end }
  openings.set(id, opening)
  setTimeout(() => openings.delete(id), OPENING_KEPT_MS).unref()
  return opening
}

const openingId = (key: unknown, opening: unknown) => `${String(key)}:${String(opening)}`

/** Whether the tab a press opened reached the helper, and why it could not show its file. */
export async function openedTab(value: unknown): Promise<TabResult> {
  const { key, opening: at } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const opening = openingOf(openingId(key, at))
  await Promise.race([opening.arrived, Bun.sleep(TAB_ARRIVAL_MS)])
  return opening.hasArrived ? opening.ended : { name: '', error: BLOCKED }
}

async function openTab(url: URL, opener: Opener): Promise<Response> {
  const { opening: at, ...press } = Object.fromEntries(url.searchParams)
  const opening = openingOf(openingId(press.key, at))
  opening.hasArrived = true
  opening.arrive()
  try {
    const { source, name } = await filePressOf(press)
    const preview = await openPreview(source, { ...opener, isInApp: false })
    opening.end({ name, error: '' })
    if (preview.kind === 'other') {
      endPreview(preview.token)
      return downloadOf(preview)
    }
    const location = `/preview/${preview.token}`
    return new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } })
  } catch (error) {
    const words = error instanceof Error ? error.message : 'The file could not be opened.'
    opening.end({ name: '', error: words })
    return problem('Inbox can’t show this file', words, 400)
  }
}

function noteOf({ leftOut, hasFilesOff, hasUnreadNames }: Preview): string {
  return [
    hasFilesOff ? `This page’s ${OFF_WHERE_SENT.words} are off in this browser, so some buttons may not work.` : '',
    hasUnreadNames ? 'This page names more files than Inbox reads, so some may not show.' : '',
    leftOut > 0 ? `${leftOut === 1 ? '1 file was' : `${leftOut} files were`} too large or too many to show.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** The picture or PDF a press opens, in one answer to the iPhone's tap. A viewer closed since then reads nothing. */
export async function viewerFile(press: unknown, closed: AbortSignal): Promise<Response> {
  const { source } = await filePressOf(press)
  const { bytes } = await readAgentFile(source.binding, source.path, source.projectFolder, {
    isWanted: async () => !closed.aborted,
  })
  const name = basename(source.path)
  const type = viewerType(kindOf(name, bytes), name)
  if (type === null) throw new Error('This file isn’t a picture or a PDF.')
  return answer(new Blob([new Uint8Array(bytes)]), { type })
}

/** The routes that need a device's key: opening a file in a tab, the tab itself, and a picture's or a PDF's bytes. */
export async function previewTabRoute(request: Request, origin: string, opener: Opener): Promise<Response | null> {
  const url = new URL(request.url)
  if (request.method === 'GET' && url.pathname === '/preview/open') return openTab(url, opener)
  const [, token = '', part] = TAB.exec(url.pathname) ?? []
  if (token === '') return null
  if (request.method === 'DELETE' && part === undefined) {
    endPreview(token)
    return json({ ok: true })
  }
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405)
  const preview = await previewAt(token)
  if (part === '/note') return json({ text: preview === null ? '' : noteOf(preview) })
  if (preview === null) return problem('This page has closed', 'Open it again from its row in Inbox.', 404)
  const isPdf = preview.kind === 'pdf'
  if (part === '/file') {
    const type = viewerType(preview.kind, preview.name)
    if (type === null) return refused()
    return answer(preview.content, { type, policy: isPdf ? "frame-ancestors 'self'" : 'sandbox' })
  }
  const address = isPdf ? `/preview/${token}/file` : `/api/previews/${token}/files/`
  const frames = isPdf ? origin + address : `${origin}/api/previews/`
  return tab(
    tabPage({ title: preview.title, from: preview.from, address, isSealed: !isPdf }),
    `frame-src ${frames}; connect-src ${origin}/preview/${token} ${origin}/preview/${token}/note`,
  )
}

async function shownFile(preview: Preview, origin: string): Promise<Response> {
  const own = `${origin}/api/previews/${preview.token}/files/`
  const inline = "style-src 'unsafe-inline'"
  if (preview.kind === 'picture')
    return answer(picturePage(preview.name), { policy: `sandbox; ${inline}; img-src ${own}` })
  if (preview.kind === 'text')
    return answer(textPage(preview.name, await preview.content.text()), { policy: `sandbox; ${inline}` })
  if (preview.kind !== 'page') return refused()
  if (preview.isComparison) {
    const script = /<script>([\s\S]*?)<\/script>/.exec(await preview.content.text())?.[1] ?? ''
    const all = `${origin}/api/previews/`
    return answer(preview.content, {
      policy: `sandbox allow-scripts; script-src ${sha256(script)}; ${inline}; img-src ${all}; frame-src ${all}`,
    })
  }
  return answer(preview.content, {
    policy: `sandbox allow-scripts; script-src 'unsafe-inline' ${own}; ${inline} ${own}; img-src ${own} data: blob:; font-src ${own} data:; media-src ${own} data: blob:`,
  })
}

function partOf(content: Blob, type: string, request: Request, headers: Record<string, string>): Response {
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
  if (range === null) return answer(content, { type, headers: { ...headers, 'accept-ranges': 'bytes' } })
  const from = Number(range[1])
  const to = Math.min(range[2] ? Number(range[2]) : content.size - 1, content.size - 1)
  if (from > to) return answer('', { status: 416, headers: { 'content-range': `bytes */${content.size}` } })
  return answer(content.slice(from, to + 1), {
    type,
    status: 206,
    headers: { ...headers, 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${content.size}` },
  })
}

/**
 * The one address that needs no key: a file its row opened, and what that file shows, for as long as its token works.
 * A page answers only inside a frame, and a file beside it only as part of a page.
 */
export async function previewFileRoute(request: Request, origin: string): Promise<Response> {
  const [, token = '', part = '', written = ''] = FILE.exec(new URL(request.url).pathname) ?? []
  const preview = token === '' ? null : await previewAt(token)
  if (preview === null || request.method !== 'GET') return refused()
  const use = request.headers.get('sec-fetch-dest') ?? ''
  if (part.startsWith('files/') && written !== '') {
    if (!BESIDE_USES.has(use)) return refused()
    let path: string
    try {
      path = decodeURIComponent(written)
    } catch {
      return refused()
    }
    const file = await besideFile(preview, path)
    if (file === null) return refused()
    if (OFF_WHERE_SENT.types.test(file.type) && canSendOut(preview, request)) {
      const tab = preview.parent ?? preview
      tab.hasFilesOff = true
      return refused()
    }
    const isReadAcrossSeal = use === 'font' || use === 'script'
    return partOf(file.content, file.type, request, isReadAcrossSeal ? { 'access-control-allow-origin': '*' } : {})
  }
  if (use !== 'iframe') return refused()
  if (part === 'files/') return shownFile(preview, origin)
  const frames = `sandbox allow-scripts; style-src 'unsafe-inline'; frame-src ${origin}/api/previews/`
  if (part === 'frame') return answer(framePage('files/'), { policy: frames })
  if (preview.parent === null) return refused()
  return answer(optionPage(preview.name, 'files/', `../${preview.parent.token}/files/`), { policy: frames })
}
