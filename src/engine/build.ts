/**
 * Creating a character by the 2024 rules (SRD 5.2.1), and working out what it
 * becomes at levels 2 and 3. A Build is the choices; problems() says what's
 * wrong with them at level 1, and makeCharacter() works out the character.
 * Choices with no bearing on fighting are left out.
 */
import {
  ABILITIES, type Ability, type Character, type Giant, PROFICIENCY, type Spell, type Weapon, modifier,
} from './characters'
import { ARMOR, type ArmorKind, SHIELD_COST, WEAPONS, type WeaponItem } from './equipment'
import { SPELLS, type SpellItem, type SpellList, resistances, spellItem } from './spells'

export type ClassName = 'Fighter' | 'Rogue' | 'Cleric' | 'Wizard' | 'Barbarian' | 'Paladin'
export type FeatId = 'alert' | 'savage-attacker' | 'magic-initiate-cleric' | 'magic-initiate-wizard'
export const MAX_NAME = 40

export type StyleId = 'archery' | 'defense' | 'great-weapon' | 'two-weapon'

export interface Build {
  id: string
  name: string
  className: ClassName
  species: string
  /** Ancestry, lineage or legacy, for species that have one. */
  lineage: string | null
  background: string
  /** Scores before the background's increases. */
  scores: Record<Ability, number>
  /** The background gives +2 and +1; if both are null, +1 to all three of its abilities. */
  plusTwo: Ability | null
  plusOne: Ability | null
  /** For Fighters, and Paladins from level 2. */
  style: StyleId | null
  armor: string | null
  shield: boolean
  /** How many of each weapon. */
  weapons: Record<string, number>
  /** Weapons whose mastery property the character can use. */
  masteries: string[]
  /** The class's cantrips and prepared spells. */
  spells: string[]
  /** Spells from the background's Magic Initiate feat. */
  featSpells: string[]
  /** A human's extra Origin feat, and its spells if it's Magic Initiate. */
  humanFeat: FeatId | null
  humanSpells: string[]
  /** A high elf's Wizard cantrip. */
  elfCantrip: string | null
}

export const FEATS: Record<FeatId, { name: string; note: string; list?: SpellList }> = {
  alert: { name: 'Alert', note: '+2 to Initiative' },
  'savage-attacker': { name: 'Savage Attacker', note: 'once a turn, roll weapon damage twice and keep the better' },
  'magic-initiate-cleric': { name: 'Magic Initiate (Cleric)', note: 'two cantrips and a level 1 spell, cast once for free', list: 'Cleric' },
  'magic-initiate-wizard': { name: 'Magic Initiate (Wizard)', note: 'two cantrips and a level 1 spell, cast once for free', list: 'Wizard' },
}

export const STYLES: Record<StyleId, { name: string; note: string }> = {
  archery: { name: 'Archery', note: '+2 to attack rolls with ranged weapons' },
  defense: { name: 'Defense', note: '+1 AC while wearing armor' },
  'great-weapon': { name: 'Great Weapon Fighting', note: 'damage dice of 1 or 2 count as 3 with a two-handed grip' },
  'two-weapon': { name: 'Two-Weapon Fighting', note: 'add your ability modifier to off-hand damage' },
}

interface ClassInfo {
  hitDie: number
  saves: Ability[]
  gold: number
  armor: ArmorKind[]
  shields: boolean
  masteries: number
  /** Whether a weapon's mastery can be learned, if not any it wields. */
  masters?: (w: WeaponItem) => boolean
  /** The level a Fighting Style comes at. */
  styleAt?: number
  spells?: { list: SpellList; ability: Ability; cantrips: number; prepared: number; slots: [number, number][] }
  wields: (w: WeaponItem) => boolean
}

