"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const backup=require("../_src/dist/backup.js");
const estimate=require("../_src/dist/estimate.js");
const parties=require("../_src/dist/parties.js");
const {emptyWorkspace,newProject}=require("../_src/dist/storage-model.js");
const {FortressStore,MemoryAdapter,encodeBackup}=require("../_src/dist/store.js");

const pass="試験専用-一括ファイル-012345";
const date="2026-12-27T02:15:00.000Z";
const issue=(id,number,unit,price="250")=>estimate.prepare(id,null,
    {...estimate.blank(number,"2026-12-27"),projectName:"補修",recipient:"試験先 御中",issuer:"施工店",
        lines:[{...estimate.newLine(),name:"打ち手間",unit,quantity:"120.5",unitPrice:price,discount:"125"}]},true,date);
const client=(id,formal)=>({id,formal,address:"架空",label:"",salute:"御中",archived:false});
function data(){
    return {workspace:emptyWorkspace(),documents:[
        issue("a","A-1","m"),issue("b","A-2",""),
        estimate.prepare("c",null,estimate.blank("下書き",""),false,date),
        estimate.prepareDefaults(null,{issuer:"架空の屋号",validity:"30日間"}),
        parties.prepare(null,[client("m1","見本商事"),{...client("m2","見本産業"),archived:true}])
    ]};
}
test("v1 / v2 originals, unfinished draft, clients, deletion history and masters round trip together",async()=>{
    const before=data(), store=new FortressStore(new MemoryAdapter(),()=>date);
    await store.create(newProject("長い現場名","a"),0);
    await store.create(newProject("旧現場","b"),1);
    before.workspace=await store.deleteProject("b",2);
    before.workspace.masters.push({kind:"item",id:"x",name:"笠木",defaultMode:"linear",archived:false});
    const saved=structuredClone(before);
    const file=await backup.pack(before,pass);
    const again=await backup.pack(before,pass);
    assert.equal(backup.sameBytes(file,again),false);
    assert.equal(backup.sameBytes(file,file.slice()),true);
    assert.equal(Buffer.from(file).includes(Buffer.from("架空の屋号")),false);
    const out=await backup.unpack(file,pass);
    assert.deepEqual(out.data,saved);
    assert.deepEqual(before,saved);
    assert.deepEqual(out.data.documents.slice(0,2).map(d=>d.version),[1,2]);
    assert.equal(out.data.documents[0].original.summary.gross,33000);
});
test("invalid password, modified header, modified ciphertext, truncated file and old JSON do not open",async()=>{
    const file=await backup.pack(data(),pass);
    await assert.rejects(backup.unpack(file,pass+"x"),/パスワード/);
    for(const i of [0,12,31,45,file.length-1]){
        const changed=file.slice();
        changed[i]^=1;
        await assert.rejects(backup.unpack(changed,pass));
    }
    await assert.rejects(backup.unpack(file.subarray(0,-1),pass));
    await assert.rejects(backup.unpack(new TextEncoder().encode(encodeBackup(emptyWorkspace())),pass),/一括/);
});
test("password bounds, invalid Unicode and file limit are enforced before processing",async()=>{
    for(const p of ["",null,"           a","x".repeat(257),"📎".repeat(6),pass+"\ud800"])
        await assert.rejects(backup.pack(data(),p),/パスワード/);
    const tooLarge=new Uint8Array(backup.limit+1);
    tooLarge.set(new TextEncoder().encode("TCSB0001"));
    await assert.rejects(backup.unpack(tooLarge,pass),/64 MB/);
});
test("unknown rows, bad workspace, broken totals, duplicate IDs and issued numbers are never skipped",async()=>{
    for(const change of [
        x=>x.documents.push({id:"unknown"}),
        x=>x.workspace.generation=-1,
        x=>x.workspace.projects.push({}),
        x=>x.documents[0].original.summary.net++,
        x=>x.documents[1].inputs.lines[0].quantity="100",
        x=>x.documents[2].revision=0,
        x=>x.documents[3].issuer=false,
        x=>x.documents[4].clients[0].archived="false",
        x=>x.documents[1].id="a",
        x=>x.documents.push(issue("z","A-1","m")),
        x=>x.extra="forbidden"
    ]){
        const item=data();
        change(item);
        await assert.rejects(backup.pack(item,pass));
    }
});
test("counts and IDs distinguish renamed, added, removed and changed records even at equal totals",()=>{
    const a=data(),b=data();
    b.documents[0]=issue("other","A-1","m","260");
    b.documents[4].clients=[client("m1","新社名"),client("m3","新規")];
    const select=(l)=>backup.diff(a,b).find(r=>r.label.startsWith(l));
    assert.deepEqual(select("発行原本").changed,["A-1"]);
    assert.deepEqual(select("取引先"),{label:"取引先（非表示含む）",before:2,after:2,
        changed:["見本商事 → 新社名"],removed:["見本産業"],added:["新規"]});
    assert.deepEqual(select("見積下書き").changed,[]);
});
test("a local generation difference alone is never a reason to overwrite a restored device",()=>{
    const a=data(),b=data();
    a.workspace.generation++;
    assert.equal(backup.equivalent(a,b),true);
    b.documents[2].inputs.notes="未確定の変更";
    assert.equal(backup.equivalent(a,b),false);
    assert.equal(backup.summary(b).find(([label])=>label==="発行原本")[1],2);
});
test("JSON round trip cannot silently drop a local optional property",async()=>{
    const item=data();
    item.workspace.deletedProjects=undefined;
    await assert.rejects(backup.pack(item,pass));
});

