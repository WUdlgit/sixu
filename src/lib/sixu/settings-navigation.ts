import type { SettingSection } from '@/stores/settings-dialog'

/** Keep specialist settings reachable without making them the default navigation. */
const everydaySections: ReadonlySet<SettingSection> = new Set([
  'general', 'editor', 'ai', 'file', 'sync', 'backup', 'shortcuts', 'about',
])

export function isAdvancedSettingSection(section: SettingSection): boolean {
  return !everydaySections.has(section)
}
