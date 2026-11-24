/**
 * 左侧极简导航轨 + 可折叠抽屉（文稿与大纲 / 搜索占位 / 设置占位 / 导入与备份占位）。
 */

import type { DrawerTab, NavSection } from "../layout/model";
import type { ArticleEntry } from "../layout/storage";
import {
  ArchiveIcon,
  FileIcon,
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
  onSelectNav: (section: NavSection) => void;
  onToggleDrawer: () => void;
  onSelectDrawerTab: (tab: DrawerTab) => void;
  onRefreshArticles: () => void;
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
  onSelectNav,
  onToggleDrawer,
  onSelectDrawerTab,
  onRefreshArticles,
}: SidebarProps) {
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

          <div className="drawer-body">
            {navSection === "articles" && drawerTab === "articles" && (
              <>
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
                      当前工作区还没有 Markdown 文稿。可在右侧正文窗格新建文章，或通过导入与备份迁移旧稿。
                    </p>
                  </div>
                )}
                {!articlesLoading && !articlesError && articles.length > 0 && (
                  <ul className="article-list" aria-label="工作区文稿列表">
                    {articles.map((item) => (
                      <li
                        key={item.path}
                        className="article-item"
                        data-active={currentArticlePath === item.path}
                      >
                        <span className="article-item-path" title={item.path}>
                          {item.path}
                        </span>
                        <span className="article-item-meta">
                          {item.id === null ? "未建档" : `#${item.id}`}
                          {item.modified_ms > 0 ? ` · ${formatModifiedTime(item.modified_ms)}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {navSection === "articles" && drawerTab === "outline" && (
              <div className="placeholder-card">
                <span className="placeholder-tag">阶段 7c 接入</span>
                <p className="placeholder-card-title">文稿大纲</p>
                <p className="placeholder-card-text">
                  阶段 7c 将同步当前正文的 ATX / Setext 标题树，支持点击标题平滑定位至对应行。
                </p>
              </div>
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
