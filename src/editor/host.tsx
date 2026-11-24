import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { SourceEditor, type Article } from "./document";

import { AiPanel, type Proposal } from "./ai-panel";

type Intent = {kind:"quit"} | {kind:"open"|"create";path:string};

export function EditorHost({
  onStatusChange,
}: {
  onStatusChange?: (status: { path: string; dirty: boolean }) => void;
} = {}) {
  const parent = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef<SourceEditor | null>(null);
  const pending = useRef<Intent | null>(null);
  const locked = useRef(false);
  const [ready,setReady] = useState(false);
  const [path,setPath] = useState("");
  const [message,setMessage] = useState("");
  const [,render] = useState(0);
  const refresh = () => render(n => n+1);
  const [headings,setHeadings] = useState<ReturnType<SourceEditor["headings"]>>([]);
  const closeHandler = useRef<() => void>(()=>{});

  useEffect(() => {
    let disposed = false;
    const listener = getCurrentWindow().onCloseRequested(event => {
      event.preventDefault();
      closeHandler.current();
    });
    listener.then(() => { if (!disposed) setReady(true); }).catch(e=>setMessage(String(e)));
    return () => { disposed=true; void listener.then(stop=>stop()).catch(()=>{}); current.current?.view.destroy(); };
  }, []);

  async function exclusive(action:()=>Promise<void>) {
    if (locked.current) return;
    locked.current=true;
    // Freeze input before yielding so a delayed open/close cannot discard subsequent edits.
    parent.current!.inert=true;
    refresh();
    try { await action(); } catch(e) {setMessage(String(e));}
    finally {locked.current=false; parent.current!.inert=false; refresh();}
  }
  async function save(editor: SourceEditor) {
    const doc=editor.view.state.doc;
    const result=await invoke<Article>("save_article",{id:editor.article.id,version:editor.version,text:editor.serialize()});
    editor.markSaved(result,doc);
    setMessage("已保存");
  }
  async function acceptProposal(p:Proposal):Promise<string> {
    const editor=current.current;
    if(!editor || editor!==p.editor || editor.generation!==p.generation || editor.version!==p.version)
      throw new Error("原文已变化，请重新生成修改。");
    if(locked.current || pending.current || editor.view.composing)throw new Error("请在当前操作结束后重新确认。");
    locked.current=true;
    parent.current!.inert=true;
    refresh();
    try {
      // Preserve previously unsaved edits as a draft, including when accepting an AI edit.
      const wasDirty=editor.dirty;
      let saved:Article|undefined;
      if(wasDirty){
        const disk=await invoke<Article>("open_article",{path:editor.article.path});
        if(disk.id!==editor.article.id || disk.version!==p.version)throw new Error("磁盘原文已变化，请重新打开并生成修改。");
      } else {
        saved=await invoke<Article>("save_article",{id:editor.article.id,version:p.version,
          text:editor.replacementText(p,p.replacement)});
      }
      editor.view.dispatch({changes:{from:p.from,to:p.to,insert:p.replacement}});
      if(saved)editor.markSaved(saved,editor.view.state.doc);
      return wasDirty?"已应用到未保存草稿":"已应用并保存选区修改";
    }finally{locked.current=false;parent.current!.inert=false;refresh();}
  }
  function saveCurrent() {
    const e=current.current;
    if(e && !pending.current && !e.view.composing) void exclusive(()=>save(e));
  }
  async function perform(intent:Intent) {
    if(intent.kind==="quit"){await getCurrentWindow().destroy();return;}
    const article=await invoke<Article>(intent.kind==="open"?"open_article":"create_article",
      intent.kind==="open"?{path:intent.path}:{path:intent.path,text:""});
    const next=new SourceEditor(parent.current!,article,docChanged=>{
      if (docChanged) setHeadings([]);
      refresh();
    },saveCurrent);
    current.current?.view.destroy();
    current.current=next;
    setMessage("");
    setHeadings([]);
    refresh();
  }
  function request(intent:Intent) {
    if(locked.current || pending.current) return;
    if(current.current?.view.composing){setMessage("请先确认或取消当前输入法组合。");return;}
    if(current.current?.dirty){
      pending.current=intent;
      dialog.current!.showModal();
    } else void exclusive(()=>perform(intent));
  }
  closeHandler.current=()=>request({kind:"quit"});
  function resolve(choice:"save"|"discard"|"cancel") {
    const intent=pending.current;
    if(!intent || locked.current)return;
    if(choice==="cancel"){pending.current=null;dialog.current!.close();current.current?.view.focus();return;}
    void exclusive(async()=>{
      try{
        if(choice==="save")await save(current.current!);
        await perform(intent);
      } finally{
        pending.current=null;
        if(dialog.current?.open)dialog.current.close();
      }
    });
  }

  const editor=current.current, range=editor?.view.state.selection.main;
  const activePath = editor?.article.path ?? "";
  const activeDirty = editor?.dirty ?? false;
  useEffect(() => {
    onStatusChange?.({ path: activePath, dirty: activeDirty });
  }, [activePath, activeDirty, onStatusChange]);
  const disabled=!ready || locked.current;
  return <section aria-label="编辑器验收">
    <h1>Markdown 编辑器验收</h1>
    <label>工作区相对路径 <input value={path} onChange={e=>setPath(e.target.value)} placeholder="例如：草稿/第一章.md"/></label>
    <button disabled={disabled||!path} onClick={()=>request({kind:"open",path})}>打开</button>
    <button disabled={disabled||!path} onClick={()=>request({kind:"create",path})}>新建</button>
    <p>{editor && <>{editor.article.path} · {editor.dirty?"未保存":"已保存"}</>}</p>
    <div ref={parent}/>
    <button disabled={disabled||!editor} onClick={saveCurrent}>保存正文</button>
    <button disabled={disabled||!editor} onClick={()=>editor?.undo()}>撤销</button>
    <button disabled={disabled||!editor} onClick={()=>setHeadings(editor!.headings())}>列出标题</button>
    {headings.map(h=><button key={h.pos} onClick={()=>editor?.jump(h.pos)}>{h.title}</button>)}
    {range && <p aria-label="选区">选区 {range.from}–{range.to}</p>}
    <p role="status">{message}</p>
    {editor && <AiPanel key={editor.sessionId} editor={editor} disabled={disabled} accept={acceptProposal}/>}
    <dialog ref={dialog} aria-labelledby="unsaved-title" onCancel={event=>{event.preventDefault();resolve("cancel");}}>
      <h2 id="unsaved-title">保存当前文章的修改？</h2>
      <button autoFocus disabled={locked.current} onClick={()=>resolve("cancel")}>继续编辑</button>
      <button disabled={locked.current} onClick={()=>resolve("save")}>保存并继续</button>
      <button disabled={locked.current} onClick={()=>resolve("discard")}>放弃修改</button>
    </dialog>
  </section>;
}
