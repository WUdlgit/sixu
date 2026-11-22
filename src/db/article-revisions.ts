import { getDb, executeRecordTransaction } from './index'
import { getOrCreateWritingProject, getWritingProject } from './writing-projects'
import { getWritingPathIdentity } from '@/lib/sixu/article-context-model'

export interface ArticleRevision { id: number; projectId: string; content: string; createdAt: number; label: string }
const ready = new WeakMap<object, Promise<void>>()
async function revisionDatabase() {
  const db = await getDb()
  let task = ready.get(db)
  if (!task) {
    task = db.execute(`create table if not exists sixu_article_revisions (
      id integer primary key autoincrement, projectId text not null, content text not null,
      createdAt integer not null, label text not null
    )`).then(() => undefined).catch(error => { ready.delete(db); throw error })
    ready.set(db, task)
  }
  await task
  return db
}
async function projectFor(root: string, path: string, create = false) {
  if (!/\.(md|markdown)$/i.test(path)) return null
  const identity = getWritingPathIdentity(root, path)
  return identity ? (create ? getOrCreateWritingProject(identity) : getWritingProject(identity)) : null
}

export async function recordArticleRevision(root: string, path: string, content: string, label = '自动保存', force = false) {
  const project = await projectFor(root, path, true)
  if (!project) return
  if (content.length > 262144) throw new Error('正文过长，未记录本地版本；正文保存不受影响。')
  await revisionDatabase()
  const now = Date.now()
  // The condition is in SQL too: concurrent editor windows cannot add identical checkpoints.
  await executeRecordTransaction([
    { sql: `insert into sixu_article_revisions(projectId,content,createdAt,label)
      select $1,$2,$3,$4 where not exists (
        select 1 from sixu_article_revisions where id = (select max(id) from sixu_article_revisions where projectId=$1)
        and (content=$2 or ($5=0 and createdAt>$3-60000)))`, values: [project.id,content,now,label,force ? 1 : 0] },
    { sql: `delete from sixu_article_revisions where projectId=$1 and id not in
      (select id from sixu_article_revisions where projectId=$1 order by id desc limit 20)`, values: [project.id] },
  ])
}

export async function listArticleRevisions(root: string, path: string): Promise<ArticleRevision[]> {
  const project = await projectFor(root, path)
  if (!project) return []
  const db = await revisionDatabase()
  return db.select<ArticleRevision[]>('select * from sixu_article_revisions where projectId=$1 order by id desc limit 20', [project.id])
}
