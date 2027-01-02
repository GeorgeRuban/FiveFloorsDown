/**
 * What the games need to know about a character or monster. build.ts works it
 * out from the choices made in creating a character; monsters.ts has the monsters.
 */
import type { Dice } from './dice'

export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'
export const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha']

export type Mastery = 'Cleave' | 'Graze' | 'Nick' | 'Push' | 'Sap' | 'Slow' | 'Topple' | 'Vex'

/** A weapon as one character wields it. */
export interface Weapon {
  id: string
  name: string
  dice: Dice
  /** Dice when thrown, if different: a Versatile weapon is thrown with one hand. */
  thrownDice?: Dice
  type: string
  ability: Ability
  melee: boolean
  /** Normal and long range in feet, if it can be thrown or shot. */
  range?: readonly [number, number]
  light?: boolean
  /** Thrown rather than shot, so each one is used up. */
  thrown?: boolean
  finesse?: boolean
  mastery?: Mastery
  /** How many are carried, if more than one matters. */
  count?: number
  /** Added to attack rolls (Archery, magic). */
  bonus?: number
  /** Added to damage rolls (magic). */
  damageBonus?: number
  /** More damage of another kind; `onEdge` needs Advantage. */
  extra?: { dice: Dice; type: string; onEdge?: boolean }
  /** What else a hit does. */
  rider?: 'prone' | 'poison'
    /** Holds on, and drains the target at the start of each of its turns. */
    | 'attach'
    /** Eats away the target’s armor. */
    | 'corrode'
  /** Lower damage dice count as this (Great Weapon Fighting). */
  minDie?: number
  /** Too heavy for the wielder: Disadvantage. */
  clumsy?: boolean
  /** Attacking with it is a casting of True Strike, not the Attack action. */
  trueStrike?: boolean
  /** The weapon this is another way of using, whose supply it shares. */
  stock?: string
}

export interface Spell {
  id: string
  name: string
  level: 0 | 1 | 2
  time: 'action' | 'bonus'
  /** Reach of the effect in feet; 0 for spells on the caster. */
  range: number
  kind:
    | 'attack' | 'rays' | 'save' | 'missiles' | 'heal' | 'tempHp' | 'concentration'
    /** Raises the Hit Point maximum by 5. */
    | 'aid'
    /** A spectral weapon that attacks now, and as a Bonus Action on later turns. */
    | 'spirit'
    | 'teleport'
    | 'turnUndead'
    /** Heals up to half the Hit Point maximum. */
    | 'preserve'
    /** Makes the dying Stable. */
    | 'spare'
    /** More damage from a melee hit just made. */
    | 'smite'
    /** More damage from every weapon hit in this fight. */
    | 'favor'
  /** What it covers, if more than one creature. Sizes in squares. */
  area?: { shape: 'cone' | 'cube' | 'burst'; size: number }
  /** Dice (or darts) added when cast with a level 2 slot, for level 1 spells. */
  up?: number
  /** Adds the spellcasting modifier to damage. */
  addMod?: boolean
  /** For attack spells: made in melee, so no trouble shooting at close quarters. */
  melee?: boolean
  dice?: Dice
  type?: string
  save?: Ability
  /** Half damage on a successful save. */
  half?: boolean
  rider?: 'edge' | 'slow' | 'noReactions' | 'push' | 'poison' | 'noHealing' | 'burn'
  note?: string
  /** Sets the save DC, if not the character's spellcasting ability. */
  ability?: Ability
  /** For things that aren't spells but work like them: the pool of uses they draw on. */
  pool?: string
}

export type Giant = 'cloud' | 'fire' | 'frost' | 'hill' | 'stone' | 'storm'

export interface Character {
  id: string
  name: string
  species: string
  className: string
  level: number
  background: string
  abilities: Record<Ability, number>
  saves: Ability[]
  hp: number
  ac: number
  armor: string
  speed: number
  /** 0 Tiny, 1 Small, 2 Medium, 3 Large. */
  size: number
  weapons: Weapon[]
  spells: Spell[]
  spellAbility?: Ability
  /** Spell slots of levels 1 and 2. */
  slots: [number, number]
  /** Added to spell attack rolls by a magic wand. */
  spellBonus?: number
  /** Limited uses, by pool. */
  pools: Record<string, number>
  /** Spells that Magic Initiate lets them cast once each without a slot. */
  freeSpells: string[]
  /** Damage types they have Resistance to. */
  resist: string[]
  vulnerable?: string[]
  immune?: string[]
  /** Can cast Shield as a Reaction. */
  shield?: boolean
  /** Carries a shield, so has no hand for a second weapon. */
  offHandFull?: boolean
  giant?: Giant
  relentless?: boolean
  savageAttacker?: boolean
  /** Sneak Attack dice. */
  sneakAttack?: number
  /** Lowest d20 roll that is a Critical Hit with a weapon, if not 20. */
  critOn?: number
  actionSurge?: boolean
  cunningAction?: boolean
  steadyAim?: boolean
  /** Advantage on Initiative. */
  athlete?: boolean
  /** Healing spells heal more. */
  discipleOfLife?: boolean
  /** Cantrips do half damage even when they miss. */
  potentCantrip?: boolean
  arcaneRecovery?: boolean
  /** Advantage on Dexterity saving throws. */
  dangerSense?: boolean
  /** Can attack recklessly. */
  reckless?: boolean
  /** More damage when both reckless and in a Rage. */
  frenzy?: boolean
  /** Bonus to Stealth, and whether armor makes it hard. */
  stealth: number
  noisy?: boolean
  /** Adds the ability modifier to off-hand damage. */
  twoWeaponStyle?: boolean
  /** Starts with Heroic Inspiration. */
  inspired?: boolean
  alert?: boolean
  lucky?: boolean
  /** Can move through the space of a larger enemy. */
  nimble?: boolean
  // Monsters
  /** Passes over holes in the floor. */
  flies?: boolean
  /** Knows where the pits are, and jumps them. */
  leaps?: boolean
  undead?: boolean
  /** Advantage when an ally is next to the target. */
  packTactics?: boolean
  /** Moves out of reach without provoking. */
  agile?: boolean
  /** Can stay up when brought to 0 HP. */
  undeadFortitude?: boolean
  /** Disengages as a Bonus Action. */
  nimbleEscape?: boolean
  /** Can charge at an enemy as a Bonus Action. */
  aggressive?: boolean
  /** Can move and attack again, as a Bonus Action, after hurting someone already down to half their Hit Points. */
  rampage?: boolean
  /** Can't be knocked Prone. */
  steady?: boolean
  /** Eats away the weapons that hurt it. */
  corrosive?: boolean
  /** What comes back at the start of a turn, by pool or weapon id, on this or higher on a d6. */
  recharge?: Record<string, number>
  /** Attacks per Attack action. */
  attacks?: number

  /** What sets the character apart, for the sheet. */
  traits: string[]
}

export const PROFICIENCY = 2

export const modifier = (score: number): number => Math.floor((score - 10) / 2)
