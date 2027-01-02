import { expect, mock } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'
import { TAB_HEIGHT, tabLinesOf, type TabsProps } from '../hooks/pane/tabs-client'
import { test } from '../tests/test-with-timeout'
import { shortAgo } from '../core/view/rows'
import { plainInline } from '../core/domain/inline'
import { w, world } from '../tests/hooks-world'
import { click, PANE } from '../tests/hooks-helpers'
import type { ModCase } from './mod-case'

type ModFailure = { rule: string; detail: string }

const START = Date.UTC(2026, 10, 10, 12)
const BAD_TEXT = /NaN|undefined|\[object Object\]/
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/
const TITLE_START = 8
const ALL_ROWS = 2000
const ESCAPE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)?/g
const wordsOf = (s: string) => s.replace(ESCAPE, '').replace(/[^\p{L}\p{N}]/gu, '')

/**
 * The start of a recorded title, with a Markdown link as its label alone, since the row draws the address elsewhere. The
 * escapes go first, since the `[` of one would read as the start of a link.
 */
const titleOf = (args: Record<string, unknown>) => {
  const [line = ''] = String(args.ask ?? args.title ?? '').split('\n')

  return wordsOf(plainInline(line.replace(ESCAPE, ''))).slice(0, TITLE_START)
}

const tabOf = (args: Record<string, unknown>) => (args.kind === 'finding' ? 'findings' : 'needsYou')

type Pane = Pick<Mounted<'desktop', 'Pane'>, 'find' | 'findAll' | 'press' | 'pointer' | 'resize'>

declare const console: { log(...args: unknown[]): void }

const stringsOf = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(stringsOf)
      : v !== null && typeof v === 'object'
        ? Object.values(v).flatMap(stringsOf)
        : []

async function drawnTexts(pane: Pane): Promise<string[]> {
  const nodes = [...(await pane.findAll({ type: 'Text' })), ...(await pane.findAll({ type: 'Button' }))]
  const clients = (await pane.findAll({ type: 'Client' })).flatMap(c => stringsOf(c.props.props))
  return [...nodes.map(n => n.text ?? ''), ...clients]
}

/** The keys `openTitle` and `unselectedLine` in `hooks/pane/pane-row-lines.tsx` give the button that draws a row's title. */
const TITLE_BUTTON = /^(collapse|title)-/
/** The key `settledRow` in `hooks/pane/pane-row-parts.tsx` gives a closed row, whose title is no button. */
const SETTLED_ROW = /^settled-/
/** The age the terminal draws at the end of a title's first line. Every row is recorded as the case starts. */
const AGE = new RegExp(`\\s${shortAgo(0)}\\s*$`)

/**
 * The words the rows' titles can be in. In the terminal they are each open row's title button and each closed row, with
 * the status drawn beside the title, but without the age, which stands between a title's first two lines.
 */
async function titleTexts(pane: Pane, look: ModCase['look'], texts: string[]): Promise<string[]> {
  if (look === 'desktop') return [wordsOf(texts.join(''))]
  const buttons = (await pane.findAll({ type: 'Button' })).filter(b => TITLE_BUTTON.test(b.key ?? ''))
  const settled = (await pane.findAll({ type: 'Box' })).filter(b => SETTLED_ROW.test(b.key ?? ''))

  return [...buttons, ...settled].map(row => {
    const [first = '', ...rest] = (row.text ?? '').split('\n')
    return wordsOf([first.replace(AGE, ''), ...rest].join(''))
  })
}

const tabBar = async (pane: Pane) => (await pane.find({ key: 'tabs' }))?.props.props as TabsProps | undefined

async function showTab(pane: Pane, look: ModCase['look'], tab: string): Promise<void> {
  if (look === 'terminal') {
    await pane.press({ key: `tab-key-${tab}` })
    return
  }
  const bar = await tabBar(pane)
  if (!bar || bar.shown === tab) return
  for (const [row, line] of tabLinesOf(bar).entries()) {
    let x = 0
    for (const item of line) {
      if (item.id === tab) return click(pane, { x: x + 1, y: row * TAB_HEIGHT + 1, in: 'tabs' })
      x += item.width + bar.gap
    }
  }
}

/** Registers one test per case. Each logs `FUZZ <name> <failures as JSON>` for the runner, then fails if a rule broke. */
export function fuzzMod(cases: { name: string; c: ModCase; requireRecords?: boolean }[]): void {
  for (const { name, c, requireRecords } of cases)
    test(name, async ($, on) => {
      const clock = mock.clock(on, { now: START })
      world($, on, [])
      let shownTab: string | null = null
      on('state.set', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
        shownTab = e.value?.tab ?? null
        return next(e)
      })
      await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
      const accepted: Record<string, unknown>[] = []
      for (const args of c.records) {
        const { result } = await $.tool.call({ tool: 'mcp__inbox__record', ...args } as never)
        if (String(result).startsWith('Recorded')) accepted.push(args)
        await clock.settle()
      }
      w.paneState = { isShown: true, isFocused: true }
      const props = { ...PANE.props, bodyColumns: c.columns, scroll: { offset: 0, bodyRows: ALL_ROWS } }
      const pane: Pane =
        c.look === 'terminal'
          ? ((await $.ui.mount({ ...PANE, props })) as unknown as Pane)
          : await $.ui.mount({ ...PANE, surface: 'desktop', props })
      await clock.settle()
      const failures: ModFailure[] = []
      if (requireRecords && accepted.length !== c.records.length)
        failures.push({ rule: 'record', detail: `The fixture recorded ${accepted.length} of ${c.records.length} rows` })
      for (const tab of ['needsYou', 'findings']) {
        await showTab(pane, c.look, tab)
        await clock.settle()
        const bar = c.look === 'desktop' ? await tabBar(pane) : undefined
        const current = c.look === 'terminal' ? shownTab : bar?.shown
        if (current !== tab || bar?.isHelpShown) {
          failures.push({
            rule: 'drawn',
            detail: `Expected ${tab}, saw ${bar?.isHelpShown ? 'Help' : (current ?? 'no tab')}`,
          })
          continue
        }
        const texts = await drawnTexts(pane)
        const isDrawn =
          c.look === 'terminal'
            ? (await pane.findAll({ type: 'Box' })).some(b => (b.key ?? '').startsWith('tab-block-'))
            : bar !== undefined
        const shown = texts.join(' | ')
        if (!isDrawn)
          failures.push({
            rule: 'drawn',
            detail:
              shown === ''
                ? `${tab}: the pane drew nothing`
                : `${tab}: the pane drew no tabs, only ${JSON.stringify(shown.slice(0, 160))}`,
          })
        for (const t of texts.filter(t => BAD_TEXT.test(t)))
          failures.push({ rule: 'bad-text', detail: `${tab} draws ${JSON.stringify(t.slice(0, 80))}` })
        for (const t of texts.filter(t => CONTROL.test(t)))
          failures.push({
            rule: 'raw-escape',
            detail: `${tab} draws a control character in ${JSON.stringify(t.slice(0, 80))}`,
          })
        const titles = await titleTexts(pane, c.look, texts)
        const missing = accepted
          .filter(a => tabOf(a) === tab)
          .map(titleOf)
          .filter(title => title.length >= 4 && !titles.some(drawn => drawn.includes(title)))
        for (const title of isDrawn ? missing : [])
          failures.push({
            rule: 'title',
            detail: `${tab} draws no row titled ${JSON.stringify(title)}; its text is ${JSON.stringify(shown.slice(0, 600))}`,
          })
      }
      console.log(`FUZZ ${name} ${JSON.stringify(failures)}`)
      expect(failures).toEqual([])
    })
}
