import { expect, it } from 'vitest'
import { coversToAsk } from './useSavedCovers'

it('asks once for each song whose cover is not known yet', () => {
  const known = new Set(['kept'])
  expect(coversToAsk(['a', 'kept', 'a', '', 'b'], known)).toEqual(['a', 'b'])
  expect(coversToAsk([], known)).toEqual([])
})
