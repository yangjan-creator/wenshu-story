import Link from 'next/link';

// 專案內頁籤導航（隨 Plan 增頁：設定庫→章節→時間線→伏筆…）
export default function ProjectTabs({ projectId, active }: { projectId: string; active: 'cards' | 'structure' | 'foreshadows' | 'read' }) {
  const tabs = [
    { key: 'cards', label: '設定庫', href: `/projects/${projectId}/cards` },
    { key: 'structure', label: '章節', href: `/projects/${projectId}/structure` },
    { key: 'foreshadows', label: '伏筆', href: `/projects/${projectId}/foreshadows` },
    { key: 'read', label: '閱讀', href: `/projects/${projectId}/read` },
  ];
  return (
    <nav className="flex gap-1.5 mt-3">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className="px-4 py-1.5 rounded-[var(--r-sm)] text-sm font-bold"
          style={
            active === t.key
              ? { background: 'var(--verd)', color: 'var(--bg)' }
              : { background: 'var(--wash)', color: 'var(--muted)' }
          }
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
