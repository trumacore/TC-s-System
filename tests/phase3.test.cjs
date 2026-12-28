'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {directory} = require('../integration/party-master.cjs');
const {samples,previousSamples,clientId,period,projectId,options} = require('../labs/transfer/_source/sample.cjs');
const {readBilling,schema} = require('../integration/restore-lab.cjs');
const {ConflictError,decodeBackup,encodeBackup} = require('../_src/dist/store.js');
const {quoteHTML} = require('../_src/dist/output.js');
const Estimate = require('../_src/dist/estimate.js');
const I = require('../labs/billing/_source/invoice');

async function view(index=0) {
  return {token:{epoch:'session',billing:index,core:1},files:(await samples())[index]};
}
function change(v, update) {
  const model = readBilling(v.files.billing);
  update(model);
  v.files.billing = JSON.stringify({schema,model});
}
test('device sample is reproducible from tracked sources', () => {
  execFileSync(process.execPath,[path.resolve(__dirname,'../labs/transfer/_source/build.cjs'),'--check']);
});
test('the old sample stays byte-identical before and after a rename, without a new cutoff',async () => {
  const {createHash} = require('node:crypto');
  const v = await view();
  const prior = previousSamples(v.files.core);
  // Captured from the c49d0ce sample before rebuilding with the new invoice engine.
  assert.deepEqual(prior.map(p => createHash('sha256').update(p.billing).digest('hex')),[
    '4d75d684bdb22318203bc51c4205e2fa29daf0c28197087fad9f3ba725a7fe03',
    'b8fabfeaa7b4a487bda4782f0d9550d366184a8df0402e95ba395af17435fd9e'
  ]);
  for (const files of prior) {
    const old = directory({...v,files});
    assert.throws(()=>old.monthlyDraft(old.select(clientId),'2026-12'),/締め日/);
    assert.equal(readBilling(files.billing).ledger[0].schema,'fortress.issued.v1');
  }
  assert.equal(readBilling(v.files.billing).ledger[0].schema,'fortress.issued.v2');
});
test('same amount in adjacent closing periods never substitutes another day', async () => {
  const v = await view(), d = directory(v), ref = d.select(clientId);
  const now = d.monthlyDraft(ref,'2026-12'), next = d.monthlyDraft(ref,'2027-01');
  assert.deepEqual(now.scope,{clientId,start:'2026-11-21',end:'2026-12-20'});
  assert.deepEqual(next.scope,{clientId,start:'2026-12-21',end:'2027-01-20'});
  const sources = group => group.draft.lines.map(l=>[l.sourceId,l.sourceRevision,l.date,l.qty,l.price]);
  assert.deepEqual(sources(now),[['day_2',1,'2026-12-15','0.5','18000']]);
  assert.deepEqual(sources(next),[['day_3',1,'2026-12-21','0.5','18000']]);
  assert.throws(()=>d.monthlyDraft(ref,'2026-13'),/対象月/);
  assert.throws(()=>d.monthlyDraft({...ref,billing:2},'2026-12'),ConflictError);
  change(v,m=>{m.clients[0].cutoff='不明';});
  assert.throws(()=>directory(v).monthlyDraft(ref,'2026-12'),/締め日/);
});
test('the Output draft is editable without rewriting the project, client or issued copy',async () => {
  const v=await view(), before=structuredClone(v), d=directory(v);
  const draft=d.estimateDraft(d.select(clientId),projectId,0,options);
  const original=Estimate.prepare('sample',null,draft,true,'2026-12-02T00:00:00.000Z');
  draft.lines[0].unitPrice='700';
  draft.recipient='書類だけの宛名';
  assert.equal(Estimate.calculate(draft).summary.gross,61600);
  assert.deepEqual(v,before);
  const html=Estimate.render(Estimate.validate(original).original,'html');
  assert.match(html,/見本建設株式会社 御中/);
  assert.match(html,/57,200/);
  assert.doesNotMatch(html,/書類だけの宛名|T0000000000000|sample_client|18000|data:image/);
});
test('formal name and honorific shared, private fields do not reach quote or Worklog defaults', async () => {
  const v = await view();
  change(v, m => {
    Object.assign(m.company,{bank:'private_bank',contact:'invoice_contact',note:'internal_note'});
    Object.assign(m.clients[0],{rule:'internal_rule',address:'to_address',terms:'private_terms'});
  });
  const before = structuredClone(v);
  const d = directory(v), ref = d.select(clientId);
  assert.deepEqual(d.worklogDefaults(ref),{clientId,label:'見本建設',unitRateYen:'18000'});
  const {quote,header} = d.quoteCopy(ref,projectId,0,options);
  assert.equal(quote.gross,57200);
  assert.deepEqual(header,{recipient:'見本建設株式会社 御中',issuer:'見本シール'});
  const html = quoteHTML(quote,header);
  assert.match(html,/見本建設株式会社 御中/);
  assert.doesNotMatch(html,/sample_client|sample_issuer|private_|invoice_contact|internal_|to_address|T0000000000000|data:image|18000/);
  const invoice = d.invoiceHeader(ref);
  assert.equal(invoice.to,header.recipient);
  assert.equal(invoice.toAddress,'to_address');
  assert.equal(invoice.issuer.bank,'private_bank');
  assert.doesNotMatch(JSON.stringify(invoice),/sample_client|sample_issuer|internal_|private_terms|18000/);
  assert.deepEqual(v,before);
});
test('name changes affect new documents only, snapshots and issued records remain detached', async () => {
  const old = await view(), fresh = await view(1);
  const a = directory(old), b = directory(fresh), ref = a.select(clientId);
  const quote = a.quoteCopy(ref,projectId,0,options);
  const first = a.invoiceHeader(ref);
  const later = b.quoteCopy(b.select(clientId),projectId,0,options);
  assert.equal(later.header.recipient,'見本工業株式会社 御中');
  assert.equal(later.header.issuer,'見本シール工業');
  assert.equal(quote.header.recipient,'見本建設株式会社 御中');
  assert.equal(first.issuer.name,'見本シール');
  assert.deepEqual(quote.quote,later.quote);
  const before = readBilling(old.files.billing), after = readBilling(fresh.files.billing);
  assert.deepEqual(before.entries,after.entries);
  assert.deepEqual(before.ledger,after.ledger);
  assert.equal(after.ledger[0].total,'19800');
  first.issuer.name = '変更';
  assert.equal(a.invoiceHeader(ref).issuer.name,'見本シール');
});
test('no selection by label or position, even with identical names',async () => {
  const v = await view();
  change(v,m=>m.clients.unshift({...m.clients[0],id:'another',formal:'別の取引先',rate:'0'}));
  const d = directory(v);
  assert.throws(()=>d.select('見本建設'));
  assert.throws(()=>d.select('not_found'));
  assert.equal(d.worklogDefaults(d.select('another')).unitRateYen,'0');
  assert.equal(d.quoteHeader(d.select(clientId)).recipient,'見本建設株式会社 御中');
  assert.throws(()=>d.worklogDraft(d.select('another'),period),ConflictError);
  assert.throws(()=>d.worklogDraft(d.select('another'),{...period,clientId:'another'}));
  change(v,m=>m.clients.push({...m.clients[0]}));
  assert.throws(()=>directory(v));
});
test('legacy company without ID stays readable but cannot be bound implicitly', async () => {
  const v = await view();
  change(v,m=>{delete m.company.id;});
  assert.equal(readBilling(v.files.billing).ledger[0].total,'19800');
  assert.throws(()=>directory(v));
  change(v,m=>{delete m.company;});
  assert.throws(()=>directory(v));
});
test('stale company, deleted client, same version after restore and older selections are rejected',async () => {
  const v = await view(), ref = directory(v).select(clientId);
  for (const overrides of [{billing:1},{epoch:'restored'}]) {
    const fresh = directory({...v,token:{...v.token,...overrides}});
    assert.throws(()=>fresh.invoiceHeader(ref),ConflictError);
    assert.throws(()=>fresh.worklogDefaults(ref),ConflictError);
    assert.throws(()=>fresh.quoteCopy(ref,projectId,0,options),ConflictError);
  }
  change(v,m=>{m.company.id='other';});
  assert.throws(()=>directory(v).invoiceHeader(ref),ConflictError);
  change(v,m=>{m.company.id=ref.companyId; m.clients=[]; m.entries=[]; m.ledger=[];});
  assert.throws(()=>directory(v).invoiceHeader(ref));
});
test('missing, zero and damaged rates stay distinct and never change dated records',async () => {
  for (const rate of [undefined,'','0','29000',null,0,'01','-1','1e4']) {
    const v = await view();
    change(v,m=>{m.clients[0].rate=rate;});
    const d=directory(v), ref=d.select(clientId);
    if ([undefined,'','0','29000'].includes(rate))
      assert.equal(d.worklogDefaults(ref).unitRateYen,rate||null);
    else assert.throws(()=>d.worklogDefaults(ref));
    assert.equal(d.worklogDraft(ref,period).lines[0].price,'18000');
  }
});
test('only unbilled support appears, no contract labor or caller-supplied exclusions', async () => {
  const v=await view(1), d=directory(v);
  const draft=d.worklogDraft(d.select(clientId),{...period,alreadyBilledSourceIds:['day_2']});
  assert.deepEqual(draft.lines.map(l=>l.sourceId),['day_2']);
  const totals=I.calculate({...draft,schema:I.schema,basis:'out',rounding:'floor',
    lines:draft.lines.map(line=>({...line,rate:'10',category:'normal'}))});
  assert.equal(totals.total,'9900');
  assert.equal(draft.to,'見本工業株式会社 御中');
  assert.equal(draft.issuer.name,'見本シール工業');
});
test('unpriced, mismatched and deleted projects cannot produce linked quotes',async () => {
  const v=await view(), d=directory(v), ref=d.select(clientId);
  assert.throws(()=>d.quoteCopy(ref,projectId,1,options),ConflictError);
  assert.throws(()=>d.quoteCopy(ref,'missing',0,options),ConflictError);
  const data=decodeBackup(v.files.core);
  const p=data.projects[0];
  for (const target of [p.current,p.history[0].data]) target.sales.lines[0].unitPrice=null;
  v.files.core=encodeBackup(data);
  assert.throws(()=>directory(v).quoteCopy(ref,projectId,0,options),/見積/);
  data.deletedProjects=[data.projects.pop()];
  v.files.core=encodeBackup(data);
  assert.throws(()=>directory(v).quoteCopy(ref,projectId,0,options),ConflictError);
});
