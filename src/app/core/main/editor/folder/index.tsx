'use client'

import { useMemo } from 'react'
import useArticleStore from '@/stores/article'
import { computedParentPath } from '@/lib/path'
import { FolderStatsView } from './folder-stats'

interface FolderViewProps {
  folderPath: string
}

// Collect all markdown files in the target folder recursively
function collectFiles(tree: ReturnType<typeof useArticleStore.getState>['fileTree'], targetPath: string): string[] {
  const files: string[] = []

  // Helper to collect files from a directory and its subdirectories
  function collectFromDirectory(item: NonNullable<typeof tree[0]>, currentPath: string) {
    if (item.isFile && item.name.endsWith('.md')) {
      files.push(currentPath)
      return
    }

    if (item.isDirectory && item.children) {
      for (const child of item.children) {
        const childPath = currentPath ? `${currentPath}/${child.name}` : child.name
        collectFromDirectory(child as NonNullable<typeof child>, childPath)
      }
    }
  }

  // Find the target folder in the tree
  function findAndCollect(_tree: NonNullable<typeof tree>, _targetPath: string): boolean {
    for (const item of _tree) {
      const itemPath = computedParentPath(item)

      if (item.isDirectory && itemPath === _targetPath) {
        // Found the target folder, collect all files recursively
        if (item.children) {
          for (const child of item.children) {
            const childPath = `${targetPath}/${child.name}`
            collectFromDirectory(child as NonNullable<typeof child>, childPath)
          }
        }
        return true
      }

      // Search in subdirectories
      if (item.children && findAndCollect(item.children as NonNullable<typeof item.children>, _targetPath)) {
        return true
      }
    }
    return false
  }

  if (tree) {
    findAndCollect(tree, targetPath)
  }
  return files
}

export function FolderView({ folderPath }: FolderViewProps) {
  const fileTree = useArticleStore(state => state.fileTree)
  const folderFiles = useMemo(() => collectFiles(fileTree, folderPath), [fileTree, folderPath])
  return <FolderStatsView folderPath={folderPath} folderFiles={folderFiles} />
}
