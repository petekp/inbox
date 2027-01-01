import { expect } from 'claude-code/testing'
import { choiceId } from '../core/domain/choices'
import { parseStatus } from '../core/domain/status'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { DECIDED_SAVED } from '../core/domain/status-limits'
import { applyStatus } from '../core/domain/status-ops'
import { rowVersion } from '../core/domain/preconditions'
import { releaseRows } from '../core/runtime/held-sends'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { withMessageArrived } from '../core/runtime/message-moves'
import type { SendOutcome } from '../core/runtime/session-presses'
import { choicesListed, noteShown } from '../core/runtime/session-presence'
import { pruned } from '../core/runtime/session-presses'
import { isPrPress } from '../core/view/pr-press'
import { lastActionKey, sessionView, type SessionView } from '../core/view/session-view'
import { stepsKeyRows, stepsSelected } from '../core/view/steps-keys'
import type { StepsPage } from '../core/view/steps-left'
import { isDecidedOpen } from '../core/view/decided-line'
import { FOLD_QUIET_MS, NO_HOLDS, SETTLED_MS, type Holds } from '../core/view/timing'
import { SENDING, withUnshownReplies } from '../core/view/unshown-press'
import { readWakeAt } from '../core/view/ui-controller-clock'
import type { UiState } from '../core/view/ui-controller-types'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'
import { test } from './test-with-timeout'
import { kinds, openOn, read, send, viewOf } from './ui-controller-helpers'
import { contractSessions } from './view-contract-sessions'

const NOW = 1_000_000

const ACCEPTED: SendOutcome = { state: 'accepted', queuedId: null, isInTurn: true }
const REJECTED: SendOutcome = { state: 'rejected', reason: 'the chat is closed' }

async function away(answer: SendOutcome = ACCEPTED, change: (s: Session) => Session = s => s) {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  if (!found) throw new Error('no contract session has a choice made alone')
  const clock = { now: NOW }
  const delivered: string[] = []
  const host = {
    ...fakeHost(async () => 'NONE').host,
    now: () => clock.now,
    settleWindowMs: SETTLED_MS,
    deliver: async (_s: Session, text: string) => {
      delivered.push(text)
      return answer
    },
  }
  await host.update(async () => change(found.session))
  const [choice, other] = found.session.ledger.overview?.decided ?? []
  if (!choice || !other) throw new Error('the session has no two choices')
  const id = choiceId(choice)
  const view = async (holds: Holds = NO_HOLDS) => sessionView(await host.read(), clock.now, SETTLED_MS, holds)
  const reply = async () => (await view()).steps.decided?.choices.find(c => c.id === id)?.reply
  const look = async () => {
    const startedAt = clock.now
    clock.now += SETTLED_MS + LOOK_MIN_MS + 1
    await host.update(async s => {
      const ids = (s.ledger.overview?.decided ?? []).map(choiceId)
      return noteShown(choicesListed(s, ids), startedAt, clock.now)
    })
  }
  const decide = (line: string) =>
    host.update(async s => {
      const answer = parseStatus(line)
      if (answer === null) throw new Error('the line does not parse')
      const overview = applyStatus(s.ledger.overview, answer, clock.now, new Set())
      return pruned({ ...s, ledger: { ...s.ledger, overview } }, clock.now)
    })
  const settle = async () => {
    clock.now += SETTLED_MS + 1
    await wakeAfterSettle(host)
  }

  return { host, clock, delivered, choice, other, id, view, reply, settle, look, decide }
}

function readBefore(s: Session): Session {
  const { back } = s.presence
  if (!back) throw new Error('the session has no absence')

  return { ...s, presence: { ...s.presence, back: { ...back, read: { at: NOW - 1 } } } }
}

const withNoAbsence = (s: Session): Session => ({ ...s, presence: { ...s.presence, back: null } })
const holding = (...ids: string[]): Holds => ({ ...NO_HOLDS, replies: Object.fromEntries(ids.map(id => [id, NOW])) })
const textsOf = (view: SessionView) => view.steps.decided?.choices.map(c => c.text) ?? []

test('a reply to a choice the agent made alone waits for Cancel, then goes out with the choice in it, and its line says what was sent', async () => {
  const { host, delivered, choice, id, reply, settle } = await away()
  expect(await reply()).toMatchObject({ key: { label: 'Change this' }, result: null })

  await press(host, { action: 'type', id, text: ' Keep the photos ' }, false, NO_HOLDS)
  expect(delivered).toEqual([])
  expect(await reply()).toMatchObject({
    key: { label: 'Cancel', press: { action: 'undo', id } },
    result: { text: 'Sending: Keep the photos', tone: 'muted' },
  })

  await settle()
  expect(delivered).toEqual([
    `About this choice you made without me:\n"${choice.what}"\n\nWhat to do instead: Keep the photos`,
  ])
  expect(await reply()).toEqual({ key: null, result: { text: '✓ Sent: Keep the photos', tone: 'muted' } })
})

