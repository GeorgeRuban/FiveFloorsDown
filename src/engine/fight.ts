/**
 * A fight by the 2024 rules (SRD 5.2.1), between two sides on a grid. It offers
 * the current actor's legal options and carries out the chosen one; who chooses
 * (a player or the computer) is not its business. What the sides are, and what
 * becomes of the fallen, is for whatever is built on it: the dungeon in
 * game.ts, or a duel in the duel app.
 */
import { Actor, Hero, type Opening } from './actor'
import { type Ability, type Character, type Giant, PROFICIENCY, type Spell, type Weapon } from './characters'
import {
  type D20, type Dice, type Edge, averageBestOfTwo, averageOf, critChance, diceText, die, hitChance, roll, rollD20,
  saveFailChance, signed,
} from './dice'
import { type Floor, NEIGHBORS, type Point, apart, at, between, canSee, canStep, clearLine, isHole, pointOf, visibleFrom, walkable } from './grid'
import { RESISTANCE } from './spells'

/** Squares that Cloud's Jaunt and Misty Step reach. */
const TELEPORT = 6
export const POTIONS = {
  potion: { name: 'Potion of Healing', dice: [2, 4], bonus: 2, cost: 50 },
  greater: { name: 'Potion of Greater Healing', dice: [4, 4], bonus: 4, cost: 200 },
} as const
export type PotionId = keyof typeof POTIONS
const MAX_EVENTS = 250

export type Option =
  /** `nick`: an off-hand attack that is part of the Attack action. */
  | { kind: 'weapon'; weapon: Weapon; thrown: boolean; offhand: boolean; nick?: boolean }
  | { kind: 'spell'; spell: Spell }
  | {
    kind:
      | 'dash' | 'disengage' | 'dodge' | 'secondWind' | 'adrenalineRush' | 'jaunt' | 'cunningDash' | 'cunningDisengage' | 'aggressive'
      | 'steadyAim' | 'actionSurge' | 'firstAid' | 'detach' | 'rampage' | 'rage' | 'reckless' | 'layOnHands' | 'sacredWeapon' | PotionId
  }

type WeaponOption = Option & { kind: 'weapon' }

/** Everything but weapons, spells and these is a Bonus Action. */
const ACTIONS: Option['kind'][] = ['dash', 'disengage', 'dodge', 'firstAid', 'detach']
/** These take no action at all. */
const FREE: Option['kind'][] = ['actionSurge', 'reckless', 'sacredWeapon']

export const isBonus = (o: Option): boolean =>
  o.kind === 'weapon' ? o.offhand && !o.nick
    : o.kind === 'spell' ? o.spell.time === 'bonus'
      : !FREE.includes(o.kind) && !ACTIONS.includes(o.kind)

const HARM: Spell['kind'][] = ['attack', 'rays', 'save', 'missiles', 'spirit', 'smite']
/** Whether an option is an attempt to hurt an enemy, and so needs one. */
export const isHarm = (o: Option): boolean => o.kind === 'weapon' || (o.kind === 'spell' && HARM.includes(o.spell.kind))

/** Whether an option needs an enemy to use it on. */
export const isAimed = (o: Option): boolean => isHarm(o) || o.kind === 'detach'

/** Whether an option can be used on a companion. */
export const isForFriend = (o: Option): boolean =>
  o.kind === 'potion' || o.kind === 'greater' || o.kind === 'firstAid' || o.kind === 'layOnHands'
  || (o.kind === 'spell' && (o.spell.kind === 'heal' || o.spell.kind === 'spare' || o.spell.kind === 'aid' || o.spell.kind === 'concentration'))
const CARE: Spell['kind'][] = ['heal', 'tempHp', 'aid', 'preserve']
/** Whether an option is worth using outside combat. */
const isCare = (o: Option): boolean =>
  o.kind === 'secondWind' || o.kind === 'potion' || o.kind === 'greater' || o.kind === 'layOnHands' || (o.kind === 'spell' && CARE.includes(o.spell.kind))

export type EventKind = 'info' | 'hit' | 'crit' | 'miss' | 'heal' | 'move' | 'down' | 'find'

/** How something was done, for telling what it sounds like. */
export type Means = 'swing' | 'shot' | 'spell' | 'teleport' | 'fall'

/** What an attack or a spell looks like, and its type of damage. Angles are in radians, and sizes in squares. */
export type Flash = { type: string; from: Point } & (
  | { kind: 'shot'; to: Point; hit: boolean; count?: number }
  | { kind: 'ray'; to: Point; hit: boolean }
  | { kind: 'cone'; angle: number; size: number }
  | { kind: 'cube'; angle: number; size: number }
  | { kind: 'burst'; size: number }
)

export interface GameEvent {
  id: number
  /** The round, or 0 outside combat. */
  round: number
  /** Whose doing it was: the first side's, or the other's. */
  hero: boolean
  kind: EventKind
  text: string
  /** Where a floating word should appear, and what it says. */
  pop?: Point & { text: string }
  means?: Means
  flash?: Flash
}

/** What to expect of an option: the chance it works and its average result. */
export interface Preview {
  chance: number
  /** Average damage or healing, counting misses. */
  average: number
  /** Average damage to the target when it works, and when it doesn't. */
  onHit: number
  onMiss: number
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

export interface Step {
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

/** What Adrenaline Rush does for someone's Temporary HP, which don't add up. */
export const rushGain = ({ tempHp }: Actor): string =>
  tempHp >= PROFICIENCY ? `keeps ${tempHp} Temporary HP` : `${tempHp > 0 ? 'back up to ' : ''}${PROFICIENCY} Temporary HP`

/** How far to turn a cone or a cube from straight at its target, in radians: the least first, and up to a quarter turn. */
const TURNS = [0, ...Array.from({ length: 30 }, (_, i) => ((i + 1) * Math.PI) / 60).flatMap((a) => [a, -a])]

/** Whether someone can cross a pit without falling in. */
export const overPits = (a: Actor): boolean => !!(a.character.flies || a.character.leaps)

export abstract class Fight {
  floor!: Floor
  mode: 'explore' | 'combat' | 'dead' | 'won' = 'explore'
  /** Turn order, by actor id. */
  order: number[] = []
  turn = 0
  round = 0
  /** What the first side has to drink. */
  potions: Record<PotionId, number> = { potion: 0, greater: 0 }
  events: GameEvent[] = []
  protected nextEvent = 1
  /** How what's going on is being done. */
  protected means: Means | undefined
  /** What to show with the next thing that's logged. */
  protected flash: Flash | undefined

  get over(): boolean {
    return this.mode === 'dead' || this.mode === 'won'
  }

  get actor(): Actor {
    return this.byId(this.order[this.turn])
  }

  // ---- for whatever is built on this ----

  abstract byId(id: number): Actor

  /** Everyone still here, standing or not. */
  protected abstract get everyone(): Actor[]

  /** Whoever an actor would fight. */
  abstract enemiesOf(a: Actor): Actor[]

  /** Everyone on an actor's side, itself included. */
  protected abstract sideOf(a: Actor): Actor[]

  /** Someone reaches 0 Hit Points; `outright` if the damage left over kills at once. */
  protected abstract down(foe: Actor, me: Actor, outright: boolean): void

