/**
 * 讨论历史与来源追溯视图（阶段 7d 过渡，阶段 7e 叠加流式对话与选区修改确认）：
 * 展示本文关联的历史讨论及消息，支持响应章节条目的“追溯讨论”高亮定位，并可将消息放入章节。
 */

import { useEffect, useRef, useState } from "react";
import type { TraceTarget, WritingContextController } from "../writing/useWritingContext";

interface DiscussionPreviewPaneProps {
  writing: WritingContextController;
  traceTarget: TraceTarget | null;
}

export function DiscussionPreviewPane({ writing, traceTarget }: DiscussionPreviewPaneProps) {
  const { articleId, data, busy } = writing;
  const [activeDiscussionId, setActiveDiscussionId] = useState<number | null>(null);
  const [tracedMessageId, setTracedMessageId] = useState<number | null>(null);
  const [targetChapterId, setTargetChapterId] = useState<number>(0);
  const messageRefs = useRef<Record<number, HTMLElement | null>>({});

  useEffect(() => {
    setTracedMessageId(null);
    if (data.discussions.length > 0) {
      setActiveDiscussionId((prev) =>
        prev !== null && data.discussions.some((d) => d.id === prev)
          ? prev
          : data.discussions[0].id,
      );
    } else {
      setActiveDiscussionId(null);
    }
  }, [articleId, data.discussions]);

  useEffect(() => {
    if (data.chapters.length > 0) {
      setTargetChapterId((prev) =>
        data.chapters.some((c) => c.id === prev) ? prev : data.chapters[0].id,
      );
    } else {
      setTargetChapterId(0);
    }
  }, [data.chapters]);

  useEffect(() => {
    if (!traceTarget || traceTarget.kind !== "message") return;
    setActiveDiscussionId(traceTarget.discussionId);
    setTracedMessageId(traceTarget.messageId);
    window.requestAnimationFrame(() => {
      messageRefs.current[traceTarget.messageId]?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }, [traceTarget]);

  if (articleId === null) {
    return (
      <div className="pane-placeholder">
        <h2>讨论</h2>
        <p>请先打开一篇已建档文稿，查看历史讨论与消息追溯（流式对话将于阶段 7e 迁入本窗格）。</p>
      </div>
    );
  }

  const visibleMessages = data.messages.filter((m) => m.discussion === activeDiscussionId);

  return (
    <section className="writing-pane" aria-label="讨论历史窗格内容">
      <div className="writing-pane-bar">
        <span className="writing-pane-count">历史讨论（{data.discussions.length}）</span>
        <span className="placeholder-tag">阶段 7e 接入流式对话</span>
      </div>

      {data.discussions.length === 0 ? (
        <div className="placeholder-card">
          <p className="placeholder-card-title">暂无关联讨论</p>
          <p className="placeholder-card-text">
            当前文章还没有历史讨论记录；可在正文窗格底部发起讨论，或导入旧版备份找回历史会话。
          </p>
        </div>
      ) : (
        <>
          <div className="discussion-tabs" role="tablist" aria-label="本文讨论列表">
            {data.discussions.map((d) => (
              <button
                key={d.id}
                type="button"
                role="tab"
                className="drawer-tab"
                aria-selected={activeDiscussionId === d.id}
                onClick={() => setActiveDiscussionId(d.id)}
              >
                {d.title}
              </button>
            ))}
          </div>

          <div className="message-list" aria-label="讨论消息列表">
            {visibleMessages.map((msg) => (
              <article
                key={msg.id}
                ref={(el) => {
                  messageRefs.current[msg.id] = el;
                }}
                className="eden-card message-card"
                data-message-id={msg.id}
                data-traced={tracedMessageId === msg.id}
              >
                <div className="idea-card-top">
                  <span className="meta-pill">
                    {msg.role === "user" ? "我" : msg.role === "assistant" ? "助手" : msg.role}
                  </span>
                  <span className="meta-muted">
                    消息 #{msg.id}
                    {msg.legacy_sync_id ? ` · ${msg.legacy_sync_id}` : ""}
                  </span>
                </div>
                <p className="idea-text">{msg.body}</p>
                {data.chapters.length > 0 && targetChapterId > 0 && (
                  <div className="idea-card-actions">
                    <button
                      type="button"
                      className="toolbar-btn"
                      disabled={busy}
                      onClick={() => void writing.placeMessage(targetChapterId, msg.discussion, msg.id)}
                    >
                      放入章节
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
