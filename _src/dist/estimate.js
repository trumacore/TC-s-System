"use strict";
// Estimate v1 uses text for editable fields (even incomplete drafts), and
// fortress-quote v1 for validated public prices before per-line deductions.
const output = require("./output.js");
const {D} = require("./decimal.js");
const {canonical} = require("./storage-validation.js");

const kind = "estimate";
const header = {number:80, date:10, projectName:180, recipient:240, issuer:500, validity:120, notes:2000};
const line = {name:240, specification:300, quantity:40, unit:40, unitPrice:40, discount:20};
const rounding = ["floor","halfUp","ceil"];
const categories = Object.keys(output.quoteTaxLabels);

function check(ok, message="見積の保存形式を確認できません。", field) {
    if (!ok) throw Object.assign(Error(message), {field});
}
function keys(obj, expected) {
    check(obj && typeof obj === "object" && !Array.isArray(obj)
        && Object.keys(obj).length === expected.length && expected.every(k => Object.hasOwn(obj,k)));
}
function fields(obj, limits, extra) {
    keys(obj, [...Object.keys(limits), ...extra]);
    for (const [name, max] of Object.entries(limits)) {
        const s = obj[name];
        check(typeof s === "string" && s.length <= max && !s.includes("\0") &&
            (["notes","issuer","recipient"].includes(name) || !/[\r\n]/.test(s)), "入力形式・文字数を確認してください。", name);
    }
}
function validDay(s) {
    return /^\d{4}-\d\d-\d\d$/.test(s) && s >= "1900-01-01" &&
        Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
}
function validateInputs(input) {
    fields(input, header, ["priceBasis","lineRounding","taxRounding","sourceRevision","lines"]);
    check(!input.date || validDay(input.date), "実在する日付を入力してください。", "date");
    check(input.sourceRevision===null || (Number.isSafeInteger(input.sourceRevision) && input.sourceRevision>=0));
    check(["exclusive","inclusive"].includes(input.priceBasis));
    check(rounding.includes(input.lineRounding) && rounding.includes(input.taxRounding));
    check(Array.isArray(input.lines) && input.lines.length>0);
    for (const row of input.lines) {
        fields(row, line, ["taxCategory"]);
        check(categories.includes(row.taxCategory));
    }
    return input;
}
function newLine() {
    return {name:"", specification:"", quantity:"1", unit:"式", unitPrice:"", discount:"", taxCategory:"standard10"};
}
function blank(number, date) {
    return {number,date,projectName:"",recipient:"",issuer:"",validity:"",notes:"",
        priceBasis:"exclusive",lineRounding:"floor",taxRounding:"floor",sourceRevision:null,lines:[newLine()]};
}
function fromCalc(snapshot, {issuer,recipient,validity}, number) {
    const q = output.readQuote(JSON.stringify(snapshot));
    const input = validateInputs({...blank(number,output.quoteDate(q.createdAt)),
        issuer,recipient,validity,projectName:q.projectName,sourceRevision:q.sourceRevision,
        priceBasis:q.priceBasis,taxRounding:q.taxRounding,lineRounding:q.lineRounding ?? "floor",
        lines:q.lines.map(l=>({name:l.name,specification:l.specification,
            quantity:plain(l.quantity),unit:l.unit,unitPrice:plain(l.unitPrice),discount:"",taxCategory:l.taxCategory}))});
    const copy = calculate(input);
    check(canonical(copy.snapshot.lines)===canonical(q.lines) && canonical(copy.summary.taxBreakdown)===canonical(q.taxBreakdown),
        "元の見積の行または金額を再現できません。");
    return input;
}
function plain(n) {
    return n.toLocaleString("en-US", {useGrouping:false,maximumFractionDigits:20});
}
// Do not let Number silently change an operator's decimal, including just
// above a yen boundary. The exact multiply and rounding live in output.js.
function numeric(text, integer, message, field) {
    const s = text.trim();
    check((integer ? /^\d+$/ : /^\d+(?:\.\d{1,20})?$/).test(s), message, field);
    const n = Number(s);
    check(Number.isFinite(n) && n<=Number.MAX_SAFE_INTEGER, message, field);
    const [whole,frac=""] = s.split(".");
    const decimal = D(n);
    check(decimal.n*10n**BigInt(frac.length) === BigInt(whole+frac)*decimal.d, message, field);
    return n;
}
function prices(r,i) {
    const value = (name,label,integer=false)=>numeric(r[name],integer,
        (i+1)+"行目の"+label+"を"+(integer?"整数円":"正確に扱える0以上の数値")+"で入力してください。", i+"."+name);
    return {quantity:value("quantity","数量"),unitPrice:value("unitPrice","単価"),
        discount:r.discount.trim()==="" ? 0 : value("discount","値引き",true)};
}
function lineAmount(input,i) {
    const {quantity,unitPrice,discount}=prices(input.lines[i],i);
    const amount=output.quoteLineAmount(quantity,unitPrice,input.lineRounding);
    check(discount<=amount,"値引き額を確認してください。",i+".discount");
    return amount-discount;
}
function calculate(input) {
    validateInputs(input);
    for (const [name,label] of [["projectName","工事名"],["number","見積番号"],["date","作成日"]])
        check(input[name].trim(), label+"を入力してください。", name);
    const discounts = [];
    const rows = input.lines.map((r,i)=>{
        const msg = (i+1)+"行目の";
        check(r.name.trim(),msg+"品名を入力してください。",i+".name");
        check(r.unit.trim(),msg+"単位を入力してください。",i+".unit");
        const {quantity,unitPrice,discount}=prices(r,i);
        discounts.push(discount);
        return {name:r.name.trim(),specification:r.specification.trim(),unit:r.unit.trim(),quantity,unitPrice,taxCategory:r.taxCategory};
    });
    try {
        const snapshot = output.quoteFromLines({documentId:input.number.trim(),
            createdAt:input.date+"T00:00:00+09:00", sourceRevision:input.sourceRevision??0,
            projectName:input.projectName.trim(),priceBasis:input.priceBasis,
            lineRounding:input.lineRounding,taxRounding:input.taxRounding}, rows);
        const {taxBreakdown,net,tax,gross} = output.adjustedQuote(snapshot,discounts);
        const {issuer,recipient,validity,notes} = input;
        return {snapshot,discounts,header:{issuer,recipient,validity,notes},summary:{taxBreakdown,net,tax,gross}};
    } catch (error) {
        if (error instanceof RangeError) throw Error("金額が大きすぎます。数量・単価を確認してください。");
        throw error;
    }
}
function render({snapshot,discounts,header}, format) {
    if (format==="csv") return output.quoteCSV(snapshot,discounts);
    check(format==="html");
    return output.quoteHTML(snapshot,header,{discounts,notes:header.notes});
}
function validate(record) {
    keys(record,["format","version","kind","id","revision","status","modifiedAt","inputs","original","issuedKey"]);
    check(record.format==="tcs-document" && record.version===1 && record.kind===kind);
    check(typeof record.id==="string" && /^[\w-]{1,100}$/.test(record.id));
    check(Number.isSafeInteger(record.revision) && record.revision>=1);
    check(typeof record.modifiedAt==="string" && Number.isFinite(Date.parse(record.modifiedAt))
        && new Date(record.modifiedAt).toISOString()===record.modifiedAt);
    validateInputs(record.inputs);
    if (record.status==="issued") {
        const rebuilt = calculate(record.inputs);
        check(record.issuedKey===kind+":"+rebuilt.snapshot.documentId && canonical(record.original)===canonical(rebuilt),
            "発行時の見積と再計算の結果が一致しません。原本の出力を停止しました。");
    } else check(record.status==="draft" && record.original===null && record.issuedKey===null);
    return record;
}
function prepare(id, prior, inputs, issue, now) {
    if (prior) {
        validate(prior);
        check(prior.id===id && prior.status==="draft", "発行済みの見積は変更できません。複製してください。");
    }
    const original=issue ? calculate(inputs) : null;
    return validate({format:"tcs-document",version:1,kind,id,revision:(prior?.revision??0)+1,
        status:issue?"issued":"draft",modifiedAt:now,inputs:structuredClone(inputs),original,
        issuedKey:issue ? kind+":"+original.snapshot.documentId : null});
}
module.exports = {kind,header,line,newLine,blank,fromCalc,calculate,lineAmount,render,validate,prepare};
