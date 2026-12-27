import { MUTED_TEXT, THEME_BACKGROUND, THEME_TEXT } from '../../core/view/tones'

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escaped = (text: string) => text.replace(/[&<>"']/g, c => ESCAPES[c] ?? c)

const STYLE = `:root{color-scheme:light dark;--ink:light-dark(#1f1f1f,${THEME_TEXT.dark});--muted:light-dark(${MUTED_TEXT.light},${MUTED_TEXT.dark});--paper:light-dark(#fff,${THEME_BACKGROUND.dark})}
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;font:15px/1.35 system-ui,sans-serif;color:var(--ink);background:var(--paper);-webkit-text-size-adjust:100%}
header{flex:none;display:flex;align-items:center;gap:12px;padding:8px 8px 8px 16px;border-bottom:1px solid light-dark(#0002,#fff3)}
header div{flex:1;min-width:0}
h1,p{margin:0}
h1{font-size:15px;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
header p{font-size:13px;color:var(--muted);overflow-wrap:anywhere}
button,header a{flex:none;font:inherit;font-weight:600;color:inherit;background:light-dark(#0001,#fff2);border:0;border-radius:18px;padding:0 16px;line-height:36px;text-decoration:none;cursor:default}
main{flex:1;min-height:0}
main p{padding:24px 16px}
iframe{display:block;width:100%;height:100%;border:0;background:#fff}
[hidden]{display:none}`

const page = (title: string, body: string, style = STYLE) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escaped(title)}</title><style>${style}</style></head><body>${body}</body></html>
`

/** Done closes the tab, and a browser that keeps it open says how to go back. The note says what a page is missing. */
export const TAB_SCRIPT = `const at=id=>document.getElementById(id),own=location.pathname
at('done').onclick=()=>{if(at('note'))fetch(own,{method:'DELETE',keepalive:true}).catch(()=>{});close();setTimeout(()=>{at('stay').hidden=false},400)}
const read=()=>fetch(own+'/note').then(r=>r.ok?r.json():null).then(v=>{if(v&&v.text)at('note').textContent=v.text}).catch(()=>{})
if(at('note'))for(const wait of [0,1500,6000])setTimeout(read,wait)`

const header = (title: string, from: string, hasNote: boolean) =>
  `<header><div><h1>${escaped(title)}</h1><p>${escaped(from)}</p>${hasNote ? '<p id="note" role="status"></p>' : ''}<p id="stay" role="status" hidden>Close this tab to go back to Inbox.</p></div><button id="done" type="button">Done</button></header>`

const framed = (address: string, isSealed: boolean) =>
  `<iframe${isSealed ? ' sandbox="allow-scripts"' : ''} referrerpolicy="no-referrer" src="${escaped(address)}" title="File"></iframe>`

/** The browser tab a row's file opens in: a header the file cannot cover, over a frame that holds it. */
export const tabPage = (o: { title: string; from: string; address: string; isSealed: boolean }) =>
  page(
    o.title,
    `${header(o.title, o.from, true)}<main>${framed(o.address, o.isSealed)}</main><script>${TAB_SCRIPT}</script>`,
  )

/** The tab when there is no file to show. */
export const tabProblemPage = (title: string, words: string) =>
  page(title, `${header(title, 'Inbox', false)}<main><p>${escaped(words)}</p></main><script>${TAB_SCRIPT}</script>`)

/** The iPhone app's frame around a file, under the app's own header. */
export const framePage = (address: string) => page('File', `<main>${framed(address, true)}</main>`)

/** One option's preview at full size, with a way back to the page that shows them all. */
export const optionPage = (title: string, address: string, parent: string) =>
  page(
    title,
    `<header><a href="${escaped(parent)}">All previews</a><div><h1>${escaped(title)}</h1></div></header><main>${framed(address, true)}</main>`,
  )

const PICTURE_STYLE = `html,body{height:100%;margin:0;background:light-dark(#fff,#1b1b1b)}:root{color-scheme:light dark}
body{display:grid;place-items:center}img{display:block;max-width:100%;height:auto}`
export const picturePage = (name: string) =>
  page(name, `<img src="${encodeURIComponent(name)}" alt="${escaped(name)}">`, PICTURE_STYLE)

const TEXT_STYLE = `:root{color-scheme:light dark}body{margin:0;background:light-dark(#fff,#1b1b1b)}
pre{margin:0;padding:16px;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}`
export const textPage = (name: string, text: string) => page(name, `<pre>${escaped(text)}</pre>`, TEXT_STYLE)

/** One attribute as HTML reads it. HTML's own spaces only: `\s` also takes others, such as a non-breaking one. */
const ATTRIBUTE = /[\t\n\f\r ]+([a-z-]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*("[^"]*"|'[^']*'|[^\s"'<>=`]+))?/gi
const PLAIN_LINK = new RegExp(`<link(?:${ATTRIBUTE.source})*[\\t\\n\\f\\r ]*/?>`, 'iy')
const LINKS_KEPT = new Set(['stylesheet', 'alternate', 'preload', 'modulepreload'])

function isLinkKept(html: string, at: number): boolean {
  PLAIN_LINK.lastIndex = at
  const link = PLAIN_LINK.exec(html)?.[0]
  if (link === undefined) return false
  const rels = [...link.matchAll(ATTRIBUTE)].filter(([, name]) => name?.toLowerCase() === 'rel')
  const kinds = rels.flatMap(([, , value = '']) =>
    value
      .replace(/^["']|["']$/g, '')
      .trim()
      .toLowerCase()
      .split(/\s+/),
  )
  return kinds.every(kind => LINKS_KEPT.has(kind))
}

/**
 * A page for a browser that runs none of its scripts, without what could still reach another server: a link that prepares
 * a connection, such as `preconnect`, which no policy covers, and a frame's own text, which could hold one. It searches
 * the whole text and keeps only a link it can read in full, because a browser may see a tag where a parser sees text.
 */
export const withoutConnections = (html: string) =>
  html
    .replace(/<link(?=[\s/>])/gi, (tag, at: number) => (isLinkKept(html, at) ? tag : '<meta'))
    .replace(/srcdoc(?=\s*=)/gi, 'data-srcdoc')
