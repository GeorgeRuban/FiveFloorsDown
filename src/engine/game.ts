/**
 * One descent into the dungeon, by the 2024 rules (SRD 5.2.1). Outside combat
 * the hero walks freely; once monsters notice, everyone rolls Initiative and
 * takes turns. The engine offers the current actor's legal options and carries
 * out the chosen one; who chooses (a player or ai.ts) is not its business.
 */
import { Actor } from './actor'
import { type Build, CLASSES, hitDieOf, makeCharacter, spellsOn } from './build'
import { type Ability, type Character, PROFICIENCY, type Spell, type Weapon } from './characters'
import {
  type D20, type Dice, type Edge, averageBestOfTwo, averageOf, critChance, diceText, die, hitChance, roll, rollD20,
  saveFailChance, signed,
} from './dice'
import { ARMOR, WEAPONS } from './equipment'
import {
  FLOORS, type Floor, HEIGHT, type Item, NEIGHBORS, type Point, WIDTH, apart, at, between, canSee, canStep, clearLine,
  makeFloor, pointOf, visibleFrom, walkable,
} from './floor'
import { MONSTERS } from './monsters'
import { random } from './rng'
import type { SpellItem } from './spells'

/** Squares that Cloud's Jaunt and Misty Step reach. */
const TELEPORT = 6
/** Short Rests allowed on each floor. */
export const SHORT_RESTS = 3
export const MAX_LEVEL = 3
/** Experience needed for each level. */
export const LEVEL_XP = [0, 0, 300, 900]
export const POTIONS = {
  potion: { name: 'Potion of Healing', dice: [2, 4], bonus: 2, cost: 50 },
  greater: { name: 'Potion of Greater Healing', dice: [4, 4], bonus: 4, cost: 200 },
} as const
export type PotionId = keyof typeof POTIONS
/** Rounds with no enemy in sight before a fight is over. */
const LOST_AFTER = 3
const MAX_EVENTS = 250

export type Option =
  /** `nick`: an off-hand attack that is part of the Attack action. */
  | { kind: 'weapon'; weapon: Weapon; thrown: boolean; offhand: boolean; nick?: boolean }
  | { kind: 'spell'; spell: Spell }
  | {
    kind:
      | 'dash' | 'disengage' | 'dodge' | 'secondWind' | 'adrenalineRush' | 'jaunt' | 'cunningDash' | 'cunningDisengage'
      | 'steadyAim' | 'actionSurge' | PotionId
  }

type WeaponOption = Option & { kind: 'weapon' }

/** Everything but weapons, spells and these is a Bonus Action. */
const ACTIONS: Option['kind'][] = ['dash', 'disengage', 'dodge']

export const isBonus = (o: Option): boolean =>
  o.kind === 'weapon' ? o.offhand && !o.nick
    : o.kind === 'spell' ? o.spell.time === 'bonus'
      : o.kind !== 'actionSurge' && !ACTIONS.includes(o.kind)

const HARM: Spell['kind'][] = ['attack', 'rays', 'save', 'missiles', 'spirit']
/** Whether an option is an attempt to hurt an enemy, and so needs one. */
export const isHarm = (o: Option): boolean => o.kind === 'weapon' || (o.kind === 'spell' && HARM.includes(o.spell.kind))

const CARE: Spell['kind'][] = ['heal', 'tempHp', 'aid', 'preserve']
/** Whether an option is worth using outside combat. */
const isCare = (o: Option): boolean =>
  o.kind === 'secondWind' || o.kind === 'potion' || o.kind === 'greater' || (o.kind === 'spell' && CARE.includes(o.spell.kind))

export type EventKind = 'info' | 'hit' | 'crit' | 'miss' | 'heal' | 'move' | 'down' | 'find'

export interface GameEvent {
  id: number
  /** The round, or 0 outside combat. */
  round: number
  hero: boolean
  kind: EventKind
  text: string
  /** Where a floating word should appear, and what it says. */
  pop?: Point & { text: string }
}

/** What to expect of an option: the chance it works and its average result. */
export interface Preview {
  chance: number
  /** Average damage or healing, counting misses. */
  average: number
  dice: string
  edge: Edge
  /** The target takes less, or more, of this damage. */
  soak: number
  /** How many enemies it reaches. */
  targets: number
}

interface Damage {
  amount: number
  type: string
}

interface AttackRoll {
  name: string
  bonus: number
  edge: Edge
  /** From other creatures in the way. */
  cover: number
  critOn: number
}

interface Step {
  /** Feet of movement to get here. */
  cost: number
  weight: number
  from: number
  /** Whether an Opportunity Attack is likely on the way. */
  risky: boolean
}

export class Game {
  build: Build
  level = 1
  xp = 0
  gold: number
  potions: Record<PotionId, number> = { potion: 2, greater: 0 }
  /** Bonuses of magic weapons, by id, and of a wand. */
  magic: Record<string, number> = {}
  /** Has a shield, whether or not it's in use. */
  ownsShield: boolean
  /** Hit Dice not yet spent. */
  hitDice = 1
  /** Short Rests taken on this floor. */
  rests = 0
  /** Spells still to choose after gaining a level. */
  newSpells = 0

  floor!: Floor
  hero: Actor
  monsters: Actor[] = []
  mode: 'explore' | 'combat' | 'dead' | 'won' = 'explore'
  /** Turn order, by actor id. */
  order: number[] = []
  turn = 0
  round = 0
  private unseenRounds = 0
  /** Groups the hero is sneaking past. */
  unaware: number[] = []
  private met: number[] = []
  events: GameEvent[] = []
  private nextEvent = 1
  private nextId = 1
  /** Counts the times something new came into view, so a walk can stop. */
  alerts = 0
  kills = 0
  killer = ''

  constructor(build: Build, gold: number) {
    this.build = structuredClone(build)
    this.gold = gold
    this.ownsShield = build.shield
    this.hero = new Actor(0, makeCharacter(this.build), true, { x: 0, y: 0 })
    this.enter(1)
  }

  get depth(): number {
    return this.floor.depth
  }

  get over(): boolean {
    return this.mode === 'dead' || this.mode === 'won'
  }

  get actor(): Actor {
    return this.mode === 'combat' ? this.byId(this.order[this.turn]) : this.hero
  }

  get herosTurn(): boolean {
    return !this.over && this.actor.hero
  }

  byId(id: number): Actor {
    return id === 0 ? this.hero : this.monsters.find((m) => m.id === id)!
  }

  get alive(): Actor[] {
    return this.monsters.filter((m) => m.hp > 0)
  }

  /** Living monsters the hero can see. */
  get inSight(): Actor[] {
    return this.alive.filter((m) => canSee(this.floor, this.hero, m)).sort((a, b) => apart(a, this.hero) - apart(b, this.hero))
  }

  enemiesOf(a: Actor): Actor[] {
    return a.hero ? this.alive : this.hero.hp > 0 ? [this.hero] : []
  }

  occupant(x: number, y: number): Actor | undefined {
    if (this.hero.x === x && this.hero.y === y) return this.hero
    return this.monsters.find((m) => m.hp > 0 && m.x === x && m.y === y)
  }

  // ---- the dungeon ----

  private enter(depth: number): void {
    const { floor, monsters } = makeFloor(depth)
    this.floor = floor
    this.hero.x = floor.start.x
    this.hero.y = floor.start.y
    this.monsters = monsters.map((m) => {
      const kind = MONSTERS[m.kind]
      const a = new Actor(this.nextId++, kind.stats, false, m)
      a.kind = kind.id
      a.xp = kind.xp
      a.perception = kind.perception
      a.gold = kind.gold
      a.shooter = kind.shooter ?? false
      a.group = m.group
      return a
    })
    this.rests = 0
    this.unaware = []
    this.met = []
    this.log('info', `${this.hero.name} steps onto floor ${depth}`)
    this.look()
  }

  /** Mark what the hero can see. */
  private look(): void {
    for (const i of visibleFrom(this.floor, this.hero)) this.floor.seen[i] = true
  }

  /** Whether the stairs down are underfoot. */
  get atStairs(): boolean {
    return !this.over && this.herosTurn && this.floor.tiles[at(this.hero.x, this.hero.y)] === 'down'
  }

  /** Go down, resting on the landing: a Long Rest. */
  descend(): void {
    if (!this.atStairs) throw new Error('There are no stairs here')
    this.endCombat(false)
    this.longRest()
    this.enter(this.depth + 1)
  }

  private longRest(): void {
    const h = this.hero
    h.bonusHp = 0
    h.tempHp = 0
    h.hp = h.maxHp
    h.slots = [...h.character.slots]
    h.freeSpells = new Set(h.character.freeSpells)
    h.uses = new Map(Object.entries(h.character.pools))
    h.inspired = h.character.inspired ?? false
    h.relentlessLeft = h.character.relentless ?? false
    this.hitDice = this.level
    this.log('heal', `${h.name} takes a Long Rest on the stairs and feels fresh`)
  }

