import assert from "node:assert/strict";
import {test} from "node:test";
import {execFileSync,spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {chmodSync,existsSync,mkdtempSync,readFileSync,rmSync,symlinkSync} from "node:fs";
import {request} from "node:https";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {start} from "../company/server.mjs";
import {labConfig,localPeers,transport} from "../company/transport.mjs";
import {fixture} from "./company-cert.mjs";

const password=randomUUID();
function temporary(t){
    const dir=mkdtempSync(join(tmpdir(),"tcs-https-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
}
async function lab(t,name){
    const https={...fixture(temporary(t)),name};
    let time=Date.now();
    const server=await start({file:":memory:",password,https,clock:()=>time});
    t.after(()=>server.close());
    const url=new URL(server.url),ca=readFileSync(https.cert);
    function call(path,headers={},body={},options={}){
        return new Promise((resolve,reject)=>{
            const req=request({host:https.ip,port:url.port,ca,agent:false,servername:name??"",
                method:path==="/"?"GET":"POST",path,headers:{host:url.host,origin:url.origin,
                    "content-type":"application/json","x-tcs":"1",...headers},...options},res=>{
                let text="";
                res.setEncoding("utf8");
                res.on("data",s=>text+=s);
                res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,text,
                    cookie:res.headers["set-cookie"]?.[0]}));
            });
            req.on("error",reject);
            req.end(path==="/"?undefined:JSON.stringify(body));
        });
    }
    return {call,url,expire:()=>time+=28800000};
}

