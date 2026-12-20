"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Q = require("./quote");
const I = require("./invoice");
const C = require("../../../_src/dist/index.js");
const snapshot = C.readQuote(JSON.stringify(require("./sample-quote.json")));
const csv = C.quoteCSV(snapshot);
const args = { date:"2026-12-20", gross:"178860", rounding:"floor" };
const one = (q,p,a,rate="10%",basis="税抜") => csv.split("\r\n")[0] + '\r\n"架空","工事","",'+q+',"m",'+p+','+a+',"'+rate+'","'+basis+'"\r\n';

test("TCS public snapshot, file and pasted CSV agree on all public lines",()=>{
  const d = Q.fromQuote(snapshot,args.date);
  for (const source of [csv,csv.slice(1),csv.replaceAll("\r\n","\n").trim()]) assert.deepEqual(Q.fromCSV(source,args),d);
  assert.equal(d.previewOnly,true);
  assert.equal(d.total,"178860");
  assert.equal(d.tax,"16260");
  assert.deepEqual(d.lines.map(l=>[l.date,l.qty,l.unit,l.amount]),[["2026-12-20","100","m","65000"],["2026-12-20","144","m","93600"],["2026-12-20","20","個","4000"]]);
  assert.doesNotMatch(JSON.stringify(d),/sourceKeys|purchasePrice|profit|原価|社内|memo|documentId/);
  assert.throws(()=>I.issue({...d,schema:I.schema,number:"test",issued:args.date,due:"2027-01-31",to:"架空",
    issuer:{name:"テスト",reg:"T0000000000000",seal:"data:image/png;base64,eA=="},checked:true,rounding:"floor"}),/参照元/);
});
test("quoted commas, quotes, newlines and length labels",()=>{
  const name='南,面"テスト"\n継ぎ目';
  const q=structuredClone(snapshot);q.lines[0].name=name;
  assert.equal(Q.fromCSV(C.quoteCSV(q),args).lines[0].name,name+"　10×10mm");
});
test("reject unsupported documents, overflow, missing and private fields",()=>{
  for(const s of ["",csv.split("\r\n")[0],csv.replace("現場名","社内原価"),csv.replace("個","個\x00"),
    csv.replace("北面目地","�"),csv+'""\r\n',csv.replace("100","-1"),csv.replace("100","0"),
    csv.replace("100","1e2"),csv.replace("100","100.0001"),csv.replace("650,","650.0,"),
    csv.replace("税抜","税込"),csv.replace("北面と","別の"),csv.replace("品目","品目,原価"),csv.replace('品目"', '品目"z'),
    csv.slice(0,-4),csv.replace('"m"', 'm"'),"a".repeat(524289)])
      assert.throws(()=>Q.fromCSV(s,args));
});
test("refuse guessed dates, tax and rounding, prevent hidden differences",()=>{
  for(const p of [{date:""},{date:"2026-02-29"},{gross:undefined},{gross:"100000"},{gross:"178861"},{rounding:""}])
    assert.throws(()=>Q.fromCSV(csv,{...args,...p}));
  for(const tax of ["対象外","非課税","0%","未設定",""]) assert.throws(()=>Q.fromCSV(csv.replace("10%",tax),args));
  for(const q of [{version:2},{net:162601},{tax:0},{gross:178861},{priceBasis:"tax_unknown"}])
    assert.throws(()=>Q.fromQuote({...snapshot,...q},args.date));
  assert.throws(()=>Q.fromCSV(csv.replace("65000","65001"),args),/1行目/);
  assert.throws(()=>Q.fromCSV(csv.replace("65000","65001").replace("93600","93599"),args),/1行目/);
});
test("decimal metres preserve quantities, each amount rounded as specified",()=>{
  for(const [lineRounding,amt,gross] of [["floor",52079,57286],["ceil",52080,57288],["nearest",52080,57288]]){
    const data=one("80.123",650,amt);
    const d=Q.fromCSV(data,{...args,lineRounding,gross:String(gross)});
    assert.equal(d.lines[0].qty,"80.123");
    assert.equal(d.lines[0].amount,String(amt));
    assert.throws(()=>Q.fromCSV(data,{...args,gross:String(gross)}),/端数処理/);
  }
  assert.throws(()=>Q.fromCSV(one("80.123",650,52079),{...args,gross:"57286",lineRounding:"ceil"}),/金額/);
  assert.equal(Q.fromCSV(one("6.66",650,4329),{...args,gross:"4761"}).total,"4761");
  assert.equal(Q.fromCSV(one("1",0,0),{...args,gross:"0"}).total,"0");
});
test("rates grouped once per invoice including reduced-rate and inclusive pricing",()=>{
  const row=(...a)=>one(...a).split("\r\n")[1];
  const data=one("1",15,15)+row("1",15,15)+"\r\n"+row("1",100,100,"8%");
  const d=Q.fromCSV(data,{...args,gross:"141"});
  assert.deepEqual(d.groups,[{base:"30",rate:"10",tax:"3"},{base:"100",rate:"8",tax:"8"}]);
  assert.equal(d.lines.at(-1).category,"reduced");
  assert.equal(Q.fromCSV(one("1",110,110,"10%","税込"),{...args,gross:"110"}).tax,"10");
  assert.equal(Q.fromCSV(one("1",15,15),{...args,gross:"17",rounding:"nearest"}).tax,"2");
});
