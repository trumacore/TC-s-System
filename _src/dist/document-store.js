"use strict";
const bridge=require("./estimate-invoice.js");
// Document records have their own lifetime. Opening this database never opens,
// upgrades or writes the project workspace. No storage fallback on failure.
const {canonical} = require("./storage-validation.js");
const drafts = require("./invoice-drafts.js");
const invoices = require("./invoices.js");
const days = require("./days.js");
const parties = require("./parties.js");
const conflict = "別の画面で書類が更新されています。保存済みの一覧から開き直してください。";
const duplicate = "この見積番号は発行済みです。別の番号で発行してください。";
const table = "documents";

function createTable(db) {
    const store = db.createObjectStore(table,{keyPath:"id"});
    store.createIndex("issuedKey","issuedKey",{unique:true});
}
function connect(name="tcs-output") {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => createTable(request.result);
        let blocked = false;
        request.onblocked = () => {
            blocked = true;
            reject(Error("他の画面を閉じてから書類を開き直してください。"));
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            if (blocked) return db.close();
            db.onversionchange = () => db.close();
            resolve(db);
        };
    });
}
async function transact(mode, start, name) {
    const db = await connect(name);
    try {
        return await new Promise((resolve,reject) => {
            const tx = db.transaction(table, mode);
            const store = tx.objectStore(table);
            let result, failure;
            tx.oncomplete = () => resolve(result);
            tx.onabort = () => {
                const error = failure || tx.error;
                reject(error?.name==="ConstraintError" ? Error(duplicate) : error || Error("書類を保存できませんでした。"));
            };
            start(store, (request, handle) => {
                request.onsuccess = () => {
                    try { result = handle(request.result); }
                    catch (error) { failure=error; tx.abort(); }
                };
            });
        });
    } finally { db.close(); }
}
function documents(codec, trial, session) {
    const transaction=(mode,start)=>session?.transaction ? session.transaction(mode,start) : session ?
        session.run((core,name)=>transact(mode,start,name)) : transact(mode,start);
    const memory = trial ? new Map() : null;
    function same(current, prior) {
        if (current !== undefined) codec.validate(current);
        if (prior ? !current || canonical(current)!==canonical(prior) : current!==undefined)
            throw Error(conflict);
        return current;
    }
    async function list() {
        const rows = memory ? structuredClone([...memory.values()]) :
            await transaction("readonly",(store,read)=>read(store.getAll(), rows=>rows));
        const found = [];
        let invalid = 0;
        for (const row of rows) {
            if (row?.kind!==codec.kind) continue;
            try { found.push(codec.validate(row)); } catch { invalid++; }
        }
        found.sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt));
        return {found,invalid};
    }
    async function current(prior) {
        if (!prior) return session?.run(()=>{});
        if (memory) return same(memory.get(prior.id),prior);
        return transaction("readonly",(store,read)=>read(store.get(prior.id), value=>same(value,prior)));
    }
    async function save(prior, next) {
        // Clone before the first await. Both the comparison and the write
        // happen in a single transaction, including the unique number check.
        prior = structuredClone(prior);
        next = codec.validate(structuredClone(next));
        if (prior && (prior.id!==next.id || prior.status!=="draft") || next.revision!==(prior?.revision??0)+1)
            throw Error(conflict);
        if (memory) {
            same(memory.get(next.id),prior);
            if (next.issuedKey && [...memory.values()].some(x=>x.issuedKey===next.issuedKey))
                throw Error(duplicate);
            memory.set(next.id,next);
            return structuredClone(next);
        }
        return transaction("readwrite",(store,read)=>read(store.get(next.id), value=>{
            same(value,prior);
            if (prior) store.put(next);
            else store.add(next);
            return next;
        }));
    }
    // A named record is validated before both reading and replacing it.
    // Clearing a record retains its revision so a stale tab cannot resurrect it.
    function settings(id,validate,prepare,conflictText) {
      const checked=row=>row===undefined ? null : validate(row);
      async function load() {
        if(memory)return checked(structuredClone(memory.get(id)));
        return transaction("readonly",(store,read)=>read(store.get(id),checked));
      }
      async function save(prior,values) {
        const expected=canonical(prior);
        const next=prepare(prior,values);
        if(id===parties.id && prior?.clients.some(c=>!next.clients.some(n=>n.id===c.id)))
            throw Error("取引先は削除せず非表示にしてください。");
        function compare(row) {
            if(canonical(checked(row))!==expected)throw Error(conflictText);
        }
        if(memory){
            compare(memory.get(id));
            memory.set(id,next);
            return structuredClone(next);
        }
        return transaction("readwrite",(store,read)=>read(store.get(id), row=>{
            compare(row);
            store.put(next);
            return next;
        }));
      }
      return {load,save};
    }
    const profile=settings(codec.defaultsId,codec.validateDefaults,codec.prepareDefaults,
        "別の画面で初期値が変わりました。自社情報を開き直してください。");
    const clients=settings(parties.id,parties.validate,parties.prepare,
        "別の画面で取引先が変わりました。取引先を開き直してください。");
    // Read the directory, worklog and ledger in the same restore-aware
    // transaction. The final request runs after all preceding reads.
    function withDays(mode,run,includeProfile=false,sourceId=null){
        function apply(store,book,record,row,profile,stored=[],source){
            const snapshot=days.snapshot(book,record);
            return run(snapshot,store,invoices.validate(row,snapshot),
                profile===undefined?null:codec.validateDefaults(profile),stored,source);
        }
        if(memory)return structuredClone(apply({put:r=>memory.set(r.id,r)},structuredClone(memory.get(parties.id)),
            structuredClone(memory.get(days.id)),structuredClone(memory.get(invoices.id)),
            includeProfile?structuredClone(memory.get(codec.defaultsId)):undefined));
        return transaction(mode,(store,read)=>{
            const book=store.get(parties.id),log=store.get(days.id);
            const profile=includeProfile?store.get(codec.defaultsId):null;
            const pending=includeProfile?store.getAll(IDBKeyRange.bound(drafts.prefix,drafts.prefix+"\uffff")):null;
            const source=sourceId?store.get(sourceId):null;
            read(store.get(invoices.id),row=>apply(store,book.result,log.result,row,profile?.result,pending?.result,source?.result));
        });
    }
    function state(snapshot,ledger,profile,stored){
        const pending=[];
        let invalid=0;
        for(const row of stored){
            try{pending.push(drafts.validate(row));}catch{invalid++;}
        }
        pending.sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt));
        return {snapshot,ledger,profile,pending,invalid};
    }
    function checkSource(ref,source,ledger,stored,draft){
        if(!ref)return;
        bridge.current(ref,source);
        bridge.available(ref,invoices.history(ledger),stored,draft?.id);
    }
    function loadInvoices(ref,draft){
        return withDays("readonly",(s,store,l,p,stored,source)=>{
            checkSource(ref,source,l,stored,draft);
            return state(s,l,p,stored);
        },true,ref?.id);
    }
    function commitInvoice(prior,change,draft=null,ref=null){
        if(memory)throw Error("試用中は請求書を発行できません。");
        const expected=canonical([prior.snapshot,prior.ledger,prior.profile]);
        return withDays("readwrite",(snapshot,store,ledger,profile,stored,source)=>{
            checkSource(ref,source,ledger,stored,draft);
            if(expected!==canonical([snapshot,ledger,profile]))throw Error(invoices.stale);
            if(draft){
                drafts.same(stored,draft,draft.id);
                drafts.verify(draft,snapshot);
            }
            const next=change(snapshot,ledger,new Date().toISOString());
            store.put(next.ledger);
            if(next.record!==snapshot.record)store.put(next.record);
            if(draft)store.delete(draft.id);
            return state({book:snapshot.book,record:next.record},next.ledger,profile,
                stored.filter(r=>r.id!==draft?.id));
        },true,ref?.id);
    }
    const billing={
        async load(ref=null,draft=null){return loadInvoices(ref,draft);},
        async save(prior,draft,id,input,ref=null){
            if(memory)throw Error("試用中は保存できません。");
            const old=structuredClone(draft);
            const next=drafts.prepare(old,id,input,prior.snapshot,ref);
            return withDays("readwrite",(snapshot,store,ledger,profile,stored,source)=>{
                checkSource(next.estimate,source,ledger,stored,old);
                drafts.same(stored,old,next.id);
                drafts.verify(next,snapshot);
                if(next.input.header.seal && next.input.header.seal!==profile?.seal)throw Error(invoices.stale);
                if(old)store.put(next);
                else store.add(next);
                return next;
            },true,next.estimate?.id);
        },
        async discard(draft){
            if(memory)throw Error("試用中は削除できません。");
            const old=drafts.validate(structuredClone(draft));
            return withDays("readwrite",(snapshot,store,ledger,profile,stored)=>{
                drafts.same(stored,old,old.id);
                store.delete(old.id);
                return state(snapshot,ledger,profile,stored.filter(r=>r.id!==old.id));
            },true);
        },
        async issue(prior,input,preview,draft=null,ref=null,separate=null){
            const [value,shown,old,link,decision]=structuredClone([input,preview,draft,ref,separate]);
            if(old && canonical(old.estimate??null)!==canonical(link))throw Error(drafts.conflict);
            if(value.header.seal && value.header.seal!==prior.profile?.seal)throw Error(invoices.stale);
            if(old && canonical(old.input.filter)!==canonical(value.filter))throw Error(drafts.conflict);
            return commitInvoice(prior,(s,l,at)=>invoices.issue(s,l,value,shown,at,link,decision),old,link);
        },
        async cancel(prior,number,reason){
            return commitInvoice(prior,(s,l,at)=>invoices.cancel(s,l,number,reason,at));
        }
    };
    const worklog={
        async load(){return withDays("readonly",current=>current);},
        async save(prior,command){
            const expected=canonical(prior);
            command=structuredClone(command);
            return withDays("readwrite",(current,store)=>{
                if(canonical(current)!==expected)throw Error(days.conflict);
                const next=days.apply(current,command);
                if(next.book.revision!==current.book?.revision)store.put(next.book);
                store.put(next.record);
                return next;
            });
        }
    };
    return {list,current,save,readDefaults:profile.load,saveDefaults:profile.save,clients,worklog,billing};
}
exports.documents = documents;
exports.createTable = createTable;
// Backups must stop on an unknown or malformed row, even if list() filters it out.
exports.readAll = name => transact("readonly",(store,read)=>read(store.getAll(),rows=>rows),name);
