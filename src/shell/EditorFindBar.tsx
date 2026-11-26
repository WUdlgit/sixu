/**
 * 仿 VS Code 文内查找与替换浮条：
 * - 浮于正文画布右上角，左侧折叠箭头可展开/收起替换行；
 * - 查找框内嵌 Aa（区分大小写）、W（全词匹配）、.*（正则表达式）切换开关；
 * - 全文匹配不受 CodeMirror 虚拟滚动限制，全部替换作为单次事务提交，支持 Ctrl+Z 一键撤销；
 * - 严格避开中文输入法 isComposing，Esc 关闭后焦点平滑回到当前命中处。
 */

import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SourceEditor } from "../editor/document";
import {
  computeFindMatches,
  computeReplacementText,
  setFindHighlights,
  type FindMatch,
} from "../editor/findHighlight";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CloseIcon,
  ReplaceAllIcon,
  ReplaceIcon,
} from "./Icons";
import { usePresence } from "../styles/motion";

export interface FindBarRequest {
  mode: "find" | "replace";
  nonce: number;
}

interface EditorFindBarProps {
  editor: SourceEditor | null;
  docGeneration: number;
  disabled: boolean;
  request: FindBarRequest | null;
  onNotify?: (text: string) => void;
}

function findNearestMatchIndex(matches: FindMatch[], cursorPos: number): number {
  if (matches.length === 0) return -1;
  const idx = matches.findIndex((m) => m.from >= cursorPos);
  return idx >= 0 ? idx : 0;
}

