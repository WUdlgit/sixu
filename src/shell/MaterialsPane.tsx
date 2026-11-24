/**
 * 素材窗格（阶段 7d）：
 * 展示本文关联/共享素材卡片、新增素材、阅读视图划词生成 UTF-16 高亮、从高亮一键生成构思卡，
 * 并响应来自章节条目/构思卡的来源追溯定位。
 */

import { useEffect, useRef, useState } from "react";
import { buildHighlightSegments, measureSelectionUtf16 } from "../writing/highlightSegments";
import type { TraceTarget, WritingContextController } from "../writing/useWritingContext";

interface MaterialsPaneProps {
  writing: WritingContextController;
  traceTarget: TraceTarget | null;
  onIdeaCreated?: () => void;
}

export function MaterialsPane({ writing, traceTarget, onIdeaCreated }: MaterialsPaneProps) {
  const { articleId, data, loading, busy, error } = writing;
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

  const readerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const markRefs = useRef<Record<number, HTMLElement | null>>({});

  // 当只有 1 篇素材或切换文章时，默认展开第一篇方便阅读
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

  // 响应来源追溯：自动展开目标素材并滚动定位到目标高亮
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
      setNotice("已生成高亮");
    }
  }

  async function handleHighlightToIdea(sourceId: number, highlightId: number, quote: string) {
    const ok = await writing.addIdea(quote, sourceId, highlightId);
    if (ok) {
      setNotice("已从高亮生成构思卡");
      onIdeaCreated?.();
    }
  }

  if (articleId === null) {
    return (
      <div className="pane-placeholder">
        <h2>素材</h2>
        <p>请先打开一篇已建档的 Markdown 文稿，查看本文关联与共享素材、划词高亮并转为构思卡。</p>
      </div>
    );
  }

  return (
    <section className="writing-pane" aria-label="素材窗格内容">
      <div className="writing-pane-bar">
        <span className="writing-pane-count">共 {data.sources.length} 条素材</span>
        <button
          type="button"
          className="toolbar-btn toolbar-btn-primary"
          disabled={busy}
          onClick={() => setAdding((v) => !v)}
        >
          {adding ? "收起表单" : "+ 新增素材"}
        </button>
      </div>

      {adding && (
        <form className="eden-card writing-form" onSubmit={(e) => void handleAddSource(e)}>
          <label className="form-field">
            <span>素材正文</span>
            <textarea
              className="eden-textarea"
              aria-label="素材正文"
              value={contentDraft}
              onChange={(e) => setContentDraft(e.target.value)}
              placeholder="粘贴摘录、资料或原始文本…"
              rows={4}
              required
            />
          </label>
          <label className="form-field">
            <span>来源链接或出处（可选）</span>
            <input
              className="inline-input"
              aria-label="素材来源"
              value={originDraft}
              onChange={(e) => setOriginDraft(e.target.value)}
              placeholder="例如：https://... 或书名/章节"
            />
          </label>
          <div className="drawer-create-actions">
            <button
              type="submit"
              className="toolbar-btn toolbar-btn-primary"
              disabled={busy || !contentDraft.trim()}
            >
              保存素材
            </button>
            <button type="button" className="toolbar-btn" onClick={() => setAdding(false)}>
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
        <p className="editor-status-banner" role="status">
          {notice}
        </p>
      )}

      {loading && <p className="placeholder-card-text">正在读取素材…</p>}

      {!loading && data.sources.length === 0 && (
        <div className="placeholder-card">
          <p className="placeholder-card-title">暂无关联素材</p>
          <p className="placeholder-card-text">
            点击右上角「+ 新增素材」粘贴资料文本，展开后可直接划词生成高亮并转为构思卡。
          </p>
        </div>
      )}

      <div className="material-list">
        {data.sources.map((source) => {
          const highlights = data.highlights.filter((h) => h.source === source.id);
          const expanded = expandedSourceId === source.id;
          const segments = expanded ? buildHighlightSegments(source.content, highlights) : [];
          const activeSelection = selectionDraft?.sourceId === source.id ? selectionDraft : null;

          return (
            <article
              key={source.id}
              className="eden-card material-card"
              data-source-id={source.id}
              data-traced={traceTarget?.kind === "highlight" && traceTarget.sourceId === source.id}
            >
              <header className="material-card-head">
                <div className="material-card-meta">
                  <span className="meta-pill">素材 #{source.id}</span>
                  {source.origin && (
                    <span className="material-origin" title={source.origin}>
                      {source.origin}
                    </span>
                  )}
                </div>
                <div className="material-card-actions">
                  <span className="meta-muted">{highlights.length} 处高亮</span>
                  <button
                    type="button"
                    className="toolbar-btn toolbar-btn-ghost"
                    onClick={() => setExpandedSourceId(expanded ? null : source.id)}
                  >
                    {expanded ? "收起" : "阅读"}
                  </button>
                </div>
              </header>

              {!expanded && (
                <p className="material-preview">{source.content}</p>
              )}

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
                      <span className="selection-quote-preview" title={activeSelection.quote}>
                        已选 ({activeSelection.start}–{activeSelection.end})：{activeSelection.quote}
                      </span>
                      <button
                        type="button"
                        className="toolbar-btn toolbar-btn-primary"
                        disabled={busy}
                        onClick={() => void handleCreateHighlight()}
                      >
                        生成高亮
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
                            <span className="meta-muted">
                              #{h.id} · {h.start_utf16}–{h.end_utf16}
                            </span>
                            <blockquote className="highlight-quote">{h.quote}</blockquote>
                          </div>
                          <button
                            type="button"
                            className="toolbar-btn"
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
