import { expect, test } from 'bun:test'
import { answersOn, LOST, phoneAndHost, TOO_LATE } from './points-host'

const isDrafted = (moved: { rows: { id: string; isDrafted: boolean }[] }) => moved.rows.some(row => row.isDrafted)

async function answered(answers: (string | null)[], count = answers.length) {
  const phone = phoneAndHost(count)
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
    phone.restart()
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
  phone.restart()
  phone.arrive()
  expect(isDrafted(phone.read())).toBe(false)
  expect(phone.move('open-points').page.canSend).toBe(false)
})

test('answers taken back come back when the app opens before the session shows the Cancel', async () => {
  const phone = await sentAndHeld([null, 'Use blue'])
  phone.read()
  phone.cancel()
  phone.wait(9_000)
  phone.restart()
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
  phone.restart()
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
  phone.restart()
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

test.each(['done', 'left open'])(
  'an answer that arrived while a comment was typed is not sent again over a newer one, the field %s',
  async field => {
    const phone = await sentAndHeld(['Use blue'], 3)
    phone.move('press-settled', { pressId: phone.sent.id })
    phone.move('open-points')
    phone.move('point-field', { name: 'Rule 3' })
    phone.move('point-comment', { text: 'Use red' })
    phone.arrive()
    phone.otherDeviceAnswers({ 'Rule 1': null })
    phone.read()
    if (field === 'done') phone.move('point-comment-done')
    const sent = phone.send()
    expect(Object.keys(JSON.parse(sent.text))).toEqual(['Rule 3'])
  },
)

test('the agent reads an answer once when the person sends another before the app shows the first', async () => {
  const phone = await sentAndHeld(['Use blue'], 3)
  phone.move('press-settled', { pressId: phone.sent.id })
  phone.move('open-points')
  phone.move('point-field', { name: 'Rule 3' })
  phone.move('point-comment', { text: 'Use red' })
  phone.arrive()
  phone.read()
  phone.move('point-comment-done')
  phone.hostTakes(phone.send())
  phone.arrive()
  expect(phone.told.filter(words => words.includes('Use blue'))).toHaveLength(1)
  expect(phone.told.at(-1)).toContain('Use red')
})

test('an answer that arrived is not offered again once another device answered its point twice', async () => {
  const phone = await sentAndHeld(['Use blue'], 2)
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  phone.arrive()
  phone.otherDeviceAnswers({ 'Rule 1': null })
  phone.otherDeviceAnswers({ 'Rule 1': 'Use green' })
  expect(isDrafted(phone.read())).toBe(false)
  const { page } = phone.move('open-points')
  expect(page.canSend).toBe(false)
  expect(page.points[0]?.comment).toBe('Use green')
})

test('a Cancel that came too late offers no answer again once another device answered its point twice', async () => {
  const phone = await sentAndHeld(['Use blue'], 2)
  phone.move('press-settled', { pressId: phone.sent.id })
  phone.read()
  const cancel = phone.cancel()
  phone.arrive()
  phone.move('press-settled', { pressId: cancel.id, ...TOO_LATE })
  phone.otherDeviceAnswers({ 'Rule 1': null })
  phone.otherDeviceAnswers({ 'Rule 1': 'Use green' })
  expect(isDrafted(phone.read())).toBe(false)
  expect(phone.move('open-points').page.canSend).toBe(false)
})

test('an answer that arrived is not offered again once the agent removed its point', async () => {
  const phone = await sentAndHeld(['Use blue'], 3)
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  phone.arrive()
  phone.agentRemoves('Rule 1')
  phone.otherDeviceAnswers({ 'Rule 2': null })
  expect(isDrafted(phone.read())).toBe(false)
  expect(phone.move('open-points').page.canSend).toBe(false)
})

test('an answer that the host holds stays out of the next Send after the app opened again', async () => {
  const phone = await answered(['Use blue'], 3)
  const sent = phone.send()
  phone.move('open-points')
  phone.move('point-ok', { name: 'Rule 3' })
  phone.wait(9_000)
  phone.restart()
  phone.hostTakes(sent)
  phone.read()
  expect(Object.keys(JSON.parse(phone.send().text))).toEqual(['Rule 3'])
})

test('Cancel can be pressed again when nothing says whether the first one worked', async () => {
  const phone = await sentAndHeld(['Use blue'], 2)
  phone.read()
  const first = phone.cancel()
  phone.move('press-settled', { pressId: first.id, ...LOST })
  const second = phone.cancel()
  expect(second.id).not.toBe(first.id)
  phone.hostCancels()
  phone.read()
  expect(answersOn(phone.move('open-points'))).toEqual(['Use blue', ''])
})

test.each(['Use blue', null])(
  'an answer given again over a newer one stays, also when it is the same: %s',
  async again => {
    const phone = await sentAndHeld([again], 3)
    phone.move('press-settled', { pressId: phone.sent.id })
    phone.move('open-points')
    phone.move('point-field', { name: 'Rule 3' })
    phone.move('point-comment', { text: 'Use red' })
    phone.arrive()
    phone.otherDeviceAnswers({ 'Rule 1': 'Use green' })
    phone.read()
    if (again === null) phone.move('point-ok', { name: 'Rule 1' })
    else {
      phone.move('point-field', { name: 'Rule 1' })
      phone.move('point-comment', { text: again })
      phone.move('point-comment-done')
    }
    phone.read()
    expect(answersOn(phone.move('read'))[0]).toBe(again ?? 'ok')
    expect(Object.keys(JSON.parse(phone.send().text)).sort()).toEqual(['Rule 1', 'Rule 3'])
  },
)

test('an answer that arrived is not offered again once another device answered every point, one Send each', async () => {
  const phone = await sentAndHeld(['Use blue'], 12)
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  phone.arrive()
  for (let point = 1; point <= 12; point += 1) phone.otherDeviceAnswers({ [`Rule ${point}`]: 'Use green' })
  expect(isDrafted(phone.read())).toBe(false)
  expect(phone.move('open-points').page.canSend).toBe(false)
})

test('an answer that arrived while its own field was open is not offered again once the field closes', async () => {
  const phone = await sentAndHeld(['Use blue', 'Use red'], 3)
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  phone.move('open-points')
  phone.move('point-field', { name: 'Rule 1' })
  phone.arrive()
  phone.otherDeviceAnswers({ 'Rule 1': 'Use green', 'Rule 2': 'Use green' })
  phone.otherDeviceAnswers({ 'Rule 1': 'Use green', 'Rule 2': 'Use green' })
  expect(answersOn(phone.read())).toEqual(['Use blue', 'Use green', ''])
  phone.move('point-comment-done')
  phone.read()
  expect(isDrafted(phone.read())).toBe(false)
  expect(answersOn(phone.move('read'))).toEqual(['Use green', 'Use green', ''])
})

test('an answer that arrived does not come back over a newer one when its Send ends after that', async () => {
  const phone = await sentAndHeld(['Use blue', 'Use red'], 3)
  phone.move('open-points')
  phone.move('point-field', { name: 'Rule 2' })
  phone.arrive()
  phone.read()
  phone.otherDeviceAnswers({ 'Rule 1': 'Use green' })
  phone.read()
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  phone.move('point-comment-done')
  phone.read()
  const moved = phone.read()
  expect(answersOn(moved)).toEqual(['Use green', 'Use red', ''])
  expect(moved.page.canSend).toBe(false)
})

test.each([true, false])(
  'an answer changed as it arrived, and then changed back over a newer one, stays, its field closed between: %s',
  async isClosedBetween => {
    const phone = await sentAndHeld(['Use red', 'Use tabs'], 3)
    phone.move('press-settled', { pressId: phone.sent.id })
    phone.move('open-points')
    phone.move('point-field', { name: 'Rule 1' })
    phone.move('point-comment', { text: 'Use blue' })
    phone.arrive()
    phone.otherDeviceAnswers({ 'Rule 1': 'Use green' })
    phone.read()
    if (isClosedBetween) {
      phone.move('point-comment-done')
      phone.move('point-field', { name: 'Rule 1' })
    }
    phone.move('point-comment', { text: 'Use red' })
    phone.move('point-comment-done')
    phone.read()
    expect(answersOn(phone.read())[0]).toBe('Use red')
    expect(JSON.parse(phone.send().text)).toHaveProperty('Rule 1')
  },
)

test('a sent answer that the person took back and typed again stays over a newer one', async () => {
  const phone = await sentAndHeld(['Use red'], 2)
  phone.read()
  phone.move('open-points')
  phone.move('point-ok', { name: 'Rule 1' })
  phone.arrive()
  phone.otherDeviceAnswers({ 'Rule 1': 'Use green' })
  phone.move('point-field', { name: 'Rule 1' })
  phone.move('point-comment', { text: 'Use red' })
  phone.read()
  phone.move('point-comment-done')
  const moved = phone.read()
  expect(answersOn(moved)).toEqual(['Use red', ''])
  expect(moved.page.canSend).toBe(true)
})

test.each([
  ['while the app runs', false],
  ['after a restart', true],
])('Send leaves out an answer that arrived and is still open in its field, %s', async (_, isRestarted) => {
  const phone = await sentAndHeld(['Use blue'], 3)
  phone.move('press-settled', { pressId: phone.sent.id })
  phone.move('open-points')
  phone.move('point-field', { name: 'Rule 1' })
  phone.arrive()
  phone.otherDeviceAnswers({ 'Rule 1': null })
  phone.read()
  if (isRestarted) phone.restart()
  expect(phone.move('read').page.canSend).toBe(false)
  phone.move('point-field', { name: 'Rule 3' })
  phone.move('point-comment', { text: 'Use green' })
  phone.move('point-field', { name: 'Rule 1' })
  phone.move('point-comment', { text: 'Use red' })
  const sent = JSON.parse(phone.send().text) as Record<string, { comment: string }>
  const comments = Object.entries(sent).map(([name, { comment }]) => [name, comment])
  expect(Object.fromEntries(comments)).toEqual({ 'Rule 1': 'Use red', 'Rule 3': 'Use green' })
})

test('Send sends nothing again between the end of a send and the read that shows its answers', async () => {
  const phone = await sentAndHeld([null, 'Use blue'])
  const moved = phone.move('press-settled', { pressId: phone.sent.id })
  expect(moved.page.canSend).toBe(false)
  phone.move('open-points')
  expect(phone.move('send').presses.filter(press => press.id !== phone.sent.id)).toEqual([])
  phone.arrive()
  phone.read()
  expect(phone.move('read').presses).toEqual([])
})

test.each([
  ['nothing', false, []],
  ['only the answer given since', true, ['Rule 3']],
])('a second Send that waited until the first one shows as taken sends %s', async (_, isAnswerAdded, names) => {
  const phone = await sentAndHeld([null, 'Use blue'], 3)
  phone.move('press-settled', { pressId: phone.sent.id, ...LOST })
  phone.move('open-points')
  if (isAnswerAdded) phone.move('point-ok', { name: 'Rule 3' })
  phone.send()
  phone.arrive()
  const due = phone.read().presses.filter(press => press.id !== phone.sent.id)
  expect(due.map(press => [press.isTaken, Object.keys(JSON.parse(press.text))])).toEqual([[!isAnswerAdded, names]])
})
