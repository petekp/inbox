import { expect, test } from 'bun:test'

import { copyPlace, hostTasks, openPanel } from './gpui-stand-in'

test('a burst of draws while a session read is out leaves no more host tasks than one draw', async () => {
  const { paint, settle } = await openPanel()
  copyPlace.isReadHeld = true
  copyPlace.agentTitle = 'Working 0'
  paint()
  await settle()
  const afterOneDraw = hostTasks().outstanding
  for (let n = 1; n <= 1100; n++) {
    copyPlace.agentTitle = `Working ${n}`
    paint()
  }
  await settle()
  expect(hostTasks().outstanding).toBe(afterOneDraw)
})
