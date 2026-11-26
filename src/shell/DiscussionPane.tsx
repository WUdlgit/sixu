/**
 * 正式讨论窗格与独立 AI 讨论空间（对标 Eden Eve 居中画布 + 3D 球面点阵球 + 大圆角宽幅输入框）：
 * - variant="stage"：独立 AI 讨论空间，空态垂直居中呈现 3D 彩色点阵球、时间问候语、大圆角宽输入框与可关闭引导卡；
 * - variant="pane"：并排写作模式下的讨论窗格，共享同款点阵球、上下文胶囊与圆形 ↑ 发送按钮；
 * - 完整保留流式输出、停止生成、消息归入章节、回答选区就近浮层、来源追溯与阶段 6 全部 Diff 修改确认保护。
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { Proposal } from "../editor/ai-panel";
import type { EditTarget, SourceEditor } from "../editor/document";
import type { ArticleEntry } from "../layout/storage";
import { measureSelectionUtf16 } from "../writing/highlightSegments";
import {
  formatArticleDisplayName,
  formatOriginLabel,
  formatSourceTitle,
  inferSourceKind,
} from "../writing/sourceMeta";
import { formatFriendlyError, isAiConfigError } from "../writing/friendlyText";
import type {
  DiscussionItem,
  MessageItem,
  SourceItem,
  TraceTarget,
  WritingContextController,
} from "../writing/useWritingContext";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  ArrowRightIcon,
  ArrowUpIcon,
  BookmarkIcon,
  CheckIcon,
  CloseIcon,
  FileIcon,
  LightbulbIcon,
  MoreDotsIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
} from "./Icons";
import { PopoverMenu } from "./PopoverMenu";
import type { AiRunStatus } from "./StatusBar";
import type { Template } from "./WritingPreferences";

type Progress = { kind: "ready" } | { kind: "delta"; text: string };
type DiscussionSnapshot = { discussions: DiscussionItem[]; messages: MessageItem[] };

const MEMORIES_PREF_KEY = "sixu:discussion-use-memories:v1";
const MEMORIES_PREF_EVENT = "sixu-discussion-memories-pref-changed";

function loadMemoriesPref(): boolean | null {
  try {
    const raw = window.localStorage.getItem(MEMORIES_PREF_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return null;
  } catch {
    return null;
  }
}

function saveMemoriesPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(MEMORIES_PREF_KEY, enabled ? "true" : "false");
  } catch {
    // 忽略受限环境写入失败
  }
  window.dispatchEvent(new CustomEvent<boolean>(MEMORIES_PREF_EVENT, { detail: enabled }));
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return "夜深了。";
  if (hour < 12) return "早上好。";
  if (hour < 14) return "中午好。";
  if (hour < 18) return "下午好。";
  return "晚上好。";
}

/** 3D 斐波那契球面高密度彩色点阵球（纯数学投影 SVG，零外部依赖） */
const ORB_3D_DOTS: Array<{ cx: number; cy: number; r: number; o: number; color: string }> = (() => {
  const count = 216;
  const radius = 37;
  const cx0 = 44;
  const cy0 = 44;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const palette = ["#fb923c", "#f59e0b", "#34d399", "#38bdf8", "#818cf8", "#c084fc", "#f472b6"];

  const raw: Array<{ x: number; y: number; z: number; color: string }> = [];
  for (let i = 0; i < count; i++) {
    const y0 = 1 - (i / (count - 1)) * 2;
    const rRing = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = goldenAngle * i;
    const x0 = Math.cos(theta) * rRing;
    const z0 = Math.sin(theta) * rRing;

    // 轻微倾角，让点阵纹理更具立体层次
    const tiltX = 0.28;
    const y = y0 * Math.cos(tiltX) - z0 * Math.sin(tiltX);
    const z = y0 * Math.sin(tiltX) + z0 * Math.cos(tiltX);

    // 按球面角度混合暖橙→蓝绿→紫粉渐变
    const angleRatio = ((Math.atan2(y, x0) / (Math.PI * 2)) + 1.15) % 1;
    const colorIdx = Math.min(palette.length - 1, Math.floor(angleRatio * palette.length));
    raw.push({ x: x0, y, z, color: palette[colorIdx] });
  }

  raw.sort((a, b) => a.z - b.z);
  return raw.map((p) => {
    const depth = (p.z + 1) / 2; // 0(背面) ~ 1(正面)
    return {
      cx: Number((cx0 + p.x * radius).toFixed(2)),
      cy: Number((cy0 + p.y * radius).toFixed(2)),
      r: Number((0.65 + depth * 1.15).toFixed(2)),
      o: Number((0.16 + depth * 0.84).toFixed(2)),
      color: p.color,
    };
  });
})();

