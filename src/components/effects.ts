/** Arrows, rays, cones and bursts, drawn on the map for a moment. */
import { type Floor, type Point, at, inside, solid, visibleFrom } from '../engine/grid'
import type { Flash } from '../engine/fight'

export interface Effect {
  flash: Flash
  /** When it starts. */
  since: number
}

/** Milliseconds for something to fly one square, and the least and most it takes. */
const PACE = 32
const FLIGHT = [150, 360]
/** How long rays, cones and bursts stay, fading. */
const GLOW = 420
/** How far past its target something flies that misses, in squares. */
const PAST = 2

const COLORS: Record<string, string> = {
  acid: '#7fae1b', cold: '#3fa9f5', fire: '#ea5a1f', force: '#9a5ad6', lightning: '#e2b100', necrotic: '#5d3b7a',
  poison: '#4c9a3f', psychic: '#d6569a', radiant: '#f2b632', thunder: '#6c86ad',
}
const STEEL = '#173b57'

/** How long it takes to get to whoever it's aimed at. */
export function flightOf(f: Flash): number {
  if (f.kind !== 'shot') return f.kind === 'ray' ? 90 : 0
  return Math.max(FLIGHT[0], Math.min(FLIGHT[1], Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y) * PACE))
}

export const timeOf = (f: Flash): number => (f.kind === 'shot' ? flightOf(f) * (f.hit ? 1 : 1.5) : GLOW)

/** Where a shot or a ray ends: at its target, or if it misses a little beyond, and never inside a wall. */
function endOf(floor: Floor, f: Flash & { kind: 'shot' | 'ray' }): Point {
  if (f.hit) return f.to
  const [dx, dy] = [f.to.x - f.from.x, f.to.y - f.from.y]
  const n = Math.hypot(dx, dy) || 1
  // A little to one side, so as to be seen to miss.
  const aim = { x: f.to.x - (dy / n) * 0.45, y: f.to.y + (dx / n) * 0.45 }
  let end = aim
  for (let d = 0.25; d <= PAST; d += 0.25) {
    const p = { x: aim.x + (dx / n) * d, y: aim.y + (dy / n) * d }
    const [x, y] = [Math.round(p.x), Math.round(p.y)]
    if (!inside(x, y) || solid(floor.tiles[at(x, y)]) || floor.tiles[at(x, y)] === 'door') break
    end = p
  }
  return end
}

/** Draw one, on a map with squares of `cell` pixels. With `still`, nothing flies or grows. */
export function drawEffect(ctx: CanvasRenderingContext2D, floor: Floor, { flash: f, since }: Effect, now: number, cell: number, still: boolean): void {
  const k = (now - since) / timeOf(f)
  if (k < 0 || k >= 1) return
  const mid = (p: Point): [number, number] => [(p.x + 0.5) * cell, (p.y + 0.5) * cell]
  const color = COLORS[f.type] ?? STEEL
  ctx.save()
  ctx.lineCap = 'round'
  if (f.kind === 'shot') {
    const [[ax, ay], [bx, by]] = [mid(f.from), mid(endOf(floor, f))]
    const n = Math.hypot(bx - ax, by - ay) || 1
    const [ux, uy] = [(bx - ax) / n, (by - ay) / n]
    const gone = still ? n : n * k
    for (let i = 0; i < (f.count ?? 1); i++) {
      // Several at once spread out on the way, and meet at the target.
      const off = (i - ((f.count ?? 1) - 1) / 2) * cell * 0.5 * Math.sin(Math.PI * (gone / n))
      const [hx, hy] = [ax + ux * gone - uy * off, ay + uy * gone + ux * off]
      const shaft = Math.min(gone, cell * 0.7)
      const [tx, ty] = [hx - ux * shaft, hy - uy * shaft]
      for (const [style, width] of [['#fff', 5], [color, 2.5]] as const) {
        ctx.strokeStyle = style
        ctx.lineWidth = width
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(hx, hy)
        for (const side of [1, -1]) {
          ctx.moveTo(hx, hy)
          ctx.lineTo(hx - ux * 7 - uy * 4.5 * side, hy - uy * 7 + ux * 4.5 * side)
        }
        ctx.stroke()
      }
    }
  } else if (f.kind === 'ray') {
    const reach = still ? 1 : Math.min(1, ((now - since) / flightOf(f)))
    const [[ax, ay], [bx, by]] = [mid(f.from), mid(endOf(floor, f))]
    ctx.globalAlpha = Math.min(1, 2 - 2 * k)
    for (const [style, width] of [['#fff', 9], [color, 6], ['#ffffffb0', 2]] as const) {
      ctx.strokeStyle = style
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.lineTo(ax + (bx - ax) * reach, ay + (by - ay) * reach)
      ctx.stroke()
    }
  } else {
    // Walls stop it.
    ctx.beginPath()
    for (const i of visibleFrom(floor, f.from)) {
      if (!solid(floor.tiles[i])) ctx.rect((i % at(0, 1)) * cell, Math.floor(i / at(0, 1)) * cell, cell + 1, cell + 1)
    }
    ctx.clip()
    const [x, y] = mid(f.from)
    const grown = still ? 1 : Math.min(1, 0.35 + k * 2.6)
    const r = (f.size + 0.5) * cell * grown
    ctx.beginPath()
    if (f.kind === 'burst') ctx.arc(x, y, r, 0, Math.PI * 2)
    else if (f.kind === 'cone') {
      ctx.moveTo(x, y)
      ctx.arc(x, y, r, f.angle - HALF, f.angle + HALF)
      ctx.closePath()
    } else {
      ctx.translate(x, y)
      ctx.rotate(f.angle)
      ctx.rect(cell * 0.5, (-f.size * cell) / 2, r - cell * 0.5, f.size * cell)
    }
    ctx.globalAlpha = 0.6 * Math.min(1, 2 - 2 * k)
    ctx.fillStyle = color
    ctx.fill()
    ctx.globalAlpha = Math.min(1, 2 - 2 * k)
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.stroke()
  }
  ctx.restore()
}

/** Half the angle of a cone that is as wide as it is long. */
const HALF = Math.atan(0.5)
