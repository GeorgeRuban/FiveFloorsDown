import type { Hero } from '../engine/actor'
import { type Session, numberOf } from '../app/session'
import { type Option, POTIONS, type PotionId, isBonus, isForFriend, isHarm, nameList, optionName, rushGain } from '../engine/fight'
import { SHORT_RESTS, groupName } from '../engine/game'
import { signed } from '../engine/dice'

const NOTES: Partial<Record<Option['kind'], string>> = {
  dash: 'Move again this turn',
  detach: 'Before it drains any more',
  cunningDash: 'Move again this turn',
  disengage: 'Leave reach safely',
  cunningDisengage: 'Leave reach safely',
  dodge: 'Attacks against you have Disadvantage',
  jaunt: 'Then choose a square within 30 ft',
  steadyAim: 'Advantage on your next attack, but no moving',
  actionSurge: 'Another action this turn',
  rage: 'Half damage from weapons, +2 damage with Strength, but no spells',
  reckless: 'Advantage on Strength attacks, but attacks against you have it too',
  sacredWeapon: 'Charisma added to melee attack rolls this fight',
  firstAid: 'Wisdom check, DC 10, to stop them dying',
}

const pct = (n: number) => `${Math.round(n * 100)}%`

/** One thing the hero can do, with the odds. */
function OptionButton({ session, option: o, index }: { session: Session; option: Option; index: number }) {
  const game = session.game!
  const me = game.hero
  const p = game.preview(o, isHarm(o) ? session.target : null, me)
  const notes: string[] = []
  if (p) {
    if (p.chance < 1) notes.push(pct(p.chance))
    notes.push(p.dice)
    if (p.why) notes.push(p.why)
    if (p.cover) notes.push(`+${p.cover} AC: someone in the way`)
    if (p.soak !== 1) notes.push(p.soak === 0 ? 'Immune' : p.soak < 1 ? 'Resisted' : 'Vulnerable')
    if (p.targets > 1) notes.push(`hits ${p.targets}`)
  }
  if (isForFriend(o) && game.living.length > 1) {
    const on = o.kind === 'spell' && (o.spell.kind === 'aid' || o.spell.kind === 'concentration') ? game.helped(me, o.spell, session.friend) : [session.friend]
    notes.push(`for ${nameList(on)}`)
  }
  const extra = o.kind === 'spell' ? o.spell.note : o.kind === 'weapon' ? !o.offhand && o.weapon.mastery : NOTES[o.kind]
  if (extra) notes.push(extra)
  if (o.kind === 'potion' || o.kind === 'greater') notes.push(`${game.potions[o.kind]} left`)
  if (o.kind === 'secondWind' || o.kind === 'rage') notes.push(`${me.left(o.kind)} left`)
  if (o.kind === 'adrenalineRush') notes.push('Dash', rushGain(me), `${me.left('rush')} left`)
  if (o.kind === 'sacredWeapon') notes.push(`${me.left('channel')} left`)
  if (o.kind === 'weapon' && o.thrown) notes.push(`${me.held(o.weapon)} left`)
  if (o.kind === 'spell') {
    const { spell } = o
    if (spell.pool) notes.push(`${me.left(spell.pool)} left`)
    else if (spell.kind === 'spirit' && me.concentration === spell.id) notes.push('already cast')
    else if (spell.level > 0) notes.push(me.hasFree(spell) ? 'free' : `level ${me.slotFor(spell.level)} slot`)
  }
  return (
    <button className="option" onClick={() => session.perform(o)}>
      <strong>{index < 9 && <kbd>{index + 1}</kbd>}{optionName(o)}</strong>
      <small>{notes.join(' · ')}</small>
      {!!p?.friends && <small className="warning">Catches {p.friends === 1 ? 'a companion' : `${p.friends} companions`} too</small>}
    </button>
  )
}

/** Choosing whom healing and other help goes to. */
function Helping({ session }: { session: Session }) {
  if (!session.canHelp) return null
  const { hero, living } = session.game!
  return (
    <section className="helping" aria-label="Who to help">
      <h2>Use healing and help on:</h2>
      <div className="options">
        {living.map((h) => (
          <button key={h.id} aria-pressed={h === session.friend} onClick={() => session.help(h.id)}>
            {h === hero ? 'Self' : h.name} <small>{h.hp}/{h.maxHp}</small>
          </button>
        ))}
      </div>
    </section>
  )
}

export default function Actions({ session }: { session: Session }) {
  const { mode, inTown } = session.game!
  if (mode === 'combat') return <Fighting session={session} />
  return inTown ? <InTown session={session} /> : <Exploring session={session} />
}

