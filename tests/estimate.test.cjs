"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const E=require("../_src/dist/estimate.js");
const O=require("../_src/dist/output.js");
const {documents}=require("../_src/dist/document-store.js");
const sample=require("../labs/billing/_source/sample-quote.json");
const now="2026-12-26T10:00:01.000Z";
const input=()=>({...E.blank("ABC-1","2026-12-26"),projectName:"外壁",recipient:"試験先 御中",issuer:"施工店",
    notes:"ご支給品\n既存撤去済み",lines:[{...E.newLine(),name:"打ち手間",unit:"m",quantity:"120.5",unitPrice:"250",discount:"125"}]});
const record=(data=input(),prior=null,issued=true)=>E.prepare("test",prior,data,issued,now);

test("discount after line rounding keeps v1 strict and preserves real quantity and unit price",()=>{
    const data=input(), before=structuredClone(data);
    const {snapshot,summary}=E.calculate(data);
    assert.deepEqual(data,before);
    assert.deepEqual(O.readQuote(JSON.stringify(snapshot)),snapshot);
    assert.equal(snapshot.lines[0].amount,30125);
    assert.equal(E.lineAmount(data,0),30000);
    assert.deepEqual([summary.net,summary.tax,summary.gross],[30000,3000,33000]);
    snapshot.lines[0].discount=125;
    assert.throws(()=>O.readQuote(JSON.stringify(snapshot)));
});
test("legacy snapshot copies retain source revision and both legacy files",()=>{
    const copy=E.fromCalc(sample,{issuer:"",recipient:"",validity:""},sample.documentId);
    const original=E.calculate(copy);
    assert.deepEqual(original.snapshot.lines,sample.lines);
    assert.deepEqual(original.summary.taxBreakdown,sample.taxBreakdown);
    assert.equal(original.snapshot.sourceRevision,77);
    assert.equal(E.render(original,"html"),O.quoteHTML(sample));
    assert.equal(E.render(original,"csv"),O.quoteCSV(sample));
    copy.lines[0].quantity="2";
    assert.equal(sample.lines[0].quantity,100);
    assert.notEqual(E.calculate(copy).summary.gross,sample.gross);
});
test("10%, 8%, exempt and out-of-scope are grouped after discounts, not rounded per line",()=>{
    const d=input();
    d.lines=["standard10","standard10","reduced8","exempt","outOfScope"].map((taxCategory,i)=>
        ({...E.newLine(),name:"行"+i,unitPrice:["7","6","110","11","13"][i],discount:["1","0","9","1","2"][i],taxCategory}));
    const result=E.calculate(d);
    assert.deepEqual(result.summary,{net:134,tax:9,gross:143,taxBreakdown:[
        {category:"standard10",net:12,tax:1,gross:13},{category:"reduced8",net:101,tax:8,gross:109},
        {category:"exempt",net:10,tax:0,gross:10},{category:"outOfScope",net:11,tax:0,gross:11}]});
    d.priceBasis="inclusive";
    const {net,tax,gross}=E.calculate(d).summary;
    assert.deepEqual([net,tax,gross],[126,8,134]);
});
test("integer arithmetic covers every line/tax rounding combination and both price bases",()=>{
    const d=input(), row=d.lines[0];
    const modes=["floor","ceil","halfUp"];
    const round=(n,den,mode)=>Math.trunc((n+(mode==="ceil"?den-1:mode==="halfUp"?den/2:0))/den);
    for(const basis of ["inclusive","exclusive"])for(const line of modes)for(const tax of modes){
        Object.assign(d,{priceBasis:basis,lineRounding:line,taxRounding:tax});
        for(const [quantity,product] of [["80.123",5207995],["0.07",4550],["0.58",37700]]){
            Object.assign(row,{quantity,unitPrice:"650",discount:"1"});
            const expected=round(product,100,line)-1;
            const t=round(expected*10,basis==="inclusive"?110:100,tax);
            const net=basis==="inclusive"?expected-t:expected;
            const actual=E.calculate(d).summary;
            assert.deepEqual([actual.net,actual.tax,actual.gross],[net,t,net+t]);
        }
    }
});
test("incomplete draft remains editable, issuing it or treating blank as zero is forbidden",()=>{
    const d=E.blank("A","2028-02-29");
    const draft=record(d,null,false);
    assert.equal(draft.original,null);
    assert.throws(()=>record(d,draft));
    d.projectName="工事";d.lines[0].name="試験";
    assert.throws(()=>record(d,draft),/単価/);
    d.lines[0].unitPrice="0";
    assert.equal(record(d,draft).original.summary.gross,0);
    assert.equal(draft.inputs.projectName,"");
    d.date="2027-02-29";
    assert.throws(()=>record(d));
});
test("reject unsafe amounts, invalid tax, excess discounts and values lost in Number conversion",()=>{
    for(const [field,values] of Object.entries({
        unitPrice:["","-1","1e4","Infinity","9007199254740992","9007199254740991","5,000"],
        quantity:["","-0.1","1.0000000000000001","120.500000000000001","3.14.1"],
        discount:["-1","0.5","30126","10000000000000000000"],taxCategory:["","fake","unspecified"]
    }))for(const value of values){
        const d=input();d.lines[0][field]=value;
        assert.throws(()=>record(d),undefined,field+" "+value);
    }
    const d=input();d.lines[0].discount="30125";
    assert.equal(record(d).original.summary.gross,0);
    const q=E.calculate(input()).snapshot;
    for(const invalid of [[],[0,0],[-1],["1"],[30126]])assert.throws(()=>O.quoteCSV(q,invalid));
});
test("issued fields, v1 amounts and computed totals cannot diverge or carry extra keys",()=>{
    for(const mutate of [
        r=>r.inputs.issuer="別会社",r=>r.inputs.notes="変更",r=>r.inputs.lines[0].discount="124",
        r=>r.original.summary.tax++,r=>r.original.summary.taxBreakdown[0].net++,
        r=>r.original.snapshot.gross++,r=>r.original.snapshot.lines[0].amount++,
        r=>r.original.header.purchasePrice=700,r=>r.inputs.lines[0].cost=500,
        r=>r.inputs.projectProfit=1,r=>r.inputs.sourceRevision=-1,r=>r.version=2,
        r=>r.status="draft",r=>r.issuedKey="other",r=>r.revision=0,r=>r.internalMemo="秘密"
    ]){
        const r=record();mutate(r);assert.throws(()=>E.validate(r));
    }
    const r=record();
    assert.throws(()=>record(input(),r,false),/発行済み/);
    assert.throws(()=>record(input(),r,true),/発行済み/);
});
test("escape all text on both outputs, never export the storage identifier",()=>{
    const d=input();
    Object.assign(d,{projectName:"=SUM(1)",number:'N"<b>',issuer:"自社\n事務所",recipient:"<img src=x>",notes:"</div><script>alert(1)</script>"});
    Object.assign(d.lines[0],{name:"+X",specification:"@a",unit:"＝1"});
    const r=record(d);
    const html=E.render(r.original,"html"),csv=E.render(r.original,"csv");
    assert.doesNotMatch(html,/<script|<img|tcs-document|issuedKey|sourceRevision|purchasePrice/i);
    assert.match(html,/自社<br>事務所/);
    assert.match(html,/&lt;script&gt;/);
    assert.match(html,/値引き 125円/);
    for(const value of ["=SUM(1)","+X","@a","＝1"])assert.ok(csv.includes("\"'"+value+"\""));
    assert.match(csv,/250,125,30000,/);
    assert.ok(!csv.includes("事務所"));
});
test("a write compares the full prior record and never mutates an original",async()=>{
    const store=documents(E,true);
    const first=await store.save(null,record(input(),null,false));
    const changed=structuredClone(first);
    changed.inputs.projectName="別の内容";
    await assert.rejects(store.save(changed,record(input(),changed)),/別の画面/);
    const issued=await store.save(first,record(input(),first));
    await assert.rejects(store.save(first,record(input(),first)),/別の画面/);
    await assert.rejects(store.save(issued,{...issued,revision:3}),/別の画面/);
    const other=E.prepare("other",null,input(),true,now);
    await assert.rejects(store.save(null,other),/発行済み/);
    assert.deepEqual((await store.list()).found,[issued]);
});

