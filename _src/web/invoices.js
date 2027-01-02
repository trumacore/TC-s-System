"use strict";
const drafts=require("../dist/invoice-drafts.js");
const bridge=require("../dist/estimate-invoice.js");
const ledger=require("../dist/invoices.js");
const edits=require("../dist/invoice-adjustments.js");
const {dailyLines}=require("./invoice-lines.js");
const {overlapView}=require("./invoice-overlap.js");
const review=require("../dist/invoice-check.js");
const {canonical}=require("../dist/storage-validation.js");
const {recipient}=require("../dist/parties.js");
const {render}=require("./invoice-html.js");
const money=n=>"¥"+BigInt(n).toLocaleString("ja-JP");
const button=(key,title,attr="")=>`<button type="button" data-inv="${key}" ${attr}>${title}</button>`;
const pair=(a,b)=>`<div class="wl-pair">${a}${b}</div>`;
const primary='class="primary"';
const today=()=>{
    const d=new Date();
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
};
function nextNumber(rows,pending){
    const prefix="INV-"+today().replaceAll("-","")+"-";
    const used=new Set(rows.map(i=>i.doc.header.number.toUpperCase()));
    for(const d of pending)used.add(d.input.header.number.toUpperCase());
    for(let i=1;;i++){
        const n=prefix+String(i).padStart(2,"0");
        if(!used.has(n))return n;
    }
}
function invoices({store,makeId,escape:h,download,notify}){
    const field=(k,label,v,max,attr="")=>`<label>${label}<input name="${k}" value="${h(v)}" maxlength="${max}" ${attr}></label>`;
    const area=(k,label,v,max,attr="")=>`<label>${label}<textarea name="${k}" maxlength="${max}" rows="${Math.min(8,Math.max(3,v.split("\n").length))}" ${attr}>${h(v)}</textarea></label>`;
    const select=(k,label,v,options)=>`<label>${label}<select name="${k}">${options.map(([value,name])=>
        `<option value="${h(value)}"${value===v?" selected":""}>${h(name)}</option>`).join("")}</select></label>`;
    const tick=(k,label,on=false)=>`<label class="wl-check"><input type="checkbox" name="${k}" ${on?"checked":""}>${label}</label>`;
    const overlap=overlapView({h,money,tick,select});
    const date=(k,label,v)=>`<label>${label}<span class="date-field"><input name="${k}" type="date" value="${h(v)}" maxlength="10"></span></label>`;
    const line=(v={date:"",qty:"1",unit:"",name:"",price:"",category:"normal"})=>
        `<section class="inv-line">${pair(date("date","取引日",v.date),
            select("category","税率",v.category,[["normal","標準 10%"],["reduced","軽減 8%"]]))}
        ${field("name","品目",v.name,160)}
        ${pair(field("qty","数量",v.qty,10,'inputmode="decimal"'),field("unit","単位（任意）",v.unit,12))}
        ${pair(field("price","単価（円）",v.price,12,'inputmode="numeric"'),button("remove","この行を削除"))}</section>`;

    async function open({history=false,draftList=false,estimate=null,prior,filter=null,rounding="floor",onClose}={}){
        if(document.getElementById("invoice-desk"))return;
        const win=document.createElement("dialog");
        win.id="invoice-desk";
        win.setAttribute("aria-labelledby","inv-title");
        document.body.append(win);
        const $=s=>win.querySelector(s);
        const name=(k,el=win)=>el.querySelector('[name="'+k+'"]');
        const value=(k,el)=>name(k,el).value.trim();
        let draft=null,scroll=0,ref=null,transfer=null;
        let state,rows,linked=null,dirty=false,busy=true,input,preview,selected,daily;
        const before=e=>{if(busy || dirty){e.preventDefault();e.returnValue="";}};
        function leave(){
            if(busy || dirty && !confirm("保存していない変更を破棄して閉じますか？"))return;
            window.removeEventListener("beforeunload",before);
            win.close();
            win.remove();
            onClose?.();
        }
        const alert=document.createElement("p");
        alert.id="inv-error";
        alert.setAttribute("role","alert");
        function clearWarning(){
            alert.hidden=true;
            const invalid=$('[aria-describedby="inv-error"]');
            invalid?.removeAttribute("aria-invalid");
            invalid?.removeAttribute("aria-describedby");
            // A row may have been removed or restored since the last preview.
            $(".wl-body").prepend(alert);
        }
        function layout(title,body,actions=""){
            win.innerHTML=`<div class="wl-head"><h2 id="inv-title">${title}</h2>${button("close","閉じる")}</div>
                <div class="wl-body">${body}</div>${actions?`<div class="inv-foot">${actions}</div>`:""}`;
            clearWarning();
            $(".wl-body").scrollTop=0;
        }
        function editorField(key,index){
            // This is the printed order. Omitted daily lines are placeholders.
            const item=index==null?win:win.querySelectorAll("details[data-daily], .inv-line")[index];
            if(!item)return null;
            if(item.tagName==="DETAILS")item.open=true;
            return name(key,item);
        }
        function warn(err){
            clearWarning();
            const field=err.field && $("#inv-lines") && editorField(err.field,err.lineIndex);
            if(field){
                (field.closest(".wl-pair") || field.closest("label")).before(alert);
                field.setAttribute("aria-invalid","true");
                field.setAttribute("aria-describedby",alert.id);
            }
            alert.textContent=err.message||"保存状態を確認できません。履歴から開き直してください。";
            alert.hidden=false;
            if(field){
                field.focus({preventScroll:true});
                field.scrollIntoView({block:"center"});
            }else $(".wl-body").scrollTop=0;
        }
        function install(s){
            state=s;
            rows=ledger.history(state.ledger);
        }
        function list(){
            layout("発行履歴",`<section>${rows.map(({doc,voided},i)=>button("original",
                `<span>${h(doc.header.to.split("\n")[0])}<small>${doc.header.issued}　${h(doc.header.number)}</small></span>
                <b>${voided?"取消済み":money(doc.total)} ›</b>`,`class="wl-row" data-index="${i}"`)).join("")||
                "<p>発行した請求書はありません。</p>"}</section>
                <p>発行済みの原本はここから再出力できます。端末のデータを失う前に、設定から一括バックアップを保存してください。</p>`);
        }
        function showDrafts(){
            layout("請求下書き",`<p>保存中の内容です。番号や日報は発行時に確定します。</p>
                ${state.invalid?'<p class="wl-warn">読み取れない下書きがあります。上書きせず保存状態を確認してください。</p>':""}
                ${state.pending.map((d,i)=>`<section>${button("resume",
                `<span>${h(d.input.header.to.split("\n")[0]||"宛先未入力")}<small>${h(d.input.header.number)||"番号なし"}　${d.estimate?"見積 "+h(d.estimate.inputs.number):d.input.filter?"日報":"手入力"}</small>
                <small>${h(new Date(d.modifiedAt).toLocaleString("ja-JP"))}</small></span><b>再開 ›</b>`,
                `class="wl-row" data-index="${i}"`)}
                ${button("discard","下書きを削除",`data-index="${i}"`)}</section>`).join("")||"<p>下書きはありません。</p>"}`);
        }
        async function resume(item){
            const latest=await store.load(item.estimate,item);
            drafts.same(latest.pending,item,item.id);
            drafts.verify(item,latest.snapshot);
            const source=item.input.filter?review.calculate(latest.snapshot,latest.snapshot,item.input.filter,
                "normal",item.input.header.rounding||"floor"):null;
            install(latest);
            draft=item;
            ref=item.estimate??null;
            transfer=ref?bridge.convert(ref):null;
            input=structuredClone(item.input);
            linked=source;
            filter=input.filter;
            const unseal=input.header.seal && input.header.seal!==state.profile?.seal;
            if(unseal)input.header.seal="";
            dirty=!!unseal;
            editor();
            const notices=[];
            if(unseal)notices.push("登録印影が変わったため押印を外しました。発行前に確認してください。");
            if(state.profile?.bank && input.header.bank!==state.profile.bank)
                notices.push("下書きの振込先が自社情報と異なります。発行前に確認してください。");
            if(notices.length)warn(Error(notices.join("\n")));
        }
        function checkCommonDate(){
            if(ref && value("commonDate"))throw Object.assign(Error("共通の取引日を「全明細に反映」するか、欄を空にしてください。"),{field:"commonDate"});
        }
        async function saveDraft(){
            checkCommonDate();
            const values=read();
            const body=$(".wl-body");
            body.inert=true;
            try{
                draft=await store.save(state,draft,makeId(),values,ref);
                input=values;
                dirty=false;
                clearWarning();
                $("#inv-save-state").textContent="下書き保存済み";
            }finally{body.inert=false;}
        }
        function fromEstimate(profile){
            transfer=bridge.convert(ref);
            const row=ref.inputs;
            const issuer=row.issuer.trim()||profile?.issuer||"";
            const matching=profile && issuer===profile.issuer.trim();
            const reg=matching?profile.reg||"":"",bank=matching?profile.bank||"":"";
            input.extra=structuredClone(transfer.extra);
            Object.assign(input.header,{issuer,reg,bank,to:row.recipient.trim(),basis:transfer.basis,
                rounding:transfer.rounding,notes:"工事名　"+row.projectName.trim()});
            dirty=true;
        }
        function sourceNote(){
            if(!ref)return "";
            const {summary,adjusted}=transfer;
            return `<section class="inv-source">
                <div class="inv-ref"><h3>元の見積</h3><span>${h(ref.inputs.number)}</span><b>第${ref.revision}版</b></div>
                <div class="inv-project">${h(ref.inputs.projectName)}</div>
                <strong><span>税込</span> ${money(summary.gross)}</strong>
                <small>${ref.status==="draft"?"見積下書きの保存時点の内容です。":""}見積の備考・印影は引き継ぎません。取引日を入力してください。</small>
                ${adjusted.length?`<p class="wl-warn">元の ${adjusted.join("・")} 行目は値引き・端数または入力形式に合わせて、見積金額で1式にまとめました。元の数量と単価は品目に表示します。</p>`:""}
                ${pair(date("commonDate","共通の取引日",""),button("dates","全明細に反映"))}
                <p role="status" id="inv-dates-state"></p></section>`;
        }
        function editor(){
            const a=input.header;
            const clients=state.snapshot.book?.clients.filter(c=>!c.archived)||[];
            const hasSeal=!!state.profile?.seal;
            const choices=clients.map(c=>[c.id,(c.label?c.label+" · ":"")+c.formal]);
            daily=linked?dailyLines({win,source:linked,adjustments:input.adjustments,escape:h,button,field,date,pair,money}):null;
            layout(ref?"見積から請求書":filter?"日報から請求書":draft?"請求下書き":"新規請求書",`${sourceNote()}
                <section><h3>請求先</h3>
                ${!filter && clients.length?select("client","取引先から入力","",[["","手入力"],...choices]):""}
                ${area("to","宛先・敬称",a.to,240,filter?"readonly":"")}
                ${field("number","請求番号",a.number,40,'autocapitalize="off"')}
                ${pair(date("issued","発行日",a.issued),date("due","支払期限（任意）",a.due))}</section>
                <section><h3>発行者</h3>
                ${area("issuer","自社名・住所・連絡先",a.issuer,500)}
                ${hasSeal?tick("seal","この請求書に押印する（HTMLに画像を含める）",!!a.seal):""}
                ${select("mode","書式",a.mode,[["qualified","適格請求書用（登録番号あり）"],["ordinary","通常の請求書（登録番号なし）"]])}
                ${field("reg","登録番号（T＋数字13桁）",a.reg,14,'autocapitalize="characters" placeholder="T"')}
                ${area("bank","振込先（発行時に必須）",a.bank,500)}
                <small>設定の「自社情報」に登録すると自動入力されます。ここでの変更は今回の請求書だけに反映します。</small>
                <small>登録状況の照会は行いません。自社名と番号をご確認ください。</small></section>
                <section><h3>明細</h3>
                ${filter?`<small>${linked.range.start} 〜 ${linked.range.end} ／ 税別</small>
                    <p>明細をタップして編集・削除できます。元の日報は変わりません。</p>
                    <div id="inv-linked">${daily.markup()}</div>
                    <small>1行でも残すと、その日報は発行時に請求済みになります。全行を削除した日報は未請求のままです。</small>`:
                    select("basis","単価の税区分",a.basis,[["","選んでください"],["out","税別"],["in","税込"]])}
                ${select("rounding","消費税の端数処理",a.rounding,[["","選んでください"],["floor","切り捨て"],["nearest","四捨五入"],["ceil","切り上げ"]])}
                <small>数量 × 単価は整数円で入力してください。税額は税率ごとに計算します。</small></section>
                <div id="inv-lines">${input.extra.map(line).join("")}</div>
                ${button("add","＋ 明細を追加")}
                <section>${area("notes","備考（任意）",a.notes,2000)}</section>
                <p>下書きはこの端末に保存できます。プレビューでこの端末の発行履歴と照合します。日付を変えた請求や別端末の発行分は個別にご確認ください。</p>`,
                `<div class="inv-status"><span id="inv-save-state" role="status"></span><output id="inv-sum"></output></div>`+
                pair(button("keep","下書き保存"),button("preview","プレビュー",primary)));
            update();
        }
        function read(){
            const header={};
            for(const k of ["number","issued","due","issuer","to","mode","reg","bank","notes","rounding"])header[k]=value(k);
            if(header.mode==="ordinary")header.reg="";
            else header.reg=header.reg.toUpperCase();
            header.seal=name("seal")?.checked?state.profile.seal:"";
            header.basis=filter?"out":value("basis");
            const extra=[...win.querySelectorAll(".inv-line")].map(el=>Object.fromEntries(
                ["date","name","qty","unit","price","category"].map(k=>[k,value(k,el)])));
            const adjustments=daily?.read();
            return {header,filter,extra,...(adjustments?.length?{adjustments}:{})};
        }
        function update(){
            name("reg").parentElement.hidden=value("mode")==="ordinary";
            const pendingDate=ref && value("commonDate");
            $("#inv-save-state").textContent=pendingDate?"取引日を反映してください":dirty?"未保存":draft?"下書き保存済み":"作成中";
            const sum=$("#inv-sum");
            try{
                const {header,extra,adjustments}=read();
                if(ref){
                    // Derive the confirmation from the rows, including after edits or a draft reload.
                    const first=extra[0]?.date;
                    $("#inv-dates-state").textContent=!pendingDate && first && extra.every(row=>row.date===first)
                        ?first.replaceAll("-","/")+" を全"+extra.length+"件に反映済み":"";
                }
                const lines=linked?edits.project(linked.lines,adjustments).filter(Boolean):[];
                const totals=ledger.amounts(header,extra,lines);
                sum.textContent="税込 "+money(totals.total);
            }catch{sum.textContent="入力中";}
        }
        function paper(doc,title,body,actions,interactive=false){
            if(interactive){
                const docView=new DOMParser().parseFromString(render(doc),"text/html");
                // Only the local renderer's escaped markup and validated PNG can enter the app.
                for(const el of docView.body.querySelectorAll("*")){
                    if(el.matches("img") && el.attributes.length===2 && el.alt==="印影" &&
                        doc.header.seal && el.getAttribute("src")===doc.header.seal)continue;
                    if(!el.matches("header,h1,h2,div,br,b,table,colgroup,col,thead,tbody,tr,th,td,section") ||
                        [...el.attributes].some(a=>!["class","data-title","style"].includes(a.name)))
                        throw Error("請求プレビューの書式を確認してください。");
                }
                layout(title,body+'<div class="inv-paper" aria-label="請求書プレビュー"></div>',actions);
                $(".wl-body").classList.add("inv-preview");
                const root=$(".inv-paper").attachShadow({mode:"open"});
                const style=docView.head.querySelector("style");
                // Scope body to the preview without rewriting tbody in mobile tables.
                style.textContent=style.textContent.replace(/^body(?=\s*\{)/gm,".sheet");
                const sheet=document.createElement("div");
                sheet.className="sheet";
                sheet.append(...docView.body.childNodes);
                root.append(style,sheet);
                bindPreview(root);
            }else{
                layout(title,`${body}<iframe title="請求書" sandbox="allow-same-origin allow-modals"></iframe>`,actions);
                $("iframe").srcdoc=render(doc);
            }
        }
        function backToEditor(key,index){
            editor();
            $(".wl-body").scrollTop=scroll;
            if(!key)return;
            const el=editorField(key,index);
            el?.focus({preventScroll:true});
            el?.scrollIntoView({block:"center"});
        }
        // Bind the preview DOM only. No edit hooks or script in the shared HTML.
        function bindPreview(doc){
            const focus=(el,key,index)=>{
                if(!el)return;
                el.style.cursor="pointer";
                el.tabIndex=0;
                el.setAttribute("role","button");
                const edit=()=>{if(!busy)backToEditor(key,index);};
                el.addEventListener("click",edit);
                el.addEventListener("keydown",e=>{
                    if(e.key==="Enter" || e.key===" "){e.preventDefault();edit();}
                });
            };
            focus(doc.querySelector(".meta"),"number");
            if(!filter)focus(doc.querySelector(".to"),"to");
            focus(doc.querySelector(".from"),"issuer");
            focus(doc.querySelector(".rates"),"rounding");
            const fields=["date","name","qty","price","category","price"];
            doc.querySelectorAll(".items tbody tr").forEach((tr,i)=>{
                [...tr.cells].forEach((td,j)=>{
                    if(j===4 && preview.lines[i].sourceType==="worklog")focus(td,"rounding");
                    else focus(td,fields[j],i);
                });
            });
            const notes=["due","bank","notes"].filter(k=>preview.header[k]);
            doc.querySelectorAll(".note").forEach((el,i)=>focus(el,notes[i]));
        }
        function adjustmentNote(doc,confirmChanges=true){
            const source=doc.originalLines;
            const final=doc.lines.filter(l=>l.sourceType==="worklog");
            const kept=new Set(final.map(l=>l.sourceId));
            const unbilled=new Set(source.map(l=>l.sourceId)).size-kept.size;
            const total=rows=>money(rows.reduce((sum,l)=>sum+BigInt(l.amount),0n));
            const byId=new Map(source.map(l=>[l.id,l]));
            const printed=new Map(final.map(l=>[l.id,l]));
            const describe=l=>h(l.date+" "+l.name+" "+l.qty+l.unit+" × "+l.price+"円")+"　"+money(l.amount);
            const list=doc.adjustments.map(({id,row})=>
                `<li>${describe(byId.get(id))}<br>→ ${row?describe(printed.get(id)):"請求から削除"}</li>`);
            return `<details id="inv-changes"><summary>日報分の変更（税別）　${total(source)} → ${total(final)}</summary>
                <ul>${list.join("")}</ul></details>
                ${confirmChanges?`<small>日報${kept.size}件が請求済みになります。${unbilled?"全行を外した"+unbilled+"件は未請求のままです。":""}一部だけ削除した明細は次回に繰り越されません。</small>
                ${tick("reconcile","日報からの変更と請求対象を確認した")}`:""}`;
        }
        function reviewInput(){
            checkCommonDate();
            scroll=$(".wl-body").scrollTop;
            input=read();
            preview=ledger.compose(state.snapshot,input,ref);
            const a=preview.header;
            if(rows.some(i=>i.doc.header.number.toUpperCase()===a.number.toUpperCase()))
                throw Object.assign(Error("この請求番号は使用済みです。別の番号を入力してください。"),{field:"number"});
            paper(preview,"発行前の確認",`<section><small>${h(a.number)} ／ ${preview.lines.length}明細</small>
                <strong>税込 ${money(preview.total)}</strong>
                ${ref?`<small>元見積 ${h(ref.inputs.number)} 第${ref.revision}版 ／ 税込 ${money(transfer.summary.gross)}</small>`:""}
                ${preview.edited || transfer?.adjusted.length?tick("reconcile",preview.edited?
                    "見積から変更した宛先・明細・税設定と金額を照合した":"1式にまとめた明細と元の見積金額を照合した"):""}
                ${overlap.preview(preview,rows)}
                ${preview.version===3?adjustmentNote(preview):""}
                ${a.bank?"":'<p class="wl-warn">発行には振込先の入力が必要です。</p>'}
                <small>下にスクロールして明細と振込先をご確認ください。明細をタップすると編集に戻ります。</small>
                ${tick("checked","宛先・取引日・税率・金額・重複の有無を確認した")}</section>`,
                pair(button("edit","編集に戻る"),a.bank?button("issue","発行を確定",primary):button("bank","振込先を入力",primary)),true);
        }
        function original(item,message=""){
            selected=item;
            const {doc,voided}=item;
            const a=doc.header;
            if(voided){
                layout("取消済み",`<section><b>${h(a.number)}　${money(doc.total)}</b>
                    <p>${h(a.to)}</p><p>取消理由　${h(voided.reason)}</p>
                    ${overlap.recorded(item)}
                    <p>この番号は再利用できません。</p></section>
                    <section><h3>取消時の明細</h3>${doc.lines.map(l=>`<div class="inv-linked">
                    <b>${h(l.name)}</b><small>${l.date}　${l.qty} ${h(l.unit)} × ${money(l.price)}　${money(l.amount)}</small></div>`).join("")}</section>`,
                    button("list","履歴に戻る"));
                return;
            }
            paper(doc,"発行済みの請求書",`<section><p role="status">${h(message)}</p>
                <b>${h(a.number)}　${money(doc.total)}</b>
                ${doc.estimate?`<small>元見積 ${h(doc.estimate.inputs.number)} 第${doc.estimate.revision}版${doc.edited?"（転記後に変更あり）":""}</small>`:""}
                ${doc.version===3?adjustmentNote(doc,false):""}
                ${overlap.recorded(item)}
                ${pair(button("save","HTMLを保存"),button("share","ファイルを共有"))}
                ${button("print","印刷・PDF保存",primary)}
                <small>印刷画面でPDFを保存できます。開けない場合は保存したHTMLを開いて印刷してください。</small>
                <details><summary>この発行を取り消す</summary>
                ${area("reason","取消理由", "",300)}
                <p>番号と原本は履歴に残ります。関連する日報は再び請求対象になります。送付先への通知は行いません。</p>
                ${button("void","理由を記録して取り消す")}</details></section>`,button("list","発行履歴へ"));
        }
        async function exportFile(act){
            const latest=await store.load();
            if(canonical(latest.ledger)!==canonical(state.ledger))throw Error(ledger.stale);
            const doc=selected.doc;
            const fileName="invoice-"+doc.header.number+".html";
            if(act==="print"){
                const frame=$("iframe");
                if(frame.contentDocument?.readyState!=="complete" || !frame.contentDocument.querySelector("table"))
                    throw Error("読み込みが終わってから、もう一度お試しください。");
                frame.contentWindow.print();
                return;
            }
            const type="text/html;charset=utf-8",html=render(doc);
            if(act==="save"){download(html,fileName,type);return;}
            const files=[new File([html],"tc-"+fileName,{type:"text/html"})];
            if(!navigator.share || !navigator.canShare?.({files}))
                throw Error("ファイル共有に対応していません。「HTMLを保存」をお使いください。");
            try{await navigator.share({files});}
            catch(err){if(err.name!=="AbortError")throw Error("共有画面を開けません。「HTMLを保存」をお使いください。");}
        }
        async function act(key,b){
            if(key==="dates" && ref){
                const common=value("commonDate");
                const controls=[...win.querySelectorAll(".inv-line [name=date]")];
                if(!common)throw Object.assign(Error("共通の取引日を選んでから「全明細に反映」を押してください。"),{field:"commonDate"});
                if(!controls.length)throw Error("取引日を反映する明細を追加してください。");
                if(controls.some(el=>el.value && el.value!==common) && !confirm("入力済みの取引日も置き換えますか？"))return;
                for(const el of controls)el.value=common;
                name("commonDate").value="";
                clearWarning();
                dirty=true;
                update();
            }else if(key==="keep")await saveDraft();
            else if(key==="resume")await resume(state.pending[Number(b.dataset.index)]);
            else if(key==="discard"){
                const item=state.pending[Number(b.dataset.index)];
                if(!confirm((item.input.header.number||"番号なし")+" の下書きを削除しますか？発行履歴と日報は残ります。"))return;
                install(await store.discard(item));
                showDrafts();
            }else if(key==="add"){
                const lines=$("#inv-lines");
                lines.insertAdjacentHTML("beforeend",line());
                dirty=true;
                lines.lastElementChild.scrollIntoView({block:"center"});
                update();
            }else if(key==="remove"){
                const el=b.closest(".inv-line");
                if(value("name",el) && !confirm("この行を削除しますか？"))return;
                clearWarning();
                el.remove();
                dirty=true;
                update();
            }else if(["omit-row","restore-row"].includes(key)){
                if(daily.act(key,b)){
                    dirty=true;
                    clearWarning();
                    update();
                }
            }else if(key==="preview")reviewInput();
            else if(key==="bank")backToEditor("bank");
            else if(key==="edit")backToEditor();
            else if(key==="issue"){
                if(!name("checked").checked || ["separate","reconcile"].some(k=>name(k) && !name(k).checked))
                    throw Error("確認欄にチェックを入れてください。");
                if(!confirm(humanConfirm(preview)))return;
                const decision=name("separate")?.checked?value("separateReason"):null;
                install(await store.issue(state,input,preview,draft,ref,decision));
                dirty=false;
                notify();
                original(rows[0],"この端末に原本を保存しました。ファイル保存・送付は別途行ってください。");
            }else if(key==="list"){
                install(await store.load());
                list();
            }else if(key==="original"){
                const item=rows[Number(b.dataset.index)];
                const latest=await store.load();
                if(canonical(latest.ledger)!==canonical(state.ledger))throw Error(ledger.stale);
                original(item);
            }else if(key==="void"){
                const reason=value("reason");
                if(!reason)throw Error("取消理由を入力してください。");
                if(!confirm("請求番号 "+selected.doc.header.number+" を取り消しますか？"))return;
                install(await store.cancel(state,selected.doc.header.number,reason));
                notify();
                list();
            }else if(["print","save","share"].includes(key))await exportFile(key);
        }
        win.addEventListener("cancel",e=>{e.preventDefault();leave();});
        win.addEventListener("click",async e=>{
            e.stopPropagation();
            const b=e.target.closest("[data-inv]");
            if(!b || busy)return;
            if(b.dataset.inv==="close"){leave();return;}
            busy=true;
            try{await act(b.dataset.inv,b);}
            catch(err){warn(err);}
            finally{busy=false;}
        });
        for(const event of ["input","change"])win.addEventListener(event,e=>{
            e.stopPropagation();
            if(!$("#inv-lines"))return;
            dirty=true;
            daily?.refresh(e.target);
            if(e.target.hasAttribute("aria-invalid") ||
               e.target.name==="client" && name("to")?.hasAttribute("aria-invalid") ||
               e.target.name==="mode" && name("reg")?.hasAttribute("aria-invalid"))clearWarning();
            if(e.target.name==="issuer" && name("seal")?.checked){
                name("seal").checked=false;
                warn(Error("自社情報を変更したため印影を外しました。"));
            }
            if(event==="change" && e.target.name==="seal" && name("seal").checked &&
                value("issuer")!==state.profile.issuer.trim() &&
                !confirm("登録した自社情報と異なります。この請求書に押印しますか？"))name("seal").checked=false;
            if(e.target.name==="client" && value("client")){
                name("to").value=recipient(state.snapshot.book.clients.find(c=>c.id===value("client")));
            }
            update();
        });
        layout("請求書","読み込み中…");
        win.showModal();
        window.addEventListener("beforeunload",before);
        try{
            if(estimate)ref=bridge.reference(estimate);
            install(await store.load(ref));
            if(history){list();return;}
            if(draftList){showDrafts();return;}
            if(filter){
                linked=review.calculate(prior,state.snapshot,filter,"normal",rounding);
                if(linked.unverified.length)throw Error("交通費を確認してください。");
            }
            const a=state.profile;
            input={filter,extra:filter?[]:[{date:"",name:"",qty:"1",unit:"",price:"",category:"normal"}],
                header:{number:nextNumber(rows,state.pending),to:linked?.recipient||"",issuer:a?.issuer||"",
                    issued:today(),due:"",mode:"qualified",reg:a?.reg||"",seal:"",bank:a?.bank||"",notes:"",
                    basis:filter?"out":"",rounding}};
            if(ref)fromEstimate(a);
            editor();
            if(ref && (a?.reg || a?.bank) && input.header.issuer!==a.issuer.trim())
                warn(Error("見積と登録済みの自社情報が異なるため、登録番号・振込先を自動入力しませんでした。発行者を確認してください。"));
        }catch(err){layout("請求書","");warn(err);}
        finally{busy=false;}
    }
    return {open};
}
function humanConfirm(doc){
    return doc.header.number+"　"+money(doc.total)+"\n"+doc.header.to+
        "\nこの端末で発行し、原本を固定しますか？"+(doc.filter?"\n請求済みの日報は取り消すまで編集できません。":"");
}
module.exports={invoices};
