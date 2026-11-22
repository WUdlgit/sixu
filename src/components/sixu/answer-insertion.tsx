'use client'

import { useEffect, useState } from 'react'
import emitter from '@/lib/emitter'
import { Button } from '@/components/ui/button'

export function AnswerInsertion({ path }: { path: string }) {
  const [offer, setOffer] = useState<{ text: string; insert: (text: string) => boolean } | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    function capture() {
      const selection = window.getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null
      const node = range?.commonAncestorContainer
      const element = node?.nodeType === Node.ELEMENT_NODE ? node as Element : node?.parentElement
      if (!range || range.collapsed || !element?.closest('[data-sixu-answer-body]')) {
        setOffer(null)
        return
      }
      const text = selection!.toString()
      if (!text.trim()) { setOffer(null); return }
      setNotice('')
      setOffer(null)
      emitter.emit('sixu-capture-insertion', { filePath: path, resolve: insert => setOffer({text, insert}) })
    }
    document.addEventListener('selectionchange', capture)
    return () => document.removeEventListener('selectionchange', capture)
  }, [path])
  return <>{offer && <Button size="sm" variant="outline" className="min-w-0 max-w-64" onMouseDown={event => event.preventDefault()} onClick={() => {
    const success = offer.insert(offer.text)
    setOffer(null)
    setNotice(success ? '已插入正文' : '插入位置已变化，请定位光标后重新选择回答。')
  }}><span className="truncate">插入《{path.split(/[\\/]/).pop()?.replace(/\.md$/i, '')}》</span></Button>}
    {notice && <small role="status">{notice}</small>}</>
}
