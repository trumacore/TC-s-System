"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createQuote = createQuote;
exports.readQuote = readQuote;
exports.quoteJSON = quoteJSON;
exports.quoteCSV = quoteCSV;
exports.quoteSummaryCSV = quoteSummaryCSV;
exports.quoteHTML = quoteHTML;
exports.quantityCSV = quantityCSV;
exports.takeoffCSV = takeoffCSV;
const decimal_js_1 = require("./decimal.js");
const connection_js_1 = require("./connection.js");
const model_js_1 = require("./model.js");
const storage_validation_js_1 = require("./storage-validation.js");
const categories = ['standard10', 'reduced8', 'exempt', 'outOfScope'];
const rounding = ['floor', 'halfUp', 'ceil'];
const taxLabel = Object.freeze({ standard10: '10%', reduced8: '8%', exempt: '非課税', outOfScope: '対象外' });
exports.quoteTaxLabels = taxLabel;
const japanDate = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
});
// Keep the instant in the snapshot. Only the displayed business date is local.
function quoteDate(createdAt) {
    const parts = japanDate.formatToParts(new Date(createdAt));
    return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type).value).join('-');
}
exports.quoteDate = quoteDate;
const nonblank = (v) => typeof v === 'string' && v.trim().length > 0;
function yen(v) {
    const n = v.number();
    if (v.n % v.d !== 0n || !Number.isSafeInteger(n) || n < 0)
        throw new RangeError('whole yen required');
    return n;
}
function round(v, mode) {
    const q = v.n / v.d, r = v.n % v.d;
    const n = Number(q + (mode === 'ceil' && r > 0n || mode === 'halfUp' && r * 2n >= v.d ? 1n : 0n));
    if (!Number.isSafeInteger(n) || n < 0)
        throw new RangeError('tax out of range');
    return n;
}
function totals(lines, basis, mode) {
    const taxBreakdown = [];
    for (const category of categories) {
        const ls = lines.filter(l => l.taxCategory === category);
        if (!ls.length)
            continue;
        const amount = ls.reduce((a, l) => a.add((0, decimal_js_1.D)(l.amount)), (0, decimal_js_1.D)(0));
        const rate = category === 'standard10' ? 10 : category === 'reduced8' ? 8 : 0;
        const tax = round(amount.mul((0, decimal_js_1.D)(rate)).div((0, decimal_js_1.D)(basis === 'exclusive' ? 100 : 100 + rate)), mode);
        const net = yen(basis === 'exclusive' ? amount : amount.sub((0, decimal_js_1.D)(tax)));
        const gross = yen(basis === 'exclusive' ? amount.add((0, decimal_js_1.D)(tax)) : amount);
        taxBreakdown.push({ category, net, tax, gross });
    }
    const sum = (key) => yen(taxBreakdown.reduce((a, t) => a.add((0, decimal_js_1.D)(t[key])), (0, decimal_js_1.D)(0)));
    return { taxBreakdown, net: sum('net'), tax: sum('tax'), gross: sum('gross') };
}
function lineWidth(l,s){
 if(s.status!=='ok'||!l.sourceKeys.length||l.unit!=='m')return '';
 const refs=l.sourceKeys.map(k=>s.value.lines.find(x=>x.key===k)),w=refs[0]?.widthMm,d=refs[0]?.depthMm;
 if(w==null||!refs.every(x=>x?.widthMm===w))return '';
 return d!=null&&refs.every(x=>x?.depthMm===d)?w+'×'+d+'mm':w+'mm';
}
/** Creates a detached public snapshot. No cost data, source keys, or private settings are copied. */
function createQuote(p, o) {
    (0, storage_validation_js_1.validateProjectData)(p);
    if (!nonblank(o.documentId) || !nonblank(o.createdAt) || !Number.isFinite(Date.parse(o.createdAt)) || !rounding.includes(o.taxRounding) || (o.lineRounding!==undefined&&!rounding.includes(o.lineRounding)) || !nonblank(o.projectName ?? p.project.name))
        return (0, model_js_1.invalid)('quoteOptions');
    const s = (0, connection_js_1.resolveSources)(p);
    if (s.status !== 'ok')
        return s;
    const sales = (0, connection_js_1.evaluateSales)(s.value, p.sales);
    if (sales.revenue.amount.status !== 'ok')
        return sales.revenue.amount;
    const basis = sales.revenue.basis;
    if (basis === 'unspecified')
        return (0, model_js_1.missing)('priceBasis');
    if (!sales.lines.length)
        return (0, model_js_1.missing)('salesLines');
    if (sales.lines.some(l => l.taxCategory === 'unspecified'))
        return (0, model_js_1.missing)('taxCategory');
    const lines = [];
    try {
        for (const l of sales.lines) {
            if (l.quantity.status !== 'ok' || l.amount.status !== 'ok' || l.unitPrice === null || l.unit === null)
                return (0, model_js_1.missing)('salesLine');
            const label = o.labels && Object.hasOwn(o.labels, l.id) ? o.labels[l.id] : undefined;
            const name = label?.name ?? l.name;
            const specification = label?.specification ?? lineWidth(l, s);
            if (!nonblank(name) || typeof specification !== 'string')
                return (0, model_js_1.invalid)('label');
            const exact=(0,decimal_js_1.D)(l.quantity.value).mul((0,decimal_js_1.D)(l.unitPrice));
            const amount=o.lineRounding===undefined?yen(exact):round(exact,o.lineRounding);
            if (o.lineRounding===undefined&&amount !== l.amount.value)
                return (0, model_js_1.invalid)('amountMismatch');
            lines.push({ name, specification, quantity: l.quantity.value, unit: l.unit, unitPrice: l.unitPrice, amount, taxCategory: l.taxCategory });
        }
        return (0, model_js_1.ok)({ format: 'fortress-quote', version: 1, documentId: o.documentId, createdAt: o.createdAt, sourceRevision: p.project.revision, projectName: o.projectName ?? p.project.name, priceBasis: basis, taxRounding: o.taxRounding, ...(o.lineRounding===undefined?{}:{lineRounding:o.lineRounding}), lines, ...totals(lines, basis, o.taxRounding) });
    }
    catch {
        return (0, model_js_1.invalid)('fractionalYenOrNumericRange');
    }
}
/** Validate and reconstruct a public snapshot; rejects extra properties so private data cannot hitchhike. */
function readQuote(json) {
    const q = JSON.parse(json);
    const keys = (v, expected) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === expected.length && expected.every(k => Object.hasOwn(v, k));
    if (!keys(q, ['format', 'version', 'documentId', 'createdAt', 'sourceRevision', 'projectName', 'priceBasis', 'taxRounding', 'lines', 'taxBreakdown', 'net', 'tax', 'gross', ...(Object.hasOwn(q??{},'lineRounding')?['lineRounding']:[])]) || (Object.hasOwn(q,'lineRounding')&&!rounding.includes(q.lineRounding)) || q.format !== 'fortress-quote' || q.version !== 1 || !nonblank(q.documentId) || !nonblank(q.projectName) || !nonblank(q.createdAt) || !Number.isFinite(Date.parse(q.createdAt)) || !Number.isSafeInteger(q.sourceRevision) || q.sourceRevision < 0 || !['exclusive', 'inclusive'].includes(q.priceBasis) || !rounding.includes(q.taxRounding) || !Array.isArray(q.lines) || !q.lines.length)
        throw Error('Invalid quote snapshot');
    for (const l of q.lines) {
        if (!keys(l, ['name', 'specification', 'quantity', 'unit', 'unitPrice', 'amount', 'taxCategory']) || !nonblank(l.name) || typeof l.specification !== 'string' || !nonblank(l.unit) || !categories.includes(l.taxCategory) || ![l.quantity, l.unitPrice].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0) || l.amount !== (q.lineRounding===undefined?yen((0, decimal_js_1.D)(l.quantity).mul((0, decimal_js_1.D)(l.unitPrice))):round((0,decimal_js_1.D)(l.quantity).mul((0,decimal_js_1.D)(l.unitPrice)),q.lineRounding)))
            throw Error('Invalid quote line');
    }
    const t = totals(q.lines, q.priceBasis, q.taxRounding);
    if (q.net !== t.net || q.tax !== t.tax || q.gross !== t.gross || !Array.isArray(q.taxBreakdown) || q.taxBreakdown.length !== t.taxBreakdown.length || q.taxBreakdown.some((v, i) => !keys(v, ['category', 'net', 'tax', 'gross']) || v.category !== t.taxBreakdown[i]?.category || v.net !== t.taxBreakdown[i]?.net || v.tax !== t.taxBreakdown[i]?.tax || v.gross !== t.taxBreakdown[i]?.gross))
        throw Error('Invalid quote totals');
    return q;
}
function quoteJSON(q) { return JSON.stringify(readQuote(JSON.stringify(q)), null, 2); }
// Standalone entry point. No simulated project or sales plan. Only the existing
// v1 fields cross this boundary, even for a manually created estimate.
function quoteLineAmount(quantity, unitPrice, lineRounding) {
    if (!rounding.includes(lineRounding) || quantity < 0 || unitPrice < 0) throw Error('Invalid quote amount');
    return round((0, decimal_js_1.D)(quantity).mul((0, decimal_js_1.D)(unitPrice)), lineRounding);
}
exports.quoteLineAmount = quoteLineAmount;
function quoteFromLines(options, rows) {
    const {documentId, createdAt, sourceRevision, projectName, priceBasis, lineRounding, taxRounding} = options;
    const lines = rows.map(({name, specification, quantity, unit, unitPrice, taxCategory}) => {
        const amount = quoteLineAmount(quantity, unitPrice, lineRounding);
        return {name, specification, quantity, unit, unitPrice, amount, taxCategory};
    });
    return readQuote(JSON.stringify({format:'fortress-quote', version:1, documentId, createdAt, sourceRevision,
        projectName, priceBasis, lineRounding, taxRounding, lines, ...totals(lines, priceBasis, taxRounding)}));
}
exports.quoteFromLines = quoteFromLines;

