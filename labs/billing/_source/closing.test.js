const test=require("node:test"), assert=require("node:assert/strict"), E=require("./worklog");
const filter={clientId:"a",start:"2026-12-17",end:"2026-12-18"};
const a={schema:E.INPUT,id:"one",revision:1,clientId:"a",workDate:filter.start,kind:"supportLabor",status:"confirmed",quantity:"1",unitRateYen:"18000",expenses:[]};
const b={...a,id:"two",workDate:filter.end};
const review=(...rows)=>E.review(rows,filter);
test("2 dates and source mapping",()=>{
 const d=review(a,b,{...b,id:"other",clientId:"b"},{...b,id:"past",workDate:"2026-12-16"});
 const out=E.localInvoice(d,"2026-12-31",1);
 assert.equal(d.count,2);
 assert.deepEqual(out.invoice.items.map(x=>x.transaction_date),[filter.start,filter.end]);
 assert.deepEqual(out.sources.map(x=>x.sourceId),["one","two"]);
 assert.ok(out.invoice.items.every(x=>!("tax_type" in x)));
 for(const id of [0,null,1.5,2147483648])assert.throws(()=>E.localInvoice(d,filter.end,id));
 assert.throws(()=>E.localInvoice(d,"",1));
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
 assert.throws(()=>E.localInvoice(d,filter.end,1));
});
for(const patch of [{unitRateYen:""},{status:"draft"},{travel:{mode:"weekday",km:"120",kmPerL:"12",yenPerL:"170",tollYen:"880"}}])
 test("hold "+JSON.stringify(patch),()=>{
  const d=review(a,{...b,...patch});
  assert.equal(d.pending.length,1);assert.equal(d.candidateSubtotalYen,"18000");
  assert.throws(()=>E.localInvoice(d,filter.end,1));assert.throws(()=>E.toDraftCsv(d));
 });
