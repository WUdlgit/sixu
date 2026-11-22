'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Folder, LayoutGrid, List, Plus, Search, ArrowUpRight, ChevronRight, ArrowLeft } from 'lucide-react'
import useArticleStore from '@/stores/article'
import useSettingStore from '@/stores/setting'
import { flattenFileTree } from '@/app/core/main/file/file-selection'
import { filterFileTreeByVisibility } from '@/app/core/main/file/file-tree-model'
import { getWritingAssetsFolderName } from '@/lib/writing-assets-path'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { useWritingProject } from '@/hooks/use-writing-project'
import { useArticleCardPreviews, useArticleCardMetadata } from '@/hooks/use-article-card-previews'
import { articleDate } from '@/lib/sixu/article-library-model'
import { useLibraryView } from '@/hooks/use-library-view'
import emitter from '@/lib/emitter'
import { SourceLibrary } from './source-library'
import { WritingPlan, useWritingPlanRows } from './writing-plan'
import { ProjectDesk, type DeskTarget } from './project-desk'
import { ControlText } from '@/app/core/main/mark/control-text'
import { getArticleLibraryRoot } from '@/lib/sixu/article-library-files'
import { linkCollectionSource } from '@/db/writing-projects'
import { getMarkById } from '@/db/marks'
import useChatStore from '@/stores/chat'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import { toast } from 'sonner'
import { ProjectSourceLibrary } from './project-source-library'

