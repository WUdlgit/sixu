/**
 * 正文编辑会话控制器（深模块）：
 * 统一承载 SourceEditor 生命周期、版本校验、未保存确认、窗口关闭与托盘退出拦截、
 * 文稿重命名以及阶段 6 的选区修改保护；使外壳、文稿抽屉与正文窗格共享同一权威状态。
 */

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Proposal } from "./ai-panel";
import { SourceEditor, type Article, type HeadingItem } from "./document";
import { edenEditorExtensions } from "./theme";

type Intent = { kind: "quit" } | { kind: "open" | "create"; path: string };

export interface EditorSession {
  ready: boolean;
  locked: boolean;
  disabled: boolean;
  editor: SourceEditor | null;
  articlePath: string;
  dirty: boolean;
  selection: { from: number; to: number } | null;
  headings: HeadingItem[];
  message: string;
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  attachContainer: (el: HTMLDivElement | null) => void;
  openArticle: (path: string) => void;
  createArticle: (path: string) => void;
  saveCurrent: () => void;
  renameArticle: (id: number, newPath: string) => Promise<boolean>;
  undo: () => void;
  jumpToHeading: (pos: number) => void;
  acceptProposal: (proposal: Proposal) => Promise<string>;
  resolveUnsaved: (choice: "save" | "discard" | "cancel") => void;
}

