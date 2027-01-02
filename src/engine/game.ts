/**
 * One descent into the dungeon, by the 2024 rules (SRD 5.2.1). Outside combat
 * one hero leads and the rest of the party follows; once monsters notice,
 * everyone rolls Initiative and takes turns, as in fight.ts.
 */
import { Actor, Hero } from './actor'
import { ADVENTURES, type Adventure } from './adventures'
import { type Build, ALWAYS_READY, CLASSES, hitDieOf, makeCharacter, spellsOn } from './build'
import { PROFICIENCY } from './characters'
import { type Edge, die, roll, rollD20, signed } from './dice'
import { ARMOR, WEAPONS } from './equipment'
import { Fight, POTIONS, type PotionId, type Step, d20Text, listed, withArticle, nameList, overPits } from './fight'
import { type Floor, HEIGHT, type Item, type Lock, type Loot, NEIGHBORS, type Pit, type Point, type Room, type Tile, WIDTH, apart, asKnown, at, canSee, canStep, onPit, pointOf, stepsFrom, visibleFrom, walkBetween } from './grid'
import { SIZE } from './floor'
import { MONSTERS } from './monsters'
import { random } from './rng'
import type { SpellItem } from './spells'

export const MAX_PARTY = 4
/** Short Rests allowed on each floor. */
export const SHORT_RESTS = 3
export const MAX_LEVEL = 3
/** Experience needed for each level. */
export const LEVEL_XP = [0, 0, 300, 900]
/** Rounds with no enemy in sight before a fight is over. */
const LOST_AFTER = 3
/** What a town takes of the gold brought back to it. */
const TAX = 0.1
/** The chance that a group has come to the way in while the party was in town: 1 in this many. */
const WANDER = 6
/** The same for each search or try at a lock, which takes 10 minutes. The original checks 1 in 6 every half hour. */
const WANDER_BY = 18
/** Difficulty Class to notice what's hidden. */
const HIDDEN = 15
/** How far a search reaches, in squares: 30 feet. */
const SEARCH = 6
/** How near to the party a wandering group can turn up, in squares. */
const CLOSE = 3
/** How near someone lying in wait lets the party come, in squares. */
const POUNCE = 2
/** Difficulty Class to leap clear of a pit or a falling spear. */
const LEAP = 13
/** Classes that can choose Perception as a skill, and are taken to have done so. */
const WATCHFUL = ['Barbarian', 'Fighter', 'Rogue']

/** A floor as the party left it. */
interface Level {
  floor: Floor
  monsters: Actor[]
  rests: number
  /** Whether there was nowhere left to go there. */
  done: boolean
}

export class Game extends Fight {
  /** Everyone who came down, living or dead. Their ids are their places here. */
  party: Hero[]
  /** Who leads outside combat, by id. */
  leader = 0
  level = 1
  /** Experience, which is shared evenly: this is what each of them has. */
  xp = 0
  gold: number
  /** Short Rests taken on this floor. */
  rests = 0

  monsters: Actor[] = []
  private unseenTurns = 0
  /** Groups the party is sneaking past. */
  unaware: number[] = []
  private met: number[] = []
  private nextId = 10
  /** Counts the times something new came into view, so a walk can stop. */
  alerts = 0
  kills = 0
  killer = ''

  /** Where the party has gone, by its id in adventures.ts. */
  where: string
  /** Whether the party is back in town, which it leaves by moving. */
  inTown = false
  /** Whether something will be waiting when the party comes back. */
  private wandering = false
  /** Gold found since the last visit to town. */
  untaxed = 0
  /** Keys found, by what they open. */
  keys: string[] = []
  /** Other floors that the party can go back to, by depth. */
  levels: Record<number, Level> = {}

  constructor(builds: Build[], gold: number, where = 'floors') {
    super()
    this.where = where
    this.party = builds.map((b, i) => new Hero(i, b))
    this.gold = gold
    this.potions = { potion: 2 * builds.length, greater: 0 }
    this.inTown = !!this.adventure.town
    this.enter(1)
  }

  get adventure(): Adventure {
    return ADVENTURES[this.where]
  }

  get onLastFloor(): boolean {
    return this.depth === this.adventure.floors
  }

  get depth(): number {
    return this.floor.depth
  }

  /** The party, but for the dead. */
  get living(): Hero[] {
    return this.party.filter((h) => !h.dead)
  }

  /** Those on their feet. */
  get standing(): Hero[] {
    return this.party.filter((h) => h.hp > 0)
  }

  /** Those who can see, or once everyone has fallen, whoever fell last. */
  get eyes(): Hero[] {
    return this.standing.length ? this.standing : this.living
  }

  /** Whoever the player is acting for: the hero whose turn it is, or else the leader. */
  get hero(): Hero {
    if (this.mode === 'combat') {
      const actor = this.byId(this.order[this.turn])
      if (actor instanceof Hero) return actor
    }
    return this.party[this.leader]
  }

  override get actor(): Actor {
    return this.mode === 'combat' ? super.actor : this.hero
  }

  get herosTurn(): boolean {
    return !this.over && this.actor.hero
  }

  /** What to call the party in the log. */
  private get us(): string {
    return this.living.length > 1 ? 'The party' : this.hero.name
  }

  byId(id: number): Actor {
    return this.party[id] ?? this.monsters.find((m) => m.id === id)!
  }

  get alive(): Actor[] {
    return this.monsters.filter((m) => m.hp > 0)
  }

  private sees(who: Actor[], m: Point): boolean {
    return who.some((h) => canSee(this.floor, h, m))
  }

  /** Living monsters the party can see, nearest first. */
  get inSight(): Actor[] {
    const { hero, eyes } = this
    return this.alive.filter((m) => !m.lurking && this.sees(eyes, m)).sort((a, b) => apart(a, hero) - apart(b, hero))
  }

  /** Whoever an actor would fight. Monsters leave the fallen alone. */
  enemiesOf(a: Actor): Actor[] {
    return a.hero ? this.alive : this.standing
  }

  /** Everyone on an actor's side, itself included. */
  protected sideOf(a: Actor): Actor[] {
    return a.hero ? this.living : this.alive
  }

  protected get everyone(): Actor[] {
    return [...this.living, ...this.alive]
  }

  /** Choose who goes first outside combat, and so who acts there. */
  lead(id: number): void {
    if (this.mode !== 'explore' || !this.living.some((h) => h.id === id)) throw new Error('Can’t lead now')
    this.leader = id
  }

  // ---- the dungeon ----

