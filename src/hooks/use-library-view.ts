'use client'

import { useLayoutEffect, useRef } from 'react'
import useSettingStore from '@/stores/setting'
import { defaultLibraryView, useLibraryNavigation, type LibraryView } from '@/stores/library-navigation'

/** Session-only navigation memory is namespaced by workspace and collection. */
export function useLibraryView(collection: string, ready: boolean, itemCount: number, defaults: Partial<LibraryView> = {}) {
  const workspace = useSettingStore(state => state.workspacePath)
  const owner = JSON.stringify([workspace || '', collection])
  const stored = useLibraryNavigation(state => state.views[owner])
  const value = { ...defaultLibraryView, ...defaults, ...stored }
  const latestValue = useRef(value)
  latestValue.current = value
  const anchor = useRef<HTMLDivElement>(null)
  const restored = useRef('')
  useLayoutEffect(() => {
    const element = anchor.current?.closest<HTMLElement>('.sixu-full-library, .sixu-document-view')
    if (!element) return
    const initial = latestValue.current
    return () => {
      useLibraryNavigation.getState().update(owner, { ...initial, ...useLibraryNavigation.getState().views[owner], scrollTop: element.scrollTop })
      restored.current = ''
    }
  }, [owner])
  useLayoutEffect(() => {
    if (!ready || restored.current === owner) return
    const element = anchor.current?.closest<HTMLElement>('.sixu-full-library, .sixu-document-view')
    if (element) { element.scrollTop = value.scrollTop; restored.current = owner }
  }, [owner, ready, itemCount, value.scrollTop])
  return { value, anchor, update: (patch: Partial<LibraryView>) => useLibraryNavigation.getState().update(owner, { ...value, ...patch }) }
}
