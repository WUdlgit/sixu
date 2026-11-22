import { executeRecordTransaction, type RecordStatement } from './index'
import { projectDatabase, resolveHighlightSource, type WritingProject } from './writing-projects'
import type { ChapterItem } from './chapter-plan'

export { resolveHighlightSource }

export const ideaKinds = ['观点', '摘录', '问题', '灵感'] as const
export const ideaGroups = ['未分组', '待研究', '已整理'] as const
export type IdeaType = typeof ideaKinds[number]
export type IdeaGroup = typeof ideaGroups[number]
export type BoardOwner = Pick<WritingProject, 'id' | 'workspaceKey' | 'documentPath'>
export interface IdeaCard {
  id: string
  article_id: string | null
  owner_path: string
  workspace_key: string
  kind: IdeaType
  content: string
  mark_id: number | null
  highlight_id: string | null
  message_id: number | null
  board_group: IdeaGroup
  position: number
  revision: number
  item_id: number | null
  chapter_id: string | null
}
interface NewIdea {
  kind: IdeaType
  content: string
  scope: 'article' | 'folder'
  markId?: number
  highlightId?: string
  messageId?: number
}

// An article sees its own cards and its ancestor folders' shared pool.
// Once filed, a shared card is handled in the article that owns the chapter.
const visible = `from sixu_idea_cards a join sixu_writing_projects p on p.id=$1
  left join sixu_chapter_items i on i.id=a.item_id left join sixu_chapters c on c.id=i.chapterId
  where a.workspace_key=p.workspaceKey and (a.article_id=p.id or (a.article_id is null and
    (a.owner_path='' or substr(p.documentPath,1,length(a.owner_path)+1)=a.owner_path||'/')))
  and (i.id is null or c.projectId=p.id)`
const current = `id in (select a.id ${visible} and a.id=$2 and a.revision=$3)`
const nextPosition = '(select coalesce(max(position),0)+1 from sixu_idea_cards)'

export async function readIdeaBoard(owner: string) {
  const db = await projectDatabase()
  return db.select<IdeaCard[]>(`select a.*,i.chapterId as chapter_id ${visible} order by a.position,a.id`, [owner])
}

function insertCard(owner: BoardOwner, draft: NewIdea, id: string): RecordStatement {
  if (!draft.content.trim()) throw new Error('请输入卡片内容。')
  const article = draft.scope === 'article'
  const path = article ? owner.documentPath : owner.documentPath.split('/').slice(0,-1).join('/')
  // Validate the path snapshot inside the transaction in case the article just moved.
  const sourceConditions = [
    draft.markId !== undefined && 'exists(select 1 from marks where id=$7 and deleted=0)',
    draft.highlightId !== undefined && 'exists(select 1 from sixu_source_highlights where id=$8 and ($7 is null or mark_id=$7))',
    draft.messageId !== undefined && 'exists(select 1 from chats where id=$9)',
  ].filter(Boolean)
  return { sql: `insert into sixu_idea_cards
    (id,article_id,workspace_key,owner_path,kind,content,mark_id,highlight_id,message_id,position)
    select $1,$2,p.workspaceKey,$3,$4,$5,coalesce($7,(select mark_id from sixu_source_highlights where id=$8)),$8,$9,${nextPosition}
    from sixu_writing_projects p where p.id=$6 and p.workspaceKey=$10 and p.documentPath=$11
    ${sourceConditions.map(condition => ' and '+condition).join('')}`,
    values:[id,article ? owner.id : null,path,draft.kind,draft.content,owner.id,draft.markId ?? null,
      draft.highlightId ?? null,draft.messageId ?? null,owner.workspaceKey,owner.documentPath], expectedRows:1 }
}

export async function createIdea(owner: BoardOwner, draft: NewIdea) {
  await projectDatabase()
  const id = crypto.randomUUID()
  await executeRecordTransaction([insertCard(owner,draft,id)])
  return id
}

function versioned(owner: string, card: Pick<IdeaCard, 'id' | 'revision'>, sql: string, extra: RecordStatement['values'] = []): RecordStatement {
  return { sql: sql + ' where ' + current, values: [owner,card.id,card.revision,...extra], expectedRows:1 }
}