  get canRest(): boolean {
    return this.mode === 'explore' && this.rests < SHORT_RESTS && this.inSight.length === 0
  }

  /** A Short Rest: spend Hit Dice on lost Hit Points, and get back what comes back. */
  shortRest(): void {
    if (!this.canRest) throw new Error('Can’t rest now')
    this.rests++
    const h = this.hero
    const c = h.character
    const sides = hitDieOf(this.build)
    const before = h.hp
    let spent = 0
    while (this.hitDice > 0 && h.maxHp - h.hp >= Math.max(1, Math.floor(sides / 2) + h.mod('con') - 1)) {
      this.hitDice--
      spent++
      h.hp = Math.min(h.maxHp, h.hp + Math.max(1, die(sides) + h.mod('con')))
    }
    const back = [`regains ${h.hp - before} HP from ${spent} Hit ${spent === 1 ? 'Die' : 'Dice'}`]
    const restore = (pool: string, most: number) => {
      const max = c.pools[pool] ?? 0
      if (h.left(pool) < max) h.uses.set(pool, Math.min(max, h.left(pool) + most))
    }
    restore('secondWind', 1)
    restore('channel', 1)
    restore('actionSurge', 1)
    restore('rush', 9)
    // A house rule, for casters with no party to protect them.
    if (h.slots[0] < c.slots[0]) {
      h.slots[0]++
      back.push('recovers a spell slot')
    }
    if (h.left('arcaneRecovery') > 0) {
      let levels = Math.ceil(this.level / 2)
      const had = levels
      if (levels >= 2 && h.slots[1] < c.slots[1]) {
        h.slots[1]++
        levels -= 2
      }
      while (levels > 0 && h.slots[0] < c.slots[0]) {
        h.slots[0]++
        levels--
      }
      if (levels < had) {
        h.spend('arcaneRecovery')
        back.push('recovers more by Arcane Recovery')
      }
    }
    this.log('heal', `${h.name} takes a Short Rest, ${back.join(' and ')}`)
  }

  // ---- getting stronger ----

  /** Work the character out again after a change, keeping what's been used. */
  private rebuild(): void {
    const h = this.hero
    const old = h.character
    const c = makeCharacter(this.build, this.level, this.magic)
    h.hp += Math.max(0, c.hp - old.hp)
    h.slots = [h.slots[0] + Math.max(0, c.slots[0] - old.slots[0]), h.slots[1] + Math.max(0, c.slots[1] - old.slots[1])]
    for (const [pool, n] of Object.entries(c.pools)) if (!(pool in old.pools)) h.uses.set(pool, n)
    const counts = new Map(old.weapons.map((w) => [w.id, w.count ?? 0]))
    h.character = c
    for (const w of c.weapons) {
      if (w.count) h.carried.set(w.id, (h.carried.get(w.id) ?? 0) + w.count - (counts.get(w.id) ?? 0))
    }
  }

  private gainXp(n: number): void {
    this.xp += n
    while (this.level < MAX_LEVEL && this.xp >= LEVEL_XP[this.level + 1]) {
      this.level++
      this.hitDice++
      this.rebuild()
      if (CLASSES[this.build.className].spells) this.newSpells++
      this.log('find', `${this.hero.name} reaches level ${this.level}!`, { ...this.spot(this.hero), text: 'Level up!' })
    }
  }

  /** Spells that could be learned with the new level. */
  get learnable(): SpellItem[] {
    const cls = CLASSES[this.build.className].spells
    if (!cls || this.newSpells === 0) return []
    const known = new Set([...this.build.spells, ...this.build.featSpells, ...this.build.humanSpells, ...this.hero.character.spells.map((s) => s.id)])
    return spellsOn(cls.list).filter((s) => s.level > 0 && (s.level === 1 || this.level >= 3) && !known.has(s.id))
  }

  learn(id: string): void {
    const spell = this.learnable.find((s) => s.id === id)
    if (!spell || this.mode === 'combat') throw new Error('Can’t learn that now')
    this.build.spells.push(id)
    this.newSpells--
    this.rebuild()
    this.log('find', `${this.hero.name} learns ${spell.name}`)
  }

  /** Put the shield on, or away to use both hands. */
  toggleShield(): void {
    if (this.mode !== 'explore' || !this.ownsShield) throw new Error('Can’t do that now')
    this.build.shield = !this.build.shield
    this.rebuild()
  }

  buy(id: PotionId): void {
    const { cost, name } = POTIONS[id]
    if (this.gold < cost || this.mode !== 'explore' || this.floor.tiles[at(this.hero.x, this.hero.y)] !== 'up') throw new Error('Can’t buy that now')
    this.gold -= cost
    this.potions[id]++
    this.log('find', `${this.hero.name} buys a ${name}`)
  }

  /** Whether the peddler who works the stairs is here. */
  get atShop(): boolean {
    return this.mode === 'explore' && this.floor.tiles[at(this.hero.x, this.hero.y)] === 'up'
  }

  private pickUp(): void {
    const { hero, floor } = this
    const here = floor.items.filter((i) => i.x === hero.x && i.y === hero.y)
    if (!here.length) return
    floor.items = floor.items.filter((i) => !here.includes(i))
    for (const item of here) this.gain(item)
  }

  private gain(item: Item): void {
    const found = (what: string) => this.log('find', `${this.hero.name} finds ${what}`, { ...this.spot(this.hero), text: '★' })
    if (item.kind === 'gold') {
      this.gold += item.amount
      found(`${item.amount} gold pieces`)
    } else if (item.kind === 'potion' || item.kind === 'greater') {
      this.potions[item.kind]++
      found(`a ${POTIONS[item.kind].name}`)
    } else if (item.kind === 'armor') {
      const better = this.betterArmor()
      if (better) {
        this.build.armor = better.id
        this.rebuild()
        found(`${better.name.toLowerCase()} and puts it on: AC ${this.hero.character.ac}`)
      } else this.trinket(found)
    } else this.gainWeapon(found)
  }

  private trinket(found: (what: string) => void): void {
    this.gold += 25
    found('a jewel worth 25 gold pieces')
  }

  /** The next armor up that the hero can wear without slowing down, if any. */
  private betterArmor(): { id: string; name: string } | null {
    const now = this.hero.character
    const kinds = CLASSES[this.build.className].armor
    const better = ARMOR.filter((a) => kinds.includes(a.kind))
      .map((a) => ({ a, c: makeCharacter({ ...this.build, armor: a.id }, this.level, this.magic) }))
      .filter(({ c }) => c.ac > now.ac && c.speed >= now.speed)
      .sort((x, y) => x.c.ac - y.c.ac)
    return better[0]?.a ?? null
  }

  private gainWeapon(found: (what: string) => void): void {
    const { build, magic } = this
    if (build.className === 'Wizard') {
      if (magic.wand) return this.trinket(found)
      magic.wand = 1
      this.rebuild()
      return found('a +1 Wand of the War Mage: +1 to hit with spells')
    }
    // A better one of what the hero already fights with.
    const own = WEAPONS.filter((w) => build.weapons[w.id] && !w.thrown && !magic[w.id])
    const all = WEAPONS.filter((w) => build.weapons[w.id] && !magic[w.id])
    const from = own.length ? own : all
    if (!from.length) return this.trinket(found)
    const w = from[Math.floor(random() * from.length)]
    magic[w.id] = 1
    this.rebuild()
    found(`a +1 ${w.name}${(build.weapons[w.id] ?? 1) > 1 ? ' for each one carried' : ''}`)
  }

  // ---- moving ----

  /** Whether a mover can go through someone's space, and whether it's Difficult Terrain. */
  private passing(me: Actor, other: Actor): { pass: boolean; slow: boolean } {
    const ally = me.hero === other.hero
    const a = me.character.size
    const b = other.character.size
    const pass = this.mode === 'combat' && (ally || b === 0 || Math.abs(a - b) >= 2 || (!!me.character.nimble && b > a))
    return { pass, slow: !ally && b !== 0 }
  }

  /** Enemies who would get an Opportunity Attack at a step. */
  private strikers(me: Actor, from: Point, to: Point): Actor[] {
    if (me.disengaged || me.character.agile || this.mode !== 'combat') return []
    return this.enemiesOf(me).filter((e) =>
      (e.hero || e.awake) && e.canReact && apart(e, from) <= 1 && apart(e, to) > 1 && clearLine(this.floor, e, from))
  }