/** Folders are projects. Browsing never changes the active editor or conversation. */
export function WorkspaceLibrary() {
  const tab = useWritingWorkspace(state => state.libraryTab)
  const collection = useWritingWorkspace(state => state.collectionPath)
  const articlePath = useArticleStore(state => state.activeFilePath)
  const tree = useArticleStore(state => state.fileTree)
  const loading = useArticleStore(state => state.fileTreeLoading)
  const showCloudFiles = useArticleStore(state => state.showCloudFiles)
  const showAssetsFolders = useArticleStore(state => state.showAssetsFolders)
  const workspacePath = useSettingStore(state => state.workspacePath)
  const assetsPath = useSettingStore(state => state.assetsPath)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [folderLoading, setFolderLoading] = useState(false)
  const [folderRevision, setFolderRevision] = useState(0)
  const [planOpen, setPlanOpen] = useState(false)
  const [sharedRevision, setSharedRevision] = useState(0)
  const [projectSourcesOpen, setProjectSourcesOpen] = useState(false)
  const collectionReady = !collection || Boolean(flattenFileTree(tree).find(item=>item.path===collection)?.item.childrenLoaded)
  const navigation = useLibraryView(`${tab}:${collection}`, !loading && !folderLoading && collectionReady, tree.length)
  const { query, view, sort, limit } = navigation.value
  const setQuery = (query: string) => navigation.update({ query })
  const setView = (view: 'grid' | 'list') => navigation.update({ view })
  const setSort = (sort: 'modified' | 'name') => navigation.update({ sort })
  const setLimit = (limit: number) => navigation.update({ limit })
  const rootRef = useRef(workspacePath)
  const mounted = useRef(true)
  const { data } = useWritingProject()
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    if (rootRef.current !== workspacePath) { rootRef.current = workspacePath; useWritingWorkspace.getState().setCollectionPath('') }
  }, [workspacePath])
  useEffect(() => { setError('') }, [collection, tab])
  useEffect(() => {
    if (!collection) { setFolderLoading(false); return }
    let active = true
    setError('')
    setFolderLoading(true)
    void useArticleStore.getState().loadCollapsibleFiles(collection, { skipRemoteSync: true })
      .then(() => {
        if (active && !flattenFileTree(useArticleStore.getState().fileTree).find(item=>item.path===collection)?.item.childrenLoaded) {
          setError('项目尚未读取成功，请重试或返回上一级。')
        }
      })
      .catch(() => { if (active) setError('项目读取失败，请重试或从文件管理中查看。') })
      .finally(() => { if (active) setFolderLoading(false) })
    return () => { active = false }
  }, [collection, workspacePath, folderRevision])
  const entries = useMemo(() => flattenFileTree(filterFileTreeByVisibility(tree, {
    showCloudFiles, showAssetsFolders, assetsFolderName: getWritingAssetsFolderName(assetsPath),
  })), [tree, showCloudFiles, showAssetsFolders, assetsPath])
  const children = entries.filter(item => (item.path.includes('/') ? item.path.slice(0,item.path.lastIndexOf('/')) : '') === collection)
  const articles = children.filter(item => item.isFile && /\.(md|markdown)$/i.test(item.name))
  const filtered = children.filter(item => item.name && (item.isDirectory || /\.(md|markdown)$/i.test(item.name))
    && item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const metadata = useArticleCardMetadata((collection ? articles : filtered).filter(item => item.isFile && item.isLocale).map(item => item.path))
  const rows = filtered.slice().sort((a,b) => Number(b.isDirectory)-Number(a.isDirectory)
    || (sort === 'modified' ? articleDate(metadata[b.path]?.modifiedAt || b.item.modifiedAt)-articleDate(metadata[a.path]?.modifiedAt || a.item.modifiedAt) : 0)
    || a.name.localeCompare(b.name,'zh-CN'))
  const featured = collection && tab === 'articles' ? articles.slice().sort((a,b) =>
    articleDate(metadata[b.path]?.modifiedAt || b.item.modifiedAt) - articleDate(metadata[a.path]?.modifiedAt || a.item.modifiedAt)
    || a.path.localeCompare(b.path, 'zh-CN'))[0] : undefined
  const previewPaths = rows.slice(0,limit).filter(item => item.isFile && item.isLocale).map(item => item.path)
  if (featured?.isLocale && !previewPaths.includes(featured.path)) previewPaths.push(featured.path)
  const previews = useArticleCardPreviews(previewPaths)
  const planPaths = (collection ? articles : planOpen ? rows : rows.slice(0,limit)).filter(item => item.isFile).map(item => item.path)
  const plan = useWritingPlanRows(workspacePath, tab === 'articles' ? planPaths.sort() : [])
  const featuredPlan = featured && plan.rows?.get(featured.path)
  async function open(path: string, name: string, section: 'draft' | 'overview' = 'draft', target?: DeskTarget) {
    if (busy) return
    const owner = workspacePath
    setBusy(true); setError('')
    try {
      const workspace = useWritingWorkspace.getState
      const sameProject = () => useSettingStore.getState().workspacePath === owner && workspace().collectionPath === collection
      const mark = target?.kind === 'source' ? await getMarkById(target.id) : null
      if (!sameProject() || !mounted.current) return
      if (target?.kind === 'source' && (!mark || mark.deleted || !featuredPlan)) throw new Error('素材已不可用，请刷新项目。')
      if (target?.kind === 'discussion' && useChatStore.getState().loading) throw new Error('讨论正在生成，请稍后再打开。')
      await useArticleStore.getState().setActiveFilePath(path, true, { tabMetadata: { name, isFolder: false }, tabOpenMode: 'pinned' })
      // Opening a different tab can already have unmounted the project page.
      const current = () => sameProject() && useArticleStore.getState().activeFilePath === path
        && (workspace().surface === 'document' || mounted.current)
      if (!current()) {
        if (sameProject() && mounted.current) setError('文章未能打开，请检查当前草稿的保存提示。')
        return
      }
      workspace().setSection(section)
      workspace().setSurface('document')
      if (mark && featuredPlan) workspace().readReference(featuredPlan.projectId, mark)
      if (target?.kind === 'discussion') {
        await useChatStore.getState().switchConversation(target.id)
        if (!current()) return
        if (useChatStore.getState().currentConversationId !== target.id) throw new Error('未能打开这场本文讨论，请重试。')
        usePluginUiStore.getState().setActiveRightView(null)
        workspace().setDiscussionOpen(true)
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '文章暂时无法打开，请重试。'
      if (mounted.current) setError(message)
      else toast.error(message)
    }
    finally { if (mounted.current) setBusy(false) }
  }
  if (tab === 'sources') return <div className="sixu-full-library"><SourceLibrary data={data} initialScope="all"
    onReadAlongside={data ? (mark, findQuote, offset) => {
      let accepted = false
      emitter.emit('sixu-open-reference', { path: articlePath, workspace: workspacePath, mark, findQuote, offset, accept: () => { accepted = true } })
      return accepted
    } : undefined} /></div>
  const count = children.filter(item=>item.isFile && /\.(md|markdown)$/i.test(item.name)).length
  function create() { useWritingWorkspace.getState().requestNewArticle(collection) }
  return <div ref={navigation.anchor} className="sixu-full-library sixu-space-page">
    <header className="sixu-space-heading"><div><nav aria-label="项目位置"><button type="button" onClick={() => useWritingWorkspace.getState().setCollectionPath('')}>我的空间</button>{collection && <><ChevronRight /><span>{collection}</span></>}</nav><p>{count || (collectionReady && !error && !folderLoading && !loading) ? `${count} 篇文章` : null}{!collection ? ' · 文件夹作为创作项目' : ''}</p></div><button type="button" className="sixu-primary-action" onClick={create}><Plus />新建文章</button></header>
    {featured && <ProjectDesk key={JSON.stringify([workspacePath,featured.path,featuredPlan?.projectId])} name={featured.name}
      excerpt={previews[featured.path]?.unavailable ? '正文预览暂不可用，仍可打开文稿。' : previews[featured.path]?.excerpt}
      question={featuredPlan?.resumeQuestion} projectId={featuredPlan?.projectId} busy={busy}
      onOpen={target => void open(featured.path,featured.name,'draft',target)} />}
    {featured && plan.error && <p role="alert">续写便签和本文关联读取失败。<button onClick={plan.retry}>重试</button></p>}
    {collection && articles.length > 0 && <h2 className="sixu-desk-directory">文章目录</h2>}
    <div className="sixu-space-toolbar"><search><label className="sixu-source-search"><Search /><input type="search" aria-label="搜索当前空间" placeholder="搜索当前空间…" value={query} onChange={event => { setQuery(event.target.value); setLimit(60) }} /></label></search><label className="sixu-space-sort"><span className="sr-only">文章排序</span><select aria-label="文章排序" value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="modified">最近修改</option><option value="name">标题排序</option></select></label><div className="sixu-library-views" role="group" aria-label="文章浏览方式"><button type="button" aria-label="文章卡片视图" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid /></button><button type="button" aria-label="文章列表视图" aria-pressed={view === 'list'} onClick={() => setView('list')}><List /></button></div></div>
    {collection && <button type="button" className="sixu-space-back" onClick={() => useWritingWorkspace.getState().setCollectionPath(collection.includes('/') ? collection.slice(0,collection.lastIndexOf('/')) : '')}><ArrowLeft />返回上一级</button>}
    {error && <p role="alert" className="sixu-inline-error">{error}<button type="button" onClick={()=>setFolderRevision(value=>value+1)}>重试读取</button></p>}
    {(loading || folderLoading || (!collectionReady && !error)) && rows.length === 0 ? <p role="status" className="sixu-muted">正在读取内容…</p> : rows.length ? <div className="sixu-article-collection" data-view={view}>{rows.slice(0,limit).map(item => {
      const preview = previews[item.path]
      const resume = plan.rows?.get(item.path)?.resumeQuestion
      const modified = preview?.modifiedAt || item.item.modifiedAt
      return <button type="button" disabled={busy} className="sixu-article-tile" data-folder={item.isDirectory} key={item.path} onClick={() => item.isDirectory ? useWritingWorkspace.getState().setCollectionPath(item.path) : void open(item.path,item.name)}>
        <div className="sixu-card-kind">{item.isDirectory ? <Folder /> : <FileText />}<span>{item.isDirectory ? '创作项目' : '文章'}</span><ArrowUpRight /></div>
        <strong>{item.name.replace(/\.(md|markdown)$/i,'')}</strong>
        <p className="sixu-article-excerpt">{resume ? <><strong className="sixu-resume-label">接着写</strong>{resume}</> : item.isDirectory ? '打开项目，查看其中的文章与草稿。' : preview?.unavailable ? '暂时无法读取预览，仍可尝试打开文章。' : !item.isLocale ? '打开后下载并阅读正文。' : preview ? preview.excerpt || '还没有正文，从第一句话开始。' : '正在读取正文摘录…'}</p>
        <footer><span>{collection ? collection.split('/').pop() : '我的空间'}</span><time dateTime={modified || undefined}>{modified && articleDate(modified) ? new Date(modified).toLocaleDateString() : item.isDirectory ? '项目' : '文稿'}</time></footer>
      </button>
    })}</div> : error ? <p className="sixu-muted">未能确认此项目的内容，不能判断为空。请重试读取或返回上一级。</p> : collection && !query ? <div className="sixu-space-empty"><h2>从哪里开始？</h2>
      <div className="sixu-desk-start"><ControlText trigger={<button type="button">先收一份材料</button>} onSaved={async markId => {
        const root = await getArticleLibraryRoot()
        if (useSettingStore.getState().workspacePath !== workspacePath) throw new Error('工作区已切换')
        await linkCollectionSource(root, collection, markId)
        if (mounted.current && useWritingWorkspace.getState().collectionPath === collection) {
          setSharedRevision(value => value + 1)
          setProjectSourcesOpen(true)
        }
      }} />
      <button type="button" className="sixu-primary-action" onClick={create}>起草第一篇文章</button></div>
      <p>收下的材料会加入这个项目的共享素材。</p></div> : <div className="sixu-space-empty"><FileText /><h2>{query ? '没有匹配的内容' : '从一个想法开始'}</h2><p>{query ? '换个关键词试试，搜索只查找当前空间。' : '创建一篇文章，把这个项目里想说的话写下来。'}</p>{!query && <button type="button" className="sixu-primary-action" onClick={create}><Plus />开始写作</button>}</div>}
    {rows.length > limit && <button type="button" className="sixu-load-more" onClick={() => setLimit(limit+60)}>加载更多 · 已显示 {limit} / {rows.length}</button>}
    <details className="sixu-project-source-section" onToggle={event => setPlanOpen(event.currentTarget.open)}>
      <summary>创作进度<span>查看当前目录中文章的阶段、本文素材与讨论</span></summary>
      {planOpen && <WritingPlan key={JSON.stringify([workspacePath, collection])}
        files={rows.filter(item => item.isFile).map(item => ({path: item.path, name: item.name}))}
        rows={plan.rows} retry={plan.retry} pending={plan.pending || loading || folderLoading || (!collectionReady && !error)} busy={busy}
        onOpen={(path, name) => void open(path, name, 'overview')} />}
    </details>
    <details className="sixu-project-source-section" open={projectSourcesOpen} onToggle={event=>setProjectSourcesOpen(event.currentTarget.open)}><summary>项目共享素材<span>在本目录及子目录的文章中共用参考资料</span></summary>{projectSourcesOpen && <div className="sixu-document-view sixu-project-library-body"><ProjectSourceLibrary key={JSON.stringify([workspacePath,collection])} revision={sharedRevision} path={collection} /></div>}</details>
  </div>
}
