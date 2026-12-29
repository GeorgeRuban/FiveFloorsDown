import { describe, expect, test } from 'vitest'
import {
  type Build, CHARACTERS, PRESETS, STANDARD_ARRAY, makeCharacter, pointsSpent, problems, readBuild,
} from './build'
import { ABILITIES, type Ability, type Character } from './characters'
import { averageBestOfTwo, averageOf, critChance } from './dice'

const { Fighter, Rogue, Cleric, Wizard, Barbarian, Paladin } = PRESETS

describe('building', () => {
  test('the ready-made characters come out as they were written by hand', () => {
    const row = (c: Character) => [c.hp, c.ac, c.speed, c.slots[0], c.spellAbility, ...ABILITIES.map((a) => c.abilities[a])]
    expect(CHARACTERS.map(row)).toEqual([
      [12, 17, 30, 0, undefined, 17, 13, 15, 8, 12, 10],
      [10, 14, 30, 0, undefined, 8, 17, 15, 13, 12, 10],
      [11, 16, 30, 2, 'wis', 13, 12, 14, 8, 17, 11],
      [8, 15, 30, 2, 'int', 8, 14, 14, 17, 12, 10],
      [14, 14, 35, 0, undefined, 17, 14, 14, 8, 12, 10],
      [12, 18, 30, 2, 'cha', 17, 10, 14, 8, 12, 14],
    ])
    const weapons = CHARACTERS.flatMap((c) => c.weapons.map((w) => `${w.name} ${w.dice.join('d')} ${w.ability} ${w.mastery ?? '-'} ${w.count ?? 1}`))
    expect(weapons.sort()).toEqual([
      'Dagger 1d4 dex - 2', 'Dagger 1d4 dex - 4', 'Flail 1d8 str Sap 1', 'Greataxe 1d12 str Cleave 1',
      'Greatsword 2d6 str Graze 1', 'Handaxe 1d6 str Vex 4', 'Javelin 1d6 str Slow 6', 'Javelin 1d6 str Slow 8', 'Longsword 1d8 str Sap 1',
      'Mace 1d6 str - 1', 'Quarterstaff 1d8 str - 1', 'Shortbow 1d6 dex Vex 1', 'Shortsword 1d6 dex Vex 1',
    ])
    for (const b of Object.values(PRESETS)) expect(problems(b)).toEqual([])
  })

  test('the standard array costs all 27 points', () => {
    expect(pointsSpent(Object.fromEntries(ABILITIES.map((a, i) => [a, STANDARD_ARRAY[i]])) as Record<Ability, number>)).toBe(27)
  })

  test('illegal choices are explained', () => {
    const wrong = (b: Partial<Build>, base = Fighter) => problems({ ...base, ...b }).join(' ')
    expect(wrong({ name: ' ' })).toMatch(/name/)
    expect(wrong({ scores: { ...Fighter.scores, cha: 15 } })).toMatch(/only 27/)
    expect(wrong({ scores: { ...Fighter.scores, str: 16 } })).toMatch(/8 to 15/)
    expect(wrong({ plusOne: 'cha' })).toMatch(/can’t raise/)
    expect(wrong({ plusOne: 'str' })).toMatch(/two different/)
    expect(wrong({ plusOne: null })).toMatch(/two different/)
    expect(wrong({ plusTwo: null, plusOne: null })).toBe('')
    expect(wrong({ shield: true })).toMatch(/two hands/)
    expect(wrong({ armor: 'splint' })).toMatch(/cost/)
    expect(wrong({ species: 'elf' })).toMatch(/lineage/)
    expect(wrong({ species: 'human', humanFeat: 'savage-attacker' })).toMatch(/already/)
    expect(wrong({ armor: 'leather' }, Wizard)).toMatch(/trained/)
    expect(wrong({ weapons: { longsword: 1 } }, Rogue)).toMatch(/proficient/)
    expect(wrong({ spells: ['fire-bolt'] })).toMatch(/Fighter/)
    expect(wrong({ masteries: ['mace'] }, Cleric)).toMatch(/master/)
    expect(wrong({ spells: ['shatter'] }, Wizard)).toMatch(/level 3/)
    expect(wrong({ style: 'archery' }, Rogue)).toMatch(/no Fighting Style/)
    expect(wrong({ masteries: ['shortbow'], weapons: { shortbow: 1 } }, Barbarian)).toMatch(/only master melee/)
    expect(wrong({ armor: 'chain-mail' }, Barbarian)).toMatch(/trained/)
    expect(wrong({ style: null }, Paladin)).toMatch(/Choose a Fighting Style/)
  })

  test('Barbarians and Paladins grow', () => {
    // Unarmored Defense, with or without a shield, unless armor is better.
    expect(makeCharacter({ ...Barbarian, weapons: { handaxe: 1 }, shield: true }).ac).toBe(16)
    expect(makeCharacter({ ...Barbarian, armor: 'chain-shirt' }).ac).toBe(15)
    expect([1, 2, 3].map((n) => makeCharacter(Barbarian, n).pools.rage)).toEqual([2, 2, 3])
    // The Paladin's Fighting Style comes at level 2.
    expect([1, 2, 3].map((n) => makeCharacter(Paladin, n).ac)).toEqual([18, 19, 19])
    expect([1, 2, 3].map((n) => makeCharacter(Paladin, n).slots[0])).toEqual([2, 2, 3])
    expect([1, 2, 3].map((n) => makeCharacter(Paladin, n).pools.hands)).toEqual([5, 10, 15])
    expect(makeCharacter(Paladin, 3).spells.map((s) => s.id)).toEqual(expect.arrayContaining(['divine-smite', 'protection', 'shield-of-faith']))
  })

  test('armor class, speed and hit points', () => {
    const c = (b: Partial<Build>, base = Fighter) => makeCharacter({ ...base, ...b })
    expect(c({ armor: null }).ac).toBe(11) // Defense needs armor
    expect(c({ armor: 'scale-mail', style: 'archery', scores: { ...Fighter.scores, dex: 15 }, plusOne: 'dex' }).ac).toBe(16) // Dexterity counts for at most 2
    expect(c({ scores: { ...Fighter.scores, str: 10 } }).speed).toBe(20) // too weak for chain mail
    expect(c({ species: 'elf', lineage: 'wood' }).speed).toBe(35)
    expect(c({ species: 'dwarf' }).hp).toBe(13)
    expect(c({ spells: ['fire-bolt'] }, Wizard).ac).toBe(12) // no Mage Armor
  })

  test('weapons follow how they’re held', () => {
    const w = (b: Partial<Build>, id: string) => makeCharacter({ ...Fighter, weapons: { [id]: 2 }, masteries: [], ...b }).weapons[0]
    expect(w({}, 'longsword').dice).toEqual([1, 10])
    expect(w({ shield: true }, 'longsword').dice).toEqual([1, 8])
    expect(w({}, 'spear')).toMatchObject({ dice: [1, 8], thrownDice: [1, 6] })
    expect(w({ style: 'archery' }, 'longbow').bonus).toBe(2)
    expect(w({ style: 'archery' }, 'javelin').bonus).toBeUndefined() // thrown, but a melee weapon
    expect(w({ style: 'great-weapon' }, 'longsword').minDie).toBe(3)
    expect(w({ style: 'great-weapon', shield: true }, 'longsword').minDie).toBeUndefined()
    expect(w({ scores: { ...Fighter.scores, dex: 8 } }, 'longbow').clumsy).toBe(true)
    expect(w({ masteries: ['greataxe'] }, 'greataxe').mastery).toBe('Cleave')
  })

  test('spells from feats and species', () => {
    const sage: Build = { ...Fighter, background: 'sage', plusTwo: 'con', plusOne: 'int', armor: null, featSpells: ['true-strike', 'mage-armor'] }
    expect(problems(sage)).toEqual([])
    const c = makeCharacter(sage)
    expect(c.ac).toBe(14)
    expect(c.freeSpells).toEqual([]) // already cast
    expect(c.spellAbility).toBe('wis') // the best of the three
    expect(c.weapons.filter((w) => w.trueStrike).map((w) => w.ability)).toEqual(['wis', 'wis', 'wis'])
    const t = makeCharacter({ ...Fighter, species: 'tiefling', lineage: 'infernal' })
    expect(t.spells.map((s) => s.id)).toEqual(['fire-bolt'])
    expect(t.resist).toEqual(['fire'])
  })

  test('a saved character reads back the same, and nonsense is refused', () => {
    for (const b of Object.values(PRESETS)) expect(readBuild(JSON.parse(JSON.stringify(b)))).toEqual(b)
    const bad: unknown[] = [
      null, 7, {}, [], { ...Fighter, species: 'toString' }, { ...Fighter, weapons: { club: -1 } }, { ...Fighter, weapons: { nuke: 1 } },
      { ...Fighter, spells: 'fire-bolt' }, { ...Fighter, scores: {} }, { ...Fighter, armor: 'plate' }, { ...Fighter, elfCantrip: ['x'] },
    ]
    for (const b of bad) expect(() => readBuild(b)).toThrow()
  })

  test('levels 2 and 3', () => {
    const at = (b: Build, level: number) => makeCharacter(b, level)
    expect([1, 2, 3].map((l) => at(Fighter, l).hp)).toEqual([12, 20, 28])
    expect([1, 2, 3].map((l) => at(Cleric, l).hp)).toEqual([11, 19, 27]) // a dwarf gains one more each level
    expect([1, 2, 3].map((l) => at(Wizard, l).slots)).toEqual([[2, 0], [3, 0], [4, 2]])
    expect([1, 2, 3].map((l) => at(Rogue, l).sneakAttack)).toEqual([1, 1, 2])
    expect([1, 2, 3].map((l) => at(Fighter, l).critOn)).toEqual([undefined, undefined, 19])
    expect(at(Cleric, 3).spells.map((s) => s.id)).toEqual(expect.arrayContaining(['aid', 'bless', 'turn-undead', 'preserve-life']))
    expect(at(Cleric, 1).pools).toEqual({})
  })

  test('magic weapons, and a shield that rules out two-handed ones', () => {
    const magic = makeCharacter(Fighter, 1, { greatsword: 1 }).weapons.find((w) => w.id === 'greatsword')!
    expect(magic).toMatchObject({ name: '+1 Greatsword', bonus: 1, damageBonus: 1 })
    expect(makeCharacter({ ...Fighter, shield: true }).weapons.map((w) => w.id)).toEqual(['javelin', 'flail'])
  })

  test('odds', () => {
    expect(averageOf([2, 6], 3)).toBeCloseTo(8)
    expect(averageBestOfTwo([1, 4], 3)).toBeCloseTo(3 * (9 / 16) + 4 * (7 / 16))
    expect(critChance(0, false, 19)).toBeCloseTo(0.1)
  })
})
