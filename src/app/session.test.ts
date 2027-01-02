import { expect, test } from 'vitest'
import { Actor } from '../engine/actor'
import { PRESETS } from '../engine/build'
import { Game } from '../engine/game'
import { HEIGHT, type Tile, WIDTH, apart, at } from '../engine/grid'
import { MONSTERS } from '../engine/monsters'
import { Session } from './session'

test('exploring stops at the sight of someone unaware in the only way on', () => {
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } })
  const session = new Session()
  const game = new Game([PRESETS.Fighter], 0)
  session.game = game
  // A long corridor, seen all but the end.
  game.floor.tiles = new Array<Tile>(WIDTH * HEIGHT).fill('wall')
  for (let x = 1; x <= 30; x++) game.floor.tiles[at(x, 1)] = 'floor'
  game.floor.seen = game.floor.tiles.map(() => true)
  game.floor.seen[at(31, 1)] = false
  game.floor.items = []
  Object.assign(game.hero, { x: 1, y: 1 })
  const { stats, id, perception } = MONSTERS.kobold
  const kobold = Object.assign(new Actor(100, stats, false, { x: 20, y: 1 }), { kind: id, perception, group: 0 })
  Object.assign(game, { monsters: [kobold], met: [0], unaware: [0] })

  expect(session.canExplore).toBe(true)
  session.explore()
  for (let i = 0; i < 50 && session.walking; i++) session.tick()
  expect(session.walking).toBe(false)
  expect(apart(game.hero, kobold)).toBe(12)
  expect(kobold.awake).toBe(false)
  expect(game.mode).toBe('explore')
  expect(session.target).toBe(kobold)
})
