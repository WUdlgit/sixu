import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import { transformSync } from 'esbuild'
import { remapWritingPositions } from '../src/lib/sixu/writing-position.ts'

function findSourceNode(path, predicate) {
  const source = ts.createSourceFile(path, readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let found
  function visit(node) {
    if (found) return
    if (predicate(node)) found = node
    else ts.forEachChild(node, visit)
  }
  visit(source)
  assert.ok(found, `Source node not found in ${path}`)
  return { source, node: found }
}

function evaluate(source, environment, imports = {}) {
  const code = transformSync(`module.exports = ${source}`, {
    loader: 'ts', format: 'cjs', supported: { 'dynamic-import': false },
  }).code
  const compiledModule = { exports: {} }
  new Function('module', 'exports', 'require', ...Object.keys(environment), code)(
    compiledModule, compiledModule.exports,
    name => { assert.ok(name in imports, `Unexpected import ${name}`); return imports[name] },
    ...Object.values(environment),
  )
  return compiledModule.exports
}

const model = evaluate(`(() => { ${transformSync(readFileSync(new URL('../src/lib/sixu/article-context-model.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs' }).code}; return module.exports })()`, {})
const methodNode = findSourceNode('src/stores/article.ts', node => ts.isPropertyAssignment(node) && node.name.getText() === 'syncOpenTabsForPathChange')

function moveFixture(queue) {
  const events = []
  let root = 'C:/Writing'
  const state = {
    openTabs: [{ id: 'article', path: 'notes/a.md', name: 'a.md', kind: 'file' }],
    activeTabId: 'article', activeFilePath: 'notes/a.md', selectedFilePaths: ['notes/a.md'], editorViewStates: {}, pendingFileTabOpenRequest: null,
    async setActiveFilePath(path) { state.activeFilePath = path; events.push(['active', path]) },
  }
  const fn = evaluate(methodNode.node.initializer.getText(methodNode.source), {
    get: () => state,
    set: patch => { Object.assign(state, patch); events.push(['publish', state.openTabs[0]?.path]) },
    getCurrentEditorWorkspaceRoot: async () => root,
    useSettingStore: { getState: () => ({ workspacePath: root }) },
    normalizeWorkspacePath: path => path,
    remapWritingPositions,
    workspaceRootsReferToSameLocation: (a, b) => a.toLowerCase() === b.toLowerCase(),
    pendingArticleSaves: new Map(), pendingVectorCalculation: null,
    isRecordOpenTab: tab => tab.kind === 'record',
    persistEditorState: async () => events.push(['persist']),
    emitter: { emit: (name, event) => { events.push(['event', name]); event.markHandled?.() } },
    updatePersistedEditorNavigation: async () => {},
    reportWritingProjectMoveFailure: (...args) => events.push(['notice', ...args]),
  }, {
    '@/lib/sixu/article-context-model': model,
    '@/db/writing-projects': { queueWritingProjectMove: async (...args) => { events.push(['migration', ...args]); return queue(...args) } },
  })
  return { fn, state, events, changeWorkspace(value) { root = value } }
}

test('重命名必须先等待关联迁移，再发布新路径，保留原标签与文章身份', async () => {
  let release
  const f = moveFixture(() => new Promise(resolve => { release = resolve }))
  const pending = f.fn('notes', 'drafts', false)
  await new Promise(setImmediate)
  assert.equal(f.state.openTabs[0].path, 'notes/a.md')
  assert.ok(!f.events.some(event => event[0] === 'publish'))
  assert.deepEqual(f.events[0].slice(1), [
    { workspaceKey: 'c:/writing', documentPath: 'notes' },
    { workspaceKey: 'c:/writing', documentPath: 'drafts' },
    { folder: true },
  ])
  release({ applied: true, recoverySaved: true })
  await pending
  assert.equal(f.state.openTabs[0].path, 'drafts/a.md')
  assert.equal(f.state.openTabs[0].id, 'article')
  assert.equal(f.state.activeFilePath, 'drafts/a.md')
  assert.ok(f.events.findIndex(event => event[0] === 'migration') < f.events.findIndex(event => event[0] === 'publish'))
})

test('元数据失败不阻止已成功的文件移动；恢复未保存时通知必须明确区分', async () => {
  for (const recoverySaved of [true, false]) {
    const f = moveFixture(async () => ({ applied: false, recoverySaved, error: new Error('Database unavailable') }))
    await f.fn('notes', 'drafts', false)
    assert.equal(f.state.openTabs[0].path, 'drafts/a.md')
    assert.equal(f.events.find(event => event[0] === 'notice')[1], recoverySaved)
  }
  const f = moveFixture(async () => { throw new Error('Storage unavailable') })
  await f.fn('notes', 'drafts', false)
  assert.equal(f.state.openTabs[0].path, 'drafts/a.md')
  assert.equal(f.events.find(event => event[0] === 'notice')[1], false)
})

test('迁移等待期间切换工作区，不把旧工作区的标签发布到新工作区', async () => {
  let release
  const f = moveFixture(() => new Promise(resolve => { release = resolve }))
  const pending = f.fn('notes', 'drafts', false)
  await new Promise(setImmediate)
  f.changeWorkspace('C:/Other')
  release({ applied: true, recoverySaved: true })
  await pending
  assert.ok(!f.events.some(event => event[0] === 'publish'))
  assert.equal(f.events[0][1].workspaceKey, 'c:/writing')
})

const deletionLoop = findSourceNode('src/app/core/main/file/use-file-deletion.ts', node => ts.isForOfStatement(node) && node.expression.getText() === 'entries')

function deleteFixture({ filesystemFails = false, metadataResult = { applied: true, recoverySaved: true }, directory = false } = {}) {
  const events = []
  const entry = { path: directory ? 'notes' : 'notes/a.md', isDirectory: directory }
  const state = { vectorIndexedFiles: new Map(), removeLocalEntry(path) { events.push(['remove', path]) } }
  const fn = evaluate(`async () => {
    let completed = 0, queued = 0, remoteFailed = false
    const failedEntries = [], deletedPaths = []
    ${deletionLoop.node.getText(deletionLoop.source)}
    return { completed, queued, remoteFailed, failedEntries, deletedPaths }
  }`, {
    entries: [entry], hasRemote: false, nativeCloudFolder: false, platform: 'local', workspaceRoot: 'C:/Writing',
    assertContext: async () => {},
    runEditorPathWriteTransaction: async (_, action) => action(),
    moveEntryToSystemTrash: async path => { events.push(['filesystem', path]); if (filesystemFails) throw new Error('File busy') },
    useArticleStore: { getState: () => state, setState: patch => Object.assign(state, patch) },
    affectedPaths: new Set(),
    activeEditorPathIsAffected: () => false, markEditorPathMutation() {}, deleteVectorDocumentsByPaths: async () => {},
    useFileDeletionStore: { getState: () => ({ advance() { events.push(['progress']) } }) },
    toast: value => events.push(['notice', value]),
    console: { warn() {}, error() {} },
  }, {
    '@/lib/sixu/article-context-model': model,
    '@/db/writing-projects': { queueWritingProjectDelete: async (...args) => { events.push(['metadata', ...args]); return metadataResult } },
  })
  return { fn, events }
}

test('磁盘删除失败不清理项目关联；删除成功后才按捕获的工作区清理', async () => {
  const failed = deleteFixture({ filesystemFails: true })
  const failure = await failed.fn()
  assert.equal(failure.completed, 0)
  assert.equal(failure.failedEntries.length, 1)
  assert.ok(!failed.events.some(event => event[0] === 'metadata'))
  assert.ok(!failed.events.some(event => event[0] === 'remove'))
  for (const directory of [false, true]) {
    const f = deleteFixture({ directory })
    const result = await f.fn()
    assert.equal(result.completed, 1)
    assert.deepEqual(f.events.filter(event => ['filesystem', 'metadata', 'remove'].includes(event[0])).map(event => event[0]), ['filesystem', 'metadata', 'remove'])
    assert.deepEqual(f.events.find(event => event[0] === 'metadata').slice(1), [
      { workspaceKey: 'c:/writing', documentPath: directory ? 'notes' : 'notes/a.md' }, { folder: directory },
    ])
  }
})

test('删除后关联清理失败仍准确报告文件删除成功，恢复记录未保存有显式警告', async () => {
  for (const recoverySaved of [false, true]) {
    const f = deleteFixture({ metadataResult: { applied: false, recoverySaved, error: new Error('Metadata unavailable') } })
    const result = await f.fn()
    assert.equal(result.completed, 1)
    assert.deepEqual(result.failedEntries, [])
    const notice = f.events.find(event => event[0] === 'notice')[1]
    assert.equal(notice.title, '文章关联待清理')
    assert.match(notice.description, recoverySaved ? /恢复记录已保存/ : /恢复记录未能保存/)
    assert.ok(f.events.some(event => event[0] === 'remove'))
  }
})

const newArticleNode = findSourceNode('src/stores/article.ts', node => ts.isPropertyAssignment(node) && node.name.getText() === 'newFile')
function creationFixture(tree = [], path = '') {
  let sidebar
  const workspace = {surface:'library',toolDrawer:null,section:'overview',discussionOpen:true,setDiscussionOpen(value){this.discussionOpen=value},setSurface(value){this.surface=value},setSection(value){this.section=value},openToolDrawer(tool){this.toolDrawer=tool}}
  const storage = {getItem:()=>null,setItem(){}}
  const sidebarCode=transformSync(readFileSync(new URL('../src/stores/sidebar.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'}).code
  const mocks={
    zustand:{create:initialize=>(sidebar=initialize(update=>Object.assign(sidebar,typeof update==='function'?update(sidebar):update),()=>sidebar))},
    './writing-workspace':{useWritingWorkspace:{getState:()=>workspace}},
    '@tauri-apps/plugin-store':{},
  }
  const testModule={exports:{}}
  new Function('require','module','exports','window','localStorage',sidebarCode)(name=>mocks[name],testModule,testModule.exports,{},storage)
  Object.assign(sidebar,{leftSidebarVisible:false,leftSidebarTab:'notes',workspaceMode:'conversation'})
  const state={fileTree:tree,activeFilePath:path,collapsibleList:[]}
  const create=evaluate(newArticleNode.node.initializer.getText(newArticleNode.source),{
    get:()=>state,set:update=>Object.assign(state,update),cloneDeep:structuredClone,
    getCurrentFolder:(path,tree)=>tree.find(item=>item.name===path),
  },{'./sidebar':{useSidebarStore:{getState:()=>sidebar}}})
  return {create,state,sidebar,workspace}
}

test('新建文章从素材库或收起导航进入按需文件抽屉命名，不覆盖主视图表面',async()=>{
  const {create,state,sidebar,workspace}=creationFixture()
  await create()
  assert.equal(workspace.surface,'library')
  assert.equal(workspace.toolDrawer,'files')
  assert.equal(workspace.section,'draft')
  assert.equal(sidebar.leftSidebarTab,'files')
  assert.equal(workspace.discussionOpen,false)
  assert.equal(sidebar.articleCreationRequest,1)
  assert.equal(state.fileTree.length,1)
  assert.equal(state.fileTree[0].isEditing,true)
  assert.equal(state.fileTree[0].name,'')
})

test('重复点击重新打开文件抽屉命名项且不重复添加；并发点击同样只保留一项',async()=>{
  const {create,state,sidebar,workspace}=creationFixture()
  await create()
  workspace.surface='document';workspace.toolDrawer=null
  await Promise.all([create(),create()])
  assert.equal(workspace.surface,'document')
  assert.equal(workspace.toolDrawer,'files')
  assert.equal(sidebar.articleCreationRequest,3)
  assert.equal(state.fileTree.length,1)
})

test('当前目录已有未完成命名时，先展开目录再复用命名项',async()=>{
  const folder={name:'notes',isDirectory:true,children:[{name:'',isFile:true,isEditing:true}]}
  const {create,state}=creationFixture([folder],'notes/a.md')
  await create()
  assert.deepEqual(state.collapsibleList,['notes'])
  assert.equal(state.fileTree[0].children.length,1)
})

test('旧活动路径父目录不在树中时，仍提供根目录命名项',async()=>{
  const {create,state}=creationFixture([],'missing/a.md')
  await create()
  assert.equal(state.fileTree.length,1)
  assert.equal(state.fileTree[0].isEditing,true)
})
