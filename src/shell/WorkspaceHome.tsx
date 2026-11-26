/**
 * 工作区首页（对标 Eden Home 气质 + 思序本地长文写作定位）：
 * 顶部问候栏、4 张低饱和彩色图标快捷入口、最近文稿缩略预览卡片网格、以及本地构思与备份概览。
 */

import { useMemo } from "react";
import type { ArticleEntry } from "../layout/storage";
import { formatArticleDisplayName } from "../writing/sourceMeta";
import {
  ArchiveIcon,
  ArrowRightIcon,
  BrandMarkIcon,
  ChatIcon,
  FileIcon,
  LayersIcon,
  LightbulbIcon,
  PenLineIcon,
  SettingsIcon,
} from "./Icons";

interface WorkspaceHomeProps {
  articles: ArticleEntry[];
  articlesLoading: boolean;
  currentArticlePath: string;
  latestBackup: string | null;
  disabled: boolean;
  onOpenArticle: (path: string) => void;
  onRequestNewArticle: () => void;
  onOpenAiStage: () => void;
  onOpenMaterials: () => void;
  onOpenOutline: () => void;
  onOpenSettings: () => void;
  onOpenMaintenance: () => void;
  onViewAllArticles: () => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return "早上好，随时可以开始写作";
  if (hour >= 12 && hour < 18) return "下午好，思绪准备好了吗";
  return "晚上好，静下来写点东西";
}

function formatRelativeTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "本地文稿";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 172_800_000) return "昨天";
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function WorkspaceHome({
  articles,
  articlesLoading,
  currentArticlePath,
  latestBackup,
  disabled,
  onOpenArticle,
  onRequestNewArticle,
  onOpenAiStage,
  onOpenMaterials,
  onOpenOutline,
  onOpenSettings,
  onOpenMaintenance,
  onViewAllArticles,
}: WorkspaceHomeProps) {
  const recentArticles = useMemo(() => {
    return [...articles]
      .sort((a, b) => b.modified_ms - a.modified_ms)
      .slice(0, 8);
  }, [articles]);

  const latestArticle = recentArticles[0] ?? null;
  const greeting = useMemo(() => getGreeting(), []);

  return (
    <section className="workspace-home stage-enter" aria-label="工作区首页">
      <div className="workspace-home-inner">
        {/* 顶部问候与设置入口 */}
        <header className="home-header">
          <div className="home-greeting">
            <span className="home-brand-badge" aria-hidden="true">
              <BrandMarkIcon size={17} />
            </span>
            <h1 className="home-title">{greeting}</h1>
          </div>

          <button
            type="button"
            className="icon-btn home-settings-btn"
            aria-label="打开设置"
            title="外观、AI 与备份设置"
            onClick={onOpenSettings}
          >
            <SettingsIcon size={16} />
          </button>
        </header>

        {/* 4 张低饱和彩色图标快捷入口卡片 */}
        <div className="home-quick-grid" role="region" aria-label="快捷入口">
          <button
            type="button"
            className="home-quick-card"
            disabled={disabled}
            onClick={onRequestNewArticle}
          >
            <span className="color-tile color-tile-green" aria-hidden="true">
              <PenLineIcon size={18} />
            </span>
            <span className="home-quick-title">新建文稿</span>
            <span className="home-quick-desc">开启一篇新的 Markdown 长文</span>
          </button>

          <button
            type="button"
            className="home-quick-card"
            disabled={disabled}
            onClick={() => {
              if (latestArticle) {
                onOpenArticle(latestArticle.path);
              } else {
                onRequestNewArticle();
              }
            }}
          >
            <span className="color-tile color-tile-amber" aria-hidden="true">
              <FileIcon size={18} />
            </span>
            <span className="home-quick-title">
              {latestArticle ? "继续最近写作" : "开始第一篇"}
            </span>
            <span className="home-quick-desc">
              {latestArticle
                ? `续写「${formatArticleDisplayName(latestArticle.path)}」`
                : "纯本地 Markdown，随时带走"}
            </span>
          </button>

          <button type="button" className="home-quick-card" onClick={onOpenAiStage}>
            <span className="color-tile color-tile-violet" aria-hidden="true">
              <ChatIcon size={18} />
            </span>
            <span className="home-quick-title">与 AI 讨论</span>
            <span className="home-quick-desc">推敲提纲、厘清观点或局部润色</span>
          </button>

          <button type="button" className="home-quick-card" onClick={onOpenMaterials}>
            <span className="color-tile color-tile-blue" aria-hidden="true">
              <LayersIcon size={18} />
            </span>
            <span className="home-quick-title">整理素材库</span>
            <span className="home-quick-desc">汇总摘录、网页参考与写作卡片</span>
          </button>
        </div>

        {/* 最近文稿卡片区 */}
        <section className="home-section" aria-label="最近文稿">
          <div className="home-section-head">
            <h2 className="home-section-title">最近文稿</h2>
            {articles.length > 0 && (
              <button
                type="button"
                className="home-section-link"
                onClick={onViewAllArticles}
              >
                <span>查看全部（{articles.length}）</span>
                <ArrowRightIcon size={13} />
              </button>
            )}
          </div>

          {articlesLoading ? (
            <div className="home-recents-grid">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="home-recent-card home-recent-skeleton" aria-hidden="true">
                  <div className="home-recent-preview" />
                  <div className="home-recent-footer">
                    <span className="skeleton-bar" />
                    <span className="skeleton-bar skeleton-bar-short" />
                  </div>
                </div>
              ))}
            </div>
          ) : recentArticles.length === 0 ? (
            <div className="home-empty-card">
              <div className="home-empty-copy">
                <span className="home-empty-icon" aria-hidden="true">
                  <FileIcon size={18} />
                </span>
                <div>
                  <h3 className="home-empty-title">工作区还没有文稿</h3>
                  <p className="home-empty-desc">
                    新建一篇本地 Markdown 文稿开始写作，或直接导入你之前的旧版备份。
                  </p>
                </div>
              </div>
              <div className="home-empty-actions">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={disabled}
                  onClick={onRequestNewArticle}
                >
                  新建文稿
                </button>
                <button type="button" className="btn-ghost" onClick={onOpenMaintenance}>
                  导入旧版备份
                </button>
              </div>
            </div>
          ) : (
            <div className="home-recents-grid">
              {recentArticles.map((item) => {
                const displayName = formatArticleDisplayName(item.path);
                const isActive = currentArticlePath === item.path;
                const excerpt = item.excerpt?.trim() ?? "";
                return (
                  <button
                    key={item.path}
                    type="button"
                    className="home-recent-card"
                    data-active={isActive}
                    disabled={disabled}
                    onClick={() => onOpenArticle(item.path)}
                  >
                    <div className="home-recent-preview">
                      <div className="home-recent-sheet">
                        <div className="home-recent-sheet-title">{displayName}</div>
                        {excerpt ? (
                          <p className="home-recent-sheet-excerpt">{excerpt}</p>
                        ) : (
                          <p className="home-recent-sheet-placeholder">
                            空白文稿，点击继续书写…
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="home-recent-footer">
                      <span className="home-recent-name" title={item.path}>
                        {displayName}
                      </span>
                      <span className="home-recent-meta">
                        <FileIcon size={12} />
                        <span>文稿 · {formatRelativeTime(item.modified_ms)}</span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 下方轻量工具区：构思与章节 + 本地备份守护 */}
        <section className="home-section" aria-label="写作工具与本地保护">
          <div className="home-section-head">
            <h2 className="home-section-title">写作脉络与本地守护</h2>
          </div>

          <div className="home-utility-card">
            <div className="home-utility-col">
              <span className="home-utility-badge home-utility-badge-amber" aria-hidden="true">
                <LightbulbIcon size={16} />
              </span>
              <h3 className="home-utility-title">构思与章节编排</h3>
              <p className="home-utility-desc">
                把零散想法沉淀成构思卡，拖拽理顺章节顺序，写长文时随时对照素材来源。
              </p>
              <button
                type="button"
                className="home-utility-btn"
                onClick={onOpenOutline}
              >
                <LightbulbIcon size={14} />
                <span>打开构思与章节</span>
              </button>
            </div>

            <div className="home-utility-divider" aria-hidden="true" />

            <div className="home-utility-col home-utility-col-calm">
              <span className="home-utility-badge home-utility-badge-green" aria-hidden="true">
                <ArchiveIcon size={16} />
              </span>
              <h3 className="home-utility-title">纯本地 Markdown 与自动备份</h3>
              <p className="home-utility-desc">
                {latestBackup
                  ? `最近自动备份：${latestBackup}。所有文稿以标准 Markdown 存放本地，不锁格式。`
                  : "所有文稿均以标准 Markdown 存于本地磁盘，可随时手动备份或迁移恢复。"}
              </p>
              <button
                type="button"
                className="home-utility-btn"
                onClick={onOpenMaintenance}
              >
                <ArchiveIcon size={14} />
                <span>管理导入与备份</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </section>
  );
}
