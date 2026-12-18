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
