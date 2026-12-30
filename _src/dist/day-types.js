"use strict";
// Only receivables cross the boundary to the existing labor engine.
// Internal work has no selling rate. Costs have a separate, nested input.
const engine=require("../../labs/billing/_source/worklog");
const {calculateLineAmount}=require("./calc.js");
const labels=Object.freeze({supportLabor:"応援",contractWork:"自社請負",subcontract:"外注",additionalLabor:"追加工事"});
const billable=day=>day.kind==="supportLabor" || day.kind==="additionalLabor";
const schema=kind=>kind==="supportLabor"?engine.INPUT:"tcs.worklog.entry.v2";
const units=["人工","m","式"];

function labor(day){
    if(!billable(day) || day.schema!==schema(day.kind) || Object.hasOwn(day,"cost"))
        throw Error("請求対象の日報を確認してください。");
    return day.kind==="supportLabor"?day:{...day,kind:"supportLabor",schema:engine.INPUT};
}
function costAmount(cost){
    const {quantity,unit,unitRateYen}=cost;
    if(!units.includes(unit))throw Error("外注の単位を確認してください。");
    if(typeof quantity!=="string" || !/^(0|[1-9]\d{0,5})(\.\d{1,3})?$/.test(quantity) || Number(quantity)<=0)
        return {field:"costQty",message:"外注数量は0より大きく、小数第3位まで入力してください。"};
    if(typeof unitRateYen!=="string" || !/^(0|[1-9]\d{0,11})$/.test(unitRateYen))
        return {field:"costRate",message:"外注単価は整数円で入力してください。"};
    const amount=calculateLineAmount(Number(quantity),Number(unitRateYen));
    if(amount.status!=="ok" || amount.value>999999999999 || !Number.isSafeInteger(amount.value))
        return {field:"costRate",message:"外注費の数量×単価は12桁以内の整数円にしてください。"};
    return {yen:String(amount.value)};
}
function issues(day){
    if(!Object.hasOwn(labels,day.kind) || day.schema!==schema(day.kind))
        throw Error("日報の種類または形式を確認してください。");
    if(billable(day))return engine.entryIssues(labor(day));
    if(!engine.isDate(day.workDate))return [{field:"workDate",message:"実在する作業日を入力してください。"}];
    if(day.kind==="subcontract"){
        const result=costAmount(day.cost);
        if(result.field && !(result.field==="costRate" && day.status==="draft" && day.cost.unitRateYen===""))
            return [result];
    }
    return [];
}
function describe(result,entries){
    const additions=new Set(entries.filter(e=>e.kind==="additionalLabor").map(e=>e.id));
    for(const line of result.lines){
        if(line.kind==="supportLabor" && additions.has(line.sourceId))line.label="追加工事（人工）";
    }
    return result;
}
function review(entries,filter){
    const sales=entries.filter(billable);
    return describe(engine.review(sales.map(labor),filter),sales);
}
// Issued originals must match every source. Never silently drop an invalid link.
function replay(entries,filter){
    return describe(engine.createInvoiceDraft(entries.map(labor),filter),entries);
}
const actual=day=>!day.planned && !day.omit && day.status==="confirmed";
const countedCost=day=>day.kind==="subcontract" && actual(day);
// Comparison only. Do not rewrite names, precision, or intentionally separate orders.
function costKey(day){
    const clean=s=>s.normalize("NFKC").trim().replace(/\s+/g," ");
    const {vendor,quantity,unit,unitRateYen}=day.cost;
    const qty=quantity.includes(".")?quantity.replace(/\.?0+$/,""):quantity;
    return JSON.stringify([day.clientId,day.workDate,clean(day.siteLabel),clean(vendor),qty,unit,unitRateYen]);
}
function duplicateCosts(entries,candidates){
    const active=candidates.filter(countedCost);
    if(!active.length)return [];
    const seen=new Map();
    for(const entry of entries){
        if(!countedCost(entry))continue;
        const key=costKey(entry);
        if(!seen.has(key))seen.set(key,new Set());
        seen.get(key).add(entry.id);
    }
    // One candidate per date. Editing only the memo of a confirmed pair adds no cost.
    return active.filter(day=>{
        const ids=seen.get(costKey(day));
        return ids && !ids.has(day.id);
    });
}
function internalSummary(entries){
    const dates=new Set();
    let costs=0,total=0n;
    for(const day of entries){
        if(!actual(day))continue;
        if(day.kind==="contractWork")dates.add(day.workDate);
        if(day.kind==="subcontract"){
            total+=BigInt(costAmount(day.cost).yen);
            costs++;
        }
    }
    return {workDays:dates.size,costs,totalYen:String(total)};
}
module.exports={labels,billable,schema,units,costAmount,countedCost,duplicateCosts,issues,review,replay,internalSummary};
