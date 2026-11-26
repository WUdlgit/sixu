/**
 * 正文编辑会话控制器（深模块）：
 * 统一承载 SourceEditor 生命周期、版本校验、未保存确认、窗口关闭与托盘退出拦截、
 * 文稿重命名以及阶段 6 的选区修改保护；使外壳、文稿抽屉与正文窗格共享同一权威状态。
 */

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadAppearance, subscribeAppearance } from "../styles/appearance";
import { formatFriendlyError } from "../writing/friendlyText";
import type { Proposal } from "./ai-panel";
import { SourceEditor, type Article, type HeadingItem } from "./document";
import { edenEditorExtensions } from "./theme";
import { ensureMarkdownPath, formatArticleDisplayName } from "../writing/sourceMeta";

const AUTOSAVE_DELAY_MS = 3000;

type Resume = {path:string; cursorUtf16:number; scrollTop:number};
type Location = {start:number; end:number; query:string};
type Intent = { kind: "quit" } | { kind: "open" | "create"; path: string; location?: Location };

export interface EditorSession {
  ready: boolean;
  locked: boolean;
  saving: boolean;
  disabled: boolean;
  editor: SourceEditor | null;
  articlePath: string;
  dirty: boolean;
  selection: { from: number; to: number } | null;
  headings: HeadingItem[];
  message: string;
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  attachContainer: (el: HTMLDivElement | null) => void;
  openArticle: (path: string, location?: Location) => void;
  createArticle: (path: string) => void;
  saveCurrent: () => void;
  renameArticle: (id: number, newPath: string) => Promise<boolean>;
  deleteArticle: (path: string) => Promise<boolean>;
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
  const savingRef = useRef(false);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const autoSavePausedVersionRef = useRef<string | null>(null);
  const closeHandlerRef = useRef<() => void>(() => {});
  const onWorkspaceMutatedRef = useRef(onWorkspaceMutated);
  onWorkspaceMutatedRef.current = onWorkspaceMutated;

  const [ready, setReady] = useState(false);
  const [autosaveEnabled, setAutosaveEnabled] = useState(() => loadAppearance().autosave);
  const [message, setMessage] = useState("");
  const [headings, setHeadings] = useState<HeadingItem[]>([]);
  const [, bump] = useState(0);
  const refresh = useCallback(() => bump((n) => n + 1), []);

