# F-004　オーナー確認用の架空3現場

**本番での使用禁止。** ここは成果物専用ブランチ。アプリと常設テストの提出先は `codex/f-004-cost-e2e`。業務データは含まない。以下は実機検証前の Chromium での実測。

- [入力条件・テストコマンド・iPhone用の準備手順](../../tests/README.md#f-004原価概算利益と3現場の通し検証)
- [3現場のバックアップ](backup.json)　GitHubの「Download raw file」でバイト列のまま保存。過去の編集も含むため外部提出しない。
- [期待値と実測値の比較表（48項目）](results.csv)　アプリ表示と実ダウンロードした見積書を照合。
- [実際の操作手順と判定](../../tests/field_e2e.py)　390×844、全て税抜、見積時に全明細10%を明示選択。端数は明細・税とも切り捨て。

| 現場 | 画面 | 帳票 |
|---|---|---|
| QA-01 標準改修 | [数量](QA-01-takeoff.jpg)・[CALC](QA-01-calc.jpg)・[HOME](QA-01-home.jpg)・[見積](QA-01-quote.jpg) | [HTML](QA-01.html)・[CSV](QA-01.csv) |
| QA-02 複数面 | [数量](QA-02-takeoff.jpg)・[CALC](QA-02-calc.jpg)・[HOME](QA-02-home.jpg)・[見積](QA-02-quote.jpg) | [HTML](QA-02.html)・[CSV](QA-02.csv) |
| QA-03 端数境界 | [数量](QA-03-takeoff.jpg)・[CALC](QA-03-calc.jpg)・[HOME](QA-03-home.jpg)・[見積](QA-03-quote.jpg) | [HTML](QA-03.html)・[CSV](QA-03.csv) |

## QA-02の途中経過

- [個別使用量500mlと除外を同時指定](QA-02-conflict.jpg)すると保存を拒否。空欄に戻して除外を保存した。
- [南面の幅が未入力](QA-02-missing-width.jpg)でも、北面100mの必要量10,000ml、3缶9,000円は算出可能。南面の幅を10mmにすると共通材料は7缶21,000円。
- [換気フードの施工単価が未設定](QA-02-partial.jpg)の間、158,600円から27,000円を引いた131,600円は概算。[見積出力停止](QA-02-blocked.jpg)を確認。
- 200円/個を入力して売上が162,600円になっても、プライマー3缶は参考値なので135,600円は概算。保存したJSONはこの最終状態。QA-03はプライマー任意未設定。

## 復元に関する注意

既存のCORE復元処理は全置換。専用ページは空の独立した保存先だけで動作する。配信やインフラ設定は未実施。オーナー承認後に[実機確認手順](../../tests/README.md#iphoneでの確認準備)に従う。iPhone/Safariでの操作、オフライン、印刷は未検証。縦長の画面証拠は撮影時だけナビを下端へ移動。各HOMEは現場作成順のため、現場一覧の件数が異なる。

検証対象は `74cea3d1c9d896ef948fce8d1fc47f5f4d4bfcca`。リリース表示は現行の F-003 / QA、APP 0.9.7、CORE 0.7.7 のまま。

| ファイル | SHA-256 |
|---|---|
| index.html | `d94e4c662971852a454555bb478e0582eccb62c693469e4beecf0b3876ba8066` |
| backup.json | `bf399478a1aea64ffd3f3fd9c1bf768bb33b0cb9068a52312f0babcbfcac3611` |
