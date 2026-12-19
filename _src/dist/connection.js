"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.manualKey = void 0;
exports.resolveSources = resolveSources;
exports.resolveSettings = resolveSettings;
exports.setSalesPlan = setSalesPlan;
exports.updateSalesLine = updateSalesLine;
exports.evaluateSales = evaluateSales;
exports.createSalesDraft = createSalesDraft;
exports.evaluateProject = evaluateProject;
const decimal_js_1 = require("./decimal.js");
const takeoff_js_1 = require("./takeoff.js");
const calc_js_1 = require("./calc.js");
const model_js_1 = require("./model.js");
const storage_validation_js_1 = require("./storage-validation.js");
const manualKey = (id) => JSON.stringify(['manual', id]);
exports.manualKey = manualKey;
function resolveSources(p) {
    if (p.calc.mode === 'manual')
        return (0, model_js_1.ok)({ mode: 'manual', complete: p.calc.manualLines.every(l => l.quantity !== null), takeoff: null, lines: p.calc.manualLines.map(l => ({ key: (0, exports.manualKey)(l.id), name: l.itemName, widthMm: l.widthMm, ...(l.depthMm != null ? {depthMm:l.depthMm} : {}), ...(l.materialSpec ? {materialSpec:structuredClone(l.materialSpec)} : {}), quantity: l.quantity, unit: l.unit.trim(), sourceIds: [l.id] })) });
    const s = (0, takeoff_js_1.aggregateProject)(p.project, p.groups, p.counters);
    if (s.status !== 'ok')
        return s;
    const lines = s.value.lines.map(l => ({ key: l.key, name: l.itemName, widthMm: l.widthMm, ...(l.depthMm != null ? { depthMm: l.depthMm } : {}), ...(l.materialSpec ? {materialSpec:structuredClone(l.materialSpec)} : {}), quantity: l.quantity, unit: l.unit, sourceIds: l.sourceIds }));
    // A previously configured counter that reaches zero remains a zero-quantity source, not a stale/deleted source.
    const retained = new Set([...p.calc.overrides.map(o => o.aggregateKey), ...(p.sales?.mode === 'linked' ? [...p.sales.lines.flatMap(x => x.sourceKeys), ...p.sales.excludedKeys] : [])]);
    for (const c of p.counters) {
        if (c.count !== 0 || s.value.issues.some(x => x.counterId === c.id))
            continue;
        const r = (0, takeoff_js_1.measure)(c);
        if (r.status !== 'ok')
            continue;
        const key = (0, takeoff_js_1.counterAggregateKey)(c, r.value.unit);
        if (!retained.has(key))
            continue;
        const found = lines.find(l => l.key === key);
        if (found) {
            found.sourceIds.push(c.id);
            continue;
        }
        lines.push({ key, name: c.itemName, widthMm: c.widthMm, ...(r.value.unit === 'm' && c.depthMm != null ? { depthMm: c.depthMm } : {}), ...(c.materialSpec && [c.materialSpec.type,c.materialSpec.color,c.materialSpec.capacityMl,c.materialSpec.lossPercent].some(x=>x!=null) ? {materialSpec:structuredClone(c.materialSpec)} : {}), quantity: 0, unit: r.value.unit, sourceIds: [c.id] });
    }
    return (0, model_js_1.ok)({ mode: 'linked', complete: s.value.complete, takeoff: s.value, lines });
}
/** Resolve missing override keys by inheritance; explicit null clears the inherited value. */
// Legacy manual projects with actual manual lines keep a snapshot of their old defaults.
function calcDefaults(p, mode = p.calc.mode) {
    if (mode !== 'manual') return p.calc.defaults;
    return p.calc.manualDefaults ?? (p.calc.manualLines.length ? p.calc.defaults : {depthMm:null,material:null,primer:null});
}
exports.calcDefaults = calcDefaults;
function separateCalcDefaults(p) {
    if (!p.calc.manualDefaults) p.calc.manualDefaults = structuredClone(calcDefaults(p,'manual'));
    return p;
}
exports.separateCalcDefaults = separateCalcDefaults;
// Suggested length is a snapshot of the active calculation mode; individual units are excluded.
function subcontractLength(p){
 const r=resolveSources(p);if(r.status!=='ok')return r;
 return sourceLength(r.value);
}
function sourceLength(source){
 const lines=source.lines.filter(l=>l.unit==='m'&&l.quantity!=null);
 if(!lines.length)return (0,model_js_1.missing)('lengthM');
 try{return (0,model_js_1.ok)(lines.reduce((sum,l)=>sum.add((0,decimal_js_1.D)(l.quantity)),(0,decimal_js_1.D)(0)).number());}
 catch{return (0,model_js_1.invalid)('numericRange');}
}
exports.subcontractLength=subcontractLength;
function resolveSettings(p, key) {
    const o = p.calc.overrides.find(x => x.aggregateKey === key)?.settings;
    return structuredClone({ ...calcDefaults(p), ...o });
}
const combine = (results) => {
    const bad = results.find(x => x.status === 'invalid') ?? results.find(x => x.status === 'missing');
    if (bad)
        return bad;
    try {
        return (0, model_js_1.ok)(results.reduce((a, x) => a.add((0, decimal_js_1.D)(x.value)), (0, decimal_js_1.D)(0)).number());
    }
    catch {
        return (0, model_js_1.invalid)('numericRange');
    }
};
const sumMoney = (entries, fallback) => {
    const basis = entries[0]?.basis ?? fallback;
    return { basis, amount: (0, calc_js_1.sumMoney)(entries, basis) };
};
/** Both Calc and future Output edit the same plan; no mutation of Takeoff or costs. */
function setSalesPlan(p,plan){
 const next=structuredClone(p);
 if(next.sales&&next.sales.mode!==plan.mode)next.salesArchive=next.sales;
 else if(next.salesArchive?.mode===plan.mode)delete next.salesArchive;
 next.sales=structuredClone(plan);
 (0,storage_validation_js_1.validateProjectData)(next);return next;
}
function switchSalesMode(p,mode){
 if(!['linked','manual'].includes(mode))throw Error('Invalid calculation mode');
 const plans=[p.sales,p.salesArchive].filter(Boolean);
 const active=plans.find(x=>x.mode===mode),inactive=plans.find(x=>x.mode!==mode);
 if(active)p.sales=structuredClone(active);else delete p.sales;
 if(inactive)p.salesArchive=structuredClone(inactive);else delete p.salesArchive;
 p.calc.mode=mode;return p;
}
exports.switchSalesMode=switchSalesMode;
// Reconcile explicitly before saving: never attach an old price to a different source.
function prepareSalesPlan(p){
 const src=resolveSources(p);if(src.status!=='ok')throw Error('Cannot resolve sales sources');
 const sources=src.value,byKey=new Map(sources.lines.map(l=>[l.key,l]));
 const old=[p.sales,p.salesArchive].find(x=>x?.mode===sources.mode);
 const basis=old?.lines.length&&old.lines.every(l=>l.priceBasis===old.lines[0].priceBasis)?old.lines[0].priceBasis:old?.lines.length?'unspecified':'exclusive';
 const plan={mode:sources.mode,lines:[],excludedKeys:[]};
 const used=new Set(),ids=new Set(old?.lines.map(l=>l.id)??[]);let changed=false;
 if(old){
  for(const k of old.excludedKeys){if(byKey.has(k)){plan.excludedKeys.push(k);used.add(k);}else changed=true;}
  for(const l of old.lines){
   const refs=l.sourceKeys.filter(k=>byKey.has(k)&&!used.has(k));
   if(!refs.length&&l.sourceKeys.length){changed=true;continue;}
   if(l.pricing==='unit'&&(!refs.length||refs.some(k=>byKey.get(k).unit!==byKey.get(refs[0]).unit))){changed=true;continue;}
   const partial=refs.length!==l.sourceKeys.length;
   if(partial)changed=true;
   plan.lines.push({...structuredClone(l),sourceKeys:refs,unitPrice:partial?null:l.unitPrice});refs.forEach(k=>used.add(k));
  }
 }
 for(const l of sources.lines)if(!used.has(l.key)){
  let id=JSON.stringify(['sale',l.key]);while(ids.has(id))id+='-new';ids.add(id);
  plan.lines.push({id,sourceKeys:[l.key],name:l.name,pricing:'unit',unitPrice:null,priceBasis:basis,taxCategory:'unspecified'});changed=true;
 }
 return {plan,changed:!!old&&changed,source:sources};
}
exports.prepareSalesPlan=prepareSalesPlan;
function updateSalesLine(p, id, patch) {
    if (!p.sales || !p.sales.lines.some(l => l.id === id))
        throw new Error('Sales line not found');
    const { name, unitPrice, priceBasis, taxCategory } = patch;
    const changes = { ...(name !== undefined ? { name } : {}), ...(unitPrice !== undefined ? { unitPrice } : {}), ...(priceBasis !== undefined ? { priceBasis } : {}), ...(taxCategory !== undefined ? { taxCategory } : {}) };
    return setSalesPlan(p, { ...p.sales, lines: p.sales.lines.map(l => l.id === id ? { ...l, ...changes } : l) });
}
// Preserve identity, without reinterpreting existing unit prices or unit usage.
function replaceManualLine(p,line){
 const i=p.calc.manualLines.findIndex(x=>x.id===line.id);
 if(i<0)throw Error('Manual line not found');
 const before=p.calc.manualLines[i],key=(0,exports.manualKey)(line.id);
 const unitChanged=before.unit.trim()!==line.unit.trim();
 // Only an explicit source edit may rename a matching, single-source default sale.
 for(const plan of [p.sales,p.salesArchive]){
  if(plan?.mode!=='manual')continue;
  for(const sale of plan.lines){
   if(sale.pricing!=='unit'||!sale.sourceKeys.includes(key))continue;
   if(unitChanged)sale.unitPrice=null;
   if(before.itemName!==line.itemName&&sale.sourceKeys.length===1&&sale.name===before.itemName)
    sale.name=line.itemName;
  }
 }
 if(unitChanged){
  const o=p.calc.overrides.find(x=>x.aggregateKey===key);
  if(o){delete o.settings.mlPerUnit;delete o.settings.quantityCostExcluded;if(!Object.keys(o.settings).length)p.calc.overrides=p.calc.overrides.filter(x=>x!==o);}
 }
 p.calc.manualLines[i]=structuredClone(line);return p;
}
exports.replaceManualLine=replaceManualLine;
function discardStaleOverrides(p,keys){
 const e=evaluateProject(p);if(e.status!=='ok')throw Error('Cannot resolve overrides');
 const allowed=new Set(e.value.issues.relevantStale),selected=new Set(keys);
 if([...selected].some(k=>!allowed.has(k)))throw Error('Override is not stale in active mode');
 p.calc.overrides=p.calc.overrides.filter(o=>!selected.has(o.aggregateKey));return p;
}
exports.discardStaleOverrides=discardStaleOverrides;
function evaluateSales(s, plan) {
    const lines = [];
    const issues = [];
    const used = new Set();
    const sources = new Map(s.lines.map(l => [l.key, l]));
    if (!plan || plan.mode !== s.mode)
        return { lines, issues: [!plan ? 'salesPlanMissing' : 'salesModeMismatch'], revenue: { amount: (0, model_js_1.missing)('salesPlan'), basis: 'unspecified' } };
    for (const key of plan.excludedKeys) {
        if (used.has(key))
            issues.push('duplicateSource:' + key);
        used.add(key);
        if (!sources.has(key))
            issues.push('staleExclusion:' + key);
    }
    for (const l of plan.lines) {
        const refs = [];
        let broken = false;
        for (const key of l.sourceKeys) {
            if (used.has(key)) {
                issues.push('duplicateSource:' + key);
                broken = true;
            }
            used.add(key);
            const src = sources.get(key);
            if (!src) {
                issues.push('staleSource:' + key);
                broken = true;
            }
            else
                refs.push(src);
        }
        const mixed = l.pricing === 'unit' && (l.sourceKeys.length === 0 || refs.some(x => x.unit !== refs[0]?.unit));
        if (mixed) {
            issues.push('mixedOrMissingUnit:' + l.id);
            broken = true;
        }
        const qty = broken ? (0, model_js_1.invalid)('salesSource') : l.pricing === 'lump' ? (0, model_js_1.ok)(1) : combine(refs.map(x => x.quantity === null ? (0, model_js_1.missing)('quantity') : (0, model_js_1.ok)(x.quantity)));
        const amount = qty.status === 'ok' ? (0, calc_js_1.calculateLineAmount)(qty.value, l.unitPrice) : qty;
        lines.push({ id: l.id, name: l.name, sourceKeys: [...l.sourceKeys], quantity: qty, unit: l.pricing === 'lump' ? '式' : refs[0]?.unit ?? null, unitPrice: l.unitPrice, amount, priceBasis: l.priceBasis, taxCategory: l.taxCategory });
    }
    for (const key of sources.keys())
        if (!used.has(key))
            issues.push('unassignedSource:' + key);
    if (!s.complete)
        issues.push('incompleteSource');
    const money = sumMoney(lines.map(l => ({ amount: l.amount, basis: l.priceBasis })), 'unspecified');
    if (issues.length)
        money.amount = issues.some(x => x.startsWith('duplicate') || x.startsWith('mixed')) ? (0, model_js_1.invalid)('salesCoverage') : (0, model_js_1.missing)('salesCoverage');
    return { lines, issues, revenue: money };
}
/** Creates draft line-by-line pricing; user may then combine sources or use a lump sum. */
function createSalesDraft(s, unitPrice = null, priceBasis = 'unspecified') {
    return { mode: s.mode, excludedKeys: [], lines: s.lines.map(x => ({ id: JSON.stringify(['sale', x.key]), sourceKeys: [x.key], name: x.name, pricing: 'unit', unitPrice, priceBasis, taxCategory: 'unspecified' })) };
}
function primerPools(uses) {
    const groups = new Map();
    for (const x of uses) {
        const a = groups.get(x.key) ?? [];
        a.push(x);
        groups.set(x.key, a);
    }
    return [...groups].map(([key, ls]) => {
        const p = ls[0].primer;
        const area = combine(ls.map(x => (0, calc_js_1.calculatePrimer)({ ...x.primer, depthMm: x.depth, lengthM: x.length, manualPackages: null }).areaM2));
        let sum = (0, decimal_js_1.D)(0);
        const inputs = ls.map(x => (0, calc_js_1.calculatePrimer)({ ...x.primer, depthMm: x.depth, lengthM: x.length, manualPackages: null }).volumeMl);
        let volume = combine(inputs);
        let auto = (0, model_js_1.missing)('capacityMl');
        if (volume.status === 'ok')
            try {
                for (const x of ls)
                    sum = sum.add((0, calc_js_1.primerVolumeDecimal)(x.depth, x.length, x.primer.rateMlPerM2, x.primer));
                volume = (0, model_js_1.ok)(sum.number());
                if (p.capacityMl !== null)
                    auto = (0, model_js_1.ok)(sum.div((0, decimal_js_1.D)(p.capacityMl)).ceil());
            }
            catch {
                volume = (0, model_js_1.invalid)('numericRange');
                auto = volume;
            }
        else
            auto = volume;
        const manualConflict = ls.some(x => x.primer.manualPackages !== p.manualPackages);
        const packages = manualConflict ? (0, model_js_1.invalid)('primerManualConflict') : p.manualPackages !== null ? (0, model_js_1.ok)(p.manualPackages) : auto;
        const priceConflict = ls.some(x => x.primer.purchasePrice !== p.purchasePrice || x.primer.priceBasis !== p.priceBasis || x.primer.taxCategory !== p.taxCategory);
        const cost = priceConflict ? (0, model_js_1.invalid)('priceConflict') : packages.status === 'ok' ? (0, calc_js_1.calculateLineAmount)(packages.value, p.purchasePrice) : packages;
        return { poolId: key, productId: p.id, name: p.name, areaM2: area, volumeMl: volume, automaticPackages: auto, packages, cost, basis: p.priceBasis, reference: p.manualPackages===null&&ls.some(x=>(0,calc_js_1.usesPrimerReference)(x.primer)) };
    });
}
// Material identity and geometry are independent. A new selection can calculate
// volume/packages without price or master, but must never borrow an incompatible price.
function resolveLineMaterial(l, base) {
    const a = l.materialSpec;
    if (!a || ![a.type,a.color,a.capacityMl,a.lossPercent].some(x=>x!=null)) return base;
    const type = a.type?.trim() ?? null;
    const typeMatches = !!base && (type === null || type === base.id || type === base.name);
    const color = a.color?.trim() ?? (typeMatches ? base.color : null);
    const cap = a.capacityMl ?? (typeMatches || base?.name === '共通材料' ? base.capacityMl : null);
    const exact = typeMatches && color === base.color && cap === base.capacityMl;
    return {
        id: typeMatches ? base.id : type !== null ? JSON.stringify(['material-type',type]) : JSON.stringify(['unassigned-material',l.key]),
        name: typeMatches ? base.name : type ?? '材料未指定',
        color, capacityMl:cap,
        purchasePrice: exact ? base.purchasePrice : null,
        packageUnit: typeMatches && cap === base.capacityMl ? base.packageUnit : cap === 333 ? '本' : cap === 4000 || cap === 6000 ? '缶' : '容器',
        lossPercent: a.lossPercent ?? (typeMatches || base?.name === '共通材料' ? base.lossPercent : null) ?? 0,
        priceBasis: exact ? base.priceBasis : 'unspecified',
        taxCategory: exact ? base.taxCategory : 'unspecified'
    };
}
// Optional expenses are scoped to the active calculation mode. Old projects
// with existing settings retain them; new optional modules begin disabled.
function calcCostLines(p){return p.calc.mode==='manual'?(p.calc.manualCosts??(p.calc.manualLines.length?p.calc.costs:[])):p.calc.costs;}
function calcMaterialPrices(p){return (p.calc.mode==='manual'?p.calc.manualMaterialPrices:p.calc.materialPrices)??[];}
function calcFeatures(p){
 const explicit=p.calc.mode==='manual'?p.calc.manualCostFeatures:p.calc.costFeatures;
 if(explicit)return {...explicit,subcontract:explicit.subcontract??calcCostLines(p).some(x=>x.category==='subcontract')};
 const lines=calcCostLines(p),defaults=calcDefaults(p);
 const mode=p.calc.mode;
 const hasPrimer=!!defaults.primer||p.calc.overrides.some(o=>{if(!o.settings.primer)return false;try{return (JSON.parse(o.aggregateKey)[0]==='manual')===(mode==='manual')}catch{return mode==='linked'}});
 return {primer:hasPrimer,construction:lines.some(x=>x.category==='construction'),site:lines.some(x=>x.category==='site'),subcontract:lines.some(x=>x.category==='subcontract')};
}
function separateCostModes(p){
 if(!p.calc.manualCosts)p.calc.manualCosts=structuredClone(p.calc.manualLines.length?p.calc.costs:[]);
 if(!p.calc.costFeatures)p.calc.costFeatures=calcFeatures({...p,calc:{...p.calc,mode:'linked'}});
 if(!p.calc.manualCostFeatures)p.calc.manualCostFeatures=calcFeatures({...p,calc:{...p.calc,mode:'manual'}});
 return p;
}
exports.calcCostLines=calcCostLines;exports.calcMaterialPrices=calcMaterialPrices;exports.calcFeatures=calcFeatures;exports.separateCostModes=separateCostModes;
// Separate advisory totals from strict sales/quote and accounting results.
// Missing inputs are omitted, never saved or represented as zero.
function knownMoney(entries,strict,blocked=false){
 if(strict.amount.status==='ok')return {...strict,partial:false};
 if(blocked||strict.amount.status==='invalid'||entries.some(x=>x.amount.status==='invalid'))return {...strict,partial:false};
 const known=entries.filter(x=>x.amount.status==='ok');
 if(!known.length)return {...strict,partial:false};
 const basis=known[0].basis;
 if(basis==='unspecified'||known.some(x=>x.basis!==basis))return {basis:'unspecified',amount:(0,model_js_1.missing)('commonPriceBasis'),partial:false};
 const amount=(0,calc_js_1.sumMoney)(known,basis);
 return {basis,amount,partial:amount.status==='ok'};
}
function estimateProject(sales,totalCosts,costEntries,strictProfit,blocked,reference){
 const revenue=knownMoney(sales.lines.map(l=>({amount:l.amount,basis:l.priceBasis})),sales.revenue,sales.issues.some(x=>/^(duplicate|mixed|stale)/.test(x)));
 const costs=knownMoney(costEntries,totalCosts,blocked);
 let profit=strictProfit.projectProfit,margin=strictProfit.projectMargin;
 const partial=revenue.partial||costs.partial;
 if((partial||reference)&&!blocked&&profit.status!=='invalid'&&revenue.amount.status==='ok'&&costs.amount.status==='ok'){
  const zero={basis:costs.basis,amount:(0,model_js_1.ok)(0)};
  const result=(0,calc_js_1.calculateProfit)(revenue,costs,zero);
  profit=result.projectProfit;margin=result.projectMargin;
 }
 return {revenue,costs,profit,margin,reference,partial:partial&&profit.status==='ok'};
}
function defaultPrimer(p){
 return {id:JSON.stringify(['primer',p.project.id,p.calc.mode,'プライマー']),name:'プライマー',rateMlPerM2:null,capacityMl:500,purchasePrice:null,manualPackages:null,priceBasis:'exclusive',taxCategory:'standard10',lossPercent:0};
}
exports.defaultPrimer=defaultPrimer;
function evaluateProject(p) {
    (0, storage_validation_js_1.validateProjectData)(p);
    const source = resolveSources(p);
    if (source.status !== 'ok')
        return source;
    const s = source.value;
    const features=calcFeatures(p),prices=calcMaterialPrices(p),costLines=calcCostLines(p);
    const pools = [];
    const primerUses = [];
    const missingSeal = [];
    const missingPrimer = [];
    const omittedQuantity = [];
    const excludedQuantity = [], conflictingQuantity = [];
    const rows = s.lines.map(l => {
        const settings = resolveSettings(p, l.key), override=p.calc.overrides.find(o=>o.aggregateKey===l.key)?.settings, pr = features.primer?(settings.primer??(override&&Object.hasOwn(override,'primer')?null:defaultPrimer(p))):null;
        const m = resolveLineMaterial(l, settings.material);
        if (m) m.packageUnit = m.capacityMl === 4000 || m.capacityMl === 6000 ? '缶' : m.capacityMl === 333 || (m.capacityMl != null && ['MS1','SR1'].includes(m.name)) ? '本' : m.packageUnit;
        settings.material = m;
        // Explicit Takeoff geometry wins; old/manual sources retain existing Calc inheritance.
        if (l.unit === 'm' && l.depthMm != null) settings.depthMm = l.depthMm;
        const isLength = l.unit === 'm';
        const usage = isLength ? { kind: 'length', widthMm: l.widthMm, depthMm: settings.depthMm, lengthM: l.quantity } : { kind: 'quantity', quantity: l.quantity, mlPerUnit: settings.mlPerUnit ?? null };
        const rowSeal = isLength ? (0, calc_js_1.calculateSealant)({ widthMm: l.widthMm, depthMm: settings.depthMm, lengthM: l.quantity, capacityMl: m?.capacityMl ?? null, lossPercent: m?.lossPercent ?? null, purchasePrice: m?.purchasePrice ?? null }) : null;
        const quantityVolume = isLength ? null : (0, calc_js_1.calculateQuantityUsage)(l.quantity, settings.mlPerUnit ?? null);
        if (!isLength && settings.quantityCostExcluded === true && settings.mlPerUnit != null) {
            conflictingQuantity.push(l.key);
        }
        else if (!isLength && settings.quantityCostExcluded !== false && settings.mlPerUnit == null) {
            excludedQuantity.push(l.key);
        }
        else if (isLength || settings.mlPerUnit != null) {
            if (!m)
                missingSeal.push(l.key);
            else
                pools.push({ sourceKey: l.key, poolId: JSON.stringify([m.id, m.color, m.capacityMl, m.packageUnit, ...(l.materialSpec && m.color === null ? [l.key] : [])]), productId: m.id, color: m.color, capacityMl: m.capacityMl, packageUnit: m.packageUnit, purchasePrice: m.purchasePrice, priceBasis: m.priceBasis, taxCategory: m.taxCategory, usage, lossPercent: m.lossPercent });
        }
        else
            omittedQuantity.push(l.key);
        if (isLength && features.primer) {
            if (!pr)
                missingPrimer.push(l.key);
            else
                primerUses.push({ key: JSON.stringify([pr.id, pr.capacityMl]), primer: pr, depth: settings.depthMm, length: l.quantity });
        }
        return { ...l, settings, sealant: rowSeal, quantityVolume };
    });
    // Price is keyed to material identity rather than copied into each measurement.
    for(const a of pools){const price=prices.find(v=>v.poolId===a.poolId);if(price)Object.assign(a,{purchasePrice:price.purchasePrice,priceBasis:price.priceBasis,taxCategory:price.taxCategory});}
    const materialPools = (0, calc_js_1.calculateMaterialPools)(pools).map(x => { const a = pools.find(l => l.poolId === x.poolId); const same=pools.filter(v=>v.poolId===x.poolId).every(v=>v.purchasePrice===a.purchasePrice&&v.priceBasis===a.priceBasis&&v.taxCategory===a.taxCategory);return { ...x, productId: a.productId, color: a.color, capacityMl: a.capacityMl, packageUnit: a.packageUnit, basis: a.priceBasis,purchasePrice:same?a.purchasePrice:null,taxCategory:a.taxCategory }; });
    if(features.primer&&!s.lines.some(l=>l.unit==='m')){
        const pr=calcDefaults(p).primer;if(pr?.manualPackages!=null)primerUses.push({key:JSON.stringify([pr.id,pr.capacityMl]),primer:pr,depth:1,length:0});
        // No length-based work: automatic primer does not apply; explicit manual count is supported.
    }
    const primers = primerPools(primerUses);
    const sales = evaluateSales(s, p.sales);
    const enabledCosts=costLines.filter(x=>features[x.category]);
    const materialEntries=materialPools.map(x=>({amount:x.known?.cost??x.cost,basis:x.basis}));
    const moneyEntries=[...materialEntries,...primers.map(x=>({amount:x.cost,basis:x.basis})),...enabledCosts.map(calc_js_1.costLineAmount)];
    const costBasis=moneyEntries.find(x=>x.basis!=='unspecified')?.basis??(sales.revenue.basis!=='unspecified'?sales.revenue.basis:'exclusive');
    const sealantMoney = sumMoney(materialPools.map(x => ({ amount: x.cost, basis: x.basis })), costBasis);
    const primerMoney = sumMoney(primers.map(x => ({ amount: x.cost, basis: x.basis })), costBasis);
    if (missingSeal.length || !s.complete || omittedQuantity.length)
        sealantMoney.amount = (0, model_js_1.missing)('unresolvedMaterialScope');
    if (conflictingQuantity.length)
        sealantMoney.amount = (0, model_js_1.invalid)('quantityCostConflict');
    if (features.primer&&(missingPrimer.length || !s.complete))
        primerMoney.amount = (0, model_js_1.missing)('unresolvedPrimerScope');
    function categoryEntries(k){const a=enabledCosts.filter(x=>x.category===k).map(calc_js_1.costLineAmount);return features[k]&&!a.length?[{amount:(0,model_js_1.missing)('costEntry'),basis:costBasis}]:a;}
    const legacy=categoryEntries('construction'),subcontract=categoryEntries('subcontract'),construction=[...legacy,...subcontract],site=categoryEntries('site');
    const constructionMoney=sumMoney(construction,costBasis),siteMoney=sumMoney(site,costBasis),subcontractMoney=sumMoney(subcontract,costBasis),legacyMoney=sumMoney(legacy,costBasis);
    // Keep individually calculable primer costs, but do not confirm a project
    // total or profit when it relies on reference coverage.
    const reference = primers.some(x => x.reference && x.cost.status === 'ok');
    const strictPrimer = reference && primerMoney.amount.status === 'ok'
        ? { basis: primerMoney.basis, amount: (0, model_js_1.missing)('primerReference') } : primerMoney;
    const baseCosts = sumMoney([sealantMoney, strictPrimer], costBasis);
    const totalCosts=sumMoney([sealantMoney,strictPrimer,constructionMoney,siteMoney],costBasis);
    // Zero disabled categories do not impose a different tax basis on an otherwise valid total.
    const profit = (0, calc_js_1.calculateProfit)(sales.revenue, sealantMoney, strictPrimer, construction,site);
    const staleOverrides = p.calc.overrides.filter(x => !s.lines.some(l => l.key === x.aggregateKey)).map(x => x.aggregateKey);
    // Do not silently confirm totals using defaults after a source key changed. Inactive-mode overrides are ignored for this warning.
    const isManualKey = (k) => {
        try {
            const a = JSON.parse(k);
            return Array.isArray(a) && a.length === 2 && a[0] === 'manual';
        }
        catch {
            return false;
        }
    };
    const relevantStale = staleOverrides.filter(k => s.mode === 'manual' ? isManualKey(k) : !isManualKey(k));
    if (relevantStale.length) {
        baseCosts.amount=(0,model_js_1.missing)('staleOverrides');totalCosts.amount=baseCosts.amount;
        profit.materialProfit = (0, model_js_1.missing)('staleOverrides');
        profit.projectProfit = (0, model_js_1.missing)('staleOverrides');
        profit.materialMargin = (0, model_js_1.missing)('staleOverrides');
        profit.projectMargin = (0, model_js_1.missing)('staleOverrides');
    }
    const advisoryCosts = strictPrimer === primerMoney ? totalCosts
        : sumMoney([sealantMoney,primerMoney,constructionMoney,siteMoney],costBasis);
    const blocked = relevantStale.length>0 || conflictingQuantity.length>0;
    const estimate=estimateProject(sales,blocked?totalCosts:advisoryCosts,moneyEntries,profit,blocked,reference);
    estimate.material=knownMoney(materialEntries,sealantMoney,blocked);
    return (0, model_js_1.ok)({ estimate, length:sourceLength(s), source: s, rows, materialPools, primerPools: primers, materialCost: sealantMoney, primerCost: primerMoney, basicCosts: baseCosts, totalCosts, constructionCost:constructionMoney,siteCost:siteMoney,subcontractCost:subcontractMoney,legacyCost:legacyMoney,features, sales, profit, issues: { missingSeal, missingPrimer, omittedQuantity, excludedQuantity, conflictingQuantity, staleOverrides, relevantStale } });
}
