"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const {setTimeout:pause}=require("node:timers/promises");
const {openStore}=require("../company/store.cjs");
const B=require("../_src/dist/backup.js"), E=require("../_src/dist/estimate.js");
const login="synthetic-owner-password", password="synthetic-recovery-password";
const seal="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8AARAxgEswAACvmA/0Sp46gAAAAAElFTkSuQmCC";
function request(s,mode,data){return {space:s.space,base:s.rev,id:crypto.randomUUID(),mode,data};}
function edit(db){
    const s=db.capture();
    s.data.workspace.generation++;
    return request(s,"edit",s.data);
}
function issue(db,stamp=seal){
    const s=db.capture();
    const input={...E.blank("Q1","2027-01-01"),issuer:"試験用",recipient:"架空取引先",
        projectName:"架空現場",seal:stamp,lines:[{...E.newLine(),name:"補修",unitPrice:"250"}]};
    s.data.documents.push(E.prepare("estimate",null,input,true,"2027-01-01T00:00:00.000Z"));
    return request(s,"estimate",s.data);
}
async function lab(t){
    const {automatic}=await import("../company/auto-backup.mjs");
    const dir=fs.mkdtempSync(join(tmpdir(),"tcs-archive-"));
    const directory=join(dir,"copies"),file=join(dir,"db.sqlite");
    fs.mkdirSync(directory,{mode:0o700});
    const db=openStore(file,login);
    const all=[];
    const start=(settings={})=>{
        const archive=automatic(db,file,{directory,password,...settings});
        all.push(archive);
        return archive;
    };
    t.after(async()=>{
        for(const a of all)await a.stop();
        db.close();fs.rmSync(dir,{recursive:true,force:true});
    });
    const paths=()=>fs.readdirSync(directory).sort().map(name=>join(directory,name));
    return {db,dir,file,directory,start,paths,automatic};
}
async function waitFor(archive,phase,rev){
    for(let i=0;i<500;i++){
        const s=await archive.status();
        if(s.phase===phase && s.rev===rev)return s;
        await pause(20);
    }
    assert.fail("unexpected status "+JSON.stringify(await archive.status()));
}