  /** Every square an actor could walk to, with the best way there. The hero only knows what's been seen. */
  reach(me: Actor, feet: number): Map<number, Step> {
    const { floor } = this
    const start = at(me.x, me.y)
    const steps = new Map<number, Step>([[start, { cost: 0, weight: 0, from: -1, risky: false }]])
    const done = new Set<number>()
    const taken = new Map([this.hero, ...this.alive].map((a) => [at(a.x, a.y), a]))
    // Squares waiting to be tried, in piles 5 feet apart.
    const piles: number[][] = [[start]]
    for (let n = 0; n < piles.length; n++) for (;;) {
      const pile = piles[n]
      if (!pile?.length) break
      let best = 0
      for (let i = 1; i < pile.length; i++) if (steps.get(pile[i])!.weight < steps.get(pile[best])!.weight) best = i
      const here = pile.splice(best, 1)[0]
      if (done.has(here)) continue
      done.add(here)
      const p = pointOf(here)
      const s = steps.get(here)!
      for (const [dx, dy] of NEIGHBORS) {
        if (!canStep(floor, p, dx, dy)) continue
        const to = { x: p.x + dx, y: p.y + dy }
        const i = at(to.x, to.y)
        if (done.has(i) || (me.hero && !floor.seen[i])) continue
        const who = taken.get(i)
        const through = who && who !== me ? this.passing(me, who) : null
        if (through && !through.pass) continue
        const cost = s.cost + (through?.slow ? 10 : 5)
        if (cost > feet) continue
        const struck = this.strikers(me, p, to).length
        // Prefer the shortest way, then the safest, then the straightest.
        const weight = s.weight + (cost - s.cost) + struck * 0.5 + (dx && dy ? 0.001 : 0)
        const known = steps.get(i)
        if (known && known.weight <= weight) continue
        steps.set(i, { cost, weight, from: here, risky: s.risky || struck > 0 })
        const next = Math.floor(weight / 5)
        ;(piles[next] ??= []).push(i)
      }
    }
    return steps
  }

  /** The way for the hero to walk somewhere outside combat, or null if there's none known. */
  route(to: Point): Point[] | null {
    const steps = this.reach(this.hero, Infinity)
    return steps.has(at(to.x, to.y)) ? Game.path(steps, at(to.x, to.y)) : null
  }

  /** The squares to walk through to get somewhere, ending there. */
  private static path(steps: Map<number, Step>, to: number): Point[] {
    const out: Point[] = []
    for (let i = to; steps.get(i)!.from >= 0; i = steps.get(i)!.from) out.unshift(pointOf(i))
    return out
  }

  /** Squares the current actor can end up on, and whether getting there is risky. */
  get moves(): Map<number, { feet: number; risky: boolean }> {
    const out = new Map<number, { feet: number; risky: boolean }>()
    if (this.mode !== 'combat') return out
    const me = this.actor
    if (me.jaunting) {
      for (const i of visibleFrom(this.floor, me)) {
        const p = pointOf(i)
        if (apart(me, p) <= TELEPORT && walkable(this.floor, p.x, p.y) && this.floor.tiles[i] !== 'door' && !this.occupant(p.x, p.y)) {
          out.set(i, { feet: apart(me, p) * 5, risky: false })
        }
      }
      return out
    }
    for (const [i, s] of this.reach(me, me.movement)) {
      const p = pointOf(i)
      if (s.cost > 0 && !this.occupant(p.x, p.y)) out.set(i, { feet: s.cost, risky: s.risky })
    }
    return out
  }

  /** Move the current actor in combat, or walk the hero outside it. Returns whether it got there. */
  move(to: Point): boolean {
    const me = this.actor
    const goal = at(to.x, to.y)
    if (this.mode === 'combat' && me.jaunting) {
      if (!this.moves.has(goal)) throw new Error('Can’t teleport there')
      me.jaunting = false
      this.log('move', `${me.name} teleports ${apart(me, to) * 5} ft`, undefined, me)
      this.place(me, to)
      this.arrive(me)
      return true
    }
    const steps = this.reach(me, this.mode === 'combat' ? me.movement : Infinity)
    if (!steps.has(goal) || this.occupant(to.x, to.y)) throw new Error(`Can’t move to ${to.x}, ${to.y}`)
    let feet = 0
    const done = () => {
      if (feet && this.round) this.log('move', `${me.name} moves ${feet} ft`, undefined, me)
      feet = 0
    }
    for (const next of Game.path(steps, goal)) {
      const cost = steps.get(at(next.x, next.y))!.cost - steps.get(steps.get(at(next.x, next.y))!.from)!.cost
      if (this.mode === 'combat') {
        for (const e of this.strikers(me, me, next)) {
          const strike = this.bestMelee(e, me)
          // A caster waiting to cast Shield saves the Reaction for that.
          if (!strike || (e.hero && e.canShield)) continue
          done()
          e.reactionUsed = true
          this.log('info', `${e.name} makes an Opportunity Attack`, undefined, e)
          this.weaponAttack(e, me, strike)
          this.getUp(me)
          if (this.over || me.hp === 0) return false
        }
        // A strike may have slowed the runner or knocked it down.
        if (cost > me.movement) {
          done()
          this.stepAside(me)
          return false
        }
      }
      me.moved += cost
      feet += cost
      this.place(me, next)
      const through = this.occupantsAt(next).length > 1
      const fighting = this.mode
      if (this.arrive(me) && !through) {
        if (fighting === 'combat') done()
        return this.at(me, to)
      }
    }
    done()
    return true
  }

  /** The nearest place worth walking to: something to pick up, or the edge of what's been seen. */
  get frontier(): Point | null {
    const { floor } = this
    let best: Point | null = null
    let bestCost = Infinity
    for (const [i, s] of this.reach(this.hero, Infinity)) {
      if (s.cost === 0 || s.cost >= bestCost) continue
      const p = pointOf(i)
      const edge = NEIGHBORS.some(([dx, dy]) => !floor.seen[at(p.x + dx, p.y + dy)])
      if (edge || floor.items.some((item) => item.x === p.x && item.y === p.y)) [best, bestCost] = [p, s.cost]
    }
    return best
  }

  /** The stairs down, if they've been seen. */
  get stairs(): Point | null {
    const i = this.floor.tiles.indexOf('down')
    return i >= 0 && this.floor.seen[i] ? pointOf(i) : null
  }

  private at(me: Actor, p: Point): boolean {
    return me.x === p.x && me.y === p.y
  }

  private occupantsAt(p: Point): Actor[] {
    return [this.hero, ...this.alive].filter((a) => a.x === p.x && a.y === p.y)
  }

  /** Nobody may stop in someone else's space. */
  private stepAside(me: Actor): void {
    if (this.occupantsAt(me).length < 2) return
    const free = this.nearestFree(me)
    if (free) this.place(me, free)
  }

  private nearestFree(p: Point): Point | null {
    const seen = new Set([at(p.x, p.y)])
    const queue: Point[] = [p]
    for (const q of queue) {
      if (!this.occupant(q.x, q.y)) return q
      for (const [dx, dy] of NEIGHBORS) {
        const n = { x: q.x + dx, y: q.y + dy }
        if (seen.has(at(n.x, n.y)) || !canStep(this.floor, q, dx, dy)) continue
        seen.add(at(n.x, n.y))
        queue.push(n)
      }
    }
    return null
  }

  private place(me: Actor, p: Point): void {
    me.x = p.x
    me.y = p.y
    if (this.floor.tiles[at(p.x, p.y)] === 'door') this.floor.tiles[at(p.x, p.y)] = 'open'
  }

  /** See and be seen. Returns whether something new should stop a walk. */
  private arrive(me: Actor): boolean {
    this.look()
    if (!me.hero) return false
    this.pickUp()
    return this.notice()
  }

  /** Check whether monsters notice the hero. Returns whether anything happened. */
  private notice(): boolean {
    let news = false
    let alarmed = false
    let ambush = true
    for (const group of new Set(this.alive.filter((m) => !m.awake).map((m) => m.group))) {
      const members = this.alive.filter((m) => m.group === group)
      const watching = members.filter((m) => canSee(this.floor, m, this.hero))
      if (!watching.length) continue
      const names = groupName(members)
      if (!this.met.includes(group)) {
        this.met.push(group)
        news = true
        const c = this.hero.character
        const d20 = rollD20(c.noisy ? -1 : 0, this.hero.lucky)
        const total = d20.value + c.stealth
        const best = Math.max(...members.map((m) => m.perception))
        const check = `Stealth ${d20Text(d20)}${signed(c.stealth)} = ${total} vs ${best}`
        if (total >= best) {
          this.unaware.push(group)
          this.log('info', `${this.hero.name} sees ${names}, unnoticed (${check})`)
        } else {
          this.log('info', `${names} ${members.length > 1 ? 'notice' : 'notices'} ${this.hero.name} (${check})`, undefined, members[0])
          this.wake(group)
          alarmed = true
          ambush = false
        }
      } else if (!this.unaware.includes(group)) {
        // Lost the hero earlier, and now sees them again.
        this.wake(group)
        alarmed = true
        ambush = false
      } else if (watching.some((m) => apart(m, this.hero) <= 2)) {
        this.wake(group)
        alarmed = true
      }
    }
    if (news || alarmed) this.alerts++
    if (alarmed) this.fight(ambush)
    return news || alarmed
  }

