import { expect, it } from 'vitest'
import { labelStack } from '../src/engine/labelStack.js'

const block = (key, distance, left = 0, top = 0) => ({ key, distance, left, right: left + 100, top, bottom: top + 50 })

it('stacks four overlapping blocks above the nearest with an eight pixel gap', () => {
  const blocks = [block('d', 4), block('b', 2), block('a', 1), block('c', 3)]
  const lifts = labelStack(blocks)
  expect(lifts.get('a')).toBe(0)
  for (const a of blocks) for (const b of blocks) {
    if (a === b) continue
    expect(a.bottom - lifts.get(a.key) + 8 <= b.top - lifts.get(b.key) ||
      b.bottom - lifts.get(b.key) + 8 <= a.top - lifts.get(a.key)).toBe(true)
  }
})

it('leaves separate blocks in place', () => {
  expect([...labelStack([block('a', 1), block('b', 2, 200), block('c', 3, 0, 52)]).values()]).toEqual([0, 0, 0])
})

it('breaks equal distance ties by key', () => {
  const lifts = labelStack([block('b', 1), block('a', 1)])
  expect(lifts.get('a')).toBe(0)
  expect(lifts.get('b')).toBe(58)
})
