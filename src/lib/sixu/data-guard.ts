import { invoke } from '@tauri-apps/api/core'
import {
  chooseRecoveryNotice,
  type DataImportOutcome,
  type DataProfileReport,
  type RecoveryNotice,
  type StoreRecoveryNotice,
} from './data-guard-pure'

export type {
  ArticleTreeEntry,
  DataImportFailure,
  DataImportOutcome,
  DataImportResult,
  DataProfileInfo,
  DataProfileKind,
  DataProfileReport,
  RecoveryNotice,
  StoreRecoveryNotice,
} from './data-guard-pure'
export {
  chooseRecoveryNotice,
  countArticleFiles,
  describeDataProfile,
  describeImportResult,
  describeStoreRecovery,
  formatBytes,
  formatProfileTime,
  isImportFailure,
  isLibraryEmpty,
  profileKindLabel,
} from './data-guard-pure'

const RECOVERY_DISMISS_KEY = 'sixu-data-recovery-dismissed-v1'

/**
 * The next recovery notice to show, in the order the user should see it.
 * Whether the library is provably empty is the caller's fact; everything else
 * (which source wins, when to skip the expensive scan, and remembering a
 * dismissal) stays here.
 */
export async function readRecoveryNotice(options: { libraryEmpty: boolean }): Promise<RecoveryNotice | null> {
  const importOutcome = await readDataImportResult()
  if (importOutcome) {
    return chooseRecoveryNotice({ importOutcome, storeRecovery: null, dataProfiles: null })
  }

  const storeRecovery = await readStoreRecovery()
  if (storeRecovery) {
    return chooseRecoveryNotice({ importOutcome: null, storeRecovery, dataProfiles: null })
  }

  if (!options.libraryEmpty || isImportOfferDismissed()) return null
  const report = await scanDataProfiles()
  const profiles = report.candidates.filter(candidate => candidate.path !== report.current)
  return chooseRecoveryNotice({ importOutcome: null, storeRecovery: null, dataProfiles: profiles })
}

/** Clears or remembers exactly the source the notice came from. */
export async function dismissRecoveryNotice(notice: RecoveryNotice): Promise<void> {
  if (notice.kind === 'import-result') {
    await clearDataImportResult()
    return
  }
  if (notice.kind === 'store-recovery') {
    await clearStoreRecovery()
    return
  }
  rememberImportOfferDismissed()
}

/** Queues the import and returns immediately; the copy happens on next start. */
export async function scheduleDataProfileImport(source: string): Promise<void> {
  return invoke('sixu_schedule_data_profile_import', { source })
}

function scanDataProfiles(): Promise<DataProfileReport> {
  return invoke<DataProfileReport>('sixu_scan_data_profiles')
}

function readDataImportResult(): Promise<DataImportOutcome | null> {
  return invoke<DataImportOutcome | null>('sixu_read_import_result')
}

function clearDataImportResult(): Promise<void> {
  return invoke('sixu_clear_import_result')
}

function readStoreRecovery(): Promise<StoreRecoveryNotice | null> {
  return invoke<StoreRecoveryNotice | null>('sixu_read_store_recovery')
}

function clearStoreRecovery(): Promise<void> {
  return invoke('sixu_clear_store_recovery')
}

function isImportOfferDismissed(): boolean {
  try {
    // A blocked localStorage must not hide a genuine recovery offer.
    return typeof window !== 'undefined' && Boolean(window.localStorage.getItem(RECOVERY_DISMISS_KEY))
  } catch {
    return false
  }
}

function rememberImportOfferDismissed(): void {
  try {
    window.localStorage.setItem(RECOVERY_DISMISS_KEY, '1')
  } catch {
    // Dismissed for this session only.
  }
}
