'use client'

import { useEffect, useRef } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen, emitTo } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getAllWebviewWindows } from '@tauri-apps/api/webviewWindow'
import { exit } from '@tauri-apps/plugin-process'
import { toast } from 'sonner'
import { prepareActiveEditorDeactivationDurably } from '@/lib/editor-deactivation'
import useArticleStore from '@/stores/article'

async function flushDetachedEditors() {
  const editors = (await getAllWebviewWindows()).filter(window => window.label.startsWith('editor-'))
  if (!editors.length) return

  const requestId = crypto.randomUUID()
  const remaining = new Set(editors.map(window => window.label))
  let complete!: (saved: boolean) => void
  const result = new Promise<boolean>(resolve => { complete = resolve })
  const stop = await listen<{ requestId: string; label: string; saved: boolean }>(
    'sixu-editor-flush-result',
    ({ payload }) => {
      if (payload.requestId !== requestId || !remaining.delete(payload.label)) return
      if (!payload.saved) complete(false)
      else if (remaining.size === 0) complete(true)
    },
  )
  const timer = setTimeout(() => complete(false), 10_000)
  try {
    await Promise.all(editors.map(window => emitTo(window.label, 'sixu-editor-flush-request', requestId)))
    if (!await result) throw new Error('Detached editor could not confirm save')
  } finally {
    clearTimeout(timer)
    stop()
  }
}

export function UnsavedCloseGuard() {
  const working = useRef(false)
  useEffect(() => {
    if (!isTauri() || getCurrentWindow().label !== 'main') return
    let disposed = false
    const registration = listen('sixu-quit-requested', async () => {
      if (disposed || working.current) return
      working.current = true
      try {
        await flushDetachedEditors()
        const state = useArticleStore.getState()
        if (!await prepareActiveEditorDeactivationDurably(state.activeFilePath)) {
          throw new Error('Editor flush failed')
        }
        await state.flushAllPendingArticleSaves()
        if (state.hasPendingArticleSaves()) throw new Error('Pending saves remain')
        if (!disposed) await exit(0)
      } catch (error) {
        console.error('Quit save failed:', error)
        toast.error('尚有草稿未能确认保存，已取消退出。请检查打开的编辑窗口，保存后再试。', {
          id: 'sixu-quit-save-failed',
          duration: Infinity,
        })
      } finally {
        working.current = false
      }
    })
    void registration.catch(error => {
      console.error('Quit listener registration failed:', error)
      toast.error('退出保存保护未能初始化，请先保存草稿。')
    })
    return () => {
      disposed = true
      void registration.then(stop => stop(), () => undefined)
    }
  }, [])
  return null
}
