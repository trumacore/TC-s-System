"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const days=require("../_src/dist/days.js");
const invoices=require("../_src/dist/invoices.js");
const review=require("../_src/dist/invoice-check.js");
const backup=require("../_src/dist/backup.js");
const {render}=require("../_src/web/invoice-html.js");
const {emptyWorkspace}=require("../_src/dist/storage-model.js");
const {documents}=require("../_src/dist/document-store.js");
const estimate=require("../_src/dist/estimate.js");

const at="2026-12-23T00:00:00.000Z";
const blank=()=>days.snapshot();
const filter={clientId:"test",month:"2026-12",cutoff:"20"};
const client="架空工業";
const day=(id,date,patch={})=>({id,workDate:"2026-12-"+date,revision:1,schema:days.engine.INPUT,kind:"supportLabor",
    status:"confirmed",planned:false,clientId:"test",siteLabel:"外壁",quantity:"1",unitRateYen:"18000",expenses:[],
    address:"PRIVATE-SITE",activity:"PRIVATE-ACTIVITY",materials:"PRIVATE-COST",memo:"PRIVATE-MEMO",overtime:false,...patch});
const add=(s,...daysList)=>days.apply(s,{days:daysList,editId:null,...(s.book?{}:{newClient:client})});
const initial=()=>add(blank(),day("fri",19),day("sat",20),day("sun",21));
const toll={mode:"daily",verified:true,rule:"PRIVATE-RULE",fuel:"no",toll:"one",tollYen:"880"};
function ready(){
    const s=days.apply(initial(),{noTravel:["fri"]});
    return days.apply(s,{days:[day("sat",20,{travel:toll,revision:2})],editId:"sat"});
}
const hand=(price="28000",patch={})=>({name:"施工 1式",date:"2026-12-18",qty:"1",unit:"",price,category:"normal",...patch});
const form=(patch={},extra=[hand()],source=null)=>({header:{number:"A-1",issued:"2026-12-23",due:"2027-01-20",
    to:client+" 御中",issuer:"見本施工店",reg:"T1111111111111",mode:"qualified",bank:"架空口座",notes:"",seal:"",
    basis:"out",rounding:"floor",...patch},filter:source,extra});
