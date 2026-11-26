/**
 * 全局工作区搜索（命中词列表直出 <mark> 高亮 + 类型色点与路径分层）：
 * 让用户一眼看清命中片段本身，而非先读到路径和系统 ID。
 */

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ArticleEntry } from "../layout/storage";
import type { MessageItem, SourceItem, WritingContextData } from "../writing/useWritingContext";
import { SearchIcon } from "./Icons";

const labels = {
  article: "文稿",
  source: "素材",
  highlight: "摘录",
  idea: "构思",
  message: "讨论",
} as const;

const kindTone: Record<keyof typeof labels, "doc" | "web" | "quote" | "chat"> = {
  article: "doc",
  source: "web",
  highlight: "quote",
  idea: "quote",
  message: "chat",
};

type Hit = {
  kind: keyof typeof labels;
  path?: string;
  articleId?: number;
  sourceId?: number;
  discussionId?: number;
  id?: number;
  snippet: string;
  startUtf16: number;
  endUtf16: number;
};

type Location = { start: number; end: number; query: string };

function renderHighlightedSnippet(snippet: string, keyword: string): ReactNode {
  const trimmed = keyword.trim();
  if (!trimmed) return snippet;
  const lowerSnippet = snippet.toLowerCase();
  const lowerKeyword = trimmed.toLowerCase();
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let matchIndex = lowerSnippet.indexOf(lowerKeyword, cursor);
  let key = 0;

  while (matchIndex !== -1) {
    if (matchIndex > cursor) {
      nodes.push(snippet.slice(cursor, matchIndex));
    }
    const end = matchIndex + trimmed.length;
    nodes.push(
      <mark key={key++} className="search-hit-mark">
        {snippet.slice(matchIndex, end)}
      </mark>,
    );
    cursor = end;
    matchIndex = lowerSnippet.indexOf(lowerKeyword, cursor);
  }
  if (cursor < snippet.length) {
    nodes.push(snippet.slice(cursor));
  }
  return nodes.length > 0 ? nodes : snippet;
}

export interface WorkspaceSearchFocusRequest {
  nonce: number;
  initialQuery?: string;
}

