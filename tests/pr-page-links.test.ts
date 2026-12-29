import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { prPageOf } from '../core/domain/forge'
import { stepsOf } from '../core/domain/help-steps'
import { commentEffect, logEffect, prPageEffect } from '../core/view/pr-press'
import type { Item, PrCheck, PrThread, PrView } from '../types'

const GITLAB = 'git.example.org/group/project!7'
const GITLAB_PAGE = 'https://git.example.org/group/project/-/merge_requests/7'
const GITHUB = 'acme/app#7'
const GITHUB_PAGE = 'https://github.com/acme/app/pull/7'

const pr = (ref: string, url: string) => ({ ref, url, number: 7 }) as PrView
const thread = (url: string, reply?: string) => ({ url, ...(reply ? { reply: { url: reply } } : {}) }) as PrThread
const check = (url: string | null) => ({ name: 'unit', bucket: 'fail', url }) as PrCheck

const NOT_OWN_PAGES = [
  '/Applications/Notes.app',
  'file:///Applications/Notes.app',
  'notes://open',
  'https://other.example.com/x',
  'https://git.example.org.other.example.com/x',
  'https://git.example.org@other.example.com/x',
  'https://me:pw@git.example.org/x',
  '',
]

test("a PR's page, comment and log open only on the PR's own host, else the PR's own page opens", () => {
  for (const url of NOT_OWN_PAGES) {
    const page = { kind: 'open', target: GITLAB_PAGE, name: 'merge request !7' }
    expect(prPageEffect(pr(GITLAB, url))).toEqual(page)
    expect(commentEffect(pr(GITLAB, url), thread(url, url))).toEqual(page)
    expect(logEffect(pr(GITLAB, url), check(url))).toEqual(page)
    expect(prPageEffect(pr(GITHUB, url))).toMatchObject({ target: GITHUB_PAGE })
    expect(commentEffect(pr(GITHUB, url), thread(url, url))).toMatchObject({ target: GITHUB_PAGE, name: 'PR #7' })
  }
})

test("links on the PR's own host open as they are, on any port when the ref names none", () => {
  const own = pr(GITLAB, `${GITLAB_PAGE}?tab=1`)
  const reply = `${GITLAB_PAGE}#note_2`
  expect(prPageEffect(own).target).toBe(`${GITLAB_PAGE}?tab=1`)
  expect(commentEffect(own, thread(`${GITLAB_PAGE}#note_1`, reply))).toMatchObject({
    target: reply,
    name: 'the comment',
  })
  expect(commentEffect(own, thread(reply, 'https://other.example.com/x')).target).toBe(reply)
  expect(logEffect(own, check('http://git.example.org:8080/group/project/-/jobs/4'))).toMatchObject({
    target: 'http://git.example.org:8080/group/project/-/jobs/4',
    name: 'the log',
  })
  const ported = 'git.example.org:8443/group/project!7'
  expect(prPageOf('https://git.example.org:9000/x', ported)).toBe(
    'https://git.example.org:8443/group/project/-/merge_requests/7',
  )
})

test("a GitHub check's log can be on the site of the service that ran it, and only as a web page", () => {
  const own = pr(GITHUB, GITHUB_PAGE)
  expect(logEffect(own, check('https://ci.example.com/run/9'))).toMatchObject({
    target: 'https://ci.example.com/run/9',
    name: 'the log',
  })
  for (const url of ['/Applications/Notes.app', 'notes://open', 'https://me:pw@ci.example.com/run/9', null])
    expect(logEffect(own, check(url))).toEqual({ kind: 'open', target: GITHUB_PAGE, name: 'PR #7' })
})

test("an Open PR step opens the PR's own page, whatever address its view holds", () => {
  const item = { ask: 'Please review PR #7.', context: null, helps: [] } as unknown as Item
  const stepUrls = (url: string) =>
    stepsOf(item, { tracked: [{ ref: GITHUB, url }], repo: 'acme/app', folder: null })
      .flatMap(s => s.step)
      .flatMap(h => (h.kind === 'link' ? [h.url] : []))
  expect(stepUrls(GITHUB_PAGE)).toEqual([GITHUB_PAGE])
  for (const url of NOT_OWN_PAGES) expect(stepUrls(url)).toEqual([GITHUB_PAGE])
})
