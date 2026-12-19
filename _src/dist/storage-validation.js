"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DataError = void 0;
exports.validateProjectData = validateProjectData;
exports.validateMaster = validateMaster;
exports.validateWorkspace = validateWorkspace;
exports.canonical = canonical;
class DataError extends Error {
    path;
    constructor(path, message) {
        super(`${path}: ${message}`);
        this.path = path;
        this.name = 'DataError';
    }
}
exports.DataError = DataError;
const fail = (p, m) => { throw new DataError(p, m); };
function obj(v, p, keys, optional = []) {
    if (v === null || typeof v !== 'object' || Array.isArray(v))
        return fail(p, 'object required');
    const o = v;
    if (Object.keys(o).some(k => !keys.includes(k) && !optional.includes(k)) || keys.some(k => !Object.prototype.hasOwnProperty.call(o, k)))
        return fail(p, 'missing or unexpected fields');
    return o;
}
function str(v, p) {
    if (typeof v !== 'string' || !v.trim())
        return fail(p, 'nonblank string required');
    return v;
}
function nullableStr(v, p) {
    if (v !== null)
        str(v, p);
}
function num(v, p, positive = false) {
    if (v === null)
        return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (positive && v === 0))
        fail(p, 'invalid number');
}
function integer(v, p) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0)
        return fail(p, 'nonnegative safe integer required');
    return v;
}
function one(v, p, values) {
    if (!values.includes(v))
        fail(p, 'unsupported value');
}
function arr(v, p) {
    if (!Array.isArray(v))
        return fail(p, 'array required');
    for (let i = 0; i < v.length; i++)
        if (!Object.prototype.hasOwnProperty.call(v, i))
            fail(p, 'sparse array');
    return v;
}
function unique(ids, p) {
    if (new Set(ids).size !== ids.length)
        fail(p, 'duplicate ID or key');
}
const money = (o, p) => { one(o.priceBasis, p + '.priceBasis', ['exclusive', 'inclusive', 'unspecified']); one(o.taxCategory, p + '.taxCategory', ['standard10', 'reduced8', 'exempt', 'outOfScope', 'unspecified']); };
function material(v, p) { const o = obj(v, p, ['id', 'name', 'color', 'capacityMl', 'purchasePrice', 'packageUnit', 'lossPercent', 'priceBasis', 'taxCategory']); str(o.id, p + '.id'); str(o.name, p + '.name'); nullableStr(o.color, p + '.color'); num(o.capacityMl, p + '.capacityMl', true); num(o.purchasePrice, p + '.purchasePrice'); str(o.packageUnit, p + '.packageUnit'); num(o.lossPercent, p + '.lossPercent'); money(o, p); }
function primer(v, p) {
    const o = obj(v, p, ['id', 'name', 'rateMlPerM2', 'capacityMl', 'purchasePrice', 'manualPackages', 'priceBasis', 'taxCategory'], ['substrateSides', 'massRateGPerM2', 'densityGPerMl', 'lossPercent']);
    // Optional internal metadata only. Absence means unclassified; never infer a coating rate.
    if ('substrateSides' in o) {
        const sides = obj(o.substrateSides, p + '.substrateSides', ['sideA', 'sideB']);
        for (const side of ['sideA', 'sideB'])
            one(sides[side], p + '.substrateSides.' + side, ['unspecified', 'porous', 'nonPorous']);
    }
    str(o.id, p + '.id');
    str(o.name, p + '.name');
    num(o.rateMlPerM2, p + '.rateMlPerM2');
    if ('massRateGPerM2' in o) num(o.massRateGPerM2, p + '.massRateGPerM2');
    if ('densityGPerMl' in o) num(o.densityGPerMl, p + '.densityGPerMl', true);
    if (o.massRateGPerM2 != null && o.rateMlPerM2 !== null) fail(p, 'conflicting primer rate units');
    if ('lossPercent' in o) {
        if (o.lossPercent === null) fail(p + '.lossPercent', 'nonnegative number required');
        num(o.lossPercent, p + '.lossPercent');
    }
    num(o.capacityMl, p + '.capacityMl', true);
    num(o.purchasePrice, p + '.purchasePrice');
    if (o.manualPackages !== null)
        integer(o.manualPackages, p + '.manualPackages');
    money(o, p);
}
function cost(v, p) {
 const o=obj(v,p,['id','category','name','quantity','unit','unitPrice','priceBasis','taxCategory'],['expenseAccount','billingMode']);
 const id=str(o.id,p+'.id');one(o.category,p+'.category',['construction','site','subcontract']);
 str(o.name,p+'.name');num(o.quantity,p+'.quantity');str(o.unit,p+'.unit');num(o.unitPrice,p+'.unitPrice');money(o,p);
 if('expenseAccount' in o)nullableStr(o.expenseAccount,p+'.expenseAccount');
 if('billingMode' in o)one(o.billingMode,p+'.billingMode',['labor','length']);
 if(o.category==='subcontract'){
  if(!('billingMode' in o))fail(p,'subcontract billing mode required');
  if(o.unit!==(o.billingMode==='labor'?'人工':'m'))fail(p,'subcontract unit mismatch');
 }else if('billingMode' in o)fail(p,'billing mode only for subcontract');
 return id;
}
function settings(v, p, partial = false) {
    const keys = ['depthMm', 'material', 'primer'];
    const o = obj(v, p, partial ? [] : keys, partial ? [...keys, 'mlPerUnit', 'quantityCostExcluded'] : ['mlPerUnit', 'quantityCostExcluded']);
    if ('depthMm' in o)
        num(o.depthMm, p + '.depthMm', true);
    if ('material' in o && o.material !== null)
        material(o.material, p + '.material');
    if ('primer' in o && o.primer !== null)
        primer(o.primer, p + '.primer');
    if ('mlPerUnit' in o)
        num(o.mlPerUnit, p + '.mlPerUnit');
    if ('quantityCostExcluded' in o)
        one(o.quantityCostExcluded, p + '.quantityCostExcluded', [true, false]);
}
function sales(v, p) {
    const o = obj(v, p, ['mode', 'lines', 'excludedKeys']);
    one(o.mode, p + '.mode', ['linked', 'manual']);
    const used = [];
    const ids = arr(o.lines, p + '.lines').map((v, i) => {
        const q = `${p}.lines[${i}]`;
        const a = obj(v, q, ['id', 'sourceKeys', 'name', 'pricing', 'unitPrice', 'priceBasis', 'taxCategory']);
        const id = str(a.id, q + '.id');
        str(a.name, q + '.name');
        one(a.pricing, q + '.pricing', ['unit', 'lump']);
        num(a.unitPrice, q + '.unitPrice');
        money(a, q);
        const keys = arr(a.sourceKeys, q + '.sourceKeys').map((x, j) => str(x, `${q}.sourceKeys[${j}]`));
        if (a.pricing === 'unit' && !keys.length)
            fail(q, 'unit pricing needs source');
        used.push(...keys);
        return id;
    });
    unique(ids, p + '.lines');
    used.push(...arr(o.excludedKeys, p + '.excludedKeys').map((x, i) => str(x, `${p}.excludedKeys[${i}]`)));
    unique(used, p + '.sourceKeys');
}
// Optional per-counter attributes: absent/null values do not require a master.
function validateMaterialSpec(v, p) {
    const o = obj(v, p, [], ['type', 'color', 'capacityMl', 'lossPercent']);
    if ('type' in o) nullableStr(o.type, p + '.type');
    if ('color' in o) nullableStr(o.color, p + '.color');
    if ('capacityMl' in o) num(o.capacityMl, p + '.capacityMl', true);
    if ('lossPercent' in o) num(o.lossPercent, p + '.lossPercent');
}
function validateProjectData(v, p = 'projectData') {
    const o = obj(v, p, ['project', 'groups', 'counters', 'calc'], ['sales','salesArchive']);
    const pr = obj(o.project, p + '.project', ['id', 'name', 'revision', 'schemaVersion']);
    const pid = str(pr.id, p + '.project.id');
    str(pr.name, p + '.project.name');
    integer(pr.revision, p + '.project.revision');
    one(pr.schemaVersion, p + '.project.schemaVersion', [1]);
    const gids = arr(o.groups, p + '.groups').map((g, i) => { const q = `${p}.groups[${i}]`; const a = obj(g, q, ['id', 'projectId', 'name']); const id = str(a.id, q + '.id'); one(a.projectId, q + '.projectId', [pid]); str(a.name, q + '.name'); return id; });
    unique(gids, p + '.groups');
    const ids = arr(o.counters, p + '.counters').map((c, i) => {
        const q = `${p}.counters[${i}]`;
        if (!c || typeof c !== 'object')
            return fail(q, 'counter required');
        const mode = c.mode;
        one(mode, q + '.mode', ['linear', 'perimeter', 'quantity']);
        const a = obj(c, q, ['id', 'projectId', 'groupId', 'itemId', 'itemName', 'widthMm', 'count', 'mode', ...(mode === 'linear' ? ['lengthMm'] : mode === 'perimeter' ? ['heightMm', 'breadthMm'] : ['unit'])], ['depthMm', 'materialSpec']);
        const id = str(a.id, q + '.id');
        one(a.projectId, q + '.projectId', [pid]);
        one(a.groupId, q + '.groupId', [null, ...gids]);
        str(a.itemId, q + '.itemId');
        str(a.itemName, q + '.itemName');
        num(a.widthMm, q + '.widthMm', true);
        if ('depthMm' in a) num(a.depthMm, q + '.depthMm', true);
        if ('materialSpec' in a) validateMaterialSpec(a.materialSpec, q + '.materialSpec');
        integer(a.count, q + '.count');
        if (mode === 'linear')
            num(a.lengthMm, q + '.lengthMm', true);
        else if (mode === 'perimeter') {
            num(a.heightMm, q + '.heightMm', true);
            num(a.breadthMm, q + '.breadthMm', true);
        }
        else
            str(a.unit, q + '.unit');
        return id;
    });
    unique(ids, p + '.counters');
    const c = obj(o.calc, p + '.calc', ['mode', 'defaults', 'overrides', 'manualLines', 'costs'], ['manualDefaults','manualCosts','costFeatures','manualCostFeatures','materialPrices','manualMaterialPrices']);
    one(c.mode, p + '.calc.mode', ['linked', 'manual']);
    settings(c.defaults, p + '.calc.defaults');
    if ('manualDefaults' in c) settings(c.manualDefaults, p + '.calc.manualDefaults');
    unique(arr(c.overrides, p + '.calc.overrides').map((v, i) => { const q = `${p}.calc.overrides[${i}]`; const a = obj(v, q, ['aggregateKey', 'settings']); settings(a.settings, q + '.settings', true); return str(a.aggregateKey, q + '.aggregateKey'); }), p + '.calc.overrides');
    unique(arr(c.manualLines, p + '.calc.manualLines').map((v, i) => { const q = `${p}.calc.manualLines[${i}]`; const a = obj(v, q, ['id', 'itemName', 'widthMm', 'quantity', 'unit'], ['depthMm', 'materialSpec']); if ('depthMm' in a) num(a.depthMm, q + '.depthMm', true); if ('materialSpec' in a) validateMaterialSpec(a.materialSpec, q + '.materialSpec'); str(a.itemName, q + '.itemName'); num(a.widthMm, q + '.widthMm', true); num(a.quantity, q + '.quantity'); str(a.unit, q + '.unit'); return str(a.id, q + '.id'); }), p + '.calc.manualLines');
    unique(arr(c.costs, p + '.calc.costs').map((v, i) => cost(v, `${p}.calc.costs[${i}]`)), p + '.calc.costs');
    if ('manualCosts' in c) unique(arr(c.manualCosts,p+'.calc.manualCosts').map((v,i)=>cost(v,p+'.calc.manualCosts['+i+']')),p+'.calc.manualCosts');
    for(const k of ['costFeatures','manualCostFeatures']) if(k in c){
        const q=p+'.calc.'+k,a=obj(c[k],q,['primer','construction','site'],['subcontract']);
        for(const n of ['primer','construction','site','subcontract'])if(n in a)one(a[n],q+'.'+n,[true,false]);
    }
    for(const k of ['materialPrices','manualMaterialPrices'])if(k in c){
        unique(arr(c[k],p+'.calc.'+k).map((v,i)=>{
            const q=p+'.calc.'+k+'['+i+']',a=obj(v,q,['poolId','purchasePrice','priceBasis','taxCategory']);
            num(a.purchasePrice,q+'.purchasePrice');money(a,q);return str(a.poolId,q+'.poolId');
        }),p+'.calc.'+k);
    }
    if ('sales' in o)
        sales(o.sales, p + '.sales');
    if ('salesArchive' in o) { sales(o.salesArchive,p+'.salesArchive'); if(o.sales?.mode===o.salesArchive.mode)fail(p,'duplicate sales mode'); }
}
function validateMaster(v, p = 'master') {
    if (!v || typeof v !== 'object')
        return fail(p, 'master required');
    const kind = v.kind;
    one(kind, p + '.kind', ['item', 'material', 'primer', 'cost']);
    const o = obj(v, p, ['id', 'name', 'archived', 'kind', kind === 'item' ? 'defaultMode' : 'defaults']);
    str(o.id, p + '.id');
    str(o.name, p + '.name');
    one(o.archived, p + '.archived', [true, false]);
    if (kind === 'item')
        one(o.defaultMode, p + '.defaultMode', ['linear', 'perimeter', 'quantity']);
    else if (kind === 'material')
        material(o.defaults, p + '.defaults');
    else if (kind === 'primer')
        primer(o.defaults, p + '.defaults');
    else
        cost(o.defaults, p + '.defaults');
}
function validateWorkspace(v) {
    const o = obj(v, 'workspace', ['schemaVersion', 'generation', 'projects', 'masters'], ['deletedProjects']);
    one(o.schemaVersion, 'schemaVersion', [1]);
    integer(o.generation, 'generation');
    unique([...arr(o.projects, 'projects'), ...('deletedProjects' in o ? arr(o.deletedProjects,'deletedProjects') : [])].map((v, i) => {
        const p = `projects[${i}]`;
        const a = obj(v, p, ['current', 'history']);
        const current = a.current;
        validateProjectData(current, p + '.current');
        const history = arr(a.history, p + '.history');
        if (!history.length)
            fail(p, 'history required');
        let previous = -1;
        let last;
        for (let j = 0; j < history.length; j++) {
            const q = `${p}.history[${j}]`;
            const h = obj(history[j], q, ['revision', 'savedAt', 'reason', 'restoredFrom', 'data']);
            const rev = integer(h.revision, q + '.revision');
            if (rev !== previous + 1)
                fail(q, 'nonconsecutive revision');
            const reason = h.reason;
            one(reason, q + '.reason', ['create', 'edit', 'restore']);
            if ((j === 0) !== (reason === 'create'))
                fail(q, 'invalid creation history');
            if (reason === 'restore') {
                const from = integer(h.restoredFrom, q + '.restoredFrom');
                if (from >= rev)
                    fail(q, 'invalid restore target');
            }
            else
                one(h.restoredFrom, q + '.restoredFrom', [null]);
            const at = str(h.savedAt, q + '.savedAt');
            if (!Number.isFinite(Date.parse(at)))
                fail(q, 'invalid timestamp');
            const data = h.data;
            validateProjectData(data, q + '.data');
            if (data.project.id !== current.project.id || data.project.revision !== rev)
                fail(q, 'history identity mismatch');
            if (reason === 'restore') {
                const original = history[h.restoredFrom].data;
                const normalized = { ...data, project: { ...data.project, revision: original.project.revision } };
                if (canonical(normalized) !== canonical(original))
                    fail(q, 'restore data differs from source revision');
            }
            previous = rev;
            last = data;
        }
        if (previous !== current.project.revision || canonical(last) !== canonical(current))
            fail(p, 'current differs from last history');
        return current.project.id;
    }), 'projects');
    unique(arr(o.masters, 'masters').map((v, i) => { validateMaster(v, `masters[${i}]`); return v.id; }), 'masters');
}
/** Compare content independent of JSON object key order. */
function canonical(v) {
    if (v === null || typeof v !== 'object')
        return JSON.stringify(v);
    if (Array.isArray(v))
        return '[' + v.map(canonical).join(',') + ']';
    const o = v;
    return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
}
