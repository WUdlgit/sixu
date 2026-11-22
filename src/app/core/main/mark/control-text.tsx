import { TooltipButton } from "@/components/tooltip-button"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useTranslations } from 'next-intl'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import { Textarea } from "@/components/ui/textarea"
import { insertMark } from "@/db/marks"
import useTagStore from "@/stores/tag"
import { CopySlash } from "lucide-react"
import { useEffect, useState, useCallback, useRef, type ReactElement, type KeyboardEvent } from "react"
import emitter from "@/lib/emitter"
import { useIsMobile } from '@/hooks/use-mobile'
import { isMobileDevice as checkIsMobileDevice } from '@/lib/check'
import { hasText, readText } from 'tauri-plugin-clipboard-api'
import { Store } from '@tauri-apps/plugin-store'
import { toast } from '@/hooks/use-toast'
import { RecordSaveTarget } from './record-save-target'
import { useRecordCompletion } from './use-record-completion'
import useSettingStore from '@/stores/setting'
import { getRecordSaveTagIdFromTags } from '@/lib/record-save-target'

export function ControlText({ trigger, onSaved }: { trigger?: ReactElement; onSaved?: (markId: number) => Promise<void> } = {}) {
  const listenForShortcuts = !trigger
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('')
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [creatingTag, setCreatingTag] = useState(false)
  const [autoReadClipboard, setAutoReadClipboard] = useState(true)
  const isMobile = useIsMobile() || checkIsMobileDevice()
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null)
  const completeRecord = useRecordCompletion()

  const { currentTagId, tags, fetchTags, initTags } = useTagStore()
  const [selectedTagId, setSelectedTagId] = useState<number>(currentTagId)

  // 初始化时从 store 读取设置
  useEffect(() => {
    async function loadSetting() {
      try {
        const store = await Store.load('store.json')
        const savedValue = await store.get<boolean>('autoReadClipboard')
        if (savedValue !== null && savedValue !== undefined) {
          setAutoReadClipboard(savedValue)
        }
      } catch {
        // 忽略加载错误
      }
    }
    loadSetting()
  }, [])

  // 保存设置到 store
  const handleAutoReadChange = useCallback(async (checked: boolean) => {
    setAutoReadClipboard(checked)
    try {
      const store = await Store.load('store.json')
      await store.set('autoReadClipboard', checked)
      // 如果勾选了 checkbox，立即读取剪贴板
      if (checked) {
        try {
          const hasTextRes = await hasText()
          if (hasTextRes) {
            const clipboardText = await readText()
            if (clipboardText) {
              setText(clipboardText)
            }
          }
        } catch {
          // 忽略剪贴板读取错误
        }
      }
    } catch {
      // 忽略保存错误
    }
  }, [])

  // 检查剪贴板中的文本
  const checkClipboard = useCallback(async () => {
    // 只有启用自动读取时才检查剪贴板
    if (!autoReadClipboard) {
      return
    }

    try {
      const hasTextRes = await hasText()
      if (hasTextRes) {
        const clipboardText = await readText()
        if (clipboardText) {
          setText(clipboardText)
        }
      }
    } catch {
      // 忽略剪贴板读取错误
    }
  }, [autoReadClipboard])

  async function handleSuccess() {
    if (creatingTag || savingRef.current) return
    const resetText = text.trim()

    if (!resetText) {
      toast({
        title: t('common.warning'),
        description: t('record.mark.text.description'),
        variant: 'destructive',
      })
      return
    }

    savingRef.current = true
    setSaving(true)
    try {
      const store = await Store.load('store.json')
      await store.set('currentTagId', selectedTagId)
      await store.save()

      const result = await insertMark({ tagId: selectedTagId, type: 'text', desc: resetText, content: resetText })
      const markId = Number(result.lastInsertId || 0) || null

      setText('')
      setOpen(false)
      if (onSaved) {
        try {
          if (!markId) throw new Error('Missing saved material')
          await onSaved(markId)
        } catch {
          toast({ title: '材料已保存到素材库，未能加入项目共享素材。', description: '可以从项目共享素材中重新关联。', variant: 'destructive' })
        }
      }
      await completeRecord({
        background: Boolean(onSaved),
        markId,
        tagId: selectedTagId,
        typeLabel: t('record.mark.type.text'),
      })

    } catch (error) {
      console.error('Failed to save text record:', error)
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('common.error'),
        variant: 'destructive',
      })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  function saveWithKeyboard(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
    event.preventDefault()
    void handleSuccess()
  }

  const handleOpen = useCallback(async (payload?: { prefillText?: string }) => {
    setOpen(true)
    if (payload?.prefillText) setText(payload.prefillText)
    else await checkClipboard()
  }, [checkClipboard])

  const handleOpenChange = useCallback(async (open: boolean) => {
    if (savingRef.current) return
    setOpen(open)
    if (open) {
      await checkClipboard()
    }
  }, [checkClipboard])

  useEffect(() => {
    if (!open) {
      setCreatingTag(false)
      return
    }

    let cancelled = false
    const prepareTags = async () => {
      await initTags()
      await fetchTags()
      if (!cancelled) {
        const tagState = useTagStore.getState()
        const settingState = useSettingStore.getState()
        setSelectedTagId(getRecordSaveTagIdFromTags({
          mode: settingState.recordSaveTargetMode,
          currentTagId: tagState.currentTagId,
          lastTagId: settingState.lastRecordTagId,
          fixedTagId: settingState.fixedRecordTagId,
          tagIds: tagState.tags.map((tag) => tag.id),
        }))
      }
    }

    void prepareTags()
    return () => {
      cancelled = true
    }
  }, [fetchTags, initTags, open])

  useEffect(() => {
    if (!open || isMobile) return

    const focusTimer = window.setTimeout(() => {
      textAreaRef.current?.focus()
    }, 50)

    return () => window.clearTimeout(focusTimer)
  }, [isMobile, open])

  const handleDrawerAnimationEnd = useCallback((drawerOpen: boolean) => {
    if (!drawerOpen) return

    textAreaRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!listenForShortcuts) return
    const handleShortcutOpen = () => {
      void handleOpen()
    }

    emitter.on('quickRecordTextHandler', handleOpen)
    emitter.on('toolbar-shortcut-text', handleShortcutOpen)
    return () => {
      emitter.off('quickRecordTextHandler', handleOpen)
      emitter.off('toolbar-shortcut-text', handleShortcutOpen)
    }
  }, [handleOpen, listenForShortcuts])

  return (
    <>
      {isMobile ? (
        <Drawer open={open} onOpenChange={handleOpenChange} onAnimationEnd={handleDrawerAnimationEnd}>
          <DrawerTrigger asChild>
            {trigger ?? <TooltipButton icon={<CopySlash />} tooltipText={t('record.mark.type.text')} />}
          </DrawerTrigger>
          <DrawerContent onEscapeKeyDown={event => { if (creatingTag) event.preventDefault() }}>
            <DrawerHeader>
              <DrawerTitle>{t('record.mark.text.title')}</DrawerTitle>
              <DrawerDescription>
                {t('record.mark.text.description')}
              </DrawerDescription>
            </DrawerHeader>
            <div className="space-y-4 px-4">
              <RecordSaveTarget
                mobile
                selectedTagId={selectedTagId}
                tags={tags}
                onTagChange={setSelectedTagId}
                onCreatingChange={setCreatingTag}
              />
              <Textarea
                ref={textAreaRef}
                id="username"
                rows={10}
                maxRows={24}
                value={text}
                disabled={saving}
                onKeyDown={saveWithKeyboard}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            <DrawerFooter className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="auto-read-clipboard-mobile"
                  checked={autoReadClipboard}
                  onCheckedChange={(checked) => handleAutoReadChange(checked === true)}
                />
                <Label
                  htmlFor="auto-read-clipboard-mobile"
                  className="text-sm cursor-pointer"
                >
                  {t('record.mark.text.autoReadClipboard')}
                </Label>
              </div>
              <div className="flex items-center gap-4">
                <p className="text-sm text-zinc-500">{t('record.mark.text.characterCount', { count: text.length })}</p>
                <Button type="submit" aria-keyshortcuts="Control+Enter Meta+Enter" disabled={creatingTag || saving || !text.trim()} onClick={handleSuccess}>{t('record.mark.text.save')}</Button>
              </div>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>
      ) : (
        <Dialog open={open} onOpenChange={handleOpenChange}>
          <DialogTrigger asChild>
            {trigger ?? <TooltipButton icon={<CopySlash />} tooltipText={t('record.mark.type.text')} />}
          </DialogTrigger>
          <DialogContent onEscapeKeyDown={event => { if (creatingTag) event.preventDefault() }} className="min-w-full md:min-w-[650px]">
            <DialogHeader>
              <DialogTitle>{t('record.mark.text.title')}</DialogTitle>
              <DialogDescription>
                {t('record.mark.text.description')}
              </DialogDescription>
            </DialogHeader>
            <RecordSaveTarget
              selectedTagId={selectedTagId}
              tags={tags}
              onTagChange={setSelectedTagId}
              onCreatingChange={setCreatingTag}
            />
            <Textarea
              ref={textAreaRef}
              id="username"
              rows={10}
              maxRows={30}
              value={text}
                disabled={saving}
                onKeyDown={saveWithKeyboard}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
            <DialogFooter className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="auto-read-clipboard"
                  checked={autoReadClipboard}
                  onCheckedChange={(checked) => handleAutoReadChange(checked === true)}
                />
                <Label
                  htmlFor="auto-read-clipboard"
                  className="text-sm cursor-pointer"
                >
                  {t('record.mark.text.autoReadClipboard')}
                </Label>
              </div>
              <div className="flex items-center gap-4">
                <p className="text-sm text-zinc-500">{t('record.mark.text.characterCount', { count: text.length })}</p>
                <Button type="submit" aria-keyshortcuts="Control+Enter Meta+Enter" disabled={creatingTag || saving || !text.trim()} onClick={handleSuccess}>{t('record.mark.text.save')}</Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
