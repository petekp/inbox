import type { Result } from '../app.contract'
import { SCOPE_ALL_ID } from '../view-limits'
import type { BrowserContext } from './browser-page'

const POST_LIMIT_MS = 20_000

type Ask = { id: string; title: string }
type ViewerPost = { session: string; replies: string[]; drafted: string[] }

/**
 * Checks which replies the page posts to `/api/viewer`. A page of several sessions posts those on its rows. A
 * session's own page posts the one on `own` and leaves out one on another session's row, whose id `other` gets here.
 * `type` opens the page of an id and types a reply on the row with a title, among those whose test id matches.
 */
export async function checkHeldReplies(
  context: BrowserContext,
  { session }: { session: string },
  { own, other }: { own: Ask; other: Ask },
  type: (id: string, rowIds: RegExp, title: string) => Promise<unknown>,
): Promise<void> {
  let posts: ViewerPost[] = []
  await context.route('**/api/viewer', route => {
    posts.push(route.request().postDataJSON() as ViewerPost)
    return route.continue()
  })
  const heldAfterTyping = async (id: string, rowIds: RegExp, title: string): Promise<string[]> => {
    await type(id, rowIds, title)
    posts = []
    for (const end = Date.now() + POST_LIMIT_MS; Date.now() < end; await Bun.sleep(50)) {
      const post = posts.find(p => p.session === id)
      if (post) return [...post.replies, ...post.drafted]
    }
    throw new Error(`The page of ${id} posted nothing to /api/viewer in ${POST_LIMIT_MS / 1000} s.`)
  }

  const onAll = await heldAfterTyping(SCOPE_ALL_ID, /^row-scoped/, own.title)
  if (onAll.length === 0 || !onAll.every(id => id.startsWith('scoped')))
    throw new Error(`All sessions has a reply open, and the page posted ${JSON.stringify(onAll)}.`)

  await heldAfterTyping(session, /^row-/, own.title)
  await context.route('**/api/view', async route => {
    const view = JSON.stringify(await (await route.fetch()).json())
    const renamed = view.replaceAll(`"${other.id}"`, `"scoped:elsewhere:${other.id}"`)
    return route.fulfill({ json: JSON.parse(renamed) as Result<'loadInbox'> })
  })
  const onOwn = await heldAfterTyping(session, /^row-scoped:elsewhere/, other.title)
  if (onOwn.length === 0 || !onOwn.every(id => id === own.id))
    throw new Error(`A session has a reply on ${own.id}, and its page posted ${JSON.stringify(onOwn)}.`)
}
