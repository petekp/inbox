import { expect, test } from 'bun:test'
import { cellWidth, graphemesOf } from '../../core/domain/text'
import { LINE_PT } from '../../core/view/layout'
import { DOT } from '../../core/view/rows'
import type { RowBlock } from '../src/blocks'
import { Heights } from '../src/heights'
import { sourceCopiesOf, sourceLinesOf } from '../src/source-lines'
import { layoutAtRest } from './frames'

const LINE_CELLS = 20

const chunksOf = (word: string): string[] => {
  const isWide = graphemesOf(word).some(char => cellWidth(char) > 1)

  return isWide ? graphemesOf(word) : (word.match(new RegExp(`.{1,${LINE_CELLS}}`, 'g')) ?? [])
}

const wordsOf = (text: string): string[] =>
  text.split(' ').flatMap(word => chunksOf(word).map((chunk, n) => (n === 0 ? ` ${chunk}` : chunk)))

function linesIn(text: string): number {
  let lines = 1
  let used = -1
  for (const word of wordsOf(text)) {
    const isNextLine = used + cellWidth(word) > LINE_CELLS
    lines += isNextLine ? 1 : 0
    used = (isNextLine ? 0 : used) + cellWidth(isNextLine ? word.trimStart() : word)
  }

  return lines
}

const rowOf = (isSelected: boolean): RowBlock => ({
  kind: 'row',
  id: 'q-flick',
  depth: 0,
  mark: { text: '●', tone: 'needsYou', isRunning: false },
  title: 'Keep the flick?',
  age: null,
  feedback: null,
  settled: null,
  isDim: false,
  body: [],
  buttons: [],
  field: null,
  isSelectable: true,
  isSelected,
})

function drawnLines(source: string, isOpen = false) {
  const row = rowOf(isOpen)
  const sizes = new Heights()
  const measure = () => {
    for (const { key, text } of sourceCopiesOf(row, source, sizes))
      sizes.measure(key, { width: LINE_CELLS, height: linesIn(text) * LINE_PT }, 1)
  }
  measure()
  measure()

  return sourceLinesOf(row, source, sizes)
}

test('a source draws in no lines before it is measured, and a short one in one', () => {
  expect(sourceLinesOf(rowOf(false), 'Holds up: Flick', new Heights())).toBeNull()
  expect(drawnLines('Holds up: Flick')).toEqual({ above: null, last: 'Holds up: Flick' })
})

test('a source of two lines breaks between words alike in a closed and an open row', () => {
  const lines = { above: 'Holds up: Flick is', last: 'decided' }
  expect(drawnLines('Holds up: Flick is decided')).toEqual(lines)
  expect(drawnLines('Holds up: Flick is decided', true)).toEqual(lines)
})

test('a closed row keeps the rest of a longer source on its second line, and an open one draws every line', () => {
  const source = 'Holds up: Flick is decided before the glasses trial'
  expect(drawnLines(source)).toEqual({ above: 'Holds up: Flick is', last: 'decided before the glasses trial' })
  expect(drawnLines(source, true)).toEqual({ above: 'Holds up: Flick is decided before the', last: 'glasses trial' })
})

test('a source with no space at its line end fills each line and loses no character', () => {
  const chinese = '等待：眼镜试用的结果出来以后再决定'
  expect(drawnLines(chinese)).toEqual({ above: '等待：眼镜试用的结果', last: '出来以后再决定' })
  expect(drawnLines('Holds up: studies/glasses/trial.md')).toEqual({
    above: 'Holds up: studies/',
    last: 'glasses/trial.md',
  })
  expect(drawnLines('Holds up: 0123456789abcdefghijklmnopqrs', true)).toEqual({
    above: 'Holds up: 0123456789abcdefghij',
    last: 'klmnopqrs',
  })
})

test('only a first part with room to be cut gives way, and before the session’s name does', () => {
  const name = 'Inbox launch coordinator'
  const shrinksOn = (source: string) => {
    const row = { ...rowOf(true), source, from: { name, origin: 'Claude' } }
    const texts = [...layoutAtRest([row], {}, 200).placed.keys()]
    const shrinkOf = (text: string) => {
      const node = texts.find(n => n.text === text)
      if (!node) throw new Error(`The row draws no "${text}"`)

      return node.style.shrink
    }

    return { lead: shrinkOf(source), name: shrinkOf(`${DOT}${name}`) }
  }

  const short = shrinksOn('inbox')
  expect(short).toEqual({ lead: 0, name: 1 })
  const long = shrinksOn('glasses-trial')
  expect(long.name).toBe(1)
  expect(long.lead).toBeGreaterThan(1)
})

test('an open row says where it came from only once the line it ends is measured', () => {
  const source = 'Holds up Flick'
  const row = { ...rowOf(true), source, isPlainSource: true as const, from: { name: 'Genie lift', origin: 'Claude' } }
  const textsWith = (measured: Record<string, number>) =>
    [...layoutAtRest([row], measured).placed.keys()].flatMap(({ text, style }) =>
      text === null || style.isAbsolute ? [] : [text],
    )

  expect(textsWith({}).filter(text => text.includes('Genie lift'))).toEqual([])
  const measured = textsWith({ 'whole source q-flick': 200 })
  expect(measured.slice(measured.indexOf(source))).toEqual([source, `${DOT}Genie lift`, `${DOT}Claude`])
})

test('as a row closes, where it came from gives its room back before the line it ends is cut', () => {
  const source = 'Holds up Flick'
  const from = { name: 'Genie lift', origin: 'Claude' }
  const open = { ...rowOf(true), source, isPlainSource: true as const, from }
  const closed = { ...rowOf(false), source, isPlainSource: true as const }
  const stylesIn = (row: RowBlock, before?: RowBlock[]) => {
    const measured = { 'whole source q-flick': 200 }
    const nodes = [...layoutAtRest([row], measured, 200, false, undefined, before).placed.keys()]
    const styleOf = (id: string) => nodes.find(n => n.id === id)?.style

    return { ending: styleOf('from q-flick'), line: styleOf('source q-flick') }
  }

  const resting = stylesIn(open)
  expect(resting.line?.shrink).toBeGreaterThan(resting.ending?.shrink ?? Infinity)
  const closing = stylesIn(closed, [open])
  expect(closing.ending?.shrink).toBeGreaterThan(closing.line?.shrink ?? Infinity)
  expect(closing.ending?.isClipped).toBe(true)
})
