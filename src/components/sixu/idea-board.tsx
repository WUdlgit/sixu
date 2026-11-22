'use client'

import { useState } from 'react'
import { createIdea, deleteIdea, editIdea, fileIdea, ideaGroups, ideaKinds, regroupIdea,
  resolveHighlightSource, returnIdea, swapIdeas, type BoardOwner, type IdeaCard, type IdeaType } from '@/db/idea-cards'
import { useIdeaBoard } from '@/hooks/use-idea-board'
import type { useChapters } from '@/hooks/use-chapters'
import useChatStore from '@/stores/chat'
import emitter from '@/lib/emitter'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'

export function IdeaBoard({owner,plan}:{owner:BoardOwner; plan:ReturnType<typeof useChapters>}) {
  const board = useIdeaBoard(owner.id)
  const discussionBusy = useChatStore(state => state.loading)
  const [content,setContent] = useState('')
  const [kind,setKind] = useState<IdeaType>('观点')
  const [scope,setScope] = useState<'article'|'folder'>('article')
  const [editing,setEditing] = useState<IdeaCard | null>(null)
  const [chapter,setChapter] = useState('')
  const [confirmDelete,setConfirmDelete] = useState('')
  const [notice,setNotice] = useState('')
  const chapters = plan.rows ?? []
  const target = chapters.find(row => row.id===chapter) ?? chapters[0]
  const cards = board.cards ?? []
  const disabled = plan.busy || !plan.rows || !board.cards || board.error

  function clearForm() { setContent(''); setEditing(null) }
  function discuss(card:IdeaCard) {
    usePluginUiStore.getState().setActiveRightView(null)
    useWritingWorkspace.getState().setDiscussionOpen(true)
    emitter.emit('quick-prompt-send', `请和我讨论这张「${card.kind}」构思卡。\n\n${card.content}`)
  }
  async function locateSource(card:IdeaCard) {
    if (!card.mark_id) return
    setNotice('')
    try {
      const resolved = await resolveHighlightSource(card.mark_id, card.highlight_id, card.content)
      if (!resolved) { setNotice('这张构思卡的原素材已不可用。'); return }
      const workspace = useWritingWorkspace.getState()
      workspace.setSection('draft')
      workspace.readReference(owner.id, resolved.mark, resolved.quote, resolved.offset)
    } catch { setNotice('原素材读取失败，请稍后重试。') }
  }
  function cardList(rows:IdeaCard[]) {
    return <ul className="sixu-idea-list">{rows.map((card,index) => <li key={card.id} className="sixu-idea-card" data-kind={card.kind}>
      <div className="sixu-idea-card-meta">
        <span className="sixu-idea-kind">{card.kind}</span>
        <small>{card.article_id ? '本文' : card.owner_path || '工作区'}</small>
      </div>
      <p className="sixu-idea-card-body">{card.content}</p>
      <div className="sixu-idea-card-actions">
        {card.mark_id && <button type="button" disabled={disabled} onClick={() => void locateSource(card)}>在原文中定位</button>}
        <button type="button" disabled={disabled} onClick={() => { setEditing(card); setContent(card.content); setKind(card.kind) }}>编辑</button>
        <button type="button" disabled={discussionBusy} onClick={() => discuss(card)}>发送到讨论</button>
        {card.chapter_id ? <button type="button" disabled={disabled} onClick={() => void plan.save(() => returnIdea(owner.id,card))}>移回构思池</button>
          : <>
            <select aria-label="卡片分组" disabled={disabled} value={card.board_group} onChange={e =>
              void plan.save(() => regroupIdea(owner.id,card,e.target.value as IdeaCard['board_group']))}>
              {ideaGroups.map(group => <option key={group}>{group}</option>)}
            </select>
            <button type="button" disabled={disabled || index===0} onClick={() => void plan.save(() => swapIdeas(owner.id,card,rows[index-1]))}>上移</button>
            <button type="button" disabled={disabled || index===rows.length-1} onClick={() => void plan.save(() => swapIdeas(owner.id,card,rows[index+1]))}>下移</button>
            <button type="button" className="sixu-idea-file-btn" disabled={disabled || !target} onClick={() => target && void plan.save(() => fileIdea(owner.id,card,target.id))}>归入章节</button>
          </>}
        {confirmDelete===card.id ? <span className="sixu-idea-delete-confirm">
          <button type="button" className="sixu-danger-btn" disabled={disabled} onClick={() => void plan.save(() => deleteIdea(owner.id,card), () => {
            setConfirmDelete(''); if (editing?.id===card.id) clearForm()
          })}>确认删除卡片</button>
          <button type="button" onClick={() => setConfirmDelete('')}>取消</button>
        </span> : <button type="button" className="sixu-idea-delete-btn" disabled={disabled} onClick={() => setConfirmDelete(card.id)}>删除卡片</button>}
      </div>
    </li>)}</ul>
  }
  const hasFiled = chapters.some(row => cards.some(card => card.chapter_id === row.id))
  return <div className="sixu-idea-board">
    <div className="sixu-idea-board-header">
      <div>
        <h2>项目构思看板</h2>
        <p>收集观点、问题与素材摘录，按研究进度排列后归入对应章节。</p>
      </div>
      <div className="sixu-idea-board-controls">
        {target && <label className="sixu-idea-target"><span>归入章节</span><select value={target.id} onChange={e => setChapter(e.target.value)}>
          {chapters.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>}
        <button type="button" className="sixu-chip-btn" onClick={board.reload}>重读卡片</button>
      </div>
    </div>
    {board.error && <p className="sixu-inline-error" role="alert">构思卡片读取失败。</p>}
    {notice && <p className="sixu-chapter-notice" role="status">{notice}</p>}
    <form className="sixu-idea-composer" onSubmit={e => {
      e.preventDefault()
      void plan.save(() => editing ? editIdea(owner.id,editing,content,kind) : createIdea(owner,{kind,content,scope}),clearForm)
    }}>
      <div className="sixu-idea-composer-meta">
        <label>卡片类型 <select value={kind} onChange={e => setKind(e.target.value as IdeaType)}>
          {ideaKinds.map(value => <option key={value}>{value}</option>)}</select></label>
        {!editing && <label>归属 <select value={scope} onChange={e => setScope(e.target.value as typeof scope)}>
          <option value="article">本文</option><option value="folder">当前项目目录</option></select></label>}
      </div>
      <textarea aria-label="构思内容" rows={2} placeholder="写下一个观点、未解决的问题或灵感片段…" value={content} onChange={e => setContent(e.target.value)} />
      <div className="sixu-idea-composer-actions">
        <button className="sixu-primary-action" disabled={disabled || !content.trim()}>{editing ? '保存修改' : '新建卡片'}</button>
        {editing && <button type="button" className="sixu-chip-btn" onClick={clearForm}>取消编辑</button>}
      </div>
    </form>
    <div className="sixu-idea-columns">
      {ideaGroups.map(group => {
        const rows = cards.filter(card => !card.chapter_id && card.board_group===group)
        return <section key={group} className="sixu-idea-column">
          <header><h3>{group}</h3><span>{rows.length}</span></header>
          {rows.length > 0 ? cardList(rows) : <p className="sixu-idea-column-empty">暂无卡片</p>}
        </section>
      })}
    </div>
    {hasFiled && <div className="sixu-idea-filed">
      {chapters.map(row => {
        const rows = cards.filter(card => card.chapter_id===row.id)
        return rows.length>0 && <section key={row.id} className="sixu-idea-filed-group">
          <h3>章节 · {row.title}</h3>
          {cardList(rows)}
        </section>
      })}
    </div>}
  </div>
}
