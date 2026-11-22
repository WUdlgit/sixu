'use client'

import { useEffect, useRef, useState } from 'react'
import { DEFAULT_WORKSPACE_WIDTHS, normalizeWorkspaceWidths, resolveWorkspaceWidths, WORKSPACE_WIDTHS_KEY, type WorkspaceWidths } from '@/lib/sixu/workspace-widths'

export function useWorkspaceWidths(left: boolean, split: boolean) {
  const [preferred, setPreferred] = useState<WorkspaceWidths>({ ...DEFAULT_WORKSPACE_WIDTHS })
  const latest = useRef(preferred)
  const [viewport, setViewport] = useState(1360)
  useEffect(() => {
    try {
      const saved = normalizeWorkspaceWidths(JSON.parse(localStorage.getItem(WORKSPACE_WIDTHS_KEY) || 'null'))
      latest.current = saved; setPreferred(saved)
    } catch { /* Unavailable or malformed view preferences never block documents. */ }
    const updateViewport = () => setViewport(window.innerWidth)
    updateViewport()
    window.addEventListener('resize', updateViewport)
    return () => window.removeEventListener('resize', updateViewport)
  }, [])
  function resize(key: keyof WorkspaceWidths, value: number) {
    latest.current = { ...latest.current, [key]: value }
    setPreferred(latest.current)
  }
  function commit() {
    try { localStorage.setItem(WORKSPACE_WIDTHS_KEY, JSON.stringify(latest.current)) }
    catch { /* Resizing still works when view preferences cannot be saved. */ }
  }
  function reset(key: keyof WorkspaceWidths) { resize(key, DEFAULT_WORKSPACE_WIDTHS[key]); commit() }
  return { ...resolveWorkspaceWidths(preferred, viewport, left, split), resize, commit, reset }
}
