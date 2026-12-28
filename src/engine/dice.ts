/** Rolling dice, and the odds of what they'll show. */
import { random } from './rng'

/** A number of dice of one size: [2, 6] is 2d6. */
export type Dice = readonly [count: number, sides: number]

/** 1 for Advantage, -1 for Disadvantage, 0 for neither (or both). */
export type Edge = -1 | 0 | 1

export const diceText = ([count, sides]: Dice, bonus = 0): string =>
  `${count}d${sides}${bonus > 0 ? `+${bonus}` : bonus < 0 ? `−${-bonus}` : ''}`

export const signed = (n: number): string => (n < 0 ? `−${-n}` : `+${n}`)

/** The average roll, when dice below `low` count as `low`. */
export const averageOf = ([count, sides]: Dice, low = 1): number =>
  count * ((sides + 1) / 2 + (low * (low - 1)) / 2 / sides)

export const die = (sides: number): number => Math.floor(random() * sides) + 1

export function roll([count, sides]: Dice, low = 1): number {
  let total = 0
  for (let i = 0; i < count; i++) total += Math.max(low, die(sides))
  return total
}

export interface D20 {
  /** The die that counts. */
  value: number
  /** Every die on the table, after any lucky reroll. */
  dice: number[]
  edge: Edge
}

/** Roll a d20 Test. A lucky halfling rerolls a 1 (only one die of a pair). */
export function rollD20(edge: Edge = 0, lucky = false): D20 {
  const dice = edge === 0 ? [die(20)] : [die(20), die(20)]
  const one = dice.indexOf(1)
  if (lucky && one >= 0) dice[one] = die(20)
  return { value: edge < 0 ? Math.min(...dice) : Math.max(...dice), dice, edge }
}

const d20Odds = new Map<string, number[]>()

/** The chance of each result, 1 to 20, of rollD20. Index 0 is unused. */
export function d20Distribution(edge: Edge, lucky: boolean): number[] {
  const key = `${edge}${lucky}`
  const known = d20Odds.get(key)
  if (known) return known
  const odds = new Array<number>(21).fill(0)
  const add = (a: number, b: number, p: number) => {
    odds[edge < 0 ? Math.min(a, b) : Math.max(a, b)] += p
  }
  for (let a = 1; a <= 20; a++) {
    if (edge === 0) {
      if (lucky && a === 1) for (let r = 1; r <= 20; r++) odds[r] += 1 / 400
      else odds[a] += 1 / 20
      continue
    }
    for (let b = 1; b <= 20; b++) {
      if (lucky && (a === 1 || b === 1)) {
        const kept = a === 1 ? b : a
        for (let r = 1; r <= 20; r++) add(kept, r, 1 / 8000)
      } else add(a, b, 1 / 400)
    }
  }
  d20Odds.set(key, odds)
  return odds
}

/** The chance an attack hits: a 20 always does and a 1 never does. */
export function hitChance(bonus: number, ac: number, edge: Edge, lucky: boolean): number {
  return d20Distribution(edge, lucky).reduce(
    (sum, p, n) => sum + (n === 20 || (n > 1 && n + bonus >= ac) ? p : 0), 0)
}

/** The chance of a Critical Hit, on a roll of `on` or more. */
export const critChance = (edge: Edge, lucky: boolean, on = 20): number =>
  d20Distribution(edge, lucky).slice(on).reduce((sum, p) => sum + p, 0)

export function saveFailChance(bonus: number, dc: number, edge: Edge, lucky: boolean): number {
  return d20Distribution(edge, lucky).reduce((sum, p, n) => sum + (n > 0 && n + bonus < dc ? p : 0), 0)
}

const bestOfTwo = new Map<string, number>()

/** The average of rolling the dice twice and using the better total. */
export function averageBestOfTwo(dice: Dice, low = 1): number {
  const key = `${diceText(dice)}/${low}`
  const known = bestOfTwo.get(key)
  if (known !== undefined) return known
  let odds = [1]
  for (let i = 0; i < dice[0]; i++) {
    const next = new Array<number>(odds.length + dice[1]).fill(0)
    odds.forEach((p, total) => {
      for (let n = 1; n <= dice[1]; n++) next[total + Math.max(low, n)] += p / dice[1]
    })
    odds = next
  }
  let below = 0
  let average = 0
  odds.forEach((p, total) => {
    average += total * ((below + p) ** 2 - below ** 2)
    below += p
  })
  bestOfTwo.set(key, average)
  return average
}