test("defaults keep only issuer and validity, and respect explicit Calc values",()=>{
    const doc={...input(),validity:"見積日より30日"};
    const pref=E.prepareDefaults(null,doc);
    assert.deepEqual(pref,{id:"defaults:estimate",kind:"estimate-defaults",version:1,revision:1,
        issuer:"施工店",validity:"見積日より30日"});
    const fresh=E.blank("NEW","2026-12-25");
    assert.deepEqual(E.withDefaults(fresh,pref),{...fresh,issuer:doc.issuer,validity:doc.validity});
    const calc=E.fromCalc(sample,{recipient:"宛先",issuer:"別支店",validity:""},"COPIED");
    assert.deepEqual(E.withDefaults(calc,pref),{...calc,validity:doc.validity});
    assert.equal(calc.validity,"");
    for(const bad of [{version:2},{id:"test"},{revision:0},{issuer:null},{validity:"x\nx"},
        {issuer:"x".repeat(501)},{recipient:"取引先"},{issuedKey:"estimate:1"}]){
        assert.throws(()=>E.withDefaults(fresh,{...pref,...bad}));
    }
    assert.throws(()=>E.validate({...record(),id:pref.id}));
});

test("settings are isolated from documents and use compare-and-swap even after clearing",async()=>{
    const storage=documents(E,true);
    assert.equal(await storage.readDefaults(),null);
    const first=await storage.saveDefaults(null,input());
    await assert.rejects(storage.saveDefaults(null,input()),/別の画面/);
    const old=await storage.readDefaults();
    first.issuer="別名";
    assert.notDeepEqual(old,first);
    await assert.rejects(storage.saveDefaults(first,input()),/別の画面/);
    await storage.save(null,record());
    const cleared=await storage.saveDefaults(old,{issuer:"",validity:""});
    assert.equal(cleared.revision,2);
    await assert.rejects(storage.saveDefaults(old,input()),/別の画面/);
    assert.deepEqual(await storage.readDefaults(),cleared);
    assert.deepEqual(await storage.list(),{found:[record()],invalid:0});
    assert.equal(await documents(E,true).readDefaults(),null);
});

