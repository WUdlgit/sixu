/**
 * 正式正文窗格（阶段 7c）：
 * 承载 CodeMirror 6 沉浸排版编辑区、工具条（保存/撤销/重命名/选区/专注模式）与状态提示。
 * 7e 迁入正式讨论窗格前，底部以深色过渡区保留 AiPanel，确保阶段 6 回归不退化。
 */

import { useState } from "react";
import { AiPanel } from "../editor/ai-panel";
import type { EditorSession } from "../editor/useEditorSession";

interface EditorPaneProps {
  session: EditorSession;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  onRequestNewArticle: () => void;
}

export function EditorPane({
  session,
  focusMode,
  onToggleFocusMode,
  onRequestNewArticle,
}: EditorPaneProps) {
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const { editor, articlePath, dirty, selection, disabled, message } = session;

  function beginRename() {
    if (!editor) return;
    setRenameDraft(editor.article.path);
    setRenaming(true);
  }

  async function submitRename(event: React.FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const next = renameDraft.trim();
    if (!next || next === editor.article.path) {
      setRenaming(false);
      return;
    }
    const ok = await session.renameArticle(editor.article.id, next);
    if (ok) {
      setRenaming(false);
    }
  }

  return (
    <section
      className="editor-pane"
      data-focus={focusMode}
      aria-label="正文编辑"
    >
      <div className="editor-toolbar">
        <div className="editor-toolbar-left">
          {editor ? (
            renaming ? (
              <form className="inline-form" onSubmit={(e) => void submitRename(e)}>
                <input
                  className="inline-input"
                  aria-label="重命名文稿路径"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setRenaming(false);
                  }}
                  autoFocus
                />
                <button type="submit" className="toolbar-btn" disabled={disabled || !renameDraft.trim()}>
                  确定
                </button>
                <button
                  type="button"
                  className="toolbar-btn"
                  onClick={() => setRenaming(false)}
                >
                  取消
                </button>
              </form>
            ) : (
              <>
                <span className="editor-doc-path" title={articlePath}>
                  {articlePath}
                </span>
                <span className="editor-save-badge" data-dirty={dirty}>
                  {dirty ? "未保存" : "已保存"}
                </span>
                <button
                  type="button"
                  className="toolbar-btn toolbar-btn-ghost"
                  disabled={disabled}
                  onClick={beginRename}
                >
                  重命名
                </button>
              </>
            )
          ) : (
            <span className="editor-doc-path editor-doc-empty">未打开文稿</span>
          )}
        </div>

        <div className="editor-toolbar-right">
          {selection && (
            <span className="editor-selection-meta" aria-label="选区">
              选区 {selection.from}–{selection.to}
            </span>
          )}
          <button
            type="button"
            className="toolbar-btn"
            disabled={disabled || !editor}
            onClick={session.undo}
          >
            撤销
          </button>
          <button
            type="button"
            className="toolbar-btn toolbar-btn-primary"
            disabled={disabled || !editor}
            onClick={session.saveCurrent}
          >
            保存正文
          </button>
          <button
            type="button"
            className="toolbar-btn"
            aria-pressed={focusMode}
            title={focusMode ? "退出专注模式 (Esc / Ctrl+Shift+F)" : "专注模式 (Ctrl+Shift+F)"}
            onClick={onToggleFocusMode}
          >
            {focusMode ? "退出专注" : "专注"}
          </button>
        </div>
      </div>

      <div className="editor-stage">
        {!editor && (
          <div className="editor-empty-state">
            <h2>开始写作</h2>
            <p>
              从左侧文稿抽屉选择一篇 Markdown 文稿打开，或直接创建一篇新文稿。正文采用 UTF-8
              源文存储，保留原有 BOM 与换行符。
            </p>
            <button
              type="button"
              className="toolbar-btn toolbar-btn-primary"
              disabled={disabled}
              onClick={onRequestNewArticle}
            >
              新建文稿
            </button>
          </div>
        )}

        <div
          className="editor-canvas"
          ref={session.attachContainer}
          hidden={!editor}
        />

        {message && (
          <p className="editor-status-banner" role="status">
            {message}
          </p>
        )}
        {!message && <p className="sr-only" role="status" />}

        {editor && !focusMode && (
          <div className="editor-ai-dock">
            <AiPanel
              key={editor.sessionId}
              editor={editor}
              disabled={disabled}
              accept={session.acceptProposal}
            />
          </div>
        )}
      </div>
    </section>
  );
}
