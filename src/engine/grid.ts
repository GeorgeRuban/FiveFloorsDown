/** The squares everyone stands on, and what can be seen and reached from them. */

/** Every floor is drawn on a sheet this big, most of them on only the top left of it. */
export const WIDTH = 80
export const HEIGHT = 56
/** How far anyone sees, in squares: 60 feet. */
export const SIGHT = 12

export interface Point {
  x: number
  y: number
}

export type Tile = 'wall' | 'floor' | 'door' | 'open' | 'down' | 'up'
  /** Looks like wall until it's found. */
  | 'secret'
  | 'locked'

/** What keeps a door or a chest shut. */
export interface Lock {
  /** Difficulty Classes to pick it and to force it. */
  pick: number
  force: number
  /** Which key opens it. */
  key?: string
  /** The group of monsters that comes if it's forced. */
  wakes?: number
  /** The party has been up to it. */
  tried?: boolean
}

export type Loot =
  | { kind: 'gold'; amount: number }
  | { kind: 'potion' | 'greater' }
  /** Something better than the party has, worked out when it's found. */
  | { kind: 'armor' | 'weapon' }
  | { kind: 'key'; opens: string; name: string }

export type Item = Point & (Loot | { kind: 'chest'; name: string; holds: Loot[]; lock?: Lock; trapped?: boolean }) & {
  /** Not to be seen until someone searches. */
  hidden?: boolean
}

/** Trapdoors 10 feet square, by their top left corners, and where on the floor below they lead. */
export interface Pit extends Point {
  to: Point
  found: boolean
  /** Gaping, until the fight is over and someone can wedge it shut. */
  open?: boolean
}

export interface Room {
  name: string
  text: string
  /** More to say while the group of monsters with this room's number has anyone left. */
  who?: string
  squares: number[]
  entered: boolean
}

export interface Floor {
  depth: number
  tiles: Tile[]
  /** Squares the party has seen. */
  seen: boolean[]
  items: Item[]
  start: Point
  /** How much of the sheet it takes up, if not all. */
  size?: { w: number; h: number }
  /** Locks on doors, by index. */
  doors?: Record<number, Lock & { name: string }>
  pits?: Pit[]
  /** Rooms with something to say about them. */
  rooms?: Room[]
  /** Marks for stairs, by index: those with the same mark on two floors are the same stairs. */
  links?: Record<number, string>
}

export const at = (x: number, y: number): number => y * WIDTH + x
export const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT
export const pointOf = (i: number): Point => ({ x: i % WIDTH, y: Math.floor(i / WIDTH) })
/** Distance in squares; a diagonal counts as one. */
export const apart = (a: Point, b: Point): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
export const NEIGHBORS: readonly (readonly [number, number])[] = [
  [0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1],
]

/** Whether a tile is, or looks, as solid as rock. */
export const solid = (tile: Tile): boolean => tile === 'wall' || tile === 'secret'
export const walkable = (f: Floor, x: number, y: number): boolean => inside(x, y) && !solid(f.tiles[at(x, y)]) && f.tiles[at(x, y)] !== 'locked'
const opaque = (f: Floor, x: number, y: number): boolean => {
  const tile = f.tiles[at(x, y)]
  return solid(tile) || tile === 'door' || tile === 'locked'
}

export const onPit = (pit: Pit, { x, y }: Point): boolean => x >= pit.x && x < pit.x + 2 && y >= pit.y && y < pit.y + 2
/** Whether there's an open hole in the floor here. */
export const isHole = (f: Floor, p: Point): boolean => !!f.pits?.some((pit) => pit.open && onPit(pit, p))

/** Whether one step is possible: diagonals can't cut the corner of a wall, and only some can go `over` holes. */
export function canStep(f: Floor, from: Point, dx: number, dy: number, over = false): boolean {
  if (!walkable(f, from.x + dx, from.y + dy)) return false
  if (!over && f.pits?.length && isHole(f, { x: from.x + dx, y: from.y + dy })) return false
  return !dx || !dy || (walkable(f, from.x + dx, from.y) && walkable(f, from.x, from.y + dy))
}

/** The squares between two points, in a straight line. */
export function between(a: Point, b: Point): Point[] {
  const n = apart(a, b)
  const out: Point[] = []
  for (let i = 1; i < n; i++) {
    out.push({ x: Math.round(a.x + ((b.x - a.x) * i) / n), y: Math.round(a.y + ((b.y - a.y) * i) / n) })
  }
  return out
}

// The same squares as between(), without listing them: this is called a lot.
function openLine(f: Floor, a: Point, b: Point): boolean {
  const n = apart(a, b)
  for (let i = 1; i < n; i++) {
    if (opaque(f, Math.round(a.x + ((b.x - a.x) * i) / n), Math.round(a.y + ((b.y - a.y) * i) / n))) return false
  }
  return true
}

/** Whether there's a clear line between two points. Works the same both ways. */
export function clearLine(f: Floor, a: Point, b: Point): boolean {
  return openLine(f, a, b) || openLine(f, b, a)
}

export const canSee = (f: Floor, a: Point, b: Point): boolean => apart(a, b) <= SIGHT && clearLine(f, a, b)

/** Everything visible from a point, by index. Walls beside visible floor are visible. */
export function visibleFrom(f: Floor, p: Point): Set<number> {
  const out = new Set<number>()
  const floors: Point[] = []
  for (let y = p.y - SIGHT; y <= p.y + SIGHT; y++) {
    for (let x = p.x - SIGHT; x <= p.x + SIGHT; x++) {
      if (!walkable(f, x, y) || !clearLine(f, p, { x, y })) continue
      out.add(at(x, y))
      if (f.tiles[at(x, y)] !== 'door') floors.push({ x, y })
    }
  }
  for (const { x, y } of floors) {
    for (const [dx, dy] of NEIGHBORS) if (inside(x + dx, y + dy)) out.add(at(x + dx, y + dy))
  }
  return out
}

/** Steps from a point to everywhere that can be reached, by index. */
export function stepsFrom(f: Floor, from: Point): Map<number, number> {
  const steps = new Map([[at(from.x, from.y), 0]])
  const queue = [from]
  for (const p of queue) {
    for (const [dx, dy] of NEIGHBORS) {
      const i = at(p.x + dx, p.y + dy)
      if (steps.has(i) || !canStep(f, p, dx, dy)) continue
      steps.set(i, steps.get(at(p.x, p.y))! + 1)
      queue.push({ x: p.x + dx, y: p.y + dy })
    }
  }
  return steps
}

/** A floor as those who live there know it, with every door open to them. */
export const asKnown = (f: Floor): Floor => ({ ...f, tiles: f.tiles.map((t) => (t === 'secret' || t === 'locked' ? 'door' : t)) })

/** The squares of a shortest walk, from just after one point up to another, or null if there's no way. */
export function walkBetween(f: Floor, from: Point, to: Point): Point[] | null {
  const steps = stepsFrom(f, to)
  let n = steps.get(at(from.x, from.y))
  if (n === undefined) return null
  const out: Point[] = []
  for (let p = from; n > 0; n--) {
    const [dx, dy] = NEIGHBORS.find(([x, y]) => steps.get(at(p.x + x, p.y + y)) === n! - 1 && canStep(f, p, x, y))!
    p = { x: p.x + dx, y: p.y + dy }
    out.push(p)
  }
  return out
}
