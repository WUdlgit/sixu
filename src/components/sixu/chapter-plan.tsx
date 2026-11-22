'use client'

import { useRef, useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, FilePlus2, Layers, Link2, PenLine, Pencil, RotateCcw, Sparkles } from 'lucide-react'
import { attachChapterExcerpt, removeChapterItem, renameChapter, resolveChapterMessage, saveChapterTarget, swapChapters, type Chapter, type ChapterItem } from '@/db/chapter-plan'
import { getExcerptOriginal } from '@/db/writing-projects'
import { IdeaBoard } from './idea-board'
import { moveOutlineItemToPool } from '@/db/idea-cards'
import { useChapters } from '@/hooks/use-chapters'
import type { WritingProjectData } from '@/hooks/use-writing-project'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import useChatStore from '@/stores/chat'
import useArticleStore from '@/stores/article'
import emitter from '@/lib/emitter'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'

export function ChapterPlan({data,focusId}:{data:WritingProjectData;focusId?:string}) {
  const owner=data.project.id
  const plan=useChapters(owner)
  const [boardOpen,setBoardOpen]=useState(false)
  const [title,setTitle]=useState('')
  const [notice,setNotice]=useState('')
  const [insert,setInsert]=useState<{title: string; apply: () => boolean} | null>(null)
  const active=useRef(false)
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  const rows=plan.rows
  const focused=rows?.find(chapter=>chapter.id===focusId)
  async function goBack(item:ChapterItem) {
    setNotice('')
    try {
      const target=await resolveChapterMessage(item)
      if(!active.current)return
      const chat=useChatStore.getState()
      if(chat.loading)throw new Error('请等当前回答完成后再打开原讨论。')
      await chat.switchConversation(target.conversationId)
      if(!active.current)return
      const current=useChatStore.getState()
      if(current.currentConversationId!==target.conversationId || !current.chats.some(row=>row.id===target.messageId && row.syncId===item.messageSyncId))
        throw new Error('原回答未能定位，请重试。')
      usePluginUiStore.getState().setActiveRightView(null)
      const workspace=useWritingWorkspace.getState()
      workspace.setSurface('document')
      workspace.setSection('draft')
      workspace.setDiscussionOpen(true)
      useWritingWorkspace.setState({messageJump:target})
    } catch(e){if(active.current)setNotice(e instanceof Error?e.message:'原讨论打开失败。')}
  }
  function prepareHeading(chapter:Chapter) {
    let captured = false
    emitter.emit('sixu-capture-insertion', {
      filePath: useArticleStore.getState().activeFilePath,
      heading: true,
      resolve: apply => {
        captured = true
        setInsert({title: chapter.title, apply: () => apply(chapter.title)})
      },
    })
    setNotice(captured ? '' : '请先在可编辑的正文中定位插入位置。')
  }
  async function locateExcerpt(item:ChapterItem) {
    if (!item.sourceId || !item.excerpt) return
    try {
      const original = await getExcerptOriginal(item.sourceId)
      if (!active.current) return
      if (!original) { setNotice('这条摘录的原素材已不可用。'); return }
      const workspace = useWritingWorkspace.getState()
      workspace.setSection('draft')
      workspace.readReference(owner, original, item.excerpt, original.excerptOffset ?? undefined)
    } catch { if (active.current) setNotice('原素材读取失败，可重新定位。') }
  }
  function items(chapter:Chapter) {
    if (!chapter.items.length) return <p className="sixu-chapter-empty">这一节还没有挂入素材或观点。</p>
    return <ul className="sixu-chapter-items">{chapter.items.map(item=><li key={item.itemId} className="sixu-chapter-item">
      {item.sourceId ? <>
        <blockquote className="sixu-chapter-quote">{item.excerpt ?? '原摘录已不可用'}</blockquote>
        <div className="sixu-chapter-item-meta">
          {(item.sourceLabel || item.url) && <small>{[item.sourceLabel, item.url].filter(Boolean).join(' · ')}</small>}
        </div>
      </> : <>
        <blockquote className="sixu-chapter-quote">{item.passage}</blockquote>
      </>}
      <div className="sixu-chapter-item-actions">
        {item.sourceId && item.excerpt && <button type="button" onClick={()=>void locateExcerpt(item)}><Link2 />在原文中定位</button>}
        {!item.sourceId && item.messageSyncId && <button type="button" onClick={()=>void goBack(item)}><CornerDownLeft />回到原回答</button>}
        {!focusId && <button type="button" disabled={plan.busy} onClick={()=>void plan.save(()=>removeChapterItem(owner,chapter.id,item.itemId,item.ideaId))}>{item.ideaId ? '移回未分组构思池' : '移出本节'}</button>}
        {!focusId && !item.ideaId && (item.passage || item.excerpt) && <button type="button" disabled={plan.busy}
          onClick={()=>void plan.save(()=>moveOutlineItemToPool(data.project,chapter.id,item))}>移回未分组构思池</button>}
      </div>
    </li>)}</ul>
  }
  return <div className="sixu-chapters" data-focused={Boolean(focusId)}>
    {focusId ? <header className="sixu-chapters-focus-header"><span><PenLine />正在写这一节</span><button type="button" className="sixu-chip-btn" onClick={()=>useWritingWorkspace.setState({chapterFocus:null})}>收起</button></header>
      : <div className="sixu-chapters-top">
          <div className="sixu-view-heading">
            <h1>章节提纲与构思</h1>
            <p>先在构思看板自由收集灵感与摘录，再排进具体章节作为写作支架。</p>
          </div>
          <button type="button" className="sixu-board-toggle" aria-expanded={boardOpen} onClick={()=>setBoardOpen(v=>!v)}>
            <Layers /><span>{boardOpen ? '收起构思看板' : '展开项目构思看板'}</span>
          </button>
        </div>}
    {!focusId && boardOpen && <div className="sixu-board-panel"><IdeaBoard key={owner} owner={data.project} plan={plan} /></div>}
    {plan.error && <p className="sixu-inline-error" role="alert">{plan.error} <button type="button" onClick={plan.retry}><RotateCcw />重读提纲</button></p>}
    {notice && <p className="sixu-chapter-notice" role="status">{notice}</p>}
    {!rows && !plan.error && <p className="sixu-muted" role="status">正在读取提纲…</p>}
    {focusId ? focused && <section className="sixu-chapter-card sixu-chapter-card-focus">
      <h2>{focused.title}</h2>
      {items(focused)}
      {insert ? <div className="sixu-insert-confirm">
        <p>在光标所在正文块之后插入二级标题「{insert.title}」？</p>
        <div className="sixu-chapter-item-actions">
          <button type="button" className="sixu-primary-chip" onClick={()=>{const ok=insert.apply();setInsert(null);setNotice(ok?'标题已插入。':'正文位置已变化，请重新选择。')}}>确认插入标题</button>
          <button type="button" onClick={()=>setInsert(null)}>取消</button>
        </div>
      </div> : <button type="button" className="sixu-primary-chip" onClick={()=>prepareHeading(focused)}>插入到正文</button>}
    </section>
      : <>
        <form className="sixu-chapter-create" onSubmit={e=>{e.preventDefault();void plan.save(()=>saveChapterTarget(owner,{title}),()=>setTitle(''))}}>
          <input aria-label="新章节名称" placeholder="输入新章节标题，例如：开场 / 核心转折…" value={title} disabled={plan.busy} onChange={e=>setTitle(e.target.value)} />
          <button className="sixu-primary-action" disabled={!rows || plan.busy || !title.trim()}><FilePlus2 />新建章节</button>
        </form>
        {rows?.length === 0 && !plan.error && <div className="sixu-chapters-empty">
          <Sparkles />
          <p>还没有章节提纲。你可以先新建一节，或在上方打开「构思看板」沉淀零散卡片。</p>
        </div>}
        <div className="sixu-chapter-list">
        {rows?.map((chapter,index)=><section key={chapter.id} className="sixu-chapter-card">
          <div className="sixu-chapter-card-head">
            <ChapterName chapter={chapter} disabled={plan.busy} save={(value,done)=>void plan.save(()=>renameChapter(owner,chapter,value),done)} />
            <div className="sixu-chapter-actions">
              <button type="button" title="上移" disabled={plan.busy || !index} onClick={()=>void plan.save(()=>swapChapters(owner,chapter,rows[index-1]))}><ArrowUp />上移</button>
              <button type="button" title="下移" disabled={plan.busy || index===rows.length-1} onClick={()=>void plan.save(()=>swapChapters(owner,chapter,rows[index+1]))}><ArrowDown />下移</button>
              <button type="button" className="sixu-chapter-focus-btn" onClick={()=>useWritingWorkspace.getState().focusChapter(owner,chapter.id)}><PenLine />写这一节</button>
            </div>
          </div>
          {items(chapter)}
          <ExcerptPicker data={data} chapter={chapter} busy={plan.busy} attach={(source,done)=>void plan.save(()=>attachChapterExcerpt(owner,chapter.id,source),done)} />
        </section>)}
        </div>
      </>}
  </div>
}

