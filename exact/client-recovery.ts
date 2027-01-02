import { isScopeId } from './view-limits'
import { noteRemovedDrafts, noteChangedDrafts, noteReadDrafts, withNewerWords } from './client-draft-times'
import type { SavedDraft } from './client-draft-times'
import { isFinalState, record, strings } from './client-view'
import { submissionId, legacySubmissionId, MAX_ANSWERS_LENGTH, MAX_REPLY_LENGTH } from './submission-id'
import type { Storage, Result } from './app.contract.d.ts'

type Drafts = Result<'loadReplies'>['drafts']

const DRAFTS = 'app:/data/drafts.json'
const PENDING = 'app:/data/pending'
type Pending = {
  protocol?: 2
  revision?: number
  undo?: boolean
  keepDraft?: boolean
  settled?: 'confirmed' | 'failed'
  /** Whether a confirmed Undo came after this action, so nothing takes it up again and the same press is a new one. */
  isUndone?: boolean
  /** The id of the next action pressed on the goal while this one was open. */
  followedBy?: string
  viewer?: string
  journal: string
  session: string
  key: string
  row: string
  draft: string
  text: string
  id: string
}

async function readAll(storage: Storage): Promise<Pending[]> {
  const names: string[] = await storage.fs.readdir(PENDING).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const files = new Set(names)
  const pending: Pending[] = []
  for (const name of names) {
    if (!/^[a-f0-9]{32}\.json$/.test(name)) continue
    let bytes: ArrayBuffer
    try {
      bytes = await storage.fs.readFile(`${PENDING}/${name}`)
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') continue
      throw error
    }
    const value = JSON.parse(new TextDecoder().decode(bytes))
    if (
      !value ||
      typeof value !== 'object' ||
      !['journal', 'session', 'key', 'row', 'draft', 'text', 'id'].every(k => typeof value[k] === 'string') ||
      `${value.journal}.json` !== name
    )
      throw new Error('Saved actions could not be read.')
    if (value.protocol !== undefined && value.protocol !== 2)
      throw new Error('Saved actions need a newer Inbox version.')
    const id = await (value.protocol === 2
      ? submissionId(value.session, value.journal)
      : legacySubmissionId(value.key, value.text))
    if (value.id && value.id !== id) throw new Error('A saved action’s identity could not be verified.')
    pending.push({ ...value, id, ...(files.has(`${value.journal}.discarded`) ? { keepDraft: false } : {}) })
  }
  return pending
}

async function keepPending(storage: Storage, value: Omit<Pending, 'journal'> & { journal?: string }): Promise<Pending> {
  const journal =
    value.journal ??
    Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
  const id =
    value.id ||
    (await (value.protocol === 2 ? submissionId(value.session, journal) : legacySubmissionId(value.key, value.text)))
  const pending = { ...value, journal, id }
  await storage.fs.mkdir(PENDING).catch(error => {
    if (error.code !== 'EEXIST') throw error
  })
  await storage.fs.atomicWriteFile(`${PENDING}/${journal}.json`, new TextEncoder().encode(JSON.stringify(pending)))
  return pending
}

const seenSettled = new WeakMap<Storage, Set<string>>()

function settledFor(storage: Storage) {
  let known = seenSettled.get(storage)
  if (!known) {
    known = new Set()
    seenSettled.set(storage, known)
  }
  return known
}

async function removeJournal(storage: Storage, journal: string) {
  for (const suffix of ['json', 'discarded'])
    await storage.fs.rm(`${PENDING}/${journal}.${suffix}`).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
  seenSettled.get(storage)?.delete(journal)
}

export async function readPending(storage: Storage): Promise<Pending[]> {
  return (await readAll(storage)).filter(p => !p.settled && !p.isUndone)
}

const isKeptReply = (action: Pending) => action.draft !== '' && action.keepDraft !== false

const queuedReply = (action: Pending) => ({
  id: action.id,
  draft: action.draft,
  text: action.text,
  revision: action.revision ?? 0,
})

/** The drafts and the replies whose delivery is not confirmed. One read, so neither shows without the other. */
export async function loadSavedReplies(
  storage: Storage,
  directory: () => Promise<unknown>,
  goalOf: (session: string) => Promise<string>,
): Promise<Result<'loadReplies'>> {
  const drafts = await loadSavedDrafts(storage, directory, goalOf)

  return { drafts, sent: (await readPending(storage)).filter(isKeptReply).map(queuedReply) }
}

