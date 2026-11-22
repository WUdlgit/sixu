import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { transformSync } from 'esbuild'

function load(file,mocks={}) {
  const code=transformSync(readFileSync(new URL(`../${file}`,import.meta.url),'utf8'),{loader:file.endsWith('tsx')?'tsx':'ts',format:'cjs',jsx:'automatic'}).code
  const module={exports:{}}
  new Function('require','module','exports',code)(name=>{assert.ok(name in mocks,`Unexpected import ${name}`);return mocks[name]},module,module.exports)
  return module.exports
}
const model=load('src/lib/sixu/article-library-model.ts')
const settle=()=>new Promise(done=>setImmediate(done))

test('文章标题支持中文和Markdown后缀，拒绝空值、保留名、越界路径和非法字符',()=>{
  assert.equal(model.articleFileName('  我的经历.md  '),'我的经历.md')
  assert.equal(model.articleFileName('读书笔记.markdown'),'读书笔记.md')
  for(const value of ['', '  ', '../秘密','a/b','a\\b','CON','NUL.txt','.hidden','bad.','a:b','a'.repeat(121)]) assert.throws(()=>model.articleFileName(value),value)
  assert.equal(model.articleRelativePath('项目/笔记','文章.md'),'项目/笔记/文章.md')
  for(const path of ['..','/root','a/../b','C:/notes','a\\b','a//b']) assert.throws(()=>model.articleRelativePath(path,'文章.md'))
  assert.throws(()=>model.articleRelativePath('','..'))
})

test('正文摘录来自Markdown文本且有长度上限，空文稿不伪造摘要',()=>{
  const text='---\nprivate: frontmatter\n---\n# 标题\n**真实经历** [资料](https://example.com) ![图片](x.png)\n```js\ncode\n```'
  assert.equal(model.articleExcerpt(text),'标题 真实经历 资料')
  assert.equal(model.articleExcerpt(''),'')
  assert.equal(model.articleExcerpt('字'.repeat(1000)).length,240)
  assert.equal(model.articleDate('bad-date'),0)
})

async function fileFixture(t) {
  const directory=await fs.mkdtemp(join(tmpdir(),'sixu-library-test-'))
  t.after(async()=>{assert.ok(resolve(directory).startsWith(resolve(tmpdir())+sep));assert.match(directory,/sixu-library-test-/);await fs.rm(directory,{recursive:true,force:true})})
  let root=directory,prepare=async()=>true,closed=0,bytes=0
  const api={
    async exists(path){try{await fs.stat(path);return true}catch{return false}},
    async writeTextFile(path,text,options){assert.equal(options.createNew,true);await fs.writeFile(path,text,{flag:'wx'})},
    stat:fs.stat,
    async open(path){const handle=await fs.open(path,'r');return {async read(buffer){const result=await handle.read(buffer,0,buffer.length,null);bytes+=result.bytesRead;return result.bytesRead||null},stat:()=>handle.stat(),async close(){closed++;await handle.close()}}},
  }
  const service=load('src/lib/sixu/article-library-files.ts',{
    '@tauri-apps/plugin-fs':api,'@tauri-apps/api/path':{join:async(...parts)=>join(...parts)},
    '@/stores/article':{__esModule:true,default:{getState:()=>({activeFilePath:'old.md'})}},
    '@/lib/editor-deactivation':{getCurrentEditorWorkspaceRoot:async()=>root,prepareActiveEditorDeactivationDurably:()=>prepare(),workspaceRootsReferToSameLocation:(a,b)=>a===b},
    './article-library-model':model,
  })
  return {directory,...service,setRoot:value=>{root=value},setPrepare:value=>{prepare=value},api,counts:()=>({closed,bytes})}
}

test('新建真实空文件，重复提交及并发同名创建不能覆盖既有文件',async t=>{
  const f=await fileFixture(t)
  assert.equal(await f.createNamedArticle('第一篇','',f.directory),'第一篇.md')
  await fs.writeFile(join(f.directory,'第一篇.md'),'用户已有正文')
  await assert.rejects(f.createNamedArticle('第一篇','',f.directory),/同名/)
  assert.equal(await fs.readFile(join(f.directory,'第一篇.md'),'utf8'),'用户已有正文')
  f.api.exists=async()=>false
  const results=await Promise.allSettled([f.createNamedArticle('并发','',f.directory),f.createNamedArticle('并发','',f.directory)])
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1)
})

