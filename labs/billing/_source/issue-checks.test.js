"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const I=require("./invoice"), {validate}=require("./records");

const line={id:"line",date:"2026-12-18",sourceType:"manual",name:"施工",qty:"1",unit:"式",price:"100",rate:"10",category:"normal"};
const issuer={name:"架空",reg:"T0000000000000",seal:"data:image/png;base64,eA=="};
const invoice={schema:I.schema,number:"CHECK",issued:"2026-12-19",due:"2027-01-20",to:"架空宛先",issuer,
  basis:"out",rounding:"floor",checked:true,lines:[line]};
const records=(...ledger)=>({clients:[],entries:[],ledger});

for(const [rate,category] of [["7","normal"],["8","normal"],["10","reduced"],["0","normal"],["99","normal"],["10",""],["8",null]]){
  test("refuse unsupported rate and category "+JSON.stringify([rate,category]),()=>{
    const d={...invoice,lines:[line,{...line,id:"second",rate,category}]};
    for(const run of [I.calculate,I.issue])assert.throws(()=>run(d),/2行目.*税率|2行目.*軽減/);
  });
}
test("worklog charges stay standard even if the description was edited",()=>{
  const d={...invoice,lines:[{...line,sourceType:"worklog",sourceId:"day",sourceRevision:1,
    name:"名称変更",rate:"8",category:"reduced"}]};
  assert.throws(()=>I.calculate(d),/日報/);
  assert.throws(()=>I.issue(d),/日報/);
});
test("only the specimen number can be used in a newly issued trial",()=>{
  for(const reg of ["","T000000000000",null,["T0000000000000"],"T0000000000001"])
    assert.throws(()=>I.issue({...invoice,issuer:{...issuer,reg}}),/登録番号|見本番号/);
});
test("seal is optional, malformed images are not equivalent to absence",()=>{
  const s=I.issue({...invoice,issuer:{name:issuer.name,reg:issuer.reg}});
  assert.equal(s.issuer.seal,"");
  assert.equal(s.schema,"fortress.issued.v2");
  validate(records(s));
  for(const seal of [" ",false,0,["data:image/png;base64,eA=="],"data:image/jpeg;base64,eA=="])
    assert.throws(()=>I.issue({...invoice,issuer:{...issuer,seal}}),/印影/);
});
test("transaction date is explicit, independent of issue and due dates",()=>{
  for(const date of ["","2026-02-29","2023-09-30",null])
    assert.throws(()=>I.issue({...invoice,lines:[{...line,date}]}),/取引日/);
  for(const date of ["2023-10-01","2024-02-29","2026-12-18"]){
    const issued=I.issue({...invoice,lines:[{...line,date}]});
    assert.equal(issued.lines[0].date,date);
    assert.equal(issued.issued,invoice.issued);
  }
});
test("the same rate is rounded once and the reduced subtotal is separate",()=>{
  const d={...invoice,lines:[{...line,price:"5"},{...line,id:"two",price:"5"},
    {...line,id:"three",price:"13",name:"軽減対象品",category:"reduced",rate:"8"}]};
  const s=I.issue(d);
  assert.deepEqual(s.groups,[{base:"10",rate:"10",tax:"1"},{base:"13",rate:"8",tax:"1"}]);
  for(const [basis,rounding,total,tax] of [["out","floor","25","2"],["in","floor","23","0"],["in","nearest","23","2"],["out","ceil","26","3"]]){
    const s=I.issue({...d,basis,rounding});
    assert.deepEqual([s.total,s.tax],[total,tax]);
    validate(records(s));
  }
});

// Frozen example emitted by #33, not produced using the current engine.
const old={draftId:"",number:"OLD-7",issued:"2026-12-19",due:"2027-01-20",to:"旧テスト",toAddress:"",
  basis:"out",rounding:"floor",issuer:{name:"架空",brand:"",zip:"",address:"",contact:"",bank:"",reg:"T0000000000000",seal:"data:image/png;base64,eA=="},
  schema:"fortress.issued.v1",lines:[{id:"line",date:"2026-12-18",name:"施工",unit:"式",qty:"1",price:"100",rate:"7",category:"normal",sourceId:"",sourceRevision:"",sourceType:"manual",amount:"100"}],
  groups:[{rate:"7",base:"100",tax:"7"}],subtotal:"100",tax:"7",total:"107"};
test("historical v1 verification does not authorize another 7% issue",()=>{
  const before=structuredClone(old);
  validate(records(old,I.issue(invoice,[old])));
  assert.deepEqual(old,before);
  assert.throws(()=>I.issue({...old,schema:I.schema,checked:true,legacy:true}),/税率/);
  assert.throws(()=>I.issue({...invoice,number:old.number},[old]),/使用済み/);
  for(const patch of [{total:"108"},{issuer:{...old.issuer,seal:""}},{schema:"fortress.issued.v2"},{schema:"unknown"}])
    assert.throws(()=>validate(records({...old,...patch})));
});
