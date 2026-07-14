import Link from 'next/link';
import { getServerT } from '@/lib/i18n/server';

// 專案內頁籤導航（隨 Plan 增頁：設定庫→章節→時間線→伏筆…）
export default async function ProjectTabs({ projectId, active }: { projectId: string; active: 'cards' | 'structure' | 'foreshadows' | 'read' }) {
  const { t } = await getServerT();
  const tabs = [
    { key: 'cards', label: t('tabs.cards'), href: `/projects/${projectId}/cards` },
    { key: 'structure', label: t('tabs.structure'), href: `/projects/${projectId}/structure` },
    { key: 'foreshadows', label: t('tabs.foreshadows'), href: `/projects/${projectId}/foreshadows` },
    { key: 'read', label: t('tabs.read'), href: `/projects/${projectId}/read` },
  ];
  return (
    <nav className="flex gap-1.5 mt-3">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          className="px-4 py-1.5 rounded-[var(--r-sm)] text-sm font-bold"
          style={
            active === tab.key
              ? { background: 'var(--verd)', color: 'var(--bg)' }
              : { background: 'var(--wash)', color: 'var(--muted)' }
          }
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
