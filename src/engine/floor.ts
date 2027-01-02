/** The dungeon: its floors, and what lives there. */
import Digger from 'rot-js/lib/map/digger.js'
import RNG from 'rot-js/lib/rng.js'
import { type Floor, HEIGHT, type Loot, type Point, type Tile, WIDTH, at, stepsFrom, walkable } from './grid'
import { MONSTERS } from './monsters'
import { random } from './rng'

export const FLOORS = 5
/** How big these floors are, in squares. */
export const SIZE = { w: 46, h: 30 }

// ---- making a floor ----

/** Groups of monsters for each floor. */
const ENCOUNTERS: string[][][] = [
  [['rat', 'rat'], ['rat', 'rat', 'rat'], ['kobold'], ['minion'], ['kobold', 'rat'], ['minion', 'rat']],
  [['skeleton'], ['zombie'], ['wolf'], ['goblin'], ['centipede'], ['minion', 'kobold'], ['rat', 'rat', 'rat', 'rat']],
  [['skeleton', 'skeleton'], ['zombie', 'rat', 'rat'], ['wolf'], ['hobgoblin'], ['goblin', 'minion'], ['kobold', 'kobold'], ['centipede', 'rat']],
  [['ghoul'], ['hobgoblin', 'minion'], ['wolf', 'wolf'], ['skeleton', 'skeleton'], ['zombie', 'zombie'], ['goblin', 'goblin'], ['kobold', 'kobold', 'kobold']],
  [['ghoul'], ['hobgoblin', 'goblin'], ['skeleton', 'skeleton', 'zombie'], ['wolf', 'wolf']],
]
/** Rooms with monsters on each floor. */
const GROUPS = [6, 6, 6, 5, 2]
/** Who holds the last floor, against a party of each size. */
const BOSSES = [
  ['ogre'],
  ['ogre', 'hobgoblin', 'goblin'],
  ['ogre', 'ogre', 'hobgoblin'],
  ['ogre', 'ogre', 'hobgoblin', 'hobgoblin', 'hobgoblin'],
]

export interface NewMonster extends Point {
  kind: string
  group: number
  /** Whether killing it, and any others like this, wins. */
  last?: boolean
  /** Whether it never leaves its room. */
  stays?: boolean
  /** Whether it lies in wait. */
  lurks?: boolean
  /** What it carries, besides any coins. */
  holds?: Loot
}

export interface NewFloor {
  floor: Floor
  monsters: NewMonster[]
}

const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]