export const CLASSES: Record<ClassName, ClassInfo> = {
  Fighter: {
    hitDie: 10, saves: ['str', 'con'], gold: 155, armor: ['light', 'medium', 'heavy'], shields: true, masteries: 3, styleAt: 1,
    wields: () => true,
  },
  Rogue: {
    hitDie: 8, saves: ['dex', 'int'], gold: 100, armor: ['light'], shields: false, masteries: 2,
    wields: (w) => !w.martial || !!w.finesse || !!w.light,
  },
  // Clerics take the Protector order, for heavy armor and martial weapons.
  Cleric: {
    hitDie: 8, saves: ['wis', 'cha'], gold: 110, armor: ['light', 'medium', 'heavy'], shields: true, masteries: 0,
    spells: { list: 'Cleric', ability: 'wis', cantrips: 3, prepared: 4, slots: [[2, 0], [3, 0], [4, 2]] },
    wields: () => true,
  },
  Wizard: {
    hitDie: 6, saves: ['int', 'wis'], gold: 55, armor: [], shields: false, masteries: 0,
    spells: { list: 'Wizard', ability: 'int', cantrips: 3, prepared: 4, slots: [[2, 0], [3, 0], [4, 2]] },
    wields: (w) => !w.martial,
  },
  Barbarian: {
    hitDie: 12, saves: ['str', 'con'], gold: 75, armor: ['light', 'medium'], shields: true, masteries: 2,
    wields: () => true, masters: (w) => w.melee,
  },
  Paladin: {
    hitDie: 10, saves: ['wis', 'cha'], gold: 150, armor: ['light', 'medium', 'heavy'], shields: true, masteries: 2, styleAt: 2,
    spells: { list: 'Paladin', ability: 'cha', cantrips: 0, prepared: 2, slots: [[2, 0], [2, 0], [3, 0]] },
    wields: () => true,
  },
}
export const CLASS_NAMES = Object.keys(CLASSES) as ClassName[]

export const BACKGROUNDS: Record<string, { name: string; abilities: Ability[]; feat: FeatId }> = {
  acolyte: { name: 'Acolyte', abilities: ['int', 'wis', 'cha'], feat: 'magic-initiate-cleric' },
  criminal: { name: 'Criminal', abilities: ['dex', 'con', 'int'], feat: 'alert' },
  sage: { name: 'Sage', abilities: ['con', 'int', 'wis'], feat: 'magic-initiate-wizard' },
  soldier: { name: 'Soldier', abilities: ['str', 'dex', 'con'], feat: 'savage-attacker' },
}
const BACKGROUND_GOLD = 50

interface Lineage {
  name: string
  note: string
}

interface SpeciesInfo {
  name: string
  speed: number
  small?: boolean
  note: string
  /** What the lineages are called, and what they are. */
  choice?: string
  lineages?: Record<string, Lineage>
  /** Added to a lineage's note. */
  also?: string
}

const dragon = (color: string, type: string): Lineage => ({ name: `${color} (${type})`, note: `breathe ${type} and resist it` })

export const SPECIES: Record<string, SpeciesInfo> = {
  dragonborn: {
    name: 'Dragonborn', speed: 30, note: 'breath weapon, twice, and Resistance to its damage type', choice: 'Ancestry',
    lineages: {
      black: dragon('Black', 'acid'), blue: dragon('Blue', 'lightning'), brass: dragon('Brass', 'fire'),
      bronze: dragon('Bronze', 'lightning'), copper: dragon('Copper', 'acid'), gold: dragon('Gold', 'fire'),
      green: dragon('Green', 'poison'), red: dragon('Red', 'fire'), silver: dragon('Silver', 'cold'), white: dragon('White', 'cold'),
    },
  },
  dwarf: { name: 'Dwarf', speed: 30, note: '+1 HP and Resistance to poison' },
  elf: {
    name: 'Elf', speed: 30, note: 'depends on lineage', choice: 'Lineage',
    lineages: {
      drow: { name: 'Drow', note: 'nothing that matters here' },
      high: { name: 'High Elf', note: 'a Wizard cantrip' },
      wood: { name: 'Wood Elf', note: 'Speed 35 ft' },
    },
  },
  gnome: { name: 'Gnome', speed: 30, small: true, note: 'nothing that matters here' },
  goliath: {
    name: 'Goliath', speed: 35, note: 'Speed 35 ft and a giant’s boon', choice: 'Ancestry', also: ', twice between Long Rests; Speed 35 ft',
    lineages: {
      cloud: { name: 'Cloud Giant', note: 'teleport 30 ft as a Bonus Action' },
      fire: { name: 'Fire Giant', note: 'a hit deals another 1d10 fire damage' },
      frost: { name: 'Frost Giant', note: 'a hit deals another 1d6 cold damage and slows' },
      hill: { name: 'Hill Giant', note: 'a hit knocks the enemy Prone' },
      stone: { name: 'Stone Giant', note: 'a Reaction reduces damage by 1d12 + Constitution modifier' },
      storm: { name: 'Storm Giant', note: 'a Reaction deals 1d8 thunder damage back' },
    },
  },
  halfling: { name: 'Halfling', speed: 30, small: true, note: 'reroll 1s, and move through larger creatures' },
  human: { name: 'Human', speed: 30, note: 'an extra feat, and Heroic Inspiration to reroll a miss' },
  orc: { name: 'Orc', speed: 30, note: 'Dash as a Bonus Action twice, and stay up at 1 HP once' },
  tiefling: {
    name: 'Tiefling', speed: 30, note: 'a cantrip and a Resistance', choice: 'Legacy',
    lineages: {
      abyssal: { name: 'Abyssal', note: 'Poison Spray and Resistance to poison' },
      chthonic: { name: 'Chthonic', note: 'Chill Touch and Resistance to necrotic' },
      infernal: { name: 'Infernal', note: 'Fire Bolt and Resistance to fire' },
    },
  },
}

