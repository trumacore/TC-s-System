"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const index_js_1 = require("../dist/index.js");
const $ = id => document.getElementById(id), main = $('main'), status = $('status'), error = $('error');
const trial = location.protocol === 'file:' || new URLSearchParams(location.search).has('demo') || document.documentElement.dataset.preview === 'true';
const session=trial?null:require("../dist/recovery.js").session();
const fullBackup=require("./backup.js");
const makeId = () => { if (globalThis.crypto?.randomUUID)
    return crypto.randomUUID(); const a = crypto.getRandomValues(new Uint8Array(16)); a[6] = (a[6] & 15) | 64; a[8] = (a[8] & 63) | 128; const s = Array.from(a, x => x.toString(16).padStart(2, '0')).join(''); return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`; };
let store, workspace = null, activeId = null, view = 'home', busy = false, failed = false, formName = '';
let counts=null;
const fmt = (x, d = 3) => Number(x).toLocaleString('ja-JP', { maximumFractionDigits: d });
const escape = x => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paths = { worklog: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5m10-5v5M3 11h18m-13 5 2 2 5-5"/>', home: '<path d="m3 11 9-8 9 8M5 9v12h14V9M9 21v-8h6v8"/>', takeoff: '<path d="m3 15 12-12 6 6L9 21zM12 6l3 3M9 9l2 2m-5 1 3 3"/>', calc: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M8 6h8v4H8zM8 14h2m4 0h2m-8 4h2m4 0h2"/>', output: '<path d="M13 3H5v18h14v-6M13 3v6h6l-6-6zM9 13h5m-5 4h4M17 12h5m-2-2 2 2-2 2"/>' };
const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[k]}</svg>`;
const modules = [['takeoff', '数量拾い', 'TAKEOFF', '長さ・個数を数える'], ['calc', '材料・費用', 'CALC', '材料と費用を計算'], ['output', '出力', 'OUTPUT', '見積作成・数量出力']];
function current() { return workspace?.projects.find(r => r.current.project.id === activeId); }
function counterStatus(){
 return trial?'試用モード｜再読み込みでリセット（端末保存なし）':'端末内保存 · '+(navigator.onLine?'オンライン':'オフライン');
}
function setStatus() {
 // Never report "saved" for an in-flight write. Only promote a slow queue to a banner.
 status.toggleAttribute('data-counting',view==='takeoff'&&!failed&&!trial);
 status.toggleAttribute('data-waiting',!!counts?.waiting);
 status.setAttribute('aria-busy',String(!!counts&&!counts.waiting));
 if(counts){
  status.dataset.state=failed?'error':'pending';
  const action=failed?'保存できません':counts.recovering?'確認中':counts.after?'保存後に操作します':'保存中';
  const pending=(trial?'試用モード · ':'')+'未保存 '+counts.pending.length+' 件 · '+action;
  if(failed||counts.waiting)status.textContent=pending;
  else{
   const progress=document.createElement('span');
   progress.hidden=true;
   progress.textContent=pending;
   status.replaceChildren(counterStatus(),progress);
  }
  return;
 }
 if(view==='takeoff'&&!busy&&!failed&&workspace){
  status.dataset.state=trial?'demo':'saved';
  status.textContent=counterStatus();
  return;
 }
 const state=failed?'error':trial?'demo':busy?'busy':workspace?'saved':'busy';
 // Output documents have their own save state, independent of the project.
 const local=view==='output'?'保存先はこの端末':workspace?.projects.length?'端末内保存済み':'保存領域接続済み';
 const message=failed?'保存・読込エラー｜操作を確認してください':trial?(busy?'試用モード｜処理中…':'試用モード｜再読み込みでリセット（端末保存なし）'):busy?'端末内に保存中…':workspace?`${local} · ${navigator.onLine?'オンライン':'オフライン'}`:'起動中…';
 if(status.dataset.state!==state)status.dataset.state=state;
 if(status.textContent!==message)status.textContent=message;
}
function showError(e) { failed = true; error.hidden = false; error.textContent = e?.name === 'ConflictError' ? '別の画面でデータが更新されました。再読み込み後に操作してください。' : e?.name==='QuotaExceededError'?'保存容量が不足しています。保存先を確認してください。' : `処理できませんでした：${e?.message || e}`; const b = document.createElement('button'); b.textContent = '保存データを再読み込み'; b.dataset.action = 'reload'; error.append(b); setStatus(); }
function clearError() { failed = false; error.hidden = true; error.textContent = ''; }
function selection() { if (!workspace.projects.some(r => r.current.project.id === activeId))
    activeId = workspace.projects[0]?.current.project.id ?? null; }
function remember() { if (!trial)
    try {
        localStorage.setItem('tc-active-project', activeId ?? '');
    }
    catch { /* preference only; not a project save */ } }
function date(r) { const s = r.history.at(-1)?.savedAt; return s ? new Date(s).toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'; }
function summary(r) { const p = r.current, a = (0, index_js_1.aggregateProject)(p.project, p.groups, p.counters), e = (0, index_js_1.evaluateProject)(p); return { a: a.status === 'ok' ? a.value : null, e: e.status === 'ok' ? e.value : null }; }
function result(r, suffix = '') { return r?.status === 'ok' ? fmt(r.value) + suffix : r?.status==='invalid'?'確認が必要':'未算出'; }
function uiResultText(value) { const cls = value === '未算出' ? 'ui-pending' : value === '確認が必要' ? 'ui-review' : ''; return cls ? '<span class="'+cls+'">'+escape(value)+'</span>' : escape(value); }
function rows(items) { return items.map(([label, value]) => `<div class="detail-row"><span>${escape(label)}</span><strong>${uiResultText(value)}</strong></div>`).join(''); }
function projectList(w,selected){
 const items=[...w.projects].reverse().map(x=>{
  const p=x.current.project,id=escape(p.id),name=escape(p.name);
  return '<div class="project-list-item"><button class="project-row" data-project="'+id+'" aria-current="'+(p.id===selected)+'"><span><strong>'+name+'</strong><span class="muted">最終保存：'+escape(date(x))+'</span></span><span class="tag">'+(p.id===selected?'選択中':'開く')+'<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg></span></button><button class="project-delete" data-action="delete-project" data-id="'+id+'" aria-label="'+name+'を削除" title="現場を削除"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>';
 }).join('')||'<p class="note">現場がありません。</p>';
 const trash=w.deletedProjects??[];
 const deleted=trash.length?'<details class="panel project-trash"><summary>削除済みの現場（'+trash.length+'件）</summary>'+[...trash].reverse().map(x=>'<div class="project-trash-row"><strong>'+escape(x.current.project.name)+'</strong><button data-action="restore-project" data-id="'+escape(x.current.project.id)+'">復元</button></div>').join('')+'</details>':'';
 return '<div class="section-head"><h2>現場一覧</h2><button class="primary" data-action="create">＋ 新規現場</button></div><div class="list">'+items+'</div>'+deleted+'<div class="actions project-list-back"><button data-view="home">ホームに戻る</button></div>';
}
// Recovery state belongs to a single settings render. Never persist a file,
// a confirmation, or an uncommitted operation in the workspace.
let pendingRestore=null;
function settingsScreen(record){
 const backup=(trial?'':fullBackup.settings())+'<section class="panel"><h3>現場のみのバックアップ</h3><p class="note">'+
  (trial?'試用データはメモリ内のみ。再読み込みで消えます。復元は通常の保存環境で行ってください。':'このブラウザの端末内に保存しています。端末故障やデータ消去に備えて別の場所にも保管してください。')+
  '</p><p id="storage-size" class="muted" hidden></p><div class="actions"><button data-action="backup">JSONバックアップを出力</button></div>'+
  '<p class="note">このJSONは暗号化されません。現場の内部原価・履歴も含む復旧用ファイルです。「保存した見積」の下書き・発行原本は含まれません。自社情報・印影・取引先も対象外です。社外への共有は避け、保存先でファイルを確認してください。</p>'+
  '<div class="actions"><button data-action="reload">保存データを再読み込み</button></div></section>';
 const history=record?'<section class="panel"><h3>現場の編集履歴</h3><p>'+escape(record.current.project.name)+'</p><button data-action="history">履歴から復元</button></section>':'';
 const restore='<section class="panel"><h3>現場JSONから復元</h3>'+
  '<p class="note">全現場・削除済み現場・全履歴・マスターをまとめて復元します。「保存した見積」は復元対象外です。自社情報・印影・取引先も変わりません。選択時は検証だけを行い、外部に送信しません。</p>'+
  '<label>JSONファイルを選択<input id="restore-file" type="file" accept=".json,application/json"></label>'+
  '<div id="file-result" aria-live="polite"></div></section>';
 return '<div class="section-head"><h2>設定・データ</h2></div>'+estimates.master.settings()+backup+(trial?'':history+restore)+
  '<section class="panel"><h3>今後の拡張</h3><p class="note">ユーザー認証、Input、クラウド同期は未実装。</p></section>'+
  '<div class="actions"><button data-view="home">ホームに戻る</button></div>';
}
async function storageHint(el){
 try{
  if(!navigator.storage?.estimate)return;
  const {usage,quota}=await navigator.storage.estimate();
  if(!el.isConnected||!Number.isFinite(usage)||!Number.isFinite(quota))return;
  el.textContent='サイト全体の使用量（参考） '+fmt(usage/1048576,1)+' MiB / '+fmt(quota/1048576,1)+' MiB。保存可能量の保証はありません。';
  el.hidden=false;
 }catch{} // No dependency on quota reporting.
}
function workspaceStats(w){
 const trash=w.deletedProjects??[], all=[...w.projects,...trash];
 return [w.projects.length,trash.length,all.reduce((sum,r)=>sum+r.history.length,0),w.masters.length];
}
function masterChanges(before,after){
 // Both lists have already been validated for unique IDs.
 const remaining=new Map(before.map(m=>[m.id,m]));
 let added=0,changed=0;
 for(const entry of after){
  const old=remaining.get(entry.id);
  if(!old)added++;
  else if(index_js_1.canonical(old)!==index_js_1.canonical(entry))changed++;
  remaining.delete(entry.id);
 }
 return {added,changed,removed:remaining.size};
}
function restorePreview(before,after,replace){
 const a=workspaceStats(before),b=workspaceStats(after);
 const comparison=['現場','削除済み','全履歴','マスター'].map((name,i)=>{
  const unit=[' 件',' 件',' 版',' 件'][i];
  return [name,fmt(a[i])+unit+' → '+fmt(b[i])+unit];
 });
 const {added,changed:modified,removed}=masterChanges(before.masters,after.masters);
 comparison.push(['マスター差分','追加'+fmt(added)+'件 / 変更'+fmt(modified)+'件 / 削除'+fmt(removed)+'件']);
 const incoming=new Map(after.projects.map(r=>[r.current.project.id,r]));
 const missing=before.projects.filter(r=>!incoming.has(r.current.project.id));
 const changed=before.projects.filter(r=>{
  const next=incoming.get(r.current.project.id);
  return next&&(r.history.length!==next.history.length||r.history.some((h,i)=>
   index_js_1.canonical(h)!==index_js_1.canonical(next.history[i])));
 });
 const names=after.projects.slice(0,5).map(r=>escape(r.current.project.name)).join('、');
 const guard=replace?'<p class="note warning">全置換の警告：端末内の全現場・履歴・マスターを置き換えます。「保存した見積」は変更しません。部分的な追加はできません。<br>内容が変わる現場 '+changed.length+' 件（履歴を含む）<br>一覧から消える現場 '+missing.length+' 件</p>'+
  '<button data-action="protect">1. 全現場・履歴・マスターをバックアップ</button><p id="copy-status" class="note"></p>'+
  '<label class="ca-switch">2. 保存先でバックアップを確認しました<input type="checkbox" id="saved-copy" disabled></label>':
  '<p class="note">この端末の空の保存領域に復元します。</p>';
 return '<div id="restore-preview"><h3>復元前の確認</h3><p>fortress-core-backup · 版 1</p><p class="muted">端末内 → ファイル</p>'+
  rows(comparison)+'<p>復元する現場：'+(names||'なし')+(b[0]>5?' ほか':'')+'</p>'+guard+
  '<div class="actions"><button data-action="cancel-import">キャンセル</button><button data-action="import" '+(replace?'disabled':'')+'>'+
  (replace?'3. 全置換する':'復元する')+'</button></div></div>';
}
function resetRestore(){
 pendingRestore=null;
 $('file-result')?.replaceChildren();
}
function fileError(message){
 const el=document.createElement('p');
 el.id='restore-error';el.className='note warning';el.textContent=message;
 $('file-result').append(el);
}
async function previewFile(input){
 resetRestore();
 const file=input.files[0];if(!file||trial||busy||counts)return;
 input.disabled=true;
 $('file-result').textContent='ファイルと保存データを確認中…';
 try{
  const json=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
  if(!input.isConnected)return;
  const incoming=index_js_1.decodeBackup(json);
  const raw=await store.readRaw();
  if(!input.isConnected)return;
  const before=raw??index_js_1.emptyWorkspace();
  if(before.generation!==workspace.generation)throw new index_js_1.ConflictError();
  $('file-result').innerHTML=restorePreview(before,incoming,raw!==null);
  pendingRestore={json,before,replace:raw!==null,requested:false};
 }catch(e){
  if(!input.isConnected)return;
  resetRestore();
  fileError(e.name==='ConflictError'?'別の画面で更新されました。保存データを再読み込みしてください。':
   'ファイルまたは保存データを読み取れません。形式・版・履歴を確認してください。復元は行っていません。');
 }finally{input.disabled=false;}
}
main.addEventListener('click',e=>{
 if(e.target.id==='restore-file'){resetRestore();e.target.value='';}
});
main.addEventListener('cancel',e=>{if(e.target.id==='restore-file')resetRestore();},true);
main.addEventListener('change',e=>{
 const t=e.target;
 if(t.id==='restore-file')previewFile(t);
 if(t.id==='saved-copy'&&pendingRestore)
  main.querySelector('[data-action=import]').disabled=!pendingRestore.requested||!t.checked;
 if(t.id==='revision')revisionPreview(current(),Number(t.value));
});
function historyScreen(record){
 const reason={create:'作成',edit:'編集',restore:'復元'};
 const entries=[...record.history].reverse().map(h=>{
  const from=h.reason==='restore'?'（版 '+h.restoredFrom+' から）':'';
  const label='版 '+h.revision+' · '+reason[h.reason]+from+' · '+new Date(h.savedAt).toLocaleString('ja-JP')+' · '+h.data.counters.length+' 項目';
  return '<option value="'+h.revision+'">'+escape(label)+'</option>';
 }).join('');
 return '<div class="section-head"><h2>編集履歴</h2></div><section class="panel"><h3>'+escape(record.current.project.name)+'</h3>'+
  '<label>確認する版（新しい順）<select id="revision">'+entries+'</select></label><div id="revision-preview"></div>'+
  '<p class="note">この現場の数量・材料・単価・両計算モードの設定を選択した版に戻し、新しい履歴を追加します。過去の履歴は残ります。</p>'+
  '<div class="actions"><button data-view="settings">戻る</button><button data-action="revision" disabled>この版を復元</button></div></section>';
}
function revisionPreview(record,rev){
 const h=record.history[rev],p=h.data,e=summary({current:p}).e;
 const same=rev===record.current.project.revision;
 $('revision-preview').innerHTML='<p>'+escape(p.project.name)+' · 版 '+rev+(same?'（現在）':'')+'</p>'+
  (e?caLength(e)+rows([['カウンター',p.counters.length+' 項目'],['単独明細',p.calc.manualLines.length+' 項目'],
   ['売上（算出分）',caYen(e.estimate.revenue.amount)],[caProfitLabel(e),caYen(e.estimate.profit)]])+caScope(caReview(p,e)):'<p>数量を確認できません。</p>');
 main.querySelector('[data-action=revision]').disabled=busy||same||!e;
}
function restored(next){
 tabPositions.clear();
 workspace=next;
 selection();remember();
 tkDraft=tkGroup=tkJoint=caEditor=null;
 caDirty=caCommonOpen=caGroupsOpen=false;
 caExpanded.clear();formName='';view='home';
}
function recoveryClick(action){
 if(trial||counts)return;
 if(action==='history'&&view==='settings'&&current()){
  view='history';render();return;
 }
 if(action==='revision'&&view==='history'){
  const r=current(),rev=Number($('revision').value);
  if(!r.history[rev]||rev===r.current.project.revision)return;
  if(!confirm('「'+r.current.project.name+'」の版 '+rev+' を新しい履歴として復元しますか？'))return;
  operation(async()=>restored(await store.restoreRevision(activeId,rev,workspace.generation)));
  return;
 }
 const plan=pendingRestore;
 if(!plan||view!=='settings')return;
 if(action==='cancel-import'){resetRestore();$('restore-file').value='';return;}
 if(action==='protect'&&plan.replace){
  const check=$('saved-copy');
  check.checked=false;check.disabled=true;plan.requested=false;
  main.querySelector('[data-action=import]').disabled=true;
  $('restore-error')?.remove();$('copy-status').textContent='';
  try{
   download(index_js_1.encodeBackup(plan.before));
   plan.requested=true;check.disabled=false;
   $('copy-status').textContent='ダウンロードを要求しました。保存できたことを端末の保存先で確認してください。';
  }catch{fileError('バックアップ出力に失敗しました。全置換を停止しました。');}
 }
 if(action==='import'){
  if(plan.replace&&(!plan.requested||!$('saved-copy').checked))return;
  if(!confirm(plan.replace?'全置換の最終確認です。現在の全現場・削除済み現場・履歴・マスターをファイルの内容で置き換えますか？':'空の保存領域にファイルの全データを復元しますか？'))return;
  pendingRestore=null;
  operation(async()=>{
   const result=await store.importBackup(plan.json,plan.before.generation,plan.replace);
   activeId=null;restored(result.workspace);
  });
 }
}

function render() {
    pendingRestore=null;
    document.body.classList.toggle('output-view',view==='output');
    const r = current(), p = r?.current;
    // A save, restore, reload or project switch replaces the source object.
    if (lastQuote && lastQuote.source !== p) lastQuote = null;
    setStatus();
    $('settings').disabled = busy || !workspace;
    $('nav').innerHTML = [['home', 'ホーム'], ['takeoff', '数量拾い'], ['calc', '材料・費用'], ['output', '出力'], ['worklog', '日報']].map(([k, n]) => `<button ${k==='worklog'?'data-action="worklog" aria-haspopup="dialog"':'data-view="'+k+'"'} ${busy || !workspace ? 'disabled' : ''} ${view === k ? 'aria-current="page"' : ''}>${icon(k)}${n}</button>`).join('');
    if (!workspace) {
        main.innerHTML = failed?'<section class="panel"><h2>読み込みを停止しました</h2><p>通常のバックアップは作成できません。サイトデータを消去せず、他の画面での操作を止めてください。保存領域を読み取れる場合のみ、調査用の原データを退避できます。内部原価を含み、復元には使用できません。</p><button data-action="raw-copy">原データの退避を試す</button><p id="raw-status" role="status"></p></section>':'<div class="panel empty"><h2>現場データを読み込んでいます</h2><p class="muted">エラー時は上の再読み込みをお試しください。</p></div>';
        return;
    }
    const s = r ? summary(r) : null;
    if (view === 'home') {
        main.innerHTML = `<div class="section-head"><h2>選択中の現場</h2><button class="primary" data-action="create">＋ 新規現場</button></div>${p ? `<section class="panel"><h2 class="project-name">${escape(p.project.name)}</h2><p class="muted">最終保存：${escape(date(r))}</p>${caHome(p,s.e)}<div class="actions"><button data-action="rename">現場名を編集</button><button data-view="projects">現場一覧 (${workspace.projects.length})</button></div></section>` : '<section class="panel empty"><h2>現場はまだありません</h2><p class="muted">日報・見積は現場を作らずに使えます。</p><div class="actions"><button class="primary" data-action="create">＋ 最初の現場を作成</button><button data-view="projects">現場一覧</button></div></section>'}`;
    }
    else if (view === 'takeoff') { main.innerHTML = tkScreen(p,s?.a); }
    else if (view === 'calc') { main.innerHTML = caScreen(p,s?.e); }
    else if (view === 'output') {
        main.innerHTML='<div id="out-standard">'+outScreen(p,s?.e)+'</div><div id="estimates" hidden></div>';
        if ($('out-form')){outRefresh(p,$('out-form'));estimates.populate($('out-form'));}
    }
    else if (view === 'projects') { main.innerHTML=projectList(workspace,activeId); }
    else if (view === 'create' || view === 'rename') {
        main.innerHTML = `<div class="section-head"><h2>${view === 'create' ? '新規現場' : '現場名を編集'}</h2></div><section class="panel"><form class="form" id="project-form"><label>現場名<input id="project-name" name="name" required maxlength="120" autocomplete="off" placeholder="例：外壁改修工事" value="${escape(formName)}"></label><p class="muted">${view === 'create' ? '現場ごとに数量・材料・費用を管理します。' : '現場名のみ変更します。'}</p><div class="actions"><button type="button" data-view="home">キャンセル</button><button type="submit" class="primary">${view === 'create' ? '作成して保存' : '変更を保存'}</button></div></form></section>`;
    }
    else if (view === 'settings') {
        main.innerHTML=settingsScreen(r);
        if(!trial)storageHint($('storage-size'));
    }
    else if (view === 'history' && r) {
        main.innerHTML=historyScreen(r);
        revisionPreview(r,r.current.project.revision);
    }
    else {
        const m = modules.find(x => x[0] === view);
        let content = '';
        if (!p)
            content = '<p class="note">先に現場を作成してください。</p>';
        else if (view === 'takeoff')
            content = s.a ? rows([['総施工延長', fmt(s.a.totalLengthM) + ' m'], ...s.a.totalsByUnit.filter(x => x.unit !== 'm').map(x => ['総数量', fmt(x.quantity) + ' ' + x.unit]), ['項目数', p.counters.length + '件'], ...s.a.lines.map(x => [x.itemName + (x.widthMm === null ? '' : x.depthMm == null ? ` / ${x.widthMm}mm` : ` / ${x.widthMm}×${x.depthMm}mm`), fmt(x.quantity) + ' ' + x.unit])]) + (!s.a.complete ? '<p class="note warning">未確定の明細あり</p>' : '') : '<p>集計できません</p>';
        else if (view === 'calc')
            content = s.e ? rows([['計算モード', p.calc.mode === 'linked' ? '数量連携' : '単独'], ['基本材料費', result(s.e.basicCosts.amount, ' 円')], ['売上', result(s.e.sales.revenue.amount, ' 円')], ['現場予定利益', result(s.e.profit.projectProfit, ' 円')]]) : '<p>計算できません</p>';
        else
            content = s.e ? rows([['売上設定', p.sales ? '登録済み' : '未登録'], ['売上', result(s.e.sales.revenue.amount, ' 円')], ['明細数', s.e.sales.lines.length + '件'], ...s.e.sales.lines.map(x => [x.name, result(x.amount, ' 円')])]) : '<p>確認できません</p>';
        main.innerHTML = `<div class="section-head"><h2>${m[1]}</h2><span class="mono">${m[2]}</span></div><section class="panel"><h3>${p ? escape(p.project.name) : '現場未選択'}</h3><p class="note">参照プレビュー / 編集・出力操作は次工程</p>${content}</section><div class="actions"><button data-view="home">ホームに戻る</button></div>`;
    }
    if (view==='calc'&&caEditor){
        for(const el of main.children)if(!el.classList.contains('ca-sheet-overlay'))el.inert=true;
        $('nav').inert=true;$('settings').inert=true;$('app-update').inert=true;
    }else{$('nav').inert=false;$('settings').inert=false;$('app-update').inert=false;}
    if (busy)
        main.querySelectorAll('button,input,select,textarea').forEach(x => x.disabled = true);
}
// Only the HTML is fetched again. No persistent storage or cache deletion.
function appVersion(html){
 const footer=html.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/i)?.[0];
 return footer?.match(/\bAPP\s+(\d+\.\d+\.\d+)\s*<\/span>/)?.[1]??null;
}
function compareAppVersions(a,b){
 const aa=a.split('.').map(Number),bb=b.split('.').map(Number);
 for(let i=0;i<3;i++)if(aa[i]!==bb[i])return aa[i]>bb[i]?1:-1;
 return 0;
}
function appUpdateMessage(message){
 const el=$('app-update-message');el.textContent=message;el.hidden=false;
}
async function appUpdate(){
 if(busy)return;
 if(trial){appUpdateMessage('試用モードでは更新できません。端末保存用の通常URLを開いてください。');return;}
 if(tkDraft||tkGroup!==null||tkJoint||caDirty||caEditor||view==='create'||view==='rename'){
  appUpdateMessage('編集中の内容を保存またはキャンセルしてから更新してください。');return;
 }
 const currentVersion=appVersion(document.querySelector('footer')?.outerHTML??'');
 if(!currentVersion){appUpdateMessage('現在のバージョンを確認できません。');return;}
 const button=$('app-update');busy=true;button.disabled=true;
 let timer, navigating=false;
 try{
  appUpdateMessage('公開バージョンを確認中…');
  const url=new URL(location.href);url.hash='';url.searchParams.set('_tc_update',String(Date.now()));
  if(url.protocol!=='https:')throw Error('HTTPSで開いてください。');
  const controller=new AbortController();timer=setTimeout(()=>controller.abort(),12000);
  const response=await fetch(url.href,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal});
  if(!response.ok)throw Error('HTTP '+response.status);
  const published=appVersion(await response.text());
  if(!published)throw Error('公開バージョンを確認できません。');
  const comparison=compareAppVersions(published,currentVersion);
  if(comparison===0){appUpdateMessage('公開版 '+published+' と一致しています。新しい版の配信前なら、再度確認してください。');return;}
  if(comparison<0){appUpdateMessage('公開版 '+published+' は現在の '+currentVersion+' より古いため、更新しません。');return;}
  // Inputs may have changed while the version request was in flight.
  if(!outCanLeave('アプリを更新',{unload:true})){
   appUpdateMessage('更新をキャンセルしました。見積の編集を続けられます。');
   return;
  }
  appUpdateMessage('APP '+published+' を検出しました。更新します。');
  location.replace(url.href);navigating=true;
 }catch(e){appUpdateMessage('更新を確認できませんでした。通信状況を確認して再試行してください。現在のアプリと保存データはそのままです。');}
 finally{
  if(timer!==undefined)clearTimeout(timer);
  if(!navigating){
   busy=false;
   button.disabled=false;
   setStatus();
  }
 }
}
async function operation(fn) { if (busy || !workspace)
    return; busy = true; clearError(); render(); try {
    await fn();
}
catch (e) {
    showError(e);
}
finally {
    busy = false;
    render();
} }
async function read() { if (busy)
    return; busy = true; clearError(); setStatus(); try {
    tabPositions.clear();
    if (!store)
        store = new index_js_1.FortressStore(trial ? new index_js_1.MemoryAdapter() : index_js_1.IndexedDbAdapter.routed(session));
    workspace = await store.read();
    if(view==='history')view='settings';
    selection();
    remember();
}
catch (e) {
    workspace=null;
    showError(e);
}
finally {
    busy = false;
    render();
} }
async function sample() { const p = (0, index_js_1.newProject)('サンプルマンション', makeId()); p.groups = [{ id: 'n', projectId: p.project.id, name: '北面' }, { id: 's', projectId: p.project.id, name: '南面' }]; const c = { projectId: p.project.id, itemId: 'opening', itemName: '開口部', widthMm: 10, mode: 'perimeter', heightMm: 1800, breadthMm: 1600 }; p.counters = [{ ...c, id: 'a', groupId: 'n', count: 8 }, { ...c, id: 'b', groupId: 's', count: 14 }]; p.calc.defaults = { depthMm: 10, material: { id: 'ms2', name: 'MS2', color: '黒', capacityMl: 4000, purchasePrice: 5000, packageUnit: '缶', lossPercent: 0, priceBasis: 'exclusive', taxCategory: 'standard10' }, primer: { id: 'primer', name: 'プライマー', rateMlPerM2: 150, capacityMl: 500, purchasePrice: 1000, manualPackages: null, priceBasis: 'exclusive', taxCategory: 'standard10' } }; p.calc.costs = [{ id: 'parking', category: 'site', name: '駐車場', quantity: 1, unit: '式', unitPrice: 3000, priceBasis: 'exclusive', taxCategory: 'standard10' }]; const sources = (0, index_js_1.resolveSources)(p); if (sources.status !== 'ok')
    throw Error('サンプル生成失敗'); const data = (0, index_js_1.setSalesPlan)(p, (0, index_js_1.createSalesDraft)(sources.value, 650, 'exclusive')); workspace = await store.create(data, workspace.generation); activeId = p.project.id; }
