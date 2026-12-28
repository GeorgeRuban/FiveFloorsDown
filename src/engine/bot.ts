/** Plays the hero, sensibly but without cunning. The tests use it to try whole games. */
import { type Point, apart, at, canSee, pointOf } from './floor'
import { type Game, type Option, isBonus, isHarm, sameOption } from './game'

/** Do one thing: a step of exploring, or an action or turn of combat. */
export function botStep(game: Game): void {
  if (game.mode === 'combat') fight(game)
  else wander(game)
}

function wander(game: Game): void {
  const { hero } = game
  if (game.learnable.length) {
    const want = ['spiritual-weapon', 'scorching-ray', 'shatter', 'magic-missile', 'burning-hands', 'healing-word', 'guiding-bolt']
    game.learn((game.learnable.find((s) => want.includes(s.id)) ?? game.learnable[0]).id)
    return
  }
  if (game.atShop && game.gold >= 50) return game.buy('potion')
  const care = game.options(null).filter((o) => o.kind === 'spell' && o.spell.kind === 'aid')
  if (care.length) return game.perform(care[0])
  const spent = hero.character.slots[0] > 0 && hero.slots[0] === 0
  if (game.canRest && (spent || (game.hitDice > 0 && hero.hp < hero.maxHp * 0.65))) return game.shortRest()
  if (hero.hp < hero.maxHp * 0.6) {
    const o = game.options(null).find(isHealing)
    if (o) return game.perform(o)
    if (game.stairs && !game.atStairs) return void game.move(game.stairs)
  }
  const prey = game.inSight[0]
  if (prey && !prey.awake) return game.ambush(prey)
  if (game.atStairs && (hero.hp < hero.maxHp * 0.4 || !game.frontier)) return game.descend()
  const to = game.frontier ?? game.stairs
  if (!to) throw new Error('Nowhere left to go')
  game.move(to)
}

function fight(game: Game): void {
  const { hero } = game
  if (hero.jaunting) return void game.move(pointOf([...game.moves.keys()][0]))
  const foes = game.inSight.filter((m) => m.awake)
  const best = bestAttack(game, foes)
  const heal = game.options(null).filter((o) => isBonus(o) && isHealing(o))
  if (heal.length && hero.hp <= hero.maxHp * 0.5) return game.perform(heal[0])
  const surge = game.options(null).find((o) => o.kind === 'actionSurge')
  if (surge && foes.length && apart(foes[0], hero) <= 1) return game.perform(surge)
  const aim = game.options(null).find((o) => o.kind === 'steadyAim')
  if (aim && best) return game.perform(aim)
  if (best) return game.perform(best.o, best.foe)
  // With spells to throw, back off and let slow ones come.
  if (hero.actionUsed && hero.character.slots[0] && hero.movement >= 5 && foes.length && foes.every((f) => apart(f, hero) > 1)) {
    let to: Point | null = null
    let most = apart(foes[0], hero)
    for (const [i, m] of game.moves) {
      const p = pointOf(i)
      if (!m.risky && apart(foes[0], p) > most && canSee(game.floor, p, foes[0])) [to, most] = [p, apart(foes[0], p)]
    }
    if (to) return void game.move(to)
  }
  // Walk up to someone, if there's an action to use on them.
  if (!hero.actionUsed && foes.length) {
    const moves = [...game.moves].map(([i, m]) => ({ p: pointOf(i), ...m })).filter((m) => !m.risky && foes.some((f) => apart(f, m.p) <= 1 && canSee(game.floor, f, m.p)))
    if (moves.length) {
      const to = moves.reduce((a, b) => (b.feet < a.feet ? b : a))
      game.move(to.p)
      return
    }
    if (hero.movement >= 5) {
      const to = nearer(game, foes[0])
      if (to) return void game.move(to)
    }
  }
  if (!hero.actionUsed) return game.perform({ kind: 'dodge' })
  game.endTurn()
}

const isHealing = (o: Option): boolean =>
  ['secondWind', 'potion', 'greater'].includes(o.kind) || (o.kind === 'spell' && ['heal', 'preserve'].includes(o.spell.kind))

function nearer(game: Game, foe: Point): Point | null {
  let best: Point | null = null
  let least = apart(foe, game.hero)
  for (const i of game.moves.keys()) {
    const p = pointOf(i)
    if (apart(p, foe) < least) [best, least] = [p, apart(p, foe)]
  }
  return best && at(best.x, best.y) !== at(game.hero.x, game.hero.y) ? best : null
}

function bestAttack(game: Game, foes: Game['monsters']): { o: Option; foe: Game['monsters'][number] } | null {
  let best: { o: Option; foe: Game['monsters'][number] } | null = null
  let most = 0
  for (const foe of foes) {
    for (const o of game.options(foe)) {
      if (!isHarm(o)) continue
      const p = game.preview(o, foe)!
      // Finishing someone off is worth more than the damage it does, and slots are worth saving.
      const value = Math.min(p.average, foe.hp * p.targets) + (p.average >= foe.hp ? 3 : 0) - (o.kind === 'spell' && o.spell.level > 0 ? 2 : 0)
      if (value > most) [best, most] = [{ o, foe }, value]
    }
  }
  return best && game.options(best.foe).some((o) => sameOption(o, best.o)) ? best : null
}