export async function nextRecovery(
  storage: Storage,
  session: string,
  active: string,
  inspect: (action: Pending) => Promise<string>,
): Promise<Result<'loadRecovery'>> {
  const pending = (await readPending(storage)).filter(p => p.session === session)
  const selected = pending.find(p => p.id === active) ?? pending[0]
  const queued: Result<'loadRecovery'>['queued'] = []
  const typedGoals: Result<'loadRecovery'>['typedGoals'] = []
  const doubted: string[] = []
  const ended: string[] = []
  if (!selected)
    return {
      revision: 0,
      id: '',
      session,
      key: '',
      row: '',
      draft: '',
      text: '',
      ready: false,
      hasOthers: false,
      queued,
      typedGoals,
      doubted,
      ended,
    }
  let finished: Pending | undefined
  for (const action of pending) {
    const isReply = isKeptReply(action)
    if (finished && !isReply) continue
    const state = await inspect(action).catch(() => '')
    if (isFinalState(state)) {
      finished ??= action
      ended.push(action.id)
    }
    const isOnItsWay = state === 'submitted'
    const isUnchecked = state === ''
    const isInDoubt = state === 'unconfirmed' || (isFinalState(state) && state !== 'confirmed')
    if (isReply && isInDoubt) doubted.push(action.id)
    if (isReply && action.row === 'goal' && (isOnItsWay || isUnchecked)) typedGoals.push(queuedReply(action))
    else if (isReply && isOnItsWay) queued.push(queuedReply(action))
  }
  const action = finished ?? selected
  return {
    id: action.id,
    session: action.session,
    key: action.key,
    row: action.row,
    draft: action.keepDraft === false ? '' : action.draft,
    text: action.text,
    revision: action.revision ?? 0,
    ready: finished !== undefined,
    hasOthers: pending.length > 1,
    queued,
    typedGoals,
    doubted,
    ended,
  }
}

const isOpenOnRow = (action: Pending, on: Pick<Pending, 'session' | 'row'>) =>
  !action.settled && action.session === on.session && action.row === on.row

/** Whether `undo` takes `action` back: on the goal, the one action pressed just before it. */
const isTakenBackBy = (action: Pending, undo: Pending) =>
  !action.undo && isOpenOnRow(action, undo) && (action.row !== 'goal' || action.followedBy === undo.id)

export async function settlePending(storage: Storage, id: string, confirmed: boolean) {
  const all = await readAll(storage)
  for (const action of all.filter(p => p.id === id)) {
    const undone = confirmed && action.undo ? all.filter(p => isTakenBackBy(p, action)) : []
    for (const earlier of undone) await keepPending(storage, { ...earlier, isUndone: true })
    if (!action.draft) {
      await removeJournal(storage, action.journal)
      continue
    }
    await keepPending(storage, { ...action, settled: confirmed ? 'confirmed' : 'failed' })
    settledFor(storage).add(action.journal)
  }
}

/** Whether `draft` holds the exact words `sent` carries. A draft edited after its send does not. */
export function isSubmittedDraft(
  draft: Drafts[number] | undefined,
  sent: Pick<Pending, 'draft' | 'text' | 'revision'>,
) {
  return draft?.id === sent.draft && draft.text === sent.text && draft.revision === (sent.revision ?? 0)
}

async function recoverDrafts(storage: Storage, saved: Drafts): Promise<Drafts> {
  let drafts = saved
  for (const action of await readAll(storage)) {
    if (action.settled || (action.isUndone && !action.draft)) {
      if (!action.draft) await removeJournal(storage, action.journal)
      else settledFor(storage).add(action.journal)
    }
    if (!action.draft || !action.text || action.keepDraft === false) continue
    if (action.settled === 'confirmed') {
      drafts = drafts.filter(d => !isSubmittedDraft(d, action))
      continue
    }
    const current = drafts.find(d => d.id === action.draft)
    const editedWhileWaiting = !action.settled && current && current.revision > (action.revision ?? 0)
    if (current?.text.trim() || editedWhileWaiting) continue
    if (current) {
      drafts = drafts.map(d => (d === current ? { ...d, text: action.text } : d))
    } else {
      drafts = drafts.concat([
        {
          id: action.draft,
          session: action.session,
          row: action.row,
          title: 'Saved reply',
          revision: action.revision ?? 0,
          key: action.key,
          version: '',
          start: '',
          text: action.text,
        },
      ])
    }
  }
  return drafts
}

