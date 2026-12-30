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

const types=require("../_src/dist/day-types.js");
const expense={vendor:"PRIVATE-VENDOR",unit:"人工",quantity:"2",unitRateYen:"16000"};
function internal(id,date=19,cost,patch={}){
    const {quantity,unitRateYen,expenses,...base}=day(id,date);
    const kind=cost?"subcontract":"contractWork";
    return {...base,kind,schema:types.schema(kind),siteLabel:"PRIVATE-INTERNAL",...(cost?{cost}:{}),...patch};
}
const extraLabor=(patch={})=>day("more",19,{kind:"additionalLabor",schema:types.schema("additionalLabor"),
    quantity:"0.5",unitRateYen:"20000",...patch});
function mixed(){
    const s=add(add(blank(),internal("cost",19,expense)),day("work",19));
    return add(add(s,internal("own")),extraLabor());
}
const clearedMix=()=>days.apply(days.apply(mixed(),{confirmId:"more"}),{noTravel:["work","more"]});
test("matching external orders require explicit confirmation, including equal decimal quantities and batch dates",()=>{
    const cost={...expense,quantity:"3",unitRateYen:"10001"};
    const s=add(blank(),internal("first",19,cost));
    const next=internal("second",19,{...cost,quantity:"3.000",vendor:"ＰＲＩＶＡＴＥ-VENDOR "});
    const both={days:[next,internal("other",20,cost)],editId:null};
    assert.deepEqual(types.duplicateCosts(s.record.entries,both.days),[next]);
    assert.throws(()=>days.apply(s,both),/別の発注/);
    assert.throws(()=>days.apply(s,{...both,separateOrder:"true"}),/別の発注/);
    assert.equal(s.record.entries.length,1);
    assert.equal(types.internalSummary(s.record.entries).totalYen,"30003");
    const separate=days.apply(s,{...both,separateOrder:true});
    assert.equal(separate.record.entries.length,3);
    assert.equal(types.internalSummary(separate.record.entries.slice(0,2)).totalYen,"60006");
    const memo=days.apply(separate,{editId:"second",days:[{...next,revision:2,memo:"補足"}]});
    assert.equal(types.internalSummary(memo.record.entries).totalYen,"90009");
    assert.doesNotMatch(JSON.stringify(memo),/separateOrder/);
});
test("only actual matching orders prompt, including restoring omitted costs and promoting a draft",()=>{
    const s=add(blank(),internal("a",19,expense));
    const row=internal("b",19,expense);
    for(const patch of [{omit:true},{status:"draft"},{status:"draft",planned:true}]){
        const prior=add(s,{...row,...patch});
        assert.equal(types.internalSummary(prior.record.entries).costs,1);
        assert.throws(()=>days.apply(prior,{editId:"b",days:[{...row,revision:2}]}),/別の発注/);
        assert.deepEqual(types.duplicateCosts([{...row,...patch}],[s.record.entries[0]]),[]);
    }
    for(const patch of [{unit:"m"},{unitRateYen:"16001"},{quantity:"2.001"},{vendor:"別の外注先"}])
        assert.doesNotThrow(()=>add(s,internal("b",19,{...expense,...patch})));
    for(const patch of [{siteLabel:"別現場"},{clientId:"another"},{workDate:"2026-12-20"}])
        assert.deepEqual(types.duplicateCosts(s.record.entries,[{...row,...patch}]),[]);
    const other=add(s,{...row,siteLabel:"別現場"});
    assert.throws(()=>days.apply(other,{editId:"b",days:[{...row,revision:2}]}),/別の発注/);
});
test("restoring an older cost with identical issued history shows exact signed yen and keeps locks intact",()=>{
    const issued=issue(clearedMix());
    const edit=(snapshot,rate,revision)=>days.apply(snapshot,{editId:"cost",
        days:[internal("cost",19,{...expense,quantity:"3",unitRateYen:rate},{revision})]});
    const first=edit(issued.snapshot,"10001",2);
    const older=workspace({...issued,snapshot:first});
    const newer=workspace({...issued,snapshot:edit(first,"10002",3)});
    const untouched=structuredClone(newer);
    backup.validate(older);
    backup.validate(newer);
    backup.protect(newer.documents,older.documents);
    const result=backup.costDiff(newer,older);
    assert.deepEqual([result.from,result.to,result.delta],["30006","30003","-3"]);
    assert.equal(result.revisionBefore,result.revisionAfter+1);
    assert.deepEqual(result.changes.map(r=>r.delta),["-3"]);
    assert.equal(backup.costDiff(older,newer).delta,"3");
    assert.deepEqual(backup.costDiff(older,older).changes,[]);
    assert.deepEqual(newer,untouched);
    assert.throws(()=>backup.protect(newer.documents,[]),/請求原本/);
});
test("restore distinguishes zero, unpriced, excluded and missing orders, even if changes offset",()=>{
    const data=(...items)=>workspace({snapshot:items.reduce((s,row)=>add(s,row),blank())});
    const a=internal("a",19,expense),b=internal("b",20,expense);
    const moved=backup.costDiff(data(a),data(b));
    assert.deepEqual(moved.changes.map(r=>r.delta),["-32000","32000"]);
    assert.equal(moved.delta,"0");
    for(const replacement of [{...a,omit:true},internal("a"),{...a,status:"draft",planned:true}]){
        const result=backup.costDiff(data(a),data(replacement));
        assert.equal(result.to,"0");
        assert.equal(result.changes[0].delta,"-32000");
    }
    const draft=internal("a",19,{...expense,unitRateYen:""},{status:"draft"});
    const zero=internal("a",19,{...expense,unitRateYen:"0"});
    const change=backup.costDiff(data(draft),data(zero)).changes[0];
    assert.equal(change.from.amount,null);
    assert.equal(change.to.amount,"0");
    const old=workspace({snapshot:initial()});
    assert.equal(backup.costDiff(data(a),old).changes[0].to,null);
    assert.equal(backup.costDiff(old,data(b)).changes[0].from,null);
});
test("same day, four kinds: only the two receivables require review, travel and invoice locks",()=>{
    const s=mixed();
    assert.equal(s.record.version,3);
    assert.throws(()=>review.prepare(s,s,filter));
    assert.throws(()=>days.apply(s,{confirmId:"cost"}));
    const distinct=days.apply(s,{confirmId:"more"});
    assert.deepEqual(review.prepare(distinct,distinct,filter).unverified,["2026-12-19","2026-12-19"]);
    assert.throws(()=>compose(linked(),distinct),/交通費/);
    const {snapshot,doc}=issue(clearedMix());
    assert.deepEqual([doc.lines.length,doc.subtotal,doc.tax,doc.total],[2,"28000","2800","30800"]);
    assert.equal(doc.lines.find(l=>l.sourceId==="more").name,"外壁 追加工事（人工）");
    assert.doesNotMatch(render(doc),/PRIVATE|16,000|32,000|外注|自社請負/);
    assert.doesNotMatch(JSON.stringify(doc),/PRIVATE|16000|32000/);
    assert.deepEqual(snapshot.record.billed.map(e=>e.id),["more","work"]);
    assert.throws(()=>compose(linked(),snapshot));
    assert.throws(()=>days.apply(snapshot,{editId:"more",changeFrom:"additionalLabor",
        days:[internal("more",19,expense,{revision:2})]}),/請求済/);
});
test("own days are distinct dates, actual costs only, no artificial zero sales or blocking drafts",()=>{
    let s=add(blank(),internal("first"),internal("next",20));
    s=add(s,internal("second"));
    s=add(s,internal("omit",18,undefined,{omit:true}));
    s=add(s,internal("length",19,{...expense,unit:"m",quantity:"12.5",unitRateYen:"150"}));
    s=add(s,internal("flat",19,{...expense,quantity:"1",unit:"式"}));
    s=add(s,internal("draft",19,{...expense,unitRateYen:""},{status:"draft"}));
    s=add(s,internal("planned",19,expense,{planned:true,status:"draft"}));
    s=add(s,internal("skip",19,expense,{omit:true}));
    assert.deepEqual(types.internalSummary(s.record.entries),{workDays:2,costs:2,totalYen:"17875"});
    assert.throws(()=>review.prepare(s,s,filter));
    const only=days.apply(add(s,extraLabor()),{noTravel:["more"]});
    assert.equal(issue(only).doc.total,"11000");
    assert.throws(()=>days.apply(only,{noTravel:["length"]}));
    assert.throws(()=>types.replay(s.record.entries,{clientId:"test",start:"2026-12-01",end:"2026-12-20"}));
});
test("external rates and precision fail closed without treating a missing price as zero",()=>{
    for(const patch of [{unit:"個"},{quantity:"0"},{quantity:1},{unitRateYen:""},{quantity:"1.0001"},
        {quantity:"0.5",unitRateYen:"151"},{unitRateYen:"1.5"},{unitRateYen:"999999999999"},
        {vendor:"x".repeat(121)},{unitRateYen:"-1"},{total:"250"}])
        assert.throws(()=>add(blank(),internal("fee",19,{...expense,...patch})));
    assert.equal(types.costAmount({...expense,unitRateYen:"0"}).yen,"0");
    assert.equal(types.costAmount({...expense,quantity:"0.001",unitRateYen:"1000"}).yen,"1");
    assert.equal(types.costAmount({...expense,quantity:"1",unitRateYen:"999999999999"}).yen,"999999999999");
    assert.throws(()=>days.apply(blank(),{editId:null,days:[internal("own")],newClient:client,
        defaults:{rate:"150",cutoff:"20"}}));
});
test("v3 rejects mismatched fields, forged internal links, outdated versions and mixed batch types",()=>{
    const s=clearedMix();
    for(const patch of [{quantity:"1"},{expenses:[]},{unitRateYen:"5000"},{travel:toll},{kind:"unknown"},
        {schema:days.engine.INPUT},{distinct:"approval"},{workDate:"2026-02-29"}]){
        const r=structuredClone(s.record);
        Object.assign(r.entries[0],patch);
        assert.throws(()=>days.validate(r,s.book));
    }
    for(const patch of [{version:2},{billed:[{id:"own",number:"A-1"}]},{noTravel:["cost"]}])
        assert.throws(()=>days.validate({...s.record,...patch},s.book));
    assert.throws(()=>add(s,internal("x",17),day("y",18)));
    assert.throws(()=>add(s,extraLabor({id:"bad",cost:expense})));
    assert.throws(()=>add(s,internal("x",17,undefined,{cost:expense})));
    const data=workspace(issue(s));
    data.documents[2].entries[3].kind="supportLabor";
    data.documents[2].entries[3].schema=days.engine.INPUT;
    assert.throws(()=>backup.validate(data));
});
test("changing kind invalidates approval, travel and stale drafts, costs cannot change an issued amount",()=>{
    const s=clearedMix(),row=drafts.prepare(null,"daily",linked(),s);
    const cmd={editId:"more",days:[internal("more",19,expense,{revision:2})]};
    assert.throws(()=>days.apply(s,cmd),/種類/);
    assert.throws(()=>days.apply(s,{...cmd,changeFrom:"additionalLabor"}),/別の発注/);
    const changed=days.apply(s,{...cmd,changeFrom:"additionalLabor",separateOrder:true});
    assert.deepEqual(changed.record.noTravel,["work"]);
    assert.ok(changed.record.entries.every(e=>!Object.hasOwn(e,"distinct")));
    assert.throws(()=>drafts.verify(row,changed),/作り直/);
    assert.equal(issue(changed).doc.total,"19800");
    const a=issue(s);
    const edited=days.apply(a.snapshot,{editId:"cost",days:[internal("cost",19,
        {...expense,unitRateYen:"22000"},{revision:2})]});
    assert.deepEqual(invoices.validate(a.ledger,edited),a.ledger);
    const cancelled=invoices.cancel(edited,a.ledger,"A-1","訂正",at);
    const b=issue({...edited,record:cancelled.record},linked({number:"A-2"}),cancelled.ledger);
    assert.equal(b.doc.total,"30800");
    assert.deepEqual(invoices.history(b.ledger)[1].doc,a.doc);
});
test("v7 encrypted round trip preserves old originals, new types and locks without rewriting old records",async()=>{
    const old=issue(),orig=structuredClone(old);
    const extended=add(old.snapshot,internal("fee",19,expense));
    assert.deepEqual(old,orig);
    assert.deepEqual(extended.record.entries.slice(0,3),old.snapshot.record.entries);
    assert.deepEqual(extended.record.billed,old.snapshot.record.billed);
    for(const a of [{...old,snapshot:extended},issue(clearedMix())]){
        const data=workspace(a),pass="synthetic-backup-only";
        const result=await backup.unpack(await backup.pack(data,pass),pass);
        assert.equal(result.version,7);
        assert.deepEqual(result.data,data);
        const [ledger,book,record]=result.data.documents;
        assert.deepEqual(invoices.history(invoices.validate(ledger,days.snapshot(book,record)))[0].doc,a.doc);
        assert.throws(()=>compose(linked(),{book,record}));
    }
});
