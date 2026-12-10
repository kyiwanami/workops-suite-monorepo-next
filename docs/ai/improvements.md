# AI 機能と MCP 公開：改善したいこと

標準や製品の対応で置き換えられる暫定の実装と、今後入れたい仕組みの一覧。

## 一覧

| # | 項目 | 今の状態 | 置き換え・着手の条件 | 最初の一歩 |
| --- | --- | --- | --- | --- |
| 1 | ツール認可の自動テスト | Cedar のポリシーは、ビルドで構文と型だけを検証している | — | 「ロール × クライアント × ツール」の許可/拒否の期待表を、`cedarpy` の `is_authorized` でビルドの検証に足す |
| 2 | モデルを替えても品質を保つ仕組み | モデルの変更を評価する手順がない | モデルを替えるとき | AgentCore Evaluations で、固定の10〜20問を staging の Harness に流し、ツール選択の正しさ・ツールの呼び出し順・目標の達成を変更前と比べる。手順が安定したら CI に入れる |
| 3 | 書込み前の利用者の確認（HITL） | Harness は書込みのツールを `inline_function` にして止まり、確認カードのあとに BFF が実行する。Cedar で Harness 用のトークンの書込みを拒否する | Harness が Gateway のツールの承認待ち、または MCP の elicitation の中継に対応したとき | 製品の対応を待つ |
| 4 | DCR のスコープの補完 | DCR の登録を CloudTrail と EventBridge で受け、Lambda がスコープを足す | Cognito が DCR の既定のスコープを設定できるとき。または `private_key_jwt` の CIMD の文書を受け付けるとき | 製品の対応を待つ |
| 5 | クライアントごとに登録方式が分かれる | CIMD と DCR の両方を受け付ける。Cognito の検出文書の `token_endpoint_auth_methods_supported` に `none` がないため、`none` を条件に CIMD を選ぶクライアントは DCR で登録する | Cognito が `none` を広告し、`private_key_jwt` を宣言する CIMD の文書を受け付けるとき。MCP 仕様は CIMD を優先し、DCR を非推奨にしている | 製品の対応を待つ。認可サーバーの前段のプロキシや IdP の乗り換えは採らない |
| 6 | Hosting のリライト | `AwsCustomResource` で Amplify の `UpdateApp` を呼び、`/mcp` と保護されたリソースのメタデータを Gateway へ転送する | Amplify が外部への転送を設定ファイルで書けるようになったとき | 製品の対応を待つ |
| 7 | CDK の型がない設定 | DCR の設定、CIMD ポリシー、Gateway の `domainOverride`、Harness を L1 や上書きで書いている | aws-cdk-lib に型が入ったとき | aws-cdk-lib の更新のたびに確かめる |
| 8 | DCR のクライアントの片付け | DCR の登録のたびに Cognito のクライアントが増え、使われなくなったクライアントが残る | — | 使われていないクライアントを消す仕組みを検討する |
| 9 | MCP 仕様の更新への追従 | 認可の応答の `iss`（RFC 9207）と、スコープ不足のときの追加の認可（`insufficient_scope`）に対応していない | Gateway と Cognito が対応したとき | 対応状況を確かめる |
| 10 | Enterprise-Managed Authorization | 企業の IdP からの ID-JAG（RFC 8693 で得て、RFC 7523 の jwt-bearer で出す）を受け付けない。Cognito は jwt-bearer のグラントを受けない | 企業の IdP との連携が要るとき | 認可サーバーの見直しを検討する |
| 11 | A2A | 対応していない。AgentCore Runtime は A2A のサーバーを動かせる | 他のエージェントと連携する要件が出たとき | Gateway の A2A 対応を確かめ、Runtime に A2A のエージェントを置く |

## 出典

- MCP の認可仕様：https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
- CIMD を選ぶ条件（`client_id_metadata_document_supported` と `none`）：https://claude.com/docs/connectors/building/authentication
- AgentCore Evaluations：https://aws.amazon.com/about-aws/whats-new/2026/03/agentcore-evaluations-generally-available/ 、https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/dataset-evaluations.html
- Amplify のリダイレクトとリライト：https://docs.aws.amazon.com/amplify/latest/userguide/redirects.html
- Amplify Hosting の `CustomRule`：https://docs.aws.amazon.com/amplify/hosting/APIReference/API_CustomRule.html
- A2A：https://a2a-protocol.org/latest/specification/ 、https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-a2a.html