const DRAGON_TYPE: Record<string, string> = {
  black: 'acid', blue: 'lightning', brass: 'fire', bronze: 'lightning', copper: 'acid',
  gold: 'fire', green: 'poison', red: 'fire', silver: 'cold', white: 'cold',
}
const LEGACY: Record<string, { resist: string; cantrip: string }> = {
  abyssal: { resist: 'poison', cantrip: 'poison-spray' },
  chthonic: { resist: 'necrotic', cantrip: 'chill-touch' },
  infernal: { resist: 'fire', cantrip: 'fire-bolt' },
}

// ---- ability scores ----

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8]
export const POINTS = 27
const POINT_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 }

/** What the scores cost by point buy. The standard array costs exactly 27. */
export const pointsSpent = (scores: Record<Ability, number>): number =>
  ABILITIES.reduce((sum, a) => sum + (POINT_COST[scores[a]] ?? Infinity), 0)

export function finalScores(b: Build): Record<Ability, number> {
  const out = { ...b.scores }
  if (b.plusTwo) out[b.plusTwo] += 2
  if (b.plusOne) out[b.plusOne] += 1
  if (!b.plusTwo && !b.plusOne) for (const a of BACKGROUNDS[b.background].abilities) out[a] += 1
  return out
}

// ---- equipment ----

export const goldFor = (b: Build): number => CLASSES[b.className].gold + BACKGROUND_GOLD

export function goldSpent(b: Build): number {
  let total = ARMOR.find((a) => a.id === b.armor)?.cost ?? 0
  if (b.shield) total += SHIELD_COST
  for (const w of WEAPONS) total += w.cost * (b.weapons[w.id] ?? 0)
  return Math.round(total * 100) / 100
}

// ---- spells ----

export const spellsOn = (list: SpellList): SpellItem[] => SPELLS.filter((s) => s.lists.includes(list))

const magicInitiate = (feat: FeatId | null): SpellList | undefined => (feat ? FEATS[feat].list : undefined)

/** Everything the character can cast, from every source. */
function knownSpells(b: Build): Set<string> {
  const known = new Set([...b.spells, ...b.featSpells])
  if (b.species === 'human') for (const s of b.humanSpells) known.add(s)
  if (b.species === 'elf' && b.lineage === 'high' && b.elfCantrip) known.add(b.elfCantrip)
  if (b.species === 'tiefling' && b.lineage) known.add(LEGACY[b.lineage].cantrip)
  return known
}

// ---- checking ----

