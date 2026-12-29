import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Run } from '../core/domain/gh'
import { sessionPrs, tabPrs } from '../core/domain/pr-fetch'
import { quietPushPaths } from '../core/domain/quiet-push'
import { withWorkIn } from '../core/domain/session-repos'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { runUpdates } from '../core/runtime/session-host'
import { endTurn, noteCommandOutput, notePrompt, placed, withoutPlace } from '../core/runtime/session-turns'
import { withFetchedPrs } from '../core/runtime/session-presses'
import { prMarkId } from '../core/view/pr-rows'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import type { LastAction, Session } from '../types'
import { BLOCKED_PR } from './session-helpers'
import { fakeHost } from './session-fake-host'

const OWN = 'acme/app#1'
const OTHER = 'globex/site#45'
const link = (ref: string) => `https://github.com/${ref.replace('#', '/pull/')}`

const inRepo = (repo: string | null, s: Session = emptySession(), remotePaths?: string[]) =>
  placed(s, '/tmp/work', { branch: 'main', repo, ...(remotePaths ? { remotePaths } : {}) })
const said = (s: Session, text: string) => notePrompt(CLAUDE_CODE, s, text, false, null).state
const replied = (s: Session, ...refs: string[]) =>
  endTurn(CLAUDE_CODE, s, `See ${refs.map(link).join(' and ')}.`, false, 1)
const onTab = (s: Session) => tabPrs(s.ledger)

async function updatedAbove(
  s: Session,
  delegate: { parent: string } | null = null,
  repos: string[] = ['Globex/Site'],
): Promise<Session> {
  const { host } = fakeHost(async () => 'NONE')
  await host.update(() => s)
  await runUpdates({
    ...host,
    delegate: async () => delegate,
    sessionsBelow: async () => ({ asks: [], repos }),
  })
  return host.read()
}

