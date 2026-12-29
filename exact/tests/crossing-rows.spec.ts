import { expect, test } from 'bun:test'
import { crossingPrLines, crossingRows } from '../tools/crossing-rows'

const rows = (list: string, group = 'tasks') =>
  list.split(' ').map(entry => {
    const [id = '', form = 'closed'] = entry.split(':')
    return { id, group, form }
  })
const crossing = (before: ReturnType<typeof rows>, after: ReturnType<typeof rows>) => [...crossingRows(before, after)]

test('rows that keep their order slide past nothing, whatever arrives or leaves around them', () => {
  expect(crossing(rows('a b c'), rows('a new c'))).toEqual([])
})

test('a row that settles below its neighbor changes place, and the neighbor slides', () => {
  expect(crossing(rows('a:open b c'), rows('b a:settled c'))).toEqual(['a'])
})

test('a row that stays open keeps its place while the rows around it change theirs', () => {
  expect(crossing(rows('a b:open c'), rows('b:open c a'))).toEqual(['a'])
  expect(crossing(rows('a b c:open'), rows('c:open a b')).sort()).toEqual(['a', 'b'])
})

test('a row that moves to another group changes place', () => {
  expect(crossing([...rows('a b'), ...rows('c', 'questions')], [...rows('a'), ...rows('b c', 'questions')])).toEqual([
    'b',
  ])
})

test('a pull request that moves past another takes its own lines along, and the other one slides', () => {
  const first = [...rows('pr1', 'pr1'), ...rows('t1 t2', 'pr1')]
  const second = [...rows('pr2', 'pr2'), ...rows('t3', 'pr2')]
  const third = [...rows('pr3', 'pr3')]
  expect([...crossingPrLines([...first, ...second, ...third], [...second, ...third, ...first])]).toEqual([
    'pr1',
    't1',
    't2',
  ])
})
