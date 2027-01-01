"use strict";
const parties=require("../dist/parties.js");
const {canonical}=require("../dist/storage-validation.js");

// Decode locally, cap the dimensions and redraw the pixels. Never store an
// original uploaded file, its filename, application metadata or an object URL.
async function png(file){
    if(!file || file.size>5*1024*1024)throw Error("5 MB 以下のPNG画像を選択してください。");
    const header=new Uint8Array(await file.slice(0,33).arrayBuffer());
    const [w,h]=parties.dimensions(String.fromCharCode(...header));
    if(!w || !h || Math.max(w,h)>4096)throw Error("縦横それぞれ4096ピクセル以下のPNG画像を選択してください。");
    const image=new Image();
    try{
        image.src=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result);
            reader.onabort=reader.onerror=()=>reject(reader.error);
            reader.readAsDataURL(new Blob([file],{type:"image/png"}));
        });
        await image.decode();
        const scale=Math.min(1,320/Math.max(w,h));
        const canvas=document.createElement("canvas");
        canvas.width=Math.max(1,Math.round(w*scale));
        canvas.height=Math.max(1,Math.round(h*scale));
        canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
        return parties.validSeal(canvas.toDataURL("image/png"));
    }catch{
        throw Error("印影を読み取れません。別のPNG画像を選択してください。");
    }
}

