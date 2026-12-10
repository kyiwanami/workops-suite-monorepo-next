import assert from 'node:assert/strict';
import { env } from '$amplify/env/client-registration';
import {
  CognitoIdentityProviderClient,
  DescribeUserPoolClientCommand,
  UpdateUserPoolClientCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import type { EventBridgeHandler } from 'aws-lambda';
import { z } from 'zod';

// Cognito への接続です。呼び出しのたびに作らず、Lambdaの実行環境の中で使い回します。
const cognito = new CognitoIdentityProviderClient({ region: env.AWS_REGION });

// CloudTrail が記録した登録の詳細のうち、使う項目です。
// スキーマレジストリの公式の型では additionalEventData の中身が決まっていないため、実行時に確かめます。
const detailSchema = z.object({ additionalEventData: z.object({ userPoolId: z.string(), clientId: z.string() }) });

// 動的クライアント登録のイベントを受け、登録されたクライアントに Gateway を呼ぶスコープを足します。
// スコープを送らずに登録するクライアント（ChatGPT）は openid だけを持つため、認可で求めるスコープを足さないとログインできません。
// 更新は指定しなかった設定を既定に戻すため、今の設定を引き継いでスコープだけを変えます。
// 認可コードのフローで登録されたクライアントには、Cognito が必ず openid を付けます。
export const handler: EventBridgeHandler<'AWS Service Event via CloudTrail', object, void> = async (event) => {
  const { userPoolId, clientId } = detailSchema.parse(event.detail).additionalEventData;
  const { UserPoolClient } = await cognito.send(new DescribeUserPoolClientCommand({ UserPoolId: userPoolId, ClientId: clientId }));
  assert(UserPoolClient?.AllowedOAuthScopes);
  const scopes = [...new Set([...UserPoolClient.AllowedOAuthScopes, ...env.SCOPES.split(' ')])];
  await cognito.send(
    new UpdateUserPoolClientCommand({ ...UserPoolClient, UserPoolId: userPoolId, ClientId: clientId, AllowedOAuthScopes: scopes }),
  );
  console.log(JSON.stringify({ event: 'clientRegistration', clientId, scopes }));
};
