import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  prepareSubmission,
  readPending,
  nextRecovery,
  loadSavedReplies,
  settlePending,
  storeDrafts,
  loadSavedDrafts,
  discardSavedDraft,
} from '../client-recovery'
import { submissionId, legacySubmissionId } from '../submission-id'
import type { Storage } from '../app.contract'

const unconfirmed =
  (...ids: string[]) =>
  async (id: string) =>
    ids.includes(id)

function diskStorage(root: string): Storage {
  const path = (uri: string) => {
    if (!uri.startsWith('app:/data/') || uri.includes('..')) throw new Error('Unexpected storage path')
    return join(root, uri.slice('app:/data/'.length))
  }
  return {
    fs: {
      mkdir: (uri: string) => mkdir(path(uri)),
      readdir: (uri: string) => readdir(path(uri)),
      readFile: async (uri: string) => new Uint8Array(await readFile(path(uri))).buffer,
      atomicWriteFile: (uri: string, bytes: Uint8Array) => writeFile(path(uri), bytes),
      rm: (uri: string) => rm(path(uri)),
    },
  } as unknown as Storage
}

test('submission identities retain the helper’s published UTF-8 hash contract', async () => {
  const expected = (first: string, second: string) =>
    createHash('sha256').update(first).update('\0').update(second).digest('hex')
  expect(await submissionId('a'.repeat(64), 'b'.repeat(32))).toBe(expected('a'.repeat(64), 'b'.repeat(32)))
  expect(await legacySubmissionId('old-key', 'Reply 🌙')).toBe(expected('old-key', 'Reply 🌙'))
})