const P=require("../_src/dist/parties.js");
// Synthetic 2 x 2 pixels, red and transparent.
const seal="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8AARAxgEswAACvmA/0Sp46gAAAAAElFTkSuQmCC";

test("client book keeps separate identities, private labels and archived records",async()=>{
    const store=documents(E,true);
    const entry={formal:"共通商事",id:"north",salute:"御中",archived:false,address:"北支店",label:"社内略称"};
    const rows=[entry,{...entry,id:"south",address:"南支店",salute:""}];
    const prior=await store.clients.save(null,rows);
    rows[0].address="changed";
    assert.equal(P.recipient(prior.clients[0]),"共通商事 御中\n北支店");
    assert.equal(P.recipient(prior.clients[1]),"共通商事\n南支店");
    const edited=structuredClone(prior.clients);
    edited[0].archived=true;
    await store.clients.save(prior,edited);
    await assert.rejects(store.clients.save(prior,rows),/別の画面/);
    await assert.rejects(store.clients.save(null,rows),/別の画面/);
    assert.deepEqual((await store.clients.load()).clients,edited);
    assert.deepEqual(await store.list(),{found:[],invalid:0});
    assert.equal(await store.readDefaults(),null);
    for(const change of [{formal:""},{formal:"宛先 御中"},{id:"south"},{salute:"不明"},{id:"x<"},{private:3},
                         {address:"x".repeat(101)},{label:"\n"},{archived:0}]){
        assert.throws(()=>P.prepare(prior,[{...entry,...change},rows[1]]));
    }
});

