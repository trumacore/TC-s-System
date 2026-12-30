"use strict";
// A document-to-document handoff. Never read live quantities, costs, the
// master seal, or the trial ledger. Keep the exact saved version as evidence.
const estimate=require("./estimate.js");
const {canonical}=require("./storage-validation.js");
const engine=require("../../labs/billing/_source/invoice");
const stale="見積が変更されています。元の見積と請求下書きを確認し、最新の見積から作り直してください。";
const same=(a,b)=>canonical(a)===canonical(b);
function check(ok,message=stale){if(!ok)throw Error(message);}
function reference(row){
    estimate.validate(row);
    const {id,revision,status}=row;
    const inputs=structuredClone(row.inputs);
    delete inputs.seal;
    return {id,revision,status,inputs};
}
function validate(ref){
    check(ref && typeof ref.id==="string" && /^[\w-]{1,100}$/.test(ref.id) &&
        Number.isSafeInteger(ref.revision) && ref.revision>0 && ["draft","issued"].includes(ref.status) &&
        Object.keys(ref).length===4 && ref.inputs && !Object.hasOwn(ref.inputs,"seal"));
    return estimate.calculate(ref.inputs);
}
function current(ref,row){
    check(row && same(reference(row),ref));
}
// An edited draft estimate can outlive an older issued invoice. In that case
// verify the frozen source, never rewrite the invoice from today's estimate.
function restored(ref,row){
    check(row && row.kind===estimate.kind && row.id===ref.id);
    if(ref.status==="draft" && row.revision>ref.revision)return;
    current(ref,row);
}
function rowFor(l,i,discount,raw,adjusted){
    const prefix=(i+1)+"行目の";
    const category={standard10:"normal",reduced8:"reduced"}[l.taxCategory];
    check(category,prefix+"非課税・対象外には未対応です。税率を変えずに変換を停止しました。");
    check(l.quantity>0,prefix+"数量を確認してください。");
    let qty=String(l.quantity),unit=l.unit,price=String(l.unitPrice);
    let name=[l.name,l.specification].filter(Boolean).join("　");
    // The invoice engine requires integer yen and has no discount column.
    // Show the original terms in the description when a lump sum is needed.
    const direct=/^\d{1,6}(\.\d{1,3})?$/.test(qty) && /^\d{1,12}$/.test(price) &&
        unit.length<=12 && !discount && BigInt(qty.replace(".",""))*BigInt(price)===
            BigInt(l.amount)*10n**BigInt(qty.split(".")[1]?.length||0);
    if(!direct){
        name+="（"+raw.quantity.trim()+unit+" × "+raw.unitPrice.trim()+"円"+
            (discount?"、値引 "+discount+"円":"")+"）";
        qty="1";unit="式";price=String(l.amount-discount);
        adjusted.push(i+1);
    }
    check(name.length<=160 && /^\d{1,12}$/.test(price),prefix+"品目・仕様または金額が請求書の上限を超えます。");
    return {date:"",name,qty,unit,price,category};
}
function convert(ref){
    const {snapshot,discounts,summary}=validate(ref);
    const basis=snapshot.priceBasis==="inclusive"?"in":"out";
    const rounding=snapshot.taxRounding==="halfUp"?"nearest":snapshot.taxRounding;
    const adjusted=[];
    const extra=snapshot.lines.map((l,i)=>rowFor(l,i,discounts[i],ref.inputs.lines[i],adjusted));
    // A synthetic date is used only for the calculator's shape check. Do not
    // copy an estimate date or a fabricated delivery date into any form.
    const lines=extra.map((row,i)=>({...row,id:String(i),sourceType:"manual",rate:engine.rates[row.category],
        unit:row.unit||"—",date:"2023-10-01"}));
    const result=engine.calculate({schema:engine.schema,basis,rounding,lines});
    const error="見積と請求の税率別金額が一致しないため変換を停止しました。";
    check(result.total===String(summary.gross) && result.tax===String(summary.tax) &&
        result.subtotal===String(basis==="in"?summary.gross:summary.net) &&
        result.groups.length===summary.taxBreakdown.length,error);
    for(const item of summary.taxBreakdown){
        const rate=item.category==="standard10"?"10":"8";
        const group=result.groups.find(g=>g.rate===rate);
        check(group?.base===String(basis==="in"?item.gross:item.net) && group.tax===String(item.tax),error);
    }
    return {extra,basis,rounding,adjusted,summary};
}
function changed(ref,header,extra){
    const expected=convert(ref);
    return header.basis!==expected.basis || header.rounding!==expected.rounding ||
        header.to!==ref.inputs.recipient.trim() ||
        !same(expected.extra,extra.map(l=>({...l,date:""})));
}
function available(ref,history,pending=[],ownId=null){
    const existing=history.find(item=>!item.voided && item.doc.estimate?.id===ref.id);
    if(existing)throw Error("この見積は請求済みです（"+existing.doc.header.number+"）。発行履歴を確認してください。");
    if(pending.some(d=>d.estimate?.id===ref.id && d.id!==ownId))
        throw Error("この見積の下書きがあります。出力の「請求下書き」から再開してください。");
}
module.exports={reference,validate,current,restored,convert,changed,available};