export function EditorFindBar({
  editor,
  docGeneration,
  disabled,
  request,
  onNotify,
}: EditorFindBarProps) {
  const [open, setOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [shakeCount, setShakeCount] = useState(0);
  const [shaking, setShaking] = useState(false);
  const presence = usePresence(open && Boolean(editor), 150);

  const triggerShake = useCallback(() => {
    setShakeCount((c) => c + 1);
    setShaking(true);
  }, []);

  useEffect(() => {
    if (!shaking) return;
    const timer = window.setTimeout(() => setShaking(false), 300);
    return () => window.clearTimeout(timer);
  }, [shaking, shakeCount]);

  const findInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const lastEditorRef = useRef<SourceEditor | null>(null);
  const handledNonceRef = useRef<number>(0);

  const options = useMemo(
    () => ({ caseSensitive, wholeWord, regex }),
    [caseSensitive, wholeWord, regex],
  );

  // 响应外部 Ctrl+F / Ctrl+H / 菜单触发
  useEffect(() => {
    if (!request || request.nonce === handledNonceRef.current) return;
    handledNonceRef.current = request.nonce;
    if (!editor) return;

    const sel = editor.view.state.selection.main;
    const selectedText =
      sel.to > sel.from ? editor.view.state.sliceDoc(sel.from, sel.to) : "";
    const shouldSeedQuery =
      selectedText.length > 0 &&
      selectedText.length <= 200 &&
      !selectedText.includes("\n") &&
      !selectedText.includes("\r");

    const nextQuery = shouldSeedQuery ? selectedText : query;
    if (shouldSeedQuery) {
      setQuery(selectedText);
    }

    setOpen(true);
    if (request.mode === "replace") {
      setReplaceOpen(true);
    }

    window.requestAnimationFrame(() => {
      if (request.mode === "replace" && nextQuery.length > 0) {
        replaceInputRef.current?.focus();
        replaceInputRef.current?.select();
      } else {
        findInputRef.current?.focus();
        findInputRef.current?.select();
      }
    });
  }, [editor, query, request]);

  // 无打开文稿时自动关闭
  useEffect(() => {
    if (!editor && open) {
      setOpen(false);
    }
  }, [editor, open]);

  // 切换 editor 或卸载时清理旧编辑器高亮
  useEffect(() => {
    const prev = lastEditorRef.current;
    if (prev && prev !== editor) {
      try {
        prev.view.dispatch({ effects: setFindHighlights.of(null) });
      } catch {
        // 旧视图已销毁时忽略
      }
    }
    lastEditorRef.current = editor;
  }, [editor]);

  const computeResult = useMemo(() => {
    if (!open || !editor || !query) {
      return { matches: [] as FindMatch[], error: null as string | null, truncated: false };
    }
    // docGeneration 作为依赖确保正文变更时重算
    void docGeneration;
    return computeFindMatches(editor.view.state.doc.toString(), query, options);
  }, [docGeneration, editor, open, options, query]);

  const { matches, error, truncated } = computeResult;

  // 查询词、选项或文档变化时，将 activeIndex 校准到光标附近最近匹配
  useEffect(() => {
    if (!open || !editor) return;
    if (matches.length === 0) {
      setActiveIndex(-1);
      return;
    }
    const cursor = editor.view.state.selection.main.from;
    setActiveIndex((prev) => {
      if (prev >= 0 && prev < matches.length) {
        const cur = matches[prev];
        if (cur.from === cursor) return prev;
      }
      return findNearestMatchIndex(matches, cursor);
    });
  }, [editor, matches, open]);

  const safeIndex =
    matches.length === 0
      ? -1
      : activeIndex >= 0 && activeIndex < matches.length
        ? activeIndex
        : 0;

  // 同步正文高亮装饰
  useEffect(() => {
    if (!editor) return;
    if (!open || matches.length === 0) {
      editor.view.dispatch({ effects: setFindHighlights.of(null) });
      return;
    }
    editor.view.dispatch({
      effects: setFindHighlights.of({ matches, activeIndex: safeIndex }),
    });
  }, [editor, matches, open, safeIndex]);

  // 组件卸载时清空高亮
  useEffect(() => {
    return () => {
      const ed = lastEditorRef.current;
      if (ed) {
        try {
          ed.view.dispatch({ effects: setFindHighlights.of(null) });
        } catch {
          // 忽略已销毁视图
        }
      }
    };
  }, []);

  const revealMatch = useCallback(
    (targetIndex: number) => {
      if (!editor || matches.length === 0) return;
      const idx = ((targetIndex % matches.length) + matches.length) % matches.length;
      const match = matches[idx];
      setActiveIndex(idx);
      editor.view.dispatch({
        effects: [
          setFindHighlights.of({ matches, activeIndex: idx }),
          EditorView.scrollIntoView(EditorSelection.range(match.from, match.to), {
            y: "center",
          }),
        ],
        selection: { anchor: match.from, head: match.to },
      });
    },
    [editor, matches],
  );

  const handleClose = useCallback(() => {
    setOpen(false);
    if (editor) {
      editor.view.dispatch({ effects: setFindHighlights.of(null) });
      window.requestAnimationFrame(() => editor.view.focus());
    }
  }, [editor]);

  const handleReplaceCurrent = useCallback(() => {
    if (!editor || disabled || editor.view.composing || matches.length === 0 || safeIndex < 0) {
      return;
    }
    const target = matches[safeIndex];
    const matchedText = editor.view.state.sliceDoc(target.from, target.to);
    const nextText = computeReplacementText(matchedText, replacement, query, options);
    editor.view.dispatch({
      changes: { from: target.from, to: target.to, insert: nextText },
      selection: { anchor: target.from + nextText.length },
      scrollIntoView: true,
    });
  }, [disabled, editor, matches, options, query, replacement, safeIndex]);

  const handleReplaceAll = useCallback(() => {
    if (!editor || disabled || editor.view.composing || matches.length === 0) {
      return;
    }
    const doc = editor.view.state.doc;
    const changes = matches.map((m) => ({
      from: m.from,
      to: m.to,
      insert: computeReplacementText(doc.sliceString(m.from, m.to), replacement, query, options),
    }));
    const count = changes.length;
    editor.view.dispatch({ changes });
    onNotify?.(`已替换 ${count} 处`);
  }, [disabled, editor, matches, onNotify, options, query, replacement]);

  // F3 / Shift+F3 在浮条打开时随时支持上下跳转
  useEffect(() => {
    if (!open || !editor) return;
    function onWindowKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === "F3" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (matches.length > 0) {
          revealMatch(safeIndex + (event.shiftKey ? -1 : 1));
        }
      }
    }
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [editor, matches.length, open, revealMatch, safeIndex]);

  function handleOptionShortcut(e: React.KeyboardEvent): boolean {
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === "c") {
        e.preventDefault();
        setCaseSensitive((v) => !v);
        return true;
      }
      if (k === "w") {
        e.preventDefault();
        setWholeWord((v) => !v);
        return true;
      }
      if (k === "r") {
        e.preventDefault();
        setRegex((v) => !v);
        return true;
      }
    }
    return false;
  }

  if (!presence.mounted || !editor) return null;

  const countLabel = !query
    ? ""
    : error
      ? "正则错误"
      : matches.length === 0
        ? "无结果"
        : `${safeIndex + 1} / ${matches.length}${truncated ? "+" : ""}`;

  const noResult = Boolean(query) && !error && matches.length === 0;

  return (
    <div
      className="editor-find-bar"
      role="region"
      aria-label="文内查找与替换"
      data-replace-open={replaceOpen}
      data-presence={presence.state}
    >
      <button
        type="button"
        className="find-toggle-replace-btn"
        aria-label={replaceOpen ? "收起替换" : "展开替换"}
        aria-expanded={replaceOpen}
        title={replaceOpen ? "收起替换" : "展开替换 (Ctrl+H)"}
        onClick={() => setReplaceOpen((v) => !v)}
      >
        <span className="find-toggle-chevron" aria-hidden="true">
          <ChevronRightIcon size={12} />
        </span>
      </button>

      <div className="find-rows">
        {/* 第一行：查找 */}
        <div className="find-row">
          <div className="find-input-box" data-invalid={Boolean(error)} data-shake={shaking || undefined}>
            <input
              ref={findInputRef}
              type="text"
              className="find-input"
              aria-label="查找内容"
              placeholder="查找"
              value={query}
              onChange={(e) => {
                const next = e.target.value;
                setQuery(next);
                if (next && editor) {
                  const res = computeFindMatches(editor.view.state.doc.toString(), next, options);
                  if (res.matches.length > 0) {
                    const idx = findNearestMatchIndex(
                      res.matches,
                      editor.view.state.selection.main.from,
                    );
                    const m = res.matches[idx];
                    setActiveIndex(idx);
                    editor.view.dispatch({
                      effects: [
                        setFindHighlights.of({ matches: res.matches, activeIndex: idx }),
                        EditorView.scrollIntoView(EditorSelection.range(m.from, m.to), {
                          y: "center",
                        }),
                      ],
                    });
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (handleOptionShortcut(e)) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  handleClose();
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (matches.length > 0) {
                    revealMatch(safeIndex + (e.shiftKey ? -1 : 1));
                  } else if (query) {
                    triggerShake();
                  }
                }
              }}
            />
            <div className="find-option-group" role="group" aria-label="查找选项">
              <button
                type="button"
                className="find-opt-btn"
                aria-label="区分大小写"
                aria-pressed={caseSensitive}
                title="区分大小写 (Alt+C)"
                onClick={() => setCaseSensitive((v) => !v)}
              >
                Aa
              </button>
              <button
                type="button"
                className="find-opt-btn find-opt-word"
                aria-label="全词匹配"
                aria-pressed={wholeWord}
                title="全词匹配 (Alt+W)"
                onClick={() => setWholeWord((v) => !v)}
              >
                ab
              </button>
              <button
                type="button"
                className="find-opt-btn"
                aria-label="使用正则表达式"
                aria-pressed={regex}
                title="使用正则表达式 (Alt+R)"
                onClick={() => setRegex((v) => !v)}
              >
                .*
              </button>
            </div>
          </div>

          <span
            className="find-match-count"
            data-empty={noResult}
            data-error={Boolean(error)}
            title={error ?? undefined}
            aria-live="polite"
          >
            {countLabel}
          </span>

          <div className="find-actions">
            <button
              type="button"
              className="find-icon-btn"
              aria-label="上一个匹配项"
              title="上一个匹配项 (Shift+Enter)"
              disabled={matches.length === 0}
              onClick={() => revealMatch(safeIndex - 1)}
            >
              <ArrowUpIcon size={13} />
            </button>
            <button
              type="button"
              className="find-icon-btn"
              aria-label="下一个匹配项"
              title="下一个匹配项 (Enter)"
              disabled={matches.length === 0}
              onClick={() => revealMatch(safeIndex + 1)}
            >
              <ArrowDownIcon size={13} />
            </button>
            <button
              type="button"
              className="find-icon-btn"
              aria-label="关闭查找"
              title="关闭 (Esc)"
              onClick={handleClose}
            >
              <CloseIcon size={12} />
            </button>
          </div>
        </div>

        {/* 第二行：替换（平滑 Grid 展开/收起） */}
        <div
          className="find-replace-collapse"
          data-open={replaceOpen}
          aria-hidden={!replaceOpen || undefined}
          {...(!replaceOpen ? { inert: true } : {})}
        >
          <div className="find-row find-row-replace">
            <div className="find-input-box">
              <input
                ref={replaceInputRef}
                type="text"
                className="find-input"
                aria-label="替换为"
                placeholder="替换"
                value={replacement}
                disabled={disabled}
                onChange={(e) => setReplacement(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (handleOptionShortcut(e)) return;
                  if (e.key === "Escape") {
                    e.preventDefault();
                    handleClose();
                    return;
                  }
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.altKey) {
                    e.preventDefault();
                    handleReplaceAll();
                    return;
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleReplaceCurrent();
                  }
                }}
              />
            </div>

            <div className="find-replace-actions">
              <button
                type="button"
                className="find-icon-btn"
                aria-label="替换当前"
                title="替换当前 (Enter)"
                disabled={disabled || matches.length === 0}
                onClick={handleReplaceCurrent}
              >
                <ReplaceIcon size={14} />
              </button>
              <button
                type="button"
                className="find-icon-btn"
                aria-label="全部替换"
                title="全部替换 (Ctrl+Alt+Enter)"
                disabled={disabled || matches.length === 0}
                onClick={handleReplaceAll}
              >
                <ReplaceAllIcon size={14} />
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="find-error-banner" role="alert">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
