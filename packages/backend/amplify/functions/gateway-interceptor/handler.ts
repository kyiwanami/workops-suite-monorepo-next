import { env } from '$amplify/env/gateway-interceptor';
import { INVALID_REQUEST, type JSONRPCErrorResponse, type JSONRPCRequest, verifyBearerToken } from '@modelcontextprotocol/server';
import type { Handler } from 'aws-lambda';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { isJsonObject } from 'aws-jwt-verify/safe-json-parse';

// Gateway から渡される要求です。ヘッダーはインターセプターの設定でヘッダーを渡すときだけ入ります。
type InterceptorEvent = { mcp: { gatewayRequest: { headers?: Record<string, string>; body: JSONRPCRequest } } };

// ユーザープールが発行したアクセストークンかを検証し、ユーザーを取り出します。受け付けるクライアントは Gateway が判定します。
// act のない、ユーザー自身のトークンは受け付けます。act を持つトークンは、act が Harness 用の交換のクライアントのものだけを受け付けます。
// 鍵は Lambda の実行環境の中で使い回します。
const verifier = CognitoJwtVerifier.create({
  userPoolId: env.USER_POOL_ID,
  tokenUse: 'access',
  clientId: null,
  customJwtCheck: ({ payload }) => {
    if ('act' in payload && !(isJsonObject(payload.act) && payload.act.client_id === env.HARNESS_CLIENT_ID)) {
      throw new Error('act を確認できませんでした。');
    }
  },
});

// 要求を記録し、確認できないトークンの要求は、業務MCPサーバーへ通さずに断ります。同じ入力には同じ出力を返します。
export const handler: Handler<InterceptorEvent> = async (event) => {
  const { headers, body } = event.mcp.gatewayRequest;
  const requestHeaders = new Headers(headers);
  const authInfo = await verifyBearerToken(requestHeaders.get('authorization'), {
    verifier: {
      verifyAccessToken: async (token) => {
        const payload = await verifier.verify(token);
        return { token, clientId: payload.client_id, scopes: [], expiresAt: payload.exp, extra: { sub: payload.sub, act: payload.act } };
      },
    },
  }).catch(() => undefined);
  console.log(
    JSON.stringify({
      method: body.method,
      tool: body.params?.name,
      sub: authInfo?.extra?.sub,
      clientId: authInfo?.clientId,
      act: authInfo?.extra?.act,
      traceparent: requestHeaders.get('traceparent'),
    }),
  );
  if (authInfo === undefined) {
    return {
      interceptorOutputVersion: '1.0',
      mcp: {
        transformedGatewayResponse: {
          statusCode: 401,
          body: {
            jsonrpc: '2.0',
            id: body.id,
            error: { code: INVALID_REQUEST, message: 'トークンを確認できませんでした。' },
          } satisfies JSONRPCErrorResponse,
        },
      },
    };
  }
  return { interceptorOutputVersion: '1.0', mcp: { transformedGatewayRequest: { body } } };
};
