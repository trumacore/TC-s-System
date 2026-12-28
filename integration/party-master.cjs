'use strict';
// Phase 3A. Read-only projections of ONE reviewed Phase 2 snapshot. No storage or UI.
const { ConflictError, decodeBackup } = require('../_src/dist/store.js');
const { createQuote, readQuote } = require('../_src/dist/output.js');
const { fromCalc } = require('../_src/dist/estimate.js');
const { review } = require('../labs/billing/_source/worklog');
const { suggest } = require('../labs/billing/_source/period');
const { rows } = require('../labs/billing/_source/adapter');
const { readBilling } = require('./restore-lab.cjs');

function field(value, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || (required && !value.trim())) throw Error('マスターの項目を確認してください。');
  return value.trim();
}
function identity(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw Error('IDを確認してください。');
  return id;
}

// Legacy company records have no ID. Never infer one from a registration
// number, label or address. Standalone quote and invoice APIs remain unchanged.
function directory(view) {
  const {epoch, billing} = view.token;
  identity(epoch);
  if (!Number.isSafeInteger(billing) || billing < 0) throw new ConflictError();
  const {company, clients, entries} = readBilling(view.files.billing);
  const companyId = identity(company?.id);
  const byId = new Map(clients.map(c => [identity(c.id), c]));
  const core = view.files.core;
  function client(id) {
    const c = byId.get(identity(id));
    if (!c) throw Error('取引先を選び直してください。');
    return c;
  }
  function select(clientId) {
    client(clientId);
    return Object.freeze({companyId, clientId, epoch, billing});
  }
  function lookup(ref) {
    if (ref?.epoch !== epoch || ref.billing !== billing || ref.companyId !== companyId)
      throw new ConflictError();
    return client(ref.clientId);
  }
  function recipient(c) {
    return [field(c.formal) || field(c.label, true), field(c.salute)].filter(Boolean).join(' ');
  }
  function worklogDefaults(ref) {
    const c = lookup(ref);
    const missing = c.rate === undefined || c.rate === '';
    if (!missing && (typeof c.rate !== 'string' || !/^(0|[1-9]\d{0,11})$/.test(c.rate)))
      throw Error('基本単価を確認してください。');
    return {clientId:c.id, label:field(c.label,true), unitRateYen:missing ? null : c.rate};
  }
  function quoteHeader(ref) {
    return {recipient:recipient(lookup(ref)), issuer:field(company.name,true)};
  }
  function invoiceHeader(ref) {
    const c = lookup(ref);
    const issuer = {name:field(company.name,true)};
    for (const k of ['brand','zip','address','contact','bank','reg','seal']) issuer[k] = field(company[k]);
    return {to:recipient(c), toAddress:field(c.address), issuer};
  }
  function worklogDraft(ref, scope) {
    const header = invoiceHeader(ref);
    if (scope?.clientId !== ref.clientId) throw new ConflictError();
    const {clientId,start,end} = scope;
    // Rebuild from the same stored days. Do not accept lines or excluded IDs from callers.
    return {...header, lines:rows(review(entries, {clientId,start,end}))};
  }
  function monthlyDraft(ref, month) {
    const client = lookup(ref);
    const dates = suggest(client.cutoff, month);
    if (!dates) throw Error('取引先の締め日と対象月を確認してください。');
    const scope = {clientId:client.id, ...dates};
    return {scope, draft:worklogDraft(ref,scope)};
  }
  function quoteCopy(ref, projectId, revision, options) {
    const header = quoteHeader(ref);
    const data = decodeBackup(core).projects.find(p => p.current.project.id === projectId)?.current;
    if (!data || data.project.revision !== revision) throw new ConflictError();
    const built = createQuote(data, options);
    if (built.status !== 'ok') throw Error('見積の単価・税区分・端数処理を確認してください。');
    // Detached public fields only. Never attach a client row or a reference to a document.
    return {header, quote:readQuote(JSON.stringify(built.value))};
  }
  function estimateDraft(ref, projectId, revision, options) {
    const {header,quote} = quoteCopy(ref,projectId,revision,options);
    return fromCalc(quote,{...header,validity:''},quote.documentId);
  }
  return Object.freeze({select, worklogDefaults, quoteHeader, invoiceHeader, worklogDraft,
    monthlyDraft, quoteCopy, estimateDraft});
}
module.exports = {directory};
