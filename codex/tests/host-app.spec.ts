import assert from 'node:assert/strict'
import { test } from 'node:test'

import { makeIsHostAppBehind } from '../src/host-app'
import { fakeRunner } from './helpers'

const SERVER = 660

function mac(processes: string, frontPid: number | null) {
  const apps = new Map([
    ['635', 'Foreground'],
    ['653', 'BackgroundOnly'],
    ['1018', 'Foreground'],
  ])
  const answer = (args: string[]) => {
    const app = args.at(-1) ?? ''
    if (args[0] === 'ps') return processes
    if (args[1] === 'front') return frontPid === null ? '' : 'ASN:0x0-0x33033:\n'
    const pid = app.startsWith('ASN') ? String(frontPid) : app
    const type = apps.get(pid)

    return type ? `"pid"=${pid}\n"ApplicationType"="${type}"\n` : '"pid"=[ NULL ] \n"ApplicationType"=[ NULL ] \n'
  }
  const { exec } = fakeRunner(args => ({ code: 0, stdout: answer(args), stderr: '' }))

  return makeIsHostAppBehind(exec, SERVER, async () => undefined)
}

test('the desktop app is behind only while another app is in front of the one the server runs under', async () => {
  const underTheApp = '  635     1\n  653   635\n  660   653\n 1018     1\n'

  assert.equal(await mac(underTheApp, 1018)(), true)
  assert.equal(await mac(underTheApp, 635)(), false)
  assert.equal(await mac(underTheApp, null)(), false)
  assert.equal(await mac('  400     1\n  660   400\n 1018     1\n', 1018)(), false)
})
