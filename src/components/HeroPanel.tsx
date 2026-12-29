import { type Session, numberOf } from '../app/session'
import { type Actor, Hero } from '../engine/actor'
import { ABILITIES, modifier } from '../engine/characters'
import { diceText, signed } from '../engine/dice'
import { LEVEL_XP, MAX_LEVEL } from '../engine/game'
import { RESISTANCE, spellItem, spellNames } from '../engine/spells'
import Icon from './Icon'
import { iconOf } from './icons'

function conditions(a: Actor): string[] {
  const out: string[] = []
  const spell = (id: string) => spellItem(id)?.name ?? (id.startsWith(RESISTANCE) ? `Resistance: ${id.slice(RESISTANCE.length)}` : id)
  if (a instanceof Hero && a.hp === 0) out.push(a.dead ? 'Dead' : a.stable ? 'Stable' : `Dying: ${a.successes} saved, ${a.failures} failed`)
  if (a.prone) out.push('Prone')
  if (a.poisoned) out.push('Poisoned')
  if (a.sappedBy.size) out.push('Sapped')
  if (a.slows.size) out.push('Slowed')
  if (a.turned) out.push('Turned')
  if (a.openings.length) out.push('Exposed')
  if (a.dodging) out.push('Dodging')
  if (a.disengaged) out.push('Disengaged')
  if (a.hidden) out.push('Hidden')
  if (a.shieldUp) out.push('Shield')
  if (a.raging) out.push('Raging')
  if (a.reckless) out.push('Reckless')
  if (a.favored) out.push('Divine Favor')
  if (a.sacred != null) out.push('Sacred Weapon')
  if (a.burning) out.push('On fire')
  for (const id of a.wards.keys()) out.push(id === 'bless' ? 'Blessed' : spell(id))
  if (a.concentration) out.push(`Concentrating on ${spell(a.concentration)}`)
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
  const { hero, potions, gold } = session.game!
  const { build } = hero
  const c = hero.character
  const out = [`${gold} GP`, `${potions.potion} Potion${potions.potion === 1 ? '' : 's'} of Healing`]
  if (potions.greater) out.push(`${potions.greater} of Greater Healing`)
  if (c.slots[0]) out.push(`Spell slots ${hero.slots[0]}/${c.slots[0]}${c.slots[1] ? ` and ${hero.slots[1]}/${c.slots[1]} of level 2` : ''}`)
  for (const id of c.freeSpells) out.push(`Free ${spellItem(id)!.name} ${hero.freeSpells.has(id) ? 'ready' : 'used'}`)
  const names: Record<string, string> = {
    rage: 'Rage', hands: 'Lay on Hands', secondWind: 'Second Wind', actionSurge: 'Action Surge', channel: 'Channel Divinity', rush: 'Adrenaline Rush', giant: 'Giant’s boon', breath: 'Breath Weapon',
  }
  for (const [pool, name] of Object.entries(names)) if (c.pools[pool]) out.push(`${name} ${hero.left(pool)}/${c.pools[pool]}`)
  if (c.relentless) out.push(`Relentless Endurance ${hero.relentlessLeft ? 'ready' : 'used'}`)
  if (c.inspired) out.push(`Heroic Inspiration ${hero.inspired ? 'ready' : 'used'}`)
  for (const w of c.weapons) if (w.thrown && w.count) out.push(`${w.name}s ${hero.held(w)}/${build.weapons[w.id]}`)
  return out
}

export default function HeroPanel({ session }: { session: Session }) {
  const game = session.game!
  const { hero, level } = game
  const xp = Math.floor(game.xp + 0.001)
  const c = hero.character
  return (
    <section className="panel hero" aria-label="Your hero">
      <h2><Icon path={iconOf(hero)} /> {hero.name}</h2>
      <p className="muted">
        Level {level} {c.species} {c.className} · {level < MAX_LEVEL ? `${xp}/${LEVEL_XP[level + 1]} XP` : `${xp} XP`}
      </p>
      <Health who={hero} />
      <States who={hero} />
      <p>{resources(session).join(' · ')}</p>
      {c.shield && (
        <label className="auto-shield">
          <input type="checkbox" checked={hero.autoShield} onChange={(e) => session.setAutoShield(hero, e.target.checked)} /> Cast Shield when it would stop a hit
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
        {c.spells.length > 0 && <p>Magic: {spellNames(c).join(', ')}.</p>}
        <ul>{c.traits.map((t) => <li key={t}>{t}</li>)}</ul>
      </details>
    </section>
  )
}

/** Everyone in the party, with whoever is acting marked. */
export function PartyPanel({ session }: { session: Session }) {
  const { game, friend } = session
  const { party, hero, mode, over } = game!
  if (party.length === 1) return null
  const fighting = mode === 'combat'
  const hint = over ? '' : !fighting ? 'Click someone to let them lead' : session.canHelp ? 'Click someone to use healing and help on them' : ''
  return (
    <section className="panel hero party" aria-label="Your party">
      <h2>The party {hint && <span className="muted">{hint}</span>}</h2>
      <ul>
        {party.map((h) => (
          <li key={h.id}>
            <button
              title={h.character.className} className={h === hero ? 'acting' : ''} disabled={h.dead || over || !session.yours}
              aria-pressed={h === (fighting ? friend : hero)} onClick={() => session.pick(h.id)}
            >
              <Icon path={iconOf(h)} />
              <b>{h.name}</b>
              {h.dead ? <span className="muted">Dead</span> : <span title={h.tempHp > 0 ? `${h.tempHp} Temporary Hit Points` : undefined}>{h.hp}/{h.maxHp}{h.tempHp > 0 && ` +${h.tempHp}`}</span>}
              <span className="bar"><span style={{ width: `${(100 * h.hp) / h.maxHp}%` }} /></span>
              {h.hp === 0 && !h.dead && <span className="warning">{h.stable ? 'Stable' : `Dying: ${h.successes} saved, ${h.failures} failed`}</span>}
            </button>
            {!h.dead && (
              <label className="auto">
                <input type="checkbox" checked={!!h.auto} disabled={over} onChange={(e) => session.setAuto(h.id, e.target.checked)} aria-label={`Computer plays ${h.name} in fights`} /> Computer
              </label>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function FoePanel({ session }: { session: Session }) {
  const { target, game } = session
  const foes = game!.inSight
  if (!target) return null
  return (
    <section className="panel foe" aria-label="Your target">
      <h2><Icon path={iconOf(target)} /> {target.name} {numberOf(game!, target)}</h2>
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