  /** Someone already at 0 Hit Points is hurt again. */
  protected worsen(_foe: Actor, _amount: number, _crit: boolean): void {}

  /** The turn of someone at 0 Hit Points. */
  protected clingToLife(_a: Actor): void {}

  /** Someone has moved. Returns whether something should stop them there. */
  /** Someone has come to stand somewhere that may give way. Returns whether it did. */
  protected tread(_me: Actor): boolean {
    return false
  }

  protected arrive(_me: Actor): boolean {
    return false
  }

  /** Someone outside combat has just left a square. */
  protected follow(_left: Point): void {}

  /** What can be seen may have changed. */
  protected look(): void {}

  /** Whether the end of a turn is the end of the fight. */
  protected brokenOff(_me: Actor): boolean {
    return false
  }

  // ---- moving ----

  occupant(x: number, y: number): Actor | undefined {
    return this.everyone.find((a) => a.x === x && a.y === y)
  }

  // ---- moving ----

  /** Whether a mover can go through someone's space, and whether it's Difficult Terrain. */
  protected passing(me: Actor, other: Actor): { pass: boolean; slow: boolean } {
    const ally = me.hero === other.hero
    const a = me.character.size
    const b = other.character.size
    const helpless = other.hp === 0 || other.turned > 0
    const pass = ally || (this.mode === 'combat' && (helpless || b === 0 || Math.abs(a - b) >= 2 || (!!me.character.nimble && b > a)))
    return { pass, slow: !ally && b !== 0 }
  }

  /** Enemies who would get an Opportunity Attack at a step. */
  protected strikers(me: Actor, from: Point, to: Point): Actor[] {
    if (me.disengaged || me.character.agile || this.mode !== 'combat') return []
    return this.enemiesOf(me).filter((e) =>
      e.attached !== me.id && (e.hero || e.awake) && e.canReact && apart(e, from) <= 1 && apart(e, to) > 1 && clearLine(this.floor, e, from))
  }

  /**
   * Every square an actor could walk to, with the best way there. Heroes only know what's been seen.
   * `pastAll` also looks beyond whoever is in the way, going past as few of them as possible.
   */
  reach(me: Actor, feet: number, pastAll = false): Map<number, Step> {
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
        if (!canStep(floor, p, dx, dy, overPits(me))) continue
        const to = { x: p.x + dx, y: p.y + dy }
        const i = at(to.x, to.y)
        if (done.has(i) || (me.hero && !floor.seen[i])) continue
        const who = taken.get(i)
        const through = who && who !== me ? this.passing(me, who) : null
        const blocked = !!through && !through.pass
        if (blocked && !pastAll) continue
        const cost = s.cost + (through?.slow ? 10 : 5)
        if (cost > feet) continue
        const struck = this.strikers(me, p, to).length
        // Prefer the shortest way, then the safest, then the straightest.
        const weight = s.weight + (cost - s.cost) + struck * 0.5 + (dx && dy ? 0.001 : 0) + (blocked ? 1000 : 0)
        const known = steps.get(i)
        if (known && known.weight <= weight) continue
        steps.set(i, { cost, weight, from: here, risky: s.risky || struck > 0 })
        const next = Math.floor(weight / 5)
        ;(piles[next] ??= []).push(i)
      }
    }
    return steps
  }

  /** The squares to walk through to get somewhere, ending there. */
  protected static path(steps: Map<number, Step>, to: number): Point[] {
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
    const there = this.walk(me, to)
    this.drag(me)
    return there
  }

  /** Whatever is holding on to someone goes where they go. */
  protected drag(host: Actor): void {
    for (const a of this.everyone) {
      const free = a.attached === host.id && apart(a, host) > 1 && this.nearestFree(host)
      if (free) this.place(a, free)
    }
  }

