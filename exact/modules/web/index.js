// The parts of the page that `app.ts` cannot reach, since Exact hides `document` and `navigator` from it.

// The second or later click of a multiple click presses no button or link, since the first may have moved another one
// under the pointer. A key's click counts 0.
const ignoreSecondClick = event => {
  const isSecondClick = event.detail > 1
  if (!isSecondClick || !event.target?.closest?.('button, a')) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

export function app() {
  // The browser adds the same listener once, however often Exact calls this.
  document.addEventListener('click', ignoreSecondClick, true)
}

export function appEnded() {
  document.removeEventListener('click', ignoreSecondClick, true)
}

let isAgent = false
export function connect({ agent }) {
  isAgent = agent
}

/** The copy the last press started: `give` settles its text, and `isCopied` says whether the browser took it. */
let started = null

/** Safari allows a copy only while the page handles the tap, so the browser gets a promise of the text. */
function startCopy(sequence) {
  started?.give(null)
  started = null
  // Exact's agent drives a page with a clipboard of its own, never the person's.
  if (isAgent || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return
  let give
  const content = new Promise((resolve, reject) => {
    give = text =>
      text === null
        ? reject(new Error('This press copies nothing.'))
        : resolve(new Blob([text], { type: 'text/plain' }))
  })
  content.catch(() => undefined)
  const isCopied = navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]).then(
    () => true,
    () => false,
  )
  started = { sequence, give, isCopied }
}

/** Answers `client-copy.ts`. */
export async function later({ step, sequence, text }) {
  if (step === 'start') startCopy(sequence)
  const copy = started?.sequence === sequence ? started : null
  if (step === 'give') copy?.give(text)
  return { isCopied: step === 'finish' && copy !== null && (await copy.isCopied) }
}
