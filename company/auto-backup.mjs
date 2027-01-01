// Opt-in, single-company archive. Only committed business data crosses this
// boundary. Restart recovery uses SQLite receipts and the .tcs files themselves.
import {createHash,randomUUID} from "node:crypto";
import {constants as fs,realpathSync,statSync} from "node:fs";
import filesystems,{link,open,readdir,unlink} from "node:fs/promises";
import {dirname,isAbsolute,join,sep} from "node:path";
import backup from "../_src/dist/backup.js";
import {checkSeals} from "./seal-check.cjs";

const repo=realpathSync(join(import.meta.dirname,".."));
const checksum=bytes=>createHash("sha256").update(bytes).digest("hex");
const nameOf=({space,rev,last})=>"tcs-"+space+"-r"+rev+"-"+last+".tcs";
const day=24*60*60*1000;
function requireValid(ok,reason="verify"){
    if(!ok)throw Object.assign(Error("自動控えを確認できません。"),{reason});
}
function failure(e){
    if(["ENOSPC","EDQUOT"].includes(e.code))return "capacity";
    if(e.reason)return e.reason;
    return e.code?"storage":"verify";
}

// The destination must already exist. Never recreate a missing mount or put
// files in the source tree. Only this process's temporary file may be removed.
function folder(directory,file){
    requireValid(isAbsolute(directory),"storage");
    const path=realpathSync(directory);
    requireValid(!(path+sep).startsWith(repo+sep) &&
        (file===":memory:" || path!==dirname(realpathSync(file))),"storage");
    const initial=statSync(path);
    function check(){
        const now=statSync(path);
        requireValid(realpathSync(directory)===path && now.isDirectory() && (now.mode&0o077)===0 &&
            now.ino===initial.ino && now.dev===initial.dev,"storage");
    }
    check();
    async function read(name){
        check();
        const f=await open(join(path,name),fs.O_RDONLY|fs.O_NOFOLLOW|fs.O_NONBLOCK);
        try{
            const meta=await f.stat();
            requireValid(meta.isFile() && meta.size<=backup.limit && meta.size>52);
            const bytes=await f.readFile();
            requireValid(bytes.length===meta.size);
            return bytes;
        }finally{await f.close();}
    }
    async function latest(space){
        check();
        let found=null;
        const revisions=new Set();
        const prefix="tcs-"+space+"-r";
        for(const name of await readdir(path)){
            if(!name.startsWith(prefix) || !name.endsWith(".tcs"))continue;
            const m=/^([1-9]\d*)-([0-9a-f-]{36})\.tcs$/.exec(name.slice(prefix.length));
            requireValid(m && Number.isSafeInteger(Number(m[1])),"conflict");
            const rev=Number(m[1]);
            requireValid(!revisions.has(rev),"conflict");
            revisions.add(rev);
            if(!found || rev>found.rev)found={space,rev,last:m[2]};
        }
        return found;
    }
    async function publish(name,bytes,verify){
        check();
        const {bavail,bsize}=await filesystems.statfs(path);
        // Leave room for a full-size head and its rollback journal if the
        // archive and the database share a volume.
        requireValid(bavail*bsize>=bytes.length+2*backup.limit,"capacity");
        const temp="."+randomUUID()+".partial";
        const out=await open(join(path,temp),"wx",0o600);
        try{
            try{await out.writeFile(bytes);await out.sync();}finally{await out.close();}
            const saved=await read(temp);
            requireValid(backup.sameBytes(saved,bytes));
            const result=await verify(saved);
            check();
            // A second writer can win, but cannot replace any existing copy.
            await link(join(path,temp),join(path,name));
            requireValid(backup.sameBytes(await read(name),saved));
            const parent=await open(path,"r");
            try{await parent.sync();}finally{await parent.close();}
            return result;
        }finally{
            check();
            await unlink(join(path,temp));
        }
    }
    return {latest,read,publish};
}

