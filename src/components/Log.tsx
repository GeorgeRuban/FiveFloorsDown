import { useLayoutEffect, useRef } from 'react'
import type { Game } from '../engine/game'

export default function Log({ game }: { game: Game }) {
  const list = useRef<HTMLOListElement>(null)
  const last = game.events.at(-1)?.id
  useLayoutEffect(() => {
    list.current!.scrollTop = list.current!.scrollHeight
  }, [last])
  return (
    <section className="panel log" aria-label="Log">
      <h2>Log</h2>
      <ol ref={list} aria-live="polite" tabIndex={0}>
        {game.events.map((e, i) => (
          <li key={e.id} className={`${e.kind} ${e.hero ? 'by-hero' : 'by-foe'}`}>
            {e.round > 0 && e.round !== game.events[i - 1]?.round && <span className="round">Round {e.round}</span>}
            {e.text}
          </li>
        ))}
      </ol>
    </section>
  )
}
