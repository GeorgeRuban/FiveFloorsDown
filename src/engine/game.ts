/**
 * One descent into the dungeon, by the 2024 rules (SRD 5.2.1). Outside combat
 * one hero leads and the rest of the party follows; once monsters notice,
 * everyone rolls Initiative and takes turns, as in fight.ts.
 */
import { Actor, Hero } from './actor'
import { type Build, ALWAYS_READY, CLASSES, hitDieOf, makeCharacter, spellsOn } from './build'
import { die, roll, rollD20, signed } from './dice'
import { ARMOR, WEAPONS } from './equipment'
import { Fight, POTIONS, type PotionId, d20Text, listed, withArticle } from './fight'
import { FLOORS, makeFloor } from './floor'
import { HEIGHT, type Item, NEIGHBORS, type Point, WIDTH, apart, at, canSee, canStep, pointOf, stepsFrom, visibleFrom } from './grid'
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

  constructor(builds: Build[], gold: number) {
    super()
    this.party = builds.map((b, i) => new Hero(i, b))
    this.gold = gold
    this.potions = { potion: 2 * builds.length, greater: 0 }
    this.enter(1)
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
    return this.alive.filter((m) => this.sees(eyes, m)).sort((a, b) => apart(a, hero) - apart(b, hero))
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

  private enter(depth: number): void {
    const { floor, monsters } = makeFloor(depth, this.living.length)
    this.floor = floor
    this.monsters = []
    for (const h of this.party) h.x = h.y = -1
    for (const h of [this.hero, ...this.living.filter((x) => x !== this.hero)]) Object.assign(h, this.nearestFree(floor.start))
    this.monsters = monsters.map((m) => {
      const kind = MONSTERS[m.kind]
      const a = new Actor(this.nextId++, kind.stats, false, m)
      a.kind = kind.id
      a.xp = kind.xp
      a.perception = kind.perception
      a.gold = kind.gold
      a.shooter = kind.shooter ?? false
      a.group = m.group
      return a
    })
    this.rests = 0
    this.unaware = []
    this.met = []
    this.log('info', `${this.us} ${this.living.length > 1 ? 'reaches' : 'steps onto'} floor ${depth}`)
    this.look()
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
    this.endCombat(false)
    this.longRest()
    this.enter(this.depth + 1)
  }

  private longRest(): void {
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
    this.log('heal', `${this.us} takes a Long Rest on the stairs and feels fresh`)
  }

  get canRest(): boolean {
    return this.mode === 'explore' && this.rests < SHORT_RESTS && this.inSight.length === 0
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
    if (this.gold < cost || this.mode !== 'explore' || this.floor.tiles[at(this.hero.x, this.hero.y)] !== 'up') throw new Error('Can’t buy that now')
    this.gold -= cost
    this.potions[id]++
    this.log('find', `${this.us} buys a ${name}`)
  }

  /** Whether the peddler who works the stairs is here. */
  get atShop(): boolean {
    return this.mode === 'explore' && this.floor.tiles[at(this.hero.x, this.hero.y)] === 'up'
  }

  private pickUp(): void {
    for (const h of this.standing) {
      const here = this.floor.items.filter((i) => i.x === h.x && i.y === h.y)
      if (!here.length) continue
      this.floor.items = this.floor.items.filter((i) => !here.includes(i))
      for (const item of here) this.gain(item, h)
    }
  }

  private gain(item: Item, finder: Hero): void {
    const found = (what: string) => this.log('find', `${finder.name} finds ${what}`, { ...this.spot(finder), text: '★' })
    if (item.kind === 'gold') {
      this.gold += item.amount
      found(`${item.amount} gold pieces`)
    } else if (item.kind === 'potion' || item.kind === 'greater') {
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
        return a ? [{ h, a, more: a.ac - h.character.ac }] : []
      })
      .sort((x, y) => y.more - x.more)
    if (!fits.length) return false
    const { h, a } = fits[0]
    h.build.armor = a.id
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
    const { floor } = this
    let best: Point | null = null
    let bestCost = Infinity
    for (const [i, s] of this.reach(this.hero, Infinity)) {
      if (s.cost === 0 || s.cost >= bestCost) continue
      const p = pointOf(i)
      const edge = NEIGHBORS.some(([dx, dy]) => !floor.seen[at(p.x + dx, p.y + dy)])
      if (edge || floor.items.some((item) => item.x === p.x && item.y === p.y)) [best, bestCost] = [p, s.cost]
    }
    return best
  }

  /** The stairs down, if they've been seen. */
  get stairs(): Point | null {
    const i = this.floor.tiles.indexOf('down')
    return i >= 0 && this.floor.seen[i] ? pointOf(i) : null
  }

  /** See and be seen. Returns whether something new should stop a walk. */
  protected override arrive(me: Actor): boolean {
    this.look()
    if (!me.hero) return false
    this.pickUp()
    return this.notice()
  }

  /** Check whether monsters notice the party. Returns whether anything happened. */
  private notice(): boolean {
    let news = false
    let alarmed = false
    let ambush = true
    for (const group of new Set(this.alive.filter((m) => !m.awake).map((m) => m.group))) {
      const members = this.alive.filter((m) => m.group === group)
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
  private fight(ambush: boolean): void {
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
      this.rollInitiative(h, h.character.athlete ? 1 : 0)
    }
    for (const m of joining) this.rollInitiative(m, ambush ? -1 : 0)
    this.sortOrder([...this.living.map((h) => h.id), ...joining.map((m) => m.id)])
    this.turn = 0
    this.log('info', `Initiative: ${this.order.map((id) => `${this.byId(id).name} ${this.byId(id).initiative}`).join(', ')}${ambush ? ' (surprise!)' : ''}`)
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
    if (who.kind === 'ogre' && !this.alive.some((m) => m.kind === 'ogre')) {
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
    if (data.floor.tiles.length !== WIDTH * HEIGHT) throw new Error('This save is from another version')
    const { party } = data as unknown as { party?: Hero[] }
    if (!party) return Game.loadSolo(data as Game & OldGame)
    const game = Object.assign(Object.create(Game.prototype) as Game, data)
    game.party = party.map((h) => Object.assign(Object.create(Hero.prototype) as Hero, h))
    game.monsters = data.monsters.map((a) => Object.assign(Object.create(Actor.prototype) as Actor, a))
    // Older saves lack this.
    for (const a of [...game.party, ...game.monsters]) a.witheredBy ??= new Map()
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

/** What a lone hero's game kept in place of a party. */
type OldGame = { hero: Actor } & Pick<Hero, 'build' | 'magic' | 'ownsShield' | 'hitDice' | 'newSpells'>

export const isLast = (depth: number): boolean => depth === FLOORS

/** "a Wolf", "2 Skeletons and a Zombie". */
export function groupName(members: Actor[]): string {
  const counts = new Map<string, number>()
  for (const m of members) counts.set(m.name, (counts.get(m.name) ?? 0) + 1)
  return listed([...counts].map(([name, n]) => (n > 1 ? `${n} ${name === 'Wolf' ? 'Wolves' : `${name}s`}` : withArticle(name))))
}
