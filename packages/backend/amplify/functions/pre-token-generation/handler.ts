import { env } from '$amplify/env/pre-token-generation';
import { createDatabase } from '@workops/domain/database';
import { getMembership } from '@workops/domain/membership';
import type { Handler, PreTokenGenerationV2TriggerEvent, PreTokenGenerationV3TriggerEvent } from 'aws-lambda';

// 共有のAuroraへの接続です。呼び出しのたびに作らず、Lambdaの実行環境の中で使い回します。
const db = createDatabase({
  region: env.AWS_REGION,
  database: env.DATABASE_NAME,
  secretArn: env.SECRET_ARN,
  resourceArn: env.CLUSTER_ARN,
});

// アクセストークンに、利用者のトークンであることを示す principal_type と、ロールと全体管理者区分を入れます。
// チャットのAPIとHarnessは principal_type で利用者のトークンだけを受け付けます。マシン間の認可のトークンには入れません。
// AIの機能は、ロールと全体管理者区分でツールを使えるかを決めます。所属がない利用者には入れません。
// 利用者がログインするクライアントは、すべて Gateway のスコープを許されています。
// スコープを求めずに登録したクライアント（Microsoft 365 Copilot）には Cognito が openid だけを入れるため、Gateway のスコープを足します。
// マシン間の認可（client credentials）のトークンからは、チャットのスコープを外します。
// BFF 用の交換クライアントは、交換で発行するトークンのためにチャットのスコープを許されています。このクライアントの client credentials のトークンでは、チャットのAPIとHarnessを呼べなくします。
export const handler: Handler<PreTokenGenerationV2TriggerEvent | PreTokenGenerationV3TriggerEvent> = async (event) => {
  if (event.triggerSource === 'TokenGeneration_ClientCredentials') {
    event.response.claimsAndScopeOverrideDetails = { accessTokenGeneration: { scopesToSuppress: [env.CHAT_SCOPE] } };
    return event;
  }
  const membership = await getMembership(db, event.request.userAttributes.sub);
  const addScope = event.request.scopes?.includes(env.GATEWAY_SCOPE) !== true;
  event.response.claimsAndScopeOverrideDetails = {
    accessTokenGeneration: {
      claimsToAddOrOverride: {
        principal_type: 'user',
        ...(membership === null ? {} : { app_role: membership.role, app_admin: String(membership.isAdmin) }),
      },
      ...(addScope ? { scopesToAdd: [env.GATEWAY_SCOPE] } : {}),
    },
  };
  return event;
};
