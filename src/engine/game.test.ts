import { describe, expect, test } from 'vitest'
import { Actor } from './actor'
import { monsterTurn } from './ai'
import { botStep } from './bot'
import {
  BACKGROUNDS, type Build, CLASSES, CLASS_NAMES, FEATS, type FeatId, PRESETS, SPECIES, STANDARD_ARRAY, STYLES, type StyleId,
  problems, spellsOn,
} from './build'
import { ABILITIES, type Ability } from './characters'
import { ARMOR, WEAPONS } from './equipment'
import { FLOORS, HEIGHT, type Tile, WIDTH, at, canSee, makeFloor, pointOf, stepsFrom, walkable } from './floor'
import { Game, type Option } from './game'
import { MONSTERS } from './monsters'
import { mulberry32, random, setRandomSource } from './rng'

const { Fighter, Rogue, Cleric, Wizard } = PRESETS

/** Fix the coming dice: pairs of the number rolled and the sides of the die. */
function rolls(...dice: [number, number][]): void {
  const queue = [...dice]
  setRandomSource(() => {
    const next = queue.shift()
    if (!next) throw new Error('rolled more dice than expected')
    return (next[0] - 0.5) / next[1]
  })
}

/**
 * A room drawn as text: # wall, + door, @ the hero, a monster's letter, or
 * floor. The fight is on, and it's the hero's turn.
 */
function room(build: Build, rows: string[], setup: (game: Game) => void = () => {}, fighting = true): { game: Game; me: Actor; foes: Actor[] } {
  setRandomSource(mulberry32(1))
  const game = new Game(build, 0)
  const tiles = new Array<Tile>(WIDTH * HEIGHT).fill('wall')
  game.monsters = []
  game.floor.items = []
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '#') return
    tiles[at(x + 1, y + 1)] = ch === '+' ? 'door' : ch === '>' ? 'down' : 'floor'
    if (ch === '@') Object.assign(game.hero, { x: x + 1, y: y + 1 })
    const kind = Object.values(MONSTERS).find((m) => m.letter === ch)
    if (!kind) return
    const m = new Actor(100 + game.monsters.length, kind.stats, false, { x: x + 1, y: y + 1 })
    Object.assign(m, { kind: kind.id, xp: kind.xp, perception: kind.perception, shooter: !!kind.shooter, awake: fighting, group: 0, gold: undefined })
    game.monsters.push(m)
  }))
  game.floor.tiles = tiles
  game.floor.seen = tiles.map(() => true)
  if (fighting) Object.assign(game, { mode: 'combat', round: 1, order: [0, ...game.monsters.map((m) => m.id)], turn: 0 })
  setup(game)
  return { game, me: game.hero, foes: game.monsters }
}

const find = (game: Game, foe: Actor | null, id: string, offhand = false): Option => {
  const o = game.options(foe).find((x) =>
    x.kind === 'weapon' ? x.weapon.id === id && x.offhand === offhand : x.kind === 'spell' ? x.spell.id === id : x.kind === id)
  if (!o) throw new Error(`no option ${id}`)
  return o
}
const use = (game: Game, foe: Actor | null, id: string, offhand = false) => game.perform(find(game, foe, id, offhand), foe)
const level = (n: number) => (game: Game) => {
  for (let l = 2; l <= n; l++) (game as unknown as { gainXp(n: number): void }).gainXp(l === 2 ? 300 : 600)
}

