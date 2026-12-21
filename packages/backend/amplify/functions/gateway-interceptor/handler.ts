import { env } from '$amplify/env/gateway-interceptor';
import { INVALID_REQUEST, type JSONRPCErrorResponse, type JSONRPCRequest } from '@modelcontextprotocol/server';
import type { Handler } from 'aws-lambda';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { isJsonObject } from 'aws-jwt-verify/safe-json-parse';

// Gateway から渡される要求です。ヘッダーはインターセプターの設定でヘッダーを渡すときだけ入ります。
type InterceptorEvent = { mcp: { gatewayRequest: { headers?: Record<string, string>; body: JSONRPCRequest } } };

// ユーザープールが発行したアクセストークンかを検証し、利用者を取り出します。受け付けるクライアントは Gateway が判定します。
// 鍵は Lambda の実行環境の中で使い回します。
const verifier = CognitoJwtVerifier.create({
  userPoolId: env.USER_POOL_ID,
  tokenUse: 'access',
  clientId: null,
});

// 業務MCPサーバーへ通さずに断る応答です。
const reject = (id: JSONRPCRequest['id'], message: string) => ({
  interceptorOutputVersion: '1.0',
  mcp: {
    transformedGatewayResponse: {
      statusCode: 401,
      body: { jsonrpc: '2.0', id, error: { code: INVALID_REQUEST, message } } satisfies JSONRPCErrorResponse,
    },
  },
});

// 要求を記録し、利用者が分からない要求と、信頼しない中継者を通した要求は、業務MCPサーバーへ通さずに断ります。同じ入力には同じ出力を返します。
export const handler: Handler<InterceptorEvent> = async (event) => {
  const { headers, body } = event.mcp.gatewayRequest;
  const requestHeaders = new Headers(headers);
  const token = requestHeaders.get('authorization')?.replace(/^Bearer /i, '');
  const claims = token === undefined ? undefined : await verifier.verify(token).catch(() => undefined);
  // 利用者の代わりに呼んだ中継者です。中継者を立てて交換したトークン（Harness が交換したもの）だけが act を持ちます。
  const act = claims?.act;
  const actor = act !== undefined && isJsonObject(act) ? act : undefined;
  console.log(
    JSON.stringify({
      method: body.method,
      tool: body.params?.name,
      sub: claims?.sub,
      clientId: claims?.client_id,
      actorClientId: actor?.client_id,
      traceparent: requestHeaders.get('traceparent'),
    }),
  );
  if (claims === undefined) {
    return reject(body.id, 'ユーザーを確認できませんでした。');
  }
  // 中継者は Harness 用の交換のクライアントだけを信頼します。中継者が自分でトークンを求めたこと（act.client_id と client_id の一致）と、
  // このユーザープールが発行した中継者であること（act.iss）を確かめます。act のないトークンは、利用者のトークンとして扱います。
  if (act !== undefined && (actor?.client_id !== env.HARNESS_CLIENT_ID || actor.client_id !== claims.client_id || actor.iss !== claims.iss)) {
    return reject(body.id, '中継者を確認できませんでした。');
  }
  return { interceptorOutputVersion: '1.0', mcp: { transformedGatewayRequest: { body } } };
};
