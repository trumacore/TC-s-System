'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../integration/core-v1.cjs');
const { checkLink, projectReader } = require('../integration/worklog-project-v1.cjs');
const { newProject, FortressStore, MemoryAdapter, createSalesDraft, createQuote } = require('../_src/dist/index.js');
const worklog = require('../labs/billing/_source/worklog.js');

const entry = (changes = {}) => ({ schema: worklog.INPUT, id: 'w1', revision: 1, clientId: 'c1',
  projectId: 'p', kind: 'supportLabor', workDate: '2026-12-01', status: 'confirmed',
  quantity: '1', unitRateYen: '18000', expenses: [], ...changes });

async function fixture() {
  const store = new FortressStore(new MemoryAdapter());
  const p = newProject('架空現場', 'p');
  p.counters.push({ id: 'a', projectId: 'p', groupId: null, itemId: 'joint', itemName: '目地',
    mode: 'linear', lengthMm: 500000, widthMm: 10, count: 1 });
  p.sales = createSalesDraft(core.resolveSources(p).value, 700, 'exclusive');
  Object.assign(p.sales.lines[0], { priceBasis: 'exclusive', taxCategory: 'standard10', unitPrice: 700 });
  await store.create(p, 0);
  return { store, p, read: projectReader(store.read.bind(store)) };
}

test('計算入口の依存先に保存・出力・UI・日報を含めない', () => {
  const seen = new Set();
  function visit(mod) {
    if (seen.has(mod)) return;
    seen.add(mod);
    assert.match(mod.filename, /[/\\](core-v1\.cjs|(connection|decimal|takeoff|model|calc|storage-validation)\.js)$/);
    mod.children.forEach(visit);
  }
  visit(require.cache[require.resolve('../integration/core-v1.cjs')]);
});

test('日報の追加・訂正で現場の履歴と見積の基準額を変えない', async () => {
  const { store, read } = await fixture();
  const before = await store.read();
  const p = before.projects[0].current;
  const options = { documentId: 'q1', createdAt: '2026-12-01T00:00:00Z', lineRounding: 'floor', taxRounding: 'floor' };
  const quote = createQuote(p, options).value;
  assert.equal(quote.net, 350000);
  assert.equal(core.evaluateProject(p).value.estimate.revenue.amount.value, quote.net);
  for (const revision of [1, 2]) {
    const row = entry({ revision, quantity: String(revision) });
    const link = await checkLink(row, 0, read);
    assert.deepEqual(link, { status: 'linked', source: { id: 'w1', revision, clientId: 'c1', kind: 'supportLabor' },
      project: { id: 'p', revision: 0, name: '架空現場' } });
    assert.ok(Object.isFrozen(link.project));
    const draft = worklog.createInvoiceDraft([row], { clientId: 'c1', start: row.workDate, end: row.workDate });
    assert.equal(draft.lines[0].projectId, link.project.id);
    assert.equal(draft.lines[0].sourceRevision, link.source.revision);
    assert.equal(draft.candidateSubtotalYen, String(18000 * revision));
  }
  const after = await store.read();
  assert.deepEqual(after, before);
  assert.deepEqual(createQuote(after.projects[0].current, options).value, quote);
});

test('現場未指定の応援は現場を読まずに扱う。参照版だけ残る場合は止める', async () => {
  const row = entry({ projectId: null });
  let reads = 0;
  const read = () => { reads++; };
  assert.equal((await checkLink(row, null, read)).status, 'unlinked');
  assert.equal((await checkLink(row, 0, read)).reason, 'missing_project_id');
  assert.equal(reads, 0);
});

test('同名でも ID が違えば結びつけず、削除済みも参照しない', async () => {
  const { store, read } = await fixture();
  await store.create(newProject('架空現場', 'other'), 1);
  await store.deleteProject('p', 2);
  assert.equal((await checkLink(entry(), 0, read)).reason, 'project_not_found');
  assert.equal((await checkLink(entry({ projectId: 'other' }), 0, read)).project.id, 'other');
});

test('現場編集と旧版復元のどちらでも古い参照は要確認', async () => {
  const { store, p, read } = await fixture();
  p.project.name = '変更後';
  await store.save(p, 1);
  assert.equal((await checkLink(entry(), 0, read)).reason, 'stale_project');
  assert.equal((await checkLink(entry(), 1, read)).project.name, '変更後');
  await store.restoreRevision('p', 0, 2);
  assert.equal((await checkLink(entry(), 0, read)).reason, 'stale_project');
  assert.equal((await checkLink(entry(), 2, read)).project.name, '架空現場');
});

test('日報の版と現場の版は別に検証。入力不備時は読まない', async () => {
  let reads = 0;
  const read = () => { reads++; };
  for (const rev of [null, -1, '0', 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.equal((await checkLink(entry(), rev, read)).reason, 'invalid_project_revision');
  for (const fields of [{ revision: 0 }, { clientId: '' }, { kind: 'contract' }, { projectId: '' }, { schema: 'v2' }])
    assert.equal((await checkLink(entry(fields), 0, read)).reason, 'invalid_entry');
  assert.equal(reads, 0);
});

test('読込失敗・別 ID・壊れた応答で未指定扱いにしない', async () => {
  const failed = await checkLink(entry(), 0, async () => { throw Error('private'); });
  assert.deepEqual(failed, { status: 'needs_review', reason: 'read_failed', fields: [] });
  for (const reply of [undefined, { id: 'q', revision: 0, name: '別' }, { id: 'p', name: '欠落' }])
    assert.equal((await checkLink(entry(), 0, () => reply)).reason, 'invalid_project');
});

test('待機中の編集と余分な応答項目が参照結果に混入しない', async () => {
  const row = entry();
  const result = checkLink(row, 0, async id => ({ id, revision: 0, name: '架空', cost: 100, memo: 'private' }));
  row.revision++;
  row.projectId = 'q';
  const link = await result;
  assert.equal(link.source.revision, 1);
  assert.deepEqual(link.project, { id: 'p', revision: 0, name: '架空' });
});
