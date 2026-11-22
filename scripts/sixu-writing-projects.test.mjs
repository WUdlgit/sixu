import assert from 'node:assert/strict'
import { readFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { transformSync } from 'esbuild'

function load(file, mocks = {}) {
  const code = transformSync(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs' }).code
  const compiledModule = { exports: {} }
  new Function('require', 'module', 'exports', code)(name => {
    if (!(name in mocks)) throw new Error(`Unexpected import ${name}`)
    return mocks[name]
  }, compiledModule, compiledModule.exports)
  return compiledModule.exports
}

const model = load('src/lib/sixu/article-context-model.ts')

function fixture(path = ':memory:', settings = { disk: { profile: { style: 'Keep my voice' } } }) {
  const sqlite = new DatabaseSync(path)
  sqlite.exec(`create table if not exists marks(id integer primary key, tagId integer, type text, content text, desc text, url text,
    deleted integer default 0, createdAt integer, sourceId text unique);
    create table if not exists conversations(id integer primary key, syncId text unique, syncUpdatedAt integer,
    title text, createdAt integer, updatedAt integer, messageCount integer, isPinned integer);
    insert or ignore into marks values(1,1,'text','Original source','Caption','',0,100,null);
    insert or ignore into marks values(2,1,'link','Other source','Other','https://example.test',0,200,'stable-source');
    insert or ignore into conversations values(1,'stable-chat',100,'Original discussion',100,100,2,0);`)
  let readFailure = false
  let failTransactionAt = -1
  const sync = []
  let settingsCache = structuredClone(settings.disk)
  let failSettingsRead = false
  let failSettingsSave = false
  let failSaveNumbers = []
  let saveCount = 0
  const store = {
    async get(key) { if (failSettingsRead) throw new Error('Injected recovery read failure'); return settingsCache[key] },
    async set(key, value) { settingsCache[key] = structuredClone(value) },
    async save() {
      saveCount++
      if (failSettingsSave || failSaveNumbers.includes(saveCount)) throw new Error('Injected recovery save failure')
      settings.disk = structuredClone(settingsCache)
    },
  }
  const bindings = values => Object.fromEntries(values.map((value, index) => [`$${index + 1}`, value]))
  const run = (sql, values = []) => sqlite.prepare(sql).run(bindings(values))
  const db = {
    async execute(sql, values = []) { const result = run(sql, values); return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) } },
    async select(sql, values = []) {
      if (readFailure) throw new Error('Injected read failure')
      return sqlite.prepare(sql).all(bindings(values)).map(row => ({ ...row }))
    },
  }
  const transaction = async statements => {
    sqlite.exec('begin')
    try {
      for (const [index, statement] of statements.entries()) {
        if (index === failTransactionAt) throw new Error('Injected transaction failure')
        const result = run(statement.sql, statement.values)
        if (statement.expectedRows !== undefined && Number(result.changes) !== statement.expectedRows) throw new Error('Expected rows did not match')
      }
      sqlite.exec('commit')
    } catch (error) { sqlite.exec('rollback'); throw error }
  }
  const api = load('src/db/writing-projects.ts', {
    './index': { getDb: async () => db, executeRecordTransaction: transaction },
    '@/lib/sixu/article-context-model': model,
    '@/lib/sixu/text-anchor': load('src/lib/sixu/text-anchor.ts'),
    '@/lib/sync/auto-data-sync-queue': { enqueueAutoDataSync: (...args) => sync.push(args) },
    '@tauri-apps/plugin-store': { Store: { async load(path) { assert.equal(path, 'sixu-writing.json'); return store } } },
  })
  const ideas = load('src/db/idea-cards.ts', {'./index':{executeRecordTransaction:transaction},'./writing-projects':api})
  return {
    api, sqlite, sync, settings,
    ideas,
    highlights: load('src/db/source-highlights.ts', {
      './index': { executeRecordTransaction: transaction }, './writing-projects': api, './idea-cards': ideas,
      '@/lib/sixu/text-anchor': load('src/lib/sixu/text-anchor.ts'),
    }),
    chapters: load('src/db/chapter-plan.ts', {'./index':{executeRecordTransaction:transaction},'./writing-projects':api}),
    failReads(value) { readFailure = value }, failTransaction(index) { failTransactionAt = index },
    failRecoveryRead(value) { failSettingsRead = value },
    failRecoverySave(value) { failSettingsSave = value },
    failRecoverySaveNumbers(values) { failSaveNumbers = values; saveCount = 0 },
    corruptRecovery(value) { settingsCache.pendingArticleContextOperationsV1 = value; settings.disk = structuredClone(settingsCache) },
    close() { sqlite.close() },
  }
}

const article = (root, path, more = {}) => model.getWritingArticleIdentity(root, { path, ...more })
const identity = article('C:/Writing', 'essay.md')

test('文章身份规范化 Windows 大小写、相对路径、UNC；隔离工作区并拒绝越界', () => {
  assert.deepEqual(article('C:\\Writing\\', 'C:/WRITING/Folder/../Essay.MD'), { workspaceKey: 'c:/writing', documentPath: 'essay.md' })
  assert.deepEqual(article('C:/Writing', 'Folder\\Essay.markdown'), { workspaceKey: 'c:/writing', documentPath: 'folder/essay.markdown' })
  assert.deepEqual(article('C://Writing//', 'C://Writing//Essay.md'), { workspaceKey: 'c:/writing', documentPath: 'essay.md' })
  assert.deepEqual(article('\\\\Server\\Share\\Writing', '//server/share/writing/A.md'), { workspaceKey: '//server/share/writing', documentPath: 'a.md' })
  assert.deepEqual(article('/home/Writer', '/home/Writer/A.md'), { workspaceKey: '/home/Writer', documentPath: 'A.md' })
  assert.deepEqual(article('C:/', 'C:/A.md'), { workspaceKey: 'c:/', documentPath: 'a.md' })
  assert.notDeepEqual(article('C:/One', 'essay.md'), article('C:/Two', 'essay.md'))
  for (const path of ['../essay.md', 'C:/Other/essay.md', 'C:/Writing2/essay.md', 'record://mark/1.md', 'C:essay.md']) assert.equal(article('C:/Writing', path), null)
  assert.equal(article('article', 'essay.md'), null)
})

test('非 Markdown、目录和虚拟标签均不创建文章身份；路径迁移保持目录边界', () => {
  for (const kind of ['blank', 'record', 'canvas', 'browser', 'plugin', 'image']) assert.equal(article('C:/Writing', 'essay.md', { kind }), null)
  for (const path of ['photo.png', 'readme.txt', 'https://example.test/article.md']) assert.equal(article('C:/Writing', path), null)
  assert.equal(article('C:/Writing', 'essay.md', { isFolder: true }), null)
  assert.ok(article('C:/Writing', 'essay.md', { kind: 'file' }))
  assert.equal(model.rebaseWritingDocumentPath('notes/one.md', 'notes', 'drafts'), 'drafts/one.md')
  assert.equal(model.rebaseWritingDocumentPath('notes-extra/one.md', 'notes', 'drafts'), null)
})