test("explicit configuration only, separate credentials and a private destination outside the repository",async t=>{
    const {automatic,db,dir,file,paths,start}=await lab(t);
    const disabled=automatic(db,file);
    db.commit(edit(db)); disabled.changed(true);
    assert.deepEqual(disabled.status(),{phase:"off"});
    assert.deepEqual(paths(),[]);
    assert.equal(await disabled.download(db.info()),null);
    for(const options of [{password:login},{password:"too short"},{directory:dir},
        {directory:__dirname},{directory:"relative"}])assert.throws(()=>start(options));
    assert.equal(db.info().rev,1);
});
test("restart with an absent backup drive preserves shared access, stays pending and rechecks on reconnect",async t=>{
    const {db,file,dir,directory}=await lab(t);
    const {start}=await import("../company/server.mjs");
    db.commit(edit(db));
    const offline=join(dir,"offline");
    fs.renameSync(directory,offline);
    const server=await start({file,expected:db.checkpoint(),archive:{directory,password}});
    let cookie="";
    async function post(path,body={}){
        const r=await fetch(server.url+"/"+path,{method:"POST",headers:{
            "X-TCS":"1","Content-Type":"application/json",origin:server.url,cookie},body:JSON.stringify(body)});
        assert.equal(r.status,200);
        if(path==="login")cookie=r.headers.get("set-cookie").split(";")[0];
        return r.json();
    }
    try{
        await post("login",{password:login});
        const remote={status:async()=>(await post("check")).backup};
        assert.equal((await waitFor(remote,"failed",1)).error,"storage");
        assert.equal((await post("state")).rev,1);
        assert.equal((await post("commit",edit(db))).rev,2);
        assert.ok(!fs.existsSync(directory));
        fs.renameSync(offline,directory);
        await post("backup-check");
        const last=await waitFor(remote,"ready",2);
        assert.equal(last.verified.rev,2);
        assert.equal(fs.readdirSync(directory).length,1);
        assert.equal(db.info().rev,2);
    }finally{await server.close();}
});
test("document-only commits produce encrypted, reopenable .tcs files without any session credentials",async t=>{
    const {db,start,paths}=await lab(t);
    const archive=start();
    await archive.retry();
    assert.equal(archive.status().phase,"empty");
    assert.deepEqual(paths(),[]);
    const action=issue(db);
    db.commit(action);archive.changed(true);
    const s=await waitFor(archive,"ready",1);
    assert.equal(s.verified.rev,1);
    const [path]=paths(),bytes=fs.readFileSync(path);
    assert.equal(fs.statSync(path).mode&0o777,0o600);
    assert.match(path,/-r1-.*\.tcs$/);
    for(const text of [login,password,db.snapshot().key,"架空現場"])
        assert.equal(bytes.includes(Buffer.from(text)),false);
    await assert.rejects(B.unpack(bytes,login));
    const payload=await B.unpack(bytes,password);
    assert.deepEqual(payload.data,action.data);
    assert.equal(payload.data.workspace.generation,0);
    assert.equal(payload.data.documents[0].original.header.seal,seal);
    assert.equal(payload.createdAt,s.verified.createdAt);
    assert.deepEqual(await archive.download(db.info()),bytes);
    assert.equal(await archive.download({...db.info(),space:crypto.randomUUID()}),null);
    assert.equal(await archive.download({...db.info(),rev:0}),null);
    db.commit(action);archive.changed(true);await archive.retry();
    assert.deepEqual(paths(),[path]);
    assert.deepEqual(fs.readFileSync(path),bytes);
});
test("continuous edits coalesce, issuance bypasses the delay and a newer revision is picked up mid-copy",async t=>{
    const {db,start,paths}=await lab(t);
    const a=start();
    await a.retry();
    t.mock.timers.enable({apis:["setTimeout"]});
    db.commit(edit(db));a.changed(false);
    t.mock.timers.tick(2200);
    db.commit(edit(db));a.changed(false);
    t.mock.timers.tick(799);
    assert.equal(a.status().phase,"waiting");
    t.mock.timers.tick(1);
    assert.equal(a.status().phase,"checking");
    db.commit(issue(db));a.changed(true);
    await a.retry();
    assert.equal(a.status().verified.rev,2);
    assert.equal(a.status().phase,"waiting");
    assert.equal(await a.download(db.info()),null);
    t.mock.timers.tick(0);
    assert.equal(a.status().phase,"checking");
    await a.retry();
    assert.equal(a.status().verified.rev,3);
    assert.equal(paths().length,2);
    assert.deepEqual((await B.unpack(fs.readFileSync(paths()[1]),password)).data,db.capture().data);
    t.mock.timers.tick(24*60*60*1000);
    assert.equal(a.status().phase,"checking");
    await a.retry();
    assert.equal(paths().length,2);
});
test("startup catches a commit without notification and refuses a wrong archive password even on a newer head",async t=>{
    const {db,start,paths}=await lab(t);
    db.commit(edit(db));
    const a=start();await waitFor(a,"ready",1);
    const bytes=fs.readFileSync(paths()[0]);
    await a.stop();
    db.commit(edit(db));
    const wrong=start({password:password+"x"});
    const failed=await waitFor(wrong,"failed",2);
    assert.equal(failed.verified,null);
    assert.equal(failed.error,"verify");
    await wrong.stop();
    assert.equal(paths().length,1);
    const again=start();
    await waitFor(again,"ready",2);
    assert.deepEqual(fs.readFileSync(paths()[0]),bytes);
    assert.equal(paths().length,2);
    assert.deepEqual((await B.unpack(fs.readFileSync(paths()[1]),password)).data,db.capture().data);
});
test("loss of the destination retries without creating another folder, affecting a commit or losing the old copy",async t=>{
    const {db,start,directory,paths}=await lab(t);
    db.commit(edit(db));
    const a=start();await a.retry();
    const bytes=fs.readFileSync(paths()[0]);
    t.mock.timers.enable({apis:["setTimeout"]});
    fs.renameSync(directory,directory+"-removed");
    db.commit(issue(db));a.changed(true);
    t.mock.timers.tick(0);
    assert.equal(a.status().phase,"checking");
    await a.retry();
    assert.equal(a.status().phase,"failed");
    assert.equal(a.status().error,"storage");
    assert.equal(a.status().verified.rev,1);
    assert.equal(db.info().rev,2);
    assert.ok(!fs.existsSync(directory));
    fs.mkdirSync(directory,{mode:0o700});
    t.mock.timers.tick(5000);
    assert.equal(a.status().phase,"checking");
    await a.retry();
    assert.equal(a.status().error,"storage");
    assert.deepEqual(paths(),[]);
    fs.rmdirSync(directory);
    fs.renameSync(directory+"-removed",directory);
    t.mock.timers.tick(9999);
    assert.equal(a.status().phase,"failed");
    t.mock.timers.tick(1);
    assert.equal(a.status().phase,"checking");
    await a.retry();
    assert.equal(a.status().phase,"ready");
    assert.equal(a.status().verified.rev,2);
    assert.deepEqual(fs.readFileSync(paths()[0]),bytes);
});
test("a damaged copy cannot be downloaded or silently overwritten, even after a restart",async t=>{
    const {db,start,paths}=await lab(t);
    db.commit(edit(db));
    const a=start();await a.retry();
    const [path]=paths(),broken=fs.readFileSync(path);
    broken[broken.length-1]^=1;
    fs.writeFileSync(path,broken);
    assert.equal(await a.download(db.info()),null);
    assert.equal(a.status().phase,"failed");
    await a.stop();
    const restarted=start();await restarted.retry();
    assert.equal(restarted.status().error,"verify");
    assert.equal(restarted.status().verified,null);
    assert.deepEqual(fs.readFileSync(path),broken);
    assert.deepEqual(paths(),[path]);
});
test("a valid file with another operation's data is never accepted as history, even when generation is the only difference",async t=>{
    const {db,start,paths}=await lab(t);
    db.commit(edit(db));
    const a=start();await a.retry();await a.stop();
    const [path]=paths();
    const other=db.capture().data;
    other.workspace.generation++;
    const wrong=await B.pack(other,password);
    fs.writeFileSync(path,wrong);
    db.commit(edit(db));
    const next=start();await next.retry();
    assert.equal(next.status().error,"conflict");
    assert.equal(next.status().verified,null);
    assert.deepEqual(paths(),[path]);
    assert.ok(B.sameBytes(fs.readFileSync(path),wrong));
});
test("interruption leaves only the previous complete file visible and a later retry checks the saved bytes",async t=>{
    const {db,start,paths}=await lab(t);
    db.commit(edit(db));
    const a=start();await a.retry();
    const [path]=paths(),old=fs.readFileSync(path);
    db.commit(edit(db));
    const real=B.sameBytes;
    const mismatch=t.mock.method(B,"sameBytes",()=>false);
    await a.retry();
    assert.equal(a.status().error,"verify");
    assert.equal(a.status().verified.rev,1);
    assert.deepEqual(paths(),[path]);
    assert.ok(real(fs.readFileSync(path),old));
    mismatch.mock.restore();
    await a.retry();
    assert.equal(a.status().verified.rev,2);
    assert.equal(paths().length,2);
});
test("a PNG with intact chunk checksums but unreadable pixels never qualifies as verified",async t=>{
    const {db,start,paths}=await lab(t);
    const {crc32}=require("node:zlib");
    const raw=Buffer.from(seal.split(",")[1],"base64"),idat=raw.indexOf("IDAT");
    raw[idat+4]=0;
    const end=idat+4+raw.readUInt32BE(idat-4);
    raw.writeUInt32BE(crc32(raw.subarray(idat,end)),end);
    const corrupt="data:image/png;base64,"+raw.toString("base64");
    const bad=issue(db,corrupt);
    assert.throws(()=>db.commit(bad),e=>e.status===422);
    assert.equal(db.info().rev,0);
    // A damaged record may already exist in an older shared database.
    db.commit(issue(db));
    t.mock.method(db,"capture",()=>({...db.info(),data:bad.data}));
    const a=start();await a.retry();
    assert.equal(a.status().error,"image");
    assert.equal(a.status().phase,"failed");
    assert.equal(a.status().verified,null);
    assert.deepEqual(paths(),[]);
});

