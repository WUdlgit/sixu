/**
 * 思序正式桌面应用外壳（Eden 单一侧栏 + 大圆角浮岛工作区 + 悬浮状态胶囊）：
 * 协调统一左侧边栏、1～3 并排大圆角浮岛窗格、专注模式、统一编辑器会话与未保存退出拦截。
 */

import { invoke } from "@tauri-apps/api/core";
import {countDocumentStats} from "../editor/document";
import {WorkspaceSearch, type WorkspaceSearchFocusRequest} from "./WorkspaceSearch";
import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import { useEditorSession } from "../editor/useEditorSession";
import {
  addPane,
  closePane,
  createDefaultLayout,
  focusAdjacentPane,
  focusPaneByIndex,
  replacePane,
  resizeAdjacentPanes,
  setDrawer,
  type DrawerTab,
  type LayoutState,
  type NavSection,
  type PaneKind,
} from "../layout/model";
import {
  fetchLatestBackupSummary,
  listWorkspaceArticles,
  loadLayoutState,
  saveLayoutState,
  type ArticleEntry,
} from "../layout/storage";
import { formatArticleDisplayName } from "../writing/sourceMeta";
import { useWritingContext, type DiscussionItem, type TraceTarget } from "../writing/useWritingContext";
import { DiscussionPane } from "./DiscussionPane";
import type { FindBarRequest } from "./EditorFindBar";
import { EditorPane } from "./EditorPane";
import { SidebarToggleIcon } from "./Icons";
import { MaintenanceModal } from "./MaintenanceModal";
import { MaterialsPane } from "./MaterialsPane";
import { OutlinePane } from "./OutlinePane";
import { PaneWorkspace, type PaneChrome } from "./PaneWorkspace";
import { SettingsModal } from "./SettingsModal";
import { Sidebar, type AppMode } from "./Sidebar";
import { StatusBar, type AiRunStatus } from "./StatusBar";
import { WindowTitlebar } from "./WindowTitlebar";
import { WorkspaceHome } from "./WorkspaceHome";

