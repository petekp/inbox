import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { pressDrainer, startedFile, startHerdrFile } from '../core/remote/herdr-app'
import { press } from '../core/runtime/host-press'
import { NO_HOLDS } from '../core/view/timing'
import type { PressFiles } from '../core/remote/herdr-app'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { recorded } from '../core/runtime/session-presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'
import { memoryViewerStores } from '../core/runtime/remote-viewers'
import { rowVersion } from '../core/domain/preconditions'
import type { RemoteCommand } from '../core/remote/remote-commands'
import { remoteReceipts } from '../core/runtime/remote-command-state'
import { memoryCommandStore } from './memory-command-store'

const HOLDS = { replies: {}, discarded: {}, shownSince: null }

describe('pressDrainer', () => {
  const dir = '/app/inbox/presses/s1'
  const pressText = (id: string, pressedAt: number, action = 'done') =>
    JSON.stringify({ format: 1, id, pressedAt, press: { action, id: `i-${id}` }, holds: HOLDS })
  const owned = async () => true
  const DONE = { waiting: null }

  function folder(files: Record<string, string>, unreadable: string[] = []): PressFiles {
    return {
      list: async path =>
        Object.keys(files).flatMap(name => (name.startsWith(`${path}/`) ? [name.slice(path.length + 1)] : [])),
      read: async path =>
        unreadable.some(name => path.startsWith(`${dir}/${name}`))
          ? Promise.reject(new Error('not a file'))
          : (files[path] ?? Promise.reject(new Error('ENOENT'))),
      move: async (from, to) => {
        if (!(from in files)) throw new Error('ENOENT')
        files[to] = files[from]!
        delete files[from]
      },
      remove: async path => {
        delete files[path]
      },
    }
  }

  test('applies presses oldest first and removes each, and removes a file it refuses with the reason logged', async () => {
    const files = {
      [`${dir}/a.json`]: pressText('late', 20),
      [`${dir}/b.json`]: pressText('early', 10),
      [`${dir}/c.json`]: '{"format":2}',
      [`${dir}/d.json.tmp`]: pressText('partial', 5),
      [`${dir}/e.json`]: pressText('wide', 1, 'x'.repeat(500)),
      [`${dir}/f.json`]: pressText('fifo', 1),
    }
    const applied: string[] = []
    const logged: string[] = []
    const drain = pressDrainer(
      folder(files, ['f.json']),
      owned,
      async (_id, file) => {
        applied.push(file.id)
        return { waiting: null, retries: file.id === 'late' ? 2 : 0 }
      },
      text => logged.push(text),
      () => 100,
    )

    await drain(dir, 's1', 'poll')

    expect(applied).toEqual(['early', 'late'])
    expect(Object.keys(files)).toEqual([`${dir}/d.json.tmp`])
    expect(logged).toEqual([
      'Herdr press c.json refused: unknown format 2',
      `Herdr press e.json refused: unknown action ${'x'.repeat(84)}…`,
      'Herdr press f.json refused: not read: not a file',
      'Herdr press early taken 90 ms after it was pressed, found by poll; its apply began 0 ms later and took 0 ms, with 0 write retries',
      'Herdr press late taken 80 ms after it was pressed, found by poll; its apply began 0 ms later and took 0 ms, with 2 write retries',
    ])
  })

  test('a look file is applied among the presses by when it ended, and one that ends before it starts is refused', async () => {
    const lookText = (id: string, startedAt: number, endedAt: number) =>
      JSON.stringify({ format: 1, id, look: { startedAt, endedAt, shown: { s1: startedAt }, drawnWrittenAt: endedAt } })
    const files = {
      [`${dir}/a.json`]: pressText('late', 20),
      [`${dir}/b.json`]: lookText('look', 5, 15),
      [`${dir}/c.json`]: pressText('early', 10),
      [`${dir}/d.json`]: lookText('backwards', 15, 5),
    }
    const applied: string[] = []
    const logged: string[] = []
    const drain = pressDrainer(
      folder(files),
      owned,
      async (_id, file) => {
        applied.push(file.id)
        return DONE
      },
      text => logged.push(text),
    )

    await drain(dir, 's1')

    expect(applied).toEqual(['early', 'look', 'late'])
    expect(files).toEqual({})
    expect(logged.filter(line => !line.includes(' taken '))).toEqual([
      'Herdr press d.json refused: look ends before it starts',
    ])
  })

  test('a press folder that fails to list fails the drain when the host owns the session, and a missing one does not', async () => {
    const failing = (code: string): PressFiles => ({
      ...folder({}),
      list: async () => Promise.reject(Object.assign(new Error(code), { code })),
    })
    const drainOf = (files: PressFiles, owns: () => Promise<boolean>) =>
      pressDrainer(
        files,
        owns,
        async () => DONE,
        () => undefined,
      )

    await expect(drainOf(failing('EACCES'), owned)(dir, 's1')).rejects.toThrow('EACCES')
    await expect(drainOf(failing('EACCES'), async () => false)(dir, 's1')).resolves.toBeUndefined()
    await expect(drainOf(failing('ENOENT'), owned)(dir, 's1')).resolves.toBeUndefined()
  })

  test('a press that lands while a listing fails is drained at once by the wake that found it', async () => {
    const files: Record<string, string> = {}
    const listed = folder(files)
    let wake: Promise<void> | null = null
    const applied: string[] = []
    const drain = pressDrainer(
      {
        ...listed,
        list: async path => {
          if (wake !== null) return listed.list(path)
          files[`${dir}/a.json`] = pressText('p1', 10)
          wake = drain(dir, 's1', 'wake')
          throw Object.assign(new Error('EIO'), { code: 'EIO' })
        },
      },
      owned,
      async (_id, file) => (applied.push(file.id), DONE),
      () => undefined,
    )

    await expect(drain(dir, 's1', 'poll')).resolves.toBeUndefined()
    await wake

    expect(applied).toEqual(['p1'])
  })

  test('a press the host does not take goes back under its name for a later drain', async () => {
    const files: Record<string, string> = { [`${dir}/a.json`]: pressText('p1', 10) }
    let isTaking = false
    const applied: string[] = []
    const drain = pressDrainer(
      folder(files),
      owned,
      async (_id, file) => {
        if (isTaking) applied.push(file.id)
        return isTaking ? DONE : null
      },
      () => undefined,
    )

    await drain(dir, 's1')
    expect(Object.keys(files)).toEqual([`${dir}/a.json`])

    isTaking = true
    await drain(dir, 's1')

    expect(applied).toEqual(['p1'])
    expect(files).toEqual({})
  })

  test('of two processes draining one folder, one applies each press', async () => {
    const files: Record<string, string> = {
      [`${dir}/a.json`]: pressText('p1', 10),
      [`${dir}/b.json`]: pressText('p2', 20),
    }
    const applied: string[] = []
    const process = () =>
      pressDrainer(
        folder(files),
        owned,
        async (_id, file) => {
          applied.push(file.id)
          return DONE
        },
        () => undefined,
      )

    await Promise.all([process()('/app', 's1'), process()('/app', 's1')])

    expect(applied.sort()).toEqual(['p1', 'p2'])
    expect(files).toEqual({})
  })

  const settled = async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve()
  }

  async function pressesDuringTurn(isDeliveryHeldUntilRun: boolean) {
    let endTurn = () => {}
    const turnEnds = new Promise<void>(resolve => {
      endTurn = resolve
    })
    const delivered: string[] = []
    const base = fakeHost(async () => null).host
    const host = {
      ...base,
      viewers: memoryViewerStores().of('s1', () => undefined),
      commands: memoryCommandStore(),
      readDurable: () => base.read(),
      isDeliveryHeldUntilRun,
      deliver: async (_s: Session, text: string) => {
        delivered.push(text)
        await turnEnds
        return { state: 'accepted' as const, queuedId: null }
      },
    }
    for (const ask of ['Sign in to npm', 'Rotate the key'])
      await host.update(s => recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask }, 1, TOOL_FIELDS, null).state)
    const rows = (await host.read()).ledger.items.map(i => i.id)
    const files: Record<string, string> = {}
    let pressedAt = 0
    const pressRow = (id: string, action: 'explain' | 'discuss', row: number) => {
      pressedAt += 10
      files[`${dir}/${id}.json`] = JSON.stringify({
        format: 1,
        id,
        pressedAt,
        press: { action, id: rows[row - 1] },
        holds: HOLDS,
      })
    }
    const drain = pressDrainer(
      folder(files),
      owned,
      async (id, file) => startedFile(await startHerdrFile(host, file, id), () => undefined),
      () => undefined,
    )
    const isDrained = (draining = drain(dir, 's1')) =>
      Promise.race([draining.then(() => true), settled().then(() => false)])
    const lastPress = async () => (await host.read()).lastHerdrPress?.id

    return { host, rows, delivered, endTurn, files, pressRow, drain, isDrained, lastPress }
  }

  test('a press whose message waits for the agent’s turn is named at once, and the presses after it apply meanwhile and send in order', async () => {
    const turn = await pressesDuringTurn(true)
    turn.pressRow('p1', 'explain', 1)
    expect(await turn.isDrained()).toBe(true)
    expect(await turn.lastPress()).toBe('p1')

    turn.pressRow('p2', 'discuss', 2)
    expect(await turn.isDrained()).toBe(true)
    expect(await turn.lastPress()).toBe('p2')

    turn.pressRow('p3', 'explain', 2)
    expect(await turn.isDrained()).toBe(true)
    await settled()
    expect([await turn.lastPress(), turn.delivered.length, turn.files]).toEqual(['p3', 1, {}])

    turn.endTurn()
    await settled()
    expect([await turn.lastPress(), turn.delivered.map(text => text.includes('Sign in to npm'))]).toEqual([
      'p3',
      [true, false],
    ])
  })

  test('a remote command whose message waits for the agent’s turn holds up no press behind it', async () => {
    const turn = await pressesDuringTurn(true)
    const [row] = turn.rows
    if (!row) throw new Error('The session has no row.')
    const command: RemoteCommand = {
      format: 2,
      kind: 'command',
      id: '1-remote-command-fixture',
      session: 's1',
      issuedAt: 1,
      expected: rowVersion(await turn.host.read(), row),
      press: { action: 'explain', id: row },
    }
    turn.files[`${dir}/c1.json`] = JSON.stringify(command)
    turn.pressRow('p2', 'explain', 2)
    await turn.drain(dir, 's1')
    expect([await turn.lastPress(), turn.files]).toEqual(['p2', {}])

    turn.endTurn()
    await settled()
    expect(remoteReceipts(await turn.host.commands.read())[command.id]?.state).toBe('applied')
    expect(turn.delivered.map(text => text.includes('Sign in to npm'))).toEqual([true, false])
  })

  test('a press whose message the host confirms is applied in the drain and named once the message is delivered', async () => {
    const turn = await pressesDuringTurn(false)
    turn.pressRow('p1', 'explain', 1)
    const draining = turn.drain(dir, 's1')
    expect(await turn.isDrained(draining)).toBe(false)
    expect([await turn.lastPress(), turn.delivered.length]).toEqual([undefined, 1])

    turn.endTurn()
    await draining
    expect([await turn.lastPress(), turn.files]).toEqual(['p1', {}])
  })

  test('an Undo that leaves an earlier answer due while the agent works holds up no press behind it', async () => {
    let clock = 1_000_000
    let endTurn = () => {}
    const turnEnds = new Promise<void>(resolve => (endTurn = resolve))
    const delivered: string[] = []
    const base = fakeHost(async () => null).host
    const host = {
      ...base,
      now: () => clock,
      viewers: memoryViewerStores().of('s1', () => undefined),
      commands: memoryCommandStore(),
      readDurable: () => base.read(),
      isDeliveryHeldUntilRun: true,
      deliver: async (s: Session, text: string, deliveryId: string) => {
        const isOnRow = Object.values(s.lastActions).some(
          a => a.delivery && 'id' in a.delivery && a.delivery.id === deliveryId,
        )
        delivered.push(`${text.startsWith('Re ') ? 'answer' : 'explain'} ${isOnRow ? 'with' : 'without'} its row`)
        await turnEnds
        return { state: 'accepted' as const, queuedId: null }
      },
    }
    for (const input of [
      { kind: 'question', ask: 'Use Node?', options: ['Yes', 'No'] },
      { kind: 'question', ask: 'Use Postgres?', options: ['Yes', 'No'] },
      { kind: 'task', ask: 'Sign in to npm' },
    ])
      await host.update(s => recorded(CLAUDE_CODE, s, 'record', input, clock, TOOL_FIELDS, null).state)
    const [node, postgres, task] = (await host.read()).ledger.items.map(i => i.id)
    if (!node || !postgres || !task) throw new Error('the rows were not recorded')
    const gap = (host.settleWindowMs * 3) / 5
    await press(host, { action: 'answer', id: node, option: 'Yes' }, false, NO_HOLDS)
    clock += gap
    await press(host, { action: 'answer', id: postgres, option: 'Yes' }, false, NO_HOLDS)
    clock += gap
    const pressFile = (id: string, at: number, p: Record<string, unknown>) =>
      JSON.stringify({ format: 1, id, pressedAt: at, press: p, holds: HOLDS })
    const files: Record<string, string> = {
      [`${dir}/p1.json`]: pressFile('p1', clock, { action: 'undo', id: postgres }),
      [`${dir}/p2.json`]: pressFile('p2', clock + 1, { action: 'explain', id: task }),
    }
    const drain = pressDrainer(
      folder(files),
      owned,
      async (id, file) => startedFile(await startHerdrFile(host, file, id), () => undefined),
      () => undefined,
    )

    const draining = drain(dir, 's1')

    expect(await Promise.race([draining.then(() => true), settled().then(() => false)])).toBe(true)
    expect([(await host.read()).lastHerdrPress?.id, files, delivered]).toEqual([
      'p2',
      {},
      ['answer with its row', 'explain with its row'],
    ])
    endTurn()
    await settled()
  })

  test('a folder whose session this process does not run is left as it is', async () => {
    const files: Record<string, string> = { [`${dir}/a.json`]: pressText('p1', 10) }
    const drain = pressDrainer(
      folder(files),
      async () => false,
      async () => DONE,
      () => undefined,
    )

    await drain(dir, 's1')

    expect(Object.keys(files)).toEqual([`${dir}/a.json`])
  })
})
