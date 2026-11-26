/**
 * 素材窗格（Eden 哑光卡片化与 hover 显隐轻量交互）：
 * 展示本文关联/共享素材卡片、折叠式新增素材、阅读视图划词生成 UTF-16 高亮、
 * 从高亮一键生成构思卡，并响应来源追溯定位。
 */

import {getCurrentWebview} from "@tauri-apps/api/webview";
import {invoke} from "@tauri-apps/api/core";
import type {SourceEditor,EditTarget} from "../editor/document";
import {SourceLibrary} from "./SourceLibrary";
import { useEffect, useRef, useState } from "react";
import { buildHighlightSegments, measureSelectionUtf16 } from "../writing/highlightSegments";
import {
  formatOriginLabel,
  formatSourceTitle,
  inferSourceKind,
  sourceKindLabel,
} from "../writing/sourceMeta";
import { formatFriendlyError } from "../writing/friendlyText";
import type { TraceTarget, WritingContextController } from "../writing/useWritingContext";
import { ChatIcon, FileIcon, GlobeIcon, QuoteIcon } from "./Icons";

interface MaterialsPaneProps {
  editor:SourceEditor|null; disabled:boolean;
  writing: WritingContextController;
  traceTarget: TraceTarget | null;
  onOpenOutline?: () => void;
}

