/**
 * 多窗格布局状态机（深模块）：
 * 集中维护 1～3 个并排窗格的数量约束、去重规则、宽度比例归一化及持久化容错，
 * 使外壳组件无需散落边界判断与浮点夹紧逻辑。
 */

export type PaneKind = "editor" | "materials" | "outline" | "discussion";

export type DrawerTab = "articles" | "outline";

export type NavSection = "articles" | "search" | "settings" | "maintenance";

export interface PaneMeta {
  kind: PaneKind;
  label: string;
  shortLabel: string;
  description: string;
}

export const ALL_PANE_KINDS: readonly PaneKind[] = [
  "editor",
  "materials",
  "outline",
  "discussion",
];

export const PANE_META: Record<PaneKind, PaneMeta> = {
  editor: {
    kind: "editor",
    label: "正文",
    shortLabel: "正文",
    description: "Markdown 源文写作区，保留逐字节往返与未保存保护。",
  },
  materials: {
    kind: "materials",
    label: "素材",
    shortLabel: "素材",
    description: "本文关联与集合共享素材卡片、划词高亮（阶段 7d 接入）。",
  },
  outline: {
    kind: "outline",
    label: "构思与章节",
    shortLabel: "章节",
    description: "构思卡整理、章节排序与来源追溯（阶段 7d 接入）。",
  },
  discussion: {
    kind: "discussion",
    label: "讨论",
    shortLabel: "讨论",
    description: "围绕当前文章的 AI 流式讨论与选区修改确认（阶段 7e 接入）。",
  },
};

export const MAX_PANES = 3;
export const MIN_PANE_WEIGHT = 0.2;

export interface LayoutState {
  version: 1;
  panes: PaneKind[];
  weights: number[];
  activePane: number;
  drawerOpen: boolean;
  drawerTab: DrawerTab;
}

function isPaneKind(value: unknown): value is PaneKind {
  return typeof value === "string" && (ALL_PANE_KINDS as readonly string[]).includes(value);
}

function normalizeWeights(count: number, raw?: unknown): number[] {
  if (count <= 0) return [1];
  const fallback = Array.from({ length: count }, () => 1 / count);
  if (!Array.isArray(raw) || raw.length !== count) return fallback;

  const numbers = raw.map((item) => (typeof item === "number" && Number.isFinite(item) ? item : 0));
  const total = numbers.reduce((sum, n) => sum + Math.max(0, n), 0);
  if (total <= 0) return fallback;

  // 先归一化，再确保每个窗格不小于最小比例并重新归一
  const minBound = Math.min(MIN_PANE_WEIGHT, 1 / count);
  const clamped = numbers.map((n) => Math.max(minBound, Math.max(0, n) / total));
  const clampedTotal = clamped.reduce((sum, n) => sum + n, 0);
  return clamped.map((n) => Number((n / clampedTotal).toFixed(4)));
}

export function createDefaultLayout(): LayoutState {
  return {
    version: 1,
    panes: ["editor"],
    weights: [1],
    activePane: 0,
    drawerOpen: true,
    drawerTab: "articles",
  };
}

/**
 * 容错解析设置库中的布局 JSON。
 * 若数据为空、损坏、包含未知窗格或重复项，自动清洗或回退默认布局，避免启动失败。
 */
export function parseLayoutState(raw: string | null | undefined): LayoutState {
  const fallback = createDefaultLayout();
  if (!raw || !raw.trim()) return fallback;

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return fallback;

    const uniquePanes: PaneKind[] = [];
    if (Array.isArray(parsed.panes)) {
      for (const item of parsed.panes) {
        if (isPaneKind(item) && !uniquePanes.includes(item) && uniquePanes.length < MAX_PANES) {
          uniquePanes.push(item);
        }
      }
    }
    const panes = uniquePanes.length > 0 ? uniquePanes : fallback.panes;
    const weights = normalizeWeights(panes.length, parsed.weights);
    const activePane =
      typeof parsed.activePane === "number" &&
      Number.isInteger(parsed.activePane) &&
      parsed.activePane >= 0 &&
      parsed.activePane < panes.length
        ? parsed.activePane
        : 0;
    const drawerOpen = typeof parsed.drawerOpen === "boolean" ? parsed.drawerOpen : fallback.drawerOpen;
    const drawerTab: DrawerTab =
      parsed.drawerTab === "articles" || parsed.drawerTab === "outline"
        ? parsed.drawerTab
        : fallback.drawerTab;

    return {
      version: 1,
      panes,
      weights,
      activePane,
      drawerOpen,
      drawerTab,
    };
  } catch {
    return fallback;
  }
}