test('旧文章保存被拒绝或期间切换工作区，不产生新文件',async t=>{
  const f=await fileFixture(t)
  f.setPrepare(async()=>false)
  await assert.rejects(f.createNamedArticle('未保存','',f.directory),/尚未保存/)
  assert.deepEqual(await fs.readdir(f.directory),[])
  f.setPrepare(async()=>{f.setRoot(f.directory+'-other');return true})
  await assert.rejects(f.createNamedArticle('旧工作区','',f.directory),/工作区已切换/)
  assert.deepEqual(await fs.readdir(f.directory),[])
})

test('权限或磁盘写入失败直接返回错误，不冒充已创建',async t=>{
  const f=await fileFixture(t)
  f.api.writeTextFile=async()=>{throw Error('injected disk failure')}
  await assert.rejects(f.createNamedArticle('失败','',f.directory),/disk failure/)
  assert.deepEqual(await fs.readdir(f.directory),[])
})

test('卡片最多读取8KiB正文前缀并关闭句柄，修改时间来自真实文件',async t=>{
  const f=await fileFixture(t)
  await fs.writeFile(join(f.directory,'preview.md'),'# 开头\n'+ '文字'.repeat(15000))
  const result=await f.readArticleCard(f.directory,'preview.md')
  assert.ok(result.excerpt.startsWith('开头'))
  assert.ok(result.excerpt.length<=240)
  assert.equal(f.counts().bytes,8192)
  assert.equal(f.counts().closed,1)
  assert.ok(model.articleDate(result.modifiedAt)>0)
  await assert.rejects(f.readArticleCard(f.directory,'../outside.md'))
})

function hooksFixture() {
  const values=[],effects=[];let cursor=0
  const react={useId:()=> 'new-article',useRef(value){const i=cursor++;return values[i]??(values[i]={current:value})},useState(initial){const i=cursor++;if(!(i in values))values[i]=typeof initial==='function'?initial():initial;return [values[i],value=>{values[i]=typeof value==='function'?value(values[i]):value}]},useEffect(fn,deps){const i=cursor++;const previous=effects[i];if(!previous||deps.some((dep,j)=>dep!==previous.deps[j])){previous?.cleanup?.();effects[i]={deps,cleanup:fn()}}}}
  return {react,render(fn){cursor=0;return fn()},cleanup(){effects.forEach(effect=>effect?.cleanup?.())}}
}
const jsx=(type,props)=>({type,props})
const runtime={jsx,jsxs:jsx}
function nodes(node){return Array.isArray(node)?node.flatMap(nodes):node&&typeof node==='object'?[node,...nodes(node.props?.children)]:[]}
function namingFixture() {
  const hooks=hooksFixture(),ui=new Proxy({},{get:(_,name)=>name})
  const setting={workspacePath:'A'},article={activeFilePath:'old.md',insertLocalEntry(){}}
  const calls={create:0,open:0,close:0};let create=async()=> 'new.md',open=async path=>{article.activeFilePath=path}
  article.setActiveFilePath=async path=>{calls.open++;await open(path)}
  const settingHook=select=>select(setting);settingHook.getState=()=>setting
  const {ArticleNaming}=load('src/components/sixu/new-article-dialog.tsx',{
    react:hooks.react,'react/jsx-runtime':runtime,'@/components/ui/dialog':ui,'@/components/ui/button':ui,'@/components/ui/input':ui,
    '@/stores/writing-workspace':{useWritingWorkspace:{getState:()=>({closeNewArticle(){calls.close++},setSection(){},setSurface(){}})}},
    '@/stores/article':{__esModule:true,default:{getState:()=>article}},'@/stores/setting':{__esModule:true,default:settingHook},
    '@/lib/sixu/article-library-model':model,
    '@/lib/sixu/article-library-files':{getArticleLibraryRoot:async()=> 'A',assertArticleLibraryRoot:async root=>{assert.equal(root,setting.workspacePath)},createNamedArticle:async(...args)=>{calls.create++;return create(...args)}},
  })
  return {render:()=>nodes(hooks.render(()=>ArticleNaming({folder:''}))),calls,setting,setCreate:fn=>{create=fn},setOpen:fn=>{open=fn},cleanup:hooks.cleanup}
}

