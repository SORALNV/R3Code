# R3Code Studio

公式 T3 Code が動く Mac に追加する、個人用の読み取り専用ダッシュボードです。公式サーバー・T3 Connect・ペアリング情報・既存の接続 URL は変更しません。Studio 専用の通信には Tailscale が必要です。

## インストール・更新

ログイン中の macOS ユーザーで実行します。Python 3.11 以上（標準ライブラリのみ）、Tailscale CLI、HTTPS と Serve が利用できる tailnet、公式サーバーの既定のデータディレクトリが必要です。更新する場合も Git で最新版を取得して同じスクリプトを実行します。

```sh
git clone https://github.com/SORALNV/R3Code.git
cd R3Code
./apps/web/studio/install.sh
```

1. 表示された HTTPS URL を同じ Tailscale アカウントの端末で開きます。URL は `~/.r3code-studio/url` でも確認できます。
2. 対応版の R3Code で Analytics → R3Code Studio に URL を貼り、Save を押します。Open でブラウザにダッシュボードを開きます。
3. macOS 版 R3Code では Context を開くと同一環境・同一スレッドの記録済みツール出力量を照会します。URL を空にして保存すると連携を解除できます。Studio が停止していても通常の表示と T3 Connect は利用できます。

## 記録と表示

- 公式の `~/.t3/userdata/statev2.sqlite` を SQLite の読み取り専用モードで参照します。起動時に過去の記録を取り込み、以後は約5秒ごとに実行中・直近終了分を確認します。公式の内部テーブル構造に依存するため、更新後は記録時刻を確認してください。
- コンテキストは `tokenUsage` の更新時点を記録します。最新500件を表示します。会話・ツールの推定値は各ターンで観測した本文や入出力から算出します。既に消えた出力、観測の間に失われた情報、非公開のプロンプトは復元できません。
- 使用量と料金はメインエージェントの `turnTokenUsage` を集計します。料金は完全な記録と `usage-model-rates.json` の該当単価がある分のみ。サブスクリプション、割引、長文単価や特殊なキャッシュ保持料金を反映した請求額ではありません。推定速度は終了済みターンの経過時間から重複を除いてツール等の待ち時間を差し引きます。通信やモデル側の待機も含み得ます。
- 実行中の親・子エージェント、未解決の承認・入力要求、直近24時間の失敗、実行中の連続ツール失敗3件を表示します。新規アラートはホストの macOS に通知します。ブラウザ側はページを開いて許可した場合のみ通知します。OS の設定やバックグラウンド制限により遅延・抑制される場合があります。
- 横断検索は公式DBに残る会話・ツール入出力から最大50件を返します。検索結果には機密情報が含まれ得ます。画面共有時はご注意ください。

## アクセスと運用

Tailscale Serve の HTTPS 8454 からループバック 18994 へ転送します。Funnel や他のプロキシで公開しないでください。Serve が付与するログイン ID とインストール時の本人 ID を照合します。ホスト内のプロセスはループバックに直接ヘッダーを送れるため、信頼できる個人用 Mac が前提です。共有マシンには導入しないでください。

ログイン時に LaunchAgent が起動します。実行ファイル、ログイン ID、ログ、識別子・時刻・数値を記録する SQLite は `~/.r3code-studio/` に置きます。会話や検索結果の本文はアーカイブしません。公式DBで削除されたスレッドの集計は次の収集時に除外します。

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