function Fighting({ session }: { session: Session }) {
  const game = session.game!
  if (!game.herosTurn) return <div className="actions"><p className="muted">{game.actor.name}’s turn…</p></div>
  if (!session.yours) {
    return (
      <div className="actions">
        <div className="turn-end">
          <button onClick={() => session.setAuto(game.hero.id, false)}><kbd>C</kbd>Take over {game.hero.name}</button>
          <span className="muted">The computer is playing {game.hero.name}.</span>
        </div>
      </div>
    )
  }
  if (game.hero.jaunting) return <div className="actions"><p><strong>Choose a square to teleport to.</strong></p></div>
  const all = session.options
  const actions = all.filter((o) => !isBonus(o))
  const bonuses = all.filter(isBonus)
  const { target } = session
  return (
    <div className="actions">
      <Helping session={session} />
      <section aria-label="Action">
        <h2>Action{target ? <span className="muted"> at the {target.name} {numberOf(game, target)}</span> : <span className="muted">: nobody in sight</span>}</h2>
        <div className="options">
          {actions.length ? actions.map((o, i) => <OptionButton key={i} session={session} option={o} index={i} />) : <span className="muted">Used</span>}
        </div>
      </section>
      <section aria-label="Bonus Action">
        <h2>Bonus Action</h2>
        <div className="options">
          {bonuses.length
            ? bonuses.map((o, i) => <OptionButton key={i} session={session} option={o} index={actions.length + i} />)
            : <span className="muted">{game.hero.bonusUsed ? 'Used' : 'None available'}</span>}
        </div>
      </section>
      <div className="turn-end">
        <button className="primary" onClick={() => session.endTurn()}><kbd>Space</kbd>End {game.living.length > 1 ? `${game.hero.name}’s` : 'turn'}{game.living.length > 1 && ' turn'}</button>
        <span className="muted">{game.hero.movement} ft of movement left{game.hero.movement >= 5 ? '; click a tinted square' : ''}</span>
      </div>
    </div>
  )
}

function Potions({ session }: { session: Session }) {
  const game = session.game!
  const { town } = game.adventure
  return (
    <section aria-label="Potions">
      <h2>{town ? `Potions for sale in ${town}` : 'A peddler on the stairs sells potions'}</h2>
      <div className="options">
        {(Object.keys(POTIONS) as PotionId[]).map((id) => (
          <button key={id} className="option" disabled={game.gold < POTIONS[id].cost} onClick={() => session.buy(id)}>
            <strong>{POTIONS[id].name}</strong><small>{POTIONS[id].cost} GP</small>
          </button>
        ))}
      </div>
    </section>
  )
}

/** Back in town: potions, and the way back. */
function InTown({ session }: { session: Session }) {
  const { town, name } = session.game!.adventure
  return (
    <div className="actions">
      <section aria-label={town}>
        <h2>In {town}</h2>
        <div className="options">
          <button className="option" onClick={() => session.comeBack()}><strong>Set out</strong><small>{name} is about a mile away</small></button>
        </div>
      </section>
      <Potions session={session} />
    </div>
  )
}

/** A locked door or chest, and the ways to open it. */
function Locked({ session }: { session: Session }) {
  const game = session.game!
  const { lock, picker, forcer } = game
  if (!lock || !forcer) return null
  const odds = (bonus: number, dc: number, helped: boolean) => {
    const miss = Math.max(0, Math.min(1, (dc - bonus - 1) / 20))
    return pct(1 - (helped ? miss * miss : miss))
  }
  const who = (h: Hero) => (game.living.length > 1 ? `${h.name}, ` : '')
  return (
    <section aria-label="A lock">
      <h2>The {lock.name} {lock.name.endsWith('s') ? 'are' : 'is'} locked</h2>
      <div className="options">
        {picker && <button className="option" onClick={() => session.pickLock()}><strong>Pick the lock</strong><small>{who(picker.hero)}{odds(picker.bonus, lock.on.pick, false)}</small></button>}
        <button className="option" onClick={() => session.forceLock()}>
          <strong>Force it</strong><small>{who(forcer.hero)}{odds(forcer.bonus, lock.on.force, game.standing.length > 1)}{lock.on.wakes !== undefined && ' · loud'}</small>
        </button>
        <span className="muted">Each try takes 10 minutes, and something may come by.</span>
      </div>
    </section>
  )
}

