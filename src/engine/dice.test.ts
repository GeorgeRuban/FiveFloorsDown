import { expect, test } from 'vitest'
import { averageBestOfTwo, critChance, d20Distribution, hitChance, rollD20, saveFailChance } from './dice'
import { mulberry32, setRandomSource } from './rng'

test('hit chances', () => {
  expect(hitChance(5, 16, 0, false)).toBeCloseTo(0.5)
  expect(hitChance(5, 16, 1, false)).toBeCloseTo(0.75)
  expect(hitChance(5, 16, -1, false)).toBeCloseTo(0.25)
  // 20 always hits, 1 always misses
  expect(hitChance(0, 40, 0, false)).toBeCloseTo(0.05)
  expect(hitChance(40, 5, 0, false)).toBeCloseTo(0.95)
  // a lucky reroll of a 1 gets another go
  expect(hitChance(5, 16, 0, true)).toBeCloseTo(0.525)
  expect(critChance(1, false)).toBeCloseTo(0.0975)
})

test('save chances', () => {
  expect(saveFailChance(1, 13, 0, false)).toBeCloseTo(0.55)
})

test('the odds agree with the rolls', () => {
  setRandomSource(mulberry32(7))
  for (const edge of [-1, 0, 1] as const) {
    for (const lucky of [false, true]) {
      const odds = d20Distribution(edge, lucky)
      expect(odds.reduce((a, b) => a + b)).toBeCloseTo(1)
      const expected = odds.reduce((sum, p, n) => sum + p * n, 0)
      let total = 0
      for (let i = 0; i < 40000; i++) total += rollD20(edge, lucky).value
      expect(Math.abs(total / 40000 - expected)).toBeLessThan(0.12)
    }
  }
})

test('best of two rolls', () => {
  expect(averageBestOfTwo([1, 6])).toBeCloseTo(161 / 36)
})
