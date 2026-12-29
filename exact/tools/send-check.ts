import { spawn } from 'node:child_process'
import { existsSync, openSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Result } from '../app.contract'
import type { SavedReceipt } from '../bridge/receipt-store'
import type { Result } from '../app.contract'
import { isFinalState } from '../client-view'
import { startFixture, type FixtureFetch } from '../tests/fixture-server'
import { missingCompilerTool } from './missing-tools'
import { appRoot, buildEnvironment, buildRoot, sdkRoot } from './paths'
import { prepareClient } from './prepare-client'
import { rewriteWebStyles } from './web-styles'

const REPLY = 'Use a pinch, "not" a flick: 2 taps < 1 & it\'s quicker.'
const QUICK_REPLY = 'ok'
const WAITING_REPLY = 'Hold it'
const ADDED_WORDS = ' until noon'
const WAITING_NOTE = 'This sends once your last press goes through.'
const UNSENT_NOTE = 'Your reply wasn’t sent.'
const NOTE_LIMIT_MS = 5_000
const UNASKED_SEND_WAIT_MS = 2_000
const LOW_WINDOW = { width: 390, height: 320 }
const SCROLL_WAIT_MS = 1_000
const REST = { stillMs: 300, limitMs: 10_000 }
const INSTALLED_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const BUILD_LIMIT_MS = 10 * 60_000
const PAGE_LIMIT_MS = 120_000
const RECEIPT_LIMIT_MS = 45_000

type Locator = {
  click: () => Promise<void>
  evaluate: <Given, Result>(work: (element: Element, given: Given) => Promise<Result>, given: Given) => Promise<Result>
  filter: (options: { hasText: string }) => Locator
  getAttribute: (name: string) => Promise<string | null>
  getByRole: (role: string, options: { name: string; exact: boolean }) => Locator
  getByTestId: (id: RegExp) => Locator
  inputValue: () => Promise<string>
  press: (key: string) => Promise<void>
  pressSequentially: (text: string) => Promise<void>
}
type Press = 'click' | 'Enter'
type Page = {
  getByTestId: (id: string | RegExp) => Locator
  goto: (url: string) => Promise<unknown>
  locator: (selector: string) => { innerText: () => Promise<string> }
  on: (event: 'pageerror', listener: (error: Error) => void) => void
  setDefaultTimeout: (ms: number) => void
  setViewportSize: (size: typeof LOW_WINDOW) => Promise<void>
}
type Route = {
  request: () => { url: () => string }
  abort: () => Promise<void>
  continue: () => Promise<void>
  fulfill: (answer: { json: Result<'press'> }) => Promise<void>
}
type BrowserContext = {
  addCookies: (cookies: { name: string; value: string; url: string }[]) => Promise<void>
  newPage: () => Promise<Page>
  route: (pattern: string, handler: (route: Route) => Promise<void>) => Promise<void>
}
type Browser = {
  browser: { close: () => Promise<void> }
  newContext: (options: { serviceWorkers: 'block' }) => Promise<BrowserContext>
}
type BrowserBuild = { executable: string; unavailable: string | null }
type LaunchTools = {
  chromium: (options: { environment: NodeJS.ProcessEnv }) => BrowserBuild
  suiteBrowser: (engine: 'chromium', options: Record<string, unknown>) => Promise<Browser>
}
type RustTools = { hostTriple: () => string }

const launchTools = (): Promise<LaunchTools> => import(resolve(sdkRoot, 'scripts/agent-launch.mjs'))

async function browserBuild(): Promise<BrowserBuild> {
  const { chromium } = await launchTools()
  const pinned = chromium({ environment: process.env })
  if (!pinned.unavailable || process.env.CHROME) return pinned
  const installed = chromium({ environment: { ...process.env, CHROME: INSTALLED_CHROME } })
  return installed.unavailable ? pinned : installed
}