describe('floors', () => {
  test('every floor can be crossed, and has what it should', () => {
    setRandomSource(mulberry32(5))
    for (let i = 0; i < 40; i++) {
      const depth = (i % FLOORS) + 1
      const { floor, monsters } = makeFloor(depth)
      const steps = stepsFrom(floor, floor.start)
      for (const m of monsters) expect(steps.has(at(m.x, m.y))).toBe(true)
      for (const item of floor.items) expect(steps.has(at(item.x, item.y))).toBe(true)
      expect(new Set(monsters.map((m) => at(m.x, m.y))).size).toBe(monsters.length)
      expect(monsters.some((m) => canSee(floor, m, floor.start))).toBe(false)
      expect(floor.tiles.filter((t) => t === 'down').length).toBe(depth === FLOORS ? 0 : 1)
      expect(monsters.filter((m) => m.kind === 'ogre').length).toBe(depth === FLOORS ? 1 : 0)
      // The edge is solid, so nobody walks off the map.
      floor.tiles.forEach((t, n) => {
        const p = pointOf(n)
        if (p.x === 0 || p.y === 0 || p.x === WIDTH - 1 || p.y === HEIGHT - 1) expect(t).toBe('wall')
      })
    }
  })

  test('sight works both ways, and stops at walls and closed doors', () => {
    setRandomSource(mulberry32(6))
    const { floor } = makeFloor(1)
    const open = floor.tiles.flatMap((_, i) => (walkable(floor, pointOf(i).x, pointOf(i).y) ? [pointOf(i)] : []))
    for (let i = 0; i < 3000; i++) {
      const [a, b] = [0, 0].map(() => open[Math.floor(random() * open.length)])
      expect(canSee(floor, a, b)).toBe(canSee(floor, b, a))
    }
    const { game, me, foes } = room(Fighter, ['@.+.k'])
    expect(canSee(game.floor, me, foes[0])).toBe(false)
    game.move({ x: 3, y: 1 })
    expect(canSee(game.floor, me, foes[0])).toBe(true)
  })
})

describe('moving', () => {
  test('diagonals cost 5 feet and can’t cut corners', () => {
    const { game } = room(Fighter, ['@#.', '...', '...', '..z'])
    expect(game.moves.get(at(2, 2))!.feet).toBe(10)
    expect(game.moves.get(at(2, 3))!.feet).toBe(10)
  })

  test('leaving reach provokes, unless disengaged, and a safe way is preferred', () => {
    const a = room(Fighter, ['......', '.k@...', '......'])
    expect(a.game.moves.get(at(4, 2))!.risky).toBe(true)
    expect(a.game.moves.get(at(3, 1))!.risky).toBe(false)
    rolls([19, 20], [4, 4])
    a.game.move({ x: 5, y: 2 })
    expect(a.me.hp).toBe(12 - 6)
    expect(a.foes[0].reactionUsed).toBe(true)
    const b = room(Fighter, ['......', '.k@...', '......'])
    b.game.perform({ kind: 'disengage' })
    rolls()
    b.game.move({ x: 6, y: 2 })
    expect(b.me.hp).toBe(12)
  })

  test('nobody passes a creature their own size, but halflings slip by bigger ones', () => {
    expect(room(Fighter, ['@z..']).game.moves.size).toBe(0)
    const { game } = room(Rogue, ['@z..'])
    expect([...game.moves].map(([i, m]) => [pointOf(i).x, m.feet])).toEqual([[3, 15], [4, 20]])
  })
})

