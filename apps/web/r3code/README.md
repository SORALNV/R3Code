# R3Code

T3 Code をベースにした非公式のリモート専用クライアントです。T3 Tools, Inc. との提携関係はありません。Apple Silicon 搭載の macOS 14 以降が対象です。

## セキュリティとプライバシー

**Settings → General → Security & privacy** から、接続先ごとの経路とホストが報告するテレメトリ設定、Studio のアクセス履歴を確認できます。未対応のホストは Unknown と表示します。R3Code アプリでは、製品分析用の端末 ID の送信、自動エラー報告、接続トレースを停止しています。ローカル統計と T3 Connect の認証は利用できます。公式サーバーは別設定です。旧版は起動時に `T3CODE_TELEMETRY_ENABLED=false` を指定します。

- ヘッダーの経路を押すと、接続状態と判別できたホスト名を確認できます。リモートの HTTP には警告を表示します。
- Chat のツール結果や Trajectory の詳細などでは、認識した認証情報を伏せます。元の記録、発言本文、ファイル編集画面の差分、承認するコマンドの原文、マスキングを解除したエクスポートは対象外です。
- リポジトリの `t3.json` からアクションを取り込む際に、コマンドと自動実行の条件を表示します。警告は代表的なパターンに限ります。確認後に取り込むと、設定に応じてホストで自動実行されます。
- [Studio の端末登録と権限設定](../studio/README.md#端末の登録)は、Studio の更新時にも確認してください。

## 接続

別マシン（例: Mac Studio をホスト、MacBook をクライアント）でも、**すでに公式 T3 Code を使っている 1 台の MacBook 内**でも利用できます。既存のプロジェクトをコピーする必要はなく、公式 T3 Code サーバーへそのまま接続します。

1. ホスト Mac（別マシンまたは同じ Mac）で公式 T3 Code を起動し、T3 Connect でホストを公開します。
2. R3Code の **Sign in to T3 Connect → Continue with email** から同じアカウントのメールアドレスと確認コードを入力します。必要に応じて認証アプリのコードも入力します。
3. 接続先のホスト Mac を選択します。ホスト側が承認を要求する場合は、既存の端末から承認します。接続後は **Connection → T3 Connect Account…** で一覧の再表示とサインアウトができます。
4. 直接接続の場合は、ホストの **Settings → Sharing & access** で作成したペアリングリンクを **Add environment → Remote link** に貼り付けます。信頼できるネットワークで使い、可能なら HTTPS を利用してください。

### 直接接続の自動更新

Tailscale HTTPS などで直接ペアリングすると、対応する公式サーバーでは端末の鍵で認証を更新します。新規インストールでは Mac の Secure Enclave を利用し、既存の WebCrypto 鍵でペアリングしている場合はその鍵を維持します。秘密鍵をサーバーに渡すことはありません。

旧版で期限固定の Bearer セッションを作成していた場合は、移行時に一度だけ同じ接続先に新しいリンクでペアリングしてください。公式サーバー 0.1.16 では、接続中は約 1 時間ごとに更新し、最終更新から 30 日間は再接続できます。最終更新から 30 日以上接続しなかった場合や、ホスト側でアクセスを取り消した場合には再ペアリングが必要です。

Rust と Tauri が macOS 標準の WebKit に同梱のフロントエンドを表示します。MacBook 上でサーバーやエージェントを起動する機能はありません。ターミナルやプロジェクト操作は接続先で実行されます。アプリ設定と接続情報は端末上に保持されます。明示的にエクスポートした JSON には会話やツールの内容が含まれます。

T3 Connect の認証は ClerkKit を使い、公式アプリと別のキーチェーン領域に保存します。公開識別子は上流の `.env.example` からビルド時に読み取ります。認証済みユーザーの短命な JWT だけを既存のリレー処理に渡します。ログイン用メールや確認コードは WebView に渡しません。

メール認証に対応しないアカウントでは、**Connection → Open Official Web App in Browser** から公式版を利用できます。公式 Web 版にはフォークの変更は反映されません。公式デスクトップの認証と独自 UI を併用したい場合は **View → Use Custom Frontend…** で `R3Code.app/Contents/Resources/Frontend` を指定できます。公式アプリ側でローカル環境を無効にして使ってください。

## 音声入力

公式デスクトップと同じ Apple Speech のヘルパー（`native/apple-speech`）を同梱し、この Mac 上で文字起こしします。macOS 26 以降が対象です。音声の送り先を一度も選んでいなければ Apple Speech を使い、**Settings → Voice** で接続先のモデルやクラウドへの変更、無効化ができます。初回は macOS のマイク許可を確認し、言語モデルがなければ Apple からダウンロードします。アドホック署名のため、アプリの更新後にマイク許可を再び確認することがあります。

## 履歴の自動読み込み

Trajectory、Context、Stats を開くと、未取得の履歴を順番に読み込みます。取得できた分から表示し、通信エラー時は **Retry history** で再試行できます。履歴が進まない場合は自動取得を止め、**Load more history** を残します。サーバーで削除された出力は復元できません。

## Trajectory タブ

「どの操作で失敗したか」を調べる画面です。**Errors** で絞り込み、該当行を開くと、実行内容と結果を照合できます。**All** に戻すと前後の流れも確認できます。

| 項目                                                     | 読み方                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Input / Model / Tools                                    | 青はユーザーの入力、紫はモデルの応答や報告された思考、黄はツール実行。赤は失敗。下の細い帯は推定した作業フェーズです。               |
| Duration                                                 | オフは各ステップが同じ幅。オンは所要時間が長いほど幅が広くなります。短い操作にも最小幅があります。                                   |
| Turns / Calls                                            | ターン数とツール呼び出し数。Calls を押すとツールだけを表示し、再度押すと解除します。                                                 |
| Time                                                     | 時刻を選ぶスライダー。右に動かすと後の時刻、左に動かすと前の時刻に進み、最も近いイベントを選びます。空白の時間も含みます。           |
| All / Thinking / Reads / Search / Edits / Shell / Agents | 全件、受信した思考、読み取り、検索、編集、コマンド、エージェントの呼び出しに切り替えます。非公開の思考は表示できません。             |
| Errors / Warnings                                        | Errors は失敗と判定した操作、Warnings は繰り返しや遅延などの注意点です。成功した操作にも警告が付く場合があります。                   |
| Search trajectory                                        | ロール、本文、ツール名、取得済みの引数や結果を検索します。Search フィルターは検索ツールの実行だけを表示します。                      |
| Payload / Result / Diff / Timing                         | 行を押すと、渡した引数、実行結果と終了コード、変更差分、時刻と所要時間を確認できます。表示項目は取得できたデータに応じて変わります。 |
| Export                                                   | 現在の絞り込みに該当するイベントを保存します。折りたたんだ行も含みます。                                                             |

色付きのブロックを押すと該当行に移動します。連続した読み取りや検索はまとめて表示します。ビューにフォーカスがあるときのキー操作は次のとおりです。

- `/` で検索、`J` と `K` で次と前のイベントに移動
- `E` で次のエラー、`W` で次の警告、`[` と `]` で前と次のエージェントに移動
- スペースで詳細を開閉、Esc で閉じて選択を解除

## Context タブ

「モデルが一度に参照する内容が、いつ、何で増えたか」を調べます。**Context over time** で急に伸びた棒を押すと、前回の計測または圧縮から増えた内容と大きなツール呼び出しが表示されます。削除された内容があると、追加量と純増量は異なります。

| 項目                          | 読み方                                                                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Current context               | 直近の使用量、上限、使用率。スレッド開始からの累計消費量とは異なります。                                                     |
| Free / Until auto-compact     | Free は上限までの残り。自動圧縮の閾値が分かるときは、その手前までの残りを表示します。                                        |
| Compactions                   | 会話を圧縮した回数。`+` 付きの数値は読み込み済みの範囲で確認できた下限です。                                                 |
| Cache hit                     | 報告された入力のうちキャッシュから再利用した割合。使用率が高くてもキャッシュ率が高いことはあります。                         |
| Growth per turn               | 同じプロバイダースレッドで使用量が増えた回だけを対象にした平均増加量です。                                                   |
| Make-up / Cache               | 同じ時点を、内容別の推定内訳と、キャッシュ済み入力・新規入力・出力の区分で切り替えます。                                     |
| Show table / Show chart       | 表とグラフの切り替え。Change は前の計測点からの増減です。                                                                    |
| Input sent and cache, by turn | ターン中に送った入力の合計と、キャッシュ読み込み、書き込み、非キャッシュ分。複数回の送信があるとコンテキスト上限を超えます。 |
| Context used by each tool     | ツールごとの呼び出し回数、引数と結果の推定トークン数、使用中のコンテキストに占める割合です。                                 |
| Largest items in the context  | 引数と結果の合計が大きい呼び出し上位 10 件。押すと Trajectory に移動します。                                                 |
| Context efficiency · Est.     | 同じ入力・結果の再読み込み、重複出力、失敗時の出力、8,000 トークン以上の出力を推定します。項目は重複するため合算できません。 |

**Make-up の色分け**

- **System / Tools**（Studio 連携時は **System prompt**）はシステム指示やツール定義に相当する推定分です。Studio 未接続時は同じプロバイダースレッドで履歴が揃った非圧縮区間を基に推定します。
- Studio 連携時（Claude / Codex / DeepSeek Harness）は、ローカルのセッションログから **Tool schemas**（組み込みツール定義）、**MCP tools**（MCP ツール定義・指示）、**Skills & instructions**（スキル・CLAUDE.md・開発者指示など）、**Hooks**（実際にコンテキストへ入った Hook 出力）も個別に表示します。
- **Retained after compaction** は圧縮後に残った要約・保持履歴、**Handoff text** は引き継ぎ文です。圧縮時に `afterTokenCount` や要約本文が返らないハーネス（Codex など）でも、圧縮後の残差から推定します。
- **Your messages** は自分の入力、**Replies** はモデルの返答、**Thinking** は報告値に基づく推論分です。
- **Tool calls** はツールに渡した内容、**Tool results** は実行結果です。
- **Other overhead** は履歴が揃っていても分類できない残り（API 書式やトークン推定誤差など）です。黒い **Unknown** は履歴や詳細の不足、出力の期限切れなどで分類できない部分です。

ツールの出力は履歴とは別に `orchestration.getTurnItem` で取得します。同時に 8 件まで、Context は新しい方から 2,000 件ずつ、下部の Ctx は直近 600 件を取得します。残りは Context の **Read more tool output** で取得できます。

## Stats タブ

「どこで時間がかかったか」「編集後にテストを通したか」を確認します。実行中のターンは完了後に時間や速度の集計に入ります。

速度は 2 種類あります。**Output speed** はモデルが書いている間だけの速度、**Including waits** は最初の応答までの待ちも含めた速度です。どちらもツール実行と承認待ちは除きます。チャット下の tok/s は Output speed（記録のないハーネスでは「incl. waits」付きの速度）で、押すと直近とスレッド平均の両方の速度、出力までの待ち、モデル呼び出し数、モデル別の速度を表示します。

**Speed over time** は、ターンごとの tok/s の推移をなめらかな傾向線で表示します。右上で 2 種類の速度を切り替えられます。薄い線が各ターンの値、破線が平均です。線に触れるとそのターンの値が出て、クリックすると Trajectory の該当位置を開きます。
傾向線は同じプロバイダーとモデルが続く区間の中だけでならすので、別のモデルの速度は混ざりません。

| 項目                            | 読み方                                                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Working time / Output           | 各ターンの開始から終了までの時間の合計と、出力トークンの合計です。                                                                                                            |
| Output speed / Including waits  | スレッド全体の平均速度です。Output speed がないハーネスでは「—」を表示します。                                                                                                |
| Wait before output              | リクエストの送信から最初の出力までの平均です。                                                                                                                                |
| Model calls / Output per call   | モデルを呼び出した回数と、1 回あたりの出力トークンです。                                                                                                                      |
| Cache hit                       | 入力に占めるキャッシュ再利用の割合です。                                                                                                                                      |
| Read aloud                      | 変更ファイル数、ツール実行数、失敗数、警告数、検証状況の要約を読み上げます。                                                                                                  |
| Warnings / Command retries      | 連続した失敗、重複出力、遅い呼び出し、急なコンテキスト増加などの警告と、失敗したコマンドを再実行した回数・時間・推定トークン数です。                                          |
| Verification                    | テスト、ビルド、型チェック、ブラウザーテスト、Lint などの実行結果。Before edit は最終編集より前の結果です。Passed は認識できたコマンドの終了コードが 0 だったことを示します。 |
| Work phases · Est.              | 探索、仮説、計画、実行、検証、手直し、結論などの推定分類です。割合は観測したステップ数を基にしています。                                                                      |
| Where the time went             | 生成、ツール、ユーザーの承認・回答待ち、圧縮に時間を分けます。ツールの時刻が不明なターンは内訳から除きます。                                                                  |
| By turn                         | 各ターンの時間、速度、コンテキストの推移。縦軸の単位はそれぞれ違います。                                                                                                      |
| Slowest tool calls / Tools used | 時間のかかった個別の操作と、ツール別の回数・失敗・合計時間です。並列の呼び出しは個別に時間を数えるため、合計が実時間を超えることがあります。                                  |
| Models                          | モデル別のターン数、出力、平均速度、キャッシュ率です。                                                                                                                        |

## プロバイダーとモデルのピン

速度の推移、ターンごとのグラフ、Context の 2 つのグラフ、Trajectory のレーンの上には、どのプロバイダーのどのモデルで実行したかを示すピンが並びます。ピンの位置が切り替わった場所で、次のピンまでが同じモデルです。区間が広ければモデル名も出ます。狭いときは拡大するか、ピンに触れると確認できます。表、Models、Agents の一覧、Analytics の集計にも同じロゴが付きます。

## Agents タブ

「どのエージェントに何を任せ、どこで並列に動いたか」を確認します。インデントが親子関係、横棒が稼働区間です。

| 項目                                   | 読み方                                                           |
| -------------------------------------- | ---------------------------------------------------------------- |
| Agents / Running                       | 確認できたエージェント数と、現在活動中の数です。                 |
| Active time                            | 少なくとも 1 つが動いた時間。重なった時間を 1 回だけ数えます。   |
| Total agent time                       | 各エージェントの稼働時間の合計です。                             |
| Parallel time / Peak parallel          | 2 つ以上が同時に動いた時間と、同時稼働数の最大値です。           |
| Task / Progress / Result               | 行を開いて、依頼内容、途中経過、返答を確認します。               |
| Steps / Tool calls / Errors            | 子スレッドのステップ数、ツール呼び出し数、エラー数です。         |
| Open agent thread / Show in trajectory | 子スレッドを開くか、現在のスレッドで呼び出した箇所に移動します。 |

例えば 2 つのエージェントが同時に 5 分間動くと、Active time は 5 分、Total agent time は 10 分、Parallel time は 5 分、Peak parallel は 2 です。取得範囲は最大 40 スレッド、300 エージェントです。子スレッドのトークン数はそのスレッド全体の値です。

## Analytics とデータの持ち出し

サイドバーの Analytics で対象範囲を選んで分析を開始します。接続先のスレッド一覧から 10、25、50 件単位で取得し、ハーネス、モデル、推論強度、プロジェクト、期間で比較できます。再読み込み率の対象は、直近の履歴で確認できた同一ターン内の読み取りです。類似検索とグループ分けには端末内で計算したテキストとツールの特徴を使います。

Trajectory の Export はフィルター後のイベントを JSON、JSONL、Markdown で保存します。既定でツール結果を除き、機密情報、ホームパス、環境変数をマスクします。自動検出には漏れがあり得るため、共有前に内容を確認してください。Analytics のファイル読み込みは 5 MB までの JSON、JSONL に対応し、端末内のメモリで処理します。R3Code のほか、messages、ShareGPT、SWE-agent 形式の一部を読み込めます。

## グラフの拡大

Context・Stats の棒グラフ、Agents の時間軸、Trajectory のレーン、Settings の Usage グラフは、右上のボタンやトラックパッドのピンチ、⌘ を押しながらのスクロールで横方向に拡大・縮小できます。

表示幅を超えたグラフは、棒をつかんで右にドラッグすると前の時間帯、左にドラッグすると後の時間帯が見えます。全期間が収まっているときは、先に **Zoom in** で拡大してください。**Show all** で全体表示に戻ります。

## ビルド

Apple Silicon の Mac で Xcode 26 以降、Swift 6.2 以降、Rust、リポジトリ指定の Node と pnpm を用意し、依存関係をインストールしたリポジトリのルートで実行します。

```sh
./apps/web/r3code/package.sh
```

Web 単体は `pnpm --dir apps/web run build` で `apps/web/dist` に出力されます。既にビルド済みなら `./apps/web/r3code/package.sh ../dist` で再利用できます。引数はスクリプトのあるディレクトリからの相対パスまたは絶対パスです。

成果物は `apps/web/r3code/target/bundle/R3Code.app`、`R3Code.dmg`、`R3Code.app.tar.gz` です。ローカル検証用のアドホック署名です。一般配布に向けた Developer ID 署名と Apple の公証は行いません。公式アプリの自動更新は適用されません。

## アップデート

サイドバー下部の更新ボタンから、更新の確認、ダウンロード、確認ダイアログを経てインストールと再起動まで行えます。更新元は GitHub Release の `latest.json` と `R3Code.app.tar.gz` です。公開鍵は `tauri.conf.json` の `plugins.updater.pubkey` に埋め込み、ダウンロードしたアーカイブの署名をインストール前に検証します。

署名鍵はリポジトリに置かず、既定では `~/.config/r3code/updater/minisign.pem` に保存します。初回のみ次のように生成します。

```sh
python3 apps/web/r3code/updater_signing.py keygen --key ~/.config/r3code/updater/minisign.pem
```

表示された公開鍵を `tauri.conf.json` の `plugins.updater.pubkey` に設定します。鍵を紛失すると既存ユーザーへ更新を配信できなくなるため、安全な場所に保管してください。`package.sh` は鍵がある場合、アーカイブの署名と `latest.json` を生成します。リリースノートは `R3CODE_RELEASE_NOTES_FILE` で Markdown ファイルを渡すと `latest.json` に反映されます。

```sh
R3CODE_RELEASE_NOTES_FILE=notes.md ./apps/web/r3code/package.sh
```

公開時は `R3Code.dmg`、`R3Code.app.tar.gz`、`R3Code.app.tar.gz.sig`、`latest.json` を同じ Release に添付します。アプリは `https://github.com/SORALNV/R3Code/releases/latest/download/latest.json` を参照します。既存の 0.2.6 以前には自動更新の仕組みがないため、0.2.7 は手動で一度入れ替える必要があります。

### 自動リリース

`main` へ push すると [`.github/workflows/r3code-release.yml`](../../../.github/workflows/r3code-release.yml) が動きます。R3Code または Web アプリに影響する変更があるときは、パッチ版番号を自動で上げて `chore(r3code): release vX.Y.Z [skip release]` を push し、macOS arm64 ランナーでビルド・署名・GitHub Release の更新まで行います。リリースノートは前回の `r3code-v*` リリースからのコミット件名です。

- ドキュメントや CI だけの変更でリリースしたくないときは、コミット件名に `[skip release]` を入れます。
- 署名鍵は GitHub Actions の `R3CODE_UPDATER_KEY` シークレットに保存します。
- 手動でビルドや再リリースをしたいときは Actions の **R3Code Release** を `workflow_dispatch` で実行します（`force` で変更がなくてもリリース）。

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

| 場所                      | ファイルと役割                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/components/`         | `ChatView.tsx` にタブとバーを配置。`Sidebar.tsx` に Analytics を配置。 `HostedEmptyState.tsx` は R3Code のときだけ専用ホームを表示                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/components/harness/` | `Agents.tsx`, `Analytics.tsx`, `WorkInsights.tsx`, `DatasetPanel.tsx`, `ExportButton.tsx`, `ContextEfficiency.tsx`, `Telemetry.tsx`, `metrics.ts`, `usage.ts`, `records.ts`, `studioData.ts`, `Stats.tsx`, `SpeedChart.tsx`, `SpeedDetails.tsx`, `speedCurve.ts`, `sources.tsx`, `sourceModel.ts`, `turnStats.ts`, `ContextView.tsx`, `contextData.ts`, `contextModel.ts`, `parts.tsx`, `zoom.tsx`, `TrajectoryView.tsx`, `Swimlanes.tsx`, `lanes.ts`, `EventRows.tsx`, `trajectory.ts`, `harness.test.ts`, `Harness.browser.test.tsx` |
| `src/components/usage/`   | `UsageProviderChart.tsx` に拡大操作を追加                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/components/r3code/`  | `Home.tsx`, `Account.tsx`, `runtime.ts`, `update.ts`, `update.test.ts`, `deviceProof.ts`, `session.ts`, `session.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/speech/`             | `appleSpeech.ts`, `browserVoiceInput.ts`, `voiceConsent.ts` で R3Code の Apple Speech を接続                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/`                    | `index.css`, `branding.ts`, `hostedPairing.ts`, `cloud/dpop.ts`, `cloud/publicConfig.ts`, `cloud/managedAuth.tsx`, `routes/__root.tsx` でリモート起動と既存の接続処理を連携                                                                                                                                                                                                                                                                                                                                                            |
| `r3code/`                 | `Cargo.toml`, `Cargo.lock`, `build.rs`, `tauri.conf.json`, `bridge.js.in`, `src/main.rs`, `src/auth.rs`, `src/updater.rs`, `updater_signing.py`, `release_tools.py`, `icon.swift`, `package.sh`, `src/speech.rs`, `.gitignore`, `README.md`                                                                                                                                                                                                                                                                                            |
| `r3code/auth/`            | `Package.swift`, `Package.resolved`, `Sources/Connect/Connect.swift`, `Sources/Connect/DeviceProof.swift`                                                                                                                                                                                                                                                                                                                                                                                                                              |

## 表示値の読み方

- コンテキストは `deriveLatestContextWindowSnapshot` の `usedTokens`、`maxTokens`、`usedPercentage`、`remainingTokens`、`autoCompactThreshold` を使用します。詳細は `lastInputTokens`、`lastCachedInputTokens`、`lastOutputTokens`、`lastReasoningOutputTokens` を優先し、対応する通常値、条件の合う `turnTokenUsage` を参照します。キャッシュ率は同じ計測区間の入力を分母にします。
- 内訳は推定です。合計はハーネスの `tokenUsage.usedTokens` で、直近の圧縮より後の本文を ASCII は 4 文字で約 1 トークン、その他は 1 文字で約 1 トークン、画像は 1 枚 1600 トークンとして数えます。思考は `turnTokenUsage.reasoningTokens` です。Studio 連携時は各ハーネスのローカルログから `System prompt`・`Tool schemas`・`MCP tools`・`Skills & instructions`・`Hooks`・圧縮保持分を読み取って配分し、未連携時は非圧縮区間の最小残差を `System / Tools`、圧縮後の残差や `afterTokenCount` を `Retained after compaction` に割り当てます。残りは `Other overhead` です。本文が合計を超える場合は縮めて表示します。
- 累計トークンは、巻き戻していない各ターンの `turnTokenUsage` の合計です。`inputTokens` はキャッシュ分を含むため、非キャッシュ入力は `inputTokens - cachedInputTokens` です。実行中のターンは完了後に加算し、サブエージェント分は含みません。
- R3Code Studio に接続できるときは、各ハーネスが Mac に残した記録から呼び出しごとのトークン数と時刻を読みます。完了したターンのトークン数は T3 Code の値と比べ、多い方を使います。記録の抜けは値を小さくするだけだからです。
- Studio に接続できず、使用量も報告されないハーネス（Mistral Vibe、DeepSeek Harness）の完了ターンは、読み込み済みの本文とツール入力から出力だけを推定し、値に `≈` を付けます。入力は数えません。
- Including waits は、ターンの出力トークンを「ターンの経過時間からツール実行と承認待ちを除いた時間」で割った値です。Output speed は、最初の出力から出力の終わりまでの時間で割った値で、Studio が必要です。Claude、OpenCode、Antigravity、DeepSeek Harness で表示できます。Codex、Mistral Vibe、Pi は出力の開始時刻を記録しないため表示できません。
- ステップはアシスタントの返答 1 件またはツール呼び出し 1 件です。
- 読み込み済みの履歴で足りない場合は `orchestration.getThreadProjection` の `providerTurns`、`runs`、`attempts`、`nodes` を取得します。100 ターンを超えるスレッドの `nodes` はトークン使用量、Stats、Context を開いたときに取得します。下限の値には `+` を付けます。
- イベントは `runId`、`providerTurnId`、`item.type`、`status`、`startedAt`、`completedAt` 等の同期済み情報を基に表示します。会話は `user_message` と `assistant_message`、ツールは `command_execution`、`dynamic_tool`、`file_change`、`file_search`、`web_search`、`subagent` を扱います。種類に応じて `toolName`、`input`、`output`、`results`、`result`、`diffStr` 等を参照します。省略されたデータを復元する機能はありません。
