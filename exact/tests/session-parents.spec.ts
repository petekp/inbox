import { expect, test } from 'bun:test'
import type { SessionSummary } from '../../core/domain/session-tree'
import type { ParentClaims } from '../../core/remote/session-parent'
import { emptyFederatedSummary } from '../bridge/empty-summary'
import { withParents, type HerdrMember } from '../bridge/session-parents'

const claims = (role: ParentClaims['role'], labels: string[] = []): ParentClaims => ({
  role,
  labels,
  herdr: null,
  domain: null,
})

const herdrSummary = (machine: string, session: string) =>
  emptyFederatedSummary({
    ...{ sessionKey: `herdr:${machine}:${session}`, sessionId: session, provider: 'herdr', client: '', host: machine },
    ...{ name: session, agent: '', role: null, explicitParentKey: null, nativeParentKey: null },
    ...{ state: 'idle', reason: '', now: 0 },
  })

const parentsOf = (
  members: { summary: SessionSummary; herdr: HerdrMember }[],
  session: string,
): (string | null | undefined)[] =>
  [members, [...members].reverse()].map(
    order =>
      withParents(
        order.map(m => m.summary),
        key => members.find(m => m.summary.sessionKey === key)?.herdr,
        [],
      ).find(s => s.sessionId === session)?.explicitParentKey,
  )

test('a bare session id on two machines names the one on the child’s own machine, else no session, as the Herdr look does', () => {
  const member = (machine: string, session: string, discoveryOrder: number, labels: string[] = []) => ({
    summary: herdrSummary(machine, session),
    herdr: {
      binding: {
        source: 'herdr' as const,
        socket: 's',
        appHome: '/app',
        machine,
        session,
        terminal: `${machine}/t-${session}`,
      },
      ...{ claims: claims(labels.length > 0 ? 'delegate' : 'coordinator', labels), hasEnded: false, discoveryOrder },
    },
  })
  const all = [member('m1', 'p', 0), member('m2', 'p', 1), member('m1', 'c', 2, ['p']), member('m3', 'd', 3, ['p'])]

  expect(parentsOf(all, 'c')).toEqual(['herdr:m1:p', 'herdr:m1:p'])
  expect(parentsOf(all, 'd')).toEqual([null, null])
})

test('a terminal address names the session found there last when an older one there is disconnected too', () => {
  const member = (session: string, discoveryOrder: number, terminal: string, labels: string[] = []) => ({
    summary: herdrSummary('local', session),
    herdr: {
      binding: { source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal },
      ...{ claims: claims(labels.length > 0 ? 'delegate' : 'coordinator', labels), hasEnded: false, discoveryOrder },
    },
  })
  const all = [member('z-old', 0, 't5'), member('a-current', 1, 't5'), member('child', 2, 't7', ['t5'])]

  expect(parentsOf(all, 'child')).toEqual(['herdr:local:a-current', 'herdr:local:a-current'])
})
