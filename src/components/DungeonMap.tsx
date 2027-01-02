import { useEffect, useRef, useState } from 'react'
import { type Session, numberOf } from '../app/session'
import type { Actor } from '../engine/actor'
import { type Game, groupName } from '../engine/game'
import { HEIGHT, type Item, type Point, type Pit, type Tile, WIDTH, apart, asKnown, at, inside, solid, visibleFrom, walkBetween } from '../engine/grid'
import { type Effect, drawEffect, flightOf, timeOf } from './effects'
import { ICON_SIZE, iconOf } from './icons'

const CELL = 28
/** Milliseconds for a token to slide to its new square. */
const SLIDE = 140
/** And for the longest walk, which has to be over before the next monster moves. */
const LONGEST = 340
/** A walk of more squares than this is shown only for its last few. */
const FAR = 24
const LAST = 7
const POP = 900
/** Between one shot or spell and the next, when several come at once. */
const VOLLEY = 130

/** The blue of old module maps, where everything unknown is solid ink. */
const INK = '#2b6c9f'
const LINE = '#a9cbe1'
const FLOOR = '#fbfdfe'
const DIM = '#cfe1ed'
const DARK = '#173b57'
const RED = '#b3282d'

interface Token {
  id: number
  path: Path2D
  /** Tells it from others of its kind. */
  mark: string
  from: Point
  to: Point
  /** The squares to pass through on the way, ending where it's going. */
  way: Point[]
  since: number
}

