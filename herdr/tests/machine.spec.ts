import { expect, test } from 'bun:test'

import { PRESS_LABEL } from '../../core/remote/herdr-labels'
import { herdrIo, queueIoOn } from '../src/io'
import { REMOTE_APP_HOME, REMOTE_WRITE, addressOn, machineOf } from '../src/machine'
import { follow } from '../src/follow'
import type { HeldRead } from '../src/reads'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { HostTasks, NO_WAIT } from './host-tasks'

test('a terminal address names its machine, or none on this computer', () => {
  expect(machineOf('box/t4')).toBe('box')
  expect(machineOf('t4')).toBeNull()
})

test('a bare terminal from a host on another machine gets that machine’s prefix', () => {
  expect(addressOn('box', 't4')).toBe('box/t4')
  expect(addressOn('box', 'box/t4')).toBe('box/t4')
  expect(addressOn(null, 't4')).toBe('t4')
})

test('the look follows a labeled terminal on another machine, under the app home its host names', () => {
  const where = (labels: Record<string, string>) => ({
    focused: { tab: 'box/tab1', terminal: 'box/t4' },
    panes: [{ tab: 'box/tab1', terminal: 'box/t4' }],
    terminals: [
      {
        address: 'box/t4',
        labels,
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
  })
  expect(follow(where({ [SESSION_LABEL]: 's4' }), 'box/tab1', null)).toEqual({
    is: 'session',
    terminal: 'box/t4',
    sessionId: 's4',
    machine: 'box',
    appHome: null,
    agent: 'Claude',
  })
  const named = where({ [SESSION_LABEL]: 's4', [HOME_LABEL]: '/srv/me/herdr' })
  expect(follow(named, 'box/tab1', null)).toMatchObject({ appHome: '/srv/me/herdr' })
  const relative = where({ [SESSION_LABEL]: 's4', [HOME_LABEL]: 'herdr' })
  expect(follow(relative, 'box/tab1', null)).toMatchObject({ appHome: null })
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
      readTextFile: async (path: string, options?: { on?: string | null }): Promise<string | null> => {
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

test('a Windows app home a terminal names is kept here and on another machine, where its session reads as not supported', async () => {
  const labels = { [SESSION_LABEL]: 's4', [HOME_LABEL]: 'D:\\herdr' }
  const where = (tab: string, address: string) => ({
    focused: { tab, terminal: address },
    panes: [{ tab, terminal: address }],
    terminals: [
      {
        address,
        labels,
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
  })
  expect(follow(where('tab1', 't4'), 'tab1', null)).toMatchObject({ machine: null, appHome: 'D:\\herdr' })
  expect(follow(where('box/tab1', 'box/t4'), 'box/tab1', null)).toMatchObject({ machine: 'box', appHome: 'D:\\herdr' })
  const c = calls()
  expect(await herdrIo(c.calls).placeOn('box', 'D:\\herdr').read('s4', NO_WAIT)).toEqual({ is: 'unsupported' })
  expect(c.ran).toEqual([])
  expect(c.reads).toEqual([])
})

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

  expect(await io.isGone('/h/x.json')).toBe(false)
  expect(c.ran[1]).toEqual({ command: 'test', args: ['-e', '/h/x.json'], options: { on: 'box', timeout: 10_000 } })

  expect(await io.claim('/h/x.json')).toBe(true)
  expect(c.ran.slice(2).map(r => [r.command, r.options.on])).toEqual([
    ['mv', 'box'],
    ['rm', 'box'],
  ])

  await io.wake('t4', 'p1')
  expect(c.hcs).toEqual([['label', 'box/t4', `${PRESS_LABEL}=p1`]])
})

test('a write on another machine that ran and failed says why, and one with no answer may still land', async () => {
  const c = calls()
  c.calls.exec = async () => ({ code: 1, stdout: '', stderr: 'ln: /h/p.json: File exists\n' })
  expect(await queueIoOn(c.calls, 'box').write('/h/p.json', '{}')).toBe('ln: /h/p.json: File exists')
  c.calls.exec = async () => {
    throw new Error('lost box')
  }
  expect(await queueIoOn(c.calls, 'box').write('/h/p.json', '{}')).toEqual({ unsure: 'Error: lost box' })
  expect(await queueIoOn(c.calls, 'box').isGone('/h/p.json')).toBeNull()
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
    if (command !== REMOTE_APP_HOME[0]) return { code: 0, stdout: '1 2 x', stderr: '' }
    asked++
    return { code: 0, stdout: '/srv/me/.config/herdr-app', stderr: '' }
  }
  const place = herdrIo(c.calls).placeOn('box')

  expect(place.appHome().startsWith('/')).toBe(false)
  expect(await place.read('s4', NO_WAIT)).toEqual({ is: 'missing' })
  await place.read('s4', NO_WAIT)
  expect(asked).toBe(1)
  expect(c.ran[0]?.options).toEqual({ on: 'box', timeout: 10_000 })
  expect(c.reads).toEqual([
    { path: '/srv/me/.config/herdr-app/inbox/sessions/s4.json', on: 'box' },
    { path: '/srv/me/.config/herdr-app/inbox/sessions/s4.json', on: 'box' },
  ])
  expect(place.appHome()).toBe('/srv/me/.config/herdr-app')
  expect(herdrIo(c.calls).placeOn(null).appHome()).toBe('/home/me/.config/herdr-app')
})

test('a host that names its app home is read there without asking', async () => {
  const c = calls()
  const place = herdrIo(c.calls).placeOn('box', '/srv/me/herdr')
  await place.read('s4', NO_WAIT)
  expect(c.ran.map(r => r.command)).toEqual(['cksum'])
  expect(c.reads).toEqual([{ path: '/srv/me/herdr/inbox/sessions/s4.json', on: 'box' }])
})

test('a check reads the file again only when it changed since the read its caller holds', async () => {
  const c = calls()
  let sum = '1 10'
  c.calls.exec = async () => ({ code: 0, stdout: `${sum} /p`, stderr: '' })
  c.calls.readTextFile = async (path, options) => {
    c.reads.push({ path, on: options?.on })
    return JSON.stringify({ format: 999 })
  }
  const place = herdrIo(c.calls).placeOn('box', '/h')
  const newer: HeldRead = { is: 'newer', format: 999 }
  const first = (await place.read('s4', NO_WAIT)) as HeldRead
  expect(first).toEqual(newer)
  expect(await place.read('s4', NO_WAIT, () => first)).toEqual({ is: 'unchanged' })
  expect(await place.read('s4', NO_WAIT)).toEqual(newer)
  sum = '2 10'
  expect(await place.read('s4', NO_WAIT, () => first)).toEqual(newer)
  expect(await place.read('s4', NO_WAIT, () => first)).toEqual(newer)
  expect(c.reads.length).toBe(4)
})

test('a file on another machine that read as half-written is read again though its checksum is the same', async () => {
  const c = calls()
  let text = '{"format": 9'
  c.calls.exec = async () => ({ code: 0, stdout: '1 10 /p', stderr: '' })
  c.calls.readTextFile = async () => text
  const place = herdrIo(c.calls).placeOn('box', '/h')
  const torn = (await place.read('s4', NO_WAIT)) as HeldRead
  expect(torn).toEqual({ is: 'torn' })
  text = JSON.stringify({ format: 999 })
  expect(await place.read('s4', NO_WAIT, () => torn)).toEqual({ is: 'newer', format: 999 })
})

test('a machine Herdr cannot reach makes the read unreachable, and one that names no app home fails it', async () => {
  const c = calls()
  c.calls.exec = async () => {
    throw new Error('machine box is unreachable')
  }
  expect(await herdrIo(c.calls).placeOn('box').read('s4', NO_WAIT)).toEqual({
    is: 'unreachable',
    why: 'Error: machine box is unreachable',
  })
  c.calls.exec = async () => ({ code: 0, stdout: '1 2', stderr: '' })
  c.calls.readTextFile = async () => {
    throw new Error('lost box')
  }
  expect(await herdrIo(c.calls).placeOn('box', '/h').read('s4', NO_WAIT)).toEqual({
    is: 'unreachable',
    why: 'Error: lost box',
  })
  c.calls.exec = async () => ({ code: 255, stdout: '', stderr: 'no shell' })
  expect(await herdrIo(c.calls).placeOn('box').read('s4', NO_WAIT)).toEqual({
    is: 'read-failed',
    reason: 'no app home on box',
  })
})

test('a read on another machine that never answers counts the machine unreachable once its deadline passes', async () => {
  const c = calls()
  c.calls.exec = async () => ({ code: 0, stdout: '1 2', stderr: '' })
  c.calls.readTextFile = () => new Promise(() => {})
  const tasks = new HostTasks(false)
  const read = herdrIo(c.calls).placeOn('box', '/h').read('s4', tasks.clock())
  await tasks.advance(29_999)
  expect(tasks.outstanding).toBe(1)
  await tasks.advance(1)
  expect(await read).toEqual({ is: 'unreachable', why: 'Error: no answer within 30 s' })
  expect(tasks.outstanding).toBe(0)
})

test('reads on another machine that answer leave no host task waiting on their deadlines', async () => {
  const c = calls()
  c.calls.exec = async () => ({ code: 0, stdout: '1 2', stderr: '' })
  c.calls.readTextFile = async () => JSON.stringify({ format: 999 })
  const tasks = new HostTasks(false)
  const place = herdrIo(c.calls).placeOn('box', '/h')
  for (let n = 0; n < 600; n++) expect(await place.read('s4', tasks.clock())).toEqual({ is: 'newer', format: 999 })
  expect(tasks.outstanding).toBe(0)
})