test('文章概要、大纲和阶段写入真实 SQLite，重复打开复用 ID，并隔离其他工作区', async () => {
  const f = fixture()
  try {
    const first = await f.api.getOrCreateWritingProject(identity)
    assert.deepEqual({ goal: first.goal, audience: first.audience, outline: first.outline, stage: first.stage }, { goal: '', audience: '', outline: '', stage: 'idea' })
    await f.api.updateWritingProject(first.id, { goal: 'Explain one idea', audience: 'A learner', outline: '# Structure', stage: 'outline' })
    const restored = await f.api.getOrCreateWritingProject(identity)
    assert.equal(restored.id, first.id)
    assert.equal(restored.outline, '# Structure')
    assert.equal(restored.stage, 'outline')
    assert.notEqual((await f.api.getOrCreateWritingProject(article('C:/Other', 'essay.md'))).id, first.id)
    await assert.rejects(f.api.updateWritingProject(first.id, { stage: 'invented' }), /Unknown writing stage/)
    assert.equal((await f.api.getOrCreateWritingProject(identity)).stage, 'outline')
  } finally { f.close() }
})

test('请求时只读查询不为旧路径创建空项目，读取失败仍抛出', async () => {
  const f = fixture()
  try {
    assert.equal(await f.api.getWritingProject(identity), null)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_projects').get().n, 0)
    const p = await f.api.getOrCreateWritingProject(identity)
    const next = article('C:/Writing', 'renamed.md')
    f.failTransaction(0)
    await f.api.queueWritingProjectMove(identity, next)
    f.failTransaction(-1)
    assert.equal(await f.api.getWritingProject(identity), null)
    assert.equal((await f.api.getWritingProject(next)).id, p.id)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_projects').get().n, 1)
    f.failReads(true)
    await assert.rejects(f.api.getWritingProject(next), /Injected read failure/)
  } finally { f.close() }
})

test('关闭连接后从磁盘重开，文章字段、素材和讨论关联仍存在', async () => {
  const path = join(tmpdir(), `sixu-writing-${crypto.randomUUID()}.sqlite`)
  let f = fixture(path)
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    await f.api.updateWritingProject(p.id, { goal: 'Keep this', outline: 'First\nSecond', stage: 'review' })
    await f.api.linkSource(p.id, 1)
    await f.api.linkConversation(p.id, 'stable-chat')
    const source = (await f.api.listProjectSources(p.id))[0]
    const note = { question: '核对第三段', supporting: source.sourceId, opposing: '', discussion: 'stable-chat' }
    await f.api.saveResumeNote(p.id, note)
    f.close()
    f = fixture(path)
    const restored = await f.api.getOrCreateWritingProject(identity)
    assert.equal(restored.id, p.id)
    assert.deepEqual(await f.api.readResumeNote(restored.id), note)
    const anchored = { ...note, messageSyncId: 'stable-message' }
    await f.api.saveResumeNote(restored.id, anchored)
    assert.deepEqual(await f.api.readResumeNote(restored.id), anchored)
    await f.api.saveResumeNote(restored.id, note)
    assert.deepEqual(await f.api.readResumeNote(restored.id), note)
    await f.api.saveResumeNote(restored.id, anchored)
    await f.api.saveResumeNote(restored.id, null)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_resume_messages').get().n, 0)
    assert.equal(await f.api.readResumeNote(restored.id), null)
    assert.equal(restored.goal, 'Keep this')
    assert.equal(restored.outline, 'First\nSecond')
    assert.equal(restored.stage, 'review')
    assert.equal((await f.api.listProjectSources(restored.id))[0].sourceId, source.sourceId)
    assert.equal((await f.api.listProjectConversations(restored.id))[0].syncId, 'stable-chat')
  } finally { f.close(); unlinkSync(path) }
})

test('素材关联赋予旧记录稳定标识、去重、跨文章复用，解绑不删除素材', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    const other = await f.api.getOrCreateWritingProject(article('C:/Writing', 'other.md'))
    await f.api.linkSource(p.id, 1)
    await f.api.linkSource(p.id, 1)
    await f.api.linkSource(other.id, 1)
    const rows = await f.api.listProjectSources(p.id)
    assert.equal(rows.length, 1)
    assert.ok(rows[0].sourceId)
    assert.equal(rows[0].content, 'Original source')
    assert.equal(rows[0].createdAt, 100)
    assert.equal(f.sync.length, 1)
    assert.deepEqual(f.sync[0], ['records', 'writing-source-identity'])
    assert.equal((await f.api.listProjectSources(other.id))[0].sourceId, rows[0].sourceId)
    await f.api.unlinkSource(p.id, 1)
    assert.equal((await f.api.listProjectSources(p.id)).length, 0)
    assert.equal((await f.api.listProjectSources(other.id)).length, 1)
    f.sqlite.exec('update marks set deleted = 1 where id = 1')
    assert.equal((await f.api.listProjectSources(other.id)).length, 0)
    f.sqlite.exec('update marks set deleted = 0 where id = 1')
    assert.equal((await f.api.listProjectSources(other.id)).length, 1)
  } finally { f.close() }
})

test('讨论使用稳定 syncId，关联去重、解绑与清理不改变讨论内容', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    await f.api.linkConversation(p.id, 'stable-chat')
    await f.api.linkConversation(p.id, 'stable-chat')
    assert.equal((await f.api.listProjectConversations(p.id)).length, 1)
    await f.api.unlinkConversation(p.id, 'stable-chat')
    assert.equal((await f.api.listProjectConversations(p.id)).length, 0)
    assert.equal(f.sqlite.prepare('select messageCount from conversations').get().messageCount, 2)
    await f.api.linkConversation(p.id, 'stable-chat')
    f.sqlite.exec('delete from conversations where id = 1')
    assert.equal((await f.api.listProjectConversations(p.id)).length, 0)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_conversations').get().n, 0)
    await assert.rejects(f.api.linkConversation(p.id, 'missing'), /no longer available/)
  } finally { f.close() }
})

test('文件夹迁移与删除遵循前缀边界、保留项目 ID、清理自表但保留共享数据', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(article('C:/Writing', 'notes/a.md'))
    const sibling = await f.api.getOrCreateWritingProject(article('C:/Writing', 'notes-extra/b.md'))
    await f.api.linkSource(p.id, 2)
    await f.api.linkConversation(p.id, 'stable-chat')
    await f.api.moveWritingProject(model.getWritingPathIdentity('C:/Writing', 'notes'), model.getWritingPathIdentity('C:/Writing', 'drafts'), { folder: true })
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Writing', 'drafts/a.md'))).id, p.id)
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Writing', 'notes-extra/b.md'))).id, sibling.id)
    assert.equal((await f.api.listProjectSources(p.id)).length, 1)
    await f.api.deleteWritingProject(model.getWritingPathIdentity('C:/Writing', 'drafts'), { folder: true })
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_sources').get().n, 0)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_conversations').get().n, 0)
    assert.equal(f.sqlite.prepare('select count(*) as n from marks').get().n, 2)
    assert.equal(f.sqlite.prepare('select count(*) as n from conversations').get().n, 1)
  } finally { f.close() }
})