test('创建后打开失败保留已创建路径，再次提交只重试打开，不重复创建',async()=>{
  const f=namingFixture();f.render();await settle()
  f.render().find(node=>node.type==='Input').props.onChange({target:{value:'测试文章'}})
  f.setOpen(async()=>{throw Error('injected open failure')})
  await f.render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}})
  assert.equal(f.calls.create,1);assert.equal(f.calls.close,0)
  assert.ok(f.render().some(node=>node.props?.role==='alert'))
  f.setOpen(async()=>{})
  // A no-op open is not allowed to claim navigation succeeded.
  await f.render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}})
  assert.equal(f.calls.create,1);assert.equal(f.calls.close,0)
  f.cleanup()
})

test('命名提交有并发锁，处理期间不能关闭或重复创建',async()=>{
  const f=namingFixture();f.render();await settle()
  let finish;f.setCreate(()=>new Promise(done=>{finish=done}))
  f.render().find(node=>node.type==='Input').props.onChange({target:{value:'测试文章'}})
  const submit=f.render().find(node=>node.type==='form').props.onSubmit
  const first=submit({preventDefault(){}})
  await submit({preventDefault(){}})
  f.render().find(node=>node.type==='Dialog').props.onOpenChange(false)
  assert.equal(f.calls.create,1);assert.equal(f.calls.close,0)
  finish('new.md');await first
  assert.equal(f.calls.close,1);assert.equal(f.calls.open,1)
  f.cleanup()
})

test('命名弹窗打开后切换工作区，旧弹窗不能在新工作区创建文章',async()=>{
  const f=namingFixture();f.render();await settle()
  f.render().find(node=>node.type==='Input').props.onChange({target:{value:'测试文章'}})
  f.setting.workspacePath='B'
  await f.render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}})
  assert.equal(f.calls.create,0);assert.ok(f.render().some(node=>node.props?.role==='alert'))
  f.cleanup()
})

test('卡片读取最多四个并发，离开旧工作区后迟到结果不能覆盖新工作区',async()=>{
  const h=hooksFixture();const setting={workspacePath:'A'};const pending=[];let active=0,max=0
  const reader=async(root,path)=>{active++;max=Math.max(max,active);await new Promise(done=>pending.push(done));active--;return {excerpt:root+path}}
  const {useArticleCardPreviews}=load('src/hooks/use-article-card-previews.ts',{
    react:h.react,'@/stores/setting':{__esModule:true,default:select=>select(setting)},
    '@/lib/sixu/article-library-files':{getArticleLibraryRoot:async()=>setting.workspacePath,readArticleCard:reader,readArticleMetadata:reader},
  })
  const render=paths=>h.render(()=>useArticleCardPreviews(paths))
  render(['a','b','c','d','e','f']);await settle();assert.equal(max,4)
  setting.workspacePath='B';render(['new']);await settle()
  pending.splice(0).forEach(done=>done());await settle()
  const result=render(['new'])
  assert.deepEqual(Object.keys(result),['new']);assert.equal(result.new.excerpt,'Bnew')
  h.cleanup()
})

test('切换到含同名文件的另一工作区时，第一帧也不显示旧工作区的摘录',async()=>{
  const h=hooksFixture(),setting={workspacePath:'A'}
  const reader=async(root,path)=>({excerpt:root+path})
  const {useArticleCardPreviews}=load('src/hooks/use-article-card-previews.ts',{
    react:h.react,'@/stores/setting':{__esModule:true,default:select=>select(setting)},
    '@/lib/sixu/article-library-files':{getArticleLibraryRoot:async()=>setting.workspacePath,readArticleCard:reader,readArticleMetadata:reader},
  })
  const render=()=>h.render(()=>useArticleCardPreviews(['same.md']))
  render();await settle();assert.equal(render()['same.md'].excerpt,'Asame.md')
  setting.workspacePath='B'
  assert.deepEqual(render(),{})
  await settle();assert.equal(render()['same.md'].excerpt,'Bsame.md')
  h.cleanup()
})
