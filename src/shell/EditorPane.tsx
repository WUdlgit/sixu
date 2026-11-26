/**
 * 正式正文窗格（对标 Eden 纯净写作画布 + 顶栏 5 图标 + 大号文稿标题 + 行首 ⋮⋮ 块菜单 + / 斜杠命令 + 右键写作菜单）：
 * - 已移除专注模式；
 * - 顶栏右侧精简为：AI 讨论气泡、导出/复制、阅读/源码切换、更多操作(⋯)、宽幅切换；
 * - 完整保留 SourceEditor 内核、版本保护、未保存提示与撤销栈语义。
 */

import { useEffect, useRef, useState } from "react";
import type { EditorSession } from "../editor/useEditorSession";
import { ensureMarkdownPath, formatArticleDisplayName } from "../writing/sourceMeta";
import {
  BookOpenIcon,
  ChatIcon,
  CodeIcon,
  CopyIcon,
  DuplicateIcon,
  GripIcon,
  MoreDotsIcon,
  ShareExportIcon,
  SparkleIcon,
  TrashIcon,
  WideWidthIcon,
} from "./Icons";
import { EditorFindBar, type FindBarRequest } from "./EditorFindBar";
import type { PaneChrome } from "./PaneWorkspace";

interface EditorPaneProps {
  session: EditorSession;
  paneChrome?: PaneChrome;
  modifiedMs?: number;
  discussionOpen?: boolean;
  findRequest?: FindBarRequest | null;
  onRequestFind?: (mode: "find" | "replace") => void;
  onToggleDiscussion?: () => void;
  onAskAiRewrite?: () => void;
  onSaveSelectionAsSource?: (text: string) => Promise<boolean>;
  onRequestNewArticle: () => void;
}

interface SlashCommand {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  insert: string;
  cursorOffset?: number;
}

const SLASH_COMMANDS: SlashCommand[] = [
  { id: "h1", label: "一级标题", hint: "H1", keywords: "h1 title biaoti 一级标题 标题", insert: "# " },
  { id: "h2", label: "二级标题", hint: "H2", keywords: "h2 subtitle 二级标题", insert: "## " },
  { id: "h3", label: "三级标题", hint: "H3", keywords: "h3 三级标题", insert: "### " },
  { id: "quote", label: "引用块", hint: ">", keywords: "quote yinyong 引用", insert: "> " },
  { id: "list", label: "无序列表", hint: "•", keywords: "list bullet liebiao 列表", insert: "- " },
  { id: "code", label: "代码块", hint: "</>", keywords: "code daima 代码", insert: "```\n\n```", cursorOffset: 4 },
  { id: "hr", label: "分割线", hint: "—", keywords: "hr divider fengexian 分割线", insert: "---\n" },
];

