const test=require("node:test"), assert=require("node:assert/strict"), E=require("./worklog");
const A=require("./adapter"), I=require("./invoice");
const filter={clientId:"a",start:"2026-12-17",end:"2026-12-18"};
const a={schema:E.INPUT,id:"one",revision:1,clientId:"a",workDate:filter.start,kind:"supportLabor",status:"confirmed",quantity:"1",unitRateYen:"18000",expenses:[]};
const b={...a,id:"two",workDate:filter.end};
const review=(...rows)=>E.review(rows,filter);
test("2 dates and source mapping",()=>{
 const d=review(a,b,{...b,id:"other",clientId:"b"},{...b,id:"past",workDate:"2026-12-16"});
 const lines=A.rows(d);
 assert.equal(d.count,2);
 assert.deepEqual(lines.map(x=>x.date),[filter.start,filter.end]);
 assert.deepEqual(lines.map(x=>x.sourceId),["one","two"]);
 assert.ok(lines.every(x=>x.sourceRevision===1&&x.sourceType==="worklog"&&!x.rate&&!x.category));
 const doc={schema:I.schema,number:"SIM",issued:"2026-12-31",due:"2027-01-31",basis:"out",rounding:"floor",checked:true,
   issuer:{name:"架空会社",reg:"T0000000000000",seal:"data:image/png;base64,eA=="},to:"架空工業 御中",lines};
 assert.throws(()=>I.issue(doc),/税率/);
 doc.lines=lines.map(l=>({...l,category:"normal",rate:"10"}));
 A.verify(doc,d);
 for(const to of ["",null,1," "])assert.throws(()=>I.issue({...doc,to}),/宛先/);
 assert.throws(()=>I.issue({...doc,issued:""}),/発行日/);
 const snapshot=I.issue(doc);
 assert.equal(snapshot.total,"39600");
 assert.deepEqual(snapshot.lines.map(x=>x.date),[filter.start,filter.end]);
 assert.throws(()=>I.issue({...doc,number:"SIM-2"},[snapshot]),/発行済み/);
});
test("same day approval linked to revisions",()=>{
 const c={...b,workDate:a.workDate};
 const d=review(a,c);
 assert.equal(d.lines.length,0);
 const distinct=d.pending[0].signature;
 assert.equal(review({...a,distinct},{...c,distinct}).lines.length,2);
 assert.equal(review({...a,distinct},{...c,distinct,revision:2}).lines.length,0);
 assert.equal(review(a,{...c,omit:true}).lines.length,1);
 assert.equal(review(a,{...c,closed:true}).lines.length,0);
});
test("duplicate IDs never excluded by mistake",()=>{
 const d=review(a,{...b,id:a.id,closed:true});
 assert.equal(d.pending.length,2);assert.equal(d.lines.length,0);
});
test("closed and omitted stay out",()=>{
 const d=review({...a,omit:true},{...b,closed:true});
 assert.equal(d.excluded.length,2);assert.equal(d.status,"empty");
 assert.throws(()=>A.rows(d));
});
for(const patch of [{unitRateYen:""},{status:"draft"},{travel:{mode:"weekday",km:"120",kmPerL:"12",yenPerL:"170",tollYen:"880"}}])
 test("hold "+JSON.stringify(patch),()=>{
  const d=review(a,{...b,...patch});
  assert.equal(d.pending.length,1);assert.equal(d.candidateSubtotalYen,"18000");
  assert.throws(()=>A.rows(d));assert.throws(()=>E.toDraftCsv(d));
 });
