export const writingStages = ['idea', 'outline', 'draft', 'review'] as const
export type WritingStage = typeof writingStages[number]

export interface WritingArticleIdentity {
  workspaceKey: string
  documentPath: string
}

export interface WritingProject extends WritingArticleIdentity {
  id: string
  goal: string
  audience: string
  outline: string
  stage: WritingStage
  updatedAt: number
}

export type WritingProjectPatch = Partial<Pick<WritingProject, 'goal' | 'audience' | 'outline' | 'stage'>>

function normalizePath(input: string): { value: string; absolute: boolean; windows: boolean } | null {
  const text = input.normalize('NFC').trim().replace(/\\/g, '/')
  if (!text || (/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(text) && !/^[a-zA-Z]:\//.test(text))) return null
  const unc = text.startsWith('//')
  const drive = /^[a-zA-Z]:\//.test(text)
  if (/^[a-zA-Z]:/.test(text) && !drive) return null
  const absolute = unc || drive || text.startsWith('/')
  const prefix = unc ? '//' : drive ? text.slice(0, 3) : absolute ? '/' : ''
  const segments: string[] = []
  const protectedSegments = unc ? 2 : 0
  for (const segment of text.slice(prefix.length).split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length <= protectedSegments) return null
      segments.pop()
    } else segments.push(segment)
  }
  if (unc && segments.length < 2) return null
  const windows = unc || drive
  const value = `${prefix}${segments.join('/')}`
  return { value: windows ? value.toLowerCase() : value, absolute, windows }
}

/** Also accepts directory paths for move/delete lifecycle operations. */
export function getWritingPathIdentity(workspaceRoot: string, path: string): WritingArticleIdentity | null {
  const workspace = normalizePath(workspaceRoot)
  const target = normalizePath(path)
  if (!workspace?.absolute || !target) return null
  const workspaceKey = /^[a-z]:\/$/.test(workspace.value) ? workspace.value : workspace.value.replace(/\/$/, '') || '/'
  const comparable = workspace.windows ? target.value.toLowerCase() : target.value
  const prefix = workspaceKey.endsWith('/') ? workspaceKey : `${workspaceKey}/`
  const documentPath = target.absolute
    ? comparable.startsWith(prefix) ? comparable.slice(prefix.length) : ''
    : comparable
  if (!documentPath || documentPath.includes(':')) return null
  return { workspaceKey, documentPath }
}

/** Only saved Markdown files have article context, never folders or virtual tabs. */
export function getWritingArticleIdentity(
  workspaceRoot: string,
  tab: { path: string; kind?: string; isFolder?: boolean },
): WritingArticleIdentity | null {
  if (tab.isFolder || (tab.kind !== undefined && tab.kind !== 'file') || !/\.(md|markdown)$/i.test(tab.path)) return null
  return getWritingPathIdentity(workspaceRoot, tab.path)
}

export function writingPathIsSameOrDescendant(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

export function rebaseWritingDocumentPath(path: string, oldRoot: string, newRoot: string): string | null {
  return writingPathIsSameOrDescendant(path, oldRoot) ? `${newRoot}${path.slice(oldRoot.length)}` : null
}

export function validateWritingProjectPatch(patch: WritingProjectPatch): WritingProjectPatch {
  const result: WritingProjectPatch = {}
  for (const key of ['goal', 'audience', 'outline'] as const) {
    if (patch[key] !== undefined) {
      if (typeof patch[key] !== 'string') throw new Error('Writing project text must be a string')
      result[key] = patch[key]
    }
  }
  if (patch.stage !== undefined) {
    if (!writingStages.includes(patch.stage)) throw new Error('Unknown writing stage')
    result.stage = patch.stage
  }
  return result
}
