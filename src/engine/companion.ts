/** How the computer fights for a hero: sensibly, sparing friends and looking after the fallen. */
import type { Actor, Hero } from './actor'
import { type Option, isBonus, isHarm } from './fight'
import type { Game } from './game'
import { type Point, apart, canSee, pointOf, stepsFrom, at } from './grid'
import { random } from './rng'

/** Rounds after which a fight has surely got stuck. */
const TOO_LONG = 30
/** Squares a wizard likes to keep between them and any enemy. */
const FAR_ENOUGH = 7
/** How much harm it would do, on average, to make standing beside one enemy not worth it. */
const DREAD: Record<string, number> = { Wizard: 4, Rogue: 1.5 }

/** Do one thing for the hero whose turn it is: move, act, or end the turn. */
export function companionStep(game: Game): void {
  const { hero } = game
  const foes = game.inSight.filter((m) => m.awake)
  if (hero.jaunting) return jump(game, foes)
  if (help(game) || prepare(game, foes)) return
  const best = plan(game, foes)
  if (best) {
    if (best.from) return void game.move(best.from)
    const free = game.options(null)
    const aim = free.find((o) => o.kind === 'steadyAim')
    if (aim && game.preview(best.o, best.foe)!.edge === 0) return game.perform(aim)
    const ready = brace(free, hero, best, foes)
    if (ready) return game.perform(ready)
    return game.perform(best.o, best.foe)
  }
  const surge = game.options(null).find((o) => o.kind === 'actionSurge')
  if (surge && foes.some((f) => apart(f, hero) <= 1)) return game.perform(surge)
  if (hero.actionUsed) {
    const to = retreat(game, foes)
    return to ? void game.move(to) : game.endTurn()
  }
  // Out of reach of everyone: a good time for a spell that takes an action.
  const ward = game.options(null).find((o) => o.kind === 'spell' && ['protection', 'heroism'].includes(o.spell.id))
  if (ward && !hero.concentration && foes.length) return game.perform(ward)
  const to = nearer(game, foes)
  if (to) return void game.move(to)
  // Nobody can get at anybody, perhaps for a fallen friend in a corridor: make room, so the fight can go on.
  const room = [...game.moves].filter(([, m]) => !m.risky)
  if (game.round > TOO_LONG && hero.moved === 0 && room.length) return void game.move(pointOf(room[Math.floor(random() * room.length)][0]))
  game.perform({ kind: 'dodge' })
}

/** Get the fallen up first, then look after whoever is worst off. Returns whether anything was done. */
function help(game: Game): boolean {
  const { hero } = game
  const hurt = game.living.filter((h) => h.hp <= h.maxHp * (h === hero ? 0.5 : 0.35)).sort((a, b) => a.hp - b.hp)
  for (const h of hurt) {
    const ways = game.options(null, h).filter((o) => heals(o, hero, h) && (isBonus(o) || h.hp === 0))
    const way = ways.find(isBonus) ?? ways[0]
    if (way) {
      game.perform(way, null, h)
      return true
    }
    if (h.hp > 0 || h === hero) continue
    // Go to them, if there's something to give them.
    const has = (!hero.bonusUsed && game.potions.potion + game.potions.greater > 0)
      || (!hero.bonusUsed && hero.left('hands') > 0)
      || (!hero.actionUsed && hero.character.spells.some((s) => s.id === 'cure-wounds' && hero.canPayFor(s)))
    const beside = [...game.moves].map(([i, m]) => ({ ...m, p: pointOf(i) })).filter((m) => !m.risky && apart(m.p, h) <= 1 && canSee(game.floor, m.p, h))
    if (has && apart(hero, h) > 1 && beside.length) {
      game.move(beside.reduce((a, b) => (b.feet < a.feet ? b : a)).p)
      return true
    }
    const aids = game.options(null, h)
    const aid = aids.find((o) => o.kind === 'spell' && o.spell.kind === 'spare') ?? aids.find((o) => o.kind === 'firstAid')
    if (aid && h.failures > 0) {
      game.perform(aid, null, h)
      return true
    }
  }
  return false
}

/** Hit Points worth of enemies that make it worth getting ready for a proper fight. */
const HARD = 15

/** Get ready before attacking: into a Rage, or with Bless. Returns whether anything was done. */
function prepare(game: Game, foes: Actor[]): boolean {
  const { hero } = game
  const rage = game.options(null).find((o) => o.kind === 'rage')
  // Within a turn's walk of someone, unless it's hardly a fight.
  if (rage && foes.some((f) => apart(f, hero) * 5 <= hero.speed + 5) && foes.reduce((n, f) => n + f.hp, 0) >= Math.min(HARD, hero.hp)) {
    game.perform(rage)
    return true
  }
  return bless(game, foes)
}

/** What takes no action but makes the attack about to be made better, if it's worth it. */
function brace(free: Option[], hero: Hero, best: Plan, foes: Actor[]): Option | undefined {
  if (best.o.kind !== 'weapon') return
  const { weapon, thrown } = best.o
  const left = foes.reduce((n, f) => n + f.hp, 0)
  if (weapon.melee && !thrown && left >= HARD) {
    const sacred = free.find((o) => o.kind === 'sacredWeapon')
    if (sacred) return sacred
  }
  // Being easier to hit matters less in a Rage, and not at all if nobody will be left.
  const bold = hero.raging > 0 || (foes.length === 1 && left <= 10)
  return weapon.ability === 'str' && bold ? free.find((o) => o.kind === 'reckless') : undefined
}

