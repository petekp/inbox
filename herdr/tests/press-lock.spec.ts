import './gpui-stand-in'
import { expect, setSystemTime, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { SETTLED_MS } from '../../core/view/timing'
import { NOW } from './fixtures'
import { allOf, openPanel, writtenFiles } from './gpui-stand-in'

let clock = NOW
setSystemTime(new Date((clock += SETTLED_MS)))

type Panel = Awaited<ReturnType<typeof openPanel>>

const OTHER_BUTTONS = ['Flick', 'Explain', 'Compare', 'Dismiss']

function buttonOf(panel: Panel, label: string) {
  const row = allOf(panel.paint()).find(n => n.id === 'row d11')
  const found = row && allOf(row).find(n => n.label === label)
  if (!found) throw new Error(`${label} is not drawn on d11`)

  return found
}

const isPressable = (panel: Panel, label: string) => {
  const b = buttonOf(panel, label)
  return !b.isDisabled && b.click !== null
}

const sentActions = () =>
  writtenFiles.flatMap(f => {
    const read = pressFile(f.text)
    return read.ok && isPressFile(read.file) ? [read.file.press.action] : []
  })

test('a press on a question holds out only its own button, so the row’s other options and buttons still press', async () => {
  writtenFiles.length = 0
  const panel = await openPanel()
  panel.click(buttonOf(panel, 'Open previews'))
  await panel.settle()
  expect(isPressable(panel, 'Open previews')).toBe(false)
  expect(OTHER_BUTTONS.filter(label => !isPressable(panel, label))).toEqual([])
  panel.click(buttonOf(panel, 'Explain'))
  await panel.settle()
  expect(sentActions()).toEqual(['previews', 'explain'])
  expect(['Open previews', 'Explain'].filter(label => isPressable(panel, label))).toEqual([])
  expect(['Flick', 'Compare', 'Dismiss'].filter(label => !isPressable(panel, label))).toEqual([])
})
