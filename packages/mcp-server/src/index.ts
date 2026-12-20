import { serve } from '@hono/node-server';
import { createMcpHandler, isJSONRPCRequest, OAuthError, OAuthErrorCode, requireBearerAuth } from '@modelcontextprotocol/server';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { isJsonObject } from 'aws-jwt-verify/safe-json-parse';
import { Hono } from 'hono';
import { createServer } from './tools';

// MCP の要求を、要求ごとに作るサーバーで処理します。セッションを持たず、結果は JSON で返します。
const mcp = createMcpHandler(createServer, { responseMode: 'json' });

// Gateway が交換したトークンだけを受け付けます。交換したトークンは、利用者を sub に、交換した中継者を act に持ちます。
// 中継者は、Gateway 用の交換のクライアントだけを信頼します。中継者が自分でトークンを求めたこと（act.client_id と client_id の一致）と、
// このユーザープールが発行した中継者であること（act.iss）を確かめます。鍵は実行環境の中で使い回します。
const issuer = `https://cognito-idp.${process.env.AWS_REGION}.amazonaws.com/${process.env.USER_POOL_ID}`;
const verifier = CognitoJwtVerifier.create({
  userPoolId: process.env.USER_POOL_ID,
  tokenUse: 'access',
  clientId: process.env.GATEWAY_CLIENT_ID,
  customJwtCheck: ({ payload }) => {
    const act = payload.act;
    if (!isJsonObject(act) || act.client_id !== payload.client_id || act.iss !== issuer) {
      throw new Error('中継者を確認できませんでした。');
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
