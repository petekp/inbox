import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { selectNamed } from '../evals/selection'
import { selectAgents } from '../evals/model-agents'

const items = ['a', 'b', 'c'].map(name => ({ name }))
const names = (given: string[] | undefined) => selectNamed(items, given, 'case').map(i => i.name)

test('a repeated flag selects what every repeat and every comma list names', () => {
  expect(names(['a', 'b'])).toEqual(['a', 'b'])
  expect(names(['a,b', 'c'])).toEqual(['a', 'b', 'c'])
  expect(names(['b'])).toEqual(['b'])
})

test('an absent flag selects everything', () => {
  expect(names(undefined)).toEqual(['a', 'b', 'c'])
})

test('an unknown name in any repeat stops the selection and names the flag', () => {
  expect(() => names(['a', 'nope'])).toThrow('Unknown --case nope')
  expect(() => names(['nope,a'])).toThrow('Unknown --case nope')
})

test('--agent selects agy alone, or with Claude and Codex under all, and both stays Claude and Codex', () => {
  expect(selectAgents('agy')).toEqual(['agy'])
  expect(selectAgents('all')).toEqual(['claude', 'codex', 'agy'])
  expect(selectAgents('both')).toEqual(['claude', 'codex'])
  expect(() => selectAgents('omp')).toThrow('Unknown --agent omp')
})
