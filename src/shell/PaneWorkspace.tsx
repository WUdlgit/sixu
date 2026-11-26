/**
 * 大圆角浮岛多窗格容器（1～3 个窗格）：
 * 每个窗格为独立圆角哑光浮岛，彼此以柔和间距分隔条衔接；
 * 顶栏无底部分割线，与正文/辅助窗格浑然一体。
 */

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ALL_PANE_KINDS,
  MAX_PANES,
  PANE_META,
  availablePaneKinds,
  type LayoutState,
  type PaneKind,
} from "../layout/model";
import { CloseIcon, PlusIcon } from "./Icons";
import { PopoverMenu } from "./PopoverMenu";

export interface PaneChrome {
  switcher: ReactNode;
  actions: ReactNode;
}

interface PaneWorkspaceProps {
  layout: LayoutState;
  paneRefs: React.MutableRefObject<Array<HTMLElement | null>>;
  leadingControl?: ReactNode;
  renderPaneContent: (kind: PaneKind, chrome: PaneChrome) => ReactNode;
  onFocusPane: (index: number) => void;
  onAddPane: (kind: PaneKind) => void;
  onClosePane: (index: number) => void;
  onReplacePane: (index: number, kind: PaneKind) => void;
  onResizePanes: (splitterIndex: number, deltaRatio: number) => void;
}

export function PaneWorkspace({
  layout,
  paneRefs,
  leadingControl,
  renderPaneContent,
  onFocusPane,
  onAddPane,
  onClosePane,
  onReplacePane,
  onResizePanes,
}: PaneWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [menuPaneIndex, setMenuPaneIndex] = useState<number | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const dragState = useRef<{ splitterIndex: number; lastX: number } | null>(null);

  useEffect(() => {
    if (menuPaneIndex === null) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".pane-add-wrap")) {
        setMenuPaneIndex(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuPaneIndex(null);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuPaneIndex]);

  function startDrag(splitterIndex: number, event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragState.current = { splitterIndex, lastX: event.clientX };
    setDraggingIndex(splitterIndex);
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    const active = dragState.current;
    const container = containerRef.current;
    if (!active || !container) return;
    const width = container.getBoundingClientRect().width;
    if (width <= 0) return;
    const deltaX = event.clientX - active.lastX;
    if (deltaX === 0) return;
    active.lastX = event.clientX;
    onResizePanes(active.splitterIndex, deltaX / width);
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragState.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragState.current = null;
    setDraggingIndex(null);
  }

  function handleSplitterKeyDown(splitterIndex: number, event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onResizePanes(splitterIndex, -0.04);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onResizePanes(splitterIndex, 0.04);
    }
  }

  const addableKinds = availablePaneKinds(layout);
  const canAdd = layout.panes.length < MAX_PANES && addableKinds.length > 0;

  return (
    <div
      ref={containerRef}
      className="pane-workspace stage-enter"
      data-pane-count={layout.panes.length}
      data-dragging={draggingIndex !== null ? "true" : undefined}
      aria-label="多窗格工作区"
    >
      {layout.panes.map((kind, index) => {
        const meta = PANE_META[kind];
        const weight = layout.weights[index] ?? 1 / layout.panes.length;
        const isActive = layout.activePane === index;
        const isMergedHeader = kind === "editor";

        const switcher = (
          <div className="pane-switcher-group">
            {index === 0 && leadingControl}
            <PopoverMenu
              label={meta.label}
              ariaLabel={`窗格 ${index + 1} 类型`}
              title={`切换窗格类型（快捷键 Alt+${index + 1}）`}
              triggerClassName="pane-kind-trigger"
              items={ALL_PANE_KINDS.map((optionKind) => {
                const inUse = optionKind !== kind && layout.panes.includes(optionKind);
                return {
                  value: optionKind,
                  label: PANE_META[optionKind].label,
                  meta: inUse ? "已打开" : undefined,
                  selected: optionKind === kind,
                };
              })}
              onSelect={(next) => onReplacePane(index, next as PaneKind)}
            />
          </div>
        );

        const actions = (
          <div className="pane-header-actions">
            {canAdd && (
              <div className="pane-add-wrap">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="添加并排窗格"
                  aria-expanded={menuPaneIndex === index}
                  title="添加并排窗格（最多 3 个）"
                  onClick={() =>
                    setMenuPaneIndex((current) => (current === index ? null : index))
                  }
                >
                  <PlusIcon />
                </button>

                {menuPaneIndex === index && (
                  <div className="pane-add-menu" role="menu" aria-label="选择要添加的窗格">
                    {addableKinds.map((candidate) => (
                      <button
                        key={candidate}
                        type="button"
                        role="menuitem"
                        className="pane-add-item"
                        onClick={() => {
                          setMenuPaneIndex(null);
                          onAddPane(candidate);
                        }}
                      >
                        + {PANE_META[candidate].label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {layout.panes.length > 1 && (
              <button
                type="button"
                className="icon-btn"
                aria-label={`关闭${meta.label}窗格`}
                title={`关闭${meta.label}窗格`}
                onClick={() => onClosePane(index)}
              >
                <CloseIcon />
              </button>
            )}
          </div>
        );

        return (
          <Fragment key={kind}>
            <section
              ref={(el) => {
                paneRefs.current[index] = el;
              }}
              className="pane"
              style={{ flex: `${weight} 1 0%` }}
              data-pane-kind={kind}
              data-active={isActive}
              tabIndex={-1}
              aria-label={`${meta.label}窗格`}
              onFocusCapture={() => onFocusPane(index)}
              onPointerDown={() => onFocusPane(index)}
            >
              {!isMergedHeader && (
                <header className="pane-header">
                  <div className="pane-header-left">{switcher}</div>
                  {actions}
                </header>
              )}

              <div className="pane-body">
                {renderPaneContent(kind, { switcher, actions })}
              </div>
            </section>

            {index < layout.panes.length - 1 && (
              <div
                role="separator"
                tabIndex={0}
                className="pane-splitter"
                data-dragging={draggingIndex === index}
                aria-orientation="vertical"
                aria-label={`调整窗格 ${index + 1} 与窗格 ${index + 2} 宽度`}
                aria-valuemin={20}
                aria-valuemax={80}
                aria-valuenow={Math.round(weight * 100)}
                onPointerDown={(event) => startDrag(index, event)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onKeyDown={(event) => handleSplitterKeyDown(index, event)}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