const linked=(patch={},extra=[])=>form(patch,extra,filter);
const compose=(v=form(),s=blank())=>invoices.compose(s,v);
function issue(s=ready(),v=linked(),ledger=invoices.validate(undefined,s)){
    const shown=compose(v,s);
    const result=invoices.issue(s,ledger,v,shown,at);
    return {snapshot:{book:s.book,record:result.record},ledger:result.ledger,doc:shown};
}
function workspace({snapshot,ledger}){
    return {workspace:emptyWorkspace(),documents:[ledger,snapshot.book,snapshot.record].filter(Boolean)};
}
test("manual document, exact mixed tax per rate, no required units, no project or settings",()=>{
    const rows=[hand("15"),hand("15"),hand("100",{category:"reduced"})];
    const {doc,snapshot}=issue(blank(),form({},rows));
    assert.deepEqual(snapshot,blank());
    assert.equal(doc.total,"141");
    assert.equal(doc.tax,"11");
    assert.equal(doc.lines[0].unit,"");
    assert.deepEqual(doc.groups,[{rate:"10",base:"30",tax:"3"},{rate:"8",base:"100",tax:"8"}]);
    assert.equal(compose(form({basis:"in"},[hand("110"),hand("108",{category:"reduced"})])).tax,"18");
    for(const [rounding,tax] of [["floor","1"],["nearest","2"],["ceil","2"]])
        assert.equal(compose(form({rounding},[hand("15")])).tax,tax);
});
test("invalid header, trial number, invalid dates, fake seal and missing choices rejected",()=>{
    for(const patch of [{number:""},{number:"A&"},{issued:"2026-02-29"},{due:"2026-01-01"},{mode:"ordinary"},
        {reg:""},{reg:"T0000000000000"},{reg:"T111"},{reg:"x1111111111111"},{mode:"other"},
        {issuer:" "},{to:""},{seal:"https://invalid"},{basis:""},{rounding:""},{notes:"x".repeat(2001)},{cost:"1"}])
        assert.throws(()=>compose(form(patch)));
    assert.doesNotMatch(render(compose(form({mode:"ordinary",reg:"",due:""}))),/登録番号|支払期限/);
});
test("manual quantities, amount injection, unknown categories and whole yen enforcement",()=>{
    for(const patch of [{amount:"1"},{sourceId:"fri"},{price:""},{qty:"0"},{qty:"1.0001"},{qty:"0.001",price:"1"},
        {date:"2026-02-30"},{date:"2023-09-30"},{category:"other"},{name:""},{unit:"m".repeat(13)}])
        assert.throws(()=>compose(form({},[hand("900",patch)])));
    assert.throws(()=>compose(form({},[])));
    assert.equal(compose(form({},[hand("1000",{qty:"0.001"})])).subtotal,"1");
    assert.equal(compose(form({},[hand("999999999999",{qty:"999999"})])).subtotal,"999998999999000001");
});
test("SEED 20th: missing vs none, verified 880 toll, next day excluded",()=>{
    const s=initial();
    assert.equal(review.calculate(s,s,filter,"normal","floor").subtotal,"36000");
    assert.throws(()=>compose(linked(),s),/交通費/);
    const value=days.apply(s,{noTravel:["fri"]});
    const bad=day("sat",20,{revision:2,travel:{...toll,verified:false}});
    assert.throws(()=>days.apply(value,{editId:"sat",days:[bad]}),/交通費/);
    const {doc,snapshot}=issue();
    assert.deepEqual([doc.lines.length,doc.subtotal,doc.tax,doc.total],[3,"36880","3688","40568"]);
    assert.deepEqual(snapshot.record.billed.map(r=>r.id),["fri","sat"]);
    assert.equal(s.record.version,1);
    assert.equal(s.record.noTravel,undefined);
    assert.throws(()=>compose(linked(),snapshot));
    assert.throws(()=>compose(linked({to:"別の会社"}),ready()));
    assert.throws(()=>compose(linked({basis:"in"}),ready()));
});
test("travel decisions require an eligible day, cannot cross an edit, and survive reload",()=>{
    const s=days.apply(initial(),{noTravel:["fri","sat"]});
    assert.equal(compose(linked(),days.snapshot(s.book,structuredClone(s.record))).total,"39600");
    const changed=days.apply(s,{days:[day("fri",19,{revision:2})],editId:"fri"});
    assert.throws(()=>compose(linked(),changed),/交通費/);
    for(const noTravel of [[],["bad"],["sat"],["sun","sun"]])assert.throws(()=>days.apply(ready(),{noTravel}));
});
test("one locked source even with toll, supplemental manual work, duplicate dates rechecked",()=>{
    const {snapshot,ledger,doc}=issue(ready(),linked({},[hand("1000")]));
    assert.equal(doc.total,"41668");
    assert.throws(()=>days.apply(snapshot,{editId:"fri",days:[day("fri",19,{revision:2})]}),/請求済/);
    const another=add(snapshot,day("new",19));
    assert.throws(()=>compose(linked(),another));
    const cleared=days.apply(days.apply(another,{confirmId:"new"}),{noTravel:["new"]});
    const second=issue(cleared,linked({number:"A-2"}),ledger);
    assert.equal(second.doc.total,"19800");
    assert.equal(second.doc.lines.length,1);
    assert.equal(second.snapshot.record.billed.length,3);
});
test("rebuild displayed inputs before committing and compare exact amounts",()=>{
    const s=ready(),v=linked(),preview=compose(v,s),ledger=invoices.validate(undefined,s);
    preview.total="1";
    assert.throws(()=>invoices.issue(s,ledger,v,preview,at),/更新/);
    assert.throws(()=>invoices.issue(s,ledger,linked({number:"A-2"}),compose(v,s),at),/更新/);
    assert.equal(ledger.events.length,0);
});
test("cancellation is append-only, unlocks days, preserves snapshots and never releases numbers",()=>{
    const {snapshot,ledger,doc}=issue();
    assert.throws(()=>invoices.cancel(snapshot,ledger,"A-1"," ",at));
    const cancelled=invoices.cancel(snapshot,ledger,"A-1","入力訂正",at);
    const s={...snapshot,record:cancelled.record};
    assert.deepEqual(cancelled.record.billed,[]);
    assert.equal(ledger.events.length,1);
    assert.throws(()=>invoices.cancel(s,cancelled.ledger,"A-1","再取消",at));
    assert.throws(()=>issue(s,linked({number:"a-1"}),cancelled.ledger),/使用済み/);
    const changed=days.apply(s,{editId:"sat",days:[day("sat",20,{revision:3,travel:{...toll,tollYen:"900"}})]});
    const next=issue(changed,linked({number:"A-2"}),cancelled.ledger);
    assert.equal(next.doc.subtotal,"36900");
    assert.deepEqual(invoices.history(next.ledger)[1].doc,doc);
});
test("immutable public rendering escapes every free text field and omits internal fields",()=>{
    const v=linked({issuer:"テスト <script>",notes:"<b>&",bank:"<img>"});
    const {snapshot,ledger,doc}=issue(ready(),v);
    const html=render(doc);
    assert.doesNotMatch(html,/PRIVATE|sourceRevision|sourceId|<script|<img|worklog|[0-9]人工×/);
    assert.match(html,/&lt;script&gt;/);
    assert.match(html,/&lt;b&gt;&amp;/);
    assert.match(html,/2026\/12\/19/);
    assert.match(html,/T1111111111111/);
    snapshot.book.clients[0].formal="改名";
    snapshot.book.clients[0].archived=true;
    v.header.bank="変更";
    invoices.validate(ledger,snapshot);
    assert.equal(render(invoices.history(ledger)[0].doc),html);
});
test("original, amount, source, locks, and missing counterparts checked on backup",()=>{
    const data=workspace(issue());
    for(const change of [(d,r)=>d.total="0",d=>d.groups[0].tax="1",d=>d.lines[0].amount="1",
        d=>d.lines.pop(),d=>d.lines[0].name="別明細",d=>d.lines[0].sourceRevision++,
        d=>d.lines[0].sourceId="bad",d=>d.header.cost=1,(d,r)=>r.billed.pop(),(d,r)=>r.noTravel=[],
        (d,r)=>r.billed[0].number="other",(d,r)=>r.entries[0].unitRateYen="1000"]){
        const copy=structuredClone(data);
        change(copy.documents[0].events[0].doc,copy.documents[2]);
        assert.throws(()=>backup.validate(copy));
    }
    for(const i of [0,1,2]){
        const copy=structuredClone(data);
        copy.documents.splice(i,1);
        assert.throws(()=>backup.validate(copy));
    }
});
test("v3 encrypted backups support both entrances and reject restoring a shorter or forked ledger",async()=>{
    const pass="synthetic-backup-only";
    const a=workspace(issue()),b=workspace(issue(blank(),form()));
    const cleared=ready();
    const c={workspace:emptyWorkspace(),documents:[cleared.book,cleared.record]};
    for(const data of [a,b,c]){
        const packed=await backup.pack(data,pass);
        const result=await backup.unpack(packed,pass);
        assert.deepEqual(result.data,data);
        assert.equal(result.version,3);
    }
    backup.protect([],a.documents);
    backup.protect(a.documents,a.documents);
    assert.throws(()=>backup.protect(a.documents,b.documents));
    assert.throws(()=>backup.protect(a.documents,c.documents));
    const cancelled=invoices.cancel(readyWithLocks(a),a.documents[0],"A-1","訂正",at);
    backup.protect(a.documents,[cancelled.ledger]);
    assert.throws(()=>backup.protect([cancelled.ledger],a.documents));
    assert.equal(backup.diff(c,a).at(-1).added[0],"A-1");
    function readyWithLocks({documents:[,book,record]}){return {book,record};}
});
test("trial cannot issue into memory or native history",async()=>{
    const store=documents(estimate,true).billing;
    const prior=await store.load();
    await assert.rejects(store.issue(prior,form(),compose()),/試用中/);
    assert.deepEqual(await store.load(),prior);
});

