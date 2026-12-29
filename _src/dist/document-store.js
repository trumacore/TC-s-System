"use strict";
// Document records have their own lifetime. Opening this database never opens,
// upgrades or writes the project workspace. No storage fallback on failure.
const {canonical} = require("./storage-validation.js");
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
    const transaction=(mode,start)=>session ?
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
    // Read only these two keys, in order, inside one restore-aware transaction.
    // A client created with a day and all dates in a batch commit together.
    function withDays(mode,run){
        if(memory)return structuredClone(run(days.snapshot(structuredClone(memory.get(parties.id)),
            structuredClone(memory.get(days.id))),{put:row=>memory.set(row.id,row)}));
        return transaction(mode,(store,read)=>{
            const book=store.get(parties.id);
            read(store.get(days.id),record=>run(days.snapshot(book.result,record),store));
        });
    }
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
    return {list,current,save,readDefaults:profile.load,saveDefaults:profile.save,clients,worklog};
}
exports.documents = documents;
exports.createTable = createTable;
// Backups must stop on an unknown or malformed row, even if list() filters it out.
exports.readAll = name => transact("readonly",(store,read)=>read(store.getAll(),rows=>rows),name);
