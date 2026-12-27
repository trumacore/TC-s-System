// The selected month contains the inclusive END of the period. No device timezone.
(function(root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory(require("./worklog"));
  else root.WorklogPeriod = factory(root.FortressWorklog);
})(globalThis, function(E) {
  "use strict";

  function cutoffDay(value) {
    if (typeof value !== "string") return null;
    const s = value.trim().replace(/[０-９]/g, n => String(n.charCodeAt(0) - 0xff10));
    if (/^(?:毎月|月)?末日?(?:締め?)?$/.test(s)) return 31;
    const m = /^(?:毎月)?(0?[1-9]|[12]\d|3[01])日?(?:締め?)?$/.exec(s);
    return m ? Number(m[1]) : null;
  }

  function suggest(value, month) {
    const day = cutoffDay(value);
    if (!day || typeof month !== "string" || !E.isDate(month + "-01")) return null;
    const [year, number] = month.split("-").map(Number);
    // Resolve each month separately, including February and the previous December.
    function endOf(n) {
      const last = new Date(Date.UTC(year, n, 0)).getUTCDate();
      return Date.UTC(year, n - 1, Math.min(day, last));
    }
    const iso = t => new Date(t).toISOString().slice(0,10);
    const start = iso(endOf(number - 1) + 86400000), end = iso(endOf(number));
    return E.isDate(start) && E.isDate(end) ? {start, end} : null;
  }

  return Object.freeze({cutoffDay, suggest});
});
