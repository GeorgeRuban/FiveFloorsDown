/**
 * Weapons and armor from the SRD 5.2.1 tables. Left out are weapons with Reach,
 * the Blowgun, and those too dear to find on five floors.
 */
import type { Mastery } from './characters'
import type { Dice } from './dice'

export interface WeaponItem {
  id: string
  name: string
  martial: boolean
  melee: boolean
  dice: Dice
  type: 'bludgeoning' | 'piercing' | 'slashing'
  mastery: Mastery
  /** Price in GP. */
  cost: number
  light?: boolean
  finesse?: boolean
  heavy?: boolean
  twoHanded?: boolean
  /** Dice when held in two hands. */
  versatile?: Dice
  thrown?: boolean
  range?: readonly [number, number]
}

export const WEAPONS: WeaponItem[] = [
  { id: 'club', name: 'Club', martial: false, melee: true, dice: [1, 4], type: 'bludgeoning', mastery: 'Slow', cost: 0.1, light: true },
  { id: 'dagger', name: 'Dagger', martial: false, melee: true, dice: [1, 4], type: 'piercing', mastery: 'Nick', cost: 2, finesse: true, light: true, thrown: true, range: [20, 60] },
  { id: 'greatclub', name: 'Greatclub', martial: false, melee: true, dice: [1, 8], type: 'bludgeoning', mastery: 'Push', cost: 0.2, twoHanded: true },
  { id: 'handaxe', name: 'Handaxe', martial: false, melee: true, dice: [1, 6], type: 'slashing', mastery: 'Vex', cost: 5, light: true, thrown: true, range: [20, 60] },
  { id: 'javelin', name: 'Javelin', martial: false, melee: true, dice: [1, 6], type: 'piercing', mastery: 'Slow', cost: 0.5, thrown: true, range: [30, 120] },
  { id: 'light-hammer', name: 'Light Hammer', martial: false, melee: true, dice: [1, 4], type: 'bludgeoning', mastery: 'Nick', cost: 2, light: true, thrown: true, range: [20, 60] },
  { id: 'mace', name: 'Mace', martial: false, melee: true, dice: [1, 6], type: 'bludgeoning', mastery: 'Sap', cost: 5 },
  { id: 'quarterstaff', name: 'Quarterstaff', martial: false, melee: true, dice: [1, 6], type: 'bludgeoning', mastery: 'Topple', cost: 0.2, versatile: [1, 8] },
  { id: 'sickle', name: 'Sickle', martial: false, melee: true, dice: [1, 4], type: 'slashing', mastery: 'Nick', cost: 1, light: true },
  { id: 'spear', name: 'Spear', martial: false, melee: true, dice: [1, 6], type: 'piercing', mastery: 'Sap', cost: 1, thrown: true, range: [20, 60], versatile: [1, 8] },
  { id: 'dart', name: 'Dart', martial: false, melee: false, dice: [1, 4], type: 'piercing', mastery: 'Vex', cost: 0.05, finesse: true, thrown: true, range: [20, 60] },
  { id: 'light-crossbow', name: 'Light Crossbow', martial: false, melee: false, dice: [1, 8], type: 'piercing', mastery: 'Slow', cost: 25, twoHanded: true, range: [80, 320] },
  { id: 'shortbow', name: 'Shortbow', martial: false, melee: false, dice: [1, 6], type: 'piercing', mastery: 'Vex', cost: 25, twoHanded: true, range: [80, 320] },
  { id: 'sling', name: 'Sling', martial: false, melee: false, dice: [1, 4], type: 'bludgeoning', mastery: 'Slow', cost: 0.1, range: [30, 120] },
  { id: 'battleaxe', name: 'Battleaxe', martial: true, melee: true, dice: [1, 8], type: 'slashing', mastery: 'Topple', cost: 10, versatile: [1, 10] },
  { id: 'flail', name: 'Flail', martial: true, melee: true, dice: [1, 8], type: 'bludgeoning', mastery: 'Sap', cost: 10 },
  { id: 'greataxe', name: 'Greataxe', martial: true, melee: true, dice: [1, 12], type: 'slashing', mastery: 'Cleave', cost: 30, heavy: true, twoHanded: true },
  { id: 'greatsword', name: 'Greatsword', martial: true, melee: true, dice: [2, 6], type: 'slashing', mastery: 'Graze', cost: 50, heavy: true, twoHanded: true },
  { id: 'longsword', name: 'Longsword', martial: true, melee: true, dice: [1, 8], type: 'slashing', mastery: 'Sap', cost: 15, versatile: [1, 10] },
  { id: 'maul', name: 'Maul', martial: true, melee: true, dice: [2, 6], type: 'bludgeoning', mastery: 'Topple', cost: 10, heavy: true, twoHanded: true },
  { id: 'morningstar', name: 'Morningstar', martial: true, melee: true, dice: [1, 8], type: 'piercing', mastery: 'Sap', cost: 15 },
  { id: 'rapier', name: 'Rapier', martial: true, melee: true, dice: [1, 8], type: 'piercing', mastery: 'Vex', cost: 25, finesse: true },
  { id: 'scimitar', name: 'Scimitar', martial: true, melee: true, dice: [1, 6], type: 'slashing', mastery: 'Nick', cost: 25, finesse: true, light: true },
  { id: 'shortsword', name: 'Shortsword', martial: true, melee: true, dice: [1, 6], type: 'piercing', mastery: 'Vex', cost: 10, finesse: true, light: true },
  { id: 'trident', name: 'Trident', martial: true, melee: true, dice: [1, 8], type: 'piercing', mastery: 'Topple', cost: 5, thrown: true, range: [20, 60], versatile: [1, 10] },
  { id: 'warhammer', name: 'Warhammer', martial: true, melee: true, dice: [1, 8], type: 'bludgeoning', mastery: 'Push', cost: 15, versatile: [1, 10] },
  { id: 'war-pick', name: 'War Pick', martial: true, melee: true, dice: [1, 8], type: 'piercing', mastery: 'Sap', cost: 5, versatile: [1, 10] },
  { id: 'hand-crossbow', name: 'Hand Crossbow', martial: true, melee: false, dice: [1, 6], type: 'piercing', mastery: 'Vex', cost: 75, light: true, range: [30, 120] },
  { id: 'heavy-crossbow', name: 'Heavy Crossbow', martial: true, melee: false, dice: [1, 10], type: 'piercing', mastery: 'Push', cost: 50, heavy: true, twoHanded: true, range: [100, 400] },
  { id: 'longbow', name: 'Longbow', martial: true, melee: false, dice: [1, 8], type: 'piercing', mastery: 'Slow', cost: 50, heavy: true, twoHanded: true, range: [150, 600] },
]

