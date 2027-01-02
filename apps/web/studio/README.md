# R3Code Studio

公式 T3 Code が動く Mac に追加する、個人用の読み取り専用ダッシュボードです。公式サーバー・T3 Connect・ペアリング情報・既存の接続 URL は変更しません。Studio 専用の通信には Tailscale が必要です。

## インストール・更新

ログイン中の macOS ユーザーで実行します。Python 3.11 以上（標準ライブラリのみ）、Tailscale CLI、HTTPS と Serve が利用できる tailnet、公式サーバーの既定のデータディレクトリが必要です。更新する場合も Git で最新版を取得して同じスクリプトを実行します。

```sh
git clone https://github.com/SORALNV/R3Code.git
cd R3Code
./apps/web/studio/install.sh
```

macOS 版 R3Code が Tailscale のアドレス（`*.ts.net`）で T3 Code に接続している場合は、同じホストの Studio を自動で見つけるので設定は不要です。別のホストに置いた場合や手動で設定する場合は次のとおりです。

1. 下の「端末の登録」で利用する端末を許可し、表示された HTTPS URL を開きます。URL は `~/.r3code-studio/url` でも確認できます。
2. 対応版の R3Code で Analytics → R3Code Studio に URL を貼り、Save を押します。Open でブラウザにダッシュボードを開きます。
3. macOS 版 R3Code は、表示中のスレッドの速度・トークン数・コンテキスト内訳（`/speed`、`/context`）を照会します。Context を開くと記録済みツール出力量（`/counts`）も照会します。URL を空にして保存すると連携を解除できます。Studio が停止していても通常の表示と T3 Connect は利用できます。

## 端末の登録

初回はホスト自身だけが登録されます。旧版から初めて更新するときも、ホストで次を実行してクライアントを登録してください。再インストール時には既存の権限を維持します。設定は Studio 専用で、公式 T3 Connect の端末登録とは独立しています。

```sh
cd ~/.r3code-studio
python3 access.py devices
# 先頭列の端末 ID を指定。stats は統計とタイトルの閲覧、search は加えて会話・ツール検索も許可
python3 access.py grant <端末ID> stats
python3 access.py grant <端末ID> search
python3 access.py revoke <端末ID>
python3 access.py audit
```

端末名は識別の参考です。Serve のログイン ID と転送元アドレスを Tailscale の同一アカウントのノード一覧（30 秒キャッシュ）で照合し、端末 ID の登録を毎回確認します。照合できない場合は拒否します。検索は端末ごとに 1 分 12 件、ほかの操作は合計 240 件まで。検索結果とタイトルの既知の認証情報を伏せますが、任意の秘密を検出できる保証はありません。

ダッシュボード末尾には自端末の直近 20 件を表示します。監査 DB には時刻・端末 ID のハッシュ先頭 12 桁・操作の種類・HTTP ステータスだけを保存し、起動・記録時に 7 日または 1 万件を超えた分を削除します。本文や検索語は記録しません。数値の履歴には任意で保存期限を設定できます。たとえば `python3 access.py retention 90` で 90 日を過ぎた Studio の集計を削除し、以降は毎日整理します。既定の 0 は無期限です。公式 DB から既に消えた過去の集計は復元できません。

## 記録と表示

- 公式の `~/.t3/userdata/statev2.sqlite` を SQLite の読み取り専用モードで参照します。起動時に過去の記録を取り込み、以後は約5秒ごとに実行中・直近終了分を確認します。公式の内部テーブル構造に依存するため、更新後は記録時刻を確認してください。
- コンテキストは `tokenUsage` の更新時点を記録します。最新500件を表示します。会話・ツールの推定値は各ターンで観測した本文や入出力から算出します。既に消えた出力、観測の間に失われた情報、非公開のプロンプトは復元できません。
- 使用量と料金はメインエージェントの `turnTokenUsage` を集計します。料金は完全な記録と `usage-model-rates.json` の該当単価がある分のみ。サブスクリプション、割引、長文単価や特殊なキャッシュ保持料金を反映した請求額ではありません。推定速度は終了済みターンの経過時間から重複を除いてツール等の待ち時間を差し引きます。通信やモデル側の待機も含み得ます。
- コスト診断（`/insights`）は、T3 のターン記録と圧縮項目からキャッシュ書き込み・読み取りの割合、待機後の次ターンコスト、圧縮回数、キャッシュ書き込みの多いスレッドを集計します。Claude のキャッシュ書き込みは1時間 TTL の単価で概算し、単価不明のモデルは除外します。
- 速度・トークン数・コンテキスト内訳は、各ハーネスがこの Mac に残した記録（下表）を読み取り専用で参照します。返すのは件数・カテゴリ別の推定トークン数・秒数だけで、本文は返しません。実行中のターンは5秒ごとに読み直し、追記された分だけを読みます。
- コンテキスト内訳（`/context`）は、Claude（`api-request-shape`・`compact_boundary`・各種 attachment）、Codex（`base_instructions`・`additional_tools`・`developer` 指示・`compacted.replacement_history`）、DeepSeek Harness（`system/message`・`request/header.tools`）から `System prompt`・`Tool schemas`・`MCP tools`・`Skills & instructions`・`Hooks`・`Compaction` 保持分を算出します。未対応ハーネスはクライアント側の推定にフォールバックします。
- 実行中の親・子エージェント、未解決の承認・入力要求、直近24時間の失敗、実行中の連続ツール失敗3件を表示します。新規アラートはホストの macOS に通知します。ブラウザ側はページを開いて許可した場合のみ通知します。OS の設定やバックグラウンド制限により遅延・抑制される場合があります。
- 横断検索は公式DBに残る会話・ツール入出力から最大50件を返します。検索結果には機密情報が含まれ得ます。画面共有時はご注意ください。

