import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArnFormat, AssetHashType, CfnResource, DockerImage, Duration, Fn, Names, Stack } from 'aws-cdk-lib';
import type { IDependable } from 'constructs';
import {
  AgentCoreRuntime,
  AgentRuntimeArtifact,
  CfnGateway,
  CfnGatewayRateLimit,
  CfnResourcePolicy,
  Gateway,
  GatewayAuthorizer,
  GatewayCredentialProvider,
  GatewayExceptionLevel,
  GatewayProtocol,
  GatewayTarget,
  LambdaInterceptor,
  MCPProtocolVersion,
  PolicyEngine,
  PolicyEngineMode,
  ProtocolType,
  Runtime,
} from 'aws-cdk-lib/aws-bedrockagentcore';
import { CfnManagedLoginBranding, CfnUserPool, CfnUserPoolClient, OAuthScope, ResourceServerScope, UserPool } from 'aws-cdk-lib/aws-cognito';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { DatabaseCluster } from 'aws-cdk-lib/aws-rds';
import { CfnDelivery, CfnDeliveryDestination, CfnDeliverySource, LogGroup, LogRetention, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from 'aws-cdk-lib/custom-resources';
import domainPackage from '../../domain/package.json';
import { buildSync } from 'esbuild';
import { mcpClientProviders, preRegisteredClientProviders } from './mcp-clients';
import { createAlarms } from './alarms';
import { createChatBackend } from './chat';
import { createPolicies } from './policies';

// 業務MCPサーバーのパッケージと、Runtime で動かすための自動計装のパッケージです。
const serverPath = fileURLToPath(new URL('../../mcp-server', import.meta.url));
const instrumentation = '@aws/aws-distro-opentelemetry-node-autoinstrumentation';

// AI機能のスタックです。業務MCPサーバー（Runtime）と、外部のMCPクライアントやチャットから業務のツールを呼ぶ Gateway を作ります。
export function createAiBackend(props: {
  stack: Stack;
  userPool: UserPool;
  chatScope: OAuthScope;
  cluster: DatabaseCluster;
  databaseName: string;
  gatewayInterceptor: IFunction;
  chatFunction: IFunction;
}) {
  const { stack, userPool, cluster } = props;
  assert(cluster.secret);

  // ユーザープールのリソースは、ユーザープールと同じスタックに置きます。
  const userPoolStack = Stack.of(userPool);

  // 外部のMCPクライアントが接続する、Gateway の公開の URL です。Hosting では、このアプリのドメインの /mcp を、Amplify のリライトで Gateway へ転送します。
  // 手元には公開のドメインがないため localhost の URL を使い、外部の MCP クライアントは手元の Gateway に接続できません。
  const domain = process.env.AWS_APP_ID === undefined ? undefined : `${process.env.AWS_BRANCH}.${process.env.AWS_APP_ID}.amplifyapp.com`;
  const publicUrl = `https://${domain ?? 'localhost'}/mcp`;

  // Gateway の公開の URL を識別子にしたリソースサーバーです。トークンを公開の URL を resource として要求すると、
  // Cognito は登録したリソースサーバーの URL だけを受け付けて、トークンの aud にその URL を入れます。
  // resource を付けた要求で発行できるのは、このリソースサーバーのスコープだけです。
  // invoke は読み取りのツールを、write は書込みのツールを呼ぶスコープです。書込みのツールは、Gateway のポリシーが write を持つトークンだけに許します。
  const gatewayScope = new ResourceServerScope({ scopeName: 'invoke', scopeDescription: 'Gateway の業務のツールを呼ぶ' });
  const gatewayWriteScope = new ResourceServerScope({ scopeName: 'write', scopeDescription: 'Gateway の書込みのツールを呼ぶ' });
  const gatewayResourceServer = userPool.addResourceServer('GatewayResourceServer', {
    identifier: publicUrl,
    userPoolResourceServerName: 'gateway',
    scopes: [gatewayScope, gatewayWriteScope],
  });
  const gatewayOAuthScope = OAuthScope.resourceServer(gatewayResourceServer, gatewayScope);
  const gatewayWriteOAuthScope = OAuthScope.resourceServer(gatewayResourceServer, gatewayWriteScope);

  // 外部のMCPクライアントは、MCP の仕様（2026-07-28）が優先する順に、事前登録・メタデータ文書・動的クライアント登録のいずれかでアプリクライアントを決めます。
  // どの種類のクライアントも、認可コードのフローで、接続先の Gateway の URL を resource として要求します。Cognito はその URL を aud に入れたトークンを発行します。

  // 事前登録：組織の管理者が、提供元の管理画面にクライアント ID とシークレットを入力するクライアントです（Gemini・Microsoft 365 Copilot）。
  // 提供元ごとにシークレットのあるアプリクライアントを作り、戻り先には提供元が決めた固定の URL を登録します。
  // スコープは、動的クライアント登録のクライアントと同じ openid・email・Gateway の2つのスコープです。
  // resource は、管理画面の認可の URL に Gateway の公開の URL を足して要求させます。
  for (const provider of preRegisteredClientProviders) {
    const client = userPool.addClient(`${provider.name}Client`, {
      generateSecret: true,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, gatewayOAuthScope, gatewayWriteOAuthScope],
        callbackUrls: [provider.callbackUrl],
      },
      preventUserExistenceErrors: true,
    });
    // ログイン画面に、Cognito の標準のスタイルを割り当てます。
    new CfnManagedLoginBranding(userPoolStack, `${provider.name}ClientLoginBranding`, {
      userPoolId: userPool.userPoolId,
      clientId: client.userPoolClientId,
      useCognitoProvidedValues: true,
    });
  }

  // メタデータ文書：自分のメタデータ文書の URL を ID として名乗るクライアントです（Claude Code など）。
  // 名乗りを認めるクライアントは、すべてこのアプリクライアントでログインし、戻り先はその文書の redirect_uris から取られます。
  // 認可コードのフローには戻り先の登録が要るため、手元で動くクライアントの戻り先（任意のポート）を登録します。
  const mcpClient = userPool.addClient('McpClient', {
    generateSecret: false,
    oAuth: {
      flows: { authorizationCodeGrant: true },
      scopes: [OAuthScope.OPENID, gatewayOAuthScope, gatewayWriteOAuthScope],
      callbackUrls: ['http://localhost'],
    },
    refreshTokenRotationGracePeriod: Duration.seconds(10),
    preventUserExistenceErrors: true,
  });

  // メタデータ文書で名乗るクライアントのログイン画面に、Cognito の標準のスタイルを割り当てます。
  new CfnManagedLoginBranding(userPoolStack, 'McpClientLoginBranding', {
    userPoolId: userPool.userPoolId,
    clientId: mcpClient.userPoolClientId,
    useCognitoProvidedValues: true,
  });

  // メタデータ文書で名乗ることを認める MCP クライアントを、提供元ごとにメタデータ文書のアプリクライアントへ紐づけます。
  // aws-cdk-lib にこのリソースの型がないため、CloudFormation のリソースを直接書きます。
  // クライアント側の文書の変更に早く追従するため、文書を保持する時間は最小の1日にします。
  // Cognito はユーザープールのドメインとポリシーの変更を同時に1件しか受け付けないため、ドメインのあとに1つずつ作ります。
  let previous: IDependable = userPool;
  for (const provider of mcpClientProviders) {
    const policy = new CfnResource(userPoolStack, `CimdPolicy-${provider.name}`, {
      type: 'AWS::Cognito::CIMDPolicy',
      properties: {
        UserPoolId: userPool.userPoolId,
        ClientId: mcpClient.userPoolClientId,
        PolicyName: provider.name,
        URLPatterns: provider.urls,
        CacheDuration: Duration.days(1).toSeconds(),
      },
    });
    policy.node.addDependency(previous);
    previous = policy;
  }

  // 動的クライアント登録：事前登録もメタデータ文書も使わないクライアントが、自分でアプリクライアントを登録します（ChatGPT など）。
  // 登録はトークンなしで受け付け、認可コードのフローだけを許します。登録したクライアントが要求できるスコープは、Gateway の2つのスコープだけです。
  // スコープを送らずに登録するクライアント（ChatGPT）のために、登録のあとで Gateway を呼ぶスコープを足します（backend.ts）。
  // aws-cdk-lib にこの設定の型がないため、CloudFormation のプロパティを直接書きます。
  // ユーザープールがリソースサーバーを参照すると循環するため、スコープは公開の URL とスコープ名から組み立てます。
  const gatewayScopeName = `${publicUrl}/${gatewayScope.scopeName}`;
  const gatewayWriteScopeName = `${publicUrl}/${gatewayWriteScope.scopeName}`;
  const userPoolResource = userPool.node.defaultChild;
  assert(userPoolResource instanceof CfnUserPool);
  userPoolResource.addPropertyOverride('DcrConfiguration', {
    EnableStatus: 'Enabled',
    OpenDcrEnabled: true,
    AllowedScopes: [gatewayScopeName, gatewayWriteScopeName],
  });

  // チャットの経路で、BFF が Webアプリのトークンを Harness 用と Gateway 用のトークンに交換するクライアントです。
  // 交換で発行できるのは元のトークンにあるスコープだけのため、Webアプリと同じチャットと Gateway の2つのスコープを持たせます。
  // 交換だけに使い、client credentials は許しません。チャットのスコープを持つトークンは、利用者のトークンを交換したものだけになります。
  // Cognito は OAuth のフローを持たないクライアントに交換を許さないため、認可コードのフローを持たせます。ログインには使わないため、コールバックはどこにも届かない URL にします。
  const exchangeOAuth = { flows: { authorizationCodeGrant: true }, callbackUrls: ['https://localhost/unused'] };
  const tokenExchangeClient = userPool.addClient('TokenExchangeClient', {
    generateSecret: true,
    oAuth: { ...exchangeOAuth, scopes: [props.chatScope, gatewayOAuthScope, gatewayWriteOAuthScope] },
  });
  const tokenExchangeClientResource = tokenExchangeClient.node.defaultChild;
  assert(tokenExchangeClientResource instanceof CfnUserPoolClient);
  tokenExchangeClientResource.explicitAuthFlows = ['ALLOW_TOKEN_EXCHANGE_IMPERSONATION'];
  // 交換用のクライアントのシークレットです。チャットの経路の認証情報プロバイダーが読みます。
  // クライアントと同じスタックに置き、ほかのスタックには ARN だけを渡します。
  const tokenExchangeSecret = new Secret(userPoolStack, 'TokenExchangeClientSecret', {
    secretObjectValue: { clientSecret: tokenExchangeClient.userPoolClientSecret },
  });

  // Harness が、BFF から受け取ったトークンを Gateway 用のトークンに交換するクライアントです。
  // Gateway の読み取りのスコープだけを許し、このクライアントのトークンでは書込みのツールを呼べません。書込みは、利用者の承認のあとに BFF が実行します。
  const harnessTokenExchangeClient = userPool.addClient('HarnessTokenExchangeClient', {
    generateSecret: true,
    oAuth: { ...exchangeOAuth, scopes: [gatewayOAuthScope] },
  });
  const harnessTokenExchangeClientResource = harnessTokenExchangeClient.node.defaultChild;
  assert(harnessTokenExchangeClientResource instanceof CfnUserPoolClient);
  harnessTokenExchangeClientResource.explicitAuthFlows = ['ALLOW_TOKEN_EXCHANGE_IMPERSONATION'];
  // Harness 用の交換のクライアントのシークレットです。Harness の認証情報プロバイダーが読みます。
  const harnessTokenExchangeSecret = new Secret(userPoolStack, 'HarnessTokenExchangeClientSecret', {
    secretObjectValue: { clientSecret: harnessTokenExchangeClient.userPoolClientSecret },
  });

  // 業務MCPサーバーです。1つのファイルに束ね、自動計装と AWS SDK のパッケージは node_modules に入れて同梱します。
  // 自動計装は、実行時に読み込まれた AWS SDK にフックをかけてスパンを作るため、AWS SDK は束ねません。版は業務の処理と同じにします。
  // 自動計装は CommonJS でだけ動くため、CommonJS で束ねます。
  const awsSdk = Object.fromEntries(
    Object.entries(domainPackage.dependencies).filter(([name]) => name.startsWith('@aws-sdk/') || name.startsWith('@smithy/')),
  );
  const runtime = new Runtime(stack, 'McpServer', {
    agentRuntimeArtifact: AgentRuntimeArtifact.fromCodeAsset({
      path: serverPath,
      runtime: AgentCoreRuntime.NODE_22,
      entrypoint: ['opentelemetry-instrument', 'dist/index.js'],
      assetHashType: AssetHashType.OUTPUT,
      bundling: {
        image: DockerImage.fromRegistry('node:22'),
        local: {
          tryBundle(outputDir) {
            buildSync({
              entryPoints: [path.join(serverPath, 'src/index.ts')],
              outfile: path.join(outputDir, 'dist/index.js'),
              bundle: true,
              platform: 'node',
              target: 'node22',
              format: 'cjs',
              external: [instrumentation, ...Object.keys(awsSdk)],
            });
            writeFileSync(
              path.join(outputDir, 'package.json'),
              JSON.stringify({ private: true, engines: { node: '>=22' }, dependencies: { [instrumentation]: '0.15.0', ...awsSdk } }),
            );
            execSync('npm install --omit=dev --no-package-lock --no-audit --no-fund', { cwd: outputDir, stdio: 'inherit' });
            return true;
          },
        },
      },
    }),
    protocolConfiguration: ProtocolType.MCP,
    tracingEnabled: true,
    environmentVariables: {
      DATABASE_NAME: props.databaseName,
      SECRET_ARN: cluster.secret.secretArn,
      CLUSTER_ARN: cluster.clusterArn,
    },
  });
  cluster.grantDataApiAccess(runtime);
  // 自動計装がスパンを Runtime のロググループに出すために要ります。Runtime の ID はこの権限のあとで決まるため、Runtime のロググループ全体を対象にします。
  runtime.addToRolePolicy(
    new PolicyStatement({
      actions: ['logs:PutResourcePolicy'],
      resources: [
        stack.formatArn({
          service: 'logs',
          resource: 'log-group',
          resourceName: '/aws/bedrock-agentcore/runtimes/*',
          arnFormat: ArnFormat.COLON_RESOURCE_NAME,
        }),
      ],
    }),
  );
  // 本文が入るログは90日残します。
  new LogRetention(stack, 'McpServerLogRetention', {
    logGroupName: runtime.applicationLogGroup.logGroupName,
    retention: RetentionDays.THREE_MONTHS,
  });

  // ツールの呼び出しを、ロールごとに許可するポリシーを評価する仕組みです。
  const policyEngine = new PolicyEngine(stack, 'PolicyEngine');

  // Gateway です。公開の URL 宛て（aud）で、Gateway のスコープを持つトークンだけを受け付けます。
  // 受け付けるスコープは、保護されたリソースのメタデータの scopes_supported になり、外部の MCP クライアントは両方のスコープを要求します。
  // 動的クライアント登録で増えるクライアントを受け付けるため、クライアントの ID では絞りません。
  const sandbox = stack.node.tryGetContext('amplify-backend-type') === 'sandbox';
  const gateway = new Gateway(stack, 'Gateway', {
    protocolConfiguration: GatewayProtocol.mcp({
      supportedVersions: [MCPProtocolVersion.MCP_2025_11_25, MCPProtocolVersion.MCP_2026_07_28],
    }),
    authorizerConfiguration: GatewayAuthorizer.usingCustomJwt({
      discoveryUrl: `https://cognito-idp.${stack.region}.amazonaws.com/${userPool.userPoolId}/.well-known/openid-configuration`,
      allowedAudience: [publicUrl],
      allowedScopes: [gatewayOAuthScope.scopeName, gatewayWriteOAuthScope.scopeName],
    }),
    interceptorConfigurations: [LambdaInterceptor.forRequest(props.gatewayInterceptor, { passRequestHeaders: true })],
    policyEngineConfiguration: { policyEngine, mode: PolicyEngineMode.ENFORCE },
    // 失敗の詳細は、検証の環境でだけ返します。
    ...(sandbox ? { exceptionLevel: GatewayExceptionLevel.DEBUG } : {}),
  });
  // ツール結果の攻撃の検知で、Bedrock のガードレールを呼びます。
  gateway.role.addToPrincipalPolicy(new PolicyStatement({ actions: ['bedrock:InvokeGuardrailChecks'], resources: ['*'] }));
  assert(gateway.gatewayUrl !== undefined);
  // Gateway が OAuth の案内（保護されたリソースのメタデータと WWW-Authenticate）で示すドメインを、公開のドメインにします。
  // L2 にこの設定がないため、L1 で書きます。
  if (domain !== undefined) {
    const gatewayResource = gateway.node.defaultChild;
    assert(gatewayResource instanceof CfnGateway);
    gatewayResource.domainOverride = { defaultDomain: domain };

    // このアプリのドメインの /mcp と、保護されたリソースのメタデータを、Gateway へ転送するリライトです。
    // Amplify Hosting のリライトはアプリの設定で、CloudFormation の型がないため、UpdateApp で設定します。
    // UpdateApp はリライトをまとめて置き換えるため、Amplify の既定のリライト（/<*>）も含めます。
    const appId = process.env.AWS_APP_ID;
    assert(appId !== undefined);
    const gatewayOrigin = `https://${Fn.select(2, Fn.split('/', gateway.gatewayUrl))}`;
    new AwsCustomResource(stack, 'HostingRewrites', {
      onUpdate: {
        service: 'Amplify',
        action: 'UpdateApp',
        parameters: {
          appId,
          customRules: [
            { source: '/.well-known/oauth-protected-resource', target: `${gatewayOrigin}/.well-known/oauth-protected-resource`, status: '200' },
            { source: '/.well-known/oauth-protected-resource/mcp', target: `${gatewayOrigin}/.well-known/oauth-protected-resource/mcp`, status: '200' },
            { source: '/mcp', target: gateway.gatewayUrl, status: '200' },
            { source: '/<*>', target: '/index.html', status: '404-200' },
          ],
        },
        physicalResourceId: PhysicalResourceId.of(`${appId}-rewrites`),
        // 応答はアプリの設定をすべて含み、カスタムリソースが返せる大きさを超えるため、ID だけを返します。
        outputPaths: ['app.appId'],
      },
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({
          actions: ['amplify:UpdateApp'],
          resources: [stack.formatArn({ service: 'amplify', resource: 'apps', resourceName: appId, arnFormat: ArnFormat.SLASH_RESOURCE_NAME })],
        }),
      ]),
      installLatestAwsSdk: false,
    });
  }

  // 業務MCPサーバーを呼べるのは Gateway だけにします。
  const runtimePolicy = new CfnResourcePolicy(stack, 'McpServerPolicy', {
    resourceArn: runtime.agentRuntimeArn,
    policy: stack.toJsonString({
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: { AWS: gateway.role.roleArn },
          Action: 'bedrock-agentcore:InvokeAgentRuntime',
          Resource: runtime.agentRuntimeArn,
        },
        {
          Effect: 'Deny',
          Principal: '*',
          Action: 'bedrock-agentcore:InvokeAgentRuntime',
          Resource: runtime.agentRuntimeArn,
          Condition: { ArnNotEquals: { 'aws:PrincipalArn': gateway.role.roleArn } },
        },
      ],
    }),
  });

  // 業務MCPサーバーを Gateway のツールの提供元にします。ターゲットの名前がツールの公開名の接頭辞になります。
  // URL の中の Runtime の ARN は、URL エンコードした形で書きます。
  // ターゲットを更新すると Gateway がツールの定義を取り直すため、説明に Runtime の版を入れ、業務MCPサーバーの更新のたびにターゲットを更新させます。
  const encodedRuntimeArn = `arn%3A${stack.partition}%3Abedrock-agentcore%3A${stack.region}%3A${stack.account}%3Aruntime%2F${runtime.agentRuntimeId}`;
  const target = GatewayTarget.forMcpServer(stack, 'McpServerTarget', {
    gateway,
    gatewayTargetName: 'workops',
    endpoint: `https://bedrock-agentcore.${stack.region}.amazonaws.com/runtimes/${encodedRuntimeArn}/invocations?qualifier=DEFAULT`,
    credentialProviderConfigurations: [GatewayCredentialProvider.fromIamRole({ service: 'bedrock-agentcore' })],
    description: `Runtime version ${runtime.agentRuntimeVersion}`,
  });
  // ターゲットを作るときに Gateway がツールの定義を読むため、先に呼び出しを許可します。
  runtime.grantInvokeRuntime(gateway.role).applyBefore(target);
  target.node.addDependency(runtimePolicy);

  // ツールの呼び出しを評価するポリシーです。
  createPolicies({ stack, policyEngine, gateway, target, writeScope: gatewayWriteOAuthScope.scopeName });

  // チャットの経路です。チャットのAPIの処理は、登録されたアプリのURLを共有の Aurora から読みます。
  const chat = createChatBackend({
    stack,
    userPool,
    gateway,
    tokenExchangeClient,
    tokenExchangeSecret,
    harnessTokenExchangeClient,
    harnessTokenExchangeSecret,
    chatFunction: props.chatFunction,
    chatScope: props.chatScope.scopeName,
    gatewayPublicUrl: publicUrl,
    gatewayScope: gatewayOAuthScope.scopeName,
  });
  cluster.grantDataApiAccess(props.chatFunction);

  // AI機能のアラームです。
  createAlarms({
    stack,
    gateway,
    runtime,
    policyEngine,
    api: chat.api,
    chatFunction: props.chatFunction,
    harness: chat.harness,
    guardrail: chat.guardrail,
    guardrailVersion: chat.guardrailVersion,
  });

  // 利用者ごとに、ツールの呼び出しを毎分60回までにします。
  new CfnGatewayRateLimit(stack, 'RateLimit', {
    gatewayIdentifier: gateway.gatewayId,
    dimensionKeys: ['$.context.jwt.sub'],
    entries: [{ dimensions: { '$.context.jwt.sub': '*' }, requests: [{ rate: 60, period: 'minute' }] }],
  });

  // Gateway のログを CloudWatch Logs に、トレースを X-Ray に送ります。本文が入るログは90日残します。
  const logGroup = new LogGroup(stack, 'GatewayLogs', {
    logGroupName: `/aws/vendedlogs/bedrock-agentcore/gateway/APPLICATION_LOGS/${gateway.gatewayId}`,
    retention: RetentionDays.THREE_MONTHS,
  });
  const deliveries = [
    { name: 'logs', logType: 'APPLICATION_LOGS', destination: { destinationResourceArn: logGroup.logGroupArn } },
    { name: 'traces', logType: 'TRACES', destination: { deliveryDestinationType: 'XRAY' } },
  ];
  for (const { name, logType, destination } of deliveries) {
    const deliveryName = `${Names.uniqueResourceName(gateway, { maxLength: 40 })}-${name}`;
    const source = new CfnDeliverySource(stack, `GatewayDeliverySource-${name}`, {
      name: deliveryName,
      logType,
      resourceArn: gateway.gatewayArn,
    });
    const deliveryDestination = new CfnDeliveryDestination(stack, `GatewayDeliveryDestination-${name}`, {
      name: deliveryName,
      ...destination,
    });
    new CfnDelivery(stack, `GatewayDelivery-${name}`, {
      deliverySourceName: source.name,
      deliveryDestinationArn: deliveryDestination.attrArn,
    }).addResourceDependency(source);
  }

  return {
    gatewayUrl: publicUrl,
    gatewayScope: gatewayOAuthScope.scopeName,
    gatewayWriteScope: gatewayWriteOAuthScope.scopeName,
    // ユーザープールの側（トークン生成前の関数）が参照しても循環しない、Gateway のスコープです。
    gatewayScopeName,
    gatewayWriteScopeName,
    chat: {
      apiUrl: chat.api.url,
      environment: {
        HARNESS_ARN: chat.harness.attrArn,
        GATEWAY_ARN: gateway.gatewayArn,
        GATEWAY_URL: gateway.gatewayUrl,
        GATEWAY_PUBLIC_URL: publicUrl,
        MEMORY_ID: chat.memory.memoryId,
        GUARDRAIL_ID: chat.guardrail.attrGuardrailId,
        GUARDRAIL_VERSION: chat.guardrailVersion.attrVersion,
        CREDENTIAL_PROVIDER_NAME: chat.credentialProvider.oAuth2CredentialProviderName,
        GATEWAY_SCOPE: gatewayOAuthScope.scopeName,
        GATEWAY_WRITE_SCOPE: gatewayWriteOAuthScope.scopeName,
        HARNESS_CREDENTIAL_PROVIDER_ARN: chat.harnessCredentialProvider.credentialProviderArn,
        WORKLOAD_NAME: chat.workloadIdentity.workloadIdentityName,
        HARNESS_IDLE_TIMEOUT: String(chat.idleRuntimeSessionTimeout),
      },
    },
  };
}
