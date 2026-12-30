"use strict";
// The main app shares the calculation engine, never the trial's store or ledger.
const engine=require("../../labs/billing/_source/worklog");
const period=require("../../labs/billing/_source/period");
const parties=require("./parties.js");
const types=require("./day-types.js");
const id="worklog:days";
const conflict="別の画面で日報か取引先が更新されました。入力を控えてから、日報を開き直してください。";
function check(ok,message="日報の保存内容を確認できません。"){
    if(!ok)throw Error(message);
}
function shape(obj,fields){
    check(obj && typeof obj==="object" && !Array.isArray(obj) &&
        Object.keys(obj).length===fields.length && fields.every(k=>Object.hasOwn(obj,k)));
}
function text(s,max){
    check(typeof s==="string" && s.length<=max && !s.includes("\0"));
}
const base=["schema","id","revision","clientId","workDate","kind","status","planned","siteLabel",
    "memo","address","activity","materials","overtime"];
function verifyTravel(t){
    const fields=["mode","rule","verified","toll","fuel"];
    if(t?.fuel==="yes"){
        fields.push("km","kmPerL","yenPerL","fuelRound","origin","route");
        check(["floor","ceil","nearest",""].includes(t.fuelRound));
    }
    if(t?.toll!=="none")fields.push("tollYen");
    if(t?.toll==="both")fields.push("returnYen");
    shape(t,fields);
    text(t.rule,200);
    check(t.mode==="daily" && t.verified===true,"その日の交通費の条件と実績を確認してください。");
}
function verifyDay(day,version){
    const fields=base.slice();
    check(day && typeof day.kind==="string" && Object.hasOwn(types.labels,day.kind));
    check(day.kind==="supportLabor" || version===3);
    if(types.billable(day)){
        fields.push("quantity","unitRateYen","expenses");
        check(Array.isArray(day.expenses) && !day.expenses.length);
        if(Object.hasOwn(day,"travel")){
            fields.push("travel");
            verifyTravel(day.travel);
        }
        if(Object.hasOwn(day,"distinct")){
            fields.push("distinct");
            check(typeof day.distinct==="string");
        }
    }else{
        check(typeof day.id==="string" && /^[A-Za-z0-9_-]{1,100}$/.test(day.id) &&
            Number.isSafeInteger(day.revision) && day.revision>0 && ["draft","confirmed"].includes(day.status));
        if(day.kind==="subcontract"){
            fields.push("cost");
            shape(day.cost,["vendor","quantity","unit","unitRateYen"]);
            text(day.cost.vendor,120);
        }
    }
    if(Object.hasOwn(day,"omit")){
        fields.push("omit");
        check(day.omit===true);
    }
    shape(day,fields);
    check(typeof day.overtime==="boolean" && typeof day.planned==="boolean" &&
        (!day.planned || day.status==="draft"));
    text(day.siteLabel,120);
    text(day.address,200);
    for(const k of ["activity","materials","memo"])text(day[k],500);
    for(const issue of types.issues(day)){
        if(day.status==="draft" && issue.code==="invalid_rate" && day.unitRateYen==="")continue;
        throw Error(issue.message);
    }
}
function groups(entries){
    const same=new Map();
    for(const e of entries){
        if(!types.billable(e) || e.planned || e.omit)continue;
        const key=e.clientId+":"+e.workDate;
        if(!same.has(key))same.set(key,[]);
        same.get(key).push(e);
    }
    return same;
}
// Follow engine.review's ordering. Any correction or exclusion invalidates
// acknowledgement for the entire affected group, including the old date.
function reconcile(entries,confirmId,validateOnly=false){
    const acknowledged=new Set();
    let matched=false;
    for(const group of groups(entries).values()){
        if(group.length<2)continue;
        const signature=JSON.stringify(group.map(e=>[e.id,e.revision]));
        if(group.some(e=>e.id===confirmId)){
            for(const e of group)e.distinct=signature;
            matched=true;
        }
        if(group.every(e=>e.distinct===signature))for(const e of group)acknowledged.add(e.id);
    }
    if(confirmId!==undefined)check(matched,"同日の記録を確認し直してください。");
    for(const e of entries)if(e.distinct!==undefined && !acknowledged.has(e.id)){
        check(!validateOnly);
        delete e.distinct;
    }
}
function validate(record,book){
    const flags=record?.version===2 || record?.version===3;
    shape(record,["id","version","kind","revision","entries","terms",...(flags?["noTravel","billed"]:[])]);
    check(record.id===id && record.kind==="worklog" && (record.version===1 || flags) &&
        Number.isSafeInteger(record.revision) && record.revision>0 &&
        Array.isArray(record.entries) && Array.isArray(record.terms));
    const clients=new Set(parties.validate(book).clients.map(c=>c.id));
    const linked=x=>check(clients.has(x.clientId),"日報に紐づく取引先を確認できません。");
    const ids=new Set(), known=new Set();
    for(const e of record.entries){
        verifyDay(e,record.version);
        linked(e);
        check(!ids.has(e.id));
        ids.add(e.id);
    }
    if(flags){
        const active=new Map(record.entries.filter(e=>types.billable(e) && !e.planned && !e.omit && e.status==="confirmed").map(e=>[e.id,e]));
        check(Array.isArray(record.noTravel) && Array.isArray(record.billed));
        const clear=new Set(record.noTravel), locked=new Set();
        check(clear.size===record.noTravel.length);
        for(const key of clear)check(active.has(key) && !active.get(key).travel);
        for(const ref of record.billed){
            shape(ref,["id","number"]);
            const e=active.get(ref.id);
            check(e && !locked.has(ref.id) && (e.travel || clear.has(ref.id)) &&
                typeof ref.number==="string" && /^[A-Za-z0-9_-]{1,40}$/.test(ref.number));
            locked.add(ref.id);
        }
    }
    reconcile(record.entries,undefined,true);
    for(const t of record.terms){
        shape(t,["clientId","cutoff","rate"]);
        linked(t);
        check(!known.has(t.clientId));
        known.add(t.clientId);
        check(typeof t.rate==="string" && (t.rate==="" || /^(0|[1-9]\d{0,11})$/.test(t.rate)),
            "基本単価は整数円で入力してください。");
        check(t.cutoff==="" || period.cutoffDay(t.cutoff) && String(period.cutoffDay(t.cutoff))===t.cutoff,
            "締め日は1〜31の日付か「月末」を入力してください。");
    }
    return record;
}
function snapshot(book,record){
    return {book:book===undefined?null:parties.validate(book),
        record:record===undefined?null:validate(record,book)};
}
// Explicit travel/issue operations need v2. New day kinds use the same
// flags in v3. Older editors reject unknown shapes, protecting billing locks.
function enableFlags(record){
    if(record.version===1)Object.assign(record,{version:2,noTravel:[],billed:[]});
    return record;
}
function forReview(record){
    if(!record?.billed?.length)return record?.entries||[];
    const locked=new Map(record.billed.map(r=>[r.id,r.number]));
    return record.entries.map(e=>locked.has(e.id)?{...e,closed:true,invoiceNo:locked.get(e.id)}:e);
}
function unverified(record,lines){
    const ids=new Set(lines.map(l=>l.sourceId));
    const clear=new Set(record?.noTravel);
    return record.entries.filter(e=>types.billable(e) && ids.has(e.id) && !e.travel && !clear.has(e.id));
}
// No general replace command. One transaction can append several dates,
// correct a single record, or confirm a set of distinct same-day jobs.
function apply(current,command){
    let {book,record}=structuredClone(current);
    record??={id,version:1,kind:"worklog",revision:0,entries:[],terms:[]};
    record.revision++;
    const {entries,terms}=record;
    if(command.noTravel!==undefined){
        shape(command,["noTravel"]);
        check(Array.isArray(command.noTravel) && command.noTravel.length);
        enableFlags(record);
        for(const key of command.noTravel){
            check(!record.billed.some(r=>r.id===key));
            record.noTravel.push(key);
        }
    }else if(command.confirmId!==undefined){
        shape(command,["confirmId"]);
        reconcile(entries,command.confirmId);
    }else{
        const {days,editId,newClient,defaults}=structuredClone(command);
        check(Array.isArray(days) && days.length && (editId===null || days.length===1));
        const clientId=days[0].clientId;
        if(newClient!==undefined){
            const clients=book?.clients||[];
            check(typeof newClient==="string" && newClient.trim() && newClient===newClient.trim(),
                "取引先名を入力してください。");
            check(!clients.some(c=>c.formal.trim()===newClient),
                "同じ名前の取引先があります。一覧または設定の非表示一覧を確認してください。");
            book=parties.prepare(book,[...clients,{id:clientId,formal:newClient,label:"",address:"",
                salute:/(御中|様)$/.test(newClient)?"":"御中",archived:false}]);
        }
        check(!record.billed?.some(r=>r.id===editId),"請求済みの日報です。訂正は発行履歴から取消後に行ってください。");
        if(record.noTravel)record.noTravel=record.noTravel.filter(key=>key!==editId);
        const old=entries.find(e=>e.id===editId);
        const kind=days[0].kind;
        if(old && kind!==old.kind)check(command.changeFrom===old.kind,"日報の種類の変更を確認してください。");
        // Preserve old records byte-for-byte until the first explicit new kind.
        if(kind!=="supportLabor")enableFlags(record).version=3;
        const client=book?.clients.find(c=>c.id===clientId);
        check(client && (!client.archived || old?.clientId===clientId),"有効な取引先を選んでください。");
        if(defaults!==undefined){
            check(!client.archived && kind==="supportLabor");
            shape(defaults,["cutoff","rate"]);
            const i=terms.findIndex(t=>t.clientId===clientId);
            const term={clientId,...defaults};
            if(i>=0)terms[i]=term;
            else terms.push(term);
        }
        const dates=new Set();
        for(const e of days){
            check(e.kind===kind && !Object.hasOwn(e,"distinct") && e.clientId===clientId && !dates.has(e.workDate));
            dates.add(e.workDate);
            check(days.length===1 || (!e.travel && !e.omit),
                "交通費と集計対象外の指定は1日ずつ確認してください。");
            check(e.revision===(old?.revision??0)+1 && (editId===null ?
                !entries.some(r=>r.id===e.id) : old && e.id===editId),conflict);
            if(old)entries[entries.indexOf(old)]=e;
            else entries.push(e);
        }
        reconcile(entries);
    }
    validate(record,book);
    if(command.days && types.duplicateCosts(current.record?.entries||[],command.days).length)
        check(command.separateOrder===true,"同じ条件の外注費があります。別の発注か確認してください。");
    return {book,record};
}
module.exports={id,engine,period,enableFlags,forReview,unverified,validate,conflict,snapshot,apply};
