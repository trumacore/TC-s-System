# TC's System の回帰テスト

F-001 の合成データと検証手順から、F-002A の受入条件と周辺の互換性検査を常設化した。リポジトリのルートで実行する。公開版への接続や実データは不要。ソースを変更した場合は、先に[開発手順](../README.md)に沿って配布物を再生成する。

## F-006B・C　PR ごとの自動回帰テスト

CI は一度 HTML を退避し、ソースから生成した HTML とバイト単位で比較する。不一致なら配布物の差分を確認する。ローカルの `tests/run_ci.py` は既存 HTML を上書きせずに `--check` を実行する。ビルドの 6 件だけなら `node --test tests/build.test.mjs` で実行できる。作業用のコピーで 1 バイトの不一致、版番号、入力の欠落・重複、不正な構文などを検査する。

`main` 宛ての PR を作成・更新・再オープンすると、GitHub Actions の `TCS regression` がドラフトでも動く。同じ PR に追加の変更が届くと、前の実行をキャンセルする。PR の Checks で最新の `Core and Chromium` を開き、実行概要で件数、失敗時は該当ステップのログを確認する。権限は `contents: read` のみ。アプリの配信、マージ、ブランチ保護の設定、バックアップや画像のアップロードは行わない。

ローカルでは全ブランチの履歴を含む通常の clone を使う。Node.js 24.24.0、Python 3.12.16 を用意し、リポジトリのルートで実行する。CI は Ubuntu 24.04 で、Playwright の版に対応する Chromium を使う。

```sh
python3 -m venv ../tcs-ci-env
. ../tcs-ci-env/bin/activate
python -m pip install playwright==1.62.0
python -m playwright install --with-deps --only-shell chromium
python -uB tests/run_ci.py
```

- ビルド 6 件、Core 24 件、復元 6 件。画面は数量 16 件、カウント 16 件、見積 17 件、原価 17 件、3 現場 1 件、復元 23 件、更新・出力保護 11 件。合計 137 件を基準に、各ファイルで件数不足、スキップ、失敗があれば停止する。テスト追加時は `tests/run_ci.py` の対象と最低件数も更新する。
- 3 現場は上記の 1 件の中で 13＋24＋11 項目を照合する。重複、欠落、期待値との不一致を検出し、新規バックアップの現場別履歴が 23＋78＋11 版か確認する。検証ファイルは一時ディレクトリで作り、終了時に削除する。
- 復元には `codex/f-004-evidence` の固定コミットにある合成 JSON、更新には F-004 と F-005 の旧 HTML が必要。JSON の SHA-256、HTML の Git blob を照合する。履歴がない場合は、下記 F-005 の `F004_BACKUP` と F-006A の `F006_BASELINES` を指定できる。実データは使わない。
- 保存性能の測定、実機 Safari、印刷とオフライン再起動は別途確認する。

## WebKit での追加検証

Playwright を入れた同じ仮想環境で、次のコマンドを実行する。PR の CI は従来通り Chromium が標準。WebKit でも同じ配布物、合成データ、項目、最低件数を使う。起動したエンジン名と版はログに出る。実機 Safari の操作、端末の保存容量、バックグラウンドからの復帰、印刷は別に記録する。

```sh
python -m playwright install --with-deps webkit
python -uB tests/run_ci.py --browser webkit
```

インストール済みの Playwright 用ブラウザを明示する場合は `WEBKIT_PATH` か `CHROMIUM_PATH` に該当する実行ファイルのパスを指定する。一方の指定は他方に影響しない。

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

## F-004　原価・概算利益と3現場の通し検証

上記と同じ Python / Playwright 環境で実行する。外部サイトへの接続は不要。配布用 HTML を独立した Chromium のブラウザーコンテキストに返し、他のリクエストを遮断する。実機 Safari・オフライン・印刷の検証は含まない。

```sh
node tests/core.test.cjs
export CHROMIUM_PATH=/usr/bin/chromium
python -B tests/quantity_ui.py
python -B tests/count_ui.py
python -B tests/quote_ui.py
python -B tests/cost_ui.py
QA_DIR=../field-run python -B tests/field_e2e.py
```

Playwright 付属の Chromium を使う場合は環境変数 `CHROMIUM_PATH` を省略する。`QA_DIR` は未作成のディレクトリを指定する。省略すると一時保存し、テスト終了時に削除する。テストで作ったバックアップには架空の仕入金額・編集履歴が含まれる。既存の業務環境へ復元しない。

### 修正前の再現と切り分け

```sh
git worktree add --detach ../tc-before-f004 a314a32f091c15f529a36f72edbb16fc42a4c142
cd ../tc-before-f004
node tests/core.test.cjs
CHROMIUM_PATH=/usr/bin/chromium python -B tests/cost_ui.py
```

