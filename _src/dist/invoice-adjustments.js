"use strict";
// One optional edit per verified source. Only public fields are editable.
// A null row omits that line from the invoice without changing the Worklog.
const limits={date:10,name:160,qty:10,unit:12,price:12};
const keys=Object.keys(limits);
function check(ok){
    if(!ok)throw Error("日報から取り込んだ明細の変更を確認してください。");
}
function shape(o,fields){
    check(o && typeof o==="object" && !Array.isArray(o) &&
        Object.keys(o).length===fields.length && fields.every(k=>Object.hasOwn(o,k)));
}
// Incomplete drafts are allowed. The invoice engine validates dates, amounts
// and tax when composing, issuing and replaying the resulting document.
function project(source,changes=[]){
    const ids=new Set(source.map(l=>l.id));
    check(ids.size===source.length && Array.isArray(changes));
    const byId=new Map();
    for(const change of changes){
        shape(change,["id","row"]);
        const {id,row}=change;
        check(ids.has(id) && !byId.has(id));
        if(row!==null){
            shape(row,keys);
            for(const k of keys)check(typeof row[k]==="string" && row[k].length<=limits[k] &&
                !/[\x00-\x1f]/.test(row[k]));
            check(!row.date || /^\d{4}-\d\d-\d\d$/.test(row.date));
        }
        byId.set(id,row);
    }
    return source.map(l=>{
        const row=byId.get(l.id);
        return row===undefined?l:row===null?null:{...l,...row};
    });
}
module.exports={keys,project};
