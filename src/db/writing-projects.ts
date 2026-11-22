import { locateAnchor, type TextAnchor } from '@/lib/sixu/text-anchor'
import { getDb, executeRecordTransaction, type RecordStatement } from './index'
import type { Mark } from './marks'
import type { Conversation } from './conversations'
import { enqueueAutoDataSync } from '@/lib/sync/auto-data-sync-queue'
import { Store } from '@tauri-apps/plugin-store'
import {
  getWritingPathIdentity,
  rebaseWritingDocumentPath,
  validateWritingProjectPatch,
  type WritingArticleIdentity,
  type WritingProject,
  type WritingProjectPatch,
} from '@/lib/sixu/article-context-model'

export type { WritingArticleIdentity, WritingProject, WritingProjectPatch } from '@/lib/sixu/article-context-model'

const initialized = new WeakMap<object, Promise<void>>()

export async function projectDatabase() {
  const db = await getDb()
  let task = initialized.get(db)
  if (!task) {
    task = executeRecordTransaction([
      { sql: `create table if not exists sixu_writing_projects (
        id text primary key, workspaceKey text not null, documentPath text not null,
        goal text not null default '', audience text not null default '', outline text not null default '',
        stage text not null default 'idea' check(stage in ('idea','outline','draft','review')),
        updatedAt integer not null, unique(workspaceKey, documentPath)
      )`, values: [] },
      { sql: `create table if not exists sixu_chapters (
        id text primary key, projectId text not null, title text not null, position integer not null
      )`, values: [] },
      { sql: `create index if not exists sixu_chapter_order on sixu_chapters(projectId,position)`, values: [] },
      { sql: `create table if not exists sixu_chapter_items (
        id integer primary key, chapterId text not null, passage text, conversationSyncId text, messageSyncId text, sourceId text,
        unique(chapterId,sourceId)
      )`, values: [] },
      { sql: `create trigger if not exists sixu_chapter_cleanup after delete on sixu_chapters begin
        delete from sixu_chapter_items where chapterId=OLD.id; end`, values: [] },
      { sql: `create trigger if not exists sixu_project_chapter_cleanup after delete on sixu_writing_projects begin
        delete from sixu_chapters where projectId=OLD.id; end`, values: [] },
      { sql: `create table if not exists sixu_idea_cards (
        id text primary key, article_id text, workspace_key text not null, owner_path text not null,
        kind text not null check(kind in ('观点','摘录','问题','灵感')), content text not null check(length(content)>0),
        mark_id integer, highlight_id text, message_id integer,
        board_group text not null default '未分组' check(board_group in ('未分组','待研究','已整理')),
        position integer not null, revision integer not null default 0, item_id integer unique
      )`, values: [] },
      { sql: 'create index if not exists sixu_ideas_owner on sixu_idea_cards(workspace_key,owner_path,article_id)', values: [] },
      { sql: 'create index if not exists sixu_ideas_order on sixu_idea_cards(position)', values: [] },
      { sql: `create trigger if not exists sixu_idea_item_removed after delete on sixu_chapter_items begin
        update sixu_idea_cards set item_id=null, board_group='未分组', revision=revision+1 where item_id=OLD.id; end`, values: [] },
      { sql: `create trigger if not exists sixu_idea_removed after delete on sixu_idea_cards begin
        delete from sixu_chapter_items where id=OLD.item_id; end`, values: [] },
      { sql: `create trigger if not exists sixu_idea_content after update of content on sixu_idea_cards begin
        update sixu_chapter_items set passage=NEW.content where id=NEW.item_id; end`, values: [] },
      { sql: `create trigger if not exists sixu_idea_article_move after update of documentPath,workspaceKey on sixu_writing_projects begin
        update sixu_idea_cards set workspace_key=NEW.workspaceKey,owner_path=NEW.documentPath,revision=revision+1
        where article_id=NEW.id; end`, values: [] },
      { sql: `create trigger if not exists sixu_idea_article_delete before delete on sixu_writing_projects begin
        update sixu_idea_cards set article_id=null, owner_path='', board_group='未分组',revision=revision+1
        where article_id=OLD.id; end`, values: [] },
      { sql: `create table if not exists sixu_resume_notes (
        projectId text primary key, question text not null, supporting text not null,
        opposing text not null, discussion text not null
      )`, values: [] },
      { sql: `create table if not exists sixu_resume_messages (
        projectId text primary key, messageSyncId text not null
      )`, values: [] },
      { sql: `create trigger if not exists sixu_resume_message_delete after delete on sixu_resume_notes
        begin delete from sixu_resume_messages where projectId=OLD.projectId; end`, values: [] },
      { sql: `create trigger if not exists sixu_resume_project_delete after delete on sixu_writing_projects
        begin delete from sixu_resume_notes where projectId = OLD.id; end`, values: [] },
      { sql: `create table if not exists sixu_writing_sources (
        projectId text not null, sourceId text not null, linkedAt integer not null,
        primary key(projectId, sourceId)
      )`, values: [] },
      { sql: `create table if not exists sixu_excerpt_origins (
        excerptId text primary key, originalId text not null
      )`, values: [] },
      { sql: `create table if not exists sixu_source_highlights (
        id text primary key, mark_id integer not null references marks(id) on delete cascade,
        quote text not null, start_offset integer not null check(start_offset>=0),
        end_offset integer not null check(end_offset>start_offset), prefix text not null, suffix text not null,
        note text, color text not null default 'yellow', created_at integer not null, updated_at integer not null
      )`, values: [] },
      { sql: 'create index if not exists sixu_highlights_by_mark on sixu_source_highlights(mark_id,start_offset)', values: [] },
      { sql: `create trigger if not exists sixu_highlights_delete after delete on marks begin
        delete from sixu_source_highlights where mark_id=OLD.id; end`, values: [] },
      { sql: `create trigger if not exists sixu_highlights_soft_delete after update of deleted on marks when NEW.deleted<>0 begin
        delete from sixu_source_highlights where mark_id=NEW.id; end`, values: [] },
      { sql: `delete from sixu_source_highlights where not exists
        (select 1 from marks where marks.id=mark_id and deleted=0)`, values: [] },
      { sql: `create table if not exists sixu_excerpt_offsets (
        excerptId text primary key, startOffset integer not null check(startOffset >= 0)
      )`, values: [] },
      { sql: `create trigger if not exists sixu_excerpt_offset_delete after delete on marks
        begin delete from sixu_excerpt_offsets where excerptId = OLD.sourceId; end`, values: [] },
      { sql: `create trigger if not exists sixu_excerpt_delete after delete on marks
        begin delete from sixu_excerpt_origins where excerptId = OLD.sourceId; end`, values: [] },
      { sql: `create table if not exists sixu_highlight_excerpts (
        projectId text not null, highlightId text not null, excerptId text not null unique,
        primary key(projectId, highlightId)
      )`, values: [] },
      { sql: `create trigger if not exists sixu_highlight_excerpt_unlink after delete on sixu_writing_sources begin
        delete from sixu_highlight_excerpts where projectId=OLD.projectId and excerptId=OLD.sourceId; end`, values: [] },
      { sql: `create trigger if not exists sixu_highlight_excerpt_removed after delete on sixu_source_highlights begin
        delete from sixu_highlight_excerpts where highlightId=OLD.id; end`, values: [] },
      { sql: `create trigger if not exists sixu_highlight_excerpt_trashed after update of deleted on marks when NEW.deleted<>0 begin
        delete from sixu_highlight_excerpts where excerptId=NEW.sourceId; end`, values: [] },
      { sql: `create table if not exists sixu_writing_conversations (
        projectId text not null, conversationSyncId text not null, linkedAt integer not null,
        primary key(projectId, conversationSyncId)
      )`, values: [] },
      { sql: `create table if not exists sixu_writing_lifecycle_applied (
        id text primary key, appliedAt integer not null
      )`, values: [] },
      { sql: `create table if not exists sixu_collection_sources (
        workspaceKey text not null, collectionPath text not null, sourceId text not null, linkedAt integer not null,
        primary key(workspaceKey,collectionPath,sourceId)
      )`, values: [] },
      { sql: `create trigger if not exists sixu_collection_source_delete after delete on marks
        begin delete from sixu_collection_sources where sourceId=OLD.sourceId; end`, values: [] },
      { sql: `create trigger if not exists sixu_writing_project_delete after delete on sixu_writing_projects
        begin
          delete from sixu_writing_sources where projectId = OLD.id;
          delete from sixu_writing_conversations where projectId = OLD.id;
        end`, values: [] },
      { sql: `create trigger if not exists sixu_writing_source_delete after delete on marks
        begin delete from sixu_writing_sources where sourceId = OLD.sourceId; end`, values: [] },
      { sql: `create trigger if not exists sixu_writing_conversation_delete after delete on conversations
        begin delete from sixu_writing_conversations where conversationSyncId = OLD.syncId; end`, values: [] },
    ]).catch(error => {
      initialized.delete(db)
      throw error
    })
    initialized.set(db, task)
  }
  await task
  return db
}

