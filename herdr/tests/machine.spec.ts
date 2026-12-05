import { expect, test } from 'bun:test'

import { PRESS_LABEL } from '../../core/remote/herdr-labels'
import { herdrIo, queueIoOn } from '../src/io'
import { REMOTE_WRITE, addressOn, machineOf } from '../src/machine'
import { follow } from '../src/follow'
import { SESSION_LABEL } from '../../core/remote/herdr-labels'

test('a terminal address names its machine, or none on this computer', () => {
  expect(machineOf('box/t4')).toBe('box')
  expect(machineOf('t4')).toBeNull()
})

test('a bare terminal from a host on another machine gets that machine’s prefix', () => {
  expect(addressOn('box', 't4')).toBe('box/t4')
  expect(addressOn('box', 'box/t4')).toBe('box/t4')
  expect(addressOn(null, 't4')).toBe('t4')
})

test('the look follows a labeled terminal on another machine', () => {
  const where = {
    focused: { tab: 'box/tab1', terminal: 'box/t4' },
    panes: [{ tab: 'box/tab1', terminal: 'box/t4' }],
    terminals: [
      { address: 'box/t4', labels: { [SESSION_LABEL]: 's4' }, program: { name: 'Claude Code', shell: false } },
    ],
  }
  expect(follow(where, 'box/tab1', null)).toEqual({
    is: 'session',
    terminal: 'box/t4',
    sessionId: 's4',
    machine: 'box',
  })
})

type Call = { command: string; args: string[]; options: Record<string, unknown> }

function calls() {
  const ran: Call[] = []
  const reads: { path: string; on: string | null | undefined }[] = []
  const hcs: string[][] = []
  const written: string[] = []
  return {
    ran,
    reads,
    hcs,
    written,
    calls: {
      exec: async (command: string, args: string[], options: Record<string, unknown>) => {
        ran.push({ command, args, options })
        return { code: 0, stdout: '', stderr: '' }
      },
      hc: async (args: string[]) => {
        hcs.push(args)
        return { code: 0, stdout: '', stderr: '' }
      },
      readTextFile: async (path: string, options?: { on?: string | null }) => {
        reads.push({ path, on: options?.on })
        return null
      },
      writeTextFile: async (path: string) => {
        written.push(path)
        return null
      },
      home: () => '/home/me',
      appHome: () => '/home/me/.config/herdr-app',
    },
  }
}

test('on another machine, the press queue writes, reads, claims and wakes there', async () => {
  const c = calls()
  const io = queueIoOn(c.calls, 'box')

  expect(await io.write('/h/inbox/presses/s/p.json', '{"a":1}')).toBeNull()
  expect(c.written).toEqual([])
  expect(c.ran[0]).toEqual({
    command: REMOTE_WRITE[0] ?? '',
    args: [...REMOTE_WRITE.slice(1), '/h/inbox/presses/s/p.json', '{"a":1}'],
    options: { on: 'box', timeout: 10_000 },
  })

  expect(await io.isGone('/h/x.json')).toBe(true)
  expect(c.reads).toEqual([{ path: '/h/x.json', on: 'box' }])

  expect(await io.claim('/h/x.json')).toBe(true)
  expect(c.ran.slice(1).map(r => [r.command, r.options.on])).toEqual([
    ['mv', 'box'],
    ['rm', 'box'],
  ])

  await io.wake('t4', 'p1')
  expect(c.hcs).toEqual([['label', 'box/t4', `${PRESS_LABEL}=p1`]])
})

test('a failed write on another machine reports why', async () => {
  const c = calls()
  c.calls.exec = async () => ({ code: 17, stdout: '', stderr: '/h/p.json exists\n' })
  expect(await queueIoOn(c.calls, 'box').write('/h/p.json', '{}')).toBe('/h/p.json exists')
})

test('on this computer, the press queue writes through Herdr and runs commands here', async () => {
  const c = calls()
  const io = herdrIo(c.calls).queueIo
  expect(await io.write('/h/p.json', '{}')).toBeNull()
  expect(c.written).toEqual(['/h/p.json'])
  await io.claim('/h/p.json')
  expect(c.ran.every(r => r.options.on === undefined && r.options.cwd === '/')).toBe(true)
  await io.wake('t4', 'p1')
  expect(c.hcs).toEqual([['label', 't4', `${PRESS_LABEL}=p1`]])
})

test('a session on another machine is read there, under the app home that machine reports, asked once', async () => {
  const c = calls()
  let asked = 0
  c.calls.exec = async (command: string, args: string[], options: Record<string, unknown>) => {
    c.ran.push({ command, args, options })
    asked++
    return { code: 0, stdout: '/srv/me/.config/herdr-app', stderr: '' }
  }
  const place = herdrIo(c.calls).placeOn('box')

  expect(place.appHome().startsWith('/')).toBe(false)
  expect(await place.read('s4', async () => {})).toEqual({ is: 'missing' })
  await place.read('s4', async () => {})
  expect(asked).toBe(1)
  expect(c.ran[0]?.options).toEqual({ on: 'box', timeout: 10_000 })
  expect(c.reads).toEqual([
    { path: '/srv/me/.config/herdr-app/inbox/sessions/s4.json', on: 'box' },
    { path: '/srv/me/.config/herdr-app/inbox/sessions/s4.json', on: 'box' },
  ])
  expect(place.appHome()).toBe('/srv/me/.config/herdr-app')
  expect(herdrIo(c.calls).placeOn(null).appHome()).toBe('/home/me/.config/herdr-app')
})

test('a machine that cannot say its app home refuses the read with why', async () => {
  const c = calls()
  c.calls.exec = async () => ({ code: 255, stdout: '', stderr: 'unreachable' })
  const read = await herdrIo(c.calls).placeOn('box').read('s4', async () => {})
  expect(read).toEqual({ is: 'refused', reason: 'Error: no app home on box: unreachable' })
})
