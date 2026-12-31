import type { Result } from '../app.contract'
import { SCOPE_ALL_ID } from '../view-limits'
import type { BrowserContext } from './browser-page'

const POST_LIMIT_MS = 20_000

type Ask = { id: string; title: string }
type Inbox = Result<'loadInbox'>
type ViewerPost = { session: string; replies: string[]; drafted: string[] }

const withoutAsk = (view: Inbox, title: string): Inbox => ({
  ...view,
  asks: view.asks.filter(row => row.title !== title),
  askGroups: view.askGroups.map(group => ({ ...group, rows: group.rows.filter(row => row.title !== title) })),
})

const withScopedId = (view: Inbox, { id }: Ask): Inbox =>
  JSON.parse(JSON.stringify(view).replaceAll(`"${id}"`, `"scoped:${id}"`))

const withAskOfOther = (view: Inbox, title: string) => {
  const line: Inbox['projects'][number] = {
    ...{ id: 'elsewhere', name: 'Elsewhere', owner: '', label: 'Elsewhere', words: '', mark: '', markColor: '' },
    ...{ line: [], isQuiet: false, startsGroup: false, isOneLine: false, opens: '' },
    rows: view.asks.filter(row => row.title === title),
  }

  return { ...withoutAsk(view, title), projects: [{ version: 'elsewhere', line }] }
}

/** Opens the page of an id, and types a reply there on the row with a title, among those whose test id matches. */
type Acts = { open: (id: string) => Promise<unknown>; type: (rowIds: RegExp, title: string) => Promise<unknown> }

/**
 * Checks which replies the page posts to `/api/viewer`: those on the rows it lists. A session in Herdr gets none on
 * another session's row.
 */
export async function checkHeldReplies(
  context: BrowserContext,
  { session }: { session: string },
  { own, other }: { own: Ask; other: Ask },
  { open, type }: Acts,
): Promise<void> {
  const posts: ViewerPost[] = []
  let shown = (view: Inbox): Omit<Inbox, 'projects'> => view
  let read: Inbox | null = null
  await context.route('**/api/viewer', route => {
    posts.push(route.request().postDataJSON() as ViewerPost)
    return route.continue()
  })
  await context.route('**/api/view', async route => {
    const response = await route.fetch()
    read = (await response.json()) as Inbox
    return route.fulfill({ response, json: shown(read) })
  })
  const idOnPage = ({ title }: Ask): string => read?.asks.find(row => row.title === title)?.id ?? title
  const waitForPost = async (page: string, id: string, has: () => string[], lacks = ''): Promise<string[]> => {
    let held: string[] = []
    for (const end = Date.now() + POST_LIMIT_MS; Date.now() < end; await Bun.sleep(50)) {
      const post = posts.findLast(p => p.session === id)
      held = post ? [...post.replies, ...post.drafted] : []
      if (has().every(row => held.includes(row)) && !held.includes(lacks)) return held
    }
    const wanted = [`those on ${has().join(', ')}`, ...(lacks ? [`none on ${lacks}`] : [])].join(' and ')
    throw new Error(`${page} should post its replies, ${wanted}. Its last post had ${held.join(', ')}.`)
  }

  await open(SCOPE_ALL_ID)
  await type(/^row-scoped/, own.title)
  const onAll = await waitForPost('All sessions', SCOPE_ALL_ID, () => [idOnPage(own)])
  const ownOnAll = idOnPage(own)
  const rest = onAll.filter(id => id !== ownOnAll)
  if (rest.length === 0)
    throw new Error('All sessions has no other unsent reply, so a closed row cannot be told apart.')
  shown = view => withoutAsk(view, own.title)
  await waitForPost('All sessions, with a row closed elsewhere,', SCOPE_ALL_ID, () => rest, ownOnAll)
  shown = view => view
  await waitForPost('All sessions, with the row back,', SCOPE_ALL_ID, () => [ownOnAll])

  const scopedOther = `scoped:${other.id}`
  shown = view => withScopedId(view, other)
  await open(session)
  await type(/^row-i/, own.title)
  await type(/^row-scoped:i/, other.title)
  await waitForPost('A session outside Herdr', session, () => [own.id, scopedOther])
  shown = view => withAskOfOther(withScopedId(view, other), other.title)
  await waitForPost('A session in Herdr', session, () => [own.id], scopedOther)
}
