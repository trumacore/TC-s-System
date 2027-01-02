"use strict";
const bridge=require("./estimate-invoice.js");
// Native issuance owns the journal. Only the pure, exact tax calculator is
// shared with the trial. No trial ID, register, or test issuer is accepted.
const engine=require("../../labs/billing/_source/invoice");
const adapter=require("../../labs/billing/_source/adapter");
const review=require("./invoice-check.js");
const edits=require("./invoice-adjustments.js");
const overlap=require("./invoice-overlap.js");
const days=require("./days.js");
const types=require("./day-types.js");
const {validSeal}=require("./parties.js");
const {canonical}=require("./storage-validation.js");
const id="invoices:ledger";
const stale="請求書・取引先・日報が更新されました。発行履歴と締めを再確認してください。";
const problem="請求原本と台帳・日報の整合性を確認できません。";
const same=(a,b)=>canonical(a)===canonical(b);
const key=n=>n.toUpperCase();
const ids=doc=>new Set(doc.lines.filter(l=>l.sourceType==="worklog").map(l=>l.sourceId));
function check(ok,message=problem,field,lineIndex){
    if(ok)return;
    const error=Error(message);
    if(field)Object.assign(error,{field,lineIndex});
    throw error;
}
function fields(x,names){
    check(x && typeof x==="object" && !Array.isArray(x) && Object.keys(x).length===names.length &&
        names.every(n=>Object.hasOwn(x,n)));
}
function text(x,max,required=false){
    return typeof x==="string" && (!required || !!x.trim()) && x.length<=max &&
        !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(x);
}
function header(h){
    fields(h,["number","issued","due","to","issuer","reg","mode","bank","notes","seal","basis","rounding"]);
    check(text(h.number,40,true) && /^[A-Za-z0-9_-]+$/.test(h.number),
        "請求番号は半角英数字・ハイフン・下線で40文字以内にしてください。","number");
    check(days.engine.isDate(h.issued),"発行日を確認してください。","issued");
    check(h.due==="" || days.engine.isDate(h.due) && h.due>=h.issued,
        "支払期限は発行日以降の日付を入力してください。","due");
    check(text(h.to,240,true),"宛先を入力してください。","to");
    check(text(h.issuer,500,true),"自社名を入力してください。","issuer");
    check(h.mode==="ordinary" && h.reg==="" || h.mode==="qualified" && typeof h.reg==="string" &&
        /^T[0-9]{13}$/.test(h.reg) && h.reg!==engine.sampleReg,"登録番号を T と数字13桁で入力してください。","reg");
    check(text(h.bank,500) && text(h.notes,2000),"振込先と備考の文字数を確認してください。");
    if(h.seal!=="")validSeal(h.seal);
    check(["in","out"].includes(h.basis),"単価の税区分を選んでください。","basis");
    check(["floor","nearest","ceil"].includes(h.rounding),"消費税の端数処理を選んでください。","rounding");
}
function manual(rows,offset=0){
    check(Array.isArray(rows));
    return rows.map((l,i)=>{
        fields(l,["date","name","qty","unit","price","category"]);
        const index=offset+i,prefix=(index+1)+"行目・";
        check(text(l.name,160,true),prefix+"品目を入力してください。","name",index);
        check(text(l.unit,12),prefix+"単位を確認してください。","unit",index);
        check(text(l.category,10,true),prefix+"税率を選んでください。","category",index);
        return {...l,id:"manual-"+(i+1),rate:engine.rates[l.category],sourceType:"manual"};
    });
}
function calculate(h,lines){
    // Blank manual units stay blank in the original and in every export.
    const input=lines.map(l=>l.unit===""?{...l,unit:"—"}:l);
    input.forEach((l,i)=>check(typeof l.date==="string" && l.date>="2023-10-01",
        (i+1)+"行目・取引日は2023年10月1日以降を入力してください。","date",i));
    const result=engine.calculate({schema:engine.schema,rounding:h.rounding,basis:h.basis,lines:input});
    for(const [i,l] of lines.entries())if(l.unit==="")result.lines[i].unit="";
    return result;
}
function amounts(h,extra,linked=[]){
    return calculate(h,[...linked,...manual(extra,linked.length)]);
}
function scope(f){
    fields(f,["clientId","cutoff","month"]);
    const range=days.period.suggest(f.cutoff,f.month);
    check(range && typeof f.clientId==="string" && typeof f.month==="string" && typeof f.cutoff==="string");
    return {clientId:f.clientId,...range};
}
function origin(ref,header,extra,filter){
    if(ref===null)return {version:1};
    check(filter===null);
    return {version:2,estimate:ref,edited:bridge.changed(ref,header,extra)};
}
function adjusted(h,filter,extra,originalLines,adjustments){
    check(filter && h.basis==="out" && Array.isArray(adjustments) && adjustments.length>0);
    const range=scope(filter);
    const linked=edits.project(originalLines,adjustments).filter(Boolean);
    check(linked.length,"日報の明細を1行以上残してください。手入力だけの場合は新規請求書から作成できます。");
    linked.forEach((l,i)=>check(l.date>=range.start && l.date<=range.end,
        (i+1)+"行目・日報の取引日は締め期間内で入力してください。","date",i));
    return {version:3,header:h,filter,originalLines,adjustments,...amounts(h,extra,linked)};
}
function compose(snapshot,input,ref=null){
    const changed=Object.hasOwn(input,"adjustments");
    fields(input,["header","filter","extra",...(changed?["adjustments"]:[])]);
    if(changed)check(input.filter && ref===null);
    const {header:h,filter}=input;
    header(h);
    const linked=[];
    if(filter!==null){
        scope(filter);
        check(h.basis==="out","日報からの請求は税別で計算します。");
        const source=review.calculate(snapshot,snapshot,filter,"normal",h.rounding);
        check(!source.unverified.length,"交通費が未確認です。日報の締め確認で「なし」または実額を確認してください。");
        check(h.to===source.recipient,"日報の取引先と宛先が一致しません。");
        if(changed)return structuredClone(adjusted(h,filter,input.extra,source.lines,input.adjustments));
        linked.push(...source.lines);
    }
    return structuredClone({...origin(ref,h,input.extra,filter),header:h,filter,...amounts(h,input.extra,linked)});
}
// Verification does not re-read today's master or include new work in an old
// period. Replay exactly the locked days, including all travel components.
function verify(doc){
    const {header:h,filter,lines}=doc;
    header(h);
    check(Array.isArray(lines));
    const linked=doc.version===3?doc.originalLines:lines.filter(l=>l.sourceType==="worklog");
    if(filter===null)check(!linked.length);
    else{
        const range=scope(filter);
        check(linked.length && h.basis==="out");
        for(const l of linked)check(text(l.sourceId,128,true) && l.id.startsWith(l.sourceId+":") &&
            Number.isSafeInteger(l.sourceRevision) && l.sourceRevision>0 &&
            l.date>=range.start && l.date<=range.end && text(l.unit,12,true));
    }
    const extra=lines.filter(l=>l.sourceType==="manual").map(({date,name,qty,unit,price,category})=>
        ({date,name,qty,unit,price,category}));
    if(doc.version===3){
        check(h.bank.trim());
        check(linked.every(l=>l.sourceType==="worklog" && (l.id===l.sourceId+":labor" ||
            ["fuel","toll","return"].some(k=>l.id===l.sourceId+":travel:"+k))));
        check(same(linked,calculate(h,linked).lines));
        check(same(doc,adjusted(h,filter,extra,linked,doc.adjustments)));
    }else check(same(doc,{...origin(doc.version===2?doc.estimate:null,h,extra,filter),header:h,filter,...calculate(h,[...linked,...manual(extra)])}));
}
function verifyLinks(doc,record){
    const selected=ids(doc);
    if(!selected.size)return;
    const entries=record?.entries.filter(e=>selected.has(e.id));
    // Fully omitted days remain unbilled. Even a single retained component
    // locks its day and verifies all original lines.
    const original=doc.version===3 ? doc.originalLines.filter(l=>selected.has(l.sourceId)) :
        doc.lines.filter(l=>l.sourceType==="worklog");
    check(entries?.length===selected.size && !days.unverified(record,original).length);
    const raw=types.replay(entries,scope(doc.filter));
    const expected=adapter.rows(raw).map(l=>({...l,category:"normal",rate:"10"}));
    check(same(calculate(doc.header,expected).lines,original));
}
function blank(){return {id,kind:"invoice-ledger",version:1,events:[]};}
const eventVersion=e=>Object.hasOwn(e,"separate")?4:e.doc?.version??1;
function history(ledger){
    const found=new Map(),active=new Set();
    const timeline=ledger.version===4?overlap.timeline():null;
    if(timeline)check(Number.isSafeInteger(ledger.reviewFrom) && ledger.reviewFrom>=0 &&
        ledger.events[ledger.reviewFrom]?.type==="issue" && Object.hasOwn(ledger.events[ledger.reviewFrom],"separate"));
    for(const [index,event] of ledger.events.entries()){
        check(typeof event.at==="string" && new Date(event.at).toISOString()===event.at);
        if(event.type==="issue"){
            const reviewed=Object.hasOwn(event,"separate");
            fields(event,reviewed?["type","at","doc","separate"]:["type","at","doc"]);
            verify(event.doc);
            const ref=event.doc.estimate;
            if(ref){
                check(!active.has(ref.id),"この見積は請求済みです。発行履歴を確認してください。");
                active.add(ref.id);
            }
            const number=key(event.doc.header.number);
            check(!found.has(number),"この請求番号は使用済みです。取消後も再利用できません。");
            // Only the prefix before the first review may have unrecorded
            // legacy overlaps. Later voids must not invalidate earlier checks.
            if(timeline && index>=ledger.reviewFrom){
                const decision=reviewed?event.separate:null;
                if(reviewed)fields(decision,["reason","within","numbers"]);
                const candidates=timeline.findPrior(event.doc);
                check(same(decision,overlap.confirmation(candidates,reviewed?decision.reason:null)));
            }else check(!reviewed);
            const item={at:event.at,doc:event.doc,voided:null,...(reviewed?{separate:event.separate}:{})};
            found.set(number,item);
            timeline?.remember(item);
        }else{
            fields(event,["type","at","number","reason"]);
            const item=found.get(key(event.number));
            check(event.type==="void" && item && !item.voided && item.doc.header.number===event.number);
            check(text(event.reason,300,true),"取消理由を入力してください。");
            if(item.doc.estimate)active.delete(item.doc.estimate.id);
            item.voided=event;
        }
    }
    return [...found.values()].reverse();
}
function validate(ledger,snapshot){
    if(ledger===undefined){
        check(!snapshot.record?.billed?.length);
        return blank();
    }
    fields(ledger,["id","kind","version","events",...(ledger.version===4?["reviewFrom"]:[])]);
    check(ledger.id===id && ledger.kind==="invoice-ledger" &&
        Array.isArray(ledger.events) && ledger.events.length &&
        ledger.version===ledger.events.reduce((v,e)=>Math.max(v,eventVersion(e)),1));
    const expected=new Map();
    for(const item of history(ledger)){
        if(item.voided)continue;
        verifyLinks(item.doc,snapshot.record);
        for(const source of ids(item.doc)){
            check(!expected.has(source),"請求済みの日報が含まれています。");
            expected.set(source,item.doc.header.number);
        }
    }
    const locks=snapshot.record?.billed||[];
    check(locks.length===expected.size && locks.every(r=>expected.get(r.id)===r.number));
    return ledger;
}
function append(snapshot,ledger,event){
    const next={...ledger,events:[...ledger.events,structuredClone(event)]};
    if(event.separate && ledger.version<4)next.reviewFrom=ledger.events.length;
    if(event.doc)next.version=Math.max(ledger.version,eventVersion(event));
    const issue=event.type==="issue";
    const doc=issue?event.doc:history(ledger).find(i=>!i.voided && i.doc.header.number===event.number)?.doc;
    check(doc,stale);
    const selected=ids(doc);
    let record=snapshot.record;
    if(selected.size){
        record=days.enableFlags(structuredClone(record));
        record.revision++;
        if(issue)for(const id of selected)record.billed.push({id,number:doc.header.number});
        else record.billed=record.billed.filter(r=>r.number!==event.number);
        days.validate(record,snapshot.book);
    }
    validate(next,{...snapshot,record});
    return {ledger:next,record};
}
function issue(snapshot,ledger,input,preview,at,ref=null,reason=null){
    const doc=compose(snapshot,input,ref);
    check(doc.header.bank.trim(),"振込先を入力してください。設定の自社情報に登録すると次回から自動入力できます。");
    check(same(doc,preview),stale);
    const rows=history(ledger);
    if(ref)bridge.available(ref,rows);
    check(!rows.some(r=>key(r.doc.header.number)===key(doc.header.number)),"この請求番号は使用済みです。取消後も再利用できません。");
    const separate=overlap.confirmation(overlap.find(doc,rows),reason);
    return append(snapshot,ledger,{type:"issue",at,doc,...(separate?{separate}:{})});
}
function cancel(snapshot,ledger,number,reason,at){
    return append(snapshot,ledger,{type:"void",at,number,reason});
}
// A backup may extend this device's history. It must never rewind a number,
// erase a cancellation, or silently replace an original from a different device.
function protect(before,after){
    const events=rows=>rows.find(r=>r.id===id)?.events||[];
    const old=events(before),incoming=events(after);
    check(same(old,incoming.slice(0,old.length)),
        "現在の請求履歴と異なるか、古いバックアップです。請求原本や取消記録を上書きできません。");
}
module.exports={id,stale,amounts,compose,validate,history,issue,cancel,protect};
