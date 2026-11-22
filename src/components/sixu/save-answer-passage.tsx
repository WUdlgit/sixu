'use client'

import { useEffect, useState } from 'react'
import { ChapterQuoteDialog } from './chapter-quote-dialog'
import type { AnswerQuote } from '@/db/chapter-plan'
import useArticleStore from '@/stores/article'
import useSettingStore from '@/stores/setting'
import emitter from '@/lib/emitter'
import { Button } from '@/components/ui/button'

export function SaveAnswerPassage({ conversationId }: { conversationId: number | null | undefined }) {
  const [passage, setPassage] = useState('')
  const path = useArticleStore(state=>state.activeFilePath)
  const workspace = useSettingStore(state=>state.workspacePath)
  const [message,setMessage]=useState<number | null>(null)
  const [chosen,setChosen]=useState<{quote:AnswerQuote;path:string;workspace:string} | null>(null)
  useEffect(()=>{setChosen(null)},[path,workspace,conversationId])
  useEffect(() => {
    function capture() {
      const selection = window.getSelection()
      const node = selection?.anchorNode
      const element = node instanceof Element ? node : node?.parentElement
      const answer = element?.closest('[data-sixu-response-text]')
      const inside = answer && selection?.focusNode && answer.contains(selection.focusNode)
      setMessage(inside && Number(answer.getAttribute('data-conversation-id'))===conversationId ? Number(answer.getAttribute('data-answer-id')) : null)
      setPassage(inside && !selection.isCollapsed ? selection.toString() : '')
    }
    document.addEventListener('selectionchange', capture)
    return () => document.removeEventListener('selectionchange', capture)
  }, [conversationId])
  if (chosen && chosen.path===path && chosen.workspace===workspace && chosen.quote.conversationId===conversationId)
    return <ChapterQuoteDialog path={path} quote={chosen.quote} onClose={()=>setChosen(null)} />
  if (!passage.trim()) return null
  return <><Button type="button" size="sm" variant="outline" onMouseDown={event => event.preventDefault()}
    onClick={() => {
      emitter.emit('quickRecordTextHandler', { prefillText: passage })
      setPassage('')
    }}>把选段存为素材</Button>
    {message && conversationId && /\.(md|markdown)$/i.test(path) ? <Button size="sm" variant="outline"
      onMouseDown={event=>event.preventDefault()} onClick={()=>setChosen({path,workspace,quote:{text:passage,messageId:message,conversationId}})}>放入提纲</Button> : null}</>
}
