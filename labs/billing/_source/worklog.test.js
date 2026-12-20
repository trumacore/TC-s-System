"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const E = require("./worklog.js");
const filter = {clientId:"c1",start:"2026-12-01",end:"2026-12-31"};
const support = (fields={}) => ({schema:E.INPUT,id:"r1",revision:1,kind:"supportLabor",status:"confirmed",
  workDate:"2026-12-18",clientId:"c1",siteLabel:"架空南棟",quantity:"1",unitRateYen:"18000",expenses:[],...fields});
const expense = (fields={}) => ({id:"x1",kind:"ETC",amountYen:"880",billing:"included",...fields});
const draft = (entries,opts={}) => E.createInvoiceDraft(entries,{...filter,...opts});
const codes = response => response.pending.flatMap(x=>x.issues.map(i=>i.code));
test("1人工と別途ETCを金額・日付付きで出す", ()=>{
  const d=draft([support({expenses:[expense()],projectId:"the-system-project",memo:"社外秘のメモ"})]);
  assert.equal(d.status,"ready_for_review");
  assert.equal(d.candidateSubtotalYen,"18880");
  assert.equal(d.taxStatus,"not_calculated");
  assert.deepEqual(d.lines.map(l=>l.id),["r1:labor","r1:expense:x1"]);
  assert.ok(d.lines.every(l=>l.workDate==="2026-12-18" && l.projectId==="the-system-project"));
  assert.ok(!JSON.stringify(d).includes("社外秘のメモ"));
});
test("0.5人工を端数誤差なしで計算する", ()=>{
  assert.equal(draft([support({quantity:"0.5"})]).candidateSubtotalYen,"9000");
  assert.equal(draft([support({quantity:"0.001",unitRateYen:"20000"})]).candidateSubtotalYen,"20");
});
test("1円未満の端数を丸めず止める", ()=>{
  const d=draft([support({quantity:"0.1",unitRateYen:"1001"})]);
  assert.equal(d.status,"needs_review");
  assert.equal(d.lines.length,0);
  assert.ok(codes(d).includes("fractional_yen"));
  assert.throws(()=>E.toDraftCsv(d));
});
test("単価未入力と明示的な0円を区別する", ()=>{
  const d=draft([support({unitRateYen:""})]);
  assert.ok(codes(d).includes("invalid_rate"));
  assert.equal(draft([support({unitRateYen:"0"})]).lines[0].amountYen,"0");
});
test("人工の0・負値・指数表記・大きすぎる桁を拒否する", ()=>{
  for(const q of ["0","-1","1e-1","1.0001","1000000","",2])
    assert.ok(codes(draft([support({quantity:q})])).includes("invalid_quantity"),String(q));
});
test("日付の文字列範囲を使い、うるう年と実在日を検査する", ()=>{
  assert.equal(E.isDate("2024-02-29"),true);
  for(const x of ["2026-02-29","2026-04-31","2026-13-01","2026-1-01","2200-02-29","2026-01-00"])
    assert.equal(E.isDate(x),false,x);
  assert.ok(codes(draft([support({workDate:"2026-12-32"})])).includes("invalid_date"));
});
test("対象期間両端を含み、別取引先と期間外は外す", ()=>{
  const rows=[
    support({id:"start",workDate:"2026-12-01"}),
    support({id:"end",workDate:"2026-12-31"}),
    support({id:"prior",workDate:"2026-11-30"}),
    support({id:"next",workDate:"2027-01-01"}),
    support({id:"another",clientId:"c2",status:"draft"})
  ];
  const d=draft(rows.reverse());
  assert.deepEqual(d.lines.map(x=>x.sourceId),["start","end"]);
  assert.equal(d.pending.length,0);
  assert.equal(d.period.inclusive,true);
});
test("締め期間は逆転・空欄・不正な日付を拒否する", ()=>{
  for(const x of [{start:"2027-01-01"},{end:""},{end:"2026-12-32"},{clientId:""}])
    assert.throws(()=>draft([],x));
});
test("下書きは小計に入らず、残っている間はCSV不可", ()=>{
  const d=draft([support(),support({id:"hold",status:"draft"})]);
  assert.equal(d.candidateSubtotalYen,"18000");
  assert.equal(d.status,"needs_review");
  assert.ok(codes(d).includes("unconfirmed"));
  assert.throws(()=>E.toDraftCsv(d));
});
test("経費の請求扱い不明や別途金額未入力は日報ごと止める", ()=>{
  for(const [billing,amountYen,code] of [["","","undecided_expense"],["included","","invalid_expense_amount"]]){
    const d=draft([support({expenses:[expense({billing,amountYen})]})]);
    assert.ok(codes(d).includes(code));
    assert.equal(d.lines.length,0);
  }
});
test("請求しない扱いの経費は額が記録されていても加算しない", ()=>{
  const d=draft([support({expenses:[expense({billing:"excluded"})]})]);
  assert.equal(d.lines.length,1);
  assert.equal(d.candidateSubtotalYen,"18000");
});
test("同じ日報IDまたは経費IDを二重計上しない", ()=>{
  let d=draft([support(),support()]);
  assert.equal(d.status,"needs_review");
  assert.equal(d.lines.length,0);
  assert.deepEqual(codes(d),["duplicate_source","duplicate_source"]);
  d=draft([support({expenses:[expense(),expense()]})]);
  assert.equal(d.lines.length,0);
  assert.ok(codes(d).includes("duplicate_or_invalid_expense_id"));
});
test("請求済みの元IDは編集後の版でも再請求しない", ()=>{
  const d=draft([support({revision:2}),support({id:"r2"})],{alreadyBilledSourceIds:["r1"]});
  assert.deepEqual(d.lines.map(l=>l.sourceId),["r2"]);
  assert.deepEqual(d.excluded,[{sourceId:"r1",reason:"already_billed",sourceRevision:2}]);
});
test("確定時の版番号と出力IDは一貫する", ()=>{
  const d=draft([support({revision:7,expenses:[expense()]})]);
  assert.deepEqual(d.lines.map(l=>[l.sourceId,l.sourceRevision,l.id]),[["r1",7,"r1:labor"],["r1",7,"r1:expense:x1"]]);
  assert.deepEqual(d,draft([support({revision:7,expenses:[expense()]})]));
});
test("オーバーフローする明細・過大な合計を出力しない", ()=>{
  assert.ok(codes(draft([support({quantity:"2",unitRateYen:"999999999999"})])).includes("line_limit"));
  const d=draft([support({unitRateYen:"999999999999"}),support({id:"r2",unitRateYen:"1"})]);
  assert.equal(d.candidateSubtotalYen,null);
  assert.equal(d.issues[0].code,"total_limit");
  assert.throws(()=>E.toDraftCsv(d));
});
test("現場名がCSVの数式に解釈されないようにし、引用符もエスケープする", ()=>{
  const d=draft([support({siteLabel:'  =HYPERLINK("x","y")'})]);
  const csv=E.toDraftCsv(d);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("\"'=HYPERLINK(\"\"x\"\",\"\"y\"\")\""));
  assert.ok(csv.includes('"2026-12-18"'));
  assert.ok(!csv.includes("r1"));
});
test("空の候補や対応しない記録を確定明細にしない", ()=>{
  assert.equal(draft([]).status,"empty");
  assert.throws(()=>E.toDraftCsv(draft([])));
  const d=draft([support({schema:"future",kind:"contract",status:"posted"}),null]);
  assert.equal(d.lines.length,0);
  for(const c of ["invalid_schema","unsupported_kind","invalid_status","invalid_entry"])assert.ok(codes(d).includes(c));
});
test("HTMLは同じエンジンを内包し外部スクリプト参照なし", ()=>{
  const html=fs.readFileSync(require("node:path").join(__dirname,"..","index.html"),"utf8");
  assert.ok(html.includes(E.INPUT));
  assert.ok(html.includes("FORTRESS WORKLOG"));
  assert.ok(!html.includes("/* @engine */") && !html.includes("/* @demo */"));
  assert.doesNotMatch(html,/<script\s+[^>]*\bsrc=/i);
});