async function requireProject(id: string): Promise<WritingProject> {
  const db = await projectDatabase()
  const rows = await db.select<WritingProject[]>('select * from sixu_writing_projects where id = $1', [id])
  if (!rows[0]) throw new Error('Writing project no longer exists')
  return rows[0]
}

/** Lookup for request-time context: never create an empty row for a stale path. */
export async function getWritingProject(identity: WritingArticleIdentity): Promise<WritingProject | null> {
  await retryPendingWritingProjectOperations()
  const db = await projectDatabase()
  const rows = await db.select<WritingProject[]>(
    'select * from sixu_writing_projects where workspaceKey = $1 and documentPath = $2',
    [identity.workspaceKey, identity.documentPath],
  )
  return rows[0] ?? null
}

export async function getOrCreateWritingProject(identity: WritingArticleIdentity): Promise<WritingProject> {
  // A failed filesystem-to-metadata move must be replayed before creating a new
  // row at its destination, otherwise the empty row would hide the original.
  await retryPendingWritingProjectOperations()
  const db = await projectDatabase()
  // One statement is safe if several mounted views ask for the same article.
  await db.execute(`insert into sixu_writing_projects(id, workspaceKey, documentPath, updatedAt)
    values ($1,$2,$3,$4) on conflict(workspaceKey,documentPath) do nothing`,
  [crypto.randomUUID(), identity.workspaceKey, identity.documentPath, Date.now()])
  const rows = await db.select<WritingProject[]>(
    'select * from sixu_writing_projects where workspaceKey = $1 and documentPath = $2',
    [identity.workspaceKey, identity.documentPath],
  )
  if (!rows[0]) throw new Error('Unable to load writing project')
  return rows[0]
}

