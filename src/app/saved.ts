/** Characters the user has made, kept in this browser, and files to share them. */
import { type Build, readBuild } from '../engine/build'

// The duel app uses the same key and format, so characters made in one are in the other.
const KEY = 'dnd-combat-characters'
const RUN = 'five-floors-run'
const PAST = 'five-floors-past'

export function loadBuilds(): Build[] {
  let data: unknown
  try {
    data = JSON.parse(localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  return data.flatMap((d) => {
    try {
      return [readBuild(d)]
    } catch {
      return [] // no longer legal, or damaged
    }
  })
}

/** Returns whether they could be saved: private windows may not allow it. */
export function saveBuilds(builds: Build[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(builds))
    return true
  } catch {
    return false
  }
}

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

export const newId = (): string => `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export function download(build: Build): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(build, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${build.name.trim().replace(/[^\p{L}\p{N}]+/gu, '-') || 'character'}.json`
  link.click()
  URL.revokeObjectURL(url)
}

/** Read a character file, as a new character. Throws with a reason if it's no good. */
export async function readFile(file: File): Promise<Build> {
  let data: unknown
  try {
    data = JSON.parse(await file.text())
  } catch {
    throw new Error('That file isn’t a character.')
  }
  return { ...readBuild(data), id: newId() }
}
