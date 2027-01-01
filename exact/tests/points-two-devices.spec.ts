import { expect, test } from 'bun:test'
import { answersOn, LOST, phoneAndHost, TOO_LATE } from './points-host'

const isDrafted = (moved: { rows: { id: string; isDrafted: boolean }[] }) => moved.rows.some(row => row.isDrafted)

async function answered(answers: (string | null)[], count = answers.length) {
  const phone = await phoneAndHost(count)
  phone.move('open-points')
  answers.forEach((comment, i) => {
    const name = `Rule ${i + 1}`
    if (comment === null) return phone.move('point-ok', { name })
    phone.move('point-field', { name })
    phone.move('point-comment', { text: comment })

    return phone.move('point-comment-done')
  })

  return phone
}

async function sentAndHeld(answers: (string | null)[], count?: number) {
  const phone = await answered(answers, count)
  const sent = phone.send()
  phone.hostTakes(sent)

  return { ...phone, sent }
}

test.each([4_000, 9_000, 120_000])(
  'answers taken back come back when the app opens %i ms after it closed',
  async ms => {
    const phone = await sentAndHeld([null, 'Use blue'])
    phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
    phone.read()
    phone.cancel()
    phone.hostCancels()
    phone.wait(ms)
    await phone.restart()
    phone.read()
    expect(answersOn(phone.move('open-points'))).toEqual(['ok', 'Use blue'])
  },
)

test('answers whose Cancel never left are sent once when the app opens again', async () => {
  const phone = await sentAndHeld([null, 'Use blue'])
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  phone.read()
  phone.cancel()
  phone.wait(9_000)
  await phone.restart()
  phone.arrive()
  expect(isDrafted(phone.read())).toBe(false)
  expect(phone.move('open-points').page.canSend).toBe(false)
})

test('answers taken back come back when the app opens before the session shows the Cancel', async () => {
  const phone = await sentAndHeld([null, 'Use blue'])
  phone.read()
  phone.cancel()
  phone.wait(9_000)
  await phone.restart()
  phone.wait(9_000)
  phone.move('read')
  phone.hostCancels()
  phone.read()
  expect(answersOn(phone.move('open-points'))).toEqual(['ok', 'Use blue'])
})

test.each([
  ['refused', TOO_LATE],
  ['lost', LOST],
])('a Cancel that came too late, and is %s, offers no answer again once another device answered', async (_, end) => {
  const phone = await sentAndHeld([null, 'Use blue'], 3)
  phone.move('press-settled', { pressId: phone.sent.id })
  phone.read()
  const cancel = phone.cancel()
  phone.arrive()
  phone.move('press-settled', { pressId: cancel.id, ...end })
  phone.otherDeviceAnswers({ 'Rule 2': null })
  expect(isDrafted(phone.read())).toBe(false)
  const { page } = phone.move('open-points')
  expect(page.canSend).toBe(false)
  expect(page.points.map(p => p.comment)).toEqual(['', '', ''])
})

test.each([
  ['lost', LOST],
  ['not heard yet', null],
])('an answer that arrived is not offered again once another device answered its point, its end %s', async (_, end) => {
  const phone = await sentAndHeld(['Use blue'], 2)
  if (end) phone.move('press-settled', { pressId: phone.sent.id, ...end })
  phone.arrive()
  phone.otherDeviceAnswers({ 'Rule 1': null })
  const read = phone.read()
  if (end) expect(isDrafted(read)).toBe(false)
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  expect(isDrafted(phone.move('read'))).toBe(false)
  expect(answersOn(phone.move('open-points'))).toEqual(['ok', ''])
})

test('a Send that never arrived stays when another device answers its point', async () => {
  const phone = await answered(['Use blue'], 2)
  const sent = phone.send()
  phone.move('press-settled', { pressId: sent.id, ...LOST })
  phone.otherDeviceAnswers({ 'Rule 1': null })
  phone.read()
  expect(answersOn(phone.move('open-points'))).toEqual(['Use blue', ''])
})

test('a page opened again right after Cancel keeps its answers while another device answers a point, also after a restart', async () => {
  const phone = await sentAndHeld([null, 'Use blue'], 3)
  phone.read()
  phone.move('press-settled', { pressId: phone.sent.id })
  phone.cancel()
  expect(answersOn(phone.move('open-points'))).toEqual(['ok', 'Use blue', ''])
  phone.hostCancels()
  phone.otherDeviceAnswers({ 'Rule 3': null })
  expect(answersOn(phone.move('read'))).toEqual(['ok', 'Use blue', ''])
  phone.wait(9_000)
  await phone.restart()
  phone.read()
  expect(answersOn(phone.move('open-points'))).toEqual(['ok', 'Use blue', 'ok'])
  expect(phone.send().text).toContain('Use blue')
})

test('answers that the host took stay sent once the person answers another point', async () => {
  const phone = await sentAndHeld(['Use blue'], 3)
  phone.move('press-settled', { pressId: phone.sent.id })
  phone.move('open-points')
  phone.move('point-field', { name: 'Rule 3' })
  phone.move('point-comment', { text: 'Use red' })
  phone.move('point-comment-done')
  phone.arrive()
  phone.read()
  phone.otherDeviceAnswers({ 'Rule 1': null })
  phone.read()
  const sent = phone.send()
  expect(Object.keys(JSON.parse(sent.text))).toEqual(['Rule 3'])
})

test('a Send that arrives after the app opened again is not offered again', async () => {
  const phone = await answered(['Use blue'], 3)
  const sent = phone.send()
  phone.wait(9_000)
  await phone.restart()
  phone.read()
  phone.hostTakes(sent)
  phone.arrive()
  expect(isDrafted(phone.read())).toBe(false)
  expect(phone.move('open-points').page.canSend).toBe(false)
})

test('a comment typed over one that the host took goes out alone', async () => {
  const phone = await sentAndHeld([null, 'Use blue'], 3)
  phone.move('press-settled', { pressId: phone.sent.id })
  phone.move('open-points')
  phone.move('point-field', { name: 'Rule 2' })
  phone.move('point-comment', { text: 'Use red' })
  phone.move('point-comment-done')
  phone.arrive()
  phone.read()
  const sent = phone.send()
  expect(Object.keys(JSON.parse(sent.text))).toEqual(['Rule 2'])
  expect(sent.text).toContain('Use red')
})
