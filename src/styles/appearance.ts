/**
 * 思序外观主题状态管理（精简为纯粹的深色 / 浅色默认模式，localStorage 持久化）。
 */

export type ThemeMode = "dark" | "light";

export interface AppearanceState {
  theme: ThemeMode;
  autosave: boolean;
}

const STORAGE_KEY = "sixu:appearance:v2";
const LEGACY_STORAGE_KEY = "sixu:appearance:v1";
const APPEARANCE_EVENT = "sixu-appearance-changed";

const DEFAULT_APPEARANCE: AppearanceState = {
  theme: "light",
  autosave: true,
};

function isValidTheme(v: unknown): v is ThemeMode {
  return v === "dark" || v === "light";
}

export function loadAppearance(): AppearanceState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceState>;
      return {
        theme: isValidTheme(parsed.theme) ? parsed.theme : DEFAULT_APPEARANCE.theme,
        autosave: typeof parsed.autosave === "boolean" ? parsed.autosave : DEFAULT_APPEARANCE.autosave,
      };
    }
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as Partial<AppearanceState>;
      return {
        theme: DEFAULT_APPEARANCE.theme,
        autosave: typeof parsed.autosave === "boolean" ? parsed.autosave : DEFAULT_APPEARANCE.autosave,
      };
    }
    return DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

let themeTransitionTimer: number | null = null;

export function applyAppearance(state: AppearanceState, animate = false): void {
  const root = document.documentElement;
  const changed = root.dataset.theme && root.dataset.theme !== state.theme;
  if (animate && changed && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    root.dataset.themeTransitioning = "true";
    if (themeTransitionTimer !== null) {
      window.clearTimeout(themeTransitionTimer);
    }
    themeTransitionTimer = window.setTimeout(() => {
      delete root.dataset.themeTransitioning;
      themeTransitionTimer = null;
    }, 240);
  }
  root.dataset.theme = state.theme;
  delete root.dataset.mood;
}

export function saveAppearance(state: AppearanceState): void {
  applyAppearance(state, true);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略受限环境写入失败
  }
  window.dispatchEvent(new CustomEvent<AppearanceState>(APPEARANCE_EVENT, { detail: state }));
}

export function subscribeAppearance(listener: (state: AppearanceState) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<AppearanceState>).detail;
    listener(detail ?? loadAppearance());
  };
  window.addEventListener(APPEARANCE_EVENT, handler);
  return () => window.removeEventListener(APPEARANCE_EVENT, handler);
}
