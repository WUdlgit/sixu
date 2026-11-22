'use client'

import { useEffect } from 'react'
import { FilePlus2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useWritingWorkspace } from '@/stores/writing-workspace'

export function WritingWelcome({ enableShortcuts = true }: { enableShortcuts?: boolean }) {
  useEffect(() => {
    if (!enableShortcuts) return
    function handleNewArticle(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'n' || event.altKey || event.shiftKey || event.repeat) return
      event.preventDefault()
      useWritingWorkspace.getState().requestNewArticle()
    }
    window.addEventListener('keydown', handleNewArticle)
    return () => window.removeEventListener('keydown', handleNewArticle)
  }, [enableShortcuts])
  return <div className="sixu-writing-welcome">
    <h1>打开或新建一篇文章</h1>
    <div className="sixu-welcome-actions">
      <Button onClick={() => useWritingWorkspace.getState().requestNewArticle()}><FilePlus2 />新建文章</Button>
      <Button variant="outline" onClick={() => useWritingWorkspace.getState().setLibraryTab('articles')}>返回我的空间</Button>
    </div>
  </div>
}
