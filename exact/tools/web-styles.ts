import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * Selectors of the framework's style sheet that match nothing Inbox draws and are slow in WebKit. The first group has
 * `:disabled` inside `:has()`: on a long page, WebKit then takes about 0.2 seconds each time a button is disabled or
 * enabled. The second adds about 0.1 seconds when a row opens.
 */
export const DROPPED: { because: string; isDrawnIn: (view: string) => boolean; selectors: string[] }[] = [
  {
    because: 'Every list has appearance="none", so none has the framework\'s own row lines.',
    isDrawnIn: view =>
      (view.match(/^ *list(?: .*)?$(\n +[\w-]+=.*)*/gm) ?? []).some(list => !list.includes('appearance="none"')),
    selectors: [
      '22f75ab9b3 #exact-root [data-listrows]>:is([data-listitemkey],[data-exact-list-item]):has(>:is(button…',
      'e8e62520c0 #exact-root [data-listrows]>[swipecontent]:has(>:is(button,a[data-view][href],[data-exact-…',
      'cf3746ede4 #exact-root [data-listrows]>:is([data-listitemkey],[data-exact-list-item]):has(>[swipecont…',
      '43d93a3622 #exact-root [data-listrows]>:not([data-exact-said~="box-shadow"]):has(+ :is(button,a[data-…',
    ],
  },
  {
    because: "No page opens the framework's own sheet.",
    isDrawnIn: view => /navigationPresentation/i.test(view),
    selectors: [
      '4c8fe01ae2 #exact-root :is([navigationPresentation="modal"],[navigationPresentation="modal"]>:first-c…',
    ],
  },
]

const selectorEnd = /[{};]/

/** The index of the first character `stops` matches outside quotes, brackets and escapes, or -1. */
function indexOutside(css: string, from: number, stops: RegExp): number {
  let depth = 0
  let quote = ''
  for (let i = from; i < css.length; i++) {
    const c = css.charAt(i)
    if (c === '\\') i++
    else if (quote) quote = c === quote ? '' : quote
    else if (c === '"' || c === "'") quote = c
    else if (depth === 0 && stops.test(c)) return i
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
  }
  return -1
}

function blockEnd(css: string, open: number): number {
  let i = open + 1
  while (true) {
    const next = indexOutside(css, i, /[{}]/)
    if (next < 0) throw new Error('A style rule has no closing brace.')
    if (css.charAt(next) === '}') return next
    i = blockEnd(css, next) + 1
  }
}

function selectorsOf(prelude: string): string[] {
  const parts: string[] = []
  let from = 0
  while (true) {
    const comma = indexOutside(prelude, from, /,/)
    if (comma < 0) return [...parts, prelude.slice(from)]
    parts.push(prelude.slice(from, comma))
    from = comma + 1
  }
}

/** Short enough to list, and different once any part of the selector changes. */
function selectorName(selector: string): string {
  const hash = createHash('sha256').update(selector).digest('hex').slice(0, 10)
  return `${hash} ${selector.length > 90 ? `${selector.slice(0, 90)}…` : selector}`
}

/** Removes each selector `isDropped` accepts, and a rule once it has none left. */
export function withoutSelectors(css: string, isDropped: (selector: string) => boolean): string {
  let out = ''
  let from = 0
  while (from < css.length) {
    const end = indexOutside(css, from, selectorEnd)
    if (end < 0) return out + css.slice(from)
    if (css.charAt(end) !== '{') {
      out += css.slice(from, end + 1)
      from = end + 1
      continue
    }
    const close = blockEnd(css, end)
    const prelude = css.slice(from, end)
    const isStyleRule = !prelude.trimStart().startsWith('@')
    const selectors = isStyleRule ? selectorsOf(prelude).filter(selector => !isDropped(selector)) : [prelude]
    if (selectors.length > 0) out += `${selectors.join(',')}{${withoutSelectors(css.slice(end + 1, close), isDropped)}}`
    from = close + 1
  }
  return out
}

function hasButtonStateInHas(selector: string): boolean {
  for (let at = selector.indexOf(':has('); at >= 0; at = selector.indexOf(':has(', at + 1)) {
    const open = at + ':has('.length
    if (/:(disabled|enabled)\b/.test(selector.slice(open, indexOutside(selector, open, /\)/)))) return true
  }
  return false
}

/** Stops the build when the framework adds, rewords or removes a selector that is slow. */
export function withoutSlowSelectors(css: string): string {
  const missing = new Set(DROPPED.flatMap(group => group.selectors))
  const listed = new Set(missing)
  const unlisted: string[] = []
  const result = withoutSelectors(css, selector => {
    const name = selectorName(selector)
    missing.delete(name)
    if (!listed.has(name) && hasButtonStateInHas(selector)) unlisted.push(name)
    return listed.has(name)
  })
  const problems = [
    ...[...missing].map(name => `no longer in the style sheet: ${name}`),
    ...unlisted.map(name => `slow and not listed: ${name}`),
  ]
  if (problems.length > 0)
    throw new Error(['Slow selectors changed. Update DROPPED in exact/tools/web-styles.ts.', ...problems].join('\n  '))
  return result
}

/** Stops the build when a view starts to draw something whose rules are dropped. */
export function checkDroppedParts(views: { name: string; source: string }[]): void {
  for (const { isDrawnIn, because } of DROPPED)
    for (const { name, source } of views)
      if (isDrawnIn(source)) throw new Error(`${name} makes this untrue in exact/tools/web-styles.ts: ${because}`)
}

export async function rewriteWebStyles(dist: string, appDir: string): Promise<void> {
  const viewNames = (await readdir(appDir)).filter(name => name.endsWith('.contract'))
  checkDroppedParts(
    await Promise.all(viewNames.map(async name => ({ name, source: await readFile(resolve(appDir, name), 'utf8') }))),
  )
  // The build writes the whole sheet into each page as well as into its own file.
  let rewrites = 0
  for (const name of (await readdir(dist)).filter(file => /\.(html|css)$/.test(file))) {
    const file = resolve(dist, name)
    const text = await readFile(file, 'utf8')
    const rewritten = name.endsWith('.css')
      ? withoutSlowSelectors(text)
      : text.replace(/(<style[^>]*>)([^]*?)(<\/style>)/g, (_, open: string, css: string, close: string) =>
          css.includes(':has(') ? `${open}${withoutSlowSelectors(css)}${close}` : `${open}${css}${close}`,
        )
    if (rewritten === text) continue
    rewrites++
    await writeFile(file, rewritten)
  }
  if (rewrites === 0) throw new Error(`No style sheet was found in ${dist}. Update exact/tools/web-styles.ts.`)
}
