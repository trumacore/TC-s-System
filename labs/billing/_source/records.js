// The same checks guard startup, changes and backup restoration. No writes or DOM.
(function(root, factory) {
  if (typeof module === "object" && module.exports)
    module.exports = factory(require("./worklog"), require("./adapter"), require("./invoice"));
  else root.BillingRecords = factory(root.FortressWorklog, root.WorklogAdapter, root.InvoiceEngine);
})(globalThis, (E, A, I) => {
  "use strict";
  const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const text = v => typeof v === "string" && !!v.trim();
  function check(ok, message) { if (!ok) throw Error(message); }

  function checkSource(invoice, entries) {
    const linked = invoice.lines.filter(l => l.sourceType === "worklog");
    const sources = entries.get(invoice.number) || [];
    check(sources.length || !linked.length, "発行履歴と元の日報が一致しません。");
    if (!sources.length) return;
    const clientId = sources[0].clientId;
    check(sources.every(e => e.clientId === clientId && e.closed === true &&
      e.status === "confirmed" && !e.omit && !e.planned), "請求済みの日報の状態が不正です。");
    const days = sources.map(e => e.workDate).sort();
    // Rebuild only the entries billed on this invoice. Later work in the same
    // period must not change the original. Includes fuel, tolls and expenses.
    const review = E.createInvoiceDraft(sources, {clientId,start:days[0],end:days.at(-1)});
    A.verify(invoice, review);
  }

  function validate(m) {
    check(object(m) && Array.isArray(m.entries) && Array.isArray(m.clients) &&
      (m.ledger === undefined || Array.isArray(m.ledger)), "保存形式を確認してください。");
    const clients = new Set(), ids = new Set(), byNumber = new Map();
    for (const c of m.clients) {
      check(object(c) && text(c.id) && text(c.label) && !clients.has(c.id), "取引先の形式が不正です。");
      clients.add(c.id);
    }
    for (const e of m.entries) {
      check(object(e) && text(e.id) && !ids.has(e.id) && clients.has(e.clientId) &&
        e.schema === E.INPUT && Number.isSafeInteger(e.revision) && e.revision > 0 &&
        E.isDate(e.workDate) && ["confirmed","draft"].includes(e.status) &&
        Array.isArray(e.expenses) && e.expenses.every(object) &&
        [e.closed,e.omit,e.planned].every(v => v === undefined || typeof v === "boolean"),
        "日報の形式または参照先が不正です。");
      ids.add(e.id);
      if (e.status === "confirmed") check(!E.entryIssues(e).length, "確定した日報を検算できません。");
      if (e.invoiceNo === undefined) continue;
      check(text(e.invoiceNo), "日報の請求番号が不正です。");
      if (!byNumber.has(e.invoiceNo)) byNumber.set(e.invoiceNo, []);
      byNumber.get(e.invoiceNo).push(e);
    }
    if (m.company !== undefined) {
      check(object(m.company) && Object.values(m.company).every(v => typeof v === "string") &&
        (!m.company.seal || /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(m.company.seal)),
        "自社情報の形式が不正です。");
    }
    // A draft may be incomplete or stale. checkScope rechecks it at use time.
    if (m.draft !== undefined) {
      check(m.draft?.schema === I.schema && Array.isArray(m.draft.lines) &&
        m.draft.lines.every(l => object(l) && text(l.id) && ["worklog","manual"].includes(l.sourceType)),
        "下書きの形式が不正です。");
    }
    const prior = [];
    for (const s of m.ledger || []) {
      check(object(s) && (s.cancelled === undefined || typeof s.cancelled === "boolean"),
        "取消状態を確認してください。");
      const {cancelled = false, ...original} = s;
      I.verifyIssued(original,prior);
      check(s.lines.every(l => l.sourceType === "worklog" ||
        (l.sourceType === "manual" && l.sourceId === "" && l.sourceRevision === "")),
        "発行履歴の参照元が不正です。");
      if (!cancelled) {
        checkSource(s,byNumber);
        byNumber.delete(s.number);
      }
      prior.push(s);
    }
    check(!byNumber.size, "日報の請求番号に対応する有効な発行履歴がありません。");
  }
  return Object.freeze({validate});
});
