import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { transformSync } from 'esbuild'
import { resolveWorkspacePanels } from '../src/lib/sixu/workspace-layout.ts'

function load(file, mocks) {
  const code=transformSync(readFileSync(new URL(`../${file}`,import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic'}).code
  const testModule={exports:{}}
  new Function('require','module','exports',code)(name=>{if(!(name in mocks))throw Error(`Unexpected dependency: ${name}`);return mocks[name]},testModule,testModule.exports)
  return testModule.exports
}
const jsx=(type,props)=>({type,props})
const react={useEffect(){},useRef:current=>({current}),useState:initial=>[initial,()=>{}]}
const runtime={jsx,jsxs:jsx}
function elements(node) {return Array.isArray(node)?node.flatMap(elements):node&&typeof node==='object'?[node,...elements(node.props?.children)]:[]}

test('所有视图保留同一编辑器与聊天组件，只改变可见性',()=>{
  const sidebar={leftSidebarVisible:true}
  const workspace={surface:'document',discussionOpen:true,libraryTab:'articles'}
  const store=selector=>selector(sidebar)
  store.getState=()=>sidebar
  let render
  load('src/app/core/main/page.tsx',{
    react,'react/jsx-runtime':runtime,'next/dynamic':{__esModule:true,default:factory=>{render=factory;return factory}},
    '@tauri-apps/plugin-store':{},'./left-sidebar':{LeftSidebar:'LeftSidebar'},'./editor/editor-layout':{EditorLayout:'EditorLayout'},
    '@/components/plugins/plugin-right-sidebar':{PluginRightSidebar:'PluginRightSidebar'},
    '@/components/sixu/unsaved-close-guard':{UnsavedCloseGuard:'UnsavedCloseGuard'},'@/components/sixu/global-search':{GlobalSearch:'GlobalSearch'},'@/components/sixu/new-article-dialog':{NewArticleDialog:'NewArticleDialog'},'@/components/sixu/workspace-library':{WorkspaceLibrary:'WorkspaceLibrary'},'@/components/sixu/workspace-header':{WorkspaceHeader:'WorkspaceHeader'},'@/components/sixu/document-workspace':{DocumentWorkspace:'DocumentWorkspace'},
    '@/components/sixu/tools-drawer':{ToolsDrawer:'ToolsDrawer'},'@/components/sixu/workspace-file-runtime':{WorkspaceFileRuntime:'WorkspaceFileRuntime'},
    '@/stores/sidebar':{useSidebarStore:store},'@/hooks/use-workspace-panels':{useWorkspacePanels:()=>resolveWorkspacePanels(true,workspace)},
    '@/stores/writing-workspace':{useWritingWorkspace:select=>select(workspace)},'@/stores/article':{__esModule:true,default:selector=>selector({openTabs:[{id:'draft',kind:'file',path:'article.md'}],activeTabId:'draft'})},
    '@/hooks/use-workspace-widths':{useWorkspaceWidths:()=>({sidebar:280,discussion:380,sidebarMin:224,sidebarMax:480,discussionMin:300,discussionMax:640})}, '@/components/sixu/workspace-resize-handle':{WorkspaceResizeHandle:'WorkspaceResizeHandle'},
    '@/lib/editor-windows':{},'./main-status-bar':{DocumentEditorTools:'DocumentEditorTools'},'./workspace.css':{},
  })
  return render().then(Page=>{
    for(const [surface, discussionOpen] of [['document',true],['chat',false],['document',false],['library',false]]) {
      Object.assign(workspace,{surface,discussionOpen})
      const nodes=elements(Page())
      const document = nodes.find(node=>node.type==='DocumentWorkspace')
      assert.equal(elements(document).filter(node=>node.type==='DocumentEditorTools').length,1)
      assert.equal(nodes.filter(node=>node.type==='DocumentEditorTools').length,1)
      assert.equal(nodes.filter(node=>node.type==='EditorLayout').length,1)
      assert.equal(nodes.filter(node=>node.type==='PluginRightSidebar').length,1)
      assert.equal(nodes.find(node=>node.props?.className==='sixu-document-panel').props.hidden,surface==='chat')
      assert.equal(nodes.find(node=>node.props?.className==='sixu-discussion-panel').props.hidden,surface!=='chat'&&!discussionOpen)
    }
  })
})

test('左下角菜单直接打开已有模型、同步、备份、工作区与外观设置',()=>{
  const calls=[],ui=new Proxy({},{get:(_,name)=>name})
  const {WorkspaceMenu}=load('src/components/sixu/workspace-menu.tsx',{
    'react/jsx-runtime':runtime,'lucide-react':ui,'@/components/ui/dropdown-menu':ui,
    '@/stores/settings-dialog':{useSettingsDialogStore:selector=>selector({openSettings:section=>calls.push(section)})},
    '@/stores/setting':{__esModule:true,default:selector=>selector({workspacePath:''})},
    '@/app/core/main/file/file-footer':{FileFooter:'FileFooter'}, '@/app/core/main/unified-sync-status':{UnifiedSyncStatus:'UnifiedSyncStatus'},
    '@/hooks/use-workspace-display-name':{useWorkspaceDisplayName:()=>()=> '默认工作区'},
  })
  const menu = WorkspaceMenu()
  const settings = elements(menu).find(node=>node.type==='DropdownMenu')
  for (const control of ['FileFooter','UnifiedSyncStatus']) {
    assert.equal(elements(menu).filter(node=>node.type===control).length,1)
    assert.equal(elements(settings).some(node=>node.type===control),false)
  }
  for(const item of elements(settings).filter(node=>node.type==='DropdownMenuItem')) item.props.onSelect()
  assert.deepEqual(calls,['ai','file','sync','backup','editor','general'])
})

test('页面导航一次点击按当前展开状态切换，不改变页面模式',()=>{
  for(const leftVisible of [true,false]) {
    const sidebar={workspaceMode:'focus',leftSidebarVisible:leftVisible,setWorkspaceMode(mode){this.workspaceMode=mode},async toggleLeftSidebar(){this.leftSidebarVisible=!this.leftSidebarVisible}}
    const select=selector=>selector(sidebar);select.getState=()=>sidebar
    const icons=new Proxy({},{get:(_,name)=>name})
    const {WorkspaceHeader}=load('src/components/sixu/workspace-header.tsx',{
      './article-save-status':{ArticleSaveStatus:'ArticleSaveStatus'},'./article-revision-history':{ArticleRevisionHistory:'ArticleRevisionHistory'},'react/jsx-runtime':runtime,'lucide-react':icons,'next-themes':{useTheme:()=>({resolvedTheme:'light',setTheme(){}})},
      '@/stores/sidebar':{useSidebarStore:select},'@/hooks/use-workspace-panels':{useWorkspacePanels:()=>({left:false,center:true,right:false})},
      '@/lib/plugins/ui-registry':{},'@/stores/article':{__esModule:true,default:selector=>selector({openTabs:[],activeTabId:''})},'@/stores/writing-workspace':{useWritingWorkspace:select=>select({surface:'document',discussionOpen:false})},
    })
    elements(WorkspaceHeader()).find(node=>node.props?.['aria-label']===(leftVisible?'收起导航':'打开导航')).props.onClick()
    assert.equal(sidebar.workspaceMode,'focus')
    assert.equal(sidebar.leftSidebarVisible,!leftVisible)
  }
})

test('新工作台启动不能被旧版隐藏编辑器偏好变成纯聊天界面',async()=>{
  for (const surface of ['library','chat']) {
  const workspace={surface,discussionOpen:false}
  let sidebar
  const code=transformSync(readFileSync(new URL('../src/stores/sidebar.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'}).code
  const values={leftSidebarVisible:true,centerPanelVisible:false,rightSidebarVisible:true,leftSidebarTab:'files'}
  const storage={getItem:()=>null,setItem(){}}
  const mocks={'./writing-workspace':{useWritingWorkspace:{getState:()=>workspace}},zustand:{create:initialize=>(sidebar=initialize(update=>Object.assign(sidebar,typeof update==='function'?update(sidebar):update),()=>sidebar))},'@tauri-apps/plugin-store':{Store:{load:async()=>({get:async key=>values[key],set:async()=>{},save:async()=>{}})}}}
  const testModule={exports:{}}
  new Function('require','module','exports','window','localStorage',code)(name=>mocks[name],testModule,testModule.exports,{},storage)
  await sidebar.initSidebarState()
  assert.deepEqual(workspace,{surface,discussionOpen:false})
  assert.equal(sidebar.leftSidebarVisible,true)
  }
})

function navigationFixture() {
  const calls=[]
  const sidebar={leftSidebarTab:'files',workspaceMode:'focus',leftSidebarVisible:false,
    setWorkspaceMode(mode){sidebar.workspaceMode=mode;calls.push(['mode',mode])},
    async toggleLeftSidebar(){sidebar.leftSidebarVisible=!sidebar.leftSidebarVisible},
    async setLeftSidebarTab(tab){sidebar.leftSidebarTab=tab;calls.push(['tab',tab])},
    async showCenterPanel(){calls.push(['show-editor'])},async requestSidebarSearchFocus(){calls.push(['search'])}}
  const workspace={surface:'document',toolDrawer:null,libraryTab:'articles',collectionPath:'',requestNewArticle(folder){calls.push(['new-dialog',folder])},setCollectionPath(path){workspace.collectionPath=path;workspace.surface='library';workspace.libraryTab='articles'},setSurface(surface){workspace.surface=surface},setLibraryTab(tab){workspace.libraryTab=tab;workspace.surface='library'},openToolDrawer(tool){workspace.toolDrawer=tool;calls.push(['drawer',tool])},closeToolDrawer(){workspace.toolDrawer=null;calls.push(['drawer-close'])},section:'draft',historyOpen:false,setSection(section){workspace.section=section},setHistoryOpen(open){workspace.historyOpen=open}}
  const useSidebar=selector=>selector?selector(sidebar):sidebar;useSidebar.getState=()=>sidebar
  const useWriting=selector=>selector(workspace);useWriting.getState=()=>workspace
  const ui=new Proxy({},{get:(_,name)=>name})
  const pluginState={initialized:true,deviceSettings:{},installed:[],currentWorkspaceId:null,workspaceStates:{}}
  const setting=selector=>selector({outlinePlacement:'sidebar',assetsPath:''})
  const article=select=>select({fileTree:[]});article.getState=()=>({newFile(){calls.push(['new-file'])}})
  const {LeftSidebar}=load('src/app/core/main/left-sidebar.tsx',{
    '@/lib/writing-assets-path':{getWritingAssetsFolderName:()=> 'assets'},'@/stores/chat':{__esModule:true,default:select=>select({conversations:[],currentConversationId:null,loading:false})},'@/lib/emitter':{__esModule:true,default:{emit(){}}},react,'react/jsx-runtime':runtime,'lucide-react':ui,'@/components/ui/dropdown-menu':ui,
    '@/lib/plugins/display-preferences':{},'@/lib/plugins/localization':{usePluginLocalization(){}},
    'next-intl':{useLocale:()=> 'zh',useTranslations:()=>key=>key},
    '@/stores/sidebar':{useSidebarStore:useSidebar},
    '@/components/sixu/capture-tools':{CaptureTools:'CaptureTools'},'@/components/sixu/workspace-menu':{WorkspaceMenu:'WorkspaceMenu'},
    '@/stores/writing-workspace':{useWritingWorkspace:useWriting},'@/stores/article':{__esModule:true,default:article},
    '@/components/plugins/plugin-icon':{},
    '@/lib/plugins/internal-types':{},'@/stores/plugins':{usePluginStore:selector=>selector(pluginState)},'@/app/core/setting/plugins/plugin-display':{},
    '@/stores/setting':{__esModule:true,default:setting,useSettingsHydrationStore:selector=>selector({status:'ready'})},
  })
  const {ToolsDrawer}=load('src/components/sixu/tools-drawer.tsx',{
    'react/jsx-runtime':runtime,'lucide-react':ui,'next-intl':{useLocale:()=> 'zh',useTranslations:()=>key=>key},
    '@/components/ui/sheet':ui,'@/components/ui/empty':ui,'@/components/plugins/plugin-view-surface':ui,
    '@/app/core/setting/plugins/plugin-display':{},'@/lib/plugins/display-preferences':{},'@/lib/plugins/internal-types':{},
    '@/lib/plugins/localization':{usePluginLocalization(){}},'@/stores/plugins':{usePluginStore:selector=>selector(pluginState)},
    '@/stores/editor-outline':{useEditorOutlineStore:selector=>selector({active:null})},
    '@/stores/sidebar':{useSidebarStore:useSidebar,isBuiltInLeftSidebarTab:tab=>['files','notes','canvases','outline'].includes(tab)},
    '@/stores/setting':{__esModule:true,default:setting},'@/stores/writing-workspace':{useWritingWorkspace:useWriting},
    '@/app/core/main/file':{FileSidebar:'FileSidebar'},'@/app/core/main/file/file-actions':{FileActions:'FileActions'},
    '@/app/core/main/canvas/canvas-sidebar':{CanvasSidebar:'CanvasSidebar',CanvasActions:'CanvasActions'},
    '@/app/core/main/editor/markdown/outline':{Outline:'Outline'},'@/app/core/main/sidebar-search':{SidebarSearch:'SidebarSearch'},
  })
  return {
    render:collapsed=>LeftSidebar({collapsed}),
    renderDrawer:()=>{const el=ToolsDrawer();return el&&typeof el.type==='function'?el.type(el.props):el},
    sidebar,workspace,calls,
  }
}

test('收起和展开主侧栏都保持单层结构，不常驻挂载隐藏文件/素材/画布树',()=>{
  const {render,renderDrawer}=navigationFixture()
  for(const collapsed of [false,true]) {
    const nodes=elements(render(collapsed))
    assert.equal(nodes.some(node=>node.props?.className==='sixu-sidebar-browser'),false)
    assert.ok(nodes.some(node=>node.props?.['aria-label']==='功能导航'))
    assert.equal(nodes.filter(node=>node.type==='FileSidebar').length,0)
    assert.equal(nodes.filter(node=>node.type==='WorkspaceMenu').length,1)
    const controls=nodes.filter(node=>node.props?.className?.includes('sixu-rail-button'))
    assert.equal(controls.length,5)
    assert.ok(controls.every(node=>node.props['aria-label']&&node.props.title))
  }
  assert.equal(renderDrawer(),null)
})

test('点击文件管理打开按需工具抽屉，不切走当前写作表面；关闭即卸载',()=>{
  const {render,renderDrawer,sidebar,workspace,calls}=navigationFixture()
  elements(render(true)).find(node=>node.type==='DropdownMenuItem'&&node.props.children?.includes('文件管理')).props.onSelect()
  assert.equal(workspace.surface,'document')
  assert.equal(workspace.toolDrawer,'files')
  assert.equal(sidebar.leftSidebarTab,'files')
  assert.deepEqual(calls,[['tab','files'],['drawer','files']])
  const drawerNodes=elements(renderDrawer())
  assert.equal(drawerNodes.filter(node=>node.type==='FileSidebar').length,1)
  drawerNodes.find(node=>node.type==='Sheet').props.onOpenChange(false)
  assert.equal(workspace.toolDrawer,null)
  assert.equal(renderDrawer(),null)
})

test('一级导航只展示新建、素材库、讨论和空间，画布通过按需工具抽屉打开',()=>{
  const {render,renderDrawer,sidebar,workspace,calls}=navigationFixture()
  const nodes=elements(render(false))
  assert.deepEqual(nodes.filter(node=>node.props?.className?.includes('sixu-rail-button')).map(node=>node.props['aria-label']),['新建文章','素材库','与 AI 讨论','我的空间','更多工具'])
  const canvas=nodes.find(node=>node.type==='DropdownMenuItem'&&node.props.children?.includes('画布'))
  assert.ok(canvas)
  canvas.props.onSelect()
  assert.equal(sidebar.leftSidebarTab,'canvases')
  assert.equal(workspace.toolDrawer,'canvases')
  assert.ok(calls.some(call=>call[0]==='drawer'&&call[1]==='canvases'))
  const drawerNodes=elements(renderDrawer())
  assert.equal(drawerNodes.filter(node=>node.type==='CanvasSidebar').length,1)
})

test('切换表面时采集控件保持挂载，不丢失快捷键',()=>{
  const {render,workspace}=navigationFixture()
  for(const surface of ['library','document']) {
    workspace.surface=surface
    const nodes=elements(render(false))
    assert.equal(nodes.filter(node=>node.type==='CaptureTools').length,1)
    assert.equal(nodes.find(node=>node.props?.children?.type==='CaptureTools').props.hidden,false)
  }
  workspace.surface='chat'
  assert.equal(elements(render(false)).find(node=>node.props?.children?.type==='CaptureTools').props.hidden,true)
})

test('无工具抽屉时搜索请求唤起统一搜索，抽屉打开时聚焦抽屉搜索',async()=>{
  let sidebar
  const workspace={surface:'document',toolDrawer:null,searchOpen:false,setSearchOpen(open){workspace.searchOpen=open},openToolDrawer(tool){workspace.toolDrawer=tool}}
  const storage={getItem:()=>null,setItem(){}}
  const code=transformSync(readFileSync(new URL('../src/stores/sidebar.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'}).code
  const mocks={'./writing-workspace':{useWritingWorkspace:{getState:()=>workspace}},zustand:{create:initialize=>(sidebar=initialize(update=>Object.assign(sidebar,typeof update==='function'?update(sidebar):update),()=>sidebar))},'@tauri-apps/plugin-store':{Store:{load:async()=>({get:async()=>null,set:async()=>{},save:async()=>{}})}}}
  const mod={exports:{}}
  new Function('require','module','exports','window','localStorage',code)(name=>mocks[name],mod,mod.exports,{},storage)
  await sidebar.requestSidebarSearchFocus()
  assert.equal(workspace.searchOpen,true)
  assert.equal(sidebar.sidebarSearchFocusRequest,0)
  workspace.searchOpen=false
  workspace.toolDrawer='files'
  await sidebar.requestSidebarSearchFocus()
  assert.equal(workspace.searchOpen,false)
  assert.equal(sidebar.sidebarSearchFocusRequest,1)
})

function settingsNavigationFixture(initialSection='general') {
  let cursor=0
  const state=[]
  const settings={activeSection:initialSection,setActiveSection(section){settings.activeSection=section}}
  const hooks={useMemo:fn=>fn(),useEffect(){},useState(initial){
    const index=cursor++
    if (!(index in state)) state[index]=typeof initial==='function'?initial():initial
    return [state[index],value=>{state[index]=typeof value==='function'?value(state[index]):value}]
  }}
  const ui=new Proxy({},{get:(_,name)=>name})
  const policy=load('src/lib/sixu/settings-navigation.ts',{})
  const {SettingTab}=load('src/app/core/setting/components/setting-tab.tsx',{
    react:hooks,'react/jsx-runtime':runtime,'lucide-react':ui,
    '../config':{__esModule:true,default:[{group:'basic'},...['general','editor','ai','file','backup','sync','mcp','skills','plugins','canvas'].map(anchor=>({anchor}))]},
    'next-intl':{useTranslations:()=>key=>key,useLocale:()=> 'zh',useMessages:()=>({settings:{mcp:{description:'server tools'}}})},
    '@/stores/update':{__esModule:true,default:()=>({hasUpdate:false})},
    '@/components/ui/badge':ui,'@/components/ui/empty':ui,'@/components/ui/input-group':ui,'@/components/ui/tabs':ui,'@/components/ui/button':ui,
    '@/lib/plugins/display-preferences':{},'zustand/react/shallow':{useShallow:fn=>fn},
    '@/stores/plugins':{usePluginStore:selector=>selector({installed:[]})},'@/lib/plugins/localization':{usePluginLocalization(){}},
    '../plugins/plugin-display':{},'@/stores/settings-dialog':{useSettingsDialogStore:selector=>selector(settings)},
    '@/lib/sixu/settings-navigation':policy,
  })
  return {render(){cursor=0;return elements(SettingTab())},settings}
}

test('默认设置保持精简；搜索仍能找到并进入高级能力',()=>{
  const fixture=settingsNavigationFixture()
  let nodes=fixture.render()
  assert.deepEqual(nodes.filter(node=>node.type==='TabsTrigger').map(node=>node.props.value),['general','editor','ai','file','backup','sync'])
  nodes.find(node=>node.type==='InputGroupInput').props.onChange({target:{value:'server tools'}})
  nodes=fixture.render()
  assert.deepEqual(nodes.filter(node=>node.type==='TabsTrigger').map(node=>node.props.value),['mcp'])
})

test('直接进入高级设置能看见选中项；收起后返回常用设置',()=>{
  const fixture=settingsNavigationFixture('mcp')
  let nodes=fixture.render()
  assert.ok(nodes.some(node=>node.type==='TabsTrigger'&&node.props.value==='mcp'))
  nodes.find(node=>node.type==='Button'&&node.props['aria-expanded']===true).props.onClick()
  nodes=fixture.render()
  assert.equal(fixture.settings.activeSection,'general')
  assert.ok(!nodes.some(node=>node.type==='TabsTrigger'&&node.props.value==='mcp'))
})

test('删除旧首页后，新建快捷键只在活动空白页注册并能释放',async()=>{
  const oldWindow=globalThis.window
  const listeners=new Set(),cleanups=[],calls=[]
  globalThis.window={addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)}
  try {
    const article=selector=>selector({openTabs:[]})
    article.getState=()=>({newFile(){calls.push('new')}})
    const ui=new Proxy({},{get:(_,name)=>name})
    const {WritingWelcome}=load('src/components/sixu/writing-welcome.tsx',{
      react:{useEffect:fn=>{const cleanup=fn();if(cleanup)cleanups.push(cleanup)}},'react/jsx-runtime':runtime,'lucide-react':ui,'@/components/ui/button':ui,
      '@/stores/article':{__esModule:true,default:article},'@/stores/writing-workspace':{useWritingWorkspace:{getState:()=>({requestNewArticle(){calls.push('new-dialog')}})}},'./writing-home':{WritingHome:'WritingHome'}, '@/app/core/main/mark/control-text':{ControlText:'ControlText'},
      '@/stores/sidebar':{useSidebarStore:{getState:()=>({async setLeftSidebarTab(tab){calls.push(tab)}})}},
    })
    WritingWelcome({enableShortcuts:false})
    assert.equal(listeners.size,0)
    WritingWelcome({enableShortcuts:true})
    assert.equal(listeners.size,1)
    const handler=[...listeners][0]
    let prevented=0
    handler({ctrlKey:true,key:'N',preventDefault(){prevented++}})
    await Promise.resolve()
    assert.deepEqual(calls,['new-dialog'])
    assert.equal(prevented,1)
    handler({ctrlKey:true,key:'n',repeat:true})
    assert.deepEqual(calls,['new-dialog'])
    cleanups.forEach(fn=>fn())
    assert.equal(listeners.size,0)
  } finally {globalThis.window=oldWindow}
})

test('Eden 页面独立占满主区，讨论只在手动打开时并排；旧面板偏好不再挤占素材库',()=>{
  const sidebar={leftSidebarVisible:true,centerPanelVisible:false,rightSidebarVisible:true,workspaceMode:'split'}
  const workspace={surface:'library',discussionOpen:false}
  const useWriting=selector=>selector(workspace)
  const {useWorkspacePanels: readPanels}=load('src/hooks/use-workspace-panels.ts',{
    '@/stores/article':{__esModule:true,default:select=>select({openTabs:[{id:'a',kind:'file',path:'a.md'}],activeTabId:'a'})},
    '@/stores/chat':{__esModule:true,default:select=>select({chats:[{id:1}]})},
    '@/stores/sidebar':{useSidebarStore:select=>select(sidebar)},
    '@/lib/plugins/ui-registry':{usePluginUiStore:select=>select({activeRightView:null})},
    '@/lib/sixu/workspace-layout':{resolveWorkspacePanels},
    '@/stores/writing-workspace':{useWritingWorkspace:useWriting},
  })
  for(const surface of ['library','document']) {
    workspace.surface=surface
    assert.deepEqual(readPanels(),{left:true,center:true,right:false})
    workspace.discussionOpen=true
    assert.deepEqual(readPanels(),{left:true,center:true,right:true})
    workspace.discussionOpen=false
  }
  workspace.surface='chat'
  assert.deepEqual(readPanels(),{left:true,center:false,right:true})
  sidebar.leftSidebarVisible=false
  assert.deepEqual(readPanels(),{left:false,center:false,right:true})
})

test('从摘录定位原文，拆解和访谈只准备带来源的讨论输入', () => {
  const events = []
  const { ReferenceReader } = load('src/components/sixu/reference-reader.tsx', {
    '@/db/source-highlights': {}, '@/lib/sixu/text-anchor': {},
    '@/hooks/use-chapters': { useChapters: () => ({ rows: [] }) },
    react: { ...react, useMemo: fn => fn() }, 'react/jsx-runtime': runtime,
    '@/db/writing-projects': {}, '@tauri-apps/plugin-clipboard-manager': {},
    '@/stores/sidebar': { useSidebarStore: { getState: () => ({ setWorkspaceMode() {} }) } },
    '@/lib/plugins/ui-registry': { usePluginUiStore: { getState: () => ({ setActiveRightView() {} }) } },
    '@/lib/emitter': { __esModule: true, default: { emit: (...args) => events.push(args) } },
    '@/components/ui/button': { Button: 'button' },
    './source-library': { sourceTitle: () => '材料标题', sourceUrl: () => 'https://example.test/' },
  })
  const mark = { id: 1, content: '前文 原句 中段 原句 后文' }
  const render = findQuote => elements(ReferenceReader({ projectId: 'proj', mark, sources: [mark], findQuote }))
  const nodes = render('原句')
  assert.equal(nodes.find(n => n.type === 'mark').props.children, '原句')
  assert.ok(nodes.some(n => n.props.children === '下一处'))
  assert.equal(render('失效').some(n => n.type === 'mark'), false)
  for (const label of ['拆解结构', '围绕素材访谈']) nodes.find(n => n.props.children === label).props.onClick()
  assert.deepEqual(events.map(e => e[0]), ['sixu-writing-prompt', 'sixu-writing-prompt'])
  assert.match(events[0][1], /开头、论证顺序和结尾/)
  assert.match(events[1][1], /一次只问我一个问题/)
  assert.ok(events.every(e => e[1].includes(mark.content) && e[1].includes('https://example.test/')))
})

test('摘录刷新失败保留同范围结果，切换范围后忽略旧请求，重试可返回空列表', async () => {
  const state = []
  let cursor, effect, cleanup, refresh
  const reads = []
  const hook = {
    ...react, useMemo: fn => fn(),
    useState(initial) {
      const index = cursor++
      if (!(index in state)) state[index] = initial
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
    },
    useEffect(fn, deps) {
      if (deps?.includes('article') || deps?.includes('library')) effect = fn
    },
  }
  const { ReferenceReader } = load('src/components/sixu/reference-reader.tsx', {
    '@/db/source-highlights': {}, '@/lib/sixu/text-anchor': {},
    '@/hooks/use-chapters': { useChapters: () => ({ rows: [] }) },
    react: hook, 'react/jsx-runtime': runtime,
    '@/db/writing-projects': { listArticleExcerptsForSource: () => new Promise((resolve, reject) => reads.push({ resolve, reject })) },
    '@tauri-apps/plugin-clipboard-manager': {}, '@/stores/sidebar': {}, '@/lib/plugins/ui-registry': {},
    '@/lib/emitter': { __esModule: true, default: { on: (_, fn) => { refresh = fn }, off() {} } },
    '@/components/ui/button': { Button: 'button' }, './source-library': { sourceTitle: () => '材料', sourceUrl: () => '' },
  })
  const mark = { id: 1, content: '原句' }
  function render() {
    cursor = 0
    return elements(ReferenceReader({ projectId: 'a', mark, sources: [mark] }))
  }
  function runEffect() { cleanup?.(); render(); cleanup = effect() }
  const hasText = value => render().some(node => node.props.children === value)
  render().find(node => node.props.onToggle).props.onToggle({ currentTarget: { open: true } })
  runEffect()
  reads[0].resolve([{ id: 5, content: '第一条' }])
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(hasText('第一条'))
  refresh()
  runEffect()
  reads[1].reject(Error('read failed'))
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(hasText('第一条') && hasText('重试'))
  render().find(node => node.props.children === '重试').props.onClick()
  runEffect()
  render().find(node => node.type === 'select' && node.props.value === 'article').props.onChange({ target: { value: 'library' } })
  assert.equal(hasText('第一条'), false)
  runEffect()
  reads[3].resolve([])
  reads[2].resolve([{ id: 6, content: '过时结果' }])
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(hasText('素材库里还没有这份原文的摘录。'))
  assert.equal(hasText('过时结果'), false)
  cleanup()
})

test('全局搜索并排阅读在素材读完前切换文章会丢弃旧结果，正常读取后才关闭搜索', async () => {
  let path = 'a.md'
  let resolveRead
  const opened = []
  const closed = []
  const article = selector => selector({activeFilePath:path})
  article.getState = () => ({activeFilePath:path})
  const setting = selector => selector({workspacePath:'C:/Writing'})
  setting.getState = () => ({workspacePath:'C:/Writing'})
  const writing = selector => selector({searchOpen:true})
  writing.getState = () => ({setSearchOpen:value=>closed.push(value)})
  let slot = 0
  const hook = { ...react, useCallback: value=>value, useState(value) {
    return [slot++ === 0 ? true : value, () => {}]
  }}
  const {GlobalSearch} = load('src/components/sixu/global-search.tsx', {
    react:hook,'react/jsx-runtime':runtime,'@/components/ui/dialog':new Proxy({},{get:(_,name)=>name}),
    '@/lib/plugins/ui-registry':{},'@/app/core/main/sidebar-search':{SidebarSearch:'SidebarSearch'},'@/stores/writing-workspace':{useWritingWorkspace:writing},
    '@/stores/sidebar':{},'@/stores/chat':{__esModule:true,default:selector=>selector({loading:false})},
    '@/stores/article':{__esModule:true,default:article},'@/stores/setting':{__esModule:true,default:setting},
    '@/lib/sixu/source-match':load('src/lib/sixu/source-match.ts',{}),'@/db/conversation-search':{},'@/db/marks':{getMarkById:()=>new Promise(resolve=>{resolveRead=resolve})},
    '@/lib/emitter':{__esModule:true,default:{emit:(event,payload)=>{opened.push([event,payload.path,payload.mark.id,payload.findQuote,payload.offset]);payload.accept()}}},
  })
  function select() {
    slot = 0
    return elements(GlobalSearch().type()).find(n=>n.type==='SidebarSearch').props.onReferenceSelect(42,()=>true,'a[b]')
  }
  const stale=select()
  path='b.md'
  resolveRead({id:42,deleted:0,content:'查找 A[B] 的原话'})
  await stale
  assert.deepEqual(opened,[])
  assert.deepEqual(closed,[])
  const current=select()
  resolveRead({id:42,deleted:0,content:'查找 A[B] 的原话'})
  await current
  assert.deepEqual(opened,[['sixu-open-reference','b.md',42,'A[B]',3]])
  assert.deepEqual(closed,[false])
})

test('多份素材对照保留来源与编号，平均分配长度，空材料和越界选择会失败', () => {
  const {sourceComparisonDraft}=load('src/lib/sixu/source-comparison.ts',{})
  const source={title:'第一份',url:'https://example.test/a',content:'中'.repeat(8000)}
  const result=sourceComparisonDraft([source,{title:'第二份',url:null,content:'不同观点'}])
  assert.ok(result.includes('【资料 1】第一份\nhttps://example.test/a\n'))
  assert.ok(result.includes('中'.repeat(6000)))
  assert.ok(!result.includes('中'.repeat(6001)))
  assert.ok(result.includes('节选前 6000 字'))
  assert.ok(result.includes('【资料 2】第二份\n不同观点'))
  assert.throws(()=>sourceComparisonDraft([source]))
  assert.throws(()=>sourceComparisonDraft(Array(5).fill(source)))
  assert.throws(()=>sourceComparisonDraft([source,{...source,content:'  '}]))
})
 
test('正文容器按当前路径选择唯一视图，旧空标签和代码文件不能进入写作编辑器', () => {
  const state = { activeFilePath: '', activeTabId: '', openTabs: [] }
  const article = selector => selector(state)
  article.getState = () => state
  const component = name => ({ [name]: name })
  const { EditorLayout } = load('src/app/core/main/editor/editor-layout.tsx', {
    react, 'react/jsx-runtime': runtime,
    'next/dynamic': { __esModule: true, default: () => 'LazyTool' },
    '@/stores/article': { __esModule: true, default: article },
    '@/stores/setting': { __esModule: true, default: selector => selector({ workspacePath: 'test' }) },
    '@/stores/writing-workspace': { useWritingWorkspace: selector => selector({ surface: 'document', section: 'draft' }) },
    '@/stores/mark': {}, '@/stores/canvas': {}, '@/lib/emitter': {}, '@/lib/editor-deactivation': {},
    '@/lib/editor-windows': {}, '@/lib/plugins/editor-tab': { parsePluginEditorTabPath: () => null },
    '../mark/mark-record-tab': { getRecordIdFromTabPath: path => path === 'record://mark/4' ? 4 : null },
    '../canvas/canvas-tab': { getCanvasIdFromTabPath: path => path === 'canvas://project/A' ? 'A' : null },
    '@/components/tab-content-error-boundary': component('TabContentErrorBoundary'),
    './markdown/md-editor-wrapper': component('MdEditor'), './image/image-editor': component('ImageEditor'),
    '@/components/sixu/writing-welcome': component('WritingWelcome'), './unsupported-file': component('UnsupportedFile'),
  })
  for (const [path, kind, view] of [
    ['文章.md', 'file', 'MdEditor'], ['资料.MARKDOWN', 'file', 'MdEditor'], ['草稿.txt', 'file', 'MdEditor'],
    ['插图.png', 'file', 'ImageEditor'], ['旧脚本.ts', 'file', 'UnsupportedFile'], ['.env', 'file', 'UnsupportedFile'],
    ['blank://old', 'blank', 'WritingWelcome'], ['record://mark/4', 'record', 'LazyTool'],
    ['canvas://project/A', 'canvas', 'LazyTool'],
  ]) {
    state.activeFilePath = kind === 'file' ? path : ''
    state.openTabs = [{ id: 'other', path: '另一篇.md' }, { id: 'current', path, kind }]
    state.activeTabId = 'current'
    const views = elements(EditorLayout()).filter(node => ['MdEditor', 'ImageEditor', 'UnsupportedFile', 'WritingWelcome', 'LazyTool'].includes(node.type))
    assert.deepEqual(views.map(node => node.type), [view], path)
    if (kind === 'file') assert.equal(views[0].props.filePath, path)
  }
  state.activeFilePath = '下一篇.md'
  assert.equal(EditorLayout(), null, '选中路径尚未对齐时不能渲染上一篇的内容')
})

test('阅读器重叠划线保留正文字符，失联高亮仍可引用并放入选定章节', async () => {
  const { captureAnchor, locateAnchor } = load('src/lib/sixu/text-anchor.ts', {})
  const mark = { id: 7, content: '甲乙丙丁戊' }
  const rows = [[0,3],[1,4]].map(([start,end],id) => ({ id, ...captureAnchor(mark.content,start,end) }))
  rows.push({ id: 9, ...captureAnchor('旧段落',0,3) })
  const state = [], effects = [], citations = [], writes = [], scrolls = []
  let cursor = 0
  const hook = {
    ...react, useMemo: fn => fn(),
    useState(value) {
      const key = cursor++
      if (!(key in state)) state[key] = value
      return [state[key], next => { state[key] = typeof next === 'function' ? next(state[key]) : next }]
    },
    useEffect(fn,deps) { if (deps[0] === mark.id) effects.push(fn) },
  }
  const { ReferenceReader } = load('src/components/sixu/reference-reader.tsx', {
    react: hook, 'react/jsx-runtime': runtime, '@/db/writing-projects': {},
    '@/db/source-highlights': { listHighlights: async () => rows, addHighlightToChapter: (...args) => writes.push(args) },
    '@/lib/sixu/text-anchor': { locateAnchor }, '@/hooks/use-chapters': { useChapters: () => ({
      rows: [{ id: 'chapter', title: '第一节' }], save: action => action(),
    }) },
    '@tauri-apps/plugin-clipboard-manager': {}, '@/stores/sidebar': {}, '@/lib/plugins/ui-registry': {},
    '@/lib/emitter': { __esModule: true, default: { emit: (_,data) => data.resolve(text => { citations.push(text); return true }) } },
    '@/components/ui/button': { Button: 'button' }, './source-library': { sourceTitle: () => '标题', sourceUrl: () => '' },
  })
  function render() {
    cursor = 0
    return elements(ReferenceReader({ projectId:'project', articlePath:'稿.md', mark, sources:[mark] }))
  }
  render()
  effects[0]()
  await new Promise(resolve => setImmediate(resolve))
  const nodes = render()
  const body = nodes.find(n => n.props.className === 'sixu-reference-text')
  assert.equal(body.props.children.map(piece => piece.props?.children ?? piece).join(''), mark.content)
  body.props.ref.current = { querySelector: selector => ({ scrollIntoView: () => scrolls.push(selector) }) }
  nodes.find(n => n.type === 'button' && n.props.children === '乙丙丁').props.onClick()
  assert.deepEqual(scrolls,['mark[data-offset="1"]'])
  assert.ok(nodes.some(n => n.props.children === '原文位置已变化'))
  nodes.filter(n => n.props.children === '引用到正文').at(-1).props.onClick()
  nodes.filter(n => n.props.children === '放入章节提纲').at(-1).props.onClick()
  assert.deepEqual(citations,['旧段落\n——标题'])
  assert.deepEqual(writes,[['project','chapter',7,9]])
})

test('构思卡的归档、退回和讨论按钮使用当前文章、目标章节和卡片版本',async()=>{
  const owner={id:'a',documentPath:'项目/a.md',workspaceKey:'root'}
  const pool={id:'pool',kind:'问题',content:'论据够吗？',article_id:'a',board_group:'未分组',revision:2}
  const filed={...pool,id:'filed',chapter_id:'ch',revision:3}
  const commands=[], events=[]
  const {IdeaBoard}=load('src/components/sixu/idea-board.tsx',{
    react,'react/jsx-runtime':runtime,
    '@/db/idea-cards':{ideaGroups:['未分组'],ideaKinds:['问题'],
      fileIdea:(...args)=>commands.push(['file',...args]),returnIdea:(...args)=>commands.push(['return',...args])},
    '@/hooks/use-idea-board':{useIdeaBoard:()=>({cards:[pool,filed]})},
    '@/stores/chat':{__esModule:true,default:select=>select({loading:false})},
    '@/stores/writing-workspace':{useWritingWorkspace:{getState:()=>({setDiscussionOpen:value=>events.push(['open',value])})}},
    '@/lib/plugins/ui-registry':{usePluginUiStore:{getState:()=>({setActiveRightView(){}})}},
    '@/lib/emitter':{__esModule:true,default:{emit:(...args)=>events.push(args)}},
  })
  const nodes=elements(IdeaBoard({owner,plan:{rows:[{id:'ch',title:'开场'}],save:action=>action()}}))
  const button=label=>nodes.find(node=>node.type==='button' && node.props.children===label)
  button('归入章节').props.onClick()
  button('移回构思池').props.onClick()
  button('发送到讨论').props.onClick()
  assert.deepEqual(commands,[['file','a',pool,'ch'],['return','a',filed]])
  assert.deepEqual(events[0],['open',true])
  assert.equal(events[1][0],'quick-prompt-send')
  assert.ok(events[1][1].includes(pool.content))
})
