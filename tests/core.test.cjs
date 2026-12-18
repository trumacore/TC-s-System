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

// F-003: use the public snapshot as the single source for every export.
test('日本時間の作成日と元のタイムスタンプを区別する', () => {
  for (const [createdAt, day] of [
    ['2026-12-17T14:59:59.999Z', '2026-12-17'],
    ['2026-12-17T15:00:00.000Z', '2026-12-18'],
    ['2026-12-17T22:00:00Z', '2026-12-18'],
    ['2026-12-31T23:30:00+01:00', '2027-01-01'],
    ['2028-02-28T16:00:00Z', '2028-02-29'],
  ]) {
    const q = core.createQuote(project(80000), { ...options, createdAt }).value;
    const before = core.quoteJSON(q);
    assert.ok(core.quoteHTML(core.readQuote(before)).includes('作成日 ' + day), createdAt);
    assert.equal(q.createdAt, createdAt);
    assert.equal(core.quoteJSON(q), before);
  }
});

test('単独計算で改名した明細の単価・参照と独自の売上名を保持する', () => {
  const p = project(80000);
  core.switchSalesMode(p, 'manual');
  const manual = { id: 'm', itemName: '旧工事', unit: 'm', quantity: 40, widthMm: 10 };
  p.calc.manualLines = [manual];
  p.sales = core.createSalesDraft(core.resolveSources(p).value, 650, 'exclusive');
  const line = p.sales.lines[0];
  line.taxCategory = 'standard10';
  const old = core.createQuote(p, options).value;
  core.replaceManualLine(p, { ...manual, itemName: '新工事' });
  assert.equal(core.prepareSalesPlan(p).plan.lines[0].name, '新工事');
  assert.equal(p.sales.lines[0].id, line.id);
  assert.equal(core.createQuote(p, options).value.net, 26000);
  assert.equal(old.lines[0].name, '旧工事');
  const custom = core.updateSalesLine(p, line.id, { name: '見積専用名' });
  core.replaceManualLine(custom, { ...manual, itemName: '別工事' });
  assert.equal(core.createQuote(custom, options).value.lines[0].name, '見積専用名');
  assert.equal(custom.salesArchive.lines[0].name, '目地');
});

test('同名でも明細 ID で見積名称を選び、元明細と内部キーを公開しない', () => {
  const p = project(80000, 5, 200);
  p.sales.lines[0].name = p.sales.lines[1].name;
  const id = p.sales.lines[0].id;
  p.sales.lines.reverse();
  const before = JSON.stringify(p);
  const q = core.createQuote(p, { ...options, labels: { [id]: { name: '延長分' } } }).value;
  assert.deepEqual(Array.from(q.lines, l => [l.name, l.amount]), [['部品', 1000], ['延長分', 52000]]);
  assert.equal(JSON.stringify(p), before);
  for (const output of [core.quoteHTML(q), core.quoteJSON(q), core.quoteCSV(q), core.quoteSummaryCSV(q)]) {
    assert.doesNotMatch(output, /sourceKeys|purchasePrice|projectProfit|ms2|5400|原価|利益/);
  }
});

test('税抜・税込の複数税区分と税別 CSV の金額が一致する', () => {
  const p = project(80000, 5, 200);
  p.sales.lines[1].taxCategory = 'reduced8';
  for (const [basis, net, tax, gross] of [
    ['exclusive', 53000, 5280, 58280], ['inclusive', 48199, 4801, 53000],
  ]) {
    for (const l of p.sales.lines) l.priceBasis = basis;
    const q = core.createQuote(p, options).value;
    assert.deepEqual([q.net, q.tax, q.gross], [net, tax, gross]);
    const csv = core.quoteSummaryCSV(q);
    for (const [i, label] of ['10%', '8%'].entries()) {
      const t = q.taxBreakdown[i];
      assert.ok(csv.includes('"'+label+'",'+[t.net, t.tax, t.gross].join(',')));
    }
    assert.ok(csv.includes('"合計",'+[net, tax, gross].join(',')));
  }
});

test('未指定の税区分、混合する価格区分、未確定単価を正式出力から除く', () => {
  for (const patch of [{ taxCategory: 'unspecified' }, { priceBasis: 'inclusive' }, { unitPrice: null }]) {
    const p = project(80000, 5, 200);
    Object.assign(p.sales.lines[1], patch);
    assert.equal(core.createQuote(p, options).status, 'missing');
    assert.equal(core.quantityCSV(p).status, 'ok');
  }
});

test('明細と税の端数処理を独立して適用し、変更された税集計を拒否する', () => {
  const p = project(80123);
  for (const [mode, amount, tax] of [['floor', 52079, 5207], ['ceil', 52080, 5208], ['halfUp', 52080, 5208]]) {
    const q = core.createQuote(p, { ...options, lineRounding: mode }).value;
    assert.deepEqual([q.lines[0].amount, q.tax], [amount, tax]);
  }
  const q = core.createQuote(p, { ...options, taxRounding: 'halfUp' }).value;
  assert.deepEqual([q.net, q.tax, q.gross], [52079, 5208, 57287]);
  q.taxBreakdown[0].tax = 0;
  assert.throws(() => core.quoteCSV(q));
});