  /** Go to a floor: by the stairs with a mark, or else to a given spot, or else by one of the stairs down to it. */
  private enter(depth: number, { stairs = 0, mark, spot }: { stairs?: number; mark?: string; spot?: Point } = {}): void {
    // Without a town there's no going back.
    if (this.floor && this.adventure.town) this.levels[this.depth] = { floor: this.floor, monsters: this.alive, rests: this.rests, done: !this.frontier }
    const known = this.levels[depth]
    delete this.levels[depth]
    const { floor, monsters } = known ? { floor: known.floor, monsters: [] } : this.adventure.make(depth, this.living.length, stairs)
    const landing = mark && known ? Object.entries(floor.links ?? {}).find(([, m]) => m === mark)?.[0] : undefined
    const start = spot ?? (landing === undefined ? floor.start : pointOf(Number(landing)))
    this.floor = floor
    this.monsters = known?.monsters ?? []
    for (const h of this.party) h.x = h.y = -1
    for (const h of [this.hero, ...this.living.filter((x) => x !== this.hero)]) Object.assign(h, this.nearestFree(start))
    // Whoever is new here stands where they were put, unless the party came down on top of them.
    if (!known) this.monsters = monsters.map((m) => {
      const kind = MONSTERS[m.kind]
      const a = new Actor(this.nextId++, kind.stats, false, m)
      a.kind = kind.id
      a.xp = kind.xp
      a.perception = kind.perception
      a.gold = kind.gold
      a.shooter = kind.shooter ?? false
      a.group = m.group
      a.last = m.last ?? false
      a.stays = m.stays ?? false
      a.lurking = m.lurks ?? false
      a.holds = m.holds ?? null
      return a
    })
    for (const m of this.monsters) if (this.living.some((h) => this.at(h, m))) Object.assign(m, this.nearestFree(m))
    this.rests = known?.rests ?? 0
    this.unaware = []
    this.met = []
    this.log('info', `${this.us} ${this.living.length > 1 ? 'reaches' : 'steps onto'} floor ${depth}`)
    this.look()
    this.describe()
  }

  /** Mark what the party can see. */
  protected override look(): void {
    for (const h of this.standing) for (const i of visibleFrom(this.floor, h)) this.floor.seen[i] = true
  }

  /** Whether the stairs down are underfoot, and in a fight, whether everyone is close enough to go. */
  get atStairs(): boolean {
    const { hero } = this
    return !this.over && this.herosTurn && this.floor.tiles[at(hero.x, hero.y)] === 'down'
      && (this.mode === 'explore' || this.living.every((h) => apart(h, hero) <= 1))
  }

  /** Go down, resting on the landing: a Long Rest. */
  descend(): void {
    if (!this.atStairs) throw new Error('There are no stairs here')
    const { hero, floor } = this
    const here = at(hero.x, hero.y)
    const stairs = floor.tiles.slice(0, here).filter((t) => t === 'down').length
    const mark = floor.links?.[here]
    this.endCombat(false)
    // Only the first time: after that it would be too easy.
    if (!this.levels[this.depth + 1]) this.longRest('on the stairs')
    this.enter(this.depth + 1, { stairs, mark })
  }

  /** Whether these stairs lead up to a floor the party has been on. */
  get canGoUp(): boolean {
    return this.byWayOut && !this.inTown && !!this.levels[this.depth - 1] && this.inSight.length === 0
  }

  goUp(): void {
    if (!this.canGoUp) throw new Error('Can’t go up now')
    this.enter(this.depth - 1, { mark: this.floor.links?.[at(this.hero.x, this.hero.y)] })
    this.notice()
  }

  private get byWayOut(): boolean {
    return this.mode === 'explore' && this.floor.tiles[at(this.hero.x, this.hero.y)] === 'up'
  }

  /** Whether the party could go back to town. */
  get canGoOut(): boolean {
    return !!this.adventure.town && !this.inTown && this.byWayOut && this.inSight.length === 0
  }

  /** Go back to town for a Long Rest. It takes a day, and a share of what was found. */
  goOut(): void {
    if (!this.canGoOut) throw new Error('Can’t go out now')
    this.inTown = true
    const tax = Math.floor(this.untaxed * TAX)
    this.gold -= tax
    this.untaxed = 0
    if (tax) this.log('info', `${this.us} pays ${tax} gold pieces in tax at the gate of ${this.adventure.town}`)
    this.longRest(`in ${this.adventure.town}`)
    this.repair()
    this.rests = 0
    this.wandering = die(WANDER) === 1
  }

  /** A smith makes good what acid has eaten. */
  private repair(): void {
    const worse = this.living.filter((h) => h.rust > 0 || h.blunted.size > 0 || h.ruined)
    if (!worse.length) return
    for (const h of worse) {
      h.rust = 0
      h.blunted.clear()
      if (!h.ruined) continue
      h.build.armor ??= h.ruined
      h.ruined = null
      this.rebuild(h)
    }
    this.log('info', `A smith makes good what acid did to the gear of ${listed(worse.map((h) => h.name))}`)
  }

  protected override corrode(h: Actor): void {
    const armor = h instanceof Hero && ARMOR.find((a) => a.id === h.build.armor)
    if (!armor) return
    h.rust++
    if (armor.ac - h.rust > 10) return this.log('info', `Acid eats into ${h.name}’s armor: AC ${h.ac}`)
    h.rust = 0
    h.ruined = armor.id
    h.build.armor = null
    this.rebuild(h)
    this.log('info', `Acid destroys ${h.name}’s ${armor.name.toLowerCase()}: AC ${h.ac}`)
  }

  /** Leave town. Someone from this floor may have come this way since. */
  comeBack(): void {
    if (!this.inTown) throw new Error('Not in town')
    this.inTown = false
    if (!this.wandering) return
    this.wandering = false
    this.come()
  }

  /** A group that has left its room comes upon the party. */
  private come(): void {
    const groups = [...new Set(this.alive.filter((m) => !m.last && !m.stays).map((m) => m.group))]
    if (!groups.length) return
    const group = groups[Math.floor(random() * groups.length)]
    const members = this.alive.filter((m) => m.group === group)
    const known = asKnown(this.floor)
    const steps = stepsFrom(known, this.hero)
    const far = (p: Point) => steps.get(at(p.x, p.y)) ?? 0
    const free = (p: Point) => this.floor.tiles[at(p.x, p.y)] === 'floor' && far(p) >= CLOSE && !this.occupant(p.x, p.y)
    const inView = (p: Point) => this.standing.some((h) => canSee(this.floor, h, p))
    // They come from where they live, by doors the party may not know of, and are met where they first come into view.
    const way = walkBetween(known, members[0], this.hero) ?? []
    let first = way.find((p) => free(p) && inView(p))
    for (let i = way.length - 1; i >= 0 && !first; i--) {
      // Nothing of the way can be seen, so there's a door in it. They open it.
      const door = at(way[i].x, way[i].y)
      if (!['door', 'secret', 'locked'].includes(this.floor.tiles[door])) continue
      this.floor.tiles[door] = 'open'
      first = way.find((p) => free(p) && inView(p))
    }
    if (!first) return
    // If they were seen to use a hidden door, it's hidden no longer.
    const seen = new Set(this.standing.flatMap((h) => [...visibleFrom(this.floor, h)]))
    for (const p of way) if (this.floor.tiles[at(p.x, p.y)] === 'secret' && seen.has(at(p.x, p.y))) this.floor.tiles[at(p.x, p.y)] = 'open'
    // The rest are close behind.
    const near = [...stepsFrom(known, first)].sort((x, y) => x[1] - y[1]).map(([i]) => pointOf(i))
    for (const m of members) {
      m.lurking = false
      const spot = near.find((p) => free(p) && far(p) >= far(first)) ?? near.find(free)
      if (spot) Object.assign(m, spot)
    }
    this.look()
    this.met = this.met.filter((g) => g !== group)
    this.unaware = this.unaware.filter((g) => g !== group)
    this.notice()
  }

