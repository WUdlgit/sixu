/**
 * 左侧极简导航轨 + 可折叠抽屉（文稿列表/新建/重命名、大纲跳转、搜索/设置/导入备份占位）。
 */

import { useState } from "react";
import type { HeadingItem } from "../editor/document";
import type { DrawerTab, NavSection } from "../layout/model";
import type { ArticleEntry } from "../layout/storage";
import {
  ArchiveIcon,
  FileIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SidebarToggleIcon,
} from "./Icons";

interface SidebarProps {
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
  onJumpHeading: (pos: number) => void;
}

function formatModifiedTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function Sidebar({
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
  onJumpHeading,
}: SidebarProps) {
  const [newPath, setNewPath] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renamePath, setRenamePath] = useState("");

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = newPath.trim();
    if (!trimmed) return;
    onCreateArticle(trimmed);
    setNewPath("");
    onSetCreatingOpen(false);
  }

  async function handleRenameSubmit(event: React.FormEvent, id: number, originalPath: string) {
    event.preventDefault();
    const trimmed = renamePath.trim();
    if (!trimmed || trimmed === originalPath) {
      setRenamingId(null);
      return;
    }
    const ok = await onRenameArticle(id, trimmed);
    if (ok) {
      setRenamingId(null);
    }
  }

  return (
    <>
      <nav className="nav-rail" aria-label="主导航">
        <div className="nav-rail-group">
          <div className="nav-brand" title="思序写作">
            思
          </div>
          <button
            type="button"
            className="rail-btn"
            aria-label="文稿与大纲"
            aria-pressed={drawerOpen && navSection === "articles"}
            title="文稿与大纲"
            onClick={() => onSelectNav("articles")}
          >
            <FileIcon />
          </button>
          <button
            type="button"
            className="rail-btn"
            aria-label="搜索"
            aria-pressed={drawerOpen && navSection === "search"}
            title="搜索（占位）"
            onClick={() => onSelectNav("search")}
          >
            <SearchIcon />
          </button>
        </div>

        <div className="nav-rail-group">
          <button
            type="button"
            className="rail-btn"
            aria-label="导入与备份"
            aria-pressed={drawerOpen && navSection === "maintenance"}
            title="导入与备份"
            onClick={() => onSelectNav("maintenance")}
          >
            <ArchiveIcon />
          </button>
          <button
            type="button"
            className="rail-btn"
            aria-label="设置"
            aria-pressed={drawerOpen && navSection === "settings"}
            title="设置"
            onClick={() => onSelectNav("settings")}
          >
            <SettingsIcon />
          </button>
        </div>
      </nav>

      {drawerOpen && (
        <aside className="side-drawer" aria-label="侧边抽屉">
          <div className="drawer-header">
            {navSection === "articles" ? (
              <div className="drawer-tabs" role="tablist" aria-label="抽屉视图">
                <button
                  type="button"
                  role="tab"
                  className="drawer-tab"
                  aria-selected={drawerTab === "articles"}
                  onClick={() => onSelectDrawerTab("articles")}
                >
                  文稿
                </button>
                <button
                  type="button"
                  role="tab"
                  className="drawer-tab"
                  aria-selected={drawerTab === "outline"}
                  onClick={() => onSelectDrawerTab("outline")}
                >
                  大纲
                </button>
              </div>
            ) : (
              <h2 className="drawer-title">
                {navSection === "search"
                  ? "搜索"
                  : navSection === "settings"
                    ? "设置"
                    : "导入与备份"}
              </h2>
            )}

            <div className="drawer-header-actions">
              {navSection === "articles" && drawerTab === "articles" && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="新建文稿"
                  title="新建文稿"
                  disabled={disabled}
                  onClick={() => onSetCreatingOpen(!creatingOpen)}
                >
                  <PlusIcon />
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                aria-label="折叠侧边抽屉"
                title="折叠侧边抽屉"
                onClick={onToggleDrawer}
              >
                <SidebarToggleIcon />
              </button>
            </div>
          </div>

          <div className="drawer-body">
            {navSection === "articles" && drawerTab === "articles" && (
              <>
                {creatingOpen && (
                  <form className="drawer-create-form" onSubmit={handleCreateSubmit}>
                    <input
                      className="inline-input"
                      aria-label="新文稿路径"
                      value={newPath}
                      onChange={(e) => setNewPath(e.target.value)}
                      placeholder="例如：草稿/第一章.md"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") onSetCreatingOpen(false);
                      }}
                      autoFocus
                    />
                    <div className="drawer-create-actions">
                      <button
                        type="submit"
                        className="toolbar-btn toolbar-btn-primary"
                        disabled={disabled || !newPath.trim()}
                      >
                        新建
                      </button>
                      <button
                        type="button"
                        className="toolbar-btn"
                        onClick={() => onSetCreatingOpen(false)}
                      >
                        取消
                      </button>
                    </div>
                  </form>
                )}

                {articlesLoading && <p className="placeholder-card-text">正在读取工作区文稿…</p>}
                {articlesError && (
                  <div className="placeholder-card">
                    <p className="placeholder-card-title">文稿列表读取失败</p>
                    <p className="placeholder-card-text">{articlesError}</p>
                    <button type="button" className="drawer-tab" onClick={onRefreshArticles}>
                      重试
                    </button>
                  </div>
                )}
                {!articlesLoading && !articlesError && articles.length === 0 && (
                  <div className="placeholder-card">
                    <p className="placeholder-card-title">空工作区</p>
                    <p className="placeholder-card-text">
                      当前工作区还没有 Markdown 文稿。点击右上角 + 新建一篇文稿，或通过导入与备份迁移旧稿。
                    </p>
                  </div>
                )}
                {!articlesLoading && !articlesError && articles.length > 0 && (
                  <ul className="article-list" aria-label="工作区文稿列表">
                    {articles.map((item) => {
                      const isActive = currentArticlePath === item.path;
                      const isRenaming = item.id !== null && renamingId === item.id;
                      return (
                        <li key={item.path} className="article-row" data-active={isActive}>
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
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") setRenamingId(null);
                                }}
                                autoFocus
                              />
                              <div className="drawer-create-actions">
                                <button
                                  type="submit"
                                  className="toolbar-btn toolbar-btn-primary"
                                  disabled={disabled || !renamePath.trim()}
                                >
                                  确定
                                </button>
                                <button
                                  type="button"
                                  className="toolbar-btn"
                                  onClick={() => setRenamingId(null)}
                                >
                                  取消
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="article-item-wrap">
                              <button
                                type="button"
                                className="article-item"
                                data-active={isActive}
                                disabled={disabled}
                                onClick={() => onOpenArticle(item.path)}
                              >
                                <span className="article-item-path" title={item.path}>
                                  {item.path}
                                </span>
                                <span className="article-item-meta">
                                  {item.id === null ? "未建档" : `#${item.id}`}
                                  {item.modified_ms > 0
                                    ? ` · ${formatModifiedTime(item.modified_ms)}`
                                    : ""}
                                </span>
                              </button>
                              {item.id !== null && (
                                <button
                                  type="button"
                                  className="article-rename-btn"
                                  aria-label={`重命名 ${item.path}`}
                                  title="重命名文稿"
                                  disabled={disabled}
                                  onClick={() => {
                                    setRenamingId(item.id);
                                    setRenamePath(item.path);
                                  }}
                                >
                                  改名
                                </button>
                              )}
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
                {!currentArticlePath ? (
                  <div className="placeholder-card">
                    <p className="placeholder-card-title">未打开文稿</p>
                    <p className="placeholder-card-text">
                      打开一篇 Markdown 文稿后，这里会实时列出 ATX 与 Setext 标题，点击即可跳转。
                    </p>
                  </div>
                ) : headings.length === 0 ? (
                  <div className="placeholder-card">
                    <p className="placeholder-card-title">暂无标题</p>
                    <p className="placeholder-card-text">
                      当前文稿尚未包含 Markdown 标题（代码围栏内的 # 不会计入大纲）。
                    </p>
                  </div>
                ) : (
                  <ul className="outline-list" aria-label="文稿大纲">
                    {headings.map((heading) => (
                      <li key={`${heading.pos}-${heading.title}`}>
                        <button
                          type="button"
                          className="outline-item"
                          style={{ paddingLeft: `${8 + (heading.level - 1) * 12}px` }}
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

            {navSection === "search" && (
              <div className="placeholder-card">
                <span className="placeholder-tag">入口占位</span>
                <p className="placeholder-card-title">全局搜索</p>
                <p className="placeholder-card-text">
                  预留给跨文稿与素材检索的入口，当前阶段保持轻量外壳结构。
                </p>
              </div>
            )}

            {navSection === "settings" && (
              <div className="placeholder-card">
                <span className="placeholder-tag">阶段 7e 接入</span>
                <p className="placeholder-card-title">AI 与备份设置</p>
                <p className="placeholder-card-text">
                  阶段 7e 将在此打开设置弹窗，配置接口地址、模型、密钥及备份目录。
                </p>
              </div>
            )}

            {navSection === "maintenance" && (
              <div className="placeholder-card">
                <span className="placeholder-tag">阶段 7e 接入</span>
                <p className="placeholder-card-title">导入与备份向导</p>
                <p className="placeholder-card-text">
                  阶段 7e 将接入旧版 .ngbackup 导入、对账摘要展示、立即备份与恢复向导。
                </p>
              </div>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
