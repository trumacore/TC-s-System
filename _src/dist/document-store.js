"use strict";
// Document records have their own lifetime. Opening this database never opens,
// upgrades or writes the project workspace. No storage fallback on failure.
const {canonical} = require("./storage-validation.js");
const conflict = "別の画面で書類が更新されています。保存済みの一覧から開き直してください。";
const duplicate = "この見積番号は発行済みです。別の番号で発行してください。";
const table = "documents";

function connect() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("tcs-output", 1);
        request.onupgradeneeded = () => {
            const store = request.result.createObjectStore(table,{keyPath:"id"});
            store.createIndex("issuedKey","issuedKey",{unique:true});
        };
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
async function transaction(mode, start) {
    const db = await connect();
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
function documents(codec, trial) {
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
        if (!prior) return;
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
    function checkedDefaults(row) {
        return row===undefined ? null : codec.validateDefaults(row);
    }
    async function readDefaults() {
        if(memory)return checkedDefaults(structuredClone(memory.get(codec.defaultsId)));
        return transaction("readonly",(store,read)=>read(store.get(codec.defaultsId),checkedDefaults));
    }
    async function saveDefaults(prior,values) {
        const expected=canonical(prior);
        const next=codec.prepareDefaults(prior,values);
        function compare(row) {
            if(canonical(checkedDefaults(row))!==expected)
                throw Error("別の画面で初期値が変わりました。見積を開き直してから設定してください。");
        }
        if(memory){
            compare(memory.get(codec.defaultsId));
            memory.set(codec.defaultsId,next);
            return structuredClone(next);
        }
        return transaction("readwrite",(store,read)=>read(store.get(codec.defaultsId), row=>{
            compare(row);
            store.put(next);
            return next;
        }));
    }
    return {list,current,save,readDefaults,saveDefaults};
}
exports.documents = documents;