const drafts=require("../_src/dist/invoice-drafts.js");
test("draft v5 round trip accepts incomplete input but rejects injected totals and malformed links",async()=>{
    const input=form({to:"",basis:"",issued:"",reg:"T"},[hand("",{qty:"",date:""})]);
    const draft=drafts.prepare(null,"first",input,blank());
    assert.throws(()=>compose(draft.input));
    const data={workspace:emptyWorkspace(),documents:[draft]};
    const pass="drafts-synthetic-passphrase";
    const result=await backup.unpack(await backup.pack(data,pass),pass);
    assert.equal(result.version,5);
    assert.deepEqual(result.data,data);
    assert.ok(backup.summary(data).some(([k,v])=>k==="請求下書き" && v===1));
    for(const edit of [x=>x.input.header.total="1",x=>x.sources.push({}),x=>x.input.extra[0].amount="999",
        x=>x.id="invoices:ledger",x=>x.input.header.seal="unsafe",x=>x.version++]){
        const bad=structuredClone(data);
        edit(bad.documents[0]);
        assert.throws(()=>backup.validate(bad));
    }
    const saved=drafts.prepare(draft,null,form(),blank());
    assert.equal(saved.revision,2);
    assert.throws(()=>drafts.same([saved],draft,draft.id),/別の画面/);
    assert.throws(()=>drafts.same([],draft,draft.id),/別の画面/);
});
test("saved day links detect new work or billed sources without invalidating backups",()=>{
    const s=ready();
    const draft=drafts.prepare(null,"daily",linked(),s);
    assert.equal(drafts.verify(draft,s).lines.length,3);
    assert.ok(!JSON.stringify(draft).includes("PRIVATE"));
    assert.throws(()=>drafts.verify(draft,add(s,day("extra",17))),/作り直/);
    const issued=issue(s);
    assert.throws(()=>drafts.verify(draft,issued.snapshot),/作り直/);
    const data=workspace(issued);
    data.documents.push(draft);
    backup.validate(data);
});