  /** Walking on from town means coming back first. */
  override move(to: Point): boolean {
    if (this.inTown) {
      const { alerts } = this
      this.comeBack()
      if (this.alerts !== alerts) return false
    }
    return super.move(to)
  }

  private longRest(where: string): void {
    for (const h of this.living) {
      h.bonusHp = 0
      h.tempHp = 0
      h.hp = h.maxHp
      h.clearSaves()
      h.slots = [...h.character.slots]
      h.freeSpells = new Set(h.character.freeSpells)
      h.uses = new Map(Object.entries(h.character.pools))
      h.inspired = h.character.inspired ?? false
      h.relentlessLeft = h.character.relentless ?? false
      h.hitDice = this.level
    }
    this.log('heal', `${this.us} takes a Long Rest ${where} and feels fresh`)
  }

  get canRest(): boolean {
    return this.mode === 'explore' && !this.inTown && this.rests < SHORT_RESTS && this.inSight.length === 0
  }

  /** A Short Rest: spend Hit Dice on lost Hit Points, and get back what comes back. */
  shortRest(): void {
    if (!this.canRest) throw new Error('Can’t rest now')
    this.rests++
    for (const h of this.living) this.restUp(h)
  }

  private restUp(h: Hero): void {
    const c = h.character
    const sides = hitDieOf(h.build)
    const before = h.hp
    let spent = 0
    while (h.hitDice > 0 && h.maxHp - h.hp >= Math.max(1, Math.floor(sides / 2) + h.mod('con') - 1)) {
      h.hitDice--
      spent++
      h.hp = Math.min(h.maxHp, h.hp + Math.max(1, die(sides) + h.mod('con')))
    }
    const back = [`regains ${h.hp - before} HP from ${spent} Hit ${spent === 1 ? 'Die' : 'Dice'}`]
    const restore = (pool: string, most: number) => {
      const max = c.pools[pool] ?? 0
      if (h.left(pool) < max) h.uses.set(pool, Math.min(max, h.left(pool) + most))
    }
    restore('secondWind', 1)
    restore('rage', 1)
    restore('channel', 1)
    restore('actionSurge', 1)
    restore('rush', 9)
    // A house rule, since there are few Long Rests to be had.
    if (h.slots[0] < c.slots[0]) {
      h.slots[0]++
      back.push('recovers a spell slot')
    }
    if (h.left('arcaneRecovery') > 0) {
      let levels = Math.ceil(this.level / 2)
      const had = levels
      if (levels >= 2 && h.slots[1] < c.slots[1]) {
        h.slots[1]++
        levels -= 2
      }
      while (levels > 0 && h.slots[0] < c.slots[0]) {
        h.slots[0]++
        levels--
      }
      if (levels < had) {
        h.spend('arcaneRecovery')
        back.push('recovers more by Arcane Recovery')
      }
    }
    this.log('heal', `${h.name} takes a Short Rest, ${back.join(' and ')}`)
  }

  // ---- getting stronger ----

  /** Work the character out again after a change, keeping what's been used. */
  private rebuild(h: Hero): void {
    const old = h.character
    const c = makeCharacter(h.build, this.level, h.magic)
    h.hp += Math.max(0, c.hp - old.hp)
    h.slots = [h.slots[0] + Math.max(0, c.slots[0] - old.slots[0]), h.slots[1] + Math.max(0, c.slots[1] - old.slots[1])]
    for (const [pool, n] of Object.entries(c.pools)) h.uses.set(pool, h.left(pool) + Math.max(0, n - (old.pools[pool] ?? 0)))
    for (const id of c.freeSpells) if (!old.freeSpells.includes(id)) h.freeSpells.add(id)
    const counts = new Map(old.weapons.map((w) => [w.id, w.count ?? 0]))
    h.character = c
    for (const w of c.weapons) {
      if (w.count) h.carried.set(w.id, (h.carried.get(w.id) ?? 0) + w.count - (counts.get(w.id) ?? 0))
    }
  }

  private gainXp(n: number): void {
    this.xp += n / this.living.length
    // Thirds don't add up exactly.
    while (this.level < MAX_LEVEL && this.xp > LEVEL_XP[this.level + 1] - 0.001) {
      this.level++
      for (const h of this.living) {
        h.hitDice++
        const down = h.hp === 0
        this.rebuild(h)
        if (down) h.hp = 0
        // One more, and another for each it had chosen that it now always has ready.
        const ready = ALWAYS_READY[h.build.className]?.[this.level] ?? []
        if (CLASSES[h.build.className].spells) h.newSpells += 1 + ready.filter((id) => h.build.spells.includes(id)).length
        this.log('find', `${h.name} reaches level ${this.level}!`, { ...this.spot(h), text: 'Level up!' })
      }
    }
  }

  /** Who has a new spell to choose, if anyone. */
  get learner(): Hero | null {
    return this.living.find((h) => this.learnableBy(h).length > 0) ?? null
  }

  /** Spells that whoever's turn it is to choose could learn. */
  get learnable(): SpellItem[] {
    return this.learner ? this.learnableBy(this.learner) : []
  }

  private learnableBy(h: Hero): SpellItem[] {
    const cls = CLASSES[h.build.className].spells
    if (!cls || h.newSpells === 0) return []
    const known = new Set([...h.build.spells, ...h.build.featSpells, ...h.build.humanSpells, ...h.character.spells.map((s) => s.id)])
    return spellsOn(cls.list).filter((s) => s.level > 0 && (s.level === 1 || h.character.slots[1] > 0) && !known.has(s.id))
  }

  learn(id: string): void {
    const h = this.learner
    const spell = this.learnable.find((s) => s.id === id)
    if (!h || !spell || this.mode === 'combat') throw new Error('Can’t learn that now')
    h.build.spells.push(id)
    h.newSpells--
    this.rebuild(h)
    this.log('find', `${h.name} learns ${spell.name}`)
  }

  /** Put the shield on, or away to use both hands. */
  toggleShield(): void {
    const { hero } = this
    if (this.mode !== 'explore' || !hero.ownsShield) throw new Error('Can’t do that now')
    hero.build.shield = !hero.build.shield
    this.rebuild(hero)
  }

  buy(id: PotionId): void {
    const { cost, name } = POTIONS[id]
    if (this.gold < cost || !this.atShop) throw new Error('Can’t buy that now')
    this.gold -= cost
    this.potions[id]++
    this.log('find', `${this.us} buys a ${name}`)
  }

  /** Whether there are potions for sale here: in town if there is one, or else from the peddler who works the stairs. */
  get atShop(): boolean {
    return this.adventure.town ? this.inTown : this.byWayOut
  }

