"use strict";
// The private workspace is one company, one revisioned head. It is not a backup archive.
const {DatabaseSync}=require("node:sqlite");
const {closeSync,lstatSync,openSync}=require("node:fs");
const {pathToFileURL}=require("node:url");
const {randomBytes,randomUUID,scryptSync,timingSafeEqual,createHash}=require("node:crypto");
const backup=require("../_src/dist/backup.js");
const {checkSeals}=require("./seal-check.cjs");
const {canonical}=require("../_src/dist/storage-validation.js");
const {emptyWorkspace}=require("../_src/dist/storage-model.js");
const days=require("../_src/dist/days.js");
const parties=require("../_src/dist/parties.js");
const invoices=require("../_src/dist/invoices.js");
const drafts=require("../_src/dist/invoice-drafts.js");
const bridge=require("../_src/dist/estimate-invoice.js");
const estimate=require("../_src/dist/estimate.js");

function guard(valid,status=422){
    if(!valid)throw Object.assign(Error("共有データを確認してください。"),{status});
}
const same=(a,b)=>canonical(a)===canonical(b);
const byId=data=>new Map(data.documents.map(r=>[r.id,r]));
const passwordHash=(password,salt)=>scryptSync(password,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});
const uuid=s=>typeof s==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const requestDigest=(space,base,id,mode,data)=>
    createHash("sha256").update(JSON.stringify([space,base,id,mode,data])).digest("hex");

