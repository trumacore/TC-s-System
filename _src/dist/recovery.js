"use strict";
const {IndexedDbAdapter}=require("./indexeddb.js");
const {emptyWorkspace}=require("./storage-model.js");
const {validateWorkspace,canonical}=require("./storage-validation.js");
const documents=require("./document-store.js");
const backup=require("./backup.js");

const database="tcs-recovered";
const tables=["workspace","documents","meta"];
const lock="tcs-workspace-and-output";
const conflict="確認後に端末のデータが変わりました。再読み込みして最初からやり直してください。";
const stale="別の画面で一括復元されました。アプリを開き直してください。";
const damaged="復元先を確認できません。データを消去せずにアプリを開き直してください。";
function supported(){
    return !!(globalThis.crypto?.subtle && globalThis.navigator?.locks?.request);
}

// The two legacy databases remain in use until the first explicit full restore.
// Only the combined database can commit both domains and activation atomically.
function open(){
    return new Promise((resolve,reject)=>{
        const req=indexedDB.open(database,1);
        let blocked=false;
        req.onupgradeneeded=()=>{
            const db=req.result;
            db.createObjectStore("workspace");
            documents.createTable(db);
            db.createObjectStore("meta");
        };
        req.onblocked=()=>{blocked=true;reject(Error(damaged));};
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
            const db=req.result;
            if(blocked)return db.close();
            db.onversionchange=()=>db.close();
            resolve(db);
        };
    });
}
function activeEpoch(db){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(tables,"readonly");
        const meta=tx.objectStore("meta");
        const epoch=meta.getAll("epoch");
        const metadata=meta.count();
        const states=tx.objectStore("workspace").count();
        const workspace=tx.objectStore("workspace").count("state");
        const docs=tx.objectStore("documents").count();
        tx.onabort=()=>reject(tx.error||Error(damaged));
        tx.oncomplete=()=>{
            if(!metadata.result && !states.result && !docs.result)return resolve(null);
            const token=epoch.result[0];
            if(typeof token!=="string" || !/^[a-f0-9]{32}$/.test(token) ||
                metadata.result!==1 || states.result!==1 || !workspace.result)
                return reject(Error(damaged));
            resolve(token);
        };
    });
}
function commit(db,next,epoch){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(tables,"readwrite",{durability:"strict"});
        let failure;
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(failure || tx.error || Error("一括復元を中止しました。"));
        try{
            tx.objectStore("workspace").put(next.workspace,"state");
            const store=tx.objectStore("documents");
            store.clear();
            for(const row of next.documents)store.add(row);
            tx.objectStore("meta").put(epoch,"epoch");
        }catch(e){
            // A synchronous exception does not automatically cancel earlier requests.
            failure=e;
            tx.abort();
        }
    });
}
async function snapshot(core,name){
    const workspace=await core.read() ?? emptyWorkspace();
    return backup.validate({workspace,documents:await documents.readAll(name)});
}
function session(){
    let connection,epoch,adapter,changed=false;
    // Ordinary work shares this lock. A full snapshot or restore takes it
    // exclusively across all current-version tabs, including both legacy DBs.
    function run(task,exclusive=false){
        async function execute(){
            const db=await (connection??=open().catch(e=>{connection=null;throw e;}));
            const active=await activeEpoch(db);
            if(epoch!==undefined && active!==epoch){changed=true;throw Error(stale);}
            epoch=active;
            const name=active ? database : undefined;
            adapter??=new IndexedDbAdapter(name);
            return task(adapter,name,db);
        }
        if(exclusive && !supported())throw Error("この環境では一括バックアップと復元を利用できません。");
        if(!globalThis.navigator?.locks?.request)return execute();
        return navigator.locks.request(lock,{mode:exclusive?"exclusive":"shared"},execute);
    }
    async function capture(expected){
        const data=await run(async(core,name)=>{
            const current=await snapshot(core,name);
            if(canonical(current.workspace)!==canonical(expected))throw Error(conflict);
            return current;
        },true);
        await backup.checkImages(data);
        return data;
    }
    async function restore(before,incoming){
        const expected=canonical(backup.validate(before));
        const next=backup.validate(structuredClone(incoming));
        backup.protect(before.documents,next.documents);
        next.workspace.generation=before.workspace.generation+1;
        validateWorkspace(next.workspace);
        await backup.checkImages(next);
        const token=Array.from(crypto.getRandomValues(new Uint8Array(16)),
            n=>n.toString(16).padStart(2,"0")).join("");
        return run(async(core,name,db)=>{
            if(canonical(await snapshot(core,name))!==expected)throw Error(conflict);
            await commit(db,next,token);
            epoch=token;
            adapter=null;
            core.close().catch(()=>{});
            return next.workspace;
        },true);
    }
    return {run,capture,restore,get changed(){return changed;}};
}
module.exports={session,supported};