/** What stops this from being a legal character. Empty if it's fine. */
export function problems(b: Build): string[] {
  const out: string[] = []
  const cls = CLASSES[b.className]
  const species = SPECIES[b.species]
  const background = BACKGROUNDS[b.background]
  if (!b.name.trim()) out.push('Give the character a name.')
  if (species.lineages && !(b.lineage && b.lineage in species.lineages)) out.push(`Choose a ${species.choice!.toLowerCase()}.`)

  const points = pointsSpent(b.scores)
  if (points === Infinity) out.push('Ability scores must be from 8 to 15 before the background’s increases.')
  else if (points > POINTS) out.push(`Ability scores cost ${points} points, and there are only ${POINTS}.`)
  const raised = [b.plusTwo, b.plusOne].filter((a) => a !== null)
  if (raised.length === 1 || (raised.length === 2 && raised[0] === raised[1])) out.push('Raise two different abilities, by 2 and by 1.')
  if (raised.some((a) => !background.abilities.includes(a))) out.push(`${background.name} can’t raise that ability.`)

  if (cls.styleAt && !b.style) out.push('Choose a Fighting Style.')
  if (!cls.styleAt && b.style) out.push(`A ${b.className} has no Fighting Style.`)
  const armor = ARMOR.find((a) => a.id === b.armor)
  if (armor && !cls.armor.includes(armor.kind)) out.push(`A ${b.className} isn’t trained in ${armor.name}.`)
  if (b.shield && !cls.shields) out.push(`A ${b.className} isn’t trained with shields.`)
  const carried = WEAPONS.filter((w) => (b.weapons[w.id] ?? 0) > 0)
  if (carried.length === 0) out.push('Choose a weapon.')
  for (const w of carried) {
    if (!cls.wields(w)) out.push(`A ${b.className} isn’t proficient with the ${w.name}.`)
    if (b.shield && w.twoHanded) out.push(`The ${w.name} needs two hands, so it can’t be used with a shield.`)
  }
  if (b.masteries.length > cls.masteries) out.push(`A ${b.className} can master ${cls.masteries} kinds of weapon.`)
  if (cls.masters && b.masteries.some((id) => !cls.masters!(WEAPONS.find((w) => w.id === id)!))) out.push(`A ${b.className} can only master melee weapons.`)
  if (goldSpent(b) > goldFor(b)) out.push(`The equipment costs ${goldSpent(b)} GP, and there are only ${goldFor(b)}.`)

  const check = (ids: string[], list: SpellList | undefined, cantrips: number, prepared: number, source: string) => {
    const items = ids.map(spellItem)
    if (items.some((s) => !s || !list || !s.lists.includes(list))) out.push(`${source} doesn’t give one of those spells.`)
    if (items.some((s) => s?.level === 2)) out.push('Level 2 spells come at level 3.')
    if (items.filter((s) => s?.level === 0).length > cantrips) out.push(`${source} gives ${cantrips} cantrips.`)
    if (items.filter((s) => s?.level === 1).length > prepared) out.push(`${source} gives ${prepared} level 1 spell${prepared === 1 ? '' : 's'}.`)
  }
  check(b.spells, cls.spells?.list, cls.spells?.cantrips ?? 0, cls.spells?.prepared ?? 0, b.className)
  const initiate = magicInitiate(background.feat)
  check(b.featSpells, initiate, initiate ? 2 : 0, initiate ? 1 : 0, background.name)
  if (b.species === 'human') {
    if (!b.humanFeat) out.push('Choose a Human’s extra feat.')
    else if (b.humanFeat === background.feat) out.push(`${background.name} already gives ${FEATS[b.humanFeat].name}.`)
    const list = magicInitiate(b.humanFeat)
    check(b.humanSpells, list, list ? 2 : 0, list ? 1 : 0, 'The Human’s feat')
  }
  if (b.species === 'elf' && b.lineage === 'high' && b.elfCantrip) check([b.elfCantrip], 'Wizard', 1, 0, 'High Elf')
  return out
}

// ---- working out the character ----

function makeWeapon(item: WeaponItem, b: Build, scores: Record<Ability, number>, magic: number): Weapon {
  const better: Ability = scores.dex > scores.str ? 'dex' : 'str'
  // Without a shield, a Versatile weapon is held in both hands.
  const bothHands = item.melee && (!!item.twoHanded || (!!item.versatile && !b.shield))
  const w: Weapon = {
    id: item.id, name: item.name, type: item.type, melee: item.melee,
    dice: bothHands && item.versatile ? item.versatile : item.dice,
    ability: item.finesse ? better : item.melee ? 'str' : 'dex',
  }
  if (item.range) w.range = item.range
  if (item.versatile && item.thrown) w.thrownDice = item.dice
  if (item.thrown) w.thrown = true
  if (item.light) w.light = true
  if (item.finesse) w.finesse = true
  if (b.masteries.includes(item.id)) w.mastery = item.mastery
  if (item.thrown || b.weapons[item.id] > 1) w.count = b.weapons[item.id]
  const archery = b.style === 'archery' && !item.melee ? 2 : 0
  if (archery + magic) w.bonus = archery + magic
  if (magic) {
    w.damageBonus = magic
    w.name = `+${magic} ${item.name}`
  }
  if (b.style === 'great-weapon' && bothHands) w.minDie = 3
  if (item.heavy && scores[item.melee ? 'str' : 'dex'] < 13) w.clumsy = true
  return w
}

/** Spells a class always has ready from some level, besides those it chooses: at level 3, the Life Domain's and the Oath of Devotion's. */
export const ALWAYS_READY: Partial<Record<ClassName, Record<number, string[]>>> = {
  Cleric: { 3: ['aid', 'bless', 'cure-wounds'] },
  Paladin: { 2: ['divine-smite'], 3: ['protection', 'shield-of-faith'] },
}

