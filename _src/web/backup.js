"use strict";
const backup=require("../dist/backup.js");
const {supported}=require("../dist/recovery.js");

const button=(key,label,primary=false)=>
    `<button type="button" data-safe="${key}"${primary?' class="primary"':""}>${label}</button>`;
const scope="全現場・履歴・削除済み現場・現場マスター・保存した見積（下書きと発行原本）・自社情報・印影・取引先・本体の日報と締め条件・請求下書き・請求原本と取消履歴";
function settings(shared=null){
    if(shared)return `<section class="panel safe-panel"><h3>一括バックアップ</h3>
        <p class="note">この画面の保存内容を暗号化して控えにします。同期とは別に端末の外へ保管してください。</p>
        <button class="primary" data-backup="create">バックアップを作成</button>
        ${shared.canSeed?'<button data-backup="restore">空の共有領域に初回取込</button>':""}</section>`;
    return `<section class="panel safe-panel"><h3>一括バックアップ</h3>
      <p class="note">${scope}を暗号化してまとめます。未保存の入力、PDF、Worklog試用版は対象外です。</p>
      ${supported()?'<button class="primary" data-backup="create">バックアップを作成</button>'+
        '<button data-backup="restore">ファイルを確認・復元</button>':
        '<p class="warning">この環境では一括バックアップは使えません。最新版のSafariなどでHTTPSのTCSを開いてください。</p>'}
      <p class="note">端末外の自分だけが使える場所にも保存してください。自動保存・同期はしません。</p></section>`;
}
function controls(restore){
    const file=restore?'<label>一括ファイル（.tcs）<input id="safe-file" type="file"></label>':"";
    const password=(id,label)=>`<label>${label}<input type="password" id="${id}" maxlength="256"
        autocomplete="${restore?"off":"new-password"}" autocapitalize="off" spellcheck="false"></label>`;
    return `<p class="note">${restore?
        "自分で作成した一括ファイルを選んでください。確認だけではデータは変わりません。":
        "内部原価・印影を含む自分用の復旧ファイルです。取引先には送らないでください。"}</p>
      ${file}${password("safe-password",restore?"作成時のパスワード":"パスワード（12文字以上）")}
      ${restore?"":password("safe-repeat","確認のため再入力")+
        '<p class="note warning">忘れると復元できません。長く推測されにくいパスワードを使い、ファイルとは別に保管してください。</p>'}
      ${button("prepare",restore?"内容を確認":"暗号化して作成",true)}`;
}
const yen=n=>n===null?"未設定":"¥"+BigInt(n).toLocaleString("ja-JP");
const signed=n=>n.startsWith("-")?"−"+yen(n.slice(1)):(n==="0"?"":"＋")+yen(n);
function costPreview(diff,escape){
    const {from,to,delta,changes,revisionBefore,revisionAfter}=diff;
    let note="";
    if(revisionBefore>revisionAfter)note=revisionAfter?
        `日報の版が戻ります（第${revisionBefore}版 → 第${revisionAfter}版）。`:"復元後は端末の日報がすべてなくなります。";
    if(!changes.length)return note?`<p class="warning">${note}</p>`:"";
    const line=row=>{
        if(!row)return "外注記録なし";
        const {date,client,site,cost,state,amount}=row;
        return escape([date,client,site,cost.vendor,state].filter(Boolean).join(" ／ ")+
            "　"+cost.quantity+cost.unit+" × "+yen(cost.unitRateYen||null)+" ＝ "+yen(amount));
    };
    const removed=changes.filter(c=>c.from?.counted && !c.to?.counted).length;
    if(removed)note+=`集計から外れる外注が${removed}件あります。`;
    return `<details id="safe-costs"><summary><strong>日報の外注費（税別）</strong>
        <small>端末 ${yen(from)} → 復元後 ${yen(to)}<br>差額 ${signed(delta)} ／ 内訳 ${changes.length}件</small>
        ${note?`<small>${note}</small>`:""}</summary>
        <p class="note">全期間の実績を集計します。予定・下書き・対象外は含みません。</p>
        <ul>${changes.map(c=>`<li>端末　${line(c.from)}<br>復元後　${line(c.to)}<br>集計差額　${signed(c.delta)}</li>`).join("")}</ul></details>`;
}
function estimatePreview({from,to,delta,blocked,changes},escape){
    if(!changes.length)return "";
    function line(r){
        if(!r)return "原本なし";
        const label=[r.number||"番号なし",r.date||"日付未入力",r.recipient||"宛先未入力",
            r.projectName||"工事名未入力"].join(" ／ ");
        return escape(label)+"<br><b>"+(r.gross===null?"下書き（未発行）":"税込 "+yen(r.gross))+"</b>";
    }
    const items=changes.map(c=>{
        const reason=[c.reason,...c.fields].join(" ／ ");
        return `<li><strong>${escape(reason)}</strong>
            <div>端末　${line(c.from)}</div><div>ファイル　${line(c.to)}</div>
            <small>原本合計への影響　${signed(c.delta)}</small></li>`;
    });
    return `<details id="safe-estimates"${blocked?" open":""}>
        <summary><strong>発行済み見積（税込）</strong>
        <small>端末 ${yen(from)} → ファイル ${yen(to)}<br>差額 ${signed(delta)} ／ 内訳 ${changes.length}件</small></summary>
        <ul>${items.join("")}</ul></details>`;
}
function changes(before,payload,estimates,escape){
    const history=w=>[...w.projects,...w.deletedProjects||[]].reduce((n,p)=>n+p.history.length,0);
    const row=({label,before,after,added,changed,removed})=>{
        const lines=[["追加",added],["変更",changed],["削除",removed]].filter(([,items])=>items.length);
        const title=`<strong>${label}</strong><span>${before} → ${after}件</span>`;
        if(!lines.length)return `<div class="safe-line">${title}</div>`;
        return `<details><summary>${title}<small>${lines.map(([l,a])=>l+" "+a.length+"件").join(" ／ ")}</small></summary>
          ${lines.map(([l,a])=>`<b>${l}</b><ul>${a.map(name=>`<li>${escape(name)}</li>`).join("")}</ul>`).join("")}</details>`;
    };
    const warning=estimates.blocked?`<div id="safe-blocked" role="alert">
        <strong>発行済みの見積を保護するため、復元できません。</strong>
        <p>端末のデータは変更していません。下の違いを確認し、この画面を閉じて別の控えを選んでください。</p></div>`:"";
    return `${warning}<div><strong>端末 → ファイル</strong><p class="note">作成日時　${new Date(payload.createdAt).toLocaleString("ja-JP")}</p>
      <p class="note">変更のある項目をタップすると内訳が開きます。</p></div>
      <div class="safe-list">${estimatePreview(estimates,escape)}
        ${costPreview(backup.costDiff(before,payload.data),escape)}
        ${backup.diff(before,payload.data).map(row).join("")}
        <div class="safe-line"><strong>現場の履歴</strong><span>${history(before.workspace)} → ${history(payload.data.workspace)}版</span></div>
      </div>`;
}
async function readFile(file){
    if(!file)throw Error("ファイルを選択してください。");
    if(file.size>backup.limit)throw Error("一括ファイルの上限は64 MBです。");
    try{
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(bytes.length===file.size)return bytes;
    }catch{ /* An available file name does not guarantee local access to the bytes. */ }
    throw Error("ファイルを読み取れません。端末にダウンロード済みか確認し、必要なら通信を戻して選び直してください。");
}
function open({restore,session,workspace,escape,download,done}){
    if(!supported() || document.getElementById("safe-dialog"))return;
    const dialog=document.createElement("dialog");
    dialog.id="safe-dialog";
    dialog.setAttribute("aria-labelledby","safe-title");
    dialog.innerHTML=`<div class="party-head"><h2 id="safe-title">${restore?"確認・復元":"一括バックアップ"}</h2>
        ${button("close","閉じる")}</div>
        <div class="party-body">${controls(restore)}</div><p class="note warning" role="status" hidden></p>`;
    const get=selector=>dialog.querySelector(selector);
    const body=get(".party-body"), status=get("[role=status]");
    let pending=false,before,incoming,bytes,file,verified=false;
    function close(){
        before=incoming=bytes=file=null;
        dialog.close();
        dialog.remove();
    }
    function message(text){
        status.textContent=text;
        status.hidden=!text;
        if(text)status.scrollIntoView({block:"nearest"});
    }
    function saveActions(prefix){
        file=new File([bytes],prefix+"-"+new Date().toISOString().replaceAll(":","-")+".tcs",
            {type:"application/octet-stream"});
        let share=false;
        try{share=!!navigator.share && navigator.canShare({files:[file]});}catch{}
        return `<p class="note">${file.name}（${Math.ceil(file.size/1024)} KB）</p>
          ${share?button("share","共有から「ファイルに保存」",true):""}
          ${button("download","ダウンロード",!share)}
          <label>保存した${restore?"控え":""}ファイルを選び直して照合<input type="file" id="safe-check"></label>
          <p class="note" id="safe-result" role="alert"></p>`;
    }
    async function prepare(){
        const pass=get("#safe-password").value;
        backup.password(pass);
        if(!restore){
            if(pass!==get("#safe-repeat").value)throw Error("パスワードが一致しません。");
            const data=await session.capture(workspace);
            bytes=await backup.pack(data,pass);
            const included=backup.summary(data).filter(([,count])=>count)
                .map(([label,count])=>label+" "+count+"件").join(" ／ ");
            body.innerHTML=`<strong>暗号化したファイルを作成しました</strong>
              <p class="note">${included || "保存されているデータはありません。"}</p>
              <p class="note">端末の外にも保存し、保存先から選び直して照合してください。</p>${saveActions("tcs-backup")}`;
        }else{
            const payload=await backup.unpack(await readFile(get("#safe-file").files[0]),pass);
            incoming=payload.data;
            await backup.checkImages(incoming);
            before=await session.capture(workspace);
            const estimates=backup.inspectRestore(before.documents,incoming.documents);
            let html=changes(before,payload,estimates,escape);
            const w=before.workspace;
            const protect=!!(w.projects.length || w.deletedProjects?.length || w.masters.length || before.documents.length);
            if(estimates.blocked){
                // Read-only preview. Never offer control-copy verification or a force restore.
                before=incoming=null;
            }else if(backup.equivalent(before,incoming)){
                html+='<strong>保存内容が一致しています。復元は不要です。</strong>';
            }else{
                if(protect){
                    bytes=await backup.pack(before,pass);
                    // Verify that the protected copy actually reopens before
                    // offering it for download and checking the saved bytes.
                    await backup.unpack(bytes,pass);
                    html+=`<strong>今の端末の控えを保存</strong><p class="note">選んだファイルと同じパスワードで控えを作りました。
                        控えを別名のまま保存し、照合すると復元できます。</p>${saveActions("tcs-before-restore")}`;
                }
                html+=session.canSeed?`<p class="note warning">空の共有領域へ全データを送信します。架空の検証データだけを使用してください。</p>
                  <button type="button" data-safe="apply">共有領域に取り込む</button>`:`<p class="note warning">この端末のTCS本体の保存内容をすべて置き換えます。発行済みの見積と請求履歴は保持されます。
                  ほかのTCS画面は先に閉じ、復元後は旧版を使わないでください。</p>
                  <button type="button" data-safe="apply" ${protect?"disabled":""}>全置換して復元</button>`;
            }
            body.innerHTML=html;
        }
        dialog.scrollTop=0;
    }
    async function checkFile(input){
        const apply=get("[data-safe=apply]");
        verified=false;
        if(apply)apply.disabled=true;
        get("#safe-result").textContent="";
        if(!backup.sameBytes(await readFile(input.files[0]),bytes))
            throw Error("作成したファイルと一致しません。保存先を確認してください。");
        verified=true;
        get("#safe-result").textContent="保存したファイルの全内容が一致しました。";
        if(apply)apply.disabled=false;
    }
    async function act(key){
        if(key==="prepare")return prepare();
        if(key==="check")return checkFile(get("#safe-check"));
        if(key==="download")return download(bytes,restore?"tcs-before-restore":"tcs-backup","application/octet-stream","tcs");
        if(key==="share")return navigator.share({files:[file]});
        if(key==="apply" && before && incoming && (!bytes || verified)){
            if(!confirm(session.canSeed?"検証用サーバーへ全データを送信します。架空データの初回取込を行いますか？":"この端末のTCSの全現場・見積原本・請求履歴・マスター・印影・日報を置き換えます。復元しますか？"))return;
            const next=await session.restore(before,incoming);
            close();
            done(next);
        }
    }
    async function handle(key){
        if(pending)return;
        if(key==="close")return close();
        pending=true;
        dialog.setAttribute("aria-busy","true");
        body.inert=true;
        get("[data-safe=close]").disabled=true;
        message(key==="prepare"?"内容を検証しています…":key==="apply"?"復元を確認しています…":"");
        try{await act(key);message("");}
        catch(e){
            if(dialog.open)message(e?.name==="QuotaExceededError"?"端末の空き容量が不足しています。復元していません。":
                e?.name==="AbortError"?"操作を中止しました。":e?.message || "処理に失敗しました。");
            else throw e;
        }finally{
            pending=false;
            dialog.setAttribute("aria-busy","false");
            body.inert=false;
            get("[data-safe=close]").disabled=false;
        }
    }
    dialog.addEventListener("cancel",e=>{e.preventDefault();if(!pending)close();});
    dialog.addEventListener("click",e=>{
        const b=e.target.closest("button[data-safe]");
        if(b && !b.disabled){e.stopPropagation();handle(b.dataset.safe);}
    });
    dialog.addEventListener("change",e=>{if(e.target.id==="safe-check")handle("check");});
    document.body.append(dialog);
    dialog.showModal();
}
module.exports={settings,open};
