import type { Case } from './case'
import { demo, herdr, only } from './seed-cases'

const FIVE_PRS = ['acme/visor#31', 'acme/visor#29', 'acme/visor#33', 'acme/visor#27', 'acme/visor#21']

/** A fetch that finds PR #31 clean, `ms` after the PRs tab is shown. */
const cleanAfter = (ms: number): Case =>
  herdr(only([], FIVE_PRS), [
    { is: 'click', on: 'tab', n: 7, label: 'prs' },
    { is: 'wait', ms },
    { is: 'prs', n: 5, change: 'clean' },
  ])

const prsForReorder = only([], ['acme/visor#29', 'acme/visor#31', 'acme/visor#33'])
const refs = Object.keys(prsForReorder.prViews.views)
const picks = ['acme/visor#33', 'acme/visor#29', 'acme/visor#31'].map(ref => refs.indexOf(ref))

/** Fixed cases from bugs in how a Herdr PR block's lines change. */
export const PR_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'a refresh error replacing the shorter progress line on a PR',
    issue: 1303,
    isOpen: false,
    rule: 'cut',
    detail: 'Could not refresh PR #31',
    case: {
      ...herdr(only([], FIVE_PRS), [
        { is: 'click', on: 'tab', n: 0, label: 'prs' },
        { is: 'key', key: 'r' },
        { is: 'click', on: 'button', n: 0, label: 'Resolve conflicts' },
      ]),
      takeAfterMs: 2000,
      outcomes: { deliver: ['accepted'], isHeldUntilRun: true, performFails: [true] },
    },
  },
  {
    name: 'a fetch that finds a PR clean while the PRs tab forms',
    rule: 'vanish',
    detail: 'in pr:acme/visor#31',
    issue: 1279,
    isOpen: false,
    case: cleanAfter(25),
  },
  {
    name: 'a fetch that finds a PR clean',
    rule: 'vanish',
    detail: 'in pr:acme/visor#31',
    issue: 1279,
    isOpen: false,
    case: cleanAfter(400),
  },
  {
    name: "a fetch that adds Dismiss after a PR's buttons, then a click on Resolve conflicts",
    rule: 'dip',
    issue: 1279,
    isOpen: false,
    case: herdr(only([], FIVE_PRS), [
      { is: 'click', on: 'tab', n: 7, label: 'prs' },
      { is: 'wait', ms: 400 },
      { is: 'prs', n: 3, change: 'checks-pass' },
      { is: 'wait', ms: 40 },
      { is: 'click', on: 'button', n: 4, label: 'Resolve conflicts' },
    ]),
  },
  {
    name: 'Fix on a PR check whose refresh fails 340 ms later, in two lines',
    rule: 'cut',
    detail: '"Could not refresh',
    issue: 1282,
    isOpen: false,
    case: {
      ...herdr(demo, [
        { is: 'click', on: 'tab', n: 7, label: 'prs' },
        { is: 'key', key: 'j' },
        { is: 'click', on: 'button', n: 6, label: 'Fix' },
      ]),
      outcomes: { deliver: ['accepted'], isHeldUntilRun: false, performFails: [true] },
      takeAfterMs: 336,
    },
  },
  {
    name: 'Fix on a PR check whose refresh fails after its status faded in',
    rule: 'swap-in-place',
    detail: '"Refreshing PR #31…"',
    issue: 1288,
    isOpen: false,
    case: {
      ...herdr(demo, [
        { is: 'click', on: 'tab', n: 7, label: 'prs' },
        { is: 'key', key: 'j' },
        { is: 'click', on: 'button', n: 6, label: 'Fix' },
      ]),
      outcomes: { deliver: ['accepted'], isHeldUntilRun: false, performFails: [true] },
      takeAfterMs: 1000,
    },
  },
  {
    name: 'j after Fix on a PR check, before its refresh fails',
    rule: 'swap-in-place',
    detail: '"Refreshing PR #31…"',
    issue: 1299,
    isOpen: false,
    case: {
      ...herdr(demo, [
        { is: 'click', on: 'tab', n: 7, label: 'prs' },
        { is: 'key', key: 'j' },
        { is: 'click', on: 'button', n: 6, label: 'Fix' },
        { is: 'wait', ms: 50 },
        { is: 'key', key: 'j' },
      ]),
      outcomes: { deliver: ['accepted'], isHeldUntilRun: false, performFails: [true] },
      takeAfterMs: 1000,
    },
  },
  {
    name: 'a dismissed PR reordered before Undo has room to show',
    issue: 1294,
    isOpen: false,
    rule: 'cut',
    detail: 'panel pr:acme/visor#29~from',
    case: herdr(prsForReorder, [
      { is: 'order', picks, label: 'Review next', why: 'Next PRs' },
      { is: 'click', on: 'tab', n: 0, label: 'prs' },
      { is: 'wait', ms: 380 },
      { is: 'click', on: 'button', n: 0, label: 'acme/visor#29 1' },
      { is: 'wait', ms: 96 },
      { is: 'order', picks: [], label: 'Review next', why: 'Next PRs' },
    ]),
  },
]
