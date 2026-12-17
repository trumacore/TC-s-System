# TC's System の回帰テスト

F-001 の合成データと検証手順から、F-002A の受入条件と周辺の互換性検査を常設化した。リポジトリのルートで実行する。公開版への接続、実データ、ビルドは不要。

## CORE

Node.js 24 で確認。追加パッケージは不要。

```sh
node tests/core.test.cjs
```

配布用の `index.html` に含まれるモジュールローダーを使い、画面の起動前に `dist/index.js` を読み込む。信頼できるチェックアウトでのみ実行する。バンドル形式を変える際は読込箇所も確認する。

- m と個の分離、部分売上、単価ゼロ、厳密な見積、税、端数
- 同一材料の合算、333 ml ちょうどと微小超過、プライマー参考値と手動指定
- 旧形式のバックアップ復元、十進単位変換、小数 mm と変換不能な値

## Chromium 画面テスト

Python 3.12 と Playwright 1.62.0 で確認。初回は必要に応じて、リポジトリ外の仮想環境で準備する。

```sh
python3 -m venv ../tc-test-env
. ../tc-test-env/bin/activate
python -m pip install playwright==1.62.0
python -m playwright install chromium
python tests/quantity_ui.py
```

インストール済みの Chromium を指定する場合はブラウザーのダウンロードを省略できる。今回の Linux 環境では次のコマンドを使用した。

```sh
CHROMIUM_PATH=/usr/bin/chromium python tests/quantity_ui.py
```

各テストは独立したブラウザーコンテキストを使用する。検証用 URL にはローカルの HTML を応答し、その他のリクエストは遮断する。合成データを IndexedDB に投入し、再読込、画面操作、保存値、見積プレビュー、ダウンロードした数量 CSV を検査する。画面は 390 × 844 px。iPhone 実機や Safari の確認は別途必要。

| シナリオ | 期待値 |
|---|---|
| 直接入力 2.007 m × 3 と 639 mm、幅 5 mm・深さ 10 mm | CSV は 6.66 m、333 ml 材が 1 本、900 円 |
| 直接入力 1.015 m × 12、650 円/m | 税抜 7,917 円 |
| 直線 80,000 mm × 2 → 直接入力 | 通常・簡易とも 160 m、保存後 160,000 mm × 1 |
| 開口周長 2,000 × 1,000 mm × 3 → 直接入力 | 通常・簡易とも 18 m |
| 編集中の寸法・個数変更 | 切替直前の入力を反映し、直接入力で上書き可能 |
| 個数のみ、0 個、寸法未入力 | 延長を自動入力しない |
| 確認をキャンセル | 履歴・保存データを変更しない |
| 旧データの読込・名称編集 | 保存済み 2007.0000000000002 mm を補正しない |

## 修正前の再現

テストだけを追加したコミット `f6353899ac47c6a74b4f570c5e2d28cfd2f9a2ef` を別の作業ディレクトリに展開すれば、現在の作業を切り替えずに再現できる。

```sh
git worktree add --detach ../tc-before-f002a f6353899ac47c6a74b4f570c5e2d28cfd2f9a2ef
cd ../tc-before-f002a
node tests/core.test.cjs
python tests/quantity_ui.py
```

この時点では CORE 5 件が成功し、画面 16 件中 9 件が失敗した。修正後は単位変換の直接検査 2 件を追加し、材料費の表示検査も強化した。常設テストと F-001 の一時監査 122 件は範囲が異なる。

## F-002B　連続カウントと保存負荷

上記と同じ Python・Chromium 環境で、リポジトリのルートから実行する。Playwright 版の Chromium では先頭の `CHROMIUM_PATH=/usr/bin/chromium` を省略する。

```sh
node tests/core.test.cjs
CHROMIUM_PATH=/usr/bin/chromium python -B tests/quantity_ui.py
CHROMIUM_PATH=/usr/bin/chromium python -B tests/count_ui.py
```

F-002B のテストは 15 件。履歴別の測定は 4 条件を 1 件として数える。テストごとに新しいブラウザーコンテキストと合成データを用い、アプリの IndexedDB 保存処理を通す。

