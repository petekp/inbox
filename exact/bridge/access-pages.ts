const STYLE = `:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto 0;padding:0 1.5rem}
h1{font-size:1.25rem}code{font:14px ui-monospace,monospace}
label{display:block}input,button{font:inherit;padding:.5rem .75rem;margin:.25rem .5rem 0 0}input{width:9rem}`

const page = (title: string, body: string, head = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${head}
<title>${title}</title><style>${STYLE}</style></head><body><h1>${title}</h1>${body}</body></html>
`

const RUN_OPEN =
  '<p>On this Mac, go to Inbox’s <code>exact</code> folder in a terminal and run:</p><p><code>bun run open</code></p>'

/** What a browser on this Mac shows when it has no key, or one that was removed. */
export const accessPage = () =>
  page(
    'Open Inbox from your terminal',
    `<p>This browser has no access to Inbox, or its access ended.</p>${RUN_OPEN}<p>Inbox then opens in your default browser, which keeps its access.</p>`,
  )

/** What a browser at the private address shows when it has no key, or one that was removed. */
export const pairPage = (problem = '') =>
  page(
    'Pair this browser',
    `<p>On the Mac that runs Inbox, run <code>bun run pair</code> in the <code>exact</code> folder. Then enter the code here.</p>${problem === '' ? '' : `<p role="alert">${problem}</p>`}<form method="post" action="/pair"><label for="code">Code</label><input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="\\s*([0-9]\\s*){8}" title="8 digits" required autofocus><button>Pair</button></form>`,
  )

/** What a browser shows when the helper cannot read this browser's saved access. */
export const unreadablePage = () =>
  page(
    'Inbox can’t read its paired devices',
    '<p>On the Mac that runs Inbox, go to its <code>exact</code> folder in a terminal and run <code>bun run devices</code>. It names the file to fix.</p>',
  )

/** What a browser shows for a link from another page, whether or not it has a key. */
export const linkedPage = () =>
  page(
    'Open Inbox from its own address',
    '<p>Inbox does not open from a link on another page. Type its address in a new tab.</p>',
  )

/** What a browser shows for a code that was used, replaced or left too long. */
export const openAgainPage = () => page('This link has ended', `<p>It works once, within two minutes.</p>${RUN_OPEN}`)

/** What a browser shows when the helper could not save its access. */
export const notSavedPage = () =>
  page('Inbox could not save this browser’s access', '<p>The helper’s log on this Mac says why.</p>')

/**
 * A script moves on, since Safari counts a page that a `refresh` replaced as one still behind Inbox. Exact reads that
 * count, and would then undo its own Back without end.
 */
export const ENTER_SCRIPT = "location.replace('/')"

/** What a browser shows for a moment once it has its key. */
export const enteredPage = () =>
  page(
    'Opening Inbox',
    `<p><a href="/">Open Inbox</a></p><script>${ENTER_SCRIPT}</script>`,
    '<noscript><meta http-equiv="refresh" content="0;url=/"></noscript>',
  )

/** The page `bun run open` saves and opens, which posts `code` to the helper at `helper`. */
export const openingPage = (helper: string, code: string) =>
  page(
    'Opening Inbox',
    `<form method="post" action="${helper}/open"><input type="hidden" name="code" value="${code}"><button>Open Inbox</button></form><script>document.forms[0].submit()</script>`,
    '<meta name="referrer" content="no-referrer">',
  )
