import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sixu-search-'))
const mocks = {
  '@/lib/utils': 'export const cn=(...values)=>values.filter(Boolean).join(" ")',
  '@/db/marks': `export const getMarkPreviews=async()=>[{id:1,type:'text',desc:'测试文章',content:'标题预览',url:'',createdAt:Date.now()},{id:2,type:'text',desc:'第二份文章',content:'其他预览',url:'',createdAt:Date.now()-12*86400000}], findMarksContaining=()=>new Promise((resolve,reject)=>{window.reply={resolve,reject}}),getMarkById=async()=>({id:1,desc:'测试文章',content:'开头 '.repeat(3000)+'正文A.B'+' 后文'.repeat(3000)})`,
  '@/app/core/main/mark/mark-list-item-content': 'export const getMarkListItemContent=m=>({title:m.desc})',
  '@/stores/setting': 'export default ()=>""',
  '@/lib/emitter': 'export default {on(){},off(){}}',
  '@/hooks/use-library-view': 'import {useState} from "react"; export const useLibraryView=()=>{const [value,set]=useState({query:"正文a.b",scope:"all",type:"all",view:"list"});return {value,update:patch=>set(old=>({...old,...patch}))}}',
}
await build({
  absWorkingDir:root, entryPoints:[], stdin:{resolveDir:root,loader:'jsx',contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {SourceLibrary} from './src/components/sixu/source-library'
    const app=document.querySelector('main')
    createRoot(app).render(<SourceLibrary data={null} initialScope="all"/>)
    const has=t=>app.textContent.includes(t)
    async function until(f){for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,10))}throw Error('等待超时: '+f)}
    function check(value,msg){if(!value)throw Error(msg)}
    async function run(){
      await until(()=>window.reply && has('正在搜索素材全文'))
      check(!has('没有匹配的素材'),'等待时显示空结果')
      window.reply.reject(Error('test failure'))
      await until(()=>has('全文搜索失败'))
      check(!has('没有匹配的素材'),'失败时显示空结果')
      window.reply=null
      Array.from(app.querySelectorAll('button')).find(b=>b.textContent==='刷新').click()
      await until(()=>window.reply && has('正在搜索素材全文'))
      window.reply.resolve(new Map([[1,'前文 正文AxB 正文A.B 后文'],[2,'正文A.B']]))
      await until(()=>app.querySelector('article'))
      check(has('测试文章') && !has('全文搜索失败'),'正文命中未恢复')
      check(app.querySelector('.sixu-library-excerpt mark')?.textContent==='正文A.B','结果缺少命中上下文')
      const age=Array.from(app.querySelectorAll('select')).find(s=>s.parentElement.textContent.includes('收藏时间') && s.querySelector('option[value="7"]'))
      age.value='7';age.dispatchEvent(new Event('change',{bubbles:true}))
      await until(()=>app.querySelectorAll('article').length===1)
      age.value='30';age.dispatchEvent(new Event('change',{bubbles:true}))
      await until(()=>app.querySelectorAll('article').length===2)
      const opener=app.querySelector('.sixu-library-preview')
      const search=app.querySelector('input[aria-label="搜索素材"]')
      search.focus()
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',isComposing:true,bubbles:true}))
      check(document.activeElement===search,'输入法选词时离开了搜索框')
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))
      check(document.activeElement===opener,'未从搜索框进入第一条结果')
      const cards=app.querySelectorAll('.sixu-library-preview')
      check(cards.length===2,'应有两项结果')
      for(const [key,index] of [['ArrowDown',1],['ArrowDown',1],['Home',0],['End',1],['ArrowUp',0]]) {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
        check(document.activeElement===cards[index],'键盘列表定位错误 '+key)
      }
      opener.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}))
      check(document.activeElement===search && search.value==='正文a.b','首项向上应回到原查询')
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))
      check(document.activeElement===opener,'修改查询的返回路径被打断')
      opener.click()
      await until(()=>document.querySelector('[role=dialog] .sixu-source-reading mark'))
      await until(()=>document.activeElement?.closest('[role=dialog]'))
      const hit=document.querySelector('[role=dialog] .sixu-source-reading mark'),reader=hit.parentElement
      check(hit.textContent==='正文A.B' && reader.scrollTop>0,'未定位正文A.B')
      check(hit.getBoundingClientRect().top>=reader.getBoundingClientRect().top && hit.getBoundingClientRect().bottom<=reader.getBoundingClientRect().bottom,'命中词不在阅读区内')
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
      await until(()=>!document.querySelector('[role=dialog]'))
      await until(()=>document.activeElement===opener)
      window.reply=null
      Array.from(app.querySelectorAll('button')).find(b=>b.textContent==='刷新').click()
      await until(()=>window.reply)
      window.reply.resolve(new Map())
      await until(()=>has('没有匹配的素材'))
      check(!app.querySelector('article'),'旧命中未清空')
      const clearFilters=()=>Array.from(app.querySelectorAll('button')).find(b=>b.textContent==='清除搜索和筛选')
      clearFilters().click()
      await until(()=>app.querySelectorAll('article').length===2 && !clearFilters())
      check(search.value==='' && age.value==='all' && document.activeElement===search,'搜索和时间未重置')
      age.value='7';age.dispatchEvent(new Event('change',{bubbles:true}))
      await until(()=>app.querySelectorAll('article').length===1)
      clearFilters().click()
      await until(()=>app.querySelectorAll('article').length===2 && age.value==='all')
    }
    run().then(()=>document.title='SEARCH_PASS').catch(e=>document.title='FAIL '+e.message)
  `}, bundle:true, jsx:'automatic', outfile:join(dir,'bundle.js'),define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'component-fixtures',setup(b){
    b.onResolve({filter:/^@\/components\/ui\/(dialog|button)$/},a=>({path:join(root,"src",a.path.slice(2)+".tsx")}))
    b.onResolve({filter:/^@\/lib\/sixu\/source-match$/},()=>({path:join(root,'src/lib/sixu/source-match.ts')}))
    b.onResolve({filter:/^(@\/|@tauri-apps\/)/},a=>({path:a.path,namespace:'fixture'}))
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path]??'module.exports={}',loader:'js',resolveDir:root}))
  }}]
})
const page=join(dir,'index.html')
writeFileSync(page,'<meta charset="utf-8"><style>.sixu-source-reading{width:320px;max-height:200px;overflow:auto}</style><main></main><script src="bundle.js"></script>')
const output=execFileSync(process.env.CHROME_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless','--disable-gpu','--disable-extensions','--disable-background-networking','--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=10000','--dump-dom',pathToFileURL(page).href],
  {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']})
assert.equal(output.match(/<title>(.*?)<\/title>/)?.[1],'SEARCH_PASS')
console.log('PASS: pending search, failure, retry, full-text hit and empty response')
