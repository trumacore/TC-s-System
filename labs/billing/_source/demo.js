(function(){
"use strict";
const E=globalThis.FortressWorklog;
const key="tcs-billing-lab-v1";
const $=id=>document.getElementById(id);
const entry=$("entry"), bill=$("billing"), exp=$("expenses"), message=$("entry-note");
const yfmt=v=>BigInt(v).toLocaleString("ja-JP");
const make=(tag,txt,klass)=>{const el=document.createElement(tag);if(txt!=null)el.textContent=txt;if(klass)el.className=klass;return el;};
const jpDate=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const opts=(sel,pairs)=>{sel.replaceChildren(...pairs.map(([value,label])=>{const o=make("option",label);o.value=value;return o;}));};
const random=()=> "wl_"+Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,"0")).join("");
let model={clients:[],entries:[]}, editing=null, result=null, raw=null, persistent=true, storageLocked=false;
try {
  raw=localStorage.getItem(key);
  if(raw!==null){
    const loaded=JSON.parse(raw);
    if(!loaded || !Array.isArray(loaded.clients) || !Array.isArray(loaded.entries)) throw Error("保存形式が不正");
    if(loaded.clients.some(c=>!c || typeof c.id!=="string" || typeof c.label!=="string") ||
       new Set(loaded.clients.map(c=>c.id)).size!==loaded.clients.length ||
       loaded.entries.some(e=>!e || typeof e.id!=="string" || !e.id || !Array.isArray(e.expenses) ||
         e.expenses.some(x=>!x) || !loaded.clients.some(c=>c.id===e.clientId) ||
         [e.closed,e.omit].some(v=>v!==undefined && typeof v!=="boolean")))
      throw Error("保存形式が不正");
    model=loaded;
  }
} catch(err){
  persistent=false; $("storage-note").className="note error";
  storageLocked=raw!==null;
  $("storage-note").textContent=storageLocked ? "保存済みデータを読めなかったため上書きしません。" :
    "端末保存を利用できません。保存・締めは利用できません。";
}
if(persistent) $("storage-note").textContent="日報・登録情報はこのブラウザ内に保存されます。";
function write(next){
  if(!persistent&&!storageLocked)throw Error("端末保存が利用できません。");
  if(storageLocked) throw Error("保存済みデータを保護するため変更できません。");
  if(persistent){
    const previous=localStorage.getItem(key);
    if(previous!==raw) throw Error("別の画面でデータが変わりました。この画面を開き直してから操作してください。");
    const encoded=JSON.stringify(next); localStorage.setItem(key,encoded); raw=encoded;
  }
  model=next; invalidate(); redraw();
}
function invalidate(){
  result=null; $("billing-result").hidden=true; $("export").disabled=true; $("billing-note").textContent="";
}
function addExpense(value={}){
  if(exp.children.length>=10){message.textContent="試作では日報1件につき経費10件までです。";return;}
  const row=make("div",null,"grid");row.dataset.id=value.id||random();
  const kind=make("select"), decision=make("select"), amount=make("input"), rm=make("button","この経費を削除");
  kind.dataset.field="kind";opts(kind,[["ETC","ETC"],["交通費","交通費"],["その他","その他"]]);kind.value=value.kind||"ETC";
  decision.dataset.field="billing";opts(decision,[["","要確認"],["included","別途請求する"],["excluded","請求しない"]]);decision.value=value.billing||"";
  amount.dataset.field="amountYen";amount.inputMode="numeric";amount.maxLength=12;amount.placeholder="必要な場合のみ";amount.value=value.amountYen||"";
  const wrap=(label,el)=>{const l=make("label",label);l.append(el);return l;};
  rm.type="button";rm.addEventListener("click",()=>row.remove());
  row.append(wrap("経費の種別",kind),wrap("請求扱い",decision),wrap("経費金額（円）",amount),rm);
  exp.append(row);
}
const travelKeys=["origin","route","km","kmPerL","yenPerL","tollYen","returnYen","rule","fuelRound"];
function readTravel(){
 const f=entry.elements;
 if(batch || (f.fuel.value==="no" && f.toll.value==="none"))return undefined;
 const t=Object.fromEntries(travelKeys.map(k=>[k,f[k].value.trim()]));
 if(f.toll.value!=="both")delete t.returnYen;
 return {...t,mode:"daily",fuel:f.fuel.value,toll:f.toll.value,verified:f.verified.checked};
}
function previewTravel(){
 const t=readTravel(),f=entry.elements;
 $("travel-fields").hidden=!t;
 $("gas").hidden=t?.fuel!=="yes";
 $("tollField").hidden=t?.toll==="none";
 $("return-field").hidden=t?.toll!=="both";
 $("toll-label").textContent=({one:"片道",both:"往路",total:"往復合計"})[t?.toll]+" ETC（円）";
 const cost=t&&E.travelCost(t,f.workDate.value);
 $("travel-note").textContent=!cost?"":cost.issue?.message??cost.parts.map(x=>x.label+" "+yfmt(x.amount)+"円").join(" ＋ ")+" ＝ "+yfmt(cost.total)+"円";
}
entry.addEventListener("input",previewTravel);
function reset(){
  editing=null;entry.reset();entry.elements.workDate.value=day;previewTravel();exp.replaceChildren();$("cancel").hidden=true;
}
function save(status,planned=false){
  const f=entry.elements, old=model.entries.find(e=>e.id===editing);
  const label=f.client.value.trim();
  if(!label){message.textContent="取引先を入力してください。";return;}
  let client=model.clients.find(a=>a.label===label), clients=model.clients;
  if(!client){client={id:random(),label};clients=[...clients,client];}
  const e={...old,schema:E.INPUT,id:old?.id||random(),revision:(old?.revision||0)+1,kind:"supportLabor",status,
    workDate:f.workDate.value,clientId:client.id,siteLabel:f.siteLabel.value.trim(),
    quantity:f.quantity.value.trim(),unitRateYen:f.unitRateYen.value.trim(),memo:f.memo.value,
    expenses:[...exp.children].map(row=>({id:row.dataset.id,...Object.fromEntries([...row.querySelectorAll("[data-field]")]
      .map(el=>[el.dataset.field,el.value.trim()]))}))};
  if(old?.closed || (old && model.entries.filter(x=>x.id===editing).length!==1)){
    message.textContent="締め済みまたはID重複のため編集できません。";return;
  }
  for(const k of ["address","activity","materials"])e[k]=f[k].value.trim();
  delete e.distinct;
  e.planned=planned;e.overtime=!batch&&f.overtime.checked;
  e.travel=readTravel();
  if(batch && !dates.size){message.textContent="日付を選択してください。";return;}
  if(planned && !/^([1-9]\d{0,11}|0)$/.test(e.unitRateYen)){message.textContent="予定の応援単価を入力してください。";return;}
  if(!E.isDate(e.workDate)){message.textContent="作業日を入力してください。";return;}
  const errors=E.entryIssues(e);

  if(status==="confirmed" && errors.length){message.textContent=errors.map(x=>x.message).join(" ");return;}
  try{
    const additions=batch?[...dates].sort().map(workDate=>({...e,id:random(),workDate,expenses:[],travel:undefined})): [e];
    write({...model,clients,entries:old?model.entries.map(x=>x.id===old.id?e:x):[...model.entries,...additions]});
    day=additions[0].workDate;month=day.slice(0,7);batch=false;dates.clear();
    if(!bill.elements.client.value) bill.elements.client.value=client.id;
    reset();calendar();message.textContent=planned?"予定を保存しました。":status==="confirmed"?"日報を確定しました。":"下書きを保存しました（明細には入りません）。";
  }catch(err){message.textContent="保存できませんでした。 "+err.message;}
}
function edit(e){
  if(e.closed || model.entries.filter(x=>x.id===e.id).length!==1){
    message.textContent="締め済みまたはID重複のため編集できません。";return;
  }
  batch=false;dates.clear();day=e.workDate;month=day.slice(0,7);calendar();invalidate();editing=e.id;const f=entry.elements;f.workDate.value=e.workDate;f.client.value=model.clients.find(x=>x.id===e.clientId)?.label||"";
  f.siteLabel.value=e.siteLabel||"";f.quantity.value=e.quantity;f.unitRateYen.value=e.unitRateYen;f.memo.value=e.memo||"";
  for(const k of ["address","activity","materials"])f[k].value=e[k]||"";
  for(const k of travelKeys)f[k].value=e.travel?.[k]??"";
  const t=e.travel;
  f.overtime.checked=!!e.overtime||t?.mode==="overtime";
  f.fuel.value=t?.fuel||(t?"yes":"no");f.toll.value=t?.toll||(t?.mode==="overtime"?"both":t?"one":"none");
  f.verified.checked=!!t?.verified;
  previewTravel();
  exp.replaceChildren();e.expenses.forEach(addExpense);$("cancel").hidden=false;
  message.textContent="日報を編集中。確定し直すまで前の記録は変わりません。";
  entry.scrollIntoView({block:"start"});
}
function redraw(){
  calendar();refreshLists();
  const saved=bill.elements.client.value;
  $("known-clients").replaceChildren(...model.clients.map(x=>{const option=make("option");option.value=x.label;return option;}));
  opts(bill.elements.client,[["","選択してください"],...model.clients.map(a=>[a.id,a.label])]);
  if(model.clients.some(x=>x.id===saved))bill.elements.client.value=saved;
  const list=$("entry-list");list.replaceChildren();
  if(!model.entries.length){list.append(make("li","日報はまだありません。","muted"));return;}
  for(const e of [...model.entries].reverse()){
    const li=make("li",null,"row"), left=make("div"), b=make("button","編集");
    left.append(make("p",e.workDate+" ｜ "+(e.siteLabel||"応援")),
      make("small",(model.clients.find(x=>x.id===e.clientId)?.label||"不明")+" ｜ "+(e.planned?"予定":e.status==="confirmed"?"実績":"下書き")));
    if(e.closed){b.disabled=true;b.textContent="締め済み";}
    b.type="button";b.addEventListener("click",()=>edit(e));li.append(left,b);list.append(li);
  }
}
function samples(){
  if(model.clients.some(x=>x.id==="sample_client")){
    message.textContent="サンプルは登録済みです。";return;}
  const base={schema:E.INPUT,revision:1,clientId:"sample_client",kind:"supportLabor",status:"confirmed",memo:"",
    quantity:"1",unitRateYen:"18000",expenses:[]};
  const items=[
    {...base,id:"sample_a",workDate:"2026-12-18",siteLabel:"サンプル南棟",
      expenses:[{id:"etc_a",kind:"ETC",billing:"included",amountYen:"880"}]},
    {...base,id:"sample_b",workDate:"2026-12-19",siteLabel:"サンプル北棟",quantity:"0.5"},
    {...base,id:"sample_c",workDate:"2026-12-20",siteLabel:"サンプル倉庫",status:"draft",
      expenses:[{id:"etc_c",kind:"ETC",billing:"",amountYen:""}]}
  ];
  try{
    write({...model,clients:[...model.clients,{id:"sample_client",label:"架空A工業（サンプル）"}],entries:[...model.entries,...items]});
    bill.elements.client.value="sample_client";bill.elements.start.value="2026-12-01";bill.elements.end.value="2026-12-31";
    message.textContent="サンプル3件を追加。明細案を作ると、下書き1件が要確認になります。";
  } catch(err){message.textContent=err.message;}
}
function current(){
  if(!persistent || storageLocked || localStorage.getItem(key)!==raw)
    throw Error("保存状態が確認できません。別画面の変更や保存設定を確認し、再読込してください。");
}
function changeRows(ids,patch){
  try{
    current();
    if(model.entries.some(e=>ids.has(e.id)&&e.invoiceNo))throw Error("発行履歴から取消してください。");
    write({...model,entries:model.entries.map(e=>ids.has(e.id)?{...e,...patch}:e)});
    generate();
  }catch(err){$("billing-note").textContent=err.message;}
}
function action(parent,label,e,patch){
  const button=make("button",label);
  button.type="button";
  button.addEventListener("click",()=>changeRows(new Set([e.id]),patch));
  parent.append(button);
}
function summary(e){
  const row=make("li",null,"row"), box=make("div");
  box.append(make("strong",e.workDate+" ｜ "+(e.siteLabel||"応援")),make("small",e.id+" / 版 "+e.revision));
  if(e.travel && e.travel.origin && e.travel.route && !E.travelCost(e.travel,e.workDate).issue){
    const t=e.travel;
    if(t.mode==="daily"&&t.fuel==="yes")box.append(make("p",t.rule+" ｜ "+t.origin+"発・"+t.route));
    else if(t.mode!=="daily")box.append(make("p",(t.mode==="weekday"?"平日・片道ETC":"平日残業・往復ETC")+" ｜ "+t.origin+"発・"+t.route),
      make("small",t.km+" km ÷ "+t.kmPerL+" km/L × "+t.yenPerL+" 円/L"));
  }
  if(e.travel?.mode==="daily"){
    const t=e.travel;
    if(t.fuel==="yes")box.append(make("small",t.km+" km ÷ "+t.kmPerL+" km/L × "+t.yenPerL+" 円/L"));
    else box.append(make("small",t.rule+" ｜ ETCのみ"));
  }
  row.append(box);return row;
}
function reviewRows(){
  const ids=new Set(result.lines.map(x=>x.sourceId));
  const find=id=>model.entries.find(e=>e.id===id);
  $("counts").textContent="期間内 "+result.count+" 件 ｜ 要確認 "+result.pending.length+" 件 ｜ 確認済み "+ids.size+" 件 ｜ 対象外 "+result.excluded.length+" 件";
  $("ready").replaceChildren(...Array.from(ids,id=>{
    const e=find(id), row=summary(e);
    action(row,"対象外にする",e,{omit:true});return row;
  }));
  $("outside").replaceChildren(...result.excluded.map(x=>{
    const e=find(x.sourceId), row=summary(e);
    row.append(make("strong",e.closed?"締め済み":"手動除外"));
    if(e.planned)row.lastChild.textContent="予定";else if(e.invoiceNo)row.lastChild.textContent="発行済み "+e.invoiceNo;else action(row,e.closed?"締めを解除":"対象に戻す",e,{omit:false,closed:false});return row;
  }));
  $("convert").disabled=$("json").disabled=$("close-period").disabled=result.status!=="ready_for_review";
}
$("close-period").addEventListener("click",()=>{
  if(result?.status==="ready_for_review")
    changeRows(new Set(result.lines.map(x=>x.sourceId)),{closed:true});
});
$("json").addEventListener("click",()=>{
  try{
    current();
    const id=$("contact").value;
    const data=E.localInvoice(result,$("issue").value,/^[1-9][0-9]*$/.test(id)?Number(id):null);
    const a=make("a"), url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    a.href=url;a.download="Worklog-local-"+result.period.end+".json";document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    $("billing-note").textContent="検証用データを生成しました。送信していません。";
  }catch(err){$("billing-note").textContent=err.message;}
});
function generate(){
  invalidate();
  const f=bill.elements;
  try {
    if(editing)throw Error("編集中の日報を保存するか、編集をやめてください。");
    current();
    result=E.review(model.entries,{clientId:f.client.value,start:f.start.value,end:f.end.value});
    reviewRows();
    $("billing-result").hidden=false;
    $("subtotal").textContent=result.candidateSubtotalYen===null ? "合計：要確認" :
      "候補小計："+yfmt(result.candidateSubtotalYen)+"円（税未計算）";
    $("billing-note").textContent=result.status==="needs_review"?"未確定・不明点が残っています。解消するまでCSV出力できません。" :
      result.status==="empty"?"この期間に確定済みの記録がありません。":"確認用の請求明細案です。まだ請求していません。";
    $("line-list").replaceChildren(...result.lines.map(x=>{
      const a=make("li",null,"row"), left=make("div");
      left.append(make("p",x.siteLabel+" ｜ "+x.label),make("small",x.workDate+" ｜ "+x.quantity+x.unit+" × "+yfmt(x.unitRateYen)+"円"));
      left.append(make("small",x.sourceId+" / 版 "+x.sourceRevision));
      a.append(left,make("p",yfmt(x.amountYen)+"円","sum"));return a;
    }));
    $("pending-list").replaceChildren(...result.pending.map(p=>{
      const target=model.entries[p.inputIndex], a=make("li",null,"row"), left=make("div");
      left.append(make("strong","要確認 ｜ "+(p.workDate||"日付不明")+" ｜ "+(target?.siteLabel||"応援")),
        make("p",p.issues.map(i=>i.message).join(" ")));a.append(left);
      left.append(make("small",p.sourceId));
      if(target && !p.issues.some(i=>i.code==="duplicate_source")){const b=make("button","確認");b.type="button";b.addEventListener("click",()=>edit(target));a.append(b);
        action(a,"対象外にする",target,{omit:true});
        if(p.issues.some(i=>i.code==="same_day"))action(a,"別作業と確認",target,{distinct:p.signature});
      }return a;
    }),...result.issues.map(i=>make("li",i.message,"note")));
    $("export").disabled=result.status!=="ready_for_review";
  }catch(err){$("billing-note").textContent=err.message;}
}
$("sample").addEventListener("click",samples);$("add-expense").addEventListener("click",()=>addExpense());
$("cancel").addEventListener("click",()=>{reset();message.textContent="編集をやめました。";});
$("confirm").addEventListener("click",()=>save("confirmed"));$("save-draft").addEventListener("click",()=>save("draft"));
entry.addEventListener("submit",e=>{e.preventDefault();message.textContent="予定・実績・下書きの保存ボタンを選んでください。";});
bill.addEventListener("submit",e=>{e.preventDefault();generate();});bill.addEventListener("input",invalidate);
$("export").addEventListener("click",()=>{
  try{current();}catch(err){$("billing-note").textContent=err.message;return;}
  const a=make("a");a.download="Fortress-worklog-draft-"+result.period.end+".csv";
  const url=URL.createObjectURL(new Blob([E.toDraftCsv(result)],{type:"text/csv;charset=utf-8"}));
  a.href=url;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
});
const today=jpDate();bill.elements.start.value=today.slice(0,8)+"01";bill.elements.end.value=today;
/* @ui */
reset();redraw();
})();
