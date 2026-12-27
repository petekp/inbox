import { spawn } from 'node:child_process'
import { existsSync, openSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { SavedReceipt } from '../bridge/receipt-store'
import { startFixture } from '../tests/fixture-server'
import { appRoot, buildEnvironment, buildRoot, sdkRoot } from './paths'
import { prepareClient } from './prepare-client'
import { rewriteWebStyles } from './web-styles'

const REPLY = 'Use a pinch, "not" a flick: 2 taps < 1 & it\'s quicker.'
const INSTALLED_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const BUILD_LIMIT_MS = 10 * 60_000
const PAGE_LIMIT_MS = 120_000
const RECEIPT_LIMIT_MS = 45_000

type Locator = {
  click: () => Promise<void>
  filter: (options: { hasText: string }) => Locator
  getAttribute: (name: string) => Promise<string | null>
  getByRole: (role: string, options: { name: string; exact: boolean }) => Locator
  getByTestId: (id: RegExp) => Locator
  inputValue: () => Promise<string>
  pressSequentially: (text: string) => Promise<void>
}
type Page = {
  getByTestId: (id: string | RegExp) => Locator
  goto: (url: string) => Promise<unknown>
  locator: (selector: string) => { innerText: () => Promise<string> }
  on: (event: 'pageerror', listener: (error: Error) => void) => void
  setDefaultTimeout: (ms: number) => void
}
type Route = { request: () => { url: () => string }; abort: () => Promise<void>; continue: () => Promise<void> }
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
type RustTools = { hostTriple: () => string; rustMissing: (env: NodeJS.ProcessEnv) => boolean }

const launchTools = (): Promise<LaunchTools> => import(resolve(sdkRoot, 'scripts/agent-launch.mjs'))

async function browserBuild(): Promise<BrowserBuild> {
  const { chromium } = await launchTools()
  const pinned = chromium({ environment: process.env })
  if (!pinned.unavailable || process.env.CHROME) return pinned
  const installed = chromium({ environment: { ...process.env, CHROME: INSTALLED_CHROME } })
  return installed.unavailable ? pinned : installed
}

async function missingTool(): Promise<string> {
  if (!existsSync(resolve(sdkRoot, 'scripts/agent-launch.mjs')))
    return 'the Exact framework is not installed here. Set it up once: bun run --cwd exact setup'
  if (!existsSync(resolve(appRoot, 'node_modules/@exact')))
    return 'the packages of exact/ are not installed here. Install them: bun install --cwd exact --frozen-lockfile'
  if (!['playwright-core', 'rolldown'].every(name => existsSync(resolve(sdkRoot, 'node_modules', name))))
    return `the packages of the Exact framework are not installed here. Install them: bun install --cwd ${sdkRoot} --frozen-lockfile`
  const { hostTriple, rustMissing }: RustTools = await import(resolve(sdkRoot, 'scripts/tools.mjs'))
  const { WEB_TOOLCHAIN }: { WEB_TOOLCHAIN: string } = await import(resolve(sdkRoot, 'scripts/cargo-check.mjs'))
  const env = buildEnvironment()
  if (rustMissing(env))
    return 'the Rust 1.99.1 toolchain is not installed here. Install it: rustup toolchain install 1.99.1 --profile minimal'
  const toolchains = resolve(env.RUSTUP_HOME ?? join(homedir(), '.rustup'), 'toolchains')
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

async function receivedReply(root: string): Promise<SavedReceipt> {
  const folder = join(root, 'receipts')
  for (const end = Date.now() + RECEIPT_LIMIT_MS; Date.now() < end; await Bun.sleep(50)) {
    const [name] = (await readdir(folder).catch(() => [])).filter(file => file.endsWith('.json'))
    if (name) return JSON.parse(await readFile(join(folder, name), 'utf8'))
  }
  throw new Error(`Send was pressed, and the helper saved no receipt within ${RECEIPT_LIMIT_MS / 1000} seconds.`)
}

async function sendReply(page: Page, origin: string, rowTitle: string): Promise<void> {
  await page.goto(origin)
  await page.getByTestId('tab-asks').click()
  const row = page.getByTestId(/^row-/).filter({ hasText: rowTitle })
  const title = row.getByTestId(/^select-/)
  if ((await title.getAttribute('aria-expanded')) !== 'true') await title.click()
  await row.getByRole('button', { name: 'Reply', exact: true }).click()
  const field = page.getByTestId('reply-asks')
  await field.pressSequentially(REPLY)
  const typed = await field.inputValue()
  if (typed !== REPLY)
    throw new Error(`The reply field holds ${JSON.stringify(typed)} after ${JSON.stringify(REPLY)} was typed.`)
  await page.getByTestId('send-asks').click()
}

function checkReceived(receipt: SavedReceipt, rowId: string): void {
  const typed = JSON.stringify(REPLY)
  if (receipt.text === '') throw new Error(`The reply arrived empty. ${typed} was typed. ${receipt.error}`)
  if (receipt.text !== REPLY)
    throw new Error(`The helper received ${JSON.stringify(receipt.text)}. ${typed} was typed.`)
  if (!('press' in receipt)) throw new Error(`The helper refused the reply: ${receipt.error}`)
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
  const row = fixture.view.asks.find(ask => ask.actions.some(action => action.input && action.label === 'Reply'))
  if (!row) throw new Error('The made-up session has no row with a Reply button.')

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

  const sent = sendReply(page, fixture.origin, row.title).then(() => receivedReply(fixture.root))
  try {
    checkReceived(await within(PAGE_LIMIT_MS, 'Opening the page and sending a reply', sent), row.id)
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