export function MaterialsPane({ editor,disabled,writing, traceTarget, onOpenOutline }: MaterialsPaneProps) {
  const { articleId, data, loading, busy, error } = writing;
  const [global,setGlobal]=useState(false);
  const [extracting,setExtracting]=useState(false);
  const target=useRef<EditTarget|null>(null);
  const [adding, setAdding] = useState(false);
  const [contentDraft, setContentDraft] = useState("");
  const [originDraft, setOriginDraft] = useState("");
  const [expandedSourceId, setExpandedSourceId] = useState<number | null>(null);
  const [focusedHighlightId, setFocusedHighlightId] = useState<number | null>(null);
  const [selectionDraft, setSelectionDraft] = useState<{
    sourceId: number;
    start: number;
    end: number;
    quote: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [noticeShowOutline, setNoticeShowOutline] = useState(false);

  const readerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const markRefs = useRef<Record<number, HTMLElement | null>>({});

  useEffect(() => {
    setSelectionDraft(null);
    setFocusedHighlightId(null);
    setNotice("");
    if (data.sources.length > 0) {
      setExpandedSourceId((prev) =>
        prev !== null && data.sources.some((s) => s.id === prev) ? prev : data.sources[0].id,
      );
    } else {
      setExpandedSourceId(null);
    }
  }, [articleId, data.sources]);

  useEffect(() => {
    if (!traceTarget || traceTarget.kind !== "highlight") return;
    setExpandedSourceId(traceTarget.sourceId);
    setFocusedHighlightId(traceTarget.highlightId ?? null);
    window.requestAnimationFrame(() => {
      const targetEl =
        (traceTarget.highlightId ? markRefs.current[traceTarget.highlightId] : null) ??
        readerRefs.current[traceTarget.sourceId];
      targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, [traceTarget]);

  async function handleAddSource(event: React.FormEvent) {
    event.preventDefault();
    const ok = await writing.addSource(contentDraft, originDraft);
    if (ok) {
      setContentDraft("");
      setOriginDraft("");
      setAdding(false);
      setNotice("已添加素材并关联到当前文稿");
    }
  }

  function handleSelectionCapture(sourceId: number, content: string) {
    const container = readerRefs.current[sourceId];
    if (!container) return;
    const measured = measureSelectionUtf16(container, content);
    if (measured) {
      target.current=editor?.captureTarget() ?? null;
      setSelectionDraft({ sourceId, ...measured });
    } else {
      setSelectionDraft((prev) => (prev?.sourceId === sourceId ? null : prev));
    }
  }

  async function handleCreateHighlight() {
    if (!selectionDraft) return;
    const { sourceId, start, end, quote } = selectionDraft;
    const ok = await writing.addHighlight(sourceId, start, end, quote);
    if (ok) {
      window.getSelection()?.removeAllRanges();
      setSelectionDraft(null);
      setNoticeShowOutline(false);
      setNotice("已保存摘录");
    }
  }

  async function handleHighlightToIdea(sourceId: number, highlightId: number, quote: string) {
    const ok = await writing.addIdea(quote, sourceId, highlightId);
    if (ok) {
      setNotice("已生成构思卡");
      setNoticeShowOutline(true);
    }
  }

  const form=useRef<HTMLFormElement>(null);
  const collecting=useRef(false);
  useEffect(()=>{
    if(!adding || global || contentDraft.trim())return;
    let active=true;
    const handler=getCurrentWebview().onDragDropEvent(({payload})=>{
      if(!active || payload.type!=="drop" || !form.current || payload.paths.length!==1)return;
      const rect=form.current.getBoundingClientRect();
      const x=payload.position.x/window.devicePixelRatio,y=payload.position.y/window.devicePixelRatio;
      if(x>=rect.left && x<=rect.right && y>=rect.top && y<=rect.bottom)void collect(payload.paths[0]);
    });
    return ()=>{active=false;void handler.then(unlisten=>unlisten()).catch(()=>{});};
  },[adding,global,contentDraft]);
  async function collect(input=originDraft){
    if(collecting.current || !input.trim())return;
    collecting.current=true;
    setOriginDraft(input);
    setExtracting(true);
    try{
      const value=input.trim();
      const result=await (/^https?:/i.test(value) ? invoke<{text:string;origin:string}>("fetch_url_text",{url:value}) : invoke<{text:string;origin:string}>("extract_file_text",{path:value}));
      setContentDraft(result.text);setOriginDraft(result.origin);setNoticeShowOutline(false);setNotice("已提取，请确认后保存");
    }catch(e){setNoticeShowOutline(false);setNotice(formatFriendlyError(e));}finally{collecting.current=false;setExtracting(false);}
  }
  if(global || articleId===null) return <div className="writing-pane">{articleId!==null && <button className="btn-ghost" onClick={()=>setGlobal(false)}>返回本文素材</button>}<SourceLibrary writing={writing}/></div>;
  return (
    <section className="writing-pane" aria-label="素材窗格内容">
      <div className="writing-pane-bar">
        <button className="btn-ghost btn-xs" onClick={()=>setGlobal(true)}>全部素材</button>
        <span className="writing-pane-count">{data.sources.length} 条素材</span>
        <button
          type="button"
          className="btn-ghost btn-xs"
          disabled={busy}
          onClick={() => setAdding((v) => !v)}
        >
          {adding ? "收起" : "+ 新增素材"}
        </button>
      </div>

      {adding && (
        <form ref={form} className="eden-card writing-form" onSubmit={(e) => void handleAddSource(e)}>
          <label className="form-field">
            <span>素材正文</span>
            <textarea
              className="eden-textarea"
              aria-label="素材正文"
              disabled={extracting}
              value={contentDraft}
              onChange={(e) => setContentDraft(e.target.value)}
              onPaste={(e) => {
                const text = e.clipboardData.getData("text/plain").trim();
                if (!contentDraft.trim() && /^https?:\/\/\S+$/i.test(text)) {
                  e.preventDefault();
                  void collect(text);
                }
              }}
              placeholder="粘贴摘录、网页链接（自动抓取），或直接拖入 Markdown / TXT / PDF…"
              rows={4}
              required
              autoFocus
            />
          </label>
          <label className="form-field">
            <span>来源链接或出处（可选）</span>
            <input
              className="inline-input"
              aria-label="素材来源"
              onPaste={e=>{
                const text=e.clipboardData.getData("text/plain").trim();
                if(!contentDraft.trim() && /^https?:\/\/\S+$/i.test(text)){
                  e.preventDefault();void collect(text);
                }
              }}
              disabled={extracting}
              value={originDraft}
              onChange={(e) => setOriginDraft(e.target.value)}
              placeholder="网址、书名或本地文件路径"
            />
          </label>
          {(extracting || (originDraft.trim() && !contentDraft.trim())) && (
            <button
              type="button"
              className="btn-ghost"
              disabled={extracting || !originDraft.trim() || !!contentDraft.trim()}
              onClick={() => void collect()}
            >
              {extracting ? "正在提取…" : "从链接或本地文件路径提取"}
            </button>
          )}
          <div className="drawer-create-actions">
            <button
              type="submit"
              className="btn-primary btn-xs"
              disabled={busy || !contentDraft.trim()}
            >
              保存素材
            </button>
            <button type="button" className="btn-ghost btn-xs" onClick={() => setAdding(false)}>
              取消
            </button>
          </div>
        </form>
      )}

      {error && (
        <p className="editor-status-banner" role="alert">
          {error}
        </p>
      )}
      {notice && !error && (
        <div className="editor-status-banner editor-status-banner-row" role="status">
          <span>{notice}</span>
          {noticeShowOutline && onOpenOutline && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => {
                setNoticeShowOutline(false);
                onOpenOutline();
              }}
            >
              查看构思
            </button>
          )}
        </div>
      )}

      {loading && <p className="empty-hint">正在读取素材…</p>}

      {!loading && data.sources.length === 0 && (
        <div className="empty-block">
          <p className="empty-block-title">暂无关联素材</p>
          <p className="empty-block-text">
            点击右上角「+ 新增素材」粘贴资料文本，展开后可直接划词高亮并转为构思卡。
          </p>
        </div>
      )}

      <div className="material-list">
        {data.sources.map((source) => {
          const highlights = data.highlights.filter((h) => h.source === source.id);
          const expanded = expandedSourceId === source.id;
          const segments = expanded ? buildHighlightSegments(source.content, highlights) : [];
          const activeSelection = selectionDraft?.sourceId === source.id ? selectionDraft : null;
          const kind = inferSourceKind(source.origin);
          const title = formatSourceTitle(source.origin, source.content, source.id);
          const originSub = formatOriginLabel(source.origin);

          return (
            <article
              key={source.id}
              className="eden-card material-card"
              data-source-id={source.id}
              data-expanded={expanded}
              data-traced={traceTarget?.kind === "highlight" && traceTarget.sourceId === source.id}
            >
              <header className="material-card-head">
                <div className="material-card-meta">
                  <span
                    className="source-kind-badge"
                    data-kind={kind}
                    title={sourceKindLabel(kind)}
                  >
                    {kind === "web" ? (
                      <GlobeIcon size={13} />
                    ) : kind === "doc" ? (
                      <FileIcon size={13} />
                    ) : kind === "chat" ? (
                      <ChatIcon size={13} />
                    ) : (
                      <QuoteIcon size={13} />
                    )}
                  </span>
                  <div className="material-title-stack">
                    <span className="material-card-title" title={source.origin || title}>
                      {title}
                    </span>
                    <span className="material-card-sub">
                      {[
                        originSub && originSub !== title ? originSub : "",
                        highlights.length > 0 ? `${highlights.length} 条摘录` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ") || sourceKindLabel(kind)}
                    </span>
                  </div>
                </div>
                <div className="material-card-actions">
                  <button
                    type="button"
                    className="btn-ghost btn-xs hover-reveal"
                    onClick={() => setExpandedSourceId(expanded ? null : source.id)}
                  >
                    {expanded ? "收起" : "阅读"}
                  </button>
                </div>
              </header>

              {!expanded && <p className="material-preview">{source.content}</p>}

              {expanded && (
                <div className="material-reader-wrap">
                  <div
                    ref={(el) => {
                      readerRefs.current[source.id] = el;
                    }}
                    className="material-reader"
                    aria-label={`素材 ${source.id} 阅读视图`}
                    onMouseUp={() => handleSelectionCapture(source.id, source.content)}
                    onKeyUp={() => handleSelectionCapture(source.id, source.content)}
                  >
                    {segments.map((seg) =>
                      seg.highlightIds.length > 0 ? (
                        <mark
                          key={`${seg.start}-${seg.end}`}
                          ref={(el) => {
                            for (const hid of seg.highlightIds) {
                              markRefs.current[hid] = el;
                            }
                          }}
                          className="source-mark"
                          data-highlight-id={seg.highlightIds[0]}
                          data-traced={
                            focusedHighlightId !== null &&
                            seg.highlightIds.includes(focusedHighlightId)
                          }
                        >
                          {seg.text}
                        </mark>
                      ) : (
                        <span key={`${seg.start}-${seg.end}`}>{seg.text}</span>
                      ),
                    )}
                  </div>

                  {activeSelection && (
                    <div className="selection-action-bar">
                      <button
                        className="btn-ghost btn-xs"
                        disabled={disabled || !editor}
                        onClick={() => {
                          if (!editor) return;
                          const citation = {
                            kind: "source" as const,
                            origin: source.origin || title,
                          };
                          let ok = target.current
                            ? editor.insertAtCursor(activeSelection.quote, target.current, citation)
                            : false;
                          let appended = false;
                          if (!ok) {
                            const end = editor.view.state.doc.length;
                            editor.view.dispatch({
                              selection: { anchor: end },
                              scrollIntoView: true,
                            });
                            ok = editor.insertAtCursor(
                              activeSelection.quote,
                              editor.captureTarget(),
                              citation,
                            );
                            appended = ok;
                          }
                          if (ok) {
                            setSelectionDraft(null);
                            setNoticeShowOutline(false);
                            setNotice(appended ? "已引用到文末" : "已引用到正文");
                            editor.view.focus();
                          } else {
                            setNoticeShowOutline(false);
                            setNotice("暂时无法插入正文，请稍后重试");
                          }
                        }}
                      >
                        引用到正文
                      </button>
                      <span className="selection-quote-preview" title={activeSelection.quote}>
                        已选 {activeSelection.quote.length} 字：{activeSelection.quote}
                      </span>
                      <button
                        type="button"
                        className="btn-primary btn-xs"
                        disabled={busy}
                        onClick={() => void handleCreateHighlight()}
                      >
                        存为摘录
                      </button>
                    </div>
                  )}

                  {highlights.length > 0 && (
                    <div className="highlight-list" aria-label={`素材 ${source.id} 高亮列表`}>
                      {highlights.map((h) => (
                        <div
                          key={h.id}
                          className="highlight-row"
                          data-highlight-id={h.id}
                          data-traced={focusedHighlightId === h.id}
                        >
                          <div className="highlight-row-body">
                            <blockquote className="highlight-quote">{h.quote}</blockquote>
                          </div>
                          <button
                            type="button"
                            className="btn-ghost btn-xs hover-reveal"
                            disabled={busy}
                            onClick={() => void handleHighlightToIdea(source.id, h.id, h.quote)}
                          >
                            生成构思卡
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
