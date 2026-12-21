'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { encodeBackup, emptyWorkspace } = require('../_src/dist/index.js');
const { encodeSnapshot, decodeSnapshot, selectFiles, invoiceChanges } = require('../integration/unified-backup.cjs');
const { schema } = require('../integration/restore-lab.cjs');

function snapshot(label = '架空工業') {
  const model = { clients:[{id:'c',label}], entries:[] };
  return {
    files:{core:encodeBackup(emptyWorkspace()), billing:JSON.stringify({schema, model},null,2)},
    token:{epoch:crypto.randomUUID(), core:0, billing:3}
  };
}
const file = text => new File([text], 'backup.json', {type:'application/json'});

test('one UTF-8 file preserves both original v1 exports and their version metadata', async () => {
  const source = snapshot('架空・試験棟 Ⅲ');
  const out = await encodeSnapshot(source);
  const data = JSON.parse(out.json);
  assert.equal(data.format, 'tcs-unified-backup');
  assert.equal(data.version, 1);
  assert.equal(data.epoch, source.token.epoch);
  assert.equal(data.coreGeneration, 0);
  assert.equal(data.billingVersion, 3);
  assert.equal(data.createdAt, out.createdAt);
  assert.match(out.name, /^TCS-\d{8}T\d{6}Z-[0-9a-f]{8}\.json$/);
  assert.deepEqual((await selectFiles([file(out.json)])).files, source.files);
  // Independent reader for the v1 integrity field.
  const tuple = [data.format, 1, data.id, data.createdAt, 'current', data.epoch, 0, 3,
    source.files.core, source.files.billing];
  assert.equal(data.sha256, createHash('sha256').update(JSON.stringify(tuple)).digest('hex'));
});

test('two exports have distinct identifiers even at the same time', async () => {
  const source = snapshot();
  const outputs = await Promise.all([1,2].map(() => encodeSnapshot(source, '2026-12-21T00:00:00.000Z')));
  assert.notEqual(JSON.parse(outputs[0].json).id, JSON.parse(outputs[1].json).id);
});

test('a valid component from a different export cannot be substituted', async () => {
  const a = JSON.parse((await encodeSnapshot(snapshot('甲'))).json);
  const b = JSON.parse((await encodeSnapshot(snapshot('乙'))).json);
  await assert.rejects(decodeSnapshot(JSON.stringify({...a, billing:b.billing})), /一致/);
  await assert.rejects(decodeSnapshot(JSON.stringify({...a, core:a.core + ' '})), /一致/);
});

test('changed source identity, timestamp, versions or invalid envelope fail closed', async () => {
  const a = JSON.parse((await encodeSnapshot(snapshot())).json);
  for (const patch of [{source:'archive'}, {epoch:crypto.randomUUID()}, {id:crypto.randomUUID()}, {createdAt:'2025-12-11T00:00:00.000Z'},
    {billingVersion:4}, {coreGeneration:1}, {sha256:null}, {format:'other'}, {version:2},
    {billing:undefined}, {extra:true}, {createdAt:'bad'}, {billingVersion:-1}]) {
    await assert.rejects(decodeSnapshot(JSON.stringify({...a, ...patch})));
  }
  await assert.rejects(decodeSnapshot('{'));
});

test('refuse to export inconsistent generation and invalid business records', async () => {
  const a = snapshot();
  a.token.core = 1;
  await assert.rejects(encodeSnapshot(a), /世代/);
  a.token.core = 0;
  a.files.billing = JSON.stringify({schema, model:{clients:[], entries:[{}]}});
  await assert.rejects(encodeSnapshot(a), /日報/);
});

test('legacy roles follow file content, reject partial, duplicate and mixed selections', async () => {
  const a = snapshot();
  const core = file(a.files.core), billing = file(a.files.billing), together = file((await encodeSnapshot(a)).json);
  const result = await selectFiles([billing,core]);
  assert.equal(result.kind, 'legacy');
  assert.deepEqual(result.files, a.files);
  for (const inputs of [[], [billing], [core], [core,core], [billing,billing], [together,billing],
    [together,together], [billing,core,together], [file(new Uint8Array([255,254]))]]) {
    await assert.rejects(selectFiles(inputs));
  }
});

test('invoice comparison catches removed, corrected and cancelled originals, ignores field order', () => {
  const ledger = (...items) => JSON.stringify({model:{ledger:items}});
  const a = {number:'A',total:'19800'}, b = {number:'B',total:'3300'};
  const c = {number:'C'}, d = {number:'D'};
  const diff = invoiceChanges(ledger(a,b,c,d),ledger({total:'19800',number:'A',cancelled:false},
    {...b, total:'4400'}, {...c,cancelled:true}, {number:'E'}));
  assert.deepEqual(diff, {missing:['D'], changed:['B','C']});
});