function ChapterName({chapter,disabled,save}:{chapter:Chapter;disabled:boolean;save:(value:string,done:()=>void)=>void}) {
  const [draft,setDraft]=useState<string | null>(null)
  return draft===null ? <header className="sixu-chapter-title"><h3>{chapter.title}</h3><button type="button" className="sixu-chapter-rename-btn" onClick={()=>setDraft(chapter.title)}><Pencil />改名</button></header>
    : <form className="sixu-chapter-rename-form" onSubmit={e=>{e.preventDefault();save(draft,()=>setDraft(null))}}>
      <input aria-label="修改章节名称" value={draft} disabled={disabled} onChange={e=>setDraft(e.target.value)}/>
      <button disabled={disabled || !draft.trim()}>保存名称</button><button type="button" disabled={disabled} onClick={()=>setDraft(null)}>取消</button></form>
}

function ExcerptPicker({data,chapter,busy,attach}:{data:WritingProjectData;chapter:Chapter;busy:boolean;attach:(source:string,done:()=>void)=>void}) {
  const [choice,setChoice]=useState('')
  const options=data.sources.filter(mark=>mark.sourceId?.startsWith('sixu-excerpt:') && !chapter.items.some(item=>item.sourceId===mark.sourceId))
  if(!options.length)return null
  return <form className="sixu-chapter-picker" onSubmit={e=>{e.preventDefault();attach(choice,()=>setChoice(''))}}>
    <select aria-label="本文已关联摘录" value={choice} disabled={busy} onChange={e=>setChoice(e.target.value)}>
      <option value="">选一条本文摘录</option>{options.map(mark=><option key={mark.id} value={mark.sourceId ?? ''}>{mark.content?.slice(0,90)} · {mark.desc}</option>)}
    </select><button disabled={busy || !options.some(mark=>mark.sourceId===choice)}>挂到本节</button>
  </form>
}