export async function updateWritingProject(id: string, patch: WritingProjectPatch): Promise<WritingProject> {
  const values = validateWritingProjectPatch(patch)
  const entries = Object.entries(values)
  if (!entries.length) return requireProject(id)
  const assignments = entries.map(([key], index) => `${key} = $${index + 1}`)
  await projectDatabase()
  await executeRecordTransaction([{
    sql: `update sixu_writing_projects set ${assignments.join(',')}, updatedAt = $${entries.length + 1} where id = $${entries.length + 2}`,
    values: [...entries.map(([, value]) => value), Date.now(), id], expectedRows: 1,
  }])
  return requireProject(id)
}

export interface ResumeNote {
  question: string
  supporting: string
  opposing: string
  discussion: string
  messageSyncId?: string
}

export async function readResumeNote(id: string) {
  const db = await projectDatabase()
  const [row] = await db.select<(ResumeNote & { anchor: string | null })[]>(`select question, supporting, opposing, discussion,
    m.messageSyncId as anchor from sixu_resume_notes n left join sixu_resume_messages m on m.projectId=n.projectId
    where n.projectId=$1`, [id])
  if (!row) return null
  const { anchor, ...note } = row
  return anchor ? { ...note, messageSyncId: anchor } : note
}

export async function saveResumeNote(id: string, note: ResumeNote | null) {
  await projectDatabase()
  if (!note) {
    await executeRecordTransaction([{ sql: 'delete from sixu_resume_notes where projectId=$1', values: [id] }])
    return
  }
  await executeRecordTransaction([{
    sql: `insert into sixu_resume_notes(projectId, question, supporting, opposing, discussion)
      select id,$2,$3,$4,$5 from sixu_writing_projects where id=$1
      on conflict(projectId) do update set question=excluded.question, supporting=excluded.supporting,
      opposing=excluded.opposing, discussion=excluded.discussion`,
    values: [id, note.question, note.supporting, note.opposing, note.discussion], expectedRows: 1,
  }, { sql: 'delete from sixu_resume_messages where projectId=$1', values: [id] },
  ...(note.discussion && note.messageSyncId ? [{ sql: 'insert into sixu_resume_messages values($1,$2)', values: [id, note.messageSyncId] }] : [])])
}

export interface WritingPlanRow {
  projectId: string
  documentPath: string
  stage: WritingProject['stage']
  goal: string
  resumeQuestion: string | null
  sourceCount: number
  conversationCount: number
}

/** Reads existing project metadata for the articles displayed by the file tree. */
export async function readWritingPlan(workspaceRoot: string, paths: string[]) {
  const identities = paths.map(path => getWritingPathIdentity(workspaceRoot, path))
  const keys = identities.flatMap(identity => identity ? [identity.documentPath] : [])
  const workspaceKey = identities.find(identity => identity)?.workspaceKey
  if (!workspaceKey || !keys.length) return new Map<string, WritingPlanRow>()
  const db = await projectDatabase()
  const rows = await db.select<WritingPlanRow[]>(`select p.id as projectId, p.documentPath, p.stage, p.goal, n.question as resumeQuestion,
    (select count(*) from sixu_writing_sources s join marks m on m.sourceId=s.sourceId
      where s.projectId=p.id and m.deleted=0) as sourceCount,
    (select count(*) from sixu_writing_conversations r join conversations c on c.syncId=r.conversationSyncId
      where r.projectId=p.id) as conversationCount
    from sixu_writing_projects p left join sixu_resume_notes n on n.projectId=p.id
    where p.workspaceKey=$1 and p.documentPath in
    (select value from json_each($2))`, [workspaceKey, JSON.stringify(keys)])
  const byKey = new Map(rows.map(row => [row.documentPath, row]))
  const result = new Map<string, WritingPlanRow>()
  paths.forEach((path, index) => {
    const identity = identities[index]
    const row = identity && byKey.get(identity.documentPath)
    if (row) result.set(path, row)
  })
  return result
}

export async function readDeskLinks(projectId: string) {
  const db = await projectDatabase()
  const [sources, discussions] = await Promise.all([
    db.select<{ id: number; title: string; passage: string }[]>(`select m.id,
      substr(coalesce(nullif(m.desc,''), nullif(m.url,''), m.content),1,80) as title,
      substr(coalesce(nullif(m.content,''),m.url,''),1,180) as passage
      from sixu_writing_sources r join marks m on m.sourceId=r.sourceId
      where r.projectId=$1 and m.deleted=0 order by r.linkedAt desc,m.id desc limit 3`, [projectId]),
    db.select<{ id: number; title: string; passage: string | null }[]>(`select c.id,c.title,
      (select substr(h.content,1,180) from chats h where h.conversationId=c.id and trim(h.content)<>''
       order by h.createdAt desc,h.id desc limit 1) as passage
      from sixu_writing_conversations r join conversations c on c.syncId=r.conversationSyncId
      where r.projectId=$1 order by c.updatedAt desc,c.id desc limit 1`, [projectId]),
  ])
  return { sources, discussion: discussions[0] }
}

