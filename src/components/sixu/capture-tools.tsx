'use client'

import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import emitter from '@/lib/emitter'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ControlText } from '@/app/core/main/mark/control-text'
import { ControlRecording } from '@/app/core/main/mark/control-recording'
import { ControlScan } from '@/app/core/main/mark/control-scan'
import { ControlImage } from '@/app/core/main/mark/control-image'
import { ControlLink } from '@/app/core/main/mark/control-link'
import { ControlFile } from '@/app/core/main/mark/control-file'
import { ControlTodo } from '@/app/core/main/mark/control-todo'

export function CaptureTools() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const reveal = () => setOpen(true)
    emitter.on('sixu-capture-open', reveal)
    return () => emitter.off('sixu-capture-open', reveal)
  }, [])
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><button type="button" className="sixu-list-create" aria-label="添加素材"><Plus /><span>添加素材</span></button></PopoverTrigger>
    <PopoverContent side="right" align="start" sideOffset={12} forceMount className="sixu-capture-popover data-[state=closed]:hidden">
      <p className="text-xs font-medium px-1 mb-2">文字、链接、图片或文件</p>
      <div className="sixu-capture-buttons"><ControlText /><ControlLink /><ControlImage /><ControlFile /></div>
      <details className="sixu-capture-tools"><summary>更多采集方式</summary><div className="sixu-capture-buttons"><ControlRecording /><ControlScan /><ControlTodo /></div></details>
    </PopoverContent>
  </Popover>
}
