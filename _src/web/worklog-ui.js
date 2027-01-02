"use strict";
const {engine,period,forReview,unverified}=require("../dist/days.js");
const types=require("../dist/day-types.js");
const {holidaysFor}=require("./holidays.js");
const stamp=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),
    String(d.getDate()).padStart(2,"0")].join("-");
const money=n=>n===null?"未算出":"¥"+BigInt(n).toLocaleString("ja-JP");
const state=e=>e.closed?"請求済":e.omit?"対象外":e.planned?"予定":e.status==="draft"?"下書き":"実績";
function dayTag(days){
    if(!days.length)return "";
    if(days.length>1)return days.length+"件";
    const [entry]=days,tag=state(entry);
    return tag==="実績"?({contractWork:"請負",subcontract:"外注",additionalLabor:"追加"}[entry.kind]||tag):tag;
}
const monthLabel=m=>m.slice(0,4)+"年"+Number(m.slice(5))+"月";
const cutoffOptions=[["","未設定"],...Array.from({length:30},(_,i)=>[String(i+1),(i+1)+"日"]),["31","月末"]];

function worklog({store,trial,makeId,escape:h,showInvoice,startInvoice}){
    const win=document.createElement("dialog");
    win.id="worklog";
    win.setAttribute("aria-label","日報");
    document.body.append(win);
    const find=s=>win.querySelector(s);
    const field=k=>find('[name="'+k+'"]');
    const value=k=>field(k).value.trim();
    let saved,screen,busy=false,dirty=false,month,selected,batch,edit,back,clientId,closingMonth,cutoff;
    // Only a single calendar day supplies a target. A manually chosen month
    // stays fixed across client/cutoff changes, including a historical review.
    let reviewDate,manualMonth;
    const entries=()=>forReview(saved.record);
    const clients=()=>saved.book?.clients||[];
    const client=id=>clients().find(c=>c.id===id);
    const terms=id=>saved.record?.terms.find(t=>t.clientId===id);
    const label=c=>(c.archived?"［非表示］":"")+(c.label?c.label+" · ":"")+c.formal;
    const button=(act,title,attr="")=>`<button type="button" data-wl="${act}" ${attr}>${title}</button>`;
    const input=(name,title,v="",opts="")=>`<label>${title}<input name="${name}" value="${h(v)}" ${opts}></label>`;
    const dateField=(name,title,v,opts)=>`<label>${title}<span class="date-field"><input name="${name}" value="${h(v)}" ${opts}></span></label>`;
    const choice=(name,title,options,v)=>`<label>${title}<select name="${name}">${options.map(([k,s])=>
        `<option value="${h(k)}"${v===k?" selected":""}>${h(s)}</option>`).join("")}</select></label>`;
    const check=(name,title,on)=>`<label class="wl-check"><input type="checkbox" name="${name}" ${on?"checked":""}>${title}</label>`;
    const pair=(a,b)=>`<div class="wl-pair">${a}${b}</div>`;
    const yen='inputmode="numeric" maxlength="12"';
    const decimal='inputmode="decimal" maxlength="10"';
    function detail(e){
        if(e.kind==="contractWork")return "施工記録・請求なし";
        if(e.kind==="subcontract"){
            const {vendor,quantity,unit}=e.cost;
            const amount=types.costAmount(e.cost).yen;
            return [vendor,quantity+unit,amount===undefined?"単価未入力":"経費 "+money(amount)+"（税別）"].filter(Boolean).join(" ／ ");
        }
        return e.quantity+"人工"+(e.travel?" ＋ 交通費":saved.record?.noTravel?.includes(e.id)?" ／ 交通費なし":"")+
            (e.closed?" ／ "+e.invoiceNo:"");
    }
    const rows=(list,key="open")=>list.map(e=>button(key,
        `<span><span class="wl-kind" data-kind="${e.kind}">${types.labels[e.kind]}</span>${h(label(client(e.clientId)))}${e.siteLabel?" · "+h(e.siteLabel):""}
        <small>${e.workDate} ／ ${h(detail(e))}</small></span><b>${state(e)} ›</b>`,
        `class="wl-row" data-id="${e.id}"`)).join("");
    function layout(title,content,note="",saveLabel=""){
        const top=screen==="form"?button("back",back==="review"?"‹ 締め確認へ":"‹ カレンダーへ"):
                screen==="load"?"":pair(...[["cal","日報"],["review","締め確認"]].map(([k,l])=>
                    button(k,l,'aria-pressed="'+(k===screen)+'"')));
        const body=`${top}
            ${trial?'<p class="wl-warn">試用中です。再読み込みで入力は消えます。</p>':""}
            <p role="status">${h(note)}</p><p id="wl-error" role="alert" hidden></p>${content}`;
        win.innerHTML=`<div class="wl-head"><h2>${title}</h2>${button("close","閉じる")}</div>`+
            (saveLabel?`<form id="wl-form" class="wl-body" novalidate>
                <div class="wl-scroll">${body}</div>
                <div class="wl-save"><button class="primary" type="submit">${h(saveLabel)}</button></div>
            </form>`:`<div class="wl-body">${body}</div>`);
        win.scrollTop=0;
    }
    function showError(err){
        clearFieldError();
        const el=find('[role="alert"]');
        el.hidden=false;
        el.textContent=err.message || "保存内容を確認できません。";
        win.scrollTop=0;
        const scroll=find(".wl-scroll");
        if(scroll)scroll.scrollTop=0;
    }
    function calendar(note=""){
        screen="cal";
        const [y,m]=month.split("-").map(Number);
        const count=new Date(y,m,0).getDate(), start=new Date(y,m-1,1).getDay();
        const map=new Map();
        for(const e of entries()){
            if(!map.has(e.workDate))map.set(e.workDate,[]);
            map.get(e.workDate).push(e);
        }
        const today=stamp(new Date());
        const holidays=holidaysFor(y);
        let grid=[..."日月火水木金土"].map(w=>`<span>${w}</span>`).join("")+"<i></i>".repeat(start);
        for(let n=1;n<=count;n++){
            const date=month+"-"+String(n).padStart(2,"0");
            const sunday=(start+n-1)%7===0;
            const holiday=holidays?.get(date);
            const days=map.get(date)||[];
            const first=days[0],party=first && client(first.clientId);
            const place=first?.siteLabel||party?.label||party?.formal||"";
            const tag=dayTag(days);
            const caption=[date,sunday?"日曜日":"",holiday,place,first && types.labels[first.kind],tag].filter(Boolean).join(" ");
            grid+=button("day",`<b>${n}</b><small class="wl-place">${h(place)}</small><small>${tag}</small>`,
                `data-date="${date}" ${sunday?'data-sunday':""} ${holiday?'data-holiday':""} aria-label="${h(caption)}"
                aria-pressed="${selected.has(date)}" ${date===today?'aria-current="date"':""}`);
        }
        const dates=[...selected].sort();
        const list=dates.flatMap(date=>map.get(date)||[]);
        layout("日報",`<section><div class="wl-month">${button("prev","‹",'aria-label="前月"')}
            <b>${monthLabel(month)}</b>${button("next","›",'aria-label="翌月"')}</div>
            <div class="wl-grid">${grid}</div>
            ${holidays?"":'<small>この年の祝日データはありません。日曜日のみ赤字で表示します。</small>'}
            ${pair(button("today","今日"),button("batch",batch?"複数選択を終了":"複数日を選ぶ",'aria-pressed="'+batch+'"'))}</section>
            <section><h3>${batch?"選択中 "+dates.length+"日":[dates[0],holidays?.get(dates[0])].filter(Boolean).join("　")}</h3>
            ${batch?`<p>${dates.length?dates.join("、"):"日付をタップして選択"}</p>`:""}
            ${button("add",batch?"＋ 選択日にまとめて記入":"＋ 日報を記入",'class="primary" '+(!dates.length?"disabled":""))}
            ${rows(list)||"<p>選択日の記録はありません。</p>"}</section>
            <p>取引先を見積と共用します。${trial?"":"日報は設定の一括バックアップに含まれます。"}別ページの試用版とは連携しません。</p>`,note);
    }
    function travelFields(t){
        return `<details ${t?"open":""}><summary>ガソリン代・ETC</summary>
            ${choice("fuel","ガソリン代",[["no","なし"],["yes","距離から計算"]],t?.fuel)}
            <div id="wl-fuel"><div id="wl-fuel-hint" hidden></div>
            ${input("origin","出発地点（必須）",t?.origin,'maxlength="120"')}
            ${pair(choice("route","距離区分",["片道","往復","その他"].map(s=>[s,s]),t?.route),
                input("km","請求する合計距離（km・必須）",t?.km,decimal))}
            <small>往復は往路と復路の合計を入力してください。片道50 kmなら100 kmです。</small>
            ${pair(input("kmPerL","燃費（km/L・必須）",t?.kmPerL,decimal),input("yenPerL","単価（円/L・必須）",t?.yenPerL,decimal))}
            ${choice("fuelRound","1円未満の端数",[["","端数があれば保留"],["floor","切り捨て"],["nearest","四捨五入"],["ceil","切り上げ"]],t?.fuelRound)}</div>
            ${choice("toll","ETC",[["none","なし"],["one","片道"],["both","往路・復路"],["total","往復合計"]],t?.toll)}
            <div id="wl-toll">${input("tollYen","ETC（円）",t?.tollYen, yen)}
            ${input("returnYen","復路（円・必須）",t?.returnYen,yen)}</div>
            <div id="wl-rule">${input("rule","その日の交通費条件（必須）",t?.rule,'maxlength="200" placeholder="例：ETCは片道分"')}
            ${check("verified","交通費の条件・実績を確認した（必須）",t?.verified)}
            <p id="wl-verified-note">${t?.verified?"保存時に確認済みです。":""}</p></div></details>`;
    }
    // The route, actual distance, tolls, daily terms and confirmation must
    // always come from the current day, never from the saved trip.
    const fuelKeys=["origin","kmPerL","yenPerL"];
    function priorFuel(id,date){
        if(!id || id==="+" || !engine.isDate(date))return;
        let last,ambiguous=false;
        for(const day of saved.record?.entries||[]){
            if(day.id===edit?.id || day.clientId!==id || day.workDate>=date || day.planned || day.omit ||
               day.status!=="confirmed" || day.travel?.fuel!=="yes" || !day.travel.verified)continue;
            if(!last || day.workDate>last.workDate){
                last=day;
                ambiguous=false;
            }else if(day.workDate===last.workDate && fuelKeys.some(k=>day.travel[k]!==last.travel[k])){
                ambiguous=true;
            }
        }
        return ambiguous?undefined:last;
    }
    function fuelHint(){
        const box=find("#wl-fuel-hint"),id=value("client"),date=value("workDate");
        // The saved snapshot stays fixed for the lifetime of this form.
        if(box.dataset.client!==id || box.dataset.date!==date){
            box.dataset.client=id;
            box.dataset.date=date;
            const last=priorFuel(id,date);
            box.replaceChildren();
            if(last){
                const t=last.travel;
                box.innerHTML=`<small>${h(last.workDate)} の記録　${h(t.origin)}<br>${h(t.kmPerL)} km/L　${h(t.yenPerL)} 円/L</small>`+
                    button("fuel-hint","出発地・燃費・単価の空欄に反映",`data-id="${h(last.id)}"`);
            }
        }
        box.hidden=!box.childElementCount;
        if(!box.hidden)box.querySelector("button").disabled=fuelKeys.every(k=>value(k));
    }
    function amounts(kind,e){
        if(kind==="contractWork")return "<p>施工日だけを記録します。人工や売上は計上しません。</p>";
        if(kind==="subcontract")return `
            ${input("vendor","外注先（任意）",e?.cost.vendor,'maxlength="120"')}
            ${pair(choice("costUnit","外注単位",types.units.map(u=>[u,u]),e?.cost.unit),
                input("costQty","外注数量",e?.cost.quantity??"1",decimal))}
            ${input("costRate","外注単価（円・税別）",e?.cost.unitRateYen,yen)}
            <p>支払う経費です。取引先への請求には含みません。</p>`;
        const rate=kind==="supportLabor"?terms(value("client"))?.rate:"";
        return (kind==="additionalLabor"?"<p>追加工事の人工を請求します。元の見積との重複にご注意ください。</p>":"")+
            pair(input("qty","人工",e?.quantity??"1",decimal),input("rate","単価（円・税別）",e?.unitRateYen??rate,yen));
    }
    function form(e,openTravel=false){
        back=screen;
        edit=e;
        screen="form";
        const dates=e?[e.workDate]:[...selected].sort();
        const available=clients().filter(c=>!c.archived || e?.clientId===c.id);
        const id=e?.clientId||(!client(clientId)?.archived && clientId)||"";
        const term=terms(id);
        const states=[["confirmed","実績"],["draft","下書き"],["planned","予定"]];
        const kinds=[["supportLabor","応援に行った（売上）"],["contractWork","自社請負（施工記録）"],
            ["subcontract","外注した（経費）"],["additionalLabor","追加工事（人工請求）"]];
        const info=["siteLabel","address","activity","materials","memo"];
        const labels=["現場名","住所","作業内容","使用材料・数量","社内メモ"];
        const opts=available.map(c=>[c.id,label(c)]);
        if(opts.length)opts.unshift(["","選択してください"]);
        opts.push(["+","＋ 新しい取引先"]);
        layout(e?"日報を編集":"日報を記入",`<section>${choice("kind","日報の種類",kinds,e?.kind)}
            <small id="wl-compat" hidden>この種類の初回保存後、日報の利用と一括復元には APP 0.9.26 以降が必要です。</small>
            ${dates.length===1?dateField("workDate","作業日",dates[0],'type="date" min="1900-01-01" max="9999-12-31"'):
            `<h3>${dates.length}日分</h3><p>${dates.join("、")}</p>`}
            ${choice("client","取引先",opts,id)}
            <div id="wl-new">${input("formal","取引先名","","maxlength=120")}<p>保存時に共通の取引先にも追加します。</p></div>
            ${choice("status","記録の状態",states,e?.planned?"planned":e?.status)}
            <div id="wl-amounts"></div>
            <p id="wl-total"></p>
            <div id="wl-defaults">${check("remember","取引先の基本単価・締め日を設定",false)}
                <div id="wl-terms">${pair(input("base","基本単価（円）",term?.rate,yen),
                    choice("cutoff","締め日",cutoffOptions,term?.cutoff))}
                    <p>次の入力から参照します。過去の日報の単価は変わりません。</p></div></div>
            </section><section>${input(info[0],labels[0]+"（任意）",e?.siteLabel,"maxlength=120")}
            ${check("overtime","残業あり",e?.overtime)}
            <details ${info.slice(1).some(k=>e?.[k])?"open":""}><summary>住所・作業内容・メモ</summary>
              ${info.slice(1).map((k,i)=>input(k,labels[i+1],e?.[k],i?"maxlength=500":"maxlength=200")).join("")}</details>
            <div id="wl-travel"></div>
            ${e?check("omit","この日報を締めの対象から外す",e.omit):""}</section>`,
            "",dates.length>1?dates.length+"日分を保存":"日報を保存");
        // Keep temporary inputs separated even when switching back and forth.
        // Only the active kind has fields in the form or in the save command.
        const drafts=new Map(),amount=find("#wl-amounts"),trips=find("#wl-travel");
        function switchKind(){
            const kind=value("kind"),active=amount.dataset.kind;
            if(kind===active)return;
            clearFieldError();
            if(active)drafts.set(active,{amount:[...amount.childNodes],trips:[...trips.childNodes]});
            const draft=drafts.get(kind);
            if(draft){
                amount.replaceChildren(...draft.amount);
                trips.replaceChildren(...draft.trips);
            }else{
                const initial=active?null:e;
                amount.innerHTML=amounts(kind,initial);
                trips.innerHTML=!types.billable({kind})?"":dates.length===1?travelFields(initial?.travel):
                    "<p>交通費は保存後に1日ずつ確認して追加できます。</p>";
            }
            amount.dataset.kind=kind;
            find("#wl-compat").hidden=kind==="supportLabor" || saved.record?.version===3;
            trips.hidden=!types.billable({kind});
            field("client").parentElement.firstChild.textContent=kind==="subcontract"?"現場の取引先（発注元）":"取引先";
            field("siteLabel").parentElement.firstChild.textContent=types.billable({kind})?
                "現場名（任意・請求書に印字）":"現場名（任意）";
        }
        switchKind();
        field("kind").addEventListener("change",switchKind);
        field("client").addEventListener("change",()=>drafts.clear());
        refresh();
        if(openTravel){
            const section=find("#wl-travel details");
            section.open=true;
            section.querySelector("summary").focus({preventScroll:true});
            section.scrollIntoView({block:"start"});
        }
    }
    function travel(){
        if(!field("fuel"))return;
        const fuel=value("fuel"),toll=value("toll");
        if(fuel==="no" && toll==="none")return;
        const t={mode:"daily",fuel,toll,rule:value("rule"),verified:field("verified").checked};
        if(fuel==="yes")for(const k of ["origin","route","km","kmPerL","yenPerL","fuelRound"])t[k]=value(k);
        if(toll!=="none")t.tollYen=value("tollYen");
        if(toll==="both")t.returnYen=value("returnYen");
        return t;
    }
    function entry(workDate,id,clientId){
        const s=value("status"),kind=value("kind");
        const day={schema:types.schema(kind),kind,id,revision:(edit?.revision??0)+1,clientId,workDate,
            planned:s==="planned",status:s==="confirmed"?"confirmed":"draft",overtime:field("overtime").checked};
        for(const k of ["siteLabel","address","activity","materials","memo"])day[k]=value(k);
        if(types.billable(day)){
            Object.assign(day,{quantity:value("qty"),unitRateYen:value("rate"),expenses:[]});
            const t=travel();
            if(t)day.travel=t;
        }else if(kind==="subcontract"){
            day.cost={quantity:value("costQty"),unit:value("costUnit"),unitRateYen:value("costRate"),vendor:value("vendor")};
        }
        if(field("omit")?.checked)day.omit=true;
        return day;
    }
    // Match the persisted entry's validation, including an unset draft rate.
    // Engine issues determine validity. The UI only chooses where to explain them.
    function problem(day){
        if(!value("client"))return {key:"client",message:"取引先を選んでください。"};
        if(value("client")==="+" && !value("formal"))return {key:"formal",message:"取引先名を入力してください。"};
        const issue=types.issues(day).find(i=>!(day.status==="draft" && !day.unitRateYen && i.code==="invalid_rate"));
        if(!issue)return;
        const {code,message}=issue;
        if(issue.field!=="travel"){
            const key={quantity:"qty",unitRateYen:"rate",workDate:"workDate",costRate:"costRate",costQty:"costQty"}[issue.field];
            if(key && field(key))return {key,message};
            return;
        }
        if(code==="rule")return day.travel.rule
            ?{key:"verified",message:"交通費の条件と実績を確認し、チェックを入れてください。"}
            :{key:"rule",message:"その日の交通費条件を入力してください。"};
        if(code==="fractional_yen")return {key:"fuelRound",message};
        if(code==="fuel"){
            const key=["origin","km","kmPerL","yenPerL"].find(k=>!value(k) ||
                k!=="origin" && (!/^(0|[1-9]\d{0,5})(\.\d{1,3})?$/.test(value(k)) || k!=="yenPerL" && Number(value(k))===0));
            return {key:key||"origin",message};
        }
        if(code==="toll")return {key:day.travel.toll==="both" && /^(0|[1-9]\d{0,11})$/.test(value("tollYen"))?"returnYen":"tollYen",message};
        return {key:day.travel.fuel==="yes"?"km":"tollYen",message};
    }
    function clearFieldError(){
        const invalid=find("#wl-form [aria-invalid=true]");
        if(!invalid)return; // Keep transaction and conflict errors visible.
        invalid.removeAttribute("aria-invalid");
        invalid.removeAttribute("aria-describedby");
        const alert=find("#wl-error");
        alert.hidden=true;
        alert.textContent="";
        find("#wl-form [role=status]").after(alert);
    }
    function focusProblem(issue){
        clearFieldError();
        const control=field(issue.key),alert=find("#wl-error");
        const details=control.closest("details");
        if(details)details.open=true;
        (control.closest(".wl-pair")||control.closest("label")).after(alert);
        alert.textContent=issue.message;
        alert.hidden=false;
        control.setAttribute("aria-invalid","true");
        control.setAttribute("aria-describedby",alert.id);
        refresh();
        control.focus({preventScroll:true});
        control.scrollIntoView({block:"center"});
    }
    function refresh(){
        const id=value("client");
        find("#wl-new").hidden=id!=="+";
        find("#wl-defaults").hidden=value("kind")!=="supportLabor" || !!client(id)?.archived;
        find("#wl-terms").hidden=!field("remember").checked;
        if(field("fuel")){
            const fuel=value("fuel")==="yes", toll=value("toll");
            find("#wl-fuel").hidden=!fuel;
            if(fuel)fuelHint();
            find("#wl-toll").hidden=toll==="none";
            field("returnYen").parentElement.hidden=toll!=="both";
            field("tollYen").parentElement.firstChild.textContent=toll==="both"?"往路（円・必須）":"ETC（円・必須）";
            find("#wl-rule").hidden=!fuel && toll==="none";
            for(const key of ["origin","km","kmPerL","yenPerL"])field(key).required=fuel;
            field("tollYen").required=toll!=="none";
            field("returnYen").required=toll==="both";
            field("rule").required=field("verified").required=fuel || toll!=="none";
        }
        const date=field("workDate")?value("workDate"):[...selected][0];
        const one=entry(date,"preview","client");
        const total=find("#wl-total");
        const issue=problem(one);
        const invalid=find("#wl-form [aria-invalid=true]");
        if(invalid && invalid.name!==issue?.key)clearFieldError();
        else if(invalid)find("#wl-error").textContent=issue.message;
        if(issue && (invalid || one.travel)){
            const text=invalid?.name===issue.key?"入力欄を確認する":issue.message;
            // A blur/change on the previous input can fire between pointerdown
            // and click. Keep the same tap target through that refresh.
            if(!total.querySelector("button"))total.innerHTML=button("fix","","class=wl-warn");
            total.firstElementChild.textContent=text;
        }else if(one.planned || one.omit || one.status==="draft"){
            total.textContent="予定・下書き・対象外は締めに含みません。";
        }else if(one.kind==="contractWork"){
            total.textContent="";
        }else if(one.kind==="subcontract"){
            const result=types.costAmount(one.cost);
            total.textContent=result.message || "1日分の外注費（税別） "+money(result.yen);
        }else if(engine.isDate(date)){
            const draft=types.review([one],{clientId:"client",start:date,end:date});
            total.textContent=draft.pending[0]?.issues[0].message || "1日分の小計（税別） "+money(draft.candidateSubtotalYen);
        }else total.textContent="作業日を確認してください。";
    }
    function closingFor(date,rule){
        const m=date.slice(0,7);
        const range=period.suggest(rule,m);
        if(!range || date<=range.end || m==="9999-12")return m;
        const [year,number]=m.split("-").map(Number);
        return stamp(new Date(year,number,1)).slice(0,7);
    }
    function fromCalendar(){
        reviewDate=!batch && selected.size===1?[...selected][0]:null;
        manualMonth=false;
        if(!reviewDate)return;
        const onDate=entries().filter(e=>e.workDate===reviewDate);
        const ids=new Set(onDate.filter(e=>types.billable(e) && !e.planned && !e.omit && !e.closed).map(e=>e.clientId));
        // Keep the selected client even when their only entry is internal.
        if(ids.size===1 && !onDate.some(e=>e.clientId===clientId)){
            const [id]=ids;
            if(client(id) && !client(id).archived){
                clientId=id;
                cutoff=terms(id)?.cutoff;
            }
        }
    }
    function followSelectedDate(){
        if(reviewDate && !manualMonth)closingMonth=closingFor(reviewDate,cutoff);
    }
    function updateMonth(){
        followSelectedDate();
        field("month").value=closingMonth;
        summary();
    }
    function review(note=""){
        screen="review";
        if(!clients().length){
            layout("締め確認","<section><p>日報を記入すると、取引先ごとに集計できます。</p></section>");
            return;
        }
        if(!client(clientId)){
            clientId=clients().find(c=>!c.archived)?.id||clients()[0].id;
            cutoff=terms(clientId)?.cutoff;
            closingMonth=closingFor([...selected].sort().at(-1)||month+"-01",cutoff);
        }
        followSelectedDate();
        layout("締め確認",`<section>
            ${choice("client","取引先",clients().map(c=>[c.id,label(c)]),clientId)}
            ${pair(dateField("month","締め月",closingMonth,'type="month"'),choice("cutoff","今回の締め日",cutoffOptions,cutoff))}
            <div id="wl-period-note" hidden></div>
            <div id="wl-summary"></div></section><div id="wl-lines"></div>
            <p>応援と追加工事の人工が請求対象です。請求済みの記録は除外します。訂正は「出力 → 発行履歴」で取り消してから行ってください。</p>`,note);
        summary();
    }
    function missingTravel(){
        const range=period.suggest(cutoff,closingMonth);
        const draft=types.review(entries(),{clientId,...range});
        return unverified(saved.record,draft.lines);
    }
    function summary(){
        const el=find("#wl-summary"),lines=find("#wl-lines");
        const range=period.suggest(cutoff,closingMonth);
        const note=find("#wl-period-note");
        const outside=range && reviewDate && (reviewDate<range.start || reviewDate>range.end);
        note.hidden=!outside;
        note.innerHTML=outside?'<p class="wl-warn">選択した日が締め期間に含まれていません。</p>'+
            button("selected-period",h(reviewDate)+" を含む締めに戻す"):"";
        if(!range){
            el.textContent="集計する締め月と締め日を選んでください。";
            lines.replaceChildren();
            return;
        }
        const list=entries();
        const draft=types.review(list,{clientId,...range});
        const internal=list.filter(e=>!types.billable(e) && e.clientId===clientId &&
            e.workDate>=range.start && e.workDate<=range.end).sort((a,b)=>a.workDate.localeCompare(b.workDate));
        const pending=draft.pending;
        const missing=saved.record?unverified(saved.record,draft.lines):[];
        const subtotal=pending.length && !draft.lines.length?null:draft.candidateSubtotalYen;
        const excluded=new Set(draft.excluded.map(x=>x.sourceId));
        el.innerHTML=`<p>${range.start} 〜 ${range.end}</p>
            <small>${pending.length?"確認済み分のみ（税別）":"請求対象の小計（税別）"}</small><strong>${money(subtotal)}</strong>
            <p>集計 ${draft.count-pending.length-excluded.size}件 ／ 要確認 ${pending.length}件 ／ 除外 ${excluded.size}件</p>
            ${draft.issues.map(i=>`<p class="wl-warn">${h(i.message)}</p>`).join("")}`;
        if(missing.length)el.insertAdjacentHTML("beforeend",
            `<p class="wl-warn">交通費が未確認です（${missing.length}件）。交通費がある日は下の日報から入力してください。</p>`+
            button("none",`未確認の${missing.length}件を「交通費なし」と確認`)+
            missing.map(e=>button("travel",
                `<span>${e.workDate}　${h(e.siteLabel)}<small>${types.labels[e.kind]}　${h(e.quantity)}人工 × ${money(e.unitRateYen)}</small></span><b>交通費を入力 ›</b>`,
                `class="wl-row" data-id="${h(e.id)}"`)).join(""));
        if(client(clientId).archived)el.insertAdjacentHTML("beforeend",
            '<p class="wl-warn">請求明細を確認するには設定から取引先を再表示してください。</p>');
        else if(draft.status==="ready_for_review"){
            if(!trial && !missing.length)el.insertAdjacentHTML("beforeend",
                button("create-invoice","請求書を作成",'class="primary"')+
                "<small>税別・標準10%で編集画面を開きます。消費税の端数は切り捨てで、変更できます。</small>");
            el.insertAdjacentHTML("beforeend",
                button("invoice",!trial && missing.length?"明細を見る（交通費確認後に作成）":"明細・税額を確認する"));
        }
        else if(pending.length)el.insertAdjacentHTML("beforeend",
            '<p class="wl-warn">要確認の日報を直すと請求明細に進めます。</p>');
        const seen=new Set();
        lines.innerHTML=(pending.length?`<section><h3>要確認</h3>${pending.map(p=>{
            const e=list.find(day=>day.id===p.sourceId);
            const duplicate=p.issues.some(i=>i.code==="same_day") && !seen.has(e.workDate);
            seen.add(e.workDate);
            return rows([e])+`<p class="wl-warn">${p.issues.map(i=>h(i.message)).join(" ")}</p>`+
                (duplicate?button("distinct","同日の記録を照合",`data-id="${e.id}"`):"");
        }).join("")}</section>`:"")+
        (draft.lines.length?`<section><h3>集計した明細</h3>${draft.lines.map(l=>
            button("open",`<span>${l.workDate.slice(5).replace("-","/")}　${h(l.label)}
                <small>${h(l.siteLabel)} ${l.quantity}${l.unit} × ${money(l.unitRateYen)}</small></span>
                <b>${money(l.amountYen)}</b>`,`class="wl-row" data-id="${l.sourceId}"`)).join("")}</section>`:"")+
        (excluded.size?`<section><h3>予定・対象外・請求済み</h3>${rows(list.filter(e=>excluded.has(e.id)))}</section>`:"");
        if(internal.length){
            const data=types.internalSummary(internal);
            lines.insertAdjacentHTML("beforeend",`<section id="wl-internal"><h3>社内記録（請求対象外）</h3>
                <div>自社請負　${data.workDays}日</div>
                <div>外注費（税別）　${data.costs?money(data.totalYen):"実績なし"} ／ ${data.costs}件</div>
                <small>実績のみ集計。同じ日の自社請負は1日と数えます。材料・費用への自動反映はありません。</small>
                ${rows(internal)}</section>`);
        }
    }
    async function commit(command){
        busy=true;
        find(".wl-body").inert=true;
        try{
            saved=await store.save(saved,command);
            if(!trial)require("./invoice-check.js").notify();
            dirty=false;
            if(command.noTravel){review("交通費なしで保存しました。日報を編集すると確認が解除されます。");return;}
            if(command.confirmId){review("別作業として確認しました。");return;}
            const day=command.days[0],previous=clientId;
            clientId=day.clientId;
            if(command.defaults || previous!==clientId || back==="cal")cutoff=terms(clientId)?.cutoff;
            selected=new Set([day.workDate]);
            month=day.workDate.slice(0,7);
            batch=false;
            const note=command.days.length+"件の日報を保存しました。";
            if(back==="review")review(note);
            else{
                closingMonth=closingFor(day.workDate,cutoff);
                calendar(note);
            }
        }catch(err){showError(err);}
        finally{find(".wl-body").inert=false;busy=false;}
    }
    function submit(){
        const id=value("client");
        const target=id==="+"?makeId():id;
        const dates=field("workDate")?[value("workDate")]:[...selected].sort();
        const days=dates.map(date=>entry(date,edit?.id||makeId(),target));
        const issue=problem(days[0]);
        if(issue)return focusProblem(issue);
        const command={days,editId:edit?.id??null};
        if(edit && edit.kind!==days[0].kind){
            const print=!types.billable(edit) && types.billable(days[0]) && days[0].siteLabel?
                "\n現場名「"+days[0].siteLabel+"」は請求書に印字されます。取引先に見せてよいか確認してください。":"";
            if(!confirm(types.labels[edit.kind]+"から"+types.labels[days[0].kind]+
                "に変更しますか？ 変更前の種類に固有の単価・交通費などは引き継ぎません。"+print))return;
            command.changeFrom=edit.kind;
        }
        const matches=types.duplicateCosts(saved.record?.entries||[],days);
        if(matches.length){
            const {siteLabel,cost}=matches[0];
            const dates=matches.map(d=>d.workDate).join("、");
            const detail=[siteLabel||"現場名なし",cost.vendor||"外注先名なし",
                cost.quantity+cost.unit+" × "+money(cost.unitRateYen)+" ＝ "+money(types.costAmount(cost).yen)+"（税別）"].join("\n");
            if(!confirm("同じ条件の外注費が登録済みです。\n"+dates+"\n"+detail+
                "\n別の発注として重ねて計上しますか？"+(days.length>1?"\nキャンセルすると全日分の入力に戻ります。":"")))return;
            command.separateOrder=true;
        }
        if(id==="+")command.newClient=value("formal");
        if(days[0].kind==="supportLabor" && field("remember").checked)
            command.defaults={rate:value("base"),cutoff:value("cutoff")};
        return commit(command);
    }
    function leave(){
        if(busy || dirty && !confirm("保存していない日報の入力を破棄しますか？"))return false;
        dirty=false;
        return true;
    }
    async function loadReview(){
        busy=true;
        find(".wl-body").inert=true;
        try{
            const latest=await store.load();
            const updated=saved.record?.revision!==latest.record?.revision || saved.book?.revision!==latest.book?.revision;
            saved=latest;
            if(updated)cutoff=terms(clientId)?.cutoff;
            if(screen==="cal")fromCalendar();
            review(updated?"他の画面の更新を反映しました。":"");
        }catch(err){showError(err);}
        finally{find(".wl-body").inert=false;busy=false;}
    }
    function navigate(act,b){
        if(act==="fuel-hint" && screen==="form" && value("fuel")==="yes"){
            const last=priorFuel(value("client"),value("workDate"));
            if(!last || last.id!==b.dataset.id)return;
            for(const key of fuelKeys)if(!value(key))field(key).value=last.travel[key];
            dirty=true;
            refreshVerification("origin");
            refresh();
            return;
        }
        if(act==="fix"){
            const issue=problem(entry(field("workDate")?value("workDate"):[...selected][0],"preview","client"));
            if(issue)focusProblem(issue);
            return;
        }
        if(act==="close"){if(leave())win.close();return;}
        if(act==="back"){
            if(leave())back==="review"?review():calendar();
            return;
        }
        if(act==="review"){loadReview();return;}
        if(act==="selected-period" && screen==="review"){
            manualMonth=false;
            updateMonth();
            return;
        }
        if((act==="invoice" || act==="create-invoice") && screen==="review"){
            const filter={clientId,month:closingMonth,cutoff};
            if(act==="invoice")showInvoice(saved,filter,loadReview);
            // The editor reloads the snapshot and checks it against the same
            // reviewed days, recipient and period as the detail route.
            else if(!trial)startInvoice({prior:saved,filter,onClose:loadReview});
            return;
        }
        if(act==="travel" && screen==="review"){
            const target=missingTravel().find(e=>e.id===b.dataset.id);
            if(target)form(target,true);
            return;
        }
        if(act==="add"){form(null);return;}
        if(act==="none"){
            const list=missingTravel();
            if(list.length && confirm(list.map(e=>e.workDate+" "+e.siteLabel).join("\n")+"\nこの"+list.length+"件はガソリン代・ETCの請求なしで保存しますか？"))
                commit({noTravel:list.map(e=>e.id)});
            return;
        }
        if(act==="open"){
            const entry=entries().find(e=>e.id===b.dataset.id);
            if(entry.closed){
                find("[data-locked]")?.remove();
                showError(Error("請求済みです（"+entry.invoiceNo+"）。出力の発行履歴から原本を確認できます。"));
                const area=find('[role="alert"]');
                area.insertAdjacentHTML("afterend",`<section data-locked><h3>${entry.workDate}　${h(entry.siteLabel)}</h3>
                    <b>${h(label(client(entry.clientId)))}　${types.labels[entry.kind]} ${entry.quantity}人工 × ${money(entry.unitRateYen)}</b>
                    ${[["住所",entry.address],["作業内容",entry.activity],["使用材料・数量",entry.materials],
                        ["社内メモ",entry.memo],["交通費の条件",entry.travel?.rule]].filter(([,v])=>v).map(([k,v])=>
                        `<p>${k}　${h(v)}</p>`).join("")}</section>`);
                return;
            }
            form(entry);
            return;
        }
        if(act==="distinct"){
            const e=entries().find(x=>x.id===b.dataset.id);
            const same=entries().filter(x=>types.billable(x) && x.workDate===e.workDate && x.clientId===clientId && !x.omit && !x.planned);
            const details=same.map(x=>[types.labels[x.kind],x.siteLabel||"現場名なし",x.activity,x.quantity+"人工",state(x)].filter(Boolean).join(" ／ ")).join("\n");
            if(confirm(e.workDate+" の記録\n"+details+"\nすべて別の作業として集計しますか？"))
                commit({confirmId:e.id});
            return;
        }
        if(act==="day"){
            const date=b.dataset.date;
            if(!batch)selected=new Set([date]);
            else if(selected.has(date))selected.delete(date);
            else selected.add(date);
        }
        if(act==="batch"){
            batch=!batch;
            selected=new Set(batch?[]:[[...selected].find(d=>d.startsWith(month))||month+"-01"]);
        }
        if(act==="today"){
            const date=stamp(new Date());
            month=date.slice(0,7);
            if(!batch)selected=new Set([date]);
        }
        if(act==="prev"||act==="next"){
            const [y,m]=month.split("-").map(Number);
            const first=stamp(new Date(y,m+(act==="prev"?-2:0),1));
            if(!engine.isDate(first))return;
            month=first.slice(0,7);
            if(!batch)selected=new Set([first]);
        }
        calendar();
    }
    let swipe=null;
    win.addEventListener("touchstart",e=>{
        swipe=e.touches.length===1 && e.target.closest(".wl-grid")?e.touches[0]:null;
    },{passive:true});
    win.addEventListener("touchend",e=>{
        if(!swipe || busy || screen!=="cal")return;
        const dx=e.changedTouches[0].clientX-swipe.clientX;
        const dy=e.changedTouches[0].clientY-swipe.clientY;
        swipe=null;
        if(Math.abs(dx)>60 && Math.abs(dx)>2*Math.abs(dy)){
            if(e.cancelable)e.preventDefault();
            navigate(dx<0?"next":"prev");
        }
    });
    win.addEventListener("cancel",e=>{
        e.preventDefault();
        if(screen==="form")navigate("back");
        else navigate("close");
    });
    win.addEventListener("click",e=>{
        e.stopPropagation();
        const b=e.target.closest("button[data-wl]");
        if(!busy && b)navigate(b.dataset.wl,b);
    });
    win.addEventListener("submit",e=>{
        e.stopPropagation();
        e.preventDefault();
        if(!busy && screen==="form")try{submit();}catch(err){showError(err);}
    });
    function refreshVerification(name){
        const verified=field("verified");
        if(!verified)return;
        const note=find("#wl-verified-note");
        if(name==="verified")note.textContent="";
        if(verified.checked && ["kind","workDate","client","formal","status","siteLabel","address","qty","rate",
            "overtime","toll","fuel","tollYen","returnYen","rule","km","kmPerL","yenPerL","origin","route","fuelRound"].includes(name)){
            verified.checked=false;
            note.textContent="作業内容・金額・交通費条件の変更により、再確認が必要です。";
        }
    }
    win.addEventListener("input",e=>{
        e.stopPropagation();
        if(screen!=="form" || busy || e.target.name==="kind" || find("#wl-amounts").dataset.kind!==value("kind"))return;
        dirty=true;
        refreshVerification(e.target.name);
        refresh();
    });
    win.addEventListener("change",e=>{
        e.stopPropagation();
        const name=e.target.name;
        if(busy)return;
        if(screen==="form"){
            // Removing the old, focused control can fire change before the
            // replacement fields exist. The select's own change will refresh.
            if(find("#wl-amounts").dataset.kind!==value("kind"))return;
            dirty=true;
            refreshVerification(name);
            if(name==="client"){
                const t=terms(value("client"));
                if(field("rate"))field("rate").value=value("kind")==="supportLabor"?t?.rate||"":"";
                field("remember").checked=false;
                field("base").value=t?.rate||"";
                field("cutoff").value=t?.cutoff||"";
            }
            if(name==="costUnit"){
                field("costRate").value="";
                field("costQty").value="";
            }
            if(name==="remember" && !field("base").value)field("base").value=value("rate");
            refresh();
        }else if(screen==="review"){
            clientId=value("client");
            if(name==="month"){
                closingMonth=value("month");
                manualMonth=true;
            }
            if(name==="client")field("cutoff").value=terms(clientId)?.cutoff||"";
            cutoff=value("cutoff");
            updateMonth();
        }
    });
    window.addEventListener("beforeunload",e=>{
        if(win.open && (dirty || busy)){e.preventDefault();e.returnValue="";}
    });
    async function open(startAtReview=false){
        if(win.open)return;
        const today=stamp(new Date());
        month=closingMonth=today.slice(0,7);
        batch=dirty=false;
        selected=new Set([today]);
        reviewDate=null;
        manualMonth=false;
        clientId=cutoff=undefined;
        busy=true;
        screen="load";
        layout("日報","<p>読み込み中…</p>");
        win.showModal();
        try{saved=await store.load();startAtReview?review():calendar();}
        catch(err){layout("日報","");showError(err);}
        finally{busy=false;}
    }
    return {open};
}
module.exports={worklog};
