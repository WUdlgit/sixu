'use client'

import { useEffect, useState } from 'react'
import { getCurrentEditorWorkspaceRoot } from '@/lib/editor-deactivation'
import { readWritingPlan, type WritingPlanRow } from '@/db/writing-projects'
import emitter from '@/lib/emitter'
import { Button } from '@/components/ui/button'

const labels = { idea: '构思', outline: '整理大纲', draft: '写初稿', review: '修改', unset: '未设置' }
type Stage = keyof typeof labels

export function useWritingPlanRows(workspace: string, filePaths: string[]) {
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<{ key: string; revision: number; error?: boolean; rows?: Map<string, WritingPlanRow> } | null>(null)
  const paths = JSON.stringify(filePaths)
  const key = JSON.stringify([workspace, paths])
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1)
    emitter.on('sixu-project-updated', refresh)
    return () => emitter.off('sixu-project-updated', refresh)
  }, [])
  useEffect(() => {
    let active = true
    void getCurrentEditorWorkspaceRoot().then(root => readWritingPlan(root, JSON.parse(paths)))
      .then(rows => { if (active) setSnapshot({ key, rows, revision }) })
      .catch(() => { if (active) setSnapshot(previous => ({ key, revision, error: true, rows: previous?.key === key ? previous.rows : undefined })) })
    return () => { active = false }
  }, [paths, key, revision])
  return { rows: snapshot?.key === key ? snapshot.rows : undefined, error: snapshot?.key === key && snapshot.error, pending: snapshot?.key !== key || snapshot.revision !== revision,
    retry: () => setRevision(value => value + 1) }
}

export function WritingPlan({ files, pending, rows, retry, busy, onOpen }: {
  files: { path: string; name: string }[]
  pending: boolean
  rows?: Map<string, WritingPlanRow>
  retry: () => void
  busy: boolean
  onOpen: (path: string, name: string) => void
}) {
  const [stage, setStage] = useState<Stage | 'all'>('all')
  if (pending) return <p role="status">正在读取创作进度…</p>
  if (!rows) return <p role="alert">创作进度读取失败。<Button variant="ghost" onClick={retry}>重试</Button></p>
  const visible = files.filter(file => stage === 'all' || (rows.get(file.path)?.stage ?? 'unset') === stage)
  return <div className="space-y-3 py-3">
    <label className="flex items-center gap-2 text-sm">创作阶段
      <select className="rounded border bg-background p-1" value={stage} onChange={event => setStage(event.target.value as Stage | 'all')}>
        <option value="all">全部阶段</option>{Object.entries(labels).map(([value,title]) => <option key={value} value={value}>{title}</option>)}
      </select>
    </label>
    {visible.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr><th scope="col">文章</th><th scope="col">阶段</th><th scope="col">本文素材</th><th scope="col">关联讨论</th></tr></thead>
      <tbody>{visible.map(file => {
        const item = rows.get(file.path)
        return <tr className="border-t" key={file.path}>
          <td className="py-2"><button className="text-left hover:underline" disabled={busy} onClick={() => onOpen(file.path,file.name)}>{file.name.replace(/\.(md|markdown)$/i,'')}</button>
            {item?.goal && <p className="line-clamp-1 text-xs text-muted-foreground">{item.goal}</p>}</td>
          <td>{labels[item?.stage ?? 'unset']}</td><td>{item?.sourceCount ?? 0}</td><td>{item?.conversationCount ?? 0}</td>
        </tr>
      })}</tbody>
    </table></div> : <p className="text-sm text-muted-foreground">当前范围内没有符合条件的文章。</p>}
  </div>
}
