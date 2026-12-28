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
    return parseQuote(json, false);
}
// Output can omit a unit. Such rows have a separate local format so that
// an exported/imported fortress-quote v1 still has a real unit on every row.
const localLines = 'tcs-estimate-lines';
function parseQuote(json, editing) {
    const q = JSON.parse(json);
    const local = editing && q?.format === localLines;
    const keys = (v, expected) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === expected.length && expected.every(k => Object.hasOwn(v, k));
    if (!keys(q, ['format', 'version', 'documentId', 'createdAt', 'sourceRevision', 'projectName', 'priceBasis', 'taxRounding', 'lines', 'taxBreakdown', 'net', 'tax', 'gross', ...(Object.hasOwn(q??{},'lineRounding')?['lineRounding']:[])]) || (Object.hasOwn(q,'lineRounding')&&!rounding.includes(q.lineRounding)) || (!local && q.format !== 'fortress-quote') || q.version !== 1 || !nonblank(q.documentId) || !nonblank(q.projectName) || !nonblank(q.createdAt) || !Number.isFinite(Date.parse(q.createdAt)) || !Number.isSafeInteger(q.sourceRevision) || q.sourceRevision < 0 || !['exclusive', 'inclusive'].includes(q.priceBasis) || !rounding.includes(q.taxRounding) || !Array.isArray(q.lines) || !q.lines.length)
        throw Error('Invalid quote snapshot');
    for (const l of q.lines) {
        if (!keys(l, ['name', 'specification', 'quantity', 'unit', 'unitPrice', 'amount', 'taxCategory']) || !nonblank(l.name) || typeof l.specification !== 'string' || !(nonblank(l.unit) || (local && l.unit === '')) || !categories.includes(l.taxCategory) || ![l.quantity, l.unitPrice].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0) || l.amount !== (q.lineRounding===undefined?yen((0, decimal_js_1.D)(l.quantity).mul((0, decimal_js_1.D)(l.unitPrice))):round((0,decimal_js_1.D)(l.quantity).mul((0,decimal_js_1.D)(l.unitPrice)),q.lineRounding)))
            throw Error('Invalid quote line');
    }
    if (local && !q.lines.some(l => l.unit === '')) throw Error('Invalid local quote lines');
    const t = totals(q.lines, q.priceBasis, q.taxRounding);
    if (q.net !== t.net || q.tax !== t.tax || q.gross !== t.gross || !Array.isArray(q.taxBreakdown) || q.taxBreakdown.length !== t.taxBreakdown.length || q.taxBreakdown.some((v, i) => !keys(v, ['category', 'net', 'tax', 'gross']) || v.category !== t.taxBreakdown[i]?.category || v.net !== t.taxBreakdown[i]?.net || v.tax !== t.taxBreakdown[i]?.tax || v.gross !== t.taxBreakdown[i]?.gross))
        throw Error('Invalid quote totals');
    return q;
}
function quoteJSON(q) { return JSON.stringify(readQuote(JSON.stringify(q)), null, 2); }
// Standalone entry point. No simulated project or sales plan.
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
    const format = lines.some(l => l.unit === '') ? localLines : 'fortress-quote';
    return parseQuote(JSON.stringify({format, version:1, documentId, createdAt, sourceRevision,
        projectName, priceBasis, lineRounding, taxRounding, lines, ...totals(lines, priceBasis, taxRounding)}), true);
}
exports.quoteFromLines = quoteFromLines;

// Never change quantity, unit price or the v1 snapshot to express a discount.
// Deduct whole yen after rounding the line, then use the original tax rules.
function adjustedQuote(snapshot, discounts) {
    const q = parseQuote(JSON.stringify(snapshot), discounts !== undefined);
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
    const party = value => esc(value).replace(/\r?\n/g, '<br>');
    const seal = header.seal ? require("./parties.js").validSeal(header.seal) : "";
    if (seal && !issuer) throw Error("押印する場合は自社名を入力してください。");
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
            fmt(l.amount)+(discounts?.[i]?'\n（値引き '+fmt(discounts[i])+'円）':''),taxLabel[l.taxCategory]]));
    const taxes = table('taxes', ['税区分','税抜金額','消費税','税込金額'], [1,2,3],
        q.taxBreakdown.map(t => [taxLabel[t.category],fmt(t.net),fmt(t.tax),fmt(t.gross)]));
    return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - ${esc(q.projectName)}</title><style>
