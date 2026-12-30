"use strict";
// Frozen v1 layout. Output uses a positive list of public fields only.
const h=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const yen=value=>BigInt(value).toLocaleString("ja-JP");
const date=value=>value.replaceAll("-","/");
function widths(rows){
    // Size a column against the widest cell across the entire document.
    const limits=[[12,15],[24,49],[10,17],[11,21],[8,11],[13,24]];
    const weights=limits.map(([lo,hi],i)=>rows.reduce((max,row)=>{
        const width=[...row[i]].reduce((n,c)=>n+(c.charCodeAt(0)<128?1:1.8),3);
        return Math.max(max,Math.min(hi,width));
    },lo));
    const total=weights.reduce((a,b)=>a+b,0);
    return weights.map(n=>`<col style="width:${(100*n/total).toFixed(3)}%">`).join("");
}
const css=`
@page{size:A4 portrait;margin:14mm 13mm}
*{box-sizing:border-box}
body{margin:0 auto;max-width:184mm;padding:22px 14px;background:white;color:#162c3a;
font:14px/1.5 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Yu Gothic",sans-serif;
font-variant-numeric:tabular-nums;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}
header,.parties,.amount,.row{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
header{border-top:4px solid #214752;padding-top:12px}
h1{font-size:26px;letter-spacing:.18em;margin:0;flex:none}
.meta{text-align:right;font-size:.9em}
.parties{margin:22px 0;align-items:start;gap:6%}
.parties>div{width:47%;white-space:pre-wrap}
.to{font-size:1.24em;font-weight:650}
.from{font-size:.95em}
img{float:right;width:20mm;height:20mm;object-fit:contain;margin:0 0 5px 8px}
.amount{padding:9px 0;border-bottom:2px solid #214752;margin:12px 0 16px;font-size:1.07em}
.amount b{font-size:1.55em;letter-spacing:.015em;text-align:right}
table{width:100%;border-collapse:collapse;table-layout:fixed}
tr,section,.amount,header{break-inside:avoid}
th,td{border:1px solid #bccbd1;padding:6px 5px;vertical-align:top;text-align:right}
th{font-size:.9em;font-weight:600;color:#1d4652;background:#edf3f3}
.items th:nth-child(-n+2),.items td:nth-child(-n+2),.tax th:first-child,.tax td:first-child{text-align:left}
td:nth-child(2){white-space:pre-wrap}
.items{font-size:.94em}
.items td:last-child{font-weight:600}
section{margin-top:16px}
.row{padding:5px 0}
.summary{margin-left:auto;width:53%;min-width:min(100%,16em)}
.grand{font-size:1.12em;font-weight:bold;border-top:1px solid #668896}
h2{font-size:1em;color:#214752;margin:0 0 6px}
.note{white-space:pre-wrap;margin:18px 0 0;border-top:1px solid #bacbd1;padding-top:10px}
.tax{font-size:.94em}
@media print{
body{padding:0;font-size:10pt}
header{padding-top:8px}.parties{margin:14px 0}
.amount{padding:6px 0;margin:10px 0 12px}
th,td{padding:3px 5px;line-height:1.35}
thead{display:table-header-group}img{max-width:32%}
section{display:flex;gap:5%;align-items:start;margin-top:12px}
.rates{width:54%;order:1}.summary{width:41%;order:2;min-width:0}
.row{padding:3px 0}
.note{display:flex;gap:15px;break-inside:avoid;margin-top:10px;padding-top:6px}
.note h2{width:6em;flex:none;margin:0}
}
@media only screen and (max-width:620px){
body{font-size:14px;padding:16px 12px}
.parties{display:block}.parties>div{width:100%;margin:12px 0;display:flow-root}
h1{font-size:22px}.meta{font-size:12px}.amount{flex-wrap:wrap}.amount b{margin-left:auto}
.items,.items tbody{display:block}.items colgroup,.items thead{display:none}
.items tr{display:grid;grid-template-columns:1fr 1fr;border:1px solid #bccbd1;margin-top:9px}
.items td{border:0;text-align:left;padding:4px 8px}
.items td:nth-child(-n+2){grid-column:1/-1}
.items td:nth-child(1){font-size:.9em;color:#214752;background:#edf3f3}
.items td:nth-child(2){font-size:1.1em;font-weight:bold}
.items td:nth-child(n+3):before{content:attr(data-title)" ";font-size:.85em;color:#456470}
.summary{width:100%}.tax th,.tax td{padding:5px 3px}
}`;
function render(doc){
    if(doc.version!==1 && doc.version!==2)throw Error("未対応の請求書です。");
    const a=doc.header,inc=a.basis==="in",base=inc?"税込":"税抜";
    const titles=["取引日","品目","数量","単価","税率","金額"];
    const rows=doc.lines.map(l=>[date(l.date),l.name,l.qty+(l.unit?" "+l.unit:""),yen(l.price),
        l.category==="reduced"?"8% 軽減":"10%",yen(l.amount)]);
    const block=(title,value)=>value?`<div class="note"><h2>${title}</h2>${h(value)}</div>`:"";
    return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>請求書 ${h(a.number)}</title><style>${css}</style></head><body>
<header><h1>請求書</h1><div class="meta">No. ${h(a.number)}<br>発行日　${date(a.issued)}</div></header>
<div class="parties"><div class="to">${h(a.to)}</div><div class="from">${a.seal?`<img src="${h(a.seal)}" alt="印影">`:""}${h(a.issuer)}${a.reg?`<br>登録番号　${h(a.reg)}`:""}</div></div>
<div class="amount">ご請求額（税込）<b>¥${yen(doc.total)}</b></div>
<h2>ご請求明細（${base}・円）</h2>
<table class="items"><colgroup>${widths(rows)}</colgroup><thead><tr>${titles.map(t=>`<th>${t}</th>`).join("")}</tr></thead>
<tbody>${rows.map(row=>`<tr>${row.map((t,i)=>`<td data-title="${titles[i]}">${h(t)}</td>`).join("")}</tr>`).join("")}</tbody></table>
<section><div class="summary"><div class="row">${base}小計<b>¥${yen(doc.subtotal)}</b></div>
<div class="row">${inc?"うち":""}消費税等<b>¥${yen(doc.tax)}</b></div>
<div class="row grand">税込合計<b>¥${yen(doc.total)}</b></div></div>
<div class="rates"><h2>税率別内訳（円）</h2><table class="tax"><thead><tr><th>適用税率</th><th>${base}金額</th><th>${inc?"うち":""}消費税等</th></tr></thead>
<tbody>${doc.groups.map(g=>`<tr><td>${g.rate}%${g.rate==="8"?" 軽減":""}</td><td>${yen(g.base)}</td><td>${yen(g.tax)}</td></tr>`).join("")}</tbody></table></div></section>
${block("お支払期限",date(a.due))}${block("お振込先",a.bank)}${block("備考",a.notes)}
</body></html>`;
}
module.exports={render};
