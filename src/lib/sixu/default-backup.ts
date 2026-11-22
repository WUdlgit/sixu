import { documentDir, join } from '@tauri-apps/api/path'
import { Store } from '@tauri-apps/plugin-store'
import {
  DEFAULT_MANAGED_BACKUP_RETENTION,
  loadManagedBackupSettings,
  saveManagedBackupSettings,
  type ManagedBackupSchedule,
} from '@/lib/backup/managed-backup'

const DEFAULT_BACKUP_FOLDER = '思序备份'
const INITIALIZED_KEY = 'sixuDefaultBackupInitialized'
const DEFAULT_SCHEDULE: ManagedBackupSchedule = 'daily'

/**
 * Turn on one automatic local backup on first launch. The backup directory is a
 * normal, user-visible Documents folder, so it survives data-directory changes
 * caused by different launch contexts (for example packaged tool shells).
 *
 * The backup settings themselves belong to `managed-backup`; this module only
 * decides when the first-launch default applies, and never replaces a directory
 * the user already configured.
 */
export async function ensureDefaultLocalBackup(): Promise<void> {
  try {
    const store = await Store.load('store.json')
    if (await store.get<boolean>(INITIALIZED_KEY)) return

    const settings = await loadManagedBackupSettings()
    if (settings.directory.trim() !== '') {
      await markInitialized(store)
      return
    }

    const documents = await documentDir()
    // Resolving the Documents folder can fail transiently. Do not mark the
    // bootstrap as done in that case, otherwise the retry never happens.
    if (!documents) return
    const directory = await join(documents, DEFAULT_BACKUP_FOLDER)
    await saveManagedBackupSettings({
      directory,
      schedule: DEFAULT_SCHEDULE,
      retention: DEFAULT_MANAGED_BACKUP_RETENTION,
    })
    await markInitialized(store)
  } catch (error) {
    console.warn('Failed to enable the default local backup:', error)
  }
}

async function markInitialized(store: Store): Promise<void> {
  await store.set(INITIALIZED_KEY, true)
  await store.save()
}
