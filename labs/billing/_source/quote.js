// Public quote fields only. This creates an ephemeral preview, never an issued record.
(function(root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./invoice.js"));
  else root.TcsQuote = factory(root.InvoiceEngine);
})(globalThis, I => {
  "use strict";
  const header = ["現場名","品目","仕様","数量","単位","施工単価","金額","税区分","価格区分"];
  const maxBytes = 512 * 1024;
  function check(condition, message) { if (!condition) throw Error(message); }
  const clean = s => typeof s === "string" && !!s.trim() && !/[\0\uFFFD]/.test(s);
  function parse(csv) {
    check(typeof csv === "string" && csv.length && new TextEncoder().encode(csv).length <= maxBytes,
      "見積明細 CSV（UTF-8、512 KB 以下）を指定してください。");
    const value = csv.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    check(!/[\0\uFFFD]/.test(value), "文字を読み取れません。TCSで作成したUTF-8のCSVを使ってください。");
    const rows = [];
    let row = [], field = "", quoted = false, closed = false;
    for (let i = 0; i <= value.length; ++i) {
      const end = i === value.length, ch = value[i];
      if (quoted) {
        check(!end, "CSVの引用符が閉じていません。");
        if (ch === '"' && value[i + 1] === '"') { field += '"'; ++i; }
        else if (ch === '"') { quoted = false; closed = true; }
        else field += ch;
      } else if (end || ch === "," || ch === "\n") {
        if (end && !row.length && !field && !closed) break;
        row.push(field);
        check(row.length <= header.length, "列が多すぎます。TCSの見積明細 CSV を選んでください。");
        field = ""; closed = false;
        if (ch !== ",") {
          check(row.length === header.length, "明細の列数が違います。TCSの見積明細 CSV を選んでください。");
          rows.push(row); row = [];
          check(rows.length <= 501, "試用版は500明細までです。");
        }
      } else {
        check(!closed && (ch !== '"' || !field), "CSVの引用符を確認してください。");
        if (ch === '"') quoted = true;
        else field += ch;
      }
    }
    check(rows.length >= 2 && header.every((s, i) => rows[0][i] === s),
      "TCSの「見積明細 CSV」を選んでください。数量CSVやバックアップは使えません。");
    return rows.slice(1);
  }

  function preview(rows, { date, gross, rounding, lineRounding }) {
    check(rows.length > 0 && rows.length <= 500, "1〜500件の見積明細が必要です。");
    const project = rows[0][0], basis = rows[0][8];
    check(clean(project) && project.length <= 160, "現場名を確認してください。");
    check(basis === "税込" || basis === "税抜", "税込または税抜の指定が必要です。");
    check(clean(date), "実際の取引日を入力してください。");
    check(typeof gross === "string" && /^(0|[1-9]\d{0,15})$/.test(gross), "元の見積の税込合計を数字で入力してください。");
    check(["floor", "ceil", "nearest"].includes(rounding), "消費税の端数処理を指定してください。");
    const lines = rows.map(([site, item, spec, qty, unit, price, amount, tax, rowBasis], index) => {
      const label = (index + 1) + "行目の";
      check(site === project && rowBasis === basis, "現場や税込・税抜の異なる明細が混在しています。");
      check(clean(item) && typeof spec === "string", label + "品目や仕様を確認してください。");
      check(tax === "10%" || tax === "8%", label + "税区分は試用版の対象外です。自動換算はしません。");
      return { id: "q" + (index + 1), sourceType: "estimate", date, name: [item,spec].filter(Boolean).join("　"),
        unit, qty, price, amount, rate: tax === "10%" ? "10" : "8", category: tax === "10%" ? "normal" : "reduced" };
    });
    const data = { schema:I.schema, basis:basis === "税込" ? "in" : "out", rounding, lines };
    const totals = I.previewEstimate(data, lineRounding);
    check(totals.total === gross, "計算結果は税込" + BigInt(totals.total).toLocaleString("ja-JP") +
      "円です。元の見積と合いません。消費税の端数処理と合計を確認してください。");
    return { ...totals, basis:data.basis, project, previewOnly:true };
  }

  // The host passes a public snapshot validated by Fortress Core.readQuote.
  function fromQuote(q, date) {
    check(q?.format === "fortress-quote" && q.version === 1 && Array.isArray(q.lines), "見積の版を確認してください。");
    const mode = v => v === "halfUp" ? "nearest" : v;
    const basis = q.priceBasis === "exclusive" ? "税抜" : q.priceBasis === "inclusive" ? "税込" : "";
    const rows = q.lines.map(l => [q.projectName, l.name, l.specification, String(l.quantity), l.unit,
      String(l.unitPrice), String(l.amount), l.taxCategory === "standard10" ? "10%" : l.taxCategory === "reduced8" ? "8%" : "", basis]);
    const result = preview(rows, { date, gross:String(q.gross), rounding:mode(q.taxRounding), lineRounding:mode(q.lineRounding) });
    check(result.tax === String(q.tax) && BigInt(result.total) - BigInt(result.tax) === BigInt(q.net),
      "税額が見積と一致しません。");
    return result;
  }
  return Object.freeze({ maxBytes, fromQuote, fromCSV:(csv, args) => preview(parse(csv), args) });
});