test("stamping is explicit and isolated from v1 snapshots, CSV and mutable settings",async()=>{
    const store=documents(E,true);
    const issuer="施工店\n本店",validity="1か月";
    const first=await store.saveDefaults(null,{issuer,validity});
    assert.equal(first.version,1);
    const profile=await store.saveDefaults(first,{issuer,validity,seal});
    assert.equal(profile.version,2);
    const values=E.withDefaults({...input(),issuer:""},profile);
    assert.equal(values.issuer,issuer);
    assert.equal(Object.hasOwn(values,"seal"),false);
    const draft=record(values,null,false);
    assert.equal(draft.version,1);
    const issued=record({...values,seal},draft);
    assert.equal(issued.version,2);
    assert.equal(issued.original.header.seal,seal);
    assert.deepEqual(E.calculate(values).snapshot,issued.original.snapshot);
    assert.equal(E.render(E.calculate(values),"csv"),E.render(issued.original,"csv"));
    assert.ok(!E.render(issued.original,"csv").includes("data:image"));
    const cleared=await store.saveDefaults(profile,{issuer:"新しい屋号",validity,seal:null});
    assert.equal(cleared.version,1);
    assert.equal(Object.hasOwn(cleared,"seal"),false);
    assert.ok(E.render(E.validate(issued).original,"html").includes(seal));
    assert.throws(()=>E.validate({...issued,version:1}));
    assert.throws(()=>E.validate({...draft,version:2}));
    delete issued.original.header.seal;
    assert.throws(()=>E.validate(issued));
});

test("invalid image, corrupt PNG contents, missing issuer and external URLs are rejected",()=>{
    const raw=Buffer.from(seal.split(",")[1],"base64");
    raw[44]^=1;
    for(const data of ["https://example.invalid/1.png","data:image/svg+xml;base64,AAAA","data:image/png;base64,"+raw.toString("base64"),
                       seal+'"><script>',seal.slice(0,-4),"x".repeat(650000)]){
        assert.throws(()=>record({...input(),seal:data}));
        assert.throws(()=>E.prepareDefaults(null,{issuer:"屋号",validity:"",seal:data}));
        assert.throws(()=>O.quoteHTML(sample,{issuer:"屋号",seal:data}));
    }
    assert.throws(()=>E.prepareDefaults(null,{issuer:" ",validity:"",seal}));
    assert.throws(()=>record({...input(),issuer:"",seal}));
});

test("both HTML paths omit editor instructions and internal details while keeping typed notes",()=>{
    const rec=E.calculate({...input(),issuer:"屋号\n部門",recipient:"<A> 御中\n本店",notes:"自由記入 <確認>"});
    const html=E.render(rec,"html");
    assert.match(html,/屋号<br>部門/);
    assert.match(html,/&lt;A&gt; 御中<br>本店/);
    assert.match(html,/自由記入 &lt;確認&gt;/);
    for(const text of [html,O.quoteHTML(sample),O.quoteHTML(sample,{issuer:"発行元"})]){
        assert.doesNotMatch(text,/指定の端数処理|簡易見積明細|確認用|設定してください|<img|data:image|<script|粗利|原価/);
        assert.match(text,/税区分別集計/);
    }
});

test("optional units stay empty for Output only, without weakening the public v1 contract",()=>{
    const d=input();
    d.lines.push({...E.newLine(),name:"養生 1式",unitPrice:"28000"});
    const draft=record(d,null,false);
    assert.equal(draft.version,1);
    const issued=record(d,draft);
    assert.equal(issued.version,2);
    const {snapshot,summary}=E.validate(issued).original;
    assert.equal(summary.gross,63800);
    assert.deepEqual(snapshot.lines.map(r=>r.unit),["m",""]);
    assert.equal(snapshot.format,"tcs-estimate-lines");
    assert.throws(()=>O.readQuote(JSON.stringify(snapshot)));
    assert.throws(()=>O.quoteJSON(snapshot));
    assert.throws(()=>E.fromCalc(snapshot,{},"X"));
    assert.throws(()=>E.validate({...issued,version:1}));
    const bad={...snapshot,format:"fortress-quote"};
    assert.throws(()=>O.readQuote(JSON.stringify(bad)));
    assert.throws(()=>O.adjustedQuote(bad,[125,0]));
    for (const patch of [{amount:1},{unit:null},{unit:"  "},{quantity:""},{profit:1}]){
        const changed=structuredClone(snapshot);
        Object.assign(changed.lines[1],patch);
        assert.throws(()=>O.adjustedQuote(changed,[125,0]));
    }
    d.lines[1].unit="式";
    assert.equal(record(d).version,1);
    assert.equal(record(d).original.snapshot.format,"fortress-quote");
    d.lines[1].unit="　";
    assert.equal(record(d).original.snapshot.lines[1].unit,"");
    d.lines[1].quantity="";
    assert.throws(()=>record(d),/数量/);
});