  private wake(group: number): void {
    for (const m of this.alive) if (m.group === group) m.awake = true
    this.unaware = this.unaware.filter((g) => g !== group)
  }

  /** Attack a group that hasn't noticed. */
  ambush(target: Actor): void {
    if (this.mode !== 'explore' || target.awake || !this.inSight.includes(target)) throw new Error('Nobody to ambush')
    this.wake(target.group)
    this.fight(true)
  }

  // ---- combat ----

  /** Start a fight with everyone awake, or bring them into this one. */
  private fight(ambush: boolean): void {
    const joining = this.alive.filter((m) => m.awake && !this.order.includes(m.id))
    if (this.mode === 'combat') {
      const actor = this.order[this.turn]
      for (const m of joining) this.rollInitiative(m, 0)
      this.sortOrder([...this.order, ...joining.map((m) => m.id)])
      this.turn = this.order.indexOf(actor)
      return
    }
    this.mode = 'combat'
    this.round = 1
    this.unseenRounds = 0
    this.hero.refresh()
    this.hero.hidden = ambush
    this.rollInitiative(this.hero, this.hero.character.athlete ? 1 : 0)
    for (const m of joining) this.rollInitiative(m, ambush ? -1 : 0)
    this.sortOrder([0, ...joining.map((m) => m.id)])
    this.turn = 0
    this.log('info', `Initiative: ${this.order.map((id) => `${this.byId(id).name} ${this.byId(id).initiative}`).join(', ')}${ambush ? ' (surprise!)' : ''}`)
    this.startTurn()
  }

  private rollInitiative(a: Actor, edge: Edge): void {
    a.refresh()
    a.initiative = rollD20(edge, a.lucky).value + a.mod('dex') + (a.character.alert ? PROFICIENCY : 0)
  }

  private sortOrder(ids: number[]): void {
    this.order = ids.sort((a, b) => {
      const [x, y] = [this.byId(a), this.byId(b)]
      return y.initiative - x.initiative || y.mod('dex') - x.mod('dex') || a - b
    })
  }

  private startTurn(): void {
    const me = this.actor
    me.refresh()
    if (me.hero) {
      // What the hero did to enemies lasts until now.
      for (const m of this.monsters) {
        m.sapped = false
        m.slows.clear()
      }
    } else {
      this.hero.poisonedBy.delete(me.id)
      if (canSee(this.floor, me, this.hero)) this.hero.hidden = false
      if (me.turned > 0) me.turned--
    }
    // These are limits per turn, anyone's turn.
    for (const a of [this.hero, ...this.monsters]) a.sneakUsed = a.savageUsed = a.slotSpentThisTurn = a.cleaveUsed = false
    this.getUp(me)
  }

  endTurn(): void {
    if (this.mode !== 'combat') return
    const me = this.actor
    me.jaunting = false
    if (me.hero) {
      for (const m of this.monsters) {
        m.exposedTurns = Math.max(0, m.exposedTurns - 1)
        m.poisonedTurns = Math.max(0, m.poisonedTurns - 1)
      }
      this.unseenRounds = this.alive.some((m) => m.awake && canSee(this.floor, m, this.hero)) ? 0 : this.unseenRounds + 1
      if (this.unseenRounds >= LOST_AFTER) {
        this.log('info', `${this.hero.name} has shaken them off`)
        this.endCombat(true)
        return
      }
    }
    this.next()
  }

  private next(): void {
    this.turn++
    if (this.turn >= this.order.length) {
      this.turn = 0
      this.round++
    }
    this.startTurn()
  }

  private endCombat(settle: boolean): void {
    if (this.mode !== 'combat') return
    this.mode = 'explore'
    this.order = []
    this.turn = this.round = 0
    const h = this.hero
    h.refresh()
    h.prone = h.sapped = h.hidden = false
    h.concentration = null
    h.poisonedBy.clear()
    h.slows.clear()
    if (settle) h.restock()
    for (const m of this.alive) {
      m.awake = false
      m.turned = 0
    }
  }

  /** Take the dead out of the turn order, and stop if nobody's left. */
  private fallen(who: Actor): void {
    if (who.hero) {
      this.mode = 'dead'
      return
    }
    this.hero.poisonedBy.delete(who.id)
    const i = this.order.indexOf(who.id)
    const wasTurn = i === this.turn
    if (i >= 0) {
      this.order.splice(i, 1)
      if (i < this.turn) this.turn--
    }
    if (who.kind === 'ogre') {
      this.mode = 'won'
      return
    }
    if (this.mode !== 'combat') return
    if (!this.alive.some((m) => m.awake)) {
      this.endCombat(true)
    } else if (wasTurn) {
      // Struck down on its own turn.
      if (this.turn >= this.order.length) {
        this.turn = 0
        this.round++
      }
      this.startTurn()
    }
  }

  // ---- what an actor may do ----

  /** Everything the current actor could do, given who it's aiming at. */
  options(foe: Actor | null): Option[] {
    if (this.over) return []
    const me = this.actor
    const all = this.allOptions(me, foe && foe.hp > 0 && canSee(this.floor, me, foe) ? foe : null)
    return this.mode === 'combat' ? all : all.filter(isCare)
  }

  private allOptions(me: Actor, foe: Actor | null): Option[] {
    const out: Option[] = []
    const c = me.character
    if (!me.actionUsed) {
      if (foe) for (const weapon of c.weapons) if (!(me.surged && weapon.trueStrike)) out.push(...this.weaponUses(me, foe, weapon, false))
      if (!me.surged) for (const spell of c.spells) if (spell.time === 'action' && this.castable(me, foe, spell)) out.push({ kind: 'spell', spell })
      out.push({ kind: 'dash' }, { kind: 'disengage' }, { kind: 'dodge' })
    } else if (me.left('actionSurge') > 0) out.push({ kind: 'actionSurge' })
    if (foe && me.lightAttack && !c.offHandFull) {
      for (const weapon of c.weapons) {
        const nick = weapon.mastery === 'Nick'
        if (!weapon.light || (me.bonusUsed && !nick)) continue
        // A second dagger will do, but not the same one again.
        const held = me.held(weapon) + (me.lightAttack.thrown ? 1 : 0)
        if (weapon.id === me.lightAttack.id && held < 2) continue
        for (const use of this.weaponUses(me, foe, weapon, true)) out.push(nick ? { ...use, nick } : use)
      }
    }
    if (!me.bonusUsed) {
      for (const spell of c.spells) if (spell.time === 'bonus' && this.castable(me, foe, spell)) out.push({ kind: 'spell', spell })
      if (me.hero && me.hp < me.maxHp) for (const kind of ['potion', 'greater'] as const) if (this.potions[kind] > 0) out.push({ kind })
      if (me.left('secondWind') > 0 && me.hp < me.maxHp) out.push({ kind: 'secondWind' })
      if (me.left('rush') > 0) out.push({ kind: 'adrenalineRush' })
      if (me.hasBoon('cloud')) out.push({ kind: 'jaunt' })
      if (c.cunningAction) out.push({ kind: 'cunningDash' })
      if (c.cunningAction || c.nimbleEscape) out.push({ kind: 'cunningDisengage' })
      if (c.steadyAim && me.moved === 0 && !me.actionUsed) out.push({ kind: 'steadyAim' })
    }
    return out
  }

  private weaponUses(me: Actor, foe: Actor, weapon: Weapon, offhand: boolean): WeaponOption[] {
    if (me.held(weapon) < 1) return []
    const feet = apart(me, foe) * 5
    if (weapon.melee && feet <= 5) return [{ kind: 'weapon', weapon, thrown: false, offhand }]
    if (weapon.range && feet <= weapon.range[1]) return [{ kind: 'weapon', weapon, thrown: !!weapon.thrown, offhand }]
    return []
  }

  private castable(me: Actor, foe: Actor | null, spell: Spell): boolean {
    if (!me.canPayFor(spell)) return false
    if (spell.kind === 'heal') return me.hp < me.maxHp
    if (spell.kind === 'preserve') return me.hp < Math.floor(me.maxHp / 2)
    if (spell.kind === 'tempHp') return me.tempHp === 0
    if (spell.kind === 'aid') return me.bonusHp === 0
    if (spell.kind === 'concentration') return me.concentration !== spell.id
    if (spell.kind === 'teleport') return true
    if (spell.kind === 'turnUndead') return this.undeadNear(me, spell).length > 0
    return !!foe && apart(me, foe) * 5 <= spell.range
  }