describe('a PR a reply links', () => {
  test('goes on the tab only when it is in the session’s repository, in any letter case', () => {
    expect(onTab(replied(inRepo('Acme/App'), OTHER, OWN))).toEqual([OWN])
  })

  test('of another repository stays known, so a task naming it by number opens it', () => {
    const known = sessionPrs(replied(inRepo('acme/app'), OTHER)).tracked.map(t => t.ref)
    expect(known).toEqual([OTHER])
  })

  test('goes on the tab when the person named it by its link or repository, before or after the reply that links it', () => {
    for (const name of [link(OTHER), OTHER])
      expect(onTab(replied(said(inRepo('acme/app'), `Review ${name}`), OTHER))).toEqual([OTHER])
    const later = said(replied(inRepo('acme/app'), OTHER), `Merge ${OTHER}`)
    expect(onTab(endTurn(CLAUDE_CODE, later, 'Done.', false, 2))).toEqual([OTHER])
  })

  test('stays off when a bare number could mean it, or another agent named it', () => {
    const linked = replied(inRepo('acme/app'), OTHER)
    const told = `<hc from="t5">Review ${link(OTHER)}</hc>`
    for (const text of ['Fix issue #45', told, `Go on.\n${told}`])
      expect(onTab(endTurn(CLAUDE_CODE, said(linked, text), 'Done.', false, 2))).toEqual([])
  })

  test('leaves its number to the session’s own PR', () => {
    const linked = replied(inRepo('acme/app'), OTHER)
    expect(onTab(endTurn(CLAUDE_CODE, linked, 'Opened PR #45.', false, 2))).toEqual(['acme/app#45'])
  })

  test('stays off once dismissed, though its repository becomes the session’s', () => {
    const linked = replied(inRepo('acme/app'), OTHER)
    const dismissed: LastAction = { kind: 'mark', action: 'pr-dismiss', text: 'Dismissed', at: 1 }
    const moved = inRepo('globex/site', { ...linked, lastActions: { [prMarkId(OTHER)]: dismissed } })
    expect(onTab(endTurn(CLAUDE_CODE, moved, 'Done.', false, 2))).toEqual([])
  })

  test('goes on the tab when the session pushed to its repository or made a PR there', () => {
    const urls = ['github.com:globex/site.git', 'https://github.com/globex/site', 'ssh://work:22/Globex/site.git']
    for (const url of urls) {
      const pushed = noteCommandOutput(inRepo('acme/app'), 'cd ../site && git push', `To ${url}\n   1..2  a -> a`)
      expect(onTab(replied(pushed, OTHER))).toEqual([OTHER])
    }
    const made = noteCommandOutput(inRepo('acme/app'), 'gh pr create --fill', link('globex/site#44'))
    expect(onTab(replied(made, OTHER))).toEqual(['globex/site#44', OTHER])
  })

  test('goes on the tab when the session made a PR in its repository with gh pr new or --repo', () => {
    const commands = [
      'gh pr new -f',
      'gh -R globex/site pr create -f',
      'gh pr --repo=globex/site create',
      'gh pr new | tail -1',
    ]
    for (const command of commands) {
      const made = noteCommandOutput(inRepo('acme/app'), command, link('globex/site#44'))
      expect(onTab(replied(made, OTHER))).toEqual(['globex/site#44', OTHER])
    }
    const listed = noteCommandOutput(inRepo('acme/app'), 'gh -R globex/site pr list', link('globex/site#44'))
    expect(onTab(replied(listed, OTHER))).toEqual([])
  })

  test('goes on the tab when the session pushed to its repository with nothing printed', async () => {
    const site = 'origin\tgit@github.com:Globex/Site.git (push)\n'
    const run: Run = async args => {
      const isInSite = args.join(' ') === 'git -C ../site remote -v'
      return isInSite ? { code: 0, stdout: site, stderr: '' } : { code: 128, stdout: '', stderr: '' }
    }
    const after = async (command: string, output = '') =>
      withWorkIn(inRepo('acme/app'), await quietPushPaths(run, command, output, '/tmp/work'))
    const pushes = [
      ['git -C ../site push -q'],
      ['cd ../site && git add -A && git push origin HEAD 2>/dev/null'],
      ['cd "../site"\nGIT_TRACE=0 git -c a.b=c push 2>&1 | tail -1', '   1..2  a -> a'],
      ['if true; then { cd -- ../site; git push>/dev/null; }; fi'],
      ['git push && cd ../site && git push -q', 'To github.com:acme/app.git'],
    ] as const
    for (const [command, output] of pushes) expect(onTab(replied(await after(command, output), OTHER))).toEqual([OTHER])
    const others = [
      '(cd ../site && git fetch); git push -q',
      'cd ../site && rg "git push"',
      'cd "$SITE" && git push -q',
      "cat > notes.md <<'EOF'\ncd ../site\ngit push -q\nEOF\ngit status",
      '# cd ../site\ngit push -q',
      'cd ../site && git push -q --dry-run',
    ]
    for (const command of others) expect(onTab(replied(await after(command), OTHER))).toEqual([])
    const failed = await after('git -C ../site push -q', 'fatal: Authentication failed')
    expect(onTab(replied(failed, OTHER))).toEqual([])
  })

  test('goes on the tab when a session under this one works in its repository, a delegate’s own too', async () => {
    for (const delegate of [null, { parent: 't1' }]) {
      expect(onTab(await updatedAbove(replied(inRepo('acme/app'), OWN, OTHER), delegate))).toEqual([OTHER, OWN])
    }
  })

  test('of a repository a session under this one works in stays off when only an earlier reply linked it', async () => {
    const mentions = Array.from({ length: 15 }, (_, n) => `globex/site#${n + 1}`)
    const own = [OWN, 'acme/app#2', 'acme/app#3']
    const mentioned = await updatedAbove(replied(inRepo('acme/app'), ...own, ...mentions), null, [])
    const updated = await updatedAbove(replied(mentioned, OWN))
    expect([...onTab(updated)].sort()).toEqual(own)
  })

  test('goes on the tab no more once the session under this one that works in its repository ends', async () => {
    const running = await updatedAbove(replied(inRepo('acme/app'), OTHER))
    const ended = await updatedAbove(replied(running, 'globex/site#46'), null, [])
    expect(onTab(ended)).toEqual([OTHER])
  })

  test('of a session under this one never takes the place of the session’s own', async () => {
    const own = [OWN, 'acme/app#2', 'acme/app#3']
    const below = Array.from({ length: 15 }, (_, n) => `globex/site#${n + 41}`)
    const refs = [...own, ...below]
    const views = refs.map(ref => [
      ref,
      { ...BLOCKED_PR, ref, number: Number(ref.split('#')[1]), isDraft: own.includes(ref) },
    ])
    const linked = await updatedAbove(replied(inRepo('acme/app'), ...refs))
    const again = await updatedAbove(replied(linked, ...below))
    for (const s of [linked, again]) {
      const { drawn, olderText } = sessionView(
        withFetchedPrs(s, Object.fromEntries(views), null, false, 1),
        1,
        1000,
        NO_HOLDS,
      ).prs
      expect(drawn.slice(0, 4).map(d => d.pr.ref)).toEqual(['acme/app#3', 'acme/app#2', OWN, 'globex/site#55'])
      expect(olderText).toBe('6 older PRs not shown: #46, #45, #44, #43, #42, #41')
    }
  })

  test('goes on the tab in a folder with no repository, whatever a session under this one works in', async () => {
    const updated = await updatedAbove(replied(inRepo(null), OWN))
    expect(onTab(replied(updated, 'acme/other#7'))).toEqual([OWN, 'acme/other#7'])
  })

  test('goes on the tab when any remote of the folder names its repository, by an SSH alias too', () => {
    for (const repo of ['me/app', null]) {
      const forked = inRepo(repo, emptySession(), ['me/app', 'acme/app'])
      expect(onTab(replied(forked, OWN, OTHER))).toEqual([OWN])
    }
  })

  test('of the branch PR’s repository goes on the tab after a branch switch', () => {
    const fetched = withFetchedPrs(inRepo('acme/old-name'), {}, 'acme/app#9', false, 1)
    const switched = withFetchedPrs(fetched, {}, null, false, 2)
    expect(onTab(replied(switched, OWN, OTHER))).toEqual([OWN])
  })

  test('of the repository the session moved from still goes on the tab', () => {
    const moved = inRepo('globex/site', inRepo('acme/app'))
    const elsewhere = inRepo('globex/site', withoutPlace(inRepo('acme/app')))
    for (const s of [moved, elsewhere]) expect(onTab(replied(s, OWN, OTHER))).toEqual([OWN, OTHER])
  })

  test('goes on the tab in a folder with no repository until the session shows where it works', () => {
    const nowhere = inRepo(null)
    expect(onTab(replied(nowhere, OTHER))).toEqual([OTHER])
    const made = noteCommandOutput(nowhere, 'gh pr create --fill', link(OWN))
    expect(onTab(replied(made, OTHER))).toEqual([OWN])
  })
})