  private pickUp(): void {
    for (const h of this.standing) {
      const here = this.floor.items.filter((i) => i.x === h.x && i.y === h.y && !i.hidden && (i.kind !== 'chest' || (!i.lock && this.mode === 'explore')))
      if (!here.length) continue
      this.floor.items = this.floor.items.filter((i) => !here.includes(i))
      for (const item of here) this.gain(item, h)
    }
  }

  /** Open a chest, which may have a trap. */
  private unpack(chest: Item & { kind: 'chest' }, finder: Hero): void {
    this.log('info', `${finder.name} opens the ${chest.name}`)
    if (chest.trapped) {
      const save = this.savingThrow(finder, 'dex', finder.saveBonus('dex'))
      if (save.total >= LEAP) this.log('info', `A spear falls from above, and misses (${save.text} vs DC ${LEAP})`)
      else this.mishap(finder, 'Falling Spear', [1, 6], 'piercing', `A spear falls on ${finder.name} (${save.text} vs DC ${LEAP})`)
    }
    if (!this.over) for (const item of chest.holds) this.gain(item, finder)
  }

  /** Someone is hurt by the dungeon itself. Outside a fight, friends get them back on their feet. */
  private mishap(h: Actor, what: string, dice: [number, number], type: string, how: string): void {
    const it = new Actor(-1, { ...h.character, name: what, giant: undefined }, false, { x: -99, y: -99 })
    this.means = 'fall'
    this.damage(it, h, [{ amount: roll(dice), type }], how)
    this.means = undefined
    if (this.mode === 'explore' && h instanceof Hero && h.hp === 0 && !h.dead) {
      h.regain(1)
      h.prone = false
      this.log('heal', `${h.name} comes round with 1 HP`, { ...this.spot(h), text: '+1' })
    }
  }

  private gain(item: Loot | Item, finder: Hero): void {
    const found = (what: string) => this.log('find', `${finder.name} finds ${what}`, { ...this.spot(finder), text: '★' })
    if (item.kind === 'gold') {
      this.gold += item.amount
      this.untaxed += item.amount
      found(`${item.amount} gold pieces`)
    } else if (item.kind === 'key') {
      this.keys.push(item.opens)
      found(`a ${item.name}`)
    } else if (item.kind === 'chest') this.unpack(item, finder)
    else if (item.kind === 'potion' || item.kind === 'greater') {
      this.potions[item.kind]++
      found(`a ${POTIONS[item.kind].name}`)
    } else if (!(item.kind === 'armor' ? this.gainArmor(finder, found) : this.gainWeapon(finder, found))) {
      this.gold += 25
      found('a jewel worth 25 gold pieces')
    }
  }

  /** The living, starting with whoever found something. */
  private from(finder: Hero): Hero[] {
    return [finder, ...this.living.filter((h) => h !== finder)]
  }

  /** Better armor for whoever it helps most. Returns whether there is any. */
  private gainArmor(finder: Hero, found: (what: string) => void): boolean {
    const fits = this.from(finder)
      .flatMap((h) => {
        const a = this.betterArmor(h)
        return a ? [{ h, a, more: a.ac - h.character.ac + h.rust }] : []
      })
      .sort((x, y) => y.more - x.more)
    if (!fits.length) return false
    const { h, a } = fits[0]
    h.build.armor = a.id
    h.rust = 0
    h.ruined = null
    this.rebuild(h)
    found(`${a.name.toLowerCase()} and ${h === finder ? 'puts it on' : `gives it to ${h.name}`}: AC ${h.character.ac}`)
    return true
  }

  /** The next armor up that a hero can wear without slowing down, if any. */
  private betterArmor(h: Hero): { id: string; name: string; ac: number } | null {
    const now = h.character
    const kinds = CLASSES[h.build.className].armor
    const better = ARMOR.filter((a) => kinds.includes(a.kind))
      .map((a) => ({ a, c: makeCharacter({ ...h.build, armor: a.id }, this.level, h.magic) }))
      .filter(({ c }) => c.ac > now.ac && c.speed >= now.speed)
      .sort((x, y) => x.c.ac - y.c.ac)
    return better[0] ? { id: better[0].a.id, name: better[0].a.name, ac: better[0].c.ac } : null
  }

  /** A magic weapon for whoever has the fewest and could use one. Returns whether anyone could. */
  private gainWeapon(finder: Hero, found: (what: string) => void): boolean {
    const got = (h: Hero) => Object.keys(h.magic).length
    for (const h of this.from(finder).sort((a, b) => got(a) - got(b))) {
      const { build, magic } = h
      const goes = h === finder ? '' : ` and gives it to ${h.name}`
      if (build.className === 'Wizard') {
        if (magic.wand) continue
        magic.wand = 1
        this.rebuild(h)
        found(`a +1 Wand of the War Mage${goes}: +1 to hit with spells`)
        return true
      }
      // A better one of what the hero already fights with.
      const all = WEAPONS.filter((w) => build.weapons[w.id] && !magic[w.id])
      const own = all.filter((w) => !w.thrown)
      const from = own.length ? own : all
      if (!from.length) continue
      const w = from[Math.floor(random() * from.length)]
      magic[w.id] = 1
      this.rebuild(h)
      found(`a +1 ${w.name}${(build.weapons[w.id] ?? 1) > 1 ? ' for each one carried' : ''}${goes}`)
      return true
    }
    return false
  }

  /** The way for the leader to walk somewhere outside combat, or null if there's none known. */
  route(to: Point): Point[] | null {
    const steps = this.reach(this.hero, Infinity)
    return steps.has(at(to.x, to.y)) ? Game.path(steps, at(to.x, to.y)) : null
  }

  /** Outside combat the others keep up with the leader, who has just left a square. */
  protected override follow(left: Point): void {
    const lead = this.hero
    const others = this.living.filter((h) => h !== lead)
    if (!others.length) return
    const steps = stepsFrom(this.floor, lead)
    const far = (p: Point) => steps.get(at(p.x, p.y)) ?? Infinity
    for (const h of others) if (apart(h, lead) === 0) this.place(h, left)
    others.sort((a, b) => far(a) - far(b))
    for (const h of others) {
      // Two steps at a time, so that stragglers catch up.
      for (let i = 0; i < 2; i++) {
        let best: Point | null = null
        for (const [dx, dy] of NEIGHBORS) {
          const p = { x: h.x + dx, y: h.y + dy }
          if (canStep(this.floor, h, dx, dy) && far(p) < far(best ?? h) && !this.occupant(p.x, p.y)) best = p
        }
        if (!best) break
        this.place(h, best)
      }
    }
  }

  /** The nearest place worth walking to: something to pick up, or the edge of what's been seen. */
  get frontier(): Point | null {
    return this.nearestNew(this.reach(this.hero, Infinity), (s) => s.cost)
  }

  /** When there's nowhere new to walk to but there is beyond a monster: that monster, and the way up to it. */
  get blockage(): { by: Actor; path: Point[] } | null {
    if (this.mode !== 'explore' || this.frontier) return null
    const steps = this.reach(this.hero, Infinity, true)
    const to = this.nearestNew(steps, (s) => s.weight)
    if (!to) return null
    const path = Game.path(steps, at(to.x, to.y))
    const isFoe = (p: Point) => this.alive.find((m) => this.at(m, p))
    const n = path.findIndex(isFoe)
    return n < 0 ? null : { by: isFoe(path[n])!, path: path.slice(0, n) }
  }

