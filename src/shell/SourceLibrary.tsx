/**
 * 全局素材库（对标 Eden Library：默认浏览态 + 定制 Popover 排序 + 按需批量关联 + 类型色图标）：
 * 消除原生 <select>、浏览器默认 <details> 三角与常驻复选框的“后台管理列表”感。
 */

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { usePresence } from "../styles/motion";
import {
  formatOriginLabel,
  formatSourceTitle,
  inferSourceKind,
  sourceKindLabel,
  type SourceVisualKind,
} from "../writing/sourceMeta";
import type { SourceItem, WritingContextController } from "../writing/useWritingContext";
import {
  ChatIcon,
  CheckIcon,
  ChevronRightIcon,
  FileIcon,
  GlobeIcon,
  QuoteIcon,
  SearchIcon,
} from "./Icons";
import { PopoverMenu } from "./PopoverMenu";

function SourceKindIcon({ kind }: { kind: SourceVisualKind }) {
  switch (kind) {
    case "web":
      return <GlobeIcon size={13} />;
    case "doc":
      return <FileIcon size={13} />;
    case "chat":
      return <ChatIcon size={13} />;
    case "quote":
      return <QuoteIcon size={13} />;
  }
}

function SourceDetails({ source }: { source: SourceItem }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<
    { id: number; startUtf16: number; endUtf16: number; quote: string }[]
  >([]);
  const [mark, setMark] = useState<(typeof rows)[number] | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const presence = usePresence(open, 280);

  function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && !loaded) {
      invoke<{ highlights: typeof rows }>("source_highlights_all", { sourceId: source.id })
        .then((r) => {
          setRows(r.highlights);
          setLoaded(true);
        })
        .catch((e) => setError(String(e)));
    }
  }

  return (
    <div className="disclosure-block" data-open={open}>
      <button
        type="button"
        className="disclosure-trigger"
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <span className="disclosure-chevron" aria-hidden="true">
          <ChevronRightIcon size={12} />
        </span>
        <span>{open ? "收起原文与摘录" : "阅读原文与摘录"}</span>
      </button>

      <div
        className="collapsible-grid"
        data-open={presence.state === "open"}
        aria-hidden={!open || undefined}
        {...(!open ? { inert: true } : {})}
      >
        <div className="collapsible-grid-inner">
          {presence.mounted && (
          <div className="disclosure-panel">
            {error && (
              <p className="editor-status-banner" role="alert">
                {error}
              </p>
            )}
            {rows.length > 0 && (
              <div className="library-quote-chips">
                {rows.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    className="quote-chip-btn"
                    data-active={mark?.id === h.id}
                    onClick={() => setMark(mark?.id === h.id ? null : h)}
                  >
                    {h.quote}
                  </button>
                ))}
              </div>
            )}
            <div className="material-reader material-reader-flat">
              {mark ? (
                <>
                  {source.content.slice(0, mark.startUtf16)}
                  <mark
                    className="source-mark"
                    data-traced="true"
                    ref={(el) => {
                      el?.scrollIntoView({ block: "nearest" });
                    }}
                  >
                    {mark.quote}
                  </mark>
                  {source.content.slice(mark.endUtf16)}
                </>
              ) : (
                source.content
              )}
            </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SourceLibrary({ writing }: { writing: WritingContextController }) {
  const [rows, setRows] = useState<(SourceItem & { articleCount: number; highlightCount: number })[]>(
    [],
  );
  const [filter, setFilter] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | SourceVisualKind>("all");
  const [sort, setSort] = useState("time");
  const [status, setStatus] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, reload] = useState(0);

  useEffect(() => {
    let active = true;
    invoke<typeof rows>("list_all_sources", { filter, sort })
      .then((r) => {
        if (active) setRows(r);
      })
      .catch((e) => {
        if (active) setStatus(String(e));
      });
    return () => {
      active = false;
    };
  }, [filter, sort, version, writing.data.sources]);

  function togglePick(id: number) {
    setPicked((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  async function link() {
    setBusy(true);
    try {
      const n = await invoke<number>("batch_link_sources", {
        articleId: writing.articleId,
        sourceIds: picked,
      });
      await writing.refresh();
      setPicked([]);
      setSelecting(false);
      reload((v) => v + 1);
      setStatus(`新增 ${n} 个关联`);
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  }

  const showSelectionUi = selecting || picked.length > 0;
  const kindCounts = rows.reduce<Record<SourceVisualKind, number>>(
    (acc, item) => {
      acc[inferSourceKind(item.origin)] += 1;
      return acc;
    },
    { web: 0, doc: 0, quote: 0, chat: 0 },
  );
  const filteredRows =
    kindFilter === "all"
      ? rows
      : rows.filter((item) => inferSourceKind(item.origin) === kindFilter);

  const kindOptions: Array<{ value: "all" | SourceVisualKind; label: string; count: number }> = [
    { value: "all", label: "全部", count: rows.length },
    { value: "web", label: "网页", count: kindCounts.web },
    { value: "doc", label: "文档", count: kindCounts.doc },
    { value: "quote", label: "摘录", count: kindCounts.quote },
    { value: "chat", label: "讨论", count: kindCounts.chat },
  ];

  return (
    <section className="writing-pane source-library" aria-label="全部素材库">
      <div className="library-toolbar">
        <label className="library-search-wrap" aria-label="筛选素材">
          <span className="library-search-icon" aria-hidden="true">
            <SearchIcon size={14} />
          </span>
          <input
            className="inline-input library-search-input"
            aria-label="筛选素材"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="筛选素材内容或出处…"
          />
        </label>

        <div className="library-toolbar-actions">
          <div className="library-filter-compact">
            <PopoverMenu
              label={kindOptions.find((k) => k.value === kindFilter)?.label ?? "全部"}
              ariaLabel="按类型筛选素材"
              align="right"
              triggerClassName="btn-ghost btn-xs"
              items={kindOptions.map((opt) => ({
                value: opt.value,
                label: opt.label,
                meta: String(opt.count),
                selected: kindFilter === opt.value,
              }))}
              onSelect={(val) => setKindFilter(val as "all" | SourceVisualKind)}
            />
          </div>

          <PopoverMenu
            label={sort === "origin" ? "按出处" : "最近添加"}
            ariaLabel="素材排序"
            align="right"
            triggerClassName="btn-ghost btn-xs"
            items={[
              { value: "time", label: "最近添加", selected: sort === "time" },
              { value: "origin", label: "按出处", selected: sort === "origin" },
            ]}
            onSelect={(val) => setSort(val)}
          />

          {writing.articleId !== null && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              aria-pressed={showSelectionUi}
              onClick={() => {
                if (showSelectionUi) {
                  setSelecting(false);
                  setPicked([]);
                } else {
                  setSelecting(true);
                }
              }}
            >
              {showSelectionUi ? "完成选择" : "批量关联"}
            </button>
          )}
        </div>
      </div>

      <div className="library-filter-pills" role="tablist" aria-label="素材类型筛选">
        {kindOptions.map((opt) => (
          <button
            key={opt.value}
            type="button"
            role="tab"
            className="library-filter-pill"
            aria-selected={kindFilter === opt.value}
            onClick={() => setKindFilter(opt.value)}
          >
            {opt.value !== "all" && (
              <span className="kind-dot" data-kind={opt.value} aria-hidden="true" />
            )}
            <span>{opt.label}</span>
            {opt.count > 0 && <span className="library-filter-count">{opt.count}</span>}
          </button>
        ))}
      </div>

      {showSelectionUi && writing.articleId !== null && (
        <div className="library-batch-bar">
          <span className="meta-muted">
            {picked.length > 0 ? `已选 ${picked.length} 项素材` : "点击下方素材卡片进行多选"}
          </span>
          <div className="library-batch-actions">
            {picked.length > 0 && (
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => setPicked([])}
              >
                清空
              </button>
            )}
            <button
              type="button"
              className="btn-primary btn-xs"
              disabled={busy || !picked.length}
              onClick={() => void link()}
            >
              将所选 {picked.length} 项关联到本文
            </button>
          </div>
        </div>
      )}

      {status && (
        <p className="editor-status-banner" role="status">
          {status}
        </p>
      )}

      {filteredRows.length === 0 ? (
        <div className="empty-block">
          <p className="empty-block-title">暂无匹配的素材</p>
          <p className="empty-block-text">
            {filter.trim() || kindFilter !== "all"
              ? "试试切换类型或清空筛选条件。"
              : "在任意文稿中添加素材后，这里会集中呈现全部资料。"}
          </p>
        </div>
      ) : (
        <div className="material-list">
          {filteredRows.map((s) => {
            const kind = inferSourceKind(s.origin);
            const title = formatSourceTitle(s.origin, s.content, s.id);
            const originDomain = formatOriginLabel(s.origin);
            const isPicked = picked.includes(s.id);

            return (
              <article
                className="eden-card library-card"
                key={s.id}
                data-picked={isPicked}
                data-selecting={showSelectionUi}
              >
                <header className="library-card-head">
                  <div className="library-card-title-row">
                    {writing.articleId !== null && (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isPicked}
                        aria-label={`选择素材 ${title}`}
                        className="card-check-btn"
                        data-checked={isPicked}
                        onClick={() => togglePick(s.id)}
                      >
                        {isPicked && <CheckIcon size={11} />}
                      </button>
                    )}
                    <span
                      className="source-kind-badge"
                      data-kind={kind}
                      title={sourceKindLabel(kind)}
                    >
                      <SourceKindIcon kind={kind} />
                    </span>
                    <span className="library-card-title" title={s.origin || title}>
                      {title}
                    </span>
                  </div>
                </header>

                <p className="material-preview library-card-preview">{s.content}</p>

                <div className="library-card-foot">
                  <span className="meta-muted">
                    {originDomain && originDomain !== title ? `${originDomain} · ` : ""}
                    {s.articleCount} 篇关联 · {s.highlightCount} 条摘录
                  </span>
                </div>

                <SourceDetails source={s} />
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