export interface VisibleSource extends Mark {
  directlyLinked: boolean
  inheritedFrom: string[]
}

// A path of '' in inheritedFrom denotes the workspace root. Keep exact folder
// membership distinct from ancestry so unlinking never targets a parent.
export async function listVisibleSources(scope: { projectId: string } | { root: string; path: string }): Promise<VisibleSource[]> {
  await retryPendingWritingProjectOperations()
  const db = await projectDatabase()
  const folder = 'root' in scope ? collectionIdentity(scope.root, scope.path) : null
  const projectId = 'projectId' in scope ? scope.projectId : null
  if (projectId !== null) await requireProject(projectId)
  const rows = await db.select<(Mark & { direct: number; paths: string })[]>(`
    with owner(workspace, path, isFolder) as (
      select workspaceKey, documentPath, 0 from sixu_writing_projects where id=$1
      union all select $2,$3,1 where $1 is null
    ), membership(sourceId, direct, path, linkedAt) as (
      select sourceId,1,null,linkedAt from sixu_writing_sources where projectId=$1
      union all
      select s.sourceId,(o.isFolder=1 and s.collectionPath=o.path),s.collectionPath,s.linkedAt
      from owner o join sixu_collection_sources s on s.workspaceKey=o.workspace
      where (o.isFolder=1 and s.collectionPath=o.path) or s.collectionPath=''
        or substr(o.path,1,length(s.collectionPath)+1)=s.collectionPath||'/'
    ), grouped as (
      select sourceId,max(direct) as direct,
        json_group_array(path) filter (where direct=0) as paths,
        min(case when direct=1 then linkedAt end) as directTime, min(linkedAt) as firstTime
      from membership group by sourceId
    )
    select m.*,g.direct,g.paths from grouped g join marks m on m.sourceId=g.sourceId
    where m.deleted=0 order by g.direct desc,g.directTime,g.firstTime,m.id`,
    [projectId, folder?.workspaceKey ?? null, folder?.collectionPath ?? null])
  return rows.map(({ direct, paths, ...mark }) => ({
    ...mark, directlyLinked: Boolean(direct),
    inheritedFrom: (JSON.parse(paths) as string[]).sort((a,b) => a.length-b.length),
  }))
}

export async function listProjectSources(projectId: string): Promise<Mark[]> {
  const db = await projectDatabase()
  await requireProject(projectId)
  return db.select<Mark[]>(`select m.* from marks m join sixu_writing_sources linked on linked.sourceId = m.sourceId
    where linked.projectId = $1 and m.deleted = 0 order by linked.linkedAt, m.id`, [projectId])
}

export async function listProjectConversations(projectId: string): Promise<Conversation[]> {
  const db = await projectDatabase()
  await requireProject(projectId)
  return db.select<Conversation[]>(`select c.* from conversations c join sixu_writing_conversations linked
    on linked.conversationSyncId = c.syncId where linked.projectId = $1 order by c.updatedAt desc, c.id desc`, [projectId])
}

function touchProject(projectId: string): RecordStatement {
  return { sql: 'update sixu_writing_projects set updatedAt = $1 where id = $2', values: [Date.now(), projectId], expectedRows: 1 }
}

function excerptSteps(projectId: string, markId: number, excerptId: string, quote: string,
  title: string, url: string, offset?: number): RecordStatement[] {
  return [
    { sql: `insert into marks(tagId,type,content,url,desc,createdAt,deleted,sourceId)
      select tagId,'text',$1,$2,$3,$4,0,$5 from marks where id=$6`,
      values: [quote, url, '摘自：' + title, Date.now(), excerptId, markId], expectedRows: 1 },
    { sql: 'insert into sixu_excerpt_origins select $1,sourceId from marks where id=$2',
      values: [excerptId, markId], expectedRows: 1 },
    ...(offset !== undefined && Number.isSafeInteger(offset) && offset >= 0
      ? [{ sql: 'insert into sixu_excerpt_offsets(excerptId,startOffset) values($1,$2)', values: [excerptId, offset], expectedRows: 1 }]
      : []),
    { sql: 'insert into sixu_writing_sources(projectId,sourceId,linkedAt) values($1,$2,$3)',
      values: [projectId, excerptId, Date.now()], expectedRows: 1 },
  ]
}