  private nearestNew(steps: Map<number, Step>, far: (s: Step) => number): Point | null {
    const { floor } = this
    let best: Point | null = null
    let bestCost = Infinity
    for (const [i, s] of steps) {
      if (s.cost === 0 || far(s) >= bestCost) continue
      const p = pointOf(i)
      const edge = NEIGHBORS.some(([dx, dy]) => !floor.seen[at(p.x + dx, p.y + dy)])
      const lock = () => NEIGHBORS.slice(0, 4).some(([dx, dy]) => floor.tiles[at(p.x + dx, p.y + dy)] === 'locked' && this.worthTrying(floor.doors?.[at(p.x + dx, p.y + dy)]))
      if (edge || lock() || floor.items.some((item) => item.x === p.x && item.y === p.y && !item.hidden && (item.kind !== 'chest' || !item.lock || this.worthTrying(item.lock)))) [best, bestCost] = [p, far(s)]
    }
    return best
  }

  /** The nearest stairs down that have been seen, if any. */
  get stairs(): Point | null {
    return this.nearestTile('down')
  }

  /** The nearest way out to town that has been seen, if any. */
  get wayOut(): Point | null {
    return this.adventure.town ? this.nearestTile('up') : null
  }

  private nearestTile(tile: Tile): Point | null {
    const { tiles, seen } = this.floor
    const all = tiles.flatMap((t, i) => (t === tile && seen[i] ? [pointOf(i)] : []))
    if (all.length < 2) return all[0] ?? null
    const steps = this.reach(this.hero, Infinity, true)
    const far = (p: Point) => steps.get(at(p.x, p.y))?.weight ?? Infinity
    return all.sort((a, b) => far(a) - far(b))[0]
  }

  /** See and be seen. Returns whether something new should stop a walk. */
  protected override arrive(me: Actor): boolean {
    this.look()
    if (!me.hero) return this.tread(me)
    const { alerts } = this
    this.describe()
    this.spy()
    if (this.tread(me)) return true
    this.pickUp()
    if (this.over) return true
    this.tryLock()
    return this.notice() || this.alerts !== alerts
  }

  // ---- what's hidden, and what's locked ----

  /** The room the leader is in, if there's anything to say about it. */
  get room(): Room | null {
    const here = at(this.hero.x, this.hero.y)
    return this.floor.rooms?.find((r) => r.squares.includes(here)) ?? null
  }

  /** What there is to say about it now. */
  get roomText(): string {
    const { room } = this
    if (!room) return ''
    const group = this.floor.rooms!.indexOf(room)
    return room.who && this.alive.some((m) => m.group === group) ? `${room.text} ${room.who}` : room.text
  }

  /** Say what a room is like, the first time. */
  private describe(): void {
    const { room } = this
    if (!room || room.entered) return
    room.entered = true
    this.log('find', `${room.name}: ${this.roomText}`)
  }

  private perceptionOf(h: Hero): number {
    return h.mod('wis') + (h.build.species === 'elf' || WATCHFUL.includes(h.build.className) ? PROFICIENCY : 0)
  }

  /** Secret doors and pits near someone that nobody has found, by any of their squares. */
  private secretsNear(h: Hero, squares: number): { doors: number[]; pits: Pit[] } {
    const near = (p: Point) => apart(h, p) <= squares && canSee(this.floor, h, p)
    const doors: number[] = []
    for (let y = h.y - squares; y <= h.y + squares; y++) {
      for (let x = h.x - squares; x <= h.x + squares; x++) if (x >= 0 && y >= 0 && this.floor.tiles[at(x, y)] === 'secret' && near({ x, y })) doors.push(at(x, y))
    }
    return { doors, pits: (this.floor.pits ?? []).filter((p) => !p.found && pitSquares(p).some(near)) }
  }

  /** Show what's been found. Returns what to call it. */
  private reveal({ doors, pits }: { doors: number[]; pits: Pit[] }): string[] {
    for (const i of doors) this.floor.tiles[i] = 'door'
    for (const p of pits) p.found = true
    if (doors.length || pits.length) this.look()
    return [...doors.map(() => 'a secret door'), ...pits.map(() => 'a pit under a trapdoor, and wedges it shut')]
  }

  /** Whoever is watchful enough sees what's hidden close by, without searching. */
  private spy(): void {
    if (this.mode !== 'explore' || !this.floor.rooms) return
    for (const h of this.standing) {
      if (10 + this.perceptionOf(h) < HIDDEN) continue
      const found = this.reveal(this.secretsNear(h, POUNCE))
      if (!found.length) continue
      this.alerts++
      this.log('find', `${h.name} notices ${listed(found)}`, { ...this.spot(h), text: '!' })
    }
  }

  /** Whether there could be anything to find. */
  get canSearch(): boolean {
    return this.mode === 'explore' && !this.inTown && !!this.floor.rooms && this.inSight.length === 0
  }

  /** Everyone looks for what's hidden, led by whoever is best at it. */
  search(): void {
    if (!this.canSearch) throw new Error('Can’t search now')
    const h = this.standing.reduce((a, b) => (this.perceptionOf(b) > this.perceptionOf(a) ? b : a))
    const d20 = rollD20(this.standing.length > 1 ? 1 : 0, h.lucky)
    const total = d20.value + this.perceptionOf(h)
    const found: string[] = []
    if (total >= HIDDEN) {
      const { hero, floor } = this
      found.push(...this.reveal(this.secretsNear(hero, SEARCH)))
      for (const i of floor.items) {
        if (apart(i, hero) > SEARCH || !canSee(floor, hero, i)) continue
        if (i.hidden) {
          i.hidden = false
          found.push('something hidden')
        }
        if (i.kind === 'chest' && i.trapped) {
          i.trapped = false
          found.push(`a trap on the ${i.name}, and disarms it`)
        }
      }
    }
    this.log(found.length ? 'find' : 'info', `${h.name} searches${this.standing.length > 1 ? ' with help' : ''} (Perception ${d20Text(d20)}${signed(this.perceptionOf(h))} = ${total} vs DC ${HIDDEN}) and finds ${found.length ? listed(found) : 'nothing'}`)
    this.pickUp()
    this.takeTime()
  }

  /** Ten minutes go by, in which something may turn up. */
  private takeTime(): void {
    if (!this.over && this.mode === 'explore' && die(WANDER_BY) === 1) this.come()
  }

  /** The pit under the leader's feet, found or not. */
  private get pitHere(): Pit | undefined {
    return this.floor.pits?.find((p) => onPit(p, this.hero))
  }

  /** Whether the leader stands on a pit that's been found. */
  get canClimbDown(): boolean {
    return this.mode === 'explore' && this.inSight.length === 0 && !!this.pitHere?.found
  }

