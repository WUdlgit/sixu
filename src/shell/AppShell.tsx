/**
 * 思序正式桌面应用外壳（阶段 7b）：
 * 协调左侧极简导航、可折叠文稿/大纲抽屉、1～3 并排多窗格容器、布局持久化与底部状态栏。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { EditorHost } from "../editor/host";
import {
  PANE_META,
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
import { PaneWorkspace } from "./PaneWorkspace";
import { Sidebar } from "./Sidebar";
import { StatusBar, type AiRunStatus } from "./StatusBar";

export function AppShell() {
  const [layout, setLayout] = useState<LayoutState>(() => createDefaultLayout());
  const [hydrated, setHydrated] = useState(false);
  const [navSection, setNavSection] = useState<NavSection>("articles");

  const [articles, setArticles] = useState<ArticleEntry[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(true);
  const [articlesError, setArticlesError] = useState("");

  const [articleStatus, setArticleStatus] = useState<{ path: string; dirty: boolean }>({
    path: "",
    dirty: false,
  });
  const [aiStatus] = useState<AiRunStatus>("idle");
  const [latestBackup, setLatestBackup] = useState<string | null>(null);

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

  // 布局变更后防抖写入 settings.sqlite3（拖动分隔条时避免高频落盘）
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

  // 键盘在窗格间切换焦点：Alt+1/2/3、F6 / Shift+F6、Ctrl+Alt+ArrowLeft/Right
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

  const handleSelectNav = useCallback(
    (section: NavSection) => {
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

  const handleStatusChange = useCallback(
    (next: { path: string; dirty: boolean }) => {
      setArticleStatus((prev) =>
        prev.path === next.path && prev.dirty === next.dirty ? prev : next,
      );
      if (next.path) {
        refreshArticles();
      }
    },
    [refreshArticles],
  );

  const renderPaneContent = useCallback(
    (kind: PaneKind) => {
      if (kind === "editor") {
        return (
          <div className="legacy-editor-slot">
            <EditorHost onStatusChange={handleStatusChange} />
          </div>
        );
      }

      const meta = PANE_META[kind];
      return (
        <div className="pane-placeholder">
          <span className="placeholder-tag">
            {kind === "discussion" ? "阶段 7e 接入" : "阶段 7d 接入"}
          </span>
          <h2>{meta.label}</h2>
          <p>{meta.description}</p>
        </div>
      );
    },
    [handleStatusChange],
  );

  return (
    <div className="app-shell">
      <div className="app-body">
        <Sidebar
          navSection={navSection}
          drawerOpen={layout.drawerOpen}
          drawerTab={layout.drawerTab}
          articles={articles}
          articlesLoading={articlesLoading}
          articlesError={articlesError}
          currentArticlePath={articleStatus.path}
          onSelectNav={handleSelectNav}
          onToggleDrawer={handleToggleDrawer}
          onSelectDrawerTab={handleSelectDrawerTab}
          onRefreshArticles={refreshArticles}
        />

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
      </div>

      <StatusBar
        articlePath={articleStatus.path}
        dirty={articleStatus.dirty}
        aiStatus={aiStatus}
        latestBackup={latestBackup}
        paneCount={layout.panes.length}
      />
    </div>
  );
}
