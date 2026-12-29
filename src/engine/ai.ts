/** How monsters fight. */
import type { Actor } from './actor'
import type { Option } from './fight'
import type { Game } from './game'
import { type Point, apart, at, canSee, pointOf, stepsFrom } from './grid'

type Squares = ReturnType<Game['reach']>

/** Take a whole turn for the monster whose turn it is. */
export function monsterTurn(game: Game): void {
  const me = game.actor
  const hero = prey(game, me)
  // Anything can end the turn early: death, or the fight being over.
  const stillGoing = () => game.mode === 'combat' && game.actor === me && me.hp > 0
  if (me.turned > 0) flee(game, me)
  else {
    if (apart(me, hero) > 1 && !wouldRatherShoot(game, me, hero)) approach(game, me, hero)
    if (stillGoing()) attack(game, me, hero)
    if (stillGoing() && !me.actionUsed) {
      // Too far to do anything else.
      game.perform({ kind: 'dash' })
      approach(game, me, hero)
    }
  }
  if (stillGoing()) game.endTurn()
}

/** Whom to go for: whoever is easiest to get at, and the worst hurt of those. */
function prey(game: Game, me: Actor): Actor {
  const foes = game.enemiesOf(me)
  if (foes.length === 1) return foes[0]
  const steps = stepsFrom(game.floor, me)
  const near = stops(game, game.reach(me, me.movement))
  const cost = (h: Actor) => {
    if (me.shooter && canSee(game.floor, me, h)) return 0
    const inReach = near.some((p) => apart(p, h) <= 1 && canSee(game.floor, p, h))
    return inReach ? 1 : 2 + (steps.get(at(h.x, h.y)) ?? 999)
  }
  return foes.map((h) => ({ h, cost: cost(h) })).sort((a, b) => a.cost - b.cost || apart(a.h, me) - apart(b.h, me) || a.h.hp - b.h.hp)[0].h
}

function shots(game: Game, hero: Actor): Option[] {
  return game.options(hero).filter((o) => o.kind === 'weapon')
}

function wouldRatherShoot(game: Game, me: Actor, hero: Actor): boolean {
  return me.shooter && canSee(game.floor, me, hero) && shots(game, hero).length > 0
}

function attack(game: Game, me: Actor, hero: Actor): void {
  const { nimbleEscape } = me.character
  // A goblin slips away from someone in its face to shoot.
  if (nimbleEscape && me.shooter && apart(me, hero) <= 1 && me.character.weapons.some((w) => w.range && me.held(w) > 0)) {
    game.perform({ kind: 'cunningDisengage' })
    flee(game, me)
  }
  // Anyone in reach will do, if not the one it was after.
  const best = (shots(game, hero).length ? [hero] : game.enemiesOf(me)).flatMap((h) => shots(game, h).map((o) => ({ o, h })))
    .map(({ o, h }) => ({ o, h, average: game.preview(o, h)!.average }))
    .sort((a, b) => b.average - a.average)[0]
  if (best) game.perform(best.o, best.h)
}

/** Free squares it can stop on, itself included. */
function stops(game: Game, squares: Squares): Point[] {
  return [...squares.keys()].map(pointOf).filter((p) => {
    const who = game.occupant(p.x, p.y)
    return !who || who === game.actor
  })
}

/** Get next to the hero, or as near as it can. */
function approach(game: Game, me: Actor, hero: Actor): void {
  const near = game.reach(me, me.movement)
  let best: Point | null = null
  let bestScore = Infinity
  const beside = stops(game, near).filter((p) => apart(p, hero) <= 1 && canSee(game.floor, p, hero))
  for (const p of beside) {
    const s = near.get(at(p.x, p.y))!
    const score = s.weight + (s.risky ? 20 : 0)
    if (score < bestScore) [best, bestScore] = [p, score]
  }
  if (!best) {
    // Walk the way there as far as movement allows.
    const steps = stepsFrom(game.floor, hero)
    for (const p of stops(game, near)) {
      const s = near.get(at(p.x, p.y))!
      const score = (steps.get(at(p.x, p.y)) ?? 999) * 100 + s.weight
      if (score < bestScore) [best, bestScore] = [p, score]
    }
  }
  if (best && !(best.x === me.x && best.y === me.y)) game.move(best)
}

/** Get as far from everyone as it can. */
function flee(game: Game, me: Actor): void {
  const near = game.reach(me, me.movement)
  const all = game.enemiesOf(me).map((h) => stepsFrom(game.floor, h))
  let best: Point | null = null
  let bestScore = -Infinity
  for (const p of stops(game, near)) {
    const s = near.get(at(p.x, p.y))!
    const score = Math.min(...all.map((steps) => steps.get(at(p.x, p.y)) ?? 0)) * 100 - s.weight - (s.risky ? 150 : 0)
    if (score > bestScore) [best, bestScore] = [p, score]
  }
  if (best && !(best.x === me.x && best.y === me.y)) game.move(best)
}
