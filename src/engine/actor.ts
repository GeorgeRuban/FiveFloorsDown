/** Anyone in a fight: a hero or a monster, with what's happened to them. */
import { type Ability, type Character, type Giant, PROFICIENCY, type Spell, type Weapon, modifier } from './characters'
import { type Build, makeCharacter } from './build'
import type { Loot, Point } from './grid'
import type { MonsterKind } from './monsters'

/** Advantage on the next attack against someone: for whoever made it, or for anyone. */
export interface Opening {
  by: number
  anyone: boolean
  /** Ends of their turns until it's gone. */
  turns: number
}

export class Actor implements Point {
  id: number
  character: Character
  /** One of the party, or in a duel, on the first side. */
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
  /** Whether killing it, and any others like this, wins. */
  last = false
  /** Whether it never leaves its room. */
  stays = false
  /** Lying in wait, and not yet seen. */
  lurking = false
  /** What it carries, besides any coins. */
  holds: Loot | null = null
  /** Has noticed the party. */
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
  /** The Resistance cantrip has helped this turn. */
  resisted = false
  /** Frenzy has done its extra damage this turn. */
  frenzied = false
  /** Whom it has just hit in melee, and where from, which allows a smite. */
  struck: { id: number; crit: boolean; x: number; y: number } | null = null
  /** The Light weapon attacked with this turn, which allows an off-hand attack. */
  lightAttack: { id: string; thrown: boolean } | null = null

  // Conditions
  openings: Opening[] = []
  /** Whose blows give its next attack Disadvantage, until their next turns. */
  sappedBy = new Set<number>()
  /** What has slowed it, and whose doing it was; each takes 10 feet off its Speed. */
  slows = new Map<string, number>()
  prone = false
  /** Ends of its turns until its Rage runs out, if it's in one. */
  raging = 0
  /** Attacking recklessly, and open to attack, until its next turn. */
  reckless = false
  /** Has cast Divine Favor. */
  favored = false
  /** The weapon made a Sacred Weapon: empty until the first attack with one. */
  sacred: string | null = null
  /** Whom it's holding on to and draining, by id. */
  attached: number | null = null
  /** Has hurt someone already down to half their Hit Points this turn. */
  bloodlust = false
  /** What acid has taken off its armor, and off attack rolls with each weapon. */
  rust = 0
  blunted = new Map<string, number>()
  /** On fire from a Searing Smite: whose, and the save to put it out. */
  burning: { by: number; dc: number; dice: number } | null = null
  /** Ends of someone's turns until their poison wears off, and who else keeps it Poisoned. */
  sickBy = new Map<number, number>()
  poisonedBy = new Set<number>()
  /** Ends of someone's turns until their Chill Touch lets this one heal again. */
  witheredBy = new Map<number, number>()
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
  /** Bless, Shield of Faith and other spells on it, and who is concentrating on each. */
  wards = new Map<string, number>()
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
    return this.character.ac - this.rust + (this.shieldUp ? 5 : 0) + (this.wards.has('shield-of-faith') ? 2 : 0)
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
    return this.wards.has('bless')
  }

  get poisoned(): boolean {
    return this.sickBy.size > 0 || this.poisonedBy.size > 0
  }

  get canHeal(): boolean {
    return this.witheredBy.size === 0
  }

  /** Get Hit Points back. Returns how many. */
  regain(amount: number): number {
    const healed = Math.max(0, Math.min(amount, this.maxHp - this.hp))
    this.hp += healed
    return healed
  }

  /** Get up, if there's movement for it: half of Speed. */
  standUp(): number | null {
    const cost = Math.floor(this.speed / 2)
    if (!this.prone || this.hp === 0 || cost === 0 || cost > this.walkLeft) return null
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
    return this.hp > 0 && !this.raging && !!this.character.shield && this.autoShield && !this.shieldUp && !this.reactionUsed && paid
  }

  /** What wears off when the fighting stops. */
  calm(): void {
    this.raging = 0
    this.favored = false
    this.sacred = this.burning = this.attached = null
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

  /** What acid has taken off attack rolls with a weapon. */
  blunt(weapon: Weapon): number {
    return this.blunted.get(weapon.stock ?? weapon.id) ?? 0
  }

  /** Ready for a new turn. */
  refresh(): void {
    this.actionUsed = this.bonusUsed = this.reactionUsed = this.disengaged = this.dodging = this.surged = this.aiming = this.reckless = this.frenzied = this.bloodlust = false
    this.struck = null
    this.noReactions = this.shieldUp = this.jaunting = this.slotSpentThisTurn = false
    this.moved = this.dashes = 0
    this.lightAttack = null
  }
}

/** One of the party, who keeps their own gear and gets stronger. */
export class Hero extends Actor {
  build: Build
  /** Bonuses of magic weapons, by id, and of a wand. */
  magic: Record<string, number> = {}
  /** Armor that acid has eaten through, by id. */
  ruined: string | null = null
  /** Has a shield, whether or not it's in use. */
  ownsShield: boolean
  /** Hit Dice not yet spent. */
  hitDice = 1
  /** Spells still to choose after gaining a level. */
  newSpells = 0
  /** Death Saving Throws. */
  successes = 0
  failures = 0
  /** At 0 Hit Points, but no longer dying. */
  stable = false
  dead = false
  /** The computer plays them in fights. */
  auto = false

  constructor(id: number, build: Build) {
    const own = structuredClone(build)
    super(id, makeCharacter(own), true, { x: -1, y: -1 })
    this.build = own
    this.ownsShield = own.shield
  }

  /** Get Hit Points back, and with them consciousness. */
  override regain(amount: number): number {
    const healed = super.regain(amount)
    if (healed > 0) this.clearSaves()
    return healed
  }

  clearSaves(): void {
    this.successes = this.failures = 0
    this.stable = false
  }
}
