import { create } from 'zustand'

export type ArticleSaveStatus = { revision: number; phase: 'pending' | 'saving' | 'saved' | 'error'; savedAt?: number; warning?: string }
export const articleSaveKey = (workspace: string | undefined, path: string) => JSON.stringify([workspace || '', path])

/** Content stays in the durable save queue/editor, never in this presentation store. */
export const useArticleSaveState = create<{
  entries: Record<string, ArticleSaveStatus>
  queue: (key: string) => number
  update: (key: string, revision: number, patch: Partial<ArticleSaveStatus>) => void
}>((set, get) => ({
  entries: {},
  queue(key) {
    const revision = (get().entries[key]?.revision || 0) + 1
    set(state => ({ entries: { ...state.entries, [key]: { revision, phase: 'pending' } } }))
    return revision
  },
  update(key, revision, patch) {
    if (get().entries[key]?.revision !== revision) return
    set(state => ({ entries: { ...state.entries, [key]: { ...state.entries[key], ...patch, revision } } }))
  },
}))
