// The second or later click of a multiple click presses no button or link, since the first may have moved another one
// under the pointer. A key's click counts 0. This is a page module because Exact hides `document` from app.ts.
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
