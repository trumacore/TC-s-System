"use strict";
const overlap=require("../dist/invoice-overlap.js");

function overlapView({h,money,tick,select}){
    function rows(doc,numbers){
        const originals=new Map(doc.originalLines?.map(l=>[l.id,l]));
        return numbers.map(n=>{
            const l=doc.lines[n-1],o=originals.get(l.id);
            const source=l.sourceType==="worklog"?"日報":doc.estimate?"見積から作成":"手入力";
            const before=o && (o.name!==l.name || o.date!==l.date)?
                `<small>元の日報　${o.date}　${h(o.name)}</small>`:"";
            return `<div class="inv-match"><small>${n}行目　${source}　${l.date}</small>
                <b>${h(l.name)}</b>
                <small>${h(l.qty+l.unit)} × ${money(l.price)}　${doc.header.basis==="out"?"税別":"税込"} ${money(l.amount)}</small>${before}</div>`;
        }).join("");
    }
    function title(doc){
        const {header,estimate}=doc;
        return `<b>${h(header.number)}　税込 ${money(doc.total)}</b>
            <small>${h(header.to.split("\n")[0])}　発行日 ${header.issued}</small>
            ${estimate?`<small>見積 ${h(estimate.inputs.number)}　${h(estimate.inputs.projectName)}</small>`:""}`;
    }
    function preview(doc,history){
        const {within,prior}=overlap.find(doc,history);
        if(!within.length && !prior.length)return "";
        const now=new Set(within);
        for(const match of prior)for(const n of match.now)now.add(n);
        return `<div id="inv-overlap">
            <b class="wl-warn">同じ取引日の明細を確認</b>
            ${within.length?`<p>今回の ${within.join("・")} 行目に似た明細があります。</p>`:""}
            ${prior.length?`<p>発行済み ${prior.length} 件に似た明細があります。現場や作業が別なら、そのまま発行できます。</p>`:""}
            <details open><summary>今回　${title(doc)}</summary>
                ${rows(doc,[...now].sort((a,b)=>a-b))}</details>
            ${prior.map((m,i)=>`<details ${i===0?"open":""}><summary>発行済み　${title(m.doc)}
                <small>今回の ${m.now.join("・")} 行目と照合　${m.why.join("、")}が一致</small></summary>
                ${rows(m.doc,m.then)}</details>`).join("")}
            ${select("separateReason","別件の理由（任意・社内用）","separate",Object.entries(overlap.reasons))}
            ${tick("separate","明細を見比べ、別の請求であることを確認した")}
        </div>`;
    }
    function recorded({separate}){
        if(!separate)return "";
        const {within,numbers,reason}=separate;
        return `<small class="inv-decision">重複確認済み（社内用）　${h(overlap.reasons[reason])}
            ${within.length?`<br>今回の ${within.join("・")} 行目`:""}
            ${numbers.length?`<br>照合した請求番号　${h(numbers.join("、"))}`:""}</small>`;
    }
    return {preview,recorded};
}
module.exports={overlapView};
