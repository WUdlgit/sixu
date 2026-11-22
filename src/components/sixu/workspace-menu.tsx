'use client'

import { MoreHorizontal, Settings, Bot, Cloud, ArchiveRestore, FolderOpen, Type } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useSettingsDialogStore } from '@/stores/settings-dialog'
import useSettingStore from '@/stores/setting'
import { useWorkspaceDisplayName } from '@/hooks/use-workspace-display-name'

import { FileFooter } from '@/app/core/main/file/file-footer'
import { UnifiedSyncStatus } from '@/app/core/main/unified-sync-status'

/** One permanent home for settings, independent of the current document. */
export function WorkspaceMenu() {
  const openSettings = useSettingsDialogStore(state => state.openSettings)
  const workspacePath = useSettingStore(state => state.workspacePath)
  const displayName = useWorkspaceDisplayName()
  return <>
    <div className="sixu-workspace-status-strip">
      <div className="sixu-workspace-switch"><FileFooter /></div>
      <div className="sixu-workspace-sync"><UnifiedSyncStatus /></div>
    </div>
    <DropdownMenu>
    <DropdownMenuTrigger asChild><button className="sixu-workspace-menu" aria-label="我的工作区：打开设置菜单">
      <span className="sixu-workspace-avatar" aria-hidden="true">思</span><span className="sixu-workspace-menu-label"><strong>我的工作区</strong><small>{displayName(workspacePath,'默认工作区')}</small></span><MoreHorizontal />
    </button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" side="top" sideOffset={10} className="w-60">
      <DropdownMenuLabel>我的工作区</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => openSettings('ai')}><Bot />模型与 AI 服务</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => openSettings('file')}><FolderOpen />工作区管理</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => openSettings('sync')}><Cloud />同步设置</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => openSettings('backup')}><ArchiveRestore />备份与恢复</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => openSettings('editor')}><Type />编辑与排版</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => openSettings('general')}><Settings />全部设置与外观</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  </>
}
