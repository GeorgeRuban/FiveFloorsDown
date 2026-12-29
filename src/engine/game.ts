/**
 * One descent into the dungeon, by the 2024 rules (SRD 5.2.1). Outside combat
 * one hero leads and the rest of the party follows; once monsters notice,
 * everyone rolls Initiative and takes turns. The engine offers the current actor's legal options and carries
 * out the chosen one; who chooses (a player or ai.ts) is not its business.
 */
import { Actor, Hero, type Opening } from './actor'
import { type Build, CLASSES, hitDieOf, makeCharacter, spellsOn } from './build'
import { type Ability, type Character, PROFICIENCY, type Spell, type Weapon } from './characters'
import {
  type D20, type Dice, type Edge, averageBestOfTwo, averageOf, critChance, diceText, die, hitChance, roll, rollD20,
  saveFailChance, signed,
} from './dice'
import { ARMOR, WEAPONS } from './equipment'
import {
  FLOORS, type Floor, HEIGHT, type Item, NEIGHBORS, type Point, WIDTH, apart, at, between, canSee, canStep, clearLine,
  makeFloor, pointOf, stepsFrom, visibleFrom, walkable,
} from './floor'
import { MONSTERS } from './monsters'
import { random } from './rng'
import { RESISTANCE, type SpellItem } from './spells'

/** Squares that Cloud's Jaunt and Misty Step reach. */
const TELEPORT = 6
export const MAX_PARTY = 4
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
      | 'steadyAim' | 'actionSurge' | 'firstAid' | PotionId
  }

type WeaponOption = Option & { kind: 'weapon' }

/** Everything but weapons, spells and these is a Bonus Action. */
const ACTIONS: Option['kind'][] = ['dash', 'disengage', 'dodge', 'firstAid']

export const isBonus = (o: Option): boolean =>
  o.kind === 'weapon' ? o.offhand && !o.nick
    : o.kind === 'spell' ? o.spell.time === 'bonus'
      : o.kind !== 'actionSurge' && !ACTIONS.includes(o.kind)

const HARM: Spell['kind'][] = ['attack', 'rays', 'save', 'missiles', 'spirit']
/** Whether an option is an attempt to hurt an enemy, and so needs one. */
export const isHarm = (o: Option): boolean => o.kind === 'weapon' || (o.kind === 'spell' && HARM.includes(o.spell.kind))

const CARE: Spell['kind'][] = ['heal', 'tempHp', 'aid', 'preserve']
/** Whether an option can be used on a companion. */
export const isForFriend = (o: Option): boolean =>
  o.kind === 'potion' || o.kind === 'greater' || o.kind === 'firstAid'
  || (o.kind === 'spell' && (o.spell.kind === 'heal' || o.spell.kind === 'spare' || o.spell.kind === 'aid' || o.spell.kind === 'concentration'))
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
  /** The reasons for Advantage or Disadvantage, if any. */
  why: string
  /** What creatures in the way add to the target's AC. */
  cover: number
  /** The target takes less, or more, of this damage. */
  soak: number
  /** How many enemies it reaches, and how many friends are in the way. */
  targets: number
  friends: number
}

interface Damage {
  amount: number
  type: string
}

interface AttackRoll {
  name: string
  bonus: number
  edge: Edge
  /** The reasons for Advantage or Disadvantage, if any. */
  why: string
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

/** Why someone could go through an enemy's space, for the log. */
function howPast(me: Actor, other: Actor): string {
  const a = me.character.size
  const b = other.character.size
  if (other.hp === 0) return `over the fallen ${other.name}`
  if (other.turned > 0) return `past ${other.name}, too frightened to block`
  if (b - a >= 2) return `darting past ${other.name}, too small to block`
  if (b > a) return `slipping past ${other.name} by Halfling Nimbleness`
  return b === 0 ? `stepping over ${other.name}` : `pushing past ${other.name}, too big to block`
}

export class Game {
  /** Everyone who came down, living or dead. Their ids are their places here. */
  party: Hero[]
  /** Who leads outside combat, by id. */
  leader = 0
  level = 1
  /** Experience, which is shared evenly: this is what each of them has. */
  xp = 0
  gold: number
  potions: Record<PotionId, number>
  /** Short Rests taken on this floor. */
  rests = 0

  floor!: Floor
  monsters: Actor[] = []
  mode: 'explore' | 'combat' | 'dead' | 'won' = 'explore'
  /** Turn order, by actor id. */
  order: number[] = []
  turn = 0
  round = 0
  private unseenTurns = 0
  /** Groups the party is sneaking past. */
  unaware: number[] = []
  private met: number[] = []
  events: GameEvent[] = []
  private nextEvent = 1
  private nextId = 10
  /** Counts the times something new came into view, so a walk can stop. */
  alerts = 0
  kills = 0
  killer = ''

  constructor(builds: Build[], gold: number) {
    this.party = builds.map((b, i) => new Hero(i, b))
    this.gold = gold
    this.potions = { potion: 2 * builds.length, greater: 0 }
    this.enter(1)
  }

  get depth(): number {
    return this.floor.depth
  }

  get over(): boolean {
    return this.mode === 'dead' || this.mode === 'won'
  }

  /** The party, but for the dead. */
  get living(): Hero[] {
    return this.party.filter((h) => !h.dead)
  }

  /** Those on their feet. */
  get standing(): Hero[] {
    return this.party.filter((h) => h.hp > 0)
  }

  /** Those who can see, or once everyone has fallen, whoever fell last. */
  get eyes(): Hero[] {
    return this.standing.length ? this.standing : this.living
  }

  /** Whoever the player is acting for: the hero whose turn it is, or else the leader. */
  get hero(): Hero {
    if (this.mode === 'combat') {
      const actor = this.byId(this.order[this.turn])
      if (actor instanceof Hero) return actor
    }
    return this.party[this.leader]
  }

  get actor(): Actor {
    return this.mode === 'combat' ? this.byId(this.order[this.turn]) : this.hero
  }

  get herosTurn(): boolean {
    return !this.over && this.actor.hero
  }

  /** What to call the party in the log. */
  private get us(): string {
    return this.living.length > 1 ? 'The party' : this.hero.name
  }

  byId(id: number): Actor {
    return this.party[id] ?? this.monsters.find((m) => m.id === id)!
  }

