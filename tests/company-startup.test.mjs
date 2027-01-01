import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,
    rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import {openStore} from "../company/store.cjs";
import {start} from "../company/server.mjs";
import {automatic} from "../company/auto-backup.mjs";
import {fixture} from "./company-cert.mjs";

function lab(t){
    const root=mkdtempSync(join(tmpdir(),"tcs-restart-")),home=join(root,"data #1");
    t.after(()=>rmSync(root,{recursive:true,force:true}));
    const password=randomUUID(),file=join(home,"company.sqlite");
    const cli=(args,extra={},code=1)=>{
        const r=spawnSync(process.execPath,[join(import.meta.dirname,"../company/server.mjs"),...args],
            {env:{PATH:process.env.PATH,TCS_LAB_HOME:home,TCS_PORT:"0",...extra},encoding:"utf8",timeout:10000});
        assert.equal(r.status,code,r.stderr);
        assert.ok(!(r.stdout+r.stderr).includes(password));
        if(code)assert.equal(r.stdout,"");
        return r.stdout.trim();
    };
    function init(){
        const id=cli(["--init"],{TCS_OWNER_PASSWORD:password},0);
        assert.match(id,/^[0-9a-f-]{36}:0:-$/);
        return id;
    }
    return {root,home,file,password,cli,init};
}
function edit(db){
    const {space,rev:base,data}=db.capture();
    data.workspace.generation++;
    db.commit({space,base,id:randomUUID(),data,mode:"edit"});
}
test("creating a ledger is a separate offline action and cannot replace an existing database",t=>{
    const {home,file,cli,password,init}=lab(t);
    cli(["--init"],{TCS_OWNER_PASSWORD:"short"});
    cli([],{TCS_OWNER_PASSWORD:password});
    assert.ok(!existsSync(home));
    const expected=init(),before=readFileSync(file);
    cli(["--init"],{TCS_OWNER_PASSWORD:randomUUID()});
    cli(["--identify"],{TCS_OWNER_PASSWORD:password});
    cli([],{TCS_EXPECTED_LEDGER:expected,TCS_OWNER_PASSWORD:password});
    cli([]);
    assert.equal(cli(["--identify"],{},0),expected);
    assert.deepEqual(readFileSync(file),before);
    assert.throws(()=>openStore(file,password));
});
test("detached HTTPS volume, residual password and empty replacement never start a fresh ledger",t=>{
    const {file,home,root,password,init,cli}=lab(t);
    const {ip,cert,key}=fixture(root);
    const env={TCS_HTTPS_IP:ip,TCS_HTTPS_CERT:cert,TCS_HTTPS_KEY:key,TCS_EXPECTED_LEDGER:init()};
    const before=readFileSync(file),detached=join(root,"offline");
    renameSync(home,detached);
    cli(["--https"],env);
    assert.ok(!existsSync(home));
    mkdirSync(home);
    cli(["--https"],env);
    cli(["--https"],{...env,TCS_OWNER_PASSWORD:password});
    cli(["--https","--init"],{...env,TCS_OWNER_PASSWORD:password});
    assert.deepEqual(readdirSync(home),[]);
    assert.deepEqual(readFileSync(join(detached,"company.sqlite")),before);
});
test("empty files, symlinks and unrelated databases stay untouched",t=>{
    const {file,home,root,init,cli}=lab(t);
    const expected=init(),saved=join(root,"saved.sqlite");
    renameSync(file,saved);
    const before=readFileSync(saved);
    for(const type of ["empty","link","other"]){
        if(type==="empty")writeFileSync(file,"");
        if(type==="link")symlinkSync(saved,file);
        if(type==="other"){
            const db=new DatabaseSync(file);db.exec("CREATE TABLE unrelated(n INTEGER)");db.close();
        }
        const content=readFileSync(file);
        cli(["--identify"]);
        cli([],{TCS_EXPECTED_LEDGER:expected});
        assert.deepEqual(readFileSync(file),content);
        assert.deepEqual(readdirSync(home),["company.sqlite"]);
        rmSync(file);
    }
    assert.deepEqual(readFileSync(saved),before);
});
test("a valid foreign ledger with the same login cannot satisfy a pinned workspace",async t=>{
    const {file,root,init,password}=lab(t);
    const expected=init(),other=join(root,"other.sqlite");
    const db=openStore(other,password);db.close();
    await assert.rejects(start({file:other,expected}));
    for(const value of [undefined,"",expected.slice(0,8),expected+".",expected.replace(":0:",":00:")])
        await assert.rejects(start({file,expected:value}));
    const server=await start({file,expected});
    await server.close();
});
test("a checkpoint accepts later receipts but rejects rollback and a same-revision fork",t=>{
    const {file,root,init,cli}=lab(t);
    const zero=init(),old=join(root,"zero.sqlite"),branch=join(root,"fork.sqlite");
    copyFileSync(file,old);copyFileSync(file,branch);
    let db=openStore(file);
    edit(db);
    const first=db.checkpoint();
    db.close();
    assert.equal(cli(["--identify"],{TCS_EXPECTED_LEDGER:zero},0),first);
    db=openStore(branch);edit(db);edit(db);db.close();
    for(const wrong of [old,branch])assert.throws(()=>openStore(wrong,undefined,{expected:first}));
    db=openStore(file);edit(db);db.close();
    db=openStore(file,undefined,{expected:first});
    assert.equal(db.info().rev,2);db.close();
});
test("a missing receipt or a changed payload blocks startup even if the workspace ID matches",t=>{
    const {file,root,init}=lab(t);
    const expected=init(),db=openStore(file);
    edit(db);edit(db);db.close();
    for(const [name,sql] of [["gap","DELETE FROM receipts WHERE revision=1"],
        ["edited","UPDATE head SET payload=json_set(payload,'$.workspace.generation',7)"]]){
        const bad=join(root,name+".sqlite");
        copyFileSync(file,bad);
        const raw=new DatabaseSync(bad);raw.exec(sql);raw.close();
        assert.throws(()=>openStore(bad,undefined,{expected}));
    }
});
test("a newer encrypted copy or a different tip at the same revision blocks startup before serving",async t=>{
    const {file,root,init}=lab(t);
    const expected=init(),directory=join(root,"archive"),archive={directory,password:randomUUID()};
    mkdirSync(directory,{mode:0o700});
    const old=join(root,"old.sqlite"),fork=join(root,"fork.sqlite");
    copyFileSync(file,old);copyFileSync(file,fork);
    const db=openStore(file);edit(db);
    const copies=automatic(db,file,archive);await copies.retry();
    assert.equal(copies.status().phase,"ready");
    await copies.stop();db.close();
    const other=openStore(fork);edit(other);other.close();
    const [name]=readdirSync(directory),bytes=readFileSync(join(directory,name));
    for(const bad of [old,fork])await assert.rejects(start({file:bad,expected,archive}),/履歴/);
    const ok=await start({file,expected,archive});
    await ok.close();
    assert.deepEqual(readdirSync(directory),[name]);
    assert.deepEqual(readFileSync(join(directory,name)),bytes);
});
