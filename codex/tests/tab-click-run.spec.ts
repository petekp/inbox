import assert from 'node:assert/strict'
import { test } from 'node:test'
import { builtTab } from './built-tab'
import { task } from './row-actions-fixtures'

type Tab = Awaited<ReturnType<typeof builtTab>>
type TabElement = NonNullable<ReturnType<Tab['document']['querySelector']>>
type Rows = {
  tab: Tab
  first: string
  second: string
  rowOf: (ask: string) => TabElement
  click: (target: TabElement | null | undefined, detail: number) => void
  isOpen: (ask: string) => boolean
}

async function inRows(run: (tab: Rows) => void) {
  const { items } = task().ledger
  const [first] = items
  assert.ok(first !== undefined, 'the fixture has a task')
  const second = { ...first, id: 'i2', ask: 'Tag the release', helps: [], at: 2 }
  const tab = await builtTab([first, second], {}, { isPressHeld: true })
  const host = tab.document.defaultView
  assert.ok(host !== null, 'the tab has a window')
  const rowOf = (ask: string) => {
    const row = [...tab.document.querySelectorAll('.row')].find(r => r.textContent.includes(ask))
    assert.ok(row !== undefined, `${ask} is drawn`)
    return row
  }
  const click = (target: TabElement | null | undefined, detail: number) => {
    assert.ok(target !== null && target !== undefined, 'the target is drawn')
    target.dispatchEvent(new host.MouseEvent('pointerdown', { bubbles: true }))
    target.dispatchEvent(new host.MouseEvent('click', { bubbles: true, cancelable: true, detail }))
  }
  const isOpen = (ask: string) => rowOf(ask).classList.contains('selected')
  try {
    await tab.until(() => tab.document.querySelector('.row.selected') !== null)
    run({ tab, first: first.ask, second: second.ask, rowOf, click, isOpen })
  } finally {
    await tab.close()
  }
}

for (const clicks of [2, 3, 10])
  test(`${clicks} quick clicks on a row's title turn it ${clicks} times`, () =>
    inRows(({ first, rowOf, click, isOpen }) => {
      const forms = [isOpen(first)]
      for (let detail = 1; detail <= clicks; detail++) {
        click(rowOf(first).querySelector('button.line'), detail)
        forms.push(isOpen(first))
      }
      assert.deepEqual(
        forms,
        Array.from({ length: clicks + 1 }, (_, n) => n % 2 === 0),
      )
    }))

test('a later click that lands on another row is dropped', () =>
  inRows(({ first, second, rowOf, click, isOpen }) => {
    click(rowOf(first).querySelector('button.line'), 1)
    assert.deepEqual([isOpen(first), isOpen(second)], [false, false])
    click(rowOf(second).querySelector('button.line'), 2)
    assert.deepEqual([isOpen(first), isOpen(second)], [false, false])
    click(rowOf(second), 3)
    assert.deepEqual([isOpen(first), isOpen(second)], [false, false])
  }))

test('a click on a button and the rest of its run on the row leave the row as it is', () =>
  inRows(({ first, rowOf, click, isOpen, tab }) => {
    const reply = [...rowOf(first).querySelectorAll('button')].find(b => b.textContent === 'Reply')
    click(reply, 1)
    assert.ok(tab.document.querySelector('textarea') !== null, 'Reply opens the field')
    click(rowOf(first).querySelector('button.line'), 2)
    assert.ok(isOpen(first), 'the row folded')
  }))
