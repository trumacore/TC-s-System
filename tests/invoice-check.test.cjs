"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const days=require("../_src/dist/days.js");
const invoice=require("../_src/dist/invoice-check.js");
const filter={clientId:"ac",month:"2026-12",cutoff:"20"};
const day=(id="A",workDate="2026-12-20",patch={})=>({
    id,workDate,revision:1,schema:days.engine.INPUT,kind:"supportLabor",status:"confirmed",planned:false,
    clientId:"ac",siteLabel:"補修",quantity:"1",unitRateYen:"18005",expenses:[],memo:"PRIVATE-1",
    address:"PRIVATE-2",activity:"PRIVATE-3",materials:"PRIVATE-4",overtime:false,...patch
});
const start=(...entries)=>days.apply(days.snapshot(),{days:entries,newClient:"架空の施工店",editId:null});
const add=(s,e)=>days.apply(s,{days:[e],editId:null});
const totals=(s,mode="floor")=>invoice.calculate(s,structuredClone(s),filter,"normal",mode);

test("the cutoff is inclusive; the receiver derives its own lines and does not copy private fields",()=>{
    const travel={mode:"daily",verified:true,rule:"PRIVATE-5",fuel:"yes",toll:"both",tollYen:"700",returnYen:"600",
        km:"100",kmPerL:"10",yenPerL:"170",route:"往復",origin:"PRIVATE-6",fuelRound:""};
    let s=start(day("B","2026-11-21",{quantity:"0.5",unitRateYen:"18000"}),day("C","2026-12-21"),
        day("D","2026-12-05",{status:"draft",planned:true}),day("E","2026-11-20"));
    s=add(s,{...day(),travel});
    s.book.clients[0].label="PRIVATE-7";
    const copy=structuredClone(s);
    const review=invoice.prepare(s,copy,{...filter,lines:[{amount:"1"}],subtotal:"1"});
    assert.equal(review.recipient,"架空の施工店 御中");
    assert.equal(review.excluded,1);
    assert.equal(review.lines.length,5);
    assert.equal(review.subtotal,"30005");
    assert.deepEqual(new Set(review.lines.map(l=>l.sourceId)),new Set(["A","B"]));
    assert.equal(review.lines.filter(l=>l.name.includes("ETC")).length,2);
    const result=totals(s,"nearest");
    assert.equal(result.tax,"3001");
    assert.equal(result.total,"33006");
    assert.ok(result.lines.every(l=>l.sourceRevision===1 && l.sourceType==="worklog"));
    assert.doesNotMatch(JSON.stringify([review,result]),/PRIVATE/);
    result.lines[0].price="0";
    assert.deepEqual(copy,s);
});
test("round once after summing the rate group, with explicit category and rounding",()=>{
    const s=start(day(),day("B","2026-11-21"));
    for(const mode of ["floor","nearest","ceil"])assert.equal(totals(s,mode).tax,"3601");
    assert.equal(totals(start(day()),"floor").tax,"1800");
    assert.equal(totals(start(day()),"ceil").tax,"1801");
    assert.equal(totals(start({...day(),unitRateYen:"0"})).total,"0");
    for(const [code,mode] of [["","floor"],["reduced","floor"],["normal",""]])
        assert.throws(()=>invoice.calculate(s,s,filter,code,mode));
});
test("unresolved days, duplicates, empty periods, and hidden clients cannot become partial bills",()=>{
    const s=start(day());
    const hidden=structuredClone(s);
    hidden.book.clients[0].archived=true;
    for(const snapshot of [hidden,add(s,day("dup")),add(s,day("draft","2026-12-08",{status:"draft"})),
        start(day("next","2026-12-21")),start({...day(),omit:true}),start({...day(),status:"draft",planned:true})])
        assert.throws(()=>totals(snapshot));
    for(const patch of [{cutoff:""},{month:"2026-13"},{clientId:"unknown"}])
        assert.throws(()=>invoice.prepare(s,s,{...filter,...patch}));
    const acknowledged=days.apply(add(s,day("dup")),{confirmId:"dup"});
    assert.equal(totals(acknowledged).lines.length,2);
});
test("even same revision edits or later confirmation require a fresh review",()=>{
    const s=start(day());
    const changes=[v=>v.book.clients[0].formal="改名",v=>v.record.entries[0].unitRateYen="20000",
        v=>v.record.entries[0].revision++,v=>v.record.entries[0].workDate="2026-12-19"];
    for(const change of changes){
        const newer=structuredClone(s);
        change(newer);
        assert.throws(()=>invoice.prepare(s,newer,filter),/更新/);
        assert.throws(()=>invoice.calculate(s,newer,filter,"normal","floor"),/更新/);
    }
    const corrected=days.apply(s,{days:[{...day(),quantity:"0.5",unitRateYen:"20000",revision:2}],editId:"A"});
    assert.equal(totals(corrected).lines[0].sourceRevision,2);
    assert.equal(totals(corrected).total,"11000");
    assert.equal(totals(s).total,"19805");
});
