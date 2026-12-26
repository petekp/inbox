import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import type { Delivery, LastAction } from '../../types'
import { closeItem } from '../../core/domain/ledger-close'
import {
  HERE,
  type Panel,
  buttonOf,
  fileOf,
  later,
  now,
  openedOn,
  pageRow,
  pathOf,
  reread,
  startedAfresh,
} from './agents'
import { allOf, sessionFiles, takenFiles, typeIn, writtenFiles } from './gpui-stand-in'

beforeEach(() => {
  startedAfresh()
  takenFiles.clear()
})

const ROW = 'd13'
const WORDS = 'Numbers only please'
const HOSTS = [
  { host: 'omp', agent: 'omp', onItsWay: { state: 'unconfirmed', message: WORDS } },
  { host: 'claude-code', agent: 'Claude', onItsWay: { state: 'queued', message: WORDS } },
] as const

type From = Pick<(typeof HOSTS)[number], 'host' | 'agent'>

const envelopeOf = (from: From) => ({ ...JSON.parse(fileOf(HERE, now())), ...from })

async function publish(panel: Panel, envelope: object) {
  sessionFiles.set(pathOf(HERE), JSON.stringify(envelope))
  await reread(panel)
  panel.paint()
}

async function publishReply(panel: Panel, from: From, delivery: Delivery, isClosed: boolean) {
  later(1_000)
  const file = writtenFiles.at(-1)
  const id = file?.path.match(/([^/]+)\.json$/)?.[1]
  if (file === undefined || id === undefined) throw new Error('no press file written')
  takenFiles.add(file.path)
  const envelope = envelopeOf(from)
  const { session } = envelope
  const reply: LastAction = { kind: 'handoff', action: 'type', text: 'Reply', reply: WORDS, at: now(), delivery }
  const ledger = isClosed ? closeItem(session.ledger, ROW, { how: 'answered', outcome: WORDS }, now()) : session.ledger
  const lastActions = { ...session.lastActions, [ROW]: reply }
  await publish(panel, {
    ...envelope,
    lastPress: { id, outcome: 'applied' },
    session: { ...session, ledger, lastActions },
  })
}

for (const { onItsWay, ...from } of HOSTS)
  test(`a reply sent from the Herdr page of a session ${from.host} hosts leaves no draft once it arrives`, async () => {
    const panel = await openedOn(HERE)
    await publish(panel, envelopeOf(from))
    panel.click(buttonOf(panel, pageRow(ROW), 'Reply'))
    if (panel.panel.input === null) throw new Error('no reply is open')
    typeIn(panel.panel.input.state, WORDS)
    panel.click(buttonOf(panel, pageRow(ROW), 'Send'))
    await panel.settle()
    expect(panel.panel.page.ui.drafts[ROW]?.text).toBe(WORDS)

    await publishReply(panel, from, onItsWay, false)
    await publishReply(panel, from, { state: 'arrived' }, true)
    expect(panel.panel.page.ui.drafts[ROW]).toBeUndefined()
    expect(allOf(panel.paint()).some(n => n.text?.includes('Your draft is kept'))).toBe(false)
  })
