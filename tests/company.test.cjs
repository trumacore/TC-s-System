"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {copyFileSync,existsSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {openStore}=require("../company/store.cjs");
const I=require("../_src/dist/invoices.js"),D=require("../_src/dist/days.js");
const E=require("../_src/dist/estimate.js"),B=require("../_src/dist/backup.js");
const password="synthetic-company-test-only";
const now="2026-12-31T00:00:00.000Z";
const uuid=()=>crypto.randomUUID();
const valid=status=>error=>error.status===status;
function store(t){
    const db=openStore(":memory:",password);
    t.after(()=>db.close());return db;
}
const cmd=(state,mode,data)=>({space:state.space,base:state.rev,id:uuid(),mode,data});
const invoice=(state,number="INV1",price="100",s=D.snapshot(),filter=null,reason=null)=>{
    const h={number,issued:"2026-12-31",due:"",to:"架空工業 御中",issuer:"架空店",reg:"",mode:"ordinary",
        bank:"検証口座",notes:"",seal:"",basis:"out",rounding:"floor"};
    const input={header:h,filter,extra:filter?[]:[{date:"2026-12-19",name:"施工",qty:"1",price,unit:"式",category:"normal"}]};
    const {documents,workspace}=state.data;
    const old=I.validate(documents.find(r=>r.id===I.id),s);
    const {ledger,record}=I.issue(s,old,input,I.compose(s,input),now,null,reason);
    return cmd(state,"invoice",{workspace,documents:[...documents.filter(r=>r.id!==I.id&&r.id!==D.id),ledger,...record?[record]:[]]});
};
async function service(t,archive){
    const {start}=await import("../company/server.mjs");
    let time=0;
    const server=await start({file:":memory:",password,clock:()=>time,archive});
    t.after(()=>server.close());
    const url=server.url;
    async function post(path,body={},cookie="",origin=url){
        return fetch(url+"/"+path,{method:"POST",headers:{origin,cookie,"Content-Type":"application/json","X-TCS":"1"},
            body:JSON.stringify(body)});
    }
    async function login(){
        const r=await post("login",{password});
        assert.equal(r.status,200);
        const c=r.headers.get("set-cookie");
        assert.match(c,/HttpOnly; SameSite=Strict/);
        return c.split(";")[0];
    }
    return {url,post,login,advance:ms=>time+=ms};
}
test("login gate, separate owner sessions, origin check, logout and expiry",async t=>{
    const {url,post,login,advance}=await service(t);
    const gate=await fetch(url);
    assert.match(await gate.text(),/自社ログイン/);
    assert.equal(gate.headers.get("cache-control"),"no-store");
    for(const route of ["state","check","commit","backup-check","backup-file"])assert.equal((await post(route)).status,401);
    assert.equal((await post("login",{password:"incorrect"})).status,401);
    const a=await login(),b=await login();
    assert.notEqual(a,b);
    assert.equal((await post("state",{},a,"https://unrelated.invalid")).status,403);
    assert.equal((await post("logout",{},a)).status,200);
    assert.equal((await post("state",{},a)).status,401);
    assert.equal((await post("state",{},b)).status,200);
    advance(8*3600*1000);
    assert.equal((await post("commit",{},b)).status,401);
});
test("two authenticated clients starting at the same revision can commit only one original",async t=>{
    const {post,login}=await service(t);
    const a=await login(),b=await login();
    const [x,y]=await Promise.all([a,b].map(async c=>(await post("state",{},c)).json()));
    const left=invoice(x),right=invoice(y,"INV1","200");
    const replies=await Promise.all([post("commit",left,a),post("commit",right,b)]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    const winner=replies[0].ok?left:right;
    assert.equal((await post("commit",winner,a)).status,200);
    assert.equal((await post("commit",invoice(x,"INV2"),b)).status,409);
    const saved=await (await post("state",{},b)).json();
    assert.equal(saved.rev,1);
    assert.deepEqual(saved.data,winner.data);
    assert.equal(saved.data.documents[0].events.length,1);
});
test("restarting without the issued ledger cannot provision a second copy or reuse the invoice number",async t=>{
    const {start}=await import("../company/server.mjs");
    const dir=mkdtempSync(join(tmpdir(),"tcs-detach-")),file=join(dir,"company.sqlite"),original=join(dir,"original");
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const db=openStore(file,password),expected=db.checkpoint();
    db.commit(invoice(db.snapshot(),"DETACH-1"));
    const issued=db.snapshot().data;
    db.close();renameSync(file,original);
    await assert.rejects(start({file,password}));
    await assert.rejects(start({file,expected}));
    assert.equal(existsSync(file),false);
    renameSync(original,file);
    const server=await start({file,expected});
    await server.close();
    const reopened=openStore(file);
    try{
        assert.deepEqual(reopened.snapshot().data,issued);
        assert.throws(()=>invoice(reopened.snapshot(),"DETACH-1","200"));
        assert.equal(reopened.info().rev,1);
    }finally{reopened.close();}
});
test("a conflict detected while running freezes issuance and cancellation even after retry",async t=>{
    const directory=mkdtempSync(join(tmpdir(),"tcs-conflict-"));
    t.after(()=>rmSync(directory,{recursive:true,force:true}));
    const {post,login}=await service(t,{directory,password:uuid()});
    const cookie=await login();
    const get=async path=>(await post(path,{},cookie)).json();
    const current=async phase=>{
        for(let i=0;i<250;i++){
            const s=await get("state");
            if(s.backup.phase===phase)return s;
            await new Promise(r=>setTimeout(r,30));
        }
        assert.fail("archive state "+phase);
    };
    const a=invoice(await get("state"),"FREEZE-1");
    assert.equal((await post("commit",a,cookie)).status,200);
    const issued=await current("ready");
    const [name]=readdirSync(directory),path=join(directory,name),bytes=readFileSync(path);
    copyFileSync(path,path.replace(issued.last,uuid()));
    await get("backup-check");
    assert.equal((await current("failed")).backup.error,"conflict");
    const cancel=I.cancel(D.snapshot(),issued.data.documents[0],"FREEZE-1","訂正",now);
    const update=cmd(issued,"invoice",{...issued.data,documents:[cancel.ledger]});
    const other=invoice(issued,"FREEZE-2","100",D.snapshot(),null,"site");
    for(const change of [update,other]){
        assert.equal((await get("backup-check")).error,"conflict");
        assert.equal((await post("commit",change,cookie)).status,423);
    }
    const saved=await get("state");
    assert.equal(saved.rev,1);
    assert.deepEqual(saved.data,issued.data);
    assert.equal(readdirSync(directory).length,2);
    assert.deepEqual(readFileSync(path),bytes);
});
test("lost replies survive restart, old IDs cannot apply new content even after the head moves",t=>{
    const dir=mkdtempSync(join(tmpdir(),"tcs-shared-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file=join(dir,"shared.sqlite");
    const initial=openStore(file,password),s=initial.snapshot(),a=invoice(s);
    initial.commit(a);initial.close();
    const db=openStore(file);
    t.after(()=>db.close());
    assert.ok(db.authenticate(password));
    assert.equal(db.snapshot().key,s.key);
    db.commit(invoice(db.snapshot(),"INV2","100",D.snapshot(),null,"work"));
    assert.deepEqual(db.commit(a),{space:s.space,id:a.id,rev:1,head:2});
    assert.throws(()=>db.commit({...invoice(s,"INV3"),id:a.id}),valid(409));
    assert.equal(db.snapshot().data.documents[0].events.length,2);
    assert.throws(()=>db.commit({...invoice(s),space:uuid()}),valid(409));
});
test("a second database connection cannot overwrite the first with a stale workspace",t=>{
    const dir=mkdtempSync(join(tmpdir(),"tcs-shared-"));
    const file=join(dir,"shared.sqlite"),a=openStore(file,password),b=openStore(file);
    t.after(()=>{a.close();b.close();rmSync(dir,{recursive:true,force:true});});
    const first=a.snapshot(),second=b.snapshot();
    const next=structuredClone(first.data);next.workspace.generation=1;
    a.commit(cmd(first,"edit",next));
    assert.throws(()=>b.commit(invoice(second)),valid(409));
    assert.deepEqual(b.snapshot().data,next);
    assert.throws(()=>b.commit(cmd(b.snapshot(),"edit",first.data)),valid(422));
});
test("shared Worklog, issuance and cancellation update original and lock atomically",t=>{
    const db=store(t),orig=db.snapshot();
    const day={id:"synthetic",workDate:"2026-12-19",revision:1,schema:D.engine.INPUT,kind:"supportLabor",
        status:"confirmed",planned:false,clientId:"test",siteLabel:"現場A",quantity:"1",unitRateYen:"18000",expenses:[],
        address:"",activity:"",materials:"",memo:"",overtime:false};
    const s=D.apply(D.apply(D.snapshot(),{days:[day],editId:null,newClient:"架空工業"}),{noTravel:[day.id]});
    const filter={clientId:"test",month:"2026-12",cutoff:"20"};
    db.commit(cmd(orig,"edit",{...orig.data,documents:[s.book,s.record]}));
    const first=db.snapshot(),a=invoice(first,"A1","",s,filter),b=invoice(first,"A2","",s,filter);
    const missing=structuredClone(a);
    missing.data.documents.find(r=>r.id===D.id).billed=[];
    assert.throws(()=>db.commit(missing),valid(422));
    assert.equal(db.info().rev,1);
    db.commit(a);
    assert.throws(()=>db.commit(b),valid(409));
    const billed=db.snapshot(),record=billed.data.documents.find(r=>r.id===D.id);
    const ledger=billed.data.documents.find(r=>r.id===I.id);
    assert.deepEqual(record.billed,[{id:day.id,number:"A1"}]);
    assert.equal(ledger.events[0].doc.total,"19800");
    const cancel=I.cancel({book:s.book,record},ledger,"A1","訂正",now);
    db.commit(cmd(billed,"invoice",{...billed.data,documents:[s.book,cancel.record,cancel.ledger]}));
    const last=db.snapshot();
    assert.deepEqual(last.data.documents[1].billed,[]);
    assert.equal(last.data.documents[2].events.length,2);
    assert.throws(()=>db.commit(cmd(last,"edit",billed.data)),valid(422));
    assert.throws(()=>db.commit(cmd(last,"invoice",billed.data)),valid(422));
});
test("server replays overlap and bank checks even for structurally valid old-format originals",t=>{
    const db=store(t),s=db.snapshot(),a=invoice(s);
    const bankless=structuredClone(a);
    bankless.data.documents[0].events[0].doc.header.bank="";
    B.validate(bankless.data);
    assert.throws(()=>db.commit(bankless),valid(422));
    assert.throws(()=>db.commit({...a,mode:"edit"}),valid(422));
    db.commit(a);
    const first=db.snapshot(),other=invoice(s,"INV2");
    other.data.documents[0].events.unshift(a.data.documents[0].events[0]);
    B.validate(other.data);
    assert.throws(()=>db.commit(cmd(first,"invoice",other.data)),valid(422));
    assert.equal(db.snapshot().rev,1);
    db.commit(invoice(first,"INV2","100",D.snapshot(),null,"site"));
    assert.equal(db.snapshot().data.documents[0].events[1].separate.reason,"site");
});
test("issued estimates cannot be changed, rolled back or added in offline edit mode",t=>{
    const db=store(t),s=db.snapshot();
    const estimate=price=>E.prepare("sample",null,{...E.blank("Q1","2026-12-20"),issuer:"架空店",
        recipient:"架空工業",projectName:"補修",lines:[{...E.newLine(),name:"施工",quantity:"1",unit:"式",unitPrice:price}]},true,now);
    const data={...s.data,documents:[estimate("100")]};
    assert.throws(()=>db.commit(cmd(s,"edit",data)),valid(422));
    db.commit(cmd(s,"estimate",data));
    for(const documents of [[],[estimate("200")]])assert.throws(()=>db.commit(cmd(db.snapshot(),"edit",{...s.data,documents})),valid(422));
    assert.deepEqual(db.snapshot().data,data);
});
test("empty-only onboarding accepts a validated snapshot once, never a second branch",t=>{
    const db=store(t),s=db.snapshot(),a=invoice(s);
    db.commit(cmd(s,"seed",a.data));
    const current=db.snapshot();
    assert.throws(()=>db.commit(cmd(current,"seed",current.data)),valid(422));
    assert.throws(()=>db.commit(cmd(current,"edit",s.data)),valid(422));
    assert.deepEqual(db.snapshot().data,a.data);
});
test("public entry point stays independent and the private bundle contains no owner credentials",async t=>{
    const {url,login}=await service(t);
    const local=readFileSync(join(__dirname,"../index.html"),"utf8");
    assert.doesNotMatch(local,/data-company="test"|tcs-company-pending|X-TCS|company-backup-|TCS_BACKUP_PASSWORD/);
    const response=await fetch(url,{headers:{cookie:await login()}});
    const html=await response.text();
    assert.match(html,/data-company="test"/);
    assert.match(html,/tcs-company-pending/);
    assert.ok(!html.includes(password));
    assert.match(response.headers.get("content-security-policy"),/frame-ancestors 'none'/);
    assert.equal((await fetch(url+"/company.sqlite")).status,404);
});
test("only the owner can fetch the current verified copy, and a cancellation survives recovery in a fresh space",async t=>{
    const directory=mkdtempSync(join(tmpdir(),"tcs-invoice-copy-"));
    const pass="test-only-separate-recovery";
    const {post,login,url}=await service(t,{directory,password:pass});
    t.after(()=>rmSync(directory,{recursive:true,force:true}));
    const cookie=await login();
    const json=async(path,body={})=>{
        const reply=await post(path,body,cookie);
        assert.equal(reply.status,200);
        const text=await reply.text();
        assert.ok(!text.includes(pass) && !text.includes(directory));
        return JSON.parse(text);
    };
    const wait=async rev=>{
        for(let i=0;i<250;i++){
            const {backup}=await json("check");
            if(backup.phase==="ready" && backup.verified.rev===rev)return;
            await new Promise(r=>setTimeout(r,30));
        }
        assert.fail("自動控えの照合待ち");
    };
    const start=await json("state"),request=invoice(start);
    assert.equal((await post("commit",{...request,base:5},cookie)).status,409);
    assert.deepEqual(require("node:fs").readdirSync(directory),[]);
    await json("commit",request);
    await wait(1);
    const current=await json("state"),ref={space:current.space,rev:1};
    const action=I.cancel(D.snapshot(),current.data.documents[0],"INV1","訂正",now);
    await json("commit",cmd(current,"invoice",{...current.data,documents:[action.ledger]}));
    await wait(2);
    assert.equal((await post("backup-file",ref,cookie)).status,412);
    ref.rev=2;
    assert.equal((await post("backup-file",ref,cookie,"https://unrelated.invalid")).status,403);
    const response=await post("backup-file",ref,cookie);
    assert.equal(response.headers.get("cache-control"),"no-store");
    const bytes=new Uint8Array(await response.arrayBuffer());
    const names=require("node:fs").readdirSync(directory).sort();
    assert.equal(names.length,2);
    assert.equal((await fetch(url+"/"+names[1],{headers:{cookie}})).status,404);
    assert.ok(B.sameBytes(bytes,readFileSync(join(directory,names[1]))));
    const first=await B.unpack(readFileSync(join(directory,names[0])),pass);
    const payload=await B.unpack(bytes,pass);
    const fresh=store(t);
    fresh.commit(cmd(fresh.capture(),"seed",payload.data));
    assert.deepEqual(fresh.capture().data,(await json("state")).data);
    assert.deepEqual(I.history(fresh.capture().data.documents[0])[0].voided,
        {type:"void",at:now,number:"INV1",reason:"訂正"});
    assert.throws(()=>B.protect(payload.data.documents,first.data.documents));
    await json("logout");
    assert.equal((await post("backup-file",ref,cookie)).status,401);
});