export function WorkspaceSearch({
  articles,
  currentArticleId = null,
  openArticle,
  onTraceHighlight,
  onTraceMessage,
  focusRequest = null,
}: {
  articles: ArticleEntry[];
  currentArticleId?: number | null;
  openArticle: (path: string, location: Location) => void;
  onTraceHighlight?: (sourceId: number, highlightId?: number) => void;
  onTraceMessage?: (discussionId: number, messageId: number) => void;
  focusRequest?: WorkspaceSearchFocusRequest | null;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<{ body: string; hit: Hit } | null>(null);
  const sequence = useRef(0);
  const mark = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const handledFocusNonce = useRef(0);

  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === handledFocusNonce.current) return;
    handledFocusNonce.current = focusRequest.nonce;
    if (focusRequest.initialQuery) {
      setQuery(focusRequest.initialQuery);
    }
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [focusRequest]);

  useEffect(() => {
    mark.current?.scrollIntoView({ block: "nearest" });
  }, [detail]);

  useEffect(() => {
    let active = true;
    sequence.current++;
    setHits([]);
    setDetail(null);
    setNotice("");
    const timer = setTimeout(async () => {
      if (!query.trim()) return;
      try {
        const rows = await invoke<Hit[]>("search_workspace", { query });
        if (active) {
          setHits(rows);
          setNotice(rows.length ? "" : "没有找到匹配内容");
        }
      } catch (e) {
        if (active) setNotice(String(e));
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
      sequence.current++;
    };
  }, [query]);

  async function locate(hit: Hit) {
    const token = ++sequence.current;
    setNotice("");
    setDetail(null);
    try {
      if (hit.kind === "article" && hit.path) {
        openArticle(hit.path, { start: hit.startUtf16, end: hit.endUtf16, query });
        return;
      }
      // 命中当前文稿的素材/摘录/讨论时，直接跳转主工作区对应窗格高亮定位
      if (
        (hit.kind === "source" || hit.kind === "highlight") &&
        hit.sourceId !== undefined &&
        onTraceHighlight &&
        (hit.articleId === undefined || hit.articleId === currentArticleId)
      ) {
        onTraceHighlight(hit.sourceId, hit.kind === "highlight" ? hit.id : undefined);
        return;
      }
      if (
        hit.kind === "message" &&
        hit.discussionId !== undefined &&
        hit.id !== undefined &&
        onTraceMessage &&
        (hit.articleId === undefined || hit.articleId === currentArticleId)
      ) {
        onTraceMessage(hit.discussionId, hit.id);
        return;
      }
      let body: string | undefined;
      if (hit.kind === "source") {
        body = (await invoke<SourceItem[]>("list_all_sources", { filter: query })).find(
          (s) => s.id === hit.sourceId,
        )?.content;
      }
      if (hit.kind === "highlight") {
        body = (
          await invoke<{ highlights: { id: number; quote: string }[] }>("source_highlights_all", {
            sourceId: hit.sourceId,
          })
        ).highlights.find((h) => h.id === hit.id)?.quote;
      }
      if (hit.kind === "idea") {
        body = (
          await invoke<WritingContextData>("article_context", { id: hit.articleId })
        ).ideas.find((i) => i.id === hit.id)?.text;
      }
      if (hit.kind === "message") {
        for (const a of articles) {
          if (token !== sequence.current) return;
          if (a.id === null) continue;
          const snapshot = await invoke<{ messages: MessageItem[] }>("article_discussions", {
            id: a.id,
          });
          body = snapshot.messages.find((m) => m.id === hit.id)?.body;
          if (body !== undefined) break;
        }
      }
      if (token !== sequence.current) return;
      if (body === undefined || body.slice(hit.startUtf16, hit.endUtf16) !== query) {
        throw new Error("未能定位原文，请重新搜索");
      }
      setDetail({ body, hit });
    } catch (e) {
      if (token === sequence.current) setNotice(String(e));
    }
  }

  return (
    <section className="workspace-search" aria-label="全局搜索">
      <label className="library-search-wrap" aria-label="搜索全工作区">
        <span className="library-search-icon" aria-hidden="true">
          <SearchIcon size={14} />
        </span>
        <input
          ref={inputRef}
          autoFocus
          className="inline-input library-search-input"
          aria-label="搜索全工作区"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索文稿、素材、构思与讨论…"
        />
      </label>

      {notice && (
        <p className="meta-muted search-notice" role="status">
          {notice}
        </p>
      )}

      {detail ? (
        <div className="search-detail-card">
          <div className="search-detail-head">
            <span className="search-hit-kind">
              <span className="kind-dot" data-kind={kindTone[detail.hit.kind]} aria-hidden="true" />
              {labels[detail.hit.kind]}
            </span>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => setDetail(null)}
            >
              返回结果
            </button>
          </div>
          <p className="search-detail-body">
            {detail.body.slice(0, detail.hit.startUtf16)}
            <mark ref={mark} className="search-hit-mark">
              {query}
            </mark>
            {detail.body.slice(detail.hit.endUtf16)}
          </p>
        </div>
      ) : (
        <div className="search-hit-list">
          {hits.map((h, i) => (
            <button
              key={i}
              type="button"
              className="search-hit-item"
              onClick={() => void locate(h)}
            >
              <span className="search-hit-snippet">
                {renderHighlightedSnippet(h.snippet, query)}
              </span>
              <span className="search-hit-meta">
                <span className="search-hit-kind">
                  <span className="kind-dot" data-kind={kindTone[h.kind]} aria-hidden="true" />
                  {labels[h.kind]}
                </span>
                {h.path && (
                  <span className="search-hit-origin" title={h.path}>
                    {h.path}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