export const hitDieOf = (b: Build): number => CLASSES[b.className].hitDie

/**
 * Work out a character. The build may have changed since creation, with new
 * equipment and spells. `magic` is the bonus of magic weapons, by id, and of a
 * wand.
 */
export function makeCharacter(from: Build, level = 1, magic: Record<string, number> = {}): Character {
  const cls = CLASSES[from.className]
  const b = level < (cls.styleAt ?? 1) ? { ...from, style: null } : from
  const species = SPECIES[b.species]
  const background = BACKGROUNDS[b.background]
  const scores = finalScores(b)
  const mod = (a: Ability) => modifier(scores[a])
  const feats = new Set<FeatId>([background.feat])
  if (b.species === 'human' && b.humanFeat) feats.add(b.humanFeat)
  const known = knownSpells(b)
  for (const [from, ids] of Object.entries(ALWAYS_READY[b.className] ?? {})) if (level >= +from) for (const id of ids) known.add(id)
  const lineage = species.lineages && b.lineage ? species.lineages[b.lineage] : null
  const traits: string[] = []

  // Armor
  const armor = ARMOR.find((a) => a.id === b.armor)
  const mageArmor = !armor && known.has('mage-armor')
  let ac = armor
    ? armor.ac + (armor.kind === 'light' ? mod('dex') : armor.kind === 'medium' ? Math.min(2, mod('dex')) : 0)
    : (mageArmor ? 13 : 10) + mod('dex')
  const unarmored = b.className === 'Barbarian' && !armor && 10 + mod('dex') + mod('con') > ac
  if (unarmored) ac = 10 + mod('dex') + mod('con')
  if (b.shield) ac += 2
  const defense = b.style === 'defense' && !!armor
  if (defense) ac += 1
  const worn = [armor?.name ?? (unarmored ? 'Unarmored Defense' : mageArmor ? 'Mage Armor' : 'No armor')]
  if (b.shield) worn.push('shield')
  if (defense) worn.push('Defense style')

  let speed = b.species === 'elf' && b.lineage === 'wood' ? 35 : species.speed
  if (armor?.strength && scores.str < armor.strength) speed -= 10

  // Weapons
  const mental = (['int', 'wis', 'cha'] as const).reduce((best, a) => (scores[a] > scores[best] ? a : best))
  const spellAbility = known.size > 0 ? cls.spells?.ability ?? mental : undefined
  const weapons = WEAPONS.filter((w) => (b.weapons[w.id] ?? 0) > 0 && !(b.shield && w.twoHanded)).map((w) => makeWeapon(w, b, scores, magic[w.id] ?? 0))
  if (known.has('true-strike') && spellAbility) {
    for (const w of [...weapons]) {
      weapons.push({ ...w, id: `true-strike-${w.id}`, name: `True Strike: ${w.name}`, ability: spellAbility, light: false, trueStrike: true, stock: w.id, count: undefined })
    }
  }

  // Spells
  const spells: Spell[] = SPELLS.filter((s) => s.cast && known.has(s.id)).map((s) => ({ id: s.id, name: s.name, level: s.level, ...s.cast! }))
  if (known.has('resistance')) spells.push(...resistances())
  const freeSpells = [...b.featSpells, ...(b.species === 'human' ? b.humanSpells : [])]
    .filter((id, i, all) => spellItem(id)?.level === 1 && id !== 'mage-armor' && all.indexOf(id) === i)
  const resist: string[] = []
  if (b.species === 'dragonborn' && b.lineage) {
    const type = DRAGON_TYPE[b.lineage]
    resist.push(type)
    spells.push({
      id: 'breath-weapon', name: 'Breath Weapon', level: 0, time: 'action', range: 15, kind: 'save',
      dice: [1, 10], type, save: 'dex', half: true, ability: 'con', pool: 'breath', area: { shape: 'cone', size: 3 },
    })
    traits.push(`Breath Weapon: 1d10 ${type}, Dexterity save for half, 15 ft cone, twice`)
  }
  if (b.species === 'dwarf') resist.push('poison')
  if (b.species === 'tiefling' && b.lineage) resist.push(LEGACY[b.lineage].resist)

  if (b.className === 'Cleric' && level >= 2) {
    const channel = { level: 0 as const, time: 'action' as const, pool: 'channel' }
    spells.push(
      { ...channel, id: 'divine-spark', name: 'Divine Spark', range: 30, kind: 'save', dice: [1, 8], type: 'radiant', save: 'con', half: true, addMod: true },
      { ...channel, id: 'divine-spark-heal', name: 'Divine Spark (heal)', range: 30, kind: 'heal', dice: [1, 8] },
      { ...channel, id: 'turn-undead', name: 'Turn Undead', range: 30, kind: 'turnUndead', note: 'undead within 30 ft flee on a failed save' },
    )
    if (level >= 3) spells.push({ ...channel, id: 'preserve-life', name: 'Preserve Life', range: 30, kind: 'preserve', note: `up to ${5 * level} HP, to half your maximum` })
  }

  const c: Character = {
    id: b.id, name: b.name.trim(), species: lineage && b.species === 'elf' ? lineage.name : species.name,
    className: b.className, level, background: background.name, abilities: scores, saves: cls.saves,
    hp: cls.hitDie + mod('con') + (level - 1) * Math.max(1, cls.hitDie / 2 + 1 + mod('con')) + (b.species === 'dwarf' ? level : 0),
    ac, armor: worn.join(', '), speed, size: species.small ? 1 : 2,
    weapons, spells, spellAbility, slots: cls.spells?.slots[level - 1] ?? [0, 0], pools: {}, freeSpells, resist, traits,
    stealth: mod('dex') + (b.className === 'Rogue' ? 2 * PROFICIENCY : b.background === 'criminal' ? PROFICIENCY : 0),
  }
  if (known.has('shield')) c.shield = true
  if (b.shield) c.offHandFull = true
  if (armor?.noisy) c.noisy = true
  if (magic.wand) c.spellBonus = magic.wand
  if (b.species === 'dragonborn') c.pools.breath = PROFICIENCY

  // Class features
  if (b.className === 'Fighter') {
    c.pools.secondWind = 2
    traits.push(`Second Wind: heal 1d10+${level} as a Bonus Action, twice; a Short Rest restores one`)
    if (b.style && b.style !== 'defense') traits.push(`${STYLES[b.style].name}: ${STYLES[b.style].note}`)
    if (b.style === 'two-weapon') c.twoWeaponStyle = true
    if (level >= 2) {
      c.actionSurge = true
      c.pools.actionSurge = 1
      traits.push('Action Surge: one more action on your turn, once between rests')
    }
    if (level >= 3) {
      c.critOn = 19
      c.athlete = true
      traits.push('Champion: weapons score a Critical Hit on 19 or 20, and Advantage on Initiative')
    }
  }
  if (b.className === 'Rogue') {
    c.sneakAttack = level >= 3 ? 2 : 1
    traits.push(`Sneak Attack: +${c.sneakAttack}d6 damage once a turn with a finesse or ranged weapon, when attacking with Advantage or beside a companion`)
    if (level >= 2) {
      c.cunningAction = true
      traits.push('Cunning Action: Dash or Disengage as a Bonus Action')
    }
    if (level >= 3) {
      c.steadyAim = true
      traits.push('Steady Aim: a Bonus Action for Advantage on your next attack, if you stay put')
    }
  }
  if (b.className === 'Cleric') {
    if (level >= 2) {
      c.pools.channel = 2
      traits.push('Channel Divinity: Divine Spark or Turn Undead, twice; a Short Rest restores one')
    }
    if (level >= 3) {
      c.discipleOfLife = true
      traits.push('Life Domain: healing spells heal 2 + the slot’s level more, and Channel Divinity can Preserve Life')
    }
  }
  if (b.className === 'Wizard') {
    c.arcaneRecovery = true
    c.pools.arcaneRecovery = 1
    traits.push('Arcane Recovery: the first Short Rest after a Long Rest also restores spell slots')
    if (level >= 3) {
      c.potentCantrip = true
      traits.push('Evoker: damaging cantrips do half damage even when they miss')
    }
  }
  if (b.className === 'Barbarian') {
    c.pools.rage = level >= 3 ? 3 : 2
    traits.push(`Rage: a Bonus Action for Resistance to bludgeoning, piercing and slashing damage and +2 damage with Strength, ${level >= 3 ? 'three times' : 'twice'}; a Short Rest restores one. It lasts while you attack or spend a Bonus Action each turn, and allows no spells`)
    if (!armor) traits.push('Unarmored Defense: AC 10 + Dexterity + Constitution')
    if (level >= 2) {
      c.dangerSense = c.reckless = true
      traits.push('Danger Sense: Advantage on Dexterity saving throws', 'Reckless Attack: Advantage on Strength attacks until your next turn, but attacks against you have it too')
    }
    if (level >= 3) {
      c.frenzy = true
      traits.push('Frenzy: 2d6 more damage on the first hit of your turn when reckless in a Rage')
    }
  }
  if (b.className === 'Paladin') {
    c.pools.hands = 5 * level
    traits.push(`Lay on Hands: heal ${5 * level} HP in all between Long Rests, by touch as a Bonus Action`)
    if (level >= 2) {
      freeSpells.push('divine-smite')
      traits.push('Paladin’s Smite: cast Divine Smite once without a slot between Long Rests')
    }
    if (level >= 3) {
      c.pools.channel = 2
      traits.push('Sacred Weapon: Channel Divinity adds your Charisma modifier to attack rolls with a melee weapon for the fight, twice; a Short Rest restores one')
    }
  }
  if (c.slots[0]) traits.push('At most one spell slot spent per turn')
  if (c.shield) traits.push('Shield: a Reaction for +5 AC until your next turn')
  if (mageArmor) traits.push('Mage Armor is cast after each Long Rest')

  // Species
  if (b.species === 'orc') {
    c.pools.rush = PROFICIENCY
    c.relentless = true
    traits.push('Adrenaline Rush: Dash as a Bonus Action and gain 2 Temporary HP, twice between rests',
      'Relentless Endurance: drop to 1 HP instead of 0, once between Long Rests')
  }
  if (b.species === 'halfling') {
    c.lucky = true
    c.nimble = true
    traits.push('Luck: reroll a 1 on the d20', 'Halfling Nimbleness: move through the space of a larger creature')
  }
  if (b.species === 'human') {
    c.inspired = true
    traits.push('Heroic Inspiration: reroll the first attack that misses after each Long Rest')
  }
  if (b.species === 'goliath' && b.lineage) {
    c.giant = b.lineage as Giant
    c.pools.giant = PROFICIENCY
    traits.push(`${lineage!.name}: ${lineage!.note}, twice between Long Rests`)
  }
  if (b.species === 'dwarf') traits.push('Dwarven Toughness: +1 HP per level')
  if (resist.length) traits.push(`Resistance to ${resist.join(' and ')} damage`)

  // Feats
  if (feats.has('savage-attacker')) c.savageAttacker = true
  if (feats.has('alert')) c.alert = true
  for (const f of feats) {
    if (!FEATS[f].list) traits.push(`${FEATS[f].name}: ${FEATS[f].note}`)
  }
  for (const id of freeSpells) if (id !== 'divine-smite') traits.push(`Magic Initiate: cast ${spellItem(id)!.name} once without a slot between Long Rests`)
  return c
}

