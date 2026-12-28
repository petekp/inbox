import { expect, test } from 'bun:test'
import { checkDroppedParts, DROPPED, withoutSelectors, withoutSlowSelectors } from '../tools/web-styles'

test('only the dropped selectors leave a style sheet', () => {
  const css =
    '@layer a,b;:root{--x:1}@media (width>1px){.a,.b:is(.c,:has(>i)),.d{color:red}.e:has(+ .f){color:blue}.g{&>p:has(b){top:0}content:"{:has(}"}}.h{top:0}'
  expect(withoutSelectors(css, selector => selector.includes(':has('))).toBe(
    '@layer a,b;:root{--x:1}@media (width>1px){.a,.d{color:red}.g{content:"{:has(}"}}.h{top:0}',
  )
})

test('a listed selector the framework no longer has stops the build', () => {
  const first = DROPPED[0]?.selectors[0]
  if (!first) throw new Error('No dropped selector is listed')
  expect(() => withoutSlowSelectors('.a{color:red}')).toThrow(first)
})

test('a slow selector that is not listed stops the build', () => {
  for (const added of [
    '[data-listrows]>i:has(>button:not(:disabled))',
    '.row:not(:has(>a,:is(.b:enabled,.c)))',
    '.a:has(>i):has(+button:disabled)',
  ])
    expect(() => withoutSlowSelectors(`${added}{color:red}`)).toThrow('slow and not listed: ')
  expect(() => withoutSlowSelectors('.a:has(>i):not(:disabled){color:red}')).not.toThrow('slow and not listed: ')
})

test('a view that draws something whose rules are dropped stops the build', () => {
  const plainList = '    list id="a" scrollTop=top\n      flex=1\n      appearance="none"\n      column\n'
  expect(() => checkDroppedParts([{ name: 'plain.contract', source: plainList }])).not.toThrow()
  for (const source of [
    '    column navigationPresentation="modal"',
    '    list id="a"\n      flex=1\n      column appearance="none"\n',
    `${plainList}    list\n      column\n`,
  ])
    expect(() => checkDroppedParts([{ name: 'new.contract', source }])).toThrow('new.contract')
})
