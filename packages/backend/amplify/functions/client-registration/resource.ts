import { defineFunction } from '@aws-amplify/backend';

// 動的クライアント登録で登録された MCP クライアントに、Gateway を呼ぶスコープを足す関数です。
// ユーザープールと同じスタックに置き、ログは90日残します。
export const clientRegistration = defineFunction({
  name: 'client-registration',
  runtime: 24,
  resourceGroupName: 'auth',
  logging: { retention: '3 months' },
});
