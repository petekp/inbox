import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { terminalFieldColumns, terminalFieldRows } from '../hooks/pane/pane-sizes'
import { collapsedRowText, terminalSettledCells, terminalSettledLabel, wrapped } from '../hooks/pane/terminal-text'

test('the terminal wraps wide characters by the two cells each draws, and splits a word wider than the line between characters', () => {
  expect(wrapped('検索検索検索 検索検索検索', 20)).toEqual(['検索検索検索', '検索検索検索'])
  expect(wrapped('検索 abc', 7)).toEqual(['検索', 'abc'])
  expect(wrapped('🔍🔍🔍🔍🔍', 5)).toEqual(['🔍🔍', '🔍🔍', '🔍'])
  expect(wrapped('see 検索検索検索検索', 6)).toEqual(['see', '検索検', '索検索', '検索'])
})

test('a collapsed row’s title parted by a full-width space takes one line when it fits there, and never leaves an empty line', () => {
  expect(collapsedRowText('検索　検索', undefined, 9).title).toEqual(['検索 検索'])
  expect(collapsedRowText('検索　検索', undefined, 8).title).toEqual(['検索', '検索'])
})

test('a narrow row’s sending label names what goes out on up to two lines with Cancel under them, and a wide row’s has Cancel beside it', () => {
  const withButton = { hasMark: false, hasButton: true }
  const label = 'Sending reply: I have an account but I am not an admin on it'
  const narrow = terminalSettledLabel(label, 30, withButton)
  expect(narrow.isButtonUnder).toBe(true)
  expect(narrow.lines.length).toBe(2)
  expect(narrow.lines.every(line => line.length <= 30)).toBe(true)
  expect(narrow.lines[0]).toContain('Sending reply: I have')
  expect(terminalSettledLabel(label, 90, withButton)).toEqual({ lines: [label], isButtonUnder: false })
  expect(terminalSettledLabel('Sending: Fix', 30, withButton).lines).toEqual(['Sending: Fix'])
  const answer = 'Sending: Fix it in this branch now'
  const at46Columns = terminalSettledLabel(answer, terminalSettledCells(46), withButton)
  expect(at46Columns.lines.join(' ')).toBe(answer)
  const unspaced = terminalSettledLabel(`Sending reply: ${'検索'.repeat(20)}`, 30, withButton).lines
  expect(unspaced.length).toBe(2)
  expect(unspaced[1]).toMatch(/検索.*…$/)
})

test('a terminal field is as wide as its row from the Claude Code release that wraps it there, and a long reply takes all six rows in a narrow pane', () => {
  expect(terminalFieldColumns('2.1.336', 30, 38)).toBe(38)
  expect(terminalFieldColumns('2.1.337', 30, 38)).toBe(30)
  const rows = (text: string) =>
    terminalFieldRows(
      text,
      'send',
      { textColumns: 30, boxColumns: 30 },
      (line, columns) => wrapped(line, columns).length,
    )
  expect(rows('Yes')).toBe(1)
  expect(rows('word '.repeat(22).trim())).toBe(6)
})
