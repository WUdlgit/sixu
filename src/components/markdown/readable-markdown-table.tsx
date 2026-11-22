'use client'

import { useRef, useState, type ComponentProps } from 'react'
import { useLocale } from 'next-intl'
import { isTauri } from '@tauri-apps/api/core'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { Copy, Expand, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { markdownTableFromRows } from '@/lib/markdown-table'
import { cn } from '@/lib/utils'
import './readable-markdown-table.css'

type ReadableMarkdownTableProps = ComponentProps<'table'> & { node?: unknown }

/** Owns table reading and copying so callers only supply semantic table children. */
export function ReadableMarkdownTable({ children, className, node, ...props }: ReadableMarkdownTableProps) {
  void node
  const tableRef = useRef<HTMLTableElement>(null)
  const [message, setMessage] = useState('')
  const [readingFontSize, setReadingFontSize] = useState<string>()
  const chinese = useLocale().startsWith('zh')
  const labels = chinese ? {
    title: '表格阅读', expand: '展开表格', copy: '复制表格', close: '关闭表格',
    hint: '宽表格可左右滚动；复制为 Markdown 格式。', copied: '表格已复制', failed: '复制失败，请重试或选中表格手动复制。',
  } : {
    title: 'Read table', expand: 'Expand table', copy: 'Copy table', close: 'Close table',
    hint: 'Scroll horizontally to read wide tables. Copies as Markdown.', copied: 'Table copied', failed: 'Could not copy. Retry or select the table to copy manually.',
  }

  async function copyTable() {
    try {
      if (!tableRef.current) return
      const rows = Array.from(tableRef.current.rows, row => Array.from(row.cells, cell => cell.innerText))
      const text = markdownTableFromRows(rows)
      if (isTauri()) await writeText(text)
      else await navigator.clipboard.writeText(text)
      setMessage(labels.copied)
    } catch {
      setMessage(labels.failed)
    }
  }

  const copyButton = <Button size="sm" variant="ghost" onClick={() => void copyTable()}><Copy className="size-3.5" />{labels.copy}</Button>
  return <Dialog onOpenChange={open => {
    if (open && tableRef.current) setReadingFontSize(window.getComputedStyle(tableRef.current).fontSize)
  }}>
    <div className="readable-markdown-table my-4 min-w-0 max-w-full overflow-hidden rounded-lg border" data-streamdown="table-wrapper">
      <div className="flex flex-wrap items-center justify-end gap-1 border-b bg-muted/30 px-2 py-1">
        {copyButton}
        <DialogTrigger asChild><Button size="sm" variant="ghost"><Expand className="size-3.5" />{labels.expand}</Button></DialogTrigger>
      </div>
      <div tabIndex={0} role="region" aria-label={labels.title} className="overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]">
        <table {...props} ref={tableRef} className={cn('w-full border-collapse', className)} data-streamdown="table">{children}</table>
      </div>
      {message && <p role="status" className="px-3 py-1 text-xs text-muted-foreground">{message}</p>}
    </div>
    <DialogContent showCloseButton={false} style={{ fontSize: readingFontSize }} className="streamdown-document flex max-h-[90dvh] w-[calc(100%-2rem)] min-w-0 flex-col sm:w-[calc(100%-3rem)] sm:min-w-0 sm:max-w-[90rem]">
      <DialogHeader>
        <div className="flex items-center justify-between gap-3">
          <DialogTitle>{labels.title}</DialogTitle>
          <div className="flex items-center gap-1">{copyButton}<DialogClose asChild><Button size="icon-sm" variant="ghost" aria-label={labels.close}><X className="size-4" /></Button></DialogClose></div>
        </div>
        <DialogDescription>{labels.hint}</DialogDescription>
      </DialogHeader>
      <div tabIndex={0} role="region" aria-label={labels.title} className="readable-markdown-table min-h-0 overflow-auto overscroll-contain rounded-md border focus-visible:outline-2 focus-visible:outline-ring">
        <table {...props} className={cn('w-full border-collapse', className)} data-streamdown="table">{children}</table>
      </div>
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
    </DialogContent>
  </Dialog>
}