function DotMatrixOrb({ size = 84 }: { size?: number }) {
  return (
    <div className="eve-orb-wrap" style={{ width: size, height: size }} aria-hidden="true">
      <svg className="eve-orb-svg" width={size} height={size} viewBox="0 0 88 88" fill="none">
        {ORB_3D_DOTS.map((d, idx) => (
          <circle key={idx} cx={d.cx} cy={d.cy} r={d.r} fill={d.color} fillOpacity={d.o} />
        ))}
      </svg>
    </div>
  );
}

interface DiscussionPaneProps {
  editor: SourceEditor | null;
  selection?: { from: number; to: number } | null;
  disabled: boolean;
  writing: WritingContextController;
  traceTarget: TraceTarget | null;
  acceptProposal: (proposal: Proposal) => Promise<string>;
  onAiStatusChange: (status: AiRunStatus) => void;
  /** "stage" 为独立 AI 讨论空间（居中宽幅），"pane" 为并排写作窗格 */
  variant?: "pane" | "stage";
  /** 可选：由外部（如 AI 讨论侧栏）同步当前选中的讨论 ID */
  selectedDiscussionId?: number | null;
  onSelectDiscussionId?: (id: number | null) => void;
  onDiscussionsLoaded?: (discussions: DiscussionItem[]) => void;
  discussionRefreshKey?: number;
  /** 可选：未打开文稿时，允许在讨论空间内直接选择一篇工作区文稿 */
  articles?: ArticleEntry[];
  onOpenArticle?: (path: string) => void;
  onOpenSettings?: () => void;
}

