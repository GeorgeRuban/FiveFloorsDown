/** Plays a whole game by itself, for the tests: exploring here, and fighting as in companion.ts. */
import type { Hero } from './actor'
import { companionStep, heals } from './companion'
import type { Option } from './fight'
import type { Game } from './game'
import { NEIGHBORS, type Point, pointOf } from './grid'

const WANTED = ['spiritual-weapon', 'scorching-ray', 'shatter', 'magic-missile', 'burning-hands', 'healing-word', 'guiding-bolt']

/** Do one thing: a step of exploring, or an action or turn of combat. */
export function botStep(game: Game): void {
  if (game.mode === 'combat') companionStep(game)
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
  // Hurt or short of spells: go and rest in town, if there is one.
  const drained = party.some((h) => h.slots[0] * 2 < h.character.slots[0])
  const worn = (low < 0.8 || drained) && !game.inSight.length
  if (worn && game.canGoOut) return game.goOut()
  if (worn && game.wayOut && game.route(game.wayOut)?.length) return void game.move(game.wayOut)
  // Something locked, right here.
  if (game.lock && !game.inSight.length) return game.picker ? game.pickLock() : game.forceLock()
  // Fell down a pit, with more to do above.
  const above = game.levels[game.depth - 1]
  if (above && !above.done) {
    if (game.canGoUp) return game.goUp()
    if (game.wayOut && game.route(game.wayOut)?.length) return void game.move(game.wayOut)
  }
  const down = game.stairs && (game.atStairs || game.route(game.stairs)) ? game.stairs : null
  if (low < 0.6 && down && !game.atStairs) return void game.move(down)
  const prey = game.inSight[0]
  if (prey && !prey.awake) return game.ambush(prey)
  if (game.atStairs && (low < 0.4 || !game.frontier)) return game.descend()
  const to = game.frontier ?? down ?? leftLocked(game)
  if (!to && game.canSearch) return game.search()
  if (!to) throw new Error('Nowhere left to go')
  game.move(to)
}

/** Next to a locked door that a fight drew the party away from. */
function leftLocked(game: Game): Point | null {
  for (const i of Object.keys(game.floor.doors ?? {}).map(Number)) {
    if (game.floor.tiles[i] !== 'locked' || !game.floor.seen[i]) continue
    const p = pointOf(i)
    for (const [dx, dy] of NEIGHBORS.slice(0, 4)) if (game.route({ x: p.x + dx, y: p.y + dy })?.length) return { x: p.x + dx, y: p.y + dy }
  }
  return null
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
