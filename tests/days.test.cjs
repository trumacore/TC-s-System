"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const days=require("../_src/dist/days.js");
const {holidaysFor}=require("../_src/web/holidays.js");
const {documents}=require("../_src/dist/document-store.js");
const estimate=require("../_src/dist/estimate.js");
const {emptyWorkspace}=require("../_src/dist/storage-model.js");
const backup=require("../_src/dist/backup.js");
const fresh=()=>documents(estimate,true);
const blank=()=>days.snapshot();
const day=(id="A",workDate="2026-12-20",values={})=>({
    id,workDate,revision:1,schema:days.engine.INPUT,kind:"supportLabor",status:"confirmed",
    clientId:"company",planned:false,siteLabel:"南面",quantity:"1",unitRateYen:"18000",
    expenses:[],address:"",activity:"",materials:"",memo:"社内",overtime:false,...values
});
const first=(...list)=>({editId:null,days:list.length?list:[day()],newClient:"架空の施工店",defaults:{rate:"18000",cutoff:"20"}});
const edit=(e,values)=>({editId:e.id,days:[{...e,...values,revision:e.revision+1}]});
const review=({record})=>days.engine.review(record.entries,{clientId:"company",...days.period.suggest("20","2026-12")});
const pass="日報試験用のパスワード123";

test("published Japanese holidays include moved dates and statutory days off",()=>{
    const dates=year=>[...holidaysFor(year).keys()].map(s=>s.slice(5)).join(" ");
    assert.equal(dates(2026),"01-01 01-12 02-11 02-23 03-20 04-29 05-03 05-04 05-05 05-06 07-20 08-11 09-21 09-22 09-23 10-12 11-03 11-23");
    assert.equal(dates(2027),"01-01 01-11 02-11 02-23 03-21 03-22 04-29 05-03 05-04 05-05 07-19 08-11 09-20 09-23 10-11 11-03 11-23");
    assert.equal(holidaysFor(2021).get("2021-07-23"),"スポーツの日");
    assert.equal(holidaysFor(2021).has("2021-10-11"),false);
    assert.equal(holidaysFor(2026).get("2026-09-22"),"休日");
    assert.equal(holidaysFor(2027).get("2027-03-22"),"休日");
});

test("the published 1955–2027 calendar contains 1067 local dates and has no fallback guesses",()=>{
    let count=0;
    for(let year=1955;year<=2027;year++)for(const [date,name] of holidaysFor(year)){
        assert.ok(days.engine.isDate(date) && date.startsWith(year+"-") && name.trim());
        count++;
    }
    assert.equal(count,1067);
    assert.equal(holidaysFor(1954),null);
    assert.equal(holidaysFor(2100),null);
});