export default function DungeonMap({ session }: { session: Session }) {
  const game = session.game!
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const tokens = useRef(new Map<number, Token>())
  const pops = useRef({ last: game.events.at(-1)?.id ?? 0, list: [] as { at: Point; text: string; kind: string; since: number }[] })
  const effects = useRef<{ list: Effect[]; fallen: { token: Token; until: number }[] }>({ list: [], fallen: [] })
  const [size, setSize] = useState({ w: 640, h: 420 })
  const [hover, setHover] = useState<Point | null>(null)
  const depth = useRef(game.depth)

  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ w: Math.floor(width), h: Math.floor(height) })
    })
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])

  // Draw after every change, and keep drawing while anything is moving.
  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const scale = devicePixelRatio || 1
    el.width = size.w * scale
    el.height = size.h * scale
    const now = performance.now()
    if (depth.current !== game.depth) {
      depth.current = game.depth
      tokens.current.clear()
      pops.current.list = []
      effects.current = { list: [], fallen: [] }
    }
    const known = tokens.current
    const present = [...game.living, ...game.alive]
    // One after another, each with its words when it gets there.
    const fresh = game.events.filter((e) => e.id > pops.current.last)
    const arrives = new Map<number, number>()
    let next = now
    for (const e of fresh) {
      if (e.flash) {
        effects.current.list.push({ flash: e.flash, since: next })
        arrives.set(e.id, next + flightOf(e.flash))
        next += VOLLEY
      }
    }
    const landed = Math.max(0, ...arrives.values())
    for (const [id, token] of [...known]) {
      if (present.some((a) => a.id === id)) continue
      known.delete(id)
      // Whoever dies stays up until what killed them arrives.
      if (landed) effects.current.fallen.push({ token, until: landed })
    }
    const leapt = fresh.some((e) => e.means === 'teleport')
    for (const a of present) {
      const t = known.get(a.id)
      if (!t) known.set(a.id, { id: a.id, path: new Path2D(iconOf(a)), mark: a.kind ? numberOf(game, a) : initialOf(game, a), from: a, to: { x: a.x, y: a.y }, way: [], since: 0 })
      else if (t.to.x !== a.x || t.to.y !== a.y) {
        const way = still || leapt ? null : walkBetween(asKnown(game.floor), t.to, a)
        // Whoever comes from far off is seen for the last of the way.
        const late = way && way.length > FAR ? way.length - LAST : 0
        t.from = !way ? a : late ? way[late - 1] : place(t, now)
        t.way = way?.slice(late) ?? []
        t.to = { x: a.x, y: a.y }
        t.since = now
      }
    }
    let arrival = now
    for (const e of fresh) {
      arrival = arrives.get(e.id) ?? arrival
      if (!e.pop) continue
      const same = pops.current.list.filter((p) => p.at.x === e.pop!.x && p.at.y === e.pop!.y && Math.abs(arrival - p.since) < 100).length
      pops.current.list.push({ at: e.pop, text: e.pop.text, kind: e.kind, since: arrival + same * 250 })
    }
    pops.current.last = game.events.at(-1)?.id ?? 0

    let frame = 0
    const paint = () => {
      const t = performance.now()
      pops.current.list = pops.current.list.filter((p) => t - p.since < POP)
      const { current: fx } = effects
      fx.list = fx.list.filter((e) => t - e.since < timeOf(e.flash))
      fx.fallen = fx.fallen.filter((f) => t < f.until)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      draw(ctx, session, size, known, pops.current.list, fx, hover, t, still)
      const busy = fx.list.length > 0 || fx.fallen.length > 0 || pops.current.list.length > 0 || [...known.values()].some((k) => t - k.since < timeFor(k))
      if (busy) frame = requestAnimationFrame(paint)
    }
    paint()
    return () => cancelAnimationFrame(frame)
  })

  const squareAt = (e: React.PointerEvent | React.MouseEvent): Point | null => {
    const rect = canvas.current!.getBoundingClientRect()
    const cam = camera(middle(game, tokens.current, performance.now()), size, game.floor.size)
    const p = { x: Math.floor((e.clientX - rect.left + cam.x) / CELL), y: Math.floor((e.clientY - rect.top + cam.y) / CELL) }
    return inside(p.x, p.y) ? p : null
  }

  const click = (e: React.MouseEvent) => {
    const p = squareAt(e)
    // In town there's nobody on the map to send anywhere.
    if (!p || !session.yours || game.inTown) return
    if (session.walking) return session.stop()
    const who = game.inSight.find((m) => m.x === p.x && m.y === p.y)
    const friend = game.living.find((h) => h.x === p.x && h.y === p.y)
    if (who) session.aim(who.id)
    else if (friend && game.living.length > 1) session.pick(friend.id)
    else session.goTo(p)
  }

  const seen = game.inSight
  const label = game.inTown ? `Map of floor ${game.depth}, as far as it’s known. The party is in ${game.adventure.town}.` : `Map of floor ${game.depth}. ${seen.length
    ? `In sight: ${seen.map((m) => `${`${m.name} ${numberOf(game, m)}`.trim()}, ${apart(m, game.hero) * 5} feet away${m.awake ? '' : ', unaware'}`).join('; ')}`
    : 'No monsters in sight'}.`

  return (
    <div className="map" ref={box}>
      <canvas
        ref={canvas} style={{ width: size.w, height: size.h }} role="img" aria-label={label}
        onClick={click}
        onPointerMove={(e) => {
          const p = e.pointerType === 'mouse' ? squareAt(e) : null
          if (p?.x !== hover?.x || p?.y !== hover?.y) setHover(p)
        }}
        onPointerLeave={() => setHover(null)}
      />
      {game.inTown && <p className="map-away">{game.living.length > 1 ? 'The party' : game.hero.name} is in {game.adventure.town}</p>}
      <p className="map-note">{hint(session, hover)}</p>
    </div>
  )
}

/** An initial for a hero, if others in the party have the same picture. */
const initialOf = (game: Game, a: Actor): string =>
  game.party.some((h) => h !== a && h.character.className === a.character.className) ? a.name.trim()[0].toUpperCase() : ''

