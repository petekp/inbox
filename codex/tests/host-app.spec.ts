import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isAppBehind, makeCoveredHostApp } from '../src/host-app'
import { fakeRunner } from './helpers'

const APP_PID = process.pid
const SERVER = 660
const APP = { pid: APP_PID, asn: 'ASN:0x0-0x33033' }
const OTHER = 'ASN:0x0-0x3a03a'
const UNDER_THE_APP = `${APP_PID}     1\n  653 ${APP_PID}\n  660   653\n`

function mac(fronts: (string | null)[], { processes = UNDER_THE_APP, isAppShown = true } = {}) {
  const left = [...fronts]
  const { exec } = fakeRunner(args => {
    const front = left[0]
    const answers: Record<string, () => string> = {
      front: () => {
        if (left.length > 1) left.shift()
        return front ? `${front}:\n` : '[ NULL ] \n'
      },
      find: () => (args[2] === `pid=${APP_PID}` ? `${APP.asn}-"ChatGPT":\n` : '\n'),
      visibleProcessList: () => `${OTHER}-"Finder":${isAppShown ? ` ${APP.asn}-"ChatGPT":` : ''}\n`,
    }

    return { code: 0, stdout: args[0] === 'ps' ? processes : (answers[args[1] ?? '']?.() ?? ''), stderr: '' }
  })

  return exec
}

const covered = (exec: ReturnType<typeof mac>) => makeCoveredHostApp(exec, SERVER, async () => undefined)()

test('another app covers the desktop app when it was in front as the page hid, or when the person hid the desktop app', async () => {
  assert.deepEqual(await covered(mac([OTHER])), APP)
  assert.deepEqual(await covered(mac([APP.asn, OTHER], { isAppShown: false })), APP)
  assert.equal(await covered(mac([APP.asn, OTHER])), null)
  assert.equal(await covered(mac([APP.asn])), null)
  assert.equal(await covered(mac([null])), null)
  assert.equal(await covered(mac([OTHER], { processes: '  400     1\n  660   400\n' })), null)
})

test('an app is behind while it runs with another app in front', async () => {
  assert.equal(await isAppBehind(mac([OTHER]), APP), true)
  assert.equal(await isAppBehind(mac([APP.asn]), APP), false)
  assert.equal(await isAppBehind(mac([null]), APP), false)
  assert.equal(await isAppBehind(mac([OTHER]), { ...APP, pid: 2_147_483_000 }), false)
})
