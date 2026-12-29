import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { sessionPrs, tabPrs } from '../core/domain/pr-fetch'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { endTurn, noteCommandOutput, notePrompt, placed, withoutPlace } from '../core/runtime/session-turns'
import { emptySession, upgradeSession } from '../core/view/session-files'
import type { LastAction, Session } from '../types'

const OWN = 'acme/app#1'
const OTHER = 'globex/site#45'
const link = (ref: string) => `https://github.com/${ref.replace('#', '/pull/')}`

const inRepo = (repo: string | null, s: Session = emptySession()) => placed(s, '/tmp/work', { branch: 'main', repo })
const said = (s: Session, text: string) => notePrompt(CLAUDE_CODE, s, text, false, null).state
const replied = (s: Session, ...refs: string[]) =>
  endTurn(CLAUDE_CODE, s, `See ${refs.map(link).join(' and ')}.`, false, 1)
const onTab = (s: Session) => tabPrs(s.ledger)

describe('a PR a reply links', () => {
  test('goes on the tab only when it is in the session’s repository, in any letter case', () => {
    expect(onTab(replied(inRepo('Acme/App'), OTHER, OWN))).toEqual([OWN])
  })

  test('of another repository stays known, so a task naming it by number opens it', () => {
    const known = sessionPrs(replied(inRepo('acme/app'), OTHER)).tracked.map(t => t.ref)
    expect(known).toEqual([OTHER])
  })

  test('goes on the tab when the person named it, before or after the reply that links it', () => {
    const asked = said(inRepo('acme/app'), `Review ${link(OTHER)}`)
    expect(onTab(replied(asked, OTHER))).toEqual([OTHER])
    expect(onTab(replied(said(inRepo('acme/app'), 'Look at #45 in the site project'), OTHER))).toEqual([OTHER])
    const later = said(replied(inRepo('acme/app'), OTHER), 'Merge #45')
    expect(onTab(endTurn(CLAUDE_CODE, later, 'Done.', false, 2))).toEqual([OTHER])
  })

  test('stays off when only another agent named it', () => {
    const told = said(inRepo('acme/app'), `<hc from="t5">Review ${link(OTHER)}</hc>`)
    expect(onTab(replied(told, OTHER))).toEqual([])
  })

  test('goes on the tab when the session pushed to its repository or made a PR there', () => {
    const urls = ['git@github.com:globex/site.git', 'https://github.com/globex/site', 'git@work:globex/site.git']
    for (const url of urls) {
      const pushed = noteCommandOutput(inRepo('acme/app'), 'cd ../site && git push', `To ${url}\n   1..2  a -> a`)
      expect(onTab(replied(pushed, OTHER))).toEqual([OTHER])
    }
    const made = noteCommandOutput(inRepo('acme/app'), 'gh pr create --fill', link('globex/site#44'))
    expect(onTab(replied(made, OTHER))).toEqual(['globex/site#44', OTHER])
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

describe('a session an earlier build saved', () => {
  const pressed: LastAction = { kind: 'handoff', action: 'pr-fix', text: 'Fixing', at: 1 }
  const saved = (s: Session, prs: string[]) => {
    const { otherPrs: _, ...ledger } = s.ledger

    return upgradeSession({ ...s, ledger: { ...ledger, prs } as Session['ledger'] })
  }

  test('drops the PRs of other repositories nobody acted on', () => {
    const base = inRepo('acme/app')
    const acted = { ...base, lastActions: { [`${OTHER} check CI / test`]: pressed } }
    expect(onTab(saved(base, [OWN, OTHER]))).toEqual([OWN])
    expect(onTab(saved(acted, [OWN, OTHER, 'globex/site#46']))).toEqual([OWN, OTHER])
    expect(onTab(saved(inRepo(null), [OWN, OTHER]))).toEqual([OWN, OTHER])
  })

  test('keeps the PRs this build linked', () => {
    const asked = replied(said(inRepo('acme/app'), `Review ${link(OTHER)}`), OTHER)
    const { personPrs: _, ...ledger } = asked.ledger
    expect(onTab(upgradeSession({ ...asked, ledger }))).toEqual([OTHER])
  })
})