describe('fighting', () => {
  test('pack tactics need a friend beside the target', () => {
    const { game, me, foes } = room(Fighter, ['w@w'])
    const bite = { kind: 'weapon', weapon: foes[0].character.weapons[0], thrown: false, offhand: false } as Option
    expect(game.preview(bite, me, foes[0])!.edge).toBe(1)
    foes[1].hp = 0
    expect(game.preview(bite, me, foes[0])!.edge).toBe(0)
  })

  test('shooting is harder beside an enemy, and past another creature', () => {
    const { game, foes } = room(Fighter, ['@.z.z'])
    expect(game.preview(find(game, foes[0], 'javelin'), foes[0])!.chance).toBeCloseTo(0.9) // AC 8
    expect(game.preview(find(game, foes[1], 'javelin'), foes[1])!.chance).toBeCloseTo(0.8) // AC 8 + 2
    const b = room(Fighter, ['z@..z'])
    expect(b.game.preview(find(b.game, b.foes[1], 'javelin'), b.foes[1])!.edge).toBe(-1)
  })

  test('Cleave hits a second enemy, without the ability modifier', () => {
    const { game, foes } = room({ ...Fighter, weapons: { greataxe: 1 }, masteries: ['greataxe'], background: 'criminal', plusTwo: 'dex' }, ['.g.', '@g.'])
    rolls([15, 20], [3, 12], [15, 20], [4, 12])
    use(game, foes[1], 'greataxe')
    expect(foes[1].hp).toBe(7 - 5)
    expect(foes[0].hp).toBe(7 - 4)
  })

  test('skeletons fear hammers, and nothing poisons the dead', () => {
    const { game, foes } = room(Cleric, ['@s'])
    rolls([15, 20], [3, 6])
    use(game, foes[0], 'mace')
    expect(foes[0].hp).toBe(13 - 8)
    const b = room({ ...Wizard, spells: ['poison-spray'] }, ['@.s'])
    expect(b.game.preview(find(b.game, b.foes[0], 'poison-spray'), b.foes[0])!.average).toBe(0)
  })

  test('zombies may stagger on, but not from a critical hit or radiant damage', () => {
    const { game, foes } = room(Fighter, ['@z'])
    foes[0].hp = 5
    rolls([10, 20], [6, 6], [6, 6], [1, 6], [1, 6], [20, 20]) // 15 damage, DC 20
    use(game, foes[0], 'greatsword')
    expect(foes[0].hp).toBe(1)
    const b = room(Cleric, ['@z'])
    b.foes[0].hp = 1
    rolls([1, 8], [1, 20])
    use(b.game, b.foes[0], 'sacred-flame')
    expect(b.foes[0].hp).toBe(0)
  })

  test('area spells catch everyone in the way', () => {
    const { game, me, foes } = room(Wizard, ['.g...', '@gg.g', '.....'])
    const cone = me.character.spells.find((s) => s.id === 'burning-hands')!
    expect(game.caught(me, foes[1], cone).map((m) => m.id)).toEqual([101, 102])
    const cube = me.character.spells.find((s) => s.id === 'thunderwave')!
    expect(game.caught(me, foes[1], cube).map((m) => m.id)).toEqual([100, 101, 102])
    rolls([6, 6], [6, 6], [6, 6], [2, 20], [19, 20])
    use(game, foes[1], 'burning-hands')
    expect(foes[1].hp).toBe(0)
    expect(foes[2].hp).toBe(0)
    expect(foes[0].hp).toBe(7)
    expect(me.slots[0]).toBe(1)
  })

  test('Topple, Vex, Push and poison', () => {
    const t = room({ ...Fighter, weapons: { maul: 1 }, masteries: ['maul'], background: 'criminal', plusTwo: 'con', plusOne: 'dex' }, ['@h..'])
    rolls([18, 20], [1, 6], [1, 6], [5, 20])
    use(t.game, t.foes[0], 'maul')
    expect(t.foes[0].prone).toBe(true)
    const v = room(Rogue, ['@z'])
    rolls([15, 20], [1, 6])
    use(v.game, v.foes[0], 'shortsword')
    expect(v.game.preview(find(v.game, v.foes[0], 'dagger', true), v.foes[0])!.edge).toBe(1)
    const p = room({ ...Fighter, weapons: { warhammer: 1 }, masteries: ['warhammer'], background: 'criminal', plusTwo: 'con', plusOne: 'dex' }, ['@z.#'])
    rolls([15, 20], [1, 10])
    use(p.game, p.foes[0], 'warhammer')
    expect(p.foes[0].x).toBe(3) // stopped by the wall
    const c = room(Fighter, ['@c'])
    c.game.endTurn()
    rolls([18, 20], [1, 4])
    monsterTurn(c.game)
    expect(c.me.poisoned).toBe(true)
    c.game.endTurn()
    expect(c.me.poisoned).toBe(false) // the start of its next turn
  })

  test('Shield stops a hit that beats AC by less than 5', () => {
    const { game, me } = room(Wizard, ['@z'])
    game.endTurn()
    rolls([13, 20]) // 16 against 15
    monsterTurn(game)
    expect(me.hp).toBe(8)
    expect(me.ac).toBe(15) // its own turn has begun again
    expect(me.slots[0]).toBe(1)
  })

  test('relentless orcs stand up once', () => {
    const { game, me } = room(Fighter, ['@O'])
    me.hp = 3
    game.endTurn()
    rolls([15, 20], [1, 8], [1, 8])
    monsterTurn(game)
    expect(me.hp).toBe(1)
    expect(game.over).toBe(false)
    game.endTurn()
    rolls([15, 20], [1, 8], [1, 8])
    monsterTurn(game)
    expect(game.mode).toBe('dead')
    expect(game.killer).toBe('Ogre')
  })
})

