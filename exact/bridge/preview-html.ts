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

const LINKS_KEPT = new Set(['stylesheet', 'alternate', 'preload', 'modulepreload'])

/**
 * The page without the links that only prepare a connection, such as `preconnect`. Safari's policy does not cover those,
 * so it would reach the server they name. With scripts off, Safari also reads what is in `noscript`, so that is searched
 * too. The bytes keep the page's own encoding.
 */
export function withoutConnections(page: Buffer, isScriptOff: boolean): Buffer {
  const written = page.toString('latin1')
  const read = isScriptOff ? written.replace(/<(\/?)noscript(?=[\s/>])/gi, '<$1div') : written
  const links = new HTMLRewriter().on('link', {
    element(link) {
      const kinds = (link.getAttribute('rel') ?? '').trim().toLowerCase().split(/\s+/)
      if (!kinds.every(kind => LINKS_KEPT.has(kind))) link.remove()
    },
  })
  return Buffer.from(links.transform(read), 'latin1')
}
