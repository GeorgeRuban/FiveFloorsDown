/** Cantrips and spells of levels 1 and 2 from SRD 5.2.1 that matter alone in a dungeon. */
import type { Spell } from './characters'

export type SpellList = 'Cleric' | 'Wizard'

/** A spell to choose. Those with no `cast` work some other way; `note` says how. */
export interface SpellItem {
  id: string
  name: string
  level: 0 | 1 | 2
  lists: SpellList[]
  note: string
  cast?: Omit<Spell, 'id' | 'name' | 'level'>
}

const cleric: SpellList[] = ['Cleric']
const wizard: SpellList[] = ['Wizard']

export const SPELLS: SpellItem[] = [
  {
    id: 'sacred-flame', name: 'Sacred Flame', level: 0, lists: cleric, note: '1d8 radiant, Dexterity save, 60 ft',
    cast: { time: 'action', range: 60, kind: 'save', dice: [1, 8], type: 'radiant', save: 'dex' },
  },
  {
    id: 'fire-bolt', name: 'Fire Bolt', level: 0, lists: wizard, note: '1d10 fire, 120 ft',
    cast: { time: 'action', range: 120, kind: 'attack', dice: [1, 10], type: 'fire' },
  },
  {
    id: 'ray-of-frost', name: 'Ray of Frost', level: 0, lists: wizard, note: '1d8 cold and slows by 10 ft, 60 ft',
    cast: { time: 'action', range: 60, kind: 'attack', dice: [1, 8], type: 'cold', rider: 'slow', note: 'a hit slows by 10 ft' },
  },
  {
    id: 'shocking-grasp', name: 'Shocking Grasp', level: 0, lists: wizard, note: '1d8 lightning and stops Opportunity Attacks, touch',
    cast: { time: 'action', range: 5, kind: 'attack', melee: true, dice: [1, 8], type: 'lightning', rider: 'noReactions', note: 'a hit stops Opportunity Attacks' },
  },
  {
    id: 'chill-touch', name: 'Chill Touch', level: 0, lists: wizard, note: '1d10 necrotic, touch',
    cast: { time: 'action', range: 5, kind: 'attack', melee: true, dice: [1, 10], type: 'necrotic' },
  },
  {
    id: 'poison-spray', name: 'Poison Spray', level: 0, lists: wizard, note: '1d12 poison, 30 ft',
    cast: { time: 'action', range: 30, kind: 'attack', dice: [1, 12], type: 'poison' },
  },
  {
    id: 'acid-splash', name: 'Acid Splash', level: 0, lists: wizard, note: '1d6 acid to all within 5 ft of the target, Dexterity save, 60 ft',
    cast: { time: 'action', range: 60, kind: 'save', dice: [1, 6], type: 'acid', save: 'dex', area: { shape: 'burst', size: 1 } },
  },
  { id: 'true-strike', name: 'True Strike', level: 0, lists: wizard, note: 'attack with a weapon using the spellcasting ability' },
  {
    id: 'guiding-bolt', name: 'Guiding Bolt', level: 1, lists: cleric, note: '4d6 radiant and Advantage on the next attack, 120 ft',
    cast: { time: 'action', range: 120, kind: 'attack', dice: [4, 6], up: 1, type: 'radiant', rider: 'edge', note: 'a hit gives the next attack Advantage' },
  },
  {
    id: 'inflict-wounds', name: 'Inflict Wounds', level: 1, lists: cleric, note: '2d10 necrotic, Constitution save for half, touch',
    cast: { time: 'action', range: 5, kind: 'save', dice: [2, 10], up: 1, type: 'necrotic', save: 'con', half: true },
  },
  {
    id: 'cure-wounds', name: 'Cure Wounds', level: 1, lists: cleric, note: 'heal 2d8 + modifier',
    cast: { time: 'action', range: 5, kind: 'heal', dice: [2, 8], up: 2 },
  },
  {
    id: 'healing-word', name: 'Healing Word', level: 1, lists: cleric, note: 'heal 2d4 + modifier as a Bonus Action',
    cast: { time: 'bonus', range: 60, kind: 'heal', dice: [2, 4], up: 2 },
  },
  {
    id: 'shield-of-faith', name: 'Shield of Faith', level: 1, lists: cleric, note: '+2 AC as a Bonus Action, Concentration',
    cast: { time: 'bonus', range: 60, kind: 'concentration', note: '+2 AC, Concentration' },
  },
  {
    id: 'bless', name: 'Bless', level: 1, lists: cleric, note: '+1d4 to attack rolls and saves, Concentration',
    cast: { time: 'action', range: 30, kind: 'concentration', note: '+1d4 to attacks and saves, Concentration' },
  },
  {
    id: 'magic-missile', name: 'Magic Missile', level: 1, lists: wizard, note: '3 × 1d4+1 force, never misses, 120 ft',
    cast: { time: 'action', range: 120, kind: 'missiles', dice: [1, 4], up: 1, type: 'force' },
  },
  {
    id: 'burning-hands', name: 'Burning Hands', level: 1, lists: wizard, note: '3d6 fire, Dexterity save for half, 15 ft cone',
    cast: { time: 'action', range: 15, kind: 'save', dice: [3, 6], up: 1, type: 'fire', save: 'dex', half: true, area: { shape: 'cone', size: 3 } },
  },
  {
    id: 'thunderwave', name: 'Thunderwave', level: 1, lists: wizard, note: '2d8 thunder and pushes 10 ft, Constitution save for half, 15 ft cube',
    cast: { time: 'action', range: 15, kind: 'save', dice: [2, 8], up: 1, type: 'thunder', save: 'con', half: true, area: { shape: 'cube', size: 3 }, rider: 'push', note: 'a failed save pushes 10 ft' },
  },
  {
    id: 'ray-of-sickness', name: 'Ray of Sickness', level: 1, lists: wizard, note: '2d8 poison and Poisoned, 60 ft',
    cast: { time: 'action', range: 60, kind: 'attack', dice: [2, 8], up: 1, type: 'poison', rider: 'poison', note: 'a hit poisons: Disadvantage on attacks' },
  },
  {
    id: 'false-life', name: 'False Life', level: 1, lists: wizard, note: 'gain 2d4+4 Temporary HP',
    cast: { time: 'action', range: 0, kind: 'tempHp', dice: [2, 4], note: 'Temporary HP' },
  },
  { id: 'shield', name: 'Shield', level: 1, lists: wizard, note: '+5 AC as a Reaction, until the next turn' },
  { id: 'mage-armor', name: 'Mage Armor', level: 1, lists: wizard, note: 'AC 13 + Dexterity without armor, cast after each Long Rest' },
  {
    id: 'aid', name: 'Aid', level: 2, lists: cleric, note: '+5 HP and HP maximum until the next Long Rest',
    cast: { time: 'action', range: 30, kind: 'aid', note: '+5 HP and maximum' },
  },
  {
    id: 'spiritual-weapon', name: 'Spiritual Weapon', level: 2, lists: cleric, note: 'attack for 1d8 + modifier force as a Bonus Action every turn, Concentration, 60 ft',
    cast: { time: 'bonus', range: 60, kind: 'spirit', melee: true, dice: [1, 8], type: 'force', addMod: true, note: 'again each turn, Concentration' },
  },
  {
    id: 'scorching-ray', name: 'Scorching Ray', level: 2, lists: wizard, note: 'three rays of 2d6 fire, 120 ft',
    cast: { time: 'action', range: 120, kind: 'rays', dice: [2, 6], type: 'fire', note: 'three rays' },
  },
  {
    id: 'shatter', name: 'Shatter', level: 2, lists: wizard, note: '3d8 thunder to all within 10 ft of the target, Constitution save for half, 60 ft',
    cast: { time: 'action', range: 60, kind: 'save', dice: [3, 8], type: 'thunder', save: 'con', half: true, area: { shape: 'burst', size: 2 } },
  },
  {
    id: 'misty-step', name: 'Misty Step', level: 2, lists: wizard, note: 'teleport 30 ft as a Bonus Action',
    cast: { time: 'bonus', range: 0, kind: 'teleport', note: 'then choose a square within 30 ft' },
  },
]

export const spellItem = (id: string): SpellItem | undefined => SPELLS.find((s) => s.id === id)
