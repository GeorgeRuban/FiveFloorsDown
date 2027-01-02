/** The state behind the interface: the party being played, and everyone waiting to be. */
import type { Actor, Hero } from '../engine/actor'
import { monsterTurn } from '../engine/ai'
import { type Build, PRESETS, goldFor, goldSpent } from '../engine/build'
import { companionStep } from '../engine/companion'
import { type Option, type PotionId, isAimed, isBonus, isForFriend, nameList } from '../engine/fight'
import { Game, MAX_PARTY } from '../engine/game'
import { type Point, apart, at, canSee } from '../engine/grid'
import { loadBuilds, saveBuilds } from './builds'
import { Sounds } from './sound'
import { type PastRun, loadPast, loadRun, savePast, saveRun } from './saved'

/** A number to tell a monster from others of its kind in the same group, or empty if there are none. */
export function numberOf(game: Game, m: Actor): string {
  const alike = game.monsters.filter((x) => x.kind === m.kind && x.group === m.group)
  return alike.length > 1 ? String(alike.indexOf(m) + 1) : ''
}

/** Milliseconds between steps of a walk, and between monsters' turns. */
const STEP = 45
const MONSTER = 380
/** Between the things a hero does when the computer plays them, so each can be followed. */
const COMPANION = 550
const MOST_PAST = 10

export class Session {
  builds: Build[] = loadBuilds()
  past: PastRun[] = loadPast()
  /** Whether the browser is keeping things. */
  saved = true
  game: Game | null = null
  /** Ids of the characters picked to go down next. */
  chosen: string[] = []
  /** Where they'll go, by its id in adventures.ts. */
  place = 'floors'
  readonly sounds = new Sounds()
  private targetId: number | null = null
  /** Whom each hero is helping, by id, if not themself. */
  private friends = new Map<number, number>()
  private walk: { path: Point[]; exploring: boolean; alerts: number; until?: Actor } | null = null
  private version = 0
  private listeners = new Set<() => void>()

