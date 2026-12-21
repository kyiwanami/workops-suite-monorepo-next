import assert from 'node:assert';
import { serve } from '@hono/node-server';
import { createMcpHandler, isJSONRPCRequest, OAuthError, OAuthErrorCode, requireBearerAuth } from '@modelcontextprotocol/server';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { isJsonObject } from 'aws-jwt-verify/safe-json-parse';
import { Hono } from 'hono';
import { createServer } from './tools';

// MCP の要求を、要求ごとに作るサーバーで処理します。セッションを持たず、結果は JSON で返します。
const mcp = createMcpHandler(createServer, { responseMode: 'json' });

// Gateway が交換したトークンだけを受け付けます。交換したトークンは、ユーザーを sub に、Gateway 用の交換のクライアントを act に持ちます。
// act のない、Gateway 用の交換のクライアントのマシン間の認可のトークンは断ります。鍵は実行環境の中で使い回します。
// ユーザープールと Gateway 用の交換のクライアントは、Runtime の環境変数から読み、値がなければ起動に失敗します。
const { USER_POOL_ID, GATEWAY_CLIENT_ID } = process.env;
assert(USER_POOL_ID && GATEWAY_CLIENT_ID, 'Cognito の環境変数がありません。');
const verifier = CognitoJwtVerifier.create({
  userPoolId: USER_POOL_ID,
  tokenUse: 'access',
  clientId: GATEWAY_CLIENT_ID,
  customJwtCheck: ({ payload }) => {
    if (!(isJsonObject(payload.act) && payload.act.client_id === GATEWAY_CLIENT_ID)) {
      throw new Error('act を確認できませんでした。');
    }
  },
});
const authenticate = requireBearerAuth({
  verifier: {
    verifyAccessToken: async (token) => {
      const payload = await verifier.verify(token).catch(() => {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'トークンを確認できませんでした。');
      });
      // 交換したトークンはスコープを持ちません。ツールを使えるかは、交換の前に Gateway が判定しています。
      return { token, clientId: payload.client_id, scopes: [], expiresAt: payload.exp, extra: { sub: payload.sub } };
    },
  },
});

// Runtime の決まりに合わせ、`/mcp` で MCP を受け、`GET /ping` で稼働中を返します。
const app = new Hono();
app.get('/ping', (c) => c.json({ status: 'Healthy' }));
app.all('/mcp', async (c) => {
  // Runtime は、作成のときの稼働確認で、トークンを付けずに MCP の ping を送ります。ping はデータを返さないため、トークンなしで答えます。
  const body = c.req.method === 'POST' ? await c.req.raw.clone().json().catch(() => undefined) : undefined;
  if (isJSONRPCRequest(body) && body.method === 'ping') {
    return mcp.fetch(c.req.raw);
  }
  const authInfo = await authenticate(c.req.raw);
  if (authInfo instanceof Response) {
    return authInfo;
  }
  return mcp.fetch(c.req.raw, { authInfo });
});
serve({ fetch: app.fetch, hostname: '0.0.0.0', port: 8000 });
