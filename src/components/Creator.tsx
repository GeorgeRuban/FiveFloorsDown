import { useEffect, useRef, useState } from 'react'
import {
  BACKGROUNDS, type Build, CLASSES, CLASS_NAMES, type ClassName, FEATS, type FeatId, MAX_NAME, POINTS, PRESETS, SPECIES,
  STANDARD_ARRAY, STYLES, type StyleId, finalScores, goldFor, goldSpent, makeCharacter, pointsSpent, problems, spellsOn,
} from '../engine/build'
import { ABILITIES, type Ability, modifier } from '../engine/characters'
import { diceText, signed } from '../engine/dice'
import { ARMOR, SHIELD_COST, WEAPONS } from '../engine/equipment'
import type { SpellList } from '../engine/spells'

const ABILITY_NAMES: Record<Ability, string> = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
}

const gold = (n: number) => (n >= 1 || n === 0 ? `${n} GP` : n >= 0.1 ? `${Math.round(n * 10)} SP` : `${Math.round(n * 100)} CP`)

/** A sensible start for a class: its ready-made character's scores and equipment. */
function withClass(b: Build, className: ClassName): Build {
  const { scores, style, armor, shield, weapons, masteries, spells } = PRESETS[className]
  return withBackground({ ...b, className, scores, style, armor, shield, weapons, masteries, spells }, PRESETS[className].background)
}

/** A background's increases go to the best two of its abilities. */
function withBackground(b: Build, background: string): Build {
  const [two, one] = [...BACKGROUNDS[background].abilities].sort((x, y) => b.scores[y] - b.scores[x])
  const { feat } = BACKGROUNDS[background]
  return {
    ...b, background, plusTwo: two, plusOne: one, featSpells: defaultSpells(feat),
    humanFeat: b.humanFeat === feat ? null : b.humanFeat,
    humanSpells: b.humanFeat === feat ? [] : b.humanSpells,
  }
}

const DEFAULT_SPELLS: Partial<Record<FeatId, string[]>> = {
  'magic-initiate-cleric': ['sacred-flame', 'healing-word'],
  'magic-initiate-wizard': ['fire-bolt', 'ray-of-frost', 'magic-missile'],
}
const defaultSpells = (feat: FeatId): string[] => DEFAULT_SPELLS[feat] ?? []

/** Choosing up to so many cantrips and level 1 spells from a list. */
function SpellPicker({ list, cantrips, prepared, chosen, others = [], duel, onChange }: {
  list: SpellList
  cantrips: number
  prepared: number
  chosen: string[]
  /** Spells known some other way: there's no use in learning a cantrip twice. */
  others?: string[]
  duel?: boolean
  onChange: (ids: string[]) => void
}) {
  const spells = spellsOn(list)
  return ([0, 1] as const).map((level) => {
    const here = spells.filter((s) => s.level === level && (level > 0 || chosen.includes(s.id) || !others.includes(s.id)))
    const most = Math.min(level === 0 ? cantrips : prepared, here.length)
    const count = here.filter((s) => chosen.includes(s.id)).length
    if (most === 0) return null
    return (
      <div key={level} className="picks" role="group" aria-label={level === 0 ? 'Cantrips' : 'Level 1 spells'}>
        <h4>{level === 0 ? 'Cantrips' : 'Level 1 spells'} <small>{count} of {most}</small></h4>
        {here.map((s) => {
          const on = chosen.includes(s.id)
          return (
            <label key={s.id}>
              <input type="checkbox" checked={on} disabled={!on && count >= most}
                onChange={() => onChange(on ? chosen.filter((id) => id !== s.id) : [...chosen, s.id])} />
              <span>{s.name} <small>{s.note}{duel && ['spare-the-dying', 'protection'].includes(s.id) && ': no use in a duel'}</small></span>
            </label>
          )
        })}
      </div>
    )
  })
}

