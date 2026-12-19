"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calculateSealant = calculateSealant;
exports.calculatePrimer = calculatePrimer;
exports.primerVolumeDecimal = primerVolumeDecimal;
exports.calculateQuantityUsage = calculateQuantityUsage;
exports.calculateMaterialPools = calculateMaterialPools;
exports.calculateLineAmount = calculateLineAmount;
exports.sumMoney = sumMoney;
exports.costLineAmount = costLineAmount;
exports.calculateProfit = calculateProfit;
const decimal_js_1 = require("./decimal.js");
const model_js_1 = require("./model.js");
function evaluate(fields, positive, fn) {
    const v = (0, model_js_1.check)(fields, positive);
    if (v.status !== 'ok')
        return v;
    try {
        return (0, model_js_1.ok)(fn().number());
    }
    catch {
        return (0, model_js_1.invalid)('numericRange');
    }
}
// Reject amounts outside the safe magnitude or unable to round-trip as decimals.
function moneyNumber(decimal) {
    const n = decimal.number();
    if (Math.abs(n) > Number.MAX_SAFE_INTEGER) throw new RangeError('money out of range');
    const back = (0, decimal_js_1.D)(n);
    if (decimal.n * back.d !== back.n * decimal.d) throw new RangeError('money precision loss');
    return n;
}
function multiplyResult(a, b, field) {
    const v = (0, model_js_1.check)({ [field]: b });
    if (v.status !== 'ok')
        return v;
    if (a.status !== 'ok')
        return a;
    return calculateLineAmount(a.value, b);
}
function calculateSealant(x) {
    const { widthMm: w, depthMm: d, lengthM: l, capacityMl: c, purchasePrice: p } = x;
    const loss = x.lossPercent ?? 0;
    const cross = { widthMm: w, depthMm: d };
    const volume = evaluate({ ...cross, lengthM: l }, ['widthMm', 'depthMm'], () => (0, decimal_js_1.D)(w).mul((0, decimal_js_1.D)(d)).mul((0, decimal_js_1.D)(l)));
    const withLoss = evaluate({ ...cross, lengthM: l, lossPercent: loss }, ['widthMm', 'depthMm'], () => (0, decimal_js_1.D)(w).mul((0, decimal_js_1.D)(d)).mul((0, decimal_js_1.D)(l)).mul((0, decimal_js_1.D)(1).add((0, decimal_js_1.D)(loss).div((0, decimal_js_1.D)(100)))));
    const perPackage = evaluate({ ...cross, capacityMl: c }, ['widthMm', 'depthMm', 'capacityMl'], () => (0, decimal_js_1.D)(c).div((0, decimal_js_1.D)(w).mul((0, decimal_js_1.D)(d))));
    const perPackageWithLoss = evaluate({ ...cross, capacityMl: c, lossPercent: loss }, ['widthMm', 'depthMm', 'capacityMl'], () => (0, decimal_js_1.D)(c).div((0, decimal_js_1.D)(w).mul((0, decimal_js_1.D)(d)).mul((0, decimal_js_1.D)(1).add((0, decimal_js_1.D)(loss).div((0, decimal_js_1.D)(100))))));
    // Calculate the ceiling directly from original fields, without a Number roundtrip.
    const v = (0, model_js_1.check)({ ...cross, lengthM: l, capacityMl: c, lossPercent: loss }, ['widthMm', 'depthMm', 'capacityMl']);
    let count = v.status === 'ok' ? (0, model_js_1.invalid)('numericRange') : v;
    if (v.status === 'ok')
        try {
            count = (0, model_js_1.ok)((0, decimal_js_1.D)(w).mul((0, decimal_js_1.D)(d)).mul((0, decimal_js_1.D)(l)).mul((0, decimal_js_1.D)(1).add((0, decimal_js_1.D)(loss).div((0, decimal_js_1.D)(100)))).div((0, decimal_js_1.D)(c)).ceil());
        }
        catch { }
    return { volumeMl: volume, withLossMl: withLoss, metersPerPackage: perPackage, metersPerPackageWithLoss: perPackageWithLoss, packages: count, materialCost: multiplyResult(count, p, 'purchasePrice') };
}
// Shared exact-decimal geometry for both single-line and pooled primer calculations.
function primerAreaDecimal(depthMm, lengthM) {
    return (0, decimal_js_1.D)(depthMm).mul((0, decimal_js_1.D)(lengthM)).mul((0, decimal_js_1.D)(2)).div((0, decimal_js_1.D)(1000));
}
// Volume rate is the legacy input. Mass rate requires a verified positive density.
// Reference: PenguinClub general12, 500 ml / 90 m porous or 180 m nonporous, 10 mm depth, 20% loss included.
// https://www.sho-han.com/products/catalog/general12
// Generic budget estimate, not a product application specification.
function usesPrimerReference(x){return x.rateMlPerM2===null&&x.massRateGPerM2==null;}
exports.usesPrimerReference=usesPrimerReference;
function primerRateFields(x) {
    const mass = x.massRateGPerM2 != null;
    const fields = mass ? { massRateGPerM2: x.massRateGPerM2, densityGPerMl: x.densityGPerMl ?? null } : usesPrimerReference(x)?{}:{ rateMlPerM2: x.rateMlPerM2 };
    if (mass && x.rateMlPerM2 !== null) fields.rateConflict = -1;
    if (x.lossPercent !== undefined) fields.lossPercent = x.lossPercent;
    return fields;
}
// Planned volume including additive allowance; missing allowance retains legacy zero.
function primerVolumeDecimal(depthMm, lengthM, rateMlPerM2, options = {}) {
    const D = decimal_js_1.D;
    // Equivalent volume reference derived directly from coverage, not from mass.
    const ref=rateMlPerM2===null&&options.massRateGPerM2==null;
    const sideFactor=k=>options.substrateSides?.[k]==='nonPorous'?1:2;
    const rate=ref?D(500).div(D(180)).div(D(0.02)).mul(D(sideFactor('sideA')+sideFactor('sideB'))).div(D(2)):options.massRateGPerM2!=null?D(options.massRateGPerM2).div(D(options.densityGPerMl)):D(rateMlPerM2);
    return primerAreaDecimal(depthMm, lengthM).mul(rate).mul(D(1).add(D(options.lossPercent ?? 0).div(D(100))));
}
function calculatePrimer(x) {
    const { depthMm: d, lengthM: l, rateMlPerM2: r, capacityMl: c, manualPackages: m, purchasePrice: p } = x;
    const area = evaluate({ depthMm: d, lengthM: l }, ['depthMm'], () => primerAreaDecimal(d, l));
    const rateFields = primerRateFields(x);
    const volume = evaluate({ depthMm: d, lengthM: l, ...rateFields }, ['depthMm', 'densityGPerMl'], () => primerVolumeDecimal(d, l, r, x));
    const v = (0, model_js_1.check)({ depthMm: d, lengthM: l, ...rateFields, capacityMl: c }, ['depthMm', 'capacityMl', 'densityGPerMl']);
    let auto = v.status === 'ok' ? (0, model_js_1.invalid)('numericRange') : v;
    if (v.status === 'ok')
        try {
            auto = (0, model_js_1.ok)(primerVolumeDecimal(d, l, r, x).div((0, decimal_js_1.D)(c)).ceil());
        }
        catch { }
    const count = m === null ? auto : Number.isSafeInteger(m) && m >= 0 ? (0, model_js_1.ok)(m) : (0, model_js_1.invalid)('manualPackages');
    return { areaM2: area, volumeMl: volume, automaticPackages: auto, packages: count, primerCost: multiplyResult(count, p, 'purchasePrice') };
}
function calculateQuantityUsage(quantity, mlPerUnit) { return evaluate({ quantity, mlPerUnit }, [], () => (0, decimal_js_1.D)(quantity).mul((0, decimal_js_1.D)(mlPerUnit))); }
function calculateMaterialPools(lines) {
    const groups = new Map();
    for (const l of lines) {
        const a = groups.get(l.poolId) ?? [];
        a.push(l);
        groups.set(l.poolId, a);
    }
    return [...groups].map(([poolId, ls]) => {
        const first = ls[0];
        const fail = (field) => ({ poolId, volumeMl: (0, model_js_1.invalid)(field), packages: (0, model_js_1.invalid)(field), cost: (0, model_js_1.invalid)(field) });
        if (!poolId.trim() || !first.productId.trim() || !first.packageUnit.trim() || ls.some(l => l.productId !== first.productId || l.color !== first.color || l.capacityMl !== first.capacityMl || l.packageUnit !== first.packageUnit))
            return fail('poolIdentity');
        let sum = (0, decimal_js_1.D)(0);
        let status = null, knownLines = 0;
        const omitted = [];
        try {
            for (const l of ls) {
                const u = l.usage, loss = l.lossPercent ?? 0;
                const v = u.kind === 'length' ? (0, model_js_1.check)({ widthMm: u.widthMm, depthMm: u.depthMm, lengthM: u.lengthM, lossPercent: loss }, ['widthMm', 'depthMm']) : (0, model_js_1.check)({ quantity: u.quantity, mlPerUnit: u.mlPerUnit, lossPercent: loss });
                if (v.status !== 'ok') {
                    omitted.push({ key: l.sourceKey, fields: v.fields });
                    if (!status || v.status === 'invalid')
                        status = v;
                    continue;
                }
                knownLines++;
                const raw = u.kind === 'length' ? (0, decimal_js_1.D)(u.widthMm).mul((0, decimal_js_1.D)(u.depthMm)).mul((0, decimal_js_1.D)(u.lengthM)) : (0, decimal_js_1.D)(u.quantity).mul((0, decimal_js_1.D)(u.mlPerUnit));
                sum = sum.add(raw.mul((0, decimal_js_1.D)(1).add((0, decimal_js_1.D)(loss).div((0, decimal_js_1.D)(100)))));
            }
            const volume = status ?? (0, model_js_1.ok)(sum.number());
            const cap = (0, model_js_1.check)({ capacityMl: first.capacityMl }, ['capacityMl']);
            const count = cap.status !== 'ok' ? cap : status ?? (0, model_js_1.ok)(sum.div((0, decimal_js_1.D)(first.capacityMl)).ceil());
            const conflict = ls.some(l => l.purchasePrice !== first.purchasePrice || l.priceBasis !== first.priceBasis || l.taxCategory !== first.taxCategory);
            const cost = conflict ? (0, model_js_1.invalid)('priceConflict') : multiplyResult(count, first.purchasePrice, 'purchasePrice');
            // A subset is not a second pool. Round its combined volume once and
            // never add this advisory amount to the complete requirement.
            let known = null;
            if (status?.status === 'missing' && knownLines && !conflict && cap.status === 'ok') {
                const packages = (0, model_js_1.ok)(sum.div((0, decimal_js_1.D)(first.capacityMl)).ceil());
                known = { volumeMl: (0, model_js_1.ok)(sum.number()), packages,
                    cost: multiplyResult(packages, first.purchasePrice, 'purchasePrice') };
            }
            return { poolId, volumeMl: volume, packages: count, cost, known, omitted };
        }
        catch {
            return fail('numericRange');
        }
    });
}
function calculateLineAmount(quantity, unitPrice) {
    const valid = (0, model_js_1.check)({ quantity, unitPrice });
    if (valid.status !== 'ok') return valid;
    try {
        if (unitPrice > Number.MAX_SAFE_INTEGER) throw new RangeError('unit price out of range');
        return (0, model_js_1.ok)(moneyNumber((0, decimal_js_1.D)(quantity).mul((0, decimal_js_1.D)(unitPrice))));
    } catch { return (0, model_js_1.invalid)('moneyPrecision'); }
}
function sumMoney(lines, basis) {
    if (basis === 'unspecified' || lines.some(l => l.basis !== basis))
        return (0, model_js_1.missing)('commonPriceBasis');
    const bad = lines.find(l => l.amount.status === 'invalid');
    if (bad && bad.amount.status !== 'ok')
        return bad.amount;
    const absent = lines.find(l => l.amount.status === 'missing');
    if (absent && absent.amount.status !== 'ok')
        return absent.amount;
    try {
        return (0, model_js_1.ok)(moneyNumber(lines.reduce((s, l) => {
            if (l.amount.status !== 'ok')
                throw new Error();
            const v = (0, model_js_1.check)({ amount: l.amount.value });
            if (v.status !== 'ok' || l.amount.value > Number.MAX_SAFE_INTEGER)
                throw new Error();
            return s.add((0, decimal_js_1.D)(l.amount.value));
        }, (0, decimal_js_1.D)(0))));
    }
    catch {
        return (0, model_js_1.invalid)('moneyPrecision');
    }
}
function costLineAmount(line) { return { amount: calculateLineAmount(line.quantity, line.unitPrice), basis: line.priceBasis }; }
function calculateProfit(revenue, sealant, primer, construction = [], site = []) {
    const basis = revenue.basis;
    const basic = sumMoney([sealant, primer], basis), extra = sumMoney(construction, basis), siteCost = sumMoney(site, basis), total = sumMoney([sealant, primer, ...construction, ...site], basis);
    function profit(cost) {
        if (revenue.amount.status !== 'ok')
            return revenue.amount;
        if (cost.status !== 'ok')
            return cost;
        const valid = (0, model_js_1.check)({ revenue: revenue.amount.value });
        if (valid.status !== 'ok')
            return valid;
        if (revenue.amount.value > Number.MAX_SAFE_INTEGER) return (0, model_js_1.invalid)('moneyPrecision');
        try {
            return (0, model_js_1.ok)(moneyNumber((0, decimal_js_1.D)(revenue.amount.value).sub((0, decimal_js_1.D)(cost.value))));
        }
        catch {
            return (0, model_js_1.invalid)('numericRange');
        }
    }
    const materialProfit = profit(basic), projectProfit = profit(total);
    function margin(p) {
        if (p.status !== 'ok')
            return p;
        if (revenue.amount.status !== 'ok')
            return revenue.amount;
        if (revenue.amount.value === 0)
            return (0, model_js_1.missing)('nonzeroRevenue');
        try {
            return (0, model_js_1.ok)((0, decimal_js_1.D)(p.value).div((0, decimal_js_1.D)(revenue.amount.value)).mul((0, decimal_js_1.D)(100)).number());
        }
        catch {
            return (0, model_js_1.invalid)('numericRange');
        }
    }
    return { basis, basicMaterialCost: basic, constructionCost: extra, siteCost, totalCost: total, materialProfit, projectProfit, materialMargin: margin(materialProfit), projectMargin: margin(projectProfit), scope: 'entered-costs-only' };
}
