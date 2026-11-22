const STORAGE_KEY = 'sixu:writing-positions:v1'
const MAX_POSITIONS = 100

interface WritingPosition {
  workspace: string
  path: string
  cursor: number
  scrollTop: number
}

function isWritingPosition(value: unknown): value is WritingPosition {
  if (!value || typeof value !== 'object') return false
  const entry = value as WritingPosition
  return typeof entry.workspace === 'string'
    && typeof entry.path === 'string' && entry.path.length > 0
    && Number.isSafeInteger(entry.cursor) && entry.cursor >= 0
    && Number.isFinite(entry.scrollTop) && entry.scrollTop >= 0
}

function readPositions(storage: Storage): WritingPosition[] {
  try {
    const entries: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(entries) ? entries.slice(0, MAX_POSITIONS).filter(isWritingPosition) : []
  } catch {
    return []
  }
}

function withStorage<T>(run: (storage: Storage) => T): T | undefined {
  try {
    if (typeof window !== 'undefined') return run(window.localStorage)
  } catch {
    // Remembering a view is optional when storage is blocked or full.
  }
}

export function readWritingPosition(workspace: string, path: string) {
  return withStorage(storage => readPositions(storage)
    .find(entry => entry.workspace === workspace && entry.path === path))
}

export function rememberWritingPosition(entry: WritingPosition) {
  if (!isWritingPosition(entry)) return
  withStorage(storage => {
    const others = readPositions(storage)
      .filter(previous => previous.workspace !== entry.workspace || previous.path !== entry.path)
    storage.setItem(STORAGE_KEY, JSON.stringify([entry, ...others].slice(0, MAX_POSITIONS)))
  })
}

export function remapWritingPositions(workspace: string, mapPath: (path: string) => string | undefined) {
  withStorage(storage => {
    const entries = readPositions(storage)
    const mapped = new Map<string, WritingPosition>()
    const unchanged: WritingPosition[] = []
    for (const entry of entries) {
      const path = entry.workspace === workspace ? mapPath(entry.path) : entry.path
      if (path === entry.path) unchanged.push(entry)
      else if (path && !mapped.has(path)) mapped.set(path, { ...entry, path })
    }
    if (unchanged.length === entries.length) return
    storage.setItem(STORAGE_KEY, JSON.stringify([
      ...mapped.values(),
      ...unchanged.filter(entry => entry.workspace !== workspace || !mapped.has(entry.path)),
    ]))
  })
}
