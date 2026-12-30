"use strict";
// A review is rebuilt from the saved entries. Callers cannot supply a line,
// amount or billed flag. It is neither an original nor a ledger entry.
const days=require("./days.js");
const types=require("./day-types.js");
const {recipient}=require("./parties.js");
const {canonical}=require("./storage-validation.js");
const adapter=require("../../labs/billing/_source/adapter");
const invoice=require("../../labs/billing/_source/invoice");
const changed="日報または取引先が更新されました。締め確認をやり直してください。";

function source(snapshot,filter){
    const {book,record}=snapshot;
    if(!record || !book)throw Error("日報と取引先を確認してください。");
    days.validate(record,book);
    const {clientId,month,cutoff}=filter;
    const client=book.clients.find(c=>c.id===clientId);
    const range=days.period.suggest(cutoff,month);
    if(!client || client.archived)throw Error("取引先を確認してください。非表示の取引先は設定から再表示できます。");
    if(!range)throw Error("締め月と締め日を確認してください。");
    const review=types.review(days.forReview(record),{clientId,...range});
    if(review.status!=="ready_for_review" || review.issues.length || !review.lines.length)
        throw Error("要確認の日報を解消し、対象の実績を確認してください。");
    return {client,review,range};
}

// Compare the exact displayed set before crossing from Worklog to Output.
// Do not pass travel rules, internal notes, addresses of sites or seal data.
function prepare(prior,current,filter){
    if(canonical(prior)!==canonical(current))throw Error(changed);
    const {client,range,review}=source(current,filter);
    return {recipient:recipient(client),range,excluded:review.excluded.length,
        unverified:days.unverified(current.record,review.lines).map(e=>e.workDate),
        closed:review.excluded.filter(e=>e.reason==="closed").length,
        lines:adapter.rows(review),subtotal:review.candidateSubtotalYen};
}

function calculate(prior,current,filter,category,rounding){
    const input=prepare(prior,current,filter);
    if(category!=="normal")throw Error("日報の全明細に適用する税区分を選んでください。");
    if(!["floor","nearest","ceil"].includes(rounding))throw Error("消費税の端数処理を選んでください。");
    const draft={schema:invoice.schema,basis:"out",rounding,
        lines:input.lines.map(l=>({...l,category,rate:invoice.rates[category]}))};
    const totals=invoice.calculate(draft);
    if(totals.subtotal!==input.subtotal)throw Error("日報の小計と請求明細が一致しません。");
    return {...input,...totals};
}
module.exports={prepare,calculate};
