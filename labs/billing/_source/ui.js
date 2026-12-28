const I=globalThis.InvoiceEngine,A=globalThis.WorklogAdapter,F=entry.elements;
let day=today,month=today.slice(0,7),batch=false,dates=new Set(),timer;
function notifyUser(text){
 $("toast").textContent=text;$("toast").hidden=false;
 clearTimeout(timer);timer=setTimeout(()=>$("toast").hidden=true,4200);
}
function reportError(err){
 notifyUser(err.message);
 if(!Number.isInteger(err.lineIndex))return;
 const field=$("lines").children[err.lineIndex]?.querySelector('[data-key="'+err.field+'"]');
 if(!field)return;
 const link=$("fix-line");
 link.textContent=err.message+"　入力欄へ";
 link.hidden=false;
 link.onclick=()=>{
   if($("toast").textContent===err.message)$("toast").hidden=true;
   field.focus({preventScroll:true});field.scrollIntoView({block:"center"});
 };
}
function run(fn){return async ev=>{try{await fn(ev)}catch(err){reportError(err)}}}
function on(id,fn){$(id).onclick=run(fn)}
function btn(parent,label,fn){
 const b=make("button",label);b.type="button";b.onclick=run(fn);parent.append(b);return b;
}
function customer(id){return model.clients.find(c=>c.id===id)}
function hasTripDefaults(c){
 return c?.fuel==="yes" || ["one","both","total"].includes(c?.toll);
}
function syncTripChoice(){
 const c=model.clients.find(x=>x.label.trim()===F.client.value.trim());
 $("batch-travel").hidden=!batch || !hasTripDefaults(c);
 F.noTrip.checked=false;
}
function calendar(){
 const el=$("calendar");el.replaceChildren();
 const start=new Date(month+"-01T00:00:00Z"),offset=start.getUTCDay();
 $("month").textContent=month.replace("-"," 年 ")+" 月";
 for(const w of "日月火水木金土")el.append(make("span",w));
 for(let i=0;i<42;i++){
   const dt=new Date(+start+(i-offset)*86400000).toISOString().slice(0,10);
   if(!dt.startsWith(month)){el.append(make("span"));continue}
   const records=model.entries.filter(e=>e.workDate===dt);
   const b=btn(el,String(Number(dt.slice(-2))),()=>{
     if(!batch && records.length===1 && !records[0].closed){edit(records[0]);return;}
     if(!batch && !canLeaveEntry())return;
     day=dt;
     if(batch){if(dates.has(dt))dates.delete(dt);else dates.add(dt);syncTripChoice()}
     else reset();
     calendar();
   });
   b.dataset.date=dt;
   b.classList.toggle("selected",batch?dates.has(dt):dt===day);
   b.classList.toggle("today",dt===today);
   for(const e of records.slice(0,2)){
     const code=e.planned?"予":e.status==="confirmed"?"実":"下";
     b.append(make("small",code+" "+(e.siteLabel||customer(e.clientId)?.label||"応援"),e.planned?"plan":""));
   }
   if(records.length>2)b.append(make("small","+"+(records.length-2)));
 }
 $("multi").textContent=batch?"複数日を終了":"複数日を選択";
 $("selected").textContent=batch?"選択 "+dates.size+" 日 ｜ "+[...dates].sort().join("、"):day+" ｜ 予 予定・実 実績・下 下書き";
 $("single-date").hidden=batch;
 $("batch-dates").hidden=!batch;
 $("batch-days").textContent=dates.size?"作業日 "+dates.size+" 日 ｜ "+[...dates].sort().join("、"):"カレンダーで作業日を選択してください。";
 $("newDay").hidden=batch;
 $("dayTravel").hidden=$("dayExpenses").hidden=F.overtime.disabled=F.workDate.disabled=batch;
 $("dayRows").replaceChildren();
 if(!batch)for(const e of model.entries.filter(x=>x.workDate===day))
   btn($("dayRows"),(e.planned?"予定":e.closed?"締済":e.status==="confirmed"?"実績":"下書き")+" "+(e.siteLabel||customer(e.clientId).label),()=>edit(e));
}
function move(n){
 const d=new Date(month+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+n);month=d.toISOString().slice(0,7);calendar();
}
on("prev",()=>move(-1));on("next",()=>move(1));
on("today",()=>{if(!batch&&!canLeaveEntry())return;day=today;month=day.slice(0,7);if(!batch)reset();calendar()});
on("newDay",()=>{if(!canLeaveEntry())return;reset();entry.scrollIntoView()});
on("multi",()=>{if(!canLeaveEntry())return;batch=!batch;dates.clear();reset();calendar()});
on("plan",()=>save("draft",true));
let startTouch;
$("calendar").ontouchstart=e=>{startTouch=e.touches[0]};
$("calendar").ontouchend=e=>{
 const t=e.changedTouches[0];if(!startTouch)return;
 const dx=t.clientX-startTouch.clientX;
 if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(t.clientY-startTouch.clientY)*1.6){e.preventDefault();move(dx<0?1:-1)}
};
let entryDirty=false,boundClient=null,boundLabel="";
function canLeaveEntry(){
 return !(entryDirty || dates.size) || window.confirm("保存していない日報の入力や選択を破棄しますか？");
}
entry.addEventListener("input",e=>{
 entryDirty=true;
 if(e.target!==F.verified)F.verified.checked=false;
 if(e.target===F.client)syncTripChoice();
 if(e.target===F.workDate&&!batch&&E.isDate(F.workDate.value)){
   day=F.workDate.value;month=day.slice(0,7);calendar();
 }
 previewTravel();
});
F.toll.onchange=()=>{F.tollYen.value=F.returnYen.value="";previewTravel()};
// A label can be renamed. Keep the selected ID until the user changes clients.
function syncEntryClient(){
 const label=F.client.value.trim();
 if(label===boundLabel)return;
 const c=model.clients.find(x=>x.label.trim()===label);
 const switching=!!boundLabel;
 boundClient=c?.id??null;boundLabel=label;entryDirty=true;
 syncTripChoice();
 // The first client can be entered after the operator has filled the rate.
 if(switching || !F.unitRateYen.value.trim())F.unitRateYen.value=c?.rate??"";
 if(!switching && readTravel()){
   F.verified.checked=false;previewTravel();return;
 }
 for(const k of travelKeys)F[k].value="";
 F.toll.value=batch?"none":c?.toll||"none";F.fuel.value=batch?"no":c?.fuel||"no";
 F.rule.value=batch?"":c?.rule||"";F.verified.checked=false;
 if(switching){
   for(const x of exp.querySelectorAll('[data-field="billing"]'))x.value="";
   message.textContent="取引先を変更しました。単価・交通費・経費の請求扱いを確認してください。";
 }
 previewTravel();
}
F.client.onchange=syncEntryClient;
function fields(parent,spec){
 const map={};
 for(const [id,label,type] of spec){
   const l=make("label",label),input=make(Array.isArray(type)?"select":"input");
   if(Array.isArray(type))opts(input,type);
   else{input.type=type||"text";input.maxLength=120}
   input.dataset.key=id;l.append(input);parent.append(l);map[id]=input;
 }
 return map;
}
const readFields=map=>Object.fromEntries(Object.entries(map).map(([k,x])=>[k,x.value.trim()]));
function populate(map,obj={}){for(const [k,x] of Object.entries(map))x.value=obj[k]??x.options?.[0]?.value??""}
const company=fields($("company"),[["name","正式名"],["brand","屋号"],["zip","郵便番号"],["address","自社住所"],["contact","連絡先"],["bank","振込先"],["reg","登録番号（見本）"]]);
const cust=fields($("customer"),[["label","取引先名（日報）"],["formal","正式名"],["salute","宛名・敬称"],["address","住所"],["cutoff","締め日"],["terms","支払条件"],["rate","基本単価"],["rule","交通費ルール"],["fuel","ガソリン初期値",[["no","なし"],["yes","あり"]]],["toll","ETC初期値",[["none","なし"],["one","片道"],["both","往復別額"],["total","往復合計"]]]]);
const head=fields($("headFields"),[["number","請求番号"],["issued","発行日","date"],["due","支払期限","date"],["to","宛先名・敬称"],["toAddress","宛先住所"]]);
function refreshLists(){
 for(const id of ["masterChoice","recipient"]){
   const s=$(id),v=s.value;
   opts(s,[["",id==="recipient"?"手入力":"新規"],...model.clients.map(c=>[c.id,c.label])]);
   s.value=customer(v)?v:"";
 }
 showHistory();
}
$("masterChoice").onchange=e=>populate(cust,customer(e.target.value));
on("saveCustomer",()=>{
 current();const c={id:$("masterChoice").value||random(),...readFields(cust)};
 if(!c.label||c.label.length>80||model.clients.some(x=>x.id!==c.id&&x.label===c.label)||c.rate&&!/^(0|[1-9]\d{0,11})$/.test(c.rate))throw Error("取引先名の重複・空欄または基本単価を確認してください。");
 write({...model,clients:customer(c.id)?model.clients.map(x=>x.id===c.id?c:x):[...model.clients,c]});
 if(boundClient===c.id && F.client.value.trim()===boundLabel){
   F.client.value=c.label;boundLabel=c.label.trim();
   syncTripChoice();
 }
 $("masterChoice").value=c.id;notifyUser("取引先を保存しました。");
});
let seal=model.company?.seal||"";
function displaySeal(){const im=$("sealPreview");im.hidden=!seal;if(seal)im.src=seal;else im.removeAttribute("src")}
function showRegChoice(){$("sample-reg").hidden=company.reg.value===I.sampleReg}
populate(company,model.company??{reg:I.sampleReg});displaySeal();showRegChoice();
for(const field of Object.values(company))field.oninput=()=>{showRegChoice();dirty()};
on("sample-reg",()=>{company.reg.value=I.sampleReg;showRegChoice();dirty();notifyUser("見本番号を入力しました。自社情報を保存してください。")});
on("example-company",()=>{
 if((seal||Object.entries(readFields(company)).some(([k,v])=>v&&(k!=="reg"||v!==I.sampleReg)))&&!window.confirm("入力欄を架空の自社情報と見本印に入れ替えますか？"))return;
 const stamp=make("canvas");stamp.width=stamp.height=144;
 const ctx=stamp.getContext("2d");
 ctx.strokeStyle=ctx.fillStyle="#b63d2f";ctx.lineWidth=6;
 ctx.strokeRect(5,5,134,134);
 ctx.textAlign="center";ctx.textBaseline="middle";ctx.font="bold 50px sans-serif";
 ctx.fillText("見本",72,74);
 populate(company,{name:"試験シーリング",reg:I.sampleReg,bank:"試験用・振込不要"});
 seal=stamp.toDataURL("image/png");displaySeal();showRegChoice();dirty();
 notifyUser("見本を入力しました。確認して「自社情報を保存」を押してください。");
});
on("removeSeal",()=>{seal="";$("sealFile").value="";displaySeal();dirty()});
$("sealFile").onchange=run(async e=>{
 const f=e.target.files[0];if(!f)return;
 e.target.value="";
 if(f.size>1000000||!["image/jpeg","image/png"].includes(f.type))throw Error("1 MB 以下の PNG / JPEG を選択してください。");
 const bytes=new Uint8Array(await f.arrayBuffer());
 if(f.type==="image/png"?bytes.slice(0,8).join()!=="137,80,78,71,13,10,26,10":bytes[0]!==255||bytes[1]!==216)throw Error("画像形式が一致しません。");
 const im=await createImageBitmap(f);
 try{
   if(Math.max(im.width,im.height)>2048)throw Error("画像の各辺は2048 px までです。");
   const c=make("canvas"),scale=Math.min(1,240/Math.max(im.width,im.height));
   c.width=Math.max(1,Math.round(im.width*scale));c.height=Math.max(1,Math.round(im.height*scale));
   c.getContext("2d").drawImage(im,0,0,c.width,c.height);
   seal=c.toDataURL("image/png");displaySeal();dirty();notifyUser("印影を確認し、自社情報を保存してください。");
 }finally{im.close()}
});
on("saveCompany",()=>{
 current();
 if(company.reg.value!==I.sampleReg)throw Error("試用版は見本番号専用です。「番号だけを見本に変更」を押してください。");
 write({...model,company:{...readFields(company),seal}});dirty();hideProof();notifyUser("自社情報を保存しました。");
});
let lines=[],scope=null,shown=null,draftId=random();
const ledger=()=>model.ledger||[];
const unsetTax=x=>(x.rate===""||x.rate===undefined)&&(x.category===""||x.category===undefined);
function reviewDates(){
 const dates=lines.map(x=>x.date).filter(E.isDate);
 const issued=head.issued.value,notes=[];
 if(issued&&dates.some(day=>day>issued))notes.push("発行日より後の取引があります。事前の請求か、日付の入力違いかを確認してください。");
 if(dates.some(day=>day.slice(0,4)!==dates[0].slice(0,4)))
   notes.push("取引日が年をまたいでいます。年ごとの金額と税額を確認してください。");
 if(scope&&dates.some(day=>day<scope.start||day>scope.end))notes.push("日報の取込期間外の取引日があります。");
 const el=$("date-note"),message=notes.join("\n");
 if(el.textContent!==message)el.textContent=message;
 el.hidden=!notes.length;
}
function dirty(){
 $("checked").checked=false;$("calc").textContent="再計算して確認してください。";
 if(!$("fix-line").hidden)$("toast").hidden=true;
 $("fix-line").onclick=null;
 $("fix-line").hidden=$("legacy-note").hidden=true;
 $("standard-empty").disabled=!lines.some(unsetTax);
 reviewDates();
 shown=null;$("sheet").replaceChildren();$("printInv").disabled=true;
}
function manual(){
 return {id:random(),sourceType:"manual",date:"",name:"",unit:"件",qty:"1",price:"",rate:"",category:""};
}
function renderLines(){
 dirty();$("lines").replaceChildren();
 lines.forEach((x,i)=>{
   const row=make("fieldset");row.append(make("legend","明細 "+(i+1)+" ｜ "+(x.sourceId?("日報 "+x.sourceId+" 版 "+x.sourceRevision):"手入力")));
   const g=make("div",null,"grid");row.append(g);
   const tax=I.taxChoice(x);
   const unsupported=!tax&&!unsetTax(x);
   const options=[["",unsupported?"要確認・選び直す":"選択"],["normal","標準 10%"]];
   if(x.sourceType==="manual")options.push(["reduced","軽減 8%（対象品のみ）"]);
   const map=fields(g,[["date","取引日","date"],["name","取引内容"],["qty","数量"],["unit","単位"],["price","単価（円）"],["category","税区分",options]]);
   if(unsupported){
     const category=x.category==="normal"?"標準":x.category==="reduced"?"軽減":"不明";
     row.append(make("p","保存値は税率 "+(x.rate?x.rate+"%":"未入力")+"、区分 "+category+" です。選び直してください。","note"));
   }
   if(x.sourceType==="worklog"){
     for(const k of ["date","qty","unit","price"])map[k].readOnly=true;
     row.append(make("p","作業日・数量・単位・単価は日報と連動します。訂正は日報を編集し、締めから取り込み直してください。","muted"));
   }
   map.name.maxLength=160;
   map.qty.inputMode="decimal";map.price.inputMode="numeric";
   populate(map,{...x,category:tax});
   for(const [k,v] of Object.entries(map))v.oninput=()=>{x[k]=v.value.trim();dirty()};
   map.category.oninput=()=>{
     x.category=map.category.value;x.rate=I.rates[x.category]||"";
     if(unsupported){row.querySelector(".note")?.remove();map.category.options[0].textContent="選択"}
     dirty();
   };
   const bar=make("div",null,"actions");row.append(bar);
   for(const [label,n] of [["↑",-1],["↓",1]])btn(bar,label,()=>{
     lines.splice(i,1);lines.splice(i+n,0,x);renderLines();
   }).disabled=!lines[i+n];
   btn(bar,"複製",()=>{lines.splice(i+1,0,{...x,id:random(),sourceType:"manual",sourceId:"",sourceRevision:""});renderLines()}).disabled=x.sourceType!=="manual";
   btn(bar,"削除",()=>{lines.splice(i,1);renderLines()}).disabled=x.sourceType!=="manual";
   $("lines").append(row);
 });
}
on("standard-empty",()=>{
 for(const x of lines)if(unsetTax(x)){x.category="normal";x.rate=I.rates.normal}
 renderLines();
});
function setRecipient(c){
 head.to.value=c?[c.formal||c.label,c.salute].filter(Boolean).join(" "):"";
 head.toAddress.value=c?.address||"";dirty();
}
$("recipient").onchange=e=>{
 // Choosing a saved recipient on a blank invoice is also the start of a Worklog lookup.
 const untouched=JSON.stringify(draft())===emptyDraft;
 setRecipient(customer(e.target.value));
 if(untouched)emptyDraft=JSON.stringify(draft());
};
for(const el of [...Object.values(head),$("basis"),$("rounding")])el.oninput=dirty;
function load(d){
 draftId=d.draftId||random();scope=d.scope||null;lines=structuredClone(d.lines);
 $("invoice-period").hidden=!scope;
 $("invoice-period").textContent=scope?"日報の取込期間 ｜ "+periodLabel(scope):"";
 populate(head,d);$("recipient").value=scope?.clientId||"";$("recipient").disabled=!!scope;
 $("basis").value=d.basis||"";$("rounding").value=d.rounding||"";renderLines();$("inv").scrollIntoView();
}
function draft(){
 return {schema:I.schema,draftId,...readFields(head),basis:$("basis").value,rounding:$("rounding").value,
   scope,lines:structuredClone(lines)};
}
function checkScope(d){
 if(editing)throw Error("編集中の日報を保存するか、編集をやめてください。");
 if(d.scope){
   checkEntrySaved();
   A.verify(d,E.review(model.entries,d.scope));
 }
 else if(d.lines.some(x=>x.sourceType!=="manual"))throw Error("締め期間を確認してください。");
}
on("from-worklog",()=>{
 if($("recipient").value && bill.elements.client.value!==$("recipient").value){
   bill.elements.client.value=$("recipient").value;syncPeriod();
 }
 $("closing").scrollIntoView({block:"start"});
});
function sameWorklogDraft(d,s){
 if(d?.scope?.clientId!==s.clientId || d.scope.start!==s.start || d.scope.end!==s.end ||
    ledger().some(x=>x.draftId===d.draftId))return false;
 try{A.verify(d,result);return true}
 catch{return false} // a different set of days or versions must be imported afresh
}
on("convert",()=>{
 const s=reviewedPeriod();
 if(sameWorklogDraft(draft(),s)){
   $("inv").scrollIntoView({block:"start"});notifyUser("編集中の請求書を開きました。");return;
 }
 if(!canReplaceDraft())return;
 current();
 if(sameWorklogDraft(model.draft,s)){
   load(model.draft);notifyUser("同じ日報の保存済み下書きを開きました。");return;
 }
 load({scope:s,lines:A.rows(result),issued:today});setRecipient(customer(s.clientId));
});
on("plus",()=>{lines.push(manual());renderLines();$("lines").lastChild.scrollIntoView()});
let emptyDraft="";
function canReplaceDraft(){
 const currentDraft=JSON.stringify(draft());
 return currentDraft===emptyDraft||currentDraft===JSON.stringify(model.draft)||
   window.confirm("編集中の請求書を入れ替えますか？ 保存していない入力は失われます。");
}
on("blank",()=>{
 if(canReplaceDraft()){load({lines:[manual()],issued:today});emptyDraft=JSON.stringify(draft())}
});
on("loadDraft",()=>{if(!model.draft)throw Error("下書きはありません。");if(canReplaceDraft())load(model.draft)});
on("saveInv",()=>{
 current();
 const d=draft();
 if(d.scope)checkScope(d);
 if(model.draft&&model.draft.draftId!==draftId&&!window.confirm("保存中の下書き1件を置き換えますか？"))return;
 write({...model,draft:d});notifyUser("下書き1件を保存しました。");
});
function renderSheet(sheet,s,isDraft){
 sheet.replaceChildren();
 const h=make("h1",isDraft?"請求書（下書き）":"請求書");
 const mark=s.schema===I.issued?"見本・提出不可":"試用";
 sheet.append(h,make("p",mark+" ｜ No. "+s.number+"　発行日 "+s.issued));
 if(s.project)sheet.append(make("p","工事名　"+s.project));
 const parties=make("div",null,"parties"),to=make("div"),from=make("div"),c=s.issuer;
 to.append(make("h2",s.to),make("p",s.toAddress),make("p","支払期限 "+s.due));
 for(const str of [c.name,c.brand,c.reg,c.zip,c.address,c.contact])if(str)from.append(make("p",str));
 if(c.seal){const im=make("img");im.src=c.seal;im.alt="印影";from.append(im)}
 parties.append(to,from);sheet.append(parties,make("p","ご請求額　"+yfmt(s.total)+" 円","total"));
 const table=make("table"),thead=make("thead"),tr=make("tr"),body=make("tbody");
 for(const t of ["取引日","取引内容","数量","単価","税率","金額"])tr.append(make("th",t));
 thead.append(tr);table.append(thead,body);
 for(const x of s.lines){
   const r=make("tr");
   for(const v of [x.date,x.name,x.qty+x.unit,yfmt(x.price),x.rate+"%"+(x.category==="reduced"?"※":""),yfmt(x.amount)])r.append(make("td",v));
   body.append(r);
 }
 const end=make("div",null,"end"),basis=s.basis==="in"?"税込":"税別";
 const reduced=s.lines.some(x=>x.category==="reduced");
 end.append(make("p","金額は"+basis+"（円）"+(reduced||s.schema==="fortress.issued.v1"?"　※ 軽減税率対象":"")));
 for(const g of s.groups)end.append(make("p",g.rate+"%対象　"+yfmt(g.base)+" 円　"+(s.basis==="in"?"うち":"")+"消費税 "+yfmt(g.tax)+" 円"));
 end.append(make("p","対価計 "+yfmt(s.subtotal)+" 円　消費税計 "+yfmt(s.tax)+" 円"),make("p","振込先　"+(c.bank||"未記入")));
 sheet.append(table,end);
}
function preview(s,isDraft=false){
 renderSheet($("sheet"),s,isDraft);
 $("legacy-note").hidden=isDraft||s.schema===I.issued;
 shown=s;$("printInv").disabled=false;
 $("output").scrollIntoView();
}
on("previewInv",()=>{
 const d=draft();current();checkScope(d);
 const sums=I.calculate(d);
 $("calc").textContent="合計 "+yfmt(sums.total)+" 円 ｜ 消費税 "+yfmt(sums.tax)+" 円";
 preview({...d,...sums,issuer:model.company||{}},true);
});
on("finalInv",()=>{
 current();const d=draft();checkScope(d);
 if(!model.company)throw Error("「登録」で架空の自社情報を保存してください。");
 if(seal!==(model.company?.seal||"")||Object.entries(readFields(company)).some(([k,v])=>v!==(model.company?.[k]||"")))
   throw Error("印影・自社情報の変更を保存してください。");
 const s=I.issue({...d,issuer:model.company,checked:$("checked").checked},ledger());
 if(model.draft&&model.draft.draftId!==draftId&&!window.confirm("確定すると、保存中の下書き1件も入れ替わります。続けますか？"))return;
 current();
 const ids=new Set(s.lines.filter(l=>l.sourceType==="worklog").map(l=>l.sourceId));
 write({...model,draft:d,ledger:[...ledger(),s],entries:model.entries.map(e=>ids.has(e.id)?{...e,closed:true,invoiceNo:s.number}:e)});
 $("checked").checked=false;preview(s);notifyUser("端末内で試用発行を確定しました。");
});
on("printInv",async()=>{
 if(!shown)return;current();
 document.body.classList.remove("print-quote");
 const target=shown;
 await Promise.all([...$("sheet").querySelectorAll("img")].map(im=>im.decode()));
 current();if(shown===target)window.print();
});
function showHistory(){
 const el=$("history");el.replaceChildren();if(!ledger().length)el.append(make("p","まだ試用発行した請求書はありません。","muted"));
 for(const s of ledger().slice().reverse()){
   const row=make("div",null,"actions");el.append(row);
   row.append(make("p",(s.cancelled?"取消済み ":"発行済み ")+s.number+" ｜ "+s.to+" ｜ "+yfmt(s.total)+" 円"));
   if(s.cancelled)continue;
   btn(row,"原本を表示",()=>{current();preview(s)});
   btn(row,"取消",()=>{
     if(!window.confirm(s.number+" を取消し、対象日報を戻します。番号は再利用できません。"))return;
     current();
     write({...model,ledger:ledger().map(x=>x.number===s.number?{...x,cancelled:true}:x),
       entries:model.entries.map(e=>e.invoiceNo===s.number?{...e,invoiceNo:undefined,closed:false}:e)});
     dirty();
   });
 }
}
function saveJson(text,name){
 const a=make("a"),url=URL.createObjectURL(new Blob([text],{type:"application/json"}));
 a.href=url;a.download=name+"-"+today+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
on("backup",()=>{
 current();saveJson(JSON.stringify({schema:"tcs.billing.lab.v1",model}),"TCS-billing-trial");
});
on("preserve",()=>{
 if(!storageLocked||raw===null)return;
 saveJson(raw,"TCS-billing-unverified");
 notifyUser("保全用コピーの保存先を確認してください。通常の復元用ファイルとは形式が異なります。");
});
window.addEventListener("storage",e=>{
 if(e.key!==key&&e.key!==null)return;
 dirty();hideProof();invalidate();
 $("storage-note").textContent="別の画面で保存状態が変わりました。再読み込みして内容を確認してください。";
});
$("restore").onchange=run(async ev=>{
 const f=ev.target.files[0];ev.target.value="";if(!f)return;
 if(raw!==null||f.size>10000000)throw Error("復元は空の保存先、10 MB 以下に限ります。");
 const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer()));
 if(data?.schema!=="tcs.billing.lab.v1")throw Error("復元形式を確認してください。");
 const m=data.model;
 records.validate(m);
 const prior=(m.ledger||[]).map(s=>({...s,cancelled:s.cancelled??false}));
 for(const c of [m.company,...prior.map(x=>x.issuer)])if(c?.seal){
   if(!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(c.seal))throw Error("印影の形式が不正です。");
   const im=new Image();im.src=c.seal;await im.decode();
   if(Math.max(im.width,im.height)>240)throw Error("印影サイズが不正です。");
 }
 current();if(raw!==null)throw Error("既存データがあります。");
 if(!canLeaveEntry())return;
 write({...m,ledger:prior});location.reload();
});
head.issued.value=today;
lines=[manual()];renderLines();emptyDraft=JSON.stringify(draft());
