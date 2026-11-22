'use client'

import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import useArticleStore from '@/stores/article'
import { useWorkspaceFileWatcher } from '@/app/core/main/file/use-workspace-file-watcher'

/**
 * 保持工作区文件监听与目录偏好初始化常驻运行，
 * 使按需挂载的文件管理抽屉关闭后仍能感知磁盘文件变动。
 */
export function WorkspaceFileRuntime() {
  useWorkspaceFileWatcher()
  const {
    initCollapsibleList,
    initSortSettings,
    initShowCloudFiles,
    initShowAssetsFolders,
    initSyncStaticAssets,
    initShowKnowledgeBaseStatus,
  } = useArticleStore(useShallow((state) => ({
    initCollapsibleList: state.initCollapsibleList,
    initSortSettings: state.initSortSettings,
    initShowCloudFiles: state.initShowCloudFiles,
    initShowAssetsFolders: state.initShowAssetsFolders,
    initSyncStaticAssets: state.initSyncStaticAssets,
    initShowKnowledgeBaseStatus: state.initShowKnowledgeBaseStatus,
  })))

  useEffect(() => {
    void initCollapsibleList()
    void initSortSettings()
    void initShowCloudFiles()
    void initShowAssetsFolders()
    void initSyncStaticAssets()
    void initShowKnowledgeBaseStatus()
  }, [
    initCollapsibleList,
    initSortSettings,
    initShowCloudFiles,
    initShowAssetsFolders,
    initSyncStaticAssets,
    initShowKnowledgeBaseStatus,
  ])

  return null
}
