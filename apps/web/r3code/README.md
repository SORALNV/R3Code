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

## 音声入力

公式デスクトップと同じ Apple Speech のヘルパー（`native/apple-speech`）を同梱し、この Mac 上で文字起こしします。macOS 26 以降が対象です。音声の送り先を一度も選んでいなければ Apple Speech を使い、**Settings → Voice** で接続先のモデルやクラウドへの変更、無効化ができます。初回は macOS のマイク許可を確認し、言語モデルがなければ Apple からダウンロードします。アドホック署名のため、アプリの更新後にマイク許可を再び確認することがあります。

## Context タブ

**Context** は、コンテキストが何で埋まっているかと、その推移を表示します。下のバーの **Ctx** を開いて **コンテキストの詳細を見る** からも開けます。

- 現在のコンテキスト量と内訳、自動圧縮までの残り(上限)、圧縮回数、キャッシュ率、1 ターンの平均増加
- ターンごとと圧縮直前の棒グラフ。色分けは **内訳**(システム / ツール、圧縮後に残った内容、引き継ぎテキスト、その他のオーバーヘッド、不明、思考、あなたのメッセージ、ツール呼び出し、返答、ツール結果)と **キャッシュ**(キャッシュから読み込み、新しい入力、出力)を切り替えます。表でも表示できます。
- ターンごとに送った入力の合計と、キャッシュ読み込み・書き込み・非キャッシュの割合
- 現在のコンテキスト内で、ツールごとの使用量と大きいもの上位 10 件。クリックすると Trajectory の該当位置を開きます。

同期されるイベントはツールの出力を省いているため、このタブと Ctx の内訳を開いたときに `orchestration.getTurnItem` で 1 件ずつ取得します。同時に 8 件まで、Context は新しい方から 2,000 件ずつ、Ctx は直近 600 件を取得します。残りは Context のボタンで取得できます。未取得分があるときは読み込み済みの内容を表示し、残りを「不明」として扱います。

## Stats タブ

Chat と Trajectory の隣の **Stats** は、開いているスレッドを集計します。作業時間・出力・平均速度・キャッシュ率、時間の内訳(生成、ツール、あなたの応答待ち、コンテキスト圧縮)、ターンごとの時間・速度・コンテキスト量、時間がかかったツール呼び出し、ツール別とモデル別の表を表示します。グラフの列や呼び出しをクリックすると Trajectory の該当位置を開きます。時間とトークンはスレッド全体が対象です。ツール名と時間がかかった呼び出しは読み込み済みの履歴だけが対象で、**Load more history** で広げられます。

Stats の作業サマリーでは、繰り返し失敗したコマンド、再試行の時間、編集後のテストや型チェックの結果を確認できます。警告や作業フェーズは履歴からの推定です。成功は判別できたコマンドの終了コードが 0 だったことを表します。読み上げは対応環境でボタンを押したときだけ動作します。

## Trajectory と Agents

Trajectory で時間スライダーやレーンを操作すると、対象のステップに移動します。連続した読み取りや検索はまとめて表示します。行を開くと引数、結果、利用できる差分を確認できます。Thinking は有効にしたときに受信済みの内容だけを表示します。ビューにフォーカスがあるときのキー操作は次のとおりです。

- `/` で検索、`J` と `K` で次と前のイベントに移動
- `E` で次のエラー、`W` で次の警告、`[` と `]` で前と次のエージェントに移動
- スペースで詳細を開閉、Esc で閉じて選択を解除

Agents では、観測できた親子関係、実行時間、同時実行数を確認し、子のスレッドを開けます。最大 40 スレッド、300 エージェントまで取得します。子スレッドのトークン数はそのスレッド全体の値です。

Context のグラフを選ぶと、前回の計測または圧縮以降に増えた内容と、消費量の大きいツールを確認できます。重複、再読み込み、失敗、大きな出力には重なりがあります。推定値を足しても削減できる量にはなりません。

## Analytics とデータの持ち出し

サイドバーの Analytics で対象範囲を選んで分析を開始します。接続先のスレッド一覧から 10、25、50 件単位で取得し、ハーネス、モデル、推論強度、プロジェクト、期間で比較できます。再読み込み率の対象は、直近の履歴で確認できた同一ターン内の読み取りです。類似検索とグループ分けには端末内で計算したテキストとツールの特徴を使います。

Trajectory の Export はフィルター後のイベントを JSON、JSONL、Markdown で保存します。既定でツール結果を除き、機密情報、ホームパス、環境変数をマスクします。自動検出には漏れがあり得るため、共有前に内容を確認してください。Analytics のファイル読み込みは 5 MB までの JSON、JSONL に対応し、端末内のメモリで処理します。R3Code のほか、messages、ShareGPT、SWE-agent 形式の一部を読み込めます。

## グラフの拡大

Context と Stats のグラフ、内訳の帯、Trajectory のレーン、Settings の Usage グラフは、トラックパッドのピンチか ⌘ を押しながらのスクロールで拡大・縮小できます。棒グラフと Usage グラフは右上のボタンでも操作できます。変わるのは横幅だけで、短い期間を大きく見るか、長い期間をまとめて見るかを選べます。拡大中は横にスクロールします。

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

