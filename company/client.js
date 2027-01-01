"use strict";
// Only bundled by the private server. A normal Pages/file session never runs this module.
const backup=require("../dist/backup.js");
const {canonical}=require("../dist/storage-validation.js");
const invoice=require("../dist/invoices.js");
const estimate=require("../dist/estimate.js");
const same=(a,b)=>canonical(a)===canonical(b);
const changed="共有版に更新があります。発行履歴を確認するため、設定から共有版を開き直してください。";
const conflict="自動控えと共有版の履歴が一致しません。共有先への保存・発行・取消を停止中です。";
const offline="通信を確認できません。発行・取消にはオンラインでの同期が必要です。";
const unknown="処理結果が未確認です。再発行せず、接続後に共有版を開き直して履歴を確認してください。";
const localChange="ほかの画面で未送信データが変わりました。再読み込みしてください。";
async function post(path,value={},binary=false){
    const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),20000);
    try{
        const res=await fetch("/"+path,{method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",
            headers:{"Content-Type":"application/json","X-TCS":"1"},body:JSON.stringify(value),signal:abort.signal});
        if(!res.ok)throw Object.assign(Error(({401:"ログインの有効期限が切れました。再ログインしてください。",
            409:changed,412:"控えの版と保存状態をもう一度確認してください。",413:"共有できる容量を超えています。",422:"共有データの検証に失敗しました。",423:conflict})[res.status]||unknown),
            {status:res.status});
        if(binary){
            const bytes=new Uint8Array(await res.arrayBuffer());
            if(res.headers.get("content-type")!=="application/octet-stream" ||
                bytes.length!==Number(res.headers.get("content-length")) || bytes.length<=52 || bytes.length>backup.limit)
                throw Error("控えの全内容を取得できません。");
            return bytes;
        }
        return await res.json();
    }finally{clearTimeout(timer);}
}
// Never store the owner password, login cookie or queue secret in IndexedDB.
// The same encrypted .tcs format covers a pending snapshot and a preserved branch.
function cache(){
    let db;
    function open(){
        return db??=new Promise((resolve,reject)=>{
            const req=indexedDB.open("tcs-company-pending",1);
            req.onupgradeneeded=()=>req.result.createObjectStore("queue");
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
        });
    }
    return async(mode,fn)=>{
        const connection=await open();
        return new Promise((resolve,reject)=>{
            const tx=connection.transaction("queue",mode,{durability:"strict"}),table=tx.objectStore("queue");
            let result,failure;
            tx.oncomplete=()=>resolve(result);
            tx.onabort=()=>reject(failure||tx.error||Error("未送信データを保管できません。"));
            fn(table,(request,work)=>{
                request.onsuccess=()=>{
                    try{result=work(request.result);}catch(e){failure=e;tx.abort();}
                };
            });
        });
    };
}
// The same application handlers perform stale-source checks and mutate a private
// clone. Only publish the result once the whole change has been acknowledged.
function applyRows(data,start){
    const rows=new Map(structuredClone(data.documents).map(r=>[r.id,r]));
    const store={
        get:id=>({result:rows.get(id)}),
        getAll:range=>({result:[...rows.values()].filter(r=>!range||range.includes(r.id))}),
        put:r=>rows.set(r.id,structuredClone(r)),
        add(r){if(rows.has(r.id))throw Error("書類が既にあります。");this.put(r);},
        delete:id=>rows.delete(id)
    };
    let result;
    start(store,(request,fn)=>{result=fn(request.result);});
    data.documents=[...rows.values()];
    return structuredClone(result);
}
function session(notify){
    const storage=cache();
    let space,key,rev,data,pending,archived=[],stale=false,uncertain=false,warning="",sending=false;
    let copy,copyTimer,copyRequest=0;
    let chain=Promise.resolve();
    const serial=fn=>{
        const next=chain.then(fn);
        chain=next.catch(()=>{});
        return next;
    };
    const password=r=>[key,space,r.base,r.id].join("/");
    async function decode(r){
        const payload=await backup.unpack(r.bytes,password(r));
        await backup.checkImages(payload.data);
        return payload.data;
    }
    function swap(next,archive=false){
        const expected=pending?.id;
        return storage("readwrite",(table,read)=>read(table.get(space),old=>{
            if(old?.id!==expected)throw Error(localChange);
            if(archive && old)table.add(old,space+"/"+old.id);
            if(next)table.put(next,space);
            else table.delete(space);
        }));
    }
    function label(){
        if(uncertain)return unknown;
        if(sending)return "共有版に保存中…";
        if(!data)return "自社用検証版 · 接続中";
        const state=pending?"未送信 · 端末に保管済み":"共有版 第"+rev+"版";
        if(copy?.error==="conflict")return state+" · 共有停止中（設定で確認）";
        return state+(stale?" · 更新あり（設定で確認）":warning?" · "+warning:!navigator.onLine?" · オフライン":
            copy?.phase==="failed"?" · 自動控えを確認":"");
    }
    function displayCopy(){
        const el=document.getElementById("company-backup-state");
        if(!el)return;
        const {phase,error,verified,rev:head}=copy||{};
        const last=verified?"第"+verified.rev+"版（"+new Date(verified.createdAt).toLocaleString("ja-JP")+" 作成）":"なし";
        const failure={capacity:"空き容量が不足しています。",storage:"保存先を確認してください。",image:"印影を確認してください。",
            verify:"パスワードまたはファイルを確認してください。"};
        const message={off:"自動控えは未設定です。",empty:"最初の共有保存を待っています。",
            checking:"共有データと照合中です。",waiting:"第"+head+"版の控えを作成予定です。",
            ready:"照合済み　"+last,failed:error==="conflict"?conflict+" 両方を保管して履歴を照合してください。":
                "自動控えを作成・確認できません。"+(failure[error]||failure.verify)+
                " 自動で再試行します。手動の控えも保管してください。"};
        const ready=phase==="ready" && verified?.rev===head;
        el.textContent=(message[phase]||"控えの状態を取得できません。")+
            (!ready && verified?" 前回の照合　"+last:"")+
            (pending?" この端末の未送信分は含まれません。":
                Number.isSafeInteger(head) && head!==rev?" 共有版を開き直して更新を確認してください。":"");
        el.classList.toggle("warning",phase==="failed" || !phase);
        document.getElementById("company-backup-download").hidden=!ready || pending || stale || uncertain || rev!==head;
        document.getElementById("company-backup-check").hidden=phase==="off" || phase==="empty" || error==="conflict";
    }
    function rememberCopy(info){
        copy=info;
        copyRequest++;
        clearTimeout(copyTimer);
        if(info?.phase==="waiting" || info?.phase==="checking" || (info?.phase==="failed" && info.error!=="conflict"))
            copyTimer=setTimeout(refreshCopy,info.phase==="failed"?10000:1500);
    }
    // A status read does not send the pending branch or delay the next edit.
    // Discard late responses if a newer save or a logout has intervened.
    async function refreshCopy(){
        if(!data || document.hidden || !navigator.onLine)return;
        const request=++copyRequest;
        try{
            const shared=await post("check");
            if(request!==copyRequest || !data)return;
            rememberCopy(shared.space===space?shared.backup:null);
        }catch{if(request!==copyRequest)return;rememberCopy(null);}
        show();
    }
    function show(){
        notify();
        const el=document.getElementById("company-state");
        if(el)el.textContent=label();
        const hold=document.getElementById("company-hold");
        if(hold)hold.hidden=!pending;
        displayCopy();
    }
    async function load(){
        if(data)return;
        const shared=await post("state");
        if(!shared.space || !shared.key || !Number.isSafeInteger(shared.rev))throw Error("共有先を確認できません。");
        space=shared.space;key=shared.key;
        rememberCopy(shared.backup);
        const next=backup.validate(shared.data);
        await backup.checkImages(next);
        const own=await storage("readonly",(table,read)=>read(table.get(space),x=>x));
        archived=await storage("readonly",(table,read)=>read(table.getAllKeys(),keys=>keys.filter(k=>k.startsWith(space+"/"))));
        pending=own;
        const local=own?await decode(own):null;
        if(own && shared.last===own.id && same(next,local)){await swap(null);pending=null;}
        rev=pending?pending.base:shared.rev;
        stale=shared.rev!==rev;
        data=pending?local:next;
        // Startup and foreground events can arrive in either order. Always
        // retry a pending edit on an authenticated, matching head at startup.
        // A stale branch stays local, even if another tab has already resumed.
        if(pending && !stale)await flush();
        show();
    }
    async function send(next,mode,id,base){
        const response=await post("commit",{space,id,base,mode,data:next});
        if(response.space!==space || response.id!==id || response.rev!==base+1 ||
            !Number.isSafeInteger(response.head) || response.head<response.rev)throw Error(unknown);
        rememberCopy(response.backup);
        return response;
    }
    function rejected(error){
        if(error.status===409)stale=true;
        warning=error.status===401?"再ログインが必要":error.status===413 || error.status===422 || error.status===423?
            error.message:"通信を確認してください";
    }
    async function flush(){
        if(!pending || stale || !navigator.onLine)return;
        const item=pending;
        sending=true;show();
        try{
            const reply=await send(data,"edit",item.id,item.base);
            await swap(null);
            pending=null;
            rev=reply.rev;
            stale=reply.head>rev;
            warning="";
        }catch(e){rejected(e);}
        finally{sending=false;show();}
    }
    async function check(){
        if(uncertain)throw Error(unknown);
        if(!navigator.onLine)throw Error(offline);
        try{
            const remote=await post("check");
            rememberCopy(remote.space===space?remote.backup:null);
            if(remote.space!==space || remote.rev!==rev)stale=true;
            if(stale)throw Object.assign(Error(changed),{status:409});
            warning="";
        }catch(e){rejected(e);throw e.status?e:Error(offline);}
        finally{show();}
    }
    async function save(next,mode){
        if(uncertain)throw Error(unknown);
        backup.validate(next);
        backup.protect(data.documents,next.documents);
        const id=crypto.randomUUID();
        if(mode==="edit"){
            const item={id,base:rev};
            item.bytes=await backup.pack(next,password(item));
            await swap(item);
            pending=item;
            data=next;
            show();
            await flush();
            return;
        }
        // An issued original, cancellation or initial import is never queued.
        if(stale)throw Error(changed);
        if(pending)throw Error("未送信の変更があります。設定から同期してください。");
        if(!navigator.onLine)throw Error(offline);
        if(await storage("readonly",(table,read)=>read(table.get(space),r=>!!r)))throw Error(localChange);
        sending=true;show();
        try{
            const reply=await send(next,mode,id,rev);
            rev=reply.rev;
            stale=reply.head>rev;
            data=next;
            warning="";
        }catch(e){
            rejected(e);
            if(!e.status || e.status>=500){uncertain=true;throw Error(unknown);}
            throw e;
        }finally{sending=false;show();}
    }
    const core={
        read:async()=>structuredClone(data.workspace),
        async compareAndSwap(expected,next){
            if(data.workspace.generation!==expected)return false;
            await save({workspace:structuredClone(next),documents:data.documents},"edit");
            return true;
        }
    };
    function transaction(mode,start){
        return serial(async()=>{
            await load();
            const next={workspace:data.workspace,documents:data.documents};
            const result=applyRows(next,start);
            if(mode==="readwrite"){
                const old=new Map(data.documents.map(r=>[r.id,r]));
                const journal=next.documents.find(r=>r.id===invoice.id);
                const issue=next.documents.some(r=>r.kind===estimate.kind && r.status==="issued" && !same(r,old.get(r.id)));
                const action=!same(old.get(invoice.id),journal)?"invoice":issue?"estimate":"edit";
                await save(next,action);
            }
            return result;
        });
    }
    async function sync(){
        if(!data || uncertain)return;
        if(pending)await flush();
        if(!pending || !navigator.onLine)await check();
        show();
    }
    const checkSoon=()=>serial(sync).catch(()=>{});
    window.addEventListener("online",checkSoon);
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkSoon();});
    window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
    const channel=typeof BroadcastChannel==="function"?new BroadcastChannel("tcs-private-access"):null;
    function exit(){
        clearTimeout(copyTimer);
        copyRequest++;
        data=key=null;
        document.body.replaceChildren();
        location.replace("/");
    }
    if(channel)channel.onmessage=event=>{if(event.data==="logout")exit();};
    function settings(){
        return '<section class="panel" id="company-panel"><h3>自社用・同期の検証</h3>'+
            '<p class="note" id="company-endpoint" style="overflow-wrap:anywhere"></p>'+
            '<p class="note" id="company-state" role="status">'+label()+'</p>'+
            '<p class="note">架空データ専用。端末を替える前に同期を確認してください。発行・取消には通信が必要です。</p>'+
            '<div class="actions"><button class="primary" id="company-sync">同期を確認</button>'+
            '<button id="company-reload">共有版を開き直す</button></div>'+
            '<button id="company-hold" '+(pending?"":"hidden")+'>未送信分を別に保管し、共有版へ戻る</button>'+
            archived.map((_,i)=>'<div class="actions"><button data-archive="'+i+'">別保管した変更 '+(i+1)+' を控えにする</button></div>').join("")+
            '<div class="actions"><button id="company-logout">ログアウト</button></div>'+
            '<h3>自動バックアップ</h3><p class="note" id="company-backup-state" role="status"></p>'+
            '<p class="note">共有版に保存した内容が対象です。サーバー内の控えは、別の場所にも保管してください。</p>'+
            '<div class="actions"><button id="company-backup-check">控えを再確認</button>'+
            '<button id="company-backup-download" hidden>照合済みの控えをダウンロード</button></div></section>';
    }
    function bind(exportCopy,download){
        const root=document.getElementById("company-panel");
        root.querySelector("#company-endpoint").textContent=location.origin+"　共有先 "+space.slice(0,8);
        displayCopy();
        if(copy?.phase!=="off")refreshCopy();
        root.onclick=event=>{
            event.stopPropagation();
            const b=event.target.closest("button");
            if(!b || b.disabled)return;
            b.disabled=true;
            serial(async()=>{
                if(b.id==="company-sync")await sync();
                if(b.id==="company-backup-check"){
                    rememberCopy(await post("backup-check"));
                    show();
                }
                if(b.id==="company-backup-download"){
                    const bytes=await post("backup-file",{space,rev},true);
                    download(bytes,"tcs-r"+rev,"application/octet-stream","tcs");
                }
                if(b.id==="company-reload" && confirm("未保存の入力を閉じ、保存内容を再確認しますか？ 未送信分があるときは端末の内容を先に開きます。"))location.reload();
                if(b.id==="company-hold" && pending && confirm("未送信の内容はこの端末に別保管します。共有版へ自動で統合しません。続けますか？")){
                    await swap(null,true);location.reload();
                }
                if(b.id==="company-logout" && confirm("ログアウトしますか？ 未送信分はこの端末に残ります。")){
                    try{await post("logout");}catch(e){if(e.status!==401)throw e;}
                    channel?.postMessage("logout");exit();
                }
                if(b.dataset.archive!==undefined){
                    const id=archived[Number(b.dataset.archive)];
                    const row=await storage("readonly",(table,read)=>read(table.get(id),x=>x));
                    exportCopy(await decode(row));
                }
            }).catch(e=>{
                if(b.id.startsWith("company-backup-"))refreshCopy();
                alert(e.message);
            }).finally(()=>{b.disabled=false;});
        };
    }
    return {settings,bind,transaction,label,get pending(){return !!pending;},get changed(){return true;},
        get canSeed(){return rev===0 && !pending && !stale;},
        ensureCurrent:()=>serial(check),
        run:fn=>serial(async()=>{await load();return fn(core);}),
        capture:workspace=>serial(async()=>{
            if(!same(data.workspace,workspace))throw Error(localChange);
            return structuredClone(data);
        }),
        restore:(before,incoming)=>serial(async()=>{
            if(rev!==0 || !same(data,before))throw Error("初回の空の共有領域だけに取り込めます。");
            const next=structuredClone(incoming);
            await backup.checkImages(next);
            await save(next,"seed");
            return structuredClone(next.workspace);
        })};
}
module.exports={session};