const outTax=Object.entries(index_js_1.quoteTaxLabels);
const outRound=[['floor','切り捨て'],['halfUp','四捨五入'],['ceil','切り上げ']];
// Local to this tab and this exact project snapshot. Never part of the backup.
let lastQuote=null;
// Include the tax selector at the top of Output, but not the read-only CSV preview.
const outFields=form=>Array.from(form.elements).filter(el=>el.matches('input,select,textarea[name]'));
const outValues=form=>new Map(Array.from(outFields(form),field=>[outFieldKey(field),field.value]));
function outFieldKey(field){
 const row=field.closest('[data-out-id]');
 return row ? field.tagName+':'+row.dataset.outId : field.name;
}
function outSelect(name,opts,value,form=''){return '<select name="'+name+'"'+(form?' form="'+form+'"':'')+'>'+opts.map(([v,n])=>'<option value="'+v+'" '+(v===value?'selected':'')+'>'+n+'</option>').join('')+'</select>';}
function outMake(p,f,meta){
 const q=structuredClone(p),plan=q.sales;
 if(!plan||plan.mode!==q.calc.mode)return index_js_1.missing('salesPlan');
 const taxes=outTax.map(x=>x[0]),tax=caV(f,'out-tax');
 if(!['original','keep',...taxes].includes(tax))return index_js_1.invalid('taxCategory');
 // Form positions and names can change. Only a sale ID identifies a line.
 const byId=new Map(plan.lines.map(l=>[l.id,l])),labels=Object.create(null);
 for(const row of f.querySelectorAll('[data-out-id]')){
  const id=row.dataset.outId,l=byId.get(id);
  if(!l)return index_js_1.invalid('salesCoverage');
  byId.delete(id);
  const name=row.querySelector('input').value.trim();
  if(name)labels[id]={name};
  if(tax==='keep'){
   const chosen=row.querySelector('select').value;
   if(!['unspecified',...taxes].includes(chosen))return index_js_1.invalid('taxCategory');
   l.taxCategory=chosen;
  }else if(tax!=='original')l.taxCategory=tax;
 }
 if(byId.size)return index_js_1.invalid('salesCoverage');
 return index_js_1.createQuote(q,{...meta,lineRounding:caV(f,'out-line-round'),taxRounding:caV(f,'out-tax-round'),labels});
}
function outMessage(r){
 if(r.fields?.includes('taxCategory'))return '税区分を設定してください。';
 if(r.fields?.includes('salesCoverage'))return '数量が変更されています。施工単価を確認してください。';
 if(r.fields?.some(k=>['commonPriceBasis','priceBasis'].includes(k)))return '施工単価の税込・税抜を確認してください。';
 if(r.status==='invalid')return '金額・数量または端数処理を確認してください。';
 return '施工単価・数量を設定すると見積書を作成できます。';
}
function outQuantityEntry(p){
 return p.calc.mode==='manual'?'<button type="button" data-view="calc">単独計算の明細を入力</button>':
  '<button type="button" data-view="takeoff">数量を拾ってから見積</button>';
}
function outPreview(r,p){
 if(r.status!=='ok'){
  const text=outMessage(r);
  if(r.fields?.includes('taxCategory'))return caCheckButton({text,target:'quote-tax'});
  const e=index_js_1.evaluateProject(p).value;
  if(e){
   const quantity=caQuantityChecks(p,e)[0];
   if(quantity)return caCheckButton(quantity);
   if(r.fields?.includes('salesCoverage')&&!index_js_1.prepareSalesPlan(p).plan.lines.length)return outQuantityEntry(p);
   const i=e.sales.lines.findIndex(l=>l.unitPrice==null);
   const field=r.fields?.some(k=>['commonPriceBasis','priceBasis'].includes(k))?'ca-sales-basis':i>=0?'ca-sale-'+i:null;
   if(field||r.fields?.includes('salesCoverage'))return caCheckButton({text,target:'sales',field},
    i>=0&&field==='ca-sale-'+i?e.sales.lines[i].name+'の施工単価を設定':text);
  }
  return '<p class="note warning">'+escape(text)+'</p>';
 }
 const q=r.value,taxes=index_js_1.quoteTaxLabels;
 const yen=n=>'¥'+fmt(n,0);
 const lines=q.lines.map(l=>{
  const detail=[l.specification,fmt(l.quantity,20)+' '+l.unit,'¥'+fmt(l.unitPrice,20)+'/'+l.unit,taxes[l.taxCategory]];
  return '<div class="detail-row"><span><strong>'+escape(l.name)+'</strong><br><small class="muted">'+escape(detail.filter(Boolean).join(' / '))+'</small></span><strong>'+yen(l.amount)+'</strong></div>';
 });
 const breakdown=q.taxBreakdown.map(t=>[taxes[t.category],yen(t.net)+' / '+yen(t.tax)+' / '+yen(t.gross)]);
 return '<p class="muted">作成日 '+index_js_1.quoteDate(q.createdAt)+'（日本時間）・施工明細（'+(q.priceBasis==='exclusive'?'税抜':'税込')+'）</p>'+
  '<div class="out-lines">'+lines.join('')+'</div><p class="muted">税区分別（税抜 / 消費税 / 税込）</p>'+rows(breakdown)+
  rows([['税抜小計',yen(q.net)],['消費税',yen(q.tax)]])+
  '<div class="tk-card-result"><span class="muted">税込見積合計</span><strong class="tk-amount">'+yen(q.gross)+'</strong></div>';
}
function outLineFields(plan,e){
 const sales=new Map(e?.sales.lines.map(l=>[l.id,l]));
 const sources=new Map(e?.source.lines.map(l=>[l.key,l]));
 let mismatch=false;
 const lines=plan.lines.map((l,i)=>{
  const line=sales.get(l.id);
  const src=l.pricing==='unit'&&l.sourceKeys.length===1?sources.get(l.sourceKeys[0]):null;
  const info=[];
  if(src&&src.name!==l.name){
   mismatch=true;
   info.push('元の品目：'+src.name);
  }
  if(src?.unit==='m'&&src.widthMm!=null)info.push(src.widthMm+(src.depthMm==null?'':'×'+src.depthMm)+' mm');
  if(line)info.push(caResult(line.quantity,' '+(line.unit??'')),caPriceLabel(l.unitPrice,l.priceBasis));
  info.push('元の税区分：'+(index_js_1.quoteTaxLabels[l.taxCategory]??'未指定'));
  return '<div class="out-line" data-out-id="'+escape(l.id)+'"><strong>'+escape(l.name)+'</strong>'+
   '<p class="muted">'+escape(info.join(' / '))+'</p>'+
   tkInput('見積の品目名（任意）','out-name-'+i,'','maxlength="120" placeholder="'+escape(l.name)+'"')+
   '<label data-out-detail hidden>税区分'+outSelect('out-tax-'+i,[['unspecified','未指定'],...outTax],l.taxCategory)+'</label></div>';
 });
 const note=mismatch?'<p class="note warning">元の品目名と施工単価設定の品目名が異なる明細があります。見積の品目名をご確認ください。</p>':'';
 return note+'<details class="out-options" data-out-lines><summary>明細の品目名・税区分</summary>'+
  '<p class="muted">品目名が空欄の場合は施工単価設定の名称を使います。</p>'+lines.join('')+'</details>';
}
// Copying the form into a saved document consumes those temporary settings.
// Later changes in the old form still require the original discard guard.
const savedEstimateSettings=new WeakMap();
const documents=require("../dist/document-store.js").documents(require("../dist/estimate.js"),trial,session);
const billing=require("./invoice-check.js");
const invoiceDesk=require("./invoices.js").invoices({store:documents.billing,makeId,escape,download:outDownload,notify:billing.notify});
const billReview=billing.invoiceCheck({store:documents.worklog,trial,escape,start:invoiceDesk.open});
const worklog=require("./worklog-ui.js").worklog({store:documents.worklog,trial,makeId,escape,
    showInvoice:billReview.open,startInvoice:invoiceDesk.open});
