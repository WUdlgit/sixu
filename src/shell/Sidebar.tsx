/**
 * 统一单一左侧边栏（对标 Eden 骨架，彻底移除双层窄图标轨）：
 * 顶部品牌 + 分段胶囊切换（文稿/大纲），中部新建文稿与列表，底部导入备份/设置与侧栏折叠。
 */

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import type { HeadingItem } from "../editor/document";
import type { DrawerTab, NavSection, PaneKind } from "../layout/model";
import type { ArticleEntry } from "../layout/storage";
import { ensureMarkdownPath, formatArticleDisplayName } from "../writing/sourceMeta";
import type { DiscussionItem } from "../writing/useWritingContext";
import {
  loadAppearance,
  saveAppearance,
  subscribeAppearance,
  type AppearanceState,
} from "../styles/appearance";
import { useSlidingIndicator } from "../styles/motion";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  ArchiveIcon,
  BrainIcon,
  BrandMarkIcon,
  ChatIcon,
  FileIcon,
  HomeIcon,
  LayersIcon,
  LayoutGridIcon,
  LightbulbIcon,
  MoonIcon,
  MoreDotsIcon,
  OutlineListIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SidebarToggleIcon,
  SparkleIcon,
  SunIcon,
  TrashIcon,
} from "./Icons";

export type AppMode = "home" | "workspace" | "ai";

type RowMenuState =
  | { kind: "article"; item: ArticleEntry; top: number; left: number }
  | { kind: "discussion"; item: DiscussionItem; top: number; left: number };

interface SidebarProps {
  appMode: AppMode;
  onSelectAppMode: (mode: AppMode) => void;
  activePaneKinds: PaneKind[];
  onOpenPane: (kind: PaneKind) => void;
  onOpenPreferences: (focus: "memory" | "prompt") => void;
  discussions: DiscussionItem[];
  activeDiscussionId: number | null;
  onSelectDiscussion: (id: number | null) => void;
  onDeleteDiscussion: (id: number) => Promise<void>;
  search: React.ReactNode;
  navSection: NavSection;
  drawerOpen: boolean;
  drawerTab: DrawerTab;
  articles: ArticleEntry[];
  articlesLoading: boolean;
  articlesError: string;
  currentArticlePath: string;
  headings: HeadingItem[];
  disabled: boolean;
  creatingOpen: boolean;
  onSetCreatingOpen: (open: boolean) => void;
  onSelectNav: (section: NavSection) => void;
  onToggleDrawer: () => void;
  onSelectDrawerTab: (tab: DrawerTab) => void;
  onRefreshArticles: () => void;
  onOpenArticle: (path: string) => void;
  onCreateArticle: (path: string) => void;
  onRenameArticle: (id: number, nextPath: string) => Promise<boolean>;
  onDeleteArticle: (path: string) => Promise<boolean>;
  onJumpHeading: (pos: number) => void;
}

function formatModifiedTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function Sidebar({
  appMode,
  onSelectAppMode,
  activePaneKinds,
  onOpenPane,
  onOpenPreferences,
  discussions,
  activeDiscussionId,
  onSelectDiscussion,
  onDeleteDiscussion,
  search,
  navSection,
  drawerOpen,
  drawerTab,
  articles,
  articlesLoading,
  articlesError,
  currentArticlePath,
  headings,
  disabled,
  creatingOpen,
  onSetCreatingOpen,
  onSelectNav,
  onToggleDrawer,
  onSelectDrawerTab,
  onRefreshArticles,
  onOpenArticle,
  onCreateArticle,
  onRenameArticle,
  onDeleteArticle,
  onJumpHeading,
}: SidebarProps) {
  const [newPath, setNewPath] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renamePath, setRenamePath] = useState("");
  const renameCancellingRef = useRef(false);
  const [pendingDeleteArticle, setPendingDeleteArticle] = useState<ArticleEntry | null>(null);
  const [pendingDeleteDisc, setPendingDeleteDisc] = useState<DiscussionItem | null>(null);
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [appearance, setAppearance] = useState<AppearanceState>(() => loadAppearance());
  const modeSwitcherRef = useRef<HTMLDivElement>(null);
  const modeSwitcherKey = appMode === "ai" ? "ai" : "workspace";
  const modeIndicator = useSlidingIndicator(modeSwitcherRef, modeSwitcherKey);

  useEffect(() => subscribeAppearance(setAppearance), []);

  useEffect(() => {
    if (!rowMenu) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".sidebar-row-popover") && !target?.closest(".article-more-btn")) {
        setRowMenu(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setRowMenu(null);
    }
    function onScroll() {
      setRowMenu(null);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [rowMenu]);

  function openRowMenuFromRect(
    kind: "article" | "discussion",
    item: ArticleEntry | DiscussionItem,
    rect: { bottom: number; right: number; top: number; left: number },
  ) {
    const menuWidth = 116;
    const menuHeight = kind === "article" ? 76 : 40;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top =
      rect.bottom + 4 + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight - 4)
        : rect.bottom + 4;
    if (kind === "article") {
      setRowMenu({ kind: "article", item: item as ArticleEntry, top, left });
    } else {
      setRowMenu({ kind: "discussion", item: item as DiscussionItem, top, left });
    }
  }

  function toggleTheme() {
    const next: AppearanceState = {
      ...appearance,
      theme: appearance.theme === "dark" ? "light" : "dark",
    };
    setAppearance(next);
    saveAppearance(next);
  }

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    const normalized = ensureMarkdownPath(newPath);
    if (!normalized) return;
    onCreateArticle(normalized);
    setNewPath("");
    onSetCreatingOpen(false);
  }

  async function commitRename(id: number, originalPath: string) {
    if (renameCancellingRef.current) {
      renameCancellingRef.current = false;
      setRenamingId(null);
      return;
    }
    const normalized = ensureMarkdownPath(renamePath, originalPath);
    if (!normalized || normalized === originalPath) {
      setRenamingId(null);
      return;
    }
    const ok = await onRenameArticle(id, normalized);
    if (ok) {
      setRenamingId(null);
    }
  }

  async function handleRenameSubmit(event: React.FormEvent, id: number, originalPath: string) {
    event.preventDefault();
    await commitRename(id, originalPath);
  }

  return (
    <aside
      className="eden-sidebar"
      data-open={drawerOpen}
      aria-label="侧边栏"
      aria-hidden={!drawerOpen || undefined}
      {...(!drawerOpen ? { inert: true } : {})}
    >
      <div className="eden-sidebar-inner">
      {/* 顶部品牌 + 模式切换（讨论 ↔ 写作），空白区支持拖动窗口 */}
      <div
        className="sidebar-top"
        data-tauri-drag-region
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          if ((event.target as HTMLElement | null)?.closest("button")) return;
          if (event.detail === 2) {
            try {
              void getCurrentWindow().toggleMaximize().catch(() => {});
            } catch {
              // ignore
            }
            return;
          }
          try {
            void getCurrentWindow().startDragging().catch(() => {});
          } catch {
            // ignore
          }
        }}
      >
        <button
          type="button"
          className="sidebar-brand"
          title="回到工作区首页"
          onClick={() => onSelectAppMode("home")}
        >
          <span className="sidebar-brand-mark" data-mode={appMode} aria-hidden="true">
            <BrandMarkIcon size={14} />
          </span>
          <span className="sidebar-brand-name">思序</span>
        </button>

        <div
          ref={modeSwitcherRef}
          className="mode-switcher"
          data-indicator={modeIndicator.ready ? "ready" : undefined}
          role="tablist"
          aria-label="切换工作模式"
        >
          <span className="segment-indicator" style={modeIndicator.style} aria-hidden="true" />
          <button
            type="button"
            role="tab"
            className="mode-switcher-btn"
            aria-selected={appMode === "ai"}
            aria-label="讨论空间"
            title="讨论空间"
            onClick={() => onSelectAppMode("ai")}
          >
            <ChatIcon size={13} />
            <span>讨论</span>
          </button>
          <button
            type="button"
            role="tab"
            className="mode-switcher-btn"
            aria-selected={appMode !== "ai"}
            aria-label="写作工作区"
            title="写作工作区"
            onClick={() => onSelectAppMode("workspace")}
          >
            <LayoutGridIcon size={13} />
            <span>写作</span>
          </button>
        </div>
      </div>

      {appMode === "ai" ? (
        <div key="sidebar-ai" className="sidebar-scroll sidebar-ai-nav sidebar-view-enter">
          <div className="ai-nav-links">
            <button
              type="button"
              className="sidebar-action-row"
              data-active={activeDiscussionId === null}
              onClick={() => onSelectDiscussion(null)}
            >
              <ChatIcon size={15} />
              <span>新讨论</span>
            </button>
            <button
              type="button"
              className="sidebar-action-row"
              onClick={() => onOpenPreferences("memory")}
            >
              <BrainIcon size={15} />
              <span>写作记忆</span>
            </button>
            <button
              type="button"
              className="sidebar-action-row"
              onClick={() => onOpenPreferences("prompt")}
            >
              <SparkleIcon size={15} />
              <span>提示词模板</span>
            </button>
          </div>

          <div className="sidebar-section-label">历史讨论</div>

          {discussions.length === 0 ? (
            <div className="sidebar-dashed-empty">
              还没有历史讨论，直接向右侧提问即可开启自由讨论或文稿讨论。
            </div>
          ) : (
            <ul className="article-list" aria-label="历史讨论列表">
              {discussions.map((d) => {
                const isCurrent = activeDiscussionId === d.id;
                const isMenuOpen = rowMenu?.kind === "discussion" && rowMenu.item.id === d.id;
                return (
                  <li
                    key={d.id}
                    className="article-row"
                    data-active={isCurrent}
                    data-menu-open={isMenuOpen}
                  >
                    <div
                      className="article-item-wrap"
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openRowMenuFromRect("discussion", d, {
                          top: e.clientY,
                          bottom: e.clientY,
                          left: e.clientX,
                          right: e.clientX + 148,
                        });
                      }}
                    >
                      <button
                        type="button"
                        className="article-item"
                        data-active={isCurrent}
                        onClick={() => onSelectDiscussion(d.id)}
                      >
                        <span className="article-item-row-top">
                          <span className="kind-dot" data-kind="chat" aria-hidden="true" />
                          <span className="article-item-path" title={d.title}>
                            {d.title}
                          </span>
                        </span>
                      </button>
                      <div className="article-row-actions">
                        <button
                          type="button"
                          className="article-more-btn"
                          aria-label={`讨论 ${d.title} 更多操作`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          title="更多操作"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isMenuOpen) {
                              setRowMenu(null);
                            } else {
                              openRowMenuFromRect(
                                "discussion",
                                d,
                                e.currentTarget.getBoundingClientRect(),
                              );
                            }
                          }}
                        >
                          <MoreDotsIcon size={14} />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <>
          {/* 对标 Eden 左侧栏顶部：+ 新建文稿 与 右侧搜索同行 */}
          <div className="sidebar-quick-row">
            <button
              type="button"
              className="sidebar-action-row"
              aria-label="新建文稿"
              title="新建文稿"
              disabled={disabled}
              onClick={() => {
                if (navSection !== "articles" || drawerTab !== "articles") {
                  onSelectDrawerTab("articles");
                }
                onSetCreatingOpen(!creatingOpen);
              }}
            >
              <PlusIcon size={15} />
              <span>新建文稿</span>
            </button>

            <button
              type="button"
              className="icon-btn"
              aria-label="搜索"
              aria-pressed={navSection === "search"}
              title="全局搜索"
              onClick={() => onSelectNav(navSection === "search" ? "articles" : "search")}
            >
              <SearchIcon size={15} />
            </button>
          </div>

          {/* 功能直达导航（首页 / 工作区文稿 / 素材库 / 构思与章节 / 文稿大纲） */}
          <nav className="workspace-nav-links" aria-label="工作区快捷入口">
            <button
              type="button"
              className="sidebar-action-row"
              data-tone="green"
              data-active={appMode === "home"}
              onClick={() => onSelectAppMode("home")}
            >
              <span className="nav-icon-chip" data-tone="green" aria-hidden="true">
                <HomeIcon size={14} />
              </span>
              <span>工作区首页</span>
            </button>
            <button
              type="button"
              className="sidebar-action-row"
              data-tone="amber"
              data-active={appMode === "workspace" && navSection === "articles" && drawerTab === "articles"}
              onClick={() => {
                onSelectAppMode("workspace");
                onSelectDrawerTab("articles");
              }}
            >
              <span className="nav-icon-chip" data-tone="amber" aria-hidden="true">
                <FileIcon size={14} />
              </span>
              <span>工作区文稿</span>
            </button>
            <button
              type="button"
              className="sidebar-action-row"
              data-tone="blue"
              data-active={appMode === "workspace" && activePaneKinds.includes("materials")}
              onClick={() => {
                onSelectAppMode("workspace");
                onOpenPane("materials");
              }}
            >
              <span className="nav-icon-chip" data-tone="blue" aria-hidden="true">
                <LayersIcon size={14} />
              </span>
              <span>素材库</span>
            </button>
            <button
              type="button"
              className="sidebar-action-row"
              data-tone="violet"
              data-active={appMode === "workspace" && activePaneKinds.includes("outline")}
              onClick={() => {
                onSelectAppMode("workspace");
                onOpenPane("outline");
              }}
            >
              <span className="nav-icon-chip" data-tone="violet" aria-hidden="true">
                <LightbulbIcon size={14} />
              </span>
              <span>构思与章节</span>
            </button>
            <button
              type="button"
              className="sidebar-action-row"
              data-tone="amber"
              data-active={appMode === "workspace" && navSection === "articles" && drawerTab === "outline"}
              onClick={() => {
                onSelectAppMode("workspace");
                onSelectDrawerTab(
                  navSection === "articles" && drawerTab === "outline" ? "articles" : "outline",
                );
              }}
            >
              <span className="nav-icon-chip" data-tone="amber" aria-hidden="true">
                <OutlineListIcon size={14} />
              </span>
              <span>文稿大纲</span>
            </button>
          </nav>

          {/* 中部内容区 */}
          <div key={`sidebar-${navSection}-${drawerTab}`} className="sidebar-scroll sidebar-view-enter">
        {navSection === "articles" && drawerTab === "articles" && (
          <>
            {creatingOpen && (
              <form className="drawer-create-form" onSubmit={handleCreateSubmit}>
                <input
                  className="inline-input"
                  aria-label="新文稿路径"
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                  placeholder="输入文稿名，例如：第一章（默认存为 .md）"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") onSetCreatingOpen(false);
                  }}
                  autoFocus
                />
                <div className="drawer-create-actions">
                  <button
                    type="submit"
                    className="btn-primary btn-xs"
                    disabled={disabled || !newPath.trim()}
                  >
                    新建
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => onSetCreatingOpen(false)}
                  >
                    取消
                  </button>
                </div>
              </form>
            )}

            {articlesLoading && <p className="empty-hint">正在读取…</p>}
            {articlesError && (
              <div className="empty-block">
                <p className="empty-block-title">读取失败</p>
                <p className="empty-block-text">{articlesError}</p>
                <button type="button" className="btn-ghost btn-xs" onClick={onRefreshArticles}>
                  重试
                </button>
              </div>
            )}
            {!articlesLoading && !articlesError && articles.length === 0 && (
              <div className="sidebar-dashed-empty">
                还没有文稿。点击上方「新建文稿」开始写作，或从底部导入旧稿。
              </div>
            )}
            {!articlesLoading && !articlesError && articles.length > 0 && (
              <ul className="article-list" aria-label="工作区文稿列表">
                {articles.map((item) => {
                  const isActive = currentArticlePath === item.path;
                  const isRenaming = item.id !== null && renamingId === item.id;
                  const isMenuOpen = rowMenu?.kind === "article" && rowMenu.item.path === item.path;
                  return (
                    <li
                      key={item.path}
                      className="article-row"
                      data-active={isActive}
                      data-menu-open={isMenuOpen}
                    >
                      {isRenaming && item.id !== null ? (
                        <form
                          className="drawer-rename-form"
                          onSubmit={(e) => void handleRenameSubmit(e, item.id!, item.path)}
                        >
                          <input
                            className="inline-input"
                            aria-label="重命名路径"
                            value={renamePath}
                            onChange={(e) => setRenamePath(e.target.value)}
                            onBlur={() => void commitRename(item.id!, item.path)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                renameCancellingRef.current = true;
                                setRenamingId(null);
                              }
                            }}
                            autoFocus
                          />
                          <div className="drawer-create-actions">
                            <button
                              type="submit"
                              className="btn-primary btn-xs"
                              disabled={disabled || !renamePath.trim()}
                            >
                              确定
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                renameCancellingRef.current = true;
                                setRenamingId(null);
                              }}
                              onClick={() => {
                                renameCancellingRef.current = true;
                                setRenamingId(null);
                              }}
                            >
                              取消
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div
                          className="article-item-wrap"
                          onContextMenu={(e) => {
                            if (disabled) return;
                            e.preventDefault();
                            openRowMenuFromRect("article", item, {
                              top: e.clientY,
                              bottom: e.clientY,
                              left: e.clientX,
                              right: e.clientX + 148,
                            });
                          }}
                        >
                          <button
                            type="button"
                            className="article-item"
                            data-active={isActive}
                            disabled={disabled}
                            onClick={() => onOpenArticle(item.path)}
                          >
                            <span className="article-item-row-top">
                              <span className="article-file-icon" aria-hidden="true">
                                <FileIcon size={14} />
                              </span>
                              <span className="article-item-path" title={item.path}>
                                {formatArticleDisplayName(item.path)}
                              </span>
                            </span>
                            {(item.id === null || item.modified_ms > 0) && (
                              <span className="article-item-meta">
                                {item.id === null
                                  ? "未打开"
                                  : formatModifiedTime(item.modified_ms)}
                              </span>
                            )}
                          </button>
                          <div className="article-row-actions">
                            <button
                              type="button"
                              className="article-more-btn"
                              aria-label={`文稿 ${item.path} 更多操作`}
                              aria-haspopup="menu"
                              aria-expanded={isMenuOpen}
                              title="更多操作"
                              disabled={disabled}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isMenuOpen) {
                                  setRowMenu(null);
                                } else {
                                  openRowMenuFromRect(
                                    "article",
                                    item,
                                    e.currentTarget.getBoundingClientRect(),
                                  );
                                }
                              }}
                            >
                              <MoreDotsIcon size={14} />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        {navSection === "articles" && drawerTab === "outline" && (
          <>
            <div className="sidebar-section-label">当前文稿大纲</div>
            {!currentArticlePath ? (
              <div className="sidebar-dashed-empty">
                打开一篇 Markdown 文稿后，这里会实时列出标题大纲。
              </div>
            ) : headings.length === 0 ? (
              <div className="sidebar-dashed-empty">
                当前文稿暂无 Markdown 标题（代码围栏内的 # 不计入）。
              </div>
            ) : (
              <ul className="outline-list" aria-label="文稿大纲">
                {headings.map((heading) => (
                  <li key={`${heading.pos}-${heading.title}`}>
                    <button
                      type="button"
                      className="outline-item"
                      style={{ paddingLeft: `${10 + (heading.level - 1) * 12}px` }}
                      onClick={() => onJumpHeading(heading.pos)}
                    >
                      <span className="outline-level">H{heading.level}</span>
                      <span className="outline-title">{heading.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {navSection === "search" && search}
          </div>
        </>
      )}

      {/* 底部固定工作区操作栏（对标 Eden 左下角） */}
      <footer className="sidebar-footer">
        <div className="sidebar-footer-left">
          <button
            type="button"
            className="sidebar-footer-btn"
            aria-label="导入与备份"
            title="导入旧版备份与恢复"
            onClick={() => onSelectNav("maintenance")}
          >
            <ArchiveIcon size={15} />
            <span>导入与备份</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={appearance.theme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
            title={appearance.theme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
            onClick={toggleTheme}
          >
            <span key={appearance.theme} className="icon-swap" aria-hidden="true">
              {appearance.theme === "dark" ? <SunIcon size={15} /> : <MoonIcon size={15} />}
            </span>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="设置"
            title="外观、AI 与备份设置"
            onClick={() => onSelectNav("settings")}
          >
            <SettingsIcon size={15} />
          </button>
        </div>

        <button
          type="button"
          className="icon-btn"
          aria-label="折叠侧边抽屉"
          title="折叠侧边栏"
          onClick={onToggleDrawer}
        >
          <SidebarToggleIcon size={15} />
        </button>
      </footer>

      {rowMenu && (
        <div
          className="popover-menu sidebar-row-popover"
          style={{ top: `${rowMenu.top}px`, left: `${rowMenu.left}px` }}
          role="menu"
          aria-label="条目操作菜单"
        >
          {rowMenu.kind === "article" ? (
            <>
              {rowMenu.item.id !== null && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="popover-menu-item"
                    onClick={() => {
                      const target = rowMenu.item;
                      setRowMenu(null);
                      renameCancellingRef.current = false;
                      setRenamingId(target.id);
                      setRenamePath(formatArticleDisplayName(target.path));
                    }}
                  >
                    <span className="popover-item-text">重命名</span>
                  </button>
                  <div className="popover-menu-divider" />
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className="popover-menu-item popover-menu-item-danger"
                onClick={() => {
                  const target = rowMenu.item;
                  setRowMenu(null);
                  setPendingDeleteArticle(target);
                }}
              >
                <TrashIcon size={13} />
                <span className="popover-item-text">删除文稿</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="popover-menu-item popover-menu-item-danger"
              onClick={() => {
                const target = rowMenu.item;
                setRowMenu(null);
                setPendingDeleteDisc(target);
              }}
            >
              <TrashIcon size={13} />
              <span className="popover-item-text">删除讨论</span>
            </button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteArticle !== null}
        title="删除这篇文稿？"
        description={
          pendingDeleteArticle
            ? `「${formatArticleDisplayName(pendingDeleteArticle.path)}」将从工作区永久删除，无法恢复。`
            : "该文稿将被永久删除。"
        }
        confirmLabel="确认删除"
        busy={deleting || disabled}
        onCancel={() => setPendingDeleteArticle(null)}
        onConfirm={() => {
          const target = pendingDeleteArticle;
          if (!target) return;
          setDeleting(true);
          void onDeleteArticle(target.path).finally(() => {
            setDeleting(false);
            setPendingDeleteArticle(null);
          });
        }}
      />

      <ConfirmDialog
        open={pendingDeleteDisc !== null}
        title="删除这条历史讨论？"
        description={
          pendingDeleteDisc
            ? `「${pendingDeleteDisc.title}」中的对话记录将被永久删除，无法恢复。`
            : "该讨论将被永久删除。"
        }
        confirmLabel="确认删除"
        busy={deleting || disabled}
        onCancel={() => setPendingDeleteDisc(null)}
        onConfirm={() => {
          const target = pendingDeleteDisc;
          if (!target) return;
          setDeleting(true);
          void onDeleteDiscussion(target.id).finally(() => {
            setDeleting(false);
            setPendingDeleteDisc(null);
          });
        }}
      />
      </div>
    </aside>
  );
}