  useEffect(() => subscribeAppearance((state) => setAutosaveEnabled(state.autosave)), []);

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
      // 异步切换/退出前冻结编辑区，并等待正在进行的后台保存落盘，避免状态竞态
      setInert(true);
      refresh();
      try {
        if (saveInFlightRef.current) {
          await saveInFlightRef.current.catch(() => {});
        }
        await action();
      } catch (error) {
        setMessage(formatFriendlyError(error));
      } finally {
        lockedRef.current = false;
        setInert(false);
        refresh();
      }
    },
    [refresh, setInert],
  );

  const saveEditor = useCallback(
    async (editor: SourceEditor, options?: { silent?: boolean }) => {
      if (saveInFlightRef.current) {
        await saveInFlightRef.current.catch(() => {});
      }
      const doc = editor.view.state.doc;
      const version = editor.version;
      const text = editor.serialize();
      savingRef.current = true;
      refresh();
      let task!: Promise<void>;
      task = (async () => {
        try {
          const result = await invoke<Article>("save_article", {
            id: editor.article.id,
            version,
            text,
          });
          if (currentRef.current === editor) {
            editor.markSaved(result, doc);
            autoSavePausedVersionRef.current = null;
          }
          if (!options?.silent) {
            setMessage("已保存");
          }
          onWorkspaceMutatedRef.current();
        } finally {
          savingRef.current = false;
          if (saveInFlightRef.current === task) {
            saveInFlightRef.current = null;
          }
          refresh();
        }
      })();
      saveInFlightRef.current = task;
      await task;
    },
    [refresh],
  );

  const saveCurrent = useCallback(() => {
    const editor = currentRef.current;
    if (!editor || lockedRef.current || pendingRef.current || editor.view.composing) {
      return;
    }
    // 保存正文走无锁后台快照，绝不冻结编辑区打断连续输入
    void saveEditor(editor, { silent: false }).catch((error) => {
      setMessage(formatFriendlyError(error));
    });
  }, [saveEditor]);

  const queuedWrite = useRef(Promise.resolve());
  const persist = useCallback((editor: SourceEditor) => {
    const data = {path:editor.article.path, cursorUtf16:editor.view.state.selection.main.head,
      scrollTop:editor.view.scrollDOM.scrollTop};
    queuedWrite.current = queuedWrite.current.then(() => invoke<void>("save_resume_state", data))
      .catch(e => setMessage(String(e)));
    return queuedWrite.current;
  }, []);
  const perform = useCallback(
    async (intent: Intent) => {
      if (currentRef.current) await persist(currentRef.current);
      if (intent.kind === "quit") {
        await getCurrentWindow().destroy();
        return;
      }
      const article = await invoke<Article>(
        intent.kind === "open" ? "open_article" : "create_article",
        intent.kind === "open" ? { path: intent.path } : { path: intent.path, text: "" },
      );

      const resume = await invoke<Resume | null>("get_resume_state", {path:article.path}).catch(() => null);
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
      autoSavePausedVersionRef.current = null;
      if (containerRef.current && next.view.dom.parentElement !== containerRef.current) {
        containerRef.current.replaceChildren(next.view.dom);
      }
      let notice = "";
      if (intent.location) {
        const {start,end,query} = intent.location;
        if (article.text.slice(start,end) === query) {
          const pos = article.text.slice(0,start).replace(/^\uFEFF/, "").replace(/\r\n?/g,"\n").length;
          next.view.dispatch({selection:{anchor:pos, head:pos+query.replace(/\r\n?/g,"\n").length},scrollIntoView:true});
        } else notice = "正文已变化，请重新搜索。";
      } else if (resume) {
        next.view.dispatch({selection:{anchor:Math.min(resume.cursorUtf16,next.view.state.doc.length)}});
        requestAnimationFrame(() => { if (currentRef.current===next) next.view.scrollDOM.scrollTop=resume.scrollTop; });
      }
      setMessage(notice);
      setHeadings(next.headings());
      onWorkspaceMutatedRef.current();
      refresh();
    },
    [refresh, saveCurrent, persist],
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

  const interacted = useRef(false);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void invoke<Resume|null>("get_resume_state").then(last => {
      if (active && last && !interacted.current && !currentRef.current && !lockedRef.current) request({kind:"open",path:last.path});
    }).catch(e => {if (active) setMessage(String(e));});
    return () => {active=false;};
  }, [ready,request]);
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
      const nextPath = ensureMarkdownPath(rawPath);
      if (!nextPath || lockedRef.current || pendingRef.current) return false;
      let ok = false;
      await exclusive(async () => {
        await invoke("rename_article", { id, path: nextPath });
        if (currentRef.current && currentRef.current.article.id === id) {
          currentRef.current.updatePath(nextPath);
        }
        setMessage(`已重命名为 ${formatArticleDisplayName(nextPath)}`);
        onWorkspaceMutatedRef.current();
        ok = true;
      });
      return ok;
    },
    [exclusive],
  );

  const deleteArticle = useCallback(
    async (rawPath: string): Promise<boolean> => {
      const targetPath = rawPath.trim();
      if (!targetPath || lockedRef.current || pendingRef.current) return false;
      let ok = false;
      await exclusive(async () => {
        await invoke("delete_article", { path: targetPath });
        if (currentRef.current && currentRef.current.article.path === targetPath) {
          currentRef.current.view.destroy();
          currentRef.current = null;
          containerRef.current?.replaceChildren();
          setHeadings([]);
        }
        setMessage(`已删除 ${targetPath}`);
        onWorkspaceMutatedRef.current();
        ok = true;
      });
      return ok;
    },
    [exclusive],
  );

  const openArticle = useCallback(
    (path: string, location?:Location) => {
      interacted.current = true;
      const trimmed = path.trim();
      if (!trimmed) return;
      request({ kind: "open", path: trimmed, location });
    },
    [request],
  );

  const createArticle = useCallback(
    (path: string) => {
      const normalized = ensureMarkdownPath(path);
      if (!normalized) return;
      interacted.current = true;
      request({ kind: "create", path: normalized });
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
  const docGeneration = editor?.generation ?? 0;

  // 停笔 3 秒后静默自动保存（避开中文输入法组合态、弹窗与冲突版本，且不冻结编辑区）
  useEffect(() => {
    if (!autosaveEnabled || !editor || !editor.dirty) return;
    if (lockedRef.current || pendingRef.current) return;
    if (autoSavePausedVersionRef.current === editor.version) return;

    const timer = window.setTimeout(() => {
      const active = currentRef.current;
      if (
        !active ||
        active !== editor ||
        !active.dirty ||
        lockedRef.current ||
        pendingRef.current ||
        savingRef.current ||
        active.view.composing ||
        autoSavePausedVersionRef.current === active.version
      ) {
        return;
      }
      void saveEditor(active, { silent: true }).catch((error) => {
        autoSavePausedVersionRef.current = active.version;
        setMessage(formatFriendlyError(error));
      });
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [autosaveEnabled, editor, docGeneration, saveEditor]);

  useEffect(() => {
    if (!editor) return;
    let timer:number;
    const schedule = () => {clearTimeout(timer); timer=window.setTimeout(() => {
      if (currentRef.current===editor && !lockedRef.current) void persist(editor);
    },350);};
    schedule();
    editor.view.scrollDOM.addEventListener("scroll",schedule);
    return () => {clearTimeout(timer);editor.view.scrollDOM.removeEventListener("scroll",schedule);};
  },[editor,range?.head,editor?.article.path,persist]);

  return {
    ready,
    locked: lockedRef.current,
    saving: savingRef.current,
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
    deleteArticle,
    undo,
    jumpToHeading,
    acceptProposal,
    resolveUnsaved,
  };
}
