"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const E = require("./worklog"), I = require("./invoice"), A = require("./adapter");
const {validate} = require("./records");
const day = "2026-12-11";
const scope = {start:day, end:day, clientId:"client"};
const entry = {
  id:"day", revision:1, schema:E.INPUT, kind:"supportLabor", workDate:day, clientId:"client",
  quantity:"0.5", unitRateYen:"18000", status:"confirmed",
  expenses:[{id:"misc",kind:"その他",billing:"included",amountYen:"100"}],
  travel:{mode:"daily",fuel:"yes",verified:true,rule:"試験",origin:"架空",route:"往復",
    km:"120",kmPerL:"12",yenPerL:"170",toll:"both",tollYen:"880",returnYen:"1060"}
};
const review = E.review([entry],scope);
const doc = {
  schema:I.schema, number:"TEST-1", draftId:"d", issued:day, due:"2027-01-31", to:"架空宛先",
  basis:"out", rounding:"floor", checked:true,
  issuer:{name:"架空",reg:"T0000000000000",seal:"data:image/png;base64,eA=="},
  lines:A.rows(review).map(l=>({...l,rate:"10",category:"normal"}))
};
const invoice = I.issue(doc);
const fresh = () => structuredClone({
  clients:[{id:"client",label:"架空宛先"}],
  entries:[{...entry,closed:true,invoiceNo:invoice.number}],ledger:[invoice]
});
test("v1 without ledger, incomplete drafts and manual closing remain readable",()=>{
  const m = fresh();
  delete m.ledger;
  delete m.entries[0].invoiceNo;
  validate(m);
  m.entries.push({...entry,id:"planned",status:"draft",quantity:"",unitRateYen:"",planned:true});
  validate({...m,draft:{schema:I.schema,lines:[]}});
});
test("reference check and read are deterministic, with no mutation or key order dependency",()=>{
  const m = fresh();
  assert.equal(m.ledger[0].total,"14014");
  m.ledger[0].lines[0] = Object.fromEntries(Object.entries(m.ledger[0].lines[0]).reverse());
  m.ledger[0].lines.reverse();
  m.entries.push({...entry,id:"later"});
  const before=JSON.stringify(m);
  validate(m);
  assert.equal(JSON.stringify(m),before);
});
test("cancelled snapshot survives correction, new revision and reissue",()=>{
  const m=fresh();
  m.ledger[0].cancelled=true;
  const corrected={...entry,revision:2,unitRateYen:"20000"};
  m.entries=[corrected];
  validate(m);
  const lines=A.rows(E.review([corrected],scope)).map(l=>({...l,rate:"10",category:"normal"}));
  m.ledger.push(I.issue({...doc,number:"TEST-2",lines},m.ledger));
  m.entries=[{...corrected,closed:true,invoiceNo:"TEST-2"}];
  validate(m);
});
test("manual line and public label changes do not destroy the source link",()=>{
  const m=fresh();
  const extra={id:"manual",sourceType:"manual",name:"追加工事",unit:"件",date:day,qty:"1",price:"1000",rate:"10",category:"normal"};
  m.ledger=[I.issue({...doc,lines:[...doc.lines.map(l=>({...l,name:"施工"})),extra]})];
  validate(m);
  validate({clients:[],entries:[],ledger:[I.issue({...doc,lines:[extra]})]});
});
for(const [label,patch] of Object.entries({
  "total":s=>s.total="1",
  "subtotal":s=>s.subtotal="1",
  "tax":s=>s.tax="1",
  "line amount":s=>s.lines[0].amount="21000",
  "tax group":s=>s.groups[0].base="1",
  "extra group":s=>s.groups.push(s.groups[0]),
  "numeric cancelled":s=>s.cancelled=1,
  "string cancelled":s=>s.cancelled="false",
  "null cancelled":s=>s.cancelled=null,
  "unlinked cancellation":s=>s.cancelled=true,
  "cancelled wrong arithmetic":s=>{s.cancelled=true;s.lines[0].amount="2"},
  "modified date":s=>s.lines[0].date="2026-12-12",
  "unknown field":s=>s.unknown="extra"
})) test("reject "+label,()=>{
  const m=fresh();patch(m.ledger[0]);
  if(label==="cancelled wrong arithmetic")m.entries=[entry];
  assert.throws(()=>validate(m));
});
for (const [label,patch] of Object.entries({
  "quantity":e=>e.quantity="1",
  "price":e=>e.unitRateYen="28000",
  "revision":e=>e.revision++,
  "date":e=>e.workDate="2026-12-12",
  "fuel":e=>e.travel.km="144",
  "return toll":e=>e.travel.returnYen="0",
  "missing expense":e=>e.expenses=[],
  "new expense":e=>e.expenses.push({...e.expenses[0],id:"more"}),
  "omitted":e=>e.omit=true,
  "open":e=>e.closed=false,
  "orphan":e=>e.invoiceNo="OTHER",
  "planned":e=>e.planned=true,
  "unconfirmed":e=>e.status="draft"
})) test("reject source "+label,()=>{
  const m=fresh();patch(m.entries[0]);assert.throws(()=>validate(m));
});
test("reject missing ledger, missing day, duplicate number and duplicate day",()=>{
  const m=fresh();
  for(const variant of [{ledger:[]},{entries:[]},{ledger:[invoice,invoice]},{entries:[entry,entry]}])
    assert.throws(()=>validate({...m,...variant}));
});
test("reject internally balanced replacement with same source ID but different amounts",()=>{
  for(const delta of [{qty:"1"},{price:"18002"},{unit:"件"}]){
    const m=fresh(), d=structuredClone(doc);
    Object.assign(d.lines[0],delta);
    assert.throws(()=>A.verify(d,review));
    m.ledger=[I.issue(d)];
    assert.throws(()=>validate(m));
  }
});

test("a reduced marker cannot silently accompany a 10 percent rate",()=>{
  const bad=structuredClone(doc);
  bad.lines[0].category="reduced";
  assert.throws(()=>I.calculate(bad),/軽減/);
  assert.throws(()=>I.issue(bad),/軽減/);
  const m=fresh();
  m.ledger[0].lines[0].category="reduced";
  assert.throws(()=>validate(m),/軽減/);
  bad.lines[0].rate="8";
  assert.throws(()=>I.issue(bad),/日報/);
  assert.doesNotThrow(()=>I.issue({...bad,lines:[{...bad.lines[0],sourceType:"manual",sourceId:"",sourceRevision:""}]}));
});
