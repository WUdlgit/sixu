import { executeRecordTransaction, type RecordStatement } from './index'
import { fileIdeaSteps } from './idea-cards'
import { projectDatabase } from './writing-projects'
import { captureAnchor, type TextAnchor } from '@/lib/sixu/text-anchor'

export interface SourceHighlight extends TextAnchor {
  id: string
  mark_id: number
  note: string | null
  color: string
  created_at: number
  updated_at: number
}

export async function listHighlights(markId: number) {
  const db = await projectDatabase()
  return db.select<SourceHighlight[]>('select * from sixu_source_highlights where mark_id=$1 order by start_offset,created_at,id', [markId])
}

export async function addHighlight(markId: number, text: string, start: number, end: number) {
  const anchor = captureAnchor(text, start, end)
  await projectDatabase()
  const id = crypto.randomUUID()
  await executeRecordTransaction([{ sql: `insert into sixu_source_highlights
    (id,mark_id,quote,start_offset,end_offset,prefix,suffix,created_at,updated_at)
    select $1,id,$2,$3,$4,$5,$6,$7,$7 from marks where id=$8 and deleted=0
    and coalesce(nullif(content,''),nullif(desc,''),url,'')=$9`,
    values: [id,anchor.quote,start,end,anchor.prefix,anchor.suffix,Date.now(),markId,text], expectedRows: 1 }])
  return id
}

export async function updateHighlight(markId: number, id: string, note: string | null, color: string) {
  await projectDatabase()
  await executeRecordTransaction([{ sql: 'update sixu_source_highlights set note=$1,color=$2,updated_at=$3 where mark_id=$4 and id=$5',
    values: [note,color,Date.now(),markId,id], expectedRows: 1 }])
}

export async function removeHighlight(markId: number, id: string) {
  await projectDatabase()
  await executeRecordTransaction([{ sql: 'delete from sixu_source_highlights where mark_id=$1 and id=$2', values: [markId,id], expectedRows: 1 }])
}

export async function addHighlightToChapter(project: string, chapter: string | null, markId: number, id: string) {
  await projectDatabase()
  const target = chapter ?? crypto.randomUUID()
  const statements: RecordStatement[] = []
  if (!chapter) statements.push({ sql: `insert into sixu_chapters select $1,id,'素材摘记',1 from sixu_writing_projects
    where id=$2 and not exists(select 1 from sixu_chapters where projectId=$2)`, values: [target,project], expectedRows: 1 })
  const cardId = crypto.randomUUID()
  statements.push({
    sql: `insert into sixu_idea_cards
      (id,article_id,workspace_key,owner_path,kind,content,mark_id,highlight_id,position)
      select $1,p.id,p.workspaceKey,p.documentPath,'摘录',h.quote,h.mark_id,h.id,
        (select coalesce(max(position),0)+1 from sixu_idea_cards)
      from sixu_writing_projects p join sixu_chapters c on c.projectId=p.id
      join sixu_source_highlights h on h.mark_id=$4 and h.id=$5
      where p.id=$2 and c.id=$3`,
    values: [cardId, project, target, markId, id], expectedRows: 1,
  }, ...fileIdeaSteps(project, { id: cardId, revision: 0 }, target))
  await executeRecordTransaction(statements)
}