test('目标碰撞使整次目录迁移回滚，不覆盖其他文章上下文', async () => {
  const f = fixture()
  try {
    const a = await f.api.getOrCreateWritingProject(article('C:/Writing', 'notes/a.md'))
    const b = await f.api.getOrCreateWritingProject(article('C:/Writing', 'notes/b.md'))
    const conflict = await f.api.getOrCreateWritingProject(article('C:/Writing', 'drafts/b.md'))
    await assert.rejects(f.api.moveWritingProject(model.getWritingPathIdentity('C:/Writing', 'notes'), model.getWritingPathIdentity('C:/Writing', 'drafts'), { folder: true }), /UNIQUE/)
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Writing', 'notes/a.md'))).id, a.id)
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Writing', 'notes/b.md'))).id, b.id)
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Writing', 'drafts/b.md'))).id, conflict.id)
  } finally { f.close() }
})

test('读取失败直接抛错；关联事务失败不留下半份链接或改写素材', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    f.failReads(true)
    await assert.rejects(f.api.listProjectSources(p.id), /Injected read failure/)
    await assert.rejects(f.api.getOrCreateWritingProject(identity), /Injected read failure/)
    f.failReads(false)
    f.failTransaction(2)
    await assert.rejects(f.api.linkSource(p.id, 1), /Injected transaction failure/)
    f.failTransaction(-1)
    assert.equal(f.sqlite.prepare('select sourceId from marks where id = 1').get().sourceId, null)
    assert.equal((await f.api.listProjectSources(p.id)).length, 0)
    assert.equal(f.sync.length, 0)
    await f.api.linkSource(p.id, 1)
    assert.equal((await f.api.listProjectSources(p.id)).length, 1)
  } finally { f.close() }
})

test('惰性建表失败可重试，不能把初始化失败降级为空项目', async () => {
  const f = fixture()
  try {
    f.failTransaction(1)
    await assert.rejects(f.api.getOrCreateWritingProject(identity), /Injected transaction failure/)
    assert.equal(f.sqlite.prepare("select count(*) as n from sqlite_master where name = 'sixu_writing_projects'").get().n, 0)
    f.failTransaction(-1)
    assert.ok((await f.api.getOrCreateWritingProject(identity)).id)
  } finally { f.close() }
})

test('迁移失败保存恢复记录；目标文章查询先恢复，不能创建冲突的空项目', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    await f.api.updateWritingProject(p.id, { goal: 'Keep context' })
    await f.api.linkSource(p.id, 2)
    f.failTransaction(0)
    const result = await f.api.queueWritingProjectMove(identity, article('C:/Writing', 'renamed.md'))
    assert.equal(result.applied, false)
    assert.equal(result.recoverySaved, true)
    assert.equal(f.settings.disk.pendingArticleContextOperationsV1.length, 1)
    assert.deepEqual(f.settings.disk.profile, { style: 'Keep my voice' })
    await assert.rejects(f.api.getOrCreateWritingProject(article('C:/Writing', 'renamed.md')), /Injected transaction/)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_projects').get().n, 1)
    f.failTransaction(-1)
    const recovered = await f.api.getOrCreateWritingProject(article('C:/Writing', 'renamed.md'))
    assert.equal(recovered.id, p.id)
    assert.equal(recovered.goal, 'Keep context')
    assert.equal((await f.api.listProjectSources(p.id)).length, 1)
    assert.deepEqual(f.settings.disk.pendingArticleContextOperationsV1, [])
  } finally { f.close() }
})

test('磁盘重开后按顺序重试连续改名，不会串到同名的另一工作区', async () => {
  const path = join(tmpdir(), `sixu-lifecycle-${crypto.randomUUID()}.sqlite`)
  const settings = { disk: { profile: { style: 'Keep my voice' } } }
  let f = fixture(path, settings)
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    const other = await f.api.getOrCreateWritingProject(article('C:/Other', 'essay.md'))
    f.failTransaction(0)
    await f.api.queueWritingProjectMove(identity, article('C:/Writing', 'second.md'))
    await f.api.queueWritingProjectMove(article('C:/Writing', 'second.md'), article('C:/Writing', 'third.md'))
    assert.equal(settings.disk.pendingArticleContextOperationsV1.length, 2)
    f.close()
    f = fixture(path, settings)
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Writing', 'third.md'))).id, p.id)
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Other', 'essay.md'))).id, other.id)
  } finally { f.close(); unlinkSync(path) }
})

test('日志清理写盘失败后，旧已完成迁移不会在重启后再次搬走改回原名的文章', async () => {
  const path = join(tmpdir(), `sixu-lifecycle-${crypto.randomUUID()}.sqlite`)
  const settings = { disk: {} }
  let f = fixture(path, settings)
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    const next = article('C:/Writing', 'renamed.md')
    f.failRecoverySaveNumbers([2])
    assert.equal((await f.api.queueWritingProjectMove(identity, next)).applied, true)
    assert.equal(settings.disk.pendingArticleContextOperationsV1.length, 1)
    // Simulate a later successful reverse rename before stale journal cleanup.
    await f.api.moveWritingProject(next, identity)
    f.close()
    f = fixture(path, settings)
    assert.equal((await f.api.getOrCreateWritingProject(identity)).id, p.id)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_projects').get().n, 1)
    assert.deepEqual(settings.disk.pendingArticleContextOperationsV1, [])
  } finally { f.close(); unlinkSync(path) }
})

test('删除清理失败可重试，原素材和讨论始终保留', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    await f.api.linkSource(p.id, 2)
    await f.api.linkConversation(p.id, 'stable-chat')
    f.failTransaction(0)
    const result = await f.api.queueWritingProjectDelete(identity)
    assert.equal(result.applied, false)
    assert.equal(result.recoverySaved, true)
    assert.equal((await f.api.listProjectSources(p.id)).length, 1)
    f.failTransaction(-1)
    await f.api.retryPendingWritingProjectOperations()
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_projects').get().n, 0)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_writing_sources').get().n, 0)
    assert.equal(f.sqlite.prepare('select count(*) as n from marks').get().n, 2)
    assert.equal(f.sqlite.prepare('select count(*) as n from conversations').get().n, 1)
  } finally { f.close() }
})

test('恢复日志读取失败或格式损坏必须阻止空项目创建，不覆盖已有日志与写作偏好', async () => {
  const f = fixture()
  try {
    f.failRecoveryRead(true)
    await assert.rejects(f.api.getOrCreateWritingProject(identity), /recovery read failure/)
    const result = await f.api.queueWritingProjectMove(identity, article('C:/Writing', 'renamed.md'))
    assert.equal(result.applied, false)
    assert.equal(result.recoverySaved, false)
    f.failRecoveryRead(false)
    f.corruptRecovery('Invalid journal')
    await assert.rejects(f.api.getOrCreateWritingProject(identity), /recovery data is invalid/)
    assert.equal(f.settings.disk.pendingArticleContextOperationsV1, 'Invalid journal')
    assert.deepEqual(f.settings.disk.profile, { style: 'Keep my voice' })
  } finally { f.close() }
})