  /** Go down a pit the slow way. */
  climbDown(): void {
    if (!this.canClimbDown) throw new Error('There’s no pit here')
    const { to } = this.pitHere!
    this.log('info', `${this.us} climbs down into the pit`)
    this.enter(this.depth + 1, { spot: to })
    this.notice()
  }

  /** Someone steps somewhere, perhaps onto a pit, which opens under everyone on it. Returns whether it did. */
  protected override tread(me: Actor): boolean {
    const pit = this.floor.pits?.find((p) => !p.found && onPit(p, me))
    if (!pit || overPits(me)) return false
    const fighting = this.mode === 'combat'
    pit.found = pit.open = true
    this.alerts++
    const on = this.everyone.filter((a) => onPit(pit, a) && !overPits(a))
    this.log('info', `The floor opens under ${nameList(on)}: a pit 20 ft deep`, { ...this.spot(me), text: 'Pit!' }, me)
    const fell: { a: Actor; text: string }[] = []
    for (const a of on) {
      // Whoever is down already is pulled clear.
      const save = a.hp > 0 ? this.savingThrow(a, 'dex', a.saveBonus('dex')) : null
      const text = save ? ` (${save.text} vs DC ${LEAP})` : ''
      if (save && save.total < LEAP) fell.push({ a, text })
      else this.log('info', `${a.name} ${save ? 'leaps' : 'is pulled'} clear${text}`, undefined, a)
      // In a fight those who fall climb straight out again, so as not to split it over two floors.
      const aside = fighting || fell.at(-1)?.a !== a ? this.nearestFree(a) : null
      if (aside) this.place(a, aside)
      this.drag(a)
    }
    for (const { a, text } of fell) {
      if (this.over) return true
      this.mishap(a, 'Pit', [2, 6], 'bludgeoning', `${a.name} falls 20 ft${text}`)
      if (this.mode !== 'combat' || a.hp === 0) continue
      this.log('info', `${a.name} climbs out, and lies Prone at the edge`, undefined, a)
      a.prone = true
      if (a === this.actor) this.getUp(a)
    }
    if (this.over || fighting) return true
    if (!fell.length) {
      this.wedge()
      return true
    }
    pit.open = false
    if (this.living.length > fell.length) this.log('info', 'The others climb down after')
    this.enter(this.depth + 1, { spot: pit.to })
    for (const { a } of fell) a.prone = true
    this.notice()
    if (this.mode === 'explore') for (const { a } of fell) a.prone = false
    return true
  }

  /** See to any pits left gaping, now that there's time. */
  private wedge(): void {
    for (const p of this.floor.pits ?? []) {
      if (!p.open) continue
      p.open = false
      this.log('info', `${this.us} wedges the trapdoor shut, so that the pit is safe to cross`)
    }
  }

  private worthTrying(lock?: Lock): boolean {
    return !!lock && (!lock.tried || (!!lock.key && this.keys.includes(lock.key)))
  }

  /** The lock in front of the leader, and what it's on. */
  get lock(): { on: Lock; name: string; door: number | null } | null {
    if (this.mode !== 'explore' || this.inTown) return null
    const { hero, floor } = this
    const chest = floor.items.find((i) => i.kind === 'chest' && i.lock && !i.hidden && this.at(hero, i))
    if (chest?.kind === 'chest') return { on: chest.lock!, name: chest.name, door: null }
    for (const [dx, dy] of NEIGHBORS.slice(0, 4)) {
      const i = at(hero.x + dx, hero.y + dy)
      const door = floor.tiles[i] === 'locked' ? floor.doors?.[i] : undefined
      if (door) return { on: door, name: door.name, door: i }
    }
    return null
  }

  /** Come up to a lock: open it with a key, or find that it's locked. */
  private tryLock(): void {
    const { lock } = this
    if (!lock) return
    const { on, name } = lock
    if (on.key && this.keys.includes(on.key)) {
      this.log('find', `${this.hero.name} has the key to the ${name}`)
      this.unlock()
    } else if (!on.tried) {
      this.alerts++
      this.log('info', `The ${name} ${name.endsWith('s') ? 'are' : 'is'} locked`)
    }
    on.tried = true
  }

  private unlock(): void {
    const { lock, floor, hero } = this
    if (lock!.door !== null) {
      floor.tiles[lock!.door] = 'open'
      this.look()
      this.notice()
      return
    }
    for (const i of floor.items) if (i.kind === 'chest' && this.at(hero, i)) delete i.lock
    this.pickUp()
  }

  /** Who's best at picking the lock in front of the party: someone who can use Thieves' Tools. */
  get picker(): { hero: Hero; bonus: number } | null {
    const able = this.lock ? this.standing.filter((h) => h.build.className === 'Rogue' || h.build.background === 'criminal') : []
    return best(able.map((hero) => ({ hero, bonus: hero.mod('dex') + PROFICIENCY })))
  }

  /** Who's best at forcing it. Soldiers are trained in Athletics. */
  get forcer(): { hero: Hero; bonus: number } | null {
    return this.lock && best(this.standing.map((hero) => ({ hero, bonus: hero.mod('str') + (hero.build.background === 'soldier' ? PROFICIENCY : 0) })))
  }

  pickLock(): void {
    const { lock, picker } = this
    if (!lock || !picker) throw new Error('Nobody can pick a lock here')
    const { hero, bonus } = picker
    const d20 = rollD20(0, hero.lucky)
    const total = d20.value + bonus
    const done = total >= lock.on.pick
    this.log(done ? 'find' : 'info', `${hero.name} ${done ? 'picks' : 'can’t pick'} the lock of the ${lock.name} (Thieves’ Tools ${d20Text(d20)}${signed(bonus)} = ${total} vs DC ${lock.on.pick})`)
    if (done) this.unlock()
    this.takeTime()
  }

  /** Break it open. Each try leaves it weaker. */
  forceLock(): void {
    const { lock, forcer } = this
    if (!lock || !forcer) throw new Error('There’s nothing to force here')
    const { hero, bonus } = forcer
    const d20 = rollD20(this.standing.length > 1 ? 1 : 0, hero.lucky)
    const total = d20.value + bonus
    const done = total >= lock.on.force
    this.log(done ? 'find' : 'info', `${hero.name} ${done ? 'forces' : 'can’t force'} the ${lock.name}${this.standing.length > 1 ? ' with help' : ''} (Athletics ${d20Text(d20)}${signed(bonus)} = ${total} vs DC ${lock.on.force})${done ? '' : ', but it gives a little'}`)
    if (!done) lock.on.force -= 5
    const near = this.alive.filter((m) => m.group === lock.on.wakes)
    if (done) this.unlock()
    if (near.length && this.mode === 'explore') {
      this.log('info', `The noise brings ${groupName(near)}`)
      this.comeOut(near)
      this.wake(near[0].group)
      this.alerts++
      this.fight(false)
    }
    this.takeTime()
  }

  /** Those lying in wait show themselves, and open any door they were behind. */
  private comeOut(group: Actor[]): void {
    for (const m of group) {
      for (const [dx, dy] of m.lurking ? NEIGHBORS : []) {
        const i = at(m.x + dx, m.y + dy)
        if (this.floor.tiles[i] === 'secret' || this.floor.tiles[i] === 'door') this.floor.tiles[i] = 'open'
      }
      m.lurking = false
    }
    this.look()
  }