const estimates=require("./estimates.js").estimates({
 trial,store:documents,makeId,escape,startInvoice:invoiceDesk.open,select:outSelect,rounding:outRound,download:outDownload,preview:outViewHTML
});
function outScreen(p,e){
 const top='<div class="section-head"><h2>出力</h2><span class="mono">OUTPUT</span></div>';
 if(!p)return top+estimates.entry()+billReview.entry()+'<section class="panel empty"><p>数量や材料・費用から作る場合は、先に現場を作成してください。</p><button class="primary" data-action="create">＋ 新規現場</button></section>';
 const plan=p.sales?.mode===p.calc.mode?p.sales:null;
 const scopes=[['original','元の税区分を使用'],['keep','明細ごとに指定'],...outTax.map(([v,n])=>[v,'全明細を'+n+'にする'])];
 const start='<div id="out-start" class="form"><div class="tk-head"><strong>'+escape(p.project.name)+'</strong><span class="muted">'+(p.calc.mode==='linked'?'数量連携':'単独計算')+'</span></div>'+
  (plan?.lines.length?'<label>消費税区分'+outSelect('out-tax',scopes,'original','out-form')+'</label>'+
   '<p id="out-repriced" class="note warning" role="status" hidden>明細を更新しました。税区分と合計を確認してください。</p>'+
   '<div id="out-help" hidden></div><button type="button" form="out-form" class="primary" data-out="start" disabled>この現場から見積</button>':
   e?.source.lines.length?'<button type="button" class="primary" data-out="sales">この現場から見積 · 施工単価を設定</button>':outQuantityEntry(p))+'</div>';
 const active=index_js_1.quantityCSV(p),takeoff=index_js_1.takeoffCSV(p);
 const html=top+'<section id="out-check" class="panel" hidden><p class="note warning" role="alert"></p><button data-action="out-reload">保存済みの内容を読み直す</button></section>'+
  estimates.entry(start)+billReview.entry()+
  '<section class="panel"><h3>'+escape(p.project.name)+'</h3><p class="muted">'+(p.calc.mode==='linked'?'数量連携':'単独計算')+'</p><div class="actions"><button data-view="calc">材料・費用へ</button></div></section><section class="panel"><h2>数量明細</h2><div class="actions"><button data-out="quantity" '+(active.status==='ok'?'':'disabled')+'>数量明細 CSV</button></div>'+(p.calc.mode==='manual'?'<div class="actions"><button data-out="takeoff" '+(takeoff.status==='ok'?'':'disabled')+'>数量拾い CSV</button></div>':'')+(active.status==='ok'?'':'<p class="note">確定した数量が必要です。</p>')+'</section>';
 if(!plan?.lines.length)return html;
 const settings='<details class="out-options"><summary>見積設定</summary>'+estimates.master.picker()+
   '<label>宛先（任意）<textarea name="out-recipient" rows="2" maxlength="240"></textarea></label>'+
   '<label>発行者（任意）<textarea name="out-issuer" rows="3" maxlength="500"></textarea></label>'+
   '<p class="note">会社印は見積の編集画面で押印できます。</p>'+
   tkInput('有効期限（任意）','out-validity','','maxlength="120"')+'<label>明細金額の端数処理'+outSelect('out-line-round',outRound,'floor')+'</label><label>消費税の端数処理'+outSelect('out-tax-round',outRound,'floor')+'</label></details>';
 const previous=lastQuote?.confirmed?'<p id="out-previous" class="note">前回の'+lastQuote.confirmed+' は保存を確認済みです。ファイルのみで、発行履歴には残りません。</p>':'';
 const reuse=lastQuote?.values?'<button type="button" data-out="reuse">前回の見積設定を使う</button>':'';
 return html+'<section class="panel"><h2>見積の明細・設定</h2><form class="form" id="out-form">'+previous+reuse+outLineFields(plan,e)+settings+
  '<p class="note warning party-warning" hidden>自社情報を読み込めません。見積設定を確認してください。</p>'+
  '<div id="out-preview"></div><button type="button" class="primary" data-out="edit" disabled>この内容を見積書にコピーして編集</button>'+
  '<div class="out-export"><p class="note">ファイルのみの保存です。発行履歴には残りません。</p>'+
  '<div class="actions"><button type="button" data-out="html" disabled>HTMLのみ保存</button><button type="button" data-out="quote" disabled>見積明細 CSV</button></div></div>'+
  '<p id="out-status" class="note" role="status" hidden></p><div id="out-file" hidden></div></form></section>';
}
function outDownload(data,extension,mime){
 const url=URL.createObjectURL(new Blob([data],{type:mime})),a=document.createElement('a');
 // A host can stop propagation before the link, even when the download proceeds.
 // Observe the request early and inspect explicit cancellation after dispatch.
 let click;
 const observe=e=>{if(e.target===a)click=e;};
 try{
  a.href=url;a.download='tc-'+extension;
  window.addEventListener('click',observe,true);
  document.body.append(a);a.click();
  if(!click||click.defaultPrevented)throw Error('保存画面を確認できませんでした。');
 }finally{
  window.removeEventListener('click',observe,true);
  a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 }
}
// Keep the exact bytes only for this form. Confirmation is a user action,
// independent of the OS file picker and of the stored project.
const outFiles=new WeakMap();
function outClearFile(f){
 outFiles.delete(f);
 const box=$('out-file');
 box.querySelector('dialog[open]')?.close();
 box.hidden=true;box.replaceChildren();
}
function outRemember(f,file,confirmed=false){
 file.confirmed ||= confirmed;
 lastQuote={source:file.source,values:file.changed?file.values:null,confirmed:file.confirmed?file.label:''};
 f.dataset.quoteApplied='true';
 $('out-previous')?.remove();
 f.querySelector('[data-out=reuse]')?.remove();
}
function outOfferFile(f,file){
 outFiles.set(f,file);
 const box=$('out-file'),html=file.extension==='quote.html';
 box.innerHTML='<strong role="status"></strong>'+
  '<div class="actions"><button type="button" class="primary" data-file="show" aria-controls="out-document">内容を見る</button>'+
  '<button type="button" data-file="share" hidden>ファイルを共有</button>'+
  '<button type="button" data-file="save" hidden>ファイルを保存</button></div>'+
  '<button type="button" data-file="confirm" hidden>端末に保存できた</button>'+
  '<p class="note"></p>'+
  (html?'<dialog id="out-document" aria-label="見積書のプレビュー"></dialog>':'<div id="out-document" hidden></div>');
 box.querySelector('strong').textContent=file.label+' を作成しました（発行履歴には残りません）';
 const show=box.querySelector('[data-file=show]');
 if(html)show.setAttribute('aria-haspopup','dialog');
 else show.setAttribute('aria-expanded','false');
 try{
  if(navigator.share&&navigator.canShare){
   const item=new File([file.data],'tc-'+file.extension,{type:file.mime.split(';')[0]});
   if(navigator.canShare({files:[item]}))file.item=item;
  }
 }catch{ /* The explicit download remains available. */ }
 box.querySelector('[data-file=share]').hidden=!file.item;
 box.querySelector('[data-file=save]').hidden=!html||!!file.item;
 if(html)box.querySelector('.note').textContent=file.item?
  '「ファイルを共有」から端末に保存できます。':'共有に対応していない場合は「ファイルを保存」をお使いください。';
 box.hidden=false;
}
function outViewHTML(file,doc,show,customize){
 if(doc.open)return;
 const y=window.scrollY;
 const bar=document.createElement('div');
 bar.className='out-view-bar';
 bar.innerHTML='<button type="button" autofocus>閉じる</button><span>ファイルのみ</span><button type="button"></button>';
 const close=bar.firstElementChild,send=bar.lastElementChild;
 close.onclick=()=>doc.close();
 const share=!!file.item&&!file.shareFailed;
 send.textContent=share?'共有':'保存';
 // The regular output handler checks the current project and the prepared
 // snapshot again. Closing never triggers a download or a share.
 send.onclick=()=>{
  doc.close();
  outClick({file:share?'share':'save'});
 };
 let paper=customize?.(bar);
 if(!paper){
  paper=document.createElement('iframe');
  paper.title='作成した見積書';
  paper.setAttribute('sandbox','');
  paper.srcdoc=file.data;
 }
 doc.replaceChildren(bar,paper);
 doc.returnValue='';
 doc.onclose=()=>{
  if(doc.open||!doc.isConnected)return;
  doc.replaceChildren();
  if(doc.returnValue==='edit')return;
  show.focus({preventScroll:true});
  window.scrollTo(0,y);
 };
 doc.showModal();
}
function outAllowConfirm(file,box){
 if(file.confirmed)return;
 box.querySelector('[data-file=confirm]').hidden=false;
 box.querySelector('.note').textContent='保存先で確認できたときだけ押してください。確認はこのタブ内だけに残ります。';
}
function outSaveFile(f,file){
 const status=$('out-status');
 status.hidden=true;
 outAllowConfirm(file,$('out-file'));
 try{
  outDownload(file.data,file.extension,file.mime);
  outRemember(f,file);
 }catch{
  status.hidden=false;
  status.textContent='保存画面を確認できませんでした。「内容を見る」で確認できます。';
 }
}
async function outShareFile(f,file,box,status){
 if(file.sharing)return;
 const currentFile=()=>f.isConnected&&outFiles.get(f)===file&&!outChanged(f,file.values);
 file.sharing=true;
 status.hidden=true;
 try{
  await navigator.share({files:[file.item]});
  if(!currentFile())return;
  outRemember(f,file);
  outAllowConfirm(file,box);
 }catch(e){
  if(!currentFile()||e?.name==='AbortError')return;
  file.shareFailed=true;
  box.querySelector('[data-file=save]').hidden=false;
  status.hidden=false;
  status.textContent='共有できませんでした。「ファイルを保存」をお試しください。';
 }finally{file.sharing=false;}
}
function outFileAction(f,p,action){
 const file=outFiles.get(f),box=$('out-file'),status=$('out-status');
 if(!file||file.source!==p||outChanged(f,file.values)){
  outClearFile(f);
  status.hidden=false;status.textContent='内容が変わりました。見積をもう一度出力してください。';
  return;
 }
 if(action==='confirm'){
  outRemember(f,file,true);
  status.hidden=true;
  box.querySelector('strong').textContent=file.label+' の保存を確認済み';
  box.querySelector('[data-file=confirm]').hidden=true;
  box.querySelector('.note').textContent='ファイルのみの保存です。発行履歴には残りません。このまま画面を移動できます。';
 }else if(action==='show'){
  const doc=$('out-document'),show=box.querySelector('[data-file=show]');
  if(file.extension==='quote.html')return outViewHTML(file,doc,show);
  if(!doc.hasChildNodes()){
   const text=document.createElement('textarea');
   text.readOnly=true;text.setAttribute('aria-label','見積明細 CSV の内容');
   text.value=file.data;text.addEventListener('focus',()=>text.select());
   doc.append(text);
  }
  doc.hidden=!doc.hidden;
  show.textContent=doc.hidden?'内容を見る':'内容を閉じる';
  show.setAttribute('aria-expanded',String(!doc.hidden));
  if(!doc.hidden)doc.scrollIntoView({block:'nearest'});
 }else if(action==='share'&&file.item){
  outShareFile(f,file,box,status);
 }else if(action==='save'){
  outSaveFile(f,file);
 }
}

// Re-check the actual project, not just its revision (a backup can reuse a
// revision number). A save to a different project does not invalidate this one.
async function outChecked(d,p){
 const box=$('out-check'),form=$('out-form');
 const fields=form&&outValues(form);
 const reload=d.action==='out-reload';
 if(reload&&!outCanLeave('保存済みの内容を読み直す',{unload:true}))return;
 busy=true;
 status.dataset.state='checking';
 status.setAttribute('aria-busy','true');
 const stop=(text,stale=false)=>{
  if(form)outClearFile(form);
  box.hidden=false;
  box.querySelector('p').textContent=text;
  box.querySelector('button').hidden=!stale;
  if(stale){
   box.dataset.stale='true';
   if(form){$('out-preview').hidden=true;$('out-start').hidden=true;}
   for(const b of main.querySelectorAll('[data-out]'))b.disabled=true;
  }
  box.scrollIntoView({block:'center'});
 };
 let timer;
 try{
  const latest=await Promise.race([store.readRaw(),new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('read timeout')),8000);
  })]);
  if(!box.isConnected||current()?.current!==p)return;
  if(form&&outChanged(form,fields)){
   stop('確認中に入力が変わりました。入力を確認してから、もう一度操作してください。',!!box.dataset.stale);
   return;
  }
  const saved=latest?.projects.find(x=>x.current.project.id===p.project.id)?.current;
  if(reload){
   workspace=latest??index_js_1.emptyWorkspace();
   if(!saved)view='projects';
   selection();remember();clearError();
   busy=false;render();return;
  }
  if(!saved||index_js_1.canonical(saved)!==index_js_1.canonical(p)){
   stop(saved?'別の画面でこの現場が更新されました。古い金額や数量の出力を止めました。':
    'この現場は保存先に見つかりません。出力を止めました。現場一覧を確認してください。',true);
   return;
  }
  box.hidden=true;
  if(d.out==='sales')busy=false; // The editor renders its own active controls.
  outPerform(d);
 }catch{
  stop('保存データを確認できないため出力を止めました。入力は残っています。もう一度お試しください。',!!box.dataset.stale);
 }finally{
  clearTimeout(timer);
  busy=false;setStatus();
 }
}
function outClick(d){
 if(d.out==='start')d={out:'edit'};
 const reload=d.action==='out-reload';
 if(!d.out&&!d.file&&!reload)return false;
 const p=current()?.current;
 if(view!=='output'||!p)return true;
 if(!trial&&(reload||d.file||['quantity','takeoff','html','quote','edit','sales'].includes(d.out))){
  outChecked(d,p);
  return true;
 }
 return outPerform(d);
}
// Keep a single return path on the modal editor. Never persist a recipient
// or reuse a file, confirmation or document number when returning from pricing.
function outPrices(p,field){
 const form=$('out-form'),changed=!!form&&index_js_1.prepareSalesPlan(p).changed;
 const quote={id:p.project.id,mode:p.calc.mode,changed};
 if(form){
  if(changed&&outFields(form).some(el=>(el.name==='out-tax'||el.closest('[data-out-id]'))&&outFieldChanged(el))&&
     !window.confirm('数量の変更に合わせて明細を更新します。単価を保存すると今回の品目名と税区分の指定を破棄します。宛先と有効期限は残ります。続けますか？'))return;
  // Capture while connected. The external tax selector loses its form on removal.
  quote.values=outValues(form);
  quote.defaults=['out-issuer','out-validity'].map(key=>{
   const el=form.elements.namedItem(key);
   return {key,value:el.defaultValue,touched:el.dataset.touched||form.dataset.quoteApplied};
  });
  quote.linesOpen=form.querySelector('[data-out-lines]').open;
  quote.settingsOpen=form.querySelector('details:not([data-out-lines])').open;
 }
 caEditor={kind:'sales',quote};
 view='calc';render();
 const fields=$('ca-sales-form').elements;
 const el=field?fields.namedItem(field):fields.namedItem('ca-sales-batch')||fields.namedItem('ca-sale-0');
 if(el)caPointTo(el);else caScrollEditor();
}
function outResumePrices(quote,saved){
 const p=current().current;
 if(p.project.id!==quote.id||p.calc.mode!==quote.mode)return false;
 view='output';render();
 const form=$('out-form');
 if(form&&quote.values){
  const reset=saved&&quote.changed;
  for(const el of outFields(form)){
   if(reset&&(el.name==='out-tax'||el.closest('[data-out-id]')))continue;
   const value=quote.values.get(outFieldKey(el));
   if(value!==undefined)el.value=value;
  }
  // Preserve deliberately blank fields even if master defaults load later.
  for(const {key,value,touched} of quote.defaults){
   const el=form.elements.namedItem(key);
   el.defaultValue=value;
   if(touched)el.dataset.touched='true';
  }
  outTaxFields(form);
  form.querySelector('[data-out-lines]').open=quote.linesOpen;
  form.querySelector('details:not([data-out-lines])').open=quote.settingsOpen;
  outRefresh(p,form);
  if(reset)$('out-repriced').hidden=false;
 }
 const target=$('out-start').querySelector('button:not(:disabled):not([hidden] *)');
 (target||form?.elements.namedItem('out-tax'))?.focus({preventScroll:true});
 window.scrollTo(0,0);
 return true;
}
function outPerform(d){
 if(!d.out&&!d.file)return false;
 const p=current()?.current;if(view!=='output'||!p)return true;
 if(d.out==='sales'){outPrices(p,d.field);return true;}
 try{
  if(d.out==='quantity'||d.out==='takeoff'){const r=d.out==='quantity'?index_js_1.quantityCSV(p):index_js_1.takeoffCSV(p);if(r.status==='ok')outDownload(r.value,'quantity.csv','text/csv;charset=utf-8');return true;}
  const f=$('out-form');if(!f)return true;
  if(d.file){outFileAction(f,p,d.file);return true;}
  if(d.out==='reuse'){
   if(!lastQuote?.values||lastQuote.source!==p||outChanged(f))return true;
   outClearFile(f);
   for(const field of outFields(f)){
    const value=lastQuote.values.get(outFieldKey(field));
    if(value!==undefined)field.value=value;
   }
   f.dataset.quoteApplied='true';
   f.querySelector('[data-out=reuse]').remove();
   outTaxFields(f);
   outRefresh(p,f);
   return true;
  }
  if(d.out==='edit'){
   const r=outRefresh(p,f,makeId());
   if(r.status!=='ok')throw Error(outMessage(r));
   const fields=outValues(f);
   estimates.begin(r.value,{recipient:caV(f,'out-recipient'),issuer:caV(f,'out-issuer'),validity:caV(f,'out-validity')},
     ()=>savedEstimateSettings.set(f,fields),["issuer","validity"].filter(k=>{
       const el=f.elements.namedItem("out-"+k);
       return !el.value && (el.dataset.touched || f.dataset.quoteApplied);
     }));
   return true;
  }
  if(d.out!=='html'&&d.out!=='quote')return true;
  outClearFile(f);
  const r=outRefresh(p,f,makeId());
  if(r.status!=='ok')throw Error(outMessage(r));
  const html=d.out==='html';
  const file={
   source:p,changed:outChanged(f),
   values:outValues(f),
   label:html?'見積書 HTML':'見積明細 CSV',
   extension:html?'quote.html':'quote.csv',
   mime:html?'text/html;charset=utf-8':'text/csv;charset=utf-8',
   data:html?index_js_1.quoteHTML(r.value,{recipient:caV(f,'out-recipient'),issuer:caV(f,'out-issuer'),validity:caV(f,'out-validity')}):index_js_1.quoteCSV(r.value)
  };
  // Preparing HTML never hands control to the OS. CSV keeps its direct export.
  outOfferFile(f,file);
  if(!html)outSaveFile(f,file);
  $('out-file').scrollIntoView({block:'nearest'});
 }catch(e){const el=$('out-status');if(el){el.hidden=false;el.textContent=e.message;}else showError(e);}
 return true;
}
// Preview and download use one validated snapshot, including at midnight in Japan.
function outRefresh(p,f,documentId='preview'){
 const saved=outFiles.get(f);
 if(saved&&outChanged(f,saved.values))outClearFile(f);
 const r=outMake(p,f,{documentId,createdAt:new Date().toISOString()});
 // Blurring an input can fire change between pointerdown and click.
 // Keep an unchanged warning button mounted so the first tap reaches it.
 const preview=$('out-preview'),html=outPreview(r,p);
 if(preview.innerHTML!==html)preview.innerHTML=html;
 const help=$('out-help'),start=main.querySelector('[data-out=start]');
 help.hidden=r.status==='ok';
 if(!help.hidden&&help.innerHTML!==html)help.innerHTML=html;
 start.textContent='この現場から見積'+(r.status==='ok'?'　税込 ¥'+fmt(r.value.gross,0):'');
 for(const b of f.elements)if(b.dataset.out)b.disabled=!!$('out-check').dataset.stale||(b.dataset.out==='reuse'?outChanged(f):r.status!=='ok');
 $('out-status').hidden=true;
 return r;
}
function outFieldChanged(field,previous){
 const initial=previous ? previous.get(outFieldKey(field)) : field.tagName==='SELECT'
  ? (field.querySelector('option[selected]')??field.options[0]).value
  : field.defaultValue;
 return field.value!==initial;
}
function outChanged(form,previous){
 return outFields(form).some(field=>outFieldChanged(field,previous));
}
function outCanLeave(action,{unload=false}={}){
 if(!estimates.leave())return false;
 const form=$('out-form');
 if(!form)return true;
 if(savedEstimateSettings.has(form)&&!outChanged(form,savedEstimateSettings.get(form)))return true;
 // Only compare with an export made or explicitly reused on this form.
 const previous=!unload&&form.dataset.quoteApplied ? lastQuote?.values : null;
 if(!outChanged(form,previous))return true;
 const what=previous?'見積の出力後に変更した内容':'今回の見積設定';
 return window.confirm(what+'を破棄して'+action+'しますか？\n現場データと出力済みのファイルは残ります。');
}
function outTaxFields(f){
 const individual=caV(f,'out-tax')==='keep';
 for(const label of f.querySelectorAll('[data-out-detail]'))label.hidden=!individual;
 if(individual)f.querySelector('[data-out-lines]').open=true;
}
function outInput(e){
 const f=e.target.form,p=current()?.current;
 if(f?.id!=='out-form'||!p)return;
 if(['out-issuer','out-validity'].includes(e.target.name))e.target.dataset.touched='true';
 if(e.target.name==='out-tax'){
  outTaxFields(f);
  if(e.type==='change'&&e.target.value==='keep')f.querySelector('[data-out-lines]').scrollIntoView({block:'start'});
 }
 outRefresh(p,f);
}
main.addEventListener('input',outInput);main.addEventListener('change',outInput);
main.addEventListener('submit',e=>{if(e.target.id==='out-form')e.preventDefault();});
function download(text, prefix='tc-system-backup', type='application/json', ext='json'){
 const url=URL.createObjectURL(new Blob([text],{type}));
 const a=document.createElement('a');
 try{
  a.href=url;a.download=prefix+'-'+new Date().toISOString().replaceAll(':','-')+'.'+ext;
  document.body.append(a);a.click();
 }finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
}
async function rawCopy(button){
 const label=$('raw-status');button.disabled=true;
 try{
  const raw=await store.adapter.read();
  if(raw===null)throw Error();
  const text=JSON.stringify({format:'tc-diagnostic-only',raw},(_,v)=>{
   if(v===undefined||typeof v==='number'&&!Number.isFinite(v)||
     v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype)throw Error();
   return v;
  });
  download(text,'tc-diagnostic-only');
  label.textContent='調査用JSONの保存を要求しました。保存先を確認してください。';
 }catch{label.textContent='安全に退避できません。サイトデータを消去しないでください。';}
 finally{button.disabled=false;}
}
function countNote(){
 const p=counts.draft;
 const lines=['未保存の操作メモ（復元用ではありません）','再試行後の再適用は二重計上になります。最新の保存内容と照合してください。',
  p.project.name+' / 版 '+p.project.revision];
 for(const op of counts.pending){
  const c=p.counters.find(x=>x.id===op.id);
  lines.push((c?.itemName??'不明')+' ['+op.id+'] '+(op.delta>0?'＋1':'−1'));
 }
 try{download(lines.join('\n'),'tc-unsaved','text/plain;charset=utf-8','txt');}
 catch{error.append('メモを保存できません。画面の内容を控えてください。');}
}

