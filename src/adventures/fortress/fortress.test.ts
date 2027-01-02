import { expect, test } from 'vitest'
import { monsterTurn } from '../../engine/ai'
import { botStep } from '../../engine/bot'
import { PRESETS } from '../../engine/build'
import { Game } from '../../engine/game'
import { NEIGHBORS, WIDTH, HEIGHT, at, canSee, onPit, pointOf, stepsFrom, walkable } from '../../engine/grid'
import { MONSTERS } from '../../engine/monsters'
import { mulberry32, setRandomSource } from '../../engine/rng'
import { makeLevel } from '.'
import { Actor } from '../../engine/actor'
import { LOCKED } from './areas'
import { MAPS } from './maps'

const { Fighter, Rogue, Cleric, Wizard } = PRESETS
const party = (n: number) => [Fighter, Cleric, Rogue, Wizard].slice(0, n)

test('the maps are whole: every square can be reached, and the edge is solid', () => {
  for (const [i, rows] of MAPS.entries()) {
    expect(new Set(rows.map((r) => r.length)).size).toBe(1)
    expect(rows.length).toBeLessThanOrEqual(HEIGHT)
    expect(rows[0].length).toBeLessThanOrEqual(WIDTH)
    expect(`${rows[0]}${rows.at(-1)}${rows.map((r) => r[0] + r.at(-1)).join('')}`).toMatch(/^#+$/)
    const { floor } = makeLevel(i + 1, 4)
    floor.tiles = floor.tiles.map((t) => (t === 'secret' || t === 'locked' ? 'door' : t))
    const steps = stepsFrom(floor, floor.start)
    floor.tiles.forEach((t, n) => {
      if (t !== 'wall') expect(steps.has(n), `${pointOf(n).x}, ${pointOf(n).y} on level ${i + 1}`).toBe(true)
      // A door stands in a gap in a wall, with room on both sides.
      const p = pointOf(n)
      const solid = NEIGHBORS.slice(0, 4).map(([dx, dy]) => !walkable(floor, p.x + dx, p.y + dy))
      if (t === 'door') expect([[true, false, true, false], [false, true, false, true]]).toContainEqual(solid)
    })
  }
})

test('everyone and everything has a place, for any party', () => {
  setRandomSource(mulberry32(3))
  for (const depth of [1, 2]) for (const size of [1, 2, 3, 4]) for (const stairs of depth > 1 ? [0, 1] : [0]) {
    const { floor, monsters } = makeLevel(depth, size, stairs)
    const squares = [...monsters, ...floor.items].map((p) => at(p.x, p.y))
    expect(new Set(squares).size).toBe(squares.length)
    for (const p of [...monsters, ...floor.items]) expect(walkable(floor, p.x, p.y)).toBe(true)
    for (const m of monsters) {
      expect(MONSTERS[m.kind]).toBeDefined()
      expect(canSee(floor, m, floor.start)).toBe(false)
    }
    if (size > 1) expect(monsters.length).toBeGreaterThan(makeLevel(depth, size - 1, stairs).monsters.length)
    expect(monsters.some((m) => m.last)).toBe(depth === 2)
  }
})

test('each stair leads to its own place below', () => {
  setRandomSource(mulberry32(4))
  const arrivals = [0, 1].map((n) => {
    const game = new Game(party(2), 0, 'fortress')
    const downs = game.floor.tiles.flatMap((t, i) => (t === 'down' ? [pointOf(i)] : []))
    expect(downs.length).toBe(2)
    Object.assign(game.hero, downs[n])
    const mark = MAPS[0][downs[n].y][downs[n].x]
    game.descend()
    expect(game.depth).toBe(2)
    expect(MAPS[1][game.floor.start.y][game.floor.start.x]).toBe(mark)
    return mark
  })
  expect(arrivals.sort()).toEqual(['1', '2'])
})

test('Morgansfort offers a Long Rest and potions, for a tax on what was found', () => {
  setRandomSource(mulberry32(1))
  const game = new Game(party(1), 50, 'fortress')
  expect(game.atShop).toBe(true)
  game.buy('potion')
  game.comeBack()
  expect(game.atShop).toBe(false)
  for (let trip = 0; trip < 10; trip++) {
    game.floor.items.push({ kind: 'gold', amount: 100, x: game.hero.x, y: game.hero.y + 1 })
    game.monsters = []
    const { x, y } = game.hero
    const before = game.gold
    game.move({ x, y: y + 1 })
    expect(game.canGoOut).toBe(false)
    game.move({ x, y })
    game.hero.hp = 1
    game.rests = 3
    game.goOut()
    expect(game.gold).toBe(before + 90)
    expect([game.hero.hp, game.rests]).toEqual([game.hero.maxHp, 0])
    expect(game.canRest || game.canGoOut).toBe(false)
    game.comeBack()
  }
  // Elsewhere there's only the peddler.
  const other = new Game(party(1), 0)
  expect([other.canGoOut, other.atShop]).toEqual([false, true])
})

test('now and then a group has left its room for the way in, but never from the tomb', () => {
  setRandomSource(mulberry32(2))
  let met = 0
  for (let i = 0; i < 240; i++) {
    const game = new Game(party(4), 0, 'fortress')
    game.comeBack()
    if (i % 2) {
      Object.assign(game.hero, pointOf(game.floor.tiles.indexOf('down')))
      game.descend()
    }
    const were = new Map(game.monsters.map((m) => [m.id, at(m.x, m.y)]))
    game.goOut()
    game.comeBack()
    const moved = game.monsters.filter((m) => were.get(m.id) !== at(m.x, m.y))
    expect(game.monsters.length).toBe(were.size)
    expect(new Set([...game.monsters, ...game.party].map((m) => at(m.x, m.y))).size).toBe(were.size + 4)
    for (const m of moved) expect([m.last, m.stays, walkable(game.floor, m.x, m.y)]).toEqual([false, false, true])
    expect(new Set(moved.map((m) => m.group)).size).toBeLessThan(2)
    if (moved.length) {
      met++
      expect(game.inSight.length).toBeGreaterThan(0)
    }
  }
  expect(met).toBeGreaterThan(20)
  expect(met).toBeLessThan(65)
})

test('a group that turns up during a search has walked there from its room', () => {
  for (let i = 0; i < 30; i++) {
    setRandomSource(mulberry32(i))
    const game = new Game(party(3), 0, 'fortress')
    game.comeBack()
    Object.assign(game.hero, pointOf(game.floor.tiles.indexOf('down')))
    game.descend()
    // The dead end south of the crossroads, whose only way in is from the north.
    const [x, y] = [44, 40]
    game.party.forEach((h, n) => Object.assign(h, { x: 43 + (n % 2), y: 43 - Math.floor(n / 2) }))
    game.monsters = game.monsters.filter((m) => m.kind === 'hobgoblin')
    expect(walkable(game.floor, x, y)).toBe(true)
    ;(game as unknown as { come(): void }).come()
    expect(game.monsters.some((m) => game.inSight.includes(m))).toBe(true)
    for (const m of game.monsters) expect(m.y).toBeLessThan(41)
  }
})

/** A party that has set out, alone in the Fortress. */
function empty(n: number, seed = 1): Game {
  setRandomSource(mulberry32(seed))
  const game = new Game(party(n), 0, 'fortress')
  game.comeBack()
  game.monsters = []
  return game
}
const stand = (game: Game, x: number, y: number) => {
  for (const h of game.party) Object.assign(h, { x: 0, y: h.id })
  Object.assign(game.hero, { x, y })
}
/** Every d20 comes up the same. */
const always = (n: number) => setRandomSource(() => (n - 0.5) / 20)

test('nobody has to find a secret door to win', () => {
  for (const [i, starts] of [[0, ['@']], [1, ['1']]] as const) {
    const { floor } = makeLevel(i + 1, 4)
    const goal = i ? 'B' : '1'
    const find = (ch: string) => MAPS[i].flatMap((r, y) => (r.includes(ch) ? [{ x: r.indexOf(ch), y }] : []))[0]
    floor.tiles = floor.tiles.map((t) => (t === 'locked' ? 'door' : t))
    for (const s of starts) expect(stepsFrom(floor, find(s)).has(at(find(goal).x, find(goal).y))).toBe(true)
  }
  for (const [i, doors] of LOCKED.entries()) for (const d of doors) expect(makeLevel(i + 1, 1).floor.tiles[at(d.x, d.y)]).toBe('locked')
})

test('a secret door is a wall until it is searched for', () => {
  const game = empty(2)
  stand(game, 29, 21)
  const door = at(28, 21)
  expect([game.floor.tiles[door], walkable(game.floor, 28, 21)]).toEqual(['secret', false])
  always(5)
  game.search()
  expect(game.floor.tiles[door]).toBe('secret')
  always(19)
  game.search()
  expect(game.floor.tiles[door]).toBe('door')
  expect(game.events.at(-1)!.text).toContain('a secret door')
})

test('a room stops telling of its monsters once they are gone', () => {
  const game = empty(1)
  const kobolds = game.floor.rooms!.find((r) => r.name === 'Kobold Lair')!
  Object.assign(game.hero, pointOf(kobolds.squares[0]))
  expect(game.roomText).toBe(kobolds.text)
  game.monsters = makeLevel(1, 1).monsters.filter((m) => m.kind === 'kobold').map((m) => ({ group: m.group, hp: 5, x: 0, y: 0 }) as Actor)
  expect(game.roomText).toContain(kobolds.who)
})

test('searching turns up what is under the litter', () => {
  const game = empty(1)
  const loot = game.floor.items.find((i) => i.hidden)!
  stand(game, loot.x, loot.y)
  const { gold } = game
  always(19)
  game.search()
  expect(game.gold).toBeGreaterThan(gold)
})

test('a pit drops the leader to level 2, the others follow, and all can come back', () => {
  const game = empty(4)
  game.hero.hp = game.hero.maxHp
  game.levels = {}
  stand(game, 41, 30)
  for (const h of game.party.slice(1)) Object.assign(h, { x: 42 + h.id, y: 30 })
  game.floor.seen.fill(true)
  always(2)
  const hp = game.hero.hp
  game.move({ x: 40, y: 30 })
  expect(game.depth).toBe(2)
  expect(game.hero.hp).toBeLessThan(hp)
  for (const h of game.party) expect(Math.abs(h.x - 22)).toBeLessThan(5)
  game.monsters = []
  game.mode = 'explore'
  // Up by the stairs marked 2, and out by the same ones.
  const up = Number(Object.entries(game.floor.links!).find(([, m]) => m === '2')![0])
  Object.assign(game.hero, pointOf(up))
  game.goUp()
  expect(game.depth).toBe(1)
  expect(MAPS[0][game.hero.y][game.hero.x]).toBe('2')
  expect(game.floor.pits![0].found).toBe(true)
  // Down again, with no more rest.
  game.hero.hp = 1
  game.descend()
  expect([game.depth, game.hero.hp, MAPS[1][game.hero.y][game.hero.x]]).toEqual([2, 1, '2'])
  const back = Game.load(game.save())
  expect(back.levels[1].floor.depth).toBe(1)
})

test('the nimble leap clear of a pit, which can then be crossed or climbed down', () => {
  const game = empty(1)
  stand(game, 41, 30)
  game.floor.seen.fill(true)
  always(20)
  game.move({ x: 40, y: 30 })
  // Clear means clear, and then it's safe to walk on.
  expect([game.depth, onPit(game.floor.pits![0], game.hero), game.floor.pits![0].open]).toEqual([1, false, false])
  game.move({ x: 40, y: 30 })
  expect([game.depth, game.canClimbDown]).toEqual([1, true])
  game.climbDown()
  expect(game.depth).toBe(2)
})

test('a pit opens under everyone on it, and one falling takes all down', () => {
  const game = empty(2)
  const [pit] = game.floor.pits!
  stand(game, 41, 30)
  Object.assign(game.party[1], { x: 40, y: 29 })
  game.floor.seen.fill(true)
  // The leader leaps clear, and the other falls.
  game.hero.character = { ...game.hero.character, abilities: { ...game.hero.character.abilities, dex: 30 } }
  game.party[1].character = { ...game.party[1].character, saves: [], abilities: { ...game.party[1].character.abilities, dex: 1 } }
  const before = game.party.map((h) => h.hp)
  always(10)
  game.move({ x: 40, y: 30 })
  expect(onPit(pit, { x: 40, y: 29 })).toBe(true)
  expect(game.depth).toBe(2)
  expect(game.party[0].hp).toBe(before[0])
  expect(game.party[1].hp).toBeLessThan(before[1])
})

/** A fight in the corridor with a pit in it, between a hero east of it and a monster. */
function across(kind: string, x: number): { game: Game; foe: Actor } {
  const game = empty(1)
  stand(game, 43, 30)
  game.floor.seen.fill(true)
  game.hero.bonusHp = 50
  game.hero.hp = game.hero.maxHp
  const { stats, id, perception } = MONSTERS[kind]
  const foe = Object.assign(new Actor(100, stats, false, { x, y: 30 }), { kind: id, perception, group: 99 })
  game.monsters = [foe]
  always(10)
  game.ambush(foe)
  return { game, foe }
}

test('pits open in fights too, but not for whoever flies or jumps', () => {
  const orc = across('orc', 38)
  always(2)
  const { hp } = orc.foe
  while (orc.game.herosTurn) orc.game.endTurn()
  monsterTurn(orc.game)
  const [pit] = orc.game.floor.pits!
  expect([pit.open, onPit(pit, orc.foe)]).toEqual([true, false])
  expect(orc.foe.hp).toBeLessThan(hp)
  // Nobody can walk over the hole.
  while (!orc.game.herosTurn) orc.game.endTurn()
  expect([...orc.game.moves.keys()].some((i) => onPit(pit, pointOf(i)))).toBe(false)
  for (const kind of ['wolf', 'stirge']) {
    const { game, foe } = across(kind, 38)
    while (game.herosTurn) game.endTurn()
    monsterTurn(game)
    expect([kind, game.floor.pits![0].found, foe.x > 40]).toEqual([kind, false, true])
  }
})

test('chests open to a key, a pick or enough force', () => {
  const game = empty(3)
  const chest = () => game.floor.items.find((i) => i.kind === 'chest' && i.name === 'sturdy chest')
  const at1 = chest()!
  const { gold } = game
  const come = () => (game as unknown as { arrive(a: Actor): boolean }).arrive(game.hero)
  stand(game, at1.x, at1.y)
  for (const h of game.party.slice(1)) Object.assign(h, { x: at1.x, y: at1.y })
  come()
  expect(game.lock?.name).toBe('sturdy chest')
  expect(game.picker?.hero.build.className).toBe('Rogue')
  always(2)
  game.forceLock()
  expect(game.lock?.on.force).toBe(15)
  game.pickLock()
  expect(game.gold).toBe(gold)
  game.keys.push('alcove')
  come()
  expect([game.lock, chest()]).toEqual([null, undefined])
  expect(game.gold).toBeGreaterThan(gold)
})

test('even the weakest hero can break any lock in time', () => {
  const game = empty(1)
  game.hero.character = { ...game.hero.character, abilities: { ...game.hero.character.abilities, str: 3 } }
  stand(game, 34, 35)
  always(2)
  for (let i = 0; i < 6 && game.lock; i++) game.forceLock()
  expect(game.floor.tiles[at(35, 35)]).toBe('open')
})

test('breaking into the weapon room’s chests brings the ghouls out of hiding', () => {
  const game = empty(4)
  Object.assign(game.hero, pointOf(game.floor.tiles.indexOf('down')))
  game.descend()
  game.monsters = game.monsters.filter((m) => m.kind === 'ghoul')
  const chest = game.floor.items.find((i) => i.kind === 'chest' && i.name === 'old chest')!
  stand(game, chest.x, chest.y)
  expect(game.monsters.every((m) => m.lurking)).toBe(true)
  always(20)
  game.forceLock()
  expect([game.mode, game.monsters.every((m) => m.awake && !m.lurking)]).toEqual(['combat', true])
  // They came out by their own doors.
  expect([at(28, 42), at(28, 45)].some((i) => game.floor.tiles[i] === 'open')).toBe(true)
})

test('those lying in wait can’t be seen until they pounce', () => {
  setRandomSource(mulberry32(5))
  const game = new Game(party(1), 0, 'fortress')
  game.comeBack()
  game.monsters = game.monsters.filter((m) => m.kind === 'snake')
  const [snake] = game.monsters
  const free = NEIGHBORS.map(([dx, dy]) => ({ x: snake.x + dx * 3, y: snake.y + dy * 3 })).find((p) => walkable(game.floor, p.x, p.y) && canSee(game.floor, p, snake))!
  const near = NEIGHBORS.map(([dx, dy]) => ({ x: free.x + dx, y: free.y + dy })).find((p) => walkable(game.floor, p.x, p.y) && Math.max(Math.abs(p.x - snake.x), Math.abs(p.y - snake.y)) === 2 && canSee(game.floor, p, snake))!
  stand(game, free.x, free.y)
  game.floor.seen.fill(true)
  expect(game.inSight).toEqual([])
  always(19)
  game.move(near)
  expect(game.mode).toBe('combat')
  expect(game.events.some((e) => e.text.includes('out of hiding'))).toBe(true)
})

test('whole games in the Fortress end, and can be won', { timeout: 300000 }, () => {
  setRandomSource(mulberry32(11))
  let won = 0
  for (let i = 0; i < 12; i++) {
    let game = new Game(party(1 + (i % 4)), 50, 'fortress')
    for (let n = 0; !game.over; n++) {
      if (n > 20000) throw new Error(`game ${i} never ends`)
      if (game.herosTurn) botStep(game)
      else monsterTurn(game)
      if (n % 200 === 0) {
        const text = game.save()
        game = Game.load(text)
        expect(game.save()).toBe(text)
      }
    }
    if (game.mode === 'won') won++
  }
  expect(won).toBeGreaterThan(0)
})
