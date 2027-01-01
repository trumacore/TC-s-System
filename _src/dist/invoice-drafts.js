"use strict";
const bridge=require("./estimate-invoice.js");
// Incomplete user input lives outside the issue journal. Never persist a
// computed total or an authorization to issue. Worklog links are evidence
// for a freshness check, not a replacement for reading the closing again.
const {canonical}=require("./storage-validation.js");
const {validSeal}=require("./parties.js");
const review=require("./invoice-check.js");
const edits=require("./invoice-adjustments.js");
const days=require("./days.js");
const prefix="invoice-draft:", kind="invoice-draft";
const stale="日報の明細または宛先が変わりました。締め確認から作り直してください。下書きは残っています。";
const conflict="下書きが別の画面で変更または削除されました。下書き一覧から開き直してください。";
function check(ok){if(!ok)throw Error("請求書の下書きの内容や文字数を確認してください。");}
function keys(obj,names){
    check(obj && typeof obj==="object" && !Array.isArray(obj) && Object.keys(obj).length===names.length &&
        names.every(n=>Object.hasOwn(obj,n)));
}
function strings(obj,limits,other=[]){
    keys(obj,[...Object.keys(limits),...other]);
    for(const [key,max] of Object.entries(limits))
        check(typeof obj[key]==="string" && obj[key].length<=max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(obj[key]));
}
function validate(row){
    const linked=row?.version===2,changed=row?.version===3;
    keys(row,["kind","version","id","revision","modifiedAt","input","sources",...(linked?["estimate"]:[])]);
    if(linked){
        check(row.input?.filter===null);
        bridge.convert(row.estimate);
    }
    check(row.kind===kind && (linked || changed || row.version===1) && typeof row.id==="string" && /^invoice-draft:[\w-]{1,100}$/.test(row.id));
    check(Number.isSafeInteger(row.revision) && row.revision>0 &&
        typeof row.modifiedAt==="string" && new Date(row.modifiedAt).toISOString()===row.modifiedAt);
    keys(row.input,["filter","header","extra",...(changed?["adjustments"]:[])]);
    const {header:a,extra,filter}=row.input;
    strings(a,{number:40,issued:10,due:10,to:240,issuer:500,reg:14,mode:10,bank:500,notes:2000,
        basis:3,rounding:7},["seal"]);
    if(a.seal!=="")validSeal(a.seal);
    check(["ordinary","qualified"].includes(a.mode) && ["","in","out"].includes(a.basis) &&
        ["","nearest","floor","ceil"].includes(a.rounding) && (a.issued==="" || days.engine.isDate(a.issued)) &&
        (a.due==="" || days.engine.isDate(a.due)));
    check(Array.isArray(extra) && Array.isArray(row.sources));
    for(const l of extra){
        strings(l,{date:10,name:160,qty:10,unit:12,price:12,category:7});
        check((l.date==="" || days.engine.isDate(l.date)) && ["normal","reduced"].includes(l.category));
    }
    if(filter===null)check(!row.sources.length);
    else{
        strings(filter,{clientId:100,cutoff:8,month:7});
        check(a.basis==="out" && /^[\w-]+$/.test(filter.clientId) && days.period.suggest(filter.cutoff,filter.month) && row.sources.length);
        for(const l of row.sources){
            strings(l,{id:200,date:10,name:320,qty:30,unit:12,price:20},["revision"]);
            check(l.id && Number.isSafeInteger(l.revision) && l.revision>0 && days.engine.isDate(l.date));
        }
    }
    if(changed){
        check(filter && Array.isArray(row.input.adjustments) && row.input.adjustments.length);
        edits.project(row.sources,row.input.adjustments);
    }
    return row;
}
const sources=linked=>linked?linked.lines.map(({id,date,name,qty,unit,price,sourceRevision:revision})=>
    ({id,date,name,qty,unit,price,revision})):[];
function prepare(prior,id,input,snapshot,ref=null){
    if(prior)validate(prior);
    const linked=input.filter?review.prepare(snapshot,snapshot,input.filter):null;
    if(prior && canonical(prior.estimate??null)!==canonical(ref))throw Error(conflict);
    const row=validate({id:prior?.id??prefix+id,kind,version:ref?2:Object.hasOwn(input,"adjustments")?3:1,
        ...(ref?{estimate:structuredClone(ref)}:{}),revision:(prior?.revision??0)+1,
        modifiedAt:new Date().toISOString(),input:structuredClone(input),sources:sources(linked)});
    if(prior && canonical([prior.sources,prior.input.filter])!==canonical([row.sources,input.filter]))throw Error(stale);
    verify(row,snapshot);
    return row;
}
function verify(row,snapshot){
    validate(row);
    if(row.input.filter===null)return null;
    try{
        const linked=review.prepare(snapshot,snapshot,row.input.filter);
        if(!linked.unverified.length && linked.recipient===row.input.header.to &&
            canonical(row.sources)===canonical(sources(linked)))return linked;
    }catch{/* Keep the stale draft available for inspection or deletion. */}
    throw Error(stale);
}
function same(rows,prior,id){
    const current=rows.find(r=>r.id===id);
    if(prior ? !current || canonical(current)!==canonical(prior) : !!current)throw Error(conflict);
}
module.exports={kind,prefix,conflict,validate,prepare,verify,same};
