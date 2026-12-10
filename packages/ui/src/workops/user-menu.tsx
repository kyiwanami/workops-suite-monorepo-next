'use client';

import { cn } from '@workops/ui/lib/utils';
import { Avatar, AvatarFallback } from '@workops/ui/components/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@workops/ui/components/dropdown-menu';
import { useTheme } from 'next-themes';
import { useState } from 'react';
import { AiConnect } from './ai-connect';
import { useNavItems } from './app-nav';

// アバターから開くユーザーメニューです。利用者と所属・ロールの表示、狭い画面でのアプリの切替、AI と連携のダイアログ、テーマの切替、ログアウトを置きます。
export function UserMenu({
  email,
  affiliation,
  apps,
  currentAppId,
  adminUrl,
  gatewayUrl,
}: {
  email: string | undefined;
  affiliation: string | null;
  apps: { appId: string; name: string; urlDomain: string }[];
  currentAppId: string;
  adminUrl: string | null;
  gatewayUrl: string;
}) {
  const { theme, setTheme } = useTheme();
  const items = useNavItems(apps, currentAppId, adminUrl);
  const [open, setOpen] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="ml-auto rounded-full transition-shadow duration-150 ease-out hover:ring-2 hover:ring-input md:ml-0">
          <Avatar>
            <AvatarFallback>{email?.charAt(0).toUpperCase()}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        {/* 幅はアバターではなく、メールと項目の長さに合わせます。 */}
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            <strong className="block text-sm text-popover-foreground">{email}</strong>
            {affiliation}
          </DropdownMenuLabel>
          <DropdownMenuGroup className="md:hidden">
            <DropdownMenuSeparator />
            {items.map((item) => (
              <DropdownMenuItem key={item.key} asChild className={cn('min-h-11 font-bold', item.current && 'text-primary')}>
                <a href={item.href}>{item.name}</a>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setOpen(true)}>AI と連携</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={theme ?? 'system'} onValueChange={setTheme}>
            <DropdownMenuRadioItem value="light">ライト</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">ダーク</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">OS の設定に合わせる</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            {/* ログアウトは Route Handler へ画面ごと移る。Link は先読みでログアウトしてしまう */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/api/auth/sign-out">ログアウト</a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AiConnect url={gatewayUrl} open={open} onOpenChange={setOpen} />
    </>
  );
}