export type ArmorKind = 'light' | 'medium' | 'heavy'

export interface ArmorItem {
  id: string
  name: string
  kind: ArmorKind
  ac: number
  cost: number
  /** Disadvantage on Stealth. */
  noisy?: boolean
  /** Strength needed to wear it without losing 10 feet of Speed. */
  strength?: number
}

export const ARMOR: ArmorItem[] = [
  { id: 'padded', name: 'Padded armor', kind: 'light', ac: 11, cost: 5, noisy: true },
  { id: 'leather', name: 'Leather armor', kind: 'light', ac: 11, cost: 10 },
  { id: 'studded-leather', name: 'Studded leather', kind: 'light', ac: 12, cost: 45 },
  { id: 'hide', name: 'Hide armor', kind: 'medium', ac: 12, cost: 10 },
  { id: 'chain-shirt', name: 'Chain shirt', kind: 'medium', ac: 13, cost: 50 },
  { id: 'scale-mail', name: 'Scale mail', kind: 'medium', ac: 14, cost: 50, noisy: true },
  { id: 'ring-mail', name: 'Ring mail', kind: 'heavy', ac: 14, cost: 30, noisy: true },
  { id: 'chain-mail', name: 'Chain mail', kind: 'heavy', ac: 16, cost: 75, noisy: true, strength: 13 },
  { id: 'splint', name: 'Splint armor', kind: 'heavy', ac: 17, cost: 200, noisy: true, strength: 15 },
]

export const SHIELD_COST = 10
