import { env } from '$amplify/env/pre-token-generation';
import { createDatabase } from '@workops/domain/database';
import { getMembership } from '@workops/domain/membership';
import type { PreTokenGenerationV2TriggerHandler } from 'aws-lambda';

// 共有のAuroraへの接続です。呼び出しのたびに作らず、Lambdaの実行環境の中で使い回します。
const db = createDatabase({
  region: env.AWS_REGION,
  database: env.DATABASE_NAME,
  secretArn: env.SECRET_ARN,
  resourceArn: env.CLUSTER_ARN,
});

// アクセストークンに、ロールと全体管理者区分を入れます。AIの機能は、この値でツールを使えるかを決めます。所属がない利用者には入れません。
// 利用者がログインするクライアントは、すべて Gateway のスコープを許されています。
// スコープを求めずに登録したクライアント（Microsoft 365 Copilot）には Cognito が openid だけを入れるため、Gateway の2つのスコープを足します。
// Gateway の読み取りのスコープを求めた要求には足しません。Harness の交換は読み取りのスコープだけを求めるため、書込みのスコープは入りません。
export const handler: PreTokenGenerationV2TriggerHandler = async (event) => {
  const membership = await getMembership(db, event.request.userAttributes.sub);
  const addScope = event.request.scopes?.includes(env.GATEWAY_SCOPE) !== true;
  event.response.claimsAndScopeOverrideDetails = {
    accessTokenGeneration: {
      ...(membership === null ? {} : { claimsToAddOrOverride: { app_role: membership.role, app_admin: String(membership.isAdmin) } }),
      ...(addScope ? { scopesToAdd: [env.GATEWAY_SCOPE, env.GATEWAY_WRITE_SCOPE] } : {}),
    },
  };
  return event;
};
