# R3Code

T3 Code をベースにした非公式のリモート専用クライアントです。T3 Tools, Inc. との提携関係はありません。Apple Silicon 搭載の macOS 14 以降が対象です。

## 接続

1. ホストの Mac Studio で公式 T3 Code を起動し、T3 Connect でホストを公開します。
2. R3Code の **Sign in to T3 Connect → Continue with email** から同じアカウントのメールアドレスと確認コードを入力します。必要に応じて認証アプリのコードも入力します。
3. Mac Studio を選択します。ホスト側が承認を要求する場合は、既存の端末から承認します。接続後は **Connection → T3 Connect Account…** で一覧の再表示とサインアウトができます。
4. 直接接続の場合は、ホストの **Settings → Sharing & access** で作成したペアリングリンクを **Add environment → Remote link** に貼り付けます。信頼できるネットワークで使い、可能なら HTTPS を利用してください。

### 直接接続の自動更新

Tailscale HTTPS などで直接ペアリングすると、対応する公式サーバーでは端末の鍵で認証を更新します。新規インストールでは Mac の Secure Enclave を利用し、既存の WebCrypto 鍵でペアリングしている場合はその鍵を維持します。秘密鍵をサーバーに渡すことはありません。

旧版で期限固定の Bearer セッションを作成していた場合は、移行時に一度だけ同じ接続先に新しいリンクでペアリングしてください。公式サーバー 0.1.16 では、接続中は約 1 時間ごとに更新し、最終更新から 30 日間は再接続できます。最終更新から 30 日以上接続しなかった場合や、ホスト側でアクセスを取り消した場合には再ペアリングが必要です。

Rust と Tauri が macOS 標準の WebKit に同梱のフロントエンドを表示します。MacBook 上でサーバーやエージェントを起動する機能はありません。ターミナルやプロジェクト操作は接続先で実行されます。アプリ設定と接続情報は端末上に保持されます。明示的にエクスポートした JSON には会話やツールの内容が含まれます。

T3 Connect の認証は ClerkKit を使い、公式アプリと別のキーチェーン領域に保存します。公開識別子は上流の `.env.example` からビルド時に読み取ります。認証済みユーザーの短命な JWT だけを既存のリレー処理に渡します。ログイン用メールや確認コードは WebView に渡しません。

メール認証に対応しないアカウントでは、**Connection → Open Official Web App in Browser** から公式版を利用できます。公式 Web 版にはフォークの変更は反映されません。公式デスクトップの認証と独自 UI を併用したい場合は **View → Use Custom Frontend…** で `R3Code.app/Contents/Resources/Frontend` を指定できます。公式アプリ側でローカル環境を無効にして使ってください。

## ビルド

Apple Silicon の Mac で Xcode 26 以降、Swift 6.2 以降、Rust、リポジトリ指定の Node と pnpm を用意し、依存関係をインストールしたリポジトリのルートで実行します。

```sh
./apps/web/r3code/package.sh
```

Web 単体は `pnpm --dir apps/web run build` で `apps/web/dist` に出力されます。既にビルド済みなら `./apps/web/r3code/package.sh ../dist` で再利用できます。引数はスクリプトのあるディレクトリからの相対パスまたは絶対パスです。

成果物は `apps/web/r3code/target/bundle/R3Code.app` と `R3Code.dmg` です。ローカル検証用のアドホック署名です。一般配布に向けた Developer ID 署名と Apple の公証は行いません。公式アプリの自動更新は適用されません。

## 検証

```sh
pnpm exec effect-tsgo vp check apps/web
pnpm --dir apps/web exec vp test run src/components/r3code src/components/harness
cd apps/web/r3code
MACOSX_DEPLOYMENT_TARGET=14.0 cargo clippy --release --locked -- -D warnings
DYLD_LIBRARY_PATH="$PWD/auth/.build/release" MACOSX_DEPLOYMENT_TARGET=14.0 cargo test --release --locked
```

## ファイル一覧

リポジトリルートから見た変更範囲はすべて `apps/web/` 内です。

| 場所                      | ファイルと役割                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/components/`         | `ChatView.tsx` にタブとバーを配置。 `HostedEmptyState.tsx` は R3Code のときだけ専用ホームを表示                                                                |
| `src/components/harness/` | `Telemetry.tsx`, `metrics.ts`, `TrajectoryView.tsx`, `EventRows.tsx`, `trajectory.ts`, `harness.test.ts`, `Harness.browser.test.tsx`                           |
| `src/components/r3code/`  | `Home.tsx`, `Account.tsx`, `runtime.ts`, `deviceProof.ts`, `session.ts`, `session.test.ts`                                                                     |
| `src/`                    | `branding.ts`, `hostedPairing.ts`, `cloud/dpop.ts`, `cloud/publicConfig.ts`, `cloud/managedAuth.tsx`, `routes/__root.tsx` でリモート起動と既存の接続処理を連携 |
| `r3code/`                 | `Cargo.toml`, `Cargo.lock`, `build.rs`, `tauri.conf.json`, `bridge.js.in`, `src/main.rs`, `src/auth.rs`, `icon.swift`, `package.sh`, `.gitignore`, `README.md` |
| `r3code/auth/`            | `Package.swift`, `Package.resolved`, `Sources/Connect/Connect.swift`, `Sources/Connect/DeviceProof.swift`                                                      |

## 表示値の読み方

- コンテキストは `deriveLatestContextWindowSnapshot` の `usedTokens`、`maxTokens`、`usedPercentage`、`remainingTokens`、`autoCompactThreshold` を使用します。詳細は `lastInputTokens`、`lastCachedInputTokens`、`lastOutputTokens`、`lastReasoningOutputTokens` を優先し、対応する通常値、条件の合う `turnTokenUsage` を参照します。キャッシュ率は同じ計測区間の入力を分母にします。
- 会話とツールは読み込み済みテキストの概算です。ASCII は 4 文字で約 1 トークン、その他は 1 文字で約 1 トークンとし、実測入力から両者を引いた残りを 0 以上に丸めて System / Tools と表示します。生のシステムプロンプトやスキーマは取得しません。
- TPS は `turnTokenUsage.outputTokens` と出力が増加した実測時間を使います。推論を含む出力への二重加算を避けます。最後のリクエストの `tokenUsage.outputTokens` しかない場合はそのメッセージの実測時間のみを使います。ツール待ちや 1.5 秒を超える無更新区間を除外します。値がない場合はダッシュまたは非表示です。
- イベントは `runId`、`providerTurnId`、`item.type`、`status`、`startedAt`、`completedAt` 等の同期済み情報を基に表示します。会話は `user_message` と `assistant_message`、ツールは `command_execution`、`dynamic_tool`、`file_change`、`file_search`、`web_search`、`subagent` を扱います。種類に応じて `toolName`、`input`、`output`、`results`、`result`、`diffStr` 等を参照します。省略されたデータを復元する機能はありません。