// ---- ready-made characters ----

const blank = {
  lineage: null, style: null, armor: null, shield: false, masteries: [], spells: [], featSpells: [],
  humanFeat: null, humanSpells: [], elfCantrip: null,
}

export const PRESETS: Record<ClassName, Build> = {
  Fighter: {
    ...blank, id: 'fighter', name: 'Grusha Ironjaw', className: 'Fighter', species: 'orc', background: 'soldier',
    scores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, plusTwo: 'str', plusOne: 'con',
    style: 'defense', armor: 'chain-mail', weapons: { greatsword: 1, flail: 1, javelin: 8 },
    masteries: ['greatsword', 'flail', 'javelin'],
  },
  Rogue: {
    ...blank, id: 'rogue', name: 'Pip Quickthistle', className: 'Rogue', species: 'halfling', background: 'criminal',
    scores: { str: 8, dex: 15, con: 14, int: 13, wis: 12, cha: 10 }, plusTwo: 'dex', plusOne: 'con',
    armor: 'leather', weapons: { shortsword: 1, dagger: 4, shortbow: 1 }, masteries: ['shortsword', 'shortbow'],
  },
  Cleric: {
    ...blank, id: 'cleric', name: 'Hilda Stonevow', className: 'Cleric', species: 'dwarf', background: 'acolyte',
    scores: { str: 13, dex: 12, con: 14, int: 8, wis: 15, cha: 10 }, plusTwo: 'wis', plusOne: 'cha',
    armor: 'chain-shirt', shield: true, weapons: { mace: 1 },
    spells: ['sacred-flame', 'spare-the-dying', 'resistance', 'guiding-bolt', 'inflict-wounds', 'cure-wounds', 'shield-of-faith'], featSpells: ['healing-word'],
  },
  Wizard: {
    ...blank, id: 'wizard', name: 'Sylvaris Fenn', className: 'Wizard', species: 'elf', lineage: 'high', background: 'sage',
    scores: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 }, plusTwo: 'int', plusOne: 'con',
    weapons: { dagger: 2, quarterstaff: 1 },
    spells: ['fire-bolt', 'ray-of-frost', 'shocking-grasp', 'burning-hands', 'thunderwave', 'shield', 'mage-armor'],
    featSpells: ['magic-missile'],
  },
  Barbarian: {
    ...blank, id: 'barbarian', name: 'Korga Stonehide', className: 'Barbarian', species: 'goliath', lineage: 'stone', background: 'soldier',
    scores: { str: 15, dex: 14, con: 13, int: 8, wis: 12, cha: 10 }, plusTwo: 'str', plusOne: 'con',
    weapons: { greataxe: 1, handaxe: 4 }, masteries: ['greataxe', 'handaxe'],
  },
  Paladin: {
    ...blank, id: 'paladin', name: 'Vaskar Goldenscale', className: 'Paladin', species: 'dragonborn', lineage: 'gold', background: 'soldier',
    scores: { str: 15, dex: 10, con: 13, int: 8, wis: 12, cha: 14 }, plusTwo: 'str', plusOne: 'con',
    style: 'defense', armor: 'chain-mail', shield: true, weapons: { longsword: 1, javelin: 6 }, masteries: ['longsword', 'javelin'],
    spells: ['searing-smite', 'heroism'],
  },
}

