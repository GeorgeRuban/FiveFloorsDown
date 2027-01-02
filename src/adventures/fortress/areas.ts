/**
 * What's in each area of the Olde Island Fortress, before it's cut down to suit the party. Adapted from Morgansfort: The Western Lands
 * Campaign, by Chris Gonnerman and contributors, and like it under CC BY-SA 4.0: see LICENSE.md here.
 */
export interface Loot {
  /** Gold pieces: a tenth of what the original has, since there's less to spend it on. */
  gold?: number
  /** The original has only two Potions of Healing, in the fourth cell; the others were added. */
  potions?: number
  greater?: number
  armor?: number
  weapons?: number
}

export interface Chest extends Loot {
  name: string
  /** The Difficulty Class to pick its lock and to force it. Without one, it isn't locked. */
  lock?: [number, number]
  /** Which key opens it. */
  key?: string
  /** The area whose monsters come if it's forced. */
  wakes?: string
  trapped?: boolean
}

export interface Area extends Loot {
  /** Its letter on the map. */
  letter: string
  name: string
  /** What the party finds on coming in. */
  text: string
  /** And about its monsters, for as long as there are any. */
  who?: string
  /** A kind from monsters.ts, and how many. */
  monsters?: [string, number]
  /** Who lives here in the original, where another monster stands in. */
  instead?: string
  /** Whether they never leave this area. */
  stays?: boolean
  /** Whether they lie in wait. */
  lurks?: boolean
  /** The key that the biggest of them carries, or that lies here if nobody does. */
  key?: string
  /** Whether what's lying here takes searching to find. */
  hidden?: boolean
  chests?: Chest[]
}

/** What each key is called. */
export const KEYS: Record<string, string> = { cell: 'rusty cell key', alcove: 'small brass key', gnolls: 'greasy iron key' }

