import { TooltipButton } from "@/components/tooltip-button"
import { Chat } from "@/db/chats"
import { insertMark } from "@/db/marks"
import useChatStore from "@/stores/chat"
import useMarkStore from "@/stores/mark"
import useTagStore from "@/stores/tag"
import { CheckCircle, Highlighter } from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "@/hooks/use-toast"
import { useTranslations } from 'next-intl';

export function MarkText({chat}: {chat: Chat}) {

  const { currentTagId, fetchTags, getCurrentTag } = useTagStore()
  const { fetchMarks, marks } = useMarkStore()
  const { updateInsert, chats } = useChatStore()
  const running = useRef(false)
  const [saving, setSaving] = useState(false)
  const t = useTranslations('record.queue')
  const currentIndex = chats.findIndex(item => item.id === chat.id)
  const previous = currentIndex > 0 ? chats[currentIndex - 1] : undefined
  const text = `\n${previous?.content ?? ''}\n${chat.content ?? ''}\n`
  // Older captures removed apostrophes before insertion. Recognize those rows too.
  const legacy = text.replace(/'/g, '')
  const isRecorded = marks.some(mark => mark.type === 'text' && (mark.content === text || mark.content === legacy))

  async function handleSuccess() {
    if (running.current || isRecorded || !chat.content?.trim()) return
    running.current = true
    setSaving(true)
    let saved = false
    try {
      await insertMark({ tagId: currentTagId, type: 'text', desc: text, content: text })
      saved = true
      await updateInsert(chat.id)
      await fetchMarks()
      await fetchTags()
      getCurrentTag()
    } catch {
      toast({ title: saved ? '素材已保存，列表暂时未刷新。' : '素材保存失败，请重试。', variant: 'destructive' })
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  return (
    isRecorded ?
      <TooltipButton icon={<CheckCircle />} tooltipText={t('recorded')} variant="ghost" size="icon-xs" buttonClassName="[&_svg:not([class*='size-'])]:size-3.5" disabled/> :
      <TooltipButton icon={<Highlighter />} tooltipText={t('record')} variant="ghost" size="icon-xs" buttonClassName="[&_svg:not([class*='size-'])]:size-3.5" disabled={saving} onClick={handleSuccess}/>
  )
}