  private walk(me: Actor, to: Point): boolean {
    me.struck = null
    const goal = at(to.x, to.y)
    if (this.mode === 'combat' && me.jaunting) {
      if (!this.moves.has(goal)) throw new Error('Can’t teleport there')
      me.jaunting = false
      this.means = 'teleport'
      this.log('move', `${me.name} teleports ${apart(me, to) * 5} ft`, undefined, me)
      this.place(me, to)
      this.arrive(me)
      this.means = undefined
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
    for (const next of Fight.path(steps, goal)) {
      const cost = steps.get(at(next.x, next.y))!.cost - steps.get(steps.get(at(next.x, next.y))!.from)!.cost
      if (this.mode === 'combat') {
        for (const e of this.strikers(me, me, next)) {
          const strike = this.bestMelee(e, me)
          // A caster waiting to cast Shield saves the Reaction for that.
          if (!strike || e.canShield) continue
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
      const stopped = this.arrive(me)
      // The floor may have opened, and put them somewhere else.
      if ((stopped && !through) || !this.at(me, next)) {
        if (fighting === 'combat') done()
        return this.at(me, to)
      }
    }
    done()
    return true
  }

  protected at(me: Actor, p: Point): boolean {
    return me.x === p.x && me.y === p.y
  }

  protected occupantsAt(p: Point): Actor[] {
    return this.everyone.filter((a) => a.x === p.x && a.y === p.y)
  }

  /** Nobody may stop in someone else's space. */
  protected stepAside(me: Actor): void {
    if (this.occupantsAt(me).length < 2 && (me.character.flies || !isHole(this.floor, me))) return
    const free = this.nearestFree(me)
    if (free) this.place(me, free)
  }

  protected nearestFree(p: Point): Point | null {
    const seen = new Set([at(p.x, p.y)])
    const queue: Point[] = [p]
    for (const q of queue) {
      if (!this.occupant(q.x, q.y) && !isHole(this.floor, q)) return q
      for (const [dx, dy] of NEIGHBORS) {
        const n = { x: q.x + dx, y: q.y + dy }
        if (seen.has(at(n.x, n.y)) || !canStep(this.floor, q, dx, dy)) continue
        seen.add(at(n.x, n.y))
        queue.push(n)
      }
    }
    return null
  }

  protected place(me: Actor, p: Point): void {
    me.x = p.x
    me.y = p.y
    if (this.floor.tiles[at(p.x, p.y)] === 'door') this.floor.tiles[at(p.x, p.y)] = 'open'
  }

  protected rollInitiative(a: Actor, edge: Edge): void {
    a.refresh()
    a.initiative = rollD20(edge, a.lucky).value + a.mod('dex') + (a.character.alert ? PROFICIENCY : 0)
  }

  protected sortOrder(ids: number[]): void {
    this.order = ids.sort((a, b) => {
      const [x, y] = [this.byId(a), this.byId(b)]
      return y.initiative - x.initiative || y.mod('dex') - x.mod('dex') || a - b
    })
  }

  protected startTurn(): void {
    this.means = undefined
    const me = this.actor
    me.refresh()
    // What this one's blows did lasts until now.
    for (const a of this.everyone) {
      a.sappedBy.delete(me.id)
      a.poisonedBy.delete(me.id)
      for (const [slow, by] of a.slows) if (by === me.id) a.slows.delete(slow)
      if (!me.hero && a.hero && canSee(this.floor, me, a)) a.hidden = false
    }
    if (me.turned > 0) me.turned--
    // These are limits per turn, anyone's turn.
    for (const a of this.everyone) a.sneakUsed = a.savageUsed = a.slotSpentThisTurn = a.cleaveUsed = a.resisted = false
    if (me.hp === 0) return this.clingToLife(me)
    for (const [what, least] of Object.entries(me.character.recharge ?? {})) {
      const store = me.carried.has(what) ? me.carried : me.uses
      if (store.get(what) === 0 && die(6) >= least) store.set(what, 1)
    }
    if (me.attached !== null && !this.drain(me)) return
    const hero = me.wards.get('heroism')
    if (hero !== undefined) me.tempHp = Math.max(me.tempHp, this.byId(hero).spellMod)
    if (me.burning && !this.burn(me)) return
    this.getUp(me)
  }

  /** The start of a turn spent holding on to someone. Returns whether the turn goes on. */
  private drain(me: Actor): boolean {
    this.damage(me, this.byId(me.attached!), [{ amount: roll(DRAIN), type: 'necrotic' }], `${me.name} drains ${this.byId(me.attached!).name}`)
    return me.hp > 0 && this.mode === 'combat' && this.actor === me
  }

  /** The start of a turn on fire. Returns whether the turn goes on. */
  private burn(me: Actor): boolean {
    const { by, dc, dice } = me.burning!
    this.damage(this.byId(by), me, [{ amount: roll([dice, 6]), type: 'fire' }], `${me.name} burns`)
    if (me.hp === 0 || this.mode !== 'combat') return false
    const save = this.savingThrow(me, 'con', me.saveBonus('con'))
    if (save.total >= dc) me.burning = null
    this.log('info', `${me.name} ${save.total >= dc ? 'puts out the flames' : 'is still on fire'} (${save.text} vs DC ${dc})`, undefined, me)
    return true
  }

  protected stabilize(h: Hero): void {
    h.clearSaves()
    h.stable = true
    this.log('heal', `${h.name} is Stable`, { ...this.spot(h), text: 'Stable' })
  }

  endTurn(): void {
    if (this.mode !== 'combat') return
    const me = this.actor
    me.jaunting = false
    for (const a of this.everyone) {
      a.openings = a.openings.filter((o) => o.by !== me.id || --o.turns > 0)
      for (const ends of [a.sickBy, a.witheredBy]) {
        const left = ends.get(me.id)
        if (left === 1) ends.delete(me.id)
        else if (left) ends.set(me.id, left - 1)
      }
    }
    if (me.raging) {
      // With nothing else to do with it, a Bonus Action keeps the Rage going.
      if (me.raging === 1 && !me.bonusUsed) me.raging = 2
      if (--me.raging === 0) this.log('info', `${me.name}’s Rage ends`, undefined, me)
    }
    if (this.brokenOff(me)) return
    this.next()
  }

  protected next(): void {
    this.turn++
    if (this.turn >= this.order.length) {
      this.turn = 0
      this.round++
    }
    this.startTurn()
  }

  /** Returns whether it was that actor's turn, which is now the next one's. */
  protected leaveOrder(who: Actor): boolean {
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

  protected stopConcentrating(a: Actor): void {
    if (!a.concentration) return
    for (const h of this.everyone) if (h.wards.get(a.concentration) === a.id) h.wards.delete(a.concentration)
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

  protected allOptions(me: Actor, foe: Actor | null, friend: Actor): Option[] {
    const out: Option[] = []
    const c = me.character
    if (!me.actionUsed) {
      if (foe) for (const weapon of c.weapons) if (!((me.surged || me.raging) && weapon.trueStrike)) out.push(...this.weaponUses(me, foe, weapon, false))
      if (!me.surged) for (const spell of c.spells) if (spell.time === 'action' && this.castable(me, foe, spell, friend)) out.push({ kind: 'spell', spell })
      if (c.reckless && !me.reckless) out.push({ kind: 'reckless' })
      if (c.className === 'Paladin' && me.left('channel') > 0 && me.sacred == null) out.push({ kind: 'sacredWeapon' })
      out.push({ kind: 'dash' }, { kind: 'disengage' }, { kind: 'dodge' })
      if (friend instanceof Hero && friend !== me && friend.hp === 0 && !friend.stable && this.within(me, friend, 5)) out.push({ kind: 'firstAid' })
      if (foe && foe.attached !== null && apart(me, foe) <= 1) out.push({ kind: 'detach' })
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
      if (me.hero && friend.canHeal && friend.hp < friend.maxHp && this.within(me, friend, 5)) for (const kind of ['potion', 'greater'] as const) if (this.potions[kind] > 0) out.push({ kind })
      if (me.left('hands') > 0 && friend.canHeal && friend.hp < friend.maxHp && this.within(me, friend, 5)) out.push({ kind: 'layOnHands' })
      if (me.left('rage') > 0 && !me.raging) out.push({ kind: 'rage' })
      if (me.left('secondWind') > 0 && me.canHeal && me.hp < me.maxHp) out.push({ kind: 'secondWind' })
      if (me.left('rush') > 0) out.push({ kind: 'adrenalineRush' })
      if (me.hasBoon('cloud')) out.push({ kind: 'jaunt' })
      if (c.cunningAction) out.push({ kind: 'cunningDash' })
      if (c.aggressive && foe) out.push({ kind: 'aggressive' })
      if (me.bloodlust && me.left('rampage') > 0) out.push({ kind: 'rampage' })
      if (c.cunningAction || c.nimbleEscape) out.push({ kind: 'cunningDisengage' })
      if (c.steadyAim && me.moved === 0 && !me.actionUsed) out.push({ kind: 'steadyAim' })
    }
    return out
  }

  protected weaponUses(me: Actor, foe: Actor, weapon: Weapon, offhand: boolean): WeaponOption[] {
    // Holding on takes its mouth, and acid can eat a weapon away.
    if (me.held(weapon) < 1 || me.attached !== null || me.blunt(weapon) >= RUINED) return []
    const feet = apart(me, foe) * 5
    if (weapon.melee && feet <= 5) return [{ kind: 'weapon', weapon, thrown: false, offhand }]
    if (weapon.range && feet <= weapon.range[1]) return [{ kind: 'weapon', weapon, thrown: !!weapon.thrown, offhand }]
    return []
  }

  protected within(me: Actor, other: Actor, feet: number): boolean {
    return me === other || (apart(me, other) * 5 <= feet && canSee(this.floor, me, other))
  }

  protected castable(me: Actor, foe: Actor | null, spell: Spell, friend: Actor): boolean {
    if (!me.canPayFor(spell) || (me.raging && !spell.pool)) return false
    if (spell.kind === 'smite') return !!foe && foe.hp > 0 && me.struck?.id === foe.id && me.struck.x === me.x && me.struck.y === me.y
    if (spell.kind === 'favor') return !me.favored
    if (spell.kind === 'heal') return friend.canHeal && friend.hp < friend.maxHp && this.within(me, friend, spell.range)
    if (spell.kind === 'preserve') return this.bloodied(me, spell).length > 0
    if (spell.kind === 'tempHp') return me.tempHp === 0
    if (spell.kind === 'aid') return this.helped(me, spell, friend).length > 0
    if (spell.kind === 'spare') return friend instanceof Hero && friend.hp === 0 && !friend.stable && this.within(me, friend, spell.range)
    // Only worth offering against what's here.
    if (spell.id.startsWith(RESISTANCE) && !this.threatened(me, spell.type!)) return false
    if (spell.id === 'protection' && !this.enemiesOf(me).some((e) => e.awake && e.character.undead)) return false
    if (spell.kind === 'concentration') return me.concentration !== spell.id && this.helped(me, spell, friend).length > 0
    if (spell.kind === 'teleport') return true
    if (spell.kind === 'turnUndead') return this.undeadNear(me, spell).length > 0
    return !!foe && apart(me, foe) * 5 <= spell.range
  }

  /** Whether any enemy in sight does a type of damage. */
  protected threatened(me: Actor, type: string): boolean {
    const eyes = this.sideOf(me).filter((a) => a.hp > 0)
    return this.enemiesOf(me).some((e) => (e.hero || e.awake) && deals(e.character, type) && eyes.some((a) => canSee(this.floor, a, e)))
  }

  /** Who Aid, Bless and the like would help: the one chosen, and for Aid and Bless whoever else is nearest. */
  helped(me: Actor, spell: Spell, friend: Actor): Actor[] {
    const aid = spell.kind === 'aid'
    const near = this.sideOf(me).filter((a) => this.within(me, a, spell.range) && (aid ? a.bonusHp === 0 : a.hp > 0 && !a.wards.has(spell.id)))
    if (!aid && spell.id !== 'bless') return near.filter((a) => a === friend)
    const rank = (a: Actor) => (a === friend ? 0 : a.hp === 0 ? 1 : 2)
    const most = aid || me.hasFree(spell) ? 3 : 2 + me.slotFor(spell.level)
    return near.sort((a, b) => rank(a) - rank(b) || apart(me, a) - apart(me, b)).slice(0, most)
  }

  /** Whom Preserve Life could heal: those with less than half their Hit Points. */
  protected bloodied(me: Actor, spell: Spell): Actor[] {
    return this.sideOf(me).filter((h) => h.hp < Math.floor(h.maxHp / 2) && this.within(me, h, spell.range))
  }

  protected undeadNear(me: Actor, spell: Spell): Actor[] {
    return this.enemiesOf(me).filter((m) => m.character.undead && m.awake && m.turned === 0 && apart(me, m) * 5 <= spell.range && canSee(this.floor, me, m))
  }

  /**
   * Everyone an area spell aimed at a target would catch, friends too. The caster places it to spare themself, and turns
   * a cone or a cube so as to catch the fewest friends and then the most enemies, and always the target.
   */
  caught(me: Actor, foe: Actor, spell: Spell): Actor[] {
    return this.placed(me, foe, spell).hit
  }

  /** Who that is, and which way a cone or a cube faces. */
  private placed(me: Actor, foe: Actor, spell: Spell): { hit: Actor[]; angle: number } {
    const straight = Math.atan2(foe.y - me.y, foe.x - me.x)
    if (!spell.area) return { hit: [foe], angle: straight }
    const { shape, size } = spell.area
    // Friends come first, since the fight is over once the last enemy dies.
    const friends = this.sideOf(me).filter((a) => a !== me)
    const all = [...friends, ...this.enemiesOf(me)]
    if (shape === 'burst') return { hit: all.filter((m) => m === foe || (Math.hypot(m.x - foe.x, m.y - foe.y) < size + 0.5 && clearLine(this.floor, foe, m))), angle: straight }
    const near = all.filter((m) => m === foe || (apart(me, m) <= size && canSee(this.floor, me, m)))
    let best = { hit: [] as Actor[], angle: straight }
    let bestScore = -Infinity
    for (const turn of near.length > 1 ? TURNS : [0]) {
      const [dx, dy] = [Math.cos(straight + turn), Math.sin(straight + turn)]
      const covers = (m: Actor, spare = 0) => {
        const [mx, my] = [m.x - me.x, m.y - me.y]
        const along = mx * dx + my * dy
        const aside = Math.abs(mx * dy - my * dx)
        // Squares that are partly covered count, but not toward turning it to catch an enemy.
        const slack = turn && m.hero !== me.hero ? 0.05 : 0.3 + spare
        // A cone is as wide as it is long; a cube has its face to the caster.
        return along > 0 && (shape === 'cone' ? aside <= along / 2 + slack : along <= size + slack && aside <= size / 2 + spare)
      }
      if (turn && !covers(foe)) continue
      const hit = near.filter((m) => m === foe || covers(m))
      // Better to miss friends by a clear margin than by a hair.
      const grazed = friends.filter((m) => near.includes(m) && !hit.includes(m) && covers(m, 0.4)).length
      const score = hit.length - 100 * hit.filter((m) => m.hero === me.hero).length - 0.5 * grazed
      if (score > bestScore) [best, bestScore] = [{ hit, angle: straight + turn }, score]
    }
    return best
  }

  // ---- odds ----

  /** Whether an attack has Advantage or Disadvantage, and why, in a few words. */
  protected edgeFor(me: Actor, foe: Actor, ranged: boolean, feet: number, weapon?: Weapon): { edge: Edge; why: string } {
    const close = feet <= 5
    const good: string[] = []
    const bad: string[] = []
    if (isOpen(foe, me)) good.push('target left open')
    if (foe.prone) (close ? good : bad).push(close ? 'target Prone' : 'target Prone and not beside you')
    if (me.hidden) good.push('unseen')
    if (me.aiming) good.push('Steady Aim')
    if (me.reckless && weapon?.ability === 'str') good.push('reckless')
    if (foe.reckless) good.push('target reckless')
    if (me.character.packTactics && this.sideOf(me).some((m) => m !== me && m.awake && m.turned === 0 && apart(m, foe) <= 1)) good.push('Pack Tactics')
    if (foe.turned > 0) good.push('target turned')
    if (foe.dodging) bad.push('target dodging')
    if (me.sappedBy.size > 0) bad.push('Sapped')
    if (me.prone) bad.push('you’re Prone')
    if (me.poisoned) bad.push('Poisoned')
    if (me.character.undead && foe.wards.has('protection')) bad.push('target protected from undead')
    if (weapon?.clumsy) bad.push('weapon too heavy')
    if (ranged && this.enemiesOf(me).some((e) => (e.hero || e.awake) && e.turned === 0 && apart(e, me) <= 1)) bad.push('enemy beside you')
    if (weapon?.range && ranged && feet > weapon.range[0]) bad.push(`beyond ${weapon.range[0]} ft`)
    const [up, down] = [good.join(', '), bad.join(', ')]
    if (up && down) return { edge: 0, why: `Advantage (${up}) and Disadvantage (${down}) cancel out` }
    return up ? { edge: 1, why: `Advantage: ${up}` } : down ? { edge: -1, why: `Disadvantage: ${down}` } : { edge: 0, why: '' }
  }

  /** Half Cover from a creature in the way. */
  protected coverFor(me: Actor, foe: Actor): number {
    return between(me, foe).some((p) => (this.occupant(p.x, p.y)?.hp ?? 0) > 0) ? 2 : 0
  }

  protected weaponRoll(me: Actor, foe: Actor, o: WeaponOption): AttackRoll {
    const ranged = o.thrown || !o.weapon.melee
    return {
      name: o.weapon.name, bonus: me.mod(o.weapon.ability) + PROFICIENCY + (o.weapon.bonus ?? 0) - me.blunt(o.weapon) + this.sacredBonus(me, o),
      ...this.edgeFor(me, foe, ranged, apart(me, foe) * 5, o.weapon), cover: ranged ? this.coverFor(me, foe) : 0,
      critOn: me.character.critOn ?? 20,
    }
  }

  /** What Sacred Weapon adds to an attack roll. */
  private sacredBonus(me: Actor, o: WeaponOption): number {
    return me.sacred != null && o.weapon.melee && !o.thrown && (!me.sacred || me.sacred === o.weapon.id) ? Math.max(1, me.mod('cha')) : 0
  }

  /** The type of damage a weapon does, which a Sacred Weapon can make radiant. */
  private typeOf(me: Actor, foe: Actor, o: WeaponOption): string {
    const { type } = o.weapon
    return this.sacredBonus(me, o) && soaks(foe, 'radiant') > soaks(foe, type) ? 'radiant' : type
  }

  /** Frenzy's extra dice, if this attack would get them. */
  private frenzy(me: Actor, weapon: Weapon): number {
    return me.character.frenzy && me.reckless && me.raging && !me.frenzied && weapon.ability === 'str' && this.actor === me ? 2 : 0
  }

  protected spellRoll(me: Actor, foe: Actor, spell: Spell): AttackRoll {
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
  protected spellDice(me: Actor, spell: Spell): { dice: Dice; slot: number } {
    const free = spell.level === 0 || me.hasFree(spell)
    const slot = free ? spell.level : me.slotFor(spell.level)
    const more = slot > spell.level && spell.up ? spell.up : 0
    return { dice: [spell.dice![0] + (spell.kind === 'missiles' ? 0 : more), spell.dice![1]], slot }
  }

  protected healing(me: Actor, spell: Spell): { dice: Dice; bonus: number } {
    const { dice, slot } = this.spellDice(me, spell)
    return { dice, bonus: me.spellMod + (me.character.discipleOfLife && slot > 0 && !me.hasFree(spell) ? 2 + slot : 0) }
  }

  /** The odds and average result of an option for the current actor, or null if it does no harm or healing. */
  preview(o: Option, foe: Actor | null, me = this.actor): Preview | null {
    const sure = (average: number, dice: string): Preview => ({ chance: 1, average, onHit: average, onMiss: average, dice, edge: 0, why: '', cover: 0, soak: 1, targets: 1, friends: 0 })
    if (o.kind === 'secondWind') return sure(5.5 + me.character.level, diceText([1, 10], me.character.level))
    if (o.kind === 'layOnHands') return sure(me.left('hands'), `up to ${me.left('hands')}`)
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
      const soak = soaks(foe, this.typeOf(me, foe, o))
      const extraDice = sneak + this.frenzy(me, weapon)
      const main = (savage ? averageBestOfTwo(base, weapon.minDie) : averageOf(base, weapon.minDie)) + extraDice * 3.5
      const extra = (weapon.extra && (!weapon.extra.onEdge || r.edge > 0) ? averageOf(weapon.extra.dice) * soaks(foe, weapon.extra.type) : 0)
        + (me.favored ? 2.5 * soaks(foe, 'radiant') : 0)
      const graze = weapon.mastery === 'Graze' ? Math.max(0, me.mod(weapon.ability)) : 0
      return {
        chance, edge: r.edge, why: r.why, cover: r.cover, soak, targets: 1, friends: 0, dice: diceText(base, mod) + (extraDice ? ` + ${extraDice}d6` : '') + (me.favored ? ' + 1d4' : ''),
        onHit: soak * (main + mod) + extra + this.averageBoon(me, foe), onMiss: graze * soak,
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
    if (spell.kind === 'smite') {
      const all = this.smiteDice(me, foe, spell)
      // A fire burns once for certain, and then for as long as saves fail.
      const lasts = spell.rider === 'burn' ? averageOf(dice) / (1 - Math.min(0.9, saveFailChance(foe.saveBonus('con'), me.dcOf(spell), 0, foe.lucky))) : 0
      return { ...sure((averageOf(all) + lasts) * soak, diceText(all)), onHit: averageOf(all) * soak, soak }
    }
    if (spell.kind === 'missiles') {
      const darts = 3 + (slot > 1 ? spell.up! : 0)
      return { ...sure(foe.shieldUp ? 0 : darts * 3.5 * soak, `${darts} × 1d4+1`), soak }
    }
    if (spell.kind === 'save') {
      const caught = this.caught(me, foe, spell)
      const targets = caught.filter((a) => a.hero !== me.hero)
      const chanceOf = (m: Actor) => withBless(m, (extra) =>
        saveFailChance(m.saveBonus(spell.save!) + extra, me.dcOf(spell), this.saveEdge(m, spell.save!), m.lucky))
      return {
        chance: chanceOf(foe), dice: diceText(dice, mod), edge: 0, why: '', cover: 0, soak, targets: targets.length, friends: caught.length - targets.length,
        onHit: average * soak, onMiss: average * soak * (spell.half ? 0.5 : weak),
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
      onHit: rays * soak * average + this.averageBoon(me, foe), onMiss: rays * soak * average * weak,
      average: rays * soak * (chance * average + crit * averageOf(dice) + (1 - chance) * average * weak) + chance * this.averageBoon(me, foe),
    }
  }

  protected chanceToHit(me: Actor, foe: Actor, r: AttackRoll): number {
    const chance = (extra: number) => Math.max(critChance(r.edge, me.lucky, r.critOn), hitChance(r.bonus + extra, foe.ac + r.cover, r.edge, me.lucky))
    return withBless(me, chance)
  }

  /** What a fire or frost giant's boon adds to a hit, on average. */
  protected averageBoon(me: Actor, foe: Actor): number {
    if (me.hasBoon('fire')) return 5.5 * soaks(foe, 'fire')
    if (me.hasBoon('frost')) return 3.5 * soaks(foe, 'cold')
    return 0
  }

  /** The bonus to damage. An off-hand attack leaves out the ability modifier unless it's a penalty. */
  protected damageMod(me: Actor, o: WeaponOption): number {
    const mod = me.mod(o.weapon.ability)
    return (o.offhand && !me.character.twoWeaponStyle ? Math.min(0, mod) : mod) + (o.weapon.damageBonus ?? 0) + this.rageBonus(me, o.weapon)
  }

  private rageBonus(me: Actor, weapon: Weapon): number {
    return me.raging && weapon.ability === 'str' ? RAGE_DAMAGE : 0
  }

  /** A smite's dice: doubled for a Critical Hit, and one more against undead for Divine Smite. */
  private smiteDice(me: Actor, foe: Actor, spell: Spell): Dice {
    const [n, sides] = this.spellDice(me, spell).dice
    return [(n + (spell.id === 'divine-smite' && foe.character.undead ? 1 : 0)) * (me.struck?.crit ? 2 : 1), sides]
  }

  /** Sneak Attack dice this attack would get. */
  protected sneaks(me: Actor, foe: Actor, weapon: Weapon, edge: Edge): number {
    // A friend beside the target will do as well as Advantage, if there's no Disadvantage.
    const open = edge > 0 || (edge === 0 && this.sideOf(me).some((a) => a !== me && a.hp > 0 && apart(a, foe) <= 1))
    return !me.sneakUsed && open && (weapon.finesse || !weapon.melee) ? me.character.sneakAttack ?? 0 : 0
  }

  protected saveEdge(a: Actor, ability: Ability): Edge {
    return ability === 'dex' && (a.dodging || !!a.character.dangerSense) ? 1 : 0
  }

  /** The melee weapon an actor would use for an Opportunity Attack. */
  protected bestMelee(me: Actor, foe: Actor): WeaponOption | null {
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

  protected spot(a: Point): Point {
    return { x: a.x, y: a.y }
  }

  protected log(kind: EventKind, text: string, pop?: GameEvent['pop'], who?: Actor): void {
    this.events.push({ id: this.nextEvent++, round: this.round, hero: who?.hero ?? true, kind, text, pop, means: this.means, flash: this.flash })
    this.flash = undefined
    if (this.events.length > MAX_EVENTS) this.events.shift()
  }

  protected getUp(a: Actor): void {
    const cost = a.standUp()
    if (cost !== null) this.log('info', `${a.name} stands up, using ${cost} ft of movement`, undefined, a)
  }

  perform(o: Option, foe: Actor | null = null, friend: Actor = this.actor): void {
    if (!this.options(foe, friend).some((x) => sameOption(x, o))) throw new Error(`Not possible now: ${optionName(o)}`)
    const me = this.actor
    this.means = undefined
    if (o.kind !== 'spell' || o.spell.kind !== 'smite') me.struck = null
    if (!FREE.includes(o.kind)) {
      if (isBonus(o)) me.bonusUsed = true
      else if (!(o.kind === 'weapon' && o.offhand)) me.actionUsed = true
    }
    switch (o.kind) {
      case 'weapon':
        me.lightAttack = o.weapon.light && !o.offhand ? { id: o.weapon.id, thrown: o.thrown } : null
        for (let i = 0; i < attacksWith(me, o.weapon) && foe!.hp > 0 && me.hp > 0; i++) this.weaponAttack(me, foe!, o)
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
      case 'aggressive':
        me.dashes++
        this.log('info', `${me.name} charges, by its Aggressive trait`, undefined, me)
        this.getUp(me)
        break
      case 'rampage':
        me.spend('rampage')
        me.actionUsed = false
        me.moved = me.speed * (1 + me.dashes) - Math.floor(me.speed / 2)
        this.log('info', `${me.name} goes on a Rampage`, undefined, me)
        break
      case 'detach':
        this.log('info', `${me.name} pulls ${foe!.name} off ${this.byId(foe!.attached!).name}`, undefined, me)
        foe!.attached = null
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
        this.log('info', `${me.name} uses Adrenaline Rush: Dash, ${rushGain(me)}`, undefined, me)
        me.tempHp = Math.max(me.tempHp, PROFICIENCY)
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
      case 'rage':
        me.spend('rage')
        this.stopConcentrating(me)
        me.raging = 2
        this.log('info', `${me.name} flies into a Rage`, { ...this.spot(me), text: 'Rage!' }, me)
        break
      case 'reckless':
        me.reckless = true
        this.log('info', `${me.name} attacks recklessly`, undefined, me)
        break
      case 'sacredWeapon':
        me.spend('channel')
        me.sacred = ''
        this.log('info', `${me.name} calls on Sacred Weapon`, undefined, me)
        break
      case 'layOnHands': {
        const amount = Math.min(me.left('hands'), friend.maxHp - friend.hp)
        me.uses.set('hands', me.left('hands') - amount)
        this.heal(friend, amount, `${me.name} uses Lay on Hands${friend === me ? '' : ` on ${friend.name}`}`, me)
        break
      }
      case 'jaunt':
        me.spend('giant')
        me.jaunting = true
        this.log('info', `${me.name} calls on Cloud’s Jaunt`, undefined, me)
        break
    }
    if (this.mode === 'explore') me.refresh()
  }

  protected weaponAttack(me: Actor, foe: Actor, o: WeaponOption, cleaving = false): void {
    const { weapon } = o
    this.means = o.thrown || !weapon.melee ? 'shot' : 'swing'
    const r = this.weaponRoll(me, foe, o)
    const mod = me.mod(weapon.ability)
    const sneak = this.sneaks(me, foe, weapon, r.edge)
    const type = this.typeOf(me, foe, o)
    const frenzy = this.frenzy(me, weapon)
    if (me.sacred === '' && weapon.melee && !o.thrown) me.sacred = weapon.id
    if (o.thrown) me.carried.set(weapon.stock ?? weapon.id, me.held(weapon) - 1)
    const result = this.attackRoll(me, foe, r)
    if (this.means === 'shot') this.flash = { kind: 'shot', from: this.spot(me), to: this.spot(foe), hit: result.hit, type }
    if (!result.hit) {
      this.log('miss', `${me.name} misses ${foe.name} with ${weapon.name} (${result.text})`, { ...this.spot(foe), text: 'Miss' }, me)
      if (weapon.mastery === 'Graze' && mod > 0) this.damage(me, foe, [{ amount: mod, type }], `${weapon.name} grazes ${foe.name}`)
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
    amount += cleaving ? Math.min(0, mod) + (weapon.damageBonus ?? 0) + this.rageBonus(me, weapon) : this.damageMod(me, o)
    if (sneak) {
      me.sneakUsed = true
      amount += roll([sneak * times, 6])
    }
    if (frenzy) {
      me.frenzied = true
      amount += roll([frenzy * times, 6])
    }
    const parts: Damage[] = [{ amount: Math.max(0, amount), type }]
    if (me.favored) parts.push({ amount: roll([times, 4]), type: 'radiant' })
    if (weapon.extra && (!weapon.extra.onEdge || r.edge > 0)) {
      parts.push({ amount: roll([weapon.extra.dice[0] * times, weapon.extra.dice[1]]), type: weapon.extra.type })
    }
    const how = `${me.name} ${result.crit ? 'critically hits' : 'hits'} ${foe.name} with ${weapon.name}${sneak ? ' and Sneak Attack' : ''}${frenzy ? ' in a Frenzy' : ''} (${result.text})`
    if (weapon.melee && !o.thrown && this.actor === me) me.struck = { id: foe.id, crit: result.crit, x: me.x, y: me.y }
    const beside = !cleaving && weapon.mastery === 'Cleave' && !me.cleaveUsed && !o.thrown
      ? this.enemiesOf(me).find((e) => e !== foe && e.awake && apart(e, foe) <= 1 && apart(e, me) <= 1 && clearLine(this.floor, me, e))
      : undefined
    const hurt = this.strike(me, foe, parts, how, result.crit)
    const key = weapon.stock ?? weapon.id
    if (hurt && foe.character.corrosive && weapon.melee && !o.thrown && me instanceof Hero && !me.magic[key]) {
      me.blunted.set(key, me.blunt(weapon) + 1)
      this.log('info', `Acid ${me.blunt(weapon) >= RUINED ? 'destroys' : 'eats into'} ${me.name}’s ${weapon.name}${me.blunt(weapon) >= RUINED ? '' : `: ${signed(-me.blunt(weapon))} to hit`}`, undefined, foe)
    }
    if (weapon.rider === 'corrode' && foe.hp > 0) this.corrode(foe)
    if (foe.hp > 0 && me.hp > 0) this.afterHit(me, foe, weapon, hurt, mod)
    if (beside && beside.hp > 0 && me.hp > 0 && !this.over) {
      me.cleaveUsed = true
      this.weaponAttack(me, beside, o, true)
    }
  }

  /** Acid gets at someone's armor. */
  protected corrode(_foe: Actor): void {}

  protected afterHit(me: Actor, foe: Actor, weapon: Weapon, hurt: boolean, mod: number): void {
    if (weapon.rider === 'prone' && !foe.prone && !foe.character.steady && foe.character.size <= 2) this.knockDown(me, foe, '')
    if (weapon.rider === 'attach') {
      me.attached = foe.id
      this.log('info', `${me.name} holds on to ${foe.name}`, undefined, me)
    }
    if (weapon.rider === 'poison' && !foe.character.immune?.includes('poison')) {
      foe.poisonedBy.add(me.id)
      this.log('info', `${foe.name} is Poisoned`, undefined, me)
    }
    if (weapon.mastery === 'Sap') foe.sappedBy.add(me.id)
    if (weapon.mastery === 'Slow' && hurt) foe.slows.set('mastery', me.id)
    if (weapon.mastery === 'Vex' && hurt) this.expose(me, foe, false)
    if (weapon.mastery === 'Push') this.push(me, foe, 2)
    if (weapon.mastery === 'Topple' && !foe.prone && !foe.character.steady) {
      const dc = 8 + mod + PROFICIENCY
      const save = this.savingThrow(foe, 'con', foe.saveBonus('con'))
      if (save.total < dc) this.knockDown(me, foe, ` (${save.text} vs DC ${dc})`)
    }
  }

  /** Damage from an attack roll that hit, with any giant's boon. Returns whether it hurt. */
  protected strike(me: Actor, foe: Actor, parts: Damage[], how: string, crit: boolean): boolean {
    let boon = ''
    if (parts[0].amount > 0 && (me.hasBoon('fire') || me.hasBoon('frost'))) {
      const fire = me.character.giant === 'fire'
      me.spend('giant')
      parts.push(fire ? { amount: roll([1, 10]), type: 'fire' } : { amount: roll([1, 6]), type: 'cold' })
      boon = fire ? ' and Fire’s Burn' : ' and Frost’s Chill'
      if (!fire) foe.slows.set('frost', me.id)
    }
    const hurt = this.damage(me, foe, parts, how + boon, crit)
    if (hurt && foe.hp > 0 && !foe.prone && !foe.character.steady && me.hasBoon('hill')) {
      me.spend('giant')
      this.knockDown(me, foe, ' with Hill’s Tumble')
    }
    return hurt
  }

  protected knockDown(me: Actor, foe: Actor, how: string): void {
    foe.prone = true
    this.log('info', `${me.name} knocks ${foe.name} Prone${how}`, { ...this.spot(foe), text: 'Prone' }, me)
  }

  protected savingThrow(a: Actor, ability: Ability, bonus: number): { total: number; text: string } {
    // The unconscious can't dodge or brace themselves.
    if (a.hp === 0 && (ability === 'str' || ability === 'dex')) return { total: 0, text: 'helpless' }
    const d20 = rollD20(this.saveEdge(a, ability), a.lucky)
    const bless = a.blessed ? die(4) : 0
    const total = d20.value + bonus + bless
    return { total, text: `${ability.toUpperCase()} save ${d20Text(d20)}${signed(bonus)}${blessText(bless)} = ${total}` }
  }

  /** Advantage on the next attack against someone, until the end of the attacker's next turn. */
  protected expose(me: Actor, foe: Actor, anyone: boolean): void {
    foe.openings = foe.openings.filter((o) => o.by !== me.id || o.anyone !== anyone)
    foe.openings.push({ by: me.id, anyone, turns: this.actor === me ? 2 : 1 })
  }

  protected attackRoll(me: Actor, foe: Actor, r: AttackRoll): { hit: boolean; crit: boolean; text: string } {
    let d20 = rollD20(r.edge, me.lucky)
    // Whatever was riding on the next attack roll is used up.
    foe.openings = foe.openings.filter((o) => !opensFor(o, me))
    me.sappedBy.clear()
    me.hidden = me.aiming = false
    this.keepRaging(me)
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

  /** Attacking someone on its own turn keeps a Rage going. */
  private keepRaging(me: Actor): void {
    if (me.raging && this.actor === me) me.raging = 2
  }

  protected castShield(a: Actor): void {
    a.reactionUsed = true
    if (!a.freeSpells.delete('shield')) this.useSlot(a, 1)
    a.shieldUp = true
    this.log('info', `${a.name} casts Shield`, { ...this.spot(a), text: 'Shield!' }, a)
  }

  protected useSlot(a: Actor, level: number): void {
    a.slots[a.slotFor(level) - 1]--
    a.slotSpentThisTurn = true
  }

  protected cast(me: Actor, foe: Actor | null, spell: Spell, friend: Actor): void {
    const again = spell.kind === 'spirit' && me.concentration === spell.id
    this.means = 'spell'
    const rolled = spell.dice ? this.spellDice(me, spell) : null
    const healing = spell.kind === 'heal' ? this.healing(me, spell) : null
    const helped = spell.kind === 'aid' || spell.kind === 'concentration' ? this.helped(me, spell, friend) : []
    const on = this.sideOf(me).length > 1 ? ` on ${nameList(helped)}` : ''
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
        const share = new Map<Actor, number>()
        for (let left = 5 * me.character.level; left > 0; left--) {
          const now = (h: Actor) => h.hp + (share.get(h) ?? 0)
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
        for (const a of helped) {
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
      case 'favor':
        me.favored = true
        this.log('info', casts, undefined, me)
        return
      case 'smite': {
        const smite = this.smiteDice(me, foe!, { ...spell, level: 0 })
        // What's paid for has been paid for: count the dice as they were rolled.
        const dice: Dice = [smite[0] + (rolled!.dice[0] - spell.dice![0]) * (me.struck!.crit ? 2 : 1), smite[1]]
        me.struck = null
        this.damage(me, foe!, [{ amount: roll(dice), type: spell.type! }], `${casts}, hurting ${foe!.name}`)
        if (spell.rider === 'burn' && foe!.hp > 0 && this.mode === 'combat') foe!.burning = { by: me.id, dc: me.dcOf(spell), dice: rolled!.dice[0] }
        return
      }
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
        me.hidden = false
        if (foe!.canShield) this.castShield(foe!)
        this.flash = { kind: 'shot', from: this.spot(me), to: this.spot(foe!), hit: true, count: darts, type: spell.type! }
        if (foe!.shieldUp) {
          this.log('miss', `${me.name}’s ${spell.name} breaks on ${foe!.name}’s Shield`, { ...this.spot(foe!), text: 'Blocked' }, me)
          return
        }
        // The darts strike at once, so they are one blow.
        this.damage(me, foe!, [{ amount: roll([darts, 4]) + darts, type: spell.type! }], `${me.name} hits ${foe!.name} with ${spell.name}`)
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

  protected castSave(me: Actor, aim: Actor, spell: Spell, dice: Dice): void {
    const dc = me.dcOf(spell)
    const full = roll(dice) + (spell.addMod ? me.spellMod : 0)
    this.keepRaging(me)
    const potent = spell.level === 0 && !spell.pool && me.character.potentCantrip
    const { hit, angle } = this.placed(me, aim, spell)
    const { shape, size } = spell.area ?? { shape: 'burst', size: 0 }
    this.flash = shape === 'burst' ? { kind: shape, from: this.spot(aim), size, type: spell.type! } : { kind: shape, from: this.spot(me), angle, size, type: spell.type! }
    for (const foe of hit) {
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

  protected spellAttack(me: Actor, foe: Actor, spell: Spell, dice: Dice): void {
    const result = this.attackRoll(me, foe, this.spellRoll(me, foe, spell))
    const mod = spell.addMod ? me.spellMod : 0
    // A spectral weapon, or a touch, does its work beside the target.
    this.flash = spell.kind === 'spirit' || spell.melee
      ? { kind: 'burst', from: this.spot(foe), size: 0, type: spell.type! }
      : { kind: 'ray', from: this.spot(me), to: this.spot(foe), hit: result.hit, type: spell.type! }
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
    if (spell.rider === 'noHealing') foe.witheredBy.set(me.id, 2)
    if (spell.rider === 'noReactions') foe.noReactions = true
  }

  /** Push straight away from someone, as far as there's room. */
  protected push(me: Actor, foe: Actor, squares: number): void {
    const n = apart(me, foe)
    const dx = Math.round((foe.x - me.x) / n)
    const dy = Math.round((foe.y - me.y) / n)
    let moved = 0
    while (moved < squares && canStep(this.floor, foe, dx, dy) && !this.occupant(foe.x + dx, foe.y + dy)) {
      this.place(foe, { x: foe.x + dx, y: foe.y + dy })
      moved++
    }
    if (moved) {
      foe.attached = null
      this.drag(foe)
      this.log('move', `${foe.name} is pushed ${moved * 5} ft`, undefined, me)
      this.look()
      this.tread(foe)
    }
  }

  protected heal(a: Actor, amount: number, how: string, by = a): void {
    const healed = a.regain(amount)
    this.log('heal', `${how}${a === by ? ' and' : ', who'} regains ${healed} HP`, { ...this.spot(a), text: `+${healed}` }, by)
  }

  /** Deal damage, with whatever the target does to lessen or answer it. Returns whether any got through. */
  protected damage(me: Actor, foe: Actor, parts: Damage[], how: string, crit = false): boolean {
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
    if (amount > 0 && !wasDown && foe.hp <= foe.maxHp / 2 && this.actor === me) me.bloodlust = true
    const past = amount - absorbed - foe.hp
    foe.hp = Math.max(0, foe.hp - (amount - absorbed))
    if (amount > 0) foe.turned = 0
    const note = soaked.includes(0) ? ' (immune)' : soaked.includes(0.5) ? ' (resisted)' : soaked.includes(2) ? ' (vulnerable)' : ''
    this.log(crit ? 'crit' : 'hit', `${how} for ${dealt.map((p) => `${p.amount} ${p.type}`).join(' and ')} damage${note}`, { ...this.spot(foe), text: `−${amount}` }, me)
    if (wasDown) {
      this.worsen(foe, amount - absorbed, crit)
      return true
    }
    if (foe.hp === 0 && this.staysUp(foe, dealt, amount, past, crit)) foe.hp = 1
    if (foe.hp === 0) {
      foe.calm()
      for (const a of this.everyone) if (a.attached === foe.id) a.attached = null
      this.down(foe, me, past >= foe.maxHp)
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
  protected staysUp(foe: Actor, dealt: Damage[], amount: number, past: number, crit: boolean): boolean {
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
}

const opensFor = (o: Opening, me: Actor): boolean => o.anyone || o.by === me.id
const isOpen = (foe: Actor, me: Actor): boolean => foe.openings.some((o) => opensFor(o, me))

/** "Ann", "Ann and Bob", "Ann, Bob and Cid". */
export const listed = (names: string[]): string =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''
export const nameList = (who: Actor[]): string => listed(who.map((a) => a.name))

const diceOf = (o: WeaponOption): Dice => (o.thrown && o.weapon.thrownDice) || o.weapon.dice

/** What something holding on drains each turn. */
const DRAIN: Dice = [2, 4]
/** How far acid can eat into a weapon before it falls apart. */
const RUINED = 5

/** How often an Attack action strikes with a weapon. What has to recharge can only be used once. */
export const attacksWith = (me: Actor, weapon: Weapon): number => (me.character.recharge?.[weapon.id] ? 1 : me.character.attacks ?? 1)

/** What a Rage adds to damage, and what it shrugs off. */
const RAGE_DAMAGE = 2
const RAGE_RESISTS = ['bludgeoning', 'piercing', 'slashing']

/** What share of a type of damage gets through: none, half, all or double. */
function soaks(a: Actor, type: string | undefined): number {
  if (!type) return 1
  const c: Character = a.character
  if (c.immune?.includes(type)) return 0
  return (c.resist.includes(type) || (a.raging && RAGE_RESISTS.includes(type)) ? 0.5 : 1) * (c.vulnerable?.includes(type) ? 2 : 1)
}

const GIANT_DAMAGE: Partial<Record<Giant, string>> = { fire: 'fire', frost: 'cold', storm: 'thunder' }

/** Whether someone has any way to do a type of damage. */
const deals = (c: Character, type: string): boolean =>
  c.weapons.some((w) => w.type === type || w.extra?.type === type) || c.spells.some((s) => !!s.dice && s.type === type)
  || (!!c.giant && GIANT_DAMAGE[c.giant] === type)

/** Average a chance over the d4 that Bless adds, if there is one. */
const withBless = (a: Actor, chance: (extra: number) => number): number =>
  a.blessed ? (chance(1) + chance(2) + chance(3) + chance(4)) / 4 : chance(0)

const blessText = (bless: number): string => (bless ? `+${bless}` : '')

export const withArticle = (name: string): string => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`

/** Reroll one die of a miss: the one that counted, or the lower of two with Advantage. */
function rerollOne({ dice, edge }: D20): D20 {
  const rerolled = [...dice]
  rerolled[dice.indexOf(Math.min(...dice))] = die(20)
  return { dice: rerolled, edge, value: edge < 0 ? Math.min(...rerolled) : Math.max(...rerolled) }
}

export function d20Text({ value, dice, edge }: D20): string {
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
  actionSurge: 'Action Surge', rage: 'Rage', reckless: 'Reckless Attack', layOnHands: 'Lay on Hands', sacredWeapon: 'Sacred Weapon',
  aggressive: 'Aggressive', rampage: 'Rampage', detach: 'Pull it off', firstAid: 'First aid', potion: POTIONS.potion.name, greater: POTIONS.greater.name,
}

export function optionName(o: Option): string {
  if (o.kind === 'weapon') return `${o.thrown ? 'Throw ' : ''}${o.weapon.name}${o.offhand ? ' (off hand)' : ''}`
  return o.kind === 'spell' ? o.spell.name : NAMES[o.kind]
}
