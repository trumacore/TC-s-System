// F-001 の合成データで配布版の CORE をそのまま実行する。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('const modules={');
const end = html.lastIndexOf("load('web/app.js')");
assert.ok(start >= 0 && end > start, '配布版のモジュールローダーを確認してください');
const core = vm.runInNewContext(html.slice(start, end) + "load('dist/index.js')",
  { structuredClone }, { filename: 'index.html' });

const tax = { priceBasis: 'exclusive', taxCategory: 'standard10' };
const options = { documentId: 'test', createdAt: '2026-01-01T00:00:00Z',
  lineRounding: 'floor', taxRounding: 'floor' };

function project(lengthMm, pieces = 0, piecePrice = null) {
  const p = core.newProject('試験現場', 'p');
  const base = { projectId: 'p', groupId: null };
  p.counters.push({ ...base, id: 'a', itemId: 'joint', itemName: '目地',
    mode: 'linear', lengthMm, widthMm: 10, count: 1 });
  if (pieces) p.counters.push({ ...base, id: 'b', itemId: 'parts', itemName: '部品',
    mode: 'quantity', unit: '個', widthMm: null, count: pieces });
  p.calc.defaults.depthMm = 10;
  p.calc.defaults.material = { ...tax, id: 'ms2', name: 'MS2', color: '黒',
    capacityMl: 5000, purchasePrice: 5400, packageUnit: '缶', lossPercent: 0 };
  p.sales = core.createSalesDraft(core.resolveSources(p).value, 650, 'exclusive');
  p.sales.lines.forEach((line, i) => Object.assign(line, tax, { unitPrice: i ? piecePrice : 650 }));
  return structuredClone(p);
}

test('244 m と20個を区別し、概算を見積に流用しない', () => {
  const p = project(244000, 20);
  const e = core.evaluateProject(p).value;
  assert.equal(core.subcontractLength(p).value, 244);
  assert.equal(e.estimate.revenue.amount.value, 158600);
  assert.equal(e.estimate.costs.amount.value, 27000);
  assert.equal(e.estimate.profit.value, 131600);
  assert.equal(e.estimate.partial, true);
  assert.equal(core.createQuote(p, options).status, 'missing');
  p.sales.lines[1].unitPrice = 0;
  assert.equal(core.createQuote(p, options).value.net, 158600);
});

test('見積の税・明細切捨て・非公開フィールド', () => {
  const q = core.createQuote(project(80000, 5, 200), options).value;
  assert.deepEqual([q.net, q.tax, q.gross], [53000, 5300, 58300]);
  assert.doesNotMatch(core.quoteJSON(q), /purchasePrice|sourceKeys|profit/);
  assert.equal(core.createQuote(project(80123), options).value.net, 52079);
});

test('同じ材料は合算後に切り上げ、境界超過分を丸め落とさない', () => {
  const p = project(6021);
  p.counters.push({ ...p.counters[0], id: 'b', itemId: 'other', lengthMm: 639 });
  for (const c of p.counters) c.widthMm = 5;
  p.calc.defaults.material.capacityMl = 333;
  const pool = () => core.evaluateProject(p).value.materialPools[0];
  assert.equal(pool().volumeMl.value, 333);
  assert.equal(pool().packages.value, 1);
  p.counters[1].lengthMm = 639.001;
  assert.equal(pool().packages.value, 2);
});

test('プライマーの参考延長と手動缶数', () => {
  for (const [lengthMm, count] of [[90000, 1], [90001, 2], [244000, 3]]) {
    const p = project(lengthMm);
    p.calc.defaults.primer = { ...core.defaultPrimer(p), purchasePrice: 1700 };
    assert.equal(core.evaluateProject(p).value.primerPools[0].packages.value, count);
    p.calc.defaults.primer.manualPackages = 2;
    assert.equal(core.evaluateProject(p).value.primerCost.amount.value, 3400);
  }
});

test('旧形式の保存値と履歴をバックアップ・復元後も維持する', async () => {
  const p = project(2007.0000000000002);
  const store = new core.FortressStore(new core.MemoryAdapter());
  await store.create(p, 0);
  const restored = new core.FortressStore(new core.MemoryAdapter());
  await restored.importBackup(await store.exportBackup(), 0);
  const record = (await restored.read()).projects[0];
  assert.deepEqual(record.current, p);
  assert.deepEqual(record.history[0].data, p);
});

test('直接入力の単位変換で整数・小数のミリ値を維持する', () => {
  for (const [m, mm] of [[2.007, 2007], [1.015, 1015], [0.0012345, 1.2345], [1e-10, 1e-7]]) {
    assert.equal(core.metersToMillimeters(m), mm);
  }
});

test('直接入力に使えない値と保存時の桁落ちを拒否する', () => {
  for (const m of [null, 0, -1, NaN, Infinity, Number.MAX_VALUE, 1.2345678901234567]) {
    assert.throws(() => core.metersToMillimeters(m), { name: 'RangeError' });
  }
});