// Never change quantity, unit price or the v1 snapshot to express a discount.
// Deduct whole yen after rounding the line, then use the original tax rules.
function adjustedQuote(snapshot, discounts) {
    const q = readQuote(JSON.stringify(snapshot));
    if (discounts === undefined) return q;
    if (!Array.isArray(discounts) || discounts.length !== q.lines.length) throw Error('値引きの件数が一致しません。');
    const lines = q.lines.map((line, i) => {
        const discount = discounts[i];
        if (!Number.isSafeInteger(discount) || discount < 0 || discount > line.amount)
            throw Error((i+1)+'行目の値引きは明細金額以内の整数円で入力してください。');
        return {...line, amount:line.amount - discount};
    });
    // Presentation only. Do not label a discounted amount as a v1 snapshot.
    return {projectName:q.projectName, documentId:q.documentId, createdAt:q.createdAt, priceBasis:q.priceBasis,
        lineRounding:q.lineRounding, lines, ...totals(lines, q.priceBasis, q.taxRounding)};
}
exports.adjustedQuote = adjustedQuote;

// Text fields are formula-injection guarded; numeric fields are emitted as numbers.
const cell = (v) => {
    if (typeof v === 'number')
        return String(v);
    const safe = /^[\s\uFEFF\u200B]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(v) ? "'" + v : v;
    return '"' + safe.replaceAll('"', '""') + '"';
};
function quoteCSV(snapshot, discounts) {
    const q = adjustedQuote(snapshot, discounts);
    const rows = [['現場名', '品目', '仕様', '数量', '単位', '施工単価', '金額', '税区分', '価格区分']];
    const basis = q.priceBasis === 'exclusive' ? '税抜' : '税込';
    const showDiscount = discounts?.some(n => n > 0);
    if (showDiscount) rows[0].splice(6, 1, '値引き（円）', '値引後金額');
    q.lines.forEach((l,i) => {
        rows.push([q.projectName, l.name, l.specification, l.quantity, l.unit, l.unitPrice,
            ...(showDiscount ? [discounts[i]] : []), l.amount, taxLabel[l.taxCategory], basis]);
    });
    return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
function quoteSummaryCSV(snapshot) { const q = readQuote(JSON.stringify(snapshot)); const rows = [['現場名', '区分', '税抜金額', '消費税額', '税込金額'], ...q.taxBreakdown.map(t => [q.projectName, taxLabel[t.category], t.net, t.tax, t.gross]), [q.projectName, '合計', q.net, q.tax, q.gross]]; return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'; }
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const fmt = (n) => n.toLocaleString('ja-JP', { maximumFractionDigits: 20 });
/** Print-ready HTML, no scripts, external resources or private information. Browser PDF printing is optional. */
function quoteHTML(snapshot, header = {}, adjustments) {
    const discounts = adjustments?.discounts;
    const q = adjustedQuote(snapshot, discounts);
    const trim = v => typeof v === 'string' ? v.trim() : '';
    const memo = trim(adjustments?.notes);
    const notes = memo ? '<h2>備考</h2><div style="white-space:pre-wrap">'+esc(memo)+'</div>\n' : '';
    const recipient = trim(header.recipient), issuer = trim(header.issuer), validity = trim(header.validity);
    const party = value => adjustments ? esc(value).replace(/\r?\n/g, '<br>') : esc(value);
    const title = recipient && issuer ? '御見積書' : '見積明細';
    // A single set of cells for the phone layout and the printed tables.
    const table = (kind, labels, numeric, values) => {
        const col = i => numeric.includes(i) ? ' class="n"' : '';
        const head = labels.map((name,i) => `<th scope="col"${col(i)}>${name}</th>`).join('');
        const body = values.map(row => '<tr>' + row.map((value,i) =>
            `<td data-label="${labels[i]}"${col(i)}>${esc(value)}</td>`).join('') + '</tr>').join('');
        return `<table class="${kind}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    };
    const showDiscount = discounts?.some(n => n > 0);
    const items = table('items', ['品目','仕様','数量','単位','単価',showDiscount?'値引後金額':'金額','税区分'], [2,4,5],
        q.lines.map((l,i) => [l.name,l.specification,fmt(l.quantity),l.unit,fmt(l.unitPrice),
            fmt(l.amount)+(discounts?.[i]?' （値引き '+fmt(discounts[i])+'円）':''),taxLabel[l.taxCategory]]));
    const taxes = table('taxes', ['税区分','税抜金額','消費税','税込金額'], [1,2,3],
        q.taxBreakdown.map(t => [taxLabel[t.category],fmt(t.net),fmt(t.tax),fmt(t.gross)]));
    return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>見積明細 - ${esc(q.projectName)}</title><style>
@page{size:A4;margin:16mm}
*{box-sizing:border-box}
body{font-family:-apple-system,"Noto Sans CJK JP","Hiragino Sans",sans-serif;color:#172534;background:white;margin:0;font-size:12px;line-height:1.6;overflow-wrap:anywhere}
main{max-width:850px;margin:auto;padding:18px}
h1{font-size:26px;letter-spacing:.08em;margin:8px 0}
h2{font-size:15px;margin-top:26px;break-after:avoid}
small{color:#526579}
.top{border-bottom:2px solid #263b50;padding-bottom:12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.top>div{min-width:0;max-width:100%}
.meta{text-align:right;margin-left:auto}
.total{margin:24px 0;background:#edf2f6;border-left:4px solid #263b50;padding:15px;font-size:15px;break-inside:avoid}
.total strong{font-size:26px;margin-left:15px}
table{border-collapse:collapse;width:100%}
thead{display:table-header-group}
th{background:#263b50;color:white;font-weight:500}
td,th{padding:9px 6px;border-bottom:1px solid #d5dce3;text-align:left;overflow-wrap:anywhere}
tr,.summary{break-inside:avoid;page-break-inside:avoid}
.n{text-align:right;font-variant-numeric:tabular-nums}
.sum{margin-top:18px;text-align:right;font-size:14px}
footer{margin-top:30px;color:#526579;font-size:11px;border-top:1px solid #d5dce3;padding-top:10px}
/* Keep long item names from squeezing prices and amounts into narrow columns. */
@media print, screen and (min-width:681px){
 table{table-layout:fixed}
 .items th:nth-child(1){width:26%}
 .items th:nth-child(2){width:14%}
 .items th:nth-child(3){width:12%}
 .items th:nth-child(4){width:7%}
 .items th:nth-child(5){width:14%}
 .items th:nth-child(6){width:17%}
 .items th:nth-child(7){width:10%}
}
@media print{
 main{padding:0}
 body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
 th{color:#172534;background:#edf2f6;border-block:1px solid #526579}
 td,th{padding:7px 5px}
}
@media screen and (max-width:680px){
 body{font-size:14px;-webkit-text-size-adjust:100%}
 main{padding:16px}
 h1{font-size:23px}
 h2{font-size:16px;margin:22px 0 0;padding-bottom:6px;border-bottom:2px solid #263b50}
 .meta{font-size:13px}
 .total{display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;padding:12px;gap:6px;margin:16px 0;font-size:13px}
 .total strong{min-width:0;margin-left:auto;font-size:21px}
 table,tbody{display:block}
 thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 tbody tr{display:grid;align-items:baseline;gap:4px 8px;border-bottom:1px solid #c9d4df;padding:13px 0}
 .items tr{grid-template-columns:minmax(0,1fr) minmax(0,.65fr) minmax(0,1.15fr) minmax(0,1.4fr)}
 td{min-width:0;border:none;padding:0}
 td::before{content:attr(data-label);display:block;color:#526579;font-weight:400;font-size:11px}
 .items td:nth-child(1){grid-area:1 / 1 / 2 / 4;font-weight:700;font-size:15px}
 .items td:nth-child(2){grid-area:2 / 1 / 3 / 4;color:#526579;font-size:13px}
 .items td:nth-child(2):empty{display:none}
 .items td:nth-child(-n+2)::before{content:none}
 .items td:nth-child(7){grid-area:1 / 4 / 3 / 5;text-align:right;color:#263b50;font-size:13px}
 .items td:nth-child(n+3):nth-child(-n+6){grid-row:3}
 .items td:nth-child(3){text-align:left}
 .items td:nth-child(6),.taxes td:last-child{font-weight:700}
 .taxes tr{grid-template-columns:repeat(3,minmax(0,1fr));background:#f3f6f9;padding:12px}
 .taxes td:first-child{grid-column:1 / -1;font-weight:700}
 .taxes td:first-child::before{display:inline;margin-right:8px}
 .sum{line-height:1.9}.sum b{font-size:17px}
}
</style></head><body><main>
<div class="top"><div><small>TC's System / Fortress Core</small><h1>${title}</h1>${recipient?`<div><strong>${party(recipient)}</strong></div>`:''}<div>${esc(q.projectName)}</div></div>
<div class="meta">${issuer?`<strong>${party(issuer)}</strong><br>`:''}<small>作成日 ${esc(quoteDate(q.createdAt))}<br>管理番号 ${esc(q.documentId)}${validity?`<br>有効期限 ${esc(validity)}`:''}</small></div></div>
<div class="total">税込見積合計 <strong>¥${fmt(q.gross)}</strong></div>
<h2>施工明細（${q.priceBasis === 'exclusive'?'税抜':'税込'}・円）</h2>${items}
<section class="summary"><h2>税区分別集計（円）</h2>${taxes}
<div class="sum">税抜小計 ¥${fmt(q.net)}<br>消費税 ¥${fmt(q.tax)}<br><b>税込合計 ¥${fmt(q.gross)}</b></div></section>
${notes}<footer>${recipient&&issuer?'':'簡易見積明細・確認用。宛先・発行者情報は必要に応じて設定してください。 '}${q.lineRounding?'明細金額・消費税は指定の端数処理により算出。':''}</footer>
</main></body></html>`;
}
/** Independent quantity export: no prices, material settings or tax attributes required. */
function quantityCSV(p, projectName = p.project.name) {
    (0, storage_validation_js_1.validateProjectData)(p);
    if (!nonblank(projectName))
        return (0, model_js_1.invalid)('projectName');
    const s = (0, connection_js_1.resolveSources)(p);
    if (s.status !== 'ok')
        return s;
    if (!s.value.complete)
        return (0, model_js_1.missing)('incompleteSource');
    if (!s.value.lines.length)
        return (0, model_js_1.missing)('quantityLines');
    const rows = [['現場名', '品目', '仕様', '数量', '単位']];
    for (const l of s.value.lines) {
        if (l.quantity === null)
            return (0, model_js_1.missing)('quantity');
        rows.push([projectName, l.name, l.widthMm === null ? (l.depthMm == null ? '' : `深さ ${l.depthMm}mm`) : l.depthMm == null ? `${l.widthMm}mm` : `${l.widthMm}×${l.depthMm}mm`, l.quantity, l.unit]);
    }
    return (0, model_js_1.ok)('\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n');
}
/** Forces the Takeoff source, independently of the active Calc mode. */
function takeoffCSV(p, projectName = p.project.name) { return quantityCSV({ ...p, calc: { ...p.calc, mode: 'linked' } }, projectName); }
