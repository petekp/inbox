import type { Result } from '../app.contract'
import type { PointsSource } from '../points-source'
import { PICTURE_SIZE_HEADER } from '../wire-schema'
import type { BrowserContext, Page } from './browser-page'

const DRAW_LIMIT_MS = 15_000
const STILL_MS = 1_500
/** Longer than the time in which the page takes two presses of one key for a quick two. */
const LATE_MS = 400
const WIDE_WINDOW = { width: 1280, height: 800 }
/** In the picture, which stands left of the words in a wide window. */
const ON_PICTURE = [440, 400] as const
const BESIDE_PICTURE = [30, 400] as const
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#dde"/></svg>'

type Inbox = Result<'loadInbox'>
/** `restsOn` is the place of the point on screen, or null while the page moves. */
type Shown = { restsOn: number | null; isDrawn: boolean; isPinHeld: boolean }
type Deck = { names: string[]; marks: string[]; pictures: string[]; at: number; isTyping: boolean }

const pictureName = (i: number): string => `/${String(i + 1).repeat(64)}.svg`

/** The list with a picture on each point, and without the points in `removed`. */
function withPictures(view: Inbox, removed: readonly string[]): Inbox {
  const sessions = view.points.sessions.map(session => {
    const source = JSON.parse(session.source) as PointsSource
    const items = source.items.map(item => ({
      ...item,
      ...(item.points && {
        points: item.points
          .map((point, i) => ({ ...point, preview: pictureName(i) }))
          .filter(({ name }) => !removed.includes(name)),
      }),
    }))

    return {
      ...session,
      version: [session.version, ...removed].join(' without '),
      source: JSON.stringify({ ...source, items }),
    }
  })

  return { ...view, points: { ...view.points, sessions } }
}

/**
 * Checks that quick keys answer only the point on screen, and that a hold puts its pin on the point it began on while
 * the agent changes the list.
 */
