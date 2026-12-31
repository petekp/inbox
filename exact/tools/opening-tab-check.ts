import type { Result } from '../app.contract'
import { TAB_KEPT_MS } from '../../core/view/timing'
import { SCOPE_ALL_ID } from '../view-limits'
import type { BrowserContext, Page } from './browser-page'

const DRAW_LIMIT_MS = 15_000
const STILL_MS = 1_000
const NARROW_WINDOW = { width: 390, height: 800 }
const WIDE_WINDOW = { width: 1280, height: 800 }

type Inbox = Result<'loadInbox'>
type Clocked = Window & { laterBy: number; isHidden: boolean; tabsDrawn: string[] }

const withoutAsks = (view: Inbox): Inbox => ({ ...view, asks: [], askGroups: [], asksBadge: '' })

/**
 * Moves the page's clock on by what the last page of its tab was told, hides the page when told to, and lists each tab
 * the page draws as chosen. Its waits of a minute take a moment.
 */
const startClock = () => {
  const page = window as unknown as Clocked
  page.laterBy = Number(sessionStorage.getItem('later') ?? 0)
  page.tabsDrawn = []
  const [now, sinceStart] = [Date.now.bind(Date), performance.now.bind(performance)]
  Date.now = () => now() + page.laterBy
  performance.now = () => sinceStart() + page.laterBy
  page.isHidden = false
  Object.defineProperty(document, 'visibilityState', { get: () => (page.isHidden ? 'hidden' : 'visible') })
  Object.defineProperty(document, 'hidden', { get: () => page.isHidden })
  const wait = window.setTimeout.bind(window)
  window.setTimeout = ((run: () => void, ms?: number) => wait(run, ms === 60_000 ? 200 : ms)) as typeof setTimeout
  const look = () => {
    const chosen = document.querySelector('[data-testid^="tab-"][aria-selected="true"]')
    const chosenName = chosen?.getAttribute('data-testid')?.slice(4)
    const rows = [...document.querySelectorAll('[data-testid^="status-"], [data-testid="empty-status"]')]
    const isStatusDrawn = rows.some(row => row.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    const name = chosenName ?? (isStatusDrawn ? 'Status rows under no tab' : undefined)
    if (!page.isHidden && name && page.tabsDrawn.at(-1) !== name) page.tabsDrawn.push(name)
    requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

/**
 * Checks the tab a session opens on: Asks when the person left it over a minute ago and something waits there, else the
 * tab they left. The page draws no other tab first.
 */
export async function checkOpeningTab(
  context: BrowserContext,
  page: Page,
  { session, origin }: { session: string; origin: string },
): Promise<void> {
  let hasAsks = true
  await context.addInitScript(startClock)
  await context.route('**/api/view', async route => {
    const response = await route.fetch()
    const read = (await response.json()) as Inbox
    return route.fulfill({ response, json: hasAsks ? read : withoutAsks(read) })
  })
  const tabsDrawn = () => page.evaluate(() => (window as unknown as Clocked).tabsDrawn)
  const expectOpensOn = async (tab: string, when: string, before = '') => {
    for (const end = Date.now() + DRAW_LIMIT_MS; Date.now() < end && (await tabsDrawn()).length === 0;)
      await Bun.sleep(50)
    await Bun.sleep(STILL_MS)
    const all = await tabsDrawn()
    const drawn = all[0] === before && tab !== before ? all.slice(1) : all
    if (drawn.join() !== tab) throw new Error(`${when}, the page should open on ${tab}. It drew ${drawn.join(', ')}.`)
  }
  const pickStatus = async () => {
    await page.getByTestId('tab-status').click()
    await Bun.sleep(STILL_MS)
  }
  const passTime = (ms: number) =>
    page.evaluate(ms => {
      const page = window as unknown as Clocked
      page.laterBy += ms
      page.tabsDrawn = []
      sessionStorage.setItem('later', String(page.laterBy))
    }, ms)
  const openAgainAfter = async (ms: number) => {
    await passTime(ms)
    await page.goto(origin)
  }
  const comeBackAfter = async (ms: number) => {
    await page.getByTestId(`rail-${SCOPE_ALL_ID}`).click()
    await Bun.sleep(STILL_MS)
    await passTime(ms)
    await page.getByTestId(`rail-${session}`).click()
  }

  const setHidden = (isHidden: boolean) =>
    page.evaluate(isHidden => {
      const page = window as unknown as Clocked
      page.isHidden = isHidden
      document.dispatchEvent(new Event('visibilitychange'))
    }, isHidden)
  const hideFor = async (ms: number) => {
    await setHidden(true)
    await passTime(ms)
    await Bun.sleep(STILL_MS)
    await setHidden(false)
  }
  /** Presses the button until the list is up, since a page still changing its layout can miss a press. */
  const showNarrowList = async () => {
    const isListUp = () =>
      page.evaluate(id => {
        const drawn = [...document.querySelectorAll<HTMLElement>('[data-testid="scope-pill"]')]
        const isSeen = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        const rows = [...document.querySelectorAll(`[data-testid="session-${id}"]`)]
        if (rows.some(isSeen)) return true
        drawn.find(isSeen)?.click()
        return false
      }, session)
    for (const end = Date.now() + DRAW_LIMIT_MS; Date.now() < end; await Bun.sleep(STILL_MS))
      if (await isListUp()) return
    throw new Error('The narrow page never showed its list of sessions.')
  }

  await page.goto(origin)
  await page.getByTestId(`rail-${session}`).click()
  await pickStatus()
  await openAgainAfter(TAB_KEPT_MS / 4)
  await expectOpensOn('status', 'Opened again within a minute')
  await openAgainAfter(TAB_KEPT_MS * 2)
  await expectOpensOn('asks', 'Opened again after a minute with a question waiting')
  await pickStatus()
  await comeBackAfter(TAB_KEPT_MS / 4)
  await expectOpensOn('status', 'Chosen from the list again within a minute', 'asks')
  await comeBackAfter(TAB_KEPT_MS * 2)
  await expectOpensOn('asks', 'Chosen from the list again after a minute with a question waiting')
  await pickStatus()
  await passTime(TAB_KEPT_MS * 2)
  await expectOpensOn('status', 'Left open on Status with a question waiting')
  await hideFor(TAB_KEPT_MS / 4)
  await expectOpensOn('status', 'Shown again within a minute')
  await hideFor(TAB_KEPT_MS * 2)
  await expectOpensOn('asks', 'Shown again after a minute with a question waiting')
  await pickStatus()
  hasAsks = false
  await openAgainAfter(TAB_KEPT_MS * 2)
  await expectOpensOn('status', 'Opened again after a minute with nothing waiting')
  await hideFor(TAB_KEPT_MS * 2)
  await expectOpensOn('status', 'Shown again after a minute with nothing waiting')
  await page.setViewportSize(NARROW_WINDOW)
  await showNarrowList()
  await openAgainAfter(TAB_KEPT_MS * 2)
  await Bun.sleep(STILL_MS)
  await passTime(0)
  await page.getByTestId(`session-${session}`).click()
  await expectOpensOn('status', 'Chosen from the narrow list after a minute with nothing waiting', 'asks')
  await page.setViewportSize(WIDE_WINDOW)
  await context.unrouteAll({ behavior: 'ignoreErrors' })
}
