"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {suggest} = require("./period");
const E = require("./worklog");
const A = require("./adapter");

test("Japanese cutoff labels and a closing month in January", () => {
  for (const value of ["20","２０"," 20日 ","20日締","毎月２０日締め"]) {
    assert.deepEqual(suggest(value,"2027-01"), {start:"2026-12-21", end:"2027-01-20"});
  }
  assert.deepEqual(suggest("01日","2027-01"), {start:"2026-12-02", end:"2027-01-01"});
});

test("month-end labels and leap years", () => {
  for (const value of ["末","月末","末日","毎月末日締め","月末締","31日"]) {
    assert.deepEqual(suggest(value,"2028-02"), {start:"2028-02-01", end:"2028-02-29"});
    assert.deepEqual(suggest(value,"2100-02"), {start:"2100-02-01", end:"2100-02-28"});
  }
});

test("short months bound each end separately and every adjacent pair is contiguous", () => {
  assert.deepEqual(suggest("30","2026-02"), {start:"2026-01-31",end:"2026-02-28"});
  assert.deepEqual(suggest("30","2026-03"), {start:"2026-03-01",end:"2026-03-30"});
  for (let d=1; d<=31; ++d) {
    let prior = suggest(String(d),"2027-12");
    for (let m=1; m<=12; ++m) {
      const current = suggest(String(d),"2028-"+String(m).padStart(2,"0"));
      assert.equal(Date.parse(current.start)-Date.parse(prior.end),86400000);
      assert.ok(current.start <= current.end);
      prior = current;
    }
  }
});

test("no guesses for unknown rules, invalid months or unsupported dates", () => {
  for (const value of [undefined,{},null,20,"0","00","32","20.5","2 0","20/末","20日払い","随時","毎","②"]) {
    assert.equal(suggest(value,"2026-12"),null);
  }
  for (const m of [null,{},202612,"2026-13","2026-2","2026-00","2026-12-15","1900-01","1899-12"]) {
    assert.equal(suggest("20",m),null);
  }
});

test("same 36,000 yen but different source dates, IDs and revisions", () => {
  const dates = ["2026-11-20","2026-11-21","2026-12-15","2026-12-16","2026-12-21"];
  const entries = dates.map((workDate,i)=>({
    schema:E.INPUT,id:"log"+i,revision:i+1,clientId:"a",workDate,kind:"supportLabor",
    status:"confirmed",quantity:"1",unitRateYen:"18000",expenses:[],planned:i===3
  }));
  const right = E.review(entries,{clientId:"a",...suggest("20","2026-12")});
  const other = E.review(entries,{clientId:"a",start:"2026-12-01",end:"2026-12-22"});
  assert.equal(right.candidateSubtotalYen,"36000");
  assert.equal(other.candidateSubtotalYen,"36000");
  assert.deepEqual(A.rows(right).map(x=>[x.date,x.sourceId,x.sourceRevision]),
    [["2026-11-21","log1",2],["2026-12-15","log2",3]]);
  assert.throws(()=>A.verify({lines:A.rows(other)},right),/日報/);
  for (const patch of [{sourceId:"log4"},{date:dates[4]},{sourceRevision:9}]) {
    const lines = A.rows(right);
    Object.assign(lines[0],patch);
    assert.throws(()=>A.verify({lines},right),/日報/);
  }
});