export const AREAS: Area[][] = [[
  { letter: 'a', name: 'Entrance', text: 'An eight-sided room, empty. Many feet have worn a track across the dust, from the stairs to the western passage.' },
  { letter: 'b', name: 'Wolf Lair', text: 'Gnawed bones and tufts of fur, scraped together into beds. The place reeks of animals. Something might be under all this mess.', monsters: ['wolf', 6], gold: 5, hidden: true },
  { letter: 'c', name: 'Stirge Nests', text: 'Five nests of dried mud cling high on the north wall. The floor below is thick with dung, and who knows what else.', who: 'The nests are mewling.', monsters: ['stirge', 5], gold: 60, hidden: true },
  { letter: 'd', name: 'Cells', text: 'Six cells line this passage. One of the iron doors has been torn off and lies twisted on the floor. The cells hold moldy straw, chains and an old food dish.', gold: 10, key: 'cell' },
  { letter: 'D', name: 'Fourth Cell', text: 'It smells of death. Bones of every age are heaped against the far wall.', monsters: ['spider', 1], instead: 'Giant crab spider', lurks: true, potions: 1 },
  { letter: 'E', name: 'Fifth Cell', text: 'A damp barrel of stagnant water stands in the corner, with something at the bottom.', armor: 1 },
  { letter: 'e', name: 'Torture Room', text: 'A rack, a brazier and an iron maiden, all rust and rot. Whips and pincers still hang on the walls.', who: 'Something rustles faintly.', monsters: ['snake', 1], instead: 'Spitting cobra', lurks: true, potions: 2 },
  { letter: 'f', name: 'Goblin Hideout', text: 'Someone has camped here, and not for long.', who: 'Goblin scouts are holed up, cut off from the rest of their band by the kobolds, and in a foul mood.', monsters: ['goblin', 4] },
  { letter: 'g', name: 'Secret Hallway', text: 'A short, dark passage. Footprints crowd around a sturdy wooden chest.', chests: [{ name: 'sturdy chest', lock: [15, 20], key: 'alcove', gold: 16 }] },
  { letter: 'h', name: 'Rogue Orcs', text: 'A hideout, littered with other people’s belongings.', who: 'Orcs are lying low here, robbing the rest of the dungeon while goblins and kobolds fight over it.', monsters: ['orc', 5], gold: 120 },
  { letter: 'i', name: 'Goblin Lair', text: 'A squalid camp of rags and scraps, around a cold fire.', who: 'The other half of the goblin band lives here. The biggest has a key on a string and no idea what it opens.', monsters: ['goblin', 4], key: 'alcove' },
  { letter: 'j', name: 'Grand Hall', text: 'Carved columns march down a hall paved with marble. In the middle, a broken statue still grips a great spear, point down, over a large wooden chest.', chests: [{ name: 'large chest', trapped: true, gold: 30 }] },
  { letter: 'k', name: 'Secret Room', text: 'Dust and cobwebs. Rotten sacks in the corner have spilled green and black coins across the floor.', gold: 4, potions: 1 },
  { letter: 'l', name: 'Meeting Room', text: 'A long table and ornate chairs, falling apart. Pale patches on the walls show where pictures hung.' },
  { letter: 'm', name: 'Storage Room', text: 'Desks, benches, rolled tapestries and ruined paintings are piled in the middle, under fine dust. It would take a search to find anything worth having.', gold: 90, hidden: true },
  // The original has 29, of a weaker kind.
  { letter: 'n', name: 'Kobold Lair', text: 'Heaps of furs and filthy stolen clothes cover the floor.', who: 'A whole clan of kobolds lives here.', monsters: ['kobold', 12], gold: 75, potions: 1 },
  { letter: 'o', name: 'The Hive', text: 'A huge lattice of wax cells covers the walls.', who: 'The humming rises to an angry buzz.', monsters: ['wasp', 3], instead: 'Giant bees' },
  { letter: 'p', name: 'Rabbit Hole', text: 'Another wolf den, littered with bones. Beyond a warped door, steps climb to a cave mouth hidden by undergrowth.', monsters: ['wolf', 5], gold: 12 },
], [
  { letter: 'q', name: 'The Pits', text: 'Damp slime covers the floor of this dark place, and the smell is foul. Every pit above drops to here.', who: 'Somewhere, something pulls free of the muck with a wet sound.', monsters: ['ooze', 1], instead: 'Gray jelly', stays: true },
  { letter: 'r', name: 'Observation Room', text: 'A rough bench, a crate of torches, and a stone door with a barred window that looks out over the pits.', potions: 2 },
  { letter: 's', name: 'Secret Passage', text: 'Thick dust, lately disturbed by something big. The flagstones are scratched and scraped.', monsters: ['beetle', 4] },
  { letter: 't', name: 'Outer Hallway', text: 'A bare, unlit passage, scoured strangely clean.', monsters: ['ooze', 1], instead: 'Gray jelly', stays: true },
  { letter: 'u', name: 'Large Hall', text: 'Cold braziers line this long hall, and statues of lizard folk stare from the soot. Dung and gnawed bones are everywhere.', who: 'With a screech, big shapes lurch out of the shadows.', monsters: ['ape', 4], instead: 'Carnivorous apes' },
  { letter: 'v', name: 'Crossroads', text: 'Doors on every side.', who: 'Hobgoblins are exploring here, and weren’t expecting company.', monsters: ['hobgoblin', 6] },
  { letter: 'w', name: 'Secret Room', text: 'Bare, but for a chest on a rickety wooden platform.', potions: 1, chests: [{ name: 'flimsy chest', lock: [15, 10], gold: 18 }] },
  { letter: 'x', name: 'Gnoll Lair', text: 'It stinks of musk and rotten meat. There’s something under the pile of rags in the middle.', who: 'Gnolls are sleeping off a long night on it.', monsters: ['gnoll', 5], key: 'gnolls', chests: [{ name: 'small chest', lock: [15, 15], key: 'gnolls', gold: 63 }] },
  { letter: 'y', name: 'Weapon Room', text: 'Swords, axes and pole arms lie about in heaps, all rusted beyond use. A battered cabinet is chained shut, and a chest looks locked too. Breaking them open would be loud.', chests: [
    { name: 'chained cabinet', lock: [20, 15], wakes: 'z', armor: 1, weapons: 1 },
    { name: 'old chest', lock: [15, 15], wakes: 'z', weapons: 1, greater: 1 },
  ] },
  // The original has 5, but the hiding places hold no more.
  { letter: 'z', name: 'Hiding Place', text: 'A cramped hole with a peephole onto the passage. Scraps of burial cloth litter the floor.', monsters: ['ghoul', 4], lurks: true },
  { letter: 'A', name: 'Mural Room', text: 'Painted men and women in barbaric dress bow and kneel on every wall, all toward the way west. A stone basin of dust and ash stands in the middle.' },
  { letter: 'B', name: 'The Tomb', text: 'Beyond the bronze doors, a stone sarcophagus rests on a platform, among the bones of eleven warriors. A great battle fades on the walls.', who: 'The bones begin to stir.', monsters: ['skeleton', 11] },
]]
/** Clearing this area wins. */
export const TOMB = 'B'

/** Locked doors, by level and where they are: what they're called, the lock as for a chest, and any key. */
export const LOCKED: { x: number; y: number; name: string; lock: [number, number]; key?: string }[][] = [
  [{ x: 35, y: 35, name: 'cell door', lock: [15, 20], key: 'cell' }],
  [{ x: 30, y: 21, name: 'stone door', lock: [15, 15] }, { x: 7, y: 43, name: 'bronze doors', lock: [20, 20] }],
]

/** The pits on the first level, each 10 feet square, by their top left corners, and where on the second they lead. */
export const PITS = [
  { x: 39, y: 29, to: { x: 22, y: 23 } },
  { x: 47, y: 35, to: { x: 29, y: 29 } },
  { x: 57, y: 29, to: { x: 39, y: 23 } },
]
