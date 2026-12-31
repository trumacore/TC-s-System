"use strict";
const edits=require("../dist/invoice-adjustments.js");
const ledger=require("../dist/invoices.js");

// Only the invoice copy is editable. Rebuild the compact list when its
// structure changes, never on a keystroke or while composing Japanese text.
function dailyLines({win,source,adjustments,escape:h,button,field,date,pair,money}){
    const original=source.lines;
    let groups=edits.project(original,adjustments);
    const container=()=>win.querySelector("#inv-linked");
    const rows=()=>[...container().querySelectorAll("[data-daily]")];
    const readRow=el=>Object.fromEntries(edits.keys.map(k=>[k,el.querySelector(`[name="${k}"]`).value]));
    function read(){
        const changes=[];
        for(const el of rows()){
            const {ids,line,original}=groups[Number(el.dataset.daily)];
            const row=line?readRow(el):null;
            if(!row || ids.length>1 || edits.keys.some(k=>row[k]!==original[k]))changes.push({ids,row});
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
        const group=groups[Number(detail.dataset.daily)];
        detail.querySelector("summary").innerHTML=label({...group.original,...readRow(detail)});
    }
    function markup(){
        const count=groups.filter(g=>g.line && edits.travel(g.original)).length;
        return (count>=2?button("combine","交通費をまとめる（"+count+"行）")+
            "<small>残したガソリン代とETC代を合計し、遠方交通費1式にします。取引日は最後の交通費の日付から変更できます。</small>":"")+
            groups.map(({line:r,original:o,ids},i)=>{
                if(!r)return `<div data-daily="${i}" class="inv-omitted"><small>削除済み　${h(ids.length>1?"交通費 "+ids.length+"行":o.name)}　${h(o.date)}</small>
                    ${button("restore-row","日報の明細に戻す")}</div>`;
                return `<details class="inv-linked" data-daily="${i}">
                    <summary>${label(r)}</summary>
                    <small>${ids.length>1?"交通費 "+ids.length+"行を合算":"日報　"+h(o.name)+"　"+money(o.amount)} ／ 税別・標準10%</small>
                    ${field("name","品目",r.name,160)}
                    ${date("date","取引日",r.date)}
                    ${pair(field("qty","数量",r.qty,10,'inputmode="decimal"'),field("unit","単位",r.unit,12))}
                    ${field("price","単価（円）",r.price,12,'inputmode="numeric"')}
                    ${pair(button("restore-row",ids.length>1?"合算を解除":"日報の値に戻す"),button("omit-row","請求から削除"))}
                </details>`;
            }).join("");
    }
    function act(key,b){
        let changes=read(),index=0;
        if(key==="combine"){
            changes=edits.combine(original,changes);
            const combined=changes.at(-1);
            if(!confirm(`交通費${combined.ids.length}行を「遠方交通費」1式（税別 ${money(combined.row.price)}）にまとめますか？\n取引日　${combined.row.date}\n合算を解除すると日報の値に戻ります。`))return false;
            groups=edits.project(original,changes);
            index=groups.findIndex(g=>g.ids[0]===combined.ids[0]);
        }else{
            const group=groups[Number(b.closest("[data-daily]").dataset.daily)];
            const id=group.ids[0];
            const remove=key==="omit-row";
            if(!confirm(remove?"この明細を請求書から削除しますか？ 日報には残ります。":"この明細を日報の値に戻しますか？ この行の編集内容は破棄されます。"))return false;
            changes=changes.filter(c=>c.ids[0]!==id);
            if(remove)changes.push({ids:group.ids,row:null});
            groups=edits.project(original,changes);
            index=groups.findIndex(g=>g.ids[0]===id);
        }
        container().innerHTML=markup();
        const target=rows()[index];
        if(key==="combine")target.open=true;
        target.scrollIntoView({block:"center"});
        return true;
    }
    return {read,markup,act,refresh};
}
module.exports={dailyLines};
