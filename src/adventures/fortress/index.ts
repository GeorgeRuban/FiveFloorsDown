/** The Olde Island Fortress, set out for a party. Under CC BY-SA 4.0: see LICENSE.md here. */
import type { NewFloor, NewMonster } from '../../engine/floor'
import { type Floor, HEIGHT, type Item, type Lock, type Loot as Found, type Point, type Tile, WIDTH, apart, at } from '../../engine/grid'
import { random } from '../../engine/rng'
import { AREAS, KEYS, LOCKED, type Loot, PITS, TOMB } from './areas'
import { MAPS } from './maps'

/** How much of what the original has a party of each size meets, set by watching the computer play until about two in three won. */
const SHARE = [0.2, 0.34, 0.48, 0.62]

const TILES: Record<string, Tile> = { '#': 'wall', '+': 'door', $: 'secret', '%': 'locked', '@': 'up', '<': 'up' }

const keyTo = (opens: string): Found => ({ kind: 'key', opens, name: KEYS[opens] })

/** A level, for a party of some size that came down one of the stairs. */
export function makeLevel(depth: number, size: number, stairs = 0): NewFloor {
  const rows = MAPS[depth - 1]
  const tiles = new Array<Tile>(WIDTH * HEIGHT).fill('wall')
  const areas = new Map<string, Point[]>()
  const links: Record<number, string> = {}
  let start: Point = { x: 0, y: 0 }
  // The game counts stairs from the top of the map; the map numbers them.
  const taken = depth > 1 ? MAPS[depth - 2].join('').replace(/[^12]/g, '')[stairs] : '@'
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const between = ch === '1' || ch === '2'
    tiles[at(x, y)] = between ? (depth < MAPS.length ? 'down' : 'up') : TILES[ch] ?? 'floor'
    if (between) links[at(x, y)] = ch
    if (ch === taken) start = { x, y }
    if (/[a-z]/i.test(ch)) areas.set(ch, [...(areas.get(ch) ?? []), { x, y }])
  }))
  const level = AREAS[depth - 1]
  const groupOf = (letter: string) => level.findIndex((a) => a.letter === letter)
  const lockOf = ([pick, force]: [number, number], key?: string, wakes?: string): Lock =>
    ({ pick, force, ...(key && { key }), ...(wakes && { wakes: groupOf(wakes) }) })
  const floor: Floor = {
    depth, tiles, seen: tiles.map(() => false), items: [], start, size: { w: rows[0].length, h: rows.length }, links,
    doors: Object.fromEntries(LOCKED[depth - 1].map((d) => [at(d.x, d.y), { ...lockOf(d.lock, d.key), name: d.name }])),
    pits: depth === 1 ? PITS.map((p) => ({ ...p, found: false })) : [],
    rooms: level.map((a) => ({ name: a.name, text: a.text, ...(a.who && { who: a.who }), squares: areas.get(a.letter)!.map((p) => at(p.x, p.y)), entered: false })),
  }

  const monsters: NewMonster[] = []
  const share = (n: number) => Math.max(1, Math.round(n * SHARE[size - 1]))
  /** A party's share of some treasure. */
  const found = (loot: Loot): Found[] => {
    const out: Found[] = []
    if (loot.gold) out.push({ kind: 'gold', amount: Math.max(1, Math.round((loot.gold * size) / 4)) })
    for (const [kind, n] of [['potion', loot.potions], ['greater', loot.greater], ['armor', loot.armor], ['weapon', loot.weapons]] as const) {
      if (n) for (let i = 0; i < Math.max(1, Math.round((n * size) / 4)); i++) out.push({ kind })
    }
    return out
  }
  level.forEach((area, group) => {
    const free = [...areas.get(area.letter)!]
    const spot = (near?: Point): Point => {
      let i = Math.floor(random() * free.length)
      // Keep a group together, rather than all over a long hall.
      if (near) for (let n = 0; n < 40 && apart(free[i], near) > 4; n++) i = Math.floor(random() * free.length)
      return free.splice(i, 1)[0]
    }
    const [kind, count] = area.monsters ?? ['', 0]
    if (count) {
      const first = spot()
      for (let i = 0; i < share(count) && (i === 0 || free.length); i++) {
        monsters.push({
          kind, group, last: area.letter === TOMB, stays: area.stays, lurks: area.lurks, ...(i === 0 && area.key && { holds: keyTo(area.key) }),
          ...(i ? spot(first) : first),
        })
      }
    }
    const place = (item: Found | Omit<Extract<Item, { kind: 'chest' }>, 'x' | 'y'>) => {
      if (free.length) floor.items.push({ ...item, ...spot(), ...(area.hidden && { hidden: true }) })
    }
    if (area.key && !count) place(keyTo(area.key))
    for (const c of area.chests ?? []) {
      place({ kind: 'chest', name: c.name, holds: found(c), ...(c.lock && { lock: lockOf(c.lock, c.key, c.wakes) }), ...(c.trapped && { trapped: true }) })
    }
    found(area).forEach(place)
  })
  return { floor, monsters }
}
