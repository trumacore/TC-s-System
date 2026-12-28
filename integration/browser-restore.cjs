'use strict';
// Synthetic browser storage only. No path to either application's DB.
const { FortressStore, ConflictError, decodeBackup, encodeBackup } = require('../_src/dist/store.js');
const { readBilling, reviewLinks, correctRate, schema } = require('./restore-lab.cjs');
const { BackupError, encodeSnapshot, selectFiles, summary, invoiceChanges } = require('./unified-backup.cjs');

function openLab() {
  if (globalThis.location?.origin !== 'https://phase2.invalid') throw Error('test origin required');
  return open('phase2-recovery-lab');
}

// The device rehearsal gets a separate database. Never accept a DB name
// from the page, URL, imported backup or test harness.
function openTransfer() {
  const {origin,pathname} = globalThis.location;
  const path = '/TC-s-System/labs/transfer/';
  if (origin !== 'https://trumacore.github.io' || ![path, path+'index.html'].includes(pathname))
    throw Error('demo path required');
  return open('tcs-transfer-sample-v1');
}

function open(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      for (const name of ['core', 'billing', 'archive']) request.result.createObjectStore(name);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(connect(db));
    };
  });
}

// All requests, validation and writes in a transaction are synchronous inside
// IDB callbacks. A successful put is NOT a successful commit.
function transact(db, names, mode, action, key = 'current') {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? Error('transaction aborted'));
    const rows = {};
    let pending = names.length;
    for (const name of names) {
      const read = tx.objectStore(name).getAll(key);
      read.onsuccess = () => {
        try {
          // [] means absent. [undefined] or [null] is a damaged record.
          if (read.result.length) {
            const [row] = read.result;
            if (!row || typeof row !== 'object') throw Error('unreadable record');
            rows[name] = row;
          }
          if (--pending === 0) result = action(rows, tx);
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
    }
  });
}

function unpack(name, row) {
  if (!row || typeof row.epoch !== 'string' || !row.epoch ||
      !Number.isSafeInteger(row.version) || row.version < 0 || typeof row.json !== 'string')
    throw Error('invalid record');
  if (name === 'billing') return readBilling(row.json);
  const workspace = decodeBackup(row.json);
  if (workspace.generation !== row.version) throw Error('generation mismatch');
  return workspace;
}

function snapshot({core, billing}) {
  if (!core && !billing) return null;
  if (!core || !billing || core.epoch !== billing.epoch) throw Error('incomplete pair');
  const workspace = unpack('core', core), model = unpack('billing', billing);
  return {
    files: {core: core.json, billing: billing.json},
    token: {epoch: core.epoch, core: core.version, billing: billing.version},
    links:reviewLinks(workspace, model), summary:summary(workspace, model)
  };
}

function match(row, expected, name) {
  if (!row || !expected || row.epoch !== expected.epoch || row.version !== expected[name])
    throw new ConflictError();
}

async function checkImages(model) {
  const seals = new Set([model.company?.seal, ...(model.ledger || []).map(x => x.issuer.seal)]);
  for (const seal of seals) {
    if (!seal) continue;
    const image = new Image();
    image.src = seal;
    await image.decode();
    if (Math.max(image.naturalWidth, image.naturalHeight) > 240) throw Error('oversized seal');
  }
}

