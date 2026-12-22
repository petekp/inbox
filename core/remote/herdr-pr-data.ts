import type { PrCheck, PrThread, PrView, Session } from '../../types'
import { isLeftOut } from '../domain/pr-fetch'
import { commentParts, readableComment, waitingThreads } from '../domain/prs'
import { clipLabel } from '../domain/text'
import { PR_QUOTE_CHARS } from '../view/pr-rows'

/**
 * The checks a look reads: each failing or cancelled check whole, since a row draws it and a press opens or re-runs it,
 * each running check without its links and times, since the status line only counts them, and one passed check, since
 * the status line only says whether any passed. No look draws a skipped check.
 */
function drawnChecks(checks: PrCheck[]): PrCheck[] {
  const firstPassed = checks.find(c => c.bucket === 'pass')

  return checks.flatMap(c => {
    if (c.bucket === 'fail' || c.bucket === 'cancelled') return [c]
    const isCounted = c.bucket === 'pending' || c === firstPassed

    return isCounted ? [{ name: c.name, bucket: c.bucket, url: null }] : []
  })
}

/** A comment cut where every look cuts its quote. Its first line stays whole, since a row's title comes from it. */
function drawnComment(body: string): string {
  if (body.length <= PR_QUOTE_CHARS) return body
  const text = readableComment(body)
  const [firstLine = ''] = text.split('\n')
  const { rest } = commentParts(text)
  const quote = clipLabel(rest, PR_QUOTE_CHARS)
  const isFirstLineInQuote = rest === text

  return isFirstLineInQuote ? quote : `${firstLine}\n${quote}`
}

const drawnThread = (t: PrThread): PrThread => ({
  ...t,
  body: drawnComment(t.body),
  reply: t.reply && { ...t.reply, body: clipLabel(readableComment(t.reply.body), PR_QUOTE_CHARS) },
})

/**
 * `s` with only the PR data a look draws or a press needs. Each view keeps its own fields, which say whether the tab
 * leaves the PR out, and which Undo, Clear merged and closed and an Open PR step read. A PR the tab leaves out loses its
 * checks and threads, since no row draws them.
 */
export function withDrawnPrData(s: Session): Session {
  const drawn = (pr: PrView): PrView => {
    const isOffTab = pr.ref !== s.prViews.branchRef && isLeftOut(s.prViews, pr.ref, s.ledger.madePrs)

    return isOffTab
      ? { ...pr, checks: [], threads: [] }
      : { ...pr, checks: drawnChecks(pr.checks), threads: waitingThreads(pr).map(drawnThread) }
  }
  const views = Object.fromEntries(Object.entries(s.prViews.views).map(([ref, pr]) => [ref, drawn(pr)]))

  return { ...s, prViews: { ...s.prViews, views } }
}