  get alive(): Actor[] {
    return this.monsters.filter((m) => m.hp > 0)
  }

  private sees(who: Actor[], m: Point): boolean {
    return who.some((h) => canSee(this.floor, h, m))
  }

  /** Living monsters the party can see, nearest first. */
  get inSight(): Actor[] {
    const { hero, eyes } = this
    return this.alive.filter((m) => this.sees(eyes, m)).sort((a, b) => apart(a, hero) - apart(b, hero))
  }

  /** Whoever an actor would fight. Monsters leave the fallen alone. */
  enemiesOf(a: Actor): Actor[] {
    return a.hero ? this.alive : this.standing
  }

  /** Everyone on an actor's side, itself included. */
  private sideOf(a: Actor): Actor[] {
    return a.hero ? this.living : this.alive
  }

  private get everyone(): Actor[] {
    return [...this.living, ...this.alive]
  }

  occupant(x: number, y: number): Actor | undefined {
    return this.everyone.find((a) => a.x === x && a.y === y)
  }

  /** Choose who goes first outside combat, and so who acts there. */
  lead(id: number): void {
    if (this.mode !== 'explore' || !this.living.some((h) => h.id === id)) throw new Error('Can’t lead now')
    this.leader = id
  }

  // ---- the dungeon ----

  private enter(depth: number): void {
    const { floor, monsters } = makeFloor(depth, this.living.length)
    this.floor = floor
    this.monsters = []
    for (const h of this.party) h.x = h.y = -1
    for (const h of [this.hero, ...this.living.filter((x) => x !== this.hero)]) Object.assign(h, this.nearestFree(floor.start))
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
    this.log('info', `${this.us} ${this.living.length > 1 ? 'reaches' : 'steps onto'} floor ${depth}`)
    this.look()
  }

  /** Mark what the party can see. */
  private look(): void {
    for (const h of this.standing) for (const i of visibleFrom(this.floor, h)) this.floor.seen[i] = true
  }

  /** Whether the stairs down are underfoot, and in a fight, whether everyone is close enough to go. */
  get atStairs(): boolean {
    const { hero } = this
    return !this.over && this.herosTurn && this.floor.tiles[at(hero.x, hero.y)] === 'down'
      && (this.mode === 'explore' || this.living.every((h) => apart(h, hero) <= 1))
  }

  /** Go down, resting on the landing: a Long Rest. */
  descend(): void {
    if (!this.atStairs) throw new Error('There are no stairs here')
    this.endCombat(false)
    this.longRest()
    this.enter(this.depth + 1)
  }

  private longRest(): void {
    for (const h of this.living) {
      h.bonusHp = 0
      h.tempHp = 0
      h.hp = h.maxHp
      h.clearSaves()
      h.slots = [...h.character.slots]
      h.freeSpells = new Set(h.character.freeSpells)
      h.uses = new Map(Object.entries(h.character.pools))
      h.inspired = h.character.inspired ?? false
      h.relentlessLeft = h.character.relentless ?? false
      h.hitDice = this.level
    }
    this.log('heal', `${this.us} takes a Long Rest on the stairs and feels fresh`)
  }

  get canRest(): boolean {
    return this.mode === 'explore' && this.rests < SHORT_RESTS && this.inSight.length === 0
  }

  /** A Short Rest: spend Hit Dice on lost Hit Points, and get back what comes back. */
  shortRest(): void {
    if (!this.canRest) throw new Error('Can’t rest now')
    this.rests++
    for (const h of this.living) this.restUp(h)
  }

