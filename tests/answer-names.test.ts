import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { answerName, saysQuestion } from '../core/view/answer-names'

const namesOf = (options: string[]) => options.map(o => answerName(options, o))

describe('the names a row draws for its answers', () => {
  test('numbered answers draw without their numbers', () => {
    expect(namesOf(['1 One deck', '2 Both decks together'])).toEqual(['One deck', 'Both decks together'])
    expect(namesOf(['1. keep it', '2. drop it'])).toEqual(['keep it', 'drop it'])
    expect(namesOf(['2) Price on the right', '1) Price on the left'])).toEqual([
      'Price on the right',
      'Price on the left',
    ])
  })

  test('every answer keeps its number when one of them needs it', () => {
    for (const options of [
      ['Option 1', 'Option 2'],
      ['1 week', '2 weeks'],
      ['1 Blue', '2 blue'],
      ['1 One deck', 'Neither'],
      ['2 Chairs', '4 Chairs in a row'],
      ['1 One deck', '2'],
      ['1 One deck'],
    ])
      expect(namesOf(options)).toEqual(options)
  })

  test('an answer says its question only when it has every word the question turns on', () => {
    expect(saysQuestion('Order 500 guides', 'Order 500 guides?')).toBe(true)
    expect(saysQuestion('Order 200 guides', 'Order 500 guides?')).toBe(false)
    expect(saysQuestion('Yes', 'Order 500 guides?')).toBe(false)
    expect(saysQuestion('Yes', 'Is it on?')).toBe(false)
  })
})
