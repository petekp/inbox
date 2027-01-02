import type { LocalPart, LocalResult } from '../../types'
import { DOT, isTerminalLike, type Look } from './rows'

/** Where a copied command runs: on `there`, the session's machine when a look on another computer copied it, else here. */
const runIt = (look: Look, there: string | null) =>
  there !== null
    ? `Run it on ${there}.`
    : isTerminalLike(look)
      ? 'Run it in a terminal, or type ! and paste.'
      : 'Run it in Terminal.'
const VERBS = {
  open: { pending: 'Opening', done: 'Opened', failed: 'open' },
  copy: { pending: 'Copying', done: 'Copied', failed: 'copy' },
  'refresh-prs': { pending: 'Refreshing', done: 'Refreshed', failed: 'refresh' },
  rerun: { pending: 'Starting a re-run of', done: 'Started a re-run of', failed: 'start a re-run of' },
  scroll: { pending: 'Showing', done: 'Shown', failed: 'show' },
}
const LACKS = { some: ', some files missing', maybe: ', some files may be missing' }
const doneText = (p: LocalPart) =>
  p.kind === 'scroll'
    ? 'Shown in the conversation'
    : `${VERBS[p.kind].done} ${p.name}${p.lacks === undefined ? '' : LACKS[p.lacks]}`

/** Each part of a finished result in words, as "Could not refresh PR #12: gh could not read it". */
export const partsText = (parts: LocalResult['parts']): string =>
  parts.map(p => (p.error === null ? doneText(p) : `Could not ${VERBS[p.kind].failed} ${p.name}: ${p.error}`)).join(DOT)

/** The result of an open, copy, re-run or scroll in words, as `look` shows it. `there` is the machine of a session elsewhere. */
export function localText(r: LocalResult, look: Look, there: string | null): string {
  const isPrs =
    r.parts.length > 1 &&
    r.parts.every(p => p.kind === 'open' && p.error === null && /^(?:PR #|merge request !)\d+$/.test(p.name))
  const isMrs = r.parts.every(p => p.name.startsWith('merge request'))
  const parts = isPrs ? [{ ...r.parts[0]!, name: `${r.parts.length} ${isMrs ? 'merge requests' : 'PRs'}` }] : r.parts
  if (r.state === 'pending') return `${parts.map(p => `${VERBS[p.kind].pending} ${p.name}`).join(DOT)}…`
  const text = partsText(parts)
  if (r.state === 'failed') return text
  const isCommand = parts.some(p => p.kind === 'copy' && p.isCommand)

  return `${text}${isCommand ? `. ${runIt(look, there)}` : ''}`
}
