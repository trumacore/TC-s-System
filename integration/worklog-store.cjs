'use strict';
// Phase 3E. This adapter opens only the isolated Phase 2 fixture. It never
// ingests a caller-supplied workspace, ledger or database name.
const {openLab} = require('./browser-restore.cjs');
const {ConflictError, decodeBackup} = require('../_src/dist/store.js');
const {readBilling, schema} = require('./restore-lab.cjs');

const fields = new Set(['schema','id','revision','kind','status','clientId','workDate','siteLabel',
  'unitRateYen','quantity','expenses','memo','address','activity','materials','planned','overtime','travel']);
const fixed = ['closed','omit','projectId'];
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);

// Start from trusted storage. The editor can append days or replace one open
// day. A free-text client may be added with its first day, never renamed here.
function updateDays(previous, {days, editId, newClient}) {
  const model = readBilling(previous);
  if (!Array.isArray(days) || !days.length || (editId !== null && days.length !== 1))
    throw Error('保存する日報を確認してください。');
  if (newClient !== undefined) {
    const {id,label} = newClient;
    if (!validId(id) || typeof label !== 'string' || !label || label.trim() !== label || label.length > 80 ||
        Object.keys(newClient).length !== 2 || model.clients.some(c => c.id === id || c.label.trim() === label) ||
        days.some(d => d.clientId !== id)) throw Error('新しい取引先を確認してください。');
    model.clients.push({id,label});
  }
  const existing = new Map(model.entries.map((e,i)=>[e.id,i]));
  const seen = new Set();
  for (const day of days) {
    const index = existing.get(day.id);
    const old = model.entries[index];
    if (!validId(day.id) || !validId(day.clientId) || seen.has(day.id) ||
        (editId === null ? old !== undefined : !old || old.id !== editId) ||
        day.revision !== (old?.revision ?? 0) + 1) throw new ConflictError();
    seen.add(day.id);
    if (old?.closed || old?.invoiceNo || day.kind !== 'supportLabor' ||
        (old?.projectId && old.clientId !== day.clientId) ||
        fixed.some(k => old?.[k] !== day[k]) ||
        Object.keys(day).some(k => !fields.has(k) && !fixed.includes(k)))
      throw Error('締め状態・請求記録・現場の紐付けは変更できません。');
    if (day.planned && (day.status !== 'draft' || typeof day.unitRateYen !== 'string' ||
        !/^(0|[1-9]\d{0,11})$/.test(day.unitRateYen))) throw Error('予定と単価を確認してください。');
    const next = {...old,...day};
    delete next.distinct;
    if (index === undefined) model.entries.push(next);
    else model.entries[index] = next;
  }
  const json = JSON.stringify({schema,model});
  readBilling(json); // same size, entry, invoice and source checks as restore
  return json;
}

function commit(db, previous, json) {
  const {token,files} = previous;
  const version = token.billing + 1;
  if (!Number.isSafeInteger(version)) throw Error('保存版の上限です。');
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(['core','billing'],'readwrite');
    const billing = tx.objectStore('billing');
    const core = tx.objectStore('core').get('current');
    const row = billing.get('current');
    let failure;
    tx.onabort = () => reject(failure || tx.error || Error('保存を中止しました。'));
    tx.oncomplete = () => resolve({token:{epoch:token.epoch,billing:version},files:{billing:json}});
    // These requests run in order in the same transaction. A separate Calc
    // edit is fine, a restore (even to identical bytes) is not.
    row.onsuccess = () => {
      try {
        const c = core.result, b = row.result;
        if (c?.epoch !== token.epoch || b?.epoch !== token.epoch ||
            b.version !== token.billing || b.json !== files.billing) throw new ConflictError();
        if (decodeBackup(c.json).generation !== c.version) throw Error('現場の保存状態を確認してください。');
        billing.put({epoch:token.epoch, version, json},'current');
      } catch (error) { failure=error; tx.abort(); }
    };
  });
}

async function openWorklog() {
  const lab = await openLab(); // enforced test origin, fixture schema and pair validation
  let view;
  try { view = await lab.read(); }
  finally { lab.close(); }
  if (!view) throw Error('先に試験用の現場と日報を復元してください。');
  const db = await new Promise((resolve,reject)=>{
    const request = indexedDB.open('phase2-recovery-lab',1);
    request.onupgradeneeded = () => request.transaction.abort();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  db.onversionchange = () => db.close();
  async function save(command) {
    const before = view;
    const json = updateDays(before.files.billing,structuredClone(command));
    view = await commit(db,before,json);
    return readBilling(json);
  }
  return Object.freeze({read:()=>readBilling(view.files.billing),save,close:()=>db.close()});
}

module.exports = {openWorklog, updateDays};
