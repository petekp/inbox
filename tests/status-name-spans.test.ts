import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { cellWidth } from '../core/domain/text'
import { STATUS_TEXT_LINES } from '../core/view/status-page'
import { statusNameSpans } from '../hooks/pane/status-name-spans'
import { terminalSpanLines } from '../hooks/pane/terminal-text'

const STALL = { text: 'idle 3d', tone: 'muted' } as const

const terminalLines = (name: string, width: number) =>
  terminalSpanLines(statusNameSpans('terminal', { text: name }, STALL, width), width).map(line =>
    line.map(span => span.text).join(''),
  )

test('in the terminal, a Status name line keeps its stall word whole, a number with its unit, and every line within the column, at the text widths of narrow docks', () => {
  for (const width of [11, 12, 13, 14, 15, 20, 40]) {
    const lines = terminalLines('Keep note search under 100 ms', width)
    expect(lines.length).toBeLessThanOrEqual(STATUS_TEXT_LINES)
    expect(lines.every(line => cellWidth(line) <= width)).toBe(true)
    expect(lines.filter(line => line.includes('idle 3d')).length).toBe(1)
    expect(lines.some(line => /\b100$/.test(line))).toBe(false)
  }
  expect(terminalLines('Keep note search under 100 ms', 15)).toEqual(['Keep note', 'search under…', 'idle 3d'])
})

test('in the terminal, a stall word wider than the column breaks only at its own space', () => {
  expect(terminalLines('Keep note search under 100 ms', 5)).toEqual(['Keep…', 'idle', '3d'])
})
