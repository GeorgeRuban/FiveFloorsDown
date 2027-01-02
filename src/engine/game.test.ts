import { describe, expect, test } from 'vitest'
import { Actor, type Hero } from './actor'
import { monsterTurn } from './ai'
import { botStep } from './bot'
import { companionStep } from './companion'
import {
  BACKGROUNDS, type Build, CLASSES, CLASS_NAMES, FEATS, type FeatId, PRESETS, SPECIES, STANDARD_ARRAY, STYLES, type StyleId,
  problems, spellsOn,
} from './build'
import { ABILITIES, type Ability } from './characters'
import { ARMOR, WEAPONS } from './equipment'
import type { Option } from './fight'
import { FLOORS, SIZE, makeFloor } from './floor'
import { Game } from './game'
import { HEIGHT, type Tile, WIDTH, at, canSee, pointOf, stepsFrom, walkable } from './grid'
import { MONSTERS } from './monsters'
import { mulberry32, random, setRandomSource } from './rng'

const { Fighter, Rogue, Cleric, Wizard, Barbarian, Paladin } = PRESETS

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
 * A room drawn as text: # wall, + door, @ the hero, 2 to 4 companions, a
 * monster's letter, or floor. The fight is on, and it's the hero's turn.
 */
function room(build: Build | Build[], rows: string[], setup: (game: Game) => void = () => {}, fighting = true): { game: Game; me: Hero; foes: Actor[] } {
  setRandomSource(mulberry32(1))
  const builds = [build].flat()
  const game = new Game(builds, 0)
  const tiles = new Array<Tile>(WIDTH * HEIGHT).fill('wall')
  game.monsters = []
  game.floor.items = []
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '#') return
    tiles[at(x + 1, y + 1)] = ch === '+' ? 'door' : ch === '>' ? 'down' : 'floor'
    const n = '@234'.indexOf(ch)
    if (n >= 0) Object.assign(game.party[n], { x: x + 1, y: y + 1 })
    const kind = Object.values(MONSTERS).find((m) => m.letter === ch)
    if (!kind) return
    const m = new Actor(100 + game.monsters.length, kind.stats, false, { x: x + 1, y: y + 1 })
    Object.assign(m, { kind: kind.id, xp: kind.xp, perception: kind.perception, shooter: !!kind.shooter, awake: fighting, group: 0, gold: undefined, last: kind.id === 'ogre' })
    game.monsters.push(m)
  }))
  game.floor.tiles = tiles
  game.floor.seen = tiles.map(() => true)
  if (fighting) Object.assign(game, { mode: 'combat', round: 1, order: [...builds.map((_, i) => i), ...game.monsters.map((m) => m.id)], turn: 0 })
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
const gainXp = (game: Game, xp: number) => (game as unknown as { gainXp(n: number): void }).gainXp(xp)
const level = (n: number) => (game: Game) => {
  for (let l = 2; l <= n; l++) gainXp(game, (l === 2 ? 300 : 600) * game.living.length)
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

  test('the log says how someone got through an enemy’s space', () => {
    const last = (g: Game) => g.events.at(-1)!.text
    const a = room(Fighter, ['.@r'])
    a.game.endTurn()
    rolls()
    a.game.move({ x: 1, y: 1 }) // the rat's move
    expect(a.foes[0].x).toBe(1)
    expect(last(a.game)).toBe('Rat moves 15 ft, darting past Grusha Ironjaw, too small to block')
    const b = room(Fighter, ['@r.'])
    b.game.move({ x: 3, y: 1 })
    expect(last(b.game)).toBe('Grusha Ironjaw moves 10 ft, stepping over Rat')
    const c = room(Rogue, ['@z.'])
    c.game.move({ x: 3, y: 1 })
    expect(last(c.game)).toBe('Pip Quickthistle moves 15 ft, slipping past Zombie by Halfling Nimbleness')
    const d = room(Fighter, ['@k.'])
    expect(d.game.moves.size).toBe(0)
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

  test('previews say why the odds are what they are', () => {
    const why = (rows: string[], setup?: (g: Game) => void) => {
      const { game, foes } = room([Rogue, Fighter], rows, setup)
      const p = game.preview(find(game, foes[0], 'dagger'), foes[0])!
      return [p.why, p.cover]
    }
    expect(why(['@..z..2'])).toEqual(['', 0])
    expect(why(['@.2...z'])).toEqual(['Disadvantage: beyond 20 ft', 2])
    expect(why(['z@..z.2'], (g) => g.monsters.reverse())).toEqual(['Disadvantage: enemy beside you', 0])
    expect(why(['@.....z', '......2'], (g) => {
      g.party[0].hidden = true
    })).toEqual(['Advantage (unseen) and Disadvantage (beyond 20 ft) cancel out', 0])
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
    expect(game.caught(me, foes[1], cone).map((m) => m.id)).toEqual([100, 101, 102])
    const cube = me.character.spells.find((s) => s.id === 'thunderwave')!
    expect(game.caught(me, foes[1], cube).map((m) => m.id)).toEqual([100, 101, 102])
    rolls([6, 6], [6, 6], [6, 6], [2, 20], [2, 20], [19, 20])
    use(game, foes[1], 'burning-hands')
    expect(foes[1].hp).toBe(0)
    expect(foes[2].hp).toBe(0)
    expect(foes[0].hp).toBe(0)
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

  /** Without Savage Attacker, which rolls damage twice. */
  const plain = (game: Game) => {
    game.hero.character.savageAttacker = false
  }

  test('a Rage halves blows and adds to them, and lasts while it’s kept up', () => {
    const { game, me, foes: [ogre] } = room(Barbarian, ['.@O.'], plain)
    use(game, null, 'rage')
    expect(me.left('rage')).toBe(1)
    const boons = me.uses.get('giant')
    me.uses.set('giant', 0)
    ogre.hp = 60
    rolls([10, 20], [6, 12])
    use(game, ogre, 'greataxe')
    expect(ogre.hp).toBe(60 - 6 - 3 - 2)
    me.uses.set('giant', boons!)
    game.endTurn()
    expect(me.raging).toBe(1)
    // An idle Bonus Action keeps it going, but one spent otherwise doesn't.
    game.turn = 0
    me.bonusUsed = false
    game.endTurn()
    expect(me.raging).toBe(1)
    game.turn = 0
    me.bonusUsed = true
    game.endTurn()
    expect(me.raging).toBe(0)
  })

  test('a Rage resists weapons but not fire, and allows no spells', () => {
    const { game, me, foes: [ogre] } = room({ ...Barbarian, background: 'sage', plusTwo: 'con', plusOne: 'int', featSpells: ['fire-bolt', 'ray-of-frost', 'magic-missile'] }, ['.@O.'])
    me.uses.set('giant', 0)
    expect(game.options(ogre).some((o) => o.kind === 'spell')).toBe(true)
    use(game, null, 'rage')
    expect(game.options(ogre).some((o) => o.kind === 'spell')).toBe(false)
    const hurt = (type: string) => {
      me.hp = me.maxHp
      ;(game as unknown as { damage(a: Actor, b: Actor, p: { amount: number; type: string }[], how: string): void }).damage(ogre, me, [{ amount: 8, type }], 'x')
      return me.maxHp - me.hp
    }
    expect([hurt('bludgeoning'), hurt('fire')]).toEqual([4, 8])
  })

  test('Reckless Attack cuts both ways, and brings on a Frenzy', () => {
    const { game, me, foes: [ogre] } = room(Barbarian, ['.@O.'], level(3))
    plain(game)
    me.uses.set('giant', 0)
    use(game, null, 'rage')
    use(game, null, 'reckless')
    expect(me.actionUsed).toBe(false)
    const axe = find(game, ogre, 'greataxe')
    expect(game.preview(axe, ogre)!.why).toMatch(/reckless/)
    ogre.hp = 60
    rolls([3, 20], [15, 20], [6, 12], [4, 6], [5, 6])
    game.perform(axe, ogre)
    expect(ogre.hp).toBe(60 - 6 - 3 - 2 - 9)
    const club = ogre.character.weapons.find((w) => w.melee)!
    expect(game.preview({ kind: 'weapon', weapon: club, twoHanded: false, thrown: false, offhand: false } as Option, me, ogre)!.edge).toBe(1)
    game.endTurn()
    expect(me.reckless).toBe(true)
    game.endTurn()
    expect(me.reckless).toBe(false)
  })

  test('smites follow a melee hit, doubled for a critical one, and more against the dead', () => {
    const { game, me, foes: [ogre] } = room(Paladin, ['.@O.'], level(2))
    plain(game)
    expect(() => find(game, ogre, 'divine-smite')).toThrow()
    ogre.hp = 60
    rolls([20, 20], [1, 8], [1, 8])
    use(game, ogre, 'longsword')
    expect(ogre.hp).toBe(60 - 2 - 3)
    rolls([8, 8], [8, 8], [8, 8], [8, 8])
    use(game, ogre, 'divine-smite')
    expect(ogre.hp).toBe(60 - 5 - 32)
    // The first is free each day.
    expect(me.slots[0]).toBe(2)
    expect(() => find(game, ogre, 'searing-smite')).toThrow()
    const other = room(Paladin, ['.@z.'], level(2))
    plain(other.game)
    other.foes[0].hp = 60
    rolls([15, 20], [1, 8])
    use(other.game, other.foes[0], 'longsword')
    expect(other.game.preview(find(other.game, other.foes[0], 'divine-smite'), other.foes[0])!.dice).toBe('3d8')
  })

  test('a Searing Smite burns until a save', () => {
    const { game, me, foes: [ogre] } = room(Paladin, ['.@O.'], plain)
    ogre.hp = 60
    rolls([15, 20], [1, 8], [6, 6])
    use(game, ogre, 'longsword')
    use(game, ogre, 'searing-smite')
    expect(me.slots[0]).toBe(1)
    expect(ogre.hp).toBe(60 - 4 - 6)
    rolls([5, 6], [2, 20])
    game.endTurn()
    expect(ogre.hp).toBe(60 - 10 - 5)
    expect(ogre.burning).not.toBeNull()
    game.turn = 0
    rolls([1, 6], [19, 20])
    game.endTurn()
    expect(ogre.burning).toBeNull()
  })

  test('Lay on Hands heals from a pool, and Heroism and Sacred Weapon help', () => {
    const { game, me, foes: [ogre] } = room([Paladin, Fighter], ['.@2O.'], level(3))
    const friend = game.party[1]
    friend.hp = 10
    game.perform(game.options(null, friend).find((o) => o.kind === 'layOnHands')!, null, friend)
    expect(friend.hp).toBe(Math.min(friend.maxHp, 25))
    expect(me.left('hands')).toBe(15 - (friend.hp - 10))
    use(game, null, 'heroism')
    expect(me.concentration).toBe('heroism')
    me.actionUsed = false
    me.x = ogre.x + 1
    const before = game.preview(find(game, ogre, 'longsword'), ogre)!.chance
    use(game, null, 'sacredWeapon')
    expect(game.preview(find(game, ogre, 'longsword'), ogre)!.chance).toBeCloseTo(before + 0.1)
    expect(me.left('channel')).toBe(1)
  })

  test('an oath’s own spells don’t use up choices', () => {
    const { me } = room({ ...Paladin, spells: ['divine-smite', 'heroism'] }, ['@'], level(2), false)
    expect(me.newSpells).toBe(2)
    expect(room(Paladin, ['@'], level(2), false).me.newSpells).toBe(1)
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

  test('someone unaware in the only way on is named, but not if there is another way or nothing beyond', () => {
    const unseen = (x: number, y: number) => (g: Game) => {
      Object.assign(g, { met: [0], unaware: [0] })
      g.floor.seen[at(x, y)] = false
    }
    const a = room(Fighter, ['@.............k...'], unseen(19, 1), false)
    expect(a.game.frontier).toBeNull()
    expect(a.game.blockage!.by).toBe(a.foes[0])
    expect(a.game.blockage!.path.at(-1)).toEqual({ x: 14, y: 1 })
    // One who could be walked around isn't blamed.
    const b = room(Fighter, ['####k#####', '@........k...', '####.#####'], unseen(14, 2), false)
    expect(b.game.blockage!.by).toBe(b.foes[1])
    const c = room(Fighter, ['@.............k...', '.#################'], unseen(1, 3), false)
    expect(c.game.frontier).toEqual({ x: 1, y: 2 })
    expect(c.game.blockage).toBeNull()
    expect(room(Fighter, ['@.............k...'], undefined, false).game.blockage).toBeNull()
  })

  test('rests', () => {
    const { game, me } = room(Wizard, ['@.>'], undefined, false)
    me.hp = 1
    me.slots = [0, 0]
    rolls([4, 6])
    game.shortRest()
    expect(me.hp).toBe(1 + 6)
    expect(me.slots).toEqual([2, 0]) // one for resting, one by Arcane Recovery
    expect(me.hitDice).toBe(0)
    game.shortRest()
    game.shortRest()
    expect(game.canRest).toBe(false)
    setRandomSource(mulberry32(2))
    game.move({ x: 3, y: 1 })
    game.descend()
    expect(game.depth).toBe(2)
    expect(me.hp).toBe(8)
    expect(me.hitDice).toBe(1)
    expect(game.canRest).toBe(true)
  })

  test('finding things', () => {
    const { game, me } = room(Rogue, ['@....'], (g) => {
      g.floor.items = [{ x: 2, y: 1, kind: 'gold', amount: 9 }, { x: 3, y: 1, kind: 'armor' }, { x: 4, y: 1, kind: 'weapon' }, { x: 5, y: 1, kind: 'potion' }]
    }, false)
    game.move({ x: 5, y: 1 })
    expect(game.gold).toBe(9)
    expect(me.ac).toBe(15) // studded leather
    expect(Object.values(me.magic)).toEqual([1])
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

describe('a party', () => {
  const mage = { ...Wizard, spells: [...Wizard.spells, 'burning-hands'] }

  test('XP is shared, and everyone gains the level', () => {
    const { game } = room([Fighter, Rogue], ['@2.k'])
    gainXp(game, 300)
    expect(game.xp).toBe(150)
    expect(game.level).toBe(1)
    gainXp(game, 300)
    expect(game.living.map((h) => h.character.level)).toEqual([2, 2])
    expect(game.living.map((h) => h.hitDice)).toEqual([2, 2])
  })

  test('followers keep up, and change places in a corridor', () => {
    const { game } = room([Fighter, Rogue, Cleric], ['32@.......'], undefined, false)
    game.move({ x: 8, y: 1 })
    expect(game.party.map((h) => h.x)).toEqual([8, 7, 6])
    game.move({ x: 7, y: 1 })
    expect(game.party[0].x).toBe(7)
    expect(game.party.map((h) => h.x).sort()).toEqual([6, 7, 8])
    game.lead(2)
    game.move({ x: 1, y: 1 })
    expect(game.hero.name).toBe(Cleric.name)
    expect(game.party.map((h) => h.x)).toEqual([2, 3, 1])
  })

  test('the clumsiest is heard', () => {
    const { game } = room([Rogue, Fighter], ['@2.........k'], undefined, false)
    // The rogue rolls well; the fighter in chain mail doesn't. Then Initiative: the orc's lone die, and so on.
    rolls([20, 20], [15, 20], [3, 20], [10, 20], [10, 20], [10, 20], [10, 20])
    game.move({ x: 3, y: 1 })
    expect(game.mode).toBe('combat')
    expect(game.events.some((e) => e.text.includes(`${Fighter.name}’s Stealth`))).toBe(true)
  })

  test('companions can be healed, from as far as each way reaches', () => {
    const { game } = room([Cleric, Fighter], ['@.2..O'], (g) => {
      g.party[1].hp = 2
    })
    const friend = game.party[1]
    const able = (f: Actor) => game.options(null, f).map((o) => (o.kind === 'spell' ? o.spell.id : o.kind))
    expect(able(friend)).not.toContain('cure-wounds')
    expect(able(friend)).not.toContain('potion')
    game.move({ x: 2, y: 1 })
    rolls([2, 4], [2, 4])
    game.perform({ kind: 'potion' }, null, friend)
    expect(friend.hp).toBe(2 + 6)
    expect(game.potions.potion).toBe(3)
    rolls([1, 8], [1, 8])
    game.perform(game.options(null, friend).find((o) => o.kind === 'spell' && o.spell.id === 'cure-wounds')!, null, friend)
    expect(friend.hp).toBeGreaterThan(8)
  })

  test('Bless covers three, until its caster loses Concentration', () => {
    const { game, me } = room([{ ...Cleric, spells: [...Cleric.spells.slice(0, 3), 'bless'] }, Fighter, Rogue, Wizard], ['@2..4', 'O3...'])
    use(game, null, 'bless')
    expect(game.party.map((h) => h.blessed)).toEqual([true, true, true, false])
    me.hp = 1
    for (let i = 0; i < 4; i++) game.endTurn()
    rolls([19, 20], [8, 8], [8, 8])
    game.perform(game.options(me).find((o) => o.kind === 'weapon')!, me)
    expect(me.hp).toBe(0)
    expect(game.party.map((h) => h.blessed)).toEqual([false, false, false, false])
    expect(game.mode).toBe('combat')
  })

  test('a companion beside the target lets a rogue Sneak Attack', () => {
    const dice = (rows: string[]) => {
      const { game, foes } = room([Rogue, Fighter], rows)
      return game.preview(find(game, foes[0], 'shortbow'), foes[0])!.dice
    }
    expect(dice(['@...z2'])).toMatch(/\+ 1d6$/)
    expect(dice(['@...z.2'])).not.toMatch(/\+ 1d6$/)
  })

  test('area spells catch friends too', () => {
    const { game, foes } = room([mage, Fighter], ['...', '@g2', '...'])
    const o = find(game, foes[0], 'burning-hands')
    expect(game.preview(o, foes[0])).toMatchObject({ targets: 1, friends: 1 })
    rolls([1, 6], [1, 6], [1, 6], [1, 20], [1, 20])
    game.perform(o, foes[0])
    expect(game.party[1].hp).toBe(12 - 3)
    expect(foes[0].hp).toBe(7 - 3)
  })

  test('Adrenaline Rush says what it does for Temporary HP, which don’t add up', () => {
    for (const [before, after, words] of [[0, 2, 'Dash, 2 Temporary HP'], [1, 2, 'Dash, back up to 2 Temporary HP'], [2, 2, 'Dash, keeps 2 Temporary HP'], [5, 5, 'Dash, keeps 5 Temporary HP']] as const) {
      const { game, me } = room(Fighter, ['@....o'])
      me.tempHp = before
      game.perform(find(game, null, 'adrenalineRush'), null)
      expect(me.tempHp).toBe(after)
      expect(game.events.at(-1)!.text).toBe(`Grusha Ironjaw uses Adrenaline Rush: ${words}`)
    }
  })

  test('shots and spells say what they look like', () => {
    const flash = (b: Build, id: string, rows: string[], roll: number) => {
      const { game, foes } = room(b, rows)
      foes[0].character.ac = roll > 10 ? 0 : 30
      setRandomSource(() => (roll - 0.5) / 20)
      game.perform(find(game, foes[0], id), foes[0])
      return game.events.find((e) => e.flash && e.hero)?.flash
    }
    expect(flash({ ...Rogue }, 'shortbow', ['@...o'], 15)).toMatchObject({ kind: 'shot', hit: true, from: { x: 1 }, to: { x: 5 } })
    expect(flash({ ...Rogue }, 'shortbow', ['@...o'], 2)).toMatchObject({ kind: 'shot', hit: false })
    expect(flash({ ...Wizard, spells: ['ray-of-frost'] }, 'ray-of-frost', ['@...o'], 15)).toMatchObject({ kind: 'ray', type: 'cold' })
    expect(flash(Wizard, 'burning-hands', ['@.o'], 15)).toMatchObject({ kind: 'cone', type: 'fire', size: 3, angle: 0 })
    expect(flash(Fighter, 'greatsword', ['@o'], 15)).toBeUndefined()
  })

  test('a cone is turned to spare friends and catch more enemies', () => {
    // A Fighter beside one ape, and another ape a little way off.
    const { game, foes } = room([mage, Fighter], ['2a.a', '....', '..@.'])
    for (const ape of foes) {
      for (const id of ['burning-hands', 'thunderwave']) expect(game.preview(find(game, ape, id), ape)).toMatchObject({ targets: 2, friends: 0 })
    }
  })

  test('Shatter catches whoever is within 10 feet of its target, on either side', () => {
    const { game, foes } = room([Wizard, Fighter, Cleric], ['@....g.g2', '........3', '.....g..g'], (g) => {
      level(3)(g)
      g.mode = 'explore'
      g.learn('shatter')
      g.mode = 'combat'
    })
    const { spell } = find(game, foes[0], 'shatter') as Option & { kind: 'spell' }
    expect(game.caught(game.hero, foes[1], spell).map((a) => a.id)).toEqual([1, 2, 100, 101, 103])
  })

  test('the fallen make Death Saving Throws and can be brought back', () => {
    const { game, me } = room([Fighter, Cleric], ['@.2.O'], (g) => {
      g.party[0].hp = 0
      g.turn = 2
    })
    expect(game.enemiesOf(game.monsters[0])).toEqual([game.party[1]])
    rolls([9, 20])
    game.endTurn()
    expect(me.failures).toBe(1)
    expect(game.actor).toBe(game.party[1])
    rolls([1, 4], [1, 4])
    game.perform(game.options(null, me).find((o) => o.kind === 'spell' && o.spell.id === 'healing-word')!, null, me)
    expect(me.hp).toBeGreaterThan(0)
    expect(me.failures).toBe(0)
  })

  test('a computer companion spares friends, and gets the fallen up first', () => {
    const burn = room([mage, Fighter], ['..2', '@g.', '...'])
    companionStep(burn.game)
    expect(burn.game.party[1].hp).toBe(12)
    const { game, me } = room([Cleric, Fighter], ['@....2', '.....k'], (g) => {
      g.party[1].hp = 0
      g.party[0].freeSpells.clear()
      g.party[0].slots = [0, 0]
    })
    companionStep(game)
    expect(me.x).toBe(5) // to the fallen, with a potion
    companionStep(game)
    expect(game.party[1].hp).toBeGreaterThan(0)
  })

  test('a computer companion ends its turn, whatever has been done already', () => {
    for (const build of [Fighter, Rogue, Cleric, Wizard]) {
      const { game } = room([build, Fighter], ['@...z', '2...k'])
      game.perform({ kind: 'dash' })
      const { round, turn } = game
      for (let i = 0; i < 20 && game.turn === turn && game.round === round; i++) companionStep(game)
      expect(game.turn).not.toBe(turn)
    }
  })

  test('Spare the Dying steadies someone from 15 feet away, without a roll', () => {
    const { game } = room([Cleric, Fighter], ['@..2..k'], (g) => {
      g.party[1].hp = 0
    })
    rolls()
    const o = game.options(null, game.party[1]).find((x) => x.kind === 'spell' && x.spell.id === 'spare-the-dying')!
    game.perform(o, null, game.party[1])
    expect(game.party[1].stable).toBe(true)
  })

  test('Resistance takes 1d4 off one type of damage, once a turn', () => {
    const { game } = room([Cleric, Fighter], ['@2k'])
    const friend = game.party[1]
    const ids = game.options(null, friend).flatMap((o) => (o.kind === 'spell' && o.spell.kind === 'concentration' ? [o.spell.id] : []))
    expect(ids).toEqual(['resistance-piercing', 'shield-of-faith']) // a kobold's dagger
    game.perform(game.options(null, friend).find((o) => o.kind === 'spell' && o.spell.id === 'resistance-piercing')!, null, friend)
    game.endTurn()
    game.endTurn()
    rolls([19, 20], [4, 4], [3, 4])
    monsterTurn(game)
    expect(friend.hp).toBe(12 - 6 + 3)
  })

  test('three failures kill, and the others fight on', () => {
    const { game, me } = room([Fighter, Cleric], ['@.2.O'], (g) => {
      Object.assign(g.party[0], { hp: 0, failures: 1 })
      g.turn = 2
    })
    rolls([1, 20])
    game.endTurn()
    expect(me.dead).toBe(true)
    expect(game.mode).toBe('combat')
    expect(game.order).toEqual([1, 100])
    expect(game.actor).toBe(game.party[1])
    expect(game.occupant(1, 1)).toBe(undefined)
  })

  test('first aid steadies the dying, and they come round after the fight', () => {
    const { game, me } = room([Cleric, Fighter], ['@2.r'], (g) => {
      g.party[1].hp = 0
      g.monsters[0].hp = 1
    })
    rolls([15, 20])
    game.perform({ kind: 'firstAid' }, null, game.party[1])
    expect(game.party[1].stable).toBe(true)
    me.actionUsed = false
    rolls([1, 8], [1, 20])
    use(game, game.monsters[0], 'sacred-flame')
    expect(game.mode).toBe('explore')
    expect(game.party[1].hp).toBe(1)
  })

  test('the game ends when nobody is left standing', () => {
    const { game } = room([Fighter, { ...Cleric, species: 'human' }], ['@.2O'], (g) => {
      g.party[0].hp = 0
      g.party[1].hp = 1
      g.party[1].relentlessLeft = false
      g.turn = 2
    })
    rolls([19, 20], [8, 8], [8, 8])
    monsterTurn(game)
    expect(game.mode).toBe('dead')
    expect(game.killer).toBe('Ogre')
  })

  test('bigger parties meet more', () => {
    setRandomSource(mulberry32(9))
    const xp = [1, 2, 3, 4].map((size) => {
      let sum = 0
      for (let i = 0; i < 40; i++) {
        const { floor, monsters } = makeFloor(1 + (i % 4), size)
        sum += monsters.reduce((n, m) => n + MONSTERS[m.kind].xp, 0)
        expect(new Set(monsters.map((m) => at(m.x, m.y))).size).toBe(monsters.length)
        expect(floor.items.filter((x) => x.kind === 'potion').length).toBe(size + 1)
      }
      return sum
    })
    for (const n of [2, 3, 4]) expect(xp[n - 1] / xp[0] / n).toBeGreaterThan(0.95)
    for (const n of [2, 3, 4]) expect(xp[n - 1] / xp[0] / n).toBeLessThan(1.4)
  })

  test('an Orc charges as a Bonus Action, and still attacks', () => {
    const { game, me, foes } = room(Fighter, ['@...........o'], (g) => {
      g.turn = 1
    })
    rolls([19, 20], [12, 12])
    monsterTurn(game)
    expect(Math.abs(foes[0].x - me.x)).toBe(1)
    expect(foes[0].bonusUsed).toBe(true)
    expect(me.hp).toBeLessThan(me.maxHp)
  })

  test('a Stirge holds on, drains, and goes where its victim goes', () => {
    const { game, me, foes } = room(Fighter, ['@t......'])
    const [stirge] = foes
    rolls([5, 20], [6, 6])
    game.endTurn()
    setRandomSource(mulberry32(1))
    stirge.attached = me.id
    expect(game.options(stirge).some((o) => o.kind === 'detach')).toBe(true)
    game.order = [me.id, stirge.id]
    game.turn = 0
    me.refresh()
    // No Opportunity Attack: it comes along.
    game.move({ x: 6, y: 1 })
    expect(Math.abs(stirge.x - me.x)).toBeLessThan(2)
    const hp = me.hp
    rolls([3, 4], [2, 4])
    game.endTurn()
    expect(me.hp).toBe(hp - 5)
    expect(game.options(me).some((o) => o.kind === 'weapon')).toBe(false)
    monsterTurn(game)
    use(game, stirge, 'detach')
    expect([stirge.attached, me.actionUsed]).toEqual([null, true])
  })

  test('a Gray Ooze eats armor and weapons, until a smith sees to them', () => {
    const { game, me, foes } = room(Fighter, ['@j'])
    const ac = me.ac
    const weapon = me.character.weapons.find((w) => w.melee && !w.thrown)!
    foes[0].hp = 99
    foes[0].character = { ...foes[0].character, ac: 0 }
    use(game, foes[0], weapon.id)
    expect(me.blunt(weapon)).toBe(1)
    setRandomSource(mulberry32(1))
    game.endTurn()
    foes[0].sappedBy.clear()
    rolls([19, 20], [1, 8], [1, 8])
    monsterTurn(game)
    expect(me.ac).toBe(ac - 1)
    expect(foes[0].character.steady).toBe(true)
    // Leather falls apart at the first touch.
    const thief = room(Rogue, ['@j'])
    thief.me.hp = 30
    const bare = 10 + thief.me.mod('dex')
    ;(thief.game as unknown as { corrode(a: Actor): void }).corrode(thief.me)
    expect([thief.me.ac, thief.me.ruined !== null]).toEqual([bare, true])
    ;(thief.game as unknown as { repair(): void }).repair()
    expect(thief.me.ac).toBeGreaterThan(bare)
  })

  test('an Ape hits twice, and throws a rock that it has to find again', () => {
    const { game, me, foes } = room(Fighter, ['@........a'])
    foes[0].character = { ...foes[0].character, speed: 0 }
    me.hp = 40
    game.endTurn()
    rolls([10, 20], [3, 6], [3, 6])
    monsterTurn(game)
    expect(foes[0].carried.get('rock')).toBe(0)
    rolls([6, 6])
    game.endTurn()
    expect(foes[0].carried.get('rock')).toBe(1)
    Object.assign(foes[0], { x: 2 })
    rolls([15, 20], [1, 4], [15, 20], [1, 4])
    monsterTurn(game)
  })

  test('a gnoll that hurts someone Bloodied goes on to the next', () => {
    const { game, foes } = room([Fighter, Cleric], ['@n..2'])
    game.order = [foes[0].id, 0, 1]
    game.party[0].hp = 3
    setRandomSource(mulberry32(1))
    foes[0].character = { ...foes[0].character, abilities: { ...foes[0].character.abilities, str: 40 } }
    monsterTurn(game)
    expect(foes[0].left('rampage')).toBe(0)
    expect(foes[0].x).toBe(4)
    expect(game.events.some((e) => e.text.includes('Rend') && e.text.includes(game.party[1].name))).toBe(true)
  })

  test('a beetle sprays everyone in front of it', () => {
    const { game, foes } = room([Fighter, Cleric], ['@2', '..', 'b.'])
    foes[0].character = { ...foes[0].character, speed: 0 }
    game.order = [foes[0].id, 0, 1]
    game.party.forEach((h) => { h.hp = 30 })
    monsterTurn(game)
    expect(game.party.every((h) => h.hp < 30)).toBe(true)
    expect(foes[0].left('spray')).toBe(0)
  })

  test('a game saved on a smaller sheet still loads', () => {
    setRandomSource(mulberry32(12))
    const game = new Game([Fighter], 0)
    const old = JSON.parse(game.save())
    const small = <T>(from: T[]) => Array.from({ length: SIZE.w * SIZE.h }, (_, i) => from[at(i % SIZE.w, Math.floor(i / SIZE.w))])
    old.floor.tiles = small(old.floor.tiles)
    old.floor.seen = small(old.floor.seen)
    delete old.floor.size
    delete old.where
    for (const key of ['inTown', 'untaxed', 'wandering']) delete old[key]
    for (const m of old.monsters) delete m.last
    const back = Game.load(JSON.stringify(old))
    expect(back.floor).toEqual(game.floor)
    expect(back.adventure).toBe(game.adventure)
  })

  test('a game saved before there were parties still loads', () => {
    const { game, me } = room(Fighter, ['@..k'])
    const { party, leader: _, ...rest } = JSON.parse(game.save())
    const { build, magic, ownsShield, hitDice, newSpells, ...hero } = party[0]
    for (const a of [hero, ...rest.monsters]) for (const k of ['openings', 'sappedBy', 'sickBy', 'wards']) delete a[k]
    hero.slows = rest.monsters[0].slows = { $set: [] }
    const old = Game.load(JSON.stringify({ ...rest, hero, build, magic, ownsShield, hitDice, newSpells }))
    expect(old.hero.name).toBe(me.name)
    use(old, old.monsters[0], 'javelin')
    old.endTurn()
    expect(Game.load(old.save()).save()).toBe(old.save())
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
  const all = [...game.living, ...game.alive]
  const wrong = (what: string) => {
    throw new Error(`${what} on floor ${game.depth}: ${game.events.at(-1)?.text}`)
  }
  if (new Set(all.map((a) => at(a.x, a.y))).size !== all.length) wrong('Two in one square')
  for (const a of all) {
    if (!walkable(game.floor, a.x, a.y)) wrong(`${a.name} in a wall`)
    if (!(a.hp >= 0 && a.hp <= a.maxHp)) wrong(`${a.name} at ${a.hp} HP`)
    if (a.hp === 0 && game.mode === 'explore') wrong(`${a.name} left lying`)
    if ([...a.uses.values(), ...a.carried.values(), ...a.slots, game.gold, (a as Hero).hitDice ?? 0].some((n) => !(n >= 0))) wrong(`${a.name} overspent`)
  }
  if (game.actor.hp === 0) wrong(`${game.actor.name}’s turn while down`)
}

const randomParty = (n: number): Build[] => Array.from({ length: n }, randomBuild)

test('whole games with random parties always end', { timeout: 300000 }, () => {
  setRandomSource(mulberry32(21))
  for (let i = 0; i < 24; i++) {
    let game = new Game(randomParty(1 + (i % 4)), 50)
    for (let n = 0; !game.over; n++) {
      if (n > 20000) throw new Error(`game ${i} never ends`)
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

test('a party that tries everything at random breaks nothing', { timeout: 300000 }, () => {
  setRandomSource(mulberry32(22))
  const used = new Set<string>()
  const nameOf = (o: Option) => (o.kind === 'spell' ? o.spell.id : o.kind)
  for (let i = 0; i < 100; i++) {
    const game = new Game(randomParty(1 + (i % 4)), 200)
    if (i % 2) level(3)(game)
    while (game.learnable.length) {
      const fresh = game.learnable.filter((s) => !used.has(s.id))
      game.learn(pick(fresh.length ? fresh : game.learnable).id)
    }
    for (let n = 0; n < 250 && !game.over; n++) {
      // Now and then someone gets better, which lets them try more.
      for (const h of game.living) if (h.hp > 0 || random() < 0.05) h.hp = Math.max(h.hp, Math.ceil(h.maxHp / 2))
      if (!game.herosTurn) monsterTurn(game)
      else if (game.mode === 'combat') {
        const target = game.inSight.length ? pick(game.inSight) : null
        const friend = pick(game.living)
        const options = game.options(target, friend)
        const moves = [...game.moves.keys()]
        if (options.length && random() < 0.6) {
          const fresh = options.filter((o) => !used.has(nameOf(o)))
          const o = pick(fresh.length ? fresh : options)
          used.add(nameOf(o))
          game.preview(o, target)
          game.perform(o, target, friend)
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
  // Turn Undead needs undead about, and few learn Shatter, so they have only their own tests above.
  const expected = [
    'jaunt', 'scorching-ray', 'spiritual-weapon', 'breath-weapon', 'divine-spark', 'aid', 'bless',
    'steadyAim', 'actionSurge', 'cunningDash', 'secondWind', 'potion', 'adrenalineRush',
  ]
  expect(expected.filter((id) => !used.has(id))).toEqual([])
})