/** Bless is worth its action when there's plenty of fighting ahead and friends to share it. */
function bless(game: Game, foes: Actor[]): boolean {
  const { hero } = game
  if (hero.concentration || game.standing.length < 3 || foes.reduce((n, f) => n + f.hp, 0) < 30) return false
  const o = game.options(null).find((x) => x.kind === 'spell' && x.spell.id === 'bless')
  if (o) game.perform(o)
  return !!o
}

interface Plan {
  o: Option
  foe: Actor
  /** Where to go first, if not here. */
  from: Point | null
}

/** The best attack to be had, from here or from somewhere within reach. */
function plan(game: Game, foes: Actor[]): Plan | null {
  const { hero } = game
  const here = { x: hero.x, y: hero.y }
  const dread = DREAD[hero.character.className] ?? 0.5
  let best: Plan | null = null
  let most = 0
  for (const from of [null, ...vantages(game, foes)]) {
    // Stand there for a moment, to see what could be done.
    Object.assign(hero, from ?? here)
    const danger = from ? dread * (beside(foes, from) - beside(foes, here)) : 0
    for (const foe of foes) {
      for (const o of game.options(foe)) {
        if (!isHarm(o)) continue
        const p = game.preview(o, foe)!
        // A smite is wasted on someone nearly dead.
        if (o.kind === 'spell' && o.spell.kind === 'smite' && foe.hp < 5) continue
        // Finishing someone off is worth more than the damage it does, slots are worth saving, and friends worth sparing.
        const value = Math.min(p.average, foe.hp * p.targets) + (p.average >= foe.hp ? 3 : 0)
          - (o.kind === 'spell' && o.spell.level > 0 ? 2 : 0) - p.friends * 10
        if (value > 0 && value - danger > most) [best, most] = [{ o, foe, from }, value - danger]
      }
    }
  }
  Object.assign(hero, here)
  return best
}

const beside = (foes: Actor[], p: Point): number => foes.filter((f) => apart(f, p) <= 1).length

/** Squares worth attacking from: the nearest beside each enemy, and if nobody's in view, the nearest with a view. */
function vantages(game: Game, foes: Actor[]): Point[] {
  const { hero } = game
  if (hero.actionUsed && hero.bonusUsed) return []
  const moves = [...game.moves].filter(([, m]) => !m.risky).sort((a, b) => a[1].feet - b[1].feet).map(([i]) => pointOf(i))
  const out = foes.flatMap((f) => moves.find((p) => apart(p, f) <= 1 && canSee(game.floor, p, f)) ?? [])
  if (!foes.some((f) => canSee(game.floor, hero, f))) out.push(...moves.filter((p) => foes.some((f) => canSee(game.floor, p, f))).slice(0, 4))
  return out
}

/** With spells to throw, back off and let slow ones come. */
function retreat(game: Game, foes: Actor[]): Point | null {
  const { hero } = game
  if (hero.character.className !== 'Wizard' || !foes.length || beside(foes, hero)) return null
  // Far enough to be out of reach, and no further.
  const room = (p: Point) => Math.min(FAR_ENOUGH, ...foes.map((f) => apart(f, p)))
  let to: Point | null = null
  let feet = Infinity
  for (const [i, m] of game.moves) {
    const p = pointOf(i)
    const gain = room(p) - room(to ?? hero)
    if (!m.risky && (gain > 0 || (to && gain === 0 && m.feet < feet)) && canSee(game.floor, p, foes[0])) [to, feet] = [p, m.feet]
  }
  return to
}

/** The square with the shortest way left to an enemy, if any is shorter than from here. */
function nearer(game: Game, foes: Actor[]): Point | null {
  const { hero } = game
  if (!foes.length) return null
  const steps = stepsFrom(game.floor, foes[0])
  const far = (p: Point) => steps.get(at(p.x, p.y)) ?? Infinity
  let best: Point | null = null
  for (const [i, m] of game.moves) if (!m.risky && far(pointOf(i)) < far(best ?? hero)) best = pointOf(i)
  return best
}

/** Somewhere to teleport to: beside an enemy for most, and well away for a wizard. */
function jump(game: Game, foes: Actor[]): void {
  const to = [...game.moves.keys()].map(pointOf)
  if (!to.length) return game.endTurn()
  const near = (p: Point) => Math.min(...foes.map((f) => apart(f, p)))
  const sign = game.hero.character.className === 'Wizard' ? -1 : 1
  game.move(to.reduce((a, b) => (sign * near(b) < sign * near(a) ? b : a)))
}

/** Whether an option gives Hit Points back to a friend. */
export const heals = (o: Option, me: Hero, friend: Hero): boolean =>
  ['potion', 'greater', 'layOnHands'].includes(o.kind) || (o.kind === 'secondWind' && me === friend) || (o.kind === 'spell' && ['heal', 'preserve'].includes(o.spell.kind))
