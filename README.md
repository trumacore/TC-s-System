# TC’s System

現場で拾った数量を材料・費用の計算と見積書に使う、単一 HTML のアプリ。配布先の入口は引き続き [index.html](index.html)。現場で使う端末に開発環境は不要。

[基本設計方針・実装との差分・受入条件](ARCHITECTURE.md)

## 開発手順

Node.js 24.24.0 の標準機能のみで生成できる。初回の clone 後やレビュー時は、まず次を実行する。ファイルは書き換わらない。

```sh
node tools/build.mjs --check
```

変更するときは `_src/` を編集し、次の順に実行する。生成した `index.html` を差分とともに確認し、ソースと同じ PR に含める。直接編集した配布物は再生成で上書きされる。

```sh
node tools/build.mjs
node tools/build.mjs --check
node --test tests/build.test.mjs
git diff -- index.html
```

従来の JavaScript をモジュール単位で保管している。`dist/` は既存のモジュール ID で、ここにある JS が編集対象。ビルドは TypeScript の変換や外部パッケージの取得を行わない。

| 変更箇所 | 編集するファイル |
|---|---|
| 数量拾い、材料計算、売上・原価の連携 | `_src/dist/takeoff.js`、`calc.js`、`connection.js` |
| 見積・数量の出力 | `_src/dist/output.js` |
| データの検証と保存 | `_src/dist/storage-validation.js`、`store.js`、`indexeddb.js` |
| 画面操作と表示 | `_src/web/app.js`、`_src/web/app.css` |
| HTML の枠、起動エラー表示、モジュールの読み込み | `_src/template.html` |
| APP・CORE の版番号、JS の読み込み表の並び | `_src/manifest.json` |

新しい JS は `dist/` または `web/` に置き、相対パスを一覧へ一度だけ追加する。ファイルは UTF-8、改行は LF で保存する。テンプレートには APP がタイトルとフッターの 2 か所、CORE、CSS、MODULES が各 1 か所ある。更新判定ではフッターの APP 番号を読むため、版番号は数字 3 組の形式を維持する。保存形式の版は別に管理する。

## 配布前の検証

1. [回帰テスト](tests/README.md) を実行する。PR の CI はチェックアウトした HTML を一旦退避し、ソースから再生成したファイルとの完全一致を確認する。そのファイルで計算・画面・復元を検証する。
2. PR の対象コミット、テストしたマージ候補の SHA、APP・CORE、HTML の SHA-256、テスト結果を Actions の実行概要で確認する。日時やコミット情報は HTML に埋め込まない。
3. `main` へのマージで Pages の配信が起動する。マージと配信をオーナーが承認した後に進める。配信後は実際のマージ SHA と Pages の結果を記録し、公開 URL から取得した HTML と承認済みの配布物を照合する。
4. 差異があれば次の配信を止め、対象コミット、Pages の実行、取得したファイルの順に確認する。切り戻す場合は直前の検証済みソースと配布物を戻す PR を準備し、保存互換性と版判定を確認する。端末のデータ削除やバックアップの全置換は切り戻しに含めない。

### F-006C の初回照合基準

[分割前のコミット](https://github.com/trumacore/TC-s-System/commit/2ea98138cac576cfeae1ae852caebaa8000728fd) は APP 0.9.10、CORE 0.7.8。HTML は 247,449 バイト、SHA-256 は `3dae1d5e661aed5c33efcd263f094dade42414b88c70ea30199658c83e4b3620`。この値は初回の同一性確認用。以降の変更では各 PR の配布物と再生成結果を比較する。
