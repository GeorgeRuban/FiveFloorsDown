import { useEffect, useState, useSyncExternalStore } from 'react'
import { Session } from './app/session'
import Actions from './components/Actions'
import DungeonMap from './components/DungeonMap'
import HeroPanel, { FoePanel, PartyPanel } from './components/HeroPanel'
import Log from './components/Log'
import Title from './components/Title'
import { nameList, withArticle } from './engine/fight'

const DIRECTIONS: Record<string, [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  k: [0, -1], j: [0, 1], h: [-1, 0], l: [1, 0], y: [-1, -1], u: [1, -1], b: [-1, 1], n: [1, 1],
  Home: [-1, -1], PageUp: [1, -1], End: [-1, 1], PageDown: [1, 1],
}
const NUMPAD: Record<string, [number, number]> = {
  Numpad7: [-1, -1], Numpad8: [0, -1], Numpad9: [1, -1], Numpad4: [-1, 0], Numpad6: [1, 0], Numpad1: [-1, 1], Numpad2: [0, 1], Numpad3: [1, 1],
}

function onKey(session: Session, e: KeyboardEvent): void {
  const { game } = session
  if (!game || game.over || e.ctrlKey || e.metaKey || e.altKey) return
  const on = e.target as HTMLElement
  if (on.closest('input, select, textarea, dialog')) return
  // A button or the log keeps the keys it uses itself.
  if (on.closest('button, summary') && (e.key === ' ' || e.key === 'Enter')) return
  if (on.closest('.log ol') && /^(Arrow(Up|Down)|Page|Home|End)/.test(e.key)) return
  const way = NUMPAD[e.code] ?? DIRECTIONS[e.key]
  const act = (): boolean => {
    if (session.walking) {
      session.stop()
      return true
    }
    if (e.key === 'c' && game.mode === 'combat' && game.herosTurn) {
      session.setAuto(game.hero.id, !game.hero.auto)
      return true
    }
    if (!session.yours) return !!way || e.key === ' '
    if (way) {
      session.nudge(...way)
      return true
    }
    if (/^[1-9]$/.test(e.key)) {
      const o = game.hero.jaunting ? undefined : session.options[Number(e.key) - 1]
      if (o) session.perform(o)
      return !!o
    }
    switch (e.key) {
      case ' ':
        session.endTurn()
        return true
      case 't':
        session.nextTarget()
        return true
      case 'p':
        session.pickNext()
        return true
      case 'x':
        session.explore()
        return true
      case 'r':
        if (game.canRest) session.rest()
        return true
      case 's':
        if (game.canSearch) session.search()
        return true
      case '<':
        if (game.canGoUp) session.goUp()
        return true
      case '>':
        if (game.atStairs) session.descend()
        else if (game.mode === 'explore' && game.stairs) session.goTo(game.stairs)
        return true
    }
    return false
  }
  if (act()) e.preventDefault()
}