  private undeadNear(me: Actor, spell: Spell): Actor[] {
    return this.alive.filter((m) => m.character.undead && m.awake && m.turned === 0 && apart(me, m) * 5 <= spell.range && canSee(this.floor, me, m))
  }

  /** Everyone an area spell aimed at a target would catch. The caster places it to spare themself. */
  caught(me: Actor, foe: Actor, spell: Spell): Actor[] {
    if (!spell.area) return [foe]
    const { shape, size } = spell.area
    const [dx, dy] = [foe.x - me.x, foe.y - me.y]
    const len = Math.hypot(dx, dy)
    return this.enemiesOf(me).filter((m) => {
      if (m === foe) return true
      if (shape === 'burst') return Math.hypot(m.x - foe.x, m.y - foe.y) < size + 0.5 && clearLine(this.floor, foe, m)
      const [mx, my] = [m.x - me.x, m.y - me.y]
      const along = (mx * dx + my * dy) / len
      const aside = Math.abs(mx * dy - my * dx) / len
      // A cone is as wide as it is long; a cube has its face to the caster.
      const inShape = shape === 'cone' ? apart(me, m) <= size && along > 0 && aside <= along / 2 + 0.3 : along > 0 && along <= size + 0.3 && aside <= size / 2
      return inShape && canSee(this.floor, me, m)
    })
  }

  // ---- odds ----

  private edgeFor(me: Actor, foe: Actor, ranged: boolean, feet: number, weapon?: Weapon): Edge {
    const close = feet <= 5
    const ally = !!me.character.packTactics && this.alive.some((m) => m !== me && m.awake && m.turned === 0 && apart(m, foe) <= 1)
    const good = (me.hero && foe.exposedTurns > 0) || (foe.prone && close) || me.hidden || me.aiming || ally || foe.turned > 0
    const hemmed = ranged && this.enemiesOf(me).some((e) => (e.hero || e.awake) && e.turned === 0 && apart(e, me) <= 1)
    const bad = foe.dodging || me.sapped || me.prone || me.poisoned || !!weapon?.clumsy || (foe.prone && !close)
      || hemmed || feet > (weapon?.range && ranged ? weapon.range[0] : Infinity)
    return good === bad ? 0 : good ? 1 : -1
  }

  /** Half Cover from a creature in the way. */
  private coverFor(me: Actor, foe: Actor): number {
    return between(me, foe).some((p) => this.occupant(p.x, p.y)) ? 2 : 0
  }

  private weaponRoll(me: Actor, foe: Actor, o: WeaponOption): AttackRoll {
    const ranged = o.thrown || !o.weapon.melee
    return {
      name: o.weapon.name, bonus: me.mod(o.weapon.ability) + PROFICIENCY + (o.weapon.bonus ?? 0),
      edge: this.edgeFor(me, foe, ranged, apart(me, foe) * 5, o.weapon), cover: ranged ? this.coverFor(me, foe) : 0,
      critOn: me.character.critOn ?? 20,
    }
  }

  private spellRoll(me: Actor, foe: Actor, spell: Spell): AttackRoll {
    const bonus = me.spellMod + PROFICIENCY + (me.character.spellBonus ?? 0)
    // Spiritual Weapon strikes from beside its target.
    if (spell.kind === 'spirit') {
      return { name: spell.name, bonus, edge: foe.prone || foe.exposedTurns > 0 ? 1 : 0, cover: 0, critOn: 20 }
    }
    return {
      name: spell.name, bonus, edge: this.edgeFor(me, foe, !spell.melee, apart(me, foe) * 5),
      cover: spell.melee ? 0 : this.coverFor(me, foe), critOn: 20,
    }
  }

  /** Dice a spell rolls, and the slot level it would use. */
  private spellDice(me: Actor, spell: Spell): { dice: Dice; slot: number } {
    const free = spell.level === 0 || me.hasFree(spell)
    const slot = free ? spell.level : me.slotFor(spell.level)
    const more = slot > spell.level && spell.up ? spell.up : 0
    return { dice: [spell.dice![0] + (spell.kind === 'missiles' ? 0 : more), spell.dice![1]], slot }
  }

  private healing(me: Actor, spell: Spell): { dice: Dice; bonus: number } {
    const { dice, slot } = this.spellDice(me, spell)
    return { dice, bonus: me.spellMod + (me.character.discipleOfLife && slot > 0 && !me.hasFree(spell) ? 2 + slot : 0) }
  }

  /** The odds and average result of an option for the current actor, or null if it does no harm or healing. */
  preview(o: Option, foe: Actor | null, me = this.actor): Preview | null {
    const sure = (average: number, dice: string): Preview => ({ chance: 1, average, dice, edge: 0, soak: 1, targets: 1 })
    if (o.kind === 'secondWind') return sure(5.5 + me.character.level, diceText([1, 10], me.character.level))
    if (o.kind === 'potion' || o.kind === 'greater') {
      const p = POTIONS[o.kind]
      return sure(averageOf(p.dice) + p.bonus, diceText(p.dice, p.bonus))
    }
    if (o.kind === 'spell' && o.spell.kind === 'heal') {
      const { dice, bonus } = this.healing(me, o.spell)
      return sure(averageOf(dice) + bonus, diceText(dice, bonus))
    }
    if (o.kind === 'spell' && o.spell.kind === 'tempHp') return sure(averageOf(o.spell.dice!) + 4, diceText(o.spell.dice!, 4))
    if (!foe) return null
    if (o.kind === 'weapon') {
      const { weapon } = o
      const r = this.weaponRoll(me, foe, o)
      const mod = this.damageMod(me, o)
      const chance = this.chanceToHit(me, foe, r)
      const crit = Math.min(chance, critChance(r.edge, me.lucky, r.critOn))
      const savage = me.character.savageAttacker && !me.savageUsed
      const sneak = this.sneaks(me, weapon, r.edge)
      const base = diceOf(o)
      const soak = soaks(foe, weapon.type)
      const main = (savage ? averageBestOfTwo(base, weapon.minDie) : averageOf(base, weapon.minDie)) + sneak * 3.5
      const extra = weapon.extra && (!weapon.extra.onEdge || r.edge > 0) ? averageOf(weapon.extra.dice) * soaks(foe, weapon.extra.type) : 0
      const graze = weapon.mastery === 'Graze' ? Math.max(0, me.mod(weapon.ability)) : 0
      return {
        chance, edge: r.edge, soak, targets: 1, dice: diceText(base, mod) + (sneak ? ` + ${sneak}d6` : ''),
        average: chance * (soak * (main + mod) + extra + this.averageBoon(me, foe)) + crit * (soak * main + extra) + (1 - chance) * graze * soak,
      }
    }
    if (o.kind !== 'spell' || !isHarm(o)) return null
    const { spell } = o
    const { dice, slot } = this.spellDice(me, spell)
    const soak = soaks(foe, spell.type)
    const mod = spell.addMod ? me.spellMod : 0
    const average = averageOf(dice) + mod
    const weak = spell.level === 0 && !spell.pool && me.character.potentCantrip ? 0.5 : 0
    if (spell.kind === 'missiles') {
      const darts = 3 + (slot > 1 ? spell.up! : 0)
      return { ...sure(darts * 3.5 * soak, `${darts} × 1d4+1`), soak }
    }
    if (spell.kind === 'save') {
      const targets = this.caught(me, foe, spell)
      const chanceOf = (m: Actor) => saveFailChance(m.saveBonus(spell.save!), me.dcOf(spell), this.saveEdge(m, spell.save!), m.lucky)
      return {
        chance: chanceOf(foe), dice: diceText(dice, mod), edge: 0, soak, targets: targets.length,
        average: targets.reduce((sum, m) => {
          const p = chanceOf(m)
          return sum + average * soaks(m, spell.type) * (p + (1 - p) * (spell.half ? 0.5 : weak))
        }, 0),
      }
    }
    const r = this.spellRoll(me, foe, spell)
    const chance = this.chanceToHit(me, foe, r)
    const crit = critChance(r.edge, me.lucky)
    const rays = spell.kind === 'rays' ? 3 : 1
    return {
      chance, dice: `${rays > 1 ? `${rays} × ` : ''}${diceText(dice, mod)}`, edge: r.edge, soak, targets: 1,
      average: rays * soak * (chance * average + crit * averageOf(dice) + (1 - chance) * average * weak) + chance * this.averageBoon(me, foe),
    }
  }

  private chanceToHit(me: Actor, foe: Actor, r: AttackRoll): number {
    const chance = (extra: number) => Math.max(critChance(r.edge, me.lucky, r.critOn), hitChance(r.bonus + extra, foe.ac + r.cover, r.edge, me.lucky))
    return me.blessed ? (chance(1) + chance(2) + chance(3) + chance(4)) / 4 : chance(0)
  }