- 同一タスク内の連続クリックで、保存が完了する前の表示、複数カードの＋／−、0 下限、反復入力、再読込後の履歴と総量を検査する。
- 保存中の編集・削除・画面遷移、JSON バックアップ、同じカウンター ID を持つ別現場への切替を検査する。
- 失敗時は画面に未保存の操作数と項目別の増減回数を表示する。別タブとの競合では最新状態に反映する前に確認する。対象の削除、寸法等の変更、0 未満になる再適用は停止する。
- 容量不足はテスト用の `put` で `QuotaExceededError` を発生させる。書込中断には実際のトランザクションの `abort()` を使う。複製失敗も注入し、保存済み分の再加算がないか調べる。端末を実際に満杯にはしない。

### 修正前の再現

[テスト先行コミット](https://github.com/trumacore/TC-s-System/commit/54874eef0034f4464d0f1b4e2cf17cee37a66d17) で以下の 3 件を実行した。初期値 2 の 2 連打は 3 で停止し、混在入力の即時表示も失敗した。通常負荷での約 200 ms 間隔の 2 回は全履歴条件で成功した。

```sh
git worktree add --detach ../tc-before-f002b 54874eef0034f4464d0f1b4e2cf17cee37a66d17
cd ../tc-before-f002b
CHROMIUM_PATH=/usr/bin/chromium python -B tests/count_ui.py Counts.test_two_clicks_persist Counts.test_order_floor_cards_and_reload Counts.test_timed_pair
```

### 保存時間とデータ量の測定

修正後の作業ディレクトリで、以下のコマンドで測定だけを繰り返せる。

```sh
CHROMIUM_PATH=/usr/bin/chromium python -B tests/count_ui.py Counts.test_timed_pair
```

1 現場、1 グループ、2 カード（1,500 mm × 1,000、部品 0 個）、履歴は初版を含む。各条件で合成データを再投入し、Playwright のマウス入力で同じ＋ボタンを 2 回押す。クリックはブラウザーが受け取った信頼済みイベントを測る。合格条件は保存値 1,002、履歴増分と書込完了数の一致、最新履歴と現在データの一致。

| 出力 | 定義 |
|---|---|
| history / bytes | 入力前の履歴数と、空白を省いたワークスペース JSON の UTF-8 バイト数。IndexedDB の物理使用量は含まない |
| interval | 実際のクリック間隔（ms） |
| first / last | 1 回目のクリックから最初／最後の IndexedDB 書込完了イベントまで（ms、performance.now） |
| writes / count | 完了した書込数と最終保存個数 |
| hold=True | 別接続で書込トランザクションを 2 回目のクリック後まで保持する。保存前の表示 1,002 と未保存 2 件も検査する。通常の速度比較からは除外する |

### 保存と復旧の範囲

最初の入力を保存し、保存中に届いた操作は順に適用して次の保存にまとめる。履歴は成功した保存ごとに 1 版ずつ増えるため、タップ数と一致しない場合がある。待機中の編集や遷移は最初の 1 操作を保持し、保存完了後に実行する。保存失敗時はこの待機操作を取り消し、利用者が再試行または破棄を選ぶまでカウントを止める。

未保存の操作はタブのメモリ内だけにある。離脱警告を要求するが、ブラウザーの強制終了、OS によるタブ破棄、警告を無視した再読込では未保存分を復元できない。保存済みの履歴は削除しない。実機 Safari での動作と端末の容量限界は別途確認する。

### F-002B の実測値

Debian 13、Chromium 156.0.8078.79、Python 3.12.14、Playwright 1.62.0、390 × 844 px のヘッドレス環境。各条件 3 回の中央値。各試行で 2 クリック、2 回の書込完了、保存値 1,002 を確認した。完了時刻の基準はいずれも最初のクリック。

| 履歴数 | 入力前の JSON（B） | クリック間隔（ms） | 最初の保存完了（ms） | 最後の保存完了（ms） |
|---:|---:|---:|---:|---:|
| 1 | 1,619 | 199.8 | 11.5 | 213.3 |
| 201 | 164,607 | 202.9 | 33.9 | 230.5 |
| 1,001 | 817,411 | 201.3 | 88.6 | 288.5 |
| 1,001（書込待ちを注入） | 817,411 | 200.4 | 294.6 | 376.6 |

履歴が増えると全履歴の検証・複製・書込の負荷が増す。測定結果はこの合成データと環境での観測値であり、実機の性能保証や履歴件数の上限には使えない。

## F-003　見積書の品目名・税区分・作成日

上記の環境を使い、リポジトリのルートで実行する。ブラウザー検証では配布用 HTML と合成した現場データを使用し、実際にダウンロードした CSV を Python の csv モジュール、HTML を Chromium の DOMParser で読み取る。

```sh
node tests/core.test.cjs
CHROMIUM_PATH=/usr/bin/chromium python -B tests/quantity_ui.py
CHROMIUM_PATH=/usr/bin/chromium python -B tests/count_ui.py
CHROMIUM_PATH=/usr/bin/chromium python -B tests/quote_ui.py
```

Playwright で導入した Chromium を使う場合は `CHROMIUM_PATH=/usr/bin/chromium` を省略する。日付処理は `TZ=America/Los_Angeles node tests/core.test.cjs` でも確認できる。

### 修正前の再現

[テスト先行コミット](https://github.com/trumacore/TC-s-System/commit/c5c0d737c888b99aedcac50ddca26dcad7f05a22) ではアプリ本体が F-002B のままである。次の手順で比較できる。

```sh
git worktree add --detach ../tc-before-f003 c5c0d737c888b99aedcac50ddca26dcad7f05a22
cd ../tc-before-f003
node tests/core.test.cjs
CHROMIUM_PATH=/usr/bin/chromium python -B tests/quote_ui.py \
  QuoteUI.test_manual_rename QuoteUI.test_linked_saved_names \
  QuoteUI.test_override_same_name_and_reordered_lines \
  QuoteUI.test_unspecified_requires_explicit_tax QuoteUI.test_clear_saved_tax \
  QuoteUI.test_jst_document_date
```

修正前は CORE 13 件中 11 件成功・2 件失敗。画面は 6 メソッド中 1 件成功・5 件失敗。同名の名称変更は連携と単独でそれぞれ失敗するため、unittest の失敗記録は計 6 件。

| 試験 | 旧版の動作 | 修正後の期待値 |
|---|---|---|
| 単独計算で「目地」を「新工事」に変更して保存 | 施工単価設定に「目地」が残る | 同名で連動していた単一の単価明細は「新工事」となり、単価と参照を維持 |
| 連携・単独それぞれで売上名を同名にして順序変更 | 出力名欄が 0 件 | 別々の見積名と税区分が明細 ID に対応し、出力操作で保存データは変わらない |
| 全明細を税区分未指定にする | 一律 10% で出力できる | 明示的な指定まで見積 HTML・明細 CSV を無効化。数量 CSV は独立 |
| 保存済み 10% を明細指定で未指定に戻す | 10% のまま出力できる | 古い合計を消し正式出力を停止 |
| 2026-12-17T22:00:00Z に作成 | HTML が 12 月 17 日 | プレビュー・帳票とも日本時間の 12 月 18 日。保存時刻は変更しない |

### 判定の根拠

- 見積の既定名は施工単価設定の売上明細名。単独明細の改名を利用者が保存したときだけ、旧品目名と一致し、参照が 1 件の単価明細に改名を反映する。一式・複数参照・別名は維持する。過去の名称の相違は自動補正せず画面に注意を表示する。「明細の品目名・税区分」で指定した名前は今回の出力にだけ適用する。
- 税区分は「元の税区分を使用」を初期値とし、明細ごとの指定と全明細への一括指定を分ける。既存の F-002A の 7,917 円の検査には、未指定時の出力停止と 10% を明示選択する操作を追加した。端数処理・税計算と CSV の列構成は維持した。
- 作成日は正確な作成時刻から Asia/Tokyo で表示する。プレビューは画面表示・入力・出力時に再計算する。開いたまま日付が変わった場合も、出力時は同じスナップショットでプレビューと帳票を生成する。
- 実機 iPhone / Safari と印刷時の改ページはこの検査に含まない。
