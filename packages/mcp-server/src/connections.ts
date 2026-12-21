import assert from 'node:assert';
import type { Context } from '@workops/domain/context';
import { createDatabase } from '@workops/domain/database';

let db: Context['db'] | undefined;

// 共有の Aurora への接続です。接続先は Runtime の環境変数から読み、値がなければ失敗します。
// Runtime の実行環境の中で使い回します。ツールの定義だけを読むときは接続しないため、最初に使うときに作ります。
export function getDatabase() {
  const { AWS_REGION, DATABASE_NAME, SECRET_ARN, CLUSTER_ARN } = process.env;
  assert(AWS_REGION && DATABASE_NAME && SECRET_ARN && CLUSTER_ARN, 'Aurora の接続先の環境変数がありません。');
  db ??= createDatabase({ region: AWS_REGION, database: DATABASE_NAME, secretArn: SECRET_ARN, resourceArn: CLUSTER_ARN });
  return db;
}
