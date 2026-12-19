// 事前登録で業務のツールを使える MCP クライアントです。組織の管理者が、クライアント ID とシークレットを提供元の管理画面に入力します。
// 提供元ごとにアプリクライアントを1つ作ります。戻り先は、提供元が決めた固定の URL です。
export const preRegisteredClientProviders = [
  {
    // Gemini（Gemini 管理コンソールのコネクタに足す MCP サーバー）
    name: 'Gemini',
    callbackUrl: 'https://vertexaisearch.cloud.google.com/oauth-redirect',
  },
  {
    // Microsoft 365 Copilot（宣言型エージェントの MCP サーバーのプラグイン。Teams 開発者ポータルで登録します）
    name: 'Microsoft365Copilot',
    callbackUrl: 'https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect',
  },
];

// メタデータ文書の URL を ID として名乗り、業務のツールを使える MCP クライアントです。
// 提供元ごとに CIMD ポリシーを1つ作ります。1つのポリシーに登録できる URL は5個まで、ポリシーは10個までです。
export const mcpClientProviders = [
  {
    name: 'anthropic',
    urls: [
      // Claude Code
      'https://claude.ai/oauth/claude-code-client-metadata',
      // Claude（Web・デスクトップ・モバイル）
      'https://claude.ai/oauth/mcp-oauth-client-metadata',
    ],
  },
  {
    name: 'openai',
    urls: [
      // Codex
      'https://chatgpt.com/oauth/codex/client.json',
      // Codex（利用者ごとの ID を経路に入れた URL）
      'https://chatgpt.com/oauth/codex/*/client.json',
    ],
  },
];
