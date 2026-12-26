import { expect, test } from 'bun:test'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import { projectPrs } from '../bridge/pr-view'
import { inlineParts } from '../bridge/row-view'
import { fixtureSession } from '../tools/fixture-state'

const NOW = 1_700_000_000_000
const REF = 'acme/visor#31'
const PAGE = 'https://github.com/acme/visor/pull/31'

function linksWhenEveryAddressIs(url: string): string[] {
  const state = fixtureSession(NOW)
  const pr = state.prViews.views[REF]
  if (!pr) throw new Error(`The fixture has no ${REF}`)
  pr.url = url
  pr.threads = pr.threads.map(t => ({ ...t, url, reply: null }))
  const { prLines } = projectPrs(sessionView(state, NOW, SETTLED_MS, NO_HOLDS), state.prViews, 'Claude', NOW)
  const block = prLines.findIndex(l => l.id === `pr:${REF}`)
  const thread = prLines.slice(block).find(l => l.kind === 'thread')
  return [prLines[block]?.href ?? 'no block', thread?.href ?? 'no thread']
}

test("a PR's title and its comments link to a page on the PR's own host, else to the PR's own page", () => {
  expect(linksWhenEveryAddressIs(`${PAGE}#discussion_r1`)).toEqual([`${PAGE}#discussion_r1`, `${PAGE}#discussion_r1`])
  for (const url of ['https://other.example.com/x', 'notes://open', '/work/notes.md', ''])
    expect(linksWhenEveryAddressIs(url)).toEqual([PAGE, PAGE])
})

test("a link in a row's text opens only when its address names no user", () => {
  const hrefOf = (url: string) => inlineParts(`See [the page](${url})`).map(p => p.href)

  expect(hrefOf('https://github.com/acme/visor')).toContain('https://github.com/acme/visor')
  expect(hrefOf('https://github.com@other.example/').filter(Boolean)).toEqual([])
})