test('単独計算の改名は一式・複数参照の売上名や別モードに波及しない', () => {
  const p = project(80000);
  const line = { id: 'm1', itemName: '旧工事', unit: 'm', quantity: 40, widthMm: 10 };
  p.calc.manualLines = [line, { ...line, id: 'm2' }];
  const first = core.manualKey('m1');
  const second = core.manualKey('m2');
  for (const [pricing, sourceKeys] of [['lump', [first]], ['unit', [first, second]]]) {
    const copy = structuredClone(p);
    copy.salesArchive = { mode: 'manual', excludedKeys: [], lines: [
      { ...tax, id: 'sale', name: '旧工事', pricing, sourceKeys, unitPrice: 650 },
    ] };
    core.replaceManualLine(copy, { ...line, itemName: '新工事' });
    assert.equal(copy.salesArchive.lines[0].name, '旧工事');
    assert.deepEqual(copy.sales, p.sales);
  }
});

// F-004: do not substitute known subtotals for complete material requirements.
function incompletePool() {
  const p = project(20000);
  p.counters.push({ ...p.counters[0], id: 'b', itemId: 'other', lengthMm: 30000, widthMm: null });
  p.sales = core.createSalesDraft(core.resolveSources(p).value, 650, 'exclusive');
  return p;
}

test('同一材料の幅未入力分を含めず既知額を残す', () => {
  const p = incompletePool();
  const e = core.evaluateProject(p).value;
  assert.equal(e.totalCosts.amount.status, 'missing');
  assert.equal(e.profit.projectProfit.status, 'missing');
  assert.equal(e.materialPools[0].packages.status, 'missing');
  assert.equal(e.estimate.costs.amount.value, 5400);
  assert.equal(e.estimate.profit.value, 27100);
  assert.equal(e.estimate.partial, true);
  p.counters[1].widthMm = 10;
  const complete = core.evaluateProject(p).value;
  assert.equal(complete.materialPools[0].packages.value, 1);
  assert.equal(complete.totalCosts.amount.value, 5400);
});

test('材料費の未入力・既知の0・全行未算出を区別', () => {
  const p = incompletePool();
  const cost = () => core.evaluateProject(p).value.estimate.costs.amount;
  p.calc.defaults.material.purchasePrice = null;
  assert.equal(cost().status, 'missing');
  p.calc.defaults.material.purchasePrice = 0;
  assert.equal(cost().value, 0);
  p.counters[0].widthMm = null;
  assert.equal(cost().status, 'missing');
});

test('未確定プールと独立した既知費用を一度ずつ計上し、税基準混在を拒否', () => {
  const p = incompletePool();
  p.calc.defaults.primer = { ...core.defaultPrimer(p), manualPackages: 2, purchasePrice: 1700 };
  const ev = () => core.evaluateProject(p).value;
  assert.equal(ev().estimate.costs.amount.value, 8800);
  p.calc.defaults.primer.priceBasis = 'inclusive';
  assert.equal(ev().estimate.costs.amount.status, 'missing');
  assert.notEqual(ev().estimate.profit.status, 'ok');
});

test('同じ材料の価格矛盾は欠落時も既知額に流用しない', () => {
  const p = incompletePool();
  p.calc.overrides = [{ aggregateKey: p.sales.lines[1].sourceKeys[0],
    settings: { material: { ...p.calc.defaults.material, purchasePrice: 500 } } }];
  const e = core.evaluateProject(p).value;
  assert.equal(e.materialPools[0].cost.status, 'invalid');
  assert.notEqual(e.estimate.costs.amount.status, 'ok');
});

test('参考プライマーを含む差額は単価確定後も概算', () => {
  const p = project(244000, 20);
  Object.assign(p.calc.defaults.material, { capacityMl: 4000, purchasePrice: 3000 });
  p.calc.defaults.primer = { ...core.defaultPrimer(p), purchasePrice: 2000 };
  const ev = () => core.evaluateProject(p).value;
  assert.equal(ev().estimate.profit.value, 131600);
  p.sales.lines[1].unitPrice = 200;
  assert.equal(ev().estimate.profit.value, 135600);
  assert.equal(ev().estimate.reference, true);
  assert.equal(ev().profit.projectProfit.status, 'missing');
  assert.equal(ev().totalCosts.amount.status, 'missing');
  p.calc.defaults.primer.manualPackages = 3;
  assert.equal(ev().profit.projectProfit.value, 135600);
});