async function missingTool(): Promise<string> {
  const missing = await missingCompilerTool()
  if (missing) return missing
  const { hostTriple }: RustTools = await import(resolve(sdkRoot, 'scripts/tools.mjs'))
  const { WEB_TOOLCHAIN }: { WEB_TOOLCHAIN: string } = await import(resolve(sdkRoot, 'scripts/cargo-check.mjs'))
  const toolchains = resolve(buildEnvironment().RUSTUP_HOME ?? join(homedir(), '.rustup'), 'toolchains')
  if (!existsSync(join(toolchains, `${WEB_TOOLCHAIN}-${hostTriple()}`)))
    return `the Rust ${WEB_TOOLCHAIN} toolchain is not installed here. Install it: rustup toolchain install ${WEB_TOOLCHAIN} --profile minimal --component rust-src --component llvm-tools`
  return (await browserBuild()).unavailable ?? ''
}

const cleanups: (() => Promise<unknown>)[] = []
let cleaning: Promise<void> | null = null
const cleanUp = () =>
  (cleaning ??= (async () => {
    for (const undo of cleanups.reverse())
      await undo().catch((error: unknown) => console.error('Could not clean up:', error))
  })())

async function within<T>(limit: number, what: string, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took more than ${limit / 1000} seconds.`)), limit)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

async function buildFor(origin: string, out: string, logPath: string): Promise<void> {
  await prepareClient()
  const log = openSync(logPath, 'w')
  const build = spawn(
    process.execPath,
    [resolve(appRoot, 'exact.mjs'), 'web-build', '--render', 'none', '--out', out, '--json'],
    {
      cwd: appRoot,
      env: { ...buildEnvironment(), API_BASE_URL: origin },
      detached: true,
      stdio: ['ignore', log, log],
    },
  )
  const ended = new Promise<number | null>((done, fail) => build.once('exit', done).once('error', fail))
  cleanups.push(async () => {
    if (build.pid && build.exitCode === null && build.signalCode === null) process.kill(-build.pid, 'SIGKILL')
    await ended
  })
  const code = await within(BUILD_LIMIT_MS, 'The web build', ended)
  if (code !== 0) throw new Error(`The web build failed.\n${await readFile(logPath, 'utf8')}`)
  await rewriteWebStyles(out, appRoot)
}

const savedReceipts = async (folder: string): Promise<string[]> =>
  (await readdir(folder).catch(() => [])).filter(file => file.endsWith('.json'))

async function receivedReply(
  folder: string,
  earlier: string[],
  press: Press,
  read: FixtureFetch,
): Promise<SavedReceipt> {
  const pressed = press === 'click' ? 'Send' : 'Enter'
  let receipt: SavedReceipt | undefined
  for (const end = performance.now() + RECEIPT_LIMIT_MS; performance.now() < end; await Bun.sleep(100)) {
    const names = (await savedReceipts(folder)).filter(file => !earlier.includes(file))
    if (names.length > 1) throw new Error(`${pressed} created more than one receipt.`)
    if (!receipt && names[0]) receipt = JSON.parse(await readFile(join(folder, names[0]), 'utf8'))
    if (!receipt) continue
    const response = await read('/api/receipt?id=' + receipt.id)
    const outcome = (await response.json()) as Result<'press'>
    if (!response.ok || outcome.id !== receipt.id) throw new Error(`Could not read the receipt for ${pressed}.`)
    if (!isFinalState(outcome.state)) continue
    if (!outcome.ok || outcome.state !== 'confirmed')
      throw new Error(`${pressed} ended as ${outcome.state}. ${outcome.error}`)
    return receipt
  }
  throw new Error(`The host did not confirm ${pressed} within ${RECEIPT_LIMIT_MS / 1000} seconds.`)
}

const listStartsScrolling = (field: Locator): Promise<boolean> =>
  field.evaluate(
    (element, limit) =>
      new Promise<boolean>(done => {
        element.ownerDocument.addEventListener('scroll', () => done(true), { capture: true, once: true })
        setTimeout(() => done(false), limit)
      }),
    SCROLL_WAIT_MS,
  )

async function clickAtRest(target: Locator): Promise<void> {
  const isAtRest = await target.evaluate(
    (element, { stillMs, limitMs }) =>
      new Promise<boolean>(done => {
        const start = performance.now()
        let stillSince = start
        let last = ''
        const look = () => {
          const now = performance.now()
          const { x, y, width, height } = element.getBoundingClientRect()
          const box = [x, y, width, height].join(' ')
          if (box !== last) stillSince = now
          last = box
          if (now - stillSince >= stillMs) done(true)
          else if (now - start >= limitMs) done(false)
          else requestAnimationFrame(look)
        }
        look()
      }),
    REST,
  )
  if (!isAtRest) throw new Error(`A button was still moving after ${REST.limitMs / 1000} s, so it was not clicked.`)
  await target.click()
}

async function typeReply(page: Page, origin: string, rowTitle: string, text: string): Promise<Locator> {
  await page.goto(origin)
  await page.getByTestId('tab-asks').click()
  const row = page.getByTestId(/^row-/).filter({ hasText: rowTitle })
  const title = row.getByTestId(/^select-/)
  if ((await title.getAttribute('aria-expanded')) !== 'true') await title.click()
  await clickAtRest(row.getByRole('button', { name: 'Reply', exact: true }))
  const field = page.getByTestId('reply-asks')
  await field.pressSequentially(text)
  const typed = await field.inputValue()
  if (typed !== text)
    throw new Error(`The reply field holds ${JSON.stringify(typed)} after ${JSON.stringify(text)} was typed.`)
  return row
}

async function sendReply(page: Page, origin: string, rowTitle: string, text: string, press: Press): Promise<void> {
  await typeReply(page, origin, rowTitle, text)
  const field = page.getByTestId('reply-asks')
  if (press === 'click') {
    await page.getByTestId('send-asks').click()
  } else {
    if (!(await listStartsScrolling(field)))
      throw new Error(
        `The list never moved within ${SCROLL_WAIT_MS / 1000} s of typing the reply, so Enter was not tried while it moves.`,
      )
    await field.press('Enter')
  }
}

async function pageShows(page: Page, note: string, isShown: boolean): Promise<boolean> {
  for (const end = Date.now() + NOTE_LIMIT_MS; Date.now() < end; await Bun.sleep(50))
    if ((await page.locator('body').innerText()).includes(note) === isShown) return true
  return false
}

type HelperControl = { holdPresses: () => void; letPressesGo: () => void; answerReceiptsAs: (state: string) => void }
type Ask = { id: string; title: string }

async function controlHelper(context: BrowserContext): Promise<HelperControl> {
  let held = Promise.withResolvers<void>()
  held.resolve()
  let receiptState = ''
  await context.route('**/api/press', async route => {
    await held.promise
    await route.continue()
  })
  await context.route('**/api/receipt*', route => {
    if (receiptState === '') return route.continue()
    const id = new URL(route.request().url()).searchParams.get('id') ?? ''
    return route.fulfill({ json: { ok: true, id, state: receiptState, error: '' } })
  })
  return {
    holdPresses: () => {
      held = Promise.withResolvers<void>()
    },
    letPressesGo: () => held.resolve(),
    answerReceiptsAs: state => {
      receiptState = state
    },
  }
}

async function sendBehindExplain(page: Page, origin: string, ask: Ask, helper: HelperControl): Promise<void> {
  const row = await typeReply(page, origin, ask.title, WAITING_REPLY)
  helper.holdPresses()
  await clickAtRest(row.getByRole('button', { name: 'Explain', exact: true }))
  await clickAtRest(page.getByTestId('send-asks'))
  if (!(await pageShows(page, WAITING_NOTE, true)))
    throw new Error('Send was pressed while Explain was out, and the page did not say that the reply waits.')
}

async function checkEditWhileWaiting(
  page: Page,
  origin: string,
  ask: Ask,
  receipts: string,
  helper: HelperControl,
): Promise<void> {
  const earlier = await savedReceipts(receipts)
  await sendBehindExplain(page, origin, ask, helper)
  await page.getByTestId('reply-asks').pressSequentially(ADDED_WORDS)
  if (!(await pageShows(page, WAITING_NOTE, false)))
    throw new Error('A waiting reply was edited, and the page still says that it will send.')
  if ((await page.locator('body').innerText()).includes(UNSENT_NOTE))
    throw new Error('A waiting reply was edited, and the page says that it failed to send.')
  helper.letPressesGo()
  await receivedReply(receipts, earlier, 'click')
  await Bun.sleep(UNASKED_SEND_WAIT_MS)
  const afterExplain = await savedReceipts(receipts)
  if (afterExplain.length !== earlier.length + 1)
    throw new Error('A waiting reply was edited, and it was sent without another press of Send.')
  await clickAtRest(page.getByTestId('send-asks'))
  checkReceived(await receivedReply(receipts, afterExplain, 'click'), ask.id, WAITING_REPLY + ADDED_WORDS)
}

async function checkWaitingReplyGoes(
  page: Page,
  origin: string,
  ask: Ask,
  receipts: string,
  helper: HelperControl,
): Promise<void> {
  const earlier = await savedReceipts(receipts)
  await sendBehindExplain(page, origin, ask, helper)
  helper.letPressesGo()
  for (const end = Date.now() + RECEIPT_LIMIT_MS; Date.now() < end; await Bun.sleep(50)) {
    const names = (await savedReceipts(receipts)).filter(file => !earlier.includes(file))
    const saved: SavedReceipt[] = await Promise.all(
      names.map(async file => JSON.parse(await readFile(join(receipts, file), 'utf8'))),
    )
    const reply = saved.find(receipt => receipt.text !== '')
    if (reply) return checkReceived(reply, ask.id, WAITING_REPLY)
  }
  throw new Error('Explain was confirmed, and the reply that waited behind it was never sent.')
}

async function checkWaitingReplyStays(
  page: Page,
  origin: string,
  ask: Ask,
  receipts: string,
  helper: HelperControl,
  state: 'unconfirmed' | 'cancelled',
): Promise<void> {
  const earlier = await savedReceipts(receipts)
  await sendBehindExplain(page, origin, ask, helper)
  helper.answerReceiptsAs(state)
  helper.letPressesGo()
  if (!(await pageShows(page, UNSENT_NOTE, true)))
    throw new Error(`Explain ended as ${state}, and the page did not say that the waiting reply was not sent.`)
  await Bun.sleep(UNASKED_SEND_WAIT_MS)
  if ((await savedReceipts(receipts)).length !== earlier.length + 1)
    throw new Error(`Explain ended as ${state}, and the reply that waited behind it was sent.`)
  const kept = await page.getByTestId('reply-asks').inputValue()
  if (kept !== WAITING_REPLY)
    throw new Error(`Explain ended as ${state}, and the reply field then held ${JSON.stringify(kept)}.`)
  helper.answerReceiptsAs('')
}

function checkReceived(receipt: SavedReceipt, rowId: string, text: string): void {
  const typed = JSON.stringify(text)
  if (receipt.text === '') throw new Error(`The reply arrived empty. ${typed} was typed. ${receipt.error}`)
  if (receipt.text !== text) throw new Error(`The helper received ${JSON.stringify(receipt.text)}. ${typed} was typed.`)
  if (!('press' in receipt)) throw new Error(`The helper refused the reply: ${receipt.error}`)
  if (receipt.press.action !== 'type' || receipt.press.id !== rowId || receipt.press.text !== text)
    throw new Error(`The command did not contain the typed reply for ${rowId}.`)
  if (receipt.sent?.rowId !== rowId)
    throw new Error(`The reply went to row ${receipt.sent?.rowId ?? 'none'}. It was typed on row ${rowId}.`)
}

async function checkSend(): Promise<void> {
  await mkdir(buildRoot, { recursive: true })
  const work = await mkdtemp(join(buildRoot, 'web-send-'))
  cleanups.push(() => rm(work, { recursive: true, force: true }))
  const dist = join(work, 'web')

  const starting = startFixture({ dist })
  cleanups.push(async () => (await starting.catch(() => null))?.stop())
  const fixture = await starting
  const [row, quickRow, ...otherRows] = fixture.view.asks.filter(ask =>
    ask.actions.some(action => action.input && action.label === 'Reply'),
  )
  if (!row || !quickRow) throw new Error('The made-up session has fewer than two rows with a Reply button.')
  const [editedRow, sentRow, unconfirmedRow, cancelledRow] = otherRows.filter(ask =>
    ask.actions.some(action => action.label === 'Explain'),
  )
  if (!editedRow || !sentRow || !unconfirmedRow || !cancelledRow)
    throw new Error('The made-up session has fewer than four more rows with a Reply and an Explain button.')

  await buildFor(fixture.origin, dist, join(work, 'build.log'))

  const { suiteBrowser } = await launchTools()
  const launching = suiteBrowser('chromium', {
    executablePath: (await browserBuild()).executable,
    ...{ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false },
  })
  cleanups.push(async () => (await launching.catch(() => null))?.browser.close())
  const context = await (await launching).newContext({ serviceWorkers: 'block' })
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort(),
  )
  const [name = '', value = ''] = fixture.cookie.split('=')
  await context.addCookies([{ name, value, url: fixture.origin }])
  const page = await context.newPage()
  page.setDefaultTimeout(PAGE_LIMIT_MS)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  const receipts = join(fixture.root, 'receipts')
  const checkReply = async (to: typeof row, text: string, press: Press) => {
    const earlier = await savedReceipts(receipts)
    await sendReply(page, fixture.origin, to.title, text, press)
    checkReceived(await receivedReply(receipts, earlier, press, fixture.fetch), to.id, text)
  }
  try {
    await within(PAGE_LIMIT_MS, 'Opening the page and sending a reply', checkReply(row, REPLY, 'click'))
    await page.setViewportSize(LOW_WINDOW)
    await within(PAGE_LIMIT_MS, 'Sending a reply with Enter', checkReply(quickRow, QUICK_REPLY, 'Enter'))
    const helper = await controlHelper(context)
    await within(
      PAGE_LIMIT_MS,
      'Editing a reply that waits behind another press',
      checkEditWhileWaiting(page, fixture.origin, editedRow, receipts, helper),
    )
    await within(
      PAGE_LIMIT_MS,
      'Sending a reply behind a confirmed press',
      checkWaitingReplyGoes(page, fixture.origin, sentRow, receipts, helper),
    )
    await within(
      PAGE_LIMIT_MS,
      'Keeping a reply behind an unconfirmed press',
      checkWaitingReplyStays(page, fixture.origin, unconfirmedRow, receipts, helper, 'unconfirmed'),
    )
    await within(
      PAGE_LIMIT_MS,
      'Keeping a reply behind a cancelled press',
      checkWaitingReplyStays(page, fixture.origin, cancelledRow, receipts, helper, 'cancelled'),
    )
  } catch (error) {
    const shown = await within(5_000, 'Reading the page', page.locator('body').innerText()).catch(String)
    console.error(['Errors in the page:', ...pageErrors, '', 'Text on the page:', shown.slice(0, 2_000), ''].join('\n'))
    throw error
  }
}

if (process.argv.includes('--missing')) {
  console.log(await missingTool())
  process.exit(0)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
  process.on(signal, () => void cleanUp().finally(() => process.exit(1)))
const missing = await missingTool()
let failure = missing ? `Not checked: ${missing}` : ''
if (!missing)
  await checkSend().catch((error: unknown) => {
    failure = error instanceof Error ? error.message : String(error)
  })
await cleanUp()
if (failure) console.error(failure)
process.exit(failure ? 1 : 0)