test('数据库与恢复日志都不能写入时明确报告未保存，原关联不变', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    await f.api.linkSource(p.id, 2)
    f.failRecoverySave(true)
    f.failTransaction(0)
    const result = await f.api.queueWritingProjectMove(identity, article('C:/Writing', 'renamed.md'))
    assert.equal(result.applied, false)
    assert.equal(result.recoverySaved, false)
    assert.equal(f.settings.disk.pendingArticleContextOperationsV1, undefined)
    assert.equal((await f.api.listProjectSources(p.id)).length, 1)
    f.failTransaction(-1)
    f.failRecoverySave(false)
    assert.equal((await f.api.getOrCreateWritingProject(article('C:/Writing', 'renamed.md'))).id, p.id)
  } finally { f.close() }
})

test('项目素材可以跨文章共用、按目录边界继承并隔离工作区，移出不删除原素材',async()=>{
  const f=fixture()
  try {
    await f.api.linkCollectionSource('C:/Writing','notes',1)
    await f.api.linkCollectionSource('C:/Writing','notes',1)
    await f.api.linkCollectionSource('C:/Writing','',2)
    assert.equal((await f.api.listCollectionSources('C:/Writing','notes')).length,1)
    assert.equal((await f.api.listInheritedCollectionSources('C:/Writing','notes/a.md')).length,2)
    assert.equal((await f.api.listInheritedCollectionSources('C:/Writing','notes/deep/b.md')).length,2)
    assert.equal((await f.api.listInheritedCollectionSources('C:/Writing','notes-extra/a.md')).length,1)
    assert.equal((await f.api.listInheritedCollectionSources('D:/Other','notes/a.md')).length,0)
    await f.api.unlinkCollectionSource('C:/Writing','notes',1)
    assert.equal((await f.api.listCollectionSources('C:/Writing','notes')).length,0)
    assert.equal(f.sqlite.prepare('select count(*) as n from marks').get().n,2)
  } finally {f.close()}
})

test('项目目录改名迁移共享素材，删除目录只清理引用，保留其他目录和原素材',async()=>{
  const f=fixture()
  try {
    await f.api.linkCollectionSource('C:/Writing','notes/sub',1)
    await f.api.linkCollectionSource('C:/Writing','notes-extra',2)
    await f.api.moveWritingProject(model.getWritingPathIdentity('C:/Writing','notes'),model.getWritingPathIdentity('C:/Writing','drafts'),{folder:true})
    assert.equal((await f.api.listCollectionSources('C:/Writing','drafts/sub')).length,1)
    assert.equal((await f.api.listCollectionSources('C:/Writing','notes-extra')).length,1)
    await f.api.deleteWritingProject(model.getWritingPathIdentity('C:/Writing','drafts'),{folder:true})
    assert.equal((await f.api.listCollectionSources('C:/Writing','drafts/sub')).length,0)
    assert.equal(f.sqlite.prepare('select count(*) as n from marks').get().n,2)
  }finally{f.close()}
})

test('本地版本去重、按时间合并、保留20个检查点，目录改名后仍能读取',async()=>{
  const f=fixture()
  try {
    const values=items=>Object.fromEntries(items.map((item,i)=>[`$${i+1}`,item]))
    const db={execute:async(sql,args=[])=>f.sqlite.prepare(sql).run(values(args)),select:async(sql,args=[])=>f.sqlite.prepare(sql).all(values(args)).map(row=>({...row}))}
    const transaction=async statements=>{f.sqlite.exec('begin');try{for(const stmt of statements)f.sqlite.prepare(stmt.sql).run(values(stmt.values));f.sqlite.exec('commit')}catch(error){f.sqlite.exec('rollback');throw error}}
    const api=load('src/db/article-revisions.ts',{'./index':{getDb:async()=>db,executeRecordTransaction:transaction},'./writing-projects':f.api,'@/lib/sixu/article-context-model':model})
    await api.recordArticleRevision('C:/Writing','notes/a.md','原稿','修改前')
    await api.recordArticleRevision('C:/Writing','notes/a.md','新稿')
    assert.equal((await api.listArticleRevisions('C:/Writing','notes/a.md')).length,1)
    await api.recordArticleRevision('C:/Writing','notes/a.md','新稿','手动检查点',true)
    await api.recordArticleRevision('C:/Writing','notes/a.md','新稿','重复',true)
    assert.equal((await api.listArticleRevisions('C:/Writing','notes/a.md')).length,2)
    for(let i=0;i<25;i++)await api.recordArticleRevision('C:/Writing','notes/a.md',`稿件${i}`,'检查点',true)
    assert.equal((await api.listArticleRevisions('C:/Writing','notes/a.md')).length,20)
    await f.api.moveWritingProject(model.getWritingPathIdentity('C:/Writing','notes'),model.getWritingPathIdentity('C:/Writing','renamed'),{folder:true})
    assert.equal((await api.listArticleRevisions('C:/Writing','renamed/a.md'))[0].content,'稿件24')
    assert.equal((await api.listArticleRevisions('D:/Other','renamed/a.md')).length,0)
    assert.equal((await api.listArticleRevisions('C:/Writing','notes/a.md')).length,0)
  }finally{f.close()}
})

test('文章摘录保存原句与出处，关联失败时回滚，原文变化时拒绝过期选区', async () => {
  const f = fixture()
  try {
    const project = await f.api.getOrCreateWritingProject(identity)
    const source = { id: 2 }
    const save = () => f.api.saveArticleExcerpt(project.id, source, 'Other', '资料标题', 'https://example.test')
    f.failTransaction(3)
    await assert.rejects(save)
    assert.equal(f.sqlite.prepare('select count(*) as n from marks').get().n, 2)
    f.failTransaction(-1)
    await save()
    const [excerpt] = await f.api.listProjectSources(project.id)
    assert.equal(excerpt.content, 'Other')
    assert.equal(excerpt.desc, '摘自：资料标题')
    assert.equal(excerpt.url, 'https://example.test')
    assert.equal((await f.api.getExcerptOriginal(excerpt.sourceId)).id, source.id)
    f.sqlite.exec("update marks set content='changed' where id=2")
    await assert.rejects(save)
    assert.equal((await f.api.listProjectSources(project.id)).length, 1)
  } finally { f.close() }
})

test('素材全文搜索命中长正文后段，百分号作为文字且跳过已删除素材', async () => {
  const source = readFileSync(new URL('../src/db/marks.ts', import.meta.url), 'utf8')
  const start = source.indexOf('export async function findMarksContaining')
  const end = source.indexOf('export async function getMarkPreviews', start)
  assert.ok(start >= 0 && end > start)
  const compiled = transformSync(source.slice(start, end), { loader: 'ts', format: 'cjs' }).code
  const sqlite = new DatabaseSync(':memory:')
  try {
    sqlite.exec('create table marks(id integer primary key, content text, desc text, url text, deleted integer)')
    const add = sqlite.prepare('insert into marks values(?, ?, ?, ?, ?)')
    add.run(1, '开头'.repeat(360) + '收尾有100%', '', '', 0)
    add.run(2, '开头', '', 'https://example.test/ABC', 0)
    add.run(3, '收尾有100%', '', '', 1)
    const db = { select: async (sql, [query]) => sqlite.prepare(sql).all({ $1: query }) }
    const mod = {exports: {}}
    new Function('module', 'exports', 'getDb', compiled)(mod, mod.exports, async () => db)
    const search = mod.exports.findMarksContaining
    assert.deepEqual([...(await search('收尾')).keys()], [1])
    const snippet = (await search('收尾')).get(1)
    assert.ok(snippet.includes('收尾有100%') && snippet.length <= 180)
    assert.deepEqual([...(await search('%')).keys()], [1])
    assert.deepEqual([...(await search('abc')).keys()], [2])
  } finally { sqlite.close() }
})