  /** What a fire or frost giant's boon adds to a hit, on average. */
  private averageBoon(me: Actor, foe: Actor): number {
    if (me.hasBoon('fire')) return 5.5 * soaks(foe, 'fire')
    if (me.hasBoon('frost')) return 3.5 * soaks(foe, 'cold')
    return 0
  }

  /** The bonus to damage. An off-hand attack leaves out the ability modifier unless it's a penalty. */
  private damageMod(me: Actor, o: WeaponOption): number {
    const mod = me.mod(o.weapon.ability)
    return (o.offhand && !me.character.twoWeaponStyle ? Math.min(0, mod) : mod) + (o.weapon.damageBonus ?? 0)
  }

  /** Sneak Attack dice this attack would get. */
  private sneaks(me: Actor, weapon: Weapon, edge: Edge): number {
    return !me.sneakUsed && edge > 0 && (weapon.finesse || !weapon.melee) ? me.character.sneakAttack ?? 0 : 0
  }

  private saveEdge(a: Actor, ability: Ability): Edge {
    return ability === 'dex' && a.dodging ? 1 : 0
  }

  /** The melee weapon an actor would use for an Opportunity Attack. */
  private bestMelee(me: Actor, foe: Actor): WeaponOption | null {
    let best: WeaponOption | null = null
    let most = -Infinity
    for (const weapon of me.character.weapons) {
      if (!weapon.melee || weapon.trueStrike || me.held(weapon) < 1) continue
      const o: WeaponOption = { kind: 'weapon', weapon, thrown: false, offhand: false }
      const { average } = this.preview(o, foe, me)!
      if (average > most) {
        most = average
        best = o
      }
    }
    return best
  }

  // ---- carrying it out ----

  private spot(a: Point): Point {
    return { x: a.x, y: a.y }
  }

  private log(kind: EventKind, text: string, pop?: GameEvent['pop'], who: Actor = this.hero): void {
    this.events.push({ id: this.nextEvent++, round: this.round, hero: who.hero, kind, text, pop })
    if (this.events.length > MAX_EVENTS) this.events.shift()
  }

  private getUp(a: Actor): void {
    const cost = a.standUp()
    if (cost !== null) this.log('info', `${a.name} stands up, using ${cost} ft of movement`, undefined, a)
  }

  perform(o: Option, foe: Actor | null = null): void {
    if (!this.options(foe).some((x) => sameOption(x, o))) throw new Error(`Not possible now: ${optionName(o)}`)
    const me = this.actor
    if (o.kind !== 'actionSurge') {
      if (isBonus(o)) me.bonusUsed = true
      else if (!(o.kind === 'weapon' && o.offhand)) me.actionUsed = true
    }
    switch (o.kind) {
      case 'weapon':
        me.lightAttack = o.weapon.light && !o.offhand ? { id: o.weapon.id, thrown: o.thrown } : null
        for (let i = 0; i < (me.character.attacks ?? 1) && foe!.hp > 0 && me.hp > 0; i++) this.weaponAttack(me, foe!, o)
        break
      case 'spell':
        this.cast(me, foe, o.spell)
        break
      case 'dash':
      case 'cunningDash':
        me.dashes++
        this.log('info', `${me.name} takes the Dash action`, undefined, me)
        this.getUp(me)
        break
      case 'disengage':
      case 'cunningDisengage':
        me.disengaged = true
        this.log('info', `${me.name} takes the Disengage action`, undefined, me)
        break
      case 'dodge':
        me.dodging = true
        this.log('info', `${me.name} takes the Dodge action`, undefined, me)
        break
      case 'secondWind':
        me.spend('secondWind')
        this.heal(me, roll([1, 10]) + me.character.level, 'uses Second Wind')
        break
      case 'potion':
      case 'greater': {
        const p = POTIONS[o.kind]
        this.potions[o.kind]--
        this.heal(me, roll(p.dice) + p.bonus, `drinks a ${p.name}`)
        break
      }
      case 'adrenalineRush':
        me.spend('rush')
        me.dashes++
        me.tempHp = Math.max(me.tempHp, PROFICIENCY)
        this.log('info', `${me.name} uses Adrenaline Rush: Dash and ${PROFICIENCY} Temporary HP`, undefined, me)
        this.getUp(me)
        break
      case 'steadyAim':
        me.aiming = true
        this.log('info', `${me.name} takes Steady Aim`, undefined, me)
        break
      case 'actionSurge':
        me.spend('actionSurge')
        me.actionUsed = false
        me.surged = true
        this.log('info', `${me.name} uses Action Surge`, undefined, me)
        break
      case 'jaunt':
        me.spend('giant')
        me.jaunting = true
        this.log('info', `${me.name} calls on Cloud’s Jaunt`, undefined, me)
        break
    }
    if (this.mode === 'explore') me.refresh()
  }

  private weaponAttack(me: Actor, foe: Actor, o: WeaponOption, cleaving = false): void {
    const { weapon } = o
    const r = this.weaponRoll(me, foe, o)
    const mod = me.mod(weapon.ability)
    const sneak = this.sneaks(me, weapon, r.edge)
    if (o.thrown) me.carried.set(weapon.stock ?? weapon.id, me.held(weapon) - 1)
    const result = this.attackRoll(me, foe, r)
    if (!result.hit) {
      this.log('miss', `${me.name} misses ${foe.name} with ${weapon.name} (${result.text})`, { ...this.spot(foe), text: 'Miss' }, me)
      if (weapon.mastery === 'Graze' && mod > 0) this.damage(me, foe, [{ amount: mod, type: weapon.type }], `${weapon.name} grazes ${foe.name}`)
      return
    }
    const times = result.crit ? 2 : 1
    const [count, sides] = diceOf(o)
    const dice: Dice = [count * times, sides]
    let amount = roll(dice, weapon.minDie)
    if (me.character.savageAttacker && !me.savageUsed) {
      me.savageUsed = true
      amount = Math.max(amount, roll(dice, weapon.minDie))
    }
    amount += cleaving ? Math.min(0, mod) + (weapon.damageBonus ?? 0) : this.damageMod(me, o)
    if (sneak) {
      me.sneakUsed = true
      amount += roll([sneak * times, 6])
    }
    const parts: Damage[] = [{ amount: Math.max(0, amount), type: weapon.type }]
    if (weapon.extra && (!weapon.extra.onEdge || r.edge > 0)) {
      parts.push({ amount: roll([weapon.extra.dice[0] * times, weapon.extra.dice[1]]), type: weapon.extra.type })
    }
    const how = `${me.name} ${result.crit ? 'critically hits' : 'hits'} ${foe.name} with ${weapon.name}${sneak ? ' and Sneak Attack' : ''} (${result.text})`
    const beside = !cleaving && weapon.mastery === 'Cleave' && !me.cleaveUsed && !o.thrown
      ? this.enemiesOf(me).find((e) => e !== foe && e.awake && apart(e, foe) <= 1 && apart(e, me) <= 1 && clearLine(this.floor, me, e))
      : undefined
    const hurt = this.strike(me, foe, parts, how, result.crit)
    if (foe.hp > 0 && me.hp > 0) this.afterHit(me, foe, weapon, hurt, mod)
    if (beside && beside.hp > 0 && me.hp > 0 && !this.over) {
      me.cleaveUsed = true
      this.weaponAttack(me, beside, o, true)
    }
  }

  private afterHit(me: Actor, foe: Actor, weapon: Weapon, hurt: boolean, mod: number): void {
    if (weapon.rider === 'prone' && !foe.prone && foe.character.size <= 2) this.knockDown(me, foe, '')
    if (weapon.rider === 'poison' && !foe.character.immune?.includes('poison')) {
      foe.poisonedBy.add(me.id)
      this.log('info', `${foe.name} is Poisoned`, undefined, me)
    }
    if (weapon.mastery === 'Sap') foe.sapped = true
    if (weapon.mastery === 'Slow' && hurt) foe.slows.add('mastery')
    if (weapon.mastery === 'Vex' && hurt) this.expose(foe)
    if (weapon.mastery === 'Push') this.push(me, foe, 2)
    if (weapon.mastery === 'Topple' && !foe.prone) {
      const dc = 8 + mod + PROFICIENCY
      const save = this.savingThrow(foe, 'con', foe.saveBonus('con'))
      if (save.total < dc) this.knockDown(me, foe, ` (${save.text} vs DC ${dc})`)
    }
  }

