'use strict';
// The two v1 exports are opaque UTF-8 JSON strings. Preserve their exact
// contents (including history, masters, drafts and cancelled originals).
const { decodeBackup } = require('../_src/dist/store.js');
const { canonical } = require('../_src/dist/storage-validation.js');
const { readBilling, schema } = require('./restore-lab.cjs');
class BackupError extends Error {}
const format = 'tcs-unified-backup';
const version = 1;
const fields = ['format','version','id','createdAt','source','epoch','coreGeneration','billingVersion','core','billing'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const counter = x => Number.isSafeInteger(x) && x >= 0;
const identifier = x => typeof x === 'string' && uuid.test(x);

function requireShape(data) {
  if (!data || data.format !== format || data.version !== version)
    throw new BackupError('対応する統合バックアップを選択してください。');
  const time = new Date(typeof data.createdAt === 'string' ? data.createdAt : NaN);
  if (!['current','archive'].includes(data.source) || !identifier(data.id) || !identifier(data.epoch) || !counter(data.coreGeneration) ||
      !counter(data.billingVersion) || !Number.isFinite(time.getTime()) ||
      time.toISOString() !== data.createdAt ||
      typeof data.core !== 'string' || typeof data.billing !== 'string')
    throw new BackupError('バックアップの構成が不正です。');
}

// A fixed-order tuple binds both components to the same export metadata.
// This detects accidental changes. It does not authenticate an author.
async function checksum(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(fields.map(key => data[key])));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,'0')).join('');
}

function inspect(data) {
  const workspace = decodeBackup(data.core);
  if (data.coreGeneration !== workspace.generation) throw new BackupError('現場の保存世代が一致しません。');
  readBilling(data.billing);
}

async function encodeSnapshot({files, token}, createdAt = new Date().toISOString(), source = 'current') {
  const record = {format, version, id:crypto.randomUUID(), createdAt,
    source, epoch:token.epoch, coreGeneration:token.core, billingVersion:token.billing,
    core:files.core, billing:files.billing};
  requireShape(record);
  inspect(record);
  const json = JSON.stringify({...record, sha256:await checksum(record)});
  const date = record.createdAt.slice(0,19).replace(/[-:]/g,'');
  const prefix = source === 'archive' ? 'TCS-before-restore-' : 'TCS-';
  return {json, createdAt, name:prefix + date + 'Z-' + record.id.slice(0,8) + '.json'};
}

async function decodeSnapshot(json) {
  const data = JSON.parse(json);
  requireShape(data);
  if (Object.keys(data).length !== fields.length + 1 ||
      ![...fields,'sha256'].every(k => Object.hasOwn(data,k)) ||
      typeof data.sha256 !== 'string' || data.sha256 !== await checksum(data))
    throw new BackupError('バックアップの内容が一致しません。別の控えを選択してください。');
  inspect(data);
  return {kind:'unified', source:data.source, id:data.id, createdAt:data.createdAt,
    files:{core:data.core, billing:data.billing}};
}

async function selectFiles(selected) {
  if (selected.length !== 1 && selected.length !== 2)
    throw new BackupError('統合ファイル1点、または旧形式の現場と日報の2点を選択してください。');
  const read = async f => new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
  if (selected.length === 1) return decodeSnapshot(await read(selected[0]));
  // Never extract just one component from a unified backup, even when the
  // other selection is valid. Identify legacy formats by content, not name.
  const files = {}, names = {};
  for (const file of selected) {
    const json = await read(file);
    const header = JSON.parse(json);
    const key = header?.format === 'fortress-core-backup' ? 'core' :
      header?.schema === schema ? 'billing' : null;
    if (!key || Object.hasOwn(files,key)) throw new BackupError('旧形式は現場と日報を1点ずつ選択してください。');
    files[key] = json;
    names[key] = file.name;
  }
  return {kind:'legacy', names, files};
}

// Both billing payloads have already passed the trial's validation. Compare
// originals by invoice number even when each side has the same invoice count.
function invoiceChanges(before, incoming) {
  const ledger = raw => JSON.parse(raw).model.ledger ?? [];
  const byNumber = new Map(ledger(incoming).map(s => [s.number, s]));
  const normalize = s => canonical({cancelled:false, ...s});
  const missing = [], changed = [];
  for (const prior of ledger(before)) {
    const next = byNumber.get(prior.number);
    if (!next) missing.push(prior.number);
    else if (normalize(prior) !== normalize(next)) changed.push(prior.number);
  }
  return {missing, changed};
}

function summary(workspace, model) {
  const projects = workspace.projects, removed = workspace.deletedProjects ?? [];
  const dates = model.entries.map(e => e.workDate).sort();
  const ledger = model.ledger ?? [];
  return {
    company:model.company?.name || model.company?.brand || '',
    clientNames:model.clients.slice(0,3).map(c => c.formal || c.label),
    names:projects.slice(0,3).map(p => p.current.project.name),
    projects:projects.length, deleted:removed.length, masters:workspace.masters.length,
    revisions:[...projects,...removed].reduce((n,r) => n + r.history.length,0),
    entries:dates.length, start:dates[0] ?? '', end:dates.at(-1) ?? '',
    clients:model.clients.length, issued:ledger.filter(x => !x.cancelled).length,
    cancelled:ledger.filter(x => x.cancelled).length, draft:!!model.draft
  };
}

module.exports = {BackupError, encodeSnapshot, decodeSnapshot, selectFiles, summary, invoiceChanges};
