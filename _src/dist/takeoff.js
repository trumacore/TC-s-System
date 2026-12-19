"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.measure = measure;
exports.changeCount = changeCount;
exports.duplicateCounter = duplicateCounter;
exports.aggregateProject = aggregateProject;
exports.counterAggregateKey = counterAggregateKey;
// Preserve the original key for legacy/unspecified depth; distinguish explicitly measured depths.
function counterAggregateKey(c, unit) {
    const key = unit === 'm' && c.depthMm != null ? [c.itemId, c.widthMm, unit, c.depthMm] : [c.itemId, c.widthMm, unit];
    const m = c.materialSpec;
    // No new suffix for old records or a wholly unspecified selection.
    if (m && [m.type, m.color, m.capacityMl, m.lossPercent].some(x => x != null))
        key.push(['material', m.type?.trim() ?? null, m.color?.trim() ?? null, m.capacityMl ?? null, m.lossPercent ?? null]);
    return JSON.stringify(key);
}
const decimal_js_1 = require("./decimal.js");
const model_js_1 = require("./model.js");
const nonblank = (s) => typeof s === 'string' && s.trim().length > 0;
// Convert only a newly entered total. Existing records already store millimeters.
function metersToMillimeters(meters) {
    if (!Number.isFinite(meters) || meters <= 0)
        throw new RangeError('positive length required');
    const D = decimal_js_1.D;
    const exact = D(meters).mul(D(1000));
    const mm = exact.number();
    if (exact.sub(D(mm)).n !== 0n)
        throw new RangeError('length precision loss');
    return mm;
}
exports.metersToMillimeters = metersToMillimeters;
function measured(c) {
    if (!Number.isSafeInteger(c.count) || c.count < 0)
        return (0, model_js_1.invalid)('count');
    if (c.mode === 'quantity')
        return nonblank(c.unit) && c.unit.trim().normalize('NFKC').toLowerCase() !== 'm' ? (0, model_js_1.ok)({ amount: (0, decimal_js_1.D)(c.count), unit: c.unit.trim() }) : (0, model_js_1.invalid)('unit');
    if (c.mode !== 'linear' && c.mode !== 'perimeter')
        return (0, model_js_1.invalid)('mode');
    const fields = c.mode === 'linear' ? { lengthMm: c.lengthMm } : { heightMm: c.heightMm, breadthMm: c.breadthMm };
    const valid = (0, model_js_1.check)(fields, Object.keys(fields));
    if (valid.status !== 'ok')
        return valid;
    const mm = c.mode === 'linear' ? (0, decimal_js_1.D)(c.lengthMm) : (0, decimal_js_1.D)(c.heightMm).add((0, decimal_js_1.D)(c.breadthMm)).mul((0, decimal_js_1.D)(2));
    return (0, model_js_1.ok)({ amount: mm.mul((0, decimal_js_1.D)(c.count)).div((0, decimal_js_1.D)(1000)), unit: 'm' });
}
function measure(c) {
    try {
        const r = measured(c);
        return r.status === 'ok' ? (0, model_js_1.ok)({ quantity: r.value.amount.number(), unit: r.value.unit }) : r;
    }
    catch {
        return (0, model_js_1.invalid)('numericRange');
    }
}
function changeCount(c, delta) {
    if (!Number.isSafeInteger(c.count) || c.count < 0 || !Number.isSafeInteger(delta) || !Number.isSafeInteger(c.count + delta))
        return (0, model_js_1.invalid)('count');
    return (0, model_js_1.ok)({ ...c, count: Math.max(0, c.count + delta) });
}
function duplicateCounter(c, newId) {
    return nonblank(newId) && newId !== c.id ? (0, model_js_1.ok)({ ...c, id: newId, count: 0 }) : (0, model_js_1.invalid)('id');
}
/** All counters are the current snapshot: never accumulate from previous summaries. */
function aggregateProject(project, groups, counters) {
    if (!nonblank(project.id) || new Set(groups.map(g => g.id)).size !== groups.length || groups.some(g => g.projectId !== project.id || !nonblank(g.id)))
        return (0, model_js_1.invalid)('groups');
    if (new Set(counters.map(c => c.id)).size !== counters.length || counters.some(c => !nonblank(c.id) || c.projectId !== project.id || (c.groupId !== null && !groups.some(g => g.id === c.groupId))))
        return (0, model_js_1.invalid)('counterReferences');
    const map = new Map();
    const totals = new Map();
    const issues = [];
    try {
        for (const c of counters) {
            if (!nonblank(c.itemId) || !nonblank(c.itemName) || (c.widthMm !== null && (0, model_js_1.check)({ widthMm: c.widthMm }, ['widthMm']).status !== 'ok')) {
                issues.push({ counterId: c.id, status: 'invalid', fields: ['itemOrWidth'] });
                continue;
            }
            if (c.depthMm != null && (0, model_js_1.check)({ depthMm: c.depthMm }, ['depthMm']).status !== 'ok') {
                issues.push({ counterId: c.id, status: 'invalid', fields: ['depthMm'] });
                continue;
            }
            const r = measured(c);
            if (r.status !== 'ok') {
                issues.push({ counterId: c.id, status: r.status, fields: r.fields });
                continue;
            }
            // Zero-count counters are drafts, not sales lines.
            if (c.count === 0)
                continue;
            const { amount, unit } = r.value;
            const key = counterAggregateKey(c, unit);
            const old = map.get(key);
            if (old) {
                old.amount = old.amount.add(amount);
                old.line.sourceIds.push(c.id);
            }
            else {
                map.set(key, { line: { key, itemId: c.itemId, itemName: c.itemName, widthMm: c.widthMm, ...(unit === 'm' && c.depthMm != null ? { depthMm: c.depthMm } : {}), ...(c.materialSpec && [c.materialSpec.type,c.materialSpec.color,c.materialSpec.capacityMl,c.materialSpec.lossPercent].some(x=>x!=null) ? {materialSpec: structuredClone(c.materialSpec)} : {}), quantity: 0, unit, sourceIds: [c.id] }, amount });
            }
            totals.set(unit, (totals.get(unit) ?? (0, decimal_js_1.D)(0)).add(amount));
        }
        return (0, model_js_1.ok)({ lines: [...map.values()].map(({ line, amount }) => ({ ...line, quantity: amount.number() })), totalLengthM: (totals.get('m') ?? (0, decimal_js_1.D)(0)).number(), totalsByUnit: [...totals].map(([unit, amount]) => ({ unit, quantity: amount.number() })), issues, complete: issues.length === 0 });
    }
    catch {
        return (0, model_js_1.invalid)('numericRange');
    }
}
