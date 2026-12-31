// Loopback-only integration lab. No static directory, proxy trust, sign-up or cloud credentials.
import {createServer} from "node:http";
import {createHash,randomBytes} from "node:crypto";
import {readFileSync,mkdirSync,realpathSync} from "node:fs";
import {homedir} from "node:os";
import {join,resolve,sep} from "node:path";
import {openStore} from "./store.cjs";
import {automatic} from "./auto-backup.mjs";
import {assemble} from "../tools/build.mjs";

function page(bytes){
    const html=bytes.toString("utf8");
    const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
        .map(m=>"'sha256-"+createHash("sha256").update(m[1]).digest("base64")+"'");
    const policy="default-src 'none'; script-src "+scripts.join(" ")+"; connect-src 'self'; style-src 'unsafe-inline'; "+
        "img-src data: blob:; frame-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
    return {html,policy};
}
async function parse(req,limit){
    const parts=[];
    let size=0;
    for await(const chunk of req){
        size+=chunk.length;
        if(size>limit)throw Object.assign(Error(),{status:413});
        parts.push(chunk);
    }
    try{
        const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));
        if(data && typeof data==="object" && !Array.isArray(data))return data;
    }catch{}
    throw Object.assign(Error(),{status:400});
}
export async function start({file,password,port=0,clock=Date.now,archive}){
    const login=page(readFileSync(new URL("./login.html",import.meta.url)));
    const app=page(assemble({company:true}).bytes);
    if(!app.html.includes('data-company="test"'))throw Error("共有版を生成できません。");
    const db=openStore(file,password);
    let copies;
    try{copies=automatic(db,file,archive);}catch(error){db.close();throw error;}
    const sessions=new Map();
    let attempts=[],host;
    function valid(token){
        const expiry=sessions.get(token);
        if(!expiry || clock()>=expiry){sessions.delete(token);return false;}
        return true;
    }
    const server=createServer({requestTimeout:30000,headersTimeout:10000},async(req,res)=>{
        res.setHeader("Cache-Control","no-store");
        res.setHeader("Referrer-Policy","no-referrer");
        res.setHeader("X-Content-Type-Options","nosniff");
        res.setHeader("X-Frame-Options","DENY");
        res.setHeader("Cross-Origin-Resource-Policy","same-origin");
        function send(status,value={}){
            res.writeHead(status,{"Content-Type":"application/json; charset=utf-8"});
            res.end(JSON.stringify(value));
        }
        const h=req.headers;
        const token=h.cookie?.split(/;\s*/).find(c=>c.startsWith("tcs_owner="))?.slice(10);
        const cookie=(token,ttl)=>res.setHeader("Set-Cookie","tcs_owner="+token+"; HttpOnly; SameSite=Strict; Path=/; Max-Age="+ttl);
        try{
            if(h.host!==host)return send(403);
            if(req.method==="GET" && req.url==="/"){
                const {html,policy}=valid(token)?app:login;
                res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":policy});
                return res.end(html);
            }
            if(req.method!=="POST" || !["/login","/logout","/state","/check","/commit","/backup-check","/backup-file"].includes(req.url))return send(404);
            if(h.origin!=="http://"+host || h["x-tcs"]!=="1" || h["content-type"]!=="application/json")return send(403);
            if(req.url==="/login"){
                const data=await parse(req,2048);
                attempts=attempts.filter(t=>t>clock()-60000);
                if(attempts.length>=5)return send(429);
                if(!db.authenticate(data.password)){attempts.push(clock());return send(401);}
                attempts=[];
                sessions.delete(token);
                for(const key of sessions.keys())valid(key);
                const next=randomBytes(32).toString("hex");
                sessions.set(next,clock()+8*3600000);
                cookie(next,28800);
                return send(200);
            }
            if(!valid(token))return send(401);
            const data=await parse(req,req.url==="/commit"?64*1024*1024:2048);
            // Logout or timeout during a slow upload must also stop the write.
            if(!valid(token))return send(401);
            if(req.url==="/logout"){sessions.delete(token);cookie("",0);return send(200);}
            if(req.url==="/state" || req.url==="/check"){
                const shared=req.url==="/state"?db.snapshot():db.info();
                return send(200,{...shared,backup:copies.status(shared.rev)});
            }
            if(req.url==="/backup-check"){
                copies.retry();
                return send(200,copies.status());
            }
            if(req.url==="/backup-file"){
                const bytes=await copies.download(data);
                if(!valid(token))return send(401);
                if(!bytes)return send(412);
                res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":bytes.length,
                    "Content-Disposition":'attachment; filename="tcs-r'+data.rev+'.tcs"'});
                return res.end(bytes);
            }
            const result=db.commit(data);
            // A failed copy must never turn a successful issue into a failed
            // issue. Do the archive work outside the SQLite transaction.
            copies.changed(data.mode!=="edit");
            return send(200,{...result,backup:copies.status(result.head)});
        }catch(e){if(!res.headersSent)send(e.status||500);}
    });
    async function release(){await copies.stop();db.close();}
    await new Promise((resolve,reject)=>{
        server.once("error",reject);
        server.listen(port,"127.0.0.1",()=>{
            host="127.0.0.1:"+server.address().port;
            resolve();
        });
    }).catch(async error=>{await release();throw error;});
    return {url:"http://"+host,async close(){
        await new Promise(resolve=>server.close(resolve));
        await release();
    }};
}
if(import.meta.main){
    process.umask(0o077);
    const dir=resolve(process.env.TCS_LAB_HOME||join(homedir(),".tcs-company-lab"));
    mkdirSync(dir,{recursive:true,mode:0o700});
    const repo=realpathSync(join(import.meta.dirname,".."))+sep;
    if((realpathSync(dir)+sep).startsWith(repo))throw Error("保存先はリポジトリの外にしてください。");
    try{
        const {TCS_OWNER_PASSWORD:password,TCS_BACKUP_DIR:directory,TCS_BACKUP_PASSWORD:pass}=process.env;
        delete process.env.TCS_OWNER_PASSWORD;
        delete process.env.TCS_BACKUP_PASSWORD;
        const archive=directory!==undefined || pass!==undefined?{directory,password:pass}:undefined;
        const result=await start({file:join(dir,"company.sqlite"),password,archive,
            port:Number(process.env.TCS_PORT??8787)});
        console.log(result.url);
    }catch{
        console.error("検証用の共有領域を開けません。初回のログイン用パスワード（16文字以上）、保存先、自動控えの設定を確認してください。");
        process.exitCode=1;
    }
}
