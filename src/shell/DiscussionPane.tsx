/**
 * 正式讨论窗格（阶段 7e）：
 * 融合本文历史讨论列表、消息流式显示、停止生成、把回答放入章节、来源追溯定位，
 * 以及选区修改差异确认卡片（完整沿用阶段 6 的版本、选区、组合输入与未保存草稿保护）。
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { Proposal } from "../editor/ai-panel";
import type { SourceEditor } from "../editor/document";
import type {
  DiscussionItem,
  MessageItem,
  TraceTarget,
  WritingContextController,
} from "../writing/useWritingContext";
import type { AiRunStatus } from "./StatusBar";

type Progress = { kind: "ready" } | { kind: "delta"; text: string };
type DiscussionSnapshot = { discussions: DiscussionItem[]; messages: MessageItem[] };

interface DiscussionPaneProps {
  editor: SourceEditor | null;
  disabled: boolean;
  writing: WritingContextController;
  traceTarget: TraceTarget | null;
  acceptProposal: (proposal: Proposal) => Promise<string>;
  onAiStatusChange: (status: AiRunStatus) => void;
}

export function DiscussionPane({
  editor,
  disabled,
  writing,
  traceTarget,
  acceptProposal,
  onAiStatusChange,
}: DiscussionPaneProps) {
  const [prompt, setPrompt] = useState("");
  const [reply, setReply] = useState("");
  const [status, setStatus] = useState("");
  const [running, setRunning] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [discussionId, setDiscussionId] = useState<number | null>(null);
  const [snapshot, setSnapshot] = useState<DiscussionSnapshot>({ discussions: [], messages: [] });
  const [tracedMessageId, setTracedMessageId] = useState<number | null>(null);
  const [targetChapterId, setTargetChapterId] = useState<number>(0);

  const liveRef = useRef(false);
  const activeRef = useRef<{ id: string; ready: boolean; stop: boolean } | null>(null);
  const messageRefs = useRef<Record<number, HTMLElement | null>>({});

  async function refreshDiscussions(articleId: number) {
    const data = await invoke<DiscussionSnapshot>("article_discussions", { id: articleId });
    if (liveRef.current) {
      setSnapshot(data);
    }
  }

  function stop() {
    const job = activeRef.current;
    if (!job) return;
    job.stop = true;
    if (job.ready) {
      void invoke("cancel_ai", { id: job.id }).catch((e) => {
        if (liveRef.current) setStatus(String(e));
      });
    }
  }

  useEffect(() => {
    liveRef.current = true;
    setProposal(null);
    setReply("");
    setStatus("");
    setTracedMessageId(null);
    setDiscussionId(null);
    if (editor) {
      void refreshDiscussions(editor.article.id).catch((e) => {
        if (liveRef.current) setStatus(String(e));
      });
    } else {
      setSnapshot({ discussions: [], messages: [] });
    }
    return () => {
      liveRef.current = false;
      stop();
      onAiStatusChange("idle");
    };
  }, [editor, onAiStatusChange]);

  useEffect(() => {
    if (writing.data.chapters.length > 0) {
      setTargetChapterId((prev) =>
        writing.data.chapters.some((c) => c.id === prev) ? prev : writing.data.chapters[0].id,
      );
    } else {
      setTargetChapterId(0);
    }
  }, [writing.data.chapters]);

  // 响应章节条目的“追溯讨论”
  useEffect(() => {
    if (!traceTarget || traceTarget.kind !== "message") return;
    setDiscussionId(traceTarget.discussionId);
    setTracedMessageId(traceTarget.messageId);
    window.requestAnimationFrame(() => {
      messageRefs.current[traceTarget.messageId]?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }, [traceTarget]);

  async function send(mode: "chat" | "edit") {
    if (!editor || activeRef.current || !prompt.trim() || editor.view.composing) return;
    const target = editor.captureTarget();
    if (mode === "edit" && !target.original) {
      setStatus("请先在正文中选择要修改的文字。");
      return;
    }

    const job = { id: crypto.randomUUID(), ready: false, stop: false };
    activeRef.current = job;
    setProposal(null);
    setReply("");
    setStatus("正在连接");
    setRunning(true);
    onAiStatusChange("connecting");

    const progress = new Channel<Progress>();
    progress.onmessage = (event) => {
      if (activeRef.current !== job) return;
      if (event.kind === "ready") {
        job.ready = true;
        if (job.stop) {
          stop();
        } else if (liveRef.current) {
          setStatus("生成中");
          onAiStatusChange("streaming");
        }
      } else if (liveRef.current && !job.stop) {
        setReply((prev) => prev + event.text);
      }
    };

    try {
      const answer = await invoke<{ text: string; discussion: number | null }>("stream_ai", {
        request: {
          id: job.id,
          article: editor.article.id,
          discussion: mode === "chat" ? discussionId : null,
          mode,
          prompt,
          context: mode === "chat" ? editor.view.state.doc.toString() : target.original,
        },
        progress,
      });
      if (!liveRef.current) return;
      setReply(answer.text);
      if (mode === "edit") {
        setProposal({ ...target, replacement: answer.text.replace(/\r\n?/g, "\n") });
        setStatus("修改待确认");
      } else {
        setDiscussionId(answer.discussion);
        await refreshDiscussions(editor.article.id);
        await writing.refresh();
        setReply("");
        setStatus("讨论已保存");
      }
    } catch (e) {
      if (liveRef.current) setStatus(String(e));
    } finally {
      if (activeRef.current === job) activeRef.current = null;
      if (liveRef.current) {
        setRunning(false);
        onAiStatusChange("idle");
      }
    }
  }

  async function applyProposal() {
    if (!proposal) return;
    setProposal(null);
    setStatus("正在应用");
    setReply("");
    try {
      setStatus(await acceptProposal(proposal));
    } catch (e) {
      setStatus(String(e));
    }
  }

  async function handlePlaceMessage(msg: MessageItem) {
    if (!targetChapterId) return;
    const ok = await writing.placeMessage(targetChapterId, msg.discussion, msg.id);
    if (ok) {
      setStatus("已将消息放入章节");
    }
  }

  if (!editor) {
    return (
      <div className="pane-placeholder">
        <h2>讨论</h2>
        <p>请先打开一篇 Markdown 文稿，即可围绕当前正文连续讨论或生成选区修改建议。</p>
      </div>
    );
  }

  const visibleMessages = snapshot.messages.filter((m) => m.discussion === discussionId);

  return (
    <section className="writing-pane discussion-pane" aria-label="讨论窗格内容">
      <div className="discussion-top-bar">
        <label className="discussion-select-label">
          <span>本文讨论</span>
          <select
            className="eden-select"
            disabled={running || disabled}
            value={discussionId ?? ""}
            onChange={(e) => {
              setDiscussionId(e.target.value ? Number(e.target.value) : null);
              setStatus("");
              setReply("");
              setProposal(null);
              setTracedMessageId(null);
            }}
          >
            <option value="">新讨论</option>
            {snapshot.discussions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        </label>

        {writing.data.chapters.length > 0 && (
          <label className="discussion-chapter-picker">
            <span>归入章节</span>
            <select
              className="eden-select"
              aria-label="讨论归入目标章节"
              value={targetChapterId}
              onChange={(e) => setTargetChapterId(Number(e.target.value))}
            >
              {writing.data.chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="message-list" aria-label="讨论消息列表">
        {visibleMessages.length === 0 && !reply && !proposal && (
          <div className="placeholder-card">
            <p className="placeholder-card-title">
              {discussionId === null ? "新讨论" : "暂无消息"}
            </p>
            <p className="placeholder-card-text">
              输入问题即可结合当前正文流式讨论；在正文中选中文字后点击「生成选区修改」，将在下方生成差异确认卡片。
            </p>
          </div>
        )}

        {visibleMessages.map((msg) => (
          <article
            key={msg.id}
            ref={(el) => {
              messageRefs.current[msg.id] = el;
            }}
            className="eden-card message-card"
            data-role={msg.role}
            data-message-id={msg.id}
            data-traced={tracedMessageId === msg.id}
          >
            <div className="idea-card-top">
              <span className="meta-pill">
                {msg.role === "user" ? "我" : msg.role === "assistant" ? "助手" : msg.role}
              </span>
              <span className="meta-muted">
                #{msg.id}
                {msg.legacy_sync_id ? ` · ${msg.legacy_sync_id}` : ""}
              </span>
            </div>
            <p className="idea-text">{msg.body}</p>
            {writing.data.chapters.length > 0 && targetChapterId > 0 && (
              <div className="idea-card-actions">
                <button
                  type="button"
                  className="toolbar-btn"
                  disabled={writing.busy || disabled}
                  onClick={() => void handlePlaceMessage(msg)}
                >
                  放入章节
                </button>
              </div>
            )}
          </article>
        ))}

        {reply && !proposal && (
          <div className="eden-card streaming-card">
            <span className="meta-pill">助手 · 流式回复</span>
            <pre className="streaming-pre" aria-label="流式回复">
              {reply}
            </pre>
          </div>
        )}

        {proposal && (
          <section className="eden-card diff-card" aria-label="修改预览">
            <header className="diff-card-head">
              <span className="meta-pill">选区修改确认</span>
              <span className="meta-muted">
                UTF-16 范围 {proposal.from}–{proposal.to}
              </span>
            </header>
            <div className="diff-block diff-block-old">
              <h3>选区原文</h3>
              <pre>{proposal.original}</pre>
            </div>
            <div className="diff-block diff-block-new">
              <h3>建议替换为</h3>
              <pre>{proposal.replacement}</pre>
            </div>
            <div className="idea-card-actions">
              <button
                type="button"
                className="toolbar-btn toolbar-btn-primary"
                disabled={disabled}
                onClick={() => void applyProposal()}
              >
                接受修改
              </button>
              <button
                type="button"
                className="toolbar-btn toolbar-btn-danger"
                disabled={disabled}
                onClick={() => {
                  setProposal(null);
                  setReply("");
                  setStatus("已拒绝修改");
                }}
              >
                拒绝修改
              </button>
            </div>
          </section>
        )}
      </div>

      <div className="discussion-composer">
        <label className="form-field">
          <span>问题或修改要求</span>
          <textarea
            className="eden-textarea"
            aria-label="问题或修改要求"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="输入写作讨论问题，或在正文划词后输入改写要求…"
            rows={3}
          />
        </label>
        <div className="discussion-composer-actions">
          <button
            type="button"
            className="toolbar-btn toolbar-btn-primary"
            disabled={disabled || running || !prompt.trim()}
            onClick={() => void send("chat")}
          >
            发送问题（附当前正文）
          </button>
          <button
            type="button"
            className="toolbar-btn"
            disabled={disabled || running || !prompt.trim()}
            onClick={() => void send("edit")}
          >
            生成选区修改
          </button>
          <button
            type="button"
            className="toolbar-btn toolbar-btn-danger"
            disabled={!running}
            onClick={stop}
          >
            停止生成
          </button>
        </div>
        <p className="discussion-status" role="status">
          {status}
        </p>
      </div>
    </section>
  );
}
