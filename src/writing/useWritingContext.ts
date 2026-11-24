/**
 * 当前文章的写作上下文控制器（深模块）：
 * 封装 article_context 读取与 change_writing 全部事务变更，对外暴露清晰的领域动作，
 * 隐藏 position 计算、顺序数组校验与刷新同步。
 */

import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";

export interface SourceItem {
  id: number;
  content: string;
  origin: string | null;
}

export interface HighlightItem {
  id: number;
  source: number;
  start_utf16: number;
  end_utf16: number;
  quote: string;
}

export interface IdeaItem {
  id: number;
  text: string;
  source: number | null;
  highlight: number | null;
}

export interface ChapterItem {
  id: number;
  title: string;
  position: number;
}

export interface DiscussionItem {
  id: number;
  title: string;
  legacy_sync_id: string | null;
}

export interface MessageItem {
  id: number;
  discussion: number;
  role: string;
  body: string;
  legacy_sync_id: string | null;
}

export interface ChapterEntry {
  id: number;
  chapter: number;
  position: number;
  idea: number | null;
  discussion: number | null;
  message: number | null;
  source: number | null;
  passage: string | null;
}

export interface WritingContextData {
  sources: SourceItem[];
  highlights: HighlightItem[];
  ideas: IdeaItem[];
  chapters: ChapterItem[];
  discussions: DiscussionItem[];
  messages: MessageItem[];
  items: ChapterEntry[];
}

export type TraceTarget =
  | { kind: "highlight"; sourceId: number; highlightId?: number; nonce: number }
  | { kind: "message"; discussionId: number; messageId: number; nonce: number };

type WritingChange =
  | { kind: "source"; content: string; origin: string | null }
  | { kind: "highlight"; source: number; start: number; end: number; quote: string }
  | { kind: "idea"; text: string; source: number | null; highlight: number | null }
  | { kind: "edit_idea"; idea: number; text: string }
  | { kind: "delete_idea"; idea: number }
  | { kind: "chapter"; title: string; position: number }
  | { kind: "rename_chapter"; chapter: number; title: string }
  | { kind: "reorder_chapters"; ids: number[] }
  | { kind: "place_idea"; chapter: number; idea: number; position: number }
  | { kind: "place_message"; chapter: number; discussion: number; message: number; position: number }
  | { kind: "reorder_items"; chapter: number; ids: number[] }
  | { kind: "delete_item"; item: number };

const EMPTY_CONTEXT: WritingContextData = {
  sources: [],
  highlights: [],
  ideas: [],
  chapters: [],
  discussions: [],
  messages: [],
  items: [],
};

export interface WritingContextController {
  articleId: number | null;
  data: WritingContextData;
  loading: boolean;
  busy: boolean;
  error: string;
  refresh: () => Promise<void>;
  addSource: (content: string, origin: string) => Promise<boolean>;
  addHighlight: (source: number, start: number, end: number, quote: string) => Promise<boolean>;
  addIdea: (text: string, source: number | null, highlight: number | null) => Promise<boolean>;
  editIdea: (idea: number, text: string) => Promise<boolean>;
  deleteIdea: (idea: number) => Promise<boolean>;
  addChapter: (title: string) => Promise<boolean>;
  renameChapter: (chapter: number, title: string) => Promise<boolean>;
  reorderChapters: (ids: number[]) => Promise<boolean>;
  placeIdea: (chapter: number, idea: number) => Promise<boolean>;
  placeMessage: (chapter: number, discussion: number, message: number) => Promise<boolean>;
  reorderItems: (chapter: number, ids: number[]) => Promise<boolean>;
  deleteItem: (item: number) => Promise<boolean>;
}

export function useWritingContext(articleId: number | null): WritingContextController {
  const [data, setData] = useState<WritingContextData>(EMPTY_CONTEXT);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (articleId === null) {
      setData(EMPTY_CONTEXT);
      setError("");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const next = await invoke<WritingContextData>("article_context", { id: articleId });
      setData(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [articleId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applyChanges = useCallback(
    async (changes: WritingChange[]): Promise<boolean> => {
      if (articleId === null) return false;
      setBusy(true);
      setError("");
      try {
        await invoke<number[]>("change_writing", { id: articleId, changes });
        const next = await invoke<WritingContextData>("article_context", { id: articleId });
        setData(next);
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [articleId],
  );

  const addSource = useCallback(
    (content: string, origin: string) => {
      const trimmed = content.trim();
      if (!trimmed) return Promise.resolve(false);
      const cleanOrigin = origin.trim() || null;
      return applyChanges([{ kind: "source", content: trimmed, origin: cleanOrigin }]);
    },
    [applyChanges],
  );

  const addHighlight = useCallback(
    (source: number, start: number, end: number, quote: string) =>
      applyChanges([{ kind: "highlight", source, start, end, quote }]),
    [applyChanges],
  );

  const addIdea = useCallback(
    (text: string, source: number | null, highlight: number | null) => {
      const trimmed = text.trim();
      if (!trimmed) return Promise.resolve(false);
      return applyChanges([{ kind: "idea", text: trimmed, source, highlight }]);
    },
    [applyChanges],
  );

  const editIdea = useCallback(
    (idea: number, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return Promise.resolve(false);
      return applyChanges([{ kind: "edit_idea", idea, text: trimmed }]);
    },
    [applyChanges],
  );

  const deleteIdea = useCallback(
    (idea: number) => applyChanges([{ kind: "delete_idea", idea }]),
    [applyChanges],
  );

  const addChapter = useCallback(
    (title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return Promise.resolve(false);
      const nextPos = data.chapters.reduce((max, c) => Math.max(max, c.position + 1), 0);
      return applyChanges([{ kind: "chapter", title: trimmed, position: nextPos }]);
    },
    [applyChanges, data.chapters],
  );

  const renameChapter = useCallback(
    (chapter: number, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return Promise.resolve(false);
      return applyChanges([{ kind: "rename_chapter", chapter, title: trimmed }]);
    },
    [applyChanges],
  );

  const reorderChapters = useCallback(
    (ids: number[]) => applyChanges([{ kind: "reorder_chapters", ids }]),
    [applyChanges],
  );

  const placeIdea = useCallback(
    (chapter: number, idea: number) => {
      const nextPos = data.items
        .filter((item) => item.chapter === chapter)
        .reduce((max, item) => Math.max(max, item.position + 1), 0);
      return applyChanges([{ kind: "place_idea", chapter, idea, position: nextPos }]);
    },
    [applyChanges, data.items],
  );

  const placeMessage = useCallback(
    (chapter: number, discussion: number, message: number) => {
      const nextPos = data.items
        .filter((item) => item.chapter === chapter)
        .reduce((max, item) => Math.max(max, item.position + 1), 0);
      return applyChanges([{ kind: "place_message", chapter, discussion, message, position: nextPos }]);
    },
    [applyChanges, data.items],
  );

  const reorderItems = useCallback(
    (chapter: number, ids: number[]) => applyChanges([{ kind: "reorder_items", chapter, ids }]),
    [applyChanges],
  );

  const deleteItem = useCallback(
    (item: number) => applyChanges([{ kind: "delete_item", item }]),
    [applyChanges],
  );

  return {
    articleId,
    data,
    loading,
    busy,
    error,
    refresh,
    addSource,
    addHighlight,
    addIdea,
    editIdea,
    deleteIdea,
    addChapter,
    renameChapter,
    reorderChapters,
    placeIdea,
    placeMessage,
    reorderItems,
    deleteItem,
  };
}
