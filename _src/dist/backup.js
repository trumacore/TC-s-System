"use strict";
const bridge=require("./estimate-invoice.js");
// File encryption and document validation are independent of IndexedDB.
const {validateWorkspace,canonical}=require("./storage-validation.js");
const estimate=require("./estimate.js");
const drafts=require("./invoice-drafts.js");
const invoices=require("./invoices.js");
const days=require("./days.js");
const types=require("./day-types.js");
const parties=require("./parties.js");
const format="tcs-workspace-and-output";
const encoder=new TextEncoder();
const magic=encoder.encode("TCSB0001");
const limit=64*1024*1024;
const invalid="データの形式・版・履歴・金額を確認できません。";
const sizeError="一括ファイルの上限は64 MBです。";
function check(ok,message=invalid){if(!ok)throw Error(message);}
function keys(obj,list){
    check(obj && typeof obj==="object" && !Array.isArray(obj) &&
        Object.keys(obj).length===list.length && list.every(k=>Object.hasOwn(obj,k)));
}
function validate(data){
    keys(data,["workspace","documents"]);
    validateWorkspace(data.workspace);
    check(Array.isArray(data.documents));
    const ids=new Set(), numbers=new Set();
    for(const row of data.documents){
        check(row && !ids.has(row.id));
        ids.add(row.id);
        if(row.id===estimate.defaultsId)estimate.validateDefaults(row);
        else if(row.kind===drafts.kind)drafts.validate(row);
        else if(row.id===parties.id)parties.validate(row);
        else if(row.id===days.id || row.id===invoices.id)continue;
        else{
            estimate.validate(row);
            if(row.status==="issued"){
                check(!numbers.has(row.issuedKey),"発行済みの見積番号が重複しています。");
                numbers.add(row.issuedKey);
            }
        }
    }
    const get=id=>data.documents.find(row=>row.id===id);
    const ledger=invoices.validate(get(invoices.id),days.snapshot(get(parties.id),get(days.id)));
    const history=invoices.history(ledger);
    const pending=data.documents.filter(r=>r.kind===drafts.kind && r.estimate);
    for(const {doc} of history)if(doc.estimate)bridge.restored(doc.estimate,get(doc.estimate.id));
    for(const row of pending){
        bridge.restored(row.estimate,get(row.estimate.id));
        bridge.available(row.estimate,history,pending,row.id);
    }
    return data;
}
// Use the oldest payload version supporting every stored record.
const versionOf=data=>data.documents.some(r=>r.id===invoices.id && r.version===4)
    ?9:data.documents.some(r=>(r.id===estimate.defaultsId && r.version===4) ||
    ((r.id===invoices.id || r.kind===drafts.kind) && r.version===3))
    ?8:data.documents.some(r=>r.id===days.id && r.version===3)
    ?7:data.documents.some(r=>(r.kind===drafts.kind || r.id===invoices.id) && r.version===2)
    ?6:data.documents.some(r=>r.kind===drafts.kind)
    ?5:data.documents.some(r=>r.id===estimate.defaultsId && r.version===3)
    ?4:data.documents.some(r=>r.id===invoices.id || r.id===days.id && r.version===2)
    ?3:data.documents.some(r=>r.id===days.id)?2:1;