// A client cannot submit a journal assembled from independent device histories.
// Replay exactly one action using the current shared sources and the same engines.
function invoiceChange(before,after){
    const snapshot=days.snapshot(before.get(parties.id),before.get(days.id));
    const previous=invoices.validate(before.get(invoices.id),snapshot);
    const ledger=after.get(invoices.id);
    guard(ledger?.events.length===previous.events.length+1);
    const event=ledger.events.at(-1);
    const removed=[...before.values()].filter(r=>!after.has(r.id));
    guard(!removed.length || removed.length===1 && removed[0].kind===drafts.kind && event.type==="issue");
    const expected=new Map(before);
    let change;
    if(event.type==="issue"){
        const doc=event.doc,ref=doc.estimate??null;
        const extra=doc.lines.filter(l=>l.sourceType==="manual")
            .map(({date,name,qty,unit,price,category})=>({date,name,qty,unit,price,category}));
        const input={header:doc.header,filter:doc.filter,extra,...(doc.version===3?{adjustments:doc.adjustments}:{})};
        if(doc.header.seal)guard(doc.header.seal===before.get(estimate.defaultsId)?.seal);
        const draft=removed[0];
        if(draft){
            drafts.verify(draft,snapshot);
            guard(same(draft.input.filter,input.filter) && same(draft.estimate??null,ref));
            expected.delete(draft.id);
        }
        if(ref){
            bridge.current(ref,before.get(ref.id));
            bridge.available(ref,invoices.history(previous),[...before.values()].filter(r=>r.kind===drafts.kind),draft?.id);
        }
        change=invoices.issue(snapshot,previous,input,doc,event.at,ref,event.separate?.reason??null);
    }else change=invoices.cancel(snapshot,previous,event.number,event.reason,event.at);
    expected.set(invoices.id,change.ledger);
    if(change.record)expected.set(days.id,change.record);
    guard(expected.size===after.size);
    for(const [key,value] of expected)guard(same(value,after.get(key)));
}
function verifyTransition(current,next,mode,revision){
    backup.validate(next);
    checkSeals(next);
    backup.protect(current.documents,next.documents);
    if(mode==="seed"){
        guard(revision===0 && !current.documents.length && same(current.workspace,emptyWorkspace()));
        return;
    }
    const before=byId(current),after=byId(next);
    if(mode==="invoice"){
        guard(same(next.workspace,current.workspace));
        return invoiceChange(before,after);
    }
    guard(same(before.get(invoices.id),after.get(invoices.id)));
    const changed=new Set([...before.keys(),...after.keys()].filter(key=>!same(before.get(key),after.get(key))));
    if(mode==="estimate"){
        guard(changed.size===1 && same(next.workspace,current.workspace));
        const id=[...changed][0],r=after.get(id);
        guard(r?.kind===estimate.kind && r.status==="issued" &&
            same(r,estimate.prepare(id,before.get(id),r.inputs,true,r.modifiedAt)));
        return;
    }
    guard(mode==="edit");
    if(!same(current.workspace,next.workspace))guard(next.workspace.generation>current.workspace.generation);
    for(const id of changed){
        const old=before.get(id),row=after.get(id);
        if(!row){guard(old.kind===drafts.kind);continue;}
        guard(row.status!=="issued" && (!old || row.kind===old.kind && row.revision>old.revision));
        if(id===parties.id && old)guard(old.clients.every(c=>row.clients.some(n=>n.id===c.id)));
    }
}
// Creation is exclusive and offline. An ordinary restart must never initialize
// a new ledger if a volume is missing, empty, or mounted at the wrong path.
function openStore(path,password,{readOnly=false,expected}={}){
    const create=password!==undefined;
    if(create)guard(!readOnly && expected===undefined && typeof password==="string" &&
        password.trim().length>=16 && password.length<=256);
    let source=path;
    if(path!==":memory:"){
        if(create)closeSync(openSync(path,"wx",0o600));
        const meta=lstatSync(path);
        guard(meta.isFile() && (create || meta.size>0));
        source=pathToFileURL(path).href+(readOnly?"?mode=ro":"?mode=rw");
    }
    const db=new DatabaseSync(source,{readOnly});
    const read=()=>db.prepare("SELECT space,rev,last,payload FROM head WHERE singleton=1").get();
    try{
        db.exec("PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000");
        if(create){
            const salt=randomBytes(16),hash=passwordHash(password,salt);
            db.exec("BEGIN IMMEDIATE");
            db.exec("CREATE TABLE head(singleton INTEGER PRIMARY KEY CHECK(singleton=1), space TEXT NOT NULL, rev INTEGER NOT NULL, last TEXT, payload TEXT NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL, queue_key TEXT NOT NULL) STRICT");
            db.exec("CREATE TABLE receipts(id TEXT PRIMARY KEY, digest TEXT NOT NULL, revision INTEGER NOT NULL) STRICT");
            db.prepare("INSERT INTO head VALUES(1,?,0,NULL,?,?,?,?)").run(randomUUID(),
                JSON.stringify({workspace:emptyWorkspace(),documents:[]}),salt,hash,randomBytes(32).toString("hex"));
            db.exec("COMMIT");
        }
        // Read the head and its receipts from a single snapshot. A checkpoint
        // may precede the head, but has to belong to this exact history.
        db.exec("BEGIN");
        const current=capture();
        const {n,first,last}=db.prepare("SELECT count(*) n,min(revision) first,max(revision) last FROM receipts").get();
        guard(n===current.rev && (n===0 ? !current.data.documents.length && same(current.data.workspace,emptyWorkspace())
            : first===1 && last===n && matchesReceipt(current,current.data)));
        if(expected!==undefined){
            guard(typeof expected==="string");
            const [space,revision,id]=expected.split(":");
            const rev=Number(revision);
            guard(space===current.space && Number.isSafeInteger(rev) && rev>=0 && rev<=current.rev &&
                expected===space+":"+rev+":"+id && (rev===0?id==="-":uuid(id) &&
                db.prepare("SELECT id FROM receipts WHERE revision=?").get(rev)?.id===id));
        }
        db.exec("COMMIT");
    }catch(e){db.close();throw e;}
    function authenticate(password){
        if(typeof password!=="string" || password.length>256)return false;
        const {salt,hash}=db.prepare("SELECT salt,hash FROM head WHERE singleton=1").get();
        return timingSafeEqual(passwordHash(password,salt),hash);
    }
    function info(){
        return db.prepare("SELECT space,rev,last FROM head WHERE singleton=1").get();
    }
    function checkpoint(){
        const {space,rev,last}=info();
        return space+":"+rev+":"+(last??"-");
    }
    // Read one committed revision, including document-only updates. No login or
    // pending-edit secrets belong in the recoverable business snapshot.
    function capture(){
        const {space,rev,last,payload}=read();
        guard(uuid(space) && Number.isSafeInteger(rev) && rev>=0 && (rev===0?last===null:uuid(last)));
        return {space,rev,last,data:backup.validate(JSON.parse(payload))};
    }
    function snapshot(){
        const key=db.prepare("SELECT queue_key FROM head WHERE singleton=1").get().queue_key;
        return {...capture(),key};
    }
    // A filename alone doesn't prove ancestry. Receipts already bind the
    // operation ID and exact payload to this space and its preceding revision.
    function matchesReceipt({space,rev,last},data){
        const row=db.prepare("SELECT digest,revision FROM receipts WHERE id=?").get(last);
        return row?.revision===rev && info().space===space &&
            ["edit","invoice","estimate","seed"].some(mode=>requestDigest(space,rev-1,last,mode,data)===row.digest);
    }
    function commit(request){
        const {space,base,id,mode,data}=request;
        guard(uuid(space) && uuid(id) && Number.isSafeInteger(base) && base>=0);
        const digest=requestDigest(space,base,id,mode,data);
        db.exec("BEGIN IMMEDIATE");
        try{
            const row=read();
            guard(row.space===space,409);
            const old=db.prepare("SELECT digest,revision FROM receipts WHERE id=?").get(id);
            if(old){
                guard(old.digest===digest,409);
                db.exec("COMMIT");
                return {space,id,rev:old.revision,head:row.rev};
            }
            guard(row.rev===base && Number.isSafeInteger(base+1),409);
            try{verifyTransition(backup.validate(JSON.parse(row.payload)),data,mode,base);}
            catch{guard(false);}
            const payload=JSON.stringify(data);
            guard(Buffer.byteLength(payload)<=backup.limit-1024,413);
            const changed=db.prepare("UPDATE head SET payload=?,last=?,rev=rev+1 WHERE singleton=1 AND space=? AND rev=?")
                .run(payload,id,space,base);
            guard(changed.changes===1,409);
            db.prepare("INSERT INTO receipts VALUES(?,?,?)").run(id,digest,base+1);
            db.exec("COMMIT");
            return {space,id,rev:base+1,head:base+1};
        }catch(e){db.exec("ROLLBACK");throw e;}
    }
    return {snapshot,info,checkpoint,authenticate,commit,capture,matchesReceipt,close:()=>db.close()};
}
module.exports={openStore};