function inferBlockTypeLabel(lineText: string): string {
  const trimmed = lineText.trimStart();
  if (/^#{1,6}\s/.test(trimmed)) return "标题";
  if (/^>\s?/.test(trimmed)) return "引用";
  if (/^([-*+]|\d+\.)\s/.test(trimmed)) return "列表";
  if (/^```/.test(trimmed)) return "代码块";
  return "正文";
}

function formatDateTag(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function extractDisplayTitle(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const fileName = normalized.split("/").pop() ?? path;
  return fileName.replace(/\.(md|markdown)$/i, "") || fileName;
}

function stripMarkdownToPlainText(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

export function EditorPane({
  session,
  paneChrome,
  modifiedMs,
  discussionOpen = false,
  findRequest = null,
  onRequestFind,
  onToggleDiscussion,
  onAskAiRewrite,
  onSaveSelectionAsSource,
  onRequestNewArticle,
}: EditorPaneProps) {
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [sourceMode, setSourceMode] = useState(false);
  const [wideWidth, setWideWidth] = useState(false);
  const [openTopMenu, setOpenTopMenu] = useState<"export" | "more" | null>(null);
  const [localToast, setLocalToast] = useState("");
  const [visibleSessionMsg, setVisibleSessionMsg] = useState("");
  const { editor, articlePath, dirty, saving, disabled, message } = session;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const renameCancellingRef = useRef(false);

  // 普通状态提示（如“已保存”）短暂展示后自动淡出，不再永久贴在画布上
  useEffect(() => {
    setVisibleSessionMsg(message);
    if (!message) return;
    const isTransient =
      message === "已保存" || message.startsWith("已重命名为") || message.startsWith("已删除");
    if (!isTransient) return;
    const timer = window.setTimeout(() => setVisibleSessionMsg(""), 2800);
    return () => window.clearTimeout(timer);
  }, [message]);

  const [blockHandle, setBlockHandle] = useState<{
    lineNumber: number;
    top: number;
    left: number;
    typeLabel: string;
  } | null>(null);
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);

  const [slashMenu, setSlashMenu] = useState<{
    from: number;
    to: number;
    query: string;
    top: number;
    left: number;
    activeIndex: number;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    top: number;
    left: number;
    hasSelection: boolean;
  } | null>(null);

  function showToast(text: string) {
    setLocalToast(text);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setLocalToast(""), 2000);
  }

  useEffect(() => {
    setBlockHandle(null);
    setBlockMenuOpen(false);
    setSlashMenu(null);
    setContextMenu(null);
    setOpenTopMenu(null);
  }, [editor]);

  // 切换阅读态/源码态时即时刷新 CodeMirror 装饰
  useEffect(() => {
    if (!editor) return;
    window.requestAnimationFrame(() => {
      editor.view.dispatch({});
    });
  }, [editor, sourceMode]);

  useEffect(() => {
    if (!blockMenuOpen && !slashMenu && !contextMenu && !openTopMenu) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      if (blockMenuOpen && !target?.closest(".block-handle-wrap")) {
        setBlockMenuOpen(false);
      }
      if (slashMenu && !target?.closest(".slash-command-menu")) {
        setSlashMenu(null);
      }
      if (contextMenu && !target?.closest(".editor-context-menu")) {
        setContextMenu(null);
      }
      if (openTopMenu && !target?.closest(".editor-icon-menu-wrap")) {
        setOpenTopMenu(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setBlockMenuOpen(false);
        setSlashMenu(null);
        setContextMenu(null);
        setOpenTopMenu(null);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [blockMenuOpen, slashMenu, contextMenu, openTopMenu]);

  function beginRename() {
    if (!editor) return;
    renameCancellingRef.current = false;
    setRenameDraft(extractDisplayTitle(editor.article.path));
    setRenaming(true);
    setOpenTopMenu(null);
  }

  async function commitRename() {
    if (renameCancellingRef.current) {
      renameCancellingRef.current = false;
      setRenaming(false);
      return;
    }
    if (!editor) {
      setRenaming(false);
      return;
    }
    const next = ensureMarkdownPath(renameDraft, editor.article.path);
    if (!next || next === editor.article.path) {
      setRenaming(false);
      return;
    }
    const ok = await session.renameArticle(editor.article.id, next);
    if (ok) {
      setRenaming(false);
    }
  }

  function handleExportAction(kind: "copy-md" | "copy-plain" | "download-md") {
    if (!editor) return;
    const raw = editor.view.state.doc.toString();
    if (kind === "copy-md") {
      void navigator.clipboard?.writeText(raw).then(() => showToast("已复制 Markdown 全文"));
    } else if (kind === "copy-plain") {
      void navigator.clipboard
        ?.writeText(stripMarkdownToPlainText(raw))
        .then(() => showToast("已复制纯文本"));
    } else if (kind === "download-md") {
      const blob = new Blob([editor.serialize()], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${extractDisplayTitle(editor.article.path)}.md`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("已导出 Markdown 文件");
    }
    setOpenTopMenu(null);
  }

  function handleStageMouseMove(event: React.MouseEvent<HTMLDivElement>) {
    if (!editor || blockMenuOpen) return;
    const stage = stageRef.current;
    if (!stage) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(".block-handle-wrap")) return;
    const lineEl = target?.closest(".cm-line") as HTMLElement | null;
    if (!lineEl) return;

    try {
      const pos = editor.view.posAtDOM(lineEl);
      const line = editor.view.state.doc.lineAt(pos);
      const stageRect = stage.getBoundingClientRect();
      const lineRect = lineEl.getBoundingClientRect();
      const top =
        lineRect.top - stageRect.top + stage.scrollTop + Math.max(0, (lineRect.height - 24) / 2);
      const left = Math.max(4, lineRect.left - stageRect.left - 28);
      setBlockHandle({
        lineNumber: line.number,
        top,
        left,
        typeLabel: inferBlockTypeLabel(line.text),
      });
    } catch {
      // 忽略瞬态 DOM 定位异常
    }
  }

  function runBlockAction(action: "copy" | "duplicate" | "delete") {
    if (!editor || !blockHandle) return;
    const doc = editor.view.state.doc;
    if (blockHandle.lineNumber < 1 || blockHandle.lineNumber > doc.lines) return;
    const line = doc.line(blockHandle.lineNumber);

    if (action === "copy") {
      void navigator.clipboard?.writeText(line.text).then(() => showToast("已复制本段"));
    } else if (action === "duplicate") {
      editor.view.dispatch({
        changes: { from: line.to, insert: `\n${line.text}` },
        selection: { anchor: line.to + 1 + line.text.length },
      });
      editor.view.focus();
    } else if (action === "delete") {
      const from = line.number > 1 && line.to === doc.length ? line.from - 1 : line.from;
      const to = line.to < doc.length ? line.to + 1 : line.to;
      editor.view.dispatch({
        changes: { from, to, insert: "" },
        selection: { anchor: Math.min(from, Math.max(0, doc.length - (to - from))) },
      });
      editor.view.focus();
    }

    setBlockMenuOpen(false);
  }

  function handleCanvasContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    if (!editor) return;
    event.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const sel = editor.view.state.selection.main;
    const top = Math.max(8, event.clientY - stageRect.top + stage.scrollTop);
    const left = Math.min(
      Math.max(12, event.clientX - stageRect.left),
      Math.max(12, stageRect.width - 196),
    );
    setSlashMenu(null);
    setBlockMenuOpen(false);
    setContextMenu({ top, left, hasSelection: !sel.empty });
  }

  function runContextAction(
    action: "copy" | "bold" | "italic" | "code" | "quote" | "ai-rewrite" | "save-source" | "select-all",
  ) {
    if (!editor) return;
    const sel = editor.view.state.selection.main;
    const selectedText = editor.view.state.sliceDoc(sel.from, sel.to);

    if (action === "copy" && selectedText) {
      void navigator.clipboard?.writeText(selectedText).then(() => showToast("已复制所选内容"));
    } else if ((action === "bold" || action === "italic" || action === "code") && !sel.empty) {
      const marker = action === "bold" ? "**" : action === "italic" ? "*" : "`";
      const mLen = marker.length;
      const doc = editor.view.state.doc;
      const wrappedOutside =
        sel.from >= mLen &&
        sel.to + mLen <= doc.length &&
        doc.sliceString(sel.from - mLen, sel.from) === marker &&
        doc.sliceString(sel.to, sel.to + mLen) === marker;
      const wrappedInside =
        selectedText.length > mLen * 2 &&
        selectedText.startsWith(marker) &&
        selectedText.endsWith(marker);

      if (wrappedOutside) {
        editor.view.dispatch({
          changes: { from: sel.from - mLen, to: sel.to + mLen, insert: selectedText },
          selection: { anchor: sel.from - mLen, head: sel.to - mLen },
        });
      } else if (wrappedInside) {
        const inner = selectedText.slice(mLen, -mLen);
        editor.view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: inner },
          selection: { anchor: sel.from, head: sel.from + inner.length },
        });
      } else {
        editor.view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: `${marker}${selectedText}${marker}` },
          selection: { anchor: sel.from + mLen, head: sel.to + mLen },
        });
      }
      editor.view.focus();
    } else if (action === "quote") {
      const line = editor.view.state.doc.lineAt(sel.from);
      if (line.text.startsWith("> ")) {
        editor.view.dispatch({ changes: { from: line.from, to: line.from + 2, insert: "" } });
      } else {
        editor.view.dispatch({ changes: { from: line.from, insert: "> " } });
      }
      editor.view.focus();
    } else if (action === "select-all") {
      editor.view.dispatch({
        selection: { anchor: 0, head: editor.view.state.doc.length },
      });
      editor.view.focus();
    } else if (action === "ai-rewrite") {
      onAskAiRewrite?.();
    } else if (action === "save-source" && selectedText.trim() && onSaveSelectionAsSource) {
      void onSaveSelectionAsSource(selectedText.trim()).then((ok) => {
        showToast(ok ? "已存为本文素材" : "保存素材失败");
      });
    }

    setContextMenu(null);
  }

  function syncSlashMenu() {
    if (!editor || editor.view.composing) {
      setSlashMenu(null);
      return;
    }
    const sel = editor.view.state.selection.main;
    if (!sel.empty) {
      setSlashMenu(null);
      return;
    }
    const line = editor.view.state.doc.lineAt(sel.head);
    const beforeCursor = line.text.slice(0, sel.head - line.from);
    const match = beforeCursor.match(/^\/([^\s/]*)$/);
    if (!match) {
      setSlashMenu(null);
      return;
    }

    const stage = stageRef.current;
    const coords = editor.view.coordsAtPos(sel.head);
    if (!stage || !coords) {
      setSlashMenu(null);
      return;
    }
    const stageRect = stage.getBoundingClientRect();
    const top = coords.bottom - stageRect.top + stage.scrollTop + 6;
    const left = Math.min(
      Math.max(12, coords.left - stageRect.left),
      Math.max(12, stageRect.width - 220),
    );
    setSlashMenu((prev) => ({
      from: line.from,
      to: sel.head,
      query: match[1] ?? "",
      top,
      left,
      activeIndex: prev && prev.from === line.from ? prev.activeIndex : 0,
    }));
  }

  const filteredSlashCommands = slashMenu
    ? SLASH_COMMANDS.filter((cmd) => {
        const q = slashMenu.query.trim().toLowerCase();
        if (!q) return true;
        return (
          cmd.label.toLowerCase().includes(q) ||
          cmd.keywords.toLowerCase().includes(q) ||
          cmd.id.includes(q)
        );
      })
    : [];

  function applySlashCommand(cmd: SlashCommand) {
    if (!editor || !slashMenu) return;
    const cursorPos = slashMenu.from + (cmd.cursorOffset ?? cmd.insert.length);
    editor.view.dispatch({
      changes: { from: slashMenu.from, to: slashMenu.to, insert: cmd.insert },
      selection: { anchor: cursorPos },
    });
    setSlashMenu(null);
    editor.view.focus();
  }

  function handleCanvasKeyDownCapture(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;

    // 常用写作快捷键：Ctrl+B 加粗、Ctrl+I 斜体、Ctrl+` 行内代码（均支持再按取消）
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.altKey && !event.shiftKey && editor) {
      const k = event.key.toLowerCase();
      if (k === "b" || k === "i" || k === "`") {
        const sel = editor.view.state.selection.main;
        if (!sel.empty) {
          event.preventDefault();
          runContextAction(k === "b" ? "bold" : k === "i" ? "italic" : "code");
          return;
        }
      }
    }

    if (!slashMenu || filteredSlashCommands.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSlashMenu((prev) =>
        prev
          ? { ...prev, activeIndex: (prev.activeIndex + 1) % filteredSlashCommands.length }
          : null,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSlashMenu((prev) =>
        prev
          ? {
              ...prev,
              activeIndex:
                (prev.activeIndex - 1 + filteredSlashCommands.length) %
                filteredSlashCommands.length,
            }
          : null,
      );
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const target =
        filteredSlashCommands[slashMenu.activeIndex] ?? filteredSlashCommands[0];
      if (target) applySlashCommand(target);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setSlashMenu(null);
    }
  }

  const dateTag = formatDateTag(modifiedMs);
  const displayTitle = editor ? extractDisplayTitle(articlePath) : "";

  return (
    <section
      className="editor-pane"
      data-source-mode={sourceMode}
      data-wide-width={wideWidth}
      aria-label="正文编辑"
    >
      <header className="editor-topbar">
        <div className="editor-topbar-left">
          {paneChrome?.switcher}
          {paneChrome?.switcher && editor && (
            <span className="topbar-divider" aria-hidden="true">
              /
            </span>
          )}
          {editor ? (
            <span className="editor-doc-path" title={articlePath}>
              {formatArticleDisplayName(articlePath)}
            </span>
          ) : (
            !paneChrome?.switcher && (
              <span className="editor-doc-path editor-doc-empty">未打开文稿</span>
            )
          )}
        </div>

        <div className="editor-topbar-right">
          {editor && dirty && (
            <button
              type="button"
              className="btn-primary btn-xs"
              disabled={disabled}
              onClick={session.saveCurrent}
            >
              保存正文
            </button>
          )}

          {/* 对标 Eden 右上角 5 图标工具组：AI 讨论 / 导出复制 / 阅读源码切换 / 更多 / 宽幅 */}
          <div className="editor-icon-toolbar">
            {onToggleDiscussion && (
              <button
                type="button"
                className="icon-btn editor-ai-toggle"
                aria-label={discussionOpen ? "收起并排讨论" : "打开并排讨论"}
                aria-pressed={discussionOpen}
                title={discussionOpen ? "收起并排讨论" : "在右侧并排打开讨论"}
                onClick={onToggleDiscussion}
              >
                <ChatIcon size={15} />
              </button>
            )}

            {editor && (
              <>
                <div className="editor-icon-menu-wrap">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="导出或复制文稿"
                    aria-expanded={openTopMenu === "export"}
                    title="导出或复制文稿"
                    onClick={() =>
                      setOpenTopMenu((cur) => (cur === "export" ? null : "export"))
                    }
                  >
                    <ShareExportIcon size={15} />
                  </button>
                  {openTopMenu === "export" && (
                    <div className="popover-menu" data-align="right" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        onClick={() => handleExportAction("copy-md")}
                      >
                        <span className="popover-item-text">复制 Markdown 全文</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        onClick={() => handleExportAction("copy-plain")}
                      >
                        <span className="popover-item-text">复制纯文本</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        onClick={() => handleExportAction("download-md")}
                      >
                        <span className="popover-item-text">导出 .md 文件</span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="icon-btn"
                  aria-label={sourceMode ? "切换到阅读排版" : "切换到 Markdown 源码"}
                  aria-pressed={sourceMode}
                  title={sourceMode ? "当前：源码模式（点击切换阅读排版）" : "当前：阅读排版（点击查看 Markdown 源码）"}
                  onClick={() => setSourceMode((v) => !v)}
                >
                  <span key={sourceMode ? "code" : "book"} className="icon-swap" aria-hidden="true">
                    {sourceMode ? <CodeIcon size={15} /> : <BookOpenIcon size={15} />}
                  </span>
                </button>

                <div className="editor-icon-menu-wrap">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="更多文稿操作"
                    aria-expanded={openTopMenu === "more"}
                    title="更多操作"
                    onClick={() =>
                      setOpenTopMenu((cur) => (cur === "more" ? null : "more"))
                    }
                  >
                    <MoreDotsIcon size={15} />
                  </button>
                  {openTopMenu === "more" && (
                    <div className="popover-menu" data-align="right" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        disabled={disabled}
                        onClick={() => {
                          onRequestFind?.("find");
                          setOpenTopMenu(null);
                        }}
                      >
                        <span className="popover-item-text">查找与替换</span>
                        <span className="popover-item-meta">Ctrl+F</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        disabled={disabled}
                        onClick={() => {
                          session.saveCurrent();
                          setOpenTopMenu(null);
                        }}
                      >
                        <span className="popover-item-text">保存正文</span>
                        <span className="popover-item-meta">Ctrl+S</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        disabled={disabled}
                        onClick={() => {
                          session.undo();
                          setOpenTopMenu(null);
                        }}
                      >
                        <span className="popover-item-text">撤销</span>
                        <span className="popover-item-meta">Ctrl+Z</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        disabled={disabled}
                        onClick={beginRename}
                      >
                        <span className="popover-item-text">重命名文稿</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="popover-menu-item"
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(articlePath)
                            .then(() => showToast("已复制文稿路径"));
                          setOpenTopMenu(null);
                        }}
                      >
                        <span className="popover-item-text">复制文稿路径</span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="icon-btn"
                  aria-label={wideWidth ? "切换标准行宽" : "切换宽幅行宽"}
                  aria-pressed={wideWidth}
                  title={wideWidth ? "切换为标准居中行宽" : "切换为宽幅写作"}
                  onClick={() => setWideWidth((v) => !v)}
                >
                  <WideWidthIcon size={15} />
                </button>
              </>
            )}
          </div>

          {paneChrome?.actions}
        </div>
      </header>

      <div
        ref={stageRef}
        className="editor-stage"
        onMouseMove={handleStageMouseMove}
        onMouseLeave={() => {
          if (!blockMenuOpen) setBlockHandle(null);
        }}
      >
        <EditorFindBar
          editor={editor}
          docGeneration={editor?.generation ?? 0}
          disabled={disabled}
          request={findRequest}
          onNotify={showToast}
        />

        {!editor && (
          <div className="editor-empty-state">
            <h2>开始写作</h2>
            <p>
              从左侧打开一篇文稿，或直接新建。所有文稿以纯 Markdown 保存在本地，不锁格式，随时带走。
            </p>
            <button
              type="button"
              className="btn-primary"
              disabled={disabled}
              onClick={onRequestNewArticle}
            >
              新建文稿
            </button>
          </div>
        )}

        {/* 对标 Eden 画布顶部大号文稿标题，点击就地编辑，失焦或回车自动保存 */}
        {editor && (
          <div className="editor-doc-title-bar">
            {renaming ? (
              <input
                className="editor-doc-title-input"
                aria-label="重命名文稿路径"
                value={renameDraft}
                disabled={disabled}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => void commitRename()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    renameCancellingRef.current = true;
                    setRenaming(false);
                  }
                }}
                autoFocus
              />
            ) : (
              <button
                type="button"
                className="editor-doc-title-btn"
                title="点击重命名文稿"
                disabled={disabled}
                onClick={beginRename}
              >
                {displayTitle}
              </button>
            )}
          </div>
        )}

        <div
          className="editor-canvas"
          ref={session.attachContainer}
          hidden={!editor}
          onContextMenu={handleCanvasContextMenu}
          onKeyDownCapture={handleCanvasKeyDownCapture}
          onKeyUp={() => syncSlashMenu()}
          onClick={() => syncSlashMenu()}
        />

        {editor && blockHandle && (
          <div
            className="block-handle-wrap"
            style={{
              transform: `translate3d(${blockHandle.left}px, ${blockHandle.top}px, 0)`,
            }}
          >
            <button
              type="button"
              className="block-handle-btn"
              aria-label="段落块操作"
              aria-haspopup="menu"
              aria-expanded={blockMenuOpen}
              title="点击操作当前段落"
              onClick={() => setBlockMenuOpen((v) => !v)}
            >
              <GripIcon size={13} />
            </button>

            {blockMenuOpen && (
              <div className="block-action-menu" role="menu" aria-label="段落操作菜单">
                <div className="block-menu-label">{blockHandle.typeLabel}</div>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runBlockAction("copy")}
                >
                  <CopyIcon size={13} />
                  <span>复制本段</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runBlockAction("duplicate")}
                >
                  <DuplicateIcon size={13} />
                  <span>复制到下方</span>
                </button>
                <div className="block-menu-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item block-menu-item-danger"
                  onClick={() => runBlockAction("delete")}
                >
                  <TrashIcon size={13} />
                  <span>删除本段</span>
                </button>
              </div>
            )}
          </div>
        )}

        {editor && slashMenu && filteredSlashCommands.length > 0 && (
          <div
            className="slash-command-menu"
            style={{ top: `${slashMenu.top}px`, left: `${slashMenu.left}px` }}
            role="listbox"
            aria-label="快捷写作命令"
          >
            <div className="block-menu-label">快捷插入</div>
            {filteredSlashCommands.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={idx === slashMenu.activeIndex}
                className="slash-command-item"
                data-active={idx === slashMenu.activeIndex}
                onMouseEnter={() =>
                  setSlashMenu((prev) => (prev ? { ...prev, activeIndex: idx } : null))
                }
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySlashCommand(cmd);
                }}
              >
                <span>{cmd.label}</span>
                <span className="slash-command-hint">{cmd.hint}</span>
              </button>
            ))}
          </div>
        )}

        {editor && contextMenu && (
          <div
            className="editor-context-menu"
            style={{ top: `${contextMenu.top}px`, left: `${contextMenu.left}px` }}
            role="menu"
            aria-label="正文右键菜单"
          >
            {contextMenu.hasSelection ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runContextAction("copy")}
                >
                  <CopyIcon size={13} />
                  <span>复制</span>
                </button>
                <div className="block-menu-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runContextAction("bold")}
                >
                  <span className="context-fmt-badge">B</span>
                  <span>加粗</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runContextAction("italic")}
                >
                  <span className="context-fmt-badge context-fmt-italic">I</span>
                  <span>斜体</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runContextAction("code")}
                >
                  <span className="context-fmt-badge">&lt;/&gt;</span>
                  <span>行内代码</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runContextAction("quote")}
                >
                  <span className="context-fmt-badge">&gt;</span>
                  <span>设为引用</span>
                </button>
                {(onAskAiRewrite || onSaveSelectionAsSource) && (
                  <>
                    <div className="block-menu-divider" />
                    {onAskAiRewrite && (
                      <button
                        type="button"
                        role="menuitem"
                        className="block-menu-item"
                        onClick={() => runContextAction("ai-rewrite")}
                      >
                        <SparkleIcon size={13} />
                        <span>发给 AI 改写</span>
                      </button>
                    )}
                    {onSaveSelectionAsSource && (
                      <button
                        type="button"
                        role="menuitem"
                        className="block-menu-item"
                        onClick={() => runContextAction("save-source")}
                      >
                        <DuplicateIcon size={13} />
                        <span>存为本文素材</span>
                      </button>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runContextAction("select-all")}
                >
                  <span>全选正文</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => runContextAction("quote")}
                >
                  <span>当前行转为引用</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="block-menu-item"
                  onClick={() => {
                    handleExportAction("copy-md");
                    setContextMenu(null);
                  }}
                >
                  <CopyIcon size={13} />
                  <span>复制 Markdown 全文</span>
                </button>
              </>
            )}
          </div>
        )}

        {(localToast || visibleSessionMsg) && (
          <p className="editor-status-banner" role="status">
            {localToast || visibleSessionMsg}
          </p>
        )}
        {!localToast && !visibleSessionMsg && <p className="sr-only" role="status" />}
      </div>

      {editor && (
        <div className="editor-bottom-meta" aria-hidden="true">
          <span className="editor-meta-pill" data-dirty={dirty}>
            <span className="status-dot" data-state={saving ? "running" : dirty ? "dirty" : "saved"} />
            <span>
              {saving
                ? "保存中…"
                : dirty
                  ? "未保存修改"
                  : dateTag
                    ? `已保存 · ${dateTag}`
                    : "已保存"}
            </span>
          </span>
        </div>
      )}
    </section>
  );
}