function sameBytes(a,b){
    return a instanceof Uint8Array && b instanceof Uint8Array && a.length===b.length &&
        a.every((v,i)=>v===b[i]);
}
function password(value){
    check(typeof value==="string" && value.length<=256 && [...value.trim()].length>=12 &&
        new TextDecoder().decode(encoder.encode(value))===value,
        "パスワードは前後の空白を除いて12文字以上、全体で256文字以内にしてください。");
}
async function key(pass,salt,usage){
    const raw=await crypto.subtle.importKey("raw",encoder.encode(pass),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},raw,
        {name:"AES-GCM",length:256},false,[usage]);
}
// Header is authenticated too. Never take a cost parameter from a file.
function params(header){
    return {name:"AES-GCM",iv:header.subarray(24),additionalData:header,tagLength:128};
}
async function pack(data,pass){
    password(pass);
    validate(data);
    const payload={format,version:versionOf(data),createdAt:new Date().toISOString(),data};
    const json=JSON.stringify(payload);
    // Do not silently drop internal fields when serializing a local record.
    check(canonical(JSON.parse(json).data)===canonical(data));
    const clear=encoder.encode(json);
    check(clear.length+52<=limit,sizeError);
    const header=new Uint8Array(36);
    header.set(magic);
    crypto.getRandomValues(header.subarray(8));
    const cipher=new Uint8Array(await crypto.subtle.encrypt(params(header),
        await key(pass,header.subarray(8,24),"encrypt"),clear));
    const file=new Uint8Array(header.length+cipher.length);
    file.set(header);file.set(cipher,header.length);
    return file;
}
async function unpack(bytes,pass){
    check(bytes instanceof Uint8Array && bytes.length>52 &&
        sameBytes(bytes.subarray(0,8),magic),"TCSの一括バックアップ（.tcs）を選んでください。");
    check(bytes.length<=limit,sizeError);
    password(pass);
    const header=bytes.slice(0,36),body=bytes.slice(36);
    let clear;
    try{
        clear=await crypto.subtle.decrypt(params(header),await key(pass,header.subarray(8,24),"decrypt"),body);
    }catch{throw Error("パスワードが一致しないか、ファイルが破損しています。");}
    try{
        const json=new TextDecoder("utf-8",{fatal:true}).decode(clear);
        const payload=JSON.parse(json);
        keys(payload,["format","version","createdAt","data"]);
        check(payload.format===format && payload.version===versionOf(payload.data) && JSON.stringify(payload)===json);
        check(new Date(payload.createdAt).toISOString()===payload.createdAt);
        validate(payload.data);
        return payload;
    }catch{throw Error(invalid);}
}
async function checkImages(data){
    const seen=new Set();
    const seals=data.documents.flatMap(row=>row.id===invoices.id?
        row.events.map(event=>event.doc?.header.seal):[row.seal || row.inputs?.seal || row.input?.header.seal]);
    for(const seal of seals){
        if(!seal || seen.has(seal))continue;
        seen.add(seal);
        try{
            const img=new Image();
            img.src=seal;
            await img.decode();
            check(img.naturalWidth && img.naturalHeight && Math.max(img.naturalWidth,img.naturalHeight)<=320);
        }catch{throw Error("印影を表示できません。保存内容を確認してください。");}
    }
}
function groups(data){
    const w=data.workspace, docs=data.documents;
    const issuer=docs.find(r=>r.id===estimate.defaultsId);
    const entries=docs.find(r=>r.id===parties.id)?.clients||[];
    const log=docs.find(r=>r.id===days.id);
    const ledger=docs.find(r=>r.id===invoices.id);
    const names=new Map(entries.map(c=>[c.id,c.formal]));
    const group=(label,values,id,display)=>({label,items:new Map(values.map(v=>[id(v),{value:v,name:display(v)}]))});
    const project=(label,values)=>group(label,values,r=>r.current.project.id,r=>r.current.project.name);
    const doc=(status,label)=>group(label,docs.filter(r=>r.status===status),
        r=>r.issuedKey||r.id,r=>r.inputs.number || r.inputs.projectName || "番号なし");
    return [
        project("現場",w.projects),project("削除済み現場",w.deletedProjects||[]),
        group("現場マスター",w.masters,r=>r.id,r=>r.name),
        doc("draft","見積下書き"),doc("issued","発行原本"),
        group("自社情報",issuer && (issuer.issuer || issuer.validity)?[{issuer:issuer.issuer,validity:issuer.validity,reg:issuer.reg||"",bank:issuer.bank||""}]:[],
            ()=>"self",()=>"自社情報"),
        group("登録印影",issuer?.seal?[issuer.seal]:[],()=>"seal",()=>"印影"),
        group("取引先（非表示含む）",entries,r=>r.id,r=>r.formal),
        group("日報（予定・下書き含む）",log?.entries||[],r=>r.id,
            r=>r.workDate+" "+names.get(r.clientId)+" "+r.siteLabel+
                (r.kind==="supportLabor"?"":" "+types.labels[r.kind])),
        group("日報の基本単価・締め日",log?.terms||[],r=>r.clientId,r=>names.get(r.clientId)),
        group("交通費なし確認",log?.noTravel||[],key=>key,key=>{
            const e=log.entries.find(e=>e.id===key);
            return e.workDate+" "+names.get(e.clientId);
        }),
        group("請求下書き",docs.filter(r=>r.kind===drafts.kind),r=>r.id,r=>r.input.header.number || "番号なし"),
        group("請求原本・取消履歴",ledger?invoices.history(ledger):[],r=>r.doc.header.number.toUpperCase(),
            r=>r.doc.header.number+(r.voided?"（取消済み）":""))
    ];
}
function diff(before,after){
    const old=groups(before);
    return groups(after).map(({label,items},i)=>{
        const previous=old[i].items;
        const added=[],changed=[],removed=[];
        for(const [id,item] of items){
            if(!previous.has(id))added.push(item.name);
            else if(canonical(item.value)!==canonical(previous.get(id).value)){
                const oldName=previous.get(id).name;
                changed.push(oldName===item.name ? item.name : oldName+" → "+item.name);
            }
        }
        for(const [id,item] of previous)if(!items.has(id))removed.push(item.name);
        return {label,before:previous.size,after:items.size,added,changed,removed};
    });
}
// Both inputs are validated document snapshots. Match by persistent identity,
// never by customer, work description or price. A reused number explains a
// conflict but does not establish that the original has survived.
const estimateFields={
    number:"見積番号",recipient:"宛先",date:"日付",projectName:"工事名",lines:"明細",
    issuer:"自社情報",validity:"有効期限",notes:"備考",seal:"印影",priceBasis:"税込・税抜",
    taxRounding:"税の端数処理",lineRounding:"明細の端数処理",sourceRevision:"転記元の版"
};
function inspectRestore(before,after){
    invoices.protect(before,after);
    const issued=r=>r.kind===estimate.kind && r.status==="issued";
    const originals=before.filter(issued),incoming=after.filter(issued);
    const ids=new Set(originals.map(r=>r.id));
    const byId=new Map(after.filter(r=>r.kind===estimate.kind).map(r=>[r.id,r]));
    const byNumber=new Map(incoming.filter(r=>!ids.has(r.id)).map(r=>[r.issuedKey,r]));
    const matched=new Set(),changes=[];
    const amount=r=>BigInt(r?.original?.summary.gross??0);
    const sum=rows=>rows.reduce((total,r)=>total+amount(r),0n);
    function describe(row){
        if(!row)return null;
        const {number,recipient,date,projectName}=row.inputs;
        return {number,recipient,date,projectName,gross:issued(row)?String(amount(row)):null};
    }
    function record(a,b,reason,fields=[]){
        changes.push({from:describe(a),to:describe(b),reason,fields,delta:String(amount(b)-amount(a))});
    }
    for(const a of originals){
        const b=byId.get(a.id) || byNumber.get(a.issuedKey);
        if(!b){record(a,null,"原本の欠落");continue;}
        if(!issued(b)){record(a,b,"下書きに戻る");continue;}
        matched.add(b.id);
        if(canonical(a)===canonical(b))continue;
        const fields=Object.keys(estimateFields).filter(k=>canonical(a.inputs[k])!==canonical(b.inputs[k]))
            .map(k=>estimateFields[k]);
        if(a.id!==b.id)record(a,b,"同じ番号の別の見積",fields);
        else record(a,b,"原本の変更",fields.length?fields:["版・保存情報"]);
    }
    const blocked=changes.length>0;
    for(const b of incoming)if(!matched.has(b.id))record(null,b,"追加");
    const from=sum(originals),to=sum(incoming);
    return {from:String(from),to:String(to),delta:String(to-from),changes,blocked};
}
// Called again in recovery.session().restore before committing a fresh copy.
function protect(before,after){
    check(!inspectRestore(before,after).blocked,"発行済みの見積が変わるか失われるため、復元できません。");
}
// The preview compares validated snapshots only. An absent or unpriced row is
// not a zero-yen order. Only actual, included expenses contribute to the delta.
function costDiff(before,after){
    function costs(data){
        const log=data.documents.find(r=>r.id===days.id);
        const names=new Map((data.documents.find(r=>r.id===parties.id)?.clients||[]).map(c=>[c.id,c.formal]));
        const rows=new Map();
        let total=0n;
        for(const day of log?.entries||[]){
            if(day.kind!=="subcontract")continue;
            const amount=types.costAmount(day.cost).yen??null;
            const counted=types.countedCost(day);
            if(counted)total+=BigInt(amount);
            rows.set(day.id,{date:day.workDate,client:names.get(day.clientId),site:day.siteLabel,cost:day.cost,
                state:counted?"実績":day.omit?"対象外":day.planned?"予定":"下書き",amount,counted});
        }
        return {revision:log?.revision||0,rows,total};
    }
    const a=costs(before),b=costs(after),changes=[];
    const contribution=row=>row?.counted?BigInt(row.amount):0n;
    for(const id of new Set([...a.rows.keys(),...b.rows.keys()])){
        const from=a.rows.get(id)??null,to=b.rows.get(id)??null;
        if(canonical(from)!==canonical(to))changes.push({from,to,delta:String(contribution(to)-contribution(from))});
    }
    return {from:String(a.total),to:String(b.total),delta:String(b.total-a.total),changes,
        revisionBefore:a.revision,revisionAfter:b.revision};
}
// A project's generation belongs to the receiving device. Restoring a file
// already present there must not offer another destructive replacement.
function equivalent(a,b){
    const records=data=>({workspace:{...data.workspace,generation:0},documents:data.documents});
    return canonical(records(a))===canonical(records(b));
}
function summary(data){
    return groups(data).map(({label,items})=>[label,items.size]);
}
module.exports={protect,inspectRestore,validate,pack,unpack,checkImages,sameBytes,password,limit,diff,costDiff,equivalent,summary};
