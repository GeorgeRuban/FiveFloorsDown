import { expect, test } from 'vitest'
import { PRESETS } from '../engine/build'
import type { GameEvent } from '../engine/fight'
import { Game } from '../engine/game'
import { type Cue, Sounds, cuesFor } from './sound'

const event = (e: Partial<GameEvent>): GameEvent => ({ id: 1, round: 1, hero: true, kind: 'info', text: '', ...e })

test('blows, shots and spells sound different', () => {
  expect(cuesFor(event({ kind: 'hit', means: 'swing' }))).toEqual(['swing', 'hit'])
  expect(cuesFor(event({ kind: 'miss', means: 'shot' }))).toEqual(['shot'])
  expect(cuesFor(event({ kind: 'crit', means: 'spell' }))).toEqual(['spell', 'crit'])
  expect(cuesFor(event({ kind: 'hit', means: 'fall' }))).toEqual(['fall'])
  expect(cuesFor(event({ kind: 'move' }))).toEqual(['feet'])
  expect(cuesFor(event({ kind: 'info' }))).toEqual([])
})

test('only what is new is heard, and nothing while muted', () => {
  const heard: Cue[] = []
  const sounds = new Sounds((cue) => heard.push(cue))
  sounds.on = true
  const game = new Game([PRESETS.Fighter], 0)
  const happen = (e: Partial<GameEvent>) => game.events.push(event({ ...e, id: game.events.at(-1)!.id + 1 }))
  happen({ kind: 'hit', means: 'swing' })
  sounds.hear(game)
  expect(heard).toEqual([])
  for (let i = 0; i < 3; i++) happen({ kind: 'hit', means: 'spell' })
  sounds.hear(game)
  sounds.hear(game)
  expect(heard).toEqual(['spell', 'hit'])
  sounds.toggle()
  happen({ kind: 'hit', means: 'swing' })
  sounds.hear(game)
  sounds.toggle()
  sounds.hear(game)
  expect(heard).toEqual(['spell', 'hit'])
  game.mode = 'won'
  sounds.hear(game)
  sounds.hear(game)
  expect(heard).toEqual(['spell', 'hit', 'won'])
})
