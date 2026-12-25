import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'

/**
 * The name a build's MCP App page goes by. A tab whose page has another name than the server's swaps to the server's
 * page. Tabs from earlier builds take only a name shaped `ui://inbox/tab-` and 12 hex digits (`swapPage` in tab.tsx).
 */
export function pageName(tabHtml: string): string {
  return `ui://inbox/tab-${createHash('sha256').update(tabHtml).digest('hex').slice(0, 12)}`
}

/** Stamps `window.__inboxPage` into the tab HTML so the page knows which build it is. */
export function stamped(tabHtml: string): string {
  return tabHtml.replace(
    '</head>',
    () => `<script>window.__inboxPage = ${JSON.stringify(pageName(tabHtml))}</script></head>`,
  )
}

/** Reads an HTML file on disk, caching its contents by path and modification time. */
export function cachedHtmlReader(getPath: () => Promise<string | null>): () => Promise<string | null> {
  let cached: { path: string; mtimeMs: number; html: string } | null = null

  return async () => {
    try {
      const path = await getPath()
      if (!path) return null
      const { mtimeMs } = await stat(path)
      if (cached?.path !== path || cached.mtimeMs !== mtimeMs)
        cached = { path, mtimeMs, html: await readFile(path, 'utf8') }

      return cached.html
    } catch {
      return null
    }
  }
}