describe('later levels', () => {
  test('Action Surge gives another action, but not a magic one', () => {
    const { game, me, foes } = room({ ...Fighter, species: 'tiefling', lineage: 'infernal' }, ['@O'], level(2))
    use(game, foes[0], 'dodge')
    use(game, foes[0], 'actionSurge')
    expect(game.options(foes[0]).some((o) => o.kind === 'spell')).toBe(false)
    expect(game.options(foes[0]).some((o) => o.kind === 'weapon')).toBe(true)
    expect(me.left('actionSurge')).toBe(0)
  })

  test('Champions crit on a 19', () => {
    const { game, foes } = room(Fighter, ['@O'], level(3))
    rolls([19, 20], [1, 6], [1, 6], [1, 6], [1, 6], [1, 6], [1, 6], [1, 6], [1, 6])
    use(game, foes[0], 'greatsword')
    expect(foes[0].hp).toBe(68 - 7)
  })

  test('Steady Aim keeps a rogue still and lets it Sneak Attack', () => {
    const { game, me, foes } = room(Rogue, ['@...O'], level(3))
    use(game, null, 'steadyAim')
    expect(me.movement).toBe(0)
    expect(game.preview(find(game, foes[0], 'shortbow'), foes[0])!.dice).toContain('+ 2d6')
  })

  test('Turn Undead makes them run, until they’re hurt', () => {
    const { game, foes } = room(Cleric, ['@.s.....', '........'], level(2))
    rolls([1, 20])
    use(game, null, 'turn-undead')
    expect(foes[0].turned).toBeGreaterThan(0)
    game.endTurn()
    monsterTurn(game)
    expect(foes[0].x).toBe(8)
    rolls([1, 8], [1, 20])
    use(game, foes[0], 'sacred-flame')
    expect(foes[0].turned).toBe(0)
  })

  test('Aid, Disciple of Life and stronger slots', () => {
    const { game, me } = room(Cleric, ['@..O'], level(3))
    use(game, null, 'aid')
    expect([me.hp, me.maxHp]).toEqual([32, 32])
    me.hp = 1
    me.freeSpells.clear()
    me.slotSpentThisTurn = me.actionUsed = false
    me.slots = [0, 1]
    rolls([1, 8], [1, 8], [1, 8], [1, 8])
    use(game, null, 'cure-wounds') // 4d8 + 3, and 2 + 2 more
    expect(me.hp).toBe(1 + 4 + 3 + 4)
  })

  test('Misty Step teleports past enemies, for a slot', () => {
    const { game, me } = room(Wizard, ['@z....'], (g) => {
      level(3)(g)
      g.mode = 'explore'
      g.learn('misty-step')
      g.mode = 'combat'
    })
    expect(game.moves.size).toBe(0)
    use(game, null, 'misty-step')
    expect(me.jaunting).toBeTruthy()
    rolls()
    game.move({ x: 6, y: 1 })
    expect(me.x).toBe(6)
    expect(me.slots[1]).toBe(1)
    expect(me.actionUsed).toBe(false)
  })

  test('Spiritual Weapon goes on hitting for free', () => {
    const { game, me, foes } = room(Cleric, ['@...O'], (g) => {
      level(3)(g)
      g.mode = 'explore'
      g.learn('spiritual-weapon')
      g.mode = 'combat'
    })
    rolls([15, 20], [4, 8])
    use(game, foes[0], 'spiritual-weapon')
    expect(foes[0].hp).toBe(68 - 7)
    expect(me.slots[1]).toBe(1)
    me.bonusUsed = me.slotSpentThisTurn = false
    rolls([15, 20], [4, 8])
    use(game, foes[0], 'spiritual-weapon')
    expect(me.slots[1]).toBe(1)
  })
})

