/** Plays the party, sensibly but without cunning. The tests use it to try whole games. */
import type { Actor, Hero } from './actor'
import { type Point, apart, at, canSee, pointOf } from './floor'
import { type Game, type Option, isBonus, isHarm, sameOption } from './game'
import { random } from './rng'

const WANTED = ['spiritual-weapon', 'scorching-ray', 'shatter', 'magic-missile', 'burning-hands', 'healing-word', 'guiding-bolt']

/** Do one thing: a step of exploring, or an action or turn of combat. */
export function botStep(game: Game): void {
  if (game.mode === 'combat') fight(game)
  else wander(game)
}

function wander(game: Game): void {
  const party = game.living
  if (game.learnable.length) return game.learn((game.learnable.find((s) => WANTED.includes(s.id)) ?? game.learnable[0]).id)
  if (game.atShop && game.gold >= 50) return game.buy('potion')
  const spent = party.some((h) => h.character.slots[0] > 0 && h.slots[0] === 0)
  if (game.canRest && (spent || party.some((h) => h.hitDice > 0 && h.hp < h.maxHp * 0.65))) return game.shortRest()
  // Whoever can help someone leads for a moment.
  for (const me of party) {
    for (const friend of party) {
      const o = helpful(game, me, friend)
      if (!o) continue
      const { leader } = game
      game.lead(me.id)
      game.perform(o, null, friend)
      if (!game.over) game.lead(leader)
      return
    }
  }
  const front = party.reduce((a, b) => (strength(b) > strength(a) ? b : a))
  if (game.leader !== front.id) game.lead(front.id)
  const low = party.reduce((n, h) => n + h.hp, 0) / party.reduce((n, h) => n + h.maxHp, 0)
  if (low < 0.6 && game.stairs && !game.atStairs) return void game.move(game.stairs)
  const prey = game.inSight[0]
  if (prey && !prey.awake) return game.ambush(prey)
  if (game.atStairs && (low < 0.4 || !game.frontier)) return game.descend()
  const to = game.frontier ?? game.stairs
  if (!to) throw new Error('Nowhere left to go')
  game.move(to)
}

const strength = (h: Hero): number => h.hp + h.ac * 2

/** Something to cast or drink between fights, if anyone needs it. */
function helpful(game: Game, me: Hero, friend: Hero): Option | undefined {
  const { leader } = game
  if (friend.hp >= friend.maxHp * 0.6 && !me.character.spells.some((s) => s.kind === 'aid')) return
  game.lead(me.id)
  const all = game.options(null, friend)
  game.lead(leader)
  return all.find((o) => o.kind === 'spell' && o.spell.kind === 'aid') ?? (friend.hp < friend.maxHp * 0.6 ? all.find((o) => heals(o, me, friend)) : undefined)
}

function fight(game: Game): void {
  const { hero } = game
  if (hero.jaunting) return void game.move(pointOf([...game.moves.keys()][0]))
  const foes = game.inSight.filter((m) => m.awake)
  // Get the fallen up first, then look after whoever is worst off.
  const hurt = game.living.filter((h) => h.hp <= h.maxHp * (h === hero ? 0.5 : 0.35)).sort((a, b) => a.hp - b.hp)
  for (const h of hurt) {
    const ways = game.options(null, h).filter((o) => heals(o, hero, h) && (isBonus(o) || h.hp === 0))
    const way = ways.find(isBonus) ?? ways[0]
    if (way) return game.perform(way, null, h)
  }
  const best = bestAttack(game, foes)
  const surge = game.options(null).find((o) => o.kind === 'actionSurge')
  if (surge && foes.length && apart(foes[0], hero) <= 1) return game.perform(surge)
  const aim = game.options(null).find((o) => o.kind === 'steadyAim')
  if (aim && best && game.preview(best.o, best.foe)!.edge === 0) return game.perform(aim)
  if (best) return game.perform(best.o, best.foe)
  if (!hero.actionUsed && !foes.some((f) => canSee(game.floor, hero, f))) {
    const aid = hurt.find((h) => h.hp === 0 && !h.stable)
    const o = aid && game.options(null, aid).find((x) => x.kind === 'firstAid')
    if (o) return game.perform(o, null, aid)
  }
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
  // Nobody can get at anybody, perhaps for a fallen friend in a corridor: make room, so the fight can go on.
  const room = [...game.moves].filter(([, m]) => !m.risky)
  if (!hero.actionUsed && hero.moved === 0 && room.length) return void game.move(pointOf(room[Math.floor(random() * room.length)][0]))
  if (!hero.actionUsed) return game.perform({ kind: 'dodge' })
  game.endTurn()
}

const heals = (o: Option, me: Actor, friend: Actor): boolean =>
  ['potion', 'greater'].includes(o.kind) || (o.kind === 'secondWind' && me === friend) || (o.kind === 'spell' && ['heal', 'preserve'].includes(o.spell.kind))

function nearer(game: Game, foe: Point): Point | null {
  let best: Point | null = null
  let least = apart(foe, game.hero)
  for (const i of game.moves.keys()) {
    const p = pointOf(i)
    if (apart(p, foe) < least) [best, least] = [p, apart(p, foe)]
  }
  return best && at(best.x, best.y) !== at(game.hero.x, game.hero.y) ? best : null
}

function bestAttack(game: Game, foes: Actor[]): { o: Option; foe: Actor } | null {
  let best: { o: Option; foe: Actor } | null = null
  let most = 0
  for (const foe of foes) {
    for (const o of game.options(foe)) {
      if (!isHarm(o)) continue
      const p = game.preview(o, foe)!
      // Finishing someone off is worth more than the damage it does, slots are worth saving, and friends worth sparing.
      const value = Math.min(p.average, foe.hp * p.targets) + (p.average >= foe.hp ? 3 : 0) - (o.kind === 'spell' && o.spell.level > 0 ? 2 : 0) - p.friends * 10
      if (value > most) [best, most] = [{ o, foe }, value]
    }
  }
  return best && game.options(best.foe).some((o) => sameOption(o, best.o)) ? best : null
}