test('a reply to a choice draws Cancel in its place from the press on, and pressable once the host has it', async () => {
  const { host, id, view } = await away()
  const out = {
    pressId: 1,
    rowId: id,
    tab: 'overview',
    action: 'type',
    isReply: true,
    by: 'key',
    at: NOW,
    lastBefore: lastActionKey(await view(), id),
  } as const
  const drawn = async () =>
    withUnshownReplies(await view(), { 1: out }).steps.decided?.choices.find(c => c.id === id)?.reply
  expect(await drawn()).toMatchObject({ key: { label: 'Cancel', isOut: true }, result: { text: SENDING } })

  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  const held = await drawn()
  expect(held?.key?.label).toBe('Cancel')
  expect(held?.key?.isOut).toBeUndefined()
})

test('the space of Cancel on a reply to a choice stays while the person uses the page, and goes once they stop', async () => {
  const { host, clock, id, view, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  const keepsSpaceAt = async (now: number, last: number) => {
    clock.now = now
    const { steps } = await view({ ...NO_HOLDS, shownSince: NOW - 1, listInput: { since: NOW, last } })
    return steps.decided?.choices.find(c => c.id === id)?.reply.keepsKeySpace === true
  }
  const last = NOW + SETTLED_MS + 200

  expect(await keepsSpaceAt(last + FOLD_QUIET_MS - 1, last)).toBe(true)
  expect(await keepsSpaceAt(last + FOLD_QUIET_MS, last)).toBe(false)
})

test('a look wakes to close the space of Cancel under a choice whose reply left early', async () => {
  const { host, clock, id, view } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  clock.now += SETTLED_MS / 2
  await releaseRows(host, [id], true, 0).done
  const { ui } = openOn(await host.read(), clock.now, 'overview')
  const quiet = { ...ui, listInput: null }

  expect(readWakeAt(quiet, await view(), clock.now)).toBe(NOW + SETTLED_MS)
})

test('the space of Cancel stays under a hand when a reply that waited for the next message leaves, also once it arrived', async () => {
  const { host, clock, id, view } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await host.update(async s => {
    const last = s.lastActions[id]
    if (last?.delivery?.state !== 'held') throw new Error('the reply is not held')
    const waiting = { ...last, delivery: { ...last.delivery, waitsForMessage: true as const } }
    return { ...s, lastActions: { ...s.lastActions, [id]: waiting } }
  })
  clock.now += 10 * SETTLED_MS
  const leftAt = clock.now
  await releaseRows(host, [id], true, 0).done
  const message = (await host.read()).sent.at(-1)?.deliveryId
  if (!message) throw new Error('the reply did not leave')
  const keepsSpace = async () => {
    const listInput = { since: leftAt - 1, last: clock.now }
    const { steps } = await view({ ...NO_HOLDS, shownSince: NOW - 1, listInput })
    return steps.decided?.choices.find(c => c.id === id)?.reply.keepsKeySpace === true
  }
  clock.now += 200
  expect(await keepsSpace()).toBe(true)

  await host.update(async s => withMessageArrived(s, message))
  expect((await host.read()).lastActions[id]?.delivery?.state).toBe('arrived')
  expect(await keepsSpace()).toBe(true)
})

test('a choice keeps the selection after the reply to it went out', async () => {
  const { host, id, view, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  const targets = stepsKeyRows(await view(), () => false, true)
  const selected = stepsSelected(targets, id)

  expect(selected?.id).toBe(id)
  expect(selected?.keys.map(k => k.press.action)).toEqual(['toggle-fold'])
})

test('a press on another row under a look that showed the choices and a sent reply leaves no line of them', async () => {
  const { host, clock, id, view, settle } = await away()
  const startedAt = clock.now
  await host.update(async s => {
    const { overview } = s.ledger
    if (!overview) throw new Error('the session has no Status')
    const open = { ...overview, look: { startedAt, shown: {} } }
    return { ...s, ledger: { ...s.ledger, overview: open }, presence: { ...s.presence, lastHere: { at: startedAt } } }
  })
  await host.update(async s => choicesListed(s, (s.ledger.overview?.decided ?? []).map(choiceId)))
  const row = (await host.read()).ledger.items[0]
  if (!row) throw new Error('the session has no row to press')
  expect(textsOf(await view())).toHaveLength(2)

  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  clock.now += SETTLED_MS + LOOK_MIN_MS
  await press(host, { action: 'done', id: row.id }, false, NO_HOLDS)
  expect((await view()).steps.decided).toBeNull()
})

test('Cancel takes back a reply to a choice, and the choice offers Change this again', async () => {
  const { host, delivered, id, reply, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await press(host, { action: 'undo', id }, false, NO_HOLDS)
  await settle()

  expect(delivered).toEqual([])
  expect(await reply()).toMatchObject({ key: { label: 'Change this' }, result: null })
})

test('a choice the person has seen stays on the page until their reply to it has gone out', async () => {
  const { host, choice, id, reply, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await host.update(async s => {
    const o = s.ledger.overview
    if (o === null) throw new Error('the session has no Status')

    return {
      ...s,
      presence: { ...s.presence, back: null },
      ledger: { ...s.ledger, overview: { ...o, decidedSeenAt: choice.at } },
    }
  })
  expect((await reply())?.result?.text).toBe('Sending: Keep the photos')

  await settle()
  expect((await reply())?.result?.text).toBe('✓ Sent: Keep the photos')
})

test('a choice the person has seen leaves once they looked at the result of their reply, and the row beside it is selected', async () => {
  const { host, other, id, view, reply, settle, look } = await away(ACCEPTED, withNoAbsence)
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await look()
  expect((await reply())?.result?.text).toBe('Sending: Keep the photos')

  await settle()
  await look()
  expect(await reply()).toBeUndefined()

  await press(host, { action: 'type', id: choiceId(other), text: 'Twenty testers' }, false, NO_HOLDS)
  const targets = stepsKeyRows(await view(), () => false, true)
  expect(stepsSelected(targets, id)?.id).toBe(choiceId(other))
})

test('a reply to one choice holds the line and that choice open, and leaves the other choice and the note as they were', async () => {
  const { host, id, view } = await away(ACCEPTED, readBefore)
  const shut = (await view()).steps
  expect(shut.decided).toMatchObject({ isOpenAtFirst: false })
  expect(shut.decided?.choices.map(c => c.isOpenAtFirst)).toEqual([false, false])

  const typing = (await view(holding(id))).steps
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  const sending = (await view()).steps
  for (const { decided, note } of [typing, sending]) {
    expect(decided).toMatchObject({ text: shut.decided?.text, isOpenAtFirst: true })
    expect(decided?.choices.map(c => c.id)).toEqual(shut.decided?.choices.map(c => c.id))
    expect(decided?.choices.flatMap(c => (c.isOpenAtFirst ? [c.id] : []))).toEqual([id])
    expect(note).toEqual(shut.note)
  }
})

test('words typed on a choice stay on the page once the choice counts as seen', async () => {
  const { choice, id, view, look } = await away(ACCEPTED, withNoAbsence)
  await look()
  expect(textsOf(await view())).toEqual([])
  expect(textsOf(await view(holding(id)))).toEqual([choice.what])
})

test('a choice that turns around one the person is replying to shows beside it', async () => {
  const { host, choice, id, view, settle, look, decide } = await away(ACCEPTED, withNoAbsence)
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await decide('DECIDED: Glances stay out of photos')
  const sending = await view()
  expect(textsOf(sending)).toEqual(expect.arrayContaining(['Glances stay out of photos', choice.what]))
  expect(sending.steps.decided?.choices.find(c => c.id === id)?.reply.result?.text).toBe('Sending: Keep the photos')

  await settle()
  await look()
  expect(textsOf(await view())).toEqual([])
})

test('a choice kept for an unsent reply, and turned around since, lets newer choices leave once the person has seen them', async () => {
  const { host, clock, choice, id, view, settle, look, decide } = await away(REJECTED, withNoAbsence)
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  await decide('DECIDED: Glances stay out of photos')
  clock.now += 1
  await decide('DECIDED: The colour is blue')
  expect(textsOf(await view())).toContain('The colour is blue')

  await look()
  expect(textsOf(await view())).toEqual([choice.what])
})

test('emptying the field takes back a reply that failed, and the choice leaves after the next look', async () => {
  const { host, clock, id, view, reply, settle, look } = await away(REJECTED, withNoAbsence)
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  await look()
  expect((await reply())?.result?.tone).toBe('error')

  const s = await host.read()
  const typing = send(openOn(s, clock.now, 'overview').ui, s, { type: 'open-field', id }, clock.now).ui
  const edited = send(typing, s, { type: 'edit-draft', id, text: 'K' }, clock.now)
  expect(kinds(edited.commands)).not.toContain('press')

  const emptied = send(edited.ui, s, { type: 'edit-draft', id, text: '' }, clock.now)
  const sent = emptied.commands.find(c => c.kind === 'press')
  if (sent === undefined || isPrPress(sent.press)) throw new Error('emptying the field pressed nothing on the choice')
  expect(emptied.ui.typing).toBe(id)
  await press(host, sent.press, false, NO_HOLDS)
  expect(await reply()).toMatchObject({ key: { label: 'Change this' }, result: null })

  await look()
  expect(textsOf(await view())).toEqual([])
})

test('a choice that left keeps the selection beside it for that visit, and none on the next', async () => {
  const { host, clock, id, look } = await away(ACCEPTED, withNoAbsence)
  const s = await host.read()
  const { ui: opened } = openOn(s, clock.now)
  const onStatus = send(opened, s, { type: 'show-tab', tab: 'overview' }, clock.now).ui
  const selected = send(onStatus, s, { type: 'select', tab: 'overview', id, by: 'key' }, clock.now).ui
  await look()
  const seen = await host.read()
  const during = read(selected, seen, clock.now).ui
  expect(during.statusSelection).toBe(id)

  const closed = send(selected, s, { type: 'closed' }, clock.now).ui
  expect(closed.statusSelection).toBe(id)
  const reopened = send(closed, s, { type: 'opened' }, clock.now).ui
  expect(read(reopened, seen, clock.now).ui.statusSelection).toBeNull()
})

test('newer choices never push out one whose field is open', async () => {
  const { host, choice, id, view, decide } = await away(ACCEPTED, withNoAbsence)
  await host.update(async s => ({ ...s, heldRows: [id] }))
  for (let n = 0; n < DECIDED_SAVED; n++) await decide(`DECIDED: Choice${n} kept`)
  expect(textsOf(await view(holding(id)))).toContain(choice.what)

  await host.update(async s => ({ ...s, heldRows: [] }))
  await decide('DECIDED: The last one')
  expect((await host.read()).ledger.overview?.decided).toHaveLength(DECIDED_SAVED)
})

test('folding the line closes the field on its choice and keeps the words', async () => {
  const { host, id } = await away(ACCEPTED, readBefore)
  const s = await host.read()
  const lineOf = (ui: UiState) => {
    const line = viewOf(s, ui, NOW).steps.decided
    if (!line) throw new Error('the page has no choices')

    return { line, isOpen: isDecidedOpen(line, foldId => ui.statusUnfolded.includes(foldId)) }
  }
  const { ui: opened } = openOn(s, NOW, 'overview')
  const typing = send(opened, s, { type: 'open-field', id }, NOW + 1).ui
  const drafted = send(typing, s, { type: 'edit-draft', id, text: 'Keep' }, NOW + 2).ui
  expect(drafted.typing).toBe(id)
  expect(lineOf(drafted).isOpen).toBe(true)

  const folded = send(drafted, s, { type: 'status-fold', id: lineOf(drafted).line.foldId, isOpen: null }, NOW + 3).ui
  expect(folded.typing).toBeNull()
  expect(folded.drafts[id]?.text).toBe('Keep')
  expect(lineOf(folded).isOpen).toBe(false)
  expect(lineOf({ ...folded, drafts: {} }).isOpen).toBe(false)
})

test('a page from a server that sends no line of choices draws with none', async () => {
  const { view } = await away()
  const { steps, ...rest } = await view()
  const { decided: _, ...older } = steps

  expect(withUnshownReplies({ ...rest, steps: older as StepsPage }, {}).steps.decided).toBeNull()
})

test('a question about a choice goes out as a question', async () => {
  const { host, delivered, id, settle } = await away()
  await press(host, { action: 'type', id, text: 'Why?' }, false, NO_HOLDS)
  await settle()
  expect(delivered[0]).toContain('My question about it: Why?')
})

test('a reply that could not be sent says why and can be sent again', async () => {
  const { host, id, reply, settle } = await away(REJECTED)
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  expect(await reply()).toMatchObject({
    key: { label: 'Change this' },
    result: { text: 'Not sent: the chat is closed', tone: 'error' },
  })
})

test('a choice the agent no longer lists takes no reply, and its row version changes', async () => {
  const { host, delivered, id } = await away()
  const listed = await host.read()
  await host.update(async s => {
    const { overview } = s.ledger
    return { ...s, ledger: { ...s.ledger, overview: overview && { ...overview, decided: [] } } }
  })
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  expect(delivered).toEqual([])
  expect(rowVersion(await host.read(), id)).not.toBe(rowVersion(listed, id))
})