test('创作进度按工作区与可见文件读取，保留原路径，不为未设置的文章创建项目', async () => {
  const f = fixture()
  try {
    const p = await f.api.getOrCreateWritingProject(identity)
    await f.api.updateWritingProject(p.id, { stage: 'draft', goal: '写清楚例子' })
    await f.api.linkSource(p.id, 1)
    await f.api.linkConversation(p.id, 'stable-chat')
    const other = await f.api.getOrCreateWritingProject(article('D:/Else', 'essay.md'))
    await f.api.updateWritingProject(other.id, {stage:'review'})
    await f.api.saveResumeNote(p.id, { question: '补上访谈原话', supporting: '', opposing: '', discussion: '' })
    const rows = await f.api.readWritingPlan('C:/Writing', ['Essay.md','new.md'])
    assert.equal(rows.size, 1)
    assert.deepEqual(rows.get('Essay.md'), {projectId:p.id,documentPath:'essay.md',stage:'draft',goal:'写清楚例子',resumeQuestion:'补上访谈原话',sourceCount:1,conversationCount:1})
    f.sqlite.exec('update marks set deleted=1 where id=1')
    assert.equal((await f.api.readWritingPlan('C:/Writing',['essay.md'])).get('essay.md').sourceCount,0)
    assert.equal(await f.api.getWritingProject(article('C:/Writing','new.md')),null)
  } finally { f.close() }
})

test('同一句的两次摘录保留各自位置，反查只含本文有效摘录，旧摘录仍能回查', async () => {
  const f = fixture()
  try {
    const a = await f.api.getOrCreateWritingProject(identity)
    const b = await f.api.getOrCreateWritingProject(article('C:/Writing','b.md'))
    const body = '📚原句。原句。'
    f.sqlite.prepare('update marks set content=? where id=1').run(body)
    const save = (id, offset) => f.api.saveArticleExcerpt(id,{id:1},'原句','测试材料','',offset)
    await save(a.id, body.lastIndexOf('原句'))
    await save(a.id, undefined)
    await save(b.id, body.indexOf('原句'))
    const inA = await f.api.listArticleExcerptsForSource(a.id,1)
    assert.equal(inA.length, 2)
    const all = await f.api.listArticleExcerptsForSource(a.id,1,'library')
    assert.deepEqual(all.map(item=>item.excerptOffset), [body.lastIndexOf('原句'), null, body.indexOf('原句')])
    await f.api.linkSource(b.id, inA[0].id)
    assert.equal((await f.api.listArticleExcerptsForSource(a.id,1,'library')).length,3)
    await f.api.unlinkSource(b.id, inA[0].id)
    const offsets = await Promise.all(inA.map(async item=>(await f.api.getExcerptOriginal(item.sourceId)).excerptOffset))
    assert.deepEqual(offsets,[body.lastIndexOf('原句'),null])
    assert.equal((await f.api.listArticleExcerptsForSource(b.id,1)).length,1)
    f.sqlite.prepare('update marks set deleted=1 where id=?').run(inA[1].id)
    assert.equal((await f.api.listArticleExcerptsForSource(a.id,1)).length,1)
    f.sqlite.prepare('delete from marks where id=?').run(inA[0].id)
    assert.equal(f.sqlite.prepare('select count(*) as n from sixu_excerpt_offsets where excerptId=?').get(inA[0].sourceId).n,0)
  } finally {f.close()}
})

test('批量加入本文去重，后续素材写入失败时整批回滚', async () => {
  const f = fixture()
  try {
    const project = await f.api.getOrCreateWritingProject(identity)
    f.failTransaction(4)
    await assert.rejects(f.api.linkSources(project.id, [1, 2]))
    assert.equal((await f.api.listProjectSources(project.id)).length, 0)
    f.failTransaction(-1)
    await f.api.linkSources(project.id, [1, 2, 1])
    await f.api.linkSources(project.id, [2])
    assert.deepEqual((await f.api.listProjectSources(project.id)).map(item => item.id).sort(), [1, 2])
  } finally { f.close() }
})

test('写作桌只读本文关联，取最近非空消息；读取失败不能当空结果', async () => {
  const f = fixture()
  try {
    const project = await f.api.getOrCreateWritingProject(identity)
    await f.api.linkSource(project.id,1)
    await f.api.linkConversation(project.id,'stable-chat')
    await f.api.linkCollectionSource('C:/Writing','project',2)
    f.sqlite.exec(`create table chats(id integer primary key,conversationId integer,createdAt integer,content text);
      insert into chats values(1,1,10,'旧内容'),(2,1,20,'最近的原话'),(3,1,30,''),(4,7,40,'其他讨论');`)
    const links = await f.api.readDeskLinks(project.id)
    assert.deepEqual(links.sources.map(row=>row.id),[1])
    assert.equal(links.discussion.passage,'最近的原话')
    f.failReads(true)
    await assert.rejects(f.api.readDeskLinks(project.id), /Injected read failure/)
  } finally { f.close() }
})

test('章节的原话、原消息及摘录随文章移动，编排独立于旧大纲；失败事务保留原状态',async()=>{
  const f=fixture()
  try {
    const p=await f.api.getOrCreateWritingProject(identity)
    await f.api.updateWritingProject(p.id,{outline:'旧的自由文字大纲'})
    const api=f.chapters
    assert.deepEqual(await api.readChapters(p.id),[])
    f.sqlite.exec(`create table chats(id integer primary key,conversationId integer,role text,syncId text);
      insert into chats values(10,1,'system','msg-10'),(11,1,'system','msg-11');
      update marks set sourceId='sixu-excerpt:one' where id=1`)
    const quote={text:'选中的观点',conversationId:1,messageId:10}
    const a=await api.saveChapterTarget(p.id,{title:'第一节'},quote)
    await api.saveChapterTarget(p.id,{id:a},{...quote,text:'另一观点',messageId:11})
    const b=await api.saveChapterTarget(p.id,{title:'第二节'})
    await assert.rejects(api.attachChapterExcerpt(p.id,a,'sixu-excerpt:one'))
    await f.api.linkSource(p.id,1)
    await api.attachChapterExcerpt(p.id,a,'sixu-excerpt:one')
    const [first,second]=await api.readChapters(p.id)
    assert.deepEqual(first.items.map(item=>item.passage),['选中的观点','另一观点',null])
    assert.equal(first.items[2].excerpt,'Original source')
    assert.deepEqual(await api.resolveChapterMessage(first.items[0]),{conversationId:1,messageId:10})
    await api.swapChapters(p.id,first,second)
    await api.renameChapter(p.id,first,'改后的名称')
    const before=await api.readChapters(p.id)
    assert.deepEqual(before.map(ch=>ch.id),[b,a])
    await assert.rejects(api.swapChapters(p.id,first,second))
    f.failTransaction(1)
    await assert.rejects(api.saveChapterTarget(p.id,{title:'不能留下的空章节'},quote))
    f.failTransaction(-1)
    assert.deepEqual(await api.readChapters(p.id),before)
    f.failReads(true)
    await assert.rejects(api.readChapters(p.id))
    f.failReads(false)
    const next=article('C:/Writing','moved/new-name.md')
    await f.api.moveWritingProject(identity,next)
    const moved=await f.api.getWritingProject(next)
    assert.equal(moved.outline,'旧的自由文字大纲')
    assert.deepEqual(await api.readChapters(moved.id),before)
    await f.api.moveWritingProject(model.getWritingPathIdentity('C:/Writing','moved'),
      model.getWritingPathIdentity('C:/Writing','archive'),{folder:true})
    assert.equal((await f.api.getWritingProject(article('C:/Writing','archive/new-name.md'))).id,p.id)
    assert.deepEqual(await api.resolveChapterMessage((await api.readChapters(p.id))[1].items[1]),{conversationId:1,messageId:11})
    await api.removeChapterItem(moved.id,a,first.items[2].itemId)
    assert.equal((await f.api.listProjectSources(moved.id))[0].content,'Original source')
    f.sqlite.exec('delete from chats where id=10')
    await assert.rejects(api.resolveChapterMessage(first.items[0]),/原回答已移除/)
    assert.equal((await api.readChapters(moved.id))[1].items[0].passage,quote.text)
  } finally {f.close()}
})