test("invalid or incomplete new work and duplicate IDs never leave a partial directory",async()=>{
    const store=fresh();
    for(const bad of [first(day("a"),day("b","2026-12-20")),first(day("a"),day("a","2026-12-21")),
        first(day("x","2026-02-29")),first({...day(),quantity:"0.5",unitRateYen:"101"}),
        first({...day(),unitRateYen:""}),first({...day(),unitRateYen:"-1"}),
        {...first(),defaults:{cutoff:"0",rate:"18000"}}]){
        await assert.rejects(store.worklog.save(blank(),bad));
        assert.deepEqual(await store.worklog.load(),blank());
        assert.equal(await store.clients.load(),null);
    }
});
test("shared client identity, archived references and frozen rates across publisher edits",async()=>{
    const store=fresh(),log=store.worklog;
    const a=await log.save(blank(),first());
    const c=a.book.clients[0];
    assert.deepEqual(await store.clients.load(),a.book);
    await assert.rejects(store.clients.save(a.book,[]));
    await store.clients.save(a.book,[{...c,formal:"改名",archived:true}]);
    await assert.rejects(log.save(a,edit(day(),{quantity:"0.5"})),/別の画面/);
    const b=await log.load();
    assert.equal(b.record.entries[0].unitRateYen,"18000");
    assert.equal(review(b).candidateSubtotalYen,"18000");
    await assert.rejects(log.save(b,{editId:null,days:[day("B")]}));
    const next=await log.save(b,edit(day(),{quantity:"0.5"}));
    assert.equal(review(next).candidateSubtotalYen,"9000");
    assert.deepEqual(await store.list(),{found:[],invalid:0});
});
test("no blind correction or client mutation, stale records rejected, no shared object references",async()=>{
    const store=fresh(),log=store.worklog;
    const a=await log.save(blank(),first());
    const cmd=edit(day(),{siteLabel:"訂正"});
    const write=log.save(a,cmd);
    cmd.days[0].siteLabel="変更";
    const b=await write;
    assert.equal(b.record.entries[0].siteLabel,"訂正");
    b.record.entries[0].siteLabel="無効";
    await assert.rejects(log.save(b,edit(b.record.entries[0],{})),/別の画面/);
    await assert.rejects(log.save(a,edit(day(),{})),/別の画面/);
    const latest=await log.load();
    assert.equal(latest.record.entries[0].siteLabel,"訂正");
    await assert.rejects(log.save(latest,edit(day(),{})));
    await assert.rejects(log.save(latest,{editId:"B",days:[day()]}));
});
test("20th cutoff and draft, schedule, zero and missing rates are distinct",()=>{
    const state=days.apply(blank(),first(day(),day("B","2026-12-21"),
        day("C","2026-11-20"),day("D","2026-11-21",{unitRateYen:"0"}),
        day("E","2026-12-19",{status:"draft",planned:true,unitRateYen:""}),
        day("F","2026-12-15",{status:"draft",unitRateYen:""})));
    const r=review(state);
    assert.deepEqual(r.lines.map(l=>l.sourceId),["D","A"]);
    assert.equal(r.candidateSubtotalYen,"18000");
    assert.equal(r.pending[0].sourceId,"F");
    assert.equal(r.excluded[0].sourceId,"E");
    assert.throws(()=>days.apply(blank(),first({...day(),planned:true})));
});
test("distinct confirmations expire as a group when one day changes, omission is reversible",()=>{
    const a=days.apply(blank(),first());
    const b=days.apply(a,{editId:null,days:[day("B")]});
    assert.equal(review(b).pending.length,2);
    assert.equal(review(b).lines.length,0);
    const c=days.apply(b,{confirmId:"B"});
    assert.equal(review(c).candidateSubtotalYen,"36000");
    const d=days.apply(c,edit(day(),{quantity:"0.5"}));
    assert.equal(review(d).pending.length,2);
    const e=days.apply(d,edit(day("B"),{omit:true}));
    assert.equal(review(e).candidateSubtotalYen,"9000");
    assert.equal(review(e).excluded[0].sourceId,"B");
    assert.equal(review(c).candidateSubtotalYen,"36000");
    assert.equal(review(days.apply(e,edit(day("B",undefined,{revision:2}),{}))).pending.length,2);
});
test("daily toll and fuel use exact worklog arithmetic and cannot be batch copied",()=>{
    const travel={mode:"daily",fuel:"yes",toll:"both",tollYen:"880",returnYen:"900",km:"101",
        route:"往復",origin:"出発地",kmPerL:"12",yenPerL:"175.5",fuelRound:"nearest",rule:"実額",verified:true};
    const e={...day(),travel};
    const a=days.apply(blank(),first(e));
    assert.equal(review(a).candidateSubtotalYen,"21257");
    for(const patch of [{verified:false},{toll:"one"},{fuelRound:""},{mode:"overtime"},{tollYen:"-1"}])
        assert.throws(()=>days.apply(blank(),first({...e,travel:{...travel,...patch}})));
    assert.throws(()=>days.apply(blank(),first(e,day("B","2026-12-21"))));
});
test("backup rejects missing clients, corrupt status, unexpected ledger fields and unknown versions",()=>{
    const {record,book}=days.apply(blank(),first());
    const data={workspace:emptyWorkspace(),documents:[record,book]};
    assert.equal(backup.validate(data),data);
    for(const mutate of [([r])=>r.version++,([,c])=>c.clients.pop(),([r])=>r.terms[0].clientId="unknown",
        ([r])=>r.entries.push(day()),([r])=>r.entries[0].closed=true,([r])=>r.entries[0].distinct="yes",
        ([r])=>r.entries[0].status="issued",([r])=>r.entries[0].invoiceNo="already",
        ([r])=>r.entries[0].memo=123,([r])=>r.entries[0].unitRateYen=""]){
        const copy=structuredClone(data);
        mutate(copy.documents);
        assert.throws(()=>backup.validate(copy));
    }
});
test("encrypted native log round trip, v1 with no log and explicit restoration removals",async()=>{
    const {book,record}=days.apply(blank(),first());
    const v1={workspace:emptyWorkspace(),documents:[book]};
    const v2={workspace:emptyWorkspace(),documents:[book,record]};
    for(const [data,version] of [[v1,1],[v2,2]]){
        const bytes=await backup.pack(data,pass);
        const recovered=await backup.unpack(bytes,pass);
        assert.equal(recovered.version,version);
        assert.deepEqual(recovered.data,data);
    }
    const gone=backup.diff(v2,v1).filter(g=>g.label.startsWith("日報"));
    assert.deepEqual(gone.map(g=>g.removed),[["2026-12-20 架空の施工店 南面"],["架空の施工店"]]);
});