/** What's under the pointer. */
function hint(session: Session, p: Point | null): string {
  const game = session.game!
  if (!p || !game.floor.seen[at(p.x, p.y)]) return `Floor ${game.depth}`
  const who = game.inSight.find((m) => m.x === p.x && m.y === p.y)
  if (who) {
    const feet = `${apart(who, game.hero) * 5} ft`
    return who.awake ? `${`${who.name} ${numberOf(game, who)}`.trim()}, ${who.hp}/${who.maxHp} HP, AC ${who.ac}, ${feet}` : `${groupName([who])}, unaware, ${feet}`
  }
  const friend = !game.inTown && game.living.find((h) => h.x === p.x && h.y === p.y)
  if (friend && game.party.length > 1) return `${friend.name}, ${friend.hp}/${friend.maxHp} HP, AC ${friend.ac}`
  const move = session.yours ? game.moves.get(at(p.x, p.y)) : undefined
  if (move) return `Move ${move.feet} ft${move.risky ? ', provoking an Opportunity Attack' : ''}`
  const item = game.floor.items.find((i) => i.x === p.x && i.y === p.y && !i.hidden)
  if (item?.kind === 'chest') return `${item.name[0].toUpperCase()}${item.name.slice(1)}${item.lock ? ', locked' : ''}`
  if (item?.kind === 'key') return `A ${item.name}`
  if (item) return { gold: 'Gold', potion: 'Potion of Healing', greater: 'Potion of Greater Healing', armor: 'Armor', weapon: 'A magic item' }[item.kind]
  const pit = game.floor.pits?.find((x) => x.found && p.x - x.x >= 0 && p.x - x.x < 2 && p.y - x.y >= 0 && p.y - x.y < 2)
  if (pit) return pit.open ? 'An open pit, 20 ft deep' : 'A pit, its trapdoor wedged shut'
  const lock = game.floor.tiles[at(p.x, p.y)] === 'locked' && game.floor.doors?.[at(p.x, p.y)]
  if (lock) return `${lock.name[0].toUpperCase()}${lock.name.slice(1)}, locked`
  const names: Partial<Record<Tile, string>> = { door: 'Closed door', open: 'Open door', down: 'Stairs down', up: game.adventure.town ? `Way out, to ${game.adventure.town}` : 'Stairs up, and a peddler' }
  return names[game.floor.tiles[at(p.x, p.y)]] ?? game.floor.rooms?.find((r) => r.entered && r.squares.includes(at(p.x, p.y)))?.name ?? `Floor ${game.depth}`
}

/** How long a token takes to get where it's going. */
const timeFor = (t: Token): number => Math.min(LONGEST, SLIDE + (t.way.length - 1) * 30)

function place(t: Token, now: number): Point {
  const along = Math.min(1, (now - t.since) / timeFor(t)) * t.way.length
  const n = Math.floor(along)
  if (n >= t.way.length) return t.to
  const a = n ? t.way[n - 1] : t.from
  const b = t.way[n]
  return { x: a.x + (b.x - a.x) * (along - n), y: a.y + (b.y - a.y) * (along - n) }
}

/** What to keep in the middle: the leader, or in a fight the whole party, unless someone acting is far from it. */
function middle(game: Game, tokens: Map<number, Token>, now: number): Point {
  const { hero, standing } = game
  const spot = (id: number): Point => (tokens.has(id) ? place(tokens.get(id)!, now) : game.party[id])
  const me = spot(hero.id)
  if (game.mode !== 'combat') return me
  const all = standing.map((h) => spot(h.id))
  const p = { x: all.reduce((n, a) => n + a.x, 0) / all.length, y: all.reduce((n, a) => n + a.y, 0) / all.length }
  return game.herosTurn && apart(p, me) > 5 ? me : p
}

/** The top left corner of the view, in pixels of the whole map: centred on a point, but not past the edges. */
function camera(p: Point, { w, h }: { w: number; h: number }, sheet = { w: WIDTH, h: HEIGHT }): Point {
  const along = (middle: number, view: number, whole: number) =>
    view >= whole ? (whole - view) / 2 : Math.max(0, Math.min(whole - view, middle - view / 2))
  return { x: along((p.x + 0.5) * CELL, w, sheet.w * CELL), y: along((p.y + 0.5) * CELL, h, sheet.h * CELL) }
}

