'use client';

import { cn } from '@workops/ui/lib/utils';
import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';

// 管理の画面の一覧です。segment は管理の枠の1段下の区切りです。
const tabs = [
  { segment: 'users', name: 'ユーザー' },
  { segment: 'departments', name: '部署' },
  { segment: 'apps', name: 'アプリ・ページ' },
];

// 管理の画面を切り替えるタブです。表示中の画面は primary の文字と下線で示します。
export function AdminTabs() {
  const segment = useSelectedLayoutSegment();
  return (
    <nav className="flex flex-wrap gap-1 border-b">
      {tabs.map((tab) => (
        <Link
          key={tab.segment}
          href={`/admin/${tab.segment}`}
          className={cn(
            '-mb-px border-b-2 px-3 py-2 text-sm font-bold whitespace-nowrap no-underline transition-colors duration-150 ease-out',
            segment === tab.segment
              ? 'border-primary text-primary hover:text-primary/80'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {tab.name}
        </Link>
      ))}
    </nav>
  );
}
