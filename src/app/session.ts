/** The state behind the interface: the hero being played, and everyone waiting to be. */
import type { Actor } from '../engine/actor'
import { monsterTurn } from '../engine/ai'
import { type Build, PRESETS, goldFor, goldSpent } from '../engine/build'
import { type Point, apart, at } from '../engine/floor'
import { Game, type Option, type PotionId, isBonus, isHarm } from '../engine/game'
import { type PastRun, loadBuilds, loadPast, loadRun, saveBuilds, savePast, saveRun } from './saved'

/** A number to tell a monster from others of its kind in the same group, or empty if there are none. */
export function numberOf(game: Game, m: Actor): string {
  const alike = game.monsters.filter((x) => x.kind === m.kind && x.group === m.group)
  return alike.length > 1 ? String(alike.indexOf(m) + 1) : ''
}

/** Milliseconds between steps of a walk, and between monsters' turns. */
const STEP = 45
const MONSTER = 380
const MOST_PAST = 10

export class Session {
  builds: Build[] = loadBuilds()
  past: PastRun[] = loadPast()
  /** Whether the browser is keeping things. */
  saved = true
  game: Game | null = null
  private targetId: number | null = null
  private walk: { path: Point[]; exploring: boolean; alerts: number } | null = null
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
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getVersion = (): number => this.version

  private changed(keep = true): void {
    this.version++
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
    this.saved = saveBuilds(this.builds)
    this.changed(false)
  }

  // ---- the game ----

  start(build: Build): void {
    this.game = new Game(build, Math.floor(goldFor(build) - goldSpent(build)))
    this.targetId = null
    this.walk = null
    this.changed()
  }

  /** Back to choosing a hero. An unfinished game is lost. */
  leave(): void {
    this.game = null
    saveRun(null)
    this.changed()
  }

  /** Who the hero is aiming at: whoever was chosen, or else the nearest enemy in sight. */
  get target(): Actor | null {
    const { game } = this
    if (!game || game.over) return null
    const seen = game.inSight
    return seen.find((m) => m.id === this.targetId) ?? seen.find((m) => m.awake) ?? seen[0] ?? null
  }

  /** Options in the order they're shown, which is also the order of the number keys. */
  get options(): Option[] {
    const options = this.game!.options(this.target)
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
      const { build, level, depth, gold, killer } = game
      this.past = [{ name: build.name, className: build.className, level, depth, gold, killer }, ...this.past].slice(0, MOST_PAST)
      savePast(this.past)
    }
    this.changed()
  }

  perform(o: Option): void {
    this.act((game) => game.perform(o, isHarm(o) ? this.target : null))
  }

  endTurn(): void {
    if (this.game?.mode === 'combat' && this.game.herosTurn) this.act((game) => game.endTurn())
  }

  ambush(): void {
    const { target } = this
    if (target) this.act((game) => game.ambush(target))
  }

  rest(): void {
    this.act((game) => game.shortRest())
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

  setAutoShield(on: boolean): void {
    this.act((game) => {
      game.hero.autoShield = on
    })
  }

  // ---- walking ----

  get canExplore(): boolean {
    const { game } = this
    return !!game && game.mode === 'explore' && game.inSight.length === 0 && game.frontier !== null
  }

  explore(): void {
    const { game } = this
    if (!this.canExplore) return
    this.walk = { path: game!.route(game!.frontier!)!, exploring: true, alerts: game!.alerts }
    this.changed(false)
  }

  goTo(p: Point): void {
    const { game } = this
    if (!game || !game.herosTurn) return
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
    if (!game || !game.herosTurn) return
    this.walk = null
    const p = { x: game.hero.x + dx, y: game.hero.y + dy }
    const who = game.occupant(p.x, p.y)
    if (who) {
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
    return this.walk ? STEP : null
  }

  /** What happens by itself: a step of a walk, or a monster's turn. */
  tick(): void {
    const { game, walk } = this
    if (!game || game.over) return
    if (!game.herosTurn) {
      this.walk = null
      this.act(monsterTurn)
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
    if (game.alerts !== walk.alerts || game.over || game.mode !== 'explore') this.walk = null
    else if (!walk.path.length) {
      this.walk = null
      if (walk.exploring) return this.canExplore ? this.explore() : this.changed()
    }
    this.changed(this.walk === null)
  }
}
