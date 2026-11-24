import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { SourceEditor, type EditTarget } from "./document";

type Progress = {kind:"ready"} | {kind:"delta";text:string};
type Turn = {id:number;discussion:number;role:string;body:string};
type Context = {discussions:{id:number;title:string}[];messages:Turn[]};
export type Proposal = EditTarget & {replacement:string};

export function AiPanel({editor, disabled, accept}:{
  editor:SourceEditor; disabled:boolean; accept:(proposal:Proposal)=>Promise<string>;
}) {
  const [prompt,setPrompt]=useState("");
  const [reply,setReply]=useState("");
  const [status,setStatus]=useState("");
  const [running,setRunning]=useState(false);
  const [proposal,setProposal]=useState<Proposal|null>(null);
  const [discussion,setDiscussion]=useState<number|null>(null);
  const [context,setContext]=useState<Context>({discussions:[],messages:[]});
  const live=useRef(false);
  const active=useRef<{id:string;ready:boolean;stop:boolean}|null>(null);

  async function refresh() {
    const data=await invoke<Context>("article_discussions",{id:editor.article.id});
    if(live.current)setContext(data);
  }
  function stop(){
    const job=active.current;
    if(!job)return;
    job.stop=true;
    if(job.ready) void invoke("cancel_ai",{id:job.id}).catch(e=>{if(live.current)setStatus(String(e));});
  }
  useEffect(()=>{
    live.current=true;
    void refresh().catch(e=>{if(live.current)setStatus(String(e));});
    return ()=>{live.current=false;stop();};
  },[editor]);
  async function send(mode:"chat"|"edit"){
    if(active.current || !prompt.trim() || editor.view.composing)return;
    const target=editor.captureTarget();
    if(mode==="edit" && !target.original){setStatus("请先在正文中选择要修改的文字。");return;}
    const job={id:crypto.randomUUID(),ready:false,stop:false};
    active.current=job;
    setProposal(null);setReply("");setStatus("正在连接");setRunning(true);
    const progress=new Channel<Progress>();
    progress.onmessage=event=>{
      if(active.current!==job)return;
      if(event.kind==="ready"){
        job.ready=true;
        if(job.stop)stop();
        else if(live.current)setStatus("生成中");
      } else if(live.current && !job.stop)setReply(previous=>previous+event.text);
    };
    try{
      const answer=await invoke<{text:string;discussion:number|null}>("stream_ai",{
        request:{id:job.id,article:editor.article.id,discussion:mode==="chat"?discussion:null,mode,
          prompt,context:mode==="chat"?editor.view.state.doc.toString():target.original},progress});
      if(!live.current)return;
      setReply(answer.text);
      if(mode==="edit"){
        setProposal({...target,replacement:answer.text.replace(/\r\n?/g,"\n")});
        setStatus("修改待确认");
      } else {
        setDiscussion(answer.discussion);
        await refresh();
        setReply("");setStatus("讨论已保存");
      }
    }catch(e){if(live.current)setStatus(String(e));}
    finally{if(active.current===job)active.current=null;if(live.current)setRunning(false);}
  }
  async function apply(){
    if(!proposal)return;
    setProposal(null);
    setStatus("正在应用");setReply("");
    try{setStatus(await accept(proposal));}catch(e){setStatus(String(e));}
  }
  return <section aria-label="AI 写作验收">
    <h2>AI 写作验收</h2>
    <label>本文讨论 <select disabled={running||disabled} value={discussion??""} onChange={e=>{
      setDiscussion(e.target.value?Number(e.target.value):null);setStatus("");setReply("");setProposal(null);
    }}>
      <option value="">新讨论</option>
      {context.discussions.map(d=><option key={d.id} value={d.id}>{d.title}</option>)}
    </select></label>
    {context.messages.filter(m=>m.discussion===discussion).map(m=><p key={m.id}>{m.role==="user"?"我":"助手"}：{m.body}</p>)}
    <label>问题或修改要求 <textarea value={prompt} onChange={e=>setPrompt(e.target.value)}/></label>
    <button disabled={disabled||running||!prompt.trim()} onClick={()=>void send("chat")}>发送问题（附当前正文）</button>
    <button disabled={disabled||running||!prompt.trim()} onClick={()=>void send("edit")}>生成选区修改</button>
    <button disabled={!running} onClick={stop}>停止生成</button>
    <p role="status">{status}</p>
    {reply && !proposal && <pre aria-label="流式回复">{reply}</pre>}
    {proposal && <section aria-label="修改预览">
      <h3>选区原文</h3><pre>{proposal.original}</pre>
      <h3>建议替换为</h3><pre>{proposal.replacement}</pre>
      <button disabled={disabled} onClick={()=>void apply()}>接受修改</button>
      <button disabled={disabled} onClick={()=>{setProposal(null);setReply("");setStatus("已拒绝修改");}}>拒绝修改</button>
    </section>}
  </section>;
}
