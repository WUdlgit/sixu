'use client'

import { useState } from 'react'
import { saveChapterTarget, type AnswerQuote } from '@/db/chapter-plan'
import { useChapters } from '@/hooks/use-chapters'
import { useWritingProject } from '@/hooks/use-writing-project'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function ChapterQuoteDialog({quote,path,onClose}:{quote:AnswerQuote;path:string;onClose:()=>void}) {
  const {data,error,refresh} = useWritingProject()
  return <Dialog open onOpenChange={open=>{if(!open)onClose()}}><DialogContent>
    <DialogHeader><DialogTitle>放入章节提纲</DialogTitle><DialogDescription>{path}</DialogDescription></DialogHeader>
    <blockquote className="line-clamp-3">{quote.text}</blockquote>
    {error && <p role="alert">{error} <button onClick={refresh}>重试</button></p>}
    {data ? <ChooseChapter key={data.project.id} owner={data.project.id} quote={quote} onClose={onClose}/> : !error && <p role="status">正在读取文章…</p>}
  </DialogContent></Dialog>
}

function ChooseChapter({owner,quote,onClose}:{owner:string;quote:AnswerQuote;onClose:()=>void}) {
  const {rows,busy,error,save,retry}=useChapters(owner)
  const [choice,setChoice]=useState<string | null>(null)
  const [title,setTitle]=useState('')
  const selected=choice ?? rows?.[0]?.id ?? ''
  return <form className="sixu-chapter-form" onSubmit={event=>{
    event.preventDefault()
    void save(()=>saveChapterTarget(owner,selected?{id:selected}:{title},quote),onClose)
  }}>
    <label>放入章节 <select disabled={!rows || busy} value={selected} onChange={e=>setChoice(e.target.value)}>
      {rows?.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}<option value="">新建一节</option>
    </select></label>
    {!selected && <input aria-label="新章节名称" placeholder="新章节名称" value={title} disabled={busy} onChange={e=>setTitle(e.target.value)} />}
    {error && <p role="alert">{error} <button type="button" onClick={retry}>重读提纲</button></p>}
    <button disabled={!rows || busy || (!selected && !title.trim())}>保存到提纲</button>
  </form>
}