| 場所                      | ファイルと役割                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/components/`         | `ChatView.tsx` にタブとバーを配置。`Sidebar.tsx` に Analytics を配置。 `HostedEmptyState.tsx` は R3Code のときだけ専用ホームを表示                                                                                                                                                                                                                                                               |
| `src/components/harness/` | `Agents.tsx`, `Analytics.tsx`, `WorkInsights.tsx`, `DatasetPanel.tsx`, `ExportButton.tsx`, `ContextEfficiency.tsx`, `Telemetry.tsx`, `metrics.ts`, `usage.ts`, `records.ts`, `Stats.tsx`, `turnStats.ts`, `ContextView.tsx`, `contextData.ts`, `contextModel.ts`, `parts.tsx`, `zoom.tsx`, `TrajectoryView.tsx`, `EventRows.tsx`, `trajectory.ts`, `harness.test.ts`, `Harness.browser.test.tsx` |
| `src/components/usage/`   | `UsageProviderChart.tsx` に拡大操作を追加                                                                                                                                                                                                                                                                                                                                                        |
| `src/components/r3code/`  | `Home.tsx`, `Account.tsx`, `runtime.ts`, `deviceProof.ts`, `session.ts`, `session.test.ts`                                                                                                                                                                                                                                                                                                       |
| `src/speech/`             | `appleSpeech.ts`, `browserVoiceInput.ts`, `voiceConsent.ts` で R3Code の Apple Speech を接続                                                                                                                                                                                                                                                                                                     |
| `src/`                    | `index.css`, `branding.ts`, `hostedPairing.ts`, `cloud/dpop.ts`, `cloud/publicConfig.ts`, `cloud/managedAuth.tsx`, `routes/__root.tsx` でリモート起動と既存の接続処理を連携                                                                                                                                                                                                                      |
| `r3code/`                 | `Cargo.toml`, `Cargo.lock`, `build.rs`, `tauri.conf.json`, `bridge.js.in`, `src/main.rs`, `src/auth.rs`, `icon.swift`, `package.sh`, `src/speech.rs`, `.gitignore`, `README.md`                                                                                                                                                                                                                  |
| `r3code/auth/`            | `Package.swift`, `Package.resolved`, `Sources/Connect/Connect.swift`, `Sources/Connect/DeviceProof.swift`                                                                                                                                                                                                                                                                                        |

## 表示値の読み方

- コンテキストは `deriveLatestContextWindowSnapshot` の `usedTokens`、`maxTokens`、`usedPercentage`、`remainingTokens`、`autoCompactThreshold` を使用します。詳細は `lastInputTokens`、`lastCachedInputTokens`、`lastOutputTokens`、`lastReasoningOutputTokens` を優先し、対応する通常値、条件の合う `turnTokenUsage` を参照します。キャッシュ率は同じ計測区間の入力を分母にします。
- 内訳は推定です。合計はハーネスの `tokenUsage.usedTokens` で、直近の圧縮より後の本文を ASCII は 4 文字で約 1 トークン、その他は 1 文字で約 1 トークン、画像は 1 枚 1600 トークンとして数えます。思考は `turnTokenUsage.reasoningTokens`、システム / ツールは「合計から本文を引いた残り」がスレッド内で最も小さい値です。残りは「要約・引き継ぎ・その他」です。本文が合計を超える場合は縮めて表示します。
- 累計トークンは、巻き戻していない各ターンの `turnTokenUsage` の合計です。`inputTokens` はキャッシュ分を含むため、非キャッシュ入力は `inputTokens - cachedInputTokens` です。実行中のターンは完了後に加算し、サブエージェント分は含みません。
- 使用量を報告しないハーネス（このホストでは Mistral Vibe）の完了ターンは、読み込み済みの本文とツール入力から出力だけを推定し、値に `≈` を付けます。入力は数えません。DeepSeek Harness は応答のあるターンがなく未確認です。
- 速度（tok/s）は、ターンの出力トークンを「ターンの経過時間からツール実行と承認待ちを除いた時間」で割った概算です。最初の応答までの待ちは含みます。
- ステップはアシスタントの返答 1 件またはツール呼び出し 1 件です。
- 読み込み済みの履歴で足りない場合は `orchestration.getThreadProjection` の `providerTurns`、`runs`、`attempts`、`nodes` を取得します。100 ターンを超えるスレッドの `nodes` はトークン使用量、Stats、Context を開いたときに取得します。下限の値には `+` を付けます。
- イベントは `runId`、`providerTurnId`、`item.type`、`status`、`startedAt`、`completedAt` 等の同期済み情報を基に表示します。会話は `user_message` と `assistant_message`、ツールは `command_execution`、`dynamic_tool`、`file_change`、`file_search`、`web_search`、`subagent` を扱います。種類に応じて `toolName`、`input`、`output`、`results`、`result`、`diffStr` 等を参照します。省略されたデータを復元する機能はありません。