  /** Whether a group lying in wait has let someone come near enough. */
  private pounces(group: Actor[]): boolean {
    const behind = (m: Actor) => NEIGHBORS.some(([dx, dy]) => this.floor.tiles[at(m.x + dx, m.y + dy)] === 'secret')
    return this.standing.some((h) => group.some((m) => apart(h, m) <= POUNCE && (canSee(this.floor, h, m) || behind(m))))
  }

  /** Check whether monsters notice the party. Returns whether anything happened. */
  private notice(): boolean {
    let news = false
    let alarmed = false
    let ambush = true
    for (const group of new Set(this.alive.filter((m) => !m.awake).map((m) => m.group))) {
      const members = this.alive.filter((m) => m.group === group)
      if (members.some((m) => m.lurking)) {
        if (!this.pounces(members)) continue
        const c = members[0].character
        const hide = rollD20(0, false).value + (c.stealth || members[0].mod('dex'))
        const spotter = best(this.standing.map((hero) => ({ hero, bonus: 10 + this.perceptionOf(hero) })))!
        this.comeOut(members)
        if (spotter.bonus < hide) {
          this.log('info', `${capital(groupName(members))} ${members.length > 1 ? 'spring' : 'springs'} out of hiding! (Stealth ${hide} vs passive Perception ${spotter.bonus})`, undefined, members[0])
          this.met.push(group)
          this.wake(group)
          this.alerts++
          for (const m of members) m.hidden = true
          this.fight(false, true)
          return true
        }
        this.log('info', `${spotter.hero.name} spots ${groupName(members)} lying in wait (passive Perception ${spotter.bonus} vs Stealth ${hide})`)
      }
      const watching = members.filter((m) => this.sees(this.standing, m))
      if (!watching.length) continue
      const names = groupName(members)
      if (!this.met.includes(group)) {
        this.met.push(group)
        news = true
        const best = Math.max(...members.map((m) => m.perception))
        // The clumsiest gives everyone away.
        const { total, check } = this.standing.map((h) => this.stealth(h)).reduce((a, b) => (b.total < a.total ? b : a))
        const how = `${check} vs ${best}`
        if (total >= best) {
          this.unaware.push(group)
          this.log('info', `${this.us} sees ${names}, unnoticed (${how})`)
        } else {
          this.log('info', `${names[0].toUpperCase()}${names.slice(1)} ${members.length > 1 ? 'notice' : 'notices'} ${this.living.length > 1 ? 'the party' : this.hero.name} (${how})`, undefined, members[0])
          this.wake(group)
          alarmed = true
          ambush = false
        }
      } else if (!this.unaware.includes(group)) {
        // Lost the party earlier, and now sees them again.
        this.wake(group)
        alarmed = true
        ambush = false
      } else if (watching.some((m) => this.standing.some((h) => apart(m, h) <= 2))) {
        this.wake(group)
        alarmed = true
      }
    }
    if (news || alarmed) this.alerts++
    if (alarmed) this.fight(ambush)
    return news || alarmed
  }

  private stealth(h: Hero): { total: number; check: string } {
    const c = h.character
    const d20 = rollD20(c.noisy ? -1 : 0, h.lucky)
    const total = d20.value + c.stealth
    return { total, check: `${this.living.length > 1 ? `${h.name}’s ` : ''}Stealth ${d20Text(d20)}${signed(c.stealth)} = ${total}` }
  }

  private wake(group: number): void {
    for (const m of this.alive) if (m.group === group) m.awake = true
    this.unaware = this.unaware.filter((g) => g !== group)
  }

  /** Attack a group that hasn't noticed. */
  ambush(target: Actor): void {
    if (this.mode !== 'explore' || target.awake || !this.inSight.includes(target)) throw new Error('Nobody to ambush')
    this.wake(target.group)
    this.fight(true)
  }

  // ---- combat ----

  /** Start a fight with everyone awake, or bring them into this one. */
  private fight(ambush: boolean, caught = false): void {
    const joining = this.alive.filter((m) => m.awake && !this.order.includes(m.id))
    if (this.mode === 'combat') {
      const actor = this.order[this.turn]
      for (const m of joining) this.rollInitiative(m, 0)
      this.sortOrder([...this.order, ...joining.map((m) => m.id)])
      this.turn = this.order.indexOf(actor)
      return
    }
    this.mode = 'combat'
    this.round = 1
    this.unseenTurns = 0
    for (const h of this.living) {
      h.hidden = ambush
      this.rollInitiative(h, (h.character.athlete ? 1 : 0) - (caught ? 1 : 0) as Edge)
    }
    for (const m of joining) this.rollInitiative(m, ambush ? -1 : 0)
    this.sortOrder([...this.living.map((h) => h.id), ...joining.map((m) => m.id)])
    this.turn = 0
    this.log('info', `Initiative: ${this.order.map((id) => `${this.byId(id).name} ${this.byId(id).initiative}`).join(', ')}${ambush || caught ? ' (surprise!)' : ''}`)
    this.startTurn()
  }

  /** The turn of someone at 0 Hit Points: a Death Saving Throw, unless they're Stable. */
  protected override clingToLife(h: Hero): void {
    if (!h.stable) {
      const d20 = rollD20(0, h.lucky).value
      if (d20 === 20) {
        h.regain(1)
        this.log('heal', `${h.name} rolls a 20 on a Death Saving Throw and comes round with 1 HP`, { ...this.spot(h), text: '+1' })
        this.getUp(h)
        return
      }
      const total = d20 + (h.blessed ? die(4) : 0)
      const saved = d20 > 1 && total >= 10
      if (saved) h.successes++
      else h.failures += d20 === 1 ? 2 : 1
      this.log('info', `${h.name} ${saved ? 'succeeds on' : 'fails'} a Death Saving Throw (${total}): ${this.dying(h)}`, { ...this.spot(h), text: saved ? '✓' : '✗' }, h)
      if (h.failures >= 3) return this.perish(h)
      if (h.successes >= 3) this.stabilize(h)
    }
    this.endTurn()
  }

  private dying(h: Hero): string {
    return `${Math.min(3, h.successes)} saved, ${Math.min(3, h.failures)} failed`
  }

  private endCombat(settle: boolean): void {
    if (this.mode !== 'combat') return
    this.mode = 'explore'
    this.order = []
    this.turn = this.round = 0
    for (const h of this.living) {
      h.refresh()
      h.prone = h.hidden = false
      h.sappedBy.clear()
      h.concentration = null
      h.wards.clear()
      h.calm()
      h.poisonedBy.clear()
      h.slows.clear()
      if (!settle) continue
      h.restock()
      // The others see to the fallen.
      if (h.hp === 0) {
        h.regain(1)
        this.log('heal', `${h.name} comes round with 1 HP`, { ...this.spot(h), text: '+1' })
      }
    }
    for (const m of this.alive) {
      m.awake = false
      m.turned = 0
      m.calm()
    }
    this.wedge()
  }

