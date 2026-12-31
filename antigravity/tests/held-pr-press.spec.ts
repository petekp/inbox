import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import { prMarkId } from '../../core/view/pr-rows'
import { prNodeOf, prsAnswerOf } from '../../tests/gh-answers'
import { agyStore } from '../src/state'
import type { AgyState } from '../src/state'
import { harness, stopDeliveries } from './deliver-harness'
import { CONV_A, CONV_META, makeDesktopServer } from './desktop-world'

const REF = 'acme/app#7'
const CHANGED = 'PR #7 has new commits since you pressed.'

const folders: string[] = []
afterEach(async () => {
  stopDeliveries()
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

type Pane = { pendingMessages: { deliveryId: string; text: string }[]; error?: string | null }

async function desktopWithPr() {
  const github = { head: 'a1b2c3' }
  const view = {
    number: 7,
    title: 'Add the PRs tab',
    url: 'https://github.com/acme/app/pull/7',
    state: 'OPEN',
    baseRefName: 'main',
    mergeable: 'MERGEABLE',
    reviewDecision: 'APPROVED',
    statusCheckRollup: [{ name: 'lint', conclusion: 'SUCCESS', workflowName: 'CI' }],
  }
  const s = await makeDesktopServer(folders, {
    run: async args => {
      const query = args.find(arg => arg.startsWith('query='))?.slice('query='.length)
      if (query === undefined) return { code: 0, stdout: args.includes('api') ? '{}' : 'gh 2.0', stderr: '' }
      const node = { ...prNodeOf(view, { reviewThreads: { nodes: [] } }), headRefOid: github.head }

      return { code: 0, stdout: prsAnswerOf(query, () => ({ node }), 'me'), stderr: '' }
    },
  })
  const update = (change: (x: AgyState) => AgyState) => agyStore.updateState(s.dir, CONV_A, change, s.clock)
  const ask = async (name: string, args: Record<string, unknown>) => {
    const result = (await s.tool(name, args, { [CONV_META]: CONV_A }))?.result as { structuredContent: Pane }
    return result.structuredContent
  }
  const look = () => ask('inbox_view', { tab: 'prs' })
  const press = (p: Record<string, unknown>) => ask('inbox_press', { press: p, thread: CONV_A, tab: 'prs' })
  const setTurn = (isTurnRunning: boolean) => update(x => ({ ...x, presence: { ...x.presence, isTurnRunning } }))
  await look()
  await update(x => ({ ...x, ledger: { ...x.ledger, prs: [REF] } }))
  await press({ action: 'pr-refresh' })
  await setTurn(true)
  await press({ action: 'pr-merge', ref: REF })
  for (let i = 0; i < 3; i++) {
    s.advance(5_000)
    await look()
    await s.fireDue()
  }

  const delivery = async () => (await agyStore.readState(s.dir, CONV_A)).lastActions[prMarkId(REF)]?.delivery

  return {
    github,
    look,
    delivery,
    turnEnded: () => setTurn(false),
    offered: async () => {
      for (let i = 0; i < 100; i++) {
        const [message] = (await look()).pendingMessages
        if (message) return message.text
        if ((await delivery())?.state === 'failed') return null
        await s.fireDue()
      }
      throw new Error('The press was neither offered nor refused')
    },
  }
}

test('in the desktop app, a Merge that waited for the turn does not go once the PR has a push', async () => {
  const t = await desktopWithPr()
  expect((await t.look()).pendingMessages).toEqual([])

  t.github.head = 'd4e5f6'
  await t.turnEnded()

  expect(await t.offered()).toBeNull()
  expect(await t.delivery()).toMatchObject({ state: 'failed', reason: CHANGED })
})

test('in the desktop app, a Merge that waited for the turn goes while the PR is as it was', async () => {
  const t = await desktopWithPr()
  await t.turnEnded()

  expect(await t.offered()).toMatch(/Merge PR #7/)
})

test('in agy CLI, a message that waited for the turn is refused when it no longer applies, and the next one goes', async () => {
  const h = harness([0], 1000, 'hc', undefined, async m => (m.deliveryId === 'd1' ? CHANGED : null))
  await h.save(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  const first = h.press('d1', 'Merge PR #7')
  const second = h.press('d2', 'Node')
  await h.settled(second)
  await h.turnEnded()

  expect(await first).toEqual({ state: 'rejected', reason: CHANGED })
  expect(h.calls).toEqual([['hc', 'send', 't31', 'Node']])
})
