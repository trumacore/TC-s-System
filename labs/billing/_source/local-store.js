// Standalone trial only. Never reads or imports the shared rehearsal database.
const key="tcs-billing-lab-v1";
let raw=null, persistent=true, storageLocked=false;
try {
  raw=localStorage.getItem(key);
  if(raw!==null){
    const loaded=JSON.parse(raw);
    records.validate(loaded);
    model=loaded;
  }
} catch(err){
  persistent=false; $("storage-note").className="note error";
  storageLocked=raw!==null;
  $("preserve").hidden=!storageLocked;
  $("storage-note").textContent=storageLocked ? "保存データの整合性を確認できません。上書き・原本表示・発行を停止しました。先に保全用コピーを保存してください。" :
    "端末保存を利用できません。保存・締めは利用できません。";
}
if(persistent) $("storage-note").textContent="日報・登録情報はこのブラウザ内に保存されます。";
function write(next){
  if(!persistent&&!storageLocked)throw Error("端末保存が利用できません。");
  if(storageLocked) throw Error("保存済みデータを保護するため変更できません。");
  records.validate(next);
  if(persistent){
    const previous=localStorage.getItem(key);
    if(previous!==raw) throw Error("別の画面でデータが変わりました。この画面を開き直してから操作してください。");
    const encoded=JSON.stringify(next); localStorage.setItem(key,encoded); raw=encoded;
  }
  applySaved(next);
}
function writeDays(next){write(next)}
function current(){
  if(!persistent || storageLocked || localStorage.getItem(key)!==raw)
    throw Error("保存状態が確認できません。別画面の変更や保存設定を確認し、再読込してください。");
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