| ハーネス         | 参照する記録                                                          | 出力中の速度                                                                                                                               | コンテキスト内訳（`/context`）                             |
| ---------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Claude           | `~/.t3/userdata/logs/provider/`、`~/.claude/projects/`                | あり。T3 のログが消えた古いターンは出力までの待ちが不明                                                                                    | あり（System / Tools / MCP / Skills・指示 / Hooks / 圧縮） |
| OpenCode         | `~/.local/share/opencode/opencode.db`                                 | あり                                                                                                                                       | クライアント推定にフォールバック                           |
| Antigravity      | `~/.t3/userdata/providers/antigravity/` または `~/.gemini/` の会話 DB | あり。一度にまとめて届いた応答は除外                                                                                                       | クライアント推定にフォールバック                           |
| DeepSeek Harness | `~/.dsh/sessions/`                                                    | あり                                                                                                                                       | あり（System / Tools / MCP）                               |
| Codex            | `~/.codex/sessions/`、`~/.codex/archived_sessions/`                   | なし（トークン数のみ）                                                                                                                     | あり（System / Tools / MCP / 指示 / 圧縮）                 |
| Mistral Vibe     | `~/.vibe/logs/session/unified/`                                       | なし（トークン数のみ）。Vibe が削除した古い journal 分は `listing-summary.json` の累計 `tokenUsage` から補完（時刻はセッション期間に按分） | クライアント推定にフォールバック                           |
| Pi               | `~/.pi/agent/sessions/`                                               | なし（トークン数のみ）。実際のセッションでは未確認                                                                                         | クライアント推定にフォールバック                           |

これらは各ハーネスの内部形式なので、更新で変わると該当するハーネスだけ従来の概算に戻ります。Python 3.13 以前では DeepSeek Harness と圧縮された Codex の記録を読むために `zstd` コマンドも必要です。

## アクセスと運用

Tailscale Serve の HTTPS 8454 からループバック 18994 へ転送します。Funnel や他のプロキシで公開しないでください。R3Code アプリは `GET /health` で Studio の機能バージョン（`{"version":"1"}`）を確認できます。他の API と同じ端末認証と `X-R3-Studio` ヘッダーが必要です。Serve が付与するログイン ID とインストール時の本人 ID を照合します。ホスト内のプロセスはループバックに直接ヘッダーを送れるため、信頼できる個人用 Mac が前提です。共有マシンには導入しないでください。

ログイン時に LaunchAgent が起動します。実行ファイル、ログイン ID、ログ、識別子・時刻・数値を記録する SQLite は `~/.r3code-studio/` に置きます。会話や検索結果の本文はアーカイブしません。公式DBで削除されたスレッドの集計は応答から除外し、アーカイブの数値記録は保持します。

```sh
# テスト用の一時DBで検証
(cd apps/web/studio && python3 -B -m unittest)
# 起動状態とエラーを確認
launchctl print "gui/$(id -u)/local.r3code.studio"
tail ~/.r3code-studio/service.log
# 専用の Serve 設定と LaunchAgent を解除。ローカルデータは保持
./apps/web/studio/install.sh uninstall
```

## Mistral Vibe の月間利用枠

Mac Studio で uv 版 Mistral Vibe がログイン済みの場合、Studio は Vibe に同梱された課金情報取得機能でプラン名、月間使用率、リセット日時、従量課金の有無を照会します。Vibe の Python は `~/.local/share/uv/tools/mistral-vibe/bin/python` を使用します。認証情報を T3 や Studio にコピーしません。成功時は60秒間、取得失敗時は20秒間だけメモリにキャッシュします。

公式 T3 の HTTP quota source 対応版では、Studio のインストール後に次のコマンドで **Usage → Limits** にも表示できます。

```sh
python3 apps/web/studio/vibe_source.py enable
```

この操作は `~/.t3/userdata/settings.json` の `usageLimitSources` に専用の取得先を追加します。T3 はホスト内の `http://127.0.0.1:18994/vibe-quota` を読み取ります。同じホストのプロセスもこのプラン名・利用率・リセット日時を参照できます。プラン未対応や権限不足、Vibe の内部 API 変更で取得できない場合は利用率を表示しません。従量課金による100%超過分は Studio の使用済み欄で確認してください。

連携解除時や Studio のアンインストール前は次を実行します。

```sh
python3 apps/web/studio/vibe_source.py disable
```

## Fireworks Nexus の利用枠

Mac Studio で Nexus CLI がログイン済みの場合、Studio は Nexus の利用枠 API からプラン名、5時間枠と月間枠の使用率・リセット日時、従量課金の有無を照会します。認証情報は `~/.dsh/nexus/` の既存ファイルまたは macOS キーチェーンの Nexus 保存鍵を読み取り、T3 や Studio にコピーしません。成功時は60秒間、取得失敗時は20秒間だけメモリにキャッシュします。

公式 T3 の HTTP quota source 対応版では、Studio のインストール後に次のコマンドで **Usage → Limits** にも表示できます。

```sh
python3 apps/web/studio/nexus_source.py enable
```

この操作は `~/.t3/userdata/settings.json` の `usageLimitSources` に `Fireworks Nexus` の取得先を追加します。T3 はホスト内の `http://127.0.0.1:18994/nexus-quota` を読み取ります。連携解除時や Studio のアンインストール前は次を実行します。

```sh
python3 apps/web/studio/nexus_source.py disable
```
