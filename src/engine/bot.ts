/** Plays a whole game by itself, for the tests: exploring here, and fighting as in companion.ts. */
import type { Hero } from './actor'
import { companionStep, heals } from './companion'
import type { Option } from './fight'
import type { Game } from './game'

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