test('素材高亮保留 UTF-16 偏移，重排后用上下文区分同句，失联时保留摘录', async t => {
  const f = fixture()
  t.after(() => f.close())
  const { locateAnchor } = load('src/lib/sixu/text-anchor.ts')
  const text = '🌱前段原句。中段原句！'
  f.sqlite.prepare('update marks set content=? where id=1').run(text)
  const first = text.indexOf('原句')
  const second = text.lastIndexOf('原句')
  for (const start of [first,second]) await f.highlights.addHighlight(1,text,start,start+2)
  const [a,b] = await f.highlights.listHighlights(1)
  assert.deepEqual([locateAnchor(text,a),locateAnchor(text,b)], [first,second])
  assert.equal(locateAnchor('前言'+text,b), second+2)
  assert.equal(locateAnchor('另一篇',b), null)
  assert.equal(locateAnchor('原句 原句',b), null)
  assert.equal(b.quote,'原句')
  await f.highlights.updateHighlight(1,a.id,'我的批注','yellow')
  assert.equal((await f.highlights.listHighlights(1))[0].note,'我的批注')
  await f.highlights.removeHighlight(1,a.id)
  assert.deepEqual((await f.highlights.listHighlights(1)).map(row=>row.id),[b.id])
  await assert.rejects(f.highlights.addHighlight(1,'旧版本',0,1))
})

test('素材删除原子清理高亮，章节引用保留快照，提纲写入失败完整回滚', async t => {
  const f = fixture()
  t.after(() => f.close())
  const id = await f.highlights.addHighlight(1,'Original source',0,8)
  f.sqlite.exec("insert into sixu_writing_projects(id,workspaceKey,documentPath,updatedAt) values('p','w','a',0)")
  f.failTransaction(1)
  await assert.rejects(f.highlights.addHighlightToChapter('p',null,1,id))
  assert.equal(f.sqlite.prepare('select count(*) n from sixu_chapters').get().n,0)
  f.failTransaction(-1)
  await f.highlights.addHighlightToChapter('p',null,1,id)
  f.sqlite.exec('begin; delete from marks where id=1; rollback')
  assert.equal((await f.highlights.listHighlights(1)).length,1)
  f.sqlite.exec('delete from marks where id=1')
  assert.deepEqual(await f.highlights.listHighlights(1),[])
  assert.equal((await f.chapters.readChapters('p'))[0].items[0].passage,'Original')
  await f.highlights.addHighlight(2,'Other source',0,5)
  f.sqlite.exec('update marks set deleted=1 where id=2')
  assert.deepEqual(await f.highlights.listHighlights(2),[])
})

test('构思卡片 CRUD、来源、共享范围、同组排序与提纲双向状态', async t => {
  const f=fixture()
  t.after(()=>f.close())
  const p=await f.api.getOrCreateWritingProject(article('C:/Writing','draft/a.md'))
  const sibling=await f.api.getOrCreateWritingProject(article('C:/Writing','draft/b.md'))
  const other=await f.api.getOrCreateWritingProject(article('C:/Writing','draft2/b.md'))
  const highlight=await f.highlights.addHighlight(1,'Original source',0,8)
  f.sqlite.exec('create table chats(id integer primary key); insert into chats values(8)')
  const id=await f.ideas.createIdea(p,{scope:'folder',kind:'摘录',content:'Original',highlightId:highlight,messageId:8})
  await assert.rejects(f.ideas.createIdea(p,{scope:'article',kind:'观点',content:'来源错误',markId:2,highlightId:highlight}))
  const local=await f.ideas.createIdea(p,{scope:'article',kind:'问题',content:'为什么？'})
  const read=()=>f.ideas.readIdeaBoard(p.id)
  let [a,b]=await read()
  assert.deepEqual([a.mark_id,a.highlight_id,a.message_id],[1,highlight,8])
  assert.deepEqual((await f.ideas.readIdeaBoard(sibling.id)).map(c=>c.id),[id])
  assert.deepEqual(await f.ideas.readIdeaBoard(other.id),[])
  await f.ideas.swapIdeas(p.id,a,b)
  assert.deepEqual((await read()).map(c=>c.id),[local,id])
  ;[b,a]=await read()
  await f.ideas.regroupIdea(p.id,a,'已整理')
  const chapter=await f.chapters.saveChapterTarget(p.id,{title:'论据'})
  const fresh=()=>read().then(cards=>cards.find(c=>c.id===id))
  await f.ideas.fileIdea(p.id,await fresh(),chapter)
  assert.deepEqual(await f.ideas.readIdeaBoard(sibling.id),[])
  await f.ideas.editIdea(p.id,await fresh(),'新的引文','观点')
  const [section]=await f.chapters.readChapters(p.id)
  assert.deepEqual([section.items[0].ideaId,section.items[0].passage],[id,'新的引文'])
  await f.chapters.removeChapterItem(p.id,chapter,section.items[0].itemId,id)
  assert.deepEqual([(await fresh()).board_group,(await fresh()).chapter_id],['未分组',null])
  await f.ideas.fileIdea(p.id,await fresh(),chapter)
  await f.ideas.returnIdea(p.id,await fresh())
  await f.ideas.fileIdea(p.id,await fresh(),chapter)
  await f.ideas.deleteIdea(p.id,await fresh())
  assert.deepEqual((await f.chapters.readChapters(p.id))[0].items,[])
  assert.deepEqual((await read()).map(c=>c.id),[local])
})