let tkDraft=null, tkGroup=null, tkJoint=null;
const tkModes=[['linear','直線'],['perimeter','開口周長'],['quantity','個数・数量'],['direct','延長を直接入力']];
const tkBlank=(group='')=>({id:null,groupId:group,itemName:'',widthMm:'',depthMm:'',mode:'linear',lengthMm:'',heightMm:'',breadthMm:'',lengthM:'',unit:'個',count:'0'});
function tkDraftRead(f){const d={...tkDraft};for(const k of ['groupId','itemName','widthMm','depthMm','mode','lengthMm','heightMm','breadthMm','lengthM','unit','count']){const el=f.elements.namedItem(k);if(el)d[k]=el.value;}if(f.elements.namedItem('tk-type'))d.materialSpec={type:f.elements.namedItem('tk-type').value,color:f.elements.namedItem('tk-color').value,capacityMl:f.elements.namedItem('tk-cap').value,lossPercent:f.elements.namedItem('tk-loss').value};return d;}
function tkPositive(x,label,optional=false){if(optional&&String(x??'').trim()==='')return null;const n=Number(x);if(!Number.isFinite(n)||n<=0)throw Error(label+'は正の数値を入力してください。');return n;}
// The select already contains the new mode; the visible fields still describe the previous one.
function tkSwitchMode(previous,d){
 if(d.mode!=='direct')return d;
 d.lengthM='';
 if(previous!=='linear'&&previous!=='perimeter')return d;
 const source={mode:previous,count:Number(d.count)};
 if(previous==='linear')source.lengthMm=Number(d.lengthMm);
 else{source.heightMm=Number(d.heightMm);source.breadthMm=Number(d.breadthMm);}
 const m=index_js_1.measure(source);
 if(m.status==='ok'&&m.value.quantity>0)d.lengthM=String(m.value.quantity);
 return d;
}
function tkConfirmDirect(before,d){
 if(!before||d.mode!=='direct'||(before.count===1&&Number(d.count)===1))return true;
 const measured=index_js_1.measure(before);
 const old=measured.status==='ok'?measured.value.quantity+' '+measured.value.unit:'未確定';
 return window.confirm('直接入力では合計延長を1個の直線として保存します。\n保存済み：'+old+'（'+fmt(before.count,0)+'個）\n変更後：'+d.lengthM+' m（1個）\n変更しますか？');
}
function tkBuild(p,d,masters=[]){
 const name=String(d.itemName??'').trim();if(!name||name.length>120)throw Error('品目名を入力してください。');
 if(d.groupId&&!p.groups.some(g=>g.id===d.groupId))throw Error('グループが存在しません。');
 const existing=d.id?p.counters.find(c=>c.id===d.id):null;if(d.id&&!existing)throw Error('項目が見つかりません。');
 const ids=new Set([...p.counters.filter(c=>c.itemName===name).map(c=>c.itemId),...masters.filter(m=>m.kind==='item'&&!m.archived&&m.name===name).map(m=>m.id)]);
 if(!(existing&&existing.itemName===name)&&ids.size>1)throw Error('同名の異なる品目があります。別の名称を指定してください。');
 const count=d.mode==='direct'?1:Number(d.count);if(d.mode!=='direct'&&(String(d.count??'').trim()===''||!Number.isSafeInteger(count)||count<0))throw Error('個数は0以上の整数を入力してください。');
 const c={id:existing?.id??makeId(),projectId:p.project.id,groupId:d.groupId||null,itemId:existing?.itemName===name?existing.itemId:([...ids][0]??makeId()),itemName:name,widthMm:d.mode==='quantity'?(existing?.mode==='quantity'?existing.widthMm??null:null):tkPositive(d.widthMm,'目地幅',true),depthMm:d.mode==='quantity'?null:tkPositive(d.depthMm,'目地深さ',true),count,mode:d.mode==='direct'?'linear':d.mode};
 const spec=caSpec(d.materialSpec??existing?.materialSpec??{});if(Object.values(spec).some(v=>v!==null))c.materialSpec=spec;
 if(d.mode==='direct'){
  const meters=tkPositive(d.lengthM,'施工延長');
  try{c.lengthMm=index_js_1.metersToMillimeters(meters);}
  catch{throw Error('施工延長を正確に保存できません。桁数を確認してください。');}
 }
 else if(d.mode==='linear')c.lengthMm=tkPositive(d.lengthMm,'長さ');
 else if(d.mode==='perimeter'){c.heightMm=tkPositive(d.heightMm,'縦（高さ）');c.breadthMm=tkPositive(d.breadthMm,'横（幅）');}
 else if(d.mode==='quantity'){c.unit=String(d.unit??'').trim();if(!c.unit||c.unit.length>20||c.unit.normalize('NFKC').toLowerCase()==='m')throw Error('m以外の単位を入力してください。延長は直線・直接入力を使用します。');}
 else throw Error('計測方式が不正です。');
 if(index_js_1.measure(c).status!=='ok')throw Error('寸法・数量を計算できません。');return c;
}
function tkInput(label,k,v,attrs=''){return '<label>'+label+'<input name="'+k+'" value="'+escape(v??'')+'" '+attrs+'></label>';}
function tkForm(p,d){
 const num='type="number" inputmode="decimal" min="0" step="any" required',optional='type="number" inputmode="decimal" step="any" min="0"';
 const opts='<option value="">未分類</option>'+p.groups.map(g=>'<option value="'+escape(g.id)+'" '+(g.id===d.groupId?'selected':'')+'>'+escape(g.name)+'</option>').join('');
 let fields=d.mode==='perimeter'?'<div class="tk-fields">'+tkInput('縦（高さ）mm','heightMm',d.heightMm,num)+tkInput('横（幅）mm','breadthMm',d.breadthMm,num)+'</div>':d.mode==='linear'?tkInput('1箇所の長さ (mm)','lengthMm',d.lengthMm,num):d.mode==='direct'?tkInput('施工延長 (m)','lengthM',d.lengthM,num):tkInput('単位（個・箇所など）','unit',d.unit,'required maxlength="20"');
 if(d.mode!=='direct')fields+=tkInput('現在の個数','count',d.count,'type="number" inputmode="numeric" step="1" min="0" required');
 const jointFields=d.mode==='quantity'?'':'<div class="tk-fields">'+tkInput('目地幅 (mm・任意)','widthMm',d.widthMm,optional)+tkInput('目地深さ (mm・任意)','depthMm',d.depthMm,optional)+'</div>';
 return '<section class="panel tk-editor"><h3>'+(d.id?'項目編集':'項目追加')+'</h3><form class="form" id="tk-form">'+tkInput('品目名','itemName',d.itemName,'required maxlength="120" placeholder="例：開口部"')+'<label>施工グループ<select name="groupId">'+opts+'</select></label><label>計測方式<select name="mode">'+tkModes.map(([k,n])=>'<option value="'+k+'" '+(k===d.mode?'selected':'')+'>'+n+'</option>').join('')+'</select></label>'+jointFields+fields+caTakeoff(d.materialSpec)+((p.sales?.mode==='linked'||p.calc.overrides.length)?'<p class="note warning">品目・寸法を変更すると、材料・売上の設定に影響する場合があります。</p>':'')+'<div class="actions"><button type="button" data-tk="cancel">キャンセル</button><button type="submit" class="primary">保存</button></div></form></section>';
}
function tkGeometry(c){
 if(c.mode==='perimeter')return (c.heightMm==null?'—':fmt(c.heightMm,6))+' × '+(c.breadthMm==null?'—':fmt(c.breadthMm,6))+' mm';
 if(c.mode==='linear')return (c.lengthMm==null?'—':fmt(c.lengthMm,6))+' mm';
 return c.unit??'';
}
function tkEditDraft(c,kind){
 return {...tkBlank(c.groupId??''),...c,groupId:c.groupId??'',kind,widthMm:c.widthMm??'',depthMm:c.depthMm??''};
}
function tkQuickRead(d,f){
 const next={...d};
 for(const k of ['itemName','widthMm','depthMm','mode','lengthMm','heightMm','breadthMm','lengthM','unit']){const el=f.elements.namedItem(k);if(el)next[k]=el.value;}
 return next;
}
function tkApplyQuick(p,c,d,masters=[]){
 if(c.id!==d.id)throw Error('項目が一致しません。');
 if(d.kind==='joint'){if(c.mode==='quantity')return {...c};return {...c,widthMm:tkPositive(d.widthMm,'目地幅',true),depthMm:tkPositive(d.depthMm,'目地深さ',true)};}
 const base=tkEditDraft(c,d.kind);
 if(d.kind==='name'){
  const next=tkBuild(p,{...base,itemName:d.itemName},masters);
  return {...c,itemName:next.itemName,itemId:next.itemId};
 }
 if(d.kind==='geometry')return tkBuild(p,{...base,mode:d.mode,lengthMm:d.lengthMm,heightMm:d.heightMm,breadthMm:d.breadthMm,lengthM:d.lengthM,unit:d.unit},masters);
 throw Error('編集項目が不正です。');
}
function tkJointForm(c,d){
 const num='type="number" inputmode="decimal" step="any" min="0"',req=num+' required';
 let fields='',note='この項目の全個数に適用します。原価・売上の参照設定が必要になる場合があります。';
 if(d.kind==='name')fields=tkInput('品目名','itemName',d.itemName,'required maxlength="120"');
 else if(d.kind==='geometry'){
  fields='<label>計測方式<select name="mode">'+tkModes.map(([k,n])=>'<option value="'+k+'" '+(k===d.mode?'selected':'')+'>'+n+'</option>').join('')+'</select></label>';
  fields+=d.mode==='perimeter'?'<div class="tk-fields">'+tkInput('縦（高さ）mm','heightMm',d.heightMm,req)+tkInput('横（幅）mm','breadthMm',d.breadthMm,req)+'</div>':d.mode==='linear'?tkInput('1箇所の長さ (mm)','lengthMm',d.lengthMm,req):d.mode==='direct'?tkInput('施工延長 (m)','lengthM',d.lengthM,req):tkInput('単位（個・箇所など）','unit',d.unit,'required maxlength="20"');
  if(d.mode==='direct')note='直接入力は合計延長を1個の直線として保存します（現在 '+fmt(c.count,0)+'個 → 1個）。'+note;
  if(d.mode==='quantity'&&c.mode!=='quantity')note='個数・数量に変更すると目地寸法は解除されます。'+note;
 }else fields=c.mode==='quantity'?'':'<div class="tk-fields">'+tkInput('目地幅 (mm)','widthMm',d.widthMm,num)+tkInput('目地深さ (mm)','depthMm',d.depthMm,num)+'</div>';
 return '<form class="form tk-joint-form" id="tk-joint-form">'+fields+'<p class="note">'+escape(note)+'</p><div class="actions tk-small"><button type="button" data-tk="joint-cancel" data-id="'+escape(c.id)+'">キャンセル</button><button type="submit" class="primary">保存</button></div></form>';
}
function tkReplaceCard(c){
 const card=Array.from(main.querySelectorAll('[data-tk-card]')).find(x=>x.dataset.tkCard===c.id);
 if(card)card.outerHTML=tkCard(c,card.querySelector(".tk-face")?.textContent);else render();
}
function tkCard(c,groupName){
 const face=groupName?'<small class="tk-face muted">'+escape(groupName)+'</small>':'';
 const m=index_js_1.measure(c), id=escape(c.id), geometry=tkGeometry(c);
 const joint=c.mode==='quantity'?(c.widthMm==null?'':'W '+c.widthMm+'mm'):(c.widthMm==null?'—':c.widthMm)+' × '+(c.depthMm==null?'—':c.depthMm)+' mm';
 const btn=(k,label,cls='',attrs='')=>'<button type="button" class="'+cls+'" data-tk="'+k+'" data-id="'+id+'" '+attrs+'>'+label+'</button>';
 const opened=tkJoint?.id===c.id;
 const pencil=' <span aria-hidden="true">✎</span>';
 const expanded=k=>String(opened&&tkJoint.kind===k);
 const nameControl=btn('name',escape(c.itemName)+pencil,'tk-inline-trigger tk-name-trigger','aria-label="品目名を変更" aria-expanded="'+expanded('name')+'"');
 const geometryControl=btn('geometry',escape(geometry)+pencil,'tk-inline-trigger tk-geometry-trigger','aria-label="'+(c.mode==='quantity'?'計測方式・単位を変更':'計測方式・寸法を変更')+'" aria-expanded="'+expanded('geometry')+'"');
 const jointControl=btn('joint',escape(joint||'目地幅 未設定')+pencil,'tk-joint','aria-label="'+(c.mode==='quantity'?'目地幅を変更':'目地幅・深さを変更')+'" aria-expanded="'+expanded('joint')+'"');
 return '<article class="panel tk-removable" data-tk-card="'+id+'">'+btn('delete','×','tk-close','aria-label="'+escape(c.itemName)+'を削除" title="項目を削除"')+'<div class="tk-card-title">'+face+nameControl+geometryControl+(c.mode==='quantity'?'':jointControl)+'</div>'+(opened?tkJointForm(c,tkJoint):'')+'<div class="tk-counter">'+btn('minus','−','tk-step','aria-label="'+escape(c.itemName)+'を1減らす" '+(c.count===0?'disabled':''))+'<div class="tk-count"><span class="muted">個数</span><strong data-tk-count>'+fmt(c.count,0)+'</strong></div>'+btn('plus','＋','tk-step primary','aria-label="'+escape(c.itemName)+'を1増やす"')+'</div><div class="tk-card-result"><span class="muted">'+(c.mode==='quantity'?'数量':'施工延長')+'</span><strong class="tk-amount" data-tk-amount>'+(m.status==='ok'?escape(fmt(m.value.quantity)+' '+m.value.unit):'未算出')+'</strong></div><div class="actions tk-small">' +btn('edit','編集')+btn('copy','複製')+'</div></article>';
}
function tkScreen(p,a){
 const top='<div class="section-head"><h2>数量拾い</h2><span class="mono">TAKEOFF</span></div>';
 if(!p)return top+'<section class="panel empty"><p>先に現場を作成してください。</p><button class="primary" data-action="create">＋ 新規現場</button></section>';
 const totals='<div class="value result"><span data-tk-total-length>'+ (a?escape(fmt(a.totalLengthM)):'未算出')+'</span> <span class="unit" data-tk-total-unit '+(a?'':'hidden')+'>m</span></div><div data-tk-other-totals>'+tkOtherTotals(a)+'</div>';
 const head='<section class="panel"><h3>'+escape(p.project.name)+'</h3><p class="muted" data-tk-total-label>総施工延長'+(a&&!a.complete?'（暫定）':'')+'</p>'+totals+'<div data-tk-incomplete '+(a&&!a.complete?'':'hidden')+'>'+caCheckList(tkQuantityChecks(p,a))+'</div>'+'<p class="muted">'+p.counters.length+' 項目</p><div class="actions"><button class="primary" data-tk="new">＋ 項目追加</button><button data-tk="group">＋ グループ追加</button></div></section>';
 const gf=tkGroup!==null?'<section class="panel tk-editor"><h3>施工グループ追加</h3><form class="form" id="tk-group">'+tkInput('グループ名','groupName',tkGroup,'required maxlength="120" placeholder="例：2階 北面"')+'<div class="actions"><button type="button" data-tk="cancel">キャンセル</button><button class="primary" type="submit">作成</button></div></form></section>':'';
 const groups=p.groups.length && !p.counters.some(c=>c.groupId===null)?p.groups:[{id:null,name:'未分類'},...p.groups];
 const jump=groups.length>1?'<select id="tk-jump" aria-label="グループへ移動"><option value="">グループへ移動</option>'+
  groups.map((g,i)=>'<option value="'+i+'">'+escape(g.name)+'</option>').join('')+'</select>':'';
 return top+head+jump+(tkDraft&&tkDraft.bottomGroup===undefined?tkForm(p,tkDraft):'')+gf+groups.map(g=>{
 const cs=p.counters.filter(c=>c.groupId===g.id);
 return '<div class="section-head" data-tk-group tabindex="-1"><span class="section-label">'+escape(g.name)+' · '+cs.length+' 項目</span><button data-tk="new" data-group="'+escape(g.id??'')+'">＋ 項目追加</button></div>'+(cs.length?cs.map(c=>tkCard(c,jump && g.name)).join(''):'<p class="note">項目を追加してください。</p>')+(tkDraft&&tkDraft.bottomGroup===(g.id??'')?tkForm(p,tkDraft):cs.length?'<div class="actions tk-group-add"><button class="primary" data-tk="new" data-bottom="true" data-group="'+escape(g.id??'')+'">＋ 項目追加</button></div>':'');
 }).join('')+'<div class="actions"><button data-view="home">ホームに戻る</button></div>';
}
async function tkSave(fn){const p=structuredClone(current().current);fn(p);workspace=await store.save(p,workspace.generation);}
function tkOtherTotals(a){return a?a.totalsByUnit.filter(x=>x.unit!=='m').map(x=>'<p>'+escape(fmt(x.quantity)+' '+x.unit)+'</p>').join(''):'';}
function tkPatchCount(p,id){
 const c=p.counters.find(x=>x.id===id);
 const card=Array.from(main.querySelectorAll('[data-tk-card]')).find(x=>x.dataset.tkCard===id);
 const count=card?.querySelector('[data-tk-count]'), amount=card?.querySelector('[data-tk-amount]'), minus=card?.querySelector('[data-tk="minus"]');
 const length=main.querySelector('[data-tk-total-length]'), unit=main.querySelector('[data-tk-total-unit]'), other=main.querySelector('[data-tk-other-totals]'), label=main.querySelector('[data-tk-total-label]'), incomplete=main.querySelector('[data-tk-incomplete]');
 if(!c||!count||!amount||!minus||!length||!unit||!other||!label||!incomplete)return false;
 const m=index_js_1.measure(c), r=index_js_1.aggregateProject(p.project,p.groups,p.counters), a=r.status==='ok'?r.value:null;
 const put=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
 put(count,fmt(c.count,0));put(amount,m.status==='ok'?fmt(m.value.quantity)+' '+m.value.unit:'未算出');if(minus.disabled!==(c.count===0))minus.disabled=c.count===0;
 put(length,a?fmt(a.totalLengthM):'未算出');if(unit.hidden!==!a)unit.hidden=!a;
 put(label,'総施工延長'+(a&&!a.complete?'（暫定）':''));
 if(incomplete.hidden!==!(a&&!a.complete))incomplete.hidden=!(a&&!a.complete);
 const html=tkOtherTotals(a);if(other.innerHTML!==html)other.innerHTML=html;
 return true;
}
// workspace always holds committed data. Only the visible TAKEOFF uses the draft.
function warnPendingCounts(event){
 event.preventDefault();
 event.returnValue=true;
}
function applyCount(p,op){
 if(p.project.id!==op.projectId)throw Error('対象の現場が変わりました。');
 const i=p.counters.findIndex(c=>c.id===op.id);
 if(i<0)throw Error('対象の項目が削除されています。');
 const c=p.counters[i], next=index_js_1.changeCount(c,op.delta);
 if(next.status!=='ok'||next.value.count===c.count)throw Error('個数の範囲を超えるため反映できません。');
 p.counters[i]=next.value;
}
function tkCount(id,delta){
 const draft=counts?.draft??structuredClone(current().current);
 const op={projectId:activeId,id,delta};
 try{applyCount(draft,op);}
 catch(e){window.alert(e.message);return;}
 const first=!counts;
 if(first){
  counts={draft,pending:[],after:null,recovering:false,waiting:false};
  const queue=counts;
  queue.timer=setTimeout(()=>{if(counts===queue){queue.waiting=true;setStatus();}},800);
  busy=true;
  clearError();
  window.addEventListener('beforeunload',warnPendingCounts);
 }
 counts.pending.push(op);
 setStatus();
 if(!tkPatchCount(draft,id)){
  const a=index_js_1.aggregateProject(draft.project,draft.groups,draft.counters);
  main.innerHTML=tkScreen(draft,a.value);
 }
 if(first)saveCounts();
}
function finishCounts(refresh){
 const after=counts.after;
 clearTimeout(counts.timer);
 counts=null;
 busy=false;
 window.removeEventListener('beforeunload',warnPendingCounts);
 if(refresh)render();else setStatus();
 if(after?.isConnected)after.click();
}
async function saveCounts(){
 // One writer. While the snapshot is in flight taps append to the same ordered queue.
 while(counts.pending.length){
  const size=counts.pending.length;
  try{
   // FortressStore.save takes a synchronous snapshot before its first await.
   workspace=await store.save(counts.draft,workspace.generation);
  }catch(e){countFailure(e);return;}
  counts.pending.splice(0,size);
  counts.draft.project.revision=current().current.project.revision;
  if(counts.pending.length)setStatus();
 }
 finishCounts(false);
}
function countFailure(e){
 clearTimeout(counts.timer);
 counts.waiting=true;
 counts.after=null;
 counts.recovering=false;
 failed=true;
 const reason=e.name==='ConflictError'?'別の画面で更新されました。':
  e.name==='QuotaExceededError'?'端末の保存容量が不足しています。':e.message||'保存に失敗しました。';
 const p=counts.draft;
 error.hidden=false;
 error.textContent=reason+' '+p.project.name+' のカウントは未保存 '+counts.pending.length+' 件です。画面を閉じると未保存分が失われます。';
 const totals=new Map();
 for(const {id,delta} of counts.pending){
  const item=totals.get(id)??{plus:0,minus:0};
  if(delta>0)item.plus++;else item.minus++;
  totals.set(id,item);
 }
 for(const c of p.counters){
  const item=totals.get(c.id);
  if(!item)continue;
  const line=document.createElement('div');
  line.textContent=c.itemName+'　＋'+item.plus+' 回 ／ −'+item.minus+' 回';
  error.append(line);
 }
 for(const button of main.querySelectorAll('.tk-step'))button.disabled=true;
 for(const [action,label] of [['count-note','未保存の操作メモを退避'],['count-retry','再試行'],['count-discard','未保存分を破棄して再読み込み']]){
  const button=document.createElement('button');
  button.dataset.action=action;
  button.textContent=label;
  error.append(button);
 }
 setStatus();
 error.scrollIntoView({block:'center'});
}
async function recoverCounts(discard){
 if(discard&&!window.confirm('未保存のカウント '+counts.pending.length+' 件を破棄して、保存済みのデータに戻しますか？'))return;
 counts.recovering=true;
 clearError();
 setStatus();
 try{
  const latest=await store.read();
  if(discard){
   workspace=latest;
   selection();
   remember();
   finishCounts(true);
   return;
  }
  const original=current().current;
  const record=latest.projects.find(r=>r.current.project.id===original.project.id);
  const canonical=index_js_1.canonical;
  if(!record||canonical(record.history[original.project.revision]?.data)!==canonical(original))
   throw Error('対象の現場が削除または置換されています。');
  const draft=structuredClone(record.current);
  const changes=[];
  for(const id of new Set(counts.pending.map(op=>op.id))){
   const before=original.counters.find(c=>c.id===id);
   const now=draft.counters.find(c=>c.id===id);
   if(!now||canonical({...now,count:before.count})!==canonical(before))
    throw Error('項目「'+before.itemName+'」が変更または削除されています。');
   changes.push(now);
  }
  for(const op of counts.pending)applyCount(draft,op);
  if(latest.generation!==workspace.generation){
   const lines=changes.map(c=>c.itemName+'：'+c.count+' → '+draft.counters.find(x=>x.id===c.id).count);
   if(!window.confirm('別の画面で更新されました。最新の「'+draft.project.name+'」に未保存分を反映しますか？\n'+lines.join('\n'))){
    countFailure(new index_js_1.ConflictError());
    return;
   }
  }
  workspace=latest;
  counts.draft=draft;
  counts.recovering=false;
  const a=index_js_1.aggregateProject(draft.project,draft.groups,draft.counters);
  main.innerHTML=tkScreen(draft,a.value);
 }catch(e){countFailure(e);return;}
 await saveCounts();
}

