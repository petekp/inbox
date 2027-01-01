import './gpui-stand-in'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { choiceId } from '../../core/domain/choices'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import { pressFolder } from '../../core/remote/herdr'
import { pressFile } from '../../core/remote/herdr-press-file'
import { DECIDED_ID } from '../../core/view/decided-line'
import { sessionOf, START, statusOf } from '../../tests/steps-helpers'
import { openPanel, writtenFiles } from './gpui-stand-in'

const { EDGE, END_SPACE } = await import('../src/paint-theme')
const { NOW } = await import('./fixtures')

const BLOCK_HEIGHT = 40

afterEach(() => setSystemTime())

test('the Inbox view tells its host a choice was read only once its line was between the list’s edge fades for long enough', async () => {
  let at = NOW + 1_000
  setSystemTime(at)
  const { panel, paint, settle, measure, publish, run, cx } = await openPanel()
  const choices = Array.from({ length: 6 }, (_, n) => ({ at: NOW - 10 + n, what: `Choice ${n + 1} stays`, why: '' }))
  await publish(sessionOf({ ...statusOf(START), decided: choices }))
  run([
    { type: 'show-tab', tab: 'overview' },
    { type: 'status-fold', id: DECIDED_ID, isOpen: true },
  ])
  paint()
  await settle()
  const room = 8 * BLOCK_HEIGHT
  writtenFiles.length = 0
  const lookFor = async (ms: number) => {
    for (const end = at + ms; at < end;) {
      at += 1_000
      setSystemTime(at)
      measure(n => ({ width: 600, height: n.id === 'inbox-list' ? room + EDGE + END_SPACE : BLOCK_HEIGHT }))
      run([{ type: 'tick' }])
      paint()
      await panel.checkLook(cx as never)
    }
  }
  await lookFor(3_000)
  const told = () => Object.values(panel.page.ui.choiceLines ?? {}).filter(line => line.isTold).length
  expect(told()).toBe(0)
  await lookFor(LOOK_MIN_MS + 3_000)
  expect(told()).toBeGreaterThan(0)
  expect(told()).toBeLessThan(choices.length)

  run([{ type: 'show-tab', tab: 'needsYou' }])
  paint()
  await panel.checkLook(cx as never)
  await settle()
  const look = writtenFiles.flatMap(({ path, text }) => {
    const read = path.startsWith(`${pressFolder('/app', 's1')}/`) ? pressFile(text) : null
    return read?.ok && 'look' in read.file ? [read.file.look] : []
  })[0]
  const read = choices.filter(c => look?.shown[choiceId(c)] !== undefined).map(c => c.what)
  expect(read).toHaveLength(told())
  expect(read).toContain('Choice 6 stays')
  expect(read).not.toContain('Choice 1 stays')
})
