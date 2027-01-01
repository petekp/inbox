import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { PANE } from './hooks-helpers'
import { w, world } from './hooks-world'

const PAGE = 'http://localhost:5173/?scene=paint'
const KEY = 'open-result-goal-result-key'
const MET = ['NEW: working | Paint | drawn', 'GOAL: The postcard maker draws in paint | done Brush; done Paper'].join(
  '\n',
)
const NO_CONNECTION = 7

async function metGoal($: Engine, on: On, { open, curlCode = 0 }: { open: string | null; curlCode?: number }) {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.ghAnswers = [{ match: argv => argv[0] === 'curl', stdout: '', exitCode: curlCode }]
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply = MET
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'draw the postcards in paint', wait: false, origin: { kind: 'composer' } })
  if (open !== null) await $.tool.call({ tool: 'mcp__inbox__set_milestones', open } as never)
  await $.turn.complete({ answer: 'It is ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()

  return { clock, pane }
}

const opened = () => w.ran.filter(argv => argv[0] === 'open').map(argv => argv.at(-1))

test('what the agent gives during the turn stands under the met goal, and one press opens that exact address', async ($, on) => {
  const { clock, pane } = await metGoal($, on, { open: PAGE })
  expect((await pane.find({ key: 'open-result-goal-result' }))?.text).toContain('Open')

  for (let n = 0; n < 9 && !(await pane.find({ key: KEY })); n++) {
    await pane.press({ key: 'next' })
    await clock.settle()
  }
  await pane.press({ key: KEY })
  await clock.settle()

  expect(opened()).toEqual([PAGE])
  expect(w.sent).toEqual([])
  expect((await pane.find({ key: 'open-result-goal-result' }))?.text).toContain('✓ Opened')
})

test('on desktop, a press while the server is stopped opens nothing and asks the agent to start it', async ($, on) => {
  const { clock } = await metGoal($, on, { open: PAGE, curlCode: NO_CONNECTION })
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()

  await desktop.press({ key: 'open-result-goal-result' })
  await clock.settle()

  expect(opened()).toEqual([])
  expect(JSON.stringify(w.sent)).toContain(PAGE)
  expect((await desktop.find({ key: 'open-result-goal-result' }))?.text).toContain('Starting…')
})

test('a met goal whose agent gave nothing to open draws no Open', async ($, on) => {
  const { pane } = await metGoal($, on, { open: null })

  expect((await pane.find({ key: 'goal-heading' }))?.text).toContain('Goal met')
  expect(await pane.find({ key: 'open-result-goal-result' })).toBeUndefined()
})