  /** Whether the party has shaken off everyone who was after it. */
  protected override brokenOff(me: Actor): boolean {
    if (!me.hero) return false
    this.unseenTurns = this.alive.some((m) => m.awake && this.sees(this.living, m)) ? 0 : this.unseenTurns + 1
    if (this.unseenTurns < LOST_AFTER * this.living.length) return false
    this.log('info', `${this.us} has shaken them off`)
    this.endCombat(true)
    return true
  }

  /** Take a dead monster out of the fight, and stop if nobody's left. */
  private fallen(who: Actor): void {
    for (const h of this.party) h.poisonedBy.delete(who.id)
    const wasTurn = this.leaveOrder(who)
    if (who.last && !this.alive.some((m) => m.last)) {
      this.mode = 'won'
      return
    }
    if (this.mode !== 'combat') return
    if (!this.alive.some((m) => m.awake)) this.endCombat(true)
    else if (wasTurn) this.startTurn()
  }

  protected down(foe: Actor, me: Actor, outright: boolean): void {
    if (foe instanceof Hero) this.drop(foe, me, outright)
    else this.die(foe)
  }

  /** A hero reaches 0 Hit Points. The last one standing takes the party with them. */
  private drop(h: Hero, me: Actor, outright: boolean): void {
    this.stopConcentrating(h)
    h.prone = true
    h.hidden = h.jaunting = false
    if (!this.standing.length) {
      this.killer = me.name
      this.log('down', `${h.name} falls to ${withArticle(me.name)} on floor ${this.depth}`, undefined, me)
      this.mode = 'dead'
    } else if (outright) this.perish(h)
    else {
      this.log('down', `${h.name} falls to ${me.hero ? me.name : withArticle(me.name)} and lies dying`, undefined, me)
      this.stepAside(h)
      if (this.actor === h) this.endTurn()
    }
  }

  /** A hero dies for good, while others fight on. */
  private perish(h: Hero): void {
    h.dead = true
    this.log('down', `${h.name} dies on floor ${this.depth}`, { ...this.spot(h), text: 'Dead' }, h)
    if (this.leader === h.id) this.leader = this.standing[0].id
    if (this.leaveOrder(h)) this.startTurn()
  }

  /** Damage to someone already at 0 Hit Points. */
  protected override worsen(h: Hero, amount: number, crit: boolean): void {
    if (amount <= 0) return
    h.stable = false
    h.failures += crit ? 2 : 1
    if (h.failures >= 3 || amount >= h.maxHp) this.perish(h)
    else this.log('info', `${h.name} is closer to death: ${this.dying(h)}`, undefined, h)
  }

  private die(foe: Actor): void {
    foe.concentration = null
    this.kills++
    this.log('down', `${foe.name} dies`)
    if (foe.gold) this.floor.items.push({ ...this.spot(foe), kind: 'gold', amount: roll(foe.gold) })
    if (foe.holds) this.floor.items.push({ ...this.spot(foe), ...foe.holds })
    this.gainXp(foe.xp)
    this.fallen(foe)
  }

  // ---- saving ----

  save(): string {
    return JSON.stringify(this, (_key, value: unknown) =>
      value instanceof Set ? { $set: [...value] } : value instanceof Map ? { $map: [...value] } : value)
  }

  /** Bring back a saved game. Throws if it's damaged. */
  static load(text: string): Game {
    const data = JSON.parse(text, (_key, value) =>
      value?.$set ? new Set(value.$set) : value?.$map ? new Map(value.$map) : value) as Game
    if (data.floor.tiles.length === SIZE.w * SIZE.h) spread(data.floor)
    if (data.floor.tiles.length !== WIDTH * HEIGHT) throw new Error('This save is from another version')
    data.where ??= 'floors'
    data.inTown ??= false
    data.untaxed ??= 0
    data.wandering ??= false
    data.keys ??= []
    data.levels ??= {}
    for (const m of data.monsters) m.last ??= m.kind === 'ogre'
    const { party } = data as unknown as { party?: Hero[] }
    if (!party) return Game.loadSolo(data as Game & OldGame)
    const game = Object.assign(Object.create(Game.prototype) as Game, data)
    game.party = party.map((h) => Object.assign(Object.create(Hero.prototype) as Hero, h))
    game.monsters = data.monsters.map((a) => Object.assign(Object.create(Actor.prototype) as Actor, a))
    // Older saves lack this.
    for (const level of Object.values(game.levels)) level.monsters = level.monsters.map((a) => Object.assign(Object.create(Actor.prototype) as Actor, a))
    for (const a of [...game.party, ...game.monsters]) {
      a.lurking ??= false
      a.holds ??= null
      a.witheredBy ??= new Map()
      a.blunted ??= new Map()
      a.rust ??= 0
      a.attached ??= null
    }
    return game
  }

  /** A game saved before there were parties. */
  private static loadSolo(data: Game & OldGame): Game {
    const { hero, build, magic, ownsShield, hitDice, newSpells, ...rest } = data
    const fresh = () => ({ slows: new Map(), sappedBy: new Set(), sickBy: new Map(), wards: new Map(), witheredBy: new Map(), openings: [], concentration: null })
    const game = Object.assign(Object.create(Game.prototype) as Game, rest)
    game.leader = 0
    game.unseenTurns = 0
    game.party = [Object.assign(new Hero(0, build), hero, fresh(), { build, magic, ownsShield, hitDice, newSpells })]
    game.monsters = data.monsters.map((a) => Object.assign(new Actor(a.id, a.character, false, a), a, fresh()))
    return game
  }
}

const pitSquares = ({ x, y }: Point): Point[] => [{ x, y }, { x: x + 1, y }, { x, y: y + 1 }, { x: x + 1, y: y + 1 }]

const capital = (text: string): string => text[0].toUpperCase() + text.slice(1)

const best = <T extends { bonus: number }>(from: T[]): T | null =>
  from.length ? from.reduce((a, b) => (b.bonus > a.bonus ? b : a)) : null

/** What a lone hero's game kept in place of a party. */
type OldGame = { hero: Actor } & Pick<Hero, 'build' | 'magic' | 'ownsShield' | 'hitDice' | 'newSpells'>

/** Move a floor saved when sheets were smaller onto one of today's. */
function spread(floor: Floor): void {
  const wide = <T>(from: T[], rest: T): T[] => Array.from({ length: WIDTH * HEIGHT }, (_, i) => {
    const { x, y } = pointOf(i)
    return x < SIZE.w && y < SIZE.h ? from[y * SIZE.w + x] : rest
  })
  floor.tiles = wide(floor.tiles, 'wall')
  floor.seen = wide(floor.seen, false)
  floor.size = SIZE
}

/** "a Wolf", "2 Skeletons and a Zombie". */
export function groupName(members: Actor[]): string {
  const counts = new Map<string, number>()
  for (const m of members) counts.set(m.name, (counts.get(m.name) ?? 0) + 1)
  return listed([...counts].map(([name, n]) => (n > 1 ? `${n} ${name === 'Wolf' ? 'Wolves' : `${name}s`}` : withArticle(name))))
}