export default function Creator({ start, duel, onSave, onClose }: {
  start: Build
  /** It's for one-on-one fights, where some things have no use. */
  duel?: boolean
  onSave: (b: Build) => void
  onClose: () => void
}) {
  const [b, setBuild] = useState(start)
  const [pointBuy, setPointBuy] = useState(() =>
    [...ABILITIES.map((a) => start.scores[a])].sort((x, y) => y - x).join() !== STANDARD_ARRAY.join())
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])

  const set = (change: Partial<Build>) => setBuild({ ...b, ...change })
  const cls = CLASSES[b.className]
  const species = SPECIES[b.species]
  const background = BACKGROUNDS[b.background]
  const wrong = problems(b)
  const c = makeCharacter(b)
  const scores = finalScores(b)
  const feat = FEATS[background.feat]
  const humanList = b.humanFeat ? FEATS[b.humanFeat].list : undefined

  const setScore = (a: Ability, value: number) => {
    const next = { ...b.scores, [a]: value }
    if (!pointBuy) {
      // Trade places with whichever ability had that score.
      const holder = ABILITIES.find((x) => x !== a && b.scores[x] === value)
      if (holder) next[holder] = b.scores[a]
    }
    set({ scores: next })
  }

  const setCount = (id: string, count: number) => {
    const weapons = { ...b.weapons, [id]: count }
    if (count === 0) delete weapons[id]
    const masteries = count === 0 ? b.masteries.filter((m) => m !== id)
      : b.weapons[id] || b.masteries.length >= cls.masteries || (cls.masters && !cls.masters(WEAPONS.find((w) => w.id === id)!)) ? b.masteries : [...b.masteries, id]
    set({ weapons, masteries })
  }

  const increase = b.plusTwo && b.plusOne ? `${b.plusTwo},${b.plusOne}` : 'all'

  return (
    <dialog ref={dialog} className="creator" onCancel={(e) => {
      e.preventDefault()
      onClose()
    }} aria-labelledby="creator-title">
      <form onSubmit={(e) => {
        e.preventDefault()
        if (wrong.length === 0) onSave(b)
      }}>
        <div className="creator-body">
          <h2 id="creator-title">{start.name ? `Edit ${start.name}` : 'Create a character'}</h2>

          <div className="fields">
            <label>Name<input value={b.name} maxLength={MAX_NAME} onChange={(e) => set({ name: e.target.value })} /></label>
            <label>Class
              <select value={b.className} onChange={(e) => {
                setPointBuy(false)
                setBuild(withClass(b, e.target.value as ClassName))
              }}>
                {CLASS_NAMES.map((n) => <option key={n}>{n}</option>)}
              </select>
            </label>
            <label>Species
              <select value={b.species} onChange={(e) => {
                const lineages = SPECIES[e.target.value].lineages
                set({ species: e.target.value, lineage: lineages ? Object.keys(lineages)[0] : null, elfCantrip: null })
              }}>
                {Object.entries(SPECIES).map(([id, s]) => <option key={id} value={id}>{s.name}</option>)}
              </select>
              <small>{species.lineages && b.lineage ? species.lineages[b.lineage].note + (species.also ?? '') : species.note}</small>
            </label>
            {species.lineages && (
              <label>{species.choice}
                <select value={b.lineage ?? ''} onChange={(e) => set({ lineage: e.target.value })}>
                  {Object.entries(species.lineages).map(([id, l]) => <option key={id} value={id}>{l.name}</option>)}
                </select>
              </label>
            )}
            {b.species === 'elf' && b.lineage === 'high' && (
              <label>Elf cantrip
                <select value={b.elfCantrip ?? ''} onChange={(e) => set({ elfCantrip: e.target.value || null })}>
                  <option value="">None</option>
                  {spellsOn('Wizard').filter((s) => s.level === 0).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            )}
            {b.species === 'human' && (
              <label>Extra feat
                <select value={b.humanFeat ?? ''} onChange={(e) => {
                  const f = (e.target.value || null) as FeatId | null
                  set({ humanFeat: f, humanSpells: f ? defaultSpells(f) : [] })
                }}>
                  <option value="">Choose one</option>
                  {(Object.keys(FEATS) as FeatId[]).filter((f) => f !== background.feat).map((f) => <option key={f} value={f}>{FEATS[f].name}</option>)}
                </select>
                {b.humanFeat && <small>{FEATS[b.humanFeat].note}</small>}
              </label>
            )}
            <label>Background
              <select value={b.background} onChange={(e) => setBuild(withBackground(b, e.target.value))}>
                {Object.entries(BACKGROUNDS).map(([id, x]) => <option key={id} value={id}>{x.name}</option>)}
              </select>
              <small>{feat.name}: {feat.note}</small>
            </label>
          </div>

          <fieldset>
            <legend>Ability scores</legend>
            <div className="fields">
              <label>Method
                <select value={pointBuy ? 'points' : 'array'} onChange={(e) => {
                  const points = e.target.value === 'points'
                  setPointBuy(points)
                  if (!points) set({ scores: PRESETS[b.className].scores })
                }}>
                  <option value="array">Standard array</option>
                  <option value="points">Point buy</option>
                </select>
                {pointBuy && <small>{POINTS - pointsSpent(b.scores)} of {POINTS} points left</small>}
              </label>
              <label>{background.name} raises
                <select value={increase} onChange={(e) => {
                  const [two, one] = e.target.value === 'all' ? [null, null] : e.target.value.split(',') as Ability[]
                  set({ plusTwo: two, plusOne: one })
                }}>
                  {background.abilities.flatMap((x) => background.abilities.filter((y) => y !== x).map((y) => (
                    <option key={x + y} value={`${x},${y}`}>{ABILITY_NAMES[x]} +2, {ABILITY_NAMES[y]} +1</option>
                  )))}
                  <option value="all">All three +1</option>
                </select>
              </label>
            </div>
            <div className="scores">
              {ABILITIES.map((a) => (
                <label key={a}>{ABILITY_NAMES[a]}
                  <select value={b.scores[a]} onChange={(e) => setScore(a, Number(e.target.value))}>
                    {(pointBuy ? [15, 14, 13, 12, 11, 10, 9, 8] : STANDARD_ARRAY).map((n) => <option key={n}>{n}</option>)}
                  </select>
                  <span>{scores[a]} <small>({signed(modifier(scores[a]))})</small></span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend>Equipment <small>{gold(Math.max(0, Math.round((goldFor(b) - goldSpent(b)) * 100) / 100))} of {goldFor(b)} left{!duel && ' to take with you'}</small></legend>
            <div className="fields">
              {cls.styleAt && (
                <label>Fighting Style{cls.styleAt > 1 && `, from level ${cls.styleAt}`}
                  <select value={b.style ?? ''} onChange={(e) => set({ style: e.target.value as StyleId })}>
                    {Object.entries(STYLES).map(([id, s]) => <option key={id} value={id}>{s.name}</option>)}
                  </select>
                  {b.style && <small>{STYLES[b.style].note}</small>}
                </label>
              )}
              {cls.armor.length > 0 && (
                <label>Armor
                  <select value={b.armor ?? ''} onChange={(e) => set({ armor: e.target.value || null })}>
                    <option value="">None</option>
                    {ARMOR.filter((x) => cls.armor.includes(x.kind)).map((x) => (
                      <option key={x.id} value={x.id}>{x.name}, AC {x.ac}, {gold(x.cost)}</option>
                    ))}
                  </select>
                </label>
              )}
              {cls.shields && (
                <label className="tick">
                  <input type="checkbox" checked={b.shield} onChange={(e) => set({ shield: e.target.checked })} />
                  <span>Shield <small>+2 AC, {gold(SHIELD_COST)}</small></span>
                </label>
              )}
            </div>
            <div className="table-scroll">
              <table className="weapons">
                <thead>
                  <tr><th scope="col">Weapon</th><th scope="col">Damage</th><th scope="col">Price</th><th scope="col">How many</th>
                    {cls.masteries > 0 && <th scope="col">Mastery ({b.masteries.length} of {cls.masteries})</th>}</tr>
                </thead>
                <tbody>
                  {WEAPONS.filter(cls.wields).map((w) => {
                    const count = b.weapons[w.id] ?? 0
                    const mastered = b.masteries.includes(w.id)
                    const notes = [w.finesse && 'finesse', w.light && 'light', w.heavy && 'heavy', w.twoHanded && 'two-handed',
                      w.thrown && 'thrown', w.range && `${w.range.join('/')} ft`].filter(Boolean)
                    return (
                      <tr key={w.id} className={count ? 'chosen' : ''}>
                        <th scope="row">{w.name} <small>{notes.join(', ')}</small></th>
                        <td>{diceText(w.dice)}{w.versatile && ` (${diceText(w.versatile)})`}</td>
                        <td>{gold(w.cost)}</td>
                        <td><input type="number" min={0} max={20} value={count} aria-label={`How many: ${w.name}`}
                          onChange={(e) => setCount(w.id, Math.min(20, Math.max(0, Math.floor(Number(e.target.value)) || 0)))} /></td>
                        {cls.masteries > 0 && (
                          <td>
                            <label className="tick">
                              <input type="checkbox" checked={mastered} disabled={!count || (!mastered && (b.masteries.length >= cls.masteries || (cls.masters && !cls.masters(w))))}
                                aria-label={`Master ${w.name}: ${w.mastery}`}
                                onChange={() => set({ masteries: mastered ? b.masteries.filter((m) => m !== w.id) : [...b.masteries, w.id] })} />
                              {w.mastery}{duel && w.mastery === 'Cleave' && <small> (no use in a duel)</small>}
                            </label>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </fieldset>

          {cls.spells && (
            <fieldset>
              <legend>{b.className} spells</legend>
              <SpellPicker list={cls.spells.list} cantrips={cls.spells.cantrips} prepared={cls.spells.prepared}
                chosen={b.spells} duel={duel} onChange={(spells) => set({ spells })} />
            </fieldset>
          )}
          {feat.list && (
            <fieldset>
              <legend>{feat.name}, from {background.name}</legend>
              <SpellPicker list={feat.list} cantrips={2} prepared={1} chosen={b.featSpells} others={b.spells} duel={duel} onChange={(featSpells) => set({ featSpells })} />
            </fieldset>
          )}
          {b.species === 'human' && humanList && (
            <fieldset>
              <legend>{FEATS[b.humanFeat!].name}, from Human</legend>
              <SpellPicker list={humanList} cantrips={2} prepared={1} chosen={b.humanSpells} others={[...b.spells, ...b.featSpells]} duel={duel} onChange={(humanSpells) => set({ humanSpells })} />
            </fieldset>
          )}
        </div>

        <div className="creator-foot">
          <p><strong>{c.hp}</strong> HP · <strong>{c.ac}</strong> AC · {c.speed} ft</p>
          {wrong.length > 0 && <ul className="error" aria-live="polite">{wrong.map((w) => <li key={w}>{w}</li>)}</ul>}
          <div className="foot-buttons">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="submit" className="primary" disabled={wrong.length > 0}>Save character</button>
          </div>
        </div>
      </form>
    </dialog>
  )
}