先行コミットではアプリが APP 0.9.7 / CORE 0.7.7 のまま。CORE 21件中5件、画面4件中4件が失敗した。個別に追う場合は `python -B tests/cost_ui.py CostUI.test_manual_length_edit_reload_and_switch` などでメソッドを指定する。

| 項目 | 再現と修正前の観測 | 判定 |
|---|---|---|
| A-06 | 同一5L材で20mの幅10mmと30mの幅未入力、深さ10mm。既知5,400円が消失。手動プライマー3,400円を足しても3,400円だけになる | 既知分は合算後に切り上げる。概算8,800円。総原価は未算出 |
| A-08 | 連携80m、単独40mでHOMEは80m。単独が個数だけでも80m | 選択中のモードを明記。編集・切替・再読込、個数のみを確認 |
| A-09 | 参考缶数に単価を設定するとHOMEの予定利益とCALCの概算利益が不一致 | 参考費用のある差額は概算。未算出・任意対象外も区別。参考値の20%を再加算しない |
| A-10 | 5個で1個500mlと除外を同時指定した旧データの原価が算出可能だった | 原価・利益は確認待ち。編集時は使用量と除外の同時保存を拒否。旧データは開くだけで変更しない |

### 通し検証と再実行

`field_e2e.py` は初期画面から3現場を順に作る1本のシナリオ。各カウンターを0から＋操作し、CALCの共通条件・個別条件・仕入単価・施工単価、HOME、見積プレビューを照合する。実ダウンロードしたHTMLと明細CSVを読み戻す。税抜10%は出力時の「全明細を10%にする」で明示し、両方の端数処理が切り捨てであることを確認する。明細CSVは従来どおり明細のみで、税合計はHTMLとプレビューで検査する。

| 現場 | 入力条件（材料ロス0%） | 独立期待値 |
|---|---|---|
| QA-01 | 東面10m×8、金物5個。幅10×深さ10mm。4L材5,000円。手動1缶1,700円 | 8,000ml、2缶、既知原価11,700円、売上53,000円、差額41,300円、税込58,300円 |
| QA-02 | 北面5m×20、南面1,800×1,200mm開口×24、換気フード20個。幅10×深さ10mm。共通4L材3,000円。参考500ml/90m、追加ロス0%、2,000円/缶 | 244m、24,400ml、7缶、参考3缶。既知原価27,000円。個数単価未定時の差額131,600円。設定後135,600円も概算。税込178,860円 |
| QA-03 | 西面の同一品目2,007mm×3と639mm×1。幅5×深さ10mm。333ml材900円。プライマー任意未設定 | 6.660m、333ml、1本、売上4,329円、概算差額3,429円、税込4,761円 |

施工単価650円/m、個数は200円/個、個数の材料費は明示除外。追加費用なし。QA-02では南面幅未入力時の北面3缶9,000円、使用量と除外の矛盾、個数単価未設定時の出力停止も確認する。失敗したら最後の「作成 QA-xx」とスタックトレースを確認し、別の空ディレクトリを指定して全体を再実行する。現場をまたぐ混入検査のため途中からの再開は行わない。

設定画面のJSON出力後、再読み込みし、3現場を逆順に開く。空の別コンテキストでは検証専用ページでファイルを選び、既存の `FortressStore.importBackup` で復元して再読み込みする。保存記録・履歴の一致、数量・金額・再出力・二重復元拒否を確認する。復元時に更新されるワークスペース世代番号は現場履歴と別に扱う。データを直接書き込む処理は通し検証に使わない。

### iPhoneでの確認準備

成果物専用ブランチ `codex/f-004-evidence` の `qa/f004/` に同じ3現場のJSON、比較表、帳票と画面を保存。アプリの通常の設定画面はJSONの出力のみ対応する。検証用ページは配布用HTMLと同じCOREを使う。既存の復元処理はワークスペース全置換であり、検証用ページは空の環境以外への復元を拒否する。

1. **配信にはオーナーの別途承認が必要。** 承認後、本番と異なる専用HTTPSホストと空の保存領域を準備する。同一ホストの別パス・クエリでは分離できない。本番サイト、既存データのある環境、Pagesでは実行しない。
2. 成果物ブランチのルートで `python -B tests/qa_restore.py https://qa.example.invalid ../f004-preview` を実行する。例示のoriginは承認済み検証用originに置き換える。ローカルに新規フォルダーを作るだけで配信は開始しない。公開範囲を制限し、生成した2ファイルだけを専用ホストのルートへ置く。JSONは配信先へ置かない。
3. iPhoneの「ファイル」に `qa/f004/backup.json` をバイト列のまま保存。Safariの通常タブで検証専用ホストの `/restore.html` を開き、アドレスを確認してJSONを選択、「空の検証環境に復元」を押す。originとファイルのSHA-256が一致する場合のみ実行できる。復元停止時は本番のサイトデータを消去せず、別の空の検証環境を用意する。
4. 「検証アプリを開く」から現場一覧を開く。各現場で数量、CALC、HOMEを比較し、出力時に税抜の売上へ10%を明示指定する。再読み込み後も同じ現場が開けるか、印刷時の改ページ・オフライン時の操作と再起動を別途確認する。ファイルの直接表示やデモモードは保存確認に使用しない。