function connect(db) {
  const read = () => transact(db, ['core','billing'], 'readonly', snapshot);
  function archiveIds() {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('archive', 'readonly');
      const keys = tx.objectStore('archive').getAllKeys();
      tx.oncomplete = () => resolve(keys.result);
      tx.onabort = () => reject(tx.error ?? Error('archive read aborted'));
    });
  }

  function archived(epoch) {
    if (typeof epoch !== 'string' || !epoch) throw Error('archive id required');
    return transact(db, ['archive'], 'readonly', ({archive}) => {
      if (!archive || archive.core?.epoch !== epoch) throw Error('archive not found');
      return snapshot(archive);
    }, epoch);
  }

  // The caller supplies the versions they actually reviewed, or explicit
  // null for first import. Never obtain a fresh write token behind their back.
  async function prepare({core, billing}, expected) {
    if (typeof core !== 'string') throw Error('core backup required');
    const before = expected === null ? null : {...expected};
    const workspace = decodeBackup(core);
    const model = readBilling(billing);
    await checkImages(model);
    const epoch = crypto.randomUUID();
    function commit() {
      return transact(db, ['core','billing','archive'], 'readwrite', (rows, tx) => {
        const old = snapshot(rows);
        if (old) {
          match(rows.core, before, 'core');
          match(rows.billing, before, 'billing');
          tx.objectStore('archive').add({core: rows.core, billing: rows.billing}, old.token.epoch);
        } else if (before !== null) throw new ConflictError();
        tx.objectStore('core').put({epoch, version: workspace.generation, json: core}, 'current');
        tx.objectStore('billing').put({epoch, version: 0, json: billing}, 'current');
        return {epoch, previous: old?.token.epoch ?? null};
      });
    }
    return {links: reviewLinks(workspace, model), summary:summary(workspace, model), commit};
  }

  // read() captures both stores in one readonly transaction. No second
  // read during image validation or hashing can mix different versions.
  async function backup(archiveId) {
    const view = archiveId === undefined ? await read() : await archived(archiveId);
    if (!view) throw new BackupError('保存データがありません。');
    const captured = new Date().toISOString();
    await checkImages(readBilling(view.files.billing));
    return encodeSnapshot(view, captured, archiveId === undefined ? 'current' : 'archive');
  }

  async function previewFiles(selection) {
    const selected = Array.from(selection);
    const current = await read();
    const input = await selectFiles(selected);
    const plan = await prepare(input.files, current?.token ?? null);
    const legacy = input.kind === 'legacy';
    return {
      legacy, archive:input.source === 'archive', names:input.names, createdAt:input.createdAt, id:input.id,
      invoices:current ? invoiceChanges(current.files.billing, input.files.billing) : null,
      current:current?.summary ?? null, incoming:plan.summary, links:plan.links,
      async commit({pairConfirmed, replaceConfirmed} = {}) {
        if (legacy && pairConfirmed !== true) throw Error('旧ファイルの組み合わせを確認してください。');
        if (current && replaceConfirmed !== true) throw Error('置き換える内容を確認してください。');
        return plan.commit();
      }
    };
  }

  // Separate write scopes. A daily correction never rewrites project history.
  function writeBilling(token, change) {
    const expected = {...token};
    return transact(db, ['billing'], 'readwrite', ({billing}, tx) => {
      match(billing, expected, 'billing');
      const model = change(unpack('billing', billing));
      const version = billing.version + 1;
      if (!Number.isSafeInteger(version)) throw Error('version overflow');
      const json = JSON.stringify({schema, model});
      tx.objectStore('billing').put({epoch: billing.epoch, version, json}, 'current');
    });
  }

  function reviseRate(token, id, revision, rate) {
    return writeBilling(token, model => correctRate(model, id, revision, rate));
  }

  // A name change is not a restoration. Preserve the existing ledger and
  // work records, and only advance the billing version.
  function rename(token, companyId, clientId, name, formal) {
    if (![companyId,clientId,name,formal].every(v => typeof v === 'string' && v.trim() === v && v))
      throw Error('missing identity or name');
    return writeBilling(token, model => {
      const client = model.clients.find(c => c.id === clientId);
      if (!client || model.company?.id !== companyId) throw new ConflictError();
      model.company.name = name;
      client.formal = formal;
      return readBilling(JSON.stringify({schema, model}));
    });
  }

  function saveProject(token, data) {
    const expected = {...token};
    const core = new FortressStore({
      read: () => transact(db, ['core'], 'readonly', ({core}) => {
        match(core, expected, 'core');
        return unpack('core', core);
      }),
      compareAndSwap: (generation, next) => transact(db, ['core'], 'readwrite', ({core}, tx) => {
        match(core, expected, 'core');
        unpack('core', core);
        if (core.version !== generation) return false;
        const json = encodeBackup(next);
        tx.objectStore('core').put({epoch: core.epoch, version: next.generation, json}, 'current');
        return true;
      })
    });
    return core.save(data, expected.core);
  }
  return Object.freeze({read, backup, previewFiles, archiveIds, archived, prepare, reviseRate, rename, saveProject, close: () => db.close()});
}

module.exports = { openLab, openTransfer };