export function automatic(db,file,config){
    if(!config)return {
        status:()=>({phase:"off"}),changed(){},stop(){},retry(){},download:async()=>null
    };
    const {directory,password}=config;
    backup.password(password);
    requireValid(!db.authenticate(password),"password");
    let files;
    try{files=folder(directory,file);}
    catch(e){
        // An unavailable disk must not lock the owner out of the shared data.
        // Retry only the original path, with the same checks, never mkdir.
        if(!["ENOENT","ENODEV","ESTALE","EIO"].includes(e.code))throw e;
    }
    let verified=null,error=null,active=null,timer=null,waiting=false,stopped=false,delay=5000;
    function status(rev=db.info().rev){
        const phase=error?"failed":active?"checking":!rev?"empty":verified?.rev===rev?"ready":"waiting";
        return {phase,rev,error,verified:verified?{rev:verified.rev,createdAt:verified.createdAt}:null};
    }
    async function verify(ref,bytes,head){
        const payload=await backup.unpack(bytes,password);
        try{checkSeals(payload.data);}catch{requireValid(false,"image");}
        requireValid(db.matchesReceipt(ref,payload.data),"conflict");
        if(ref.rev===head.rev){
            requireValid(head.last===ref.last && head.data.workspace.generation===payload.data.workspace.generation &&
                backup.equivalent(head.data,payload.data),"conflict");
        }else backup.protect(payload.data.documents,head.data.documents);
        return {rev:ref.rev,name:nameOf(ref),digest:checksum(bytes),createdAt:payload.createdAt};
    }
    async function run(){
        files??=folder(directory,file);
        const head=db.capture();
        const {space,rev,data}=head;
        const old=await files.latest(space);
        requireValid(!old || old.rev<rev || (old.rev===rev && old.last===head.last),"conflict");
        if(old){
            const bytes=await files.read(nameOf(old));
            // Reopen on restart, on explicit checks and on the daily check.
            // A new head may only extend the already checked file on disk.
            if(old.rev===rev || verified?.name!==nameOf(old) || verified.digest!==checksum(bytes)){
                verified=await verify(old,bytes,head);
            }
            if(old.rev===rev)return;
        }
        if(!rev)return;
        const bytes=await backup.pack(data,password);
        const result=await files.publish(nameOf(head),bytes,saved=>verify(head,saved,head));
        verified=result;
    }
    function schedule(ms){
        if(stopped || active)return;
        clearTimeout(timer);
        timer=setTimeout(start,ms);
        timer.unref();
    }
    function start(){
        // A known fork must stay frozen while the two histories are reviewed.
        // An ordinary retry must never clear this condition, even briefly.
        if(stopped || active || error==="conflict")return active;
        clearTimeout(timer);
        waiting=false;
        error=null;
        active=run().then(()=>{delay=5000;},e=>{error=failure(e);}).finally(()=>{
            active=null;
            if(stopped || error==="conflict")return;
            if(error){
                schedule(delay);
                delay=Math.min(5*60*1000,delay*2);
            }else{
                // Writes may have completed during encryption. Never advance the
                // verified revision past the exact snapshot that was re-read.
                schedule((verified?.rev??0)<db.info().rev?0:day);
            }
        });
        return active;
    }
    function changed(immediate){
        if(active || stopped || error)return;
        if(immediate || !waiting){
            waiting=true;
            schedule(immediate?0:3000);
        }
    }
    async function download({space,rev}){
        const item=verified;
        const matches=()=>item && status().phase==="ready" && item===verified &&
            db.info().space===space && item.rev===rev;
        if(!matches())return null;
        try{
            const bytes=await files.read(item.name);
            requireValid(checksum(bytes)===item.digest);
            return matches()?bytes:null;
        }catch(e){
            error=failure(e);
            schedule(delay);
            return null;
        }
    }
    schedule(0);
    return {status,changed,retry:start,download,async stop(){
        stopped=true;
        clearTimeout(timer);
        await active;
    }};
}
