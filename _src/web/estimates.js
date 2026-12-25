"use strict";
const estimate = require("../dist/estimate.js");
const {documents} = require("../dist/document-store.js");
const {quoteDate, quoteTaxLabels} = require("../dist/output.js");
const {canonical} = require("../dist/storage-validation.js");

const $ = id => document.getElementById(id);
const taxes = Object.entries(quoteTaxLabels);
const basis = [["exclusive","税抜"],["inclusive","税込"]];
const money = n => "¥"+n.toLocaleString("ja-JP");

function estimates({trial,makeId,escape,select,rounding,download,preview}) {
    const store = documents(estimate,trial);
    const notice = trial ? "試用中のため再読み込みで見積は消えます。" :
        "このブラウザだけに保存します。現場のバックアップには含まれません。";
    let onCopySaved=null, prior=null, input=null, id=null, baseline="", pending=false, origin="", returnY=0;
    const issued = () => prior?.status==="issued";
    const active = () => !!$("estimate-form");
    const dirty = () => active() && !issued() && canonical(input)!==baseline;
    const today = () => quoteDate(new Date().toISOString());
    const number = () => "Q-"+today().replaceAll("-","")+"-"+makeId().slice(0,8).toUpperCase();
    const action = (key,label,attrs="")=>`<button type="button" data-doc="${key}" ${attrs}>${label}</button>`;

    function entry() {
        return `<section class="panel est-entry"><h2>見積書</h2>
          <div class="actions">${action("new","＋ 新規見積",'class="primary"')}${action("list","保存した見積")}</div>
          <p class="note">現場やマスターの登録なしで作成できます。</p>
          <p id="est-error" class="note warning" role="alert" hidden></p></section>`;
    }
    function openHost() {
        if ($("estimates").hidden) returnY=window.scrollY;
        $("out-standard").hidden=true;
        $("estimates").hidden=false;
    }
    function home() {
        $("estimates").replaceChildren();
        $("estimates").hidden=true;
        $("out-standard").hidden=false;
        prior=input=id=null;
        window.scrollTo(0,returnY);
    }
    function message(text,warning=false) {
        const box=$("est-message") || $("est-error");
        if(!box)return;
        box.hidden=!text;
        box.textContent=text;
        box.classList.toggle("warning",warning);
        if(warning)box.scrollIntoView({block:"nearest"});
    }
    function statusBox(){
        return '<p id="est-message" class="note" role="status" hidden></p>';
    }
    function leave() {
        return !dirty() || window.confirm("この見積の未保存の変更を破棄しますか？");
    }
    window.addEventListener("beforeunload",ev=>{
        if(dirty() || pending){ev.preventDefault();ev.returnValue=true;}
    });
    function item(record) {
        const d=record.inputs;
        let amount="入力途中";
        try { amount=money((record.original || estimate.calculate(d)).summary.gross); }
        catch { /* Incomplete drafts may be reopened and corrected. */ }
        return `<button type="button" class="panel est-row" data-doc="open" data-id="${escape(record.id)}">
           <span>${record.status==="issued"?"発行済み":"下書き"}　${escape(d.date)}　${escape(d.number)}</span>
           <strong>${escape(d.projectName || "工事名未入力")}</strong>
           <b>${amount}</b><small>${escape(d.recipient || "宛先未入力")}</small></button>`;
    }
    let records=[];
    async function list(){
        const {found,invalid}=await store.list();
        openHost();
        records=found;
        prior=input=id=null;
        $("estimates").innerHTML=`<div class="section-head"><h2>保存した見積</h2>${action("back","出力へ")}</div>
          <div class="actions">${action("new","＋ 新規見積",'class="primary"')}${action("list","一覧を更新")}</div>
          <p class="note">${notice}</p>${statusBox()}
          <div class="est-list">${found.map(item).join("") || '<p class="muted">開ける見積はありません。</p>'}</div>`;
        if(invalid)message(invalid+"件の保存内容を検証できないため、編集と出力を停止しました。",true);
        window.scrollTo(0,0);
    }
    function field(object,key,label,options={}) {
        const {type="text",wide=false,numeric=false,choices}=options;
        const value=object[key], limit=(object===input?estimate.header:estimate.line)[key];
        const attrs=`name="${key}" maxlength="${limit}" autocomplete="off"`;
        let control;
        if(choices)control=select(key,choices,value);
        else if(type==="textarea")control=`<textarea ${attrs} rows="${key==="notes"?3:2}">\n${escape(value)}</textarea>`;
        else control=`<input ${attrs} type="${type}" value="${escape(value)}" ${numeric?'inputmode="decimal"':""} ${type==="date"?'min="1900-01-01" max="9999-12-31"':""}>`;
        return `<label class="${wide?"est-wide":""}">${label}${control}</label>`;
    }
    function row(r,i,expanded) {
        const control=(key,label,disabled=false)=>action(key,label,disabled?"disabled":"");
        return `<details class="panel est-line" data-row="${i}" ${expanded?"open":""}>
          <summary><span>${i+1}. <strong>${escape(r.name || "品名を入力")}</strong></span><b></b></summary>
          <div class="est-grid">
          ${field(r,"name","品名",{wide:true})}
          ${field(r,"specification","仕様（任意）",{wide:true})}
          ${field(r,"quantity","数量",{numeric:true})}${field(r,"unit","単位")}
          ${field(r,"unitPrice","単価（円）",{numeric:true})}${field(r,"discount","値引き（円・任意）",{numeric:true})}
          ${field(r,"taxCategory","税区分",{choices:taxes})}<div class="est-amount"><small>値引き後</small><strong></strong></div>
          </div>
          <div class="actions">${control("up","↑ 上へ",i===0)}${control("down","↓ 下へ",i===input.lines.length-1)}${control("remove","削除")}</div>
        </details>`;
    }
    function drawRows(expanded) {
        $("est-lines").innerHTML=input.lines.map((r,i)=>row(r,i,expanded.has(r))).join("");
    }
    function edit(documentId,data,saved=null,source="") {
        openHost();
        prior=saved;
        id=documentId;
        input=structuredClone(data);
        origin=source;
        onCopySaved=null;
        baseline=saved || !source ? canonical(input) : "";
        const locked=issued();
        const fromCalc=input.sourceRevision!==null;
        const title=locked?"発行済みの見積":saved?"見積を編集":source==="copy"?"見積を複製":"見積を作成";
        $("estimates").innerHTML=`<div class="section-head"><h2>${title}</h2><span class="mono">ESTIMATE</span></div>
          <div class="est-tools">
            <div class="actions">${action("back",saved?"一覧へ":"戻る")}
            ${locked?action("copy","複製して編集"):action("save","下書き保存")}
            ${action("preview",locked?"原本を見る":"プレビュー",'class="primary"')}</div>
            <div class="est-total"><span id="est-state"></span><strong id="est-gross"></strong></div>${statusBox()}
          </div>
          <p class="note">${locked?"発行時の内容を保持しています。変更するときは複製してください。":
            fromCalc?"材料・費用からコピーした見積です。ここでの変更は元の現場に反映されません。":"明細は自由に入力できます。下書きは入力途中でも保存できます。"}</p>
          <form id="estimate-form" class="form" novalidate>
            <fieldset ${locked?"disabled":""}>
              <div class="panel est-grid">
                ${field(input,"projectName","工事名",{wide:true})}
                ${field(input,"recipient","宛先・敬称",{wide:true,type:"textarea"})}
                ${field(input,"issuer","自社名・住所・連絡先",{wide:true,type:"textarea"})}
                ${field(input,"number","見積番号",{wide:true}) }${field(input,"date","作成日",{type:"date"})}
                ${field(input,"validity","有効期限（任意）") }${field(input,"priceBasis","単価・値引きの区分",{choices:basis,wide:true})}
                ${field(input,"lineRounding","明細の端数",{choices:rounding})}${field(input,"taxRounding","消費税の端数",{choices:rounding})}
              </div>
              <div class="section-head"><h2>明細</h2><span class="muted" id="est-count"></span></div>
              <div id="est-lines"></div>
              ${locked?"":'<div class="actions">'+action("add","＋ 明細を追加")+'</div>'}
              <p class="note">数量×単価の端数を処理し、値引き後の金額を税区分ごとに集計します。</p>
              ${field(input,"notes","備考（見積書に表示）",{wide:true,type:"textarea"})}
            </fieldset>
          </form>
          <section class="panel est-results">
            <h2>見積合計</h2><div id="est-summary"></div>
            <div class="actions">${action("preview",locked?"原本を見る":"プレビュー・発行",'class="primary"')}
            ${action("csv","明細 CSV")}</div>
            ${!locked?'<div class="actions" id="est-copy" '+(saved?'':'hidden')+'>'+action("copy","この見積を複製")+'</div>':""}
            <p class="note">${notice} ファイルの保存・共有では発行は確定しません。</p>
          </section><dialog id="est-document" aria-label="見積書のプレビュー"></dialog>`;
        drawRows(new Set(input.lines.length===1 || !saved && !source?[input.lines[0]]:[]));
        const form=$("estimate-form");
        form.onsubmit=ev=>ev.preventDefault();
        form.oninput=form.onchange=ev=>{
            if(locked || pending)return;
            const row=ev.target.closest("[data-row]");
            const obj=row ? input.lines[Number(row.dataset.row)] : input;
            if(!Object.hasOwn(obj,ev.target.name) || obj[ev.target.name]===ev.target.value)return;
            obj[ev.target.name]=ev.target.value;
            if(row)row.querySelector("summary strong").textContent=obj.name || "品名を入力";
            message("");
            refresh();
        };
        refresh();
        window.scrollTo(0,0);
    }
    function refresh() {
        const state=issued()?"発行済み":dirty()?"未保存":prior?"保存済み":"新規";
        $("est-state").textContent=(trial?"試用 · ":"")+state;
        $("est-count").textContent=input.lines.length+"件";
        let result;
        try {
            result=prior?.original || estimate.calculate(input);
            const {net,tax,gross,taxBreakdown}=result.summary;
            $("est-gross").textContent="税込 "+money(gross);
            $("est-summary").innerHTML=taxBreakdown.map(t=>`<div class="est-tax">
                <strong>${quoteTaxLabels[t.category]}</strong>
                <span>税抜 ${money(t.net)}</span><span>税 ${money(t.tax)}</span><b>税込 ${money(t.gross)}</b></div>`).join("")+
                `<div class="est-total"><span>税抜 ${money(net)}　消費税 ${money(tax)}</span><strong>税込 ${money(gross)}</strong></div>`;
        } catch (e) {
            $("est-gross").textContent="合計 未算出";
            $("est-summary").textContent=e.message;
        }
        $("est-lines").querySelectorAll("[data-row]").forEach((row,i)=>{
            let amount = "—";
            if(result) amount=money(result.snapshot.lines[i].amount-result.discounts[i]);
            else {
                // Missing header fields or another unfinished row must not
                // hide the valid amounts. Never total an incomplete estimate.
                try { amount=money(estimate.lineAmount(input,i)); } catch { /* Incomplete line. */ }
            }
            row.querySelector("summary b").textContent=amount;
            row.querySelector(".est-amount strong").textContent=amount;
        });
    }
    function modify(key,button) {
        const rows=input.lines;
        const open=new Set(Array.from($("est-lines").querySelectorAll("details[open]"),r=>rows[r.dataset.row]));
        let pos=Number(button.closest("[data-row]")?.dataset.row);
        if(key==="add") {
            pos=rows.push(estimate.newLine())-1;
        } else if(key==="remove") {
            if(!window.confirm((pos+1)+"行目を削除しますか？"))return;
            rows.splice(pos,1);
            if(!rows.length)rows.push(estimate.newLine());
            pos=Math.min(pos,rows.length-1);
        } else {
            const dest=pos+(key==="up"?-1:1);
            if(!rows[dest])return;
            [rows[pos],rows[dest]]=[rows[dest],rows[pos]];
            pos=dest;
        }
        open.add(rows[pos]);
        drawRows(open);
        message("");refresh();
        const row=$("est-lines").children[pos];
        row.scrollIntoView({block:"start"});
        if(key==="add")row.querySelector("input").focus({preventScroll:true});
    }
    function focusError(err){
        if(!err.field || !active())return;
        const [index,name]=err.field.split(".");
        const parent=name?$("est-lines").children[Number(index)]:$("estimate-form");
        if(name)parent.open=true;
        const field=parent.querySelector('[name="'+(name||index)+'"]');
        if(field){field.focus({preventScroll:true});field.scrollIntoView({block:"center"});}
    }
    function begin(snapshot,header,copied) {
        const data=estimate.fromCalc(snapshot,header,number());
        edit(makeId(),data,null,"calc");
        onCopySaved=copied;
    }
    async function save(issue) {
        const next=estimate.prepare(id,prior,input,issue,new Date().toISOString());
        const saved=await store.save(prior,next);
        prior=saved;
        baseline=canonical(saved.inputs);
        onCopySaved?.();
        onCopySaved=null;
        if(issue)edit(id,saved.inputs,saved);
        else {
            $("estimates").querySelector(".section-head h2").textContent="見積を編集";
            $("estimates").querySelector('[data-doc=back]').textContent="一覧へ";
            $("est-copy").hidden=false;
            refresh();
        }
        message(trial?"試用中の記録です。再読み込みで消えます。":issue?"発行を確定し、原本を保存しました。":"この端末に下書きを保存しました。");
    }
    function fileName(ext) {
        return input.number.trim().replace(/[^\p{L}\p{N}_-]/gu,"_")+"."+ext;
    }
    function shareItem(html) {
        try {
            const file=new File([html],"tc-"+fileName("html"),{type:"text/html"});
            if(navigator.share && navigator.canShare?.({files:[file]}))return file;
        } catch { /* Local file download remains available. */ }
    }
    function view(result,button) {
        const data=estimate.render(result,"html"), doc=$("est-document");
        preview({data},doc,button,bar=>{
            const controls=document.createElement("div");
            controls.className="est-output";
            const item=shareItem(data);
            controls.innerHTML=action("html","HTML保存")+(item?action("share","共有"):"")+
                (issued()?"":action("issue",trial?"試用で確定":"発行確定",'class="primary"'));
            bar.lastElementChild.remove();
            bar.querySelector("span").textContent=issued()?"発行済み":"発行前";
            bar.append(controls);
            // Keep the displayed amount and the operation bound to the same
            // inputs, including edits made while a preview is open.
            const shown=canonical(result);
            controls.onclick=e=>{
                const b=e.target.closest("button");
                if(!b || pending)return;
                e.stopPropagation();
                const key=b.dataset.doc;
                if(key==="issue" && !window.confirm("見積番号 "+result.snapshot.documentId+"、税込 "+money(result.summary.gross)+
                    " で発行を確定しますか？\n確定後の変更には複製が必要です。"))return;
                doc.close();
                run(async()=>{
                    await store.current(prior);
                    if(canonical(prior?.original || estimate.calculate(input))!==shown)
                        throw Error("見積が変更されました。もう一度確認してください。");
                    if(key==="issue")return save(true);
                    if(key==="html")return download(data,fileName("html"),"text/html;charset=utf-8");
                    try { await navigator.share({files:[item]}); }
                    catch (error) {
                        if(error.name!=="AbortError")throw Error("共有できません。プレビューからHTML保存をお試しください。");
                    }
                });
            };
        });
    }
    async function run(fn) {
        if(pending)return;
        pending=true;
        const host=$("estimates");
        try {
            message("");
            // Keep the dialog and focus usable. Only lock the form while a
            // read/write is in flight. Never replace it after a failed write.
            const task=fn();
            if(task?.then){
                const form=$("estimate-form");
                if(form)form.inert=true;
                host.setAttribute("aria-busy","true");
                try { await task; }
                finally { if(form)form.inert=false; }
            }
        } catch(e) {
            message(e.name==="QuotaExceededError"?"端末の空き容量が足りません。入力は残っています。":e.message,true);
            focusError(e);
        } finally {
            host.removeAttribute("aria-busy");
            pending=false;
        }
    }
    function click(button){
        const key=button.dataset.doc;
        const host=$("estimates");
        if(!host || pending || $("est-document")?.open)return;
        run(()=>{
            if(key==="new")return edit(makeId(),estimate.blank(number(),today()));
            if(key==="back"){
                if(!leave())return;
                if(prior || origin==="copy")return list();
                return home();
            }
            if(key==="list")return list();
            if(key==="open"){
                const selected=records.find(r=>r.id===button.dataset.id);
                if(!selected)throw Error("見積を選び直してください。");
                return store.current(selected).then(()=>edit(selected.id,selected.inputs,selected));
            }
            if(!active())return;
            if(key==="copy"){
                if(dirty())throw Error("複製する前に下書きを保存してください。");
                return store.current(prior).then(()=>edit(makeId(),
                    {...structuredClone(input),number:number(),date:today()},null,"copy"));
            }
            if(key==="preview" || key==="csv"){
                const result=prior?.original || estimate.calculate(input);
                return store.current(prior).then(()=>{
                    if(key==="preview")view(result,button);
                    else download(estimate.render(result,"csv"),fileName("csv"),"text/csv;charset=utf-8");
                });
            }
            if(issued())return;
            if(key==="save")return save(false);
            if(["add","remove","up","down"].includes(key))modify(key,button);
        });
    }
    return {entry,begin,click,leave,active,get pending(){return pending;}};
}
exports.estimates=estimates;
