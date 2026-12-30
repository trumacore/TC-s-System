"use strict";
const invoice=require("../dist/invoice-check.js");
const channelName="tcs:worklog-review";
function listen(){
    try{return new BroadcastChannel(channelName);}catch{return null;}
}
// A hint only, without any client identifiers or document contents. The
// authoritative comparison is always made against the active storage session.
function notify(){
    try{
        const channel=listen();
        channel?.postMessage("changed");
        channel?.close();
    }catch{/* A write that already committed must never be retried for this. */}
}
const money=v=>"¥"+BigInt(v).toLocaleString("ja-JP");

function invoiceCheck({store,trial,escape:h,start}){
    function entry(){
        return `<section class="panel bill-entry"><h2>請求書</h2>
            ${trial?"":'<div class="wl-pair"><button type="button" class="primary" data-action="invoice-new">新規請求書</button><button type="button" data-action="invoice-list">発行履歴</button></div>'}
            <div class="wl-pair">${trial?"":'<button type="button" data-action="invoice-drafts">請求下書き</button>'}
            <button type="button" data-action="invoice-review">日報から確認する</button></div>
            <p class="note">${trial?"試用中は明細確認まで利用できます。":"保存した見積からは、見積を開いて請求書を作成できます。履歴はこの端末に保存されます。"}</p></section>`;
    }
    function open(prior,filter,returnToClosing){
        if(document.getElementById("bill-review"))return;
        const dialog=document.createElement("dialog");
        dialog.id="bill-review";
        dialog.setAttribute("aria-labelledby","bill-title");
        dialog.innerHTML=`<div class="wl-head"><h2 id="bill-title">請求明細の確認</h2>
            <button type="button" data-bill="back">締めに戻る</button></div>
            <div class="wl-body">
            <p class="wl-warn">この画面ではまだ発行されません。取引日と交通費もご確認ください。</p>
            <div role="alert" hidden></div>
            <section id="bill-client" hidden></section>
            <section id="bill-choice" hidden>
                <label>全明細の税区分<select name="category">
                    <option value="">未選択</option><option value="normal" selected>標準 10%（税別）</option>
                </select></label>
                <label>消費税の端数処理<select name="rounding">
                    <option value="">未選択</option><option value="floor" selected>切り捨て</option>
                    <option value="nearest">四捨五入</option><option value="ceil">切り上げ</option>
                </select></label>
                <p>応援日報の税区分と端数処理をご確認ください。税額は税率ごとにまとめて計算します。</p>
            </section>
            <section id="bill-total" aria-live="polite"></section>
            <section id="bill-lines" hidden></section></div>`;
        document.body.append(dialog);
        const $=s=>dialog.querySelector(s);
        const category=$('[name="category"]'),rounding=$('[name="rounding"]');
        const channel=trial?null:listen();
        const error=$("[role=alert]"),details=$("#bill-lines"),client=$("#bill-client"),
            total=$("#bill-total"),choice=$("#bill-choice");
        let token=0,invalid=false;
        function clear(){
            for(const section of [client,total,details])section.replaceChildren();
            details.hidden=client.hidden=choice.hidden=true;
        }
        function close(){
            token++;
            window.removeEventListener("focus",check);
            window.removeEventListener("pageshow",check);
            document.removeEventListener("visibilitychange",check);
            channel?.close();
            dialog.close();
            dialog.remove();
            if(invalid)returnToClosing();
        }
        async function check(){
            const turn=++token;
            if(invalid || !dialog.open)return;
            if(document.hidden){clear();return;}
            details.hidden=true;
            details.replaceChildren();
            total.textContent="保存した日報を照合しています…";
            try{
                const latest=await store.load();
                if(turn!==token || !dialog.open)return;
                const complete=!!category.value && !!rounding.value;
                const info=complete?invoice.calculate(prior,latest,filter,category.value,rounding.value):
                    invoice.prepare(prior,latest,filter);
                client.innerHTML=`<h3>${h(info.recipient)}</h3><p>${info.range.start} 〜 ${info.range.end}</p>
                    <p>${info.lines.length} 明細　予定・対象外 ${info.excluded-info.closed} 件 ／ 請求済み ${info.closed} 件</p>`;
                total.innerHTML=`<div>税別小計 <b>${money(info.subtotal)}</b></div>`+
                    (complete?`<div>消費税（10%） <b>${money(info.tax)}</b></div>
                        <div>税込合計 <strong>${money(info.total)}</strong></div>`:
                        "<p>税区分と端数処理を選ぶと税込合計を表示します。</p>");
                details.innerHTML="<h3>日報からの明細</h3>"+info.lines.map(row=>
                    `<div class="bill-line"><small>${row.date}</small><b>${h(row.name)}</b>
                    <div><span>${row.qty} ${h(row.unit)} × ${money(row.price)}</span>
                    ${complete?`<b>${money(row.amount)}</b>`:""}</div></div>`).join("")+
                    "<p>日付や数量、単価を直すには締め確認で該当の日報を開いてください。</p>";
                if(info.unverified.length)total.insertAdjacentHTML("beforeend",
                    `<p class="wl-warn">交通費未確認のため発行できません。締めに戻って確認してください。<br>${info.unverified.join("、")}</p>`);
                else if(complete && !trial)total.insertAdjacentHTML("beforeend",
                    '<button type="button" class="primary" data-bill="create">請求書を作成</button>');
                client.hidden=details.hidden=choice.hidden=false;
            }catch(err){
                if(turn!==token || !dialog.open)return;
                invalid=true;
                clear();
                error.hidden=false;
                error.textContent=err.message||"日報を確認できません。締めに戻って確認してください。";
                dialog.scrollTop=0;
            }
        }
        dialog.addEventListener("click",e=>{
            e.stopPropagation();
            if(e.target.closest("[data-bill=back]"))close();
            if(e.target.closest("[data-bill=create]") && !invalid && !trial){
                close();
                start({prior,filter,rounding:rounding.value,onClose:returnToClosing});
            }
        });
        dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
        dialog.addEventListener("change",e=>{e.stopPropagation();check();});
        dialog.showModal();
        window.addEventListener("focus",check);
        window.addEventListener("pageshow",check);
        document.addEventListener("visibilitychange",check);
        if(channel)channel.onmessage=check;
        check();
    }
    return {entry,open};
}
module.exports={invoiceCheck,notify};
