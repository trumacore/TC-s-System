# Phase 1　計算と日報の接続仕様 v1

開発用の接続試験。配布する本体と試用版のどちらにも同梱しない。既存の IndexedDB・localStorage を直接開かず、相互の読込・移行を開始しない。下記の v1 は関数の契約の版で、APP・CORE・保存形式の版とは別に管理する。

## 呼び出しと責任

| 呼び出し | 入力と戻り値 | 境界 |
|---|---|---|
| [core-v1](core-v1.cjs) の validateProjectData | 現場データ v1。形式不正なら既存の DataError | 外部入力は先に検証する。検証に失敗したまま計算を続けない |
| resolveSources / evaluateProject | 検証済みの現場から数量の由来・計算結果を既存の形式で返す | 単独と連携を維持。各項目の missing / invalid はゼロに置換しない。概算は発行根拠にしない |
| [projectReader](worklog-project-v1.cjs) | 検証済み workspace を返す関数から、現場 ID で検索する関数を作る | 有効な現場の id、revision、name だけを返す。履歴・削除済み・単価・原価は渡さない |
| checkLink | 日報 v1、選択時の現場の版、現場検索関数を受け取る | 日報の検証は Worklog に委譲。参照時点の照合専用。保存、集計、締め、発行を行わない |
| [createQuote](../_src/dist/output.js) | 現場と見積オプションから公開用見積を生成 | 既存の厳密な計算を使用。資料生成と受注確定を区別する |
| [createInvoiceDraft](../labs/billing/_source/worklog.js) | 日報と取引先・期間から候補を抽出 | sourceId と sourceRevision は日報由来。現場 ID や現場の版で置き換えない。正式発行の許可には使わない |

## 日報からの現場参照

```js
const { projectReader, checkLink } = require('./worklog-project-v1.cjs');
const readProject = projectReader(store.read.bind(store));
const result = await checkLink(entry, selectedProjectRevision, readProject);
```

- linked は日報の source（id、revision、clientId、kind）と現場の project（id、revision、name）を返す。日報は 1 版から、現場は 0 版から。現場名の一致で代用しない。
- unlinked は現場 ID と参照版がともに未指定の有効な応援日報。source のみ返し、データベースは読まない。
- needs_review は reason と fields を返す。invalid_entry は日報の該当欄を修正する。missing_project_id / invalid_project_revision は選択を見直す。project_not_found / stale_project は現場を再確認する。read_failed / invalid_project は読込・整合性を確認する。自動で未指定や最新版に変更しない。

## 制約と次の判断

現時点の Worklog が検証できる区分は応援人工のみ。下書きや単価未定の記録可否は入力側の責任で、照合結果を日報保存の必須条件にしない。現場に取引先 ID がないため、linked は取引先一致を保証しない。取引先の照合、請負の自社稼働と外注・追加請求の区別は正式連携前に必要。

読込は現状ワークスペース全体を取得するため、日報の一括処理で件数分の全件読込を繰り返さない。全置換や別端末で同じ ID・版が再登場する可能性もある。永続化する前に保存単位、復元時の参照再検証、発行時の競合防止を設計する。発行済み原本の再構成に現在の現場情報を使わない。

単独試験はリポジトリ直下で `node --test tests/phase1.test.cjs`。CI は同じ試験を毎回実行する。実データを使わず、MemoryAdapter で現場と見積の不変性を確認する。
