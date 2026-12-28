'use strict';
// Closed sample set. The old invoice is built once, before any name change.
const C = require('../../../_src/dist/index.js');
const W = require('../../billing/_source/worklog');
const I = require('../../billing/_source/invoice');
const A = require('../../billing/_source/adapter');
const {suggest} = require('../../billing/_source/period');
const {schema} = require('../../../integration/restore-lab.cjs');
const previous = require('./legacy.cjs');

const clientId = 'sample_client';
const month = '2026-12', cutoff = '20';
const period = {clientId, ...suggest(cutoff,month)};
const previousPeriod = {clientId, start:'2026-12-01', end:'2026-12-31'};
const projectId = 'sample_site';
const options = {documentId:'DEMO-Q1', createdAt:'2026-12-01T00:00:00Z',
  lineRounding:'floor', taxRounding:'floor'};

async function samples() {
  const p = C.newProject('見本棟・外壁目地', projectId);
  p.counters.push({projectId, groupId:null, id:'joint_1', itemId:'joint', itemName:'目地',
    mode:'linear', lengthMm:80000, widthMm:10, count:1});
  p.calc.defaults.depthMm = 10;
  p.sales = C.createSalesDraft(C.resolveSources(p).value,650,'exclusive');
  p.sales.lines[0].taxCategory = 'standard10';
  const store = new C.FortressStore(new C.MemoryAdapter(), () => options.createdAt);
  await store.create(p,0);
  const core = await store.exportBackup();
  const company = {id:'sample_issuer', name:'見本シール', reg:'T0000000000000',
    seal:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
  const client = {id:clientId,label:'見本建設',formal:'見本建設株式会社',salute:'御中',rate:'18000',cutoff};
  const day = {schema:W.INPUT,id:'day_1',revision:1,clientId,kind:'supportLabor',
    status:'confirmed',workDate:'2026-12-01',quantity:'1',unitRateYen:'18000',expenses:[]};
  const invoice = I.issue({schema:I.schema,number:'DEMO-1',draftId:'example',
    issued:'2026-12-02',due:'2027-01-31',to:client.formal + ' ' + client.salute,
    basis:'out',rounding:'floor',checked:true,issuer:company,
    lines:A.rows(W.review([day],period)).map(line => ({...line,rate:'10',category:'normal'}))});
  const model = {company,clients:[client],ledger:[invoice],entries:[
    {...day,closed:true,invoiceNo:invoice.number},
    {...day,id:'day_2',workDate:'2026-12-15',quantity:'0.5'},
    {...day,id:'day_3',workDate:'2026-12-21',quantity:'0.5'}
  ]};
  return versions(core, model);
}

function versions(core, model) {
  const files = () => ({core,billing:JSON.stringify({schema,model})});
  const before = files();
  model.clients[0].formal = '見本工業株式会社';
  model.company.name = '見本シール工業';
  return [before,files()];
}
// Only generate comparison values from the fixed example. Never rewrite a file
// submitted for restoration or give an old invoice a new schema or cutoff.
function previousSamples(core) {
  return versions(core,structuredClone(previous));
}
module.exports = {samples,previousSamples,clientId,period,previousPeriod,month,projectId,options};
