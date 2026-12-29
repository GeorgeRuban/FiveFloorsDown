/** Monsters from SRD 5.2.1. Tactics are in ai.ts, and where they live is in floor.ts. */
import type { Ability, Character, Weapon } from './characters'
import type { Dice } from './dice'

export interface MonsterKind {
  id: string
  name: string
  /** Stands for it in rooms drawn as text, in the tests. */
  letter: string
  xp: number
  perception: number
  /** Coins it may carry, as dice. */
  gold?: Dice
  /** Shoots or throws when it can, rather than closing in. */
  shooter?: boolean
  stats: Character
}

type Extra = Partial<Character> & { saves?: Ability[] }

function stats(
  name: string, size: number, ac: number, hp: number, speed: number,
  [str, dex, con, int, wis, cha]: number[], weapons: Weapon[], extra: Extra = {},
): Character {
  return {
    id: name, name, species: name, className: '', level: 1, background: '',
    abilities: { str, dex, con, int, wis, cha }, saves: [], hp, ac, armor: '', speed, size, weapons,
    spells: [], slots: [0, 0], pools: {}, freeSpells: [], resist: [], stealth: 0, traits: [], ...extra,
  }
}

const melee = (id: string, name: string, dice: Dice, type: string, ability: Ability, more: Partial<Weapon> = {}): Weapon =>
  ({ id, name, dice, type, ability, melee: true, ...more })
const bow = (id: string, name: string, dice: Dice, more: Partial<Weapon> = {}): Weapon =>
  ({ id, name, dice, type: 'piercing', ability: 'dex', melee: false, range: [80, 320], ...more })
const daggers = melee('dagger', 'Dagger', [1, 4], 'piercing', 'dex', { thrown: true, range: [20, 60], count: 3 })
const keen: Weapon['extra'] = { dice: [1, 4], type: 'slashing', onEdge: true }

const undead = { undead: true, immune: ['poison'] }

const LIST: MonsterKind[] = [
  {
    id: 'rat', name: 'Rat', letter: 'r', xp: 10, perception: 12,
    stats: stats('Rat', 0, 10, 1, 20, [2, 11, 9, 2, 10, 4], [melee('bite', 'Bite', [1, 1], 'piercing', 'dex')], { agile: true }),
  },
  {
    id: 'kobold', name: 'Kobold Warrior', letter: 'k', xp: 25, perception: 8, gold: [1, 6],
    stats: stats('Kobold Warrior', 1, 14, 7, 30, [7, 15, 9, 8, 7, 8], [daggers], { packTactics: true }),
  },
  {
    id: 'minion', name: 'Goblin Minion', letter: 'g', xp: 25, perception: 9, gold: [1, 6], shooter: true,
    stats: stats('Goblin Minion', 1, 12, 7, 30, [8, 15, 10, 10, 8, 8], [daggers], { nimbleEscape: true }),
  },
  {
    id: 'centipede', name: 'Giant Centipede', letter: 'c', xp: 50, perception: 8,
    stats: stats('Giant Centipede', 1, 14, 9, 30, [5, 14, 12, 1, 7, 3], [melee('bite', 'Bite', [1, 4], 'piercing', 'dex', { rider: 'poison' })]),
  },
  {
    id: 'goblin', name: 'Goblin Warrior', letter: 'G', xp: 50, perception: 9, gold: [2, 6], shooter: true,
    stats: stats('Goblin Warrior', 1, 15, 10, 30, [8, 15, 10, 10, 8, 8], [
      melee('scimitar', 'Scimitar', [1, 6], 'slashing', 'dex', { extra: keen }),
      bow('shortbow', 'Shortbow', [1, 6], { extra: { ...keen, type: 'piercing' } }),
    ], { nimbleEscape: true }),
  },
  {
    id: 'skeleton', name: 'Skeleton', letter: 's', xp: 50, perception: 9,
    stats: stats('Skeleton', 2, 14, 13, 30, [10, 16, 15, 6, 8, 5], [
      melee('shortsword', 'Shortsword', [1, 6], 'piercing', 'dex'), bow('shortbow', 'Shortbow', [1, 6]),
    ], { ...undead, vulnerable: ['bludgeoning'] }),
  },
  {
    id: 'zombie', name: 'Zombie', letter: 'z', xp: 50, perception: 8,
    stats: stats('Zombie', 2, 8, 15, 20, [13, 6, 16, 3, 6, 5], [melee('slam', 'Slam', [1, 8], 'bludgeoning', 'str')], {
      ...undead, undeadFortitude: true, saves: ['wis'],
    }),
  },
  {
    id: 'wolf', name: 'Wolf', letter: 'w', xp: 50, perception: 15,
    stats: stats('Wolf', 2, 12, 11, 40, [14, 15, 12, 3, 12, 6], [melee('bite', 'Bite', [1, 6], 'piercing', 'dex', { rider: 'prone' })], {
      packTactics: true,
    }),
  },
  {
    id: 'hobgoblin', name: 'Hobgoblin Warrior', letter: 'h', xp: 100, perception: 10, gold: [4, 6],
    stats: stats('Hobgoblin Warrior', 2, 18, 11, 30, [13, 12, 12, 10, 10, 9], [
      melee('longsword', 'Longsword', [2, 10], 'slashing', 'str'),
      bow('longbow', 'Longbow', [1, 8], { range: [150, 600], extra: { dice: [3, 4], type: 'poison' } }),
    ], { packTactics: true }),
  },
  {
    id: 'ghoul', name: 'Ghoul', letter: 'u', xp: 200, perception: 10, gold: [3, 6],
    stats: stats('Ghoul', 2, 12, 22, 30, [13, 15, 10, 7, 10, 6], [
      melee('bite', 'Bite', [1, 6], 'piercing', 'dex', { extra: { dice: [1, 6], type: 'necrotic' } }),
    ], { ...undead, attacks: 2 }),
  },
  {
    id: 'ogre', name: 'Ogre', letter: 'O', xp: 450, perception: 8, gold: [20, 6],
    stats: stats('Ogre', 3, 11, 68, 40, [19, 8, 16, 5, 7, 7], [
      melee('greatclub', 'Greatclub', [2, 8], 'bludgeoning', 'str'),
      melee('javelin', 'Javelin', [2, 6], 'piercing', 'str', { thrown: true, range: [30, 120], count: 3 }),
    ]),
  },
]

export const MONSTERS: Record<string, MonsterKind> = Object.fromEntries(LIST.map((m) => [m.id, m]))
