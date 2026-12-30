import { expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { prepareSubmission, readPending, settlePending } from '../client-recovery'
import { confirmed, diskStorage, unconfirmed } from './pending-storage'

test('Undo can cancel an unresolved action without allowing another ordinary action', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-undo-recovery-'))
  try {
    const storage = diskStorage(root)
    const input = { session: 'a'.repeat(64), key: 'b'.repeat(64), row: 'i1', draft: '', text: '' }
    const [original, repeat] = await Promise.all([prepareSubmission(storage, input), prepareSubmission(storage, input)])
    expect(repeat).toEqual(original)
    const undo = await prepareSubmission(storage, { ...input, key: 'c'.repeat(64), undo: true })
    if (original.kind !== 'send' || undo.kind !== 'send') throw new Error('Missing intent')
    expect(undo.action.id).not.toBe(original.action.id)
    expect(await prepareSubmission(storage, { ...input, key: 'd'.repeat(64), undo: true })).toEqual(undo)
    await expect(prepareSubmission(storage, { ...input, key: 'e'.repeat(64) })).rejects.toThrow('awaiting confirmation')
    expect((await readPending(storage)).length).toBe(2)
    await settlePending(storage, undo.action.id, true)
    expect(await readdir(join(root, 'pending'))).toEqual([original.action.journal + '.json'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the same press after an Undo is sent as a new action, once the Undo is confirmed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-press-after-undo-'))
  try {
    const storage = diskStorage(root)
    const press = { session: 'a'.repeat(64), key: 'b'.repeat(64), row: 'i1', draft: '', text: '' }
    const takeBack = { ...press, key: 'c'.repeat(64), undo: true }
    const first = await prepareSubmission(storage, press)
    const undo = await prepareSubmission(storage, takeBack)
    if (first.kind !== 'send' || undo.kind !== 'send') throw new Error('Missing intent')
    await expect(prepareSubmission(storage, press)).rejects.toThrow('awaiting confirmation')

    const second = await prepareSubmission(storage, press, confirmed(undo.action.id))
    if (second.kind !== 'send') throw new Error('Missing second intent')
    expect(second.action.id).not.toBe(first.action.id)

    const secondUndo = await prepareSubmission(storage, takeBack)
    if (secondUndo.kind !== 'send') throw new Error('Missing second undo')
    await settlePending(storage, secondUndo.action.id, true)
    const third = await prepareSubmission(storage, press)
    if (third.kind !== 'send') throw new Error('Missing third intent')
    expect(third.action.id).not.toBe(second.action.id)
    expect((await readPending(storage)).map(p => p.id)).toEqual([third.action.id])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a reply taken back by a confirmed Undo is not sent again, and the same words are a new action', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-reply-undone-'))
  try {
    const storage = diskStorage(root)
    const session = 'a'.repeat(64)
    const reply = { session, key: 'b'.repeat(64), row: 'i1', draft: session + ':i1', text: 'yes, ship it', revision: 3 }
    const first = await prepareSubmission(storage, reply)
    const undo = await prepareSubmission(storage, {
      session,
      key: 'c'.repeat(64),
      row: 'i1',
      draft: '',
      text: '',
      undo: true,
    })
    if (first.kind !== 'send' || undo.kind !== 'send') throw new Error('Missing intent')
    await settlePending(storage, undo.action.id, true)
    expect(await readPending(storage)).toEqual([])

    const again = await prepareSubmission(storage, { ...reply, previousId: first.action.id })
    if (again.kind !== 'send') throw new Error('Missing second reply')
    expect(again.action.id).not.toBe(first.action.id)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

async function onGoal(run: (goal: ReturnType<typeof goalPresses>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'inbox-goal-undo-'))
  try {
    await run(goalPresses(diskStorage(root)))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function goalPresses(storage: ReturnType<typeof diskStorage>) {
  const press = async (key: string, undo?: true) => {
    const input = { session: 'a'.repeat(64), key: key.repeat(64), row: 'goal', draft: '', text: '', undo }
    const prepared = await prepareSubmission(storage, input)
    if (prepared.kind !== 'send') throw new Error('Missing intent')
    return prepared.action.id
  }
  return {
    press,
    undo: (key: string) => press(key, true),
    confirm: (id: string) => settlePending(storage, id, true),
    waiting: async () => (await readPending(storage)).map(p => p.id).sort(),
  }
}

test('while an Undo of a started goal waits, each new press on the goal is sent once and takes back only the press before it', () =>
  onGoal(async goal => {
    const start = await goal.press('b')
    const undo = await goal.undo('c')
    const secondStart = await goal.press('b')
    expect(await goal.press('b')).toBe(secondStart)
    const secondUndo = await goal.undo('c')
    expect(await goal.undo('c')).toBe(secondUndo)
    expect(new Set([start, undo, secondStart, secondUndo]).size).toBe(4)

    await goal.confirm(undo)
    expect(await goal.waiting()).toEqual([secondStart, secondUndo].sort())
    await goal.confirm(secondUndo)
    expect(await goal.waiting()).toEqual([])
  }))

test('an Undo of a later start is sent while an earlier Undo still waits, also once that start is confirmed', () =>
  onGoal(async goal => {
    await goal.press('b')
    const undo = await goal.undo('c')
    await goal.confirm(await goal.press('b'))
    expect(await goal.undo('c')).not.toBe(undo)
  }))

test('a goal typed before a later press is sent again as a new action', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-goal-typed-again-'))
  try {
    const storage = diskStorage(root)
    const session = 'a'.repeat(64)
    const typed = { session, key: 'b'.repeat(64), row: 'goal', draft: session + ':goal', text: 'Ship it', revision: 1 }
    const first = await prepareSubmission(storage, typed)
    if (first.kind !== 'send') throw new Error('Missing typed goal')
    const again = { ...typed, previousId: first.action.id }
    expect(await prepareSubmission(storage, again)).toEqual(first)
    await prepareSubmission(storage, { session, key: 'c'.repeat(64), row: 'goal', draft: '', text: '' })
    const second = await prepareSubmission(storage, again, unconfirmed(first.action.id))
    if (second.kind !== 'send') throw new Error('Missing second typed goal')
    expect(second.action.id).not.toBe(first.action.id)
    expect(second.repeatNotice).toBe('')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