const bridge=require("../_src/dist/estimate-invoice.js");
function estimateRow(patch={},issued=false){
    const inputs={...estimate.blank("EST-01","2026-11-30"),projectName:"見本工事",recipient:client+" 御中",
        lines:[{...estimate.newLine(),name:"補修",specification:"黒",quantity:"2.5",unit:"m",unitPrice:"200"},
            {...estimate.newLine(),name:"見本",quantity:"1.5",unitPrice:"111",discount:"10",taxCategory:"reduced8"}],
        ...patch};
    return estimate.prepare("origin",null,inputs,issued,at);
}
function transfer(row){
    const ref=bridge.reference(row);
    const copy=bridge.convert(ref);
    const input=form({basis:copy.basis,rounding:copy.rounding},copy.extra.map(l=>({...l,date:"2026-12-20"})));
    const doc=invoices.compose(blank(),input,ref);
    return {ref,copy,input,doc};
}
test("estimate basis, mixed rates, fractional rounding and discount reproduce every tax group",()=>{
    for(const priceBasis of ["inclusive","exclusive"])for(const taxRounding of ["floor","ceil","halfUp"])
        for(const lineRounding of ["floor","ceil","halfUp"]){
            const row=estimateRow({priceBasis,taxRounding,lineRounding},true);
            const {copy,doc}=transfer(row);
            assert.equal(doc.total,String(row.original.summary.gross));
            assert.equal(doc.tax,String(row.original.summary.tax));
            assert.equal(doc.edited,false);
            assert.deepEqual(copy.adjusted,[2]);
            assert.equal(copy.extra[0].date,"");
            assert.equal(copy.extra[0].qty,"2.5");
            assert.equal(copy.extra[1].unit,"式");
            assert.equal(copy.extra[1].price,lineRounding==="floor"?"156":"157");
            assert.deepEqual(doc.groups.map(g=>g.tax),row.original.summary.taxBreakdown.map(g=>String(g.tax)));
        }
});
test("unsupported categories, overlong lines and zero quantity are never silently converted",()=>{
    for(const patch of [{taxCategory:"exempt"},{taxCategory:"outOfScope"},{quantity:"0"},{name:"長".repeat(161)}]){
        const lines=[{...estimate.newLine(),name:"試験",unitPrice:"10",...patch}];
        assert.throws(()=>transfer(estimateRow({lines})),/未対応|数量|上限/);
    }
});
test("v6 restores both source and draft, and preserves old source evidence after estimate revision",async()=>{
    const row=estimateRow();
    const {ref,input,doc}=transfer(row);
    const draft=drafts.prepare(null,"pending",input,blank(),ref);
    const pass="synthetic-quote-to-invoice";
    const roundtrip=async docs=>{
        const d={workspace:emptyWorkspace(),documents:docs};
        const result=await backup.unpack(await backup.pack(d,pass),pass);
        assert.equal(result.version,6);
        assert.deepEqual(result.data,d);
    };
    await roundtrip([row,draft]);
    const revised=estimate.prepare(row.id,row,{...row.inputs,projectName:"第2版"},true,at);
    await roundtrip([revised,draft]);
    assert.throws(()=>bridge.current(ref,revised),/変更/);
    const {ledger}=invoices.issue(blank(),invoices.validate(undefined,blank()),input,doc,at,ref);
    await roundtrip([revised,ledger]);
    assert.throws(()=>backup.validate({workspace:emptyWorkspace(),documents:[ledger]}));
    assert.throws(()=>backup.validate({workspace:emptyWorkspace(),documents:[row,ledger,draft]}),/請求済み/);
    const bad=structuredClone(ledger);
    bad.events[0].doc.estimate.inputs.projectName="違う工事";
    assert.throws(()=>backup.validate({workspace:emptyWorkspace(),documents:[row,bad]}));
    assert.equal(render(doc).includes("origin"),false);
    assert.equal(render(doc).includes("sourceRevision"),false);
});
test("an active estimate cannot be charged twice, including other revisions and numbers, until voided",()=>{
    const row=estimateRow(), {ref,input,doc}=transfer(row);
    const first=invoices.issue(blank(),invoices.validate(undefined,blank()),input,doc,at,ref).ledger;
    const again=estimate.prepare(row.id,row,row.inputs,true,at);
    const revised=bridge.reference(again);
    input.header.number="A-2";
    input.extra[0].price="100";
    const changed=invoices.compose(blank(),input,revised);
    assert.equal(changed.edited,true);
    assert.throws(()=>invoices.issue(blank(),first,input,changed,at,revised),/請求済み/);
    const voided=invoices.cancel(blank(),first,"A-1","訂正",at).ledger;
    const next=invoices.issue(blank(),voided,input,changed,at,revised).ledger;
    assert.equal(invoices.history(next).filter(item=>!item.voided).length,1);
    assert.equal(invoices.history(next)[1].doc.total,doc.total);
    const bad=structuredClone(next);
    bad.events[2].doc.edited=false;
    assert.throws(()=>invoices.validate(bad,blank()));
});
