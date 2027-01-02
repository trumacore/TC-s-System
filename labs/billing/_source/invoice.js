// Pure invoice contract. No DOM, storage, Worklog or network.
(function(root,factory){
 const api=factory();
 if(typeof module==="object"&&module.exports)module.exports=api;
 else root.InvoiceEngine=api;
})(globalThis,()=>{
 "use strict";
 const schema="fortress.invoice.v1";
 const oldIssued="fortress.issued.v1",issued="fortress.issued.v2";
 const sampleReg="T0000000000000";
 const rates=Object.freeze({normal:"10",reduced:"8"});
 // Worklog currently supplies support labor and related charges, not sales of goods.
 function taxChoice(l){
   if(l.category==="normal"&&l.rate===rates.normal)return "normal";
   if(l.sourceType==="manual"&&l.category==="reduced"&&l.rate===rates.reduced)return "reduced";
   return "";
 }
 function check(ok,msg,lineIndex,field){
   if(ok)return;
   const error=Error(msg);
   if(field)Object.assign(error,{lineIndex,field});
   throw error;
 }
 function date(s){return typeof s==="string"&&/^[1-9]\d{3}-\d\d-\d\d$/.test(s)&&
   Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s}
 function string(s,n=120){return typeof s==="string"&&s.trim()&&s.length<=n}
 function round(a,b,mode){
   check(["floor","ceil","nearest"].includes(mode),"消費税の丸めを選択してください。");
   return (a+(mode==="ceil"?b-1n:mode==="nearest"?b/2n:0n))/b;
 }
 function pick(x,names){return Object.fromEntries(names.split(" ").map(k=>[k,x[k]??""]))}
 function evaluate(d,estimateMode,legacy=false){
   check(d.schema===schema&&Array.isArray(d.lines)&&d.lines.length,"明細を入力してください。");
   check(["in","out"].includes(d.basis),"税込・税別を選択してください。");
   const buckets=new Map(),ids=new Set();
   const lines=d.lines.map((l,i)=>{
     const prefix=(i+1)+"行目・";
     check(string(l.id,240)&&!ids.has(l.id),prefix+"明細IDが不正または重複しています。");ids.add(l.id);
     check(date(l.date),prefix+"取引日を確認してください。",i,"date");
     check(string(l.name,160),prefix+"品目を入力してください。",i,"name");
     check(string(l.unit,12),prefix+"単位を確認してください。",i,"unit");
     check(!l.basis||l.basis===d.basis,prefix+"内税と外税が混在しています。");
     check(typeof l.qty==="string"&&/^\d{1,6}(\.\d{1,3})?$/.test(l.qty),
       prefix+"数量は整数6桁、小数3桁以内で入力してください。",i,"qty");
     check(typeof l.price==="string"&&/^\d{1,12}$/.test(l.price),
       prefix+"単価は12桁以内の整数円で入力してください。",i,"price");
     const [w,f=""]=l.qty.split("."),q=BigInt(w+f.padEnd(3,"0")),a=q*BigInt(l.price);
     check(q>0n,prefix+"数量は正数にしてください。",i,"qty");
     let amount=a/1000n;
     if(estimateMode){
       check(l.sourceType==="estimate",prefix+"見積明細を確認してください。");
       if(a%1000n){
         check(["floor","ceil","nearest"].includes(estimateMode.lineRounding),prefix+"明細金額の端数処理を選択してください。");
         amount=round(a,1000n,estimateMode.lineRounding);
       }
       check(String(amount)===l.amount,prefix+"数量と単価から計算した金額が見積と一致しません。明細の端数処理を確認してください。");
     }else check(a%1000n===0n,prefix+"数量は正数、金額は整数円にしてください。",i,"qty");
     check(typeof l.rate==="string"&&/^(0|[1-9]\d?)$/.test(l.rate)&&["normal","reduced"].includes(l.category),prefix+"税率と区分を明示してください。",i,"category");
     // This trial's reduced marker means 8%. Do not infer a category from the number.
     check(l.category!=="reduced"||l.rate==="8",prefix+"軽減の区分は8%に対応しています。税率と区分を確認してください。",i,"category");
     if(!legacy&&!estimateMode){
       check(l.date>="2023-10-01",prefix+"この試用版の取引日は2023年10月1日以降が対象です。",i,"date");
       check(taxChoice(l),prefix+(l.sourceType==="manual"?"税率は標準10%か軽減8%を選び直してください。":"日報・工事の税率は標準10%を選んでください。"),i,"category");
     }
     buckets.set(l.rate,(buckets.get(l.rate)||0n)+amount);
     return {...pick(l,"id date name unit qty price rate category sourceId sourceRevision sourceType"),amount:String(amount)};
   });
   let subtotal=0n,tax=0n;
   const groups=Array.from(buckets,([rate,base])=>{
     const r=BigInt(rate),t=round(base*r,d.basis==="in"?100n+r:100n,d.rounding);
     subtotal+=base;tax+=t;
     return {rate,base:String(base),tax:String(t)};
   });
   return {schema:"fortress.totals.v1",lines,groups,subtotal:String(subtotal),tax:String(tax),
     total:String(subtotal+(d.basis==="in"?0n:tax))};
 }
 function calculate(d){return evaluate(d,null)}
 // Only a preview may use the source document's verified line rounding.
 function previewEstimate(d,lineRounding){return evaluate(d,{lineRounding})}
 function snapshot(d,ledger,legacy){
   const totals=evaluate(d,null,legacy);
   check(string(d.number,40)&&d.number===d.number.trim()&&/^[A-Za-z0-9_-]+$/.test(d.number),"番号は半角英数字、ハイフン、下線で指定してください。");
   check(!ledger.some(x=>x.number.toUpperCase()===d.number.toUpperCase()),"使用済み番号です。取消後も再利用できません。");
   check(date(d.issued)&&date(d.due)&&d.issued<=d.due,"発行日と支払期限を確認してください。");
   check(string(d.to)&&string(d.issuer?.name),"宛先と自社名を確認してください。");
   check(typeof d.issuer.reg==="string"&&/^T\d{13}$/.test(d.issuer.reg),"登録番号（T＋13桁）を確認してください。");
   if(!legacy)check(d.issuer.reg===sampleReg,"試用発行には「登録」で見本番号を設定し、自社情報を保存してください。");
   const seal=d.issuer.seal===undefined?"":d.issuer.seal;
   const png=typeof seal==="string"&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(seal);
   check(png||(!legacy&&seal===""),"印影の形式を確認してください。");
   check(d.checked===true,"取引日ごとの税率、区分、金額を確認してください。");
   if(d.draftId)check(!ledger.some(x=>!x.cancelled&&x.draftId===d.draftId),"発行済みの下書きです。訂正は取消後に行ってください。");
   const used=new Set(ledger.filter(x=>!x.cancelled).flatMap(x=>x.lines.filter(l=>l.sourceId).map(l=>JSON.stringify([l.sourceType,l.sourceId]))));
   for(const l of totals.lines){
     if(l.sourceType!=="manual"){
       check(["worklog","estimate","contract"].includes(l.sourceType)&&string(l.sourceId)&&Number.isSafeInteger(l.sourceRevision)&&l.sourceRevision>0,"参照元が不正です。");
       check(!used.has(JSON.stringify([l.sourceType,l.sourceId])),"発行済みの元データを含みます。");
     }
   }
   const copy={...pick(d,"draftId number issued due to toAddress basis rounding"),
     issuer:pick(d.issuer,"name brand zip address contact bank reg seal"),...totals,schema:legacy?oldIssued:issued};
   return JSON.parse(JSON.stringify(copy));
 }
 // New drafts cannot opt in to old rules. Only the stored original selects its replay version.
 function issue(d,ledger=[]){return snapshot(d,ledger,false)}
 // Field order in JSON is immaterial. Do not silently replace an inconsistent
 // line, subtotal, tax group or public field with a recomputed value.
 const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
 function same(a, b) {
   if (a === b) return true;
   if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length &&
     a.every((value,i) => same(value,b[i]));
   return object(a) && object(b) && Object.keys(a).length === Object.keys(b).length &&
     Object.keys(a).every(k => Object.hasOwn(b,k) && same(a[k],b[k]));
 }

 function verifyIssued(original,prior){
   check(original.schema===oldIssued||original.schema===issued,"未対応の発行履歴です。");
   const rebuilt=snapshot({...original,schema,checked:true},prior,original.schema===oldIssued);
   check(same(original,rebuilt),"発行履歴の明細・税額・合計に不一致があります。");
 }
 return Object.freeze({schema,issued,sampleReg,rates,taxChoice,calculate,previewEstimate,issue,verifyIssued});
});
