/** How monsters fight. */
import type { Actor } from './actor'
import { type Point, apart, at, canSee, pointOf, stepsFrom } from './floor'
import type { Game, Option } from './game'

type Squares = ReturnType<Game['reach']>

/** Take a whole turn for the monster whose turn it is. */
export function monsterTurn(game: Game): void {
  const me = game.actor
  const { hero } = game
  // Anything can end the turn early: death, or the fight being over.
  const stillGoing = () => game.mode === 'combat' && game.actor === me && me.hp > 0
  if (me.turned > 0) flee(game, me, hero)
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
    flee(game, me, hero)
  }
  const best = shots(game, hero)
    .map((o) => ({ o, average: game.preview(o, hero)!.average }))
    .sort((a, b) => b.average - a.average)[0]
  if (best) game.perform(best.o, hero)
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

/** Get as far from the hero as it can. */
function flee(game: Game, me: Actor, hero: Actor): void {
  const near = game.reach(me, me.movement)
  const steps = stepsFrom(game.floor, hero)
  let best: Point | null = null
  let bestScore = -Infinity
  for (const p of stops(game, near)) {
    const s = near.get(at(p.x, p.y))!
    const score = (steps.get(at(p.x, p.y)) ?? 0) * 100 - s.weight - (s.risky ? 150 : 0)
    if (score > bestScore) [best, bestScore] = [p, score]
  }
  if (best && !(best.x === me.x && best.y === me.y)) game.move(best)
}