export async function saveArticleExcerpt(projectId: string, original: Mark, quote: string, title: string, url: string, offset?: number) {
  if (!quote.trim()) throw new Error('Empty excerpt')
  await projectDatabase()
  const excerptId = 'sixu-excerpt:' + crypto.randomUUID()
  await executeRecordTransaction([
    touchProject(projectId),
    { sql: `update marks set sourceId = coalesce(nullif(sourceId,''), $1)
      where id = $2 and deleted = 0 and instr(coalesce(nullif(content,''),nullif(desc,''),url), $3) > 0`,
      values: [crypto.randomUUID(), original.id, quote], expectedRows: 1 },
    ...excerptSteps(projectId, original.id, excerptId, quote, title, url, offset),
  ])
  enqueueAutoDataSync('records', 'writing-excerpt')
  return excerptId
}

/** Adopt a saved highlight once per article, including when its quote can no longer be located. */
export async function saveArticleHighlightExcerpt(projectId: string, markId: number, highlightId: string) {
  const db = await projectDatabase()
  const ids = [projectId, markId, highlightId]
  const existing = async () => {
    const rows = await db.select<{ excerptId: string }[]>(`select e.excerptId from sixu_highlight_excerpts e
      join sixu_source_highlights h on h.id=e.highlightId and h.mark_id=$2
      where e.projectId=$1 and e.highlightId=$3`, ids)
    return rows[0]?.excerptId
  }
  const previous = await existing()
  if (previous) return previous

  const body = "coalesce(nullif(m.content,''),nullif(m.desc,''),m.url,'')"
  const [source] = await db.select<(TextAnchor & { body: string; title: string; url: string })[]>(`select h.*,
    ${body} as body, coalesce(nullif(m.desc,''),nullif(m.url,''),'未命名素材') as title, coalesce(m.url,'') as url
    from sixu_source_highlights h join marks m on m.id=h.mark_id and m.deleted=0
    where h.id=$1 and m.id=$2`, [highlightId, markId])
  if (!source) throw new Error('素材高亮已不可用。')
  const offset = locateAnchor(source.body, source)
  const excerptId = 'sixu-excerpt:' + crypto.randomUUID()
  try {
    await executeRecordTransaction([
      touchProject(projectId),
      // Recheck the source snapshot under the write lock before persisting a UTF-16 offset.
      { sql: `update marks as m set sourceId=coalesce(nullif(sourceId,''),$1)
        where m.id=$2 and m.deleted=0 and ${body}=$3 and exists
        (select 1 from sixu_source_highlights where id=$4 and mark_id=m.id and quote=$5
          and start_offset=$6 and end_offset=$7 and prefix=$8 and suffix=$9)`,
        values: [crypto.randomUUID(), markId, source.body, highlightId, source.quote,
          source.start_offset, source.end_offset, source.prefix, source.suffix], expectedRows: 1 },
      ...excerptSteps(projectId, markId, excerptId, source.quote, source.title, source.url, offset ?? undefined),
      { sql: 'insert into sixu_highlight_excerpts(projectId,highlightId,excerptId) values($1,$2,$3)',
        values: [projectId, highlightId, excerptId], expectedRows: 1 },
    ])
  } catch (error) {
    // A concurrent adoption may have committed first. Our speculative writes rolled back.
    const winner = await existing()
    if (winner) return winner
    throw error
  }
  enqueueAutoDataSync('records', 'writing-excerpt')
  return excerptId
}

export async function getExcerptOriginal(excerptId: string) {
  const db = await projectDatabase()
  const rows = await db.select<Array<Mark & { excerptOffset: number | null }>>(`select m.*, pos.startOffset as excerptOffset
    from marks m join sixu_excerpt_origins o on m.sourceId=o.originalId
    left join sixu_excerpt_offsets pos on pos.excerptId=o.excerptId where o.excerptId=$1 and m.deleted=0`, [excerptId])
  return rows[0] ?? null
}

export async function resolveHighlightSource(markId: number, highlightId?: string | null, fallbackQuote?: string | null) {
  const db = await projectDatabase()
  const [mark] = await db.select<Mark[]>('select * from marks where id=$1 and deleted=0', [markId])
  if (!mark) return null
  const body = mark.content || mark.desc || mark.url || ''
  if (highlightId) {
    const [highlight] = await db.select<TextAnchor[]>(
      'select quote,start_offset,end_offset,prefix,suffix from sixu_source_highlights where id=$1 and mark_id=$2',
      [highlightId, markId])
    if (highlight) return { mark, quote: highlight.quote, offset: locateAnchor(body, highlight) ?? undefined }
  }
  const quote = fallbackQuote?.trim() ? fallbackQuote : undefined
  const index = quote ? body.indexOf(quote) : -1
  return { mark, quote, offset: index >= 0 ? index : undefined }
}

export type SourceExcerpt = Mark & { excerptOffset: number | null }

export async function listArticleExcerptsForSource(projectId: string, markId: number, scope: 'article' | 'library' = 'article') {
  const db = await projectDatabase()
  return db.select<SourceExcerpt[]>(`select excerpt.*, pos.startOffset as excerptOffset from marks original
    join sixu_excerpt_origins origin on origin.originalId = original.sourceId
    join marks excerpt on excerpt.sourceId = origin.excerptId and excerpt.deleted = 0
    left join sixu_excerpt_offsets pos on pos.excerptId = excerpt.sourceId
    where original.id = $1 and original.deleted = 0 and ($3 = 'library' or exists (
      select 1 from sixu_writing_sources linked where linked.sourceId = excerpt.sourceId and linked.projectId = $2
    ))
    order by excerpt.createdAt, excerpt.id`, [markId, projectId, scope])
}