test("low free space leaves the previous copy and the new shared state intact, then catches up",async t=>{
    const {db,start,paths}=await lab(t);
    db.commit(edit(db));
    const a=start();await a.retry();
    const [path]=paths(),old=fs.readFileSync(path);
    const full=t.mock.method(fs.promises,"statfs",async()=>({bavail:0,bsize:4096}));
    db.commit(edit(db));
    await a.retry();
    assert.equal(a.status().error,"capacity");
    assert.equal(a.status().verified.rev,1);
    assert.equal(db.info().rev,2);
    assert.deepEqual(paths(),[path]);
    assert.deepEqual(fs.readFileSync(path),old);
    full.mock.restore();
    await a.retry();
    assert.equal(a.status().verified.rev,2);
    assert.equal(paths().length,2);
});

test("another history with the same revision blocks the archive without removing either branch",async t=>{
    const {db,start,paths}=await lab(t);
    db.commit(edit(db));
    const a=start();await a.retry();
    const [path]=paths();
    const fork=path.replace(db.info().last,crypto.randomUUID());
    fs.copyFileSync(path,fork);
    db.commit(edit(db));
    await a.retry();
    assert.equal(a.status().error,"conflict");
    assert.equal(a.status().verified.rev,1);
    assert.deepEqual(paths(),[path,fork].sort());
});
