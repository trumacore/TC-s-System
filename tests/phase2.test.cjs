'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { rehearse } = require('../integration/restore-lab.cjs');
const { FortressStore, MemoryAdapter, ConflictError, newProject } = require('../_src/dist/index.js');
const E = require('../labs/billing/_source/worklog');
const I = require('../labs/billing/_source/invoice');
const A = require('../labs/billing/_source/adapter');
const date = '2026-12-11';
const entry = {schema:E.INPUT, id:'d', revision:1, clientId:'c', kind:'supportLabor',
  status:'confirmed', workDate:date, quantity:'0.5', unitRateYen:'18000', expenses:[]};
const bill = model => JSON.stringify({schema:'tcs.billing.lab.v1', model});
const model = { clients:[{id:'c',label:'架空'}], entries:[entry] };
async function fixture(m = model) {
  const store = new FortressStore(new MemoryAdapter());
  await store.create(newProject('架空','p'),0);
  await store.create(newProject('削除','old'),1);
  await store.deleteProject('old',2);
  return rehearse(await store.exportBackup(), bill(m));
}
test('旧形式の履歴・削除済み現場・台帳なし日報を往復', async () => {
  const lab = await fixture();
  const files = lab.backup();
  const copy = rehearse(files.core, files.billing);
  assert.deepEqual((await copy.readCore()).workspace,(await lab.readCore()).workspace);
  assert.equal((await copy.readCore()).workspace.deletedProjects.length,1);
  assert.deepEqual(copy.readBilling().model,model);
  assert.deepEqual(copy.reviewLinks(),[]);
});
test('日報訂正と現場保存は相互に版を進めない', async () => {
  const lab = await fixture();
  const {token} = lab.readBilling();
  const {session,workspace:w} = await lab.readCore();
  const before = lab.backup().core;
  lab.reviseRate(token,'d',1,'20000');
  assert.equal(lab.backup().core,before);
  const changed = lab.backup().billing;
  const p = w.projects[0].current;
  p.project.name = '変更';
  await lab.saveProject(session,p,w.generation);
  assert.equal(lab.backup().billing,changed);
  assert.equal((await lab.readCore()).workspace.projects[0].history.length,2);
  assert.deepEqual(lab.readBilling().model.entries[0],{...entry,revision:2,unitRateYen:'20000'});
});
test('同時更新の一方だけ成功し、古い日報・現場を拒否', async () => {
  const lab = await fixture();
  const {session,workspace:w} = await lab.readCore();
  const save = () => lab.saveProject(session,w.projects[0].current,w.generation);
  const all = await Promise.allSettled([save(),save()]);
  assert.equal(all.filter(x=>x.status==='fulfilled').length,1);
  assert.ok(all.find(x=>x.status==='rejected').reason instanceof ConflictError);
  const {token} = lab.readBilling();
  lab.reviseRate(token,'d',1,'0');
  assert.throws(()=>lab.reviseRate(token,'d',2,'40000'),ConflictError);
  assert.throws(()=>lab.reviseRate(lab.readBilling().token,'d',1,'40000'),ConflictError);
  assert.equal(lab.readBilling().model.entries[0].unitRateYen,'0');
});
test('復元後に同じID・版でも前の操作を受け付けない',async()=>{
  const lab = await fixture();
  const {core,billing} = lab.backup();
  const copy = rehearse(core,billing);
  assert.throws(()=>copy.reviseRate(lab.readBilling().token,'d',1,'0'),ConflictError);
  const {session,workspace:w} = await lab.readCore();
  await assert.rejects(copy.saveProject(session,w.projects[0].current,w.generation),ConflictError);
  assert.deepEqual(copy.backup(),{core,billing});
});
test('参照先が存在しても復元後は再確認、削除済みも保持',async()=>{
  const lab = await fixture({...model,entries:[entry,{...entry,id:'a',projectId:'p'},
    {...entry,id:'b',projectId:'old'}]});
  assert.deepEqual(lab.reviewLinks().map(x=>x.reason),['verify_restored_link','project_not_found']);
  assert.equal(lab.readBilling().model.entries.length,3);
});
test('欠落・未知版・参照破損・端数エラー時は両方とも不変',async()=>{
  const lab = await fixture();
  const files = lab.backup();
  const {core,billing} = files;
  for(const bad of ['{', JSON.stringify({...JSON.parse(core),version:2})])
    assert.throws(()=>rehearse(bad,billing));
  for(const bad of ['{',bill({...model,clients:[]}),billing.replace('lab.v1','lab.v2')])
    assert.throws(()=>rehearse(core,bad));
  assert.throws(()=>lab.reviseRate(lab.readBilling().token,'d',1,'18001'));
  assert.deepEqual(lab.backup(),files);
});
test('発行済み日報・金額・税額を維持し、改変原本と訂正を拒否',async()=>{
  const review = E.review([entry],{clientId:'c',start:date,end:date});
  const invoice = I.issue({schema:I.schema,number:'TEST-1',draftId:'d',issued:date,due:'2027-01-31',
    to:'架空',basis:'out',rounding:'floor',checked:true,
    issuer:{name:'架空',reg:'T0000000000000',seal:'data:image/png;base64,eA=='},
    lines:A.rows(review).map(l=>({...l,rate:'10',category:'normal'}))});
  const m = {...model,entries:[{...entry,closed:true,invoiceNo:invoice.number}],ledger:[invoice]};
  const lab = await fixture(m);
  const {core,billing} = lab.backup();
  const copy = rehearse(core,billing);
  assert.equal(invoice.total,'9900');
  assert.throws(()=>copy.reviseRate(copy.readBilling().token,'d',1,'0'),/locked/);
  const broken = JSON.parse(billing);
  broken.model.ledger[0].total='1';
  assert.throws(()=>rehearse(core,JSON.stringify(broken)),/不一致/);
  assert.deepEqual(copy.readBilling().model,m);
});