  constructor() {
    const run = loadRun()
    if (!run) return
    try {
      this.game = Game.load(run)
    } catch {
      saveRun(null)
    }
    this.sounds.hear(this.game)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getVersion = (): number => this.version

  private changed(keep = true): void {
    this.version++
    this.sounds.hear(this.game)
    if (keep && this.game) this.saved = saveRun(this.game.over ? null : this.game.save())
    for (const listener of this.listeners) listener()
  }

  // ---- characters ----

  get roster(): Build[] {
    return [...Object.values(PRESETS), ...this.builds]
  }

  saveBuild(build: Build): void {
    const known = this.builds.some((b) => b.id === build.id)
    this.builds = known ? this.builds.map((b) => (b.id === build.id ? build : b)) : [...this.builds, build]
    this.saved = saveBuilds(this.builds)
    this.changed(false)
  }

  deleteBuild(id: string): void {
    this.builds = this.builds.filter((b) => b.id !== id)
    this.chosen = this.chosen.filter((c) => c !== id)
    this.saved = saveBuilds(this.builds)
    this.changed(false)
  }

  toggleSound(): void {
    this.sounds.toggle()
    this.changed(false)
  }

  // ---- the game ----

  /** Take a character into the party, or out of it. */
  choose(id: string): void {
    if (this.chosen.includes(id)) this.chosen = this.chosen.filter((c) => c !== id)
    else if (this.chosen.length < MAX_PARTY) this.chosen = [...this.chosen, id]
    this.changed(false)
  }

  goPlace(id: string): void {
    this.place = id
    this.changed(false)
  }

  /** Who's going down, with the leader first. */
  get party(): Build[] {
    return this.chosen.flatMap((id) => this.roster.find((b) => b.id === id) ?? [])
  }

  start(): void {
    const { party } = this
    if (!party.length) return
    this.game = new Game(party, party.reduce((sum, b) => sum + Math.floor(goldFor(b) - goldSpent(b)), 0), this.place)
    this.targetId = null
    this.friends.clear()
    this.walk = null
    this.changed()
  }

  /** Back to choosing a party. An unfinished game is lost. */
  leave(): void {
    this.game = null
    saveRun(null)
    this.changed()
  }

  /** Whether it's up to the player to do something. */
  get yours(): boolean {
    const { game } = this
    return !!game?.herosTurn && !(game.mode === 'combat' && game.hero.auto)
  }

  /** Let the computer play a hero in fights, or take over, even in the middle of a turn. */
  setAuto(id: number, on: boolean): void {
    this.act((game) => {
      game.party[id].auto = on
    })
  }

  /** Who the hero is aiming at: whoever was chosen, or else the nearest enemy in sight. */
  get target(): Actor | null {
    const { game } = this
    if (!game || game.over) return null
    const seen = game.inSight
    const plain = (m: Actor) => canSee(game.floor, game.hero, m)
    return seen.find((m) => m.id === this.targetId) ?? seen.find((m) => m.awake && plain(m)) ?? seen.find((m) => m.awake) ?? seen[0] ?? null
  }

  /** Whom the hero is helping: a companion who was chosen, or else themself. */
  get friend(): Hero {
    const { hero, living } = this.game!
    return living.find((h) => h.id === this.friends.get(hero.id)) ?? hero
  }

  help(id: number): void {
    this.friends.set(this.game!.hero.id, id)
    this.changed(false)
  }

  /** Whether anyone in the party could be helped now. */
  get canHelp(): boolean {
    const game = this.game!
    return game.living.length > 1 && this.yours && game.living.some((h) => h !== game.hero && game.options(null, h).some(isForFriend))
  }

  /** Pick a companion: to lead the way, or in a fight to be helped. */
  pick(id: number): void {
    const { game } = this
    if (!game || !this.yours) return
    if (game.mode === 'combat') return this.help(id)
    this.walk = null
    this.act((g) => g.lead(id))
  }

  /** Pick whoever comes after the one picked now. */
  pickNext(): void {
    const { living, mode, hero } = this.game!
    const now = mode === 'combat' ? this.friend : hero
    this.pick(living[(living.indexOf(now) + 1) % living.length].id)
  }

  /** Options in the order they're shown, which is also the order of the number keys. */
  get options(): Option[] {
    const options = this.game!.options(this.target, this.friend)
    return [...options.filter((o) => !isBonus(o)), ...options.filter(isBonus)]
  }

  aim(id: number): void {
    this.targetId = id
    this.changed(false)
  }

  nextTarget(): void {
    const seen = this.game!.inSight
    if (!seen.length) return
    const i = seen.findIndex((m) => m === this.target)
    this.aim(seen[(i + 1) % seen.length].id)
  }

  /** Change the game, and deal with it ending. */
  private act(change: (game: Game) => void): void {
    const game = this.game!
    if (game.over) return
    change(game)
    if (game.over) {
      const { party, level, depth, gold, killer, where } = game
      this.past = [{ name: nameList(party), className: party.length > 1 ? '' : party[0].character.className, level, depth, gold, killer, place: where }, ...this.past].slice(0, MOST_PAST)
      savePast(this.past)
    }
    this.changed()
  }

  perform(o: Option): void {
    this.act((game) => game.perform(o, isAimed(o) ? this.target : null, this.friend))
  }

  endTurn(): void {
    if (this.game?.mode === 'combat' && this.yours) this.act((game) => game.endTurn())
  }

  ambush(): void {
    const { target } = this
    if (target) this.act((game) => game.ambush(target))
  }

  rest(): void {
    this.act((game) => game.shortRest())
  }

  goOut(): void {
    this.act((game) => game.goOut())
  }

  comeBack(): void {
    this.act((game) => game.comeBack())
  }

  goUp(): void {
    this.act((game) => game.goUp())
  }

  climbDown(): void {
    this.act((game) => game.climbDown())
  }

  search(): void {
    this.walk = null
    this.act((game) => game.search())
  }

  pickLock(): void {
    this.act((game) => game.pickLock())
  }

  forceLock(): void {
    this.act((game) => game.forceLock())
  }

  descend(): void {
    this.act((game) => game.descend())
  }

  learn(id: string): void {
    this.act((game) => game.learn(id))
  }

  buy(id: PotionId): void {
    this.act((game) => game.buy(id))
  }

  toggleShield(): void {
    this.act((game) => game.toggleShield())
  }

  setAutoShield(hero: Hero, on: boolean): void {
    this.act(() => {
      hero.autoShield = on
    })
  }

  // ---- walking ----

  get canExplore(): boolean {
    const { game } = this
    return !!game && game.mode === 'explore' && game.inSight.length === 0 && (game.frontier ?? game.blockage) !== null
  }

  explore(): void {
    const { game } = this
    if (!this.canExplore) return
    const { frontier, alerts, blockage } = game!
    // With a monster in the only way on, go as far as seeing it, and leave the rest to the player.
    this.walk = frontier
      ? { path: game!.route(frontier)!, exploring: true, alerts }
      : { path: blockage!.path, exploring: true, alerts, until: blockage!.by }
    this.changed(false)
  }

  goTo(p: Point): void {
    const { game } = this
    if (!game || !this.yours) return
    if (game.mode === 'combat') {
      if (game.moves.has(at(p.x, p.y))) this.act((g) => g.move(p))
      return
    }
    if (game.occupant(p.x, p.y)) return
    const path = game.route(p)
    this.walk = path?.length ? { path, exploring: false, alerts: game.alerts } : null
    this.changed(false)
  }

  /** One step by keyboard, or a blow at whoever is there. */
  nudge(dx: number, dy: number): void {
    const { game } = this
    if (!game || !this.yours) return
    this.walk = null
    const p = { x: game.hero.x + dx, y: game.hero.y + dy }
    const who = game.occupant(p.x, p.y)
    if (who?.hero && game.mode === 'combat') return this.help(who.id)
    if (who && !who.hero) {
      this.targetId = who.id
      if (!who.awake) return this.ambush()
      const o = game.options(who).find((x) => x.kind === 'weapon' && !x.thrown)
      if (o) this.perform(o)
      else this.changed(false)
      return
    }
    if (game.mode === 'combat') this.goTo(p)
    else if (game.route(p)?.length === 1) this.act((g) => g.move(p))
  }

  get walking(): boolean {
    return this.walk !== null
  }

  stop(): void {
    if (!this.walk) return
    this.walk = null
    this.changed(false)
  }

  /** How long until something happens by itself, or null if it's up to the player. */
  get delay(): number | null {
    if (!this.game || this.game.over) return null
    if (!this.game.herosTurn) return MONSTER
    if (!this.yours) return COMPANION
    return this.walk ? STEP : null
  }

  /** What happens by itself: a step of a walk, a monster's turn, or something done by a hero the computer plays. */
  tick(): void {
    const { game, walk } = this
    if (!game || game.over) return
    if (!game.herosTurn) {
      this.walk = null
      this.act(monsterTurn)
      return
    }
    if (!this.yours) {
      this.walk = null
      this.act(companionStep)
      return
    }
    if (!walk) return
    const next = walk.path.shift()
    if (game.mode !== 'explore' || !next || apart(game.hero, next) !== 1) {
      this.walk = null
      this.changed()
      return
    }
    game.move(next)
    if (game.alerts !== walk.alerts || game.over || game.mode !== 'explore' || (walk.until && game.inSight.includes(walk.until))) this.walk = null
    else if (!walk.path.length) {
      this.walk = null
      if (walk.exploring) return this.canExplore ? this.explore() : this.changed()
    }
    this.changed(this.walk === null)
  }
}
