import { beforeEach, expect, test } from 'vitest'
import { PRESETS } from '../engine/build'
import { loadBuilds, saveBuilds } from './builds'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } })
})

test('characters come back as they were saved, and only damaged ones are dropped', () => {
  const mine = Object.values(PRESETS).map((b, i) => ({ ...b, id: `custom-${i}` }))
  expect(saveBuilds(mine)).toBe(true)
  expect(loadBuilds()).toEqual(mine)
  store.set('dnd-combat-characters', JSON.stringify([mine[2], { ...mine[0], armor: 'nonsense' }]))
  expect(loadBuilds()).toEqual([mine[2]])
})