test('构思归属跟随文件和目录事务迁移，删除后保留卡片，隔离相似前缀',async t=>{
  const f=fixture()
  t.after(()=>f.close())
  const path=name=>model.getWritingPathIdentity('C:/Writing',name)
  const p=await f.api.getOrCreateWritingProject(path('draft/a.md'))
  const other=await f.api.getOrCreateWritingProject(path('draft2/a.md'))
  for(const scope of ['article','folder']) await f.ideas.createIdea(p,{scope,kind:'灵感',content:scope})
  await f.ideas.createIdea(other,{scope:'folder',kind:'观点',content:'other'})
  const board=()=>f.ideas.readIdeaBoard(p.id)
  await f.api.queueWritingProjectMove(path('draft/a.md'),path('draft/b.md'))
  assert.deepEqual((await board()).map(c=>c.owner_path),['draft/b.md','draft'])
  await f.api.queueWritingProjectMove(path('draft'),path('book'),{folder:true})
  assert.deepEqual((await board()).map(c=>c.owner_path),['book/b.md','book'])
  const chapter=await f.chapters.saveChapterTarget(p.id,{title:'节'})
  await f.ideas.fileIdea(p.id,(await board())[0],chapter)
  await f.api.queueWritingProjectDelete(path('book/b.md'))
  const replacement=await f.api.getOrCreateWritingProject(path('book/c.md'))
  const recovered=await f.ideas.readIdeaBoard(replacement.id)
  assert.deepEqual(recovered.map(c=>[c.owner_path,c.chapter_id,c.article_id]),[['',null,null],['book',null,null]])
  await f.api.queueWritingProjectDelete(path('book'),{folder:true})
  assert.deepEqual((await f.ideas.readIdeaBoard(other.id)).map(c=>[c.content,c.owner_path]),[['article',''],['folder',''],['other','draft2']])
})

test('两个 SQLite 连接提交同一版本只成功一次，归档及排序中途失败完整回滚',async t=>{
  const path=join(tmpdir(),`sixu-idea-${crypto.randomUUID()}.sqlite`)
  const a=fixture(path), b=fixture(path)
  t.after(()=>{b.close();a.close();unlinkSync(path)})
  const p=await a.api.getOrCreateWritingProject(identity)
  const chapter=await a.chapters.saveChapterTarget(p.id,{title:'第一节'})
  for(const content of ['A','B']) await a.ideas.createIdea(p,{scope:'article',kind:'观点',content})
  const original=await a.ideas.readIdeaBoard(p.id)
  const stale=await b.ideas.readIdeaBoard(p.id)
  a.failTransaction(1)
  await assert.rejects(a.ideas.fileIdea(p.id,original[0],chapter))
  await assert.rejects(a.ideas.swapIdeas(p.id,...original))
  assert.deepEqual(await b.ideas.readIdeaBoard(p.id),original)
  assert.deepEqual((await b.chapters.readChapters(p.id))[0].items,[])
  a.failTransaction(-1)
  const results=await Promise.allSettled([a.ideas.fileIdea(p.id,original[0],chapter),b.ideas.fileIdea(p.id,stale[0],chapter)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await a.chapters.readChapters(p.id))[0].items.length,1)
  await assert.rejects(b.ideas.deleteIdea(p.id,stale[0]))
})
test('旧提纲转卡片保留素材来源，文章跨目录后共享卡仍归原目录',async t=>{
  const f=fixture()
  t.after(()=>f.close())
  const path=name=>model.getWritingPathIdentity('C:/Writing',name)
  const owner=await f.api.getOrCreateWritingProject(path('p/a.md'))
  const sibling=await f.api.getOrCreateWritingProject(path('p/b.md'))
  const chapter=await f.chapters.saveChapterTarget(owner.id,{title:'第一节'})
  await f.highlights.addHighlight(1,'Original source',0,8)
  // Historical passage with the same text as a live highlight has no known provenance.
  f.sqlite.prepare('insert into sixu_chapter_items(chapterId,passage) values(?,?)').run(chapter,'Original')
  const [section]=await f.chapters.readChapters(owner.id)
  await f.ideas.moveOutlineItemToPool(owner,chapter,section.items[0])
  await assert.rejects(f.ideas.moveOutlineItemToPool(owner,chapter,section.items[0]))
  assert.deepEqual((await f.ideas.readIdeaBoard(owner.id)).map(c=>[c.content,c.mark_id,c.highlight_id]),[['Original',null,null]])
  f.sqlite.exec("insert into sixu_chapter_items(chapterId,sourceId) values('"+chapter+"','stable-source')")
  const [updated]=await f.chapters.readChapters(owner.id)
  await f.ideas.moveOutlineItemToPool(owner,chapter,updated.items[0])
  assert.equal((await f.ideas.readIdeaBoard(owner.id))[1].mark_id,2)
  await f.ideas.createIdea(owner,{scope:'folder',kind:'问题',content:'共享？'})
  const [shared]=await f.ideas.readIdeaBoard(sibling.id)
  await f.ideas.fileIdea(owner.id,shared,chapter)
  await f.api.moveWritingProject(path('p/a.md'),path('outside/a.md'))
  assert.deepEqual((await f.chapters.readChapters(owner.id))[0].items,[])
  assert.deepEqual((await f.ideas.readIdeaBoard(sibling.id)).map(c=>[c.id,c.chapter_id,c.board_group]),[[shared.id,null,'未分组']])
})

test('高亮入章、退回与再次归档沿用原卡与来源；首次入章逐步失败不留残余', async t => {
  const f = fixture()
  t.after(() => f.close())
  const owner = await f.api.getOrCreateWritingProject(identity)
  const highlight = await f.highlights.addHighlight(1, 'Original source', 0, 8)
  for (const step of [1, 2, 3]) {
    f.failTransaction(step)
    await assert.rejects(f.highlights.addHighlightToChapter(owner.id, null, 1, highlight), /Injected transaction failure/)
    for (const table of ['sixu_chapters', 'sixu_idea_cards', 'sixu_chapter_items']) {
      assert.equal(f.sqlite.prepare(`select count(*) as n from ${table}`).get().n, 0)
    }
    assert.deepEqual((await f.highlights.listHighlights(1)).map(row => row.id), [highlight])
  }
  f.failTransaction(-1)
  await f.highlights.addHighlightToChapter(owner.id, null, 1, highlight)
  const [first] = await f.ideas.readIdeaBoard(owner.id)
  const checkCard = async chapterId => {
    const cards = await f.ideas.readIdeaBoard(owner.id)
    assert.deepEqual(cards.map(card => [card.id, card.mark_id, card.highlight_id, card.kind, card.content, card.chapter_id]),
      [[first.id, 1, highlight, '摘录', 'Original', chapterId]])
    return cards[0]
  }
  const [chapter] = await f.chapters.readChapters(owner.id)
  assert.equal(chapter.items[0].ideaId, first.id)
  await checkCard(chapter.id)
  await f.ideas.returnIdea(owner.id, first)
  const returned = await checkCard(null)
  assert.deepEqual((await f.chapters.readChapters(owner.id))[0].items, [])
  const next = await f.chapters.saveChapterTarget(owner.id, { title: '下一节' })
  await f.ideas.fileIdea(owner.id, returned, next)
  await checkCard(next)
  assert.deepEqual((await f.chapters.readChapters(owner.id)).flatMap(row => row.items.map(item => item.ideaId)), [first.id])
})
test('高亮采用失败可重试，同一文章并发采用只生成一份，跨文章分别保存', async t => {
  const f = fixture()
  t.after(() => f.close())
  const a = await f.api.getOrCreateWritingProject(identity)
  const b = await f.api.getOrCreateWritingProject(article('C:/Writing', 'second.md'))
  const h = await f.highlights.addHighlight(1, 'Original source', 0, 8)
  const adopt = () => f.api.saveArticleHighlightExcerpt(a.id, 1, h)
  f.failTransaction(6) // After the excerpt, origin, offset and article link have been written.
  await assert.rejects(adopt(), /Injected transaction failure/)
  for (const table of ['sixu_excerpt_origins', 'sixu_excerpt_offsets', 'sixu_writing_sources', 'sixu_highlight_excerpts']) {
    assert.equal(f.sqlite.prepare(`select count(*) n from ${table}`).get().n, 0)
  }
  assert.equal(f.sqlite.prepare('select count(*) n from marks').get().n, 2)
  assert.equal(f.sqlite.prepare('select sourceId from marks where id=1').get().sourceId, null)
  f.failTransaction(-1)
  const [first, concurrent] = await Promise.all([adopt(), adopt()])
  assert.equal(concurrent, first)
  assert.equal(await adopt(), first)
  await assert.rejects(f.api.saveArticleHighlightExcerpt(a.id, 2, h))
  const second = await f.api.saveArticleHighlightExcerpt(b.id, 1, h)
  assert.notEqual(first, second)
  for (const [project, expected] of [[a, first], [b, second]]) {
    const rows = await f.api.listArticleExcerptsForSource(project.id, 1)
    assert.deepEqual(rows.map(row => [row.sourceId, row.content, row.excerptOffset]), [[expected, 'Original', 0]])
  }
  assert.equal(f.sqlite.prepare('select count(*) n from marks').get().n, 4)
})