function draw(
  ctx: CanvasRenderingContext2D, session: Session, size: { w: number; h: number }, tokens: Map<number, Token>,
  pops: { at: Point; text: string; kind: string; since: number }[], fx: { list: Effect[]; fallen: { token: Token }[] }, hover: Point | null, now: number, still: boolean,
): void {
  const game = session.game!
  const { floor, hero } = game
  const cam = camera(middle(game, tokens, now), size, floor.size)
  const visible = new Set(game.inTown ? [] : game.eyes.flatMap((h) => [...visibleFrom(floor, h)]))
  ctx.fillStyle = INK
  ctx.fillRect(0, 0, size.w, size.h)
  ctx.save()
  ctx.translate(-Math.round(cam.x), -Math.round(cam.y))

  const left = Math.max(0, Math.floor(cam.x / CELL))
  const top = Math.max(0, Math.floor(cam.y / CELL))
  const right = Math.min(WIDTH - 1, Math.ceil((cam.x + size.w) / CELL))
  const bottom = Math.min(HEIGHT - 1, Math.ceil((cam.y + size.h) / CELL))
  const moves = session.yours ? game.moves : new Map<number, { feet: number; risky: boolean }>()

  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const i = at(x, y)
      const tile = floor.tiles[i]
      if (!floor.seen[i] || solid(tile)) continue
      const px = x * CELL
      const py = y * CELL
      ctx.fillStyle = visible.has(i) ? FLOOR : DIM
      ctx.fillRect(px, py, CELL, CELL)
      ctx.strokeStyle = LINE
      ctx.lineWidth = 1
      ctx.strokeRect(px + 0.5, py + 0.5, CELL, CELL)
      const move = moves.get(i)
      if (move) {
        ctx.fillStyle = move.risky ? '#b3282d24' : '#e9b94955'
        ctx.fillRect(px + 1, py + 1, CELL - 1, CELL - 1)
      }
      if (tile === 'door' || tile === 'open' || tile === 'locked') drawDoor(ctx, floor.tiles, x, y, tile)
      if (tile === 'down' || tile === 'up') drawStairs(ctx, px, py, tile === 'down')
    }
  }
  for (const p of floor.pits ?? []) if (p.found) drawPit(ctx, p)
  for (const item of floor.items) if (!item.hidden && floor.seen[at(item.x, item.y)]) drawItem(ctx, item)

  if (hover && floor.seen[at(hover.x, hover.y)] && !solid(floor.tiles[at(hover.x, hover.y)])) {
    ctx.strokeStyle = DARK
    ctx.lineWidth = 2
    ctx.strokeRect(hover.x * CELL + 2, hover.y * CELL + 2, CELL - 3, CELL - 3)
  }

  const target = session.target
  for (const m of game.inSight) {
    const t = tokens.get(m.id)
    if (t) drawToken(ctx, place(t, now), t, RED, m.awake, m.hp / m.maxHp, m === target)
  }
  const many = game.party.length > 1
  for (const h of [...game.party].sort((a, b) => Number(a === hero) - Number(b === hero))) {
    const t = tokens.get(h.id)
    // The dead of earlier floors were left there.
    if (h.dead ? h.x >= 0 : game.mode === 'dead') drawGrave(ctx, h)
    // Hollow means fallen.
    else if (t && !game.inTown) drawToken(ctx, place(t, now), t, DARK, h.hp > 0, many ? h.hp / h.maxHp : 1, many && h === hero && game.herosTurn, '#2f8fd0')
  }

  for (const { token } of fx.fallen) drawToken(ctx, place(token, now), token, RED, true, 0, false)
  for (const e of fx.list) drawEffect(ctx, floor, e, now, CELL, still)

  ctx.textAlign = 'center'
  ctx.font = '700 15px system-ui, sans-serif'
  ctx.lineWidth = 4
  ctx.lineJoin = 'round'
  for (const p of pops) {
    const k = (now - p.since) / POP
    if (k < 0) continue
    const x = (p.at.x + 0.5) * CELL
    const y = p.at.y * CELL - k * 12
    ctx.globalAlpha = Math.min(1, 3 - 3 * k)
    ctx.strokeStyle = '#fff'
    ctx.strokeText(p.text, x, y)
    ctx.fillStyle = p.kind === 'heal' ? '#17552f' : p.kind === 'hit' || p.kind === 'crit' ? RED : DARK
    ctx.fillText(p.text, x, y)
    ctx.globalAlpha = 1
  }
  ctx.restore()
}