export function DiscussionPane({
  editor,
  selection = null,
  disabled,
  writing,
  traceTarget,
  acceptProposal,
  onAiStatusChange,
  variant = "pane",
  selectedDiscussionId,
  onSelectDiscussionId,
  onDiscussionsLoaded,
  discussionRefreshKey = 0,
  articles = [],
  onOpenArticle,
  onOpenSettings,
}: DiscussionPaneProps) {
  const [memories, setMemories] = useState<boolean>(() => loadMemoriesPref() ?? false);
  const [hasEnabledMemories, setHasEnabledMemories] = useState(false);
  const [attachArticle, setAttachArticle] = useState(Boolean(editor));
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateId, setTemplateId] = useState<number | null>(null);
  const [sources, setSources] = useState<SourceItem[]>([]);
  const [attached, setAttached] = useState<number[]>([]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [guideDismissed, setGuideDismissed] = useState(false);
  const [articleDiscussionIds, setArticleDiscussionIds] = useState<number[]>([]);
  const [statusNeedsSettings, setStatusNeedsSettings] = useState(false);
  const [canUndoApplied, setCanUndoApplied] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [discussionMenuOpen, setDiscussionMenuOpen] = useState(false);
  const [excerpt, setExcerpt] = useState<{
    id: number;
    text: string;
    target: EditTarget;
    top: number;
    left: number;
  } | null>(null);

  async function loadOptions() {
    try {
      const [p, s, m] = await Promise.all([
        invoke<Template[]>("list_prompts"),
        invoke<SourceItem[]>("list_all_sources"),
        invoke<Array<{ id: number; enabled: boolean }>>("list_memories"),
      ]);
      setTemplates(p);
      setSources(s);
      const anyEnabled = m.some((item) => item.enabled);
      setHasEnabledMemories(anyEnabled);
      const savedPref = loadMemoriesPref();
      if (!anyEnabled) {
        setMemories(false);
      } else if (savedPref !== null) {
        setMemories(savedPref);
      } else {
        setMemories(true);
      }
      setTemplateId((id) => (p.some((t) => t.id === id) ? id : null));
    } catch (e) {
      setStatus(formatFriendlyError(e));
    }
  }

  function updateMemoriesEnabled(next: boolean) {
    setMemories(next);
    saveMemoriesPref(next);
  }

  useEffect(() => {
    void loadOptions();
    const onPrefSync = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") {
        setMemories(detail);
      }
    };
    window.addEventListener("writing-preferences-changed", loadOptions);
    window.addEventListener(MEMORIES_PREF_EVENT, onPrefSync);
    return () => {
      window.removeEventListener("writing-preferences-changed", loadOptions);
      window.removeEventListener(MEMORIES_PREF_EVENT, onPrefSync);
    };
  }, []);

  useEffect(() => {
    if (!discussionMenuOpen) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".discussion-more-wrap")) {
        setDiscussionMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setDiscussionMenuOpen(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [discussionMenuOpen]);

  const [prompt, setPrompt] = useState("");
  const [reply, setReply] = useState("");
  const [status, setStatus] = useState("");
  const [running, setRunning] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [internalDiscussionId, setInternalDiscussionId] = useState<number | null>(null);
  const [snapshot, setSnapshot] = useState<DiscussionSnapshot>({ discussions: [], messages: [] });
  const [tracedMessageId, setTracedMessageId] = useState<number | null>(null);

  const discussionId =
    selectedDiscussionId !== undefined ? selectedDiscussionId : internalDiscussionId;

  function setDiscussionId(nextId: number | null) {
    setInternalDiscussionId(nextId);
    onSelectDiscussionId?.(nextId);
  }

  const liveRef = useRef(false);
  const activeRef = useRef<{ id: string; ready: boolean; stop: boolean } | null>(null);
  const messageRefs = useRef<Record<number, HTMLElement | null>>({});
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  async function refreshDiscussions(articleId: number | null) {
    const [articleData, freeData] = await Promise.all([
      articleId !== null
        ? invoke<DiscussionSnapshot>("article_discussions", { id: articleId })
        : Promise.resolve<DiscussionSnapshot>({ discussions: [], messages: [] }),
      invoke<DiscussionSnapshot>("free_discussions"),
    ]);
    if (liveRef.current) {
      const mergedDiscussions = [...articleData.discussions, ...freeData.discussions];
      const mergedMessages = [...articleData.messages, ...freeData.messages];
      setArticleDiscussionIds(articleData.discussions.map((d) => d.id));
      setSnapshot({ discussions: mergedDiscussions, messages: mergedMessages });
      onDiscussionsLoaded?.(mergedDiscussions);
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
    setAttachArticle(Boolean(editor));
    if (selectedDiscussionId === undefined) {
      setInternalDiscussionId(null);
    }
    void refreshDiscussions(editor ? editor.article.id : null).catch((e) => {
      if (liveRef.current) setStatus(String(e));
    });
    return () => {
      liveRef.current = false;
      stop();
      onAiStatusChange("idle");
    };
  }, [editor, onAiStatusChange, discussionRefreshKey]);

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

  async function send(mode: "chat" | "edit", overridePrompt?: string) {
    const activePrompt = overridePrompt ?? prompt;
    if (activeRef.current || !activePrompt.trim()) return;
    if (editor?.view.composing) return;
    if (mode === "edit" && !editor) {
      setStatus("请先打开一篇文稿并在正文中划选要修改的文字。");
      return;
    }
    const target = editor ? editor.captureTarget() : null;
    if (mode === "edit" && (!target || !target.original)) {
      setStatus("请先在正文中选择要修改的文字。");
      return;
    }

    const isArticleLinkedDiscussion =
      discussionId !== null
        ? articleDiscussionIds.includes(discussionId)
        : Boolean(editor && attachArticle);
    const effectiveArticleId =
      mode === "edit"
        ? editor?.article.id ?? null
        : isArticleLinkedDiscussion
          ? editor?.article.id ?? null
          : null;

    const job = { id: crypto.randomUUID(), ready: false, stop: false };
    activeRef.current = job;
    setProposal(null);
    setReply("");
    setStatus("正在连接");
    setStatusNeedsSettings(false);
    setCanUndoApplied(false);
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

    const chatContextParts: string[] = [];
    if (editor && attachArticle) {
      chatContextParts.push(editor.view.state.doc.toString());
    }
    for (const s of sources.filter((item) => attached.includes(item.id))) {
      chatContextParts.push(`参考素材 #${s.id}（${s.origin || "无出处"}）\n${s.content}`);
    }

    try {
      const answer = await invoke<{ text: string; discussion: number | null }>("stream_ai", {
        request: {
          id: job.id,
          article: effectiveArticleId,
          discussion: mode === "chat" ? discussionId : null,
          mode,
          prompt: activePrompt,
          includeMemories: memories,
          promptId: templates.find((t) => t.id === templateId && t.scene === mode)?.id,
          context: mode === "chat" ? chatContextParts.join("\n\n") : target!.original,
        },
        progress,
      });
      if (!liveRef.current) return;
      setReply(answer.text);
      if (mode === "edit" && target) {
        setProposal({ ...target, replacement: answer.text.replace(/\r\n?/g, "\n") });
        setStatus("修改待确认");
      } else {
        setDiscussionId(answer.discussion);
        await refreshDiscussions(editor ? editor.article.id : null);
        if (editor) await writing.refresh();
        setPrompt("");
        setReply("");
        setStatus("讨论已保存");
      }
    } catch (e) {
      if (liveRef.current) {
        setStatus(formatFriendlyError(e));
        setStatusNeedsSettings(isAiConfigError(e));
      }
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
      setCanUndoApplied(true);
    } catch (e) {
      setCanUndoApplied(false);
      setStatus(formatFriendlyError(e));
    }
  }

  async function handlePlaceMessage(chapterId: number, msg: MessageItem) {
    const ok = await writing.placeMessage(chapterId, msg.discussion, msg.id);
    if (ok) {
      setStatus("已将消息放入章节");
    }
  }

  function answerOrigin(msg: MessageItem) {
    return `${editor?.article.path} · 讨论 #${msg.discussion} · 回答 #${msg.id}`;
  }

  function captureAnswer(node: HTMLElement, msg: MessageItem) {
    const selected = measureSelectionUtf16(node, msg.body);
    if (msg.role !== "assistant" || !selected || !editor) {
      setExcerpt(null);
      return;
    }
    const card = node.closest(".message-card");
    const domSel = window.getSelection();
    let top = 8;
    let left = 96;
    if (card && domSel && domSel.rangeCount > 0) {
      const cardRect = card.getBoundingClientRect();
      const rangeRect = domSel.getRangeAt(0).getBoundingClientRect();
      if (rangeRect.width > 0 || rangeRect.height > 0) {
        top = Math.max(8, rangeRect.top - cardRect.top - 40);
        const center = rangeRect.left - cardRect.left + rangeRect.width / 2;
        left = Math.min(Math.max(86, center), Math.max(86, cardRect.width - 86));
      }
    }
    setExcerpt({ id: msg.id, text: selected.quote, target: editor.captureTarget(), top, left });
  }

  function selectDiscussion(nextId: number | null) {
    setDiscussionId(nextId);
    setStatus("");
    setStatusNeedsSettings(false);
    setCanUndoApplied(false);
    setReply("");
    setProposal(null);
    setTracedMessageId(null);
  }

  async function handleDeleteCurrentDiscussion() {
    if (discussionId === null || running || disabled) return;
    try {
      await invoke("delete_discussion", { id: discussionId });
      selectDiscussion(null);
      await refreshDiscussions(editor ? editor.article.id : null);
      if (editor) await writing.refresh();
      setStatus("已删除讨论");
    } catch (e) {
      setStatus(String(e));
    }
  }

  function fillStarter(text: string) {
    setPrompt(text);
    textareaRef.current?.focus();
  }

  const isStage = variant === "stage";
  const greeting = getTimeGreeting();

  const currentDiscussion = snapshot.discussions.find((d) => d.id === discussionId) ?? null;
  const visibleMessages = snapshot.messages.filter((m) => m.discussion === discussionId);
  const isEmptyConversation = visibleMessages.length === 0 && !reply && !proposal;

  const selectedSnippet =
    editor && selection && selection.to > selection.from
      ? editor.view.state.sliceDoc(selection.from, selection.to)
      : "";
  const hasEditorSelection = selectedSnippet.trim().length > 0;
  const selectedPreview = selectedSnippet.replace(/\s+/g, " ").trim();

  const composerElement = (
    <div className={`discussion-composer ${isStage ? "discussion-composer-stage" : ""}`}>
      <div
        className="collapsible-grid"
        data-open={optionsOpen}
        aria-hidden={!optionsOpen || undefined}
        {...(!optionsOpen ? { inert: true } : {})}
      >
        <div className="collapsible-grid-inner">
        <div className="composer-options-drawer" aria-label="参考素材与写作偏好">
          <div className="composer-options-row">
            {editor && (
              <button
                type="button"
                role="switch"
                aria-checked={attachArticle}
                className="toggle-pill"
                data-checked={attachArticle}
                onClick={() => setAttachArticle((v) => !v)}
              >
                <span className="toggle-pill-thumb" />
                <span>
                  附带当前正文（{formatArticleDisplayName(formatOriginLabel(editor.article.path))}）
                </span>
              </button>
            )}

            {hasEnabledMemories && (
              <button
                type="button"
                role="switch"
                aria-checked={memories}
                className="toggle-pill"
                data-checked={memories}
                onClick={() => updateMemoriesEnabled(!memories)}
              >
                <span className="toggle-pill-thumb" />
                <span>使用已启用的写作记忆</span>
              </button>
            )}

            <PopoverMenu
              label={
                templates.find((t) => t.id === templateId)?.name
                  ? `模板：${templates.find((t) => t.id === templateId)?.name}`
                  : "提示词模板"
              }
              ariaLabel="提示词模板"
              align="right"
              triggerClassName="btn-ghost btn-xs pref-select-trigger"
              items={[
                { value: "", label: "不使用模板", selected: templateId === null },
                ...templates.map((t) => ({
                  value: String(t.id),
                  label: t.name,
                  meta: t.scene === "chat" ? "讨论" : "改写",
                  selected: templateId === t.id,
                })),
              ]}
              onSelect={(val) => setTemplateId(val ? Number(val) : null)}
            />
          </div>

          <div className="composer-source-picker">
            <div className="composer-source-picker-head">
              <span className="meta-label">随讨论发送的参考素材</span>
              {attached.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost btn-xs"
                  onClick={() => setAttached([])}
                >
                  清空已选
                </button>
              )}
            </div>
            {sources.length === 0 ? (
              <p className="meta-muted">当前工作区暂无可附加的素材。</p>
            ) : (
              <div className="composer-source-list">
                {sources.map((s) => {
                  const checked = attached.includes(s.id);
                  const title = formatSourceTitle(s.origin, s.content, s.id);
                  const kind = inferSourceKind(s.origin);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      className="composer-source-option"
                      data-checked={checked}
                      onClick={() =>
                        setAttached((ids) =>
                          checked ? ids.filter((id) => id !== s.id) : [...ids, s.id],
                        )
                      }
                    >
                      <span className="composer-source-check" aria-hidden="true">
                        {checked && <CheckIcon size={10} />}
                      </span>
                      <span className="kind-dot" data-kind={kind} aria-hidden="true" />
                      <span className="composer-source-title">{title}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        </div>
      </div>

      <div className="composer-box eve-composer-box">
        {(hasEditorSelection ||
          Boolean(editor && attachArticle) ||
          attached.length > 0 ||
          memories ||
          (templateId !== null && templates.some((t) => t.id === templateId))) && (
          <div className="composer-context-bar" aria-label="本次对话参考对象">
            {hasEditorSelection && editor && (
              <span
                className="context-chip context-chip-selection"
                title={`已选正文（${selectedSnippet.length} 字）：${selectedPreview}`}
              >
                <SparkleIcon size={11} />
                <span className="context-chip-label">
                  已选：{selectedPreview.length > 14 ? `${selectedPreview.slice(0, 14)}…` : selectedPreview}
                  （{selectedSnippet.length} 字）
                </span>
                <button
                  type="button"
                  className="context-chip-remove"
                  aria-label="取消正文选区"
                  title="取消正文选区"
                  onClick={() => {
                    const pos = editor.view.state.selection.main.head;
                    editor.view.dispatch({ selection: { anchor: pos } });
                  }}
                >
                  <CloseIcon size={10} />
                </button>
              </span>
            )}
            {editor && attachArticle && (
              <span
                className="context-chip context-chip-doc"
                title={`本次讨论附带当前正文：${editor.article.path}`}
              >
                <FileIcon size={12} />
                <span className="context-chip-label">
                  {formatArticleDisplayName(formatOriginLabel(editor.article.path))}
                </span>
                <button
                  type="button"
                  className="context-chip-remove"
                  aria-label={`移除当前文稿 ${formatOriginLabel(editor.article.path)}`}
                  title="移除当前文稿，转为自由对话"
                  onClick={() => {
                    setAttachArticle(false);
                    if (discussionId !== null && articleDiscussionIds.includes(discussionId)) {
                      selectDiscussion(null);
                    }
                  }}
                >
                  <CloseIcon size={10} />
                </button>
              </span>
            )}

            {sources
              .filter((s) => attached.includes(s.id))
              .map((s) => {
                const title = formatSourceTitle(s.origin, s.content, s.id);
                const kind = inferSourceKind(s.origin);
                return (
                  <span key={s.id} className="context-chip" data-kind={kind} title={s.origin || title}>
                    <span className="kind-dot" data-kind={kind} aria-hidden="true" />
                    <span className="context-chip-label">{title}</span>
                    <button
                      type="button"
                      className="context-chip-remove"
                      aria-label={`移除参考素材 ${title}`}
                      onClick={() => setAttached((ids) => ids.filter((id) => id !== s.id))}
                    >
                      <CloseIcon size={10} />
                    </button>
                  </span>
                );
              })}

            {memories && (
              <span className="context-chip context-chip-pref">
                <SparkleIcon size={11} />
                <span className="context-chip-label">写作记忆</span>
                <button
                  type="button"
                  className="context-chip-remove"
                  aria-label="关闭写作记忆"
                  onClick={() => updateMemoriesEnabled(false)}
                >
                  <CloseIcon size={10} />
                </button>
              </span>
            )}

            {templateId !== null && templates.some((t) => t.id === templateId) && (
              <span className="context-chip context-chip-pref">
                <span className="context-chip-label">
                  {templates.find((t) => t.id === templateId)?.name}
                </span>
                <button
                  type="button"
                  className="context-chip-remove"
                  aria-label="取消提示词模板"
                  onClick={() => setTemplateId(null)}
                >
                  <CloseIcon size={10} />
                </button>
              </span>
            )}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="composer-textarea"
          aria-label="问题或修改要求"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const el = e.currentTarget;
              const start = el.selectionStart ?? prompt.length;
              const end = el.selectionEnd ?? prompt.length;
              const next = `${prompt.slice(0, start)}\n${prompt.slice(end)}`;
              setPrompt(next);
              window.requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = start + 1;
              });
              return;
            }
            if (!e.shiftKey) {
              e.preventDefault();
              void send("chat");
            }
          }}
          placeholder="问点什么，或粘贴一段正在构思的想法…（Enter 发送，Ctrl+Enter 换行）"
          rows={isStage && isEmptyConversation ? 2 : 3}
        />

        <div className="eve-composer-footer">
          <button
            type="button"
            className="icon-btn eve-attach-btn"
            aria-expanded={optionsOpen}
            aria-label="参考素材与写作偏好"
            title="附加参考素材、写作记忆或提示词模板"
            onClick={() => {
              const next = !optionsOpen;
              setOptionsOpen(next);
              if (next) void loadOptions();
            }}
          >
            <PlusIcon size={15} />
          </button>

          <div className="eve-composer-right">
            {running && (
              <button
                type="button"
                className="btn-ghost-danger btn-xs"
                onClick={stop}
              >
                停止生成
              </button>
            )}
            {hasEditorSelection && (
              <button
                type="button"
                className="btn-ghost btn-xs"
                disabled={disabled || running || !prompt.trim()}
                onClick={() => void send("edit")}
                title="针对正文选区生成差异修改确认卡"
              >
                生成选区修改
              </button>
            )}
            <button
              type="button"
              className="eve-send-btn"
              aria-label="发送问题（附当前正文）"
              title={
                editor && attachArticle
                  ? "发送问题（附当前正文） · Enter 发送，Ctrl+Enter 换行"
                  : "发送问题（自由讨论） · Enter 发送，Ctrl+Enter 换行"
              }
              disabled={disabled || running || !prompt.trim()}
              onClick={() => void send("chat")}
            >
              <ArrowUpIcon size={15} />
            </button>
          </div>
        </div>
      </div>

      {status && (
        <div className="discussion-status-row">
          <p className="discussion-status" role="status">
            {status}
          </p>
          {canUndoApplied && editor && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => {
                editor.undo();
                setCanUndoApplied(false);
                setStatus("已撤销刚才的替换");
              }}
            >
              撤销替换
            </button>
          )}
          {statusNeedsSettings && onOpenSettings && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={onOpenSettings}
            >
              前往设置
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <section
      className={`writing-pane discussion-pane ${isStage ? "discussion-stage" : ""}`}
      aria-label="讨论窗格内容"
    >
      <div className={`discussion-top-bar ${isStage ? "discussion-stage-header" : ""}`}>
        <PopoverMenu
          label={currentDiscussion ? currentDiscussion.title : "新讨论"}
          ariaLabel="切换本文讨论"
          triggerClassName="discussion-switcher"
          disabled={running || disabled}
          items={[
            { value: "", label: "新讨论", selected: discussionId === null },
            ...snapshot.discussions.map((d) => ({
              value: String(d.id),
              label: d.title,
              selected: discussionId === d.id,
            })),
          ]}
          onSelect={(val) => selectDiscussion(val ? Number(val) : null)}
        />

        <div className="discussion-top-actions">
          {discussionId !== null && (
            <>
              <button
                type="button"
                className="icon-btn"
                aria-label="新讨论"
                title="开始新讨论"
                disabled={running || disabled}
                onClick={() => selectDiscussion(null)}
              >
                <PlusIcon size={15} />
              </button>
              <div className="discussion-more-wrap editor-icon-menu-wrap">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="更多讨论操作"
                  aria-expanded={discussionMenuOpen}
                  title="更多操作"
                  disabled={running || disabled}
                  onClick={() => setDiscussionMenuOpen((v) => !v)}
                >
                  <MoreDotsIcon size={14} />
                </button>
                {discussionMenuOpen && (
                  <div className="popover-menu" data-align="right" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="popover-menu-item popover-menu-item-danger"
                      onClick={() => {
                        setDiscussionMenuOpen(false);
                        setConfirmDeleteOpen(true);
                      }}
                    >
                      <TrashIcon size={13} />
                      <span className="popover-item-text">删除当前讨论</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {isEmptyConversation && isStage ? (
        <div className="discussion-stage-hero">
          <div className="discussion-hero-inner">
            <div className="discussion-hero-head">
              <DotMatrixOrb size={88} />
              <h1 className="discussion-hero-title">{greeting}</h1>
              <p className="discussion-hero-sub">带一个念头进来，带走值得写下来的想法。</p>
            </div>

            {composerElement}

            {!guideDismissed && (
              <div className="discussion-guide-card" aria-label="快捷起步引导">
                <div className="discussion-guide-head">
                  <span className="discussion-guide-title">从这里开始讨论</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="关闭起步引导"
                    onClick={() => setGuideDismissed(true)}
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
                <div className="discussion-guide-list">
                  {editor && attachArticle ? (
                    <>
                      <button
                        type="button"
                        className="discussion-guide-row"
                        disabled={running || disabled}
                        onClick={() => void send("chat", "帮我梳理这篇文稿的核心论点与章节结构，指出哪里可以更紧凑。")}
                      >
                        <span className="guide-row-icon" data-tone="amber">
                          <LightbulbIcon size={14} />
                        </span>
                        <span className="guide-row-text">梳理当前文稿的核心结构</span>
                        <span className="guide-row-arrow" aria-hidden="true">
                          <ArrowRightIcon size={13} />
                        </span>
                      </button>
                      <button
                        type="button"
                        className="discussion-guide-row"
                        disabled={running || disabled}
                        onClick={() => void send("chat", "从读者视角挑出当前文稿论证最薄弱或跳跃的地方，并给我 2 个改进方向。")}
                      >
                        <span className="guide-row-icon" data-tone="sky">
                          <BookmarkIcon size={14} />
                        </span>
                        <span className="guide-row-text">找出论证薄弱或跳跃的地方</span>
                        <span className="guide-row-arrow" aria-hidden="true">
                          <ArrowRightIcon size={13} />
                        </span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="discussion-guide-row"
                        onClick={() => fillStarter("我有一个模糊的写作想法，请通过 3 个问题帮我理出清晰的文章提纲：")}
                      >
                        <span className="guide-row-icon" data-tone="amber">
                          <LightbulbIcon size={14} />
                        </span>
                        <span className="guide-row-text">把一个模糊念头聊成提纲</span>
                        <span className="guide-row-arrow" aria-hidden="true">
                          <ArrowRightIcon size={13} />
                        </span>
                      </button>
                      <button
                        type="button"
                        className="discussion-guide-row"
                        onClick={() => fillStarter("帮我为下面的主题构思 3 个不同受众的切入角度，每个角度附一句核心论点：")}
                      >
                        <span className="guide-row-icon" data-tone="sky">
                          <BookmarkIcon size={14} />
                        </span>
                        <span className="guide-row-text">为一个主题寻找切入角度</span>
                        <span className="guide-row-arrow" aria-hidden="true">
                          <ArrowRightIcon size={13} />
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="discussion-guide-row"
                    onClick={() => {
                      if (onOpenSettings) onOpenSettings();
                      else fillStarter("请先记住我的写作偏好：克制、具体、少用空洞总结。");
                    }}
                  >
                    <span className="guide-row-icon" data-tone="violet">
                      <SparkleIcon size={14} />
                    </span>
                    <span className="guide-row-text">设置你的写作记忆与偏好</span>
                    <span className="guide-row-arrow" aria-hidden="true">
                      <ArrowRightIcon size={13} />
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className={`message-list ${isStage ? "message-list-stage" : ""}`} aria-label="讨论消息列表">
            {isEmptyConversation && (
              <div className="discussion-welcome">
                <DotMatrixOrb size={68} />
                <h2 className="discussion-welcome-title">{greeting}</h2>
                <p className="discussion-welcome-sub">
                  围绕当前文稿提问，或在正文划词后生成选区修改确认卡。
                </p>
                <div className="discussion-starters">
                  <button
                    type="button"
                    className="discussion-starter-chip"
                    disabled={running || disabled}
                    onClick={() => void send("chat", "梳理这篇文稿的结构主线")}
                  >
                    梳理结构主线
                  </button>
                  <button
                    type="button"
                    className="discussion-starter-chip"
                    disabled={running || disabled}
                    onClick={() => void send("chat", "找出论证薄弱或跳跃的地方")}
                  >
                    检查论证漏洞
                  </button>
                  <button
                    type="button"
                    className="discussion-starter-chip"
                    disabled={running || disabled}
                    onClick={() => void send("chat", "帮我打磨开头两段的节奏")}
                  >
                    打磨开头节奏
                  </button>
                </div>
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
                  <span className="meta-label">
                    {msg.role === "user" ? "我" : msg.role === "assistant" ? "助手" : msg.role}
                  </span>
                </div>
                <p
                  className="idea-text"
                  onMouseUp={(e) => captureAnswer(e.currentTarget, msg)}
                  onKeyUp={(e) => captureAnswer(e.currentTarget, msg)}
                >
                  {msg.body}
                </p>
                {excerpt?.id === msg.id && (
                  <div
                    className="answer-selection-popover"
                    style={{ top: `${excerpt.top}px`, left: `${excerpt.left}px` }}
                    role="toolbar"
                    aria-label="回答选区操作"
                  >
                    <button
                      className="btn-ghost btn-xs"
                      disabled={disabled || !editor}
                      onClick={() => {
                        if (!editor) return;
                        const citation = { kind: "answer" as const, origin: answerOrigin(msg) };
                        let ok = editor.insertAtCursor(excerpt.text, excerpt.target, citation);
                        let appended = false;
                        if (!ok) {
                          const end = editor.view.state.doc.length;
                          editor.view.dispatch({ selection: { anchor: end }, scrollIntoView: true });
                          ok = editor.insertAtCursor(excerpt.text, editor.captureTarget(), citation);
                          appended = ok;
                        }
                        if (ok) {
                          setExcerpt(null);
                          setStatus(appended ? "已引用到文末" : "已引用到正文");
                          editor.view.focus();
                        } else {
                          setStatus("暂时无法插入正文，请稍后重试");
                        }
                      }}
                    >
                      引用到正文
                    </button>
                    <button
                      className="btn-ghost btn-xs"
                      disabled={writing.busy || disabled}
                      onClick={async () => {
                        if (await writing.addSource(excerpt.text, answerOrigin(msg))) {
                          setExcerpt(null);
                          setStatus("已保存为素材");
                        } else setStatus("素材保存失败，请重试");
                      }}
                    >
                      存为素材
                    </button>
                  </div>
                )}
                {writing.data.chapters.length > 0 && (
                  <div className="idea-card-actions card-hover-actions">
                    <PopoverMenu
                      label="放入章节"
                      ariaLabel={`将消息 ${msg.id} 放入章节`}
                      triggerClassName="btn-ghost btn-xs"
                      disabled={writing.busy || disabled}
                      items={writing.data.chapters.map((ch) => ({
                        value: String(ch.id),
                        label: ch.title,
                      }))}
                      onSelect={(chId) => void handlePlaceMessage(Number(chId), msg)}
                    />
                  </div>
                )}
              </article>
            ))}

            {reply && !proposal && (
              <div className="eden-card streaming-card">
                <span className="meta-label streaming-head">
                  <span className="status-dot" data-state="running" aria-hidden="true" />
                  <span>助手 · 生成中</span>
                </span>
                <pre className="streaming-pre" aria-label="流式回复">
                  {reply}
                  <span className="streaming-cursor" aria-hidden="true" />
                </pre>
              </div>
            )}

            {proposal && (
              <section className="eden-card diff-card" aria-label="修改预览">
                <header className="diff-card-head">
                  <span className="meta-label diff-card-title">选区修改确认</span>
                  <span className="meta-muted">
                    原 {proposal.original.length} 字 → 新 {proposal.replacement.length} 字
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
                    className="btn-primary btn-xs"
                    disabled={disabled}
                    onClick={() => void applyProposal()}
                  >
                    接受修改
                  </button>
                  <button
                    type="button"
                    className="btn-ghost-danger btn-xs"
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

          {composerElement}
        </>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="删除当前讨论？"
        description={
          currentDiscussion
            ? `「${currentDiscussion.title}」中的 ${visibleMessages.length} 条记录将被永久删除，无法恢复。`
            : "该讨论中的所有消息将被永久删除，无法恢复。"
        }
        confirmLabel="确认删除"
        busy={running || disabled}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          void handleDeleteCurrentDiscussion();
        }}
      />
    </section>
  );
}