export async function checkPoints(
  context: BrowserContext,
  page: Page,
  { session, origin, view }: { session: string; origin: string; view: Inbox },
): Promise<void> {
  const question = view.asks.find(ask => view.points.rows.some(row => row.row === ask.id))
  if (!question) throw new Error('The made-up session has no question with points.')
  let removed: string[] = []
  await context.route('**/api/view', async route => {
    const response = await route.fetch()
    return route.fulfill({ response, json: withPictures((await response.json()) as Inbox, removed) })
  })
  await context.route('**/api/point-picture/*', route =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'image/svg+xml', [PICTURE_SIZE_HEADER]: '300x400' },
      body: PICTURE,
    }),
  )
  const readDeck = async (): Promise<Deck> => {
    const props = JSON.parse((await page.getByTestId('deck').getAttribute('data-nativeviewprops')) ?? '{}')
    const linesOf = (name: string): string[] => String(props[name] ?? '').split('\n')

    return {
      names: linesOf('names'),
      marks: linesOf('marks'),
      pictures: linesOf('pictures'),
      at: Number(props.at),
      isTyping: props.typing === 'true',
    }
  }
  const readShown = (): Promise<Shown> =>
    page.getByTestId('deck').evaluate(async deck => {
      const root = deck.shadowRoot
      const leaf = root?.querySelector('.leaf:not([inert])')
      const isAtRest = leaf && Math.abs(leaf.getBoundingClientRect().left - deck.getBoundingClientRect().left) < 1
      const point = Number(root?.querySelector('.segments')?.getAttribute('aria-valuenow'))
      const isDrawn = (leaf?.querySelector('img')?.getBoundingClientRect().width ?? 0) > 0
      const isPinHeld = Boolean(leaf?.querySelector('.pin.held'))
      return { restsOn: isAtRest ? point - 1 : null, isDrawn, isPinHeld }
    }, null)
  const deckWhen = async (what: string, isSo: (deck: Deck) => boolean): Promise<Deck> => {
    let deck = await readDeck()
    for (const end = Date.now() + DRAW_LIMIT_MS; !isSo(deck) && Date.now() < end; deck = await readDeck())
      await Bun.sleep(50)
    if (!isSo(deck)) throw new Error(`${what} The pictures' page was told ${JSON.stringify(deck)}.`)
    return deck
  }
  const expectOkays = async (what: string, count: number): Promise<void> => {
    const isSo = ({ marks }: Deck): boolean => marks.filter(mark => mark === 'ok').length === count
    const should = `${what} should leave ${count} points with an OK.`
    await deckWhen(should, isSo)
    await Bun.sleep(STILL_MS)
    const deck = await readDeck()
    if (!isSo(deck))
      throw new Error(`${should} It did at first. Then the pictures' page was told ${JSON.stringify(deck)}.`)
  }
  const pageWhen = async (what: string, isSo: (shown: Shown) => boolean): Promise<void> => {
    let shown = await readShown()
    for (const end = Date.now() + DRAW_LIMIT_MS; !isSo(shown) && Date.now() < end; shown = await readShown())
      await Bun.sleep(50)
    if (!isSo(shown)) throw new Error(`${what} The page shows ${JSON.stringify(shown)}.`)
  }
  const restsAt = (i: number): Promise<void> =>
    pageWhen(`The page should rest on point ${i + 1}.`, ({ restsOn }) => restsOn === i)
  const removeWhileHeld = async (name: string): Promise<void> => {
    await pageWhen('The picture should be drawn.', ({ isDrawn }) => isDrawn)
    await page.mouse.move(...ON_PICTURE)
    await page.mouse.down()
    await pageWhen('A hold on a picture should put a pin under the pointer.', ({ isPinHeld }) => isPinHeld)
    removed = [...removed, name]
    await deckWhen(`The agent removed ${name}, and the page should drop it.`, ({ names }) => !names.includes(name))
    await page.mouse.up()
  }

  await page.setViewportSize(WIDE_WINDOW)
  await page.goto(origin)
  await page.getByTestId(`rail-${session}`).click()
  await page.getByTestId(`row-${question.id}`).click()
  await page.getByRole('button', { name: /^Look through/ }).click()
  await deckWhen('The page of the points should open.', ({ names }) => names.length > 1)
  await restsAt(0)
  // The page does not turn to the next point while the pointer is down.
  await page.mouse.move(...BESIDE_PICTURE)
  await page.mouse.down()
  await page.keyboard.press('o')
  await page.keyboard.press('o')
  await Bun.sleep(LATE_MS)
  await page.keyboard.press('o')
  await expectOkays('Three presses of o before the page turned', 1)
  await restsAt(0)
  await page.mouse.up()
  await restsAt(1)

  await page.getByTestId('ok').focus()
  for (let press = 0; press < 6; press++) {
    await page.keyboard.down('Enter')
    await Bun.sleep(150)
  }
  await page.keyboard.up('Enter')
  await expectOkays('A held Enter on OK, after one point with an OK,', 2)
  await restsAt(2)

  await page.keyboard.press('ArrowLeft')
  const held = await deckWhen('The second point should be on screen.', ({ at, pictures }) => at === 1 && !!pictures[1])
  await restsAt(1)
  const [first = '', second = ''] = held.names
  await removeWhileHeld(first)
  const typed = await deckWhen('A hold should open the comment of its point.', ({ isTyping }) => isTyping)
  if (typed.names[typed.at] !== second)
    throw new Error(`A hold on ${second} opened the comment of ${typed.names[typed.at]}.`)
  await page.keyboard.press('Escape')
  await deckWhen('Escape should close the comment.', deck => !deck.isTyping)
  await restsAt(0)
  await removeWhileHeld(second)
  await Bun.sleep(STILL_MS)
  const { isTyping, names, at } = await readDeck()
  if (isTyping) throw new Error(`A hold on a point that was removed opened the comment of ${names[at]}.`)
  await page.keyboard.press('Escape')
  await Bun.sleep(STILL_MS)
}