let caDirty=false,caEditor=null,caCommonOpen=false,caGroupsOpen=false;
const caExpanded=new Set();
function caExpandKey(p,key){return JSON.stringify([p.project.id,p.calc.mode,key]);}
const caNum='type="number" inputmode="decimal" min="0" step="any"';
function caN(v,label,pos=false){if(v==null||String(v).trim()==='')return null;const n=Number(v);if(!Number.isFinite(n)||n<0||(pos&&n===0))throw Error(label+'は'+(pos?'正の':'0以上の')+'数値を入力してください。');return n;}
function caT(v,label,max=120){const t=String(v??'').trim();if(t.length>max)throw Error(label+'が長すぎます。');return t||null;}
function caSpec(m){return {type:caT(m.type,'材料種別'),color:caT(m.color,'色'),capacityMl:caN(m.capacityMl,'容量',true),lossPercent:caN(m.lossPercent,'ロス率')};}
function caList(id){return '<datalist id="'+id+'">'+['MS2','MS1','PU2','SR1'].map(x=>'<option value="'+x+'">').join('')+'</datalist>';}
function caSwitch(name,label,on=false){return '<label class="ca-switch">'+label+'<input type="checkbox" role="switch" name="'+name+'" '+(on?'checked':'')+'></label>';}
function caTakeoff(m={}){
 const has=Object.values(m).some(v=>v!=null&&v!=='');
 const summary=[m.capacityMl!=null?caCapLabel(m.capacityMl):'',m.lossPercent!=null?'ロス '+fmt(m.lossPercent)+'%':''].filter(Boolean).join(' / ');
 return caSwitch('tk-detail','材料・色・個別条件（任意）',has)+'<div class="ca-fields" data-tk-material '+(has?'':'hidden')+'>'+tkInput('材料種別','tk-type',m.type,'list="tk-types" maxlength="120" placeholder="MS2・MS1など"')+caList('tk-types')+tkInput('色','tk-color',m.color,'maxlength="120" placeholder="自由入力"')+caSwitch('tk-extra','個別容量・ロス率を表示')+'<div class="tk-fields" data-tk-extra hidden>'+tkInput('個別容量（ml）','tk-cap',m.capacityMl,caNum)+tkInput('個別ロス率（%）','tk-loss',m.lossPercent,caNum)+'</div>'+(summary?'<p class="muted">'+escape(summary)+'</p>':'')+'</div>';
}
main.addEventListener('change',e=>{
 if(e.target.id==='tk-jump' && e.target.value!==''){
  const group=main.querySelectorAll('[data-tk-group]')[Number(e.target.value)];
  e.target.value='';
  group?.focus({preventScroll:true});
  group?.scrollIntoView({block:'start'});
  return;
 }
 const t=e.target,f=t.form;if(f?.id!=='tk-form')return;
 if(t.name==='tk-detail')f.querySelector('[data-tk-material]').hidden=!t.checked;
 if(t.name==='tk-extra')f.querySelector('[data-tk-extra]').hidden=!t.checked;
});
function caV(f,k){return f.elements.namedItem(k)?.value??'';}
function caFields(m,lock={}){
 const x=m??{},cap=x.capacityMl??null,preset=[4000,6000,333].includes(cap),custom=cap!=null&&!preset,loss=x.lossPercent??0,max=Math.max(50,Math.ceil(loss/5)*5),type=['共通材料','材料未指定'].includes(x.name)?'':x.name??'',show=!!type||!!x.color||!!lock.type||!!lock.color;
 return '<p class="muted">材料容量'+(lock.capacityMl?'（数量拾い）':'')+'</p><div class="ca-seg" role="group" aria-label="材料容量">'+[[4000,'4L'],[6000,'6L'],[333,'333ml'],['custom','任意']].map(([v,n])=>'<label><input type="radio" name="ca-cap" value="'+v+'" '+((preset&&cap===v||custom&&v==='custom')?'checked ':'')+(lock.capacityMl?'disabled ':'')+'>'+n+'</label>').join('')+'</div><div data-ca-custom '+(custom?'':'hidden')+'>'+tkInput('容量（ml・空欄で未指定）','ca-custom',custom?cap:'',caNum+(lock.capacityMl?' disabled':''))+'</div><p class="muted">ロス率（%）'+(lock.lossPercent?'・数量拾い':'')+'</p><div class="ca-range"><input type="range" aria-label="ロス率スライダー" name="ca-range" min="0" max="'+max+'" step="0.1" value="'+loss+'" '+(lock.lossPercent?'disabled':'')+'><input aria-label="ロス率の直接入力" name="ca-loss" '+caNum+' value="'+loss+'" '+(lock.lossPercent?'disabled':'')+'></div><span data-ca-max hidden>'+max+'</span><label class="ca-switch">材料詳細を表示<input name="ca-detail" type="checkbox" role="switch" '+(show?'checked':'')+'></label><div class="ca-fields" data-ca-details '+(show?'':'hidden')+'>'+tkInput('材料種別'+(lock.type?'（数量拾い）':''),'ca-type',type,'list="ca-types" maxlength="120" placeholder="MS2・MS1・PU2・SR1など"'+(lock.type?' disabled':''))+caList('ca-types')+tkInput('材料色'+(lock.color?'（数量拾い）':''),'ca-color',x.color,'maxlength="120" placeholder="自由入力"'+(lock.color?' disabled':''))+'</div>';
}
function caRead(f){const c=caV(f,'ca-cap');return caSpec({type:caV(f,'ca-type'),color:caV(f,'ca-color'),capacityMl:c==='custom'?caV(f,'ca-custom'):c,lossPercent:caV(f,'ca-loss')||0});}
function caMat(a,prev,key){
 const name=a.type??'共通材料',sameName=!!prev&&(prev.name===name||prev.id===a.type),same=sameName&&prev.color===a.color&&prev.capacityMl===a.capacityMl;
 return {id:sameName?prev.id:a.type?JSON.stringify(['material-type',a.type]):JSON.stringify(['calc-common',key]),name,color:a.color,capacityMl:a.capacityMl,purchasePrice:same?prev.purchasePrice:null,packageUnit:same?prev.packageUnit:a.capacityMl===333?'本':[4000,6000].includes(a.capacityMl)?'缶':'容器',lossPercent:a.lossPercent??0,priceBasis:same?prev.priceBasis:'unspecified',taxCategory:same?prev.taxCategory:'unspecified'};
}
function caSource(p,key){const r=index_js_1.resolveSources(p);return r.status==='ok'?r.value.lines.find(x=>x.key===key):null;}
function caLocks(l){const a=l?.materialSpec??{};return Object.fromEntries(['type','color','capacityMl','lossPercent'].map(k=>[k,a[k]!=null]));}
function caCommon(p,f){
 index_js_1.separateCalcDefaults(p);
 const before=index_js_1.calcDefaults(p),next={...before,depthMm:caN(caV(f,'ca-depth'),'共通目地深さ',true),material:caMat(caRead(f),before.material,p.project.id+'-'+p.calc.mode)};
 if(p.calc.mode==='manual')p.calc.manualDefaults=next;else p.calc.defaults=next;
 return p;
}
function caRow(p,key,f){
 const l=caSource(p,key),r=index_js_1.evaluateProject(p);if(!l||r.status!=='ok')throw Error('明細が見つかりません。');
 const prev=r.value.rows.find(x=>x.key===key)?.settings.material,a=caRead(f);
 for(const [k,locked] of Object.entries(caLocks(l)))if(locked)a[k]=l.materialSpec[k];
 const i=p.calc.overrides.findIndex(x=>x.aggregateKey===key),next={...(i<0?{}:p.calc.overrides[i].settings),material:caMat(a,prev,key)};
 if(l.unit==='m'&&l.depthMm==null)next.depthMm=caN(caV(f,'ca-depth'),'目地深さ',true);
 if(l.unit!=='m'){
  const v=caN(caV(f,'ca-ml-unit'),'1個あたり使用量');
  const excluded=f.elements.namedItem('ca-exclude').checked;
  if(excluded&&v!==null)throw Error('使用量と除外は同時に指定できません。使用量を空欄にするか除外を解除してください。');
  next.mlPerUnit=v;next.quantityCostExcluded=excluded;
 }
 const o={aggregateKey:key,settings:next};if(i<0)p.calc.overrides.push(o);else p.calc.overrides[i]=o;return p;
}
function caManual(p,id,f,newId){
 index_js_1.separateCalcDefaults(p);index_js_1.separateCostModes(p);
 const unit=caT(caV(f,'ca-unit'),'単位',20)??'m';if(unit.normalize('NFKC').toLowerCase()==='m'&&unit!=='m')throw Error('延長の単位は半角 m を使用してください。');
 const i=id?p.calc.manualLines.findIndex(x=>x.id===id):-1;if(id&&i<0)throw Error('明細が見つかりません。');
 const l={id:id??newId,itemName:caT(caV(f,'ca-name'),'品目名')??'未分類',widthMm:caN(caV(f,'ca-width'),'目地幅',true),depthMm:caN(caV(f,'ca-depth'),'目地深さ',true),quantity:caN(caV(f,'ca-quantity'),'施工数量'),unit};
 if(i>=0&&p.calc.manualLines[i].materialSpec)l.materialSpec=structuredClone(p.calc.manualLines[i].materialSpec);
 if(i<0)p.calc.manualLines.push(l);else index_js_1.replaceManualLine(p,l);return p;
}
function caResult(r,s=''){return r?.status==='ok'?fmt(r.value,6)+s:result(r);}
function caUnit(m){return m?.capacityMl===4000||m?.capacityMl===6000?'缶':m?.capacityMl===333||(m?.capacityMl!=null&&['MS1','SR1'].includes(m.name))?'本':m?.packageUnit??'容器';}
// Display only: the Core continues to use ml internally.
function caCapLabel(ml){if(ml==null)return '容量未設定';return ml>=1000?fmt(ml/1000,6)+'L':fmt(ml,6)+'ml';}
function caMaterialLabel(m){if(!m)return '材料未設定';const name=['共通材料','材料未指定'].includes(m.name)?'':m.name;return [name,m.capacityMl==null?'':caCapLabel(m.capacityMl),m.color].filter(Boolean).join(' / ')||'材料未設定';}