  /** Damage from an attack roll that hit, with any giant's boon. Returns whether it hurt. */
  private strike(me: Actor, foe: Actor, parts: Damage[], how: string, crit: boolean): boolean {
    let boon = ''
    if (parts[0].amount > 0 && (me.hasBoon('fire') || me.hasBoon('frost'))) {
      const fire = me.character.giant === 'fire'
      me.spend('giant')
      parts.push(fire ? { amount: roll([1, 10]), type: 'fire' } : { amount: roll([1, 6]), type: 'cold' })
      boon = fire ? ' and Fire’s Burn' : ' and Frost’s Chill'
      if (!fire) foe.slows.add('frost')
    }
    const hurt = this.damage(me, foe, parts, how + boon, crit)
    if (hurt && foe.hp > 0 && !foe.prone && me.hasBoon('hill')) {
      me.spend('giant')
      this.knockDown(me, foe, ' with Hill’s Tumble')
    }
    return hurt
  }

  private knockDown(me: Actor, foe: Actor, how: string): void {
    foe.prone = true
    this.log('info', `${me.name} knocks ${foe.name} Prone${how}`, { ...this.spot(foe), text: 'Prone' }, me)
  }

  private savingThrow(a: Actor, ability: Ability, bonus: number): { total: number; text: string } {
    const d20 = rollD20(this.saveEdge(a, ability), a.lucky)
    const bless = a.blessed ? die(4) : 0
    const total = d20.value + bonus + bless
    return { total, text: `${ability.toUpperCase()} save ${d20Text(d20)}${signed(bonus)}${blessText(bless)} = ${total}` }
  }

  /** Advantage on the hero's next attack against it, until the end of the hero's next turn. */
  private expose(foe: Actor): void {
    if (!foe.hero) foe.exposedTurns = this.actor.hero ? 2 : 1
  }

  private attackRoll(me: Actor, foe: Actor, r: AttackRoll): { hit: boolean; crit: boolean; text: string } {
    let d20 = rollD20(r.edge, me.lucky)
    // Whatever was riding on the next attack roll is used up.
    if (me.hero) foe.exposedTurns = 0
    me.sapped = me.hidden = me.aiming = false
    const bless = me.blessed ? die(4) : 0
    const ac = foe.ac + r.cover
    const hits = () => d20.value >= r.critOn || (d20.value > 1 && d20.value + r.bonus + bless >= ac)
    let inspired = ''
    if (!hits() && me.inspired) {
      me.inspired = false
      d20 = rerollOne(d20)
      inspired = 'Heroic Inspiration: '
    }
    const total = d20.value + r.bonus + bless
    const crit = d20.value >= r.critOn
    let hit = hits()
    if (hit && !crit && total < ac + 5 && foe.canShield) {
      this.castShield(foe)
      hit = false
    }
    const cover = r.cover ? ' with cover' : ''
    return { hit, crit, text: `${inspired}${d20Text(d20)}${signed(r.bonus)}${blessText(bless)} = ${total} vs AC ${foe.ac + r.cover}${cover}` }
  }

  private castShield(a: Actor): void {
    a.reactionUsed = true
    if (!a.freeSpells.delete('shield')) this.useSlot(a, 1)
    a.shieldUp = true
    this.log('info', `${a.name} casts Shield`, { ...this.spot(a), text: 'Shield!' }, a)
  }

  private useSlot(a: Actor, level: number): void {
    a.slots[a.slotFor(level) - 1]--
    a.slotSpentThisTurn = true
  }

  private cast(me: Actor, foe: Actor | null, spell: Spell): void {
    const again = spell.kind === 'spirit' && me.concentration === spell.id
    const rolled = spell.dice ? this.spellDice(me, spell) : null
    const healing = spell.kind === 'heal' ? this.healing(me, spell) : null
    if (spell.pool) me.spend(spell.pool)
    else if (again || spell.level === 0) { /* free */ } else if (me.hasFree(spell)) me.freeSpells.delete(spell.id)
    else this.useSlot(me, spell.level)
    const casts = `${me.name} casts ${spell.name}`
    switch (spell.kind) {
      case 'heal':
        this.heal(me, roll(healing!.dice) + healing!.bonus, `uses ${spell.name}`)
        return
      case 'preserve':
        this.heal(me, Math.min(5 * me.character.level, Math.floor(me.maxHp / 2) - me.hp), `uses ${spell.name}`)
        return
      case 'tempHp': {
        const amount = roll(rolled!.dice) + 4
        me.tempHp = Math.max(me.tempHp, amount)
        this.log('heal', `${casts} and gains ${amount} Temporary HP`, { ...this.spot(me), text: `+${amount}` }, me)
        return
      }
      case 'aid':
        me.bonusHp = 5
        me.hp += 5
        this.log('heal', `${casts}: 5 more HP until the next Long Rest`, { ...this.spot(me), text: '+5' }, me)
        return
      case 'concentration':
        me.concentration = spell.id
        this.log('info', casts, undefined, me)
        return
      case 'teleport':
        me.jaunting = true
        this.log('info', casts, undefined, me)
        return
      case 'turnUndead': {
        this.log('info', `${me.name} uses ${spell.name}`, undefined, me)
        for (const m of this.undeadNear(me, spell)) {
          const save = this.savingThrow(m, 'wis', m.saveBonus('wis'))
          const dc = me.dcOf(spell)
          if (save.total < dc) m.turned = 10
          this.log(save.total < dc ? 'hit' : 'miss', `${m.name} ${save.total < dc ? 'is turned' : 'resists'} (${save.text} vs DC ${dc})`, { ...this.spot(m), text: save.total < dc ? 'Turned' : 'Saved' }, me)
        }
        return
      }
      case 'missiles': {
        const darts = 3 + (rolled!.slot > 1 ? spell.up! : 0)
        // The darts strike at once, so they are one blow.
        this.damage(me, foe!, [{ amount: roll([darts, 4]) + darts, type: spell.type! }], `${me.name} hits ${foe!.name} with ${spell.name}`)
        me.hidden = false
        return
      }
      case 'save':
        this.castSave(me, foe!, spell, rolled!.dice)
        me.hidden = false
        return
      case 'spirit':
        if (!again) {
          me.concentration = spell.id
          this.log('info', casts, undefined, me)
        }
        this.spellAttack(me, foe!, spell, rolled!.dice)
        return
      case 'rays':
        for (let i = 0; i < 3 && foe!.hp > 0; i++) this.spellAttack(me, foe!, spell, rolled!.dice)
        return
      case 'attack':
        this.spellAttack(me, foe!, spell, rolled!.dice)
    }
  }

  private castSave(me: Actor, aim: Actor, spell: Spell, dice: Dice): void {
    const dc = me.dcOf(spell)
    const full = roll(dice) + (spell.addMod ? me.spellMod : 0)
    const potent = spell.level === 0 && !spell.pool && me.character.potentCantrip
    for (const foe of this.caught(me, aim, spell)) {
      if (this.over) return
      const save = this.savingThrow(foe, spell.save!, foe.saveBonus(spell.save!))
      const saved = save.total >= dc
      const text = `${save.text} vs DC ${dc}`
      if (saved && !spell.half && !potent) {
        this.log('miss', `${foe.name} avoids ${me.name}’s ${spell.name} (${text})`, { ...this.spot(foe), text: 'Saved' }, me)
        continue
      }
      const how = saved ? `${foe.name} resists part of ${me.name}’s ${spell.name} (${text})` : `${me.name}’s ${spell.name} catches ${foe.name} (${text})`
      this.damage(me, foe, [{ amount: saved ? Math.floor(full / 2) : full, type: spell.type! }], how)
      if (!saved && foe.hp > 0 && spell.rider === 'push') this.push(me, foe, 2)
    }
  }

  private spellAttack(me: Actor, foe: Actor, spell: Spell, dice: Dice): void {
    const result = this.attackRoll(me, foe, this.spellRoll(me, foe, spell))
    const mod = spell.addMod ? me.spellMod : 0
    if (!result.hit) {
      this.log('miss', `${me.name} misses ${foe.name} with ${spell.name} (${result.text})`, { ...this.spot(foe), text: 'Miss' }, me)
      if (spell.level === 0 && me.character.potentCantrip) {
        this.damage(me, foe, [{ amount: Math.floor(roll(dice) / 2), type: spell.type! }], `${spell.name} still singes ${foe.name}`)
      }
      return
    }
    const how = `${me.name} ${result.crit ? 'critically hits' : 'hits'} ${foe.name} with ${spell.name} (${result.text})`
    this.strike(me, foe, [{ amount: roll([dice[0] * (result.crit ? 2 : 1), dice[1]]) + mod, type: spell.type! }], how, result.crit)
    if (foe.hp === 0) return
    if (spell.rider === 'edge') this.expose(foe)
    if (spell.rider === 'slow') foe.slows.add(spell.id)
    if (spell.rider === 'poison' && !foe.character.immune?.includes('poison')) foe.poisonedTurns = 2
    if (spell.rider === 'noReactions') foe.noReactions = true
  }