export async function storeDrafts(storage: Storage, ownDrafts: Drafts, now: number) {
  const eligible = new Set(seenSettled.get(storage))
  const onDevice = await readDraftsFile(storage)
  noteChangedDrafts(storage, ownDrafts, onDevice, now)
  const drafts = withNewerWords(storage, ownDrafts, onDevice)
  await storage.fs.atomicWriteFile(DRAFTS, new TextEncoder().encode(JSON.stringify(drafts)))
  noteRemovedDrafts(storage, ownDrafts)
  if (eligible.size === 0) return
  for (const action of await readAll(storage)) {
    if (!action.settled || !eligible.has(action.journal)) continue
    const saved = drafts.find(d => d.id === action.draft)
    const represented =
      !action.draft ||
      (action.keepDraft === false
        ? !saved
        : action.settled === 'confirmed'
          ? !isSubmittedDraft(saved, action)
          : !!saved?.text.trim())
    if (!represented) continue
    await removeJournal(storage, action.journal)
  }
}

export async function discardSavedDraft(storage: Storage, draft: string, drafts: Drafts, now: number) {
  for (const action of await readAll(storage)) {
    if (action.draft === draft)
      await storage.fs.atomicWriteFile(`${PENDING}/${action.journal}.discarded`, new Uint8Array())
  }
  await storeDrafts(storage, drafts, now)
}

export class SubmissionRefusedError extends Error {}

const REPEAT_NOTICE = 'This was already sent and isn’t confirmed yet. Inbox won’t send it twice. Refresh to check it.'

type SubmissionInput = Pick<Pending, 'session' | 'key' | 'text' | 'row' | 'draft' | 'viewer' | 'undo' | 'revision'> & {
  previousId?: string
}

const preparing = new WeakMap<Storage, Promise<void>>()

/**
 * The action to send for a press, from the pending journal. A press repeating an unsettled action reuses its operation,
 * so the helper and host apply it once, unless an Undo came between them. A new press on a row replaces the row's
 * actions that were undone or that `stateOf` reports as unconfirmed, and any other unsettled action there refuses it.
 * The goal takes a new press at once, since the page offers one only after it shows the last, whose message may wait
 * for a busy agent. So a press repeats the goal's last action only.
 */
export function prepareSubmission(
  storage: Storage,
  input: SubmissionInput,
  stateOf: (id: string) => Promise<string> = async () => '',
) {
  const run = (preparing.get(storage) ?? Promise.resolve()).then(() => prepare(storage, input, stateOf))
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  preparing.set(storage, tail)
  void tail.then(() => {
    if (preparing.get(storage) === tail) preparing.delete(storage)
  })
  return run
}

async function prepare(
  storage: Storage,
  input: SubmissionInput,
  stateOf: (id: string) => Promise<string>,
): Promise<{ kind: 'send'; action: Pending; repeatNotice: string } | { kind: 'receipt'; id: string }> {
  // The answers to points have no draft of a reply. They go as JSON, which the helper writes as a message and measures.
  const isAnswers = input.draft === '' && input.text !== ''
  if (input.text.length > (isAnswers ? MAX_ANSWERS_LENGTH : MAX_REPLY_LENGTH))
    throw new SubmissionRefusedError('Reply must be at most 8,000 characters.')
  let all = await readAll(storage)
  const isUnconfirmed = async (id: string) => (await stateOf(id)) === 'unconfirmed'
  const repeatNoticeOf = async (action: Pending) => ((await isUnconfirmed(action.id)) ? REPEAT_NOTICE : '')
  const previous = all.find(action => action.id === input.previousId)
  const isPreviousOver = previous !== undefined && (previous.isUndone === true || previous.followedBy !== undefined)
  if (input.previousId && !isPreviousOver) {
    if (!previous) return { kind: 'receipt', id: input.previousId }
    const sameIntent =
      previous.session === input.session &&
      previous.row === input.row &&
      previous.text === input.text &&
      previous.draft === input.draft
    if (!sameIntent) throw new Error('The previous request belongs to another reply.')
    if (previous.settled) return { kind: 'receipt', id: input.previousId }
    return { kind: 'send', action: previous, repeatNotice: await repeatNoticeOf(previous) }
  }
  if (!input.undo) {
    for (const undo of all.filter(action => action.undo && isOpenOnRow(action, input)))
      if ((await stateOf(undo.id)) === 'confirmed') await settlePending(storage, undo.id, true)
    all = await readAll(storage)
  }
  const isGoal = input.row === 'goal'
  const isUndoOut = !input.undo && !isGoal && all.some(action => action.undo && isOpenOnRow(action, input))
  const isRepeatedUndo = (action: Pending) => input.undo === true && !isGoal && action.undo === true
  const existing = all.find(
    action =>
      !action.settled &&
      !action.isUndone &&
      !isUndoOut &&
      action.followedBy === undefined &&
      action.session === input.session &&
      action.text === input.text &&
      (action.key === input.key ||
        (input.draft !== '' && action.draft === input.draft && action.row === input.row) ||
        (isRepeatedUndo(action) && action.row === input.row)),
  )
  if (existing) return { kind: 'send', action: existing, repeatNotice: await repeatNoticeOf(existing) }
  const onRow = all.filter(action => isOpenOnRow(action, input))
  const replaced: Pending[] = []
  const awaited: Pending[] = []
  for (const action of onRow) (action.isUndone || (await isUnconfirmed(action.id)) ? replaced : awaited).push(action)
  if (awaited.length > 0 && !input.undo && !isGoal)
    throw new SubmissionRefusedError('An earlier action on this row is awaiting confirmation. Refresh to check it.')
  for (const action of replaced) {
    await storage.fs.atomicWriteFile(`${PENDING}/${action.journal}.discarded`, new Uint8Array())
    await settlePending(storage, action.id, false)
  }
  const { previousId: _previousId, ...fields } = input
  const action = await keepPending(storage, { ...fields, protocol: 2, id: '' })
  const followed = isGoal ? awaited.filter(earlier => earlier.followedBy === undefined) : []
  for (const earlier of followed) await keepPending(storage, { ...earlier, followedBy: action.id })

  return { kind: 'send', action, repeatNotice: '' }
}

