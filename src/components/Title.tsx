import { useState } from 'react'
import { download, newId, readFile } from '../app/builds'
import type { Session } from '../app/session'
import { type Build, PRESETS, makeCharacter } from '../engine/build'
import { ADVENTURES } from '../engine/adventures'
import { MAX_PARTY } from '../engine/game'
import Creator from './Creator'
import Icon from './Icon'
import { ICONS } from './icons'

const ADVICE: Record<string, string> = {
  Fighter: 'Hard to kill. The best choice for going alone.',
  Rogue: 'Strikes hard from surprise, or beside a companion.',
  Cleric: 'Heals and protects the others, and turns the undead from level 2.',
  Wizard: 'Fragile, but hits whole groups at once. Best kept behind someone.',
  Barbarian: 'Shrugs off blows in a Rage, and hits hard. Good up front, or alone.',
  Paladin: 'Well armored, heals by touch, and smites whoever they hit.',
}

/** Choosing who goes down next: one hero, or up to four together. */
export default function Title({ session }: { session: Session }) {
  const [editing, setEditing] = useState<Build | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = async (file: File | undefined) => {
    if (!file) return
    try {
      session.saveBuild(await readFile(file))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const card = (b: Build, own: boolean) => {
    const c = makeCharacter(b)
    const place = session.chosen.indexOf(b.id)
    const full = place < 0 && session.chosen.length >= MAX_PARTY
    return (
      <li key={b.id} className={`panel ${place >= 0 ? 'chosen' : ''}`}>
        <h3><Icon path={ICONS[b.className]} /> {b.name}</h3>
        <p>{c.species} {c.className}, {c.background}</p>
        <p><b>{c.hp}</b> HP · <b>{c.ac}</b> AC · {c.weapons.map((w) => w.name).filter((n) => !n.startsWith('True')).join(', ')}</p>
        {!own && <p className="muted">{ADVICE[b.className]}</p>}
        <div className="card-buttons">
          <button className={place >= 0 ? 'primary' : ''} aria-pressed={place >= 0} disabled={full} onClick={() => session.choose(b.id)} aria-label={`${b.name} goes down`}>
            {place >= 0 ? '✓ Going' : full ? 'Party is full' : 'Choose'}
          </button>
          {own && (
            <>
              <button onClick={() => setEditing(b)} aria-label={`Edit ${b.name}`}>Edit</button>
              <button onClick={() => download(b)} aria-label={`Save ${b.name} to a file`}>Save to file</button>
              <button onClick={() => confirm(`Delete ${b.name}? This can’t be undone.`) && session.deleteBuild(b.id)} aria-label={`Delete ${b.name}`}>Delete</button>
            </>
          )}
        </div>
      </li>
    )
  }

  return (
    <>
      <p className="intro">
        Choose a hero to go down alone, or up to four to go together: there’s more waiting for a bigger party.
        Death is final.
      </p>
      <ul className="cards">
        {Object.values(PRESETS).map((b) => card(b, false))}
        {session.builds.map((b) => card(b, true))}
      </ul>
      <fieldset className="places">
        <legend>Where to?</legend>
        {Object.values(ADVENTURES).map((a) => (
          <label key={a.id} className={`panel ${session.place === a.id ? 'chosen' : ''}`}>
            <input type="radio" name="place" checked={session.place === a.id} onChange={() => session.goPlace(a.id)} />
            <span><strong>{a.name}</strong><small>{a.about}</small></span>
          </label>
        ))}
      </fieldset>
      <div className="setting-out">
        <button className="primary" disabled={!session.party.length} onClick={() => session.start()}>Enter the dungeon</button>
        <span className="muted">
          {session.party.length ? `${session.party.map((b) => b.name).join(', ')}${session.party.length > 1 ? `. ${session.party[0].name} leads.` : ', alone'}` : 'Nobody chosen yet'}
        </span>
      </div>
      <div className="card-buttons">
        <button onClick={() => setEditing({ ...PRESETS.Fighter, id: newId(), name: '' })}>Create a character</button>
        <label className="file-button">
          Load from file
          <input type="file" accept=".json,application/json" onChange={(e) => {
            void load(e.target.files?.[0])
            e.target.value = ''
          }} />
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!session.saved && <p className="error" role="alert">This browser won’t store anything, so save characters to files to keep them.</p>}
      {session.past.length > 0 && (
        <section className="past">
          <h2>Those who went before</h2>
          <ul>
            {session.past.map((p, i) => (
              <li key={i}>
                <strong>{p.name}</strong>, level {p.level}{p.className && ` ${p.className}`}: {p.killer ? `killed on floor ${p.depth} by ${/^[AEIOU]/.test(p.killer) ? 'an' : 'a'} ${p.killer}` : 'won and came home'}, with {p.gold} GP{p.place && p.place !== 'floors' && ADVENTURES[p.place] && `, in ${ADVENTURES[p.place].name}`}
              </li>
            ))}
          </ul>
        </section>
      )}
      {editing && (
        <Creator start={editing} onClose={() => setEditing(null)} onSave={(b) => {
          session.saveBuild(b)
          setEditing(null)
        }} />
      )}
    </>
  )
}
