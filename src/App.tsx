import { useEffect, useState, useSyncExternalStore } from 'react'
import { Session } from './app/session'
import Actions from './components/Actions'
import DungeonMap from './components/DungeonMap'
import HeroPanel, { FoePanel } from './components/HeroPanel'
import Log from './components/Log'
import Title from './components/Title'
import { withArticle } from './engine/game'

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
    if (!game.herosTurn) return !!way || e.key === ' '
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
      case 'x':
        session.explore()
        return true
      case 'r':
        if (game.canRest) session.rest()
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
        <h1>Five Floors Down</h1>
        {game && (
          <p className="status" aria-live="polite">
            Floor {game.depth}{game.mode === 'combat' && ` · Round ${game.round} · ${game.herosTurn ? 'Your turn' : `${game.actor.name}’s turn`}`}
          </p>
        )}
        {game && !game.over && (
          <button onClick={() => confirm(`Abandon ${game.build.name}? This descent will be lost.`) && session.leave()}>Abandon</button>
        )}
      </header>

      <main>
        {!game ? <Title session={session} /> : (
          <div className="play">
            <div className="board">
              <DungeonMap session={session} />
              {game.over ? (
                <section className="actions ending" aria-live="polite">
                  <h2>{game.mode === 'won' ? 'The ogre is dead' : `${game.build.name} is dead`}</h2>
                  <p>
                    {game.mode === 'won'
                      ? `${game.build.name} climbs back into daylight at level ${game.level}, with ${game.gold} gold pieces and ${game.kills} kills.`
                      : `Killed by ${withArticle(game.killer)} on floor ${game.depth}, at level ${game.level}, after ${game.kills} ${game.kills === 1 ? 'kill' : 'kills'}.`}
                  </p>
                  <button className="primary" onClick={() => session.leave()}>Choose another hero</button>
                </section>
              ) : <Actions session={session} />}
            </div>
            <div className="side">
              <HeroPanel session={session} />
              <FoePanel session={session} />
              <Log game={game} />
              <details className="keys">
                <summary>Keys</summary>
                <p>
                  Arrows, numpad or <kbd>h</kbd> <kbd>j</kbd> <kbd>k</kbd> <kbd>l</kbd> <kbd>y</kbd> <kbd>u</kbd> <kbd>b</kbd> <kbd>n</kbd> move, and attack
                  whoever is in the way. <kbd>1</kbd>–<kbd>9</kbd> choose an action, <kbd>t</kbd> the next target, <kbd>Space</kbd> ends the turn.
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
      </footer>
    </div>
  )
}
