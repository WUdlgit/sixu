/**
 * 轻量暗色浮层选择菜单（替代原生 <select> 下拉框）：
 * 点击触发按钮后在附近弹出哑光炭黑浮层，支持外部点击与 Escape 关闭。
 */

import { useEffect, useRef, useState } from "react";
import { usePresence } from "../styles/motion";
import { CheckIcon, ChevronDownIcon } from "./Icons";

export interface PopoverMenuItem {
  value: string;
  label: string;
  meta?: string;
  selected?: boolean;
  disabled?: boolean;
}

interface PopoverMenuProps {
  label: string;
  ariaLabel: string;
  items: PopoverMenuItem[];
  onSelect: (value: string) => void;
  align?: "left" | "right";
  triggerClassName?: string;
  itemClassName?: string;
  menuAriaLabel?: string;
  emptyText?: string;
  disabled?: boolean;
  showChevron?: boolean;
  title?: string;
}

export function PopoverMenu({
  label,
  ariaLabel,
  items,
  onSelect,
  align = "left",
  triggerClassName = "ghost-trigger",
  itemClassName = "popover-menu-item",
  menuAriaLabel,
  emptyText = "暂无可选项",
  disabled = false,
  showChevron = true,
  title,
}: PopoverMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const presence = usePresence(open, 150);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="popover-wrap" data-open={open}>
      <button
        type="button"
        className={triggerClassName}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="popover-trigger-label">{label}</span>
        {showChevron && (
          <span className="popover-chevron" aria-hidden="true">
            <ChevronDownIcon />
          </span>
        )}
      </button>

      {presence.mounted && (
        <div
          className="popover-menu"
          data-align={align}
          data-presence={presence.state}
          role="menu"
          aria-label={menuAriaLabel ?? ariaLabel}
        >
          {items.length === 0 ? (
            <div className="popover-menu-empty">{emptyText}</div>
          ) : (
            items.map((item) => (
              <button
                key={item.value}
                type="button"
                role="menuitem"
                className={itemClassName}
                data-selected={item.selected ? "true" : undefined}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  onSelect(item.value);
                }}
              >
                <span className="popover-item-text">{item.label}</span>
                {item.meta && <span className="popover-item-meta">{item.meta}</span>}
                {item.selected && (
                  <span className="popover-item-check" aria-hidden="true">
                    <CheckIcon />
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