describe('a session whose folder no host has read yet', () => {
  const pressed: LastAction = { kind: 'handoff', action: 'pr-fix', text: 'Fixing', at: 1 }
  const linkedBefore = (...prs: string[]): Session => {
    const s = emptySession()

    return { ...s, ledger: { ...s.ledger, prs } }
  }

  test('drops the PRs of other repositories nobody acted on once a host reads it', () => {
    const acted = {
      ...linkedBefore(OWN, OTHER, 'globex/site#46'),
      lastActions: { [`${OTHER} check CI / test`]: pressed },
    }
    expect(onTab(inRepo('acme/app', replied(emptySession(), OWN, OTHER)))).toEqual([OWN])
    expect(onTab(inRepo('acme/app', acted))).toEqual([OWN, OTHER])
    expect(onTab(inRepo(null, linkedBefore(OWN, OTHER)))).toEqual([OWN, OTHER])
  })

  test('keeps a PR the running turn’s message names', () => {
    const running = { ...linkedBefore(OWN, OTHER), turn: { ...emptySession().turn, person: `Review ${link(OTHER)}` } }
    expect(onTab(inRepo('acme/app', running))).toEqual([OWN, OTHER])
  })

  test('drops nothing while git cannot list its remotes', () => {
    const unread = placed(linkedBefore(OWN, OTHER), '/tmp/work', { branch: null, repo: undefined })
    expect(onTab(unread)).toEqual([OWN, OTHER])
    expect(onTab(inRepo('acme/app', unread))).toEqual([OWN])
  })
})
