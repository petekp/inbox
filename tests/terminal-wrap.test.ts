import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { wrapped } from '../hooks/pane/terminal-text'

test('the terminal wraps wide characters by the two cells each draws, and splits a word wider than the line between characters', () => {
  expect(wrapped('検索検索検索 検索検索検索', 20)).toEqual(['検索検索検索', '検索検索検索'])
  expect(wrapped('検索 abc', 7)).toEqual(['検索', 'abc'])
  expect(wrapped('🔍🔍🔍🔍🔍', 5)).toEqual(['🔍🔍', '🔍🔍', '🔍'])
  expect(wrapped('see 検索検索検索検索', 6)).toEqual(['see', '検索検', '索検索', '検索'])
})
