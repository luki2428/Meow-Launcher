import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isChristmas } from '../src/shared/season'

test('the Christmas logo shows from 1 December to 6 January, in any year', () => {
  const at = (month: number, day: number, hour = 12): boolean =>
    isChristmas(new Date(2027, month - 1, day, hour))
  assert.equal(at(11, 30, 23), false)
  assert.equal(at(12, 1, 0), true)
  assert.equal(at(12, 24), true)
  assert.equal(at(12, 31, 23), true)
  assert.equal(at(1, 1, 0), true)
  assert.equal(at(1, 6, 23), true)
  assert.equal(at(1, 7, 0), false)
  assert.equal(at(6, 15), false)
})