  private restUp(h: Hero): void {
    const c = h.character
    const sides = hitDieOf(h.build)
    const before = h.hp
    let spent = 0
    while (h.hitDice > 0 && h.maxHp - h.hp >= Math.max(1, Math.floor(sides / 2) + h.mod('con') - 1)) {
      h.hitDice--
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
    // A house rule, since there are few Long Rests to be had.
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
  private rebuild(h: Hero): void {
    const old = h.character
    const c = makeCharacter(h.build, this.level, h.magic)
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
    this.xp += n / this.living.length
    // Thirds don't add up exactly.
    while (this.level < MAX_LEVEL && this.xp > LEVEL_XP[this.level + 1] - 0.001) {
      this.level++
      for (const h of this.living) {
        h.hitDice++
        const down = h.hp === 0
        this.rebuild(h)
        if (down) h.hp = 0
        if (CLASSES[h.build.className].spells) h.newSpells++
        this.log('find', `${h.name} reaches level ${this.level}!`, { ...this.spot(h), text: 'Level up!' })
      }
    }
  }

  /** Who has a new spell to choose, if anyone. */
  get learner(): Hero | null {
    return this.living.find((h) => this.learnableBy(h).length > 0) ?? null
  }

  /** Spells that whoever's turn it is to choose could learn. */
  get learnable(): SpellItem[] {
    return this.learner ? this.learnableBy(this.learner) : []
  }

  private learnableBy(h: Hero): SpellItem[] {
    const cls = CLASSES[h.build.className].spells
    if (!cls || h.newSpells === 0) return []
    const known = new Set([...h.build.spells, ...h.build.featSpells, ...h.build.humanSpells, ...h.character.spells.map((s) => s.id)])
    return spellsOn(cls.list).filter((s) => s.level > 0 && (s.level === 1 || this.level >= 3) && !known.has(s.id))
  }

  learn(id: string): void {
    const h = this.learner
    const spell = this.learnable.find((s) => s.id === id)
    if (!h || !spell || this.mode === 'combat') throw new Error('Can’t learn that now')
    h.build.spells.push(id)
    h.newSpells--
    this.rebuild(h)
    this.log('find', `${h.name} learns ${spell.name}`)
  }

  /** Put the shield on, or away to use both hands. */
  toggleShield(): void {
    const { hero } = this
    if (this.mode !== 'explore' || !hero.ownsShield) throw new Error('Can’t do that now')
    hero.build.shield = !hero.build.shield
    this.rebuild(hero)
  }

  buy(id: PotionId): void {
    const { cost, name } = POTIONS[id]
    if (this.gold < cost || this.mode !== 'explore' || this.floor.tiles[at(this.hero.x, this.hero.y)] !== 'up') throw new Error('Can’t buy that now')
    this.gold -= cost
    this.potions[id]++
    this.log('find', `${this.us} buys a ${name}`)
  }

  /** Whether the peddler who works the stairs is here. */
  get atShop(): boolean {
    return this.mode === 'explore' && this.floor.tiles[at(this.hero.x, this.hero.y)] === 'up'
  }

  private pickUp(): void {
    for (const h of this.standing) {
      const here = this.floor.items.filter((i) => i.x === h.x && i.y === h.y)
      if (!here.length) continue
      this.floor.items = this.floor.items.filter((i) => !here.includes(i))
      for (const item of here) this.gain(item, h)
    }
  }

  private gain(item: Item, finder: Hero): void {
    const found = (what: string) => this.log('find', `${finder.name} finds ${what}`, { ...this.spot(finder), text: '★' })
    if (item.kind === 'gold') {
      this.gold += item.amount
      found(`${item.amount} gold pieces`)
    } else if (item.kind === 'potion' || item.kind === 'greater') {
      this.potions[item.kind]++
      found(`a ${POTIONS[item.kind].name}`)
    } else if (!(item.kind === 'armor' ? this.gainArmor(finder, found) : this.gainWeapon(finder, found))) {
      this.gold += 25
      found('a jewel worth 25 gold pieces')
    }
  }

  /** The living, starting with whoever found something. */
  private from(finder: Hero): Hero[] {
    return [finder, ...this.living.filter((h) => h !== finder)]
  }

  /** Better armor for whoever it helps most. Returns whether there is any. */
  private gainArmor(finder: Hero, found: (what: string) => void): boolean {
    const fits = this.from(finder)
      .flatMap((h) => {
        const a = this.betterArmor(h)
        return a ? [{ h, a, more: a.ac - h.character.ac }] : []
      })
      .sort((x, y) => y.more - x.more)
    if (!fits.length) return false
    const { h, a } = fits[0]
    h.build.armor = a.id
    this.rebuild(h)
    found(`${a.name.toLowerCase()} and ${h === finder ? 'puts it on' : `gives it to ${h.name}`}: AC ${h.character.ac}`)
    return true
  }

  /** The next armor up that a hero can wear without slowing down, if any. */
  private betterArmor(h: Hero): { id: string; name: string; ac: number } | null {
    const now = h.character
    const kinds = CLASSES[h.build.className].armor
    const better = ARMOR.filter((a) => kinds.includes(a.kind))
      .map((a) => ({ a, c: makeCharacter({ ...h.build, armor: a.id }, this.level, h.magic) }))
      .filter(({ c }) => c.ac > now.ac && c.speed >= now.speed)
      .sort((x, y) => x.c.ac - y.c.ac)
    return better[0] ? { id: better[0].a.id, name: better[0].a.name, ac: better[0].c.ac } : null
  }

  /** A magic weapon for whoever has the fewest and could use one. Returns whether anyone could. */
  private gainWeapon(finder: Hero, found: (what: string) => void): boolean {
    const got = (h: Hero) => Object.keys(h.magic).length
    for (const h of this.from(finder).sort((a, b) => got(a) - got(b))) {
      const { build, magic } = h
      const goes = h === finder ? '' : ` and gives it to ${h.name}`
      if (build.className === 'Wizard') {
        if (magic.wand) continue
        magic.wand = 1
        this.rebuild(h)
        found(`a +1 Wand of the War Mage${goes}: +1 to hit with spells`)
        return true
      }
      // A better one of what the hero already fights with.
      const all = WEAPONS.filter((w) => build.weapons[w.id] && !magic[w.id])
      const own = all.filter((w) => !w.thrown)
      const from = own.length ? own : all
      if (!from.length) continue
      const w = from[Math.floor(random() * from.length)]
      magic[w.id] = 1
      this.rebuild(h)
      found(`a +1 ${w.name}${(build.weapons[w.id] ?? 1) > 1 ? ' for each one carried' : ''}${goes}`)
      return true
    }
    return false
  }

  // ---- moving ----

  /** Whether a mover can go through someone's space, and whether it's Difficult Terrain. */
  private passing(me: Actor, other: Actor): { pass: boolean; slow: boolean } {
    const ally = me.hero === other.hero
    const a = me.character.size
    const b = other.character.size
    const helpless = other.hp === 0 || other.turned > 0
    const pass = ally || (this.mode === 'combat' && (helpless || b === 0 || Math.abs(a - b) >= 2 || (!!me.character.nimble && b > a)))
    return { pass, slow: !ally && b !== 0 }
  }

  /** Enemies who would get an Opportunity Attack at a step. */
  private strikers(me: Actor, from: Point, to: Point): Actor[] {
    if (me.disengaged || me.character.agile || this.mode !== 'combat') return []
    return this.enemiesOf(me).filter((e) =>
      (e.hero || e.awake) && e.canReact && apart(e, from) <= 1 && apart(e, to) > 1 && clearLine(this.floor, e, from))
  }

  /** Every square an actor could walk to, with the best way there. Heroes only know what's been seen. */
  reach(me: Actor, feet: number): Map<number, Step> {
    const { floor } = this
    const start = at(me.x, me.y)
    const steps = new Map<number, Step>([[start, { cost: 0, weight: 0, from: -1, risky: false }]])
    const done = new Set<number>()
    const taken = new Map(this.everyone.map((a) => [at(a.x, a.y), a]))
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

  /** The way for the leader to walk somewhere outside combat, or null if there's none known. */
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

  /** Move the current actor in combat, or lead the party outside it. Returns whether it got there. */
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
    const who = this.occupant(to.x, to.y)
    // Outside combat, a companion in the way changes places.
    if (!steps.has(goal) || (who && (who === me || this.mode === 'combat' || !who.hero))) throw new Error(`Can’t move to ${to.x}, ${to.y}`)
    let feet = 0
    let past: string[] = []
    const done = () => {
      if (feet && this.round) this.log('move', [`${me.name} moves ${feet} ft`, ...past].join(', '), undefined, me)
      feet = 0
      past = []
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
          // Being struck down may have ended the fight, and brought them round.
          if (me.hp === 0 || this.mode !== 'combat') return false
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
      const left = this.spot(me)
      this.place(me, next)
      if (this.mode === 'explore') this.follow(left)
      const others = this.occupantsAt(next).filter((a) => a !== me)
      const through = others.length > 0
      for (const other of others) if (other.hero !== me.hero) past.push(howPast(me, other))
      const fighting = this.mode
      if (this.arrive(me) && !through) {
        if (fighting === 'combat') done()
        return this.at(me, to)
      }
    }
    done()
    return true
  }

  /** Outside combat the others keep up with the leader, who has just left a square. */
  private follow(left: Point): void {
    const lead = this.hero
    const others = this.living.filter((h) => h !== lead)
    if (!others.length) return
    const steps = stepsFrom(this.floor, lead)
    const far = (p: Point) => steps.get(at(p.x, p.y)) ?? Infinity
    for (const h of others) if (apart(h, lead) === 0) this.place(h, left)
    others.sort((a, b) => far(a) - far(b))
    for (const h of others) {
      // Two steps at a time, so that stragglers catch up.
      for (let i = 0; i < 2; i++) {
        let best: Point | null = null
        for (const [dx, dy] of NEIGHBORS) {
          const p = { x: h.x + dx, y: h.y + dy }
          if (canStep(this.floor, h, dx, dy) && far(p) < far(best ?? h) && !this.occupant(p.x, p.y)) best = p
        }
        if (!best) break
        this.place(h, best)
      }
    }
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
    return this.everyone.filter((a) => a.x === p.x && a.y === p.y)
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

  /** Check whether monsters notice the party. Returns whether anything happened. */
  private notice(): boolean {
    let news = false
    let alarmed = false
    let ambush = true
    for (const group of new Set(this.alive.filter((m) => !m.awake).map((m) => m.group))) {
      const members = this.alive.filter((m) => m.group === group)
      const watching = members.filter((m) => this.sees(this.standing, m))
      if (!watching.length) continue
      const names = groupName(members)
      if (!this.met.includes(group)) {
        this.met.push(group)
        news = true
        const best = Math.max(...members.map((m) => m.perception))
        // The clumsiest gives everyone away.
        const { total, check } = this.standing.map((h) => this.stealth(h)).reduce((a, b) => (b.total < a.total ? b : a))
        const how = `${check} vs ${best}`
        if (total >= best) {
          this.unaware.push(group)
          this.log('info', `${this.us} sees ${names}, unnoticed (${how})`)
        } else {
          this.log('info', `${names[0].toUpperCase()}${names.slice(1)} ${members.length > 1 ? 'notice' : 'notices'} ${this.living.length > 1 ? 'the party' : this.hero.name} (${how})`, undefined, members[0])
          this.wake(group)
          alarmed = true
          ambush = false
        }
      } else if (!this.unaware.includes(group)) {
        // Lost the party earlier, and now sees them again.
        this.wake(group)
        alarmed = true
        ambush = false
      } else if (watching.some((m) => this.standing.some((h) => apart(m, h) <= 2))) {
        this.wake(group)
        alarmed = true
      }
    }
    if (news || alarmed) this.alerts++
    if (alarmed) this.fight(ambush)
    return news || alarmed
  }

  private stealth(h: Hero): { total: number; check: string } {
    const c = h.character
    const d20 = rollD20(c.noisy ? -1 : 0, h.lucky)
    const total = d20.value + c.stealth
    return { total, check: `${this.living.length > 1 ? `${h.name}’s ` : ''}Stealth ${d20Text(d20)}${signed(c.stealth)} = ${total}` }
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
    this.unseenTurns = 0
    for (const h of this.living) {
      h.hidden = ambush
      this.rollInitiative(h, h.character.athlete ? 1 : 0)
    }
    for (const m of joining) this.rollInitiative(m, ambush ? -1 : 0)
    this.sortOrder([...this.living.map((h) => h.id), ...joining.map((m) => m.id)])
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
      // What a hero's blows did to enemies lasts until now.
      for (const m of this.monsters) {
        m.sappedBy.delete(me.id)
        for (const [slow, by] of m.slows) if (by === me.id) m.slows.delete(slow)
      }
    } else {
      for (const h of this.living) {
        h.poisonedBy.delete(me.id)
        if (canSee(this.floor, me, h)) h.hidden = false
      }
      if (me.turned > 0) me.turned--
    }
    // These are limits per turn, anyone's turn.
    for (const a of [...this.party, ...this.monsters]) a.sneakUsed = a.savageUsed = a.slotSpentThisTurn = a.cleaveUsed = a.resisted = false
    if (me instanceof Hero && me.hp === 0) this.clingToLife(me)
    else this.getUp(me)
  }

  /** The turn of someone at 0 Hit Points: a Death Saving Throw, unless they're Stable. */
  private clingToLife(h: Hero): void {
    if (!h.stable) {
      const d20 = rollD20(0, h.lucky).value
      if (d20 === 20) {
        h.regain(1)
        this.log('heal', `${h.name} rolls a 20 on a Death Saving Throw and comes round with 1 HP`, { ...this.spot(h), text: '+1' })
        this.getUp(h)
        return
      }
      const total = d20 + (h.blessed ? die(4) : 0)
      const saved = d20 > 1 && total >= 10
      if (saved) h.successes++
      else h.failures += d20 === 1 ? 2 : 1
      this.log('info', `${h.name} ${saved ? 'succeeds on' : 'fails'} a Death Saving Throw (${total}): ${this.dying(h)}`, { ...this.spot(h), text: saved ? '✓' : '✗' }, h)
      if (h.failures >= 3) return this.perish(h)
      if (h.successes >= 3) this.stabilize(h)
    }
    this.endTurn()
  }

  private dying(h: Hero): string {
    return `${Math.min(3, h.successes)} saved, ${Math.min(3, h.failures)} failed`
  }

  private stabilize(h: Hero): void {
    h.clearSaves()
    h.stable = true
    this.log('heal', `${h.name} is Stable`, { ...this.spot(h), text: 'Stable' })
  }

  endTurn(): void {
    if (this.mode !== 'combat') return
    const me = this.actor
    me.jaunting = false
    if (me.hero) {
      for (const m of this.monsters) {
        m.openings = m.openings.filter((o) => o.by !== me.id || --o.turns > 0)
        const sick = m.sickBy.get(me.id)
        if (sick === 1) m.sickBy.delete(me.id)
        else if (sick) m.sickBy.set(me.id, sick - 1)
      }
      this.unseenTurns = this.alive.some((m) => m.awake && this.sees(this.living, m)) ? 0 : this.unseenTurns + 1
      if (this.unseenTurns >= LOST_AFTER * this.living.length) {
        this.log('info', `${this.us} has shaken them off`)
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
    for (const h of this.living) {
      h.refresh()
      h.prone = h.hidden = false
      h.sappedBy.clear()
      h.concentration = null
      h.wards.clear()
      h.poisonedBy.clear()
      h.slows.clear()
      if (!settle) continue
      h.restock()
      // The others see to the fallen.
      if (h.hp === 0) {
        h.regain(1)
        this.log('heal', `${h.name} comes round with 1 HP`, { ...this.spot(h), text: '+1' })
      }
    }
    for (const m of this.alive) {
      m.awake = false
      m.turned = 0
    }
  }

  /** Take a dead monster out of the fight, and stop if nobody's left. */
  private fallen(who: Actor): void {
    for (const h of this.party) h.poisonedBy.delete(who.id)
    const wasTurn = this.leaveOrder(who)
    if (who.kind === 'ogre' && !this.alive.some((m) => m.kind === 'ogre')) {
      this.mode = 'won'
      return
    }
    if (this.mode !== 'combat') return
    if (!this.alive.some((m) => m.awake)) this.endCombat(true)
    else if (wasTurn) this.startTurn()
  }

  /** Returns whether it was that actor's turn, which is now the next one's. */
  private leaveOrder(who: Actor): boolean {
    const i = this.order.indexOf(who.id)
    if (i < 0) return false
    const wasTurn = i === this.turn
    this.order.splice(i, 1)
    if (i < this.turn) this.turn--
    if (this.turn >= this.order.length) {
      this.turn = 0
      this.round++
    }
    return wasTurn
  }

  /** A hero reaches 0 Hit Points. The last one standing takes the party with them. */
  private drop(h: Hero, me: Actor, outright: boolean): void {
    this.stopConcentrating(h)
    h.prone = true
    h.hidden = h.jaunting = false
    if (!this.standing.length) {
      this.killer = me.name
      this.log('down', `${h.name} falls to ${withArticle(me.name)} on floor ${this.depth}`, undefined, me)
      this.mode = 'dead'
    } else if (outright) this.perish(h)
    else {
      this.log('down', `${h.name} falls to ${me.hero ? me.name : withArticle(me.name)} and lies dying`, undefined, me)
      this.stepAside(h)
      if (this.actor === h) this.endTurn()
    }
  }

  /** A hero dies for good, while others fight on. */
  private perish(h: Hero): void {
    h.dead = true
    this.log('down', `${h.name} dies on floor ${this.depth}`, { ...this.spot(h), text: 'Dead' }, h)
    if (this.leader === h.id) this.leader = this.standing[0].id
    if (this.leaveOrder(h)) this.startTurn()
  }

  private stopConcentrating(a: Actor): void {
    if (!a.concentration) return
    for (const h of this.party) if (h.wards.get(a.concentration) === a.id) h.wards.delete(a.concentration)
    a.concentration = null
  }

  // ---- what an actor may do ----

  /** Everything the current actor could do, given who it's aiming at and who it's helping. */
  options(foe: Actor | null, friend: Actor = this.actor): Option[] {
    if (this.over) return []
    const me = this.actor
    const all = this.allOptions(me, foe && foe.hp > 0 && canSee(this.floor, me, foe) ? foe : null, friend)
    return this.mode === 'combat' ? all : all.filter(isCare)
  }

  private allOptions(me: Actor, foe: Actor | null, friend: Actor): Option[] {
    const out: Option[] = []
    const c = me.character
    if (!me.actionUsed) {
      if (foe) for (const weapon of c.weapons) if (!(me.surged && weapon.trueStrike)) out.push(...this.weaponUses(me, foe, weapon, false))
      if (!me.surged) for (const spell of c.spells) if (spell.time === 'action' && this.castable(me, foe, spell, friend)) out.push({ kind: 'spell', spell })
      out.push({ kind: 'dash' }, { kind: 'disengage' }, { kind: 'dodge' })
      if (friend instanceof Hero && friend !== me && friend.hp === 0 && !friend.stable && this.within(me, friend, 5)) out.push({ kind: 'firstAid' })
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
      for (const spell of c.spells) if (spell.time === 'bonus' && this.castable(me, foe, spell, friend)) out.push({ kind: 'spell', spell })
      if (me.hero && friend.hp < friend.maxHp && this.within(me, friend, 5)) for (const kind of ['potion', 'greater'] as const) if (this.potions[kind] > 0) out.push({ kind })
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

  private within(me: Actor, other: Actor, feet: number): boolean {
    return me === other || (apart(me, other) * 5 <= feet && canSee(this.floor, me, other))
  }

  private castable(me: Actor, foe: Actor | null, spell: Spell, friend: Actor): boolean {
    if (!me.canPayFor(spell)) return false
    if (spell.kind === 'heal') return friend.hp < friend.maxHp && this.within(me, friend, spell.range)
    if (spell.kind === 'preserve') return this.bloodied(me, spell).length > 0
    if (spell.kind === 'tempHp') return me.tempHp === 0
    if (spell.kind === 'aid') return this.helped(me, spell, friend).length > 0
    if (spell.kind === 'spare') return friend instanceof Hero && friend.hp === 0 && !friend.stable && this.within(me, friend, spell.range)
    // Only worth offering against what's here.
    if (spell.id.startsWith(RESISTANCE) && !this.threatened(spell.type!)) return false
    if (spell.kind === 'concentration') return me.concentration !== spell.id && this.helped(me, spell, friend).length > 0
    if (spell.kind === 'teleport') return true
    if (spell.kind === 'turnUndead') return this.undeadNear(me, spell).length > 0
    return !!foe && apart(me, foe) * 5 <= spell.range
  }

  /** Whether any enemy in sight does a type of damage. */
  private threatened(type: string): boolean {
    return this.inSight.some((m) => m.awake && m.character.weapons.some((w) => w.type === type || w.extra?.type === type))
  }

  /** Who Aid, Bless, Shield of Faith or Resistance would help: the one chosen, and for Aid and Bless whoever else is nearest. */
  helped(me: Actor, spell: Spell, friend: Actor): Actor[] {
    const aid = spell.kind === 'aid'
    const near = this.sideOf(me).filter((a) => this.within(me, a, spell.range) && (aid ? a.bonusHp === 0 : a.hp > 0 && !a.wards.has(spell.id)))
    if (!aid && spell.id !== 'bless') return near.filter((a) => a === friend)
    const rank = (a: Actor) => (a === friend ? 0 : a.hp === 0 ? 1 : 2)
    const most = aid || me.hasFree(spell) ? 3 : 2 + me.slotFor(spell.level)
    return near.sort((a, b) => rank(a) - rank(b) || apart(me, a) - apart(me, b)).slice(0, most)
  }

  /** Whom Preserve Life could heal: those with less than half their Hit Points. */
  private bloodied(me: Actor, spell: Spell): Hero[] {
    return this.living.filter((h) => h.hp < Math.floor(h.maxHp / 2) && this.within(me, h, spell.range))
  }

  private undeadNear(me: Actor, spell: Spell): Actor[] {
    return this.alive.filter((m) => m.character.undead && m.awake && m.turned === 0 && apart(me, m) * 5 <= spell.range && canSee(this.floor, me, m))
  }

  /** Everyone an area spell aimed at a target would catch, friends too. The caster places it to spare themself. */
  caught(me: Actor, foe: Actor, spell: Spell): Actor[] {
    if (!spell.area) return [foe]
    const { shape, size } = spell.area
    const [dx, dy] = [foe.x - me.x, foe.y - me.y]
    const len = Math.hypot(dx, dy)
    // Friends come first, since the fight is over once the last enemy dies.
    return [...this.sideOf(me).filter((a) => a !== me), ...this.enemiesOf(me)].filter((m) => {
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

  /** Whether an attack has Advantage or Disadvantage, and why, in a few words. */
  private edgeFor(me: Actor, foe: Actor, ranged: boolean, feet: number, weapon?: Weapon): { edge: Edge; why: string } {
    const close = feet <= 5
    const good: string[] = []
    const bad: string[] = []
    if (isOpen(foe, me)) good.push('target left open')
    if (foe.prone) (close ? good : bad).push(close ? 'target Prone' : 'target Prone and not beside you')
    if (me.hidden) good.push('unseen')
    if (me.aiming) good.push('Steady Aim')
    if (me.character.packTactics && this.alive.some((m) => m !== me && m.awake && m.turned === 0 && apart(m, foe) <= 1)) good.push('Pack Tactics')
    if (foe.turned > 0) good.push('target turned')
    if (foe.dodging) bad.push('target dodging')
    if (me.sappedBy.size > 0) bad.push('Sapped')
    if (me.prone) bad.push('you’re Prone')
    if (me.poisoned) bad.push('Poisoned')
    if (weapon?.clumsy) bad.push('weapon too heavy')
    if (ranged && this.enemiesOf(me).some((e) => (e.hero || e.awake) && e.turned === 0 && apart(e, me) <= 1)) bad.push('enemy beside you')
    if (weapon?.range && ranged && feet > weapon.range[0]) bad.push(`beyond ${weapon.range[0]} ft`)
    const [up, down] = [good.join(', '), bad.join(', ')]
    if (up && down) return { edge: 0, why: `Advantage (${up}) and Disadvantage (${down}) cancel out` }
    return up ? { edge: 1, why: `Advantage: ${up}` } : down ? { edge: -1, why: `Disadvantage: ${down}` } : { edge: 0, why: '' }
  }

  /** Half Cover from a creature in the way. */
  private coverFor(me: Actor, foe: Actor): number {
    return between(me, foe).some((p) => (this.occupant(p.x, p.y)?.hp ?? 0) > 0) ? 2 : 0
  }

  private weaponRoll(me: Actor, foe: Actor, o: WeaponOption): AttackRoll {
    const ranged = o.thrown || !o.weapon.melee
    return {
      name: o.weapon.name, bonus: me.mod(o.weapon.ability) + PROFICIENCY + (o.weapon.bonus ?? 0),
      ...this.edgeFor(me, foe, ranged, apart(me, foe) * 5, o.weapon), cover: ranged ? this.coverFor(me, foe) : 0,
      critOn: me.character.critOn ?? 20,
    }
  }

  private spellRoll(me: Actor, foe: Actor, spell: Spell): AttackRoll {
    const bonus = me.spellMod + PROFICIENCY + (me.character.spellBonus ?? 0)
    // Spiritual Weapon strikes from beside its target.
    if (spell.kind === 'spirit') {
      const why = [foe.prone && 'target Prone', isOpen(foe, me) && 'target left open'].filter(Boolean).join(', ')
      return { name: spell.name, bonus, edge: why ? 1 : 0, why: why && `Advantage: ${why}`, cover: 0, critOn: 20 }
    }
    return {
      name: spell.name, bonus, ...this.edgeFor(me, foe, !spell.melee, apart(me, foe) * 5),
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
    const sure = (average: number, dice: string): Preview => ({ chance: 1, average, dice, edge: 0, why: '', cover: 0, soak: 1, targets: 1, friends: 0 })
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
      const sneak = this.sneaks(me, foe, weapon, r.edge)
      const base = diceOf(o)
      const soak = soaks(foe, weapon.type)
      const main = (savage ? averageBestOfTwo(base, weapon.minDie) : averageOf(base, weapon.minDie)) + sneak * 3.5
      const extra = weapon.extra && (!weapon.extra.onEdge || r.edge > 0) ? averageOf(weapon.extra.dice) * soaks(foe, weapon.extra.type) : 0
      const graze = weapon.mastery === 'Graze' ? Math.max(0, me.mod(weapon.ability)) : 0
      return {
        chance, edge: r.edge, why: r.why, cover: r.cover, soak, targets: 1, friends: 0, dice: diceText(base, mod) + (sneak ? ` + ${sneak}d6` : ''),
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
      const caught = this.caught(me, foe, spell)
      const targets = caught.filter((a) => a.hero !== me.hero)
      const chanceOf = (m: Actor) => saveFailChance(m.saveBonus(spell.save!), me.dcOf(spell), this.saveEdge(m, spell.save!), m.lucky)
      return {
        chance: chanceOf(foe), dice: diceText(dice, mod), edge: 0, why: '', cover: 0, soak, targets: targets.length, friends: caught.length - targets.length,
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
      chance, dice: `${rays > 1 ? `${rays} × ` : ''}${diceText(dice, mod)}`, edge: r.edge, why: r.why, cover: r.cover, soak, targets: 1, friends: 0,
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
  private sneaks(me: Actor, foe: Actor, weapon: Weapon, edge: Edge): number {
    // A friend beside the target will do as well as Advantage, if there's no Disadvantage.
    const open = edge > 0 || (edge === 0 && this.sideOf(me).some((a) => a !== me && a.hp > 0 && apart(a, foe) <= 1))
    return !me.sneakUsed && open && (weapon.finesse || !weapon.melee) ? me.character.sneakAttack ?? 0 : 0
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

  perform(o: Option, foe: Actor | null = null, friend: Actor = this.actor): void {
    if (!this.options(foe, friend).some((x) => sameOption(x, o))) throw new Error(`Not possible now: ${optionName(o)}`)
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
        this.cast(me, foe, o.spell, friend)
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
        this.heal(me, roll([1, 10]) + me.character.level, `${me.name} uses Second Wind`)
        break
      case 'potion':
      case 'greater': {
        const p = POTIONS[o.kind]
        this.potions[o.kind]--
        this.heal(friend, roll(p.dice) + p.bonus, friend === me ? `${me.name} drinks a ${p.name}` : `${me.name} gives a ${p.name} to ${friend.name}`, me)
        break
      }
      case 'firstAid': {
        const d20 = rollD20(0, me.lucky)
        const total = d20.value + me.mod('wis')
        this.log('info', `${me.name} ${total >= 10 ? 'treats' : 'can’t stop the bleeding of'} ${friend.name} (Medicine ${d20Text(d20)}${signed(me.mod('wis'))} = ${total} vs DC 10)`, undefined, me)
        if (total >= 10) this.stabilize(friend as Hero)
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
    const sneak = this.sneaks(me, foe, weapon, r.edge)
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
    if (weapon.mastery === 'Sap') foe.sappedBy.add(me.id)
    if (weapon.mastery === 'Slow' && hurt) foe.slows.set('mastery', me.id)
    if (weapon.mastery === 'Vex' && hurt) this.expose(me, foe, false)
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
      if (!fire) foe.slows.set('frost', me.id)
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
    // The unconscious can't dodge or brace themselves.
    if (a.hp === 0 && (ability === 'str' || ability === 'dex')) return { total: 0, text: 'helpless' }
    const d20 = rollD20(this.saveEdge(a, ability), a.lucky)
    const bless = a.blessed ? die(4) : 0
    const total = d20.value + bonus + bless
    return { total, text: `${ability.toUpperCase()} save ${d20Text(d20)}${signed(bonus)}${blessText(bless)} = ${total}` }
  }

  /** Advantage on the next attack against someone, until the end of the attacker's next turn. */
  private expose(me: Actor, foe: Actor, anyone: boolean): void {
    foe.openings = foe.openings.filter((o) => o.by !== me.id || o.anyone !== anyone)
    if (!foe.hero) foe.openings.push({ by: me.id, anyone, turns: this.actor === me ? 2 : 1 })
  }

  private attackRoll(me: Actor, foe: Actor, r: AttackRoll): { hit: boolean; crit: boolean; text: string } {
    let d20 = rollD20(r.edge, me.lucky)
    // Whatever was riding on the next attack roll is used up.
    foe.openings = foe.openings.filter((o) => !opensFor(o, me))
    me.sappedBy.clear()
    me.hidden = me.aiming = false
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

  private cast(me: Actor, foe: Actor | null, spell: Spell, friend: Actor): void {
    const again = spell.kind === 'spirit' && me.concentration === spell.id
    const rolled = spell.dice ? this.spellDice(me, spell) : null
    const healing = spell.kind === 'heal' ? this.healing(me, spell) : null
    const helped = spell.kind === 'aid' || spell.kind === 'concentration' ? this.helped(me, spell, friend) : []
    const on = me.hero && this.living.length > 1 ? ` on ${nameList(helped)}` : ''
    if (spell.pool) me.spend(spell.pool)
    else if (again || spell.level === 0) { /* free */ } else if (me.hasFree(spell)) me.freeSpells.delete(spell.id)
    else this.useSlot(me, spell.level)
    const casts = `${me.name} casts ${spell.name}`
    switch (spell.kind) {
      case 'heal':
        this.heal(friend, roll(healing!.dice) + healing!.bonus, `${me.name} uses ${spell.name}${friend === me ? '' : ` on ${friend.name}`}`, me)
        return
      case 'preserve': {
        // Shared out a point at a time to whoever is worst off.
        const share = new Map<Hero, number>()
        for (let left = 5 * me.character.level; left > 0; left--) {
          const now = (h: Hero) => h.hp + (share.get(h) ?? 0)
          const worst = this.bloodied(me, spell).filter((h) => now(h) < Math.floor(h.maxHp / 2)).sort((a, b) => now(a) - now(b))[0]
          if (!worst) break
          share.set(worst, (share.get(worst) ?? 0) + 1)
        }
        for (const [h, n] of share) this.heal(h, n, `${me.name} uses ${spell.name}${h === me ? '' : ` on ${h.name}`}`, me)
        return
      }
      case 'tempHp': {
        const amount = roll(rolled!.dice) + 4
        me.tempHp = Math.max(me.tempHp, amount)
        this.log('heal', `${casts} and gains ${amount} Temporary HP`, { ...this.spot(me), text: `+${amount}` }, me)
        return
      }
      case 'aid':
        this.log('heal', `${casts}${on}: 5 more HP until the next Long Rest`, undefined, me)
        for (const a of helped as Hero[]) {
          a.bonusHp = 5
          a.regain(5)
          this.log('heal', `${a.name} has ${a.hp} HP`, { ...this.spot(a), text: '+5' }, a)
        }
        return
      case 'concentration':
        this.stopConcentrating(me)
        me.concentration = spell.id
        for (const a of helped) a.wards.set(spell.id, me.id)
        this.log('info', casts + on, undefined, me)
        return
      case 'spare':
        this.log('info', `${casts} on ${friend.name}`, undefined, me)
        this.stabilize(friend as Hero)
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
          this.stopConcentrating(me)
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
    if (spell.rider === 'edge') this.expose(me, foe, true)
    if (spell.rider === 'slow') foe.slows.set(spell.id, me.id)
    if (spell.rider === 'poison' && !foe.character.immune?.includes('poison')) foe.sickBy.set(me.id, 2)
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

  private heal(a: Actor, amount: number, how: string, by = a): void {
    const healed = (a as Hero).regain(amount)
    this.log('heal', `${how}${a === by ? ' and' : ', who'} regains ${healed} HP`, { ...this.spot(a), text: `+${healed}` }, by)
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
    const eased = foe.resisted ? undefined : dealt.find((p) => p.amount > 0 && foe.wards.has(RESISTANCE + p.type))
    if (eased) {
      foe.resisted = true
      const less = Math.min(eased.amount, die(4))
      dealt = dealt.map((p) => (p === eased ? { ...p, amount: p.amount - less } : p))
      this.log('info', `Resistance takes ${less} off the ${eased.type} damage to ${foe.name}`, undefined, foe)
    }
    // Reductions come first, then Resistance and Vulnerability.
    const soaked = [...new Set(dealt.map((p) => soaks(foe, p.type)))]
    dealt = dealt.map((p) => ({ ...p, amount: Math.floor(p.amount * soaks(foe, p.type)) }))
    const amount = dealt.reduce((sum, p) => sum + p.amount, 0)
    const absorbed = Math.min(foe.tempHp, amount)
    foe.tempHp -= absorbed
    const wasDown = foe.hp === 0
    const past = amount - absorbed - foe.hp
    foe.hp = Math.max(0, foe.hp - (amount - absorbed))
    if (amount > 0) foe.turned = 0
    const note = soaked.includes(0) ? ' (immune)' : soaked.includes(0.5) ? ' (resisted)' : soaked.includes(2) ? ' (vulnerable)' : ''
    this.log(crit ? 'crit' : 'hit', `${how} for ${dealt.map((p) => `${p.amount} ${p.type}`).join(' and ')} damage${note}`, { ...this.spot(foe), text: `−${amount}` }, me)
    if (wasDown) {
      this.worsen(foe as Hero, amount - absorbed, crit)
      return true
    }
    if (foe.hp === 0 && this.staysUp(foe, dealt, amount, past, crit)) foe.hp = 1
    if (foe.hp === 0) {
      if (foe instanceof Hero) this.drop(foe, me, past >= foe.maxHp)
      else this.die(foe)
      return true
    }
    if (amount === 0) return false
    if (foe.concentration) {
      const dc = Math.min(30, Math.max(10, Math.floor(amount / 2)))
      const save = this.savingThrow(foe, 'con', foe.saveBonus('con'))
      if (save.total < dc) {
        const spell = foe.character.spells.find((s) => s.id === foe.concentration)!
        this.stopConcentrating(foe)
        this.log('info', `${foe.name} loses Concentration on ${spell.name} (${save.text} vs DC ${dc})`, undefined, foe)
      }
    }
    if (me.hero !== foe.hero && !foe.reactionUsed && foe.hasBoon('storm') && canSee(this.floor, foe, me)) {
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

  /** Damage to someone already at 0 Hit Points. */
  private worsen(h: Hero, amount: number, crit: boolean): void {
    if (amount <= 0) return
    h.stable = false
    h.failures += crit ? 2 : 1
    if (h.failures >= 3 || amount >= h.maxHp) this.perish(h)
    else this.log('info', `${h.name} is closer to death: ${this.dying(h)}`, undefined, h)
  }

  private die(foe: Actor): void {
    foe.concentration = null
    this.kills++
    this.log('down', `${foe.name} dies`)
    if (foe.gold) this.floor.items.push({ ...this.spot(foe), kind: 'gold', amount: roll(foe.gold) })
    this.gainXp(foe.xp)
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
    if (data.floor.tiles.length !== WIDTH * HEIGHT) throw new Error('This save is from another version')
    const { party } = data as unknown as { party?: Hero[] }
    if (!party) return Game.loadSolo(data as Game & OldGame)
    const game = Object.assign(Object.create(Game.prototype) as Game, data)
    game.party = party.map((h) => Object.assign(Object.create(Hero.prototype) as Hero, h))
    game.monsters = data.monsters.map((a) => Object.assign(Object.create(Actor.prototype) as Actor, a))
    return game
  }

  /** A game saved before there were parties. */
  private static loadSolo(data: Game & OldGame): Game {
    const { hero, build, magic, ownsShield, hitDice, newSpells, ...rest } = data
    const fresh = () => ({ slows: new Map(), sappedBy: new Set(), sickBy: new Map(), wards: new Map(), openings: [], concentration: null })
    const game = Object.assign(Object.create(Game.prototype) as Game, rest)
    game.leader = 0
    game.unseenTurns = 0
    game.party = [Object.assign(new Hero(0, build), hero, fresh(), { build, magic, ownsShield, hitDice, newSpells })]
    game.monsters = data.monsters.map((a) => Object.assign(new Actor(a.id, a.character, false, a), a, fresh()))
    return game
  }
}

/** What a lone hero's game kept in place of a party. */
type OldGame = { hero: Actor } & Pick<Hero, 'build' | 'magic' | 'ownsShield' | 'hitDice' | 'newSpells'>

const opensFor = (o: Opening, me: Actor): boolean => me.hero && (o.anyone || o.by === me.id)
const isOpen = (foe: Actor, me: Actor): boolean => foe.openings.some((o) => opensFor(o, me))

/** "Ann", "Ann and Bob", "Ann, Bob and Cid". */
const listed = (names: string[]): string =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''
export const nameList = (who: Actor[]): string => listed(who.map((a) => a.name))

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
  return listed([...counts].map(([name, n]) => (n > 1 ? `${n} ${name === 'Wolf' ? 'Wolves' : `${name}s`}` : withArticle(name))))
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
  actionSurge: 'Action Surge', firstAid: 'First aid', potion: POTIONS.potion.name, greater: POTIONS.greater.name,
}

export function optionName(o: Option): string {
  if (o.kind === 'weapon') return `${o.thrown ? 'Throw ' : ''}${o.weapon.name}${o.offhand ? ' (off hand)' : ''}`
  return o.kind === 'spell' ? o.spell.name : NAMES[o.kind]
}
