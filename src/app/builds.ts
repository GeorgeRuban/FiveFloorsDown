/** Characters the user has made, kept in this browser, and files to share them. The duel app uses this too. */
import { type Build, readBuild } from '../engine/build'

const KEY = 'dnd-combat-characters'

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