export function useEditorSession(onWorkspaceMutated: () => void): EditorSession {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const currentRef = useRef<SourceEditor | null>(null);
  const pendingRef = useRef<Intent | null>(null);
  const lockedRef = useRef(false);
  const closeHandlerRef = useRef<() => void>(() => {});
  const onWorkspaceMutatedRef = useRef(onWorkspaceMutated);
  onWorkspaceMutatedRef.current = onWorkspaceMutated;

  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [headings, setHeadings] = useState<HeadingItem[]>([]);
  const [, bump] = useState(0);
  const refresh = useCallback(() => bump((n) => n + 1), []);

  // 注册窗口关闭与托盘退出统一拦截
  useEffect(() => {
    let disposed = false;
    const listener = getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      closeHandlerRef.current();
    });
    listener
      .then(() => {
        if (!disposed) setReady(true);
      })
      .catch((error) => setMessage(String(error)));

    return () => {
      disposed = true;
      void listener.then((stop) => stop()).catch(() => {});
      currentRef.current?.view.destroy();
      currentRef.current = null;
    };
  }, []);

  const setInert = useCallback((value: boolean) => {
    if (containerRef.current) {
      containerRef.current.inert = value;
    }
  }, []);

  const attachContainer = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    if (!el) return;
    el.inert = lockedRef.current;
    const editor = currentRef.current;
    if (editor && editor.view.dom.parentElement !== el) {
      el.replaceChildren(editor.view.dom);
    }
  }, []);

  const exclusive = useCallback(
    async (action: () => Promise<void>) => {
      if (lockedRef.current) return;
      lockedRef.current = true;
      // 异步读写前先冻结编辑区，避免挂起期间的新输入被后续打开/关闭丢弃
      setInert(true);
      refresh();
      try {
        await action();
      } catch (error) {
        setMessage(String(error));
      } finally {
        lockedRef.current = false;
        setInert(false);
        refresh();
      }
    },
    [refresh, setInert],
  );

  const saveEditor = useCallback(async (editor: SourceEditor) => {
    const doc = editor.view.state.doc;
    const result = await invoke<Article>("save_article", {
      id: editor.article.id,
      version: editor.version,
      text: editor.serialize(),
    });
    editor.markSaved(result, doc);
    setMessage("已保存");
    onWorkspaceMutatedRef.current();
  }, []);

  const saveCurrent = useCallback(() => {
    const editor = currentRef.current;
    if (editor && !pendingRef.current && !editor.view.composing) {
      void exclusive(() => saveEditor(editor));
    }
  }, [exclusive, saveEditor]);

  const perform = useCallback(
    async (intent: Intent) => {
      if (intent.kind === "quit") {
        await getCurrentWindow().destroy();
        return;
      }
      const article = await invoke<Article>(
        intent.kind === "open" ? "open_article" : "create_article",
        intent.kind === "open" ? { path: intent.path } : { path: intent.path, text: "" },
      );

      const mount = containerRef.current ?? document.createElement("div");
      const next = new SourceEditor(
        mount,
        article,
        (docChanged) => {
          if (docChanged) {
            setHeadings(next.headings());
          }
          refresh();
        },
        saveCurrent,
        edenEditorExtensions,
      );

      currentRef.current?.view.destroy();
      currentRef.current = next;
      if (containerRef.current && next.view.dom.parentElement !== containerRef.current) {
        containerRef.current.replaceChildren(next.view.dom);
      }
      setMessage("");
      setHeadings(next.headings());
      onWorkspaceMutatedRef.current();
      refresh();
    },
    [refresh, saveCurrent],
  );

  const request = useCallback(
    (intent: Intent) => {
      if (lockedRef.current || pendingRef.current) return;
      if (currentRef.current?.view.composing) {
        setMessage("请先确认或取消当前输入法组合。");
        return;
      }
      if (currentRef.current?.dirty) {
        pendingRef.current = intent;
        dialogRef.current?.showModal();
      } else {
        void exclusive(() => perform(intent));
      }
    },
    [exclusive, perform],
  );

  closeHandlerRef.current = () => request({ kind: "quit" });

  const resolveUnsaved = useCallback(
    (choice: "save" | "discard" | "cancel") => {
      const intent = pendingRef.current;
      if (!intent || lockedRef.current) return;
      if (choice === "cancel") {
        pendingRef.current = null;
        dialogRef.current?.close();
        currentRef.current?.view.focus();
        return;
      }
      void exclusive(async () => {
        try {
          if (choice === "save") {
            await saveEditor(currentRef.current!);
          }
          await perform(intent);
        } finally {
          pendingRef.current = null;
          if (dialogRef.current?.open) {
            dialogRef.current.close();
          }
        }
      });
    },
    [exclusive, perform, saveEditor],
  );

  const acceptProposal = useCallback(
    async (proposal: Proposal): Promise<string> => {
      const editor = currentRef.current;
      if (
        !editor ||
        editor !== proposal.editor ||
        editor.generation !== proposal.generation ||
        editor.version !== proposal.version
      ) {
        throw new Error("原文已变化，请重新生成修改。");
      }
      if (lockedRef.current || pendingRef.current || editor.view.composing) {
        throw new Error("请在当前操作结束后重新确认。");
      }
      lockedRef.current = true;
      setInert(true);
      refresh();
      try {
        // 已有未保存修改时只更新草稿，不静默覆盖用户尚未保存的改动
        const wasDirty = editor.dirty;
        let saved: Article | undefined;
        if (wasDirty) {
          const disk = await invoke<Article>("open_article", { path: editor.article.path });
          if (disk.id !== editor.article.id || disk.version !== proposal.version) {
            throw new Error("磁盘原文已变化，请重新打开并生成修改。");
          }
        } else {
          saved = await invoke<Article>("save_article", {
            id: editor.article.id,
            version: proposal.version,
            text: editor.replacementText(proposal, proposal.replacement),
          });
        }
        editor.view.dispatch({
          changes: { from: proposal.from, to: proposal.to, insert: proposal.replacement },
        });
        if (saved) {
          editor.markSaved(saved, editor.view.state.doc);
        }
        return wasDirty ? "已应用到未保存草稿" : "已应用并保存选区修改";
      } finally {
        lockedRef.current = false;
        setInert(false);
        refresh();
      }
    },
    [refresh, setInert],
  );

  const renameArticle = useCallback(
    async (id: number, rawPath: string): Promise<boolean> => {
      const nextPath = rawPath.trim();
      if (!nextPath || lockedRef.current || pendingRef.current) return false;
      let ok = false;
      await exclusive(async () => {
        await invoke("rename_article", { id, path: nextPath });
        if (currentRef.current && currentRef.current.article.id === id) {
          currentRef.current.updatePath(nextPath);
        }
        setMessage(`已重命名为 ${nextPath}`);
        onWorkspaceMutatedRef.current();
        ok = true;
      });
      return ok;
    },
    [exclusive],
  );

  const openArticle = useCallback(
    (path: string) => {
      const trimmed = path.trim();
      if (!trimmed) return;
      request({ kind: "open", path: trimmed });
    },
    [request],
  );

  const createArticle = useCallback(
    (path: string) => {
      const trimmed = path.trim();
      if (!trimmed) return;
      request({ kind: "create", path: trimmed });
    },
    [request],
  );

  const undo = useCallback(() => {
    currentRef.current?.undo();
  }, []);

  const jumpToHeading = useCallback((pos: number) => {
    currentRef.current?.jump(pos);
  }, []);

  const editor = currentRef.current;
  const range = editor?.view.state.selection.main;

  return {
    ready,
    locked: lockedRef.current,
    disabled: !ready || lockedRef.current,
    editor,
    articlePath: editor?.article.path ?? "",
    dirty: editor?.dirty ?? false,
    selection: range ? { from: range.from, to: range.to } : null,
    headings,
    message,
    dialogRef,
    attachContainer,
    openArticle,
    createArticle,
    saveCurrent,
    renameArticle,
    undo,
    jumpToHeading,
    acceptProposal,
    resolveUnsaved,
  };
}