export default function App() {
  const [session] = useState(() => new Session())
  const version = useSyncExternalStore(session.subscribe, session.getVersion)
  const { game, delay } = session
  const alone = game?.party.length === 1
  const us = game ? nameList(game.party) : ''

  useEffect(() => {
    if (delay === null) return
    const timer = setTimeout(() => session.tick(), delay)
    return () => clearTimeout(timer)
  }, [session, version, delay])

  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(session, e)
    addEventListener('keydown', listen)
    return () => removeEventListener('keydown', listen)
  }, [session])

  return (
    <div className="app">
      <header className="masthead">
        <h1>{game?.adventure.name ?? 'Five Floors Down'}</h1>
        {game && (
          <p className="status" aria-live="polite">
            {game.inTown ? `In ${game.adventure.town}` : `Floor ${game.depth}`}{game.mode === 'combat' && ` · Round ${game.round} · ${game.herosTurn && alone ? 'Your turn' : `${game.actor.name}’s turn`}`}
          </p>
        )}
        <div className="masthead-buttons">
          <button aria-pressed={session.sounds.on} title={session.sounds.on ? 'Turn sound off' : 'Turn sound on'} onClick={() => session.toggleSound()}>
            {session.sounds.on ? '🔊 Sound' : '🔇 Muted'}
          </button>
          {game && !game.over && (
            <button onClick={() => confirm(`Abandon ${us}? This descent will be lost.`) && session.leave()}>Abandon</button>
          )}
        </div>
      </header>

      <main>
        {!game ? <Title session={session} /> : (
          <div className="play">
            <div className="board">
              <DungeonMap session={session} />
              {game.over ? (
                <section className="actions ending" aria-live="polite">
                  <h2>{game.mode === 'won' ? game.adventure.won : alone ? `${us} is dead` : 'The party has fallen'}</h2>
                  <p>
                    {game.mode === 'won'
                      ? `${nameList(game.living)} ${game.living.length > 1 ? 'climb' : 'climbs'} back into daylight at level ${game.level}, with ${game.gold} gold pieces and ${game.kills} ${game.kills === 1 ? 'kill' : 'kills'}.`
                      : `${alone ? 'Killed' : 'Finished off'} by ${withArticle(game.killer)} on floor ${game.depth}, at level ${game.level}, after ${game.kills} ${game.kills === 1 ? 'kill' : 'kills'}.`}
                  </p>
                  <button className="primary" onClick={() => session.leave()}>Go down again</button>
                </section>
              ) : <Actions session={session} />}
            </div>
            <div className="side">
              <PartyPanel session={session} />
              <HeroPanel session={session} />
              <FoePanel session={session} />
              <Log game={game} />
              <details className="keys">
                <summary>Keys</summary>
                <p>
                  Arrows, numpad or <kbd>h</kbd> <kbd>j</kbd> <kbd>k</kbd> <kbd>l</kbd> <kbd>y</kbd> <kbd>u</kbd> <kbd>b</kbd> <kbd>n</kbd> move, and attack
                  whoever is in the way. <kbd>1</kbd>–<kbd>9</kbd> choose an action, <kbd>t</kbd> the next target, <kbd>Space</kbd> ends the turn.
                  {!alone && <> <kbd>p</kbd> picks the next companion: to lead, or in a fight to help.</>}
                  {game.floor.rooms && <> <kbd>s</kbd> searches for what’s hidden, and <kbd>&lt;</kbd> goes back up stairs.</>}
                  {' '}<kbd>c</kbd> hands whoever’s turn it is to the computer, or takes them back.
                </p>
              </details>
            </div>
          </div>
        )}
      </main>

      <footer>
        This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC,
        available at <a href="https://www.dndbeyond.com/srd">https://www.dndbeyond.com/srd</a>. The SRD 5.2.1 is licensed
        under the Creative Commons Attribution 4.0 International License, available at{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/legalcode">https://creativecommons.org/licenses/by/4.0/legalcode</a>.
        The Orc has one Hit Die more than in SRD 5.1: this work includes material taken from the System Reference Document 5.1
        (“SRD 5.1”) by Wizards of the Coast LLC and available at{' '}
        <a href="https://dnd.wizards.com/resources/systems-reference-document">https://dnd.wizards.com/resources/systems-reference-document</a>.
        The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/legalcode">https://creativecommons.org/licenses/by/4.0/legalcode</a>.
        The Olde Island Fortress is adapted from <i>Morgansfort: The Western Lands Campaign</i>, © 2006–2014, 2017–2023 Chris
        Gonnerman and Contributors, from <a href="https://www.basicfantasy.org">basicfantasy.org</a>, with new monsters and
        redrawn maps, under <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
        Icons made by Lorc, Delapouite and Caro Asercion, from <a href="https://game-icons.net">game-icons.net</a>, under{' '}
        <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>.
      </footer>
    </div>
  )
}