function drawToken(ctx: CanvasRenderingContext2D, p: Point, { path, mark }: Token, color: string, solid: boolean, health: number, chosen: boolean, ring = '#e09a10'): void {
  const x = (p.x + 0.5) * CELL
  const y = (p.y + 0.5) * CELL
  if (chosen) {
    ctx.strokeStyle = ring
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(x, y, CELL * 0.49, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.arc(x, y, CELL * 0.43, 0, Math.PI * 2)
  ctx.fillStyle = solid ? color : '#fff'
  ctx.fill()
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.save()
  const size = CELL * 0.64
  ctx.translate(x - size / 2, y - size / 2)
  ctx.scale(size / ICON_SIZE, size / ICON_SIZE)
  ctx.fillStyle = solid ? '#fff' : color
  ctx.fill(path)
  ctx.restore()
  if (mark) {
    ctx.beginPath()
    ctx.arc(x + CELL * 0.33, y - CELL * 0.33, CELL * 0.21, 0, Math.PI * 2)
    ctx.fillStyle = '#fff'
    ctx.fill()
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = color
    ctx.font = `700 ${CELL * 0.34}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(mark, x + CELL * 0.33, y - CELL * 0.32)
    ctx.textBaseline = 'alphabetic'
  }
  if (health < 1) {
    ctx.fillStyle = '#fff'
    ctx.fillRect(x - CELL * 0.4, y + CELL * 0.36, CELL * 0.8, 4)
    ctx.fillStyle = color
    ctx.fillRect(x - CELL * 0.4, y + CELL * 0.36, CELL * 0.8 * health, 4)
  }
}

function drawGrave(ctx: CanvasRenderingContext2D, p: Point): void {
  ctx.strokeStyle = DARK
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo((p.x + 0.5) * CELL, (p.y + 0.15) * CELL)
  ctx.lineTo((p.x + 0.5) * CELL, (p.y + 0.9) * CELL)
  ctx.moveTo((p.x + 0.25) * CELL, (p.y + 0.38) * CELL)
  ctx.lineTo((p.x + 0.75) * CELL, (p.y + 0.38) * CELL)
  ctx.stroke()
}

/** The mapmaker's sign for a door: a box across the gap, or its frame alone when open. */
function drawDoor(ctx: CanvasRenderingContext2D, tiles: Tile[], x: number, y: number, tile: Tile): void {
  const upright = solid(tiles[at(x, y - 1)]) && solid(tiles[at(x, y + 1)])
  const [w, h] = upright ? [CELL * 0.34, CELL] : [CELL, CELL * 0.34]
  const px = (x + 0.5) * CELL - w / 2
  const py = (y + 0.5) * CELL - h / 2
  ctx.fillStyle = INK
  if (tile === 'open') {
    if (upright) {
      ctx.fillRect(px, py, w, 4)
      ctx.fillRect(px, py + h - 3, w, 4)
    } else {
      ctx.fillRect(px, py, 4, h)
      ctx.fillRect(px + w - 3, py, 4, h)
    }
    return
  }
  ctx.fillStyle = '#fff'
  ctx.fillRect(px, py, w, h)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2.5
  ctx.strokeRect(px + 1, py + 1, w - 1, h - 1)
  if (tile !== 'locked') return
  ctx.fillStyle = RED
  ctx.beginPath()
  ctx.arc((x + 0.5) * CELL, (y + 0.5) * CELL, 3.5, 0, Math.PI * 2)
  ctx.fill()
}

/** A trapdoor: a square with a cross in it. */
function drawPit(ctx: CanvasRenderingContext2D, p: Pit): void {
  const [x, y, w] = [p.x * CELL + 4, p.y * CELL + 4, CELL * 2 - 8]
  ctx.strokeStyle = INK
  ctx.lineWidth = 2.5
  ctx.strokeRect(x, y, w, w)
  if (p.open) {
    ctx.fillStyle = INK
    ctx.fillRect(x, y, w, w)
    return
  }
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w, y + w)
  ctx.moveTo(x + w, y)
  ctx.lineTo(x, y + w)
  ctx.stroke()
}

/** Steps that narrow the way they lead. */
function drawStairs(ctx: CanvasRenderingContext2D, px: number, py: number, down: boolean): void {
  ctx.strokeStyle = INK
  ctx.lineWidth = 2.5
  ctx.beginPath()
  for (let i = 0; i < 5; i++) {
    const k = down ? i : 4 - i
    const inset = 3 + k * 2.2
    ctx.moveTo(px + inset, py + 4 + i * 5)
    ctx.lineTo(px + CELL - inset, py + 4 + i * 5)
  }
  ctx.stroke()
}

function drawItem(ctx: CanvasRenderingContext2D, item: Item): void {
  const x = (item.x + 0.5) * CELL
  const y = (item.y + 0.5) * CELL
  ctx.lineWidth = 1.5
  ctx.strokeStyle = DARK
  ctx.beginPath()
  if (item.kind === 'gold') {
    for (const [dx, dy] of [[-4, 3], [4, 3], [0, -3]]) {
      ctx.moveTo(x + dx + 4, y + dy)
      ctx.arc(x + dx, y + dy, 4, 0, Math.PI * 2)
    }
    ctx.fillStyle = '#e2b13c'
  } else if (item.kind === 'potion' || item.kind === 'greater') {
    ctx.moveTo(x - 2, y - 8)
    ctx.lineTo(x + 2, y - 8)
    ctx.lineTo(x + 2, y - 3)
    ctx.arc(x, y + 3, 6, -Math.PI / 3, Math.PI * 1.33)
    ctx.lineTo(x - 2, y - 8)
    ctx.fillStyle = item.kind === 'greater' ? '#8c2fa3' : '#d0393f'
  } else if (item.kind === 'chest') {
    ctx.rect(x - 9, y - 6, 18, 13)
    ctx.moveTo(x - 9, y - 1)
    ctx.lineTo(x + 9, y - 1)
    ctx.rect(x - 1.5, y - 2.5, 3, 4)
    ctx.fillStyle = '#b9834a'
  } else if (item.kind === 'key') {
    ctx.arc(x - 5, y, 4, 0, Math.PI * 2)
    ctx.moveTo(x - 1, y)
    ctx.lineTo(x + 8, y)
    ctx.lineTo(x + 8, y + 4)
    ctx.moveTo(x + 4, y)
    ctx.lineTo(x + 4, y + 3)
    ctx.fillStyle = '#e2b13c'
  } else if (item.kind === 'armor') {
    ctx.moveTo(x - 7, y - 7)
    ctx.lineTo(x + 7, y - 7)
    ctx.quadraticCurveTo(x + 7, y + 4, x, y + 9)
    ctx.quadraticCurveTo(x - 7, y + 4, x - 7, y - 7)
    ctx.fillStyle = '#8b98a5'
  } else {
    ctx.moveTo(x, y - 9)
    ctx.lineTo(x + 2, y + 3)
    ctx.lineTo(x + 6, y + 3)
    ctx.lineTo(x + 6, y + 5)
    ctx.lineTo(x + 1.5, y + 5)
    ctx.lineTo(x + 1.5, y + 9)
    ctx.lineTo(x - 1.5, y + 9)
    ctx.lineTo(x - 1.5, y + 5)
    ctx.lineTo(x - 6, y + 5)
    ctx.lineTo(x - 6, y + 3)
    ctx.lineTo(x - 2, y + 3)
    ctx.closePath()
    ctx.fillStyle = '#8b98a5'
  }
  ctx.fill()
  ctx.stroke()
}