function shuffled<T>(from: readonly T[]): T[] {
  const out = [...from]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const worth = (kinds: string[]): number => kinds.reduce((sum, k) => sum + MONSTERS[k].xp, 0)

/** A party can do more than the same heroes one by one, so each of them can take more. */
const TEAMWORK = 1.3

/** Monsters for a room: for a bigger party, in keeping with what a lone hero would meet. */
function encounter(depth: number, kinds: string[], size: number): string[] {
  if (size === 1) return kinds
  const from = [...ENCOUNTERS[depth - 1], ...(ENCOUNTERS[depth] ?? [])]
  const out: string[] = []
  for (let left = worth(kinds) * size * TEAMWORK; ;) {
    const fits = from.filter((e) => worth(e) <= left && out.length + e.length <= size * 2)
    if (!fits.length) return out.length ? out : kinds
    const more = pick(fits)
    out.push(...more)
    left -= worth(more)
  }
}

interface Room {
  middle: Point
  squares: Point[]
}

/** A new floor, for a party of some size. */
export function makeFloor(depth: number, size = 1): NewFloor {
  for (;;) {
    RNG.setSeed(1 + Math.floor(random() * 2 ** 31))
    // A crowd needs room to fight.
    const shape = size > 2 ? { roomWidth: [6, 11] as [number, number], roomHeight: [5, 8] as [number, number] } : { roomWidth: [4, 9] as [number, number], roomHeight: [3, 7] as [number, number] }
    const digger = new Digger(SIZE.w, SIZE.h, { dugPercentage: size > 2 ? 0.42 : 0.36, corridorLength: [2, 7], ...shape })
    const tiles: Tile[] = new Array<Tile>(WIDTH * HEIGHT).fill('wall')
    digger.create((x, y, wall) => {
      if (!wall) tiles[at(x, y)] = 'floor'
    })
    const floor: Floor = { depth, tiles, seen: new Array<boolean>(WIDTH * HEIGHT).fill(false), items: [], start: { x: 0, y: 0 }, size: SIZE }
    const rooms: Room[] = digger.getRooms().map((r) => {
      const squares: Point[] = []
      for (let y = r.getTop(); y <= r.getBottom(); y++) for (let x = r.getLeft(); x <= r.getRight(); x++) squares.push({ x, y })
      r.getDoors((x, y) => {
        // Only a gap in a wall can hold a door.
        const solid = (dx: number, dy: number) => !walkable(floor, x + dx, y + dy)
        if ((solid(-1, 0) && solid(1, 0) && !solid(0, -1) && !solid(0, 1)) || (solid(0, -1) && solid(0, 1) && !solid(-1, 0) && !solid(1, 0))) {
          if (random() < 0.8) tiles[at(x, y)] = 'door'
        }
      })
      const [cx, cy] = r.getCenter()
      return { middle: { x: cx, y: cy }, squares }
    })
    if (rooms.length < 8) continue

    const first = rooms[0]
    floor.start = first.middle
    const steps = stepsFrom(floor, floor.start)
    if (rooms.some((r) => !steps.has(at(r.middle.x, r.middle.y)))) continue
    const far = (r: Room) => steps.get(at(r.middle.x, r.middle.y))!
    const last = rooms.reduce((a, b) => (far(b) > far(a) ? b : a))
    tiles[at(floor.start.x, floor.start.y)] = 'up'
    const boss = depth === FLOORS
    if (!boss) tiles[at(last.middle.x, last.middle.y)] = 'down'

    // Monsters, one group to a room, and none near the start.
    const monsters: NewMonster[] = []
    const taken = new Set<number>([at(floor.start.x, floor.start.y), at(last.middle.x, last.middle.y)])
    const spot = (room: Room): Point => {
      const free = room.squares.filter((p) => !taken.has(at(p.x, p.y)))
      const p = pick(free)
      taken.add(at(p.x, p.y))
      return p
    }
    const lairs = shuffled(rooms.filter((r) => r !== first && r !== last && far(r) > 6))
    const guarded = [...(boss ? [last] : []), ...lairs.slice(0, GROUPS[depth - 1])]
    let kinds: string[][] = []
    guarded.forEach((room, group) => {
      if (kinds.length === 0) kinds = shuffled(ENCOUNTERS[depth - 1])
      const names = boss && group === 0 ? BOSSES[size - 1] : encounter(depth, kinds.pop()!, size)
      names.forEach((kind, i) => {
        const p = boss && group === 0 && i === 0 ? last.middle : spot(room)
        monsters.push({ kind, group, last: kind === 'ogre', x: p.x, y: p.y })
      })
    })

    // Things to find, most of them guarded.
    const place = (item: { kind: 'gold'; amount: number } | { kind: 'potion' | 'greater' | 'armor' | 'weapon' }) => {
      const roomy = (r: Room) => r.squares.some((p) => !taken.has(at(p.x, p.y)))
      const room = random() < 0.75 && lairs.some(roomy) ? pick(lairs.filter(roomy)) : pick(rooms.slice(1).filter(roomy))
      floor.items.push({ ...item, ...spot(room) })
    }
    for (let i = 0; i < 3; i++) place({ kind: 'gold', amount: Math.ceil((5 + random() * 10) * depth * size) })
    for (let i = 0; i <= size; i++) place({ kind: 'potion' })
    if (depth >= 4) for (let i = 0; i < size; i += 2) place({ kind: 'greater' })
    for (let i = 0; i < size; i++) {
      if (depth >= 2) place({ kind: depth % 2 ? 'armor' : 'weapon' })
    }
    return { floor, monsters }
  }
}