個数明細は従来の除外状態をスイッチの初期値に反映する。除外を解除して空欄で保存した場合は未算出のまま保持する。0 mlを指定した場合とは区別する。QA-02では明示的に除外を選択してから500 mlを同時入力し、保存エラーを確認した後に空欄へ戻す。

画面証拠は390×844のタッチ対応Chromiumで取得する。縦長の全画面キャプチャでは固定ナビが明細を覆わないよう、撮影時のみナビを文末に置く。矛盾入力のダイアログは通常の表示で撮影する。操作時はアプリの標準スタイルを使用する。

## F-005　データ保護・履歴復元と保存性能

APP 0.9.8 / CORE 0.7.8、バックアップ形式 `fortress-core-backup` version 1。F-004当時のテスト専用復元ページは既存回帰用に残す。F-005では設定画面の新しい復元操作を独立に検証する。全試験は合成データ、独立したChromiumのブラウザーコンテキスト、390×844で実行。検証用URLにはローカルのHTMLを応答し、それ以外の通信は遮断する。業務データや本番のブラウザーを使わない。

### 実行手順

既存のPython / Playwright環境を使用。成果物ブランチをマージせず、F-004の固定コミットからテスト用JSONだけを読み出す。取得済みの場合は最初のfetchを省略できる。作業ディレクトリ名は未使用のものを指定する。

```sh
git fetch origin codex/f-004-evidence
mkdir ../f5-run
git show c3607295ab7b554e518f4b02eacdf18c19f07e1b:qa/f004/backup.json > ../f5-run/backup.json
export F004_BACKUP=../f5-run/backup.json
sha256sum "$F004_BACKUP"
export CHROMIUM_PATH=/usr/bin/chromium
node tests/core.test.cjs
node tests/recovery.test.cjs
python -B tests/quantity_ui.py
python -B tests/count_ui.py
python -B tests/quote_ui.py
python -B tests/cost_ui.py
QA_DIR=../f5-run/qa python -B tests/field_e2e.py
PROOF=../f5-run/shots python -B tests/recovery_ui.py
python -B tests/storage_bench.py ../f5-run/timing.csv
git diff --check origin/main...HEAD
```

固定JSONのSHA-256は `bf399478a1aea64ffd3f3fd9c1bf768bb33b0cb9068a52312f0babcbfcac3611`。履歴は23＋78＋11の112版。新規作成のE2Eは別に実行する。通常UI試験では固定JSONを空の保存先に復元し、再起動後に3現場を逆順に開き、数量・費用・見積のHTML/明細CSV・非公開項目の除外を従来の判定で照合する。QA-02の版76→77→78→79を順に復元し、新規版78〜81を追加。除外範囲・差額131,600円と見積停止、確定後の差額135,600円（参考プライマーを含む概算）と見積178,860円を検証する。他現場と復元前の全履歴は一致する必要がある。

### 修正前の再現

```sh
git worktree add --detach ../tc-before-f005 efb4a7dec1c3d20193a7a54042e4d5b2dff262f6
cd ../tc-before-f005
node tests/recovery.test.cjs
python -B tests/recovery_ui.py Recovery.test_empty_preview_cancel_confirm_double_click Recovery.test_invalid_history_freezes_and_allows_raw_copy Recovery.test_read_failure_stops_stale_screen Recovery.test_history_cancel_conflict_and_deleted Recovery.test_no_trial_import
python -B tests/recovery_ui.py Recovery.test_indexeddb_read_avoids_extra_workspace_copy Recovery.test_unsaved_edit_cannot_open_import
python -B tests/storage_bench.py ../f5-run/before.csv
```

先行版では復元結果の複製失敗を注入するとエラー後も置換が確定していた。再読込失敗で古い画面を操作できた。通常の復元・履歴UIはなく、設定を開くと編集中の項目が消え、読込済みの全履歴をもう一度複製していた。復元前後で各スイートの失敗件数や測定条件を混同しない。障害試験は意図的な例外やトランザクションのabortで行い、実端末の容量を使い切らない。

