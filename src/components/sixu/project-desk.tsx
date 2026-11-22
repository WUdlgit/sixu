'use client'

import { useEffect, useState } from 'react'
import { readDeskLinks } from '@/db/writing-projects'
import emitter from '@/lib/emitter'

export type DeskTarget = { kind: 'source' | 'discussion'; id: number }

export function ProjectDesk({ name, excerpt, question, projectId, busy, onOpen }: {
  name: string; excerpt?: string; question?: string | null; projectId?: string; busy: boolean
  onOpen: (target?: DeskTarget) => void
}) {
  const [links, setLinks] = useState<Awaited<ReturnType<typeof readDeskLinks>>>()
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!projectId) return
    let active = true
    const refresh = () => setRevision(value => value + 1)
    emitter.on('sixu-project-updated', refresh)
    emitter.on('plugin-records-changed', refresh)
    void readDeskLinks(projectId).then(result => {
      if (active) { setLinks(result); setError(false) }
    }).catch(() => { if (active) setError(true) })
    return () => {
      active = false
      emitter.off('sixu-project-updated', refresh)
      emitter.off('plugin-records-changed', refresh)
    }
  }, [projectId, revision])
  const discussion = links?.discussion
  return <section className="sixu-project-desk" aria-label="项目写作桌">
    <button type="button" className="sixu-desk-draft" disabled={busy} onClick={() => onOpen()}>
      <small>正在写的文章</small>
      <strong>{name.replace(/\.(md|markdown)$/i, '')}</strong>
      {question && <p className="sixu-desk-question"><b>接着写</b> {question}</p>}
      {excerpt && <p className="sixu-desk-excerpt">{excerpt}</p>}
    </button>
    {(!!links?.sources.length || discussion || error) && <aside aria-label="本文已关联">
      <h2>本文已关联</h2>
      {links?.sources.map(item => <button type="button" key={item.id} disabled={busy} onClick={() => onOpen({ kind:'source', id:item.id })}>
        <small>素材</small><strong>{item.title || '未命名素材'}</strong>{item.passage && <span>{item.passage}</span>}
      </button>)}
      {discussion && <button type="button" disabled={busy} onClick={() => onOpen({ kind:'discussion', id:discussion.id })}>
        <small>最近讨论</small><strong>{discussion.title}</strong>{discussion.passage && <span>{discussion.passage}</span>}
      </button>}
      {error && <p role="alert">本文关联内容读取失败。<button type="button" onClick={() => setRevision(value => value+1)}>重试</button></p>}
    </aside>}
  </section>
}
