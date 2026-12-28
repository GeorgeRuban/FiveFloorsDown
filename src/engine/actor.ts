/** Anyone in a fight: the hero or a monster, with what's happened to them. */
import { type Ability, type Character, type Giant, PROFICIENCY, type Spell, type Weapon, modifier } from './characters'
import type { Point } from './floor'
import type { MonsterKind } from './monsters'

export class Actor implements Point {
  id: number
  character: Character
  hero: boolean
  name: string
  x: number
  y: number
  hp: number
  tempHp = 0
  /** Extra Hit Point maximum from Aid. */
  bonusHp = 0
  initiative = 0
  slots: [number, number]
  /** Magic Initiate spells not yet cast for free. */
  freeSpells: Set<string>
  /** Uses left in each pool. */
  uses: Map<string, number>
  inspired: boolean
  relentlessLeft: boolean
  /** Remaining throwing weapons, by weapon id. */
  carried = new Map<string, number>()

  // Monsters
  kind = ''
  xp = 0
  perception = 0
  gold: MonsterKind['gold']
  shooter = false
  group = -1
  /** Has noticed the hero. */
  awake = false

  // This turn
  actionUsed = false
  bonusUsed = false
  reactionUsed = false
  slotSpentThisTurn = false
  /** This turn's action came from Action Surge, so it can't be magic. */
  surged = false
  moved = 0
  dashes = 0
  disengaged = false
  dodging = false
  aiming = false
  sneakUsed = false
  savageUsed = false
  cleaveUsed = false
  /** The Light weapon attacked with this turn, which allows an off-hand attack. */
  lightAttack: { id: string; thrown: boolean } | null = null

  // Conditions
  /** Turns' ends (the hero's) in which the hero's next attack on it has Advantage. */
  exposedTurns = 0
  sapped = false
  /** What has slowed it; each takes 10 feet off its Speed. */
  slows = new Set<string>()
  prone = false
  /** Turns' ends (the hero's) until the poison wears off, and who else keeps it Poisoned. */
  poisonedTurns = 0
  poisonedBy = new Set<number>()
  noReactions = false
  /** Rounds left of fleeing from Turn Undead. */
  turned = 0
  shieldUp = false
  /** About to teleport. */
  jaunting = false
  /** Attacking from hiding. */
  hidden = false
  /** The spell being concentrated on, by id. */
  concentration: string | null = null
  /** Whether to cast Shield whenever it would stop a hit. */
  autoShield = true

  constructor(id: number, character: Character, hero: boolean, at: Point) {
    this.id = id
    this.character = character
    this.hero = hero
    this.name = character.name
    this.x = at.x
    this.y = at.y
    this.hp = character.hp
    this.slots = [...character.slots]
    this.freeSpells = new Set(character.freeSpells)
    this.uses = new Map(Object.entries(character.pools))
    this.inspired = character.inspired ?? false
    this.relentlessLeft = character.relentless ?? false
    this.restock()
  }

  /** Pick up every thrown weapon. */
  restock(): void {
    for (const w of this.character.weapons) if (w.count) this.carried.set(w.id, w.count)
  }

  get maxHp(): number {
    return this.character.hp + this.bonusHp
  }

  mod(ability: Ability): number {
    return modifier(this.character.abilities[ability])
  }

  saveBonus(ability: Ability): number {
    return this.mod(ability) + (this.character.saves.includes(ability) ? PROFICIENCY : 0)
  }

  get lucky(): boolean {
    return this.character.lucky ?? false
  }

  get ac(): number {
    return this.character.ac + (this.shieldUp ? 5 : 0) + (this.concentration === 'shield-of-faith' ? 2 : 0)
  }

  get speed(): number {
    return Math.max(0, this.character.speed - 10 * this.slows.size)
  }

  /** Feet of movement left this turn. */
  get movement(): number {
    return this.prone || this.aiming ? 0 : this.walkLeft
  }

  private get walkLeft(): number {
    return Math.max(0, this.speed * (1 + this.dashes) - this.moved)
  }

  get blessed(): boolean {
    return this.concentration === 'bless'
  }

  get poisoned(): boolean {
    return this.poisonedTurns > 0 || this.poisonedBy.size > 0
  }

  /** Get up, if there's movement for it: half of Speed. */
  standUp(): number | null {
    const cost = Math.floor(this.speed / 2)
    if (!this.prone || cost === 0 || cost > this.walkLeft) return null
    this.prone = false
    this.moved += cost
    return cost
  }

  get spellMod(): number {
    return this.character.spellAbility ? this.mod(this.character.spellAbility) : 0
  }

  dcOf(spell: Spell): number {
    return 8 + PROFICIENCY + (spell.ability ? this.mod(spell.ability) : this.spellMod)
  }

  left(pool: string): number {
    return this.uses.get(pool) ?? 0
  }

  spend(pool: string): void {
    this.uses.set(pool, this.left(pool) - 1)
  }

  canPayFor(spell: Spell): boolean {
    if (spell.pool) return this.left(spell.pool) > 0
    if (spell.kind === 'spirit' && this.concentration === spell.id) return true
    return spell.level === 0 || this.hasFree(spell) || (this.slotFor(spell.level) > 0 && !this.slotSpentThisTurn)
  }

  hasFree(spell: Spell): boolean {
    return this.freeSpells.has(spell.id)
  }

  /** The level of the lowest slot left that can cast a spell of this level, or 0. */
  slotFor(level: number): 0 | 1 | 2 {
    if (level <= 1 && this.slots[0] > 0) return 1
    return this.slots[1] > 0 ? 2 : 0
  }

  get canShield(): boolean {
    const paid = this.freeSpells.has('shield') || (this.slotFor(1) > 0 && !this.slotSpentThisTurn)
    return !!this.character.shield && this.autoShield && !this.shieldUp && !this.reactionUsed && paid
  }

  /** Whether it can make an Opportunity Attack. */
  get canReact(): boolean {
    return this.hp > 0 && !this.reactionUsed && !this.noReactions && this.turned === 0
  }

  /** Whether it can use this giant's boon now. */
  hasBoon(giant: Giant): boolean {
    return this.hp > 0 && this.character.giant === giant && this.left('giant') > 0
  }

  /** How many of a weapon are to hand. */
  held(weapon: Weapon): number {
    return this.carried.get(weapon.stock ?? weapon.id) ?? 1
  }

  /** Ready for a new turn. */
  refresh(): void {
    this.actionUsed = this.bonusUsed = this.reactionUsed = this.disengaged = this.dodging = this.surged = this.aiming = false
    this.noReactions = this.shieldUp = this.jaunting = this.slotSpentThisTurn = false
    this.moved = this.dashes = 0
    this.lightAttack = null
  }
}