/** Relations are local metadata. Only assigning a missing source UUID queues existing record sync. */
export async function linkSource(projectId: string, markId: number): Promise<void> {
  return linkSources(projectId, [markId])
}

export async function linkSources(projectId: string, markIds: number[]): Promise<void> {
  const ids = [...new Set(markIds)]
  if (!ids.length) return
  const db = await projectDatabase()
  const marks = await db.select<Array<Pick<Mark, 'id' | 'sourceId'>>>(
    'select id,sourceId from marks where deleted=0 and id in (select value from json_each($1))', [JSON.stringify(ids)])
  if (marks.length !== ids.length) throw new Error('This source is no longer available')
  const statements: RecordStatement[] = [touchProject(projectId)]
  const now = Date.now()
  for (const mark of marks) {
    statements.push(
      { sql: "update marks set sourceId=coalesce(nullif(sourceId,''),$1) where id=$2 and deleted=0",
        values: [mark.sourceId || crypto.randomUUID(), mark.id], expectedRows: 1 },
      { sql: `insert into sixu_writing_sources(projectId,sourceId,linkedAt)
        select $1,sourceId,$2 from marks where id=$3 and deleted=0
        on conflict(projectId,sourceId) do update set linkedAt=sixu_writing_sources.linkedAt`,
        values: [projectId, now, mark.id], expectedRows: 1 },
    )
  }
  await executeRecordTransaction(statements)
  if (marks.some(mark => !mark.sourceId)) enqueueAutoDataSync('records', 'writing-source-identity')
}

export async function unlinkSource(projectId: string, markId: number): Promise<void> {
  await projectDatabase()
  await executeRecordTransaction([
    touchProject(projectId),
    { sql: `delete from sixu_writing_sources where projectId = $1 and sourceId in (select sourceId from marks where id = $2)`, values: [projectId, markId] },
  ])
}

export async function linkConversation(projectId: string, syncId: string): Promise<void> {
  const db = await projectDatabase()
  const rows = await db.select<Array<{ syncId: string }>>('select syncId from conversations where syncId = $1', [syncId])
  if (!rows[0]) throw new Error('This conversation is no longer available')
  await executeRecordTransaction([
    touchProject(projectId),
    { sql: `insert into sixu_writing_conversations(projectId,conversationSyncId,linkedAt)
      select $1,syncId,$2 from conversations where syncId = $3
      on conflict(projectId,conversationSyncId) do update set linkedAt = sixu_writing_conversations.linkedAt`, values: [projectId, Date.now(), syncId], expectedRows: 1 },
  ])
}

export async function unlinkConversation(projectId: string, syncId: string): Promise<void> {
  await projectDatabase()
  await executeRecordTransaction([
    touchProject(projectId),
    { sql: 'delete from sixu_writing_conversations where projectId = $1 and conversationSyncId = $2', values: [projectId, syncId] },
  ])
}

export const linkProjectSource = linkSource
export const unlinkProjectSource = unlinkSource
export const linkProjectConversation = linkConversation
export const unlinkProjectConversation = unlinkConversation

async function applyWritingProjectMove(
  identity: WritingArticleIdentity,
  next: WritingArticleIdentity,
  folder: boolean,
  operationId?: string,
): Promise<void> {
  const db = await projectDatabase()
  const rows = await db.select<WritingProject[]>(`select * from sixu_writing_projects where workspaceKey = $1
    and (documentPath = $2 or ($3 = 1 and substr(documentPath,1,length($2)+1) = $2 || '/'))`,
  [identity.workspaceKey, identity.documentPath, folder ? 1 : 0])
  const statements: RecordStatement[] = rows.map(row => ({
    sql: 'update sixu_writing_projects set workspaceKey = $1, documentPath = $2, updatedAt = $3 where id = $4',
    values: [next.workspaceKey, folder ? rebaseWritingDocumentPath(row.documentPath, identity.documentPath, next.documentPath)! : next.documentPath, Date.now(), row.id],
    expectedRows: 1,
  }))
  if (folder) statements.push({ sql: `update sixu_collection_sources set workspaceKey=$1,
    collectionPath=$2 || substr(collectionPath,length($3)+1) where workspaceKey=$4
    and (collectionPath=$3 or substr(collectionPath,1,length($3)+1)=$3 || '/')`,
  values: [next.workspaceKey,next.documentPath,identity.documentPath,identity.workspaceKey] })
  if (folder) statements.push({ sql: `update sixu_idea_cards set workspace_key=$1,
    owner_path=$2 || substr(owner_path,length($3)+1),revision=revision+1 where article_id is null and workspace_key=$4
    and (owner_path=$3 or substr(owner_path,1,length($3)+1)=$3 || '/')`,
    values: [next.workspaceKey,next.documentPath,identity.documentPath,identity.workspaceKey] })
  // A shared card stays in its folder when the article alone moves outside that folder.
  statements.push({ sql: `delete from sixu_chapter_items where id in (
    select a.item_id from sixu_idea_cards a join sixu_chapter_items i on i.id=a.item_id
    join sixu_chapters c on c.id=i.chapterId join sixu_writing_projects p on p.id=c.projectId
    where a.article_id is null and (a.workspace_key<>p.workspaceKey or
      (a.owner_path<>'' and substr(p.documentPath,1,length(a.owner_path)+1)<>a.owner_path||'/')))`, values: [] })
  if (operationId) statements.push(lifecycleCompletion(operationId))
  if (statements.length) await executeRecordTransaction(statements)
}

