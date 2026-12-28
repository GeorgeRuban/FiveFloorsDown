import { type Session, numberOf } from '../app/session'
import type { Actor } from '../engine/actor'
import { ABILITIES, modifier } from '../engine/characters'
import { diceText, signed } from '../engine/dice'
import { LEVEL_XP, MAX_LEVEL } from '../engine/game'

function conditions(a: Actor): string[] {
  const out: string[] = []
  if (a.prone) out.push('Prone')
  if (a.poisoned) out.push('Poisoned')
  if (a.sapped) out.push('Sapped')
  if (a.slows.size) out.push('Slowed')
  if (a.turned) out.push('Turned')
  if (a.exposedTurns) out.push('Exposed')
  if (a.dodging) out.push('Dodging')
  if (a.disengaged) out.push('Disengaged')
  if (a.hidden) out.push('Hidden')
  if (a.shieldUp) out.push('Shield')
  if (a.concentration) out.push(a.character.spells.find((s) => s.id === a.concentration)!.name)
  return out
}

export function Health({ who }: { who: Actor }) {
  return (
    <div className="vitals">
      <div className="hp">
        <span><b>{who.hp}</b> / {who.maxHp} HP{who.tempHp > 0 && ` + ${who.tempHp} temporary`}</span>
        <div className="bar"><div style={{ width: `${(100 * who.hp) / who.maxHp}%` }} /></div>
      </div>
      <span><b>{who.ac}</b> AC</span>
    </div>
  )
}

export function States({ who }: { who: Actor }) {
  const list = conditions(who)
  return list.length > 0 && <p className="states">{list.map((s) => <span key={s}>{s}</span>)}</p>
}

/** What the hero has left to use. */
function resources(session: Session): string[] {
  const { hero, potions, gold, build } = session.game!
  const c = hero.character
  const out = [`${gold} GP`, `${potions.potion} Potion${potions.potion === 1 ? '' : 's'} of Healing`]
  if (potions.greater) out.push(`${potions.greater} of Greater Healing`)
  if (c.slots[0]) out.push(`Spell slots ${hero.slots[0]}/${c.slots[0]}${c.slots[1] ? ` and ${hero.slots[1]}/${c.slots[1]} of level 2` : ''}`)
  if (c.freeSpells.length) out.push(`Magic Initiate ${hero.freeSpells.size ? 'ready' : 'used'}`)
  const names: Record<string, string> = {
    secondWind: 'Second Wind', actionSurge: 'Action Surge', channel: 'Channel Divinity', rush: 'Adrenaline Rush', giant: 'Giant’s boon', breath: 'Breath Weapon',
  }
  for (const [pool, name] of Object.entries(names)) if (c.pools[pool]) out.push(`${name} ${hero.left(pool)}/${c.pools[pool]}`)
  if (c.relentless) out.push(`Relentless Endurance ${hero.relentlessLeft ? 'ready' : 'used'}`)
  if (c.inspired) out.push(`Heroic Inspiration ${hero.inspired ? 'ready' : 'used'}`)
  for (const w of c.weapons) if (w.thrown && w.count) out.push(`${w.name}s ${hero.held(w)}/${build.weapons[w.id]}`)
  return out
}

export default function HeroPanel({ session }: { session: Session }) {
  const game = session.game!
  const { hero, build, level, xp } = game
  const c = hero.character
  return (
    <section className="panel hero" aria-label="Your hero">
      <h2>{build.name}</h2>
      <p className="muted">
        Level {level} {c.species} {c.className} · {level < MAX_LEVEL ? `${xp}/${LEVEL_XP[level + 1]} XP` : `${xp} XP`}
      </p>
      <Health who={hero} />
      <States who={hero} />
      <p>{resources(session).join(' · ')}</p>
      {c.shield && (
        <label className="auto-shield">
          <input type="checkbox" checked={hero.autoShield} onChange={(e) => session.setAutoShield(e.target.checked)} /> Cast Shield when it would stop a hit
        </label>
      )}
      <details>
        <summary>Character sheet</summary>
        <table className="abilities">
          <thead><tr>{ABILITIES.map((a) => <th key={a} scope="col">{a.toUpperCase()}</th>)}</tr></thead>
          <tbody><tr>{ABILITIES.map((a) => <td key={a}>{c.abilities[a]} ({signed(modifier(c.abilities[a]))})</td>)}</tr></tbody>
        </table>
        <p>{c.armor}. Speed {c.speed} ft. Stealth {signed(c.stealth)}{c.noisy && ', with Disadvantage'}.</p>
        <p>{c.weapons.map((w) => `${w.name} ${diceText(w.dice, modifier(c.abilities[w.ability]) + (w.damageBonus ?? 0))}${w.mastery ? ` (${w.mastery})` : ''}`).join(', ')}.</p>
        {c.spells.length > 0 && <p>Magic: {[...c.spells.map((s) => s.name), ...(c.shield ? ['Shield'] : [])].join(', ')}.</p>}
        <ul>{c.traits.map((t) => <li key={t}>{t}</li>)}</ul>
      </details>
    </section>
  )
}

export function FoePanel({ session }: { session: Session }) {
  const { target, game } = session
  const foes = game!.inSight
  if (!target) return null
  return (
    <section className="panel foe" aria-label="Your target">
      <h2>{target.name} {numberOf(game!, target)}</h2>
      {target.awake ? <Health who={target} /> : <p className="muted">Unaware of you</p>}
      <States who={target} />
      {foes.length > 1 && (
        <div className="others">
          {foes.map((m) => (
            <button key={m.id} aria-pressed={m === target} onClick={() => session.aim(m.id)}>{m.name} {numberOf(game!, m)} <small>{m.hp}/{m.maxHp}</small></button>
          ))}
        </div>
      )}
    </section>
  )
}