function caCostSet(p,k,value){
 index_js_1.separateCalcDefaults(p);index_js_1.separateCostModes(p);
 const field=p.calc.mode==='manual'?'manualCostFeatures':'costFeatures';
 p.calc[field]={...p.calc[field],[k]:value};return p;
}
function caPriceBasis(f,prev){
 const basis=caV(f,'ca-basis')||prev?.priceBasis||prev?.basis||'exclusive';
 if(!['exclusive','inclusive','unspecified'].includes(basis))throw Error('税区分を確認してください。');
 return {priceBasis:basis,taxCategory:prev?.taxCategory??'standard10'};
}
const caBasisHelp='<small>区分を変えても金額は自動換算されません。</small>';
function caBasisField(basis){
 const selected=basis??'exclusive';
 return '<label>金額の区分（合計に必要）<select name="ca-basis">'+[['exclusive','税抜'],['inclusive','税込'],['unspecified','未指定']].map(([v,n])=>'<option value="'+v+'" '+(selected===v?'selected':'')+'>'+n+'</option>').join('')+'</select>'+caBasisHelp+'</label>';
}
function caPoolPrice(p,id,f){
 const r=index_js_1.evaluateProject(p);const pool=r.status==='ok'?r.value.materialPools.find(x=>x.poolId===id):null;
 if(!pool)throw Error('材料が見つかりません。');
 const key=p.calc.mode==='manual'?'manualMaterialPrices':'materialPrices';
 const list=p.calc[key]??[],prev=list.find(x=>x.poolId===id)??pool;
 const price=caN(caV(f,'ca-price'),'仕入単価');
 p.calc[key]=[...list.filter(x=>x.poolId!==id),{poolId:id,purchasePrice:price,...caPriceBasis(f,prev)}];return p;
}
function caPrimer(p,f){
 index_js_1.separateCalcDefaults(p);index_js_1.separateCostModes(p);
 const d=index_js_1.calcDefaults(p),prev=d.primer;
 const mode=caV(f,'ca-pr-mode');
 if(!['auto','manual'].includes(mode))throw Error('計算方法を確認してください。');
 const n=mode==='manual'?caN(caV(f,'ca-pr-count'),'必要缶数'):null;
 if(mode==='manual'&&n===null)throw Error('必要缶数を入力してください。');
 if(n!==null&&!Number.isSafeInteger(n))throw Error('缶数は整数で入力してください。');
 const name=caT(caV(f,'ca-pr-name'),'プライマー名')??'プライマー';
 const primer={id:prev?.name===name?prev.id:JSON.stringify(['primer',p.project.id,p.calc.mode,name]),name,rateMlPerM2:caN(caV(f,'ca-pr-rate'),'使用量'),capacityMl:caN(caV(f,'ca-pr-cap'),'容量',true),purchasePrice:caN(caV(f,'ca-pr-price'),'仕入単価'),manualPackages:n,...caPriceBasis(f,prev)};
 // Editing visible primer fields must not discard hidden substrate classifications.
 if(prev?.name===name&&prev.substrateSides)primer.substrateSides=structuredClone(prev.substrateSides);
 // Keep verified product data only for the same product, unless an explicit volume rate replaces it.
 if(prev?.name===name&&primer.rateMlPerM2===null&&prev.massRateGPerM2!=null){
  primer.massRateGPerM2=prev.massRateGPerM2;
  if('densityGPerMl' in prev)primer.densityGPerMl=prev.densityGPerMl;
 }
 primer.lossPercent=caN(caV(f,'ca-pr-loss'),'ロス率')??0;
 const key=p.calc.mode==='manual'?'manualDefaults':'defaults';p.calc[key]={...d,primer};return p;
}
function caExpense(p,category,id,f,newId){
 index_js_1.separateCostModes(p);
 if(!['construction','site','subcontract'].includes(category))throw Error('費用区分が不正です。');
 const key=p.calc.mode==='manual'?'manualCosts':'costs',list=p.calc[key],prev=id?list.find(x=>x.id===id&&x.category===category):null;
 if(id&&!prev)throw Error('費用が見つかりません。');
 const name=caT(caV(f,'ca-cost-name'),'品目名');if(!name)throw Error('品目名を入力してください。');
 const billing=category==='subcontract'?(caV(f,'ca-billing')||prev?.billingMode||'labor'):null;
 if(billing&&!['labor','length'].includes(billing))throw Error('計算方式を確認してください。');
 const cost={id:id??newId,category,name,quantity:caN(caV(f,'ca-cost-qty'),'数量'),unit:billing?(billing==='labor'?'人工':'m'):caT(caV(f,'ca-cost-unit'),'単位',20)??'式',unitPrice:caN(caV(f,'ca-cost-price'),'単価'),...caPriceBasis(f,prev),
 expenseAccount:prev?.expenseAccount??(category==='subcontract'?'outsourcing':null),...(billing?{billingMode:billing}:{})};
 if(!prev)cost.taxCategory='unspecified';
 p.calc[key]=id?list.map(x=>x.id===id?cost:x):[...list,cost];return p;
}
function caYen(r){return r?.status==='ok'?'¥'+fmt(r.value,2):result(r);}
function caPriceLabel(n,b,precision=2){return n==null?'単価未設定':'¥'+fmt(n,precision)+'（'+caBasisName(b)+'）';}
function caExpenseSection(p,e,k,label){
 const enabled=e.features[k],costs=index_js_1.calcCostLines(p).filter(x=>x.category===k);
 let h='<section class="panel ca-expenses"><label class="ca-switch">'+label+'<input type="checkbox" role="switch" data-ca-feature="'+k+'" '+(enabled?'checked':'')+'></label>';
 if(!enabled)return h+(costs.length?'<p class="muted">計算対象外</p>':'')+'</section>';
 for(const x of costs)h+='<div class="ca-pool"><div class="tk-head"><strong>'+escape(x.name)+'</strong><strong>'+uiResultText(caYen(index_js_1.costLineAmount(x).amount))+'</strong></div><p class="muted">'+escape((x.quantity==null?'数量未設定':fmt(x.quantity)+' '+x.unit)+' / '+caPriceLabel(x.unitPrice,x.priceBasis))+'</p><div class="actions tk-small"><button data-ca="expense-edit" data-category="'+k+'" data-id="'+escape(x.id)+'">編集</button><button data-ca="expense-delete" data-category="'+k+'" data-id="'+escape(x.id)+'">削除</button></div></div>';
 h+='<div class="actions"><button data-ca="expense-new" data-category="'+k+'">＋ 項目追加</button></div><div class="tk-head"><span>小計</span><strong class="tk-amount">'+uiResultText(caYen((k==='site'?e.siteCost:k==='subcontract'?e.subcontractCost:e.legacyCost).amount))+'</strong></div>';
 return h+'</section>';
}
function caLength(e,home=false){
 const src=e.source,mode=src.mode==='manual'?'単独計算':'数量連携';
 const piecesOnly=src.lines.length>0&&src.complete&&src.lines.every(l=>l.unit!=='m');
 const empty=src.complete&&!src.lines.length;
 const length=piecesOnly?'延長対象なし':empty||e.length.status==='ok'?fmt(empty?0:e.length.value,6)+' <span class="unit">m</span>':'未算出';
 return '<div class="muted ca-mode-label">'+mode+'</div><div class="muted">総施工延長'+(!src.complete?'（暫定）':'')+'</div>'+
  '<div class="value result"'+(home?' id="length"':'')+'>'+length+'</div>';
}
function caProfitLabel(e){
 return e.estimate.partial||e.estimate.reference||!e.features.primer||e.primerCost.amount.status!=='ok'?'概算利益':'予定利益';
}
// Only annotate evaluated results. No tax conversion, new prices or implicit edits.
function caBasisName(b){return b==='inclusive'?'税込':b==='exclusive'?'税抜':'区分未指定';}
function caCheckButton(check,label=check.text,inline=false){
 const {target,field,id,category}=check;
 return '<button type="button" class="'+(inline?'ca-why':'ca-check')+'" data-check="'+target+'" data-field="'+escape(field??'')+'"'+
  (id!=null?' data-id="'+escape(id)+'"':'')+(category?' data-category="'+escape(category)+'"':'')+
  (inline?' aria-label="'+escape(label+'、'+check.text)+'"':'')+'>'+escape(label)+'</button>';
}
function caCheckList(list){
 if(!list.length)return '';
 const buttons=items=>'<div class="ca-checks">'+items.map(x=>caCheckButton(x)).join('')+'</div>';
 return list.length<=3?buttons(list):buttons(list.slice(0,2))+
  '<details class="out-options"><summary>ほかの確認項目（'+(list.length-2)+'件）</summary>'+buttons(list.slice(2))+'</details>';
}
function caQuantityChecks(p,e){
 if(e.source.mode==='manual')return e.rows.filter(l=>l.quantity==null).map(l=>({
  text:l.name+'の施工数量が未設定です',target:'manual',field:'ca-quantity',id:l.sourceIds[0]
 }));
 return tkQuantityChecks(p,e.source.takeoff);
}
function tkQuantityChecks(p,a){
 return (a?.issues??[]).map(x=>{
  const c=p.counters.find(c=>c.id===x.counterId);
  return {text:(c?.itemName??'項目')+'の寸法・数量を確認してください',target:'takeoff',field:x.fields[0],id:x.counterId};
 });
}
function caReview(p,e){
 const cost=[],sales=[],notes=[],priced=[],issues=e.issues,v=e.estimate;
 const manual=e.source.mode==='manual';
 function add(text,target,field,id,category){
  cost.push({text,target,field,id,category});
 }
 function price(label,basis,amount,target,id,category){
  if(amount.status!=='ok')return;
  const check={target,id,category,field:'ca-basis'};
  if(basis==='unspecified')cost.push({...check,text:label+'の税込・税抜が未指定です'});
  else priced.push({...check,label,basis});
 }
 if(issues.relevantStale.length)add('変更・削除した項目の個別設定が残っています','stale');
 cost.push(...caQuantityChecks(p,e));
 for(const l of e.rows){
  const {key,name,settings,sourceIds}=l,over=p.calc.overrides.find(o=>o.aggregateKey===key)?.settings;
  if(issues.conflictingQuantity.includes(key))add(name+'の使用量と除外が同時に指定されています','row','ca-ml-unit',key);
  if(issues.omittedQuantity.includes(key))add(name+'：個別使用量未設定','row','ca-ml-unit',key);
  if(issues.missingSeal.includes(key)||(settings.material?.capacityMl===null&&!issues.excludedQuantity.includes(key)&&!issues.omittedQuantity.includes(key)&&!issues.conflictingQuantity.includes(key))){
   const individual=over?.material!==undefined||l.materialSpec?.type!=null;
   add(individual?name+'の材料容量が未設定です':'共通材料の容量が未設定です',individual?'row':'common','ca-cap',individual?key:null);
  }
  if(l.unit!=='m')continue;
  if(l.widthMm==null){
   const text=name+'：幅未確定分は含みません。';
   if(manual)add(text,'manual','ca-width',sourceIds[0]);
   else for(const id of sourceIds){
    const c=p.counters.find(x=>x.id===id),group=p.groups.find(g=>g.id===c?.groupId);
    add((group?group.name+' / ':'')+text,'takeoff','widthMm',id);
   }
  }
  if(settings.depthMm==null){
   if(manual)add(name+'の目地深さが未設定です','manual','ca-depth',sourceIds[0]);
   else if(over?.depthMm!==undefined)add(name+'の目地深さが未設定です','row','ca-depth',key);
   else add('共通の目地深さが未設定です','common','ca-depth');
  }
 }
 for(const x of e.materialPools){
  const label=e.materialPools.length===1?'シーリング材':caPoolName(e,x);
  const amount=x.known?.cost??x.cost;
  if(x.cost.fields?.includes('priceConflict'))add(label+'の仕入条件が一致しません','price','ca-price',x.poolId);
  else if(x.purchasePrice==null)add(label+'の仕入単価が未設定です','price','ca-price',x.poolId);
  else if(amount.status==='invalid')add(label+'の仕入単価を確認してください','price','ca-price',x.poolId);
  price(label,x.basis,amount,'price',x.poolId);
 }
 for(const x of e.primerPools){
  const label=e.primerPools.length===1?'プライマー':x.name;
  if(x.cost.status!=='ok'){
   const field=x.cost.fields?.[0];
   if(field==='unitPrice')add('プライマー費用未算出。仕入単価が未設定です','primer','ca-pr-price');
   else if(field==='capacityMl')add('プライマー費用未算出。容量が未設定です','primer','ca-pr-cap');
   else if(field!=='depthMm'&&field!=='lengthM')add('プライマー費用未算出。設定を確認してください','primer','ca-pr-price');
  }
  price(label,x.basis,x.cost,'primer');
 }
 for(const l of e.rows)if(issues.missingPrimer.includes(l.key))add(l.name+'の個別設定でプライマーが未設定です','legacy-primer',null,l.key);
 const extras=index_js_1.calcCostLines(p);
 for(const [k,label] of [['site','副資材・現場経費'],['subcontract','外注費'],['construction','旧版の費用']]){
  if(!e.features[k])continue;
  const lines=extras.filter(x=>x.category===k);
  if(!lines.length)add(label+'の項目がありません','expense','ca-cost-name',null,k);
  for(const x of lines){
   const name=label+' / '+x.name,amount=index_js_1.costLineAmount(x).amount;
   if(x.quantity==null)add(name+'の数量が未設定です','expense','ca-cost-qty',x.id,k);
   else if(x.unitPrice==null||amount.status!=='ok')add(name+'の単価を確認してください','expense','ca-cost-price',x.id,k);
   price(name,x.priceBasis,amount,'expense',x.id,k);
  }
 }
 const mixed=new Set(priced.map(x=>x.basis)).size>1;
 const mismatch=v.revenue.amount.status==='ok'&&v.costs.amount.status==='ok'&&v.revenue.basis!==v.costs.basis;
 if(mixed||mismatch){
  const list=mixed?cost:sales;
  for(const x of priced)list.push({...x,text:x.label+'（'+caBasisName(x.basis)+'）'});
  if(mismatch)sales.unshift({text:'施工単価（'+caBasisName(v.revenue.basis)+'）',target:'sales',field:'ca-sales-basis'});
 }
 const coverage=e.sales.issues.some(x=>/^(stale|unassigned|mixed|duplicate)/.test(x));
 if(coverage)sales.push({text:'数量が変更されています。施工単価を確認してください。',target:'sales'});
 else{
  if(v.revenue.amount.fields?.includes('commonPriceBasis'))sales.push({text:'施工単価の税込・税抜を確認してください',target:'sales',field:'ca-sales-basis'});
  e.sales.lines.forEach((l,i)=>{
   if(l.unitPrice==null)sales.push({text:l.name+'の施工単価が未設定です',target:'sales',field:'ca-sale-'+i});
  });
 }
 const pricing=!e.sales.lines.length&&e.source.lines.length?{text:'施工単価を設定すると売上を計算できます。',target:'sales',field:'ca-sale-0'}:null;
 if(pricing)notes.push(pricing.text);
 if(v.revenue.partial)notes.push('未設定の施工金額は含みません。');
 if(issues.excludedQuantity.length)notes.push('個数の材料費は対象外：'+e.rows.filter(l=>issues.excludedQuantity.includes(l.key)).map(l=>l.name).join('、'));
 if(!e.features.primer)notes.push('プライマーは計算対象外（任意）。');
 else if(!e.primerPools.length&&!issues.missingPrimer.length)notes.push('プライマーは延長対象なし。');
 if(v.reference)notes.push('プライマー費用は参考値による概算です。');
 else if(e.primerPools.some(x=>x.reference))notes.push('プライマーの必要缶数は参考値に基づきます。');
 if(v.costs.partial)notes.push('未算出の費用は含みません。');
 const unique=list=>[...new Map(list.map(x=>[JSON.stringify(x),x])).values()];
 return {cost:unique(cost),sales:unique(sales),notes,mixed,mismatch,pricing};
}
function caScope(review,where){
 const {notes,cost,sales,mixed,mismatch}=review;
 const hints=[...notes];
 if(mismatch)hints.push('売上と費用の税込・税抜が異なります。');
 if(mixed&&where!=='sales')hints.push('費用に税込と税抜が混在しています。');
 const checks=where==='sales'?sales:[...cost,...sales];
 if(!where)hints.push(...checks.map(x=>x.text));
 const info=hints.length?'<p class="note">'+hints.map(escape).join('<br>')+'</p>':'';
 return info+(where?caCheckList(checks):'');
}
function caGuidedResult(r,check,reason=''){
 return r.status!=='ok'&&check?caCheckButton(check,caYen(r)+reason,true):uiResultText(caYen(r));
}
function caHome(p,e){
 if(!e)return '<p class="warning">計算条件を確認してください。</p>';
 const review=caReview(p,e);
 return '<div class="stats"><div>'+caLength(e,true)+'</div><div><div class="muted">現場'+caProfitLabel(e)+'</div>'+
  '<div class="value result" id="profit">'+caGuidedResult(e.estimate.profit,review.cost[0]??review.sales[0]??review.pricing)+'</div></div></div>'+caScope(review,'home');
}
function caProfitRows(e,review,where){
 const v=e.estimate,rev=v.revenue,base=v.costs;
 const basis=rev.basis==='exclusive'?'（税抜）':rev.basis==='inclusive'?'（税込）':'';
 const label=caProfitLabel(e);
 return rows([[(rev.partial?'入力済み売上':'売上')+basis,caYen(rev.amount)],[base.partial?'入力済み費用':v.reference?'概算費用':'予定費用',caYen(base.amount)]])+
 '<div class="tk-card-result"><span class="muted">'+label+'</span><strong class="tk-amount">'+caGuidedResult(v.profit,where&&(review.sales[0]??review.cost[0]??review.pricing))+'</strong></div>'+
 rows([[label==='概算利益'?'概算利益率':'利益率',v.margin.status==='ok'?fmt(v.margin.value,1)+'%':result(v.margin)]])+caScope(review,where);
}
function caSalesSummary(e,review){
 const v=e.estimate,has=e.source.lines.length||e.sales.lines.length;
 return '<section id="ca-sales-summary" class="panel ca-material-summary"><h2>売上・利益</h2>'+caProfitRows(e,review,'sales')+
 (v.revenue.amount.status==='ok'&&v.costs.amount.status!=='ok'?'<p class="note">算出可能な費用を設定すると利益を表示します。</p>':'')+
 '<p class="muted">利益は入力した費用を差し引いた概算です。</p><div class="actions"><button class="primary" data-ca="sales-edit" '+(has?'':'disabled')+'>施工単価を設定</button></div></section>';
}
function caSalesEditor(p,err,save,cancel){
 const draft=index_js_1.prepareSalesPlan(p),plan=draft.plan,calc=index_js_1.evaluateSales(draft.source,plan);
 const same=plan.lines.length&&plan.lines.every(x=>x.priceBasis===plan.lines[0].priceBasis),basis=same?plan.lines[0].priceBasis:'keep';
 const opts=[['keep','変更しない'],['exclusive','税抜'],['inclusive','税込'],['unspecified','未指定']];
 let fields='<label>金額<select name="ca-sales-basis">'+opts.map(([v,n])=>'<option value="'+v+'" '+(v===basis?'selected':'')+'>'+n+'</option>').join('')+'</select>'+caBasisHelp+'</label>';
 const meters=calc.lines.filter(l=>l.unit==='m').length;
 if(meters>1)fields+='<div class="ca-sales-batch">'+tkInput('一括単価（円/m）','ca-sales-batch','',caNum+' aria-describedby="ca-batch-note" autocomplete="off"')+
  '<button type="button" data-ca="sales-batch" aria-describedby="ca-batch-note">m明細'+meters+'件に適用</button>'+
  '<p id="ca-batch-note" class="note" role="status" hidden></p><button type="button" data-ca="sales-clear" hidden>一括入力を取り消す</button></div>';
 if(draft.changed)fields+='<p class="note warning">数量の変更を反映します。追加・参照先が変わった明細の単価は再設定してください。</p>';
 if(!draft.source.complete)fields+='<p class="note warning">未確定の数量があります。</p>';
 for(const [i,l] of calc.lines.entries()){
  const raw=plan.lines[i],unit=l.unit??'式';
  const spec=raw.sourceKeys.length===1?draft.source.lines.find(x=>x.key===raw.sourceKeys[0]):null;
  const joint=spec?.unit==='m'&&spec.widthMm!=null?fmt(spec.widthMm,6)+(spec.depthMm!=null?' × '+fmt(spec.depthMm,6):'')+' mm / ':'';
  const saved=raw.unitPrice==null?'単価未設定':'保存済み：'+caPriceLabel(raw.unitPrice,raw.priceBasis,20);
  fields+='<div class="ca-sales-line"><div class="tk-head"><strong>'+escape(l.name)+'</strong><strong>'+escape(caResult(l.quantity,' '+unit))+'</strong></div><p class="muted">'+escape(joint+saved)+'</p>'+tkInput('施工単価（円/'+escape(unit)+'）','ca-sale-'+i,raw.unitPrice,caNum+(unit==='m'?' data-sales-meter="true"':''))+'</div>';
 }
 const preview=index_js_1.setSalesPlan(p,plan),e=index_js_1.evaluateProject(preview).value;
 return '<section class="panel"><h3>施工単価を設定</h3><form class="form ca-form" id="ca-sales-form">'+fields+'<div data-sales-preview class="ca-sales-preview">'+caProfitRows(e,caReview(preview,e))+'</div>'+err+'<div class="actions">'+cancel+save+'</div></form></section>';
}
// The batch field is a pending instruction, never a fallback for individual prices.
function caBatchPending(f){
 const input=f.elements.namedItem('ca-sales-batch');
 if(!input)return false;
 const note=f.querySelector('#ca-batch-note'),pending=input.value!==''||input.validity.badInput;
 note.hidden=f.querySelector('[data-ca=sales-clear]').hidden=!pending;
 if(!pending)return false;
 const prices=[...f.querySelectorAll('[data-sales-meter]')].filter(el=>el.value!==''&&el.valueAsNumber!==input.valueAsNumber);
 const examples=prices.slice(0,3).map(el=>el.closest('.ca-sales-line').querySelector('strong').textContent+' '+el.value+'円');
 note.textContent=input.validity.valid?'未適用です。'+(prices.length?'入力済みの'+prices.length+'件（'+examples.join('、')+(prices.length>3?' ほか':'')+'）も'+input.value+'円に変わります。':'')+
  '適用するか、一括入力を取り消してください。':'0以上の単価を入力してください。';
 return true;
}
function caBatch(f,apply){
 const input=f.elements.namedItem('ca-sales-batch');
 if(!input)return;
 if(apply){
  if(!input.reportValidity())return;
  if(input.value===''){caPointTo(input);return;}
  for(const el of f.querySelectorAll('[data-sales-meter]'))el.value=input.value;
  caDirty=true;
 }
 input.value='';
 caBatchPending(f);
 caPreview(f);
}
function caSalesSave(p,f){
 const draft=index_js_1.prepareSalesPlan(p),basis=caV(f,'ca-sales-basis');
 if(!['keep','exclusive','inclusive','unspecified'].includes(basis))throw Error('金額の区分を確認してください。');
 const plan={...draft.plan,lines:draft.plan.lines.map((l,i)=>({...l,unitPrice:caN(caV(f,'ca-sale-'+i),'施工単価'),priceBasis:basis==='keep'?l.priceBasis:basis}))};
 return index_js_1.setSalesPlan(p,plan);
}
function caPrimerPreview(e){
 if(!e)return '';
 const pools=e.primerPools;
 if(!pools.length)return '<p class="muted">施工延長または必要缶数を設定してください。</p>';
 return pools.map(x=>rows([[x.reference?'必要缶数（概算）':'必要缶数',caResult(x.packages,' 缶')],['プライマー費用',caYen(x.cost)]])).join('')+(pools.some(x=>x.reference)?'<p class="muted">メーカー参考値による概算</p>':'');
}
function caCosts(p,e,review){
 const pr=index_js_1.calcDefaults(p).primer,enabled=e.features.primer;
 let h='<section class="panel"><label class="ca-switch">プライマー<input type="checkbox" role="switch" data-ca-feature="primer" '+(enabled?'checked':'')+'></label>';
 if(enabled){
  for(const x of e.primerPools)h+='<div class="ca-pool"><div class="tk-head"><strong>'+escape((x.name==='プライマー'?'必要缶数':x.name)+(x.reference?'（概算）':''))+'</strong><strong class="tk-amount">'+uiResultText(caResult(x.packages,' 缶'))+'</strong></div>'+rows([['費用',caYen(x.cost)]])+'</div>';
  h+='<div class="actions"><button data-ca="primer-edit">プライマー設定</button></div>'+rows([[e.estimate.reference?'小計（概算）':'小計',caYen(e.primerCost.amount)]]);
 }else if(pr)h+='<p class="muted">計算対象外</p>';
 h+='</section>'+caExpenseSection(p,e,'site','副資材・現場経費')+caExpenseSection(p,e,'subcontract','外注費');
 if(e.features.construction||index_js_1.calcCostLines(p).some(x=>x.category==='construction'))h+=caExpenseSection(p,e,'construction','旧版の費用');
 const {costs:cost,material}=e.estimate;
 const basis=cost.basis==='inclusive'?'税込':cost.basis==='exclusive'?'税抜':'';
 const items=[];
 function item(label,total,lines){
  // A missing price basis may block even one item's subtotal. Keep its known price visible.
  if(total.amount.status!=='ok'&&lines.length&&lines.some(l=>l.amount.status==='ok')){
   for(const line of lines)items.push([line.label+'（'+caBasisName(line.basis)+'）',caYen(line.amount)]);
  }else items.push([label,caYen(total.amount)]);
 }
 const seal=material.partial?'シーリング材（算出分）':'シーリング材';
 item(seal,material,e.materialPools.map(x=>({label:e.materialPools.length===1?seal:caPoolName(e,x),amount:x.known?.cost??x.cost,basis:x.basis})));
 if(enabled){
  const label=e.estimate.reference?'プライマー（概算）':'プライマー';
  item(label,e.primerCost,e.primerPools.map(x=>({label:e.primerPools.length===1?label:x.name,amount:x.cost,basis:x.basis})));
 }
 for(const [k,label,total] of [['site','副資材・現場経費',e.siteCost],['subcontract','外注費',e.subcontractCost],['construction','旧版の費用',e.legacyCost]]){
  if(e.features[k])item(label,total,index_js_1.calcCostLines(p).filter(x=>x.category===k).map(x=>({label:x.name,...index_js_1.costLineAmount(x)})));
 }
 const caption=cost.partial?'入力済み費用':e.estimate.reference?'概算合計':'合計';
 const reason=review.mixed?review.cost.find(x=>x.basis):review.cost[0];
 const total=caGuidedResult(cost.amount,reason,review.mixed?'（税込と税抜が混在）':'');
 h+='<section id="ca-cost-summary" class="panel ca-material-summary"><h2>予定費用</h2>'+rows(items)+
  '<div class="tk-card-result"><span class="muted">'+caption+(basis?'（'+basis+'）':'')+'</span><strong class="tk-amount">'+total+'</strong></div>'+
  (cost.partial?'<p class="note">未算出の費用は含みません。</p>':'')+
  caCheckList(review.cost)+'</section>';
 return h;
}
function caCostEditor(p,e,err,save,cancel){
 const ed=caEditor;let fields='',title='',id='';
 if(ed.kind==='price'){
  const pool=e?.materialPools.find(x=>x.poolId===ed.id);if(!pool)return '';
  const m=e.rows.find(l=>l.settings.material?.id===pool.productId&&l.settings.material?.color===pool.color&&l.settings.material?.capacityMl===pool.capacityMl)?.settings.material;
  title=caMaterialLabel(m??{name:'材料未指定',capacityMl:pool.capacityMl,color:pool.color});id='ca-price-form';
  fields=tkInput('仕入単価（円 / '+pool.packageUnit+'）','ca-price',pool.purchasePrice,caNum)+caBasisField(pool.basis);
 }else if(ed.kind==='primer'){
  const pr=index_js_1.calcDefaults(p).primer??index_js_1.defaultPrimer(p);title='プライマー設定';id='ca-primer-form';
  const manual=pr.manualPackages!=null;
  fields='<div class="ca-seg two" role="group" aria-label="計算方法">'+[['auto','自動計算'],['manual','缶数指定']].map(([v,n])=>'<label><input type="radio" name="ca-pr-mode" value="'+v+'" '+((v==='manual')===manual?'checked':'')+'>'+n+'</label>').join('')+'</div>'+
  '<div data-pr-manual '+(manual?'':'hidden')+'>'+tkInput('必要缶数','ca-pr-count',pr.manualPackages,'type="number" inputmode="numeric" min="0" step="1"')+'</div>'+
  '<div class="tk-fields">'+tkInput('容量（ml）','ca-pr-cap',pr.capacityMl,caNum)+tkInput('仕入単価（円/缶）','ca-pr-price',pr.purchasePrice,caNum)+'</div>'+caBasisField(pr.priceBasis)+
  '<details class="out-options"><summary>詳細設定</summary>'+tkInput('品目名','ca-pr-name',pr.name,'placeholder="プライマー" maxlength="120"')+tkInput('使用量（ml/m²・任意）','ca-pr-rate',pr.rateMlPerM2,caNum)+(pr.massRateGPerM2!=null?'<p class="muted">登録済みの重量基準を使用。容量基準を入力すると上書きします。</p>':'')+tkInput('ロス率（%）','ca-pr-loss',pr.lossPercent??0,caNum)+'<p class="muted">使用量未設定時はメーカーの参考値（ロス20%込み）で概算します。参考値のロス率は追加分です。</p></details>'+
  '<div class="ca-sales-preview" data-pr-preview>'+caPrimerPreview(e)+'</div>';
 }else if(ed.kind==='expense'){
  const x=index_js_1.calcCostLines(p).find(v=>v.id===ed.id)??{},sub=ed.category==='subcontract';title=sub?'外注費':ed.category==='site'?'副資材・現場経費':'旧版の費用';id='ca-expense-form';
  const billing=x.billingMode??'labor',unit=billing==='labor'?'人工':'m';
  fields=tkInput('品目名','ca-cost-name',x.name,'required maxlength="120" placeholder="'+(sub?'応援・撤去外注':'マスキング・交通費')+'"');
  if(sub){
   fields+='<div class="ca-seg two" role="group" aria-label="外注費の計算方式">'+[['labor','人工'],['length','メーター']].map(([v,n])=>'<label><input type="radio" name="ca-billing" value="'+v+'" '+(billing===v?'checked':'')+'>'+n+'</label>').join('')+'</div><div class="tk-fields"><label><span data-ca-qty-label>数量（'+unit+'）</span><input name="ca-cost-qty" '+caNum+' value="'+escape(x.quantity??'')+'"></label><label><span data-ca-price-label>単価（円/'+unit+'）</span><input name="ca-cost-price" '+caNum+' value="'+escape(x.unitPrice??'')+'"></label></div>';
  }else fields+='<div class="tk-fields">'+tkInput('数量','ca-cost-qty',x.quantity??(ed.id?null:1),caNum)+tkInput('単位','ca-cost-unit',x.unit??'式','maxlength="20"')+'</div>'+tkInput('単価（円）','ca-cost-price',x.unitPrice,caNum);
  fields+=caBasisField(x.priceBasis);
  if(ed.category==='construction')fields+='<p class="muted">旧版の費用はそのまま保存しています。</p>';
 }else return '';
 return '<section class="panel"><h3>'+escape(title)+'</h3><form class="form ca-form" id="'+id+'">'+fields+err+'<div class="actions">'+cancel+save+'</div></form></section>';
}
main.addEventListener('change',e=>{
 const t=e.target,k=t.dataset?.caFeature;if(!k||view!=='calc'||busy||!['primer','construction','site','subcontract'].includes(k))return;
 const val=t.checked;if(!tkDiscard()){t.checked=!val;return;}
 operation(async()=>tkSave(p=>{caCostSet(p,k,val);}));
});