test("an independently encrypted file must also pass format and business validation on import",async()=>{
    const utf8=new TextEncoder();
    const secret=await crypto.subtle.importKey("raw",utf8.encode(pass),"PBKDF2",false,["deriveKey"]);
    const salt=crypto.getRandomValues(new Uint8Array(16));
    const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt,hash:"SHA-256",iterations:600000},
        secret,{name:"AES-GCM",length:256},false,["encrypt"]);
    async function seal(object){
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const header=new Uint8Array([...utf8.encode("TCSB0001"),...salt,...iv]);
        const sealed=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:header},
            key,utf8.encode(JSON.stringify(object)));
        return new Uint8Array([...header,...new Uint8Array(sealed)]);
    }
    const valid={format:"tcs-workspace-and-output",version:1,createdAt:date,data:data()};
    assert.deepEqual(await backup.unpack(await seal(valid),pass),valid);
    for(const corrupt of [
        p=>p.version++,p=>p.createdAt="invalid",p=>p.data.documents[0].original.summary.tax++,
        p=>p.data.documents.push(issue("other","A-1","m")),p=>p.data.workspace.schemaVersion++
    ]){
        const payload=structuredClone(valid);
        corrupt(payload);
        await assert.rejects(backup.unpack(await seal(payload),pass),/形式・版・履歴・金額/);
    }
});

test("v4 registration stays separate from issuer text and changes are visible before restore",async()=>{
    const before=data(),after=structuredClone(before);
    const old=after.documents[3];
    const values={issuer:old.issuer,validity:old.validity,reg:"T1111111111111"};
    for(const reg of ["T0000000000000","T123","X1111111111111",null])
        assert.throws(()=>estimate.prepareDefaults(old,{...values,reg}));
    const updated=estimate.prepareDefaults(old,values);
    after.documents[3]=updated;
    assert.equal(backup.diff(before,after).find(g=>g.label==="自社情報").changed.length,1);
    const payload=await backup.unpack(await backup.pack(after,pass),pass);
    assert.equal(payload.version,4);
    assert.deepEqual(payload.data,after);
    assert.equal(estimate.prepareDefaults(updated,{...values,reg:""}).version,1);
    assert.throws(()=>estimate.validateDefaults({...updated,version:1}));
});
