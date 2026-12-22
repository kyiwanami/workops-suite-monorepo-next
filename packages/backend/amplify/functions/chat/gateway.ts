import { env } from '$amplify/env/chat';
import { CognitoIdentityProviderClient, GetDerivedTokenCommand } from '@aws-sdk/client-cognito-identity-provider';
import { getSecret } from '@aws-lambda-powertools/parameters/secrets';
import { createMCPClient, type MCPClient } from '@ai-sdk/mcp';

const cognito = new CognitoIdentityProviderClient({ region: env.AWS_REGION });

// ユーザーのトークンを、交換用のクライアントのトークンに Cognito で交換します。交換したトークンの client_id に、交換用のクライアントが残ります。
// BFF はユーザーの依頼を中継するだけのため、actor のトークンは添えず、ユーザーになり代わって交換します（Impersonation）。
// 画面はこのクライアントのシークレットを持たないため、Harness と Gateway を直接呼べません。
async function exchangeToken(userToken: string, scopes: string[], resources?: string[]) {
  // 交換用のクライアントのシークレットです。ライブラリが読んだ値を使い回します。
  const secret = await getSecret<{ clientSecret: string }>(env.TOKEN_EXCHANGE_SECRET_ARN, { transform: 'json' });
  const { IssuedToken } = await cognito.send(
    new GetDerivedTokenCommand({
      ClientId: env.TOKEN_EXCHANGE_CLIENT_ID,
      ClientSecret: secret?.clientSecret,
      SubjectToken: userToken,
      SubjectTokenType: 'ACCESS_TOKEN',
      Scopes: scopes,
      Resources: resources,
    }),
  );
  // 交換できなければ失敗
  if (IssuedToken === undefined) {
    throw new Error('トークンを交換できませんでした。');
  }
  return IssuedToken;
}

// Harness を呼ぶトークンです。Harness がこのトークンから Gateway 用のトークンを交換するため、Gateway の読み取りのスコープだけを入れます。
// チャットのスコープを持たないため、このトークンではチャットのAPIを呼べません。
// Cognito は、宛先を付けた交換では宛先のスコープしか発行しないため、宛先を付けません。
export const exchangeForHarness = (userToken: string) => exchangeToken(userToken, [env.GATEWAY_SCOPE]);

// Gateway を直接呼ぶトークンです。宛先（aud）を Gateway の公開の URL にします。ユーザーの承認のあとに書込みのツールを呼ぶため、書込みのスコープを入れます。
// Harness は読み取りのスコープを持つトークンを受け付けるため、読み取りのスコープは入れません。読み取りのツールも、このトークンで呼べます。
export const exchangeForGateway = (userToken: string) => exchangeToken(userToken, [env.GATEWAY_WRITE_SCOPE], [env.GATEWAY_PUBLIC_URL]);

// Gateway のツールの公開名の接頭辞です。Gateway は、ターゲット名と「___」をツール名の前に付けます。
// 書込みのツールは、Gateway のツールと名前が重ならないように、接頭辞を外した名前で Harness に渡します。
const gatewayPrefix = 'workops___';

// 交換したトークンで、利用者として Gateway に接続した MCP のクライアントを返します。呼び出し元が使い終わったら閉じます。
// Gateway は MCP の初期化（initialize）で接続するため、プロトコルの版の問い合わせをしません。
export function connectGateway(token: string) {
  return createMCPClient({
    transport: { type: 'http', url: env.GATEWAY_URL, headers: { Authorization: `Bearer ${token}` }, redirect: 'error' },
    protocolVersionDiscovery: false,
  });
}

// 利用者のロールで呼べる Gateway のツールを、AI SDK のツールにします。表示名と MCP の注釈は AI SDK のツールが持ちます。
// 読み取りのツール（readOnlyHint が true）は Harness が実行するため、その名前も返します。
// それ以外は書込みのツールとして、確認カードを経て AI SDK が実行します。Harness に渡す名前で引けるように、接頭辞を外します。
export async function listGatewayTools(gateway: MCPClient) {
  const definitions = await gateway.listTools();
  const readTools = definitions.tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name);
  const read = new Set(readTools);
  const tools = Object.fromEntries(
    // 読み取りのツールは Gateway の名前のまま、書込みのツールは接頭辞を外す
    Object.entries(gateway.toolsFromDefinitions(definitions)).map(([name, tool]) => [read.has(name) ? name : name.slice(gatewayPrefix.length), tool]),
  );
  return { readTools, tools };
}