function Exploring({ session }: { session: Session }) {
  const game = session.game!
  const { stairs, wayOut, frontier, blockage } = game
  const { town } = game.adventure
  const unaware = game.inSight.filter((m) => !m.awake)
  const target = session.target
  const care = session.options
  const dice = game.living.reduce((sum, h) => sum + h.hitDice, 0)
  return (
    <div className="actions">
      {game.room && <section className="room" aria-label="This room"><h2>{game.room.name}</h2><p>{game.roomText}</p></section>}
      {game.learnable.length > 0 && (
        <section aria-label="New spell">
          <h2>Choose a new spell{game.living.length > 1 && ` for ${game.learner!.name}`}</h2>
          <div className="options">
            {game.learnable.map((s) => (
              <button key={s.id} className="option" onClick={() => session.learn(s.id)}>
                <strong>{s.name}</strong><small>Level {s.level} · {s.note}</small>
              </button>
            ))}
          </div>
        </section>
      )}
      <Locked session={session} />
      <Helping session={session} />
      {unaware.length > 0 && target && (
        <section aria-label="Unaware monsters">
          <h2>{capital(groupName(unaware))} {unaware.length > 1 ? 'haven’t' : 'hasn’t'} noticed you</h2>
          <div className="options">
            <button className="option danger" onClick={() => session.ambush()}>
              <strong>Attack by surprise</strong>
              <small>Advantage on your first attack; they have Disadvantage on Initiative</small>
            </button>
            <span className="muted">or click elsewhere to slip away. Within 10 ft they will notice.</span>
          </div>
        </section>
      )}
      <div className="options">
        {session.walking
          ? <button className="option" onClick={() => session.stop()}><strong>Stop</strong><small>Click the map or press a key</small></button>
          : (
            <button className="option" disabled={!session.canExplore} onClick={() => session.explore()}>
              <strong><kbd>X</kbd>Explore</strong><small>{frontier ? 'Until something turns up' : blockage ? `${capital(groupName([blockage.by]))} blocks the way` : game.floor.rooms ? 'Nothing more in plain sight' : 'Nothing left to find'}</small>
            </button>
          )}
        <button className="option" disabled={!game.canRest} onClick={() => session.rest()}>
          <strong><kbd>R</kbd>Short Rest</strong>
          <small>{SHORT_RESTS - game.rests} left here · {dice} Hit {dice === 1 ? 'Die' : 'Dice'}</small>
        </button>
        {game.floor.rooms && (
          <button className="option" disabled={!game.canSearch} onClick={() => session.search()}>
            <strong><kbd>S</kbd>Search</strong><small>Within 30 ft, for secret doors, traps and hidden things</small>
          </button>
        )}
        {game.canClimbDown && <button className="option" onClick={() => session.climbDown()}><strong>Climb down the pit</strong><small>To floor {game.depth + 1}, without a rest</small></button>}
        {game.canGoUp && <button className="option" onClick={() => session.goUp()}><strong><kbd>&lt;</kbd>Go up</strong><small>Back to floor {game.depth - 1}</small></button>}
        {game.atStairs
          ? <button className="option" onClick={() => session.descend()}><strong><kbd>&gt;</kbd>Go down</strong><small>To floor {game.depth + 1}{!game.levels[game.depth + 1] && ', with a Long Rest on the way'}</small></button>
          : stairs && <button className="option" onClick={() => session.goTo(stairs)}><strong><kbd>&gt;</kbd>To the stairs</strong><small>Walk to the way down</small></button>}
        {game.canGoOut
          ? <button className="option" onClick={() => session.goOut()}><strong>Go to {town}</strong><small>Long Rest and potions · something may wander here meanwhile</small></button>
          : wayOut && !session.walking && !(wayOut.x === game.hero.x && wayOut.y === game.hero.y)
            && <button className="option" onClick={() => session.goTo(wayOut)}><strong>To the way out</strong><small>And so to {town}</small></button>}
        {game.onLastFloor && <span className="muted">{game.adventure.goal(game.living.length === 1)}</span>}
        {care.map((o, i) => <OptionButton key={i} session={session} option={o} index={i} />)}
        {game.hero.ownsShield && (
          <button className="option" onClick={() => session.toggleShield()}>
            <strong>{game.hero.build.shield ? 'Put away shield' : 'Use shield'}</strong>
            <small>{game.hero.build.shield ? `${signed(-2)} AC, both hands free` : '+2 AC, one hand for weapons'}</small>
          </button>
        )}
      </div>
      {game.atShop && <Potions session={session} />}
    </div>
  )
}

const capital = (s: string) => s[0].toUpperCase() + s.slice(1)