test("only one configured private IPv4 subnet is accepted, including non-/24 prefixes",()=>{
    const allow=localPeers("192.168.2.135",{wifi:[{address:"192.168.2.135",cidr:"192.168.2.135/25"}]});
    assert.equal(allow("192.168.2.131"),true);
    for(const ip of ["192.168.2.125","192.168.3.1","10.0.0.1","127.0.0.1","::1","203.0.113.5",undefined])
        assert.equal(allow(ip),false);
    for(const ip of ["10.5.0.1","172.16.0.1","172.31.255.1","192.168.1.2"]){
        assert.equal(localPeers(ip,{a:[{address:ip,cidr:ip+"/24"}]})(ip),true);
        assert.throws(()=>localPeers(ip,{}));
    }
    for(const ip of ["0.0.0.0","::","localhost","172.15.0.1","172.32.0.1","169.254.0.1","8.8.8.8","192.168.0.1:80"])
        assert.throws(()=>localPeers(ip,{a:[{address:ip,cidr:ip+"/24"}]}));
    assert.equal(localPeers("127.0.0.1")("127.0.0.2"),false);
});
test("the no-argument lab remains local and HTTPS configuration never downgrades",()=>{
    assert.equal(transport(labConfig([],{})).origin(8787),"http://127.0.0.1:8787");
    const config={TCS_HTTPS_IP:"127.0.0.1",TCS_HTTPS_CERT:"cert",TCS_HTTPS_KEY:"key"};
    for(const args of [[],["--http"],["--https","extra"]])assert.throws(()=>labConfig(args,config));
    for(const field of Object.keys(config))assert.throws(()=>labConfig(["--https"],{...config,[field]:""}));
    assert.throws(()=>labConfig(["--https"],{...config,TCS_HTTPS_KYE:"typo"}));
    assert.throws(()=>labConfig(["--check-https"],{}));
});
test("certificate must match the IP or the exact DNS SAN, server usage, and the private key",t=>{
    const https=fixture(temporary(t));
    assert.equal(transport(https).origin(443),"https://127.0.0.1");
    assert.equal(transport({...https,name:"tcs.test"}).origin(443),"https://tcs.test");
    for(const name of ["","ignored.test","another.test","tcs.test:80","tcs.test/a","x@tcs.test","*.test","127.0.0.1"])
        assert.throws(()=>transport({...https,name}));
    assert.throws(()=>transport({...https,key:fixture(temporary(t)).key}),/証明書/);
    assert.throws(()=>transport(fixture(temporary(t),"clientAuth")),/証明書/);
    // A new leaf with only a DNS SAN cannot be used for a literal IP.
    execFileSync("openssl",["req","-x509","-key",https.key,"-subj","/CN=127.0.0.1",
        "-addext","subjectAltName=DNS:tcs.test","-addext","basicConstraints=critical,CA:FALSE","-out",https.cert]);
    assert.throws(()=>transport(https),/証明書/);
});
test("reject repository paths, including symlinks, and readable keys before creating a database",async t=>{
    const dir=temporary(t),https=fixture(dir);
    const file=join(dir,"new.sqlite"),inside=join(import.meta.dirname,"company-cert.mjs"),alias=join(dir,"alias");
    symlinkSync(inside,alias);
    for(const cert of [inside,alias,"relative.pem",dir])
        await assert.rejects(start({file,password,https:{...https,cert}}),/証明書/);
    chmodSync(https.key,0o644);
    await assert.rejects(start({file,password,https}),/証明書/);
    assert.equal(existsSync(file),false);
});
test("CLI can check configuration without opening the lab, leaking a secret or falling back",t=>{
    const dir=temporary(t),https=fixture(dir),home=join(dir,"unused");
    const env={PATH:process.env.PATH,TCS_HTTPS_IP:https.ip,TCS_HTTPS_KEY:https.key,TCS_HTTPS_CERT:https.cert,
        TCS_OWNER_PASSWORD:password,TCS_LAB_HOME:home,TCS_PORT:"0"};
    function run(...args){
        const r=spawnSync(process.execPath,[join(import.meta.dirname,"../company/server.mjs"),...args],
            {env,encoding:"utf8",timeout:5000});
        for(const secret of [password,https.key,https.cert,"PRIVATE KEY"])assert.equal((r.stdout+r.stderr).includes(secret),false);
        assert.equal(existsSync(home),false);
        return r.status;
    }
    assert.equal(run("--check-https"),0);
    assert.equal(run(),1);
    env.TCS_HTTPS_NAME="wrong.test";
    assert.equal(run("--https"),1);
});
test("verified TLS only, wrong trust or name fails and no HTTP login is served",async t=>{
    const {call,url}=await lab(t);
    assert.equal(url.protocol,"https:");
    assert.match((await call("/")).text,/自社ログイン/);
    await assert.rejects(call("/",{},{},{ca:[]}),{code:"DEPTH_ZERO_SELF_SIGNED_CERT"});
    await assert.rejects(call("/",{},{},{servername:"wrong.test"}),{code:"ERR_TLS_CERT_ALTNAME_INVALID"});
    await assert.rejects(fetch(url.origin.replace("https:","http:")),TypeError);
});
test("reject a wrong host, scheme, port, or proxy headers before login or access",async t=>{
    const {call,url}=await lab(t,"tcs.test");
    assert.equal((await call("/")).status,200);
    for(const headers of [{host:"127.0.0.1:"+url.port},{origin:"http://"+url.host},{origin:"https://tcs.test"},
        {origin:"null"},{forwarded:"for=127.0.0.1"},{"x-forwarded-host":url.host},{"x-forwarded-proto":"https"}]){
        const r=await call("/login",headers,{password});
        assert.equal(r.status,403);
        assert.equal(r.cookie,undefined);
    }
    assert.equal((await call("/",{host:"other.test"})).status,403);
    assert.equal((await call("/state")).status,401);
    assert.equal((await call("/login",{},{password})).status,200);
});
test("two HTTPS sessions share a ledger, use host-only cookies, log out independently and expire",async t=>{
    const {call,expire}=await lab(t);
    async function login(){
        const {cookie}=await call("/login",{},{password});
        assert.match(cookie,/^__Host-tcs_owner=[0-9a-f]{64}; Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800$/);
        return {cookie:cookie.split(";")[0]};
    }
    const a=await login(),b=await login();
    assert.notEqual(a.cookie,b.cookie);
    assert.match((await call("/",a)).text,/data-company="test"/);
    assert.equal((await call("/state",{cookie:a.cookie.replace("__Host-","")})).status,401);
    const left=JSON.parse((await call("/state",a)).text),right=JSON.parse((await call("/state",b)).text);
    assert.ok(left.space && left.space===right.space);
    const cleared=await call("/logout",a);
    assert.equal(cleared.cookie,"__Host-tcs_owner=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    assert.equal((await call("/state",a)).status,401);
    assert.equal((await call("/state",b)).status,200);
    expire();
    assert.equal((await call("/state",b)).status,401);
});