function caPoolName(e,x){
 const m=e.rows.find(l=>l.settings.material?.id===x.productId&&l.settings.material?.color===x.color&&l.settings.material?.capacityMl===x.capacityMl)?.settings.material;
 return caMaterialLabel(m??{capacityMl:x.capacityMl,color:x.color,name:'材料未指定'});
}
function caResults(p,e){
 if(!e)return '<section class="panel"><p class="warning">計算結果を取得できません。</p></section>';
 const src=e.source,ls=e.rows,manual=src.mode==='manual',review=caReview(p,e);
 let h='<div class="ca-list-title"><h3>施工一覧</h3><span class="muted">'+ls.length+' 項目</span></div>';
 if(ls.length)h+='<div class="ca-list">';
 else h+='<section class="panel empty"><p>施工一覧がありません。</p></section>';
 for(const l of ls){
  const m=l.settings.material,z=l.sealant,joint=l.unit==='m'?(l.widthMm==null?'—':fmt(l.widthMm,6))+' × '+(l.settings.depthMm==null?'—':fmt(l.settings.depthMm,6))+' mm':'数量方式';
  h+='<details class="ca-line" data-ca-card="'+escape(l.key)+'" data-ca-expand="'+escape(caExpandKey(p,l.key))+'" '+(caExpanded.has(caExpandKey(p,l.key))?'open':'')+'><summary><span class="ca-line-name"><strong>'+escape(l.name)+'</strong><small>'+escape(joint)+'</small><small>'+escape(caMaterialLabel(m))+'</small></span><strong class="ca-line-qty">'+escape(l.quantity==null?'未入力':fmt(l.quantity,6)+' '+l.unit)+'</strong><span class="ca-chevron" aria-hidden="true">⌄</span></summary><div class="ca-line-body">'+(e.issues.missingPrimer.includes(l.key)?'<p class="note warning">旧データの個別設定でプライマーが未設定です。共通設定は適用されません。</p>':'')+'<p class="muted">'+escape(m?'ロス率 '+fmt(m.lossPercent??0)+'%':'材料未設定')+'</p>'+(z?rows([['施工可能延長',caResult(z.metersPerPackageWithLoss,' m / '+caUnit(m))],['項目の必要数量（参考）',caResult(z.packages,' '+caUnit(m))]]):'')+'<div class="actions tk-small">'+(manual?'<button data-ca="manual-edit" data-id="'+escape(l.sourceIds[0])+'">寸法・数量</button><button data-ca="manual-delete" data-id="'+escape(l.sourceIds[0])+'">削除</button>':'')+'<button data-ca="row-edit" data-id="'+escape(l.key)+'">材料条件</button></div></div></details>';
 }
 if(ls.length)h+='</div>';
 h+='<section class="panel ca-material-summary"><h2>必要材料数量</h2>';
 for(const x of e.materialPools){
  const label=caPoolName(e,x);
  const part=x.known??x;
  h+='<div class="ca-pool">'+(x.known?'<p class="note warning">算出可能な明細のみ（概算）</p>':'')+'<div class="tk-head"><strong>'+escape(label)+'</strong><strong class="tk-amount">'+uiResultText(caResult(part.packages,' '+x.packageUnit))+'</strong></div>'+rows([['必要量',caResult(part.volumeMl,' ml')]])+(x.packages.status!=='ok'&&x.capacityMl==null?'<p class="muted">容量未設定</p>':'')+'<p class="muted">'+escape(caPriceLabel(x.purchasePrice,x.basis))+'</p><div class="tk-head"><strong>'+uiResultText(caYen(part.cost))+'</strong><button data-ca="price-edit" data-id="'+escape(x.poolId)+'">仕入単価</button></div></div>';
 }
 if(!e.materialPools.length)h+='<p class="muted">'+(ls.length&&ls.every(l=>e.issues.excludedQuantity.includes(l.key))?'計算対象外':'材料未設定')+'</p>';
 const missing=review.cost.find(x=>['common','row','manual','takeoff'].includes(x.target));
 if(missing)h+=caCheckButton(missing);
 if(e.issues.relevantStale.length)h+='<div class="ca-pool" id="ca-stale" tabindex="-1"><p class="note warning">削除・変更された項目の個別設定が '+e.issues.relevantStale.length+' 件残っています。</p><div class="actions"><button data-ca="discard-stale">不要な個別設定を解除</button></div></div>';
 return h+'</section>'+caCosts(p,e,review)+caSalesSummary(e,review);
}
function caSummary(p,e){
 if(!e)return '';
 const src=e.source,manual=src.mode==='manual';
 let html='<section class="panel">'+caLength(e);
 if(!manual){
  const groups=[{id:null,name:'未分類'},...p.groups].filter(g=>p.counters.some(c=>c.groupId===g.id));
  if(groups.length)html+=caSwitch('ca-groups','グループ別延長を表示',caGroupsOpen)+'<div data-ca-groups '+(caGroupsOpen?'':'hidden')+'>'+groups.map(g=>{
   const a=index_js_1.aggregateProject(p.project,p.groups,p.counters.filter(c=>c.groupId===g.id));
   return rows([[g.name,a.status==='ok'?fmt(a.value.totalLengthM,6)+' m'+(!a.value.complete?'（暫定）':''):'未算出']]);
  }).join('')+'</div>';
 }
 return html+(!src.complete?caCheckList(caQuantityChecks(p,e)):'')+'</section>';
}
main.addEventListener('change',e=>{
 const t=e.target;
 if(t.name==='ca-common-open'){caCommonOpen=t.checked;const x=$('ca-common');if(x)x.hidden=!t.checked;}
 if(t.name==='ca-groups'){caGroupsOpen=t.checked;const x=main.querySelector('[data-ca-groups]');if(x)x.hidden=!t.checked;}
});
function caScrollEditor(){main.querySelector('.ca-sheet')?.focus({preventScroll:true});}
function caReturnCard(editor){if(!editor)return;
 if(editor.review&&['price','primer','expense'].includes(editor.kind)){
  $('ca-cost-summary')?.scrollIntoView({block:'center'});
  return;
 }
 if(editor.kind==='sales'){const el=$('ca-sales-summary');el?.scrollIntoView({block:'nearest',behavior:'auto'});el?.querySelector('button')?.focus({preventScroll:true});return;}const key=editor.kind==='row'?editor.id:editor.id?index_js_1.manualKey(editor.id):null;if(key){const el=[...main.querySelectorAll('[data-ca-card]')].find(x=>x.dataset.caCard===key);if(el){const r=el.getBoundingClientRect();if(r.top<0||r.top>window.innerHeight-80)el.scrollIntoView({block:'start',behavior:'auto'});el.querySelector('summary')?.focus({preventScroll:true});}}}
main.addEventListener('toggle',e=>{
 const el=e.target;if(!el.matches?.('details[data-ca-expand]')||!el.isConnected)return;
 if(el.open)caExpanded.add(el.dataset.caExpand);else caExpanded.delete(el.dataset.caExpand);
},true);
document.addEventListener('keydown',e=>{
 if(view!=='calc'||!caEditor||busy)return;
 const dialog=main.querySelector('.ca-sheet');if(!dialog)return;
 if(e.key==='Escape'){e.preventDefault();caClick({ca:'cancel'});return;}
 if(e.key!=='Tab')return;
 const focusable=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(x=>!x.closest('[hidden]')&&x.getClientRects().length);
 if(!focusable.length){e.preventDefault();dialog.focus();return;}
 const first=focusable[0],last=focusable.at(-1);
 if(!dialog.contains(document.activeElement)||document.activeElement===dialog||(e.shiftKey&&document.activeElement===first)||(!e.shiftKey&&document.activeElement===last)){e.preventDefault();(e.shiftKey?last:first).focus();}
});
function caScreen(p,e){
 const top='<div class="section-head"><h2>材料・費用</h2><span class="mono">CALC</span></div>';
 if(!p)return top+'<section class="panel empty"><p>先に現場を作成してください。</p><button class="primary" data-action="create">＋ 新規現場</button></section>';
 const manual=p.calc.mode==='manual',err='<div data-ca-error class="ca-form-error" hidden></div>',save='<button class="primary" type="submit">保存</button>',cancel='<button type="button" data-ca="cancel">キャンセル</button>';
 const defaults=index_js_1.calcDefaults(p);
 const commonSummary=defaults.material?caMaterialLabel(defaults.material)+' / ロス '+fmt(defaults.material.lossPercent??0)+'%':'材料未設定';
 let form='<section class="panel">'+caSwitch('ca-common-open','共通材料条件',caCommonOpen)+'<p class="muted">'+escape(commonSummary)+'</p><form id="ca-common" class="form ca-form" '+(caCommonOpen?'':'hidden')+'>'+tkInput('共通目地深さ（mm）','ca-depth',defaults.depthMm,caNum)+caFields(defaults.material)+''+err+'<div class="actions">'+save+'</div></form></section>';
 if(caEditor?.kind==='sales')form=caSalesEditor(p,err,save,cancel);
 else if(caEditor&&['price','primer','expense'].includes(caEditor.kind))form=caCostEditor(p,e,err,save,cancel);
 else if(caEditor?.kind==='manual'){
  const l=p.calc.manualLines.find(x=>x.id===caEditor.id)??{};
  form='<section class="panel"><h3>'+(caEditor.id?'単独明細を編集':'単独明細を追加')+'</h3><form id="ca-manual" class="form ca-form">'+tkInput('品目名','ca-name',l.itemName,'maxlength="120" placeholder="品目名"')+'<div class="tk-fields">'+tkInput('目地幅（mm）','ca-width',l.widthMm,caNum)+tkInput('目地深さ（mm）','ca-depth',l.depthMm,caNum)+tkInput('施工数量','ca-quantity',l.quantity,caNum)+tkInput('単位','ca-unit',l.unit??'m','maxlength="20"')+'</div>'+err+'<div class="actions">'+cancel+save+'</div></form></section>';
 }else if(caEditor?.kind==='row'){
  const l=e?.rows.find(x=>x.key===caEditor.id);
  if(l)form='<section class="panel"><h3>'+escape(l.name)+' / 個別材料条件</h3><form id="ca-row" class="form ca-form">'+tkInput('目地深さ（mm）'+(l.depthMm!=null?'・数量拾い':''),'ca-depth',l.settings.depthMm,caNum+(l.depthMm!=null?' disabled':''))+caFields(l.settings.material,caLocks(l))+(l.unit!=='m'?tkInput('1 '+escape(l.unit)+' あたり使用量（ml・任意）','ca-ml-unit',l.settings.mlPerUnit,caNum)+caSwitch('ca-exclude','個数の材料費を除外',l.settings.quantityCostExcluded??(l.settings.mlPerUnit==null))+'<p class="muted">使用量を指定するときは除外を解除してください。解除後の空欄は未算出、0 ml は指定扱いです。</p>':'')+err+'<div class="actions">'+cancel+'<button type="button" data-ca="reset" data-id="'+escape(l.key)+'">共通に戻す</button>'+save+'</div></form></section>';
 }
 return top+'<section class="panel"><h3>'+escape(p.project.name)+'</h3><div class="ca-seg two" style="margin-top:12px"><button data-ca="mode" data-mode="linked" aria-pressed="'+(!manual)+'">数量連携</button><button data-ca="mode" data-mode="manual" aria-pressed="'+manual+'">単独計算</button></div>'+(manual?'<button class="primary" data-ca="manual-new">＋ 項目追加</button>':'')+'</section><div id="ca-summary">'+caSummary(p,e)+'</div>'+(caEditor?'<div class="ca-sheet-overlay"><section class="ca-sheet" role="dialog" aria-modal="true" aria-label="施工一覧の編集" tabindex="-1"><div class="ca-sheet-grip" aria-hidden="true"></div>'+form+'</section></div>':form)+'<div class="ca-results" id="ca-results">'+caResults(p,e)+'</div><div class="actions"><button data-view="home">ホームに戻る</button></div>';
}
function caError(f,e){const b=f.querySelector('[data-ca-error]');if(b){b.textContent=e?.message??String(e);b.hidden=false;}}
function caDraft(f,preview=true){
 const p=structuredClone(current().current);
 if(f.id==='ca-sales-form'&&caEditor?.kind==='sales')return caSalesSave(p,f);
 if(f.id==='ca-price-form'&&caEditor?.kind==='price')return caPoolPrice(p,caEditor.id,f);
 if(f.id==='ca-primer-form'&&caEditor?.kind==='primer')return caPrimer(p,f);
 if(f.id==='ca-expense-form'&&caEditor?.kind==='expense')return caExpense(p,caEditor.category,caEditor.id,f,preview?'preview-cost-'+p.project.id:makeId());
 if(f.id==='ca-common')return caCommon(p,f);
 if(f.id==='ca-row'&&caEditor?.kind==='row')return caRow(p,caEditor.id,f);
 if(f.id==='ca-manual'&&caEditor?.kind==='manual')return caManual(p,caEditor.id,f,preview?'preview-'+p.project.id:makeId());
 throw Error('編集状態が不正です。');
}
function caPreview(f){
 try{const p=caDraft(f),r=index_js_1.evaluateProject(p);if(r.status!=='ok')throw Error('計算条件を確認してください。');const el=$('ca-results');$('ca-summary').innerHTML=caSummary(p,r.value);$('ca-summary').querySelectorAll('button[data-check]').forEach(b=>b.disabled=true);el.innerHTML='<p class="note warning">未保存のプレビュー</p>'+caResults(p,r.value);el.querySelectorAll('button,input,select').forEach(b=>b.disabled=true);f.querySelector('[data-ca-error]').hidden=true;const live=f.querySelector('[data-sales-preview]');if(live)live.innerHTML=caProfitRows(r.value,caReview(p,r.value));const primer=f.querySelector('[data-pr-preview]');if(primer)primer.innerHTML=caPrimerPreview(r.value);}
 catch(e){const primer=f.querySelector('[data-pr-preview]');if(primer)primer.innerHTML='<p class="warning">入力を確認してください。</p>';const live=f.querySelector('[data-sales-preview]');if(live)live.innerHTML='<p class="warning">入力を確認してください。</p>';caError(f,e);$('ca-summary').innerHTML='<section class="panel"><p class="muted">総施工延長</p><div class="value">'+uiResultText('確認が必要')+'</div></section>';$('ca-results').innerHTML='<section class="panel"><p class="warning">入力を確認してください。</p></section>';}
}
async function caSave(f){
 if(busy||!current())return;
 if(f.id==='ca-sales-form'&&caBatchPending(f)){
  caPointTo(f.querySelector('[data-ca=sales-batch]'));
  return;
 }
 let p;try{p=caDraft(f,false);index_js_1.validateProjectData(p);}catch(e){caError(f,e);return;}
 if(f.id==='ca-sales-form'&&index_js_1.prepareSalesPlan(current().current).changed&&!window.confirm('変更された数量に合わせて売上明細を更新しますか？ 元の設定は保存履歴に残ります。'))return;
 if(f.id==='ca-manual'&&caEditor?.id){
 const old=current().current,before=old.calc.manualLines.find(x=>x.id===caEditor.id),after=p.calc.manualLines.find(x=>x.id===caEditor.id),key=index_js_1.manualKey(caEditor.id);
 if(before&&after&&before.unit.trim()!==after.unit.trim()&&(old.sales?.mode==='manual'&&old.sales.lines.some(x=>x.pricing==='unit'&&x.sourceKeys.includes(key)&&x.unitPrice!=null)||old.calc.overrides.some(x=>x.aggregateKey===key&&x.settings.mlPerUnit!=null))&&!window.confirm('単位を変更すると、関連する施工単価・単位あたり材料使用量が未設定になります。変更しますか？'))return;
 }
 busy=true;clearError();setStatus();const controls=[...f.querySelectorAll('button,input,select')].filter(x=>!x.disabled);controls.forEach(x=>x.disabled=true);
 try{const editor=caEditor;workspace=await store.save(p,workspace.generation);caDirty=false;caEditor=null;busy=false;caFinishEditor(editor,true);}
 catch(e){busy=false;controls.forEach(x=>x.disabled=false);showError(e);caError(f,e);}
}
function caFinishEditor(editor,saved){
 if(editor?.quote&&outResumePrices(editor.quote,saved))return;
 render();caReturnCard(editor);
}
function caOpenCheck(d){
 if(!current()||!['calc','home','takeoff','output'].includes(view)||caEditor)return;
 if(d.check==='quote-tax'){
  const f=$('out-form');
  if(!f)return;
  const individual=caV(f,'out-tax')==='keep';
  const line=individual&&[...f.querySelectorAll('[data-out-id] select')].find(x=>x.value==='unspecified');
  if(line)line.closest('details').open=true;
  caPointTo(line||f.elements.namedItem('out-tax'));
  return;
 }
 if(view==='output'&&d.check==='sales'){
  outClick({out:'sales',field:d.field});
  return;
 }
 if(view==='output'&&!outCanLeave('入力欄に移動'))return;
 if(!tkDiscard())return;
 const p=current().current,kind=d.check;
 let form;
 if(kind==='takeoff'){
  const c=p.counters.find(x=>x.id===d.id);
  if(!c)return;
  view='takeoff';
  tkJoint=tkEditDraft(c,['widthMm','depthMm'].includes(d.field)?'joint':'geometry');
  render();
  form=$('tk-joint-form');
 }else{
  view='calc';
  if(kind==='legacy-primer'){
   caExpanded.add(caExpandKey(p,d.id));
   render();
   const card=[...main.querySelectorAll('[data-ca-card]')].find(x=>x.dataset.caCard===d.id);
   card?.querySelector('summary')?.focus({preventScroll:true});
   card?.scrollIntoView({block:'center'});
   return;
  }
  if(kind==='stale'){
   render();
   const el=$('ca-stale');
   el?.focus({preventScroll:true});
   el?.scrollIntoView({block:'center'});
   return;
  }
  if(kind==='common')caCommonOpen=true;
  else caEditor={kind,id:d.id??null,category:d.category,review:true};
  render();
  form=caEditor?main.querySelector('.ca-sheet form'):$('ca-common');
 }
 // Scope by form, never construct selectors from project names or IDs.
 const el=[...form?.elements??[]].find(x=>x.name===d.field&&!x.disabled);
 if(el)caPointTo(el);
 else caScrollEditor();
}
function caPointTo(el){
 const target=el.closest('.ca-seg')??el;
 main.querySelectorAll('.ca-target').forEach(x=>x.classList.remove('ca-target'));
 target.classList.add('ca-target');
 el.focus({preventScroll:true});
 target.scrollIntoView({block:'center'});
 el.addEventListener('blur',()=>target.classList.remove('ca-target'),{once:true});
}
function caClick(d){
 if(!d.ca)return false;if(view!=='calc'||!current())return true;const p=current().current;
 if(d.ca==='cancel'){if(caDirty&&!window.confirm('編集中の入力を破棄しますか？'))return true;const editor=caEditor;caDirty=false;caEditor=null;caFinishEditor(editor,false);return true;}
 if(d.ca==='sales-batch'||d.ca==='sales-clear'){
  const f=$('ca-sales-form');if(!f||caEditor?.kind!=='sales')return true;
  caBatch(f,d.ca==='sales-batch');return true;
 }
 if(d.ca==='mode'&&d.mode===p.calc.mode)return true;
 const returnEditor=caEditor;
 if(!tkDiscard())return true;
 if(d.ca==='mode'&&['linked','manual'].includes(d.mode)){operation(async()=>tkSave(q=>{index_js_1.separateCalcDefaults(q);index_js_1.separateCostModes(q);index_js_1.switchSalesMode(q,d.mode);caCommonOpen=false;caGroupsOpen=false;}));return true;}
 if(d.ca==='sales-edit'){caEditor={kind:'sales',id:null};render();caScrollEditor();return true;}
 if(d.ca==='manual-new'||d.ca==='manual-edit'){
  if(p.calc.mode!=='manual'||(d.ca==='manual-edit'&&!p.calc.manualLines.some(x=>x.id===d.id)))return true;
  caEditor={kind:'manual',id:d.ca==='manual-edit'?d.id:null};render();caScrollEditor();return true;
 }
 if(d.ca==='price-edit'||d.ca==='primer-edit'||d.ca==='expense-new'||d.ca==='expense-edit'){
  caEditor={kind:d.ca==='price-edit'?'price':d.ca==='primer-edit'?'primer':'expense',id:d.id??null,category:d.category};render();caScrollEditor();return true;
 }
 if(d.ca==='expense-delete'){
  if(window.confirm('この費用を削除しますか？'))operation(async()=>tkSave(q=>{index_js_1.separateCostModes(q);const k=q.calc.mode==='manual'?'manualCosts':'costs';q.calc[k]=q.calc[k].filter(x=>x.id!==d.id);}));return true;
 }
 if(d.ca==='row-edit'){if(caSource(p,d.id)){caEditor={kind:'row',id:d.id};render();caScrollEditor();}return true;}
 if(d.ca==='discard-stale'){
  const r=index_js_1.evaluateProject(p),keys=r.status==='ok'?r.value.issues.relevantStale:[];
  if(keys.length&&window.confirm('参照先がなくなった個別設定 '+keys.length+' 件を解除しますか？ 元の内容は保存履歴に残ります。'))operation(async()=>tkSave(q=>{index_js_1.discardStaleOverrides(q,keys);}));
  return true;
 }
 if(d.ca==='reset'){operation(async()=>tkSave(q=>{const o=q.calc.overrides.find(x=>x.aggregateKey===d.id);if(o){delete o.settings.material;delete o.settings.depthMm;if(!Object.keys(o.settings).length)q.calc.overrides=q.calc.overrides.filter(x=>x!==o);}})).then(()=>caReturnCard(returnEditor));return true;}
 if(d.ca==='manual-delete'&&p.calc.mode==='manual'){
  if(window.confirm('単独明細を削除しますか？ 売上・原価の参照に影響する場合があります。'))operation(async()=>tkSave(q=>{q.calc.manualLines=q.calc.manualLines.filter(x=>x.id!==d.id);}));
  else render();return true;
 }return true;
}
function caBillingChange(f,mode,p){
 const unit=mode==='labor'?'人工':'m';
 f.querySelector('[data-ca-qty-label]').textContent='数量（'+unit+'）';
 f.querySelector('[data-ca-price-label]').textContent='単価（円/'+unit+'）';
 const r=mode==='length'?index_js_1.subcontractLength(p):null;
 f.elements.namedItem('ca-cost-qty').value=r?.status==='ok'?String(r.value):'';
 f.elements.namedItem('ca-cost-price').value='';
}
function caChange(e){
 const t=e.target,f=t.form;if(!f?.classList.contains('ca-form'))return;
 if(t.name==='ca-billing'){
  // A radio change fires input and change. Fill once, without reusing another unit's price.
  if(e.type!=='change'||!current())return;
  caBillingChange(f,t.value,current().current);
 }
 if(t.name==='ca-pr-mode')f.querySelector('[data-pr-manual]').hidden=t.value!=='manual';
 if(f.id==='ca-sales-form'&&caBatchPending(f)){
  caDirty=true;
  f.querySelector('[data-sales-preview]').textContent='一括単価が未適用です。適用または取り消し後に金額を表示します。';
  return;
 }
 if(t.name==='ca-detail'){f.querySelector('[data-ca-details]').hidden=!t.checked;return;}
 if(t.name==='ca-cap')f.querySelector('[data-ca-custom]').hidden=t.value!=='custom';
 if(t.name==='ca-range')f.elements.namedItem('ca-loss').value=t.value;
 if(t.name==='ca-loss'){const n=Number(t.value),r=f.elements.namedItem('ca-range');if(r&&Number.isFinite(n)&&n>=0){r.max=String(Math.max(50,Math.ceil(n/5)*5));r.value=String(n);f.querySelector('[data-ca-max]').textContent=r.max;}}
 if(t.name==='ca-type'&&e.type==='change'){const cap=f.elements.namedItem('ca-cap'),v={MS2:4000,MS1:333,PU2:6000,SR1:333}[t.value.trim()];if(v&&cap&&!cap.value){const r=[...f.querySelectorAll('input[name="ca-cap"]')].find(x=>x.value===String(v)&&!x.disabled);if(r){r.checked=true;f.querySelector('[data-ca-custom]').hidden=true;}}}
 caDirty=true;caPreview(f);
}
main.addEventListener('input',caChange);main.addEventListener('change',caChange);
main.addEventListener('submit',e=>{if(e.target.classList.contains('ca-form')){e.preventDefault();caSave(e.target);}});

