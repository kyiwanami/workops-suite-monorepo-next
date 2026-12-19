import { strict as assert } from 'node:assert';
import { Lazy, Names, type Stack } from 'aws-cdk-lib';
import { CfnPolicy, type Gateway, Policy, type PolicyEngine, PolicyStatement } from 'aws-cdk-lib/aws-bedrockagentcore';
import type { IDependable } from 'constructs';

// ツールの結果を攻撃と判定する、プロンプト攻撃の検知の信頼度の閾値です。デプロイのときの環境変数で指定します。この値を超えた結果を AI に渡しません。
// Hosting では Amplify のアプリの環境変数で指定します。sandbox は、起動するシェルで同じ値を設定してから起動します（例：$env:ATTACK_THRESHOLD='0.8'）。
const attackThreshold = process.env.ATTACK_THRESHOLD;

// ロールごとに使えるツールです。業務の処理が求めるロールに合わせます。全体管理者はすべてのツールを使えます。
const tools = {
  // 閲覧者以上
  viewer: [
    'list-assets', // 資産の一覧
    'get-asset', // 資産の詳細
    'list-asset-types', // 資産種別の一覧
    'list-departments', // 部署の一覧
    'list-members', // 担当者の候補の一覧
    'list-requests', // 申請の一覧
    'get-request', // 申請の詳細
    'list-request-types', // 申請種別の一覧
  ],
  // 担当者以上
  editor: [
    'create-asset', // 資産の登録
    'update-asset', // 資産の編集
    'create-request', // 申請の作成
    'update-request', // 申請の編集
    'submit-request', // 申請の提出
    'withdraw-request', // 申請の取下げ
  ],
  // 承認者
  manager: [
    'delete-asset', // 資産の削除
    'create-asset-type', // 資産種別の登録
    'approve-request', // 申請の承認
    'reject-request', // 申請の却下
    'return-request', // 申請の差戻し
  ],
};

// 他の利用者が書いた自由記述（件名・説明・理由・資産名・種別の説明）を返す読み取りツールです。
const freeTextTools = ['list-assets', 'get-asset', 'list-asset-types', 'list-requests', 'get-request', 'list-request-types'];

// Gateway のツールの呼び出しを評価するポリシーの文です。デプロイとポリシーの検証で、同じ文を使います。
// JWT のクレームは Cedar ではタグになり、L2 の部品では読めないため、Cedar の文で書きます。
// 書込みのツールは、書込みのスコープを持つトークンだけに許します。Harness が交換したトークンは書込みのスコープを持たず、チャットの書込みは、利用者の承認のあとに BFF が実行します。
// guardrail は、ツールの結果をガードレールで調べるポリシーです。ガードレールのポリシーは、アクションを1つだけ書きます。
export function policyStatements(props: {
  gatewayArn: string;
  // Gateway の書込みのスコープ
  writeScope: string;
  // プロンプト攻撃の検知の信頼度の閾値（0〜1）
  attackThreshold: string;
}) {
  const resource = `AgentCore::Gateway::"${props.gatewayArn}"`;
  const action = (name: string) => `AgentCore::Action::"workops___${name}"`;
  const actions = (names: string[]) => names.map(action).join(', ');
  // scope のタグは、スペースで区切ったスコープの並びです。書込みのスコープが1つの要素として入っているかを見ます。
  const write = `principal.hasTag("scope") && (${[props.writeScope, `${props.writeScope} *`, `* ${props.writeScope}`, `* ${props.writeScope} *`].map((pattern) => `principal.getTag("scope") like "${pattern}"`).join(' || ')})`;

  // ロールごとのツールの許可です。
  const roles = [
    { name: 'viewer', names: tools.viewer, condition: 'principal.hasTag("app_role")' },
    {
      name: 'editor',
      names: tools.editor,
      condition: `principal.hasTag("app_role") && (principal.getTag("app_role") == "editor" || principal.getTag("app_role") == "manager") && ${write}`,
    },
    {
      name: 'manager',
      names: tools.manager,
      condition: `principal.hasTag("app_role") && principal.getTag("app_role") == "manager" && ${write}`,
    },
  ].map(({ name, names, condition }) => ({
    name,
    guardrail: false,
    statement: `permit(principal is AgentCore::OAuthUser, action in [${actions(names)}], resource == ${resource}) when { ${condition} };`,
  }));
  const admin = {
    name: 'admin',
    guardrail: false,
    statement: `permit(principal is AgentCore::OAuthUser, action, resource == ${resource}) when { principal.hasTag("app_admin") && principal.getTag("app_admin") == "true" } unless { action in [${actions([...tools.editor, ...tools.manager])}] && !(${write}) };`,
  };

  // 他の利用者が書いた自由記述を返す読み取りツールの結果に、攻撃の文が入っていないかを調べ、攻撃と判定した結果を AI に渡しません。
  // PromptAttack の maxConfidenceScore() は評価で型の誤りになるため、分類ごとに点数を読みます。
  const attack = (category: string) =>
    `BedrockGuardrails::PromptAttack(["${category}"], ["$.result.content[*].text"])["${category}"].confidenceScore.greaterThan(decimal("${props.attackThreshold}"))`;
  const attacks = freeTextTools.map((name) => ({
    name: `tool-result-attack-${name}`,
    guardrail: true,
    statement: [
      `suppressOutput(principal, action == ${action(name)}, resource == ${resource})`,
      'when guardrails {',
      `  ${attack('PROMPT_INJECTION')} ||`,
      `  ${attack('JAILBREAK')}`,
      '};',
    ].join('\n'),
  }));

  return [...roles, admin, ...attacks];
}

// Gateway のツールの呼び出しを評価するポリシーを作ります。ポリシーの名前はアカウントで一意のため、L2 が付ける一意の名前にします。
// ポリシーはツールの定義で検証されるため、Gateway がターゲットからツールの定義を読んだあとに作ります。
// ガードレールの条件は L2 で書けないため、ガードレールのポリシーは L1 で書きます。
export function createPolicies(props: {
  stack: Stack;
  policyEngine: PolicyEngine;
  gateway: Gateway;
  target: IDependable;
  // Gateway の書込みのスコープ
  writeScope: string;
}) {
  const { stack, policyEngine, target } = props;
  assert(attackThreshold !== undefined, '環境変数 ATTACK_THRESHOLD に、プロンプト攻撃の検知の閾値（0〜1）を指定してください。');
  const statements = policyStatements({ gatewayArn: props.gateway.gatewayArn, writeScope: props.writeScope, attackThreshold });
  for (const { name, guardrail, statement } of statements) {
    if (guardrail) {
      const policy: CfnPolicy = new CfnPolicy(stack, `Policy-${name}`, {
        // L2 と同じ付け方の一意の名前です。
        name: Lazy.string({ produce: () => Names.uniqueResourceName(policy, { maxLength: 48 }) }),
        policyEngineId: policyEngine.policyEngineId,
        definition: { policy: { statement } },
        validationMode: 'IGNORE_ALL_FINDINGS',
        enforcementMode: 'ACTIVE',
      });
      policy.node.addDependency(target);
      continue;
    }
    const policy = new Policy(stack, `Policy-${name}`, { policyEngine, statement: PolicyStatement.fromCedar(statement) });
    policy.node.addDependency(target);
  }
}
