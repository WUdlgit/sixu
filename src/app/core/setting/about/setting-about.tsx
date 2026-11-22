'use client';
import { SettingSection, SettingType } from "../components/setting-base";
import { useTranslations } from 'next-intl';
import type { ReactNode } from "react";

export function SettingAbout({id, icon}: {id: string, icon?: ReactNode}) {
  const t = useTranslations('settings.about');

  return (
    <SettingType id={id} icon={icon} title={t('title')}>
      <div className="flex w-full flex-col gap-6">
        <SettingSection title={t('sections.appInfo.title')} desc={t('sections.appInfo.desc')}>
          <p className="text-sm leading-6">思序 0.1.0 · 个人长文章创作工具。使用独立本地数据目录与自动备份，由本地构建更新。</p>
        </SettingSection>

        <p className="text-xs text-muted-foreground">{t('licenseText')}</p>
      </div>
    </SettingType>
  )
}
