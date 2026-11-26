/**
 * 构思与章节窗格（Eden 折叠触发 + Popover 归入 + hover 显隐轻量操作）：
 * 彻底移除常驻 <select> 与满屏带框按钮，保留完整构思卡增删改、章节拖动/按钮排序、
 * 构思/讨论归入章节及来源追溯功能。
 */

import { useRef, useState } from "react";
import type {
  ChapterEntry,
  IdeaItem,
  WritingContextController,
} from "../writing/useWritingContext";
import { ConfirmDialog } from "./ConfirmDialog";
import { PopoverMenu } from "./PopoverMenu";

interface OutlinePaneProps {
  writing: WritingContextController;
  onTraceHighlight: (sourceId: number, highlightId?: number) => void;
  onTraceMessage: (discussionId: number, messageId: number) => void;
}

function reorderArray<T>(list: readonly T[], fromIndex: number, toIndex: number): T[] {
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function OutlinePane({
  writing,
  onTraceHighlight,
  onTraceMessage,
}: OutlinePaneProps) {
  const { articleId, data, loading, busy, error } = writing;

  const [creatingIdea, setCreatingIdea] = useState(false);
  const [ideaDraft, setIdeaDraft] = useState("");
  const [editingIdeaId, setEditingIdeaId] = useState<number | null>(null);
  const [editingIdeaText, setEditingIdeaText] = useState("");

  const [creatingChapter, setCreatingChapter] = useState(false);
  const [chapterDraft, setChapterDraft] = useState("");
  const [renamingChapterId, setRenamingChapterId] = useState<number | null>(null);
  const [renamingChapterTitle, setRenamingChapterTitle] = useState("");

  const [dragChapterId, setDragChapterId] = useState<number | null>(null);
  const [dragOverChapterId, setDragOverChapterId] = useState<number | null>(null);
  const [dragItem, setDragItem] = useState<{ chapterId: number; itemId: number } | null>(null);
  const [dragOverItemId, setDragOverItemId] = useState<number | null>(null);
  const [pendingDeleteIdea, setPendingDeleteIdea] = useState<IdeaItem | null>(null);
  const [notice, setNotice] = useState("");
  const noticeTimerRef = useRef<number | null>(null);

  function showNotice(text: string) {
    setNotice(text);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 2400);
  }

  if (articleId === null) {
    return (
      <div className="pane-empty-state">
        <h2>构思与章节</h2>
        <p>请先打开一篇已建档的 Markdown 文稿，整理构思卡、编排章节顺序并追溯条目来源。</p>
      </div>
    );
  }

  const placedIdeaIds = new Set(
    data.items.map((item) => item.idea).filter((id): id is number => id !== null),
  );
  const ideaMap = new Map(data.ideas.map((idea) => [idea.id, idea]));
  const highlightMap = new Map(data.highlights.map((h) => [h.id, h]));
  const sourceMap = new Map(data.sources.map((s) => [s.id, s]));
  const discussionMap = new Map(data.discussions.map((d) => [d.id, d]));
  const messageMap = new Map(data.messages.map((m) => [m.id, m]));

  async function handleCreateIdea(event: React.FormEvent) {
    event.preventDefault();
    const ok = await writing.addIdea(ideaDraft, null, null);
    if (ok) {
      setIdeaDraft("");
      setCreatingIdea(false);
    }
  }

  async function handleSaveIdea(ideaId: number) {
    const ok = await writing.editIdea(ideaId, editingIdeaText);
    if (ok) setEditingIdeaId(null);
  }

  async function handleCreateChapter(event: React.FormEvent) {
    event.preventDefault();
    const ok = await writing.addChapter(chapterDraft);
    if (ok) {
      setChapterDraft("");
      setCreatingChapter(false);
    }
  }

  async function handleSaveChapterTitle(chapterId: number) {
    const ok = await writing.renameChapter(chapterId, renamingChapterTitle);
    if (ok) setRenamingChapterId(null);
  }

  async function moveChapter(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= data.chapters.length) return;
    const orderedIds = reorderArray(
      data.chapters.map((c) => c.id),
      fromIndex,
      toIndex,
    );
    await writing.reorderChapters(orderedIds);
  }

  async function moveItem(
    chapterId: number,
    items: ChapterEntry[],
    fromIndex: number,
    toIndex: number,
  ) {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= items.length) return;
    const orderedIds = reorderArray(
      items.map((i) => i.id),
      fromIndex,
      toIndex,
    );
    await writing.reorderItems(chapterId, orderedIds);
  }

  function resolveIdeaTrace(idea: IdeaItem): { sourceId: number; highlightId?: number } | null {
    if (idea.highlight !== null) {
      const hl = highlightMap.get(idea.highlight);
      if (hl) return { sourceId: hl.source, highlightId: hl.id };
    }
    if (idea.source !== null) {
      return { sourceId: idea.source };
    }
    return null;
  }

  return (
    <section className="writing-pane" aria-label="构思与章节窗格内容">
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
      {loading && <p className="empty-hint">正在读取构思与章节…</p>}

      {/* 构思卡区块 */}
      <div className="writing-section">
        <header className="writing-section-head">
          <h3>
            构思卡 <span className="section-count">{data.ideas.length}</span>
          </h3>
          <button
            type="button"
            className="btn-ghost btn-xs"
            disabled={busy}
            onClick={() => setCreatingIdea((v) => !v)}
          >
            {creatingIdea ? "取消" : "+ 新构思"}
          </button>
        </header>

        {creatingIdea && (
          <form className="inline-create-row" onSubmit={(e) => void handleCreateIdea(e)}>
            <input
              className="inline-input"
              aria-label="新建构思卡内容"
              value={ideaDraft}
              onChange={(e) => setIdeaDraft(e.target.value)}
              placeholder="记录一条新构思，回车添加…"
              onKeyDown={(e) => {
                if (e.key === "Escape") setCreatingIdea(false);
              }}
              autoFocus
            />
            <button
              type="submit"
              className="btn-primary btn-xs"
              disabled={busy || !ideaDraft.trim()}
            >
              添加构思
            </button>
          </form>
        )}

        {data.ideas.length === 0 ? (
          <p className="meta-muted">暂无构思卡，可点击右上角新建或在素材高亮处一键生成。</p>
        ) : (
          <div className="idea-list" aria-label="构思卡列表">
            {data.ideas.map((idea) => {
              const unplaced = !placedIdeaIds.has(idea.id);
              const trace = resolveIdeaTrace(idea);

              return (
                <article key={idea.id} className="eden-card idea-card" data-idea-id={idea.id}>
                  {editingIdeaId === idea.id ? (
                    <div className="writing-form">
                      <textarea
                        className="eden-textarea"
                        aria-label="编辑构思卡"
                        value={editingIdeaText}
                        onChange={(e) => setEditingIdeaText(e.target.value)}
                        rows={3}
                        autoFocus
                      />
                      <div className="drawer-create-actions">
                        <button
                          type="button"
                          className="btn-primary btn-xs"
                          disabled={busy || !editingIdeaText.trim()}
                          onClick={() => void handleSaveIdea(idea.id)}
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => setEditingIdeaId(null)}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="idea-text">{idea.text}</p>
                      <div className="idea-card-top">
                        <span className="idea-meta-lead">
                          <span className="kind-dot" data-kind="quote" aria-hidden="true" />
                          <span className="card-id-tag">构思</span>
                        </span>
                        {unplaced && <span className="status-tag-warn">未归章节</span>}
                      </div>
                      <div className="idea-card-actions card-hover-actions">
                        {trace && (
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            onClick={() => onTraceHighlight(trace.sourceId, trace.highlightId)}
                          >
                            追溯摘录
                          </button>
                        )}
                        {data.chapters.length > 0 && (
                          <PopoverMenu
                            label="放入章节"
                            ariaLabel={`选择构思 ${idea.id} 归入章节`}
                            triggerClassName="btn-ghost btn-xs"
                            disabled={busy}
                            items={data.chapters.map((ch) => ({
                              value: String(ch.id),
                              label: ch.title,
                            }))}
                            onSelect={async (chId) => {
                              const chapter = data.chapters.find((c) => c.id === Number(chId));
                              const ok = await writing.placeIdea(Number(chId), idea.id);
                              if (ok && chapter) showNotice(`已放入「${chapter.title}」`);
                            }}
                          />
                        )}
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          disabled={busy}
                          onClick={() => {
                            setEditingIdeaId(idea.id);
                            setEditingIdeaText(idea.text);
                          }}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="btn-ghost-danger btn-xs"
                          disabled={busy}
                          onClick={() => setPendingDeleteIdea(idea)}
                        >
                          删除
                        </button>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* 章节与条目区块 */}
      <div className="writing-section">
        <header className="writing-section-head">
          <h3>
            章节编排 <span className="section-count">{data.chapters.length}</span>
          </h3>
          <button
            type="button"
            className="btn-ghost btn-xs"
            disabled={busy}
            onClick={() => setCreatingChapter((v) => !v)}
          >
            {creatingChapter ? "取消" : "+ 新章节"}
          </button>
        </header>

        {creatingChapter && (
          <form className="inline-create-row" onSubmit={(e) => void handleCreateChapter(e)}>
            <input
              className="inline-input"
              aria-label="新建章节标题"
              value={chapterDraft}
              onChange={(e) => setChapterDraft(e.target.value)}
              placeholder="输入新章节标题，回车新建…"
              onKeyDown={(e) => {
                if (e.key === "Escape") setCreatingChapter(false);
              }}
              autoFocus
            />
            <button
              type="submit"
              className="btn-primary btn-xs"
              disabled={busy || !chapterDraft.trim()}
            >
              新建章节
            </button>
          </form>
        )}

        {data.chapters.length === 0 ? (
          <p className="meta-muted">暂无章节，新建后可将构思卡或讨论消息放入并拖动排序。</p>
        ) : (
          <div className="chapter-list" aria-label="章节列表">
            {data.chapters.map((chapter, chapterIndex) => {
              const chapterItems = data.items.filter((item) => item.chapter === chapter.id);

              return (
                <article
                  key={chapter.id}
                  className="eden-card chapter-card"
                  data-chapter-id={chapter.id}
                  data-dragging={dragChapterId === chapter.id || undefined}
                  data-drag-over={
                    dragChapterId !== null &&
                    dragChapterId !== chapter.id &&
                    dragOverChapterId === chapter.id
                      ? "true"
                      : undefined
                  }
                  draggable={!busy && renamingChapterId !== chapter.id}
                  onDragStart={() => setDragChapterId(chapter.id)}
                  onDragOver={(e) => {
                    if (dragChapterId !== null && dragChapterId !== chapter.id) {
                      e.preventDefault();
                      if (dragOverChapterId !== chapter.id) setDragOverChapterId(chapter.id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverChapterId === chapter.id) setDragOverChapterId(null);
                  }}
                  onDrop={(e) => {
                    if (dragChapterId === null || dragChapterId === chapter.id) return;
                    e.preventDefault();
                    const fromIdx = data.chapters.findIndex((c) => c.id === dragChapterId);
                    setDragChapterId(null);
                    setDragOverChapterId(null);
                    if (fromIdx !== -1) void moveChapter(fromIdx, chapterIndex);
                  }}
                  onDragEnd={() => {
                    setDragChapterId(null);
                    setDragOverChapterId(null);
                  }}
                >
                  <header className="chapter-head">
                    {renamingChapterId === chapter.id ? (
                      <div className="inline-form">
                        <input
                          className="inline-input inline-input-compact"
                          aria-label="重命名章节标题"
                          value={renamingChapterTitle}
                          onChange={(e) => setRenamingChapterTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setRenamingChapterId(null);
                          }}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="btn-primary btn-xs"
                          disabled={busy || !renamingChapterTitle.trim()}
                          onClick={() => void handleSaveChapterTitle(chapter.id)}
                        >
                          确定
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => setRenamingChapterId(null)}
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="chapter-title-wrap">
                          <span className="drag-handle" title="拖动调整章节顺序">
                            ⋮⋮
                          </span>
                          <h4 className="chapter-title">{chapter.title}</h4>
                        </div>
                        <div className="chapter-actions card-hover-actions">
                          {data.messages.length > 0 && (
                            <PopoverMenu
                              label="+ 消息"
                              ariaLabel={`选择讨论消息放入章节 ${chapter.title}`}
                              align="right"
                              triggerClassName="btn-ghost btn-xs"
                              disabled={busy}
                              showChevron={false}
                              items={data.messages.map((m) => ({
                                value: `${m.discussion}:${m.id}`,
                                label: `${m.role === "user" ? "我" : "助手"}：${m.body.slice(0, 28)}`,
                              }))}
                              onSelect={(key) => {
                                const [dId, mId] = key.split(":").map(Number);
                                if (dId && mId) void writing.placeMessage(chapter.id, dId, mId);
                              }}
                            />
                          )}
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            disabled={busy || chapterIndex === 0}
                            aria-label={`上移章节 ${chapter.title}`}
                            title="上移章节"
                            onClick={() => void moveChapter(chapterIndex, chapterIndex - 1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            disabled={busy || chapterIndex === data.chapters.length - 1}
                            aria-label={`下移章节 ${chapter.title}`}
                            title="下移章节"
                            onClick={() => void moveChapter(chapterIndex, chapterIndex + 1)}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            disabled={busy}
                            onClick={() => {
                              setRenamingChapterId(chapter.id);
                              setRenamingChapterTitle(chapter.title);
                            }}
                          >
                            改名
                          </button>
                        </div>
                      </>
                    )}
                  </header>

                  <div className="chapter-items" aria-label={`章节 ${chapter.title} 条目`}>
                    {chapterItems.length === 0 && (
                      <p className="meta-muted">本章节暂无条目。</p>
                    )}

                    {chapterItems.map((entry, itemIndex) => {
                      const linkedIdea = entry.idea !== null ? ideaMap.get(entry.idea) : undefined;
                      const linkedMessage =
                        entry.message !== null ? messageMap.get(entry.message) : undefined;
                      const linkedDiscussion =
                        entry.discussion !== null
                          ? discussionMap.get(entry.discussion)
                          : linkedMessage
                            ? discussionMap.get(linkedMessage.discussion)
                            : undefined;
                      const linkedSource =
                        entry.source !== null ? sourceMap.get(entry.source) : undefined;
                      const ideaTrace = linkedIdea ? resolveIdeaTrace(linkedIdea) : null;
                      const sourceTrace =
                        ideaTrace ??
                        (entry.source !== null ? { sourceId: entry.source } : null);

                      const displayBody =
                        linkedIdea?.text ??
                        entry.passage ??
                        linkedMessage?.body ??
                        linkedSource?.content ??
                        `条目 #${entry.id}`;

                      return (
                        <div
                          key={entry.id}
                          className="chapter-item-row"
                          data-item-id={entry.id}
                          data-dragging={dragItem?.itemId === entry.id || undefined}
                          data-drag-over={
                            dragItem !== null &&
                            dragItem.chapterId === chapter.id &&
                            dragItem.itemId !== entry.id &&
                            dragOverItemId === entry.id
                              ? "true"
                              : undefined
                          }
                          draggable={!busy}
                          onDragStart={(e) => {
                            e.stopPropagation();
                            setDragItem({ chapterId: chapter.id, itemId: entry.id });
                          }}
                          onDragOver={(e) => {
                            if (
                              dragItem &&
                              dragItem.chapterId === chapter.id &&
                              dragItem.itemId !== entry.id
                            ) {
                              e.preventDefault();
                              e.stopPropagation();
                              if (dragOverItemId !== entry.id) setDragOverItemId(entry.id);
                            }
                          }}
                          onDragLeave={() => {
                            if (dragOverItemId === entry.id) setDragOverItemId(null);
                          }}
                          onDrop={(e) => {
                            if (
                              !dragItem ||
                              dragItem.chapterId !== chapter.id ||
                              dragItem.itemId === entry.id
                            ) {
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            const fromIdx = chapterItems.findIndex((i) => i.id === dragItem.itemId);
                            setDragItem(null);
                            setDragOverItemId(null);
                            if (fromIdx !== -1) {
                              void moveItem(chapter.id, chapterItems, fromIdx, itemIndex);
                            }
                          }}
                          onDragEnd={() => {
                            setDragItem(null);
                            setDragOverItemId(null);
                          }}
                        >
                          <div className="chapter-item-main">
                            <p className="chapter-item-text">{displayBody}</p>
                            <div className="chapter-item-tags">
                              <span className="drag-handle" title="拖动调整条目顺序">
                                ⋮⋮
                              </span>
                              {linkedIdea && (
                                <span className="chapter-source-tag">
                                  <span className="kind-dot" data-kind="quote" aria-hidden="true" />
                                  构思
                                </span>
                              )}
                              {linkedMessage && (
                                <span className="chapter-source-tag">
                                  <span className="kind-dot" data-kind="chat" aria-hidden="true" />
                                  讨论 · {linkedDiscussion?.title ?? "历史对话"}
                                </span>
                              )}
                              {linkedSource && !linkedIdea && (
                                <span className="chapter-source-tag">
                                  <span className="kind-dot" data-kind="doc" aria-hidden="true" />
                                  素材
                                </span>
                              )}
                            </div>
                            {linkedMessage && entry.passage && entry.passage !== linkedMessage.body && (
                              <p className="meta-muted">原讨论：{linkedMessage.body}</p>
                            )}
                          </div>

                          <div className="chapter-item-actions item-hover-actions">
                            {sourceTrace && (
                              <button
                                type="button"
                                className="btn-ghost btn-xs"
                                onClick={() =>
                                  onTraceHighlight(sourceTrace.sourceId, sourceTrace.highlightId)
                                }
                              >
                                追溯原文
                              </button>
                            )}
                            {linkedMessage && (
                              <button
                                type="button"
                                className="btn-ghost btn-xs"
                                onClick={() =>
                                  onTraceMessage(linkedMessage.discussion, linkedMessage.id)
                                }
                              >
                                追溯讨论
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              disabled={busy || itemIndex === 0}
                              aria-label={`上移条目 ${entry.id}`}
                              onClick={() =>
                                void moveItem(chapter.id, chapterItems, itemIndex, itemIndex - 1)
                              }
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              disabled={busy || itemIndex === chapterItems.length - 1}
                              aria-label={`下移条目 ${entry.id}`}
                              onClick={() =>
                                void moveItem(chapter.id, chapterItems, itemIndex, itemIndex + 1)
                              }
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className="btn-ghost-danger btn-xs"
                              disabled={busy}
                              onClick={() => void writing.deleteItem(entry.id)}
                            >
                              移除
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={pendingDeleteIdea !== null}
        title="删除这条构思卡？"
        description={
          pendingDeleteIdea
            ? `「${pendingDeleteIdea.text.slice(0, 36)}${pendingDeleteIdea.text.length > 36 ? "…" : ""}」将被删除；若已有章节引用它，对应条目也会一并移除。`
            : "该构思卡将被永久删除。"
        }
        confirmLabel="确认删除"
        busy={busy}
        onCancel={() => setPendingDeleteIdea(null)}
        onConfirm={() => {
          const target = pendingDeleteIdea;
          setPendingDeleteIdea(null);
          if (target) {
            void writing.deleteIdea(target.id).then((ok) => {
              if (ok) showNotice("已删除构思卡");
            });
          }
        }}
      />
    </section>
  );
}