test('原文改动后按上下文重定位；旧位置碰巧命中、同句无法区分或原句消失时不写错误偏移', async t => {
  const f = fixture()
  t.after(() => f.close())
  const text = '甲原句乙'
  const update = f.sqlite.prepare('update marks set content=? where id=1')
  update.run(text)
  const h = await f.highlights.addHighlight(1, text, 1, 3)
  const cases = [
    ['丙原句丁🌱甲原句乙', 7],
    ['甲原句乙甲原句乙', null],
    ['丙原句丁丙原句丁', null],
    ['全文已替换', null],
  ]
  for (const [body, offset] of cases) {
    update.run(body)
    const project = await f.api.getOrCreateWritingProject(article('C:/Writing', body + '.md'))
    const excerpt = await f.api.saveArticleHighlightExcerpt(project.id, 1, h)
    const origin = await f.api.getExcerptOriginal(excerpt)
    assert.deepEqual([origin.id, origin.excerptOffset], [1, offset])
    assert.equal((await f.api.listProjectSources(project.id))[0].content, '原句')
  }
})

test('旧库缺少高亮采用表时仍可打开已有摘录，不自动推断映射', async t => {
  const path = join(tmpdir(), crypto.randomUUID() + '.sqlite')
  t.after(() => unlinkSync(path))
  const before = fixture(path)
  let legacy, project
  try {
    project = await before.api.getOrCreateWritingProject(identity)
    legacy = await before.api.saveArticleExcerpt(project.id, { id: 1 }, 'Original', '旧素材', '')
    before.sqlite.exec(`drop trigger sixu_highlight_excerpt_removed;
      drop trigger sixu_highlight_excerpt_unlink;
      drop trigger sixu_highlight_excerpt_trashed;
      drop table sixu_highlight_excerpts`)
  } finally { before.close() }
  const reopened = fixture(path)
  try {
    const rows = await reopened.api.listArticleExcerptsForSource(project.id, 1)
    assert.deepEqual(rows.map(row => [row.sourceId, row.excerptOffset]), [[legacy, null]])
    assert.equal((await reopened.api.getExcerptOriginal(legacy)).id, 1)
    assert.equal(reopened.sqlite.prepare('select count(*) n from sixu_highlight_excerpts').get().n, 0)
  } finally { reopened.close() }
})
test('旧记录按使用补身份；本文和各级目录按 sourceId 合并，解除本文后仍保留全部目录出处', async t => {
  const f = fixture()
  t.after(() => f.close())
  const root = 'C:/Writing'
  const project = await f.api.getOrCreateWritingProject(article(root, 'notes/deep/a.md'))
  const visible = () => f.api.listVisibleSources({ projectId: project.id })
  const record = () => ({ ...f.sqlite.prepare('select * from marks where id=1').get() })
  f.sqlite.exec("update marks set type='file',url='attachments/old.pdf',tagId=17 where id=1")
  const original = record()
  assert.deepEqual(await visible(), [])
  assert.deepEqual(record(), original)
  assert.equal(original.sourceId, null)
  await f.api.linkCollectionSource(root, 'notes', 1)
  const stable = record().sourceId
  assert.ok(stable)
  for (const path of ['', 'notes/deep', 'notes-extra']) await f.api.linkCollectionSource(root, path, 1)
  await f.api.linkCollectionSource('D:/Other', '', 2)
  await f.api.linkCollectionSource(root, 'notes-extra', 2)
  await f.api.linkSource(project.id, 1)
  assert.deepEqual(record(), { ...original, sourceId: stable })
  const ownership = rows => rows.map(row => [row.sourceId, row.directlyLinked, row.inheritedFrom])
  assert.deepEqual(ownership(await visible()), [[stable, true, ['', 'notes', 'notes/deep']]])
  assert.deepEqual(ownership(await f.api.listVisibleSources({root, path:'notes/deep'})), [[stable, true, ['', 'notes']]])
  await f.api.unlinkSource(project.id, 1)
  assert.deepEqual(ownership(await visible()), [[stable, false, ['', 'notes', 'notes/deep']]])
  await f.api.unlinkCollectionSource(root, 'notes/deep', 1)
  assert.deepEqual(ownership(await f.api.listVisibleSources({root, path:'notes/deep'})), [[stable, false, ['', 'notes']]])
  f.sqlite.exec('update marks set deleted=1 where id=1')
  assert.deepEqual(await visible(), [])
  f.sqlite.exec('update marks set deleted=0 where id=1')
  assert.deepEqual(ownership(await visible()), [[stable, false, ['', 'notes']]])
})

test('同文不同来源各自保留，旧摘录没有偏移仍按原始出处回查，无出处记录不推断关联', async t => {
  const f = fixture()
  t.after(() => f.close())
  const root = 'C:/Writing'
  const project = await f.api.getOrCreateWritingProject(article(root, 'draft/a.md'))
  const excerpt = await f.api.saveArticleExcerpt(project.id, {id:1}, 'Original', '旧资料', '')
  f.sqlite.exec("update marks set content='Original' where id=2")
  await f.api.linkCollectionSource(root, 'draft', 2)
  const rows = await f.api.listVisibleSources({projectId:project.id})
  assert.deepEqual(rows.map(row => [row.sourceId, row.content, row.directlyLinked, row.inheritedFrom]),
    [[excerpt, 'Original', true, []], ['stable-source', 'Original', false, ['draft']]])
  const origin = await f.api.getExcerptOriginal(excerpt)
  assert.deepEqual([origin.id, origin.excerptOffset], [1, null])
  assert.equal(await f.api.getExcerptOriginal('stable-source'), null)
})
