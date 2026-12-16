import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { selectNamed } from '../evals/selection'
import { agyRouteFailure, selectAgents } from '../evals/model-agents'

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

test('the agy route stops on a session that runs another model or thinking level or failed, and runs on the asked or unnamed settings', () => {
  const asked = { model: 'claude-sonnet-5-5', thoughtLevel: 'low' }
  expect(agyRouteFailure({ model: 'gemini-4-neon' }, asked, '')).toBe(
    "agy runs the inbox model's session on gemini-4-neon, not claude-sonnet-5-5",
  )
  expect(agyRouteFailure({ model: asked.model, thoughtLevel: 'high' }, asked, '')).toBe(
    "agy runs the inbox model's session at thought_level high, not low",
  )
  expect(agyRouteFailure(null, asked, 'Authentication required')).toBe(
    'agy could not open an inbox model session: Authentication required',
  )
  expect(agyRouteFailure({ model: asked.model, thoughtLevel: 'low' }, asked, '')).toBeNull()
  expect(agyRouteFailure({ model: null, thoughtLevel: null }, asked, '')).toBeNull()
})