test('参考値のロス・両面非多孔質・個別容量・重量・手動指定を区別', () => {
  const p = project(180000);
  const pr = p.calc.defaults.primer = { ...core.defaultPrimer(p), purchasePrice: 1700,
    substrateSides: { sideA: 'nonPorous', sideB: 'nonPorous' } };
  const pool = () => core.evaluateProject(p).value.primerPools[0];
  assert.equal(pool().packages.value, 1);
  pr.lossPercent = 10;
  assert.equal(pool().packages.value, 2);
  Object.assign(pr, { lossPercent: 0, rateMlPerM2: 100 });
  assert.equal(pool().volumeMl.value, 360);
  assert.equal(pool().reference, false);
  Object.assign(pr, { rateMlPerM2: null, massRateGPerM2: 300, densityGPerMl: 2 });
  assert.equal(pool().volumeMl.value, 540);
  pr.densityGPerMl = null;
  assert.equal(pool().cost.status, 'missing');
  pr.manualPackages = 0;
  assert.equal(pool().cost.value, 0);
});

test('個数の除外と明示使用量の矛盾は原価計算を止め、既存記録は保持', () => {
  const p = project(80000, 5, 200);
  const settings = { quantityCostExcluded: true, mlPerUnit: 500 };
  p.calc.overrides = [{ aggregateKey: p.sales.lines[1].sourceKeys[0], settings }];
  for (const usage of [500, 0]) {
    settings.mlPerUnit = usage;
    const before = structuredClone(p);
    const e = core.evaluateProject(p).value;
    assert.equal(e.materialCost.amount.status, 'invalid');
    assert.notEqual(e.estimate.profit.status, 'ok');
    assert.deepEqual(p, before);
  }
  settings.mlPerUnit = null;
  assert.equal(core.evaluateProject(p).value.materialCost.amount.value, 10800);
  settings.quantityCostExcluded = false;
  assert.equal(core.evaluateProject(p).value.materialCost.amount.status, 'missing');
  settings.mlPerUnit = 500;
  assert.equal(core.evaluateProject(p).value.materialCost.amount.value, 16200);
});

test('不完全なプールでも対象行を合算してから端数を処理', () => {
  const p = incompletePool();
  p.counters[0].lengthMm = 6021;
  p.counters.push({ ...p.counters[0], id: 'c', itemId: 'third', lengthMm: 639 });
  for (const c of [p.counters[0], p.counters[2]]) c.widthMm = 5;
  Object.assign(p.calc.defaults.material, { capacityMl: 333, purchasePrice: 900 });
  const ev = () => core.evaluateProject(p).value;
  assert.equal(ev().materialPools[0].known.volumeMl.value, 333);
  assert.equal(ev().estimate.costs.amount.value, 900);
  p.counters[2].lengthMm = 639.001;
  assert.equal(ev().estimate.costs.amount.value, 1800);
  p.counters[2].lengthMm = 639;
  p.calc.defaults.material.lossPercent = 1;
  assert.equal(ev().estimate.costs.amount.value, 1800);
  p.counters[2].materialSpec = { type: 'MS2', color: '白', capacityMl: 333, lossPercent: 0 };
  assert.equal(ev().materialPools.length, 2);
  assert.equal(ev().estimate.costs.amount.value, 900);
});

test('参考値と個別指定の混在・除外・個別指定のみを区別', () => {
  const p = project(90000);
  p.counters.push({ ...p.counters[0], id: 'b', itemId: 'other', lengthMm: 50000 });
  const src = core.resolveSources(p).value;
  p.sales = core.createSalesDraft(src, 650, 'exclusive');
  const primer = p.calc.defaults.primer = { ...core.defaultPrimer(p), purchasePrice: 1700 };
  const specific = { ...primer, rateMlPerM2: 100 };
  p.calc.overrides = [{ aggregateKey: src.lines[1].key, settings: { primer: specific } }];
  const ev = () => core.evaluateProject(p).value;
  assert.equal(ev().primerPools[0].volumeMl.value, 600);
  assert.equal(ev().estimate.reference, true);
  p.calc.overrides.push({ aggregateKey: src.lines[0].key, settings: { primer: null } });
  assert.equal(ev().primerCost.amount.status, 'missing');
  assert.equal(ev().estimate.reference, false);
  assert.equal(ev().estimate.partial, true);
  p.calc.overrides[1].settings.primer = specific;
  assert.equal(ev().primerPools[0].volumeMl.value, 280);
  assert.equal(ev().estimate.reference, false);
  assert.equal(ev().profit.projectProfit.status, 'ok');
});

test('参考値の概算も売上と費用の税込・税抜が違えば利益は非表示', () => {
  const p = project(90000);
  p.calc.defaults.primer = { ...core.defaultPrimer(p), purchasePrice: 1700 };
  p.sales.lines[0].priceBasis = 'inclusive';
  assert.equal(core.evaluateProject(p).value.estimate.profit.status, 'missing');
});
