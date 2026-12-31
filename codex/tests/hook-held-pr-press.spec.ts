import assert from 'node:assert/strict'
import { test } from 'node:test'

import { prMarkId, threadRowId } from '../../core/view/pr-rows'
import { prNodeOf, prsAnswerOf } from '../../tests/gh-answers'
import { chat } from './handover-fixtures'

const REF = 'acme/app#7'
const comment = (isResolved: boolean) => ({
  id: 'T1',
  isResolved,
  isOutdated: false,
  path: 'src/a.ts',
  line: 4,
  originalLine: 4,
  comments: { totalCount: 1, nodes: [{ author: { login: 'rev' }, body: 'Rename this', url: 'u' }] },
  last: { nodes: [] },
})

async function chatWithPr({ hasComment }: { hasComment: boolean }) {
  const github = { head: 'a1b2c3', isResolved: !hasComment }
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
  const t = await chat({
    gh: args => {
      const query = args.find(arg => arg.startsWith('query='))?.slice('query='.length)
      if (query === undefined) return { code: 0, stdout: args.includes('api') ? '{}' : 'gh 2.0', stderr: '' }
      const node = prNodeOf(view, { reviewThreads: { nodes: [comment(github.isResolved)] } })

      return {
        code: 0,
        stdout: prsAnswerOf(query, () => ({ node: { ...node, headRefOid: github.head } }), 'me'),
        stderr: '',
      }
    },
  })
  await t.update(s => ({ ...s, ledger: { ...s.ledger, prs: [REF] } }))
  await t.start('Build it')
  await t.pressPr({ action: 'pr-refresh' })
  const stop = async () => {
    await t.settle()
    t.pass(1_000)
    await t.interrupt()
  }

  return { ...t, github, stop }
}

test('a Merge that waited for the next message does not go beside it after a push, and its row says why', async () => {
  const t = await chatWithPr({ hasComment: false })
  await t.pressPr({ action: 'pr-merge', ref: REF })
  await t.stop()
  assert.equal(await t.delivery(prMarkId(REF)), 'held')

  t.github.head = 'd4e5f6'
  assert.doesNotMatch(await t.start('Go on'), /Merge PR #7/)
  assert.deepEqual((await t.state()).lastActions[prMarkId(REF)]?.delivery, {
    state: 'failed',
    reason: 'PR #7 has new commits since you pressed.',
  })
})

test('a Merge that waited for the next message goes beside it while the PR is as it was', async () => {
  const t = await chatWithPr({ hasComment: false })
  await t.pressPr({ action: 'pr-merge', ref: REF })
  await t.stop()

  assert.match(await t.start('Go on'), /Merge PR #7/)
})

test('Address all waits for the next message on every row, and does not go once its comment is resolved', async () => {
  const t = await chatWithPr({ hasComment: true })
  await t.pressPr({ action: 'pr-address-all', ref: REF })
  await t.stop()
  assert.equal(await t.delivery(prMarkId(REF)), 'held')
  assert.equal(await t.delivery(threadRowId(REF, 'T1')), 'held')

  t.github.isResolved = true
  assert.doesNotMatch(await t.start('Go on'), /Address/)
  assert.deepEqual((await t.state()).lastActions[prMarkId(REF)]?.delivery, {
    state: 'failed',
    reason: 'The comment on PR #7 no longer waits for you.',
  })
})

test('Dismiss after a stop does not send the Merge that waited on the PR', async () => {
  const t = await chatWithPr({ hasComment: false })
  await t.pressPr({ action: 'pr-merge', ref: REF })
  await t.stop()
  await t.pressPr({ action: 'pr-dismiss', ref: REF })
  await t.settle()

  assert.doesNotMatch(await t.start('Go on'), /Merge PR #7/)
  assert.deepEqual(t.codex.texts(), [])
})

test('a message kept under a later press on its comment does not go once the comment is resolved', async () => {
  const t = await chatWithPr({ hasComment: true })
  await t.pressPr({ action: 'thread-address', ref: REF, thread: 'T1' })
  await t.stop()
  await t.pressPr({ action: 'thread-discuss', ref: REF, thread: 'T1' })
  await t.settle()

  t.github.isResolved = true
  const all = [await t.start('Go on'), ...t.codex.texts()].join('\n')

  assert.doesNotMatch(all, /Address this review comment/)
  assert.match(all, /Let's talk through this review comment/)
})

test('a second press on a comment keeps the message that waited on it, and both go beside the next message', async () => {
  const t = await chatWithPr({ hasComment: true })
  await t.pressPr({ action: 'thread-address', ref: REF, thread: 'T1' })
  await t.stop()
  assert.equal(await t.delivery(threadRowId(REF, 'T1')), 'held')

  await t.pressPr({ action: 'thread-discuss', ref: REF, thread: 'T1' })
  await t.settle()
  const given = await t.start('Go on')
  const all = [given, ...t.codex.texts()].join('\n')

  assert.match(all, /Address this review comment/)
  assert.match(all, /Let's talk through this review comment/)
})

test('a Merge that Inbox kept while the agent worked does not go after a tool call or at the turn’s end once the PR has a push', async () => {
  for (const end of [
    { name: 'PostToolUse', fields: { tool_name: 'Bash' } },
    { name: 'Stop', fields: {} },
  ]) {
    const t = await chatWithPr({ hasComment: false })
    await t.pressPr({ action: 'pr-merge', ref: REF })
    await t.settle()
    assert.equal(await t.delivery(prMarkId(REF)), 'queued')

    t.github.head = 'd4e5f6'
    assert.doesNotMatch(JSON.stringify(await t.hook(end.name, end.fields)), /Merge PR #7/)
    const delivery = (await t.state()).lastActions[prMarkId(REF)]?.delivery
    assert.equal(delivery?.state, 'failed')
    assert.equal(delivery && 'reason' in delivery ? delivery.reason : null, 'PR #7 has new commits since you pressed.')
  }
})

test('a Merge that Inbox kept while the agent worked goes after a tool call while the PR is as it was', async () => {
  const t = await chatWithPr({ hasComment: false })
  await t.pressPr({ action: 'pr-merge', ref: REF })
  await t.settle()

  assert.match((await t.toolCall()) ?? '', /Merge PR #7/)
})
