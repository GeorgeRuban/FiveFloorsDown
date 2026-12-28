import { useState } from 'react'
import { download, newId, readFile } from '../app/saved'
import type { Session } from '../app/session'
import { type Build, PRESETS, makeCharacter } from '../engine/build'
import { FLOORS } from '../engine/floor'
import Creator from './Creator'

const ADVICE: Record<string, string> = {
  Fighter: 'Hard to kill. The best place to start.',
  Rogue: 'Sneaks well and strikes hard from surprise.',
  Cleric: 'Heals, and turns the undead from level 2.',
  Wizard: 'Fragile. The hardest way down.',
}

/** Choosing who goes down next. */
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
    return (
      <li key={b.id} className="panel">
        <h3>{b.name}</h3>
        <p>{c.species} {c.className}, {c.background}</p>
        <p><b>{c.hp}</b> HP · <b>{c.ac}</b> AC · {c.weapons.map((w) => w.name).filter((n) => !n.startsWith('True')).join(', ')}</p>
        {!own && <p className="muted">{ADVICE[b.className]}</p>}
        <div className="card-buttons">
          <button className="primary" onClick={() => session.start(b)} aria-label={`Enter the dungeon as ${b.name}`}>Enter the dungeon</button>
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
        Choose a hero and go down alone. An ogre holds floor {FLOORS}. Every descent is different, and death is final.
      </p>
      <ul className="cards">
        {Object.values(PRESETS).map((b) => card(b, false))}
        {session.builds.map((b) => card(b, true))}
      </ul>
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
                <strong>{p.name}</strong>, level {p.level} {p.className}: {p.killer ? `killed on floor ${p.depth} by ${/^[AEIOU]/.test(p.killer) ? 'an' : 'a'} ${p.killer}` : 'slew the ogre and came home'}, with {p.gold} GP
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
