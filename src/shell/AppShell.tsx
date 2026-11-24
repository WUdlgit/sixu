/**
 * 思序正式桌面应用外壳（阶段 7b + 7c）：
 * 协调左侧极简导航、文稿与大纲抽屉、1～3 并排多窗格容器、专注模式、
 * 统一编辑器会话与未保存退出拦截，以及底部状态栏。
 */

import { useCallback, useEffect, useRef, useState } from "react";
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
import { useWritingContext, type TraceTarget } from "../writing/useWritingContext";
import { DiscussionPane } from "./DiscussionPane";
import { EditorPane } from "./EditorPane";
import { MaintenanceModal } from "./MaintenanceModal";
import { MaterialsPane } from "./MaterialsPane";
import { OutlinePane } from "./OutlinePane";
import { PaneWorkspace } from "./PaneWorkspace";
import { SettingsModal } from "./SettingsModal";
import { Sidebar } from "./Sidebar";
import { StatusBar, type AiRunStatus } from "./StatusBar";

export function AppShell() {
  const [layout, setLayout] = useState<LayoutState>(() => createDefaultLayout());
  const [hydrated, setHydrated] = useState(false);
  const [navSection, setNavSection] = useState<NavSection>("articles");
  const [focusMode, setFocusMode] = useState(false);
  const [creatingOpen, setCreatingOpen] = useState(false);

  const [articles, setArticles] = useState<ArticleEntry[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(true);
  const [articlesError, setArticlesError] = useState("");
  const [aiStatus, setAiStatus] = useState<AiRunStatus>("idle");
  const [latestBackup, setLatestBackup] = useState<string | null>(null);
  const [traceTarget, setTraceTarget] = useState<TraceTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);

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
  const writing = useWritingContext(session.editor?.article.id ?? null);

  // 启动时从设置库恢复布局、加载工作区文稿与最近备份时间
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

  // 布局变更后防抖写入 settings.sqlite3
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

  // 全局键盘快捷键：专注模式（Ctrl+Shift+F / Esc）、窗格焦点切换（Alt+1/2/3、F6、Ctrl+Alt+←/→）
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
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFocusMode((prev) => !prev);
        return;
      }

      if (event.key === "Escape" && focusMode && !session.dialogRef.current?.open) {
        event.preventDefault();
        setFocusMode(false);
        return;
      }

      if (focusMode) return;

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
  }, [focusMode, session.dialogRef]);

  const refreshLatestBackup = useCallback(() => {
    void fetchLatestBackupSummary().then((summary) => {
      setLatestBackup(summary);
    });
  }, []);

  const handleSelectNav = useCallback(
    (section: NavSection) => {
      if (section === "settings") {
        setSettingsOpen(true);
        return;
      }
      if (section === "maintenance") {
        setMaintenanceOpen(true);
        return;
      }
      if (layout.drawerOpen && navSection === section) {
        setLayout((prev) => setDrawer(prev, false));
        return;
      }
      setNavSection(section);
      setLayout((prev) => setDrawer(prev, true));
    },
    [layout.drawerOpen, navSection],
  );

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
      ensureEditorPaneVisible();
      session.openArticle(path);
    },
    [ensureEditorPaneVisible, session],
  );

  const handleCreateArticle = useCallback(
    (path: string) => {
      ensureEditorPaneVisible();
      session.createArticle(path);
    },
    [ensureEditorPaneVisible, session],
  );

  const handleRequestNewArticle = useCallback(() => {
    setFocusMode(false);
    setNavSection("articles");
    setLayout((prev) => setDrawer(prev, true, "articles"));
    setCreatingOpen(true);
  }, []);

  const revealPane = useCallback((target: PaneKind, keep?: PaneKind) => {
    setFocusMode(false);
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
      setTraceTarget({ kind: "highlight", sourceId, highlightId, nonce: Date.now() });
      revealPane("materials", "outline");
    },
    [revealPane],
  );

  const handleTraceMessage = useCallback(
    (discussionId: number, messageId: number) => {
      setTraceTarget({ kind: "message", discussionId, messageId, nonce: Date.now() });
      revealPane("discussion", "outline");
    },
    [revealPane],
  );

  const renderPaneContent = useCallback(
    (kind: PaneKind) => {
      if (kind === "editor") {
        return (
          <EditorPane
            session={session}
            focusMode={focusMode}
            onToggleFocusMode={() => setFocusMode((prev) => !prev)}
            onRequestNewArticle={handleRequestNewArticle}
          />
        );
      }

      if (kind === "materials") {
        return (
          <MaterialsPane
            writing={writing}
            traceTarget={traceTarget}
            onIdeaCreated={() => revealPane("outline", "materials")}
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
          editor={session.editor}
          disabled={session.disabled}
          writing={writing}
          traceTarget={traceTarget}
          acceptProposal={session.acceptProposal}
          onAiStatusChange={setAiStatus}
        />
      );
    },
    [
      focusMode,
      handleRequestNewArticle,
      handleTraceHighlight,
      handleTraceMessage,
      revealPane,
      session,
      traceTarget,
      writing,
    ],
  );

  return (
    <div className="app-shell" data-focus={focusMode}>
      <div className="app-body">
        {!focusMode && (
          <Sidebar
            navSection={navSection}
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
            onJumpHeading={(pos) => {
              ensureEditorPaneVisible();
              session.jumpToHeading(pos);
            }}
          />
        )}

        {focusMode ? (
          <div className="focus-workspace" aria-label="专注写作区">
            <EditorPane
              session={session}
              focusMode={true}
              onToggleFocusMode={() => setFocusMode(false)}
              onRequestNewArticle={handleRequestNewArticle}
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

      <StatusBar
        articlePath={session.articlePath}
        dirty={session.dirty}
        aiStatus={aiStatus}
        latestBackup={latestBackup}
        paneCount={focusMode ? 1 : layout.panes.length}
      />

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
            ? `「${session.articlePath}」存在尚未保存的修改。`
            : "当前文章存在尚未保存的修改。"}
        </p>
        <div className="app-dialog-actions">
          <button
            type="button"
            className="toolbar-btn"
            autoFocus
            disabled={session.locked}
            onClick={() => session.resolveUnsaved("cancel")}
          >
            继续编辑
          </button>
          <button
            type="button"
            className="toolbar-btn toolbar-btn-primary"
            disabled={session.locked}
            onClick={() => session.resolveUnsaved("save")}
          >
            保存并继续
          </button>
          <button
            type="button"
            className="toolbar-btn toolbar-btn-danger"
            disabled={session.locked}
            onClick={() => session.resolveUnsaved("discard")}
          >
            放弃修改
          </button>
        </div>
      </dialog>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onBackupUpdated={refreshLatestBackup}
      />

      <MaintenanceModal
        open={maintenanceOpen}
        onClose={() => setMaintenanceOpen(false)}
        onBackupUpdated={refreshLatestBackup}
      />
    </div>
  );
}
