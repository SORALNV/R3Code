<h1 align="center">R3Code</h1>

<p align="center">
  T3 Code のソースコードをベースにした、非公式の macOS リモートクライアント &amp; エージェント分析ツール
</p>

<p align="center">
  <a href="https://github.com/SORALNV/R3Code/releases/latest"><strong>最新リリースをダウンロード (DMG)</strong></a> ·
  <a href="./apps/web/r3code/README.md">詳細ガイド</a> ·
  <a href="./apps/web/studio/README.md">R3Code Studio</a> ·
  <a href="https://github.com/pingdotgg/t3code">公式 T3 Code</a>
</p>

> [!NOTE]
> **非公式フォークについて**
> R3Code は MIT ライセンスで公開されている T3 Code のソースコードから派生した**非公式プロジェクト**です。T3 Tools, Inc. との提携・推奨・保守関係はありません。公式版は [t3.codes](https://t3.codes) / [pingdotgg/t3code](https://github.com/pingdotgg/t3code) をご覧ください。

---

## R3Code とは

**R3Code** は、Apple Silicon 搭載 Mac（macOS 14 以降）向けの軽量なネイティブクライアント（Rust + Tauri + macOS 標準 WebKit）です。

公式 T3 Code サーバーや **T3 Connect** との互換性を維持したまま、コーディングエージェントの動作を詳しく振り返るための可視化・分析画面を追加しています。R3Code 単体にはサーバー機能を含まないため、プロジェクトやエージェントの実行は接続先の公式 T3 Code サーバーが行います。

### 使える構成

既存の T3 Code 環境をそのまま活かせます。プロジェクトの移行やコピーは不要です。

```text
パターン A：ホスト Mac + クライアント Mac（2 台構成）
  ホスト Mac（例: Mac Studio） : 公式 T3 Code（サーバー実行） [+ 任意で R3Code Studio]
  クライアント Mac（MacBook）  : R3Code（T3 Connect または Tailscale HTTPS で接続）

パターン B：1 台の MacBook だけで使う（既存 T3 Code と併用）
  自分の MacBook（Apple Silicon）
    ├── 公式 T3 Code : 既存のプロジェクトとエージェントをそのまま実行
    └── R3Code       : 同じ Mac の公式 T3 Code へ接続して操作・分析
```

---

## 主な機能

| 機能                     | 概要                                                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Trajectory タブ**      | 入力・思考・ツール実行・エラーを時系列のレーンで表示。エラー/警告フィルタ、横断検索、時間スライダー、マスキング付きエクスポートに対応                                                                        |
| **Context タブ**         | コンテキスト消費の推移、ツール別使用量、再読み込み・重複出力の検出、Compaction 後の保持量を表示。Studio 連携時は `System prompt` / `Tool schemas` / `MCP tools` / `Skills & instructions` / `Hooks` まで分解 |
| **Stats タブ**           | ターンごとの TPS（tok/s）推移を滑らかな傾向線で表示（**Output speed** / **Including waits** 切替・モデル切替ピン付き）。所要時間内訳、リトライ回数、テスト検証状況を集計                                     |
| **Agents タブ**          | サブエージェントの親子関係、並列稼働区間、同時稼働数の最大値をタイムラインで表示                                                                                                                             |
| **Analytics**            | 複数スレッドを横断してハーネス・モデル・推論強度ごとの効率を比較。JSON / JSONL データセットのローカル読み込みにも対応                                                                                        |
| **アプリ内アップデート** | サイドバー下部の更新ボタンから GitHub Release の署名付きアーカイブを検証して更新・再起動（v0.2.7 以降）                                                                                                      |
| **オンデバイス音声入力** | Apple Speech ヘルパーを同梱し、macOS 26 以降でローカル文字起こしに対応                                                                                                                                       |

各タブの詳しい見方とキーボードショートカットは [**詳細ガイド（apps/web/r3code/README.md）**](./apps/web/r3code/README.md) を参照してください。

---

## クイックスタート

### 1. アプリをインストール

1. [**Releases**](https://github.com/SORALNV/R3Code/releases/latest) から最新の **`R3Code.dmg`** をダウンロードします（Apple Silicon Mac / macOS 14 以降）。
2. DMG を開き、`R3Code.app` を `Applications` フォルダへドラッグします。
   - ※ 配布ビルドはアドホック署名であり、Apple の公証は受けていません。初回起動時に確認が出た場合は、macOS の「プライバシーとセキュリティ」から許可してください。

### 2. 公式 T3 Code サーバーに接続

ホスト側（別マシン、または同じ MacBook）で公式 T3 Code を起動した状態で接続します。

- **T3 Connect で接続**: ホスト側で T3 Connect を有効にし、R3Code の **Sign in to T3 Connect → Continue with email** から同じアカウントでログインしてホストを選択します。
- **直接接続（Tailscale HTTPS / LAN）**: ホスト側の **Settings → Sharing & access** で作成したペアリングリンクを、R3Code の **Add environment → Remote link** に貼り付けます。対応サーバーでは Secure Enclave 鍵で認証を自動更新します。

### 3. アップデート

v0.2.7 以降は、サイドバー下部の更新ボタン（上向き矢印）から **更新確認 → ダウンロード → 署名検証 → インストール・再起動** までアプリ内で完結します。v0.2.6 以前を使っている場合のみ、一度最新の DMG から手動で置き換えてください。

---

## オプション：R3Code Studio（ホスト Mac 補助サービス）

ホスト Mac に読み取り専用の軽量サービス [**R3Code Studio**](./apps/web/studio/README.md) を追加すると、公式 T3 Code サーバーや T3 Connect の設定を一切変更せずに、次の機能が拡張されます（Tailscale 環境向け）。

- **実測の出力速度（Output speed）**: Claude / OpenCode / Antigravity / DeepSeek Harness のローカル記録から、待ち時間を除いた純粋な生成速度を計測
- **Context の詳細内訳**: Claude / Codex / DeepSeek Harness のセッションログから、`Other overhead` に隠れていた `System prompt`・`Tool schemas`・`MCP tools`・`Skills & instructions`・`Hooks`・`Compaction` 保持分を可視化
- **ダッシュボード機能**: 全スレッドのトークン・推定コスト集計、会話・ツール出力の横断検索、承認待ち・エラー通知、Mistral Vibe 月間利用枠の Usage 表示

```sh
git clone https://github.com/SORALNV/R3Code.git
cd R3Code
./apps/web/studio/install.sh
```

R3Code が Tailscale のホスト（`*.ts.net`）へ接続している場合は、同じホスト上の Studio を自動で検出します。詳しくは [**apps/web/studio/README.md**](./apps/web/studio/README.md) をご覧ください。

---

## 開発・ビルド・自動リリース

開発時は [R3Code の変更範囲と障害対応](./docs/operations/r3code.md) を確認してください。DMG の更新でホストの T3 Code は変更されません。このリポジトリのサーバー独自機能（利用枠に応じた自動停止、設定チャット用の追加ツール、保存時のフォルダ検出の時間制限）は公式サーバー単体には追加されません。

Apple Silicon Mac（Xcode 26 / Swift 6.2、Rust、Node / pnpm）でルートディレクトリからビルドできます。

```sh
./apps/web/r3code/package.sh
```

`main` ブランチへ push すると [`.github/workflows/r3code-release.yml`](./.github/workflows/r3code-release.yml) が自動でパッチ版番号を更新し、ビルド・署名・GitHub Release（`R3Code.dmg` / `R3Code.app.tar.gz` / `.sig` / `latest.json`）の公開まで行います。ドキュメントや CI のみの変更はコミット件名に `[skip release]` を付けてスキップします。

ビルド詳細・署名鍵・検証コマンドは [**apps/web/r3code/README.md**](./apps/web/r3code/README.md) を参照してください。

---

## ドキュメント

- [**R3Code 詳細ガイド**](./apps/web/r3code/README.md) — 接続方式、各タブの読み方、アップデート、ビルド、検証
- [**R3Code Studio ガイド**](./apps/web/studio/README.md) — ホスト Mac 補助サービスの導入、対応ハーネス、運用、Mistral Vibe 利用枠連携
- [**上流 T3 Code ドキュメント**](./docs/README.md) — ベースとなっている T3 Code の仕様・内部設計

## ライセンスと商標

- ソースコードは [**MIT License**](./LICENSE) で提供されます。
- MIT ライセンスはソースコードにのみ適用され、T3 Tools, Inc. の商標・ロゴ・ブランド資産の使用権を付与するものではありません。詳細は [**TRADEMARK.md**](./TRADEMARK.md) を参照してください。