### 復元と失敗時の扱い

- 設定でJSONを選ぶと形式・版・現場・削除済み・履歴・マスターを検証して比較する。選択だけで保存しない。復元は全置換。空の環境でも確認が必要。既存データがあれば事前出力後に保存先を自分で確認し、チェックを入れ、全置換を確認する。ブラウザーからは実際の保存完了を判定できない。
- 競合時は復元を自動再試行しない。最新データを読み直して対象と差分を再確認する。履歴からの復元は選択中の現場に新しい版を追加する。削除済み現場は現場一覧から戻してから履歴を開く。
- 読込異常時は書込を停止する。サイトデータを消さない。JSONで表現できる読取可能な原データは調査用に退避できる場合がある。これは通常バックアップではなく復元できない。破損・読取不能・容量不足などでは退避も失敗し得る。原価や履歴を含むため取扱いに注意する。
- 未保存のカウントはタブ内にしかない。操作メモは未保存分の順番を確認するためのテキストで、再取込機能はない。再試行済みの操作を二重に入力しない。OSによるタブ破棄や強制終了時の完全な復旧は保証できない。
- 検証環境の配信にはオーナーの別途承認が必要。承認後に本番と別のHTTPS origin、空の保存領域、通常モードでのみ検証する。別パスやファイルの直接表示は代用にならない。実機iPhone/Safari、オフライン再起動、OS強制終了、実容量は未検証。

### 性能の読み方

`storage_bench.py` は1現場×2明細×1/201/1001版と10現場×各50明細×各1/11/51版を各3回、新しいブラウザーコンテキストで測る。起動は再読み込みの開始から保存済み表示の検知まで。保存は先頭のカウンターを1増やした後のStore.save、バックアップはJSON生成完了、復元は接続済みの別の空DBへのimportBackup完了まで。保存値1001、履歴の1版増加、復元した全現場の一致を毎回検査する。ファイル選択・人の確認時間・OSのファイル保存時間は含まない。全件検証と複製は入力時のワークスペースで個別に測定し、保存時間に加算しない。bytesは入力ワークスペースの空白なしJSON、backup_bytesは保存後の整形済みバックアップのUTF-8バイト数。いずれもIndexedDBの物理使用量ではない。試験用データの名前・ID等は連続カウント試験と異なる。実クリック間隔と保存件数は従来のcount_ui.pyでも検証する。

## F-006A　出力の編集保護とアプリの更新

`tests/output_update_ui.py` は、配布用の `index.html` と2つの旧配布物を隔離したブラウザーで開く。試験中の通信はPlaywrightで受け、本番には接続しない。通常は旧版をローカルのGit履歴から読む。浅いチェックアウトやGitのない試験環境では、事前に以下のファイルを用意し、ディレクトリを `F006_BASELINES` で指定する。どちらの経路でもGit blobの一致を検査する。

```sh
# 旧版のコミットがある作業コピーで準備する場合
export F006_BASELINES="$(mktemp -d)"
git show b7a7608724667ea12c0c47e2e78b9d456773dce7:index.html > "$F006_BASELINES/f004.html"
git show b35bc9e973f3d37fb8e7a0490e94ca49f43bb72f:index.html > "$F006_BASELINES/f005.html"
# F-005の全試験と同じPython / Playwright環境
python -B tests/output_update_ui.py
```

- 旧版からの更新は、更新確認にも実際の画面遷移にも候補のHTMLをそのまま返す。F-004／F-005のAPP表記はいずれも0.9.8。候補への遷移と復元用ファイル選択欄を確認し、履歴・マスターを含む保存内容を照合する。
- 画面移動・設定・再選択・ダウンロード、更新確認中の追加入力、キャンセル、同一版・古い版・不明な版・HTTP失敗・切断・タイムアウトを検証する。更新確認中の新旧比較を試すための模擬応答は上記の旧版移行試験とは別。タイムアウトでは仮想時計と中断待ちの通信を使う。
- 変更前の再現は、テスト先行コミット `24105aa8c519c115e2212163f38c9eede477cb40` の作業コピーで同じコマンドを使う。単独と数量連携の両方で、画面を離れる操作をキャンセルすると税込53,080円を保持し、破棄後に開き直すと元の58,280円に戻ることを確認する。税区分は合成試験用。
- 初回更新時の案内文案「旧版をお使いの場合、出力画面で入力した宛先や税区分は更新時に破棄されます。必要な見積を出力し、保存したファイルの内容を確認してから『最新版を確認・更新』を押してください。」
- 端末の強制終了、ブラウザー自体の再読込、永続下書きはこの保護の対象外。実機Safariは、別途承認された本番と異なるオリジンで旧版からの更新と入力保護を確認する。
