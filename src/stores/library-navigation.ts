import { create } from 'zustand'

export interface LibraryView { query: string; domain?: string; sourceAge?: 'all' | '7' | '30'; sourceSort?: 'default' | 'newest' | 'oldest' | 'title'; allSourceSort?: 'newest' | 'oldest' | 'title'; view: 'grid' | 'list'; sort: 'modified' | 'name'; limit: number; type: string; scope: 'article' | 'all'; scrollTop: number }
export const defaultLibraryView: LibraryView = { query: '', view: 'grid', sort: 'modified', limit: 60, type: 'all', scope: 'all', scrollTop: 0 }
export const useLibraryNavigation = create<{
  views: Record<string, LibraryView>
  update: (owner: string, patch: Partial<LibraryView>) => void
}>((set) => ({ views: {}, update: (owner, patch) => set(state => ({ views: { ...state.views, [owner]: { ...defaultLibraryView, ...state.views[owner], ...patch } } })) }))
