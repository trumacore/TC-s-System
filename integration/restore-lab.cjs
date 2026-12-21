'use strict';
// Development-only rehearsal. No access to browser storage or the live adapter.
const { FortressStore, decodeBackup, encodeBackup, ConflictError } = require('../_src/dist/store.js');
const { validate } = require('../labs/billing/_source/records.js');
const schema = 'tcs.billing.lab.v1';

function readBilling(json) {
  if (typeof json !== 'string' || new TextEncoder().encode(json).length > 10000000) throw Error('invalid size');
  const data = JSON.parse(json);
  if (data?.schema !== schema || Object.keys(data).length !== 2) throw Error('invalid envelope');
  validate(data.model);
  return data.model;
}

function reviewLinks(workspace, billing) {
  const active = new Set(workspace.projects.map(p => p.current.project.id));
  return billing.entries.filter(e => e.projectId != null).map(e => ({
    id: e.id, projectId: e.projectId,
    reason: active.has(e.projectId) ? 'verify_restored_link' : 'project_not_found'
  }));
}
function correctRate(billing, id, revision, rate) {
  const next = structuredClone(billing);
  const row = next.entries.find(e => e.id === id);
  if (!row || row.revision !== revision) throw new ConflictError();
  if (row.closed || row.invoiceNo) throw Error('locked entry');
  // Only exercise a narrow correction. Identity, scope and ledger are immutable.
  if (typeof rate !== 'string' || !/^(0|[1-9]\d*)$/.test(rate) || row.status !== 'confirmed')
    throw Error('invalid rate correction');
  row.unitRateYen = rate;
  row.revision++;
  return readBilling(JSON.stringify({ schema, model: next }));
}

// Start a fresh session only after BOTH files pass. Old tokens cannot be
// reused across sessions, even if a restored revision number is identical.
function rehearse(coreJSON, billingJSON) {
  let workspace = decodeBackup(coreJSON);
  let billing = readBilling(billingJSON);
  let token = Symbol();
  const session = Symbol();
  const core = new FortressStore({
    async read() { return structuredClone(workspace); },
    async compareAndSwap(expected, next) {
      if (workspace.generation !== expected) return false;
      workspace = decodeBackup(encodeBackup(next));
      return true;
    }
  });
  function backup() {
    return { core: encodeBackup(workspace), billing: JSON.stringify({ schema, model: billing }) };
  }
  function revise(expected, id, revision, rate) {
    if (expected !== token) throw new ConflictError();
    const checked = correctRate(billing, id, revision, rate);
    if (expected !== token) throw new ConflictError();
    billing = checked;
    token = Symbol();
  }
  async function readCore() {
    return { session, workspace: await core.read() };
  }
  async function saveProject(origin, data, generation) {
    if (origin !== session) throw new ConflictError();
    return core.save(data, generation);
  }
  return Object.freeze({ readCore, saveProject,
    backup, reviewLinks: () => reviewLinks(workspace, billing), reviseRate: revise,
    readBilling: () => ({ token, model: structuredClone(billing) }) });
}
module.exports = { rehearse, readBilling, reviewLinks, correctRate, schema };
