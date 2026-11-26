/**
 * 思序统一动效基础工具（零外部依赖）：
 * - usePrefersReducedMotion：响应式监听系统“减少动态效果”偏好；
 * - usePresence：为条件渲染的浮层/抽屉/浮条提供可打断的入场与退场生命周期；
 * - useSlidingIndicator：为分段控制器/标签栏计算 GPU 合成层滑块位置，自动适配窄屏与内容变化。
 */

import { useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => prefersReducedMotion());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(REDUCED_MOTION_QUERY);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

export type PresenceState = "entering" | "open" | "exiting";

/**
 * 可打断的挂载/卸载生命周期控制：
 * - open=true 时立即挂载，并在下一帧切到 "open"，触发平滑入场；
 * - open=false 时保持挂载 exitMs 毫秒并标记 "exiting"，触发平滑退场；
 * - 退场中途若再次 open=true，立即取消卸载定时器并切回 "open"，自然接上不闪断。
 */
export function usePresence(
  open: boolean,
  exitMs = 150,
): { mounted: boolean; state: PresenceState } {
  const reduced = usePrefersReducedMotion();
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<PresenceState>(open ? "open" : "exiting");

  useEffect(() => {
    if (open) {
      setMounted(true);
      if (reduced) {
        setState("open");
        return;
      }
      setState("entering");
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setState("open");
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }

    if (!mounted) return;
    if (reduced || exitMs <= 0) {
      setMounted(false);
      setState("exiting");
      return;
    }

    setState("exiting");
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs, reduced, mounted]);

  return { mounted, state };
}

export interface SlidingIndicatorResult {
  ready: boolean;
  style: CSSProperties;
}

/**
 * 苹果分段控制器滑块定位：
 * 读取容器内 `[aria-selected="true"]` 按钮的相对坐标与宽度，
 * 输出纯 transform + width 样式，只在布局稳定后开启动画，避免首次挂载飞入。
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeKey: string | number | boolean,
): SlidingIndicatorResult {
  const [rect, setRect] = useState<{ left: number; width: number; animated: boolean } | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = (allowAnimate: boolean) => {
      const activeEl = container.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!activeEl) {
        setRect(null);
        return;
      }
      const left = activeEl.offsetLeft;
      const width = activeEl.offsetWidth;
      if (width <= 0) return;
      setRect((prev) => {
        if (prev && prev.left === left && prev.width === width) {
          return prev;
        }
        return {
          left,
          width,
          animated: allowAnimate && prev !== null,
        };
      });
    };

    measure(true);

    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure(false));
    ro.observe(container);
    const activeEl = container.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeEl) ro.observe(activeEl);
    return () => ro.disconnect();
  }, [containerRef, activeKey]);

  if (!rect) {
    return { ready: false, style: { opacity: 0 } };
  }

  return {
    ready: true,
    style: {
      width: `${rect.width}px`,
      transform: `translate3d(${rect.left}px, 0, 0)`,
      opacity: 1,
      transition: rect.animated ? undefined : "none",
    },
  };
}