export function AppShell() {
  const [appMode, setAppMode] = useState<AppMode>("home");
  const [stageDiscussions, setStageDiscussions] = useState<DiscussionItem[]>([]);
  const [stageDiscussionId, setStageDiscussionId] = useState<number | null>(null);
  const [discussionRefreshKey, setDiscussionRefreshKey] = useState(0);
  const [layout, setLayout] = useState<LayoutState>(() => createDefaultLayout());
  const [hydrated, setHydrated] = useState(false);
  const [navSection, setNavSection] = useState<NavSection>("articles");
  const [creatingOpen, setCreatingOpen] = useState(false);

  const [articles, setArticles] = useState<ArticleEntry[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(true);
  const [articlesError, setArticlesError] = useState("");
  const [aiStatus, setAiStatus] = useState<AiRunStatus>("idle");
  const [latestBackup, setLatestBackup] = useState<string | null>(null);
  const [traceTarget, setTraceTarget] = useState<TraceTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFocus, setSettingsFocus] = useState<"memory" | "prompt" | null>(null);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [maintenanceTab, setMaintenanceTab] = useState<"import" | "restore">("import");
  const [findRequest, setFindRequest] = useState<FindBarRequest | null>(null);
  const [searchFocusRequest, setSearchFocusRequest] =
    useState<WorkspaceSearchFocusRequest | null>(null);

  const SIDEBAR_WIDTH_KEY = "sixu:sidebar-width:v1";
  const DEFAULT_SIDEBAR_WIDTH = 236;
  const MIN_SIDEBAR_WIDTH = 220;
  const MAX_SIDEBAR_WIDTH = 380;

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const raw = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (Number.isFinite(raw) && raw > 0) {
        return Math.round(Math.min(Math.max(raw, MIN_SIDEBAR_WIDTH), MAX_SIDEBAR_WIDTH));
      }
    } catch {
      // 忽略受限环境读取失败
    }
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const sidebarDragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const clampSidebarWidth = useCallback((w: number) => {
    const viewportCap =
      typeof window !== "undefined" ? Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.38)) : MAX_SIDEBAR_WIDTH;
    return Math.round(Math.min(Math.max(w, MIN_SIDEBAR_WIDTH), Math.min(MAX_SIDEBAR_WIDTH, viewportCap)));
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // 忽略受限环境写入失败
    }
  }, [sidebarWidth]);

  function startSidebarResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    sidebarDragRef.current = { startX: event.clientX, startWidth: sidebarWidth };
    setSidebarResizing(true);
  }

  function moveSidebarResize(event: React.PointerEvent<HTMLDivElement>) {
    const active = sidebarDragRef.current;
    if (!active) return;
    const next = clampSidebarWidth(active.startWidth + (event.clientX - active.startX));
    setSidebarWidth(next);
  }

  function endSidebarResize(event: React.PointerEvent<HTMLDivElement>) {
    if (!sidebarDragRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    sidebarDragRef.current = null;
    setSidebarResizing(false);
  }

  function handleSidebarSplitterKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSidebarWidth((w) => clampSidebarWidth(w - 16));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSidebarWidth((w) => clampSidebarWidth(w + 16));
    } else if (event.key === "Home") {
      event.preventDefault();
      setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    }
  }

  const paneRefs = useRef<Array<HTMLElement | null>>([]);
  const saveTimerRef = useRef<number | null>(null);

  const refreshArticles = useCallback(() => {
    setArticlesLoading(true);
    setArticlesError("");
    listWorkspaceArticles()
      .then((list) => setArticles(list))
      .catch((error) => setArticlesError(String(error)))
      .finally(() => setArticlesLoading(false));
  }, []);

  const session = useEditorSession(refreshArticles);
  const sessionEditorRef = useRef(session.editor);
  sessionEditorRef.current = session.editor;
  const docStats = useMemo(
    () =>
      session.editor
        ? countDocumentStats(session.editor.view.state.doc.toString())
        : { words: 0, characters: 0 },
    [session.editor?.view.state.doc],
  );
  const currentArticleMeta = useMemo(
    () => articles.find((a) => a.path === session.articlePath),
    [articles, session.articlePath],
  );
  const writing = useWritingContext(session.editor?.article.id ?? null);

  useEffect(() => {
    let active = true;
    loadLayoutState()
      .then((restored) => {
        if (active) setLayout(restored);
      })
      .finally(() => {
        if (active) setHydrated(true);
      });
    refreshArticles();
    void fetchLatestBackupSummary().then((summary) => {
      if (active) setLatestBackup(summary);
    });
    return () => {
      active = false;
    };
  }, [refreshArticles]);

  useEffect(() => {
    if (!hydrated) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void saveLayoutState(layout);
    }, 180);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [layout, hydrated]);

  useEffect(() => {
    function moveFocusToPane(index: number) {
      const target = paneRefs.current[index];
      if (!target) return;
      const cmContent = target.querySelector<HTMLElement>(".cm-content");
      if (cmContent) {
        cmContent.focus();
      } else {
        target.focus();
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return;
      const mod = event.ctrlKey || event.metaKey;
      const lowerKey = event.key.toLowerCase();

      // Ctrl+N：新建文稿
      if (mod && !event.shiftKey && !event.altKey && lowerKey === "n") {
        event.preventDefault();
        setAppMode("workspace");
        setNavSection("articles");
        setLayout((prev) => setDrawer(prev, true, "articles"));
        setCreatingOpen(true);
        return;
      }

      // Ctrl+\：折叠/展开左侧边栏
      if (mod && !event.shiftKey && !event.altKey && event.key === "\\") {
        event.preventDefault();
        setLayout((prev) => setDrawer(prev, !prev.drawerOpen));
        return;
      }

      // Ctrl+,：打开/关闭设置弹窗
      if (mod && !event.shiftKey && !event.altKey && event.key === ",") {
        event.preventDefault();
        setSettingsFocus(null);
        setSettingsOpen((open) => !open);
        return;
      }

      // Ctrl+Shift+F：展开侧边栏并聚焦全工作区搜索
      if (mod && event.shiftKey && !event.altKey && lowerKey === "f") {
        event.preventDefault();
        const ed = sessionEditorRef.current;
        let initialQuery: string | undefined;
        if (ed) {
          const sel = ed.view.state.selection.main;
          if (sel.to > sel.from && sel.to - sel.from <= 120) {
            const text = ed.view.state.sliceDoc(sel.from, sel.to);
            if (!text.includes("\n") && !text.includes("\r")) {
              initialQuery = text;
            }
          }
        }
        setAppMode("workspace");
        setNavSection("search");
        setLayout((prev) => setDrawer(prev, true));
        setSearchFocusRequest({ nonce: Date.now(), initialQuery });
        return;
      }

      // Ctrl+F / Ctrl+H：屏蔽 WebView2 原生查找条，唤起文内查找/替换浮条
      if (mod && !event.shiftKey && !event.altKey && (lowerKey === "f" || lowerKey === "h")) {
        event.preventDefault();
        if (sessionEditorRef.current) {
          setAppMode("workspace");
          setLayout((prev) => addPane(prev, "editor"));
          setFindRequest({
            mode: lowerKey === "h" ? "replace" : "find",
            nonce: Date.now(),
          });
        }
        return;
      }

      if (event.altKey && !event.ctrlKey && !event.metaKey && ["1", "2", "3"].includes(event.key)) {
        const targetIndex = Number(event.key) - 1;
        setLayout((prev) => {
          if (targetIndex >= prev.panes.length) return prev;
          window.requestAnimationFrame(() => moveFocusToPane(targetIndex));
          return focusPaneByIndex(prev, targetIndex);
        });
        event.preventDefault();
        return;
      }

      if (event.key === "F6") {
        const step: 1 | -1 = event.shiftKey ? -1 : 1;
        setLayout((prev) => {
          if (prev.panes.length <= 1) return prev;
          const next = focusAdjacentPane(prev, step);
          window.requestAnimationFrame(() => moveFocusToPane(next.activePane));
          return next;
        });
        event.preventDefault();
        return;
      }

      if (event.ctrlKey && event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        const step: 1 | -1 = event.key === "ArrowLeft" ? -1 : 1;
        setLayout((prev) => {
          if (prev.panes.length <= 1) return prev;
          const next = focusAdjacentPane(prev, step);
          window.requestAnimationFrame(() => moveFocusToPane(next.activePane));
          return next;
        });
        event.preventDefault();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const refreshLatestBackup = useCallback(() => {
    void fetchLatestBackupSummary().then((summary) => {
      setLatestBackup(summary);
    });
  }, []);

  const handleSelectNav = useCallback((section: NavSection) => {
    if (section === "settings") {
      setSettingsFocus(null);
      setSettingsOpen(true);
      return;
    }
    if (section === "maintenance") {
      setMaintenanceTab("import");
      setMaintenanceOpen(true);
      return;
    }
    setNavSection(section);
    setLayout((prev) => setDrawer(prev, true));
  }, []);

  const handleOpenPreferences = useCallback((focus: "memory" | "prompt") => {
    setSettingsFocus(focus);
    setSettingsOpen(true);
  }, []);

  const handleToggleDrawer = useCallback(() => {
    setLayout((prev) => setDrawer(prev, !prev.drawerOpen));
  }, []);

  const handleSelectDrawerTab = useCallback((tab: DrawerTab) => {
    setNavSection("articles");
    setLayout((prev) => setDrawer(prev, true, tab));
  }, []);

  const ensureEditorPaneVisible = useCallback(() => {
    setLayout((prev) => addPane(prev, "editor"));
  }, []);

  const handleOpenArticle = useCallback(
    (path: string) => {
      setAppMode("workspace");
      ensureEditorPaneVisible();
      session.openArticle(path);
    },
    [ensureEditorPaneVisible, session],
  );

  const handleCreateArticle = useCallback(
    (path: string) => {
      setAppMode("workspace");
      ensureEditorPaneVisible();
      session.createArticle(path);
    },
    [ensureEditorPaneVisible, session],
  );

  const handleRequestNewArticle = useCallback(() => {
    setNavSection("articles");
    setLayout((prev) => setDrawer(prev, true, "articles"));
    setCreatingOpen(true);
  }, []);

  const revealPane = useCallback((target: PaneKind, keep?: PaneKind) => {
    setLayout((prev) => {
      if (prev.panes.includes(target)) {
        return addPane(prev, target);
      }
      if (prev.panes.length < 3) {
        return addPane(prev, target);
      }
      const replaceIdx = prev.panes.findIndex((p) => p !== "editor" && p !== keep);
      return replacePane(prev, replaceIdx >= 0 ? replaceIdx : prev.panes.length - 1, target);
    });
  }, []);

  const handleTraceHighlight = useCallback(
    (sourceId: number, highlightId?: number) => {
      setAppMode("workspace");
      setTraceTarget({ kind: "highlight", sourceId, highlightId, nonce: Date.now() });
      revealPane("materials", "outline");
    },
    [revealPane],
  );

  const handleTraceMessage = useCallback(
    (discussionId: number, messageId: number) => {
      setAppMode("workspace");
      setTraceTarget({ kind: "message", discussionId, messageId, nonce: Date.now() });
      revealPane("discussion", "outline");
    },
    [revealPane],
  );

  const handleTogglePane = useCallback((target: PaneKind) => {
    setLayout((prev) => {
      const idx = prev.panes.indexOf(target);
      if (idx !== -1 && prev.panes.length > 1) {
        return closePane(prev, idx);
      }
      if (idx !== -1) {
        return focusPaneByIndex(prev, idx);
      }
      if (prev.panes.length < 3) {
        return addPane(prev, target);
      }
      const replaceIdx = prev.panes.findIndex((p) => p !== "editor");
      return replacePane(prev, replaceIdx >= 0 ? replaceIdx : prev.panes.length - 1, target);
    });
  }, []);

  const handleToggleDiscussionPane = useCallback(() => {
    handleTogglePane("discussion");
  }, [handleTogglePane]);

  const handleDeleteDiscussion = useCallback(
    async (id: number) => {
      await invoke("delete_discussion", { id });
      setStageDiscussionId((cur) => (cur === id ? null : cur));
      setStageDiscussions((prev) => prev.filter((d) => d.id !== id));
      setDiscussionRefreshKey((v) => v + 1);
      if (session.editor) {
        await writing.refresh();
      }
    },
    [session.editor, writing],
  );

  const handleOpenDiscussionForEdit = useCallback(() => {
    revealPane("discussion", "editor");
    window.requestAnimationFrame(() => {
      const textarea = document.querySelector<HTMLTextAreaElement>(".composer-textarea");
      textarea?.focus();
    });
  }, [revealPane]);

  const renderPaneContent = useCallback(
    (kind: PaneKind, chrome: PaneChrome) => {
      if (kind === "editor") {
        return (
          <EditorPane
            session={session}
            paneChrome={chrome}
            modifiedMs={currentArticleMeta?.modified_ms}
            discussionOpen={layout.panes.includes("discussion")}
            findRequest={findRequest}
            onRequestFind={(mode) => setFindRequest({ mode, nonce: Date.now() })}
            onToggleDiscussion={handleToggleDiscussionPane}
            onAskAiRewrite={handleOpenDiscussionForEdit}
            onSaveSelectionAsSource={(text) =>
              writing.addSource(text, session.articlePath ? `摘自 ${formatArticleDisplayName(session.articlePath)}` : "")
            }
            onRequestNewArticle={handleRequestNewArticle}
          />
        );
      }

      if (kind === "materials") {
        return (
          <MaterialsPane key={session.editor?.sessionId} editor={session.editor} disabled={session.disabled}
            writing={writing}
            traceTarget={traceTarget}
            onOpenOutline={() => revealPane("outline", "materials")}
          />
        );
      }

      if (kind === "outline") {
        return (
          <OutlinePane
            writing={writing}
            onTraceHighlight={handleTraceHighlight}
            onTraceMessage={handleTraceMessage}
          />
        );
      }

      return (
        <DiscussionPane
          key={session.editor?.sessionId}
          editor={session.editor}
          selection={session.selection}
          disabled={session.disabled}
          writing={writing}
          traceTarget={traceTarget}
          acceptProposal={session.acceptProposal}
          onAiStatusChange={setAiStatus}
          discussionRefreshKey={discussionRefreshKey}
          onOpenSettings={() => {
            setSettingsFocus(null);
            setSettingsOpen(true);
          }}
        />
      );
    },
    [
      currentArticleMeta?.modified_ms,
      discussionRefreshKey,
      findRequest,
      handleOpenDiscussionForEdit,
      handleRequestNewArticle,
      handleToggleDiscussionPane,
      handleTraceHighlight,
      handleTraceMessage,
      layout.panes,
      revealPane,
      session,
      traceTarget,
      writing,
    ],
  );

  const sidebarExpandBtn = !layout.drawerOpen ? (
    <button
      type="button"
      className="icon-btn sidebar-reopen-btn"
      aria-label="展开侧边栏"
      title="展开侧边栏"
      onClick={handleToggleDrawer}
    >
      <SidebarToggleIcon size={15} />
    </button>
  ) : null;

  return (
    <div
      className="app-shell"
      data-sidebar-open={layout.drawerOpen}
      data-sidebar-resizing={sidebarResizing ? "true" : undefined}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}
    >
      <Sidebar
          appMode={appMode}
          onSelectAppMode={setAppMode}
          activePaneKinds={layout.panes}
          onOpenPane={handleTogglePane}
          onOpenPreferences={handleOpenPreferences}
          discussions={stageDiscussions}
          activeDiscussionId={stageDiscussionId}
          onSelectDiscussion={setStageDiscussionId}
          onDeleteDiscussion={handleDeleteDiscussion}
          navSection={navSection}
          search={
            <WorkspaceSearch
              articles={articles}
              currentArticleId={session.editor?.article.id ?? null}
              focusRequest={searchFocusRequest}
              onTraceHighlight={handleTraceHighlight}
              onTraceMessage={handleTraceMessage}
              openArticle={(path, location) => {
                setAppMode("workspace");
                ensureEditorPaneVisible();
                if (session.editor?.article.path === path) {
                  const raw = session.editor.serialize();
                  let start = location.start;
                  if (raw.slice(location.start, location.end) !== location.query) {
                    const fallbackIdx = raw.indexOf(location.query);
                    if (fallbackIdx === -1) {
                      throw new Error("当前正文已改动，未找到该片段");
                    }
                    start = fallbackIdx;
                  }
                  const pos = raw
                    .slice(0, start)
                    .replace(/^\uFEFF/, "")
                    .replace(/\r\n?/g, "\n").length;
                  session.editor.view.dispatch({
                    selection: {
                      anchor: pos,
                      head: pos + location.query.replace(/\r\n?/g, "\n").length,
                    },
                    scrollIntoView: true,
                  });
                  session.editor.view.focus();
                } else session.openArticle(path, location);
              }} />}
          drawerOpen={layout.drawerOpen}
          drawerTab={layout.drawerTab}
          articles={articles}
          articlesLoading={articlesLoading}
          articlesError={articlesError}
          currentArticlePath={session.articlePath}
          headings={session.headings}
          disabled={session.disabled}
          creatingOpen={creatingOpen}
          onSetCreatingOpen={setCreatingOpen}
          onSelectNav={handleSelectNav}
          onToggleDrawer={handleToggleDrawer}
          onSelectDrawerTab={handleSelectDrawerTab}
          onRefreshArticles={refreshArticles}
          onOpenArticle={handleOpenArticle}
          onCreateArticle={handleCreateArticle}
          onRenameArticle={session.renameArticle}
          onDeleteArticle={session.deleteArticle}
          onJumpHeading={(pos) => {
            setAppMode("workspace");
            ensureEditorPaneVisible();
            session.jumpToHeading(pos);
          }}
        />

      {layout.drawerOpen && (
        <div
          role="separator"
          tabIndex={0}
          className="sidebar-splitter"
          data-dragging={sidebarResizing ? "true" : undefined}
          aria-orientation="vertical"
          aria-label="调整侧边栏宽度"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          title="拖动调整侧边栏宽度（双击恢复默认）"
          onPointerDown={startSidebarResize}
          onPointerMove={moveSidebarResize}
          onPointerUp={endSidebarResize}
          onPointerCancel={endSidebarResize}
          onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          onKeyDown={handleSidebarSplitterKeyDown}
        />
      )}

      <main
        className={`main-stage ${appMode === "ai" ? "main-stage-ai" : ""} ${appMode === "home" ? "main-stage-home" : ""}`}
      >
        <WindowTitlebar leading={sidebarExpandBtn} />

        <div className="main-stage-content">
          {appMode === "home" ? (
            <WorkspaceHome
              articles={articles}
              articlesLoading={articlesLoading}
              currentArticlePath={session.articlePath}
              latestBackup={latestBackup}
              disabled={session.disabled}
              onOpenArticle={handleOpenArticle}
              onRequestNewArticle={handleRequestNewArticle}
              onOpenAiStage={() => setAppMode("ai")}
              onOpenMaterials={() => {
                setAppMode("workspace");
                revealPane("materials");
              }}
              onOpenOutline={() => {
                setAppMode("workspace");
                revealPane("outline");
              }}
              onOpenSettings={() => {
                setSettingsFocus(null);
                setSettingsOpen(true);
              }}
              onOpenMaintenance={() => {
                setMaintenanceTab("import");
                setMaintenanceOpen(true);
              }}
              onViewAllArticles={() => {
                setNavSection("articles");
                setLayout((prev) => setDrawer(prev, true, "articles"));
              }}
            />
          ) : appMode === "ai" ? (
            <div key="mode-ai" className="ai-stage-shell stage-enter" aria-label="讨论空间">
              <DiscussionPane
                variant="stage"
                editor={session.editor}
                selection={session.selection}
                disabled={session.disabled}
                writing={writing}
                traceTarget={traceTarget}
                acceptProposal={session.acceptProposal}
                onAiStatusChange={setAiStatus}
                selectedDiscussionId={stageDiscussionId}
                onSelectDiscussionId={setStageDiscussionId}
                onDiscussionsLoaded={setStageDiscussions}
                discussionRefreshKey={discussionRefreshKey}
                articles={articles}
                onOpenArticle={handleOpenArticle}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            </div>
          ) : (
            <PaneWorkspace
              layout={layout}
              paneRefs={paneRefs}
              renderPaneContent={renderPaneContent}
              onFocusPane={(index) => setLayout((prev) => focusPaneByIndex(prev, index))}
              onAddPane={(kind) => setLayout((prev) => addPane(prev, kind))}
              onClosePane={(index) => setLayout((prev) => closePane(prev, index))}
              onReplacePane={(index, kind) => setLayout((prev) => replacePane(prev, index, kind))}
              onResizePanes={(splitterIndex, deltaRatio) =>
                setLayout((prev) => resizeAdjacentPanes(prev, splitterIndex, deltaRatio))
              }
            />
          )}
        </div>

        {(appMode === "workspace" || aiStatus !== "idle") && (
          <StatusBar
            words={docStats.words}
            characters={docStats.characters}
            articlePath={session.articlePath}
            dirty={session.dirty}
            aiStatus={aiStatus}
            latestBackup={latestBackup}
            paneCount={layout.panes.length}
          />
        )}
      </main>

      <dialog
        ref={session.dialogRef}
        className="app-dialog"
        aria-labelledby="unsaved-title"
        onCancel={(event) => {
          event.preventDefault();
          session.resolveUnsaved("cancel");
        }}
      >
        <h2 id="unsaved-title" className="app-dialog-title">
          保存当前文章的修改？
        </h2>
        <p className="app-dialog-desc">
          {session.articlePath
            ? `「${formatArticleDisplayName(session.articlePath)}」存在尚未保存的修改。`
            : "当前文章存在尚未保存的修改。"}
        </p>
        <div className="app-dialog-actions">
          <button
            type="button"
            className="btn-ghost"
            autoFocus
            disabled={session.locked}
            onClick={() => session.resolveUnsaved("cancel")}
          >
            继续编辑
          </button>
          <button
            type="button"
            className="btn-ghost-danger"
            disabled={session.locked}
            onClick={() => session.resolveUnsaved("discard")}
          >
            放弃修改
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={session.locked}
            onClick={() => session.resolveUnsaved("save")}
          >
            保存并继续
          </button>
        </div>
      </dialog>

      <SettingsModal
        open={settingsOpen}
        initialFocus={settingsFocus}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsFocus(null);
        }}
        onOpenMaintenance={() => {
          setSettingsOpen(false);
          setSettingsFocus(null);
          setMaintenanceTab("restore");
          setMaintenanceOpen(true);
        }}
      />

      <MaintenanceModal
        open={maintenanceOpen}
        initialTab={maintenanceTab}
        onClose={() => setMaintenanceOpen(false)}
        onBackupUpdated={refreshLatestBackup}
      />
    </div>
  );
}
