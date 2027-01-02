/** The places a party can go. */
import { makeLevel } from '../adventures/fortress'
import { FLOORS, type NewFloor, makeFloor } from './floor'

export interface Adventure {
  id: string
  name: string
  /** What to expect, for whoever is choosing. */
  about: string
  floors: number
  /** Somewhere near enough to go back to for a Long Rest and potions. Without one, a peddler works the stairs. */
  town?: string
  /** `stairs` counts the ways down from the floor above, for telling which one the party took. */
  make: (depth: number, size: number, stairs: number) => NewFloor
  /** What wins on the last floor, for one hero or several. */
  goal: (alone: boolean) => string
  won: string
}

const LIST: Adventure[] = [
  {
    id: 'floors', name: 'Five Floors Down', floors: FLOORS,
    about: `A dungeon that is different every time. Ogres rule floor ${FLOORS}.`,
    make: makeFloor,
    goal: (alone) => (alone ? 'An ogre rules this floor. Kill it to win.' : 'Ogres rule this floor. Kill every one to win.'),
    won: 'The last floor is yours',
  },
  {
    id: 'fortress', name: 'The Olde Island Fortress', floors: 2, town: 'Morgansfort',
    about: 'A ruin with two big levels, always laid out the same. Goblins and kobolds fight over the upper one; an old tomb lies at the end of the lower.',
    make: makeLevel,
    goal: () => 'Find the tomb in the southwest, and lay everything in it to rest to win.',
    won: 'The tomb is quiet at last',
  },
]

export const ADVENTURES: Record<string, Adventure> = Object.fromEntries(LIST.map((a) => [a.id, a]))
