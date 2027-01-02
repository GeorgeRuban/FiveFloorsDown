/** What the game sounds like, with the sound effects of the Hero Combat Applet. */
import { sounds } from '../../hero-combat-applet/web/src/app/sound'
import type { GameEvent } from '../engine/fight'
import type { Game } from '../engine/game'

const SETTING = 'five-floors-sound'

/** Milliseconds between sounds that come at once, and the longest anything waits for its turn. */
const APART = 130
const LONGEST = 900
/** How often to hear feet on a long walk. */
const FEET = 240
/** Squares to the side of the map's middle that sound all the way left or right. */
const WIDE = 12

export type Cue = 'feet' | 'swing' | 'shot' | 'spell' | 'shimmer' | 'teleport' | 'hit' | 'crit' | 'fall' | 'thump' | 'heal' | 'find' | 'level' | 'door' | 'alarm' | 'won' | 'lost'

const PLAY: Record<Cue, (pan: number) => void> = {
  feet: (pan) => sounds.move('Running', FEET, pan, pan),
  swing: (pan) => sounds.swing(300, pan),
  shot: (pan) => sounds.missile(200, pan),
  spell: (pan) => sounds.ray(260, pan),
  shimmer: (pan) => sounds.move('Teleport', 450, pan, pan),
  teleport: (pan) => sounds.move('Teleport', 450, pan, pan),
  hit: (pan) => sounds.hit(pan, false),
  crit: (pan) => sounds.hit(pan, true),
  fall: (pan) => sounds.knockback(450, pan, pan),
  thump: (pan) => sounds.knockdown(pan),
  heal: (pan) => sounds.unstun(pan),
  find: (pan) => sounds.unstun(pan),
  level: () => sounds.victory(),
  door: (pan) => sounds.stand(500, pan),
  alarm: (pan) => {
    sounds.knockdown(pan)
    setTimeout(() => sounds.knockdown(pan), 180)
  },
  won: () => sounds.victory(),
  lost: (pan) => sounds.knockback(900, pan, pan),
}

/** What one thing that happened sounds like. */
export function cuesFor(e: GameEvent): Cue[] {
  const how: Cue[] = e.means === 'swing' || e.means === 'shot' || e.means === 'spell' ? [e.means] : []
  if (e.pop?.text === 'Level up!') return ['level']
  switch (e.kind) {
    case 'hit': return e.means === 'fall' ? ['fall'] : [...how, 'hit']
    case 'crit': return [...how, 'crit']
    case 'miss': return how.length ? how : ['swing']
    case 'heal': return ['heal']
    case 'down': return ['thump']
    case 'move': return e.means === 'teleport' ? ['teleport'] : e.means ? [] : ['feet']
    // A find has a star or an exclamation mark over it; learning, buying and describing rooms don't.
    case 'find': return e.pop ? ['find'] : []
    case 'info': return e.means === 'spell' || e.pop?.text === 'Shield!' ? ['shimmer'] : e.pop?.text === 'Prone' ? ['thump'] : []
  }
}

const openDoors = (game: Game): number => game.floor.tiles.reduce((n, t) => n + (t === 'open' ? 1 : 0), 0)

/** Listens to a game, and plays whatever is new in it. */
export class Sounds {
  on = read()
  private game: Game | null = null
  private last = 0
  private mode = ''
  private depth = 0
  private doors = 0
  private at = { x: 0, y: 0 }
  private walked = 0

  private readonly play: (cue: Cue, pan: number, wait: number) => void

  constructor(play = later) {
    this.play = play
  }

  toggle(): void {
    this.on = !this.on
    try {
      localStorage.setItem(SETTING, this.on ? 'on' : 'off')
    } catch {
      // Storage is unavailable, so it just isn't remembered.
    }
  }

  /** Take note of a game without playing what has already happened. */
  private follow(game: Game | null): void {
    this.game = game
    if (!game) return
    this.last = game.events.at(-1)?.id ?? 0
    this.mode = game.mode
    this.depth = game.depth
    this.doors = openDoors(game)
    this.at = { x: game.hero.x, y: game.hero.y }
  }

  hear(game: Game | null): void {
    const before = { last: this.last, mode: this.mode, depth: this.depth, doors: this.doors, at: this.at }
    if (!game || game !== this.game || !this.on) return this.follow(game)
    this.follow(game)
    const cues: { cue: Cue; pan: number }[] = []
    const middle = game.hero.x
    for (const e of game.events) {
      if (e.id <= before.last) continue
      const pan = e.pop && game.depth === before.depth ? Math.max(-1, Math.min(1, (e.pop.x - middle) / WIDE)) : 0
      for (const cue of cuesFor(e)) cues.push({ cue, pan })
    }
    if (game.depth === before.depth && this.doors > before.doors) cues.unshift({ cue: 'door', pan: 0 })
    if (game.mode === 'combat' && before.mode !== 'combat') cues.push({ cue: 'alarm', pan: 0 })
    if (game.over && game.mode !== before.mode) cues.push({ cue: game.mode === 'won' ? 'won' : 'lost', pan: 0 })
    const now = performance.now()
    if (game.mode === 'explore' && before.mode === 'explore' && (this.at.x !== before.at.x || this.at.y !== before.at.y) && now - this.walked >= FEET) {
      this.walked = now
      cues.unshift({ cue: 'feet', pan: 0 })
    }
    // A fireball among goblins is one bang, not six.
    const unlike = cues.filter((c, i) => cues.findIndex((x) => x.cue === c.cue) === i)
    unlike.forEach(({ cue, pan }, i) => this.play(cue, pan, Math.min(i * APART, LONGEST)))
  }
}

function read(): boolean {
  try {
    return localStorage.getItem(SETTING) !== 'off'
  } catch {
    return true
  }
}

function later(cue: Cue, pan: number, wait: number): void {
  if (wait) setTimeout(() => PLAY[cue](pan), wait)
  else PLAY[cue](pan)
}