  /** Push straight away from someone, as far as there's room. */
  private push(me: Actor, foe: Actor, squares: number): void {
    const n = apart(me, foe)
    const dx = Math.round((foe.x - me.x) / n)
    const dy = Math.round((foe.y - me.y) / n)
    let moved = 0
    while (moved < squares && canStep(this.floor, foe, dx, dy) && !this.occupant(foe.x + dx, foe.y + dy)) {
      this.place(foe, { x: foe.x + dx, y: foe.y + dy })
      moved++
    }
    if (moved) {
      this.log('move', `${foe.name} is pushed ${moved * 5} ft`, undefined, me)
      this.look()
    }
  }

  private heal(a: Actor, amount: number, how: string): void {
    const healed = Math.min(amount, a.maxHp - a.hp)
    a.hp += healed
    this.log('heal', `${a.name} ${how} and regains ${healed} HP`, { ...this.spot(a), text: `+${healed}` }, a)
  }

  /** Deal damage, with whatever the target does to lessen or answer it. Returns whether any got through. */
  private damage(me: Actor, foe: Actor, parts: Damage[], how: string, crit = false): boolean {
    let dealt = parts
    if (parts.some((p) => p.amount > 0) && !foe.reactionUsed && foe.hasBoon('stone')) {
      foe.reactionUsed = true
      foe.spend('giant')
      let less = Math.max(0, roll([1, 12]) + foe.mod('con'))
      this.log('info', `${foe.name} uses Stone’s Endurance to reduce the damage by ${less}`, undefined, foe)
      dealt = parts.map((p) => {
        const off = Math.min(p.amount, less)
        less -= off
        return { ...p, amount: p.amount - off }
      })
    }
    // Reductions come first, then Resistance and Vulnerability.
    const soaked = [...new Set(dealt.map((p) => soaks(foe, p.type)))]
    dealt = dealt.map((p) => ({ ...p, amount: Math.floor(p.amount * soaks(foe, p.type)) }))
    const amount = dealt.reduce((sum, p) => sum + p.amount, 0)
    const absorbed = Math.min(foe.tempHp, amount)
    foe.tempHp -= absorbed
    const past = amount - absorbed - foe.hp
    foe.hp = Math.max(0, foe.hp - (amount - absorbed))
    if (amount > 0) foe.turned = 0
    const note = soaked.includes(0) ? ' (immune)' : soaked.includes(0.5) ? ' (resisted)' : soaked.includes(2) ? ' (vulnerable)' : ''
    this.log(crit ? 'crit' : 'hit', `${how} for ${dealt.map((p) => `${p.amount} ${p.type}`).join(' and ')} damage${note}`, { ...this.spot(foe), text: `−${amount}` }, me)
    if (foe.hp === 0 && this.staysUp(foe, dealt, amount, past, crit)) foe.hp = 1
    if (foe.hp === 0) {
      this.die(me, foe)
      return true
    }
    if (amount === 0) return false
    if (foe.concentration) {
      const dc = Math.min(30, Math.max(10, Math.floor(amount / 2)))
      const save = this.savingThrow(foe, 'con', foe.saveBonus('con'))
      if (save.total < dc) {
        const spell = foe.character.spells.find((s) => s.id === foe.concentration)!
        foe.concentration = null
        this.log('info', `${foe.name} loses Concentration on ${spell.name} (${save.text} vs DC ${dc})`, undefined, foe)
      }
    }
    if (!foe.reactionUsed && foe.hasBoon('storm') && canSee(this.floor, foe, me)) {
      foe.reactionUsed = true
      foe.spend('giant')
      this.damage(foe, me, [{ amount: roll([1, 8]), type: 'thunder' }], `${foe.name} answers ${me.name} with Storm’s Thunder`)
    }
    return true
  }

  /** Relentless Endurance, or a zombie's Undead Fortitude. */
  private staysUp(foe: Actor, dealt: Damage[], amount: number, past: number, crit: boolean): boolean {
    // Damage left over that equals the hit point maximum kills outright.
    if (foe.relentlessLeft && past < foe.maxHp) {
      foe.relentlessLeft = false
      this.log('info', `${foe.name} stays up at 1 HP through Relentless Endurance`, undefined, foe)
      return true
    }
    if (!foe.character.undeadFortitude || crit || dealt.some((p) => p.type === 'radiant')) return false
    const save = this.savingThrow(foe, 'con', foe.saveBonus('con'))
    if (save.total < 5 + amount) return false
    this.log('info', `${foe.name} staggers on at 1 HP (${save.text} vs DC ${5 + amount})`, undefined, foe)
    return true
  }

  private die(me: Actor, foe: Actor): void {
    foe.concentration = null
    if (foe.hero) {
      this.killer = me.name
      this.log('down', `${foe.name} falls to ${withArticle(me.name)} on floor ${this.depth}`, undefined, me)
    } else {
      this.kills++
      this.log('down', `${foe.name} dies`, undefined, this.hero)
      if (foe.gold) this.floor.items.push({ ...this.spot(foe), kind: 'gold', amount: roll(foe.gold) })
      this.gainXp(foe.xp)
    }
    this.fallen(foe)
  }

  // ---- saving ----

  save(): string {
    return JSON.stringify(this, (_key, value: unknown) =>
      value instanceof Set ? { $set: [...value] } : value instanceof Map ? { $map: [...value] } : value)
  }

  /** Bring back a saved game. Throws if it's damaged. */
  static load(text: string): Game {
    const data = JSON.parse(text, (_key, value) =>
      value?.$set ? new Set(value.$set) : value?.$map ? new Map(value.$map) : value) as Game
    const actor = (a: Actor) => Object.assign(Object.create(Actor.prototype) as Actor, a)
    const game = Object.assign(Object.create(Game.prototype) as Game, data)
    if (game.floor.tiles.length !== WIDTH * HEIGHT) throw new Error('This save is from another version')
    game.hero = actor(data.hero)
    game.monsters = data.monsters.map(actor)
    return game
  }
}

export const isLast = (depth: number): boolean => depth === FLOORS

const diceOf = (o: WeaponOption): Dice => (o.thrown && o.weapon.thrownDice) || o.weapon.dice

/** What share of a type of damage gets through: none, half, all or double. */
function soaks(a: Actor, type: string | undefined): number {
  if (!type) return 1
  const c: Character = a.character
  if (c.immune?.includes(type)) return 0
  return (c.resist.includes(type) ? 0.5 : 1) * (c.vulnerable?.includes(type) ? 2 : 1)
}

const blessText = (bless: number): string => (bless ? `+${bless}` : '')

export const withArticle = (name: string): string => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`

/** "a Wolf", "2 Skeletons and a Zombie". */
export function groupName(members: Actor[]): string {
  const counts = new Map<string, number>()
  for (const m of members) counts.set(m.name, (counts.get(m.name) ?? 0) + 1)
  return [...counts].map(([name, n]) => (n > 1 ? `${n} ${name === 'Wolf' ? 'Wolves' : `${name}s`}` : withArticle(name))).join(' and ')
}

/** Reroll one die of a miss: the one that counted, or the lower of two with Advantage. */
function rerollOne({ dice, edge }: D20): D20 {
  const rerolled = [...dice]
  rerolled[dice.indexOf(Math.min(...dice))] = die(20)
  return { dice: rerolled, edge, value: edge < 0 ? Math.min(...rerolled) : Math.max(...rerolled) }
}

function d20Text({ value, dice, edge }: D20): string {
  return edge === 0 ? `${value}` : `${value} of [${dice.join(', ')}]`
}

export function sameOption(a: Option, b: Option): boolean {
  if (a.kind === 'weapon' && b.kind === 'weapon') {
    return a.weapon.id === b.weapon.id && a.thrown === b.thrown && a.offhand === b.offhand
  }
  if (a.kind === 'spell' && b.kind === 'spell') return a.spell.id === b.spell.id
  return a.kind === b.kind
}

const NAMES: Record<Exclude<Option['kind'], 'weapon' | 'spell'>, string> = {
  dash: 'Dash', disengage: 'Disengage', dodge: 'Dodge', secondWind: 'Second Wind', adrenalineRush: 'Adrenaline Rush',
  jaunt: 'Cloud’s Jaunt', cunningDash: 'Dash', cunningDisengage: 'Disengage', steadyAim: 'Steady Aim',
  actionSurge: 'Action Surge', potion: POTIONS.potion.name, greater: POTIONS.greater.name,
}

export function optionName(o: Option): string {
  if (o.kind === 'weapon') return `${o.thrown ? 'Throw ' : ''}${o.weapon.name}${o.offhand ? ' (off hand)' : ''}`
  return o.kind === 'spell' ? o.spell.name : NAMES[o.kind]
}
