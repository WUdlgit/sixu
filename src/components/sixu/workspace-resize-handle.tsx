'use client'

import { useRef, useState } from 'react'

export function WorkspaceResizeHandle({ label, controls, className, size, min, max, reverse = false, onResize, onCommit, onReset }: {
  label: string; controls: string; className: string; size: number; min: number; max: number; reverse?: boolean
  onResize: (width: number) => void; onCommit: () => void; onReset: () => void
}) {
  const drag = useRef<{ x: number; size: number; pointer: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const bounded = (value: number) => Math.round(Math.min(max, Math.max(min, value)))
  return <div role="separator" aria-orientation="vertical" aria-label={label} aria-controls={controls}
    aria-valuenow={Math.round(size)} aria-valuemin={min} aria-valuemax={max} aria-valuetext={`${Math.round(size)} 像素`}
    tabIndex={0} title={`${label}：拖动调节，双击恢复默认；方向键微调`}
    className={`sixu-resize-handle ${className}`} data-dragging={dragging || undefined}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.preventDefault(); event.currentTarget.focus()
      drag.current = { x: event.clientX, size, pointer: event.pointerId }
      event.currentTarget.setPointerCapture(event.pointerId); setDragging(true)
    }}
    onPointerMove={event => {
      const start = drag.current
      if (!start || event.pointerId !== start.pointer) return
      onResize(bounded(start.size + (event.clientX - start.x) * (reverse ? -1 : 1)))
    }}
    onPointerUp={event => {
      if (!drag.current || event.pointerId !== drag.current.pointer) return
      drag.current = null; setDragging(false); onCommit()
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    }}
    onPointerCancel={() => { if (drag.current) onResize(drag.current.size); drag.current = null; setDragging(false) }}
    onLostPointerCapture={() => { if (drag.current) onResize(drag.current.size); drag.current = null; setDragging(false) }}
    onDoubleClick={onReset}
    onKeyDown={event => {
      if (event.key === 'Escape' && drag.current) {
        onResize(drag.current.size); drag.current = null; setDragging(false); return
      }
      const step = event.shiftKey ? 32 : 16
      const direction = reverse ? -1 : 1
      const next = event.key === 'Home' ? min : event.key === 'End' ? max
        : event.key === 'ArrowLeft' ? size - step * direction
          : event.key === 'ArrowRight' ? size + step * direction : null
      if (next === null) return
      event.preventDefault(); onResize(bounded(next)); onCommit()
    }}
  />
}
