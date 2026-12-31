"use strict";
// A projection of verified Worklog lines. The editor controls only public fields.
// A null row means omission. One line may represent several travel sources.
const engine=require("../../labs/billing/_source/invoice");
const limits={date:10,name:160,qty:10,unit:12,price:12};
const keys=Object.keys(limits);
const travel=line=>/:travel:(fuel|toll|return)$/.test(line.id);
function check(ok,message="日報から取り込んだ明細の変更を確認してください。"){
    if(!ok)throw Error(message);
}
function shape(o,fields){
    check(o && typeof o==="object" && !Array.isArray(o) &&
        Object.keys(o).length===fields.length && fields.every(k=>Object.hasOwn(o,k)));
}
// The draft only needs field shape and identity checks. Final amounts and dates
// are always checked again by the invoice engine when composing and replaying.
function project(source,changes=[]){
    const order=new Map(source.map((l,i)=>[l.id,i]));
    check(order.size===source.length && Array.isArray(changes));
    const taken=new Map();
    for(const change of changes){
        shape(change,["ids","row"]);
        const {ids,row}=change;
        check(Array.isArray(ids) && ids.length>0);
        let prev=-1;
        for(const id of ids){
            const i=order.get(id);
            check(i>prev && !taken.has(id) && (ids.length===1 || travel(source[i])));
            taken.set(id,change);
            prev=i;
        }
        if(row!==null){
            shape(row,keys);
            for(const k of keys)check(typeof row[k]==="string" && row[k].length<=limits[k] &&
                !/[\x00-\x1f]/.test(row[k]));
            check(!row.date || /^\d{4}-\d\d-\d\d$/.test(row.date));
        }
    }
    const groups=[];
    for(const original of source){
        const change=taken.get(original.id);
        if(change && change.ids[0]!==original.id)continue;
        const line=change ? (change.row===null?null:{...original,...change.row}) : original;
        groups.push({original,ids:change?.ids??[original.id],line,changed:!!change});
    }
    return groups;
}
const lines=groups=>groups.filter(g=>g.line).map(g=>g.line);
function retained(source,changes){
    const included=new Set(project(source,changes).filter(g=>g.line).flatMap(g=>g.ids));
    return new Set(source.filter(l=>included.has(l.id)).map(l=>l.sourceId));
}
function combine(source,changes=[]){
    const groups=project(source,changes).filter(g=>g.line && travel(g.original));
    check(groups.length>=2,"まとめる交通費を2行以上残してください。");
    const parts=lines(groups);
    const totals=engine.calculate({schema:engine.schema,basis:"out",rounding:"floor",
        lines:parts.map(l=>({...l,unit:l.unit||"—"}))});
    check(totals.subtotal.length<=12,"合算額が単価の上限を超えます。個別の明細で請求してください。");
    const ids=new Set(groups.flatMap(g=>g.ids));
    const ordered=source.filter(l=>ids.has(l.id)).map(l=>l.id);
    const date=parts.reduce((latest,l)=>l.date>latest?l.date:latest,"");
    return [...changes.filter(c=>!ids.has(c.ids[0])),
        {ids:ordered,row:{date,name:"遠方交通費",qty:"1",unit:"式",price:totals.subtotal}}];
}
module.exports={keys,travel,project,lines,retained,combine};