@page{size:A4;margin:16mm}
*{box-sizing:border-box}
body{font-family:-apple-system,"Noto Sans CJK JP","Hiragino Sans",sans-serif;color:#172534;background:white;margin:0;font-size:12px;line-height:1.6;overflow-wrap:anywhere}
main{max-width:850px;margin:auto;padding:28px}
.mast{display:flex;justify-content:space-between;align-items:center;gap:16px;border-top:4px solid #17364b;border-bottom:1px solid #b9cbd1;padding:13px 0}
h1{font-size:26px;letter-spacing:.2em;margin:0;flex:none;color:#17364b}
.mast small{font-size:11px;text-align:right;color:#43596a}
.mast span{display:block}
.top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6%;margin:20px 0 22px;break-inside:avoid}
.to{border-bottom:1px solid #9bafb9;padding-bottom:6px;margin-bottom:10px}
.to strong,.company strong{display:block;font-weight:400}
.to strong::first-line{font-size:17px;font-weight:700}
.project{font-size:14px;font-weight:600}
.project::before{content:"工事名　";font-size:11px;font-weight:400;color:#43596a}
.company{display:grid;grid-template-columns:minmax(0,1fr) 22mm;gap:7px;align-content:start;font-size:11px;line-height:1.65}
.company strong::first-line{font-weight:700;font-size:15px}
.stamp{width:22mm;height:22mm;display:block}
.stamp img{display:block;width:100%;height:100%;object-fit:contain}
.total{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:2px 8px;padding:8px 0;margin-top:12px;border-bottom:2px solid #28736e;color:#17364b;font-size:12px}
.total strong{font-size:23px;letter-spacing:.02em;margin-left:auto}
h2{color:#17364b;font-size:13px;margin:18px 0 6px;break-after:avoid}
table{border-collapse:collapse;width:100%}
thead{display:table-header-group}
th,td{padding:7px 6px;border-bottom:1px solid #d5dfe4;text-align:left;overflow-wrap:anywhere}
th{background:#e9f0f3;color:#17364b;font-weight:600;border-top:1px solid #68828e;border-bottom:1px solid #a9bdc6}
tr,.summary{break-inside:avoid;page-break-inside:avoid}
.n,.total,.sum{font-variant-numeric:tabular-nums}
.n{text-align:right}
.summary{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:0 5%;align-items:start;margin-top:17px}
.summary h2{grid-column:1;grid-row:1;margin:0 0 4px;font-size:12px}
.taxes{grid-column:1;grid-row:2;font-size:11px}
.taxes th,.taxes td{padding:5px 3px}
.sum{grid-column:2;grid-row:1/3;font-size:12px;text-align:right;line-height:1.9}
.sum div,.sum b{display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap}
.sum b{margin-top:4px;padding-top:4px;font-size:15px;color:#17364b;border-top:2px solid #28736e}
.sum span{margin-left:auto}
footer>h2{padding-top:10px;border-top:1px solid #b9cbd1}
/* A single auto-layout table measures the widest rendered cells across all
   rows. Wrap long descriptions first and keep each numeric line intact. */
@media print, screen and (min-width:681px){
 table{table-layout:auto}
 th,td{border-left:1px solid #c2d1d9;border-right:1px solid #c2d1d9}
 th:first-child,td:first-child{border-left-color:#9fb4bf}
 th:last-child,td:last-child{border-right-color:#9fb4bf}
 tbody tr:last-child td{border-bottom-color:#9fb4bf}
 th,.n,.items td:last-child,.taxes td{white-space:nowrap}
 .items td:nth-child(2):not(:empty){min-width:6.5em}
 .items td:nth-child(6){white-space:pre-line;overflow-wrap:normal}
 .summary{grid-template-columns:minmax(min-content,1.5fr) minmax(0,1fr)}
}
@media print{
 main{padding:0}
 body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
 th{color:#172534;background:#edf2f6;border-block:1px solid #526579}
 td,th{padding:7px 5px}
 .items:has(tbody tr:nth-child(12)) td{padding-block:4px}
}
@media screen and (max-width:680px){
 body{font-size:14px;-webkit-text-size-adjust:100%}
 main{padding:16px}
 .mast{gap:10px;padding:10px 0}
 .mast small{font-size:11px}
 h1{font-size:21px;letter-spacing:.1em}
 .top,.summary{display:block}
 .top{margin:14px 0 18px}
 .total{font-size:13px;margin-top:5px}
 .total strong{font-size:21px}
 .company{grid-template-columns:minmax(0,1fr) 68px;margin-top:16px;font-size:12px}
 .stamp{width:68px;height:68px}
 .company strong::first-line{font-size:15px}
 h2,.summary h2{font-size:15px;margin:20px 0 0;padding-bottom:5px;border-bottom:2px solid #263b50}
 .taxes{font-size:13px}.taxes td{padding:0}
 .sum{font-size:14px;margin-top:12px}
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
 .items td:nth-child(6){white-space:pre-line;text-spacing-trim:space-all}
 .items td:nth-child(6),.taxes td:last-child{font-weight:700}
 .taxes tr{grid-template-columns:repeat(3,minmax(0,1fr));background:#f3f6f9;padding:12px}
 .taxes td:first-child{grid-column:1 / -1;font-weight:700}
 .taxes td:first-child::before{display:inline;margin-right:8px}
 .sum{line-height:1.9}.sum b{font-size:17px}
}
</style></head><body><main>
<div class="mast"><h1>${title}</h1><div class="meta"><small><span class="date">作成日 ${esc(quoteDate(q.createdAt))}</span><span class="number">見積番号 ${esc(q.documentId)}</span>${validity?`<span class="validity">有効期限 ${esc(validity)}</span>`:''}</small></div></div>
<div class="top"><div>${recipient?`<div class="to"><strong>${party(recipient)}</strong></div>`:''}
<div class="project">${esc(q.projectName)}</div>
<section class="total">税込見積合計 <strong>¥${fmt(q.gross)}</strong></section></div>
${issuer?`<div class="company meta"><strong>${party(issuer)}</strong><div class="stamp">${seal?`<img src="${seal}" alt="印影">`:""}</div></div>`:""}</div>
<h2>施工明細（${q.priceBasis === 'exclusive'?'税抜':'税込'}・円）</h2>${items}
<footer><section class="summary"><h2>税区分別集計（円）</h2>${taxes}
<div class="sum"><div>税抜小計 <span>¥${fmt(q.net)}</span></div><div>消費税 <span>¥${fmt(q.tax)}</span></div><b>税込合計 <span>¥${fmt(q.gross)}</span></b></div></section>
${notes}</footer>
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
