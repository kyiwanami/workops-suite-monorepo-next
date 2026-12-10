import { getApps } from '@workops/server/app';
import { gatewayUrl } from '@workops/server/chat';
import { AppHeader } from '@workops/ui/workops/app-header';
import { getEmail, getMembership } from '@/server/user';

// 資産カタログで表示する共通のヘッダーです。アプリの一覧、ログイン中の利用者の所属、外部の AI の接続先の URL を渡します。
export async function Header() {
  const [apps, email, membership] = await Promise.all([getApps(), getEmail(), getMembership()]);
  return <AppHeader apps={apps} currentAppId="asset" email={email} membership={membership} gatewayUrl={gatewayUrl} />;
}
