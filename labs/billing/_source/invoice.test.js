const test=require("node:test"),assert=require("node:assert/strict"),I=require("./invoice"),E=require("./worklog"),A=require("./adapter");
const line={id:"x",sourceType:"manual",name:"試験",date:"2026-12-18",qty:"1",price:"5",unit:"件",rate:"10",category:"normal",memo:"内部"};
const d={schema:I.schema,number:"DEMO",issued:"2026-12-31",due:"2027-01-31",basis:"out",rounding:"floor",checked:true,to:"架空",issuer:{name:"架空事業所",reg:"T0000000000000",seal:"data:image/png;base64,eA==",cost:"内部"},lines:[line,{...line,id:"y"},{...line,id:"z",rate:"8",category:"reduced",price:"13"}]};
test("tax buckets once per invoice",()=>{
 assert.deepEqual(I.calculate(d).groups,[{rate:"10",base:"10",tax:"1"},{rate:"8",base:"13",tax:"1"}]);
 assert.equal(I.calculate({...d,basis:"in"}).total,"23");
 assert.equal(I.calculate({...d,basis:"in",rounding:"nearest"}).tax,"2");
 assert.equal(I.calculate(d).total,"25");
});
for(const patch of [{checked:false},{issuer:{...d.issuer,seal:"not-a-png"}},{basis:""},{rounding:""},{lines:[line,line]},{lines:[{...line,basis:"in"}]},{lines:[{...line,rate:""}]}])
 test("blocked "+JSON.stringify(patch).slice(0,48),()=>assert.throws(()=>I.issue({...d,...patch})));
test("history snapshot and number reservation",()=>{
 const t=structuredClone(d),s=I.issue(t);t.issuer.name="変更";t.lines[0].price="120";
 assert.equal(s.issuer.name,d.issuer.name);assert.equal(s.total,"25");assert.ok(!JSON.stringify(s).includes("内部"));
 assert.throws(()=>I.issue(t,[{...s,cancelled:true}]));
});
const trip={mode:"daily",rule:"土曜実費",verified:true,fuel:"yes",toll:"none",origin:"拠点",route:"往復",km:"120",kmPerL:"12",yenPerL:"170"};
const cost=x=>E.travelCost({...trip,...x},"2026-12-19");
test("Saturday fuel only, ETC modes, daily rounding",()=>{
 assert.equal(cost({}).total,"1700");assert.equal(cost({verified:false}).issue.code,"rule");
 assert.equal(cost({fuel:"no",toll:"total",tollYen:"1940"}).total,"1940");
 assert.ok(cost({toll:"total",tollYen:"1940",returnYen:"1"}).issue);
 assert.equal(cost({toll:"both",tollYen:"880",returnYen:"1060"}).total,"3640");
 assert.ok(cost({km:"1"}).issue);assert.equal(cost({km:"1",fuelRound:"ceil"}).total,"15");
});
test("source links and reissue",()=>{
 const e={schema:E.INPUT,clientId:"c",workDate:line.date,kind:"supportLabor",quantity:"1",unitRateYen:"123",status:"confirmed",id:"a",revision:1,expenses:[]};
 const rev=x=>E.review([x],{clientId:"c",start:e.workDate,end:e.workDate});
 for(const patch of [{status:"draft"},{planned:true},{closed:true}])assert.throws(()=>A.rows(rev({...e,...patch})));
 const linked={...d,lines:A.rows(rev(e)).map(l=>({...l,rate:"10",category:"normal"}))};
 assert.throws(()=>A.verify(linked,rev({...e,revision:2})));
 const s=I.issue(linked);assert.throws(()=>I.issue({...linked,number:"OTHER"},[s]));
});
test("mixed origins and draft lock",()=>{
 const sample=require("./sample-invoice.json");
 assert.equal(I.calculate(sample).total,"40150");
 const source={...d,draftId:"trial-lock"};
 assert.throws(()=>I.issue({...source,number:"DIFFERENT"},[I.issue(source)]));
});
