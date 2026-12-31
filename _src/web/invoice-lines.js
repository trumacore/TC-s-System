"use strict";
const edits=require("../dist/invoice-adjustments.js");
const ledger=require("../dist/invoices.js");

// Edit the invoice copy in place. Never rebuild a sibling row while typing.
function dailyLines({win,source,adjustments,escape:h,button,field,date,pair,money}){
    const original=source.lines;
    const readRow=el=>Object.fromEntries(edits.keys.map(k=>[k,el.querySelector(`[name="${k}"]`).value]));
    function read(){
        const changes=[];
        for(const el of win.querySelectorAll("#inv-linked [data-daily]")){
            const source=original[Number(el.dataset.daily)];
            const row=el.matches("details")?readRow(el):null;
            if(!row || edits.keys.some(k=>row[k]!==source[k]))changes.push({id:source.id,row});
        }
        return changes;
    }
    function label(row){
        let total="入力中";
        try{
            total=money(ledger.amounts({basis:"out",rounding:"floor"},[],[row]).subtotal);
        }catch{/* An unfinished draft is allowed. */}
        return `<b>${h(row.name||"品目未入力")}</b><small>${h(row.date)}　${h(row.qty)} ${h(row.unit)} × ${h(row.price)}円</small>
            <span>${total}　編集</span>`;
    }
    function refresh(el){
        const detail=el.closest("details[data-daily]");
        if(!detail)return;
        const source=original[Number(detail.dataset.daily)];
        detail.querySelector("summary").innerHTML=label({...source,...readRow(detail)});
    }
    function item(r,i){
        const o=original[i];
        if(!r)return `<div data-daily="${i}" class="inv-omitted"><small>削除済み　${h(o.name)}　${h(o.date)}</small>
            ${button("restore-row","日報の明細に戻す")}</div>`;
        return `<details class="inv-linked" data-daily="${i}">
            <summary>${label(r)}</summary>
            <small>日報　${h(o.name)}　${money(o.amount)} ／ 税別・標準10%</small>
            ${field("name","品目",r.name,160)}
            ${date("date","取引日",r.date)}
            ${pair(field("qty","数量",r.qty,10,'inputmode="decimal"'),field("unit","単位",r.unit,12))}
            ${field("price","単価（円）",r.price,12,'inputmode="numeric"')}
            ${pair(button("restore-row","日報の値に戻す"),button("omit-row","請求から削除"))}
        </details>`;
    }
    const markup=()=>edits.project(original,adjustments).map(item).join("");
    function act(key,b){
        const el=b.closest("[data-daily]"),i=Number(el.dataset.daily);
        const remove=key==="omit-row";
        if(el.matches("details") && !confirm(remove?"この明細を請求書から削除しますか？ 日報には残ります。":
            "この明細を日報の値に戻しますか？ この行の編集内容は破棄されます。"))return false;
        el.outerHTML=item(remove?null:original[i],i);
        win.querySelector(`#inv-linked [data-daily="${i}"]`).scrollIntoView({block:"center"});
        return true;
    }
    return {read,markup,act,refresh};
}
module.exports={dailyLines};
