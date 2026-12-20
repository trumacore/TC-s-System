const {test}=require("node:test"), assert=require("node:assert/strict"), E=require("./worklog");
const base={schema:E.INPUT,id:"a",revision:2,clientId:"c",siteLabel:"架空",workDate:"2026-12-18",status:"confirmed",kind:"supportLabor",quantity:"1",unitRateYen:"0",expenses:[]};
const regular={mode:"weekday",km:"120",kmPerL:"12",yenPerL:"170",tollYen:"880"};
const overtime={...regular,mode:"overtime",returnYen:"1060"};
const draft=e=>E.createInvoiceDraft([e],{clientId:"c",start:"2026-12-01",end:"2026-12-31"});
for(const [travel,sum] of [[regular,"2580"],[overtime,"3640"],[{...regular,km:"0.3",kmPerL:"0.1",yenPerL:"0.000",tollYen:"0"},"0"],[{...regular,km:"0.3",kmPerL:"0.1",yenPerL:"170"},"1390"]]){
  test(sum,()=>{
    const d=draft({...base,travel});
    assert.equal(d.status,"ready_for_review");
    assert.equal(d.candidateSubtotalYen,sum);
    assert.ok(d.lines.every(l=>l.sourceId==="a"&&l.sourceRevision===2&&l.workDate===base.workDate));
    if(travel===overtime)assert.deepEqual(d.lines.map(l=>l.amountYen).sort(),["0","1060","1700","880"]);
  });
}
function blocked(e){
  const d=draft(e);
  assert.equal(d.status,"needs_review");
  assert.equal(d.lines.length,0);
  assert.throws(()=>E.toDraftCsv(d));
}
for(const k of Object.keys(overtime))test("missing "+k,()=>blocked({...base,travel:{...overtime,[k]:""}}));
for(const patch of [{kmPerL:"0"},{km:"-1"},{km:"1"},{km:"1e2"},{mode:"holiday"},{returnYen:"0"},{tollYen:"1.1"},{km:"999999",kmPerL:"0.001",yenPerL:"2000"}])
  test(JSON.stringify(patch),()=>blocked({...base,travel:{...regular,...patch}}));
for(const workDate of ["2026-12-19","2026-12-20"])test(workDate,()=>blocked({...base,travel:overtime,workDate}));
for(const kind of ["ETC","交通費"])test(kind,()=>{
  const x={id:"m",kind,billing:"included",amountYen:"10"};
  blocked({...base,expenses:[x],travel:regular});
  assert.equal(draft({...base,expenses:[x]}).candidateSubtotalYen,"10");
  assert.equal(draft({...base,expenses:[{...x,billing:"excluded"}],travel:regular}).candidateSubtotalYen,"2580");
});