describe('exploring', () => {
  const far = ['@.........k']
  test('a quiet hero can ambush, and a noisy one is heard', () => {
    const a = room(Rogue, ['@..........k'], undefined, false)
    rolls([15, 20])
    a.game.move({ x: 2, y: 1 })
    expect(a.game.mode).toBe('explore')
    expect(a.game.unaware).toEqual([0])
    rolls([10, 20], [15, 20], [3, 20])
    a.game.ambush(a.foes[0])
    expect(a.game.mode).toBe('combat')
    expect(a.game.actor).toBe(a.me)
    expect(a.game.preview(find(a.game, a.foes[0], 'shortbow'), a.foes[0])!.edge).toBe(1)
    const b = room(Fighter, far, undefined, false)
    rolls([15, 20], [3, 20], [10, 20], [10, 20])
    b.game.move({ x: 2, y: 1 })
    expect(b.game.mode).toBe('combat')
  })

  test('walking up to someone unaware wakes them', () => {
    const { game, me } = room(Rogue, ['@......k'], (g) => {
      Object.assign(g, { met: [0], unaware: [0] })
    }, false)
    game.move({ x: 7, y: 1 })
    expect(game.mode).toBe('combat')
    expect(me.x).toBe(6)
  })

  test('killing the last enemy ends the fight, and thrown weapons come back', () => {
    const { game, me, foes } = room(Fighter, ['@..k'])
    rolls([15, 20], [6, 6], [6, 6])
    use(game, foes[0], 'javelin')
    expect(game.mode).toBe('explore')
    expect(me.carried.get('javelin')).toBe(8)
    expect(game.xp).toBe(25)
    expect(game.kills).toBe(1)
  })

  test('rests', () => {
    const { game, me } = room(Wizard, ['@.>'], undefined, false)
    me.hp = 1
    me.slots = [0, 0]
    rolls([4, 6])
    game.shortRest()
    expect(me.hp).toBe(1 + 6)
    expect(me.slots).toEqual([2, 0]) // one for resting, one by Arcane Recovery
    expect(game.hitDice).toBe(0)
    game.shortRest()
    game.shortRest()
    expect(game.canRest).toBe(false)
    setRandomSource(mulberry32(2))
    game.move({ x: 3, y: 1 })
    game.descend()
    expect(game.depth).toBe(2)
    expect(me.hp).toBe(8)
    expect(game.hitDice).toBe(1)
    expect(game.canRest).toBe(true)
  })

  test('finding things', () => {
    const { game, me } = room(Rogue, ['@....'], (g) => {
      g.floor.items = [{ x: 2, y: 1, kind: 'gold', amount: 9 }, { x: 3, y: 1, kind: 'armor' }, { x: 4, y: 1, kind: 'weapon' }, { x: 5, y: 1, kind: 'potion' }]
    }, false)
    game.move({ x: 5, y: 1 })
    expect(game.gold).toBe(9)
    expect(me.ac).toBe(15) // studded leather
    expect(Object.values(game.magic)).toEqual([1])
    expect(game.potions.potion).toBe(3)
    expect(game.floor.items).toEqual([])
  })

  test('an ogre’s death wins the game', () => {
    const { game, foes } = room(Fighter, ['@O'])
    foes[0].hp = 1
    setRandomSource(mulberry32(3))
    while (!game.over && game.herosTurn) {
      game.hero.actionUsed = false
      use(game, foes[0], 'greatsword')
    }
    expect(game.mode).toBe('won')
  })
})

// ---- characters nobody thought of ----

const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]
const some = <T>(from: readonly T[], most: number): T[] => [...from].sort(() => random() - 0.5).slice(0, most)

function randomBuild(): Build {
  for (;;) {
    const className = pick(CLASS_NAMES)
    const cls = CLASSES[className]
    const species = pick(Object.keys(SPECIES))
    const background = pick(Object.keys(BACKGROUNDS))
    const humanFeat = species === 'human' ? pick(Object.keys(FEATS) as FeatId[]) : null
    const raise = some(BACKGROUNDS[background].abilities, 2)
    const known = (f: FeatId | null) => {
      const list = f && FEATS[f].list
      return list ? [...some(spellsOn(list).filter((s) => !s.level), 2), ...some(spellsOn(list).filter((s) => s.level === 1), 1)].map((s) => s.id) : []
    }
    const weapons = some(WEAPONS.filter(cls.wields), 3)
    const own = cls.spells ? spellsOn(cls.spells.list) : []
    const b: Build = {
      id: 'x', name: 'Test', className, species, background, humanFeat,
      lineage: SPECIES[species].lineages ? pick(Object.keys(SPECIES[species].lineages!)) : null,
      scores: Object.fromEntries(some(STANDARD_ARRAY, 6).map((n, i) => [ABILITIES[i], n])) as Record<Ability, number>,
      plusTwo: raise[0], plusOne: raise[1],
      style: className === 'Fighter' ? pick(Object.keys(STYLES) as StyleId[]) : null,
      armor: pick([null, ...ARMOR.map((a) => a.id)]), shield: random() < 0.3,
      weapons: Object.fromEntries(weapons.map((w) => [w.id, 1 + Math.floor(random() * 3)])),
      masteries: some(weapons.map((w) => w.id), cls.masteries),
      spells: [...some(own.filter((s) => !s.level), 3), ...some(own.filter((s) => s.level === 1), 4)].map((s) => s.id),
      featSpells: known(BACKGROUNDS[background].feat), humanSpells: known(humanFeat),
      elfCantrip: pick(spellsOn('Wizard').filter((s) => !s.level)).id,
    }
    if (problems(b).length === 0) return b
  }
}

