// F-005: exercise the public store API in the shipped HTML.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
const modules = html.slice(html.indexOf('const modules={'), html.lastIndexOf("load('web/app.js')"));
function load(clone = structuredClone) {
  return require('node:vm').runInNewContext(modules + "load('dist/index.js')", {structuredClone: clone});
}
const api = load();

async function populated(store) {
  let w = await store.create(api.newProject('A', 'a'), 0);
  const draft = w.projects[0].current;
  draft.project.name = '変更後';
  w = await store.save(draft, w.generation);
  return store.create(api.newProject('B', 'b'), w.generation);
}

test('復元結果の複製失敗は書込前に検出する', async () => {
  const adapter = new api.MemoryAdapter();
  const store = new api.FortressStore(adapter);
  const before = await populated(store);
  const faulty = load(value => {
    if (value?.generation === before.generation + 1) throw Error('snapshot failure');
    return structuredClone(value);
  });
  await assert.rejects(new faulty.FortressStore(adapter).importBackup(
    api.encodeBackup(api.emptyWorkspace()), before.generation, true), /snapshot failure/);
  assert.deepEqual(await store.read(), before);
});

test('復元の全置換には明示承認が必要で、置換前の全記録を保持できる', async () => {
  const store = new api.FortressStore(new api.MemoryAdapter());
  const before = await populated(store);
  const json = api.encodeBackup(api.emptyWorkspace());
  await assert.rejects(store.importBackup(json, before.generation), /replacement required/);
  assert.deepEqual(await store.read(), before);
  const result = await store.importBackup(json, before.generation, true);
  assert.equal(result.previousBackup, api.encodeBackup(before));
  assert.equal(result.workspace.generation, before.generation + 1);
  assert.equal(result.workspace.projects.length, 0);
  await assert.rejects(store.importBackup(json, before.generation, true), {name: 'ConflictError'});
});

test('読込後の競合をCASで拒否し再実行しない', async () => {
  const adapter = new api.MemoryAdapter();
  const store = new api.FortressStore(adapter);
  const before = await populated(store);
  let calls = 0;
  const racing = new api.FortressStore({
    read: () => adapter.read(),
    async compareAndSwap(expected, data) {
      calls++;
      await store.deleteProject('b', expected);
      return adapter.compareAndSwap(expected, data);
    }
  });
  await assert.rejects(racing.importBackup(api.encodeBackup(before), before.generation, true),
    {name: 'ConflictError'});
  assert.equal(calls, 1);
  assert.deepEqual((await store.read()).deletedProjects[0], before.projects[1]);
});

test('履歴復元は末尾へ追加し、復元版も選べる。削除済みと他現場を保持', async () => {
  const store = new api.FortressStore(new api.MemoryAdapter());
  const w = await populated(store);
  const deleted = await store.deleteProject('b', w.generation);
  let next = await store.restoreRevision('a', 0, deleted.generation);
  await assert.rejects(store.restoreRevision('a', 1, deleted.generation), {name: 'ConflictError'});
  await assert.rejects(store.restoreRevision('a', 90, next.generation), /not found/);
  next = await store.restoreRevision('a', 2, next.generation);
  assert.deepEqual(next.projects[0].history.slice(0, 2), w.projects[0].history);
  assert.equal(next.projects[0].history[3].restoredFrom, 2);
  assert.equal(next.projects[0].current.project.name, 'A');
  assert.deepEqual((await store.restoreProject('b', next.generation)).projects[1], w.projects[1]);
});

test('異常な現在版・復元元・重複ID・欠番は拒否し、保存済みデータを変更しない', async () => {
  const store = new api.FortressStore(new api.MemoryAdapter());
  const w = await populated(store);
  const valid = await store.restoreRevision('a', 0, w.generation);
  for (const damage of [
    x => x.projects[0].current.project.name = '不一致',
    x => x.projects[0].history[2].restoredFrom = 1,
    x => x.projects[0].history[1].savedAt = 'bad',
    x => x.projects[0].history.splice(1, 1),
    x => x.deletedProjects = [x.projects[0]],
    x => x.schemaVersion = 2,
  ]) {
    const b = JSON.parse(api.encodeBackup(valid));
    damage(b.workspace);
    await assert.rejects(store.importBackup(JSON.stringify(b), valid.generation, true), {name:'DataError'});
    assert.deepEqual(await store.read(), valid);
  }
});

test('単独と数量連携の売上・材料・見積参照、マスター、削除済み履歴を往復', async () => {
  const store = new api.FortressStore(new api.MemoryAdapter());
  const p = api.newProject('両モード', 'p');
  const material = {id:'m', name:'材料', capacityMl:4000, color:null, packageUnit:'缶',
    purchasePrice:1000, priceBasis:'exclusive', taxCategory:'standard10', lossPercent:0};
  p.calc.defaults = {depthMm:10, material, primer:null};
  p.calc.manualDefaults = {depthMm:5, material:{...material, purchasePrice:2000}, primer:null};
  p.counters.push({id:'a', projectId:'p', groupId:null, itemId:'i', itemName:'目地',
    widthMm:10, mode:'linear', lengthMm:10000, count:2});
  p.calc.manualLines.push({id:'b', itemName:'単独', widthMm:10, unit:'m', quantity:40});
  for (const [mode, price] of [['linked',650], ['manual',500]]) {
    api.switchSalesMode(p,mode);
    p.sales = api.createSalesDraft(api.resolveSources(p).value, price, 'exclusive');
    p.sales.lines[0].taxCategory = 'standard10';
  }
  const w = await store.create(p,0);
  const draft = w.projects[0].current;
  draft.calc.manualLines[0].quantity = 1;
  await store.save(draft,1);
  await store.create(api.newProject('削除', 'q'),2);
  await store.deleteProject('q',3);
  const saved = await store.upsertMaster({kind:'item', id:'m1', name:'品目', archived:false,
    defaultMode:'linear'},4);
  const other = new api.FortressStore(new api.MemoryAdapter());
  await other.importBackup(await store.exportBackup(),0);
  const restored = await other.restoreRevision('p',0,1);
  assert.deepEqual(restored.deletedProjects,saved.deletedProjects);
  assert.deepEqual(restored.masters,saved.masters);
  const current = restored.projects[0].current;
  for (const [mode,cost,net] of [['manual',2000,20000], ['linked',1000,13000]]) {
    api.switchSalesMode(current,mode);
    assert.equal(api.evaluateProject(current).value.materialCost.amount.value,cost);
    const q = api.createQuote(current,{documentId:'test',createdAt:'2026-01-01T00:00:00Z',
      lineRounding:'floor',taxRounding:'floor'});
    assert.equal(q.value.net,net);
  }
});