export function serializeLayoutState(state: LayoutState): string {
  return JSON.stringify({
    version: 1,
    panes: state.panes,
    weights: state.weights,
    activePane: state.activePane,
    drawerOpen: state.drawerOpen,
    drawerTab: state.drawerTab,
  });
}

/**
 * 添加一个新窗格；若该类型已打开则直接聚焦它；已达 3 个窗格上限时保持不变。
 */
export function addPane(state: LayoutState, kind: PaneKind): LayoutState {
  const existingIndex = state.panes.indexOf(kind);
  if (existingIndex !== -1) {
    return { ...state, activePane: existingIndex };
  }
  if (state.panes.length >= MAX_PANES) {
    return state;
  }
  const nextPanes = [...state.panes, kind];
  const nextCount = nextPanes.length;
  // 按等比缩放现有窗格，为新窗格腾出 1 / nextCount 宽度
  const newShare = 1 / nextCount;
  const scale = 1 - newShare;
  const nextWeights = normalizeWeights(
    nextCount,
    [...state.weights.map((w) => w * scale), newShare],
  );
  return {
    ...state,
    panes: nextPanes,
    weights: nextWeights,
    activePane: nextCount - 1,
  };
}

/**
 * 关闭指定窗格；至少保留 1 个窗格。
 */
export function closePane(state: LayoutState, index: number): LayoutState {
  if (state.panes.length <= 1 || index < 0 || index >= state.panes.length) {
    return state;
  }
  const nextPanes = state.panes.filter((_, i) => i !== index);
  const remainingWeights = state.weights.filter((_, i) => i !== index);
  const nextWeights = normalizeWeights(nextPanes.length, remainingWeights);
  const nextActive =
    state.activePane === index
      ? Math.max(0, index - 1)
      : state.activePane > index
        ? state.activePane - 1
        : state.activePane;

  return {
    ...state,
    panes: nextPanes,
    weights: nextWeights,
    activePane: nextActive,
  };
}

/**
 * 切换指定位置的窗格类型；若目标类型已在其他位置打开，则直接聚焦该位置。
 */
export function replacePane(state: LayoutState, index: number, kind: PaneKind): LayoutState {
  if (index < 0 || index >= state.panes.length) return state;
  const existingIndex = state.panes.indexOf(kind);
  if (existingIndex !== -1) {
    return { ...state, activePane: existingIndex };
  }
  const nextPanes = state.panes.map((item, i) => (i === index ? kind : item));
  return {
    ...state,
    panes: nextPanes,
    activePane: index,
  };
}

/**
 * 拖动第 splitterIndex 条分隔条（位于窗格 splitterIndex 与 splitterIndex + 1 之间）。
 * deltaRatio 为相对整个窗格区宽度的比例增量（向右为正、向左为负）。
 */
export function resizeAdjacentPanes(
  state: LayoutState,
  splitterIndex: number,
  deltaRatio: number,
): LayoutState {
  if (
    splitterIndex < 0 ||
    splitterIndex >= state.panes.length - 1 ||
    !Number.isFinite(deltaRatio) ||
    deltaRatio === 0
  ) {
    return state;
  }

  const left = state.weights[splitterIndex];
  const right = state.weights[splitterIndex + 1];
  const pairSum = left + right;
  const minBound = Math.min(MIN_PANE_WEIGHT, pairSum / 2);

  const nextLeft = Math.min(pairSum - minBound, Math.max(minBound, left + deltaRatio));
  const nextRight = pairSum - nextLeft;

  const nextWeights = state.weights.slice();
  nextWeights[splitterIndex] = Number(nextLeft.toFixed(4));
  nextWeights[splitterIndex + 1] = Number(nextRight.toFixed(4));

  return {
    ...state,
    weights: nextWeights,
  };
}

export function focusPaneByIndex(state: LayoutState, index: number): LayoutState {
  if (index < 0 || index >= state.panes.length || index === state.activePane) {
    return state;
  }
  return { ...state, activePane: index };
}

export function focusAdjacentPane(state: LayoutState, step: 1 | -1): LayoutState {
  if (state.panes.length <= 1) return state;
  const next = (state.activePane + step + state.panes.length) % state.panes.length;
  return { ...state, activePane: next };
}

export function setDrawer(state: LayoutState, open: boolean, tab?: DrawerTab): LayoutState {
  return {
    ...state,
    drawerOpen: open,
    drawerTab: tab ?? state.drawerTab,
  };
}

export function availablePaneKinds(state: LayoutState): PaneKind[] {
  return ALL_PANE_KINDS.filter((kind) => !state.panes.includes(kind));
}