test('retrying an unresolved reply retains its intent despite a changed row action key', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-client-recovery-'))
  try {
    const storage = diskStorage(root)
    const input = {
      session: 'a'.repeat(64),
      key: 'b'.repeat(64),
      text: 'Can you explain?',
      row: 'i1',
      draft: 'draft-i1',
      viewer: 'viewer-original',
    }
    await expect(prepareSubmission(storage, { ...input, text: 'x'.repeat(8001) })).rejects.toThrow('8,000')
    expect(await readPending(storage)).toEqual([])
    const first = await prepareSubmission(storage, input)
    if (first.kind !== 'send') throw new Error('A new action did not produce an intent')
    const original = await readFile(join(root, 'pending', first.action.journal + '.json'), 'utf8')
    expect(first.action.id).toBe(await submissionId(input.session, first.action.journal))
    const retry = await prepareSubmission(storage, { ...input, key: 'c'.repeat(64), viewer: 'viewer-reconnected' })
    expect(retry).toEqual(first)
    expect(await readFile(join(root, 'pending', first.action.journal + '.json'), 'utf8')).toBe(original)
    expect(await readPending(storage)).toEqual([first.action])
    await expect(prepareSubmission(storage, { ...input, key: 'c'.repeat(64), draft: '', text: '' })).rejects.toThrow(
      'awaiting confirmation',
    )
    expect(await readPending(storage)).toEqual([first.action])
    await settlePending(storage, first.action.id, true)
    await storeDrafts(storage, [])
    expect(await readPending(storage)).toEqual([])
    const late = await prepareSubmission(storage, { ...input, key: 'c'.repeat(64), previousId: first.action.id })
    expect(late).toEqual({ kind: 'receipt', id: first.action.id })
    expect(await readPending(storage)).toEqual([])
    const next = await prepareSubmission(storage, { ...input, key: 'c'.repeat(64) })
    if (next.kind !== 'send') throw new Error('A new deliberate send did not produce an intent')
    expect(next.action.id).not.toBe(first.action.id)
    expect(next.action.key).toBe('c'.repeat(64))
    await expect(
      prepareSubmission(storage, { ...input, session: 'd'.repeat(64), previousId: next.action.id }),
    ).rejects.toThrow('another reply')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an uncertain PR action blocks a replacement action after its view changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-pr-recovery-'))
  try {
    const storage = diskStorage(root)
    const input = { session: 'a'.repeat(64), key: 'b'.repeat(64), row: 'acme/app#12 check', draft: '', text: '' }
    const first = await prepareSubmission(storage, input)
    if (first.kind !== 'send') throw new Error('Missing intent')
    await expect(prepareSubmission(storage, { ...input, key: 'c'.repeat(64) })).rejects.toThrow('awaiting confirmation')
    expect(await prepareSubmission(storage, input)).toEqual(first)
    expect((await readPending(storage)).length).toBe(1)
    await settlePending(storage, first.action.id, true)
    const next = await prepareSubmission(storage, { ...input, key: 'c'.repeat(64) })
    if (next.kind !== 'send') throw new Error('Missing new intent')
    expect(next.action.id).not.toBe(first.action.id)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a new press replaces its row’s action whose delivery is unconfirmed, while an action still awaited blocks it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-replace-recovery-'))
  try {
    const storage = diskStorage(root)
    const resume = { session: 'a'.repeat(64), key: 'b'.repeat(64), row: 'session', draft: '', text: '' }
    const first = await prepareSubmission(storage, resume)
    if (first.kind !== 'send') throw new Error('Missing intent')
    const again = { ...resume, key: 'c'.repeat(64) }
    await expect(prepareSubmission(storage, again)).rejects.toThrow('awaiting confirmation')
    await expect(prepareSubmission(storage, again, unconfirmed('f'.repeat(32)))).rejects.toThrow(
      'awaiting confirmation',
    )

    const second = await prepareSubmission(storage, again, unconfirmed(first.action.id))
    if (second.kind !== 'send') throw new Error('Missing replacement intent')

    expect(second.action.id).not.toBe(first.action.id)
    expect((await readPending(storage)).map(p => p.id)).toEqual([second.action.id])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a replaced unconfirmed reply does not come back as a saved reply once its replacement is confirmed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-replace-draft-'))
  try {
    const storage = diskStorage(root)
    const draft = {
      ...{ id: 'draft-i1', row: 'i1', session: 'a'.repeat(64), title: 'Question' },
      ...{ key: 'b'.repeat(64), version: '', start: '', revision: 0, text: 'old' },
    }
    await storeDrafts(storage, [draft])
    const reply = { session: draft.session, key: draft.key, row: draft.row, draft: draft.id }
    const first = await prepareSubmission(storage, { ...reply, text: 'old' })
    if (first.kind !== 'send') throw new Error('Missing intent')
    await storeDrafts(storage, [{ ...draft, text: 'new' }])

    const second = await prepareSubmission(storage, { ...reply, text: 'new' }, unconfirmed(first.action.id))
    if (second.kind !== 'send') throw new Error('Missing replacement intent')
    await settlePending(storage, second.action.id, true)
    await storeDrafts(storage, [])

    expect(await loadSavedDrafts(diskStorage(root), async () => ({ entries: [] }))).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('pressing the same unconfirmed action again reuses it and says nothing new is sent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-repeat-recovery-'))
  try {
    const storage = diskStorage(root)
    const resume = { session: 'a'.repeat(64), key: 'b'.repeat(64), row: 'session', draft: '', text: '' }
    const first = await prepareSubmission(storage, resume)
    if (first.kind !== 'send') throw new Error('Missing intent')
    const plainRetry = await prepareSubmission(storage, resume)
    if (plainRetry.kind !== 'send') throw new Error('Missing retry intent')

    const again = await prepareSubmission(storage, resume, unconfirmed(first.action.id))
    if (again.kind !== 'send') throw new Error('Missing repeat intent')

    expect(plainRetry.repeatNotice).toBe('')
    expect(again.action.id).toBe(first.action.id)
    expect(again.repeatNotice).toContain('already sent')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an unconfirmed action on one row is replaced while another row’s unconfirmed action is the one in view', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-two-rows-'))
  try {
    const storage = diskStorage(root)
    const press = { session: 'a'.repeat(64), draft: '', text: '' }
    const onFirst = await prepareSubmission(storage, { ...press, row: 'i1', key: 'b'.repeat(64) })
    const onSecond = await prepareSubmission(storage, { ...press, row: 'i2', key: 'c'.repeat(64) })
    if (onFirst.kind !== 'send' || onSecond.kind !== 'send') throw new Error('Missing intents')
    const both = unconfirmed(onFirst.action.id, onSecond.action.id)
    const chosen = await nextRecovery(storage, press.session, onFirst.action.id, async action =>
      action.id === onSecond.action.id ? 'confirmed' : 'unconfirmed',
    )
    expect(chosen).toMatchObject({ id: onSecond.action.id, ready: true, hasOthers: true })
    const unresolved = await nextRecovery(storage, press.session, onSecond.action.id, async () => 'unconfirmed')
    expect(unresolved).toMatchObject({ id: onSecond.action.id, ready: false, hasOthers: true })

    const again = await prepareSubmission(storage, { ...press, row: 'i1', key: 'd'.repeat(64) }, both)
    if (again.kind !== 'send') throw new Error('Missing replacement intent')

    expect((await readPending(storage)).map(p => p.id).sort()).toEqual([again.action.id, onSecond.action.id].sort())
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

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

test('legacy drafts retry after directory failure without overwriting a newer save', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-draft-projection-'))
  try {
    const storage = diskStorage(root)
    const old = {
      ...{ id: 'legacy:i1', session: 'legacy', row: 'i1', key: 'key', version: '', start: '', revision: 0 },
      ...{ title: 'Question', text: 'Earlier text' },
    }
    await storeDrafts(storage, [old])
    await expect(
      loadSavedDrafts(storage, async () => {
        throw new Error('offline')
      }),
    ).rejects.toThrow('offline')
    for (const directory of [
      { entries: [], defaultId: '', error: 'Host unavailable' },
      { entries: [], defaultId: '', error: '' },
    ]) {
      await expect(loadSavedDrafts(storage, async () => directory)).rejects.toThrow()
    }
    expect(JSON.parse(await readFile(join(root, 'drafts.json'), 'utf8'))).toEqual([old])
    let started!: () => void
    let release!: (value: unknown) => void
    const waiting = new Promise<void>(resolve => {
      started = resolve
    })
    const reading = loadSavedDrafts(storage, () => {
      started()
      return new Promise(resolve => {
        release = resolve
      })
    })
    await waiting
    const newer = { ...old, text: 'Newer text' }
    await storeDrafts(storage, [newer])
    const session = 'a'.repeat(64)
    release({ defaultId: session, entries: [{ id: session, session: 'legacy' }] })
    expect(await reading).toEqual([{ ...old, session, id: session + ':i1' }])
    expect(JSON.parse(await readFile(join(root, 'drafts.json'), 'utf8'))).toEqual([newer])
    await rm(join(root, 'drafts.json'))
    await prepareSubmission(storage, {
      session: 'legacy',
      key: 'key',
      row: 'i1',
      draft: 'legacy:i1',
      text: 'Pending reply',
    })
    await expect(
      loadSavedDrafts(storage, async () => ({ entries: [], defaultId: '', error: 'offline' })),
    ).rejects.toThrow('offline')
    const restored = await loadSavedDrafts(storage, async () => ({
      defaultId: session,
      entries: [{ id: session, session: 'legacy' }],
    }))
    expect(restored).toHaveLength(1)
    expect(restored[0]).toMatchObject({ session, id: session + ':i1', text: 'Pending reply' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('discarded pending text stays discarded after reload and final refusal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-discard-recovery-'))
  try {
    const storage = diskStorage(root)
    const draft = {
      id: 'draft-i1',
      row: 'i1',
      session: 'a'.repeat(64),
      title: 'Question',
      key: 'b'.repeat(64),
      version: '',
      start: '',
      revision: 0,
      text: 'Discard this pending reply',
    }
    await storeDrafts(storage, [draft])
    const intent = await prepareSubmission(storage, {
      session: draft.session,
      key: draft.key,
      row: draft.row,
      text: draft.text,
      draft: draft.id,
    })
    if (intent.kind !== 'send') throw new Error('Missing intent')
    await discardSavedDraft(storage, draft.id, [])
    const restarted = diskStorage(root)
    expect(await loadSavedDrafts(restarted, async () => ({ entries: [] }))).toEqual([])
    await settlePending(restarted, intent.action.id, false)
    expect(await loadSavedDrafts(restarted, async () => ({ entries: [] }))).toEqual([])
    await storeDrafts(restarted, [])
    expect(await readPending(restarted)).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a restarted client keeps pending replies separate through a failure and a confirmation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-queued-drafts-'))
  try {
    const storage = diskStorage(root)
    const session = 'a'.repeat(64)
    const drafts = ['i1', 'i2'].map((row, i) => ({
      id: session + ':' + row,
      session,
      row,
      key: (i ? 'c' : 'b').repeat(64),
      title: row,
      text: 'Reply ' + row,
      version: '',
      start: '',
      revision: 0,
    }))
    await storeDrafts(storage, drafts)
    const ids: string[] = []
    for (const draft of drafts) {
      const action = await prepareSubmission(storage, {
        session,
        row: draft.row,
        text: draft.text,
        key: draft.key,
        draft: draft.id,
      })
      if (action.kind !== 'send') throw new Error('Missing queued reply')
      ids.push(action.action.id)
    }
    const [first, second] = ids
    if (!first || !second) throw new Error('Missing receipt')
    const restarted = diskStorage(root)
    const pending = await nextRecovery(restarted, session, first, async () => 'submitted')
    expect(pending.queued.map(d => [d.draft, d.text]).sort()).toEqual(drafts.map(d => [d.id, d.text]))
    const unconfirmedReplies = async () =>
      (
        await loadSavedReplies(
          restarted,
          async () => ({ entries: [] }),
          async () => '',
        )
      ).sent
    expect((await unconfirmedReplies()).map(d => [d.draft, d.text]).sort()).toEqual(drafts.map(d => [d.id, d.text]))
    const mixed = await nextRecovery(restarted, session, second, async a => (a.id === first ? 'failed' : 'submitted'))
    expect(mixed.queued.map(d => d.id)).toEqual([second])
    await settlePending(restarted, first, false)
    await settlePending(restarted, second, true)
    expect(await unconfirmedReplies()).toEqual([])
    expect(await loadSavedDrafts(restarted, async () => ({ entries: [] }))).toEqual(drafts.slice(0, 1))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test.each(['', '  \n'])(
  'a refusal restores a reply after a blank edit of %j and leaves other edits intact',
  async text => {
    const root = await mkdtemp(join(tmpdir(), 'inbox-empty-edit-'))
    try {
      const storage = diskStorage(root)
      const session = 'a'.repeat(64)
      const sent = {
        id: session + ':i1',
        session,
        row: 'i1',
        key: 'b'.repeat(64),
        title: 'Plan',
        version: '',
        start: '',
        text: 'Use plan A',
        revision: 1,
      }
      await storeDrafts(storage, [sent])
      const intent = await prepareSubmission(storage, { ...sent, draft: sent.id })
      if (intent.kind !== 'send') throw new Error('Missing reply')
      const edit = { ...sent, text: 'x', revision: 2 }
      await storeDrafts(storage, [edit])
      const blank = { ...edit, text, revision: 3 }
      await storeDrafts(storage, [blank])
      const restart = () => loadSavedDrafts(diskStorage(root), async () => ({ entries: [] }))
      expect(await restart()).toEqual([blank])
      await settlePending(storage, intent.action.id, false)
      await storeDrafts(storage, [blank])
      expect((await restart()).map(d => d.text)).toEqual([sent.text])
      await storeDrafts(diskStorage(root), [edit])
      expect(await restart()).toEqual([edit])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

test('retyping the same words on two waiting rows keeps both new drafts after the original receipts arrive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-edited-replies-'))
  try {
    const storage = diskStorage(root)
    const session = 'a'.repeat(64)
    const drafts = ['i1', 'i2'].map((row, i) => ({
      id: session + ':' + row,
      session,
      row,
      key: (i ? 'c' : 'b').repeat(64),
      title: row,
      text: 'Keep these words',
      version: '',
      start: '',
      revision: 1,
    }))
    await storeDrafts(storage, drafts)
    const ids: string[] = []
    for (const d of drafts) {
      const action = await prepareSubmission(storage, {
        session,
        row: d.row,
        text: d.text,
        draft: d.id,
        key: d.key,
        revision: d.revision,
      })
      if (action.kind !== 'send') throw new Error('Missing reply')
      ids.push(action.action.id)
    }
    const edited = drafts.map(d => ({ ...d, revision: 2 }))
    await storeDrafts(storage, edited)
    const restarted = diskStorage(root)
    const pending = await nextRecovery(restarted, session, '', async () => 'submitted')
    expect(pending.queued.map(d => d.revision)).toEqual([1, 1])
    for (const id of ids) await settlePending(restarted, id, true)
    const next = diskStorage(root)
    expect(await loadSavedDrafts(next, async () => ({ entries: [] }))).toEqual(edited)
    await storeDrafts(next, edited)
    expect(await readdir(join(root, 'pending'))).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
