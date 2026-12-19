import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createServer } from '../../mcp-server/src/tools';
import { policyStatements } from '../amplify/policies';

// Gateway のポリシーの文を、AgentCore Policy の公式の検証スクリプト（agentcore-policy）で検証します。
// ツールの定義は、業務MCPサーバーの tools/list をその場で読みます。Gateway はターゲットの tools/list からツールの定義を作るため、同じ定義で検証できます。
// 検証の対象はデプロイと同じ関数で作った文です。Gateway の ARN と交換のクライアントの ID はデプロイで決まるため、検証用の値を入れます。
// 文の構文、ツールの定義に合うか、ポリシーの API の制限を確かめます。ガードレールの条件の型は、公式の検証でもローカルでは確かめません。
const attackThreshold = process.env.ATTACK_THRESHOLD;
assert(attackThreshold !== undefined, '環境変数 ATTACK_THRESHOLD に、プロンプト攻撃の検知の閾値（0〜1）を指定してください。');

const gatewayArn = 'arn:aws:bedrock-agentcore:ap-northeast-1:000000000000:gateway/workops';
const script = fileURLToPath(new URL('./agentcore-policy/scripts/agentcore_policy.py', import.meta.url));
const python = process.platform === 'win32' ? 'py' : 'python3';
// 公式の検証スクリプトは、作業のフォルダの中のファイルだけを読みます。
const workDirectory = mkdtempSync(join(tmpdir(), 'policy-check-'));
const run = (...args: string[]) =>
  JSON.parse(execFileSync(python, [script, '--state-dir', 'state', ...args], { cwd: workDirectory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));

// 業務MCPサーバーのツールの定義を読みます。
const client = new Client({ name: 'policy-check', version: '1.0.0' });
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
await createServer().connect(serverTransport);
await client.connect(clientTransport);
writeFileSync(join(workDirectory, 'tools.json'), JSON.stringify(await client.listTools()));
await client.close();

// ポリシーの名前は英数字とアンダースコアで付けます。
const drafts = policyStatements({ gatewayArn, writeScope: 'https://localhost/mcp/write', attackThreshold }).map(({ name, statement }) => ({
  name: name.replaceAll('-', '_'),
  statement,
}));
writeFileSync(join(workDirectory, 'drafts.json'), JSON.stringify(drafts));

// ターゲットの名前は Gateway のターゲット（ai.ts の gatewayTargetName）と同じにします。
run('prepare', 'files', '--file', 'tools.json:MCP:workops', '--auth-type', 'CUSTOM_JWT', '--gateway-arn', gatewayArn);
// ポリシーが読むトークンのクレームです。
run('claims', 'set', '--names', 'app_role', 'app_admin', 'scope');
run('draft', 'put-many', '--file', 'drafts.json');
const result = run('validate', '--all-drafts');
console.log(JSON.stringify(result, undefined, 2));
assert(result.summary.rejected === 0, 'ポリシーの文に誤りがあります。');