async function applyWritingProjectDelete(identity: WritingArticleIdentity, folder: boolean, operationId?: string): Promise<void> {
  await projectDatabase()
  const statements: RecordStatement[] = [{ sql: `delete from sixu_writing_projects where workspaceKey = $1
    and (documentPath = $2 or ($3 = 1 and substr(documentPath,1,length($2)+1) = $2 || '/'))`,
    values: [identity.workspaceKey, identity.documentPath, folder ? 1 : 0] }]
  if (folder) statements.push({ sql: `delete from sixu_collection_sources where workspaceKey=$1
    and (collectionPath=$2 or substr(collectionPath,1,length($2)+1)=$2 || '/')`, values: [identity.workspaceKey,identity.documentPath] })
  if (folder) statements.push({ sql: `update sixu_idea_cards set owner_path='',board_group='未分组',revision=revision+1
    where workspace_key=$1 and article_id is null and (owner_path=$2 or substr(owner_path,1,length($2)+1)=$2||'/')`,
    values: [identity.workspaceKey,identity.documentPath] })
  if (operationId) statements.push(lifecycleCompletion(operationId))
  await executeRecordTransaction(statements)
}

export function moveWritingProject(identity: WritingArticleIdentity, next: WritingArticleIdentity, { folder = false }: { folder?: boolean } = {}): Promise<void> {
  return applyWritingProjectMove(identity, next, folder)
}

export function deleteWritingProject(identity: WritingArticleIdentity, { folder = false }: { folder?: boolean } = {}): Promise<void> {
  return applyWritingProjectDelete(identity, folder)
}

type WritingLifecycleOperation = {
  id: string
  kind: 'move' | 'delete'
  identity: WritingArticleIdentity
  next?: WritingArticleIdentity
  folder: boolean
}

export interface WritingLifecycleResult {
  applied: boolean
  /** False means even the recovery record could not be saved. Original rows remain. */
  recoverySaved: boolean
  error?: unknown
}

const LIFECYCLE_STORE_KEY = 'pendingArticleContextOperationsV1'
const volatileLifecycleOperations = new Map<string, WritingLifecycleOperation>()
let lifecycleQueue: Promise<unknown> = Promise.resolve()

function serializeLifecycle<T>(action: () => Promise<T>): Promise<T> {
  const task = lifecycleQueue.then(action, action)
  lifecycleQueue = task.catch(() => undefined)
  return task
}

function validLifecycleIdentity(value: unknown): value is WritingArticleIdentity {
  if (!value || typeof value !== 'object') return false
  const identity = value as WritingArticleIdentity
  if (typeof identity.workspaceKey !== 'string' || typeof identity.documentPath !== 'string') return false
  const normalized = getWritingPathIdentity(identity.workspaceKey, identity.documentPath)
  return normalized?.workspaceKey === identity.workspaceKey && normalized.documentPath === identity.documentPath
}

async function readLifecycleOperations() {
  const store = await Store.load('sixu-writing.json')
  const saved = await store.get<unknown>(LIFECYCLE_STORE_KEY)
  if (saved !== null && saved !== undefined && !Array.isArray(saved)) throw new Error('Article context recovery data is invalid')
  const operations = new Map<string, WritingLifecycleOperation>()
  for (const item of (saved ?? []) as unknown[]) {
    const op = item as WritingLifecycleOperation
    if (!op || typeof op.id !== 'string' || !op.id || !['move', 'delete'].includes(op.kind)
      || typeof op.folder !== 'boolean' || !validLifecycleIdentity(op.identity)
      || (op.kind === 'move' && !validLifecycleIdentity(op.next))) throw new Error('Article context recovery data is invalid')
    operations.set(op.id, op)
  }
  for (const [id, operation] of volatileLifecycleOperations) operations.set(id, operation)
  return { store, operations: [...operations.values()] }
}

function lifecycleCompletion(id: string): RecordStatement {
  return { sql: 'insert into sixu_writing_lifecycle_applied(id,appliedAt) values ($1,$2)', values: [id, Date.now()] }
}

async function applyLifecycleOperations(operations: WritingLifecycleOperation[]): Promise<void> {
  const db = await projectDatabase()
  for (const operation of operations) {
    const done = await db.select<Array<{ id: string }>>('select id from sixu_writing_lifecycle_applied where id = $1', [operation.id])
    if (!done.length) {
      if (operation.kind === 'move') await applyWritingProjectMove(operation.identity, operation.next!, operation.folder, operation.id)
      else await applyWritingProjectDelete(operation.identity, operation.folder, operation.id)
    }
    volatileLifecycleOperations.delete(operation.id)
  }
}