/** Plain comparisons, since this runs after every step of every game. */
function check(game: Game): void {
  const all = [game.hero, ...game.alive]
  const wrong = (what: string) => {
    throw new Error(`${what} on floor ${game.depth}: ${game.events.at(-1)?.text}`)
  }
  if (new Set(all.map((a) => at(a.x, a.y))).size !== all.length) wrong('Two in one square')
  for (const a of all) {
    if (!walkable(game.floor, a.x, a.y)) wrong(`${a.name} in a wall`)
    if (!(a.hp >= 0 && a.hp <= a.maxHp)) wrong(`${a.name} at ${a.hp} HP`)
    if ([...a.uses.values(), ...a.carried.values(), ...a.slots, game.gold, game.hitDice].some((n) => !(n >= 0))) wrong(`${a.name} overspent`)
  }
}

test('whole games with random heroes always end', { timeout: 120000 }, () => {
  setRandomSource(mulberry32(21))
  for (let i = 0; i < 30; i++) {
    let game = new Game(randomBuild(), 50)
    for (let n = 0; !game.over; n++) {
      if (n > 6000) throw new Error(`game ${i} never ends`)
      if (game.herosTurn) botStep(game)
      else monsterTurn(game)
      if (!game.over) check(game)
      // Saving and loading makes no difference.
      if (n % 50 === 0) {
        const text = game.save()
        game = Game.load(text)
        expect(game.save()).toBe(text)
      }
    }
  }
})

test('a hero who tries everything at random breaks nothing', { timeout: 120000 }, () => {
  setRandomSource(mulberry32(22))
  const used = new Set<string>()
  for (let i = 0; i < 100; i++) {
    const game = new Game(randomBuild(), 200)
    if (i % 2) level(3)(game)
    while (game.learnable.length) game.learn(pick(game.learnable).id)
    const h = game.hero
    for (let n = 0; n < 250 && !game.over; n++) {
      // Not dying lets it try more.
      h.hp = Math.max(h.hp, Math.ceil(h.maxHp / 2))
      if (!game.herosTurn) monsterTurn(game)
      else if (game.mode === 'combat') {
        const target = game.inSight.length ? pick(game.inSight) : null
        const options = game.options(target)
        const moves = [...game.moves.keys()]
        if (options.length && random() < 0.6) {
          const o = pick(options)
          used.add(o.kind === 'spell' ? o.spell.id : o.kind)
          game.preview(o, target)
          game.perform(o, target)
        } else if (moves.length && random() < 0.6) game.move(pointOf(pick(moves)))
        else game.endTurn()
      } else if (game.learnable.length) game.learn(pick(game.learnable).id)
      else if (game.atStairs) game.descend()
      else {
        const prey = game.inSight.find((m) => !m.awake)
        const to = game.frontier ?? game.stairs
        if (prey) game.ambush(prey)
        else if (to) game.move(to)
      }
      if (!game.over) check(game)
    }
  }
  // Turn Undead needs undead about, so it has only its own test above.
  const expected = [
    'jaunt', 'scorching-ray', 'shatter', 'spiritual-weapon', 'breath-weapon', 'divine-spark', 'aid', 'bless',
    'steadyAim', 'actionSurge', 'cunningDash', 'secondWind', 'potion', 'adrenalineRush',
  ]
  expect(expected.filter((id) => !used.has(id))).toEqual([])
})