export async function editIdea(owner: string, card: IdeaCard, content: string, kind: IdeaType) {
  if (!content.trim()) throw new Error('请输入卡片内容。')
  await projectDatabase()
  await executeRecordTransaction([versioned(owner,card,'update sixu_idea_cards set content=$4,kind=$5,revision=revision+1',[content,kind])])
}

export async function deleteIdea(owner: string, card: IdeaCard) {
  await projectDatabase()
  await executeRecordTransaction([versioned(owner,card,'delete from sixu_idea_cards')])
}

export async function regroupIdea(owner: string, card: IdeaCard, group: IdeaGroup) {
  await projectDatabase()
  const statement = versioned(owner,card,`update sixu_idea_cards set board_group=$4,position=${nextPosition},revision=revision+1`,[group])
  statement.sql += ' and item_id is null'
  await executeRecordTransaction([statement])
}

export async function swapIdeas(owner: string, first: IdeaCard, second: IdeaCard) {
  if (first.id === second.id || first.board_group !== second.board_group || first.item_id || second.item_id) throw new Error('只能移动同组卡片。')
  await projectDatabase()
  await executeRecordTransaction([[first,second],[second,first]].map(([card,other]) =>
    versioned(owner,card,'update sixu_idea_cards set position=$4,revision=revision+1',[other.position])))
}

export function fileIdeaSteps(owner: string, card: Pick<IdeaCard, 'id' | 'revision'>, chapterId: string): RecordStatement[] {
  return [
    { sql: `insert into sixu_chapter_items(chapterId,passage) select c.id,a.content
      from sixu_chapters c,sixu_idea_cards a where c.projectId=$1 and c.id=$4 and a.item_id is null and a.id in
      (select a.id ${visible} and a.id=$2 and a.revision=$3)`, values:[owner,card.id,card.revision,chapterId], expectedRows:1 },
    versioned(owner,card,'update sixu_idea_cards set item_id=last_insert_rowid(),revision=revision+1'),
  ]
}

export async function fileIdea(owner: string, card: IdeaCard, chapterId: string) {
  await projectDatabase()
  await executeRecordTransaction(fileIdeaSteps(owner, card, chapterId))
}

export async function returnIdea(owner: string, card: IdeaCard) {
  await projectDatabase()
  await executeRecordTransaction([{ sql: `delete from sixu_chapter_items where id in
    (select a.item_id ${visible} and a.id=$2 and a.revision=$3)`, values:[owner,card.id,card.revision], expectedRows:1 }])
}

// Legacy outline entries have no card yet. Preserve their text and available provenance on transfer.
export async function moveOutlineItemToPool(owner: BoardOwner, chapterId: string, item: ChapterItem) {
  await projectDatabase()
  const content = item.passage ?? item.excerpt
  if (!content?.trim()) throw new Error('这条提纲内容已不可用。')
  const id = crypto.randomUUID()
  const source = item.sourceId
  const statements = [insertCard(owner,{content,kind:source ? '摘录' : '观点',scope:'article'},id)]
  if (source) statements.push({sql:`update sixu_idea_cards set mark_id=(select id from marks where sourceId=$2 and deleted=0 and content=$3) where id=$1`,
    values:[id,source,content],expectedRows:1})
  if (item.messageSyncId) statements.push({sql:`update sixu_idea_cards set message_id=(select h.id from chats h join conversations c on c.id=h.conversationId
    where c.syncId=$2 and h.syncId=$3) where id=$1`,values:[id,item.conversationSyncId,item.messageSyncId],expectedRows:1})
  statements.push({sql:`delete from sixu_chapter_items where id=$1 and chapterId=$2 and exists
    (select 1 from sixu_chapters where id=$2 and projectId=$3) and passage is $4 and sourceId is $5
    and not exists(select 1 from sixu_idea_cards where item_id=$1)`,
    values:[item.itemId,chapterId,owner.id,item.passage,source],expectedRows:1})
  await executeRecordTransaction(statements)
}