/** Called before article lookup and can also be offered by an explicit retry action. */
export function retryPendingWritingProjectOperations(): Promise<void> {
  return serializeLifecycle(async () => {
    const { store, operations } = await readLifecycleOperations()
    if (!operations.length) return
    await applyLifecycleOperations(operations)
    try {
      await store.set(LIFECYCLE_STORE_KEY, [])
      await store.save()
    } catch (error) {
      // Applied IDs live in the same SQLite transaction as the changes. A stale
      // journal can be replayed safely, even after the user later renames back.
      console.warn('Article context recovery completed; journal cleanup will retry', error)
    }
  })
}

async function queueWritingLifecycleOperation(operation: WritingLifecycleOperation): Promise<WritingLifecycleResult> {
  return serializeLifecycle(async () => {
    volatileLifecycleOperations.set(operation.id, operation)
    let state: Awaited<ReturnType<typeof readLifecycleOperations>>
    try { state = await readLifecycleOperations() }
    catch (error) { return { applied: false, recoverySaved: false, error } }
    let recoverySaved = false
    try {
      await state.store.set(LIFECYCLE_STORE_KEY, state.operations)
      await state.store.save()
      recoverySaved = true
    } catch { /* A working database can still complete the operation immediately. */ }
    try { await applyLifecycleOperations(state.operations) }
    catch (error) { return { applied: false, recoverySaved, error } }
    try {
      await state.store.set(LIFECYCLE_STORE_KEY, [])
      await state.store.save()
    } catch (error) { console.warn('Article context recovery journal cleanup will retry', error) }
    return { applied: true, recoverySaved: true }
  })
}

export function queueWritingProjectMove(identity: WritingArticleIdentity, next: WritingArticleIdentity, { folder = false }: { folder?: boolean } = {}): Promise<WritingLifecycleResult> {
  return queueWritingLifecycleOperation({ id: crypto.randomUUID(), kind: 'move', identity, next, folder })
}

export function queueWritingProjectDelete(identity: WritingArticleIdentity, { folder = false }: { folder?: boolean } = {}): Promise<WritingLifecycleResult> {
  return queueWritingLifecycleOperation({ id: crypto.randomUUID(), kind: 'delete', identity, folder })
}

function collectionIdentity(root: string, path: string) {
  const identity = getWritingPathIdentity(root, path || '__sixu_root__')
  if (!identity) throw new Error('Invalid collection path')
  return { workspaceKey: identity.workspaceKey, collectionPath: path ? identity.documentPath : '' }
}

export async function listCollectionSources(root: string, path: string): Promise<Mark[]> {
  await retryPendingWritingProjectOperations()
  const identity = collectionIdentity(root, path)
  const db = await projectDatabase()
  return db.select<Mark[]>(`select m.* from marks m join sixu_collection_sources s on s.sourceId=m.sourceId
    where s.workspaceKey=$1 and s.collectionPath=$2 and m.deleted=0 order by s.linkedAt,m.id`, [identity.workspaceKey,identity.collectionPath])
}

export async function listInheritedCollectionSources(root: string, documentPath: string): Promise<Mark[]> {
  const identity = getWritingPathIdentity(root, documentPath)
  if (!identity) return []
  const db = await projectDatabase()
  return db.select<Mark[]>(`select distinct m.* from marks m join sixu_collection_sources s on s.sourceId=m.sourceId
    where s.workspaceKey=$1 and m.deleted=0 and (s.collectionPath='' or substr($2,1,length(s.collectionPath)+1)=s.collectionPath || '/')
    order by m.createdAt,m.id`, [identity.workspaceKey,identity.documentPath])
}

export async function linkCollectionSource(root: string, path: string, markId: number): Promise<void> {
  const identity = collectionIdentity(root, path)
  const db = await projectDatabase()
  const marks = await db.select<Array<{sourceId:string}>>('select sourceId from marks where id=$1 and deleted=0',[markId])
  if (!marks[0]) throw new Error('Source unavailable')
  await executeRecordTransaction([
    {sql:'update marks set sourceId=coalesce(nullif(sourceId,\'\'),$1) where id=$2 and deleted=0',values:[marks[0].sourceId || crypto.randomUUID(),markId],expectedRows:1},
    {sql:`insert into sixu_collection_sources(workspaceKey,collectionPath,sourceId,linkedAt)
      select $1,$2,sourceId,$3 from marks where id=$4 and deleted=0 on conflict(workspaceKey,collectionPath,sourceId) do nothing`,
    values:[identity.workspaceKey,identity.collectionPath,Date.now(),markId]},
  ])
  if (!marks[0].sourceId) enqueueAutoDataSync('records','collection-source-identity')
}

export async function unlinkCollectionSource(root: string, path: string, markId: number): Promise<void> {
  const identity=collectionIdentity(root,path)
  const db=await projectDatabase()
  await db.execute(`delete from sixu_collection_sources where workspaceKey=$1 and collectionPath=$2
    and sourceId in (select sourceId from marks where id=$3)`,[identity.workspaceKey,identity.collectionPath,markId])
}