function tkDiscard(){if((tkDraft||tkGroup!==null||tkJoint||caDirty||caEditor)&&!window.confirm('編集中の入力を破棄しますか？'))return false;tkDraft=null;tkGroup=null;tkJoint=null;caDirty=false;caEditor=null;return true;}
function tkClick(d){
 if(!d.tk)return false;const p=current()?.current;if(!p)return true;const c=p.counters.find(x=>x.id===d.id);
 if(d.tk==='joint-cancel'){const edited=p.counters.find(x=>x.id===tkJoint?.id);tkJoint=null;if(edited)tkReplaceCard(edited);else render();return true;}
 if(['joint','name','geometry'].includes(d.tk)){
  if(!c||(d.tk==='joint'&&c.mode==='quantity'))return true;
  if(tkJoint?.id===c.id&&tkJoint.kind===d.tk)return true;
  const oldId=tkJoint?.id,hadFull=!!(tkDraft||tkGroup!==null);
  if(!tkDiscard())return true;
  tkJoint=tkEditDraft(c,d.tk);
  if(hadFull)render();else{
   if(oldId&&oldId!==c.id){const old=p.counters.find(x=>x.id===oldId);if(old)tkReplaceCard(old);}
   tkReplaceCard(c);
  }return true;
 }
 if(['new','edit','group','cancel'].includes(d.tk)){
 if(d.tk==='edit'&&!c)return true;if(!tkDiscard())return true;
 if(d.tk==='new'){tkDraft=tkBlank(d.group||'');if(d.bottom==='true')tkDraft.bottomGroup=d.group||'';}if(d.tk==='edit')tkDraft=tkEditDraft(c,'edit');if(d.tk==='group')tkGroup='';
 render();if(tkDraft||tkGroup!==null)main.querySelector('.tk-editor')?.scrollIntoView({block:'start'});return true;}
 if(!c||!['plus','minus','copy','delete'].includes(d.tk)||d.tk==='minus'&&c.count===0)return true;
 if(d.tk==='delete'&&!window.confirm('「'+c.itemName+'」を削除しますか？ 原価・売上の参照明細にも影響する場合があります。'))return true;
 const hadEditor=!!(tkDraft||tkGroup!==null||tkJoint);
 if(!tkDiscard())return true;
 if(d.tk==='plus'||d.tk==='minus'){
  if(hadEditor)render();
  tkCount(c.id,d.tk==='plus'?1:-1);
  return true;
 }
 operation(async()=>tkSave(p=>{const i=p.counters.findIndex(x=>x.id===c.id);if(i<0)throw Error('項目が見つかりません。');if(d.tk==='delete'){p.counters.splice(i,1);return;}const n=index_js_1.duplicateCounter(p.counters[i],makeId());if(n.status!=='ok')throw Error('数量を更新できません。');p.counters.splice(i+1,0,n.value);}));return true;
}
main.addEventListener('change',e=>{
 if(e.target.form?.id==='tk-form'&&e.target.name==='mode'&&tkDraft){tkDraft=tkSwitchMode(tkDraft.mode,tkDraftRead(e.target.form));render();}
 else if(e.target.form?.id==='tk-joint-form'&&e.target.name==='mode'&&tkJoint?.kind==='geometry'){
  tkJoint=tkSwitchMode(tkJoint.mode,tkQuickRead(tkJoint,e.target.form));
  const c=current()?.current.counters.find(x=>x.id===tkJoint.id);
  if(c)e.target.form.outerHTML=tkJointForm(c,tkJoint);
 }
});
main.addEventListener('input',e=>{if(e.target.form?.id==='tk-joint-form'&&tkJoint&&['itemName','widthMm','depthMm','lengthMm','heightMm','breadthMm','lengthM','unit'].includes(e.target.name))tkJoint[e.target.name]=e.target.value;});
main.addEventListener('submit',e=>{
 if(e.target.id==='tk-joint-form'){
  e.preventDefault();if(busy||!tkJoint||!current())return;
  const d=tkQuickRead(tkJoint,e.target);
  tkJoint=d;
  const before=current().current.counters.find(x=>x.id===d.id);
  if(!before)return;
  if(d.kind==='geometry'&&!tkConfirmDirect(before,d))return;
  operation(async()=>{await tkSave(p=>{const i=p.counters.findIndex(x=>x.id===d.id);if(i<0)throw Error('項目が見つかりません。');p.counters[i]=tkApplyQuick(p,p.counters[i],d,workspace.masters);});tkJoint=null;});return;
 }
 if(e.target.id==='tk-form'){e.preventDefault();if(busy||!tkDraft||!current())return;tkDraft=tkDraftRead(e.target);const d={...tkDraft};
  if(!tkConfirmDirect(current().current.counters.find(c=>c.id===d.id),d))return;
  operation(async()=>{await tkSave(p=>{const c=tkBuild(p,d,workspace.masters),i=p.counters.findIndex(x=>x.id===c.id);if(i<0)p.counters.push(c);else p.counters[i]=c;});tkDraft=null;});}
 else if(e.target.id==='tk-group'){e.preventDefault();if(busy||!current())return;tkGroup=e.target.elements.namedItem('groupName').value;const name=tkGroup.trim();operation(async()=>{if(!name||name.length>120)throw Error('グループ名を入力してください。');await tkSave(p=>{if(p.groups.some(g=>g.name===name))throw Error('同名のグループがあります。');p.groups.push({id:makeId(),projectId:p.project.id,name});});tkGroup=null;});}
});

// Keep positions in this tab only. Use a visible counter as the anchor so a
// different layout (e.g. after rotation) can still return to the same item.
const tabPositions=new Map();
function switchTab(next){
 if(view===next)return render();
 if(view==='takeoff' || view==='calc'){
  const y=window.scrollY;
  const card=view==='takeoff' && y>0?document.elementFromPoint(innerWidth/2,innerHeight/2)?.closest('[data-tk-card]'):null;
  tabPositions.set(view,{project:activeId,y,card:card?.dataset.tkCard,top:card?.getBoundingClientRect().top});
 }
 view=next;
 render();
 const position=tabPositions.get(next);
 if(!position || position.project!==activeId)return window.scrollTo(0,0);
 if(position.card){
  const card=[...main.querySelectorAll('[data-tk-card]')].find(el=>el.dataset.tkCard===position.card);
  window.scrollTo(0,card?window.scrollY+card.getBoundingClientRect().top-position.top:0);
 }else window.scrollTo(0,position.y);
}
document.addEventListener('click', e => {
 const b=e.target.closest('button');
 if(!b||b.disabled)return;
 const d=b.dataset;
 if(counts){
  if(counts.recovering)return;
  if(failed){
   if(d.action==='count-note')countNote();
   else if(d.action==='count-retry'||d.action==='count-discard')recoverCounts(d.action==='count-discard');
   else error.scrollIntoView({block:'center'});
  }else if(d.tk==='plus'||d.tk==='minus'){
   tkCount(d.id,d.tk==='plus'?1:-1);
  }else{
   // Wait for committed data before editing, navigating, deleting or exporting.
   counts.after??=b;
   setStatus();
  }
  return;
 }
 if(busy||estimates.pending)return;
 // The calendar is modal. Keep unsaved forms and scroll position intact below it.
 if(d.action==='worklog' && workspace){worklog.open();return;}
 if((['invoice-new','invoice-list','invoice-drafts'].includes(d.action)) && view==='output' && workspace && !trial){
  invoiceDesk.open({history:d.action==='invoice-list',draftList:d.action==='invoice-drafts'});return;
 }
 if(d.action==='invoice-review' && view==='output' && workspace){worklog.open(true);return;}
 if(d.backup && view==='settings' && !trial && workspace){
  fullBackup.open({restore:d.backup==='restore',session,workspace,escape,download,done(next){
   billing.notify();
   activeId=null;lastQuote=null;restored(next);clearError();render();
   window.alert('一括復元しました。現場・保存した見積・日報を確認してください。');
  }});
  return;
 }
 if(d.party){
  if(view==='settings' && (d.party==='company'||d.party==='clients'))estimates.master.open(d.party);
  if(view==='output' && d.party==='pick'){
   const form=$('estimate-form')||$('out-form');
   estimates.master.choose(form.elements.namedItem(form.id==='estimate-form'?'recipient':'out-recipient'));
  }
  return;
 }
 if(d.doc && view==='output'){estimates.click(b);return;}
 if(d.action==='reload' && estimates.active() && !estimates.leave())return;
 if(d.action==='raw-copy'&&!workspace&&!trial){rawCopy(b);return;}
 if(d.view==='output'&&view==='output')return;
 if(d.view&&!outCanLeave('画面を移動'))return;
 if(d.view==='settings'&&(tkDraft||tkGroup!==null||tkJoint||caDirty||caEditor||view==='create'||view==='rename')){
  window.alert('編集中の内容を保存またはキャンセルしてから設定を開いてください。');return;
 }
 if(d.action==='app-update'){appUpdate();return;} if (d.action === 'reload') {
    if(!tkDiscard())return;
    if(session?.changed){location.reload();return;}
    read();
    return;
} if (!workspace)
    return;
if(['history','revision','protect','cancel-import','import'].includes(d.action)){
 recoveryClick(d.action);return;
}
if(d.action==='delete-project'||d.action==='restore-project'){
 const deleting=d.action==='delete-project', list=deleting?workspace.projects:(workspace.deletedProjects??[]);
 const record=list.find(x=>x.current.project.id===d.id);if(!record)return;
 if(deleting&&!window.confirm('「'+record.current.project.name+'」を削除しますか？\n数量・費用・履歴は削除済みの現場から復元できます。'))return;
 if(!tkDiscard())return;
 operation(async()=>{
   workspace=deleting?await store.deleteProject(d.id,workspace.generation):await store.restoreProject(d.id,workspace.generation);
   if(deleting && activeId===d.id)tabPositions.clear();
   selection();remember();view='projects';
 });
 return;
} if(d.check){caOpenCheck(d);return;}
 if(outClick(d))return; if(caClick(d))return; if(tkClick(d))return; if (d.project) { if(!tkDiscard())return;
    if(activeId!==d.project)tabPositions.clear();
    activeId = d.project;
    caCommonOpen=false;caGroupsOpen=false;
    remember();
    view = 'home';
    render();
    return;
} if (d.view) { if(!tkDiscard())return;
    switchTab(d.view);
    return;
} if (d.action === 'create' || d.action === 'rename') {
    formName = d.action === 'rename' ? (current()?.current.project.name ?? '') : '';
    view = d.action;
    render();
    return;
} if (d.action === 'backup') {
    operation(async () => download(await store.exportBackup()));
} });
main.addEventListener('submit', e => { if (e.target.id !== 'project-form')
    return; e.preventDefault(); const name = $('project-name').value.trim(); formName = $('project-name').value; if (!name) {
    $('project-name').setCustomValidity('現場名を入力してください');
    $('project-name').reportValidity();
    return;
} const mode = view; operation(async () => { if (mode === 'create') {
    const p = (0, index_js_1.newProject)(name, makeId());
    workspace = await store.create(p, workspace.generation);
    activeId = p.project.id;
}
else if (mode === 'rename') {
    const p = structuredClone(current().current);
    p.project.name = name;
    if (name !== current().current.project.name)
        workspace = await store.save(p, workspace.generation);
} remember(); view = 'home'; }); });
main.addEventListener('input', e => { if (e.target.id === 'project-name') {
    formName = e.target.value;
    e.target.setCustomValidity('');
} });
window.addEventListener('online', setStatus);
window.addEventListener('offline', setStatus);
(async () => { try {
    if (!trial)
        try {
            activeId = localStorage.getItem('tc-active-project');
        }
        catch { }
    await read();
    if (trial && workspace)
        await operation(sample);
}
catch (e) {
    showError(e);
} })();
