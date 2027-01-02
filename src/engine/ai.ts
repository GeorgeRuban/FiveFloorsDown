/** How monsters fight. */
import type { Actor } from './actor'
import { type Option, attacksWith, overPits } from './fight'
import type { Game } from './game'
import { type Point, apart, at, canSee, pointOf, onPit, stepsFrom } from './grid'

type Squares = ReturnType<Game['reach']>

/** Take a whole turn for the monster whose turn it is. */
export function monsterTurn(game: Game): void {
  const me = game.actor
  const hero = prey(game, me)
  // Anything can end the turn early: death, or the fight being over.
  const stillGoing = () => game.mode === 'combat' && game.actor === me && me.hp > 0
  if (me.attached !== null) { /* It holds on. */ } else if (me.turned > 0) flee(game, me)
  else {
    if (apart(me, hero) > 1 && !wouldRatherShoot(game, me, hero)) approach(game, me, hero)
    // An Orc charges on toward whoever it can see.
    if (stillGoing() && apart(me, hero) > 1 && me.character.aggressive && canSee(game.floor, me, hero)) {
      game.perform({ kind: 'aggressive' }, hero)
      approach(game, me, hero)
    }
    if (stillGoing()) attack(game, me, hero)
    if (stillGoing()) rampage(game, me)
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
  return game.options(hero).filter((o) => o.kind === 'weapon' || (o.kind === 'spell' && o.spell.kind === 'save'))
}

/** What an attack is worth: the harm it does, with its own side spared. */
function worth(game: Game, me: Actor, o: Option, hero: Actor): number {
  const { average, friends } = game.preview(o, hero)!
  return average * (o.kind === 'weapon' ? attacksWith(me, o.weapon) : 1) - friends * 10
}

/** A gnoll goes for someone else near enough, once it has had blood. */
function rampage(game: Game, me: Actor): void {
  const o = game.options(null).find((x) => x.kind === 'rampage')
  if (!o) return
  const near = stops(game, game.reach(me, Math.floor(me.speed / 2)))
  const next = game.enemiesOf(me).filter((h) => near.some((p) => apart(p, h) <= 1 && canSee(game.floor, p, h))).sort((a, b) => apart(a, me) - apart(b, me) || a.hp - b.hp)[0]
  if (!next) return
  game.perform(o)
  if (apart(me, next) > 1) approach(game, me, next)
  if (game.mode !== 'combat' || game.actor !== me || me.hp === 0) return
  const bite = shots(game, next).find((x) => x.kind === 'weapon' && x.weapon.melee)
  if (bite) game.perform(bite, next)
  me.actionUsed = true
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
    .map(({ o, h }) => ({ o, h, average: worth(game, me, o, h) }))
    .sort((a, b) => b.average - a.average)[0]
  if (best && best.average > 0) game.perform(best.o, best.h)
}

/** Free squares it can stop on, itself included. */
function stops(game: Game, squares: Squares): Point[] {
  return [...squares.keys()].map(pointOf).filter((p) => {
    const who = game.occupant(p.x, p.y)
    // Whoever jumps a pit has to land beyond it.
    if (!game.actor.character.flies && overPits(game.actor) && game.floor.pits?.some((pit) => (pit.open || !pit.found) && onPit(pit, p))) return false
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