async function readDraftsFile(storage: Storage): Promise<SavedDraft[]> {
  let value: unknown = []
  try {
    const bytes = await storage.fs.readFile(DRAFTS)
    value = JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    if ((error as { code?: string }).code !== 'ENOENT') throw error
  }
  if (
    !Array.isArray(value) ||
    !value.every(d => record(d) && strings(d, ['id', 'row', 'session', 'title', 'key', 'text']))
  )
    throw new Error('Saved replies could not be read.')

  return value
}

export async function loadSavedDrafts(
  storage: Storage,
  directory: () => Promise<unknown>,
  goalOf: (session: string) => Promise<string> = async () => '',
): Promise<Drafts> {
  const file = await readDraftsFile(storage)
  const drafts = await draftsIn(storage, file, directory, goalOf)
  noteReadDrafts(storage, file, drafts)

  return drafts
}

async function draftsIn(
  storage: Storage,
  file: SavedDraft[],
  directory: () => Promise<unknown>,
  goalOf: (session: string) => Promise<string>,
): Promise<Drafts> {
  const startOf = async (d: Record<string, unknown>) => {
    if (typeof d.start === 'string') return d.start
    const goal = d.row === 'goal' ? await goalOf(String(d.session)) : ''

    return d.text === goal ? goal : ''
  }
  const saved = await Promise.all(
    file.map(async ({ changedAt: _changedAt, ...d }) => ({
      ...d,
      revision: Number.isSafeInteger(d.revision) && d.revision >= 0 ? d.revision : 0,
      version: typeof d.version === 'string' ? d.version : '',
      start: await startOf(d),
    })),
  )
  const drafts = await recoverDrafts(storage, saved as Drafts)
  const validSessionOrScope = (id: string) => /^[a-f0-9]{64}$/.test(id) || isScopeId(id)
  const legacy = drafts.filter(d => !validSessionOrScope(d.session))
  if (!legacy.length) return drafts
  const sessions = await directory()
  if (!record(sessions) || !Array.isArray(sessions.entries))
    throw new Error('Saved replies need a valid session directory.')
  if (typeof sessions.error === 'string' && sessions.error) throw new Error(sessions.error)
  const entries = sessions.entries
  const upgraded = drafts.map(d => {
    if (validSessionOrScope(d.session)) return d
    const matches = entries.filter((e: unknown) => record(e) && e.session === d.session && e.id === sessions.defaultId)
    if (matches.length !== 1 || typeof matches[0].id !== 'string')
      throw new Error('Saved replies could not be matched to their original session.')
    return { ...d, session: matches[0].id, id: `${matches[0].id}:${d.row}` }
  })
  return upgraded
}
