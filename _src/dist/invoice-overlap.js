"use strict";
// Advisory comparison of verified invoice snapshots. Identity, source locks
// and cancellations are enforced separately by the journal. Never read costs,
// the current directory, drafts or omitted Worklog rows to infer a charge.
const reasons=Object.freeze({separate:"別の請求",site:"別現場",work:"別作業",extra:"追加工事",split:"分割請求"});
const clean=s=>s.normalize("NFKC").toLowerCase().replace(/\s+/gu,"");
const recipient=doc=>clean(doc.header.to.trim().split(/[\r\n]/)[0]).replace(/(.)(御中|様)$/u,"$1");
const sorted=values=>[...values].sort((a,b)=>a-b);
function add(map,key,row){
    if(!map.has(key))map.set(key,new Set());
    map.get(key).add(row);
}
function rowKeys(doc){
    const original=new Map(doc.originalLines?.map(l=>[l.id,l]));
    const project=doc.estimate && clean(doc.estimate.inputs.projectName);
    const keys=new Map(),daily=new Map(),repeated=new Map();
    doc.lines.forEach((line,i)=>{
        const n=i+1,{date,name,amount,sourceType}=line;
        const item=(day,value)=>add(keys,"品目/"+day+"/"+clean(value),n);
        item(date,name);
        if(project)item(date,project);
        // Match the name of a retained entry after editing. Amounts and
        // per-day totals are always taken from the actual invoice.
        if(sourceType==="worklog"){
            const before=original.get(line.id)||line;
            item(before.date,before.name);
            const site=before.name.replace(/\s+(応援人工|追加工事（人工）|ガソリン代|ETC（[^）]+）)$/u,"");
            if(site!==before.name && clean(site))item(before.date,site);
        }else add(repeated,JSON.stringify([date,clean(name),amount]),n);
        // Engine amounts are canonical integer yen even when the quantity
        // is written as 1.000 or the unit price contains leading zeroes.
        add(keys,"金額/"+date+"/"+amount,n);
        if(!daily.has(date))daily.set(date,{sum:0n,rows:[]});
        const day=daily.get(date);
        day.sum+=BigInt(amount);
        day.rows.push(n);
    });
    for(const [date,{sum,rows}] of daily)if(rows.length>1)
        for(const n of rows)add(keys,"日計/"+date+"/"+sum,n);
    // A tax-inclusive lump sum can cover several tax-exclusive charges.
    // Never allocate an invoice's tax back to individual days.
    if(daily.size===1 && doc.total!=="0"){
        const [date,day]=daily.entries().next().value;
        for(const n of day.rows)add(keys,"税込合計/"+date+"/"+doc.total+"/"+doc.header.basis,n);
    }
    return {keys,repeated};
}
function internal(doc,{keys,repeated}){
    const result=new Set();
    for(const rows of repeated.values())if(rows.size>1)for(const n of rows)result.add(n);
    // Equal fees on multiple days, or two different Worklog entries already
    // reviewed at closing, do not by themselves create an internal warning.
    if(doc.filter)for(const [key,rows] of keys){
        if(rows.size<2 || key.startsWith("日計/") || key.startsWith("税込合計/"))continue;
        const types=new Set([...rows].map(n=>doc.lines[n-1].sourceType));
        if(types.size>1)for(const n of rows)result.add(n);
    }
    return sorted(result);
}
function compare(keys,prior){
    const now=new Set(),then=new Set(),why=new Set();
    for(const [key,rows] of prior){
        const [kind,date,value,basis]=key.split("/");
        const match=(k,label)=>{
            const found=keys.get(k);
            if(!found)return;
            for(const n of found)now.add(n);
            for(const n of rows)then.add(n);
            why.add(label);
        };
        if(kind==="税込合計"){
            match("税込合計/"+date+"/"+value+"/"+(basis==="in"?"out":"in"),"税込合計");
            continue;
        }
        match(key,kind==="品目"?"品目・現場名":kind==="金額"?"明細額":"日計");
        if(kind!=="品目")match((kind==="日計"?"金額":"日計")+"/"+date+"/"+value,"日計と明細額");
    }
    if(now.size)return {now:sorted(now),then:sorted(then),why:[...why]};
}
function find(doc,history){
    const party=recipient(doc),current=rowKeys(doc);
    const within=internal(doc,current),prior=[];
    for(const {doc:other,voided} of history){
        if(voided)continue;
        if(recipient(other)!==party && !(doc.filter && other.filter?.clientId===doc.filter.clientId))continue;
        const matches=compare(current.keys,rowKeys(other).keys);
        if(matches)prior.push({doc:other,...matches});
    }
    return {within,prior};
}
// Replay many decisions without comparing each invoice to the entire journal.
// Index dates only. find() remains authoritative for retained rows and parties.
function timeline(){
    const byDate=new Map();
    let order=0;
    const dates=doc=>new Set([...doc.lines,...(doc.originalLines||[])].map(l=>l.date));
    return {
        remember(item){
            const entry={item,order:order++};
            for(const date of dates(item.doc))add(byDate,date,entry);
        },
        findPrior(doc){
            const hits=new Set();
            for(const date of dates(doc))for(const e of byDate.get(date)||[])hits.add(e);
            return find(doc,[...hits].sort((a,b)=>b.order-a.order).map(e=>e.item));
        }
    };
}
// The journal owns the evidence. Do not copy notes, prices or recipient data
// into a second record or into anything sent to the client.
function confirmation({within,prior},reason){
    if(!within.length && !prior.length){
        if(reason!==null)throw Error("重複候補が変わりました。プレビューを開き直してください。");
        return null;
    }
    if(typeof reason!=="string" || !Object.hasOwn(reasons,reason))
        throw Error("重複候補を見比べ、別の請求であることを確認してください。");
    return {reason,within,numbers:prior.map(m=>m.doc.header.number)};
}
module.exports={find,confirmation,reasons,timeline};