function masterUI({store,trial,makeId,escape}){
    const button=(key,label,attrs="")=>`<button type="button" data-party="${key}" ${attrs}>${label}</button>`;
    const storage=trial?"試用中の登録は再読み込みで消えます。":"このブラウザに保存します。現場のバックアップには含まれません。設定から一括バックアップを作成できます。";
    const settings=()=>`<section class="panel party-links"><h3>マスター</h3>
      <div class="actions">${button("company","自社情報")}${button("clients","取引先")}</div>
      <p id="party-notice" class="note" role="status" hidden></p>
      <p class="note">自社情報・印影・請求書の振込先と取引先を管理します。${storage}</p></section>`;
    const picker=()=>button("pick","取引先から選ぶ",'class="party-pick"');
    function open(mode,apply){
        if(document.getElementById("party-dialog"))return;
        const dialog=document.createElement("dialog");
        dialog.id="party-dialog";
        dialog.setAttribute("aria-labelledby","party-title");
        document.body.append(dialog);
        const find=sel=>dialog.querySelector(sel);
        let profile,book,seal,dirty=false,busy=false,editing=null,archived=false,query="";
        const members=()=>book?.clients||[];
        const ok=()=>!dirty || window.confirm("マスターの未保存の変更を破棄しますか？");
        function close(){
            if(busy || !ok())return;
            dialog.close();
            dialog.remove();
            window.removeEventListener("beforeunload",protect);
        }
        function protect(e){
            if(dirty||busy){e.preventDefault();e.returnValue=true;}
        }
        window.addEventListener("beforeunload",protect);
        dialog.oncancel=e=>{e.preventDefault();close();};
        function page(title,body){
            dialog.innerHTML=`<div class="party-head"><h2 id="party-title">${title}</h2>${button("close","閉じる")}</div>
                <div id="party-message" class="note warning" role="alert" hidden></div>
                <div class="party-body">${body}</div>`;
            dialog.scrollTop=0;
        }
        function error(e){
            const box=find("#party-message");
            box.hidden=false;
            box.textContent=e.name==="QuotaExceededError"?"空き容量が足りません。変更は保存されていません。":e.message;
            dialog.scrollTop=0;
        }
        function field(name,title,value,limit,area=false){
            const attrs=`name="${name}" autocomplete="off" maxlength="${limit}"`;
            return `<label>${title}${area?`<textarea ${attrs} rows="5">\n${escape(value)}</textarea>`:
                `<input ${attrs} value="${escape(value)}">`}</label>`;
        }
        function showSeal(){
            find("#party-stamp").innerHTML=seal?`<img alt="登録する印影" src="${seal}">${button("remove-seal","印影を外す")}`:"";
        }
        function company(){
            page("自社情報",`<form class="form" id="party-company">
              ${field("issuer","見積・請求に表示する自社情報",profile?.issuer||"",500,true)}
              <p class="note">1行目に屋号・会社名、2行目から代表者・住所・連絡先を入力します（500文字まで）。</p>
              ${field("reg","請求書の登録番号（任意）",profile?.reg||"",14)}
              <p class="note">T＋数字13桁。新しい適格請求書に反映します。自社情報の本文と重複しないようご確認ください。</p>
              ${field("bank","請求書の振込先",profile?.bank||"",500,true)}
              <p class="note">銀行・支店・口座種別・口座番号・名義などを入力します。新しい請求書に自動入力し、見積には表示しません。</p>
              ${field("validity","見積の有効期限（例　発行日から30日間）",profile?.validity||"",120)}
              <label>会社印（PNG・任意）<input type="file" accept="image/png,.png" id="party-png"></label>
              <div id="party-stamp"></div>
              <p class="note">押印は書類ごとに選べます。印影は押印した書類とそのHTMLにも含まれます。</p>
              <p class="note">${storage}</p>
              <div class="actions">${button("save-company","自社情報を保存",'class="primary"')}</div></form>`);
            showSeal();
        }
        function rows(){
            const value=query.trim().toLocaleLowerCase();
            const choices=members().filter(c=>c.archived===archived &&
                (c.label+" "+parties.recipient(c)).toLocaleLowerCase().includes(value));
            find("#party-list").innerHTML=choices.map(c=>{
                const label=escape(parties.recipient(c));
                const content=`<strong>${label}</strong>${c.label?`<small>${escape(c.label)}</small>`:""}`;
                const attrs=`data-key="${c.id}"`;
                return `<div class="party-row">${apply ? button("use",content,attrs):`<div>${content}</div>`}
                  ${apply?"":button(archived?"restore":"edit",archived?"戻す":"編集",attrs)}</div>`;
            }).join("") || `<p class="note">${value?"該当する取引先がありません。":archived?"非表示の取引先はありません。":"取引先を追加するとここに表示されます。"}</p>`;
        }
        function list(){
            editing=null;dirty=false;
            page(apply?"取引先を選ぶ":"取引先",`<div class="actions">${button("add","＋ 取引先を追加",'class="primary"')}
             ${apply?"":button("archive-list",archived?"一覧へ":"非表示の取引先")}</div>
             <label>取引先を検索<input type="search" id="party-search" autocomplete="off" value="${escape(query)}"></label>
             <div id="party-list"></div><p class="note">${apply?"選択した宛先は見積で変更できます。":storage}</p>`);
            rows();
        }
        function edit(client){
            editing=client;dirty=false;
            const c=client||{formal:"",label:"",address:"",salute:"御中"};
            page(client?"取引先を編集":"取引先を追加",`<form class="form" id="party-client">
              ${field("formal","取引先名",c.formal,parties.limits.formal)}
              <label>敬称<select name="salute">${parties.salutations.map(s=>`<option value="${s}" ${c.salute===s?"selected":""}>${s||"なし"}</option>`).join("")}</select></label>
              ${field("address","住所など（任意・見積に表示）",c.address,parties.limits.address)}
              ${field("label","検索用の略称（任意・見積には表示しません）",c.label,parties.limits.label)}
              <div class="actions">${button("cancel","一覧へ")}${button("save-client","取引先を保存",'class="primary"')}</div>
              ${client?button("archive","一覧から非表示にする"):""}</form>`);
        }
        async function task(fn){
            if(busy)return;
            busy=true;
            find("#party-message").hidden=true;
            dialog.setAttribute("aria-busy","true");
            const body=find(".party-body");
            body.inert=true;
            try{await fn();}
            catch(e){error(e);}
            finally{body.inert=false;busy=false;dialog.removeAttribute("aria-busy");}
        }
        dialog.oninput=e=>{
            if(e.target.id==="party-search"){query=e.target.value;rows();}
            else if(e.target.id!=="party-png")dirty=true;
        };
        dialog.onchange=e=>{
            if(e.target.id!=="party-png")return;
            const file=e.target.files[0];
            e.target.value="";
            if(file)task(async()=>{seal=await png(file);dirty=true;showSeal();});
        };
        dialog.onsubmit=e=>e.preventDefault();
        dialog.onclick=async e=>{
            const b=e.target.closest("button");
            if(!b || busy)return;
            const action=b.dataset.party;
            if(action==="close")return close();
            if(action==="cancel"){if(ok())list();return;}
            if(action==="archive-list"){archived=!archived;query="";list();return;}
            if(action==="add")return edit(null);
            const client=members().find(c=>c.id===b.dataset.key);
            if(action==="edit" && client)return edit(client);
            if(action==="remove-seal"){
                seal=null;dirty=true;showSeal();return;
            }
            let done=false;
            await task(async()=>{
                const value=name=>find('[name="'+name+'"]').value.trim();
                if(action==="save-company"){
                    const issuer=value("issuer");
                    if(seal && !issuer)throw Error("印影の登録には屋号・会社名を入力してください。");
                    if(profile?.seal && !seal && !window.confirm("登録済みの印影を外しますか？ 保存した書類の印影は変わりません。"))return;
                    if(seal && seal===profile?.seal && issuer.split("\n")[0]!==profile.issuer.split("\n")[0] &&
                        !window.confirm("屋号・会社名が変わりました。現在の印影を引き続き登録しますか？"))return;
                    const reg=value("reg").toUpperCase();
                    if(reg && reg===profile?.reg && issuer.split("\n")[0]!==profile.issuer.split("\n")[0] &&
                        !confirm("屋号・会社名が変わりました。登録番号は同じでよろしいですか？"))return;
                    const bank=value("bank");
                    if(bank && bank===profile?.bank && issuer.split("\n")[0]!==profile.issuer.split("\n")[0] &&
                        !confirm("屋号・会社名が変わりました。振込先は同じでよろしいですか？"))return;
                    await store.saveDefaults(profile,{issuer,validity:value("validity"),seal,reg,bank});
                    const status=document.getElementById("party-notice");
                    if(status){
                        status.hidden=false;
                        status.textContent=trial?"試用中の自社情報を更新しました。":"自社情報を保存しました。";
                    }
                    dirty=false;done=true;return;
                }
                if(action==="use" && apply && client && !client.archived){
                    if(canonical(book)!==canonical(await store.clients.load()))
                        throw Error("別の画面で取引先が変わりました。一度閉じて選び直してください。");
                    done=apply(parties.recipient(client));
                    return;
                }
                const next=members().slice();
                if(action==="save-client"){
                    const data={id:editing?.id||makeId(),formal:value("formal"),label:value("label"),
                        address:value("address"),salute:value("salute"),archived:false};
                    if(editing)next[next.indexOf(editing)]=data;
                    else next.push(data);
                }else if((action==="archive" && editing) || (action==="restore" && client)){
                    const entry=editing||client;
                    if(editing && (!ok() || !window.confirm("この取引先を非表示にしますか？ 保存した見積は変わりません。")))return;
                    next[next.indexOf(entry)]={...entry,archived:!entry.archived};
                }else return;
                book=await store.clients.save(book,next);
                if(!trial)require("./invoice-check.js").notify();
                query="";archived=false;list();
            });
            if(done)close();
        };
        page(mode==="company"?"自社情報":"取引先","読み込み中…");
        dialog.showModal();
        task(async()=>{
            if(mode==="company"){
                profile=await store.readDefaults();
                seal=profile?.seal||null;
                company();
            }else{
                book=await store.clients.load();
                list();
            }
        });
    }
    function choose(field){
        open("pick",text=>{
            if(!field.isConnected || field.disabled || field.closest("fieldset[disabled]"))return true;
            if(field.value.trim() && field.value!==text && !window.confirm("現在の宛先を選んだ取引先に変更しますか？"))return false;
            field.value=text;
            field.dispatchEvent(new Event("input",{bubbles:true}));
            return true;
        });
    }
    return {settings,picker,choose,open};
}
exports.masterUI=masterUI;
