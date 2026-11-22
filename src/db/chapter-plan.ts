import { executeRecordTransaction, type RecordStatement } from './index'
import { projectDatabase } from './writing-projects'

export interface ChapterItem {
  ideaId?: string | null
  itemId: number
  passage: string | null
  conversationSyncId: string | null
  messageSyncId: string | null
  sourceId: string | null
  excerpt: string | null
  sourceLabel: string | null
  url: string | null
}
export interface Chapter { id: string; title: string; position: number; items: ChapterItem[] }
export interface AnswerQuote { text: string; conversationId: number; messageId: number }
export type ChapterTarget = { id: string } | { title: string }

export async function readChapters(projectId: string): Promise<Chapter[]> {
  const db = await projectDatabase()
  const rows = await db.select<(Omit<Chapter,'items'> & ChapterItem)[]>(`select c.id,c.title,c.position,i.id as itemId,
    a.id as ideaId,i.passage,i.conversationSyncId,i.messageSyncId,i.sourceId,m.content as excerpt,m.desc as sourceLabel,m.url
    from sixu_chapters c left join sixu_chapter_items i on i.chapterId=c.id
    left join sixu_idea_cards a on a.item_id=i.id
    left join marks m on m.sourceId=i.sourceId and m.deleted=0
    where c.projectId=$1 order by c.position,c.id,i.id`, [projectId])
  const chapters = new Map<string,Chapter>()
  for (const {id,title,position,...item} of rows) {
    if (!chapters.has(id)) chapters.set(id,{id,title,position,items:[]})
    if (item.itemId != null) chapters.get(id)!.items.push(item)
  }
  return [...chapters.values()]
}

function titleOf(value: string) {
  if (!value.trim()) throw new Error('请输入章节名称。')
  return value.trim()
}

// Creating a section and capturing its first quote must commit together.
export async function saveChapterTarget(projectId: string, target: ChapterTarget, quote?: AnswerQuote) {
  await projectDatabase()
  const id = 'id' in target ? target.id : crypto.randomUUID()
  const statements: RecordStatement[] = []
  if ('title' in target) statements.push({sql:`insert into sixu_chapters
    select $1,p.id,$2,(select coalesce(max(position),0)+1 from sixu_chapters where projectId=p.id)
    from sixu_writing_projects p where p.id=$3`, values:[id,titleOf(target.title),projectId], expectedRows:1})
  if (quote) {
    if (!quote.text.trim()) throw new Error('请先选择回答中的文字。')
    statements.push({sql:`insert into sixu_chapter_items(chapterId,passage,conversationSyncId,messageSyncId)
      select s.id,$1,c.syncId,h.syncId from sixu_chapters s, conversations c join chats h on h.conversationId=c.id
      where s.projectId=$2 and s.id=$3 and c.id=$4 and h.id=$5 and h.role='system'
      and nullif(c.syncId,'') is not null and nullif(h.syncId,'') is not null`,
      values:[quote.text,projectId,id,quote.conversationId,quote.messageId],expectedRows:1})
  }
  await executeRecordTransaction(statements)
  return id
}

export async function renameChapter(owner: string, chapter: Chapter, title: string) {
  await executeRecordTransaction([{sql:'update sixu_chapters set title=$1 where projectId=$2 and id=$3 and title=$4',
    values:[titleOf(title),owner,chapter.id,chapter.title],expectedRows:1}])
}

export async function swapChapters(owner: string, first: Chapter, second: Chapter) {
  await executeRecordTransaction([{sql:`update sixu_chapters set position=case id when $1 then $2 else $3 end
    where projectId=$4 and ((id=$1 and position=$3) or (id=$5 and position=$2))`,
    values:[first.id,second.position,first.position,owner,second.id],expectedRows:2}])
}

export async function attachChapterExcerpt(owner: string, chapterId: string, sourceId: string) {
  await executeRecordTransaction([{sql:`insert into sixu_chapter_items(chapterId,sourceId)
    select c.id,r.sourceId from sixu_chapters c join sixu_writing_sources r on r.projectId=c.projectId
    join marks m on m.sourceId=r.sourceId where c.projectId=$1 and c.id=$2 and r.sourceId=$3
    and m.deleted=0 and substr(m.sourceId,1,13)='sixu-excerpt:'`, values:[owner,chapterId,sourceId],expectedRows:1}])
}

export async function removeChapterItem(owner: string, chapterId: string, itemId: number, ideaId?: string | null) {
  await executeRecordTransaction([{sql:`delete from sixu_chapter_items where id=$1 and chapterId=$2
    and exists(select 1 from sixu_chapters where id=$2 and projectId=$3)
    and (select id from sixu_idea_cards where item_id=$1) is $4`,values:[itemId,chapterId,owner,ideaId ?? null],expectedRows:1}])
}

export async function resolveChapterMessage(item: ChapterItem) {
  const db = await projectDatabase()
  const [target] = await db.select<{ conversationId:number; messageId:number }[]>(`select c.id as conversationId,h.id as messageId
    from conversations c join chats h on h.conversationId=c.id where c.syncId=$1 and h.syncId=$2`,[item.conversationSyncId,item.messageSyncId])
  if (!target) throw new Error('原回答已移除，提纲中的观点仍然保留。')
  return target
}