export const CHARACTERS: Character[] = CLASS_NAMES.map((c) => makeCharacter(PRESETS[c]))

// ---- reading saved characters ----

/** Read a build from a file or storage, trusting nothing. Throws if it isn't one. */
export function readBuild(data: unknown): Build {
  if (typeof data !== 'object' || data === null) throw new Error('That isn’t a character.')
  const d = data as Record<string, unknown>
  const text = (key: string, known: object): string => {
    const v = d[key]
    if (typeof v !== 'string' || !Object.hasOwn(known, v)) throw new Error(`Unknown ${key}: ${String(v)}`)
    return v
  }
  const maybe = (key: string, known: object): string | null => (d[key] == null ? null : text(key, known))
  const ids = (key: string, known: readonly { id: string }[]): string[] => {
    const v = d[key] ?? []
    if (!Array.isArray(v)) throw new Error(`Bad ${key}.`)
    for (const id of v) if (!known.some((k) => k.id === id)) throw new Error(`Unknown ${key}: ${String(id)}`)
    return [...new Set(v as string[])]
  }
  const abilities = Object.fromEntries(ABILITIES.map((a) => [a, 1]))
  const scores = (d.scores ?? {}) as Record<string, unknown>
  const weapons: Record<string, number> = {}
  for (const [id, n] of Object.entries((d.weapons ?? {}) as Record<string, unknown>)) {
    if (!WEAPONS.some((w) => w.id === id) || !Number.isInteger(n) || (n as number) < 0) throw new Error(`Bad weapon: ${id}`)
    if ((n as number) > 0) weapons[id] = n as number
  }
  if (typeof d.id !== 'string' || typeof d.name !== 'string') throw new Error('The character has no name.')
  const armor = d.armor == null ? null : String(d.armor)
  if (armor && !ARMOR.some((a) => a.id === armor)) throw new Error(`Unknown armor: ${armor}`)
  const build: Build = {
    id: d.id, name: d.name.slice(0, MAX_NAME),
    className: text('className', CLASSES) as ClassName,
    species: text('species', SPECIES),
    lineage: null,
    background: text('background', BACKGROUNDS),
    scores: Object.fromEntries(ABILITIES.map((a) => [a, Number(scores[a])])) as Record<Ability, number>,
    plusTwo: maybe('plusTwo', abilities) as Ability | null,
    plusOne: maybe('plusOne', abilities) as Ability | null,
    style: maybe('style', STYLES) as StyleId | null,
    armor, shield: d.shield === true, weapons,
    masteries: ids('masteries', WEAPONS),
    spells: ids('spells', SPELLS), featSpells: ids('featSpells', SPELLS), humanSpells: ids('humanSpells', SPELLS),
    humanFeat: maybe('humanFeat', FEATS) as FeatId | null,
    elfCantrip: maybe('elfCantrip', Object.fromEntries(SPELLS.map((x) => [x.id, 1]))),
  }
  const lineages = SPECIES[build.species].lineages
  if (lineages) build.lineage = maybe('lineage', lineages)
  const wrong = problems(build)
  if (wrong.length) throw new Error(wrong[0])
  return build
}
