/** The game in progress and how earlier ones went, kept in this browser. */
const RUN = 'five-floors-run'
const PAST = 'five-floors-past'

function write(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Keep the game in progress, or forget it. */
export const saveRun = (text: string | null): boolean => write(RUN, text)
export const loadRun = (): string | null => read(RUN)

/** How an earlier hero or party got on. */
export interface PastRun {
  name: string
  /** Empty for a party. */
  className: string
  level: number
  depth: number
  gold: number
  /** What killed them, or empty if they won. */
  killer: string
  /** Where they went, by its id in adventures.ts. Older ones lack it. */
  place?: string
}

export function loadPast(): PastRun[] {
  try {
    const data: unknown = JSON.parse(read(PAST) ?? '[]')
    return Array.isArray(data) ? (data as PastRun[]).filter((p) => p && typeof p.name === 'string') : []
  } catch {
    return []
  }
}

export const savePast = (runs: PastRun[]): boolean => write(PAST, JSON.stringify(runs))
